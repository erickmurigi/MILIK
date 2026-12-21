// Moved-out tenants on the landlord statement (Dec 2026, GREAT LANSBA HAAKI 425 case).
//  - A tenant who moved out keeps their own "(moved out)" row while money is still on their account:
//    they used to be folded into the unit's VACANT row, which lost their carried balance and was then
//    deleted outright (with everything counted on it) the moment the new tenant's first payment landed.
//  - Once their account is settled they drop off.
//  - A payment moved to other bills after the landlord was paid opens as its passed-on use, so this
//    month's take-back cancels against it (the live opening balance used to leave it out).
import { describe, it, expect } from "vitest";
import { generateLandlordStatement } from "./landlordStatementService.js";
import { writeStatementTenantBalanceSnapshots } from "./statementSnapshotService.js";
import { createTestLease, createTestTenant, createTestChartOfAccounts } from "../test/factories.js";
import { createTestInvoice, createTestReceipt, createTestProcessedStatement } from "../test/factories.landlord.js";
import LandlordStatement from "../models/LandlordStatement.js";
import LandlordStatementTenantBalance from "../models/LandlordStatementTenantBalance.js";
import RentPayment from "../models/RentPayment.js";
import TenantInvoice from "../models/TenantInvoice.js";
import Tenant from "../models/Tenant.js";

const months = () => {
  const now = new Date();
  const y = now.getFullYear(), m = now.getMonth();
  return { y, m, prevStart: new Date(y, m - 1, 1), prevEnd: new Date(y, m, 0, 23, 59, 59, 999), curStart: new Date(y, m, 1) };
};

const rowAddsUp = (row) =>
  Math.round((row.balanceBF + row.invoicedRent + row.totalUtilityInvoiced + row.invoicedTax - row.received) * 100) / 100 === row.closingBalance;

// Generates last month, then approves + processes it with each tenant's closing balance frozen
const closeLastMonth = async ({ leaseBundle, prevStart, prevEnd }) => {
  const { property, landlord, company } = leaseBundle;
  const prev = await generateLandlordStatement({ propertyId: String(property._id), landlordId: String(landlord._id), statementPeriodStart: prevStart, statementPeriodEnd: prevEnd });
  const stmt = await LandlordStatement.create({ business: company._id, property: property._id, landlord: landlord._id, periodStart: prevStart, periodEnd: prevEnd, statementNumber: `S-${Date.now()}-${Math.random()}`, status: "approved", approvedAt: prevEnd });
  await LandlordStatementTenantBalance.insertMany(
    prev.metadata.rows.filter((r) => r.tenantId).map((r) => ({
      business: company._id, property: property._id, landlord: landlord._id, statement: stmt._id, periodEnd: prevEnd,
      tenant: r.tenantId, unit: r.unitId, tenantKey: `${r.unitId}:${r.tenantId}`, balanceCF: r.closingBalance,
    }))
  );
  const { statement: processed } = await createTestProcessedStatement({ property, landlord, company, periodStart: prevStart, periodEnd: prevEnd, sourceStatement: stmt._id, cutoffAt: prevEnd, status: "paid" });
  return { prev, processed };
};

const currentRows = async (leaseBundle) => {
  const { property, landlord } = leaseBundle;
  const { curStart } = months();
  const cur = await generateLandlordStatement({ propertyId: String(property._id), landlordId: String(landlord._id), statementPeriodStart: curStart, statementPeriodEnd: new Date() });
  return cur.metadata;
};

