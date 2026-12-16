// Integration tests for the Statement Allocations page: its search, and the reallocation window it
// shares with Receipts and the tenant statement (updatePaymentAllocations).
import { beforeAll, describe, it, expect } from "vitest";
import mongoose from "mongoose";
import { callController } from "../../test/callController.js";
import { createTestChartOfAccounts, createTestLease, createTestUser } from "../../test/factories.js";
import { createTestInvoice, createTestReceipt } from "../../test/factories.landlord.js";
import { adjustBookingDate, getAdjustmentHistory, searchTransactions } from "./statementAllocations.js";
import { createPayment, updatePaymentAllocations } from "../propertyController/rentPayment.js";
import { createTenantInvoiceNote } from "../propertyController/tenantInvoices.js";
import ChartOfAccount from "../../models/ChartOfAccount.js";
import FinancialLedgerEntry from "../../models/FinancialLedgerEntry.js";
import RentPayment from "../../models/RentPayment.js";
import TenantInvoice from "../../models/TenantInvoice.js";
import TenantInvoiceNote from "../../models/TenantInvoiceNote.js";

// Same setting as server.js: a filter on a field the model doesn't have is dropped
mongoose.set("strictQuery", true);
// A transaction fails while indexes are still being built
beforeAll(() => Promise.allSettled(Object.values(mongoose.models).map((model) => model.init())), 60000);

const reallocate = (user, receiptId, allocations, body = {}) =>
  callController(updatePaymentAllocations, { user, params: { id: String(receiptId) }, body: { allocations, reason: "Wrong bill", ...body } });

describe("reallocating a receipt", () => {
  it("moves the money between bills, refreshes both bills and the unit, and lands in the history", async () => {
    const leaseBundle = await createTestLease({ rentAmount: 10000 });
    const { company } = leaseBundle;
    const paid = await createTestInvoice({ leaseBundle, category: "RENT_CHARGE", amount: 10000 });
    const { receipt } = await createTestReceipt({ invoiceBundle: paid, amount: 10000, allocate: true });
    const { invoice: target } = await createTestInvoice({ leaseBundle, category: "RENT_CHARGE", amount: 12000 });
    const otherUnit = new mongoose.Types.ObjectId();
    await TenantInvoice.updateOne({ _id: target._id }, { unit: otherUnit });
    const admin = await createTestUser({ company, isSystemAdmin: true });

    await reallocate(admin, receipt._id, [{ invoiceId: String(target._id), appliedAmount: 10000 }], { adminOverride: true });

    expect(await TenantInvoice.findById(paid.invoice._id).lean()).toMatchObject({ outstanding: 10000, status: "pending" });
    expect(await TenantInvoice.findById(target._id).lean()).toMatchObject({ outstanding: 2000, status: "partially_paid" });
    expect(String((await RentPayment.findById(receipt._id).lean()).unit)).toBe(String(otherUnit));

    const { payload } = await callController(getAdjustmentHistory, { user: admin, query: { business: String(company._id) } });
    expect(payload.data).toEqual([expect.objectContaining({
      action: "payment_reallocated",
      metadata: expect.objectContaining({ reason: "Wrong bill", newAllocations: [expect.objectContaining({ appliedAmount: 10000 })] }),
    })]);
  });

  it("puts money held in advance on a debit note's charge, with its ledger entry and the note's status", async () => {
    const { tenant, unit, property, company } = await createTestLease({});
    await createTestChartOfAccounts(company._id);
    const user = await createTestUser({ company, isSystemAdmin: true });
    const { payload: receipt } = await callController(createPayment, {
      user,
      body: {
        tenant: String(tenant._id), unit: String(unit._id), amount: 1500, referenceNumber: `ADV-${Date.now()}`,
        cashbook: "Main Cashbook", paymentMethod: "bank_transfer", paymentDate: new Date(), month: 1, year: 2026, isConfirmed: true,
      },
    });
    await callController(createTenantInvoiceNote, {
      user,
      body: { noteType: "DEBIT_NOTE", tenantId: String(tenant._id), propertyId: String(property._id), lines: [{ category: "OTHER_CHARGE", amount: 1000, description: "Lease fee", metadata: { billItemKey: "lease_fee" } }] },
    });
    const note = await TenantInvoiceNote.findOne({ tenant: tenant._id }).lean();
    const advance = await ChartOfAccount.findOne({ business: company._id, code: "2130" }).lean();
    const heldInAdvance = async () => (await FinancialLedgerEntry.find({ accountId: advance._id, sourceTransactionId: String(receipt._id) }).lean()).reduce((sum, e) => sum + Number(e.credit || 0) - Number(e.debit || 0), 0);
    expect(await heldInAdvance()).toBe(1500);

    await reallocate(user, receipt._id, [{ invoiceId: String(note.lines[0]._id), appliedAmount: 1000 }]);

    expect(await heldInAdvance()).toBe(500);
    expect(await TenantInvoiceNote.findById(note._id).lean()).toMatchObject({ status: "paid", outstanding: 0 });
  });
});

describe("searchTransactions", () => {
  it("needs Milik Admin access", async () => {
    const { company } = await createTestLease({});
    const user = await createTestUser({ company, isSystemAdmin: false });
    expect((await callController(searchTransactions, { user, query: { business: String(company._id) } })).statusCode).toBe(403);
  });

  it("keeps receipts to the chosen property, and applies a search and a date range together", async () => {
    const here = await createTestLease({});
    const { company } = here;
    const bill = await createTestInvoice({ leaseBundle: here, amount: 9000 });
    const { receipt } = await createTestReceipt({ invoiceBundle: bill, amount: 9000, paymentDate: new Date("2026-03-10") });
    const admin = await createTestUser({ company, isSystemAdmin: true });
    const find = async (query) => (await callController(searchTransactions, { user: admin, query: { business: String(company._id), ...query } })).payload;

    const all = await find({ property: String(here.property._id) });
    expect(all.truncated).toBe(false);
    expect(all.data.map((row) => row.type).sort()).toEqual(["invoice", "payment"]);
    expect((await find({ property: String(new mongoose.Types.ObjectId()) })).data).toEqual([]);

    const reference = receipt.referenceNumber;
    expect((await find({ search: reference, dateFrom: "2026-03-01", dateTo: "2026-03-31" })).data).toHaveLength(1);
    expect((await find({ search: reference, dateFrom: "2026-04-01", dateTo: "2026-04-30" })).data).toHaveLength(0);
    expect((await find({ search: "no such (receipt" })).data).toEqual([]);
  });
});

describe("adjustBookingDate", () => {
  it("records who moved the transaction to another statement month", async () => {
    const leaseBundle = await createTestLease({});
    const { company } = leaseBundle;
    const { invoice } = await createTestInvoice({ leaseBundle, amount: 9000, invoiceDate: new Date("2026-03-10") });
    // sign-in tokens carry the person as `id`, with no `_id`
    const { _id, ...admin } = await createTestUser({ company, isSystemAdmin: true });

    await callController(adjustBookingDate, { user: admin, body: { business: String(company._id), type: "invoice", id: String(invoice._id), bookingDate: "2026-02-10", reason: "Belongs to February" } });

    expect((await TenantInvoice.findById(invoice._id).lean()).bookingDate).toEqual(new Date("2026-02-10"));
    const { payload } = await callController(getAdjustmentHistory, { user: admin, query: { business: String(company._id) } });
    expect(payload.data).toEqual([expect.objectContaining({ action: "booking_date_adjusted", actor: expect.objectContaining({ surname: "Test", otherNames: "User" }) })]);
  });
});
