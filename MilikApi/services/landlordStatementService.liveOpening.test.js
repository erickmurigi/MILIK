// Bal B/F follows the tenant's records (Dec 2026, LANGAI A1/C3/D6 case): money moved off a lease fee
// onto rent AFTER the statement that froze the balance was processed used to vanish — the next
// statement's B/F stayed at the frozen figure and its C/F was overstated. Now the difference shows
// as a prior-period adjustment and every row adds up: B/F + invoiced − received = C/F.
import { it, expect } from "vitest";
import { generateLandlordStatement } from "./landlordStatementService.js";
import { createTestLease, createTestChartOfAccounts, createTestUser } from "../test/factories.js";
import { createTestInvoice, createTestReceipt, createTestProcessedStatement } from "../test/factories.landlord.js";
import { callController } from "../test/callController.js";
import { createTenantInvoiceNote } from "../controllers/propertyController/tenantInvoices.js";
import LandlordStatement from "../models/LandlordStatement.js";
import LandlordStatementTenantBalance from "../models/LandlordStatementTenantBalance.js";
import RentPayment from "../models/RentPayment.js";
import TenantInvoiceNote from "../models/TenantInvoiceNote.js";

const rowAddsUp = (row) =>
  Math.round((row.balanceBF + row.invoicedRent + row.totalUtilityInvoiced + row.invoicedTax - row.received) * 100) / 100 === row.closingBalance;

it("money moved off a lease fee after the statement closed reaches the next statement's B/F", async () => {
  const leaseBundle = await createTestLease({ rentAmount: 9000 });
  const { tenant, unit, property, landlord, company } = leaseBundle;
  await createTestChartOfAccounts(company._id);
  const user = await createTestUser({ company });
  const now = new Date();
  const y = now.getFullYear(), m = now.getMonth();
  const prevStart = new Date(y, m - 1, 1), prevEnd = new Date(y, m, 0, 23, 59, 59, 999), curStart = new Date(y, m, 1);
  const backdate = async (doc, at) => doc.collection.updateOne({ _id: doc._id }, { $set: { createdAt: at, updatedAt: at, confirmedAt: at, recordDate: at } });

  // last month: rent 9,000 + a 1,000 lease fee (the manager's), both paid by one 10,000 receipt
  const rentPrev = await createTestInvoice({ leaseBundle, amount: 9000, invoiceDate: new Date(y, m - 1, 1, 0, 1) });
  await callController(createTenantInvoiceNote, { user, body: {
    noteType: "DEBIT_NOTE", tenantId: String(tenant._id), propertyId: String(property._id), noteDate: new Date(y, m - 1, 1, 0, 2),
    amount: 1000, category: "OTHER_CHARGE", description: "Lease fee", metadata: { billItemKey: "lease_fee", billItemLabel: "Lease Fee", includeInLandlordStatement: false },
  } });
  const leaseFee = await TenantInvoiceNote.findOne({ tenant: tenant._id }).lean();
  await TenantInvoiceNote.collection.updateOne({ _id: leaseFee._id }, { $set: { createdAt: new Date(y, m - 1, 1, 0, 2) } });
  const paidOn = new Date(y, m - 1, 5);
  const { receipt } = await createTestReceipt({ invoiceBundle: rentPrev, amount: 10000, paymentDate: paidOn, allocate: false, paymentType: "rent" });
  receipt.allocations = [
    { invoice: rentPrev.invoice._id, invoiceNumber: rentPrev.invoice.invoiceNumber, category: "RENT_CHARGE", priorityGroup: "rent", appliedAmount: 9000 },
    { invoice: leaseFee._id, invoiceNumber: leaseFee.noteNumber, category: "DEBIT_NOTE", priorityGroup: "debit_note", appliedAmount: 1000 },
  ];
  receipt.allocationSummary = { rent: 9000, deposit: 0, utility: 0, latePenalty: 0, debitNote: 1000, other: 0, unapplied: 0 };
  await receipt.save();
  await backdate(receipt, paidOn);

  // that month is generated, approved and processed: the tenant owes nothing on rent
  const prev = await generateLandlordStatement({ propertyId: String(property._id), landlordId: String(landlord._id), statementPeriodStart: prevStart, statementPeriodEnd: prevEnd });
  const prevRow = prev.metadata.rows.find((r) => String(r.unitId) === String(unit._id));
  expect(prevRow.closingBalance).toBe(0);
  const stmt = await LandlordStatement.create({ business: company._id, property: property._id, landlord: landlord._id, periodStart: prevStart, periodEnd: prevEnd, statementNumber: `S-${Date.now()}`, status: "approved", approvedAt: prevEnd });
  await LandlordStatementTenantBalance.create({ business: company._id, property: property._id, landlord: landlord._id, statement: stmt._id, periodEnd: prevEnd, tenant: tenant._id, unit: unit._id, tenantKey: `${unit._id}:${tenant._id}`, balanceCF: prevRow.closingBalance });
  await createTestProcessedStatement({ property, landlord, company, periodStart: prevStart, periodEnd: prevEnd, sourceStatement: stmt._id, cutoffAt: prevEnd, status: "paid" });

  // afterwards, 600 is moved off the lease fee — it becomes rent credit on the tenant's records
  await RentPayment.collection.updateOne({ _id: receipt._id }, { $set: {
    "allocations.1.appliedAmount": 400,
    allocationSummary: { rent: 9000, deposit: 0, utility: 0, latePenalty: 0, debitNote: 400, other: 0, unapplied: 600 },
    updatedAt: new Date(), // as saving the reallocation in the app does
  } });

  // this month: rent 9,000, paid 9,000
  const rentCur = await createTestInvoice({ leaseBundle, amount: 9000, invoiceDate: new Date(y, m, 1, 0, 1) });
  await createTestReceipt({ invoiceBundle: rentCur, amount: 9000, paymentDate: new Date(y, m, 1, 0, 5), paymentType: "rent" });

  const cur = await generateLandlordStatement({ propertyId: String(property._id), landlordId: String(landlord._id), statementPeriodStart: curStart, statementPeriodEnd: new Date() });
  const row = cur.metadata.rows.find((r) => String(r.unitId) === String(unit._id));

  expect(row.frozenBalanceBF).toBe(0);          // what the processed statement carried
  expect(row.priorPeriodAdjustment).toBe(-600); // the credit that arrived since
  expect(row.balanceBF).toBe(-600);              // = the tenant's records
  expect(row.received).toBe(9000);
  expect(row.closingBalance).toBe(-600);         // was 0 before the fix: the 600 credit was lost
  expect(rowAddsUp(row)).toBe(true);
  expect(row.managerChargesOwed).toBe(600);      // the lease fee left unpaid, explained on the row
  expect(cur.metadata.totals.priorPeriodAdjustment).toBe(-600);
  // the explanation names the receipt that changed after the statement closed
  expect(row.adjustmentSources.some((src) => src.kind === "receipt_changed" && src.ref === receipt.receiptNumber)).toBe(true);
}, 120000);