describe("landlord statement — moved-out tenants", () => {
  it("keeps a moved-out tenant's unpaid balance on their own row when a new tenant takes the unit", async () => {
    const { y, m, prevStart, prevEnd } = months();
    const leaseA = await createTestLease({ rentAmount: 9000 });
    const { tenant: tenantA, unit, property, company, landlord } = leaseA;
    await createTestChartOfAccounts(company._id);

    await createTestInvoice({ leaseBundle: leaseA, amount: 9000, invoiceDate: new Date(y, m - 1, 1, 0, 1) }); // left unpaid
    await closeLastMonth({ leaseBundle: leaseA, prevStart, prevEnd });

    // A moves out; B moves in and pays this month's rent
    await Tenant.updateOne({ _id: tenantA._id }, { $set: { status: "terminated", moveOutDate: prevEnd } });
    const { tenant: tenantB } = await createTestTenant({ unit, property, company, tenantCode: `TB-${Date.now()}` });
    const leaseB = { ...(await createTestLease({ tenant: tenantB, unit, property, company })), landlord };
    const billB = await createTestInvoice({ leaseBundle: leaseB, amount: 9000, invoiceDate: new Date(y, m, 1, 0, 1) });
    await createTestReceipt({ invoiceBundle: billB, amount: 9000, paymentDate: new Date(y, m, 1, 0, 5), paymentType: "rent" });

    const meta = await currentRows(leaseA);
    const rowA = meta.rows.find((r) => r.tenantId === String(tenantA._id));
    const rowB = meta.rows.find((r) => r.tenantId === String(leaseB.tenant._id));

    expect(rowA).toBeTruthy(); // was missing: folded into VACANT, then deleted by B's payment
    // shown as one line, name + move-out date, no figures; the debt still carries to next month
    expect(rowA.tenantName).toMatch(/ · moved out \d{1,2} \w{3} \d{4}$/);
    expect(rowA.formerTenant).toBe(true);
    expect(rowA.amountsHidden).toBe(true);
    expect(rowA.perMonth).toBe(0);
    expect(rowA.balanceBF).toBe(0);
    expect(rowA.closingBalance).toBe(0);
    expect(rowA.carriedBalanceCF).toBe(9000);
    expect(rowB.closingBalance).toBe(0);
    // the statement's balance totals leave the hidden line out
    expect(meta.summary.closingBalance).toBe(0);
    expect(meta.summary.openingBalance).toBe(0);
    // ...but when this month is approved, A's 9,000 is what carries into next month
    const stmtId = new LandlordStatement()._id;
    await writeStatementTenantBalanceSnapshots(
      { _id: stmtId, business: company._id, property: property._id, landlord: landlord._id, periodEnd: new Date(), version: 1 },
      { workspaceOverride: { rows: meta.rows, summary: meta.summary } }
    );
    const snapA = await LandlordStatementTenantBalance.findOne({ statement: stmtId, tenant: tenantA._id }).lean();
    expect(snapA.balanceCF).toBe(9000);
    // the unit is occupied by B: no VACANT row, and A isn't counted as a unit
    expect(meta.rows.some((r) => !r.tenantId && r.unitId === String(unit._id))).toBe(false);
    expect(meta.summary.occupiedUnits).toBe(1);
    expect(meta.summary.vacantUnits).toBe(0);
  }, 120000);

  it("drops a moved-out tenant once nothing is left on their account", async () => {
    const { y, m, prevStart, prevEnd } = months();
    const leaseA = await createTestLease({ rentAmount: 9000 });
    const { tenant: tenantA, unit, company } = leaseA;
    await createTestChartOfAccounts(company._id);

    const bill = await createTestInvoice({ leaseBundle: leaseA, amount: 9000, invoiceDate: new Date(y, m - 1, 1, 0, 1) });
    await createTestReceipt({ invoiceBundle: bill, amount: 9000, paymentDate: new Date(y, m - 1, 3), paymentType: "rent" });
    await closeLastMonth({ leaseBundle: leaseA, prevStart, prevEnd });
    await Tenant.updateOne({ _id: tenantA._id }, { $set: { status: "terminated", moveOutDate: prevEnd } });

    const meta = await currentRows(leaseA);
    expect(meta.rows.some((r) => r.tenantId === String(tenantA._id))).toBe(false);
    const vacant = meta.rows.find((r) => !r.tenantId && r.unitId === String(unit._id));
    expect(vacant).toMatchObject({ tenantName: "VACANT", balanceBF: 0, closingBalance: 0 });
    expect(meta.summary.vacantUnits).toBe(1);
  }, 120000);

  it("a payment moved off a reversed bill after the landlord was paid leaves the tenant in credit", async () => {
    const { y, m, prevStart, prevEnd } = months();
    const lease = await createTestLease({ rentAmount: 9000 });
    const { tenant, company } = lease;
    await createTestChartOfAccounts(company._id);

    // last month: two bills (9,000 + 6,000) paid by one 15,000 receipt, passed on to the landlord
    const billX = await createTestInvoice({ leaseBundle: lease, amount: 9000, invoiceDate: new Date(y, m - 1, 1, 0, 1) });
    const billY = await createTestInvoice({ leaseBundle: lease, amount: 6000, invoiceDate: new Date(y, m - 1, 2, 0, 1) });
    const paidOn = new Date(y, m - 1, 5);
    const { receipt } = await createTestReceipt({ invoiceBundle: billX, amount: 15000, paymentDate: paidOn, allocate: false, paymentType: "rent" });
    const oldAllocations = [
      { invoice: billX.invoice._id, invoiceNumber: billX.invoice.invoiceNumber, category: "RENT_CHARGE", priorityGroup: "rent", appliedAmount: 9000 },
      { invoice: billY.invoice._id, invoiceNumber: billY.invoice.invoiceNumber, category: "RENT_CHARGE", priorityGroup: "rent", appliedAmount: 6000 },
    ];
    const oldSummary = { rent: 15000, deposit: 0, utility: 0, latePenalty: 0, debitNote: 0, other: 0, unapplied: 0 };
    await RentPayment.collection.updateOne({ _id: receipt._id }, { $set: { allocations: oldAllocations, allocationSummary: oldSummary, createdAt: paidOn, updatedAt: paidOn, confirmedAt: paidOn, recordDate: paidOn } });
    await TenantInvoice.updateMany({ _id: { $in: [billX.invoice._id, billY.invoice._id] } }, { $set: { status: "paid", outstanding: 0 } });
    const { processed } = await closeLastMonth({ leaseBundle: lease, prevStart, prevEnd });
    await RentPayment.collection.updateOne({ _id: receipt._id }, { $set: { landlordStatement: processed._id } });

    // afterwards bill Y is reversed: its 6,000 goes back to the tenant as credit (the app records the move)
    await TenantInvoice.updateOne({ _id: billY.invoice._id }, { $set: { status: "reversed", outstanding: 0 } });
    await RentPayment.collection.updateOne({ _id: receipt._id }, { $set: {
      allocations: [oldAllocations[0], { invoice: null, category: "RENT_CHARGE", priorityGroup: "rent", appliedAmount: 6000, isPrepayment: true }],
      allocationSummary: { ...oldSummary, rent: 9000, unapplied: 6000 },
      landlordMoves: [{ allocations: oldAllocations, allocationSummary: oldSummary, paymentType: "rent", unit: lease.unit._id, settledBy: null }],
      updatedAt: new Date(),
    } });

    const meta = await currentRows(lease);
    const row = meta.rows.find((r) => r.tenantId === String(tenant._id));
    expect(row.closingBalance).toBe(-6000); // the tenant's real position: 6,000 in credit
    expect(rowAddsUp(row)).toBe(true);
  }, 120000);
});
