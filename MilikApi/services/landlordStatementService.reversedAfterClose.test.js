// A receipt passed on in a CLOSED statement, then reversed and replaced next month (the ISAAC OKUMU
// case): the closed statement keeps its C/F, and the next statement takes the reversed receipt back
// and adds the new one, ending at the tenant's true balance. Paid shows the net (negative) figure.
import { it, expect } from "vitest";
import { generateLandlordStatement } from "./landlordStatementService.js";
import { createTestLease, createTestChartOfAccounts } from "../test/factories.js";
import { createTestInvoice, createTestReceipt, createTestProcessedStatement } from "../test/factories.landlord.js";
import LandlordStatement from "../models/LandlordStatement.js";
import LandlordStatementTenantBalance from "../models/LandlordStatementTenantBalance.js";
import RentPayment from "../models/RentPayment.js";
import TenantInvoice from "../models/TenantInvoice.js";

it("a receipt reversed after its month's statement closed is taken back next month, ending at the true balance", async () => {
  const leaseBundle = await createTestLease({ rentAmount: 16000 });
  const { tenant, unit, property, landlord, company } = leaseBundle;
  await createTestChartOfAccounts(company._id);
  const now = new Date();
  const y = now.getFullYear(), m = now.getMonth();
  const prevStart = new Date(y, m - 1, 1), prevEnd = new Date(y, m, 0, 23, 59, 59, 999), curStart = new Date(y, m, 1);

  const invN = await createTestInvoice({ leaseBundle, amount: 8000, invoiceDate: new Date(y, m - 1, 15) });
  const depOld = await createTestInvoice({ leaseBundle, category: "DEPOSIT_CHARGE", amount: 16000, invoiceDate: new Date(y, m - 1, 1) });
  const invD = await createTestInvoice({ leaseBundle, amount: 16000, invoiceDate: new Date(y, m, 1, 0, 1) });

  const alloc = (inv, amt, group) => ({ invoice: inv._id, invoiceNumber: inv.invoiceNumber, category: inv.category, priorityGroup: group, appliedAmount: amt, invoiceDate: inv.invoiceDate });
  const { receipt: r1 } = await createTestReceipt({
    invoiceBundle: invN, amount: 43000, paymentDate: new Date(y, m - 1, 20), allocate: false, paymentType: "rent",
    confirmedAt: new Date(y, m - 1, 20),
  });
  r1.allocations = [alloc(invN.invoice, 8000, "rent"), alloc(depOld.invoice, 16000, "deposit"), alloc(invD.invoice, 16000, "rent")];
  r1.allocationSummary = { rent: 24000, deposit: 16000, utility: 0, latePenalty: 0, debitNote: 0, other: 0, unapplied: 3000 };
  await r1.save();

  const prev = await generateLandlordStatement({ propertyId: String(property._id), landlordId: String(landlord._id), statementPeriodStart: prevStart, statementPeriodEnd: prevEnd });
  const prevRow = prev.metadata.rows.find((r) => String(r.unitId) === String(unit._id));
  expect(prevRow.closingBalance).toBe(-19000); // 8,000 rent − 27,000 rent-side receipt

  const stmt = await LandlordStatement.create({ business: company._id, property: property._id, landlord: landlord._id, periodStart: prevStart, periodEnd: prevEnd, statementNumber: `S-${Date.now()}`, status: "approved", approvedAt: prevEnd });
  await LandlordStatementTenantBalance.create({ business: company._id, property: property._id, landlord: landlord._id, statement: stmt._id, periodEnd: prevEnd, tenant: tenant._id, unit: unit._id, tenantKey: `${unit._id}:${tenant._id}`, balanceCF: prevRow.closingBalance });
  await createTestProcessedStatement({ property, landlord, company, periodStart: prevStart, periodEnd: prevEnd, sourceStatement: stmt._id, cutoffAt: prevEnd, status: "paid" });
  await RentPayment.updateOne({ _id: r1._id }, { $set: { landlordStatement: stmt._id } });

  // this month: reverse R1, cancel old deposit invoice, new deposit invoices, new receipt R2
  const revAt = new Date(y, m, Math.min(now.getDate(), 7));
  await RentPayment.updateOne({ _id: r1._id }, { $set: { isReversed: true, reversedAt: revAt } });
  await RentPayment.create({ ...r1.toObject(), _id: undefined, receiptNumber: "REV", referenceNumber: `REV-${Date.now()}`, reversalOf: r1._id, paymentDate: revAt, confirmedAt: revAt, landlordStatement: null });
  await TenantInvoice.updateOne({ _id: depOld.invoice._id }, { $set: { status: "cancelled" } });
  const d2 = await createTestInvoice({ leaseBundle, category: "DEPOSIT_CHARGE", amount: 13000, invoiceDate: new Date(y, m, 1, 0, 2) });
  const d3 = await createTestInvoice({ leaseBundle, category: "DEPOSIT_CHARGE", amount: 1000, invoiceDate: new Date(y, m, 1, 0, 3) });
  const { receipt: r2 } = await createTestReceipt({ invoiceBundle: invN, amount: 43000, paymentDate: revAt, allocate: false, paymentType: "rent", confirmedAt: revAt });
  r2.allocations = [alloc(invN.invoice, 8000, "rent"), alloc(invD.invoice, 16000, "rent"), alloc(d2.invoice, 13000, "deposit"), alloc(d3.invoice, 1000, "deposit")];
  r2.allocationSummary = { rent: 24000, deposit: 14000, utility: 0, latePenalty: 0, debitNote: 0, other: 0, unapplied: 5000 };
  await r2.save();

  const cur = await generateLandlordStatement({ propertyId: String(property._id), landlordId: String(landlord._id), statementPeriodStart: curStart, statementPeriodEnd: new Date() });
  const curRow = cur.metadata.rows.find((r) => String(r.unitId) === String(unit._id));
  expect(curRow.balanceBF).toBe(-19000);        // the closed statement's C/F is untouched
  // −19,000 + 27,000 taken back + 16,000 invoiced − 29,000 new rent-side receipt = −5,000 (true credit)
  expect(curRow.closingBalance).toBe(-5000);
  expect(curRow.paidRent).toBeLessThan(0);         // net of the take-back — shown, not hidden as "—"
}, 120000);