it("no adjustment when nothing changed after the statement closed", async () => {
  const leaseBundle = await createTestLease({ rentAmount: 9000 });
  const { tenant, unit, property, landlord, company } = leaseBundle;
  await createTestChartOfAccounts(company._id);
  const now = new Date();
  const y = now.getFullYear(), m = now.getMonth();
  const prevStart = new Date(y, m - 1, 1), prevEnd = new Date(y, m, 0, 23, 59, 59, 999), curStart = new Date(y, m, 1);

  await createTestInvoice({ leaseBundle, amount: 9000, invoiceDate: new Date(y, m - 1, 1, 0, 1) }); // left unpaid
  const prev = await generateLandlordStatement({ propertyId: String(property._id), landlordId: String(landlord._id), statementPeriodStart: prevStart, statementPeriodEnd: prevEnd });
  const prevRow = prev.metadata.rows.find((r) => String(r.unitId) === String(unit._id));
  const stmt = await LandlordStatement.create({ business: company._id, property: property._id, landlord: landlord._id, periodStart: prevStart, periodEnd: prevEnd, statementNumber: `S2-${Date.now()}`, status: "approved", approvedAt: prevEnd });
  await LandlordStatementTenantBalance.create({ business: company._id, property: property._id, landlord: landlord._id, statement: stmt._id, periodEnd: prevEnd, tenant: tenant._id, unit: unit._id, tenantKey: `${unit._id}:${tenant._id}`, balanceCF: prevRow.closingBalance });
  await createTestProcessedStatement({ property, landlord, company, periodStart: prevStart, periodEnd: prevEnd, sourceStatement: stmt._id, cutoffAt: prevEnd, status: "paid" });

  const rentCur = await createTestInvoice({ leaseBundle, amount: 9000, invoiceDate: new Date(y, m, 1, 0, 1) });
  await createTestReceipt({ invoiceBundle: rentCur, amount: 9000, paymentDate: new Date(y, m, 1, 0, 5), paymentType: "rent" });
  const cur = await generateLandlordStatement({ propertyId: String(property._id), landlordId: String(landlord._id), statementPeriodStart: curStart, statementPeriodEnd: new Date() });
  const row = cur.metadata.rows.find((r) => String(r.unitId) === String(unit._id));
  expect(row.balanceBF).toBe(9000);
  expect(row.priorPeriodAdjustment).toBe(0);
  expect(row.closingBalance).toBe(9000);
  expect(rowAddsUp(row)).toBe(true);
}, 120000);
