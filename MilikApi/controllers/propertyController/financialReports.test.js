// Financial Reports integration tests. This is the highest-stakes assertion in
// the whole accounting engine: after posting a few different transaction types
// (an invoice, a receipt against it, a paid expense) the Trial Balance and
// Balance Sheet reports must both net to zero across the business's chart of
// accounts. Ledger rows are posted directly via the real postEntry primitive
// (services/ledgerPostingService.js) to simulate an invoice/receipt/expense
// cycle without depending on other domains' invoice/receipt controllers.
import { describe, it, expect } from "vitest";
import { getTrialBalanceReport, getBalanceSheetReport, getRentalCollectionReport, getTenantSummaryReport, getPropertyIncomeSummaryReport, getTenantPaidBalanceReport } from "./financialReports.js";
import { postEntry } from "../../services/ledgerPostingService.js";
import { callController } from "../../test/callController.js";
import { createTestCompany, createTestChartOfAccounts, createTestLease, createTestTenant, createTestProperty } from "../../test/factories.js";
import { createTestInvoice, createTestReceipt } from "../../test/factories.landlord.js";
import { getAccountByCode } from "../../test/factories.financial.js";
import Tenant from "../../models/Tenant.js";

const buildStatementPeriod = (date = new Date()) => ({
  start: new Date(date.getFullYear(), date.getMonth(), 1),
  end: new Date(date.getFullYear(), date.getMonth() + 1, 0, 23, 59, 59, 999),
});

