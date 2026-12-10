// Voiding a document dates its ledger reversal on the document's own date while that accounting
// period is open (so the month you reverse in doesn't show negative income), and on today once the
// period is closed/locked or when the document carried VAT.
import { describe, it, expect } from "vitest";
import { callController } from "../test/callController.js";
import { createTestCompany, createTestChartOfAccounts, createTestUser, createTestLease } from "../test/factories.js";
import { createTenantInvoiceRecord, deleteTenantInvoice } from "../controllers/propertyController/tenantInvoices.js";
import { resolveVoidDate } from "./ledgerPostingService.js";
import FinancialLedgerEntry from "../models/FinancialLedgerEntry.js";
import AccountingPeriod from "../models/AccountingPeriod.js";
import Unit from "../models/Unit.js";

const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();

const bookLastMonth = async ({ isTaxable = false } = {}) => {
  const company = await createTestCompany();
  await createTestChartOfAccounts(company._id);
  const user = await createTestUser({ company });
  const { tenant, unit } = await createTestLease({ company });
  const unitDoc = await Unit.findById(unit._id).lean();
  const now = new Date();
  const dated = new Date(now.getFullYear(), now.getMonth() - 1, 10);
  const created = await createTenantInvoiceRecord({ req: { user, body: {} }, payload: {
    business: String(company._id), tenant: String(tenant._id), unit: String(unit._id), property: String(unitDoc.property),
    category: "OTHER_CHARGE", amount: 1000, invoiceDate: dated, dueDate: dated, description: "Old charge",
    ...(isTaxable ? { isTaxable: true, taxCodeKey: "vat_standard", taxRate: 16 } : {}),
  } });
  return { company, user, invoice: created.invoice || created, dated };
};

const reversalDates = async (invoice) =>
  (await FinancialLedgerEntry.find({ sourceTransactionId: String(invoice._id), reversalOf: { $ne: null } }).lean()).map((e) => e.transactionDate);

describe("void date", () => {
  it("an invoice from an open earlier month is voided on its own date", async () => {
    const { user, invoice, dated } = await bookLastMonth();
    await callController(deleteTenantInvoice, { user, params: { id: String(invoice._id) }, body: {} });
    const dates = await reversalDates(invoice);
    expect(dates.length).toBeGreaterThan(0);
    expect(dates.every((d) => sameDay(d, dated))).toBe(true);
  }, 60000);

  it("once that month is closed, the void goes on today", async () => {
    const { company, user, invoice, dated } = await bookLastMonth();
    await AccountingPeriod.create({
      business: company._id, name: "Closed month", status: "closed",
      startDate: new Date(dated.getFullYear(), dated.getMonth(), 1), endDate: new Date(dated.getFullYear(), dated.getMonth() + 1, 0, 23, 59, 59),
    });
    await callController(deleteTenantInvoice, { user, params: { id: String(invoice._id) }, body: {} });
    const dates = await reversalDates(invoice);
    expect(dates.length).toBeGreaterThan(0);
    expect(dates.every((d) => sameDay(d, new Date()))).toBe(true);
  }, 60000);

  it("resolveVoidDate: open period → original date; locked → today; future → today", async () => {
    const company = await createTestCompany();
    const past = new Date(2025, 2, 15);
    expect(sameDay(await resolveVoidDate({ businessId: company._id, originalDate: past }), past)).toBe(true);
    await AccountingPeriod.create({ business: company._id, name: "Mar 2025", status: "locked", startDate: new Date(2025, 2, 1), endDate: new Date(2025, 2, 31, 23, 59, 59) });
    expect(sameDay(await resolveVoidDate({ businessId: company._id, originalDate: past }), new Date())).toBe(true);
    const future = new Date(Date.now() + 5 * 86400000);
    expect(sameDay(await resolveVoidDate({ businessId: company._id, originalDate: future }), new Date())).toBe(true);
  }, 60000);
});
