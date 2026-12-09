// Integration test for landlord statement generation: verifies a statement correctly
// reflects rent invoiced and rent collected for the period from real invoice/receipt data.
import { describe, it, expect } from "vitest";
import { generateLandlordStatement } from "./landlordStatementService.js";
import { createTestLease, createTestChartOfAccounts, createTestUnit } from "../test/factories.js";
import { createTestInvoice, createTestReceipt, createTestProcessedStatement } from "../test/factories.landlord.js";
import PaymentVoucher from "../models/PaymentVoucher.js";
import Tenant from "../models/Tenant.js";
import Property from "../models/Property.js";
import Company from "../models/Company.js";
import LandlordStatement from "../models/LandlordStatement.js";
import LandlordStatementTenantBalance from "../models/LandlordStatementTenantBalance.js";

describe("generateLandlordStatement", () => {
  it("reflects rent invoiced and rent collected for the statement period", async () => {
    const leaseBundle = await createTestLease({ rentAmount: 20000 });
    const { property, landlord, company } = leaseBundle;
    await createTestChartOfAccounts(company._id);

    const now = new Date();
    // periodStart / invoiceDate / paymentDate are all pinned to the start of the current
    // month so they land safely inside the period no matter what day-of-month the test
    // suite happens to run on — generateLandlordStatement caps the effective period end at
    // the actual current moment, so a later-in-month fixture date could fall outside it.
    const periodStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const invoiceDate = periodStart;
    const paymentDate = new Date(periodStart.getTime() + 60 * 1000);

    const invoiceBundle = await createTestInvoice({
      leaseBundle,
      category: "RENT_CHARGE",
      amount: 20000,
      invoiceDate,
      dueDate: new Date(periodStart.getTime() + 7 * 24 * 60 * 60 * 1000),
    });

    // Fully pay the rent invoice within the same period.
    await createTestReceipt({
      invoiceBundle,
      amount: 20000,
      paymentDate,
      allocate: true,
    });

    // Capture the period end AFTER creating the fixtures above, so it is guaranteed to be
    // at or after both the invoice and receipt dates.
    const statement = await generateLandlordStatement({
      propertyId: String(property._id),
      landlordId: String(landlord._id),
      statementPeriodStart: periodStart,
      statementPeriodEnd: new Date(),
    });

    expect(statement.metadata.totals.invoicedRent).toBe(20000);
    expect(statement.metadata.totals.paidRent).toBe(20000);
    expect(statement.metadata.summary.totalRentReceived).toBe(20000);
    expect(statement.metadata.summary.managerCollections).toBeGreaterThan(0);
    // With commissionPercentage defaulted to 0, the full rent collected should flow
    // through as the net amount payable to the landlord.
    expect(statement.metadata.summary.amountPayableToLandlord).toBe(20000);
    // The tenant's own ledger (closingBalance = amount still owed by the tenant) is
    // separately fully settled since the invoice was paid in full.
    expect(statement.closingBalance).toBe(0);
  }, 60000);

  it("only counts rent actually received, not the full invoiced amount, for a partially paid invoice", async () => {
    const leaseBundle = await createTestLease({ rentAmount: 10000 });
    const { property, landlord, company } = leaseBundle;
    await createTestChartOfAccounts(company._id);

    const now = new Date();
    const periodStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const invoiceDate = periodStart;
    const paymentDate = new Date(periodStart.getTime() + 60 * 1000);

    const invoiceBundle = await createTestInvoice({
      leaseBundle,
      category: "RENT_CHARGE",
      amount: 10000,
      invoiceDate,
      dueDate: new Date(periodStart.getTime() + 7 * 24 * 60 * 60 * 1000),
    });

    await createTestReceipt({
      invoiceBundle,
      amount: 4000,
      paymentDate,
      allocate: true,
    });

    const statement = await generateLandlordStatement({
      propertyId: String(property._id),
      landlordId: String(landlord._id),
      statementPeriodStart: periodStart,
      statementPeriodEnd: new Date(),
    });

    expect(statement.metadata.totals.invoicedRent).toBe(10000);
    expect(statement.metadata.totals.paidRent).toBe(4000);
  }, 60000);

  it("counts a confirmed paidDirectToLandlord receipt in the landlord's direct-collection totals", async () => {
    const leaseBundle = await createTestLease({ rentAmount: 15000 });
    const { property, landlord, company } = leaseBundle;
    await createTestChartOfAccounts(company._id);

    const now = new Date();
    const periodStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const invoiceDate = periodStart;
    const paymentDate = new Date(periodStart.getTime() + 60 * 1000);

    const invoiceBundle = await createTestInvoice({
      leaseBundle,
      category: "RENT_CHARGE",
      amount: 15000,
      invoiceDate,
      dueDate: new Date(periodStart.getTime() + 7 * 24 * 60 * 60 * 1000),
    });

    // A receipt marked "Direct to Landlord" (cashbook bypassed) and confirmed — this is
    // the combination the bug report claims does not flow into the landlord statement.
    await createTestReceipt({
      invoiceBundle,
      amount: 15000,
      paymentDate,
      allocate: true,
      isConfirmed: true,
      paidDirectToLandlord: true,
      cashbook: "",
    });

    const statement = await generateLandlordStatement({
      propertyId: String(property._id),
      landlordId: String(landlord._id),
      statementPeriodStart: periodStart,
      statementPeriodEnd: new Date(),
    });

    // Tenant-level ledger reflects the rent as paid regardless of who received it.
    expect(statement.metadata.totals.paidRent).toBe(15000);
    expect(statement.closingBalance).toBe(0);

    // The receipt must be bucketed as a direct-to-landlord collection, not a manager one.
    expect(statement.metadata.summary.totalRentReceivedLandlord).toBe(15000);
    expect(statement.metadata.summary.totalRentReceivedManager).toBe(0);
    expect(statement.metadata.summary.directRentCollections).toBe(15000);
    expect(statement.metadata.summary.directToLandlordCollections).toBe(15000);
    expect(statement.metadata.summary.managerCollections).toBe(0);

    // It should also appear as its own line item for the statement's direct-receipts section.
    expect(statement.metadata.directToLandlordRows).toHaveLength(1);
    expect(statement.metadata.directToLandlordRows[0].amount).toBe(15000);
  }, 60000);

  // Regression test: a Payment Voucher categorized "manager_property" ("Operating Expense
  // (Property)" in the voucher form) — a property-scoped expense the manager pays on the
  // landlord's behalf, same as landlord_maintenance/landlord_other — never appeared as a
  // statement deduction. Root cause: both the PaymentVoucher query's category filter and
  // getVoucherExpenseCategory() only recognized landlord_maintenance/landlord_other.
  it("includes an approved manager_property (Operating Expense - Property) payment voucher as an expense row", async () => {
    const leaseBundle = await createTestLease({ rentAmount: 15000 });
    const { property, landlord, company } = leaseBundle;
    await createTestChartOfAccounts(company._id);

    const now = new Date();
    const periodStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const paidDate = new Date(periodStart.getTime() + 60 * 1000);

    await PaymentVoucher.create({
      voucherNo: `PV-TEST-${Date.now()}`,
      category: "manager_property",
      status: "paid",
      business: company._id,
      property: property._id,
      landlord: landlord._id,
      amount: 8500,
      dueDate: paidDate,
      paidDate,
      narration: "Gate repair — operating expense",
    });

    const statement = await generateLandlordStatement({
      propertyId: String(property._id),
      landlordId: String(landlord._id),
      statementPeriodStart: periodStart,
      statementPeriodEnd: new Date(),
    });

    const voucherRow = statement.metadata.expenseRows.find(
      (row) => row.category === "operating_expense"
    );
    expect(voucherRow).toBeTruthy();
    expect(voucherRow.amount).toBe(8500);
  }, 60000);

  // Regression test: terminating a tenant never clears their tenant.unit field, and the
  // tenants query behind the schedule's "who currently occupies this unit" row seeding
  // only excluded status inactive/moved_out/evicted — not "terminated", the actual value
  // updateTenantStatus stores. So a terminated tenant kept getting a row generated for a
  // unit they no longer occupy on every later statement, even one where someone else now
  // lives there. Fixed by excluding terminated tenants from that specific "current
  // occupant" seeding step (their own legitimate transactions within the period, from
  // before termination, are unaffected — see the second test below).
  it("a terminated tenant with no transactions this period no longer occupies their old unit's row", async () => {
    const leaseBundle = await createTestLease({ rentAmount: 15000 });
    const { tenant, property, landlord, company } = leaseBundle;
    await createTestChartOfAccounts(company._id);

    const now = new Date();
    const periodStart = new Date(now.getFullYear(), now.getMonth(), 1);

    // Terminated with no invoices/receipts at all in the statement period below.
    await Tenant.findByIdAndUpdate(tenant._id, {
      status: "terminated",
      terminationDate: periodStart,
      moveOutDate: periodStart,
    });

    const statement = await generateLandlordStatement({
      propertyId: String(property._id),
      landlordId: String(landlord._id),
      statementPeriodStart: periodStart,
      statementPeriodEnd: new Date(),
    });

    const row = statement.metadata.rows.find(
      (r) => String(r.unitId) === String(tenant.unit)
    );
    expect(row).toBeTruthy();
    expect(row.tenantName).toBe("VACANT");
  }, 60000);

  it("a tenant terminated mid-period (even with real transactions from before the termination) is fully excluded — no date carve-out", async () => {
    const leaseBundle = await createTestLease({ rentAmount: 12000 });
    const { tenant, property, landlord, company } = leaseBundle;
    await createTestChartOfAccounts(company._id);

    const now = new Date();
    const periodStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const invoiceDate = periodStart;
    const paymentDate = new Date(periodStart.getTime() + 60 * 1000);

    const invoiceBundle = await createTestInvoice({
      leaseBundle,
      category: "RENT_CHARGE",
      amount: 12000,
      invoiceDate,
      dueDate: new Date(periodStart.getTime() + 7 * 24 * 60 * 60 * 1000),
    });

    await createTestReceipt({
      invoiceBundle,
      amount: 12000,
      paymentDate,
      allocate: true,
    });

    // Terminated AFTER the invoice/receipt above — a real mid-period departure. Per the
    // simplified rule, terminated status alone excludes them regardless of when relative
    // to the period the termination happened.
    const terminationDate = new Date(paymentDate.getTime() + 60 * 1000);
    await Tenant.findByIdAndUpdate(tenant._id, {
      status: "terminated",
      terminationDate,
      moveOutDate: terminationDate,
    });

    const statement = await generateLandlordStatement({
      propertyId: String(property._id),
      landlordId: String(landlord._id),
      statementPeriodStart: periodStart,
      statementPeriodEnd: new Date(),
    });

    const row = statement.metadata.rows.find(
      (r) => String(r.unitId) === String(tenant.unit)
    );
    expect(row).toBeTruthy();
    expect(row.tenantName).toBe("VACANT");
  }, 60000);

  it("a tenant terminated BEFORE this statement period does not show by name even if a stray invoice landed inside the period", async () => {
    const leaseBundle = await createTestLease({ rentAmount: 9000 });
    const { tenant, property, landlord, company } = leaseBundle;
    await createTestChartOfAccounts(company._id);

    const now = new Date();
    const periodStart = new Date(now.getFullYear(), now.getMonth(), 1);

    // Terminated BEFORE the period start.
    const terminationDate = new Date(periodStart.getTime() - 24 * 60 * 60 * 1000);
    await Tenant.findByIdAndUpdate(tenant._id, {
      status: "terminated",
      terminationDate,
      moveOutDate: terminationDate,
    });

    // A stray invoice erroneously dated INSIDE the period (e.g. auto-generated a few days
    // ahead, before the termination was processed) — per the stated rule, this must not
    // make the terminated tenant show up.
    await createTestInvoice({
      leaseBundle,
      category: "RENT_CHARGE",
      amount: 9000,
      invoiceDate: periodStart,
      dueDate: new Date(periodStart.getTime() + 7 * 24 * 60 * 60 * 1000),
    });

    const statement = await generateLandlordStatement({
      propertyId: String(property._id),
      landlordId: String(landlord._id),
      statementPeriodStart: periodStart,
      statementPeriodEnd: new Date(),
    });

    const row = statement.metadata.rows.find(
      (r) => String(r.unitId) === String(tenant.unit)
    );
    expect(row).toBeTruthy();
    expect(row.tenantName).toBe("VACANT");
  }, 60000);

  it("a tenant marked terminated with no terminationDate/moveOutDate on record does not show by name (fails safe, not open)", async () => {
    const leaseBundle = await createTestLease({ rentAmount: 11000 });
    const { tenant, property, landlord, company } = leaseBundle;
    await createTestChartOfAccounts(company._id);

    const now = new Date();
    const periodStart = new Date(now.getFullYear(), now.getMonth(), 1);

    // status set to terminated, but no date recorded at all — e.g. a code path that
    // updated status without going through the normal termination flow.
    await Tenant.findByIdAndUpdate(tenant._id, {
      status: "terminated",
      terminationDate: null,
      moveOutDate: null,
    });

    await createTestInvoice({
      leaseBundle,
      category: "RENT_CHARGE",
      amount: 11000,
      invoiceDate: periodStart,
      dueDate: new Date(periodStart.getTime() + 7 * 24 * 60 * 60 * 1000),
    });

    const statement = await generateLandlordStatement({
      propertyId: String(property._id),
      landlordId: String(landlord._id),
      statementPeriodStart: periodStart,
      statementPeriodEnd: new Date(),
    });

    const row = statement.metadata.rows.find(
      (r) => String(r.unitId) === String(tenant.unit)
    );
    expect(row).toBeTruthy();
    expect(row.tenantName).toBe("VACANT");
  }, 60000);

  it("a tenant prepayment is excluded from Paid/collections when received, and recognised exactly once when later applied to a real charge", async () => {
    const leaseBundle = await createTestLease({ rentAmount: 15000 });
    const { property, landlord, unit } = leaseBundle;
    await createTestChartOfAccounts(leaseBundle.company._id);

    const now = new Date();
    const periodNStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const periodNEnd = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999);
    const periodN1Start = new Date(now.getFullYear(), now.getMonth(), 1);

    // Tenant pays 15,000 last period with no invoice yet to apply it to — a pure
    // prepayment, mirrored as an unapplied receipt (allocate: false).
    const prepaymentDate = new Date(periodNStart.getTime() + 60 * 1000);
    const { receipt } = await createTestReceipt({
      invoiceBundle: leaseBundle,
      amount: 15000,
      paymentDate: prepaymentDate,
      allocate: false,
    });

    const statementN = await generateLandlordStatement({
      propertyId: String(property._id),
      landlordId: String(landlord._id),
      statementPeriodStart: periodNStart,
      statementPeriodEnd: periodNEnd,
    });

    // Received but not yet applied to any charge — must not show as collected this period.
    expect(statementN.metadata.totals.paidRent).toBe(0);
    expect(statementN.metadata.summary.totalRentReceived).toBe(0);
    expect(statementN.metadata.summary.managerCollections).toBe(0);
    const rowN = statementN.metadata.rows.find((r) => String(r.unitId) === String(unit._id));
    expect(rowN.unappliedCredits).toBe(15000);

    // This period, a real rent invoice is raised and the prepayment gets applied to it —
    // mirroring what production allocation does to the same receipt document.
    const { invoice } = await createTestInvoice({
      leaseBundle,
      category: "RENT_CHARGE",
      amount: 15000,
      invoiceDate: periodN1Start,
      dueDate: new Date(periodN1Start.getTime() + 7 * 24 * 60 * 60 * 1000),
    });

    receipt.allocations.push({
      invoice: invoice._id,
      invoiceNumber: invoice.invoiceNumber,
      category: invoice.category,
      priorityGroup: "",
      appliedAmount: 15000,
      beforeOutstanding: 15000,
      afterOutstanding: 0,
      invoiceDate: invoice.invoiceDate,
      dueDate: invoice.dueDate,
      description: invoice.description || "",
    });
    receipt.allocationSummary.unapplied = 0;
    receipt.allocationSummary.rent = 15000;
    await receipt.save();
    invoice.outstanding = 0;
    invoice.status = "paid";
    await invoice.save();

    const statementN1 = await generateLandlordStatement({
      propertyId: String(property._id),
      landlordId: String(landlord._id),
      statementPeriodStart: periodN1Start,
      statementPeriodEnd: new Date(),
    });

    expect(statementN1.metadata.totals.invoicedRent).toBe(15000);
    // Recognised exactly once, now — in the period it's actually applied to a real charge.
    expect(statementN1.metadata.totals.paidRent).toBe(15000);
    expect(statementN1.metadata.summary.totalRentReceived).toBe(15000);
    expect(statementN1.metadata.summary.managerCollections).toBeGreaterThan(0);
    expect(statementN1.metadata.broughtForwardCreditApplications.totals.rentApplied).toBe(15000);
    const rowN1 = statementN1.metadata.rows.find((r) => String(r.unitId) === String(unit._id));
    expect(rowN1.closingBalance).toBe(0);
  }, 60000);

  it("a tenant occupying several units in one property is shown as ONE consolidated row, like the Paid & Balance report", async () => {
    const leaseBundle = await createTestLease({ rentAmount: 12000 });
    const { tenant, unit: unitA, property, landlord, company } = leaseBundle;
    await createTestChartOfAccounts(company._id);

    // Second unit in the SAME property, assigned to the same tenant as an additional unit.
    const { unit: unitB } = await createTestUnit({ property, company, rent: 8000 });
    await Tenant.findByIdAndUpdate(tenant._id, { additionalUnits: [unitB._id] });

    const now = new Date();
    const periodStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const invoiceDate = periodStart;
    const dueDate = new Date(periodStart.getTime() + 7 * 24 * 60 * 60 * 1000);

    const invoiceBundleA = await createTestInvoice({
      leaseBundle, category: "RENT_CHARGE", amount: 12000, invoiceDate, dueDate,
    });
    const invoiceBundleB = await createTestInvoice({
      leaseBundle: { ...leaseBundle, unit: unitB },
      category: "RENT_CHARGE", amount: 8000, invoiceDate, dueDate,
    });

    // One receipt of 20,000, recorded against unit A, allocated across BOTH rent invoices —
    // the exact shape that makes the per-unit rows individually misleading (A overpaid,
    // B unpaid) while the tenant's real position is settled.
    const paymentDate = new Date(periodStart.getTime() + 60 * 1000);
    const { receipt } = await createTestReceipt({
      invoiceBundle: invoiceBundleA, amount: 20000, paymentDate, allocate: false,
    });
    receipt.allocations = [
      {
        invoice: invoiceBundleA.invoice._id, invoiceNumber: invoiceBundleA.invoice.invoiceNumber,
        category: "RENT_CHARGE", appliedAmount: 12000, beforeOutstanding: 12000, afterOutstanding: 0,
        invoiceDate, dueDate,
      },
      {
        invoice: invoiceBundleB.invoice._id, invoiceNumber: invoiceBundleB.invoice.invoiceNumber,
        category: "RENT_CHARGE", appliedAmount: 8000, beforeOutstanding: 8000, afterOutstanding: 0,
        invoiceDate, dueDate,
      },
    ];
    receipt.allocationSummary = { rent: 20000, deposit: 0, utility: 0, latePenalty: 0, debitNote: 0, other: 0, unapplied: 0 };
    await receipt.save();
    for (const inv of [invoiceBundleA.invoice, invoiceBundleB.invoice]) {
      inv.outstanding = 0;
      inv.status = "paid";
      await inv.save();
    }

    const statement = await generateLandlordStatement({
      propertyId: String(property._id),
      landlordId: String(landlord._id),
      statementPeriodStart: periodStart,
      statementPeriodEnd: new Date(),
    });

    const tenantRows = statement.metadata.rows.filter(
      (r) => String(r.tenantId) === String(tenant._id)
    );
    // Exactly one consolidated row for the tenant — not one per unit.
    expect(tenantRows).toHaveLength(1);
    const row = tenantRows[0];
    expect(row.consolidatedUnitCount).toBe(2);
    expect(Array.isArray(row.unitBreakdown)).toBe(true);
    expect(row.unitBreakdown).toHaveLength(2);
    // Both unit numbers listed together in the label.
    expect(row.unit).toContain(unitA.unitNumber);
    expect(row.unit).toContain(unitB.unitNumber);
    // The consolidated position is settled (12000 + 8000 invoiced, 20000 paid) — even
    // though a per-unit split would show A at -8000 and B at +8000.
    expect(row.closingBalance).toBe(0);
    expect(row.invoicedRent).toBe(20000);
    expect(row.totalPaid).toBe(20000);
    // Column totals are unchanged — merging preserves every sum.
    expect(statement.metadata.totals.invoicedRent).toBe(20000);
    expect(statement.metadata.totals.paidRent).toBe(20000);
    // Both units still counted as occupied.
    expect(statement.metadata.summary.occupiedUnits).toBeGreaterThanOrEqual(2);
  }, 60000);

  it("carries forward the correct opening balance for a multi-unit tenant paid off by one PRIOR-period receipt spanning both units, with genuine unapplied cash tracked separately", async () => {
    // Reproduces the VERONICA WANJIRU bug: a two-unit tenant's prior-period rent invoices
    // are both fully settled by one combined receipt that also carries some genuinely
    // unapplied cash. Two bugs used to corrupt Balance B/F here: (1) the receipt's
    // unapplied portion was subtracted straight out of balanceBF instead of being tracked
    // in unappliedCredits, and (2) the whole receipt's effect landed on only ONE of the
    // two units' rows (whichever the receipt's own `unit` field pointed to) instead of
    // each allocation being attributed to the unit its own invoice actually belongs to.
    const leaseBundle = await createTestLease({ rentAmount: 12000 });
    const { tenant, unit: unitA, property, landlord, company } = leaseBundle;
    await createTestChartOfAccounts(company._id);

    const { unit: unitB } = await createTestUnit({ property, company, rent: 8000 });
    await Tenant.findByIdAndUpdate(tenant._id, { additionalUnits: [unitB._id] });

    const now = new Date();
    const priorPeriodStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const periodStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const invoiceDate = new Date(priorPeriodStart.getTime() + 60 * 1000);
    const dueDate = new Date(priorPeriodStart.getTime() + 7 * 24 * 60 * 60 * 1000);

    const invoiceBundleA = await createTestInvoice({
      leaseBundle, category: "RENT_CHARGE", amount: 12000, invoiceDate, dueDate,
    });
    const invoiceBundleB = await createTestInvoice({
      leaseBundle: { ...leaseBundle, unit: unitB },
      category: "RENT_CHARGE", amount: 8000, invoiceDate, dueDate,
    });

    // One 25,000 receipt, dated in the prior period, recorded against unit A: 12,000 pays
    // A's invoice, 8,000 pays B's invoice, 5,000 is genuinely unapplied cash.
    const paymentDate = new Date(priorPeriodStart.getTime() + 2 * 60 * 1000);
    const { receipt } = await createTestReceipt({
      invoiceBundle: invoiceBundleA, amount: 25000, paymentDate, allocate: false,
    });
    receipt.allocations = [
      {
        invoice: invoiceBundleA.invoice._id, invoiceNumber: invoiceBundleA.invoice.invoiceNumber,
        category: "RENT_CHARGE", priorityGroup: "rent", appliedAmount: 12000, beforeOutstanding: 12000, afterOutstanding: 0,
        invoiceDate, dueDate,
      },
      {
        invoice: invoiceBundleB.invoice._id, invoiceNumber: invoiceBundleB.invoice.invoiceNumber,
        category: "RENT_CHARGE", priorityGroup: "rent", appliedAmount: 8000, beforeOutstanding: 8000, afterOutstanding: 0,
        invoiceDate, dueDate,
      },
    ];
    receipt.allocationSummary = { rent: 20000, deposit: 0, utility: 0, latePenalty: 0, debitNote: 0, other: 0, unapplied: 5000 };
    await receipt.save();
    for (const inv of [invoiceBundleA.invoice, invoiceBundleB.invoice]) {
      inv.outstanding = 0;
      inv.status = "paid";
      await inv.save();
    }

    const statement = await generateLandlordStatement({
      propertyId: String(property._id),
      landlordId: String(landlord._id),
      statementPeriodStart: periodStart,
      statementPeriodEnd: new Date(),
    });

    const row = statement.metadata.rows.find((r) => String(r.tenantId) === String(tenant._id));
    expect(row.consolidatedUnitCount).toBe(2);

    // Bal B/F is a true raw ledger (gross invoiced minus gross cash received): both
    // prior-period invoices (20,000) were fully paid off by the 25,000 receipt, leaving
    // the tenant 5,000 ahead — so Bal B/F is -5000, not the 0 a manager-remittance-safe
    // statement would show (that split still protects commission/remittance elsewhere;
    // it just isn't what Bal B/F itself displays any more).
    expect(row.balanceBF).toBe(-5000);
    // unappliedCredits still separately tracks the same 5,000 for the recognition/
    // commission-safe machinery (paidRent, commissionBaseAmount) that this test doesn't
    // otherwise exercise.
    expect(row.unappliedCredits).toBe(5000);
    expect(row.closingBalance).toBe(-5000);

    // The combined total correctly nets the receipt's effect across both units — not
    // dumped entirely on whichever unit the receipt's own `unit` field happened to name
    // (the cross-unit misattribution this test also guards against).
    const unitBreakdown = row.unitBreakdown || [];
    expect(unitBreakdown).toHaveLength(2);
    expect(unitBreakdown.reduce((sum, u) => sum + Number(u.balanceBF || 0), 0)).toBe(-5000);
  }, 60000);

  it("a payment allocated to a future-dated rent invoice is held as a prepayment, then recognised exactly once in the invoice's own period (on_invoice_allocation)", async () => {
    const leaseBundle = await createTestLease({ rentAmount: 12000 });
    const { property, landlord, unit, company } = leaseBundle;
    await createTestChartOfAccounts(company._id);

    const now = new Date();
    const periodNStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const periodNEnd = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999);
    const periodN1Start = new Date(now.getFullYear(), now.getMonth(), 1);

    // Invoice A — this period's rent. Invoice B — next period's rent, raised early.
    const invA = await createTestInvoice({
      leaseBundle, category: "RENT_CHARGE", amount: 12000,
      invoiceDate: new Date(periodNStart.getTime() + 60 * 1000),
      dueDate: new Date(periodNStart.getTime() + 7 * 24 * 60 * 60 * 1000),
    });
    const invB = await createTestInvoice({
      leaseBundle, category: "RENT_CHARGE", amount: 12000,
      invoiceDate: new Date(periodN1Start.getTime() + 60 * 1000),
      dueDate: new Date(periodN1Start.getTime() + 7 * 24 * 60 * 60 * 1000),
    });

    // One 24,000 payment last period, split across both invoices — 12,000 is ahead of
    // the billing (invoice B belongs to next period).
    const payDate = new Date(periodNStart.getTime() + 2 * 60 * 1000);
    const { receipt } = await createTestReceipt({
      invoiceBundle: invA, amount: 24000, paymentDate: payDate, allocate: false,
    });
    receipt.allocations = [
      { invoice: invA.invoice._id, invoiceNumber: invA.invoice.invoiceNumber, category: "RENT_CHARGE", priorityGroup: "rent", appliedAmount: 12000, beforeOutstanding: 12000, afterOutstanding: 0, invoiceDate: invA.invoice.invoiceDate, dueDate: invA.invoice.dueDate },
      { invoice: invB.invoice._id, invoiceNumber: invB.invoice.invoiceNumber, category: "RENT_CHARGE", priorityGroup: "rent", appliedAmount: 12000, beforeOutstanding: 12000, afterOutstanding: 0, invoiceDate: invB.invoice.invoiceDate, dueDate: invB.invoice.dueDate },
    ];
    receipt.allocationSummary = { rent: 24000, deposit: 0, utility: 0, latePenalty: 0, debitNote: 0, other: 0, unapplied: 0 };
    await receipt.save();
    for (const inv of [invA.invoice, invB.invoice]) { inv.outstanding = 0; inv.status = "paid"; await inv.save(); }

    const gen = (start, end) => generateLandlordStatement({
      propertyId: String(property._id), landlordId: String(landlord._id),
      statementPeriodStart: start, statementPeriodEnd: end,
    });
    const rowFor = (stmt) => stmt.metadata.rows.find((r) => String(r.unitId) === String(unit._id));

    // Period N: only invoice A's 12,000 is "paid this period" for commission purposes;
    // invoice B's 12,000 is held as a prepayment credit there. Bal C/F is the true raw
    // ledger though (12,000 invoiced, 24,000 actually received this period) — -12,000,
    // reflecting that the tenant really has paid 12,000 ahead of what's been billed.
    const nStmt = await gen(periodNStart, periodNEnd);
    const nRow = rowFor(nStmt);
    expect(nRow.paidRent).toBe(12000);
    expect(nRow.closingBalance).toBe(-12000);
    expect(nRow.unappliedCredits).toBe(12000);
    expect(nStmt.metadata.totals.paidRent).toBe(12000);
    expect(nStmt.metadata.summary.commissionBaseAmount).toBe(12000);

    // Period N+1: invoice B's 12,000 is recognised now — once, not again on top of N. Its
    // raw Bal C/F also correctly returns to 0 (the -12,000 carried in, offset by invoice
    // B's 12,000 now falling due, with no new cash received this period).
    const n1Stmt = await gen(periodN1Start, new Date());
    const n1Row = rowFor(n1Stmt);
    expect(n1Row.paidRent).toBe(12000);
    expect(n1Row.closingBalance).toBe(0);
    expect(n1Stmt.metadata.totals.paidRent).toBe(12000);
    expect(n1Stmt.metadata.summary.commissionBaseAmount).toBe(12000);

    // 24,000 collected, counted 12,000 + 12,000 across the two periods — exactly once each.
  }, 60000);

  it("on_receipt policy: the full payment is recognised when it lands, and never again when the future invoice's period arrives", async () => {
    const leaseBundle = await createTestLease({ rentAmount: 12000 });
    const { property, landlord, unit, company } = leaseBundle;
    await createTestChartOfAccounts(company._id);
    await Property.findByIdAndUpdate(property._id, { prepaymentRecognition: "on_receipt" });

    const now = new Date();
    const periodNStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const periodNEnd = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999);
    const periodN1Start = new Date(now.getFullYear(), now.getMonth(), 1);

    const invA = await createTestInvoice({
      leaseBundle, category: "RENT_CHARGE", amount: 12000,
      invoiceDate: new Date(periodNStart.getTime() + 60 * 1000),
      dueDate: new Date(periodNStart.getTime() + 7 * 24 * 60 * 60 * 1000),
    });
    const invB = await createTestInvoice({
      leaseBundle, category: "RENT_CHARGE", amount: 12000,
      invoiceDate: new Date(periodN1Start.getTime() + 60 * 1000),
      dueDate: new Date(periodN1Start.getTime() + 7 * 24 * 60 * 60 * 1000),
    });

    const payDate = new Date(periodNStart.getTime() + 2 * 60 * 1000);
    const { receipt } = await createTestReceipt({
      invoiceBundle: invA, amount: 24000, paymentDate: payDate, allocate: false,
    });
    receipt.allocations = [
      { invoice: invA.invoice._id, invoiceNumber: invA.invoice.invoiceNumber, category: "RENT_CHARGE", priorityGroup: "rent", appliedAmount: 12000, beforeOutstanding: 12000, afterOutstanding: 0, invoiceDate: invA.invoice.invoiceDate, dueDate: invA.invoice.dueDate },
      { invoice: invB.invoice._id, invoiceNumber: invB.invoice.invoiceNumber, category: "RENT_CHARGE", priorityGroup: "rent", appliedAmount: 12000, beforeOutstanding: 12000, afterOutstanding: 0, invoiceDate: invB.invoice.invoiceDate, dueDate: invB.invoice.dueDate },
    ];
    receipt.allocationSummary = { rent: 24000, deposit: 0, utility: 0, latePenalty: 0, debitNote: 0, other: 0, unapplied: 0 };
    await receipt.save();
    for (const inv of [invA.invoice, invB.invoice]) { inv.outstanding = 0; inv.status = "paid"; await inv.save(); }

    const gen = (start, end) => generateLandlordStatement({
      propertyId: String(property._id), landlordId: String(landlord._id),
      statementPeriodStart: start, statementPeriodEnd: end,
    });
    const rowFor = (stmt) => stmt.metadata.rows.find((r) => String(r.unitId) === String(unit._id));

    // Period N: the whole 24,000 is recognised on receipt.
    const nStmt = await gen(periodNStart, periodNEnd);
    expect(rowFor(nStmt).paidRent).toBe(24000);
    expect(nStmt.metadata.totals.paidRent).toBe(24000);

    // Period N+1: invoice B is billed, but its payment was already counted — not re-counted.
    const n1Stmt = await gen(periodN1Start, new Date());
    expect(rowFor(n1Stmt).paidRent).toBe(0);
    expect(n1Stmt.metadata.totals.paidRent).toBe(0);
  }, 60000);

  it("on_invoice_allocation caps rent recognition at what the tenant owes — a lump overpayment beyond the bill is held as a prepayment credit", async () => {
    const leaseBundle = await createTestLease({ rentAmount: 13000 });
    const { property, landlord, unit, company } = leaseBundle;
    await createTestChartOfAccounts(company._id);

    const now = new Date();
    const periodStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const invoiceDate = new Date(periodStart.getTime() + 60 * 1000);

    // Billed 13,000 rent this period; tenant pays 28,000 in one receipt recorded as a
    // lump "rent" amount (no per-invoice allocation rows) — the KETHI OWINO shape.
    await createTestInvoice({
      leaseBundle, category: "RENT_CHARGE", amount: 13000, invoiceDate,
      dueDate: new Date(periodStart.getTime() + 7 * 24 * 60 * 60 * 1000),
    });
    const { receipt } = await createTestReceipt({
      invoiceBundle: leaseBundle, amount: 28000,
      paymentDate: new Date(periodStart.getTime() + 2 * 60 * 1000),
      allocate: false, paymentType: "rent",
    });
    receipt.allocations = [];
    receipt.allocationSummary = { rent: 28000, deposit: 0, utility: 0, latePenalty: 0, debitNote: 0, other: 0, unapplied: 0 };
    await receipt.save();

    const statement = await generateLandlordStatement({
      propertyId: String(property._id), landlordId: String(landlord._id),
      statementPeriodStart: periodStart, statementPeriodEnd: new Date(),
    });
    const row = statement.metadata.rows.find((r) => String(r.unitId) === String(unit._id));

    // Only the 13,000 covering the bill is recognised for commission purposes; 15,000
    // held as a prepayment credit there. Bal C/F is the true raw ledger (13,000 billed,
    // 28,000 actually received) — -15,000, the same figure a Tenant Statement would show.
    expect(row.paidRent).toBe(13000);
    expect(row.closingBalance).toBe(-15000);
    expect(row.unappliedCredits).toBe(15000);
    expect(statement.metadata.totals.paidRent).toBe(13000);
    // Commission and remittance basis exclude the prepayment.
    expect(statement.metadata.summary.commissionBaseAmount).toBe(13000);
    expect(statement.metadata.summary.unappliedPayments).toBe(15000);
  }, 60000);

  it("shows a generic Deposit column (invoiced + paid) for a tenant billed a security deposit, without affecting the rent-ledger balance", async () => {
    const leaseBundle = await createTestLease({ rentAmount: 10000 });
    const { property, landlord, unit, company } = leaseBundle;
    await createTestChartOfAccounts(company._id);

    const now = new Date();
    const periodStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const invoiceDate = new Date(periodStart.getTime() + 60 * 1000);
    const dueDate = new Date(periodStart.getTime() + 7 * 24 * 60 * 60 * 1000);

    const rentInvoiceBundle = await createTestInvoice({
      leaseBundle, category: "RENT_CHARGE", amount: 10000, invoiceDate, dueDate,
    });
    const depositInvoiceBundle = await createTestInvoice({
      leaseBundle, category: "DEPOSIT_CHARGE", amount: 17000, invoiceDate, dueDate,
    });

    // Rent paid in full, deposit paid in full — via two separate, explicitly allocated
    // receipts (mirroring how a real deposit invoice is settled).
    await createTestReceipt({
      invoiceBundle: rentInvoiceBundle, amount: 10000,
      paymentDate: new Date(periodStart.getTime() + 2 * 60 * 1000),
      allocate: true,
    });
    await createTestReceipt({
      invoiceBundle: depositInvoiceBundle, amount: 17000,
      paymentDate: new Date(periodStart.getTime() + 3 * 60 * 1000),
      allocate: false, paymentType: "deposit",
      allocations: [
        {
          invoice: depositInvoiceBundle.invoice._id,
          invoiceNumber: depositInvoiceBundle.invoice.invoiceNumber,
          category: "DEPOSIT_CHARGE",
          priorityGroup: "deposit",
          appliedAmount: 17000,
          beforeOutstanding: 17000,
          afterOutstanding: 0,
          invoiceDate, dueDate,
        },
      ],
      allocationSummary: { rent: 0, deposit: 17000, utility: 0, latePenalty: 0, debitNote: 0, other: 0, unapplied: 0 },
    });

    const statement = await generateLandlordStatement({
      propertyId: String(property._id), landlordId: String(landlord._id),
      statementPeriodStart: periodStart, statementPeriodEnd: new Date(),
    });

    const row = statement.metadata.rows.find((r) => String(r.unitId) === String(unit._id));

    // The generic "Deposit" column shows the full billed and paid deposit amount.
    expect(row.totalDepositInvoiced).toBe(17000);
    expect(row.totalDepositPaid).toBe(17000);
    expect(Array.isArray(statement.metadata.depositColumns)).toBe(true);
    const depositColumn = statement.metadata.depositColumns.find((c) => c.key === "deposit");
    expect(depositColumn).toBeTruthy();
    expect(depositColumn.label).toBe("Deposit");
    expect(depositColumn.invoiced).toBe(17000);
    expect(depositColumn.paid).toBe(17000);

    // Deposit is a liability, not income — it must NEVER be folded into the rent-ledger
    // balance. Rent alone is billed 10,000 and paid 10,000, so closingBalance is 0
    // regardless of the 17,000 of deposit activity on the same row.
    expect(row.invoicedRent).toBe(10000);
    expect(row.paidRent).toBe(10000);
    expect(row.closingBalance).toBe(0);
  }, 60000);

  it("hides the Deposit column entirely when a property has no deposit activity this period", async () => {
    const leaseBundle = await createTestLease({ rentAmount: 9000 });
    const { property, landlord, company } = leaseBundle;
    await createTestChartOfAccounts(company._id);

    const now = new Date();
    const periodStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const invoiceDate = new Date(periodStart.getTime() + 60 * 1000);

    await createTestInvoice({
      leaseBundle, category: "RENT_CHARGE", amount: 9000, invoiceDate,
      dueDate: new Date(periodStart.getTime() + 7 * 24 * 60 * 60 * 1000),
    });

    const statement = await generateLandlordStatement({
      propertyId: String(property._id), landlordId: String(landlord._id),
      statementPeriodStart: periodStart, statementPeriodEnd: new Date(),
    });

    expect(statement.metadata.depositColumns).toEqual([]);
  }, 60000);

  it("does not double-count a receipt's 'Rent Prepayment' placeholder allocation row as real rent on top of its unapplied credit", async () => {
    // The Receipt Allocation Workspace records the leftover/unapplied portion of a
    // receipt as its own synthetic allocation row (invoice: null, isPrepayment: true) for
    // audit-trail visibility. That row must never be read as a real invoice payment.
    const leaseBundle = await createTestLease({ rentAmount: 17000 });
    const { property, landlord, unit, company } = leaseBundle;
    await createTestChartOfAccounts(company._id);
    await Property.findByIdAndUpdate(property._id, { prepaymentRecognition: "on_receipt" });

    const now = new Date();
    const periodStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const invoiceDate = new Date(periodStart.getTime() + 60 * 1000);
    const dueDate = new Date(periodStart.getTime() + 7 * 24 * 60 * 60 * 1000);

    const invoiceBundle = await createTestInvoice({
      leaseBundle, category: "RENT_CHARGE", amount: 17000, invoiceDate, dueDate,
    });

    // A single 24,000 receipt: 11,000 pays the real rent invoice, 13,000 is genuinely
    // unapplied — recorded both in allocationSummary.unapplied AND as its own
    // isPrepayment:true placeholder allocation row (the real-world shape from the
    // Receipt Allocation Workspace).
    const { receipt } = await createTestReceipt({
      invoiceBundle, amount: 24000, paymentDate: new Date(periodStart.getTime() + 2 * 60 * 1000),
      allocate: false,
    });
    receipt.allocations = [
      {
        invoice: invoiceBundle.invoice._id, invoiceNumber: invoiceBundle.invoice.invoiceNumber,
        category: "RENT_CHARGE", priorityGroup: "rent", appliedAmount: 11000,
        beforeOutstanding: 11000, afterOutstanding: 0, invoiceDate, dueDate, isPrepayment: false,
      },
      {
        invoice: null, invoiceNumber: "", category: "RENT_CHARGE", priorityGroup: "rent",
        appliedAmount: 13000, beforeOutstanding: 0, afterOutstanding: 0,
        invoiceDate: null, dueDate: null, description: "Rent Prepayment",
        prepaymentLabel: "Rent Prepayment", isPrepayment: true,
      },
    ];
    receipt.allocationSummary = { rent: 11000, deposit: 0, utility: 0, latePenalty: 0, debitNote: 0, other: 0, unapplied: 13000 };
    await receipt.save();
    invoiceBundle.invoice.outstanding = 6000;
    invoiceBundle.invoice.status = "partially_paid";
    await invoiceBundle.invoice.save();

    const statement = await generateLandlordStatement({
      propertyId: String(property._id), landlordId: String(landlord._id),
      statementPeriodStart: periodStart, statementPeriodEnd: new Date(),
    });
    const row = statement.metadata.rows.find((r) => String(r.unitId) === String(unit._id));

    // 11,000 real rent + 13,000 unapplied recognised once under on_receipt = 24,000.
    // The bug counted the isPrepayment row's 13,000 a second time, landing at 37,000.
    expect(row.paidRent).toBe(24000);
    expect(row.unappliedCredits).toBe(13000);
    expect(statement.metadata.totals.paidRent).toBe(24000);
  }, 60000);

  it("recognises the unapplied/prepayment portion of a deposit-type receipt that also pays a real deposit invoice", async () => {
    // A receipt with paymentType "deposit" (e.g. security deposit + a bit of rent
    // prepayment mixed on the same receipt) is fetched via a separate query from
    // rent/utility receipts and only its deposit + "mixed non-deposit" allocations were
    // being processed — allocationSummary.unapplied on a deposit-type receipt was
    // silently dropped from both unappliedCredits and paidRent.
    const leaseBundle = await createTestLease({ rentAmount: 17000 });
    const { property, landlord, unit, company } = leaseBundle;
    await createTestChartOfAccounts(company._id);
    await Property.findByIdAndUpdate(property._id, { prepaymentRecognition: "on_receipt" });

    const now = new Date();
    const periodStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const invoiceDate = new Date(periodStart.getTime() + 60 * 1000);
    const dueDate = new Date(periodStart.getTime() + 7 * 24 * 60 * 60 * 1000);

    const depositInvoiceBundle = await createTestInvoice({
      leaseBundle, category: "DEPOSIT_CHARGE", amount: 17000, invoiceDate, dueDate,
    });

    const { receipt } = await createTestReceipt({
      invoiceBundle: depositInvoiceBundle, amount: 22000,
      paymentDate: new Date(periodStart.getTime() + 2 * 60 * 1000),
      allocate: false, paymentType: "deposit",
    });
    receipt.allocations = [
      {
        invoice: depositInvoiceBundle.invoice._id, invoiceNumber: depositInvoiceBundle.invoice.invoiceNumber,
        category: "DEPOSIT_CHARGE", priorityGroup: "deposit", appliedAmount: 17000,
        beforeOutstanding: 17000, afterOutstanding: 0, invoiceDate, dueDate, isPrepayment: false,
      },
      {
        invoice: null, invoiceNumber: "", category: "RENT_CHARGE", priorityGroup: "rent",
        appliedAmount: 5000, beforeOutstanding: 0, afterOutstanding: 0,
        invoiceDate: null, dueDate: null, description: "Rent Prepayment",
        prepaymentLabel: "Rent Prepayment", isPrepayment: true,
      },
    ];
    receipt.allocationSummary = { rent: 0, deposit: 17000, utility: 0, latePenalty: 0, debitNote: 0, other: 0, unapplied: 5000 };
    await receipt.save();

    const statement = await generateLandlordStatement({
      propertyId: String(property._id), landlordId: String(landlord._id),
      statementPeriodStart: periodStart, statementPeriodEnd: new Date(),
    });
    const row = statement.metadata.rows.find((r) => String(r.unitId) === String(unit._id));

    expect(row.totalDepositPaid).toBe(17000);
    // The 5,000 mixed-in prepayment must be recognised — not silently dropped.
    expect(row.unappliedCredits).toBe(5000);
    expect(row.paidRent).toBe(5000);
    expect(statement.metadata.totals.paidRent).toBe(5000);
  }, 60000);

  it("for a self-managing landlord (Property Performance Statement), Bal B/F and Bal C/F show the tenant's TRUE running balance, not the remittance-safe split used for a property-manager statement", async () => {
    // Reproduces VERONICA WANJIRU's exact shape: a two-unit tenant whose prior-period
    // rent was fully prepaid (including a 2-unit-spanning receipt with some genuinely
    // unapplied cash), plus a large pure-overpayment receipt landing IN this period. A
    // property manager needs the remittance-safe split (Bal B/F=0, credit tracked
    // separately) so they never remit money twice or ahead of it being earned. A
    // self-managing landlord has no manager standing between them and the cash — there's
    // nothing to protect — so their statement should show the same real position their
    // own Tenant Statement / Paid & Balance report already show.
    const leaseBundle = await createTestLease({ rentAmount: 12000 });
    const { tenant, unit: unitA, property, landlord, company } = leaseBundle;
    await createTestChartOfAccounts(company._id);
    await Company.findByIdAndUpdate(company._id, { companyMode: "self_managing_landlord" });

    const { unit: unitB } = await createTestUnit({ property, company, rent: 8000 });
    await Tenant.findByIdAndUpdate(tenant._id, { additionalUnits: [unitB._id] });

    const now = new Date();
    const priorPeriodStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const periodStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const invoiceDate = new Date(priorPeriodStart.getTime() + 60 * 1000);
    const dueDate = new Date(priorPeriodStart.getTime() + 7 * 24 * 60 * 60 * 1000);

    const invoiceBundleA = await createTestInvoice({
      leaseBundle, category: "RENT_CHARGE", amount: 12000, invoiceDate, dueDate,
    });
    const invoiceBundleB = await createTestInvoice({
      leaseBundle: { ...leaseBundle, unit: unitB },
      category: "RENT_CHARGE", amount: 8000, invoiceDate, dueDate,
    });

    // Prior-period receipt: 12,000 pays A, 8,000 pays B, 5,000 left unapplied.
    const priorPaymentDate = new Date(priorPeriodStart.getTime() + 2 * 60 * 1000);
    const { receipt: priorReceipt } = await createTestReceipt({
      invoiceBundle: invoiceBundleA, amount: 25000, paymentDate: priorPaymentDate, allocate: false,
    });
    priorReceipt.allocations = [
      {
        invoice: invoiceBundleA.invoice._id, invoiceNumber: invoiceBundleA.invoice.invoiceNumber,
        category: "RENT_CHARGE", priorityGroup: "rent", appliedAmount: 12000, beforeOutstanding: 12000, afterOutstanding: 0,
        invoiceDate, dueDate,
      },
      {
        invoice: invoiceBundleB.invoice._id, invoiceNumber: invoiceBundleB.invoice.invoiceNumber,
        category: "RENT_CHARGE", priorityGroup: "rent", appliedAmount: 8000, beforeOutstanding: 8000, afterOutstanding: 0,
        invoiceDate, dueDate,
      },
    ];
    priorReceipt.allocationSummary = { rent: 20000, deposit: 0, utility: 0, latePenalty: 0, debitNote: 0, other: 0, unapplied: 5000 };
    await priorReceipt.save();
    for (const inv of [invoiceBundleA.invoice, invoiceBundleB.invoice]) {
      inv.outstanding = 0;
      inv.status = "paid";
      await inv.save();
    }

    // This period's own rent invoices (20,000 total) plus a pure-overpayment receipt of
    // 30,000 — a straight, undirected prepayment with no allocation rows at all.
    const thisInvoiceDate = new Date(periodStart.getTime() + 60 * 1000);
    const thisDueDate = new Date(periodStart.getTime() + 7 * 24 * 60 * 60 * 1000);
    await createTestInvoice({
      leaseBundle, category: "RENT_CHARGE", amount: 12000, invoiceDate: thisInvoiceDate, dueDate: thisDueDate,
    });
    await createTestInvoice({
      leaseBundle: { ...leaseBundle, unit: unitB },
      category: "RENT_CHARGE", amount: 8000, invoiceDate: thisInvoiceDate, dueDate: thisDueDate,
    });
    await createTestReceipt({
      invoiceBundle: invoiceBundleA, amount: 30000,
      paymentDate: new Date(periodStart.getTime() + 2 * 60 * 1000),
      allocate: false, paymentType: "rent",
      allocations: [],
      allocationSummary: { rent: 30000, deposit: 0, utility: 0, latePenalty: 0, debitNote: 0, other: 0, unapplied: 0 },
    });

    const statement = await generateLandlordStatement({
      propertyId: String(property._id),
      landlordId: String(landlord._id),
      statementPeriodStart: periodStart,
      statementPeriodEnd: new Date(),
    });

    const row = statement.metadata.rows.find((r) => String(r.tenantId) === String(tenant._id));

    // True running balance: prior debt (20,000) fully repaid + 5,000 left over =
    // -5,000 opening credit — not the remittance-safe 0 a manager statement would show.
    expect(row.balanceBF).toBe(-5000);
    // This period: 20,000 invoiced, 30,000 raw cash received (not capped at 20,000) →
    // closing balance -15,000, matching what a Tenant Statement / Paid & Balance would show.
    expect(row.closingBalance).toBe(-15000);
    expect(row.invoicedRent).toBe(20000);
  }, 60000);

  it("does not leak a bundled deposit payment into the raw Bal C/F / Total Paid — a rent+deposit invoice settled by ONE receipt tagged paymentType 'rent'", async () => {
    // Reproduces the KAILU SQUARE bug: many tenants there pay first month's rent and
    // their security deposit together in a single receipt, which gets tagged
    // paymentType: "rent" as a whole (not "deposit") even though part of it settles a
    // deposit invoice. The raw Bal C/F / Total Paid figures must only count the
    // rent-ledger-relevant portion (13,000) — not the full receipt amount (28,000),
    // which would show every such tenant as sitting on a phantom credit exactly equal
    // to their deposit.
    const leaseBundle = await createTestLease({ rentAmount: 13000 });
    const { property, landlord, unit, company } = leaseBundle;
    await createTestChartOfAccounts(company._id);

    const now = new Date();
    const periodStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const invoiceDate = new Date(periodStart.getTime() + 60 * 1000);
    const dueDate = new Date(periodStart.getTime() + 7 * 24 * 60 * 60 * 1000);

    const rentInvoiceBundle = await createTestInvoice({
      leaseBundle, category: "RENT_CHARGE", amount: 13000, invoiceDate, dueDate,
    });
    const depositInvoiceBundle = await createTestInvoice({
      leaseBundle, category: "DEPOSIT_CHARGE", amount: 15000, invoiceDate, dueDate,
    });

    const { receipt } = await createTestReceipt({
      invoiceBundle: rentInvoiceBundle, amount: 28000,
      paymentDate: new Date(periodStart.getTime() + 2 * 60 * 1000),
      allocate: false, paymentType: "rent",
    });
    receipt.allocations = [
      {
        invoice: rentInvoiceBundle.invoice._id, invoiceNumber: rentInvoiceBundle.invoice.invoiceNumber,
        category: "RENT_CHARGE", priorityGroup: "rent", appliedAmount: 13000,
        beforeOutstanding: 13000, afterOutstanding: 0, invoiceDate, dueDate,
      },
      {
        invoice: depositInvoiceBundle.invoice._id, invoiceNumber: depositInvoiceBundle.invoice.invoiceNumber,
        category: "DEPOSIT_CHARGE", priorityGroup: "deposit", appliedAmount: 15000,
        beforeOutstanding: 15000, afterOutstanding: 0, invoiceDate, dueDate,
      },
    ];
    receipt.allocationSummary = { rent: 13000, deposit: 15000, utility: 0, latePenalty: 0, debitNote: 0, other: 0, unapplied: 0 };
    await receipt.save();

    const statement = await generateLandlordStatement({
      propertyId: String(property._id), landlordId: String(landlord._id),
      statementPeriodStart: periodStart, statementPeriodEnd: new Date(),
    });
    const row = statement.metadata.rows.find((r) => String(r.unitId) === String(unit._id));

    expect(row.invoicedRent).toBe(13000);
    expect(row.paidRent).toBe(13000);
    expect(row.totalDepositInvoiced).toBe(15000);
    expect(row.totalDepositPaid).toBe(15000);
    // Total Paid is the grand total (rent + deposit) — 28,000, matching what a Tenant
    // Statement calls "Total Received". Bal C/F itself stays rent-ledger-only (deposit
    // fully settled here, so it doesn't move) — the bug this test guards against was
    // Bal C/F itself going to -15000, not Total Paid excluding the deposit.
    expect(row.totalPaid).toBe(28000);
    expect(row.closingBalance).toBe(0);
  }, 60000);

  it("seeds Bal B/F from the prior PROCESSED statement's snapshot, not zero (KAHAWA WEST regression)", async () => {
    // Reproduces the bug: once a statement is actually PROCESSED (not merely approved —
    // see the next test), the NEXT statement's invoicesBefore/receiptsBefore only cover
    // the gap since that cut-off (not full history) — the raw Bal B/F must be seeded from
    // the processed statement's own LandlordStatementTenantBalance snapshot, the same way
    // the (now-superseded) recognition-based balanceBF field always correctly was.
    // Without that seed, every tenant with a carried balance silently shows Bal B/F = 0 in
    // the next statement.
    const leaseBundle = await createTestLease({ rentAmount: 12000 });
    const { tenant, unit, property, landlord, company } = leaseBundle;
    await createTestChartOfAccounts(company._id);

    const now = new Date();
    const approvedPeriodStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const approvedPeriodEnd = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999);
    const nextPeriodStart = new Date(now.getFullYear(), now.getMonth(), 1);

    // The approved statement itself doesn't need real transactions behind it — only its
    // snapshot row matters for seeding the next statement's opening balance.
    const approvedStatement = await LandlordStatement.create({
      business: company._id,
      property: property._id,
      landlord: landlord._id,
      periodStart: approvedPeriodStart,
      periodEnd: approvedPeriodEnd,
      statementNumber: `STMT-TEST-${Date.now()}`,
      status: "approved",
      approvedAt: approvedPeriodEnd,
    });
    await LandlordStatementTenantBalance.create({
      business: company._id,
      property: property._id,
      landlord: landlord._id,
      statement: approvedStatement._id,
      periodEnd: approvedPeriodEnd,
      tenant: tenant._id,
      unit: unit._id,
      tenantKey: `${unit._id}:${tenant._id}`,
      balanceCF: 13700,
    });
    // The snapshot alone isn't enough any more — Bal B/F seeding now requires a
    // ProcessedStatement referencing this approved statement as its source, since that's
    // the same cut-off that governs period-boundary continuity (previousCutoffAt).
    await createTestProcessedStatement({
      property, landlord, company,
      periodStart: approvedPeriodStart, periodEnd: approvedPeriodEnd,
      sourceStatement: approvedStatement._id, cutoffAt: approvedPeriodEnd, status: "paid",
    });

    // The unpaid rent that snapshot carried — a snapshot always comes from real records, and
    // since Dec 2026 Bal B/F is checked against them (prior-period adjustment if they differ)
    await createTestInvoice({
      leaseBundle, category: "RENT_CHARGE", amount: 13700,
      invoiceDate: new Date(approvedPeriodStart.getTime() + 60 * 1000),
      dueDate: new Date(approvedPeriodStart.getTime() + 7 * 24 * 60 * 60 * 1000),
    });
    // This period's own rent invoice — deliberately left unpaid, so Bal C/F should be
    // exactly the carried balance plus this period's fresh invoice.
    await createTestInvoice({
      leaseBundle, category: "RENT_CHARGE", amount: 12000,
      invoiceDate: new Date(nextPeriodStart.getTime() + 60 * 1000),
      dueDate: new Date(nextPeriodStart.getTime() + 7 * 24 * 60 * 60 * 1000),
    });

    const statement = await generateLandlordStatement({
      propertyId: String(property._id), landlordId: String(landlord._id),
      statementPeriodStart: nextPeriodStart, statementPeriodEnd: new Date(),
    });
    const row = statement.metadata.rows.find((r) => String(r.unitId) === String(unit._id));

    expect(row.balanceBF).toBe(13700);
    expect(row.frozenBalanceBF).toBe(13700);
    expect(row.priorPeriodAdjustment).toBe(0);
    expect(row.closingBalance).toBe(13700 + 12000);
  }, 60000);

  it("does NOT seed Bal B/F from a statement that's merely APPROVED but never PROCESSED", async () => {
    // The other half of the fix above: Approving a statement no longer freezes anything
    // by itself. A statement can sit Approved for days without being Processed — until it
    // is, the next statement must recompute its opening balance from full history rather
    // than trusting a snapshot nobody has actually closed out yet.
    const leaseBundle = await createTestLease({ rentAmount: 12000 });
    const { tenant, unit, property, landlord, company } = leaseBundle;
    await createTestChartOfAccounts(company._id);

    const now = new Date();
    const approvedPeriodStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const approvedPeriodEnd = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999);
    const nextPeriodStart = new Date(now.getFullYear(), now.getMonth(), 1);

    const approvedStatement = await LandlordStatement.create({
      business: company._id,
      property: property._id,
      landlord: landlord._id,
      periodStart: approvedPeriodStart,
      periodEnd: approvedPeriodEnd,
      statementNumber: `STMT-TEST-${Date.now()}`,
      status: "approved",
      approvedAt: approvedPeriodEnd,
    });
    await LandlordStatementTenantBalance.create({
      business: company._id,
      property: property._id,
      landlord: landlord._id,
      statement: approvedStatement._id,
      periodEnd: approvedPeriodEnd,
      tenant: tenant._id,
      unit: unit._id,
      tenantKey: `${unit._id}:${tenant._id}`,
      balanceCF: 13700,
    });
    // Deliberately NO createTestProcessedStatement call here.

    await createTestInvoice({
      leaseBundle, category: "RENT_CHARGE", amount: 12000,
      invoiceDate: new Date(nextPeriodStart.getTime() + 60 * 1000),
      dueDate: new Date(nextPeriodStart.getTime() + 7 * 24 * 60 * 60 * 1000),
    });

    const statement = await generateLandlordStatement({
      propertyId: String(property._id), landlordId: String(landlord._id),
      statementPeriodStart: nextPeriodStart, statementPeriodEnd: new Date(),
    });
    const row = statement.metadata.rows.find((r) => String(r.unitId) === String(unit._id));

    expect(row.balanceBF).toBe(0);
    expect(row.closingBalance).toBe(12000);
  }, 60000);

  it("recovers a balance stranded on a tenant's OLD unit after a mid-tenancy unit transfer (PHANE MONGINA regression)", async () => {
    // A tenant who transfers to a new unit leaves their prior balance seeded under the OLD
    // unit's snapshot key (`oldUnitId:tenantId`) — if nothing ever posts to the old unit
    // again, that key is never looked up by ensureRow for the new period (which only ever
    // seeds the tenant's CURRENT unit), so the balance is silently dropped rather than
    // merely delayed. recoverStrandedUnitTransferBalances must fold it onto the tenant's
    // current-unit row instead.
    const leaseBundle = await createTestLease({ rentAmount: 12000 });
    const { tenant, unit, property, landlord, company } = leaseBundle;
    await createTestChartOfAccounts(company._id);
    const { unit: oldUnit } = await createTestUnit({ property, company, rent: 12000 });

    const now = new Date();
    const approvedPeriodStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const approvedPeriodEnd = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999);
    const nextPeriodStart = new Date(now.getFullYear(), now.getMonth(), 1);

    const approvedStatement = await LandlordStatement.create({
      business: company._id,
      property: property._id,
      landlord: landlord._id,
      periodStart: approvedPeriodStart,
      periodEnd: approvedPeriodEnd,
      statementNumber: `STMT-TEST-${Date.now()}`,
      status: "approved",
      approvedAt: approvedPeriodEnd,
    });
    // The tenant's balance as of the prior (processed) period was snapshotted against the
    // OLD unit — they were still living there when that statement was generated.
    await LandlordStatementTenantBalance.create({
      business: company._id,
      property: property._id,
      landlord: landlord._id,
      statement: approvedStatement._id,
      periodEnd: approvedPeriodEnd,
      tenant: tenant._id,
      unit: oldUnit._id,
      tenantKey: `${oldUnit._id}:${tenant._id}`,
      balanceCF: -1250,
    });
    await createTestProcessedStatement({
      property, landlord, company,
      periodStart: approvedPeriodStart, periodEnd: approvedPeriodEnd,
      sourceStatement: approvedStatement._id, cutoffAt: approvedPeriodEnd, status: "paid",
    });
    // The credit that snapshot carried: 1,250 paid in advance on the old unit
    const creditPaidOn = new Date(approvedPeriodStart.getTime() + 2 * 24 * 60 * 60 * 1000);
    const { receipt: creditReceipt } = await createTestReceipt({
      invoiceBundle: { ...leaseBundle, unit: oldUnit, invoice: { _id: null, amount: 1250 } },
      amount: 1250, allocate: false, paymentType: "rent", paymentDate: creditPaidOn,
    });
    // recorded back then, as a real receipt would be
    await creditReceipt.collection.updateOne({ _id: creditReceipt._id }, { $set: { createdAt: creditPaidOn, updatedAt: creditPaidOn, confirmedAt: creditPaidOn, recordDate: creditPaidOn } });

    // By this period, the tenant has transferred: their `unit` field (from createTestLease)
    // already points at the NEW unit, and this period's only activity is a fresh invoice
    // against that new unit — nothing ever posts to the old unit again.
    await createTestInvoice({
      leaseBundle, category: "RENT_CHARGE", amount: 12000,
      invoiceDate: new Date(nextPeriodStart.getTime() + 60 * 1000),
      dueDate: new Date(nextPeriodStart.getTime() + 7 * 24 * 60 * 60 * 1000),
    });

    const statement = await generateLandlordStatement({
      propertyId: String(property._id), landlordId: String(landlord._id),
      statementPeriodStart: nextPeriodStart, statementPeriodEnd: new Date(),
    });
    const newUnitRow = statement.metadata.rows.find((r) => String(r.unitId) === String(unit._id));
    const oldUnitRow = statement.metadata.rows.find((r) => String(r.unitId) === String(oldUnit._id));

    expect(newUnitRow.balanceBF).toBe(-1250);
    expect(newUnitRow.closingBalance).toBe(-1250 + 12000);
    // The old unit is vacant this period (nobody else assigned yet) — it must show as an
    // ordinary empty VACANT row, not carry the stranded balance a second time.
    expect(oldUnitRow.balanceBF).toBe(0);
    expect(oldUnitRow.closingBalance).toBe(0);
  }, 60000);

  // Regression test for the landlord-direct-payment recovery gap: a lease fee (manager's own
  // income by default — incomeRules.leaseFeeBeneficiary defaults to "manager") settled through
  // a landlord-held deposit (paidDirectToLandlord) never reached the manager; this must now be
  // automatically recovered from the landlord's remittance this period.
  it("recovers manager-owned lease-fee income from the landlord's remittance when paid direct-to-landlord", async () => {
    const leaseBundle = await createTestLease({ rentAmount: 12000 });
    const { property, landlord, company } = leaseBundle;
    await createTestChartOfAccounts(company._id);

    const now = new Date();
    const periodStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const invoiceDate = periodStart;
    const paymentDate = new Date(periodStart.getTime() + 60 * 1000);

    const invoiceBundle = await createTestInvoice({
      leaseBundle,
      category: "OTHER_CHARGE",
      amount: 3000,
      invoiceDate,
      dueDate: new Date(periodStart.getTime() + 7 * 24 * 60 * 60 * 1000),
      metadata: { billItemKey: "lease_fee" },
    });

    await createTestReceipt({
      invoiceBundle,
      amount: 3000,
      paymentDate,
      allocate: true,
      isConfirmed: true,
      paymentMethod: "deposit_applied",
      paidDirectToLandlord: true,
      cashbook: "",
    });

    const statement = await generateLandlordStatement({
      propertyId: String(property._id),
      landlordId: String(landlord._id),
      statementPeriodStart: periodStart,
      statementPeriodEnd: new Date(),
    });

    const recoveryRow = statement.metadata.deductionRows.find(
      (row) => row.category === "other_charge" && row.amount === 3000
    );
    expect(recoveryRow).toBeTruthy();
    expect(recoveryRow.description).toMatch(/Recovered manager income/);
    expect(statement.metadata.summary.extraDeductions).toBeGreaterThanOrEqual(3000);
    // Never an addition — this money was never the landlord's to forward in the first place.
    expect(statement.metadata.additionRows.some((row) => row.amount === 3000)).toBe(false);
  }, 60000);

  // Exit charges (move-out repairs/damages raised by the Deposit Settlement flow) always
  // deduct from the landlord's remittance when settled from a landlord-held deposit, even
  // though chargeOwner is "landlord" — the manager still has to front the cash to pay a
  // contractor, since the landlord's deposit funds aren't in the manager's cashbook.
  it("withholds move-out exit-charge funds from the landlord's remittance when the deposit was landlord-held", async () => {
    const leaseBundle = await createTestLease({ rentAmount: 12000 });
    const { property, landlord, company } = leaseBundle;
    await createTestChartOfAccounts(company._id);

    const now = new Date();
    const periodStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const invoiceDate = periodStart;
    const paymentDate = new Date(periodStart.getTime() + 60 * 1000);

    const invoiceBundle = await createTestInvoice({
      leaseBundle,
      category: "OTHER_CHARGE",
      amount: 2500,
      invoiceDate,
      dueDate: new Date(periodStart.getTime() + 7 * 24 * 60 * 60 * 1000),
      description: "Painting & Repairs",
      metadata: { depositSettlement: true, moveOutCharge: true, chargeOwner: "landlord", includeInLandlordStatement: true },
    });

    await createTestReceipt({
      invoiceBundle,
      amount: 2500,
      paymentDate,
      allocate: true,
      isConfirmed: true,
      paymentMethod: "deposit_applied",
      paidDirectToLandlord: true,
      cashbook: "",
    });

    const statement = await generateLandlordStatement({
      propertyId: String(property._id),
      landlordId: String(landlord._id),
      statementPeriodStart: periodStart,
      statementPeriodEnd: new Date(),
    });

    const withheldRow = statement.metadata.deductionRows.find(
      (row) => row.category === "other_charge" && row.amount === 2500
    );
    expect(withheldRow).toBeTruthy();
    expect(withheldRow.description).toMatch(/Withheld for move-out charge/);
  }, 60000);

  // The same landlord-owned exit charge, collected NORMALLY (cash into the manager's own
  // account, not through a landlord-held deposit) must become an addition instead — the
  // manager is holding cash that belongs to the landlord and needs to forward it.
  it("adds a landlord-owned exit charge to the landlord's remittance when collected normally", async () => {
    const leaseBundle = await createTestLease({ rentAmount: 12000 });
    const { property, landlord, company } = leaseBundle;
    await createTestChartOfAccounts(company._id);

    const now = new Date();
    const periodStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const invoiceDate = periodStart;
    const paymentDate = new Date(periodStart.getTime() + 60 * 1000);

    const invoiceBundle = await createTestInvoice({
      leaseBundle,
      category: "OTHER_CHARGE",
      amount: 1800,
      invoiceDate,
      dueDate: new Date(periodStart.getTime() + 7 * 24 * 60 * 60 * 1000),
      description: "Cleaning fee",
      metadata: { depositSettlement: true, moveOutCharge: true, chargeOwner: "landlord", includeInLandlordStatement: true },
    });

    await createTestReceipt({
      invoiceBundle,
      amount: 1800,
      paymentDate,
      allocate: true,
      isConfirmed: true,
    });

    const statement = await generateLandlordStatement({
      propertyId: String(property._id),
      landlordId: String(landlord._id),
      statementPeriodStart: periodStart,
      statementPeriodEnd: new Date(),
    });

    const additionRow = statement.metadata.additionRows.find((row) => row.amount === 1800);
    expect(additionRow).toBeTruthy();
    expect(statement.metadata.deductionRows.some((row) => row.amount === 1800)).toBe(false);
  }, 60000);

  // A Payment Voucher linked (via sourceInvoice) back to a move-out charge that already had
  // its cost recovered at settlement time must not deduct the landlord's remittance again.
  it("excludes a payment voucher linked to an already-recovered move-out charge from deductions", async () => {
    const leaseBundle = await createTestLease({ rentAmount: 12000 });
    const { property, landlord, company } = leaseBundle;
    await createTestChartOfAccounts(company._id);

    const now = new Date();
    const periodStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const invoiceDate = periodStart;
    const paymentDate = new Date(periodStart.getTime() + 60 * 1000);

    const invoiceBundle = await createTestInvoice({
      leaseBundle,
      category: "OTHER_CHARGE",
      amount: 2500,
      invoiceDate,
      dueDate: new Date(periodStart.getTime() + 7 * 24 * 60 * 60 * 1000),
      description: "Painting & Repairs",
      metadata: { depositSettlement: true, moveOutCharge: true, chargeOwner: "landlord", includeInLandlordStatement: true },
    });

    await createTestReceipt({
      invoiceBundle,
      amount: 2500,
      paymentDate,
      allocate: true,
      isConfirmed: true,
      paymentMethod: "deposit_applied",
      paidDirectToLandlord: true,
      cashbook: "",
    });

    // The manager later pays a contractor out of the funds withheld above — linked back to
    // the same invoice so it isn't double-deducted.
    await PaymentVoucher.create({
      voucherNo: `PV-TEST-${Date.now()}`,
      category: "landlord_maintenance",
      status: "paid",
      business: company._id,
      property: property._id,
      landlord: landlord._id,
      amount: 2500,
      dueDate: paymentDate,
      paidDate: paymentDate,
      narration: "Painter — move-out repairs",
      sourceInvoice: invoiceBundle.invoice._id,
    });

    const statement = await generateLandlordStatement({
      propertyId: String(property._id),
      landlordId: String(landlord._id),
      statementPeriodStart: periodStart,
      statementPeriodEnd: new Date(),
    });

    // Exactly one deduction for this amount — from the recovery at settlement time, not
    // a second one from the linked voucher.
    const matchingDeductions = statement.metadata.deductionRows.filter((row) => row.amount === 2500);
    expect(matchingDeductions).toHaveLength(1);
    expect(matchingDeductions[0].description).toMatch(/Withheld for move-out charge/);
  }, 60000);
});