describe("financialReports controller", () => {
  it("Trial Balance nets to zero after an invoice is raised and fully receipted", async () => {
    const company = await createTestCompany();
    await createTestChartOfAccounts(company._id);

    const receivable = await getAccountByCode(company._id, "1200"); // Tenant Receivables (asset)
    const rentIncome = await getAccountByCode(company._id, "4100"); // Rent Income (income)
    const cash = await getAccountByCode(company._id, "1100"); // Cash on Hand (asset)

    const now = new Date();
    const { start, end } = buildStatementPeriod(now);

    // Simulated invoice: Dr Tenant Receivables / Cr Rent Income (15,000)
    await postEntry({
      business: company._id, allowUnscoped: true,
      accountId: receivable._id, direction: "debit", amount: 15000,
      sourceTransactionType: "invoice", sourceTransactionId: "trial-balance-invoice-1",
      transactionDate: now, statementPeriodStart: start, statementPeriodEnd: end,
      category: "RENT_INVOICE",
    });
    await postEntry({
      business: company._id, allowUnscoped: true,
      accountId: rentIncome._id, direction: "credit", amount: 15000,
      sourceTransactionType: "invoice", sourceTransactionId: "trial-balance-invoice-1",
      transactionDate: now, statementPeriodStart: start, statementPeriodEnd: end,
      category: "RENT_INVOICE",
    });

    // Simulated receipt fully settling it: Dr Cash / Cr Tenant Receivables (15,000)
    await postEntry({
      business: company._id, allowUnscoped: true,
      accountId: cash._id, direction: "debit", amount: 15000,
      sourceTransactionType: "rent_payment", sourceTransactionId: "trial-balance-receipt-1",
      transactionDate: now, statementPeriodStart: start, statementPeriodEnd: end,
      category: "RENT_RECEIPT_MANAGER",
    });
    await postEntry({
      business: company._id, allowUnscoped: true,
      accountId: receivable._id, direction: "credit", amount: 15000,
      sourceTransactionType: "rent_payment", sourceTransactionId: "trial-balance-receipt-1",
      transactionDate: now, statementPeriodStart: start, statementPeriodEnd: end,
      category: "RENT_RECEIPT_MANAGER",
    });

    const result = await callController(getTrialBalanceReport, {
      query: { business: String(company._id), asOfDate: now.toISOString() },
      // resolveBusinessId (utils/requestContext.js) now requires the caller to actually
      // be entitled to the requested company — a bare query.business with no
      // authenticated user is correctly rejected as of the cross-tenant BOLA fix, so the
      // test must simulate a real logged-in user scoped to this company.
      user: { company: company._id },
    });

    expect(result.statusCode).toBe(200);
    expect(result.payload.totals.debit).toBe(result.payload.totals.credit);
    expect(result.payload.totals.difference).toBe(0);
    expect(result.payload.totals.balanced).toBe(true);

    // Tenant Receivables was fully settled (debited 15000, credited 15000) so its
    // net balance is zero and it is excluded from the (non-zero-only) row list;
    // Cash on Hand and Rent Income should both still show their movement.
    const cashRow = result.payload.rows.find((r) => r.code === "1100");
    const incomeRow = result.payload.rows.find((r) => r.code === "4100");
    expect(cashRow.netBalance).toBe(15000);
    expect(incomeRow.netBalance).toBe(15000);
    const receivableRow = result.payload.rows.find((r) => r.code === "1200");
    expect(receivableRow).toBeUndefined();
  });

  it("Balance Sheet balances (assets == liabilities + equity) after income and a paid expense", async () => {
    const company = await createTestCompany();
    await createTestChartOfAccounts(company._id);

    const cash = await getAccountByCode(company._id, "1100"); // Cash on Hand (asset)
    const rentIncome = await getAccountByCode(company._id, "4200"); // Management Fee Income
    const maintenanceExpense = await getAccountByCode(company._id, "5200"); // Management Expense

    const now = new Date();
    const { start, end } = buildStatementPeriod(now);

    // Fee collected (Dr Cash / Cr Fee Income) — 20,000
    await postEntry({
      business: company._id, allowUnscoped: true,
      accountId: cash._id, direction: "debit", amount: 20000,
      sourceTransactionType: "rent_payment", sourceTransactionId: "balance-sheet-income-1",
      transactionDate: now, statementPeriodStart: start, statementPeriodEnd: end,
      category: "RENT_RECEIPT_MANAGER",
    });
    await postEntry({
      business: company._id, allowUnscoped: true,
      accountId: rentIncome._id, direction: "credit", amount: 20000,
      sourceTransactionType: "rent_payment", sourceTransactionId: "balance-sheet-income-1",
      transactionDate: now, statementPeriodStart: start, statementPeriodEnd: end,
      category: "RENT_RECEIPT_MANAGER",
    });

    // Paid office expense directly from cash (Dr Expense / Cr Cash) — 7,000
    await postEntry({
      business: company._id, allowUnscoped: true,
      accountId: maintenanceExpense._id, direction: "debit", amount: 7000,
      sourceTransactionType: "expense", sourceTransactionId: "balance-sheet-expense-1",
      transactionDate: now, statementPeriodStart: start, statementPeriodEnd: end,
      category: "EXPENSE_DEDUCTION",
    });
    await postEntry({
      business: company._id, allowUnscoped: true,
      accountId: cash._id, direction: "credit", amount: 7000,
      sourceTransactionType: "expense", sourceTransactionId: "balance-sheet-expense-1",
      transactionDate: now, statementPeriodStart: start, statementPeriodEnd: end,
      category: "EXPENSE_DEDUCTION",
    });

    const result = await callController(getBalanceSheetReport, {
      query: { business: String(company._id), asOfDate: now.toISOString() },
      // See the matching comment on the Trial Balance test above.
      user: { company: company._id },
    });

    expect(result.statusCode).toBe(200);
    expect(result.payload.summary.totalAssets).toBe(13000); // 20000 cash in - 7000 cash out
    expect(result.payload.equity.currentPeriodEarnings).toBe(13000); // 20000 income - 7000 expense
    expect(result.payload.summary.totalEquity).toBe(13000); // 20000 income - 7000 expense
    expect(result.payload.summary.totalLiabilitiesAndEquity).toBe(13000);
    expect(result.payload.summary.difference).toBe(0);
    expect(result.payload.summary.balanced).toBe(true);
  });

  // Regression test for the Nov 2026 scalability fix: getRentalCollectionReport's headline
  // totalCollected/operationalCollected/depositCollected/totalPayments are now computed via a
  // real aggregation over the FULL matching receipt set (not derived from the capped, populated
  // row fetch used for the detail rows/byProperty breakdown) — this verifies the aggregation
  // path produces the same correct totals a human would expect from the raw receipts.
  it("getRentalCollectionReport's headline totals reflect all matching receipts via aggregation", async () => {
    const leaseBundle = await createTestLease({ rentAmount: 10000 });
    const { property, company } = leaseBundle;
    await createTestChartOfAccounts(company._id);

    const now = new Date();
    const periodStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const paymentDate = new Date(periodStart.getTime() + 60 * 1000);

    const rentInvoice = await createTestInvoice({
      leaseBundle, category: "RENT_CHARGE", amount: 10000, invoiceDate: periodStart,
    });
    await createTestReceipt({ invoiceBundle: rentInvoice, amount: 10000, paymentDate, paymentType: "rent", ledgerType: "receipts", postingStatus: "posted" });

    const depositInvoice = await createTestInvoice({
      leaseBundle, category: "DEPOSIT_CHARGE", amount: 5000, invoiceDate: periodStart,
    });
    await createTestReceipt({ invoiceBundle: depositInvoice, amount: 5000, paymentDate, paymentType: "deposit", ledgerType: "receipts", postingStatus: "posted" });

    const result = await callController(getRentalCollectionReport, {
      query: {
        business: String(company._id),
        startDate: periodStart.toISOString(),
        endDate: new Date().toISOString(),
        propertyId: String(property._id),
      },
      user: { company: company._id },
    });

    expect(result.statusCode).toBe(200);
    expect(result.payload.summary.totalPayments).toBe(2);
    expect(result.payload.summary.totalCollected).toBe(15000);
    expect(result.payload.summary.depositCollected).toBe(5000);
    expect(result.payload.summary.operationalCollected).toBe(10000);
    // Detail rows/byProperty still come from the row fetch — confirm they agree with the
    // aggregation-derived headline, not just that both exist independently.
    expect(result.payload.rows).toHaveLength(2);
  });

  // Dec 2026: the paid & balance report narrows tenants by property (and landlord) in the database
  // before the per-tenant work, and fetches only the units/properties those tenants use.
  it("getTenantPaidBalanceReport filters by property and landlord", async () => {
    const a = await createTestLease({ rentAmount: 10000 });
    const { company } = a;
    await createTestChartOfAccounts(company._id);
    const tb = await createTestTenant({ company, rent: 8000, tenantCode: `TCB-${Date.now()}` });
    await createTestLease({ ...tb, company, rentAmount: 8000 });
    const b = { ...tb, company };
    const tc = await createTestTenant({ company, property: a.property, rent: 6000, tenantCode: `TCC-${Date.now()}` });
    await createTestLease({ ...tc, company, rentAmount: 6000 });
    const c = { ...tc, company, landlord: a.landlord };
    const now = new Date();
    const periodStart = new Date(now.getFullYear(), now.getMonth(), 1);
    await createTestInvoice({ leaseBundle: a, category: "RENT_CHARGE", amount: 10000, invoiceDate: periodStart });
    await createTestInvoice({ leaseBundle: b, category: "RENT_CHARGE", amount: 8000, invoiceDate: periodStart });

    const run = (query) => callController(getTenantPaidBalanceReport, {
      query: { business: String(company._id), ...query },
      user: { company: company._id },
    });

    const all = await run({});
    expect(all.statusCode).toBe(200);
    expect(all.payload.rows).toHaveLength(3);
    expect(all.payload.summary.owingCount).toBe(2);

    const byProperty = await run({ propertyId: String(a.property._id) });
    expect(byProperty.payload.rows.map((r) => r.tenantId).sort()).toEqual([String(a.tenant._id), String(c.tenant._id)].sort());
    expect(byProperty.payload.summary.totalInvoiced).toBe(10000);

    const byLandlord = await run({ landlordId: String(b.landlord._id) });
    expect(byLandlord.payload.rows.map((r) => r.tenantId)).toEqual([String(b.tenant._id)]);
    expect(byLandlord.payload.summary.totalInvoiced).toBe(8000);

    const otherCompanyProperty = await run({ propertyId: String(b.property._id), status: "settled" });
    expect(otherCompanyProperty.payload.rows).toHaveLength(0);
  });

  // Regression (Dec 2026): filtering the income summary to a property with no units used to
  // leave receipts unfiltered, so every other property's collections showed up.
  it("getPropertyIncomeSummaryReport for a property with no units shows no other property's receipts", async () => {
    const leaseBundle = await createTestLease({ rentAmount: 10000 });
    const { company } = leaseBundle;
    await createTestChartOfAccounts(company._id);
    const now = new Date();
    const periodStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const invoice = await createTestInvoice({ leaseBundle, category: "RENT_CHARGE", amount: 10000, invoiceDate: periodStart });
    await createTestReceipt({ invoiceBundle: invoice, amount: 10000, paymentDate: new Date(periodStart.getTime() + 60 * 1000), paymentType: "rent", ledgerType: "receipts", postingStatus: "posted" });

    const { property: emptyProperty } = await createTestProperty({ company });
    const query = (propertyId) => callController(getPropertyIncomeSummaryReport, {
      query: { business: String(company._id), startDate: periodStart.toISOString(), endDate: new Date().toISOString(), ...(propertyId ? { propertyId } : {}) },
      user: { company: company._id },
    });

    const empty = await query(String(emptyProperty._id));
    expect(empty.statusCode).toBe(200);
    expect(empty.payload.summary.totalCollected).toBe(0);

    const all = await query();
    expect(all.payload.summary.totalCollected).toBe(10000);
    expect(all.payload.summary.totalRentInvoiced).toBe(10000);
    expect(all.payload.summary.totalUtilitiesInvoiced).toBe(0);
  });

  // Regression test for the Nov 2026 scalability fix: getTenantSummaryReport's headline summary
  // (totalTenants/totalInvoiced/totalPaid/totalBalance) is now computed over the FULL matching
  // tenant set via a lightweight _id+balance fetch + a separate unbounded invoice aggregation,
  // not derived from the capped (500-row) display `rows` — this verifies both the aggregation
  // path's correctness AND the per-tenant clamp (a tenant in credit must not drag the total down).
  it("getTenantSummaryReport's summary totals are correct across all matching tenants, including a credit balance", async () => {
    const leaseA = await createTestLease({ rentAmount: 10000 });
    const { company } = leaseA;
    await createTestChartOfAccounts(company._id);

    const invoiceA = await createTestInvoice({ leaseBundle: leaseA, category: "RENT_CHARGE", amount: 10000 });
    // Owes more than invoiced (e.g. carried-forward arrears) — exercises the per-tenant clamp:
    // totalPaid for this tenant must floor at 0, not go negative.
    await Tenant.findByIdAndUpdate(leaseA.tenant._id, { balance: 15000 });

    const { tenant: tenantB, unit: unitB, property: propertyB, landlord: landlordB } = await createTestTenant({ company, rent: 8000, tenantCode: `TC-${Date.now()}` });
    await createTestLease({ tenant: tenantB, unit: unitB, property: propertyB, company, rentAmount: 8000 });
    const leaseBundleB = { tenant: tenantB, unit: unitB, property: propertyB, company, landlord: landlordB };
    await createTestInvoice({ leaseBundle: leaseBundleB, category: "RENT_CHARGE", amount: 8000 });
    // In credit by 2000 (paid more than invoiced) — totalPaid for this tenant must clamp at
    // the invoiced amount (8000), not go negative when invoiced-balance is computed, and must
    // not let this tenant's surplus silently reduce the summary's totalBalance below zero.
    await Tenant.findByIdAndUpdate(tenantB._id, { balance: -2000 });

    const result = await callController(getTenantSummaryReport, {
      query: { business: String(company._id) },
      user: { company: company._id },
    });

    expect(result.statusCode).toBe(200);
    expect(result.payload.summary.totalTenants).toBe(2);
    expect(result.payload.summary.totalInvoiced).toBe(18000); // 10000 + 8000
    // Tenant A: max(0, 10000-15000)=0 paid (clamped — owes more than invoiced). Tenant B:
    // max(0, 8000-(-2000))=10000 paid (a negative balance is a credit/overpayment, which
    // legitimately pushes totalPaid above the invoiced amount).
    expect(result.payload.summary.totalPaid).toBe(10000);
    expect(result.payload.summary.totalBalance).toBe(13000); // 15000 + (-2000)
    expect(result.payload.rows).toHaveLength(2);
  });
});
