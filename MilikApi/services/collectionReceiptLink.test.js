// Reversing (or deleting) a receipt sends its M-Pesa / Co-op / KCB payment back to the unmatched
// queue, so the money can be assigned to the right tenant; cancelling the reversal links it back.
// Also: a receipt recorded from the KCB page now links its row (it used to stay open and could be
// receipted twice).
import { describe, it, expect } from "vitest";
import { callController } from "../test/callController.js";
import { createTestLease, createTestUser, createTestChartOfAccounts } from "../test/factories.js";
import { createPayment, reversePayment, cancelReversal, deletePayment } from "../controllers/propertyController/rentPayment.js";
import { assignTenantToCoopCollection } from "../controllers/propertyController/coopB2BCollections.js";
import { listMpesaCollections } from "../controllers/propertyController/mpesaCollections.js";
import CoopCollection from "../models/CoopCollection.js";
import KcbCollection from "../models/KcbCollection.js";
import MpesaCollection from "../models/MpesaCollection.js";
import Tenant from "../models/Tenant.js";

const receiptBody = (tenant, unit, referenceNumber, extra = {}) => ({
  tenant: String(tenant._id), unit: String(unit._id), amount: 5000,
  referenceNumber, cashbook: "Main Cashbook", paymentMethod: "bank_transfer",
  paymentDate: new Date(2026, 11, 5), month: 12, year: 2026, isConfirmed: true, ...extra,
});

const setup = async () => {
  const { tenant, unit, company } = await createTestLease({});
  await createTestChartOfAccounts(company._id);
  const user = await createTestUser({ company });
  return { tenant, unit, company, user };
};

const coopRow = (company, tenant, ref) => CoopCollection.create({
  business: company._id, transactionReferenceCode: ref, amount: 5000,
  transactionDate: new Date(), tenant: tenant._id, matchingStatus: "matched_tenant",
});

describe("collection rows follow their receipt", () => {
  it("reversal releases the Co-op row; it can be reassigned and receipted again", async () => {
    const { tenant, unit, company, user } = await setup();
    const row = await coopRow(company, tenant, "CB0001_14122026");

    const first = await callController(createPayment, { user, body: receiptBody(tenant, unit, row.transactionReferenceCode, { collectionId: String(row._id) }) });
    expect(first.statusCode).toBe(200);
    let stored = await CoopCollection.findById(row._id).lean();
    expect(stored.matchingStatus).toBe("captured");
    expect(String(stored.matchedReceipt)).toBe(String(first.payload._id));

    await callController(reversePayment, { user, params: { id: String(first.payload._id) }, body: { reason: "Wrong tenant" } });
    stored = await CoopCollection.findById(row._id).lean();
    expect(stored.matchingStatus).toBe("unmatched");
    expect(stored.tenant).toBeNull();
    expect(stored.matchedReceipt).toBeNull();
    expect(stored.metadata.noAutoMatch).toBe(true);
    expect(stored.metadata.releaseHistory).toHaveLength(1);
    expect(stored.metadata.releaseHistory[0]).toMatchObject({ action: "receipt_reversed", reason: "Wrong tenant" });

    // Open again: Assign is accepted (it refuses captured rows).
    const assigned = await callController(assignTenantToCoopCollection, {
      user, userCompany: String(company._id), params: { id: String(row._id) }, body: { tenantId: String(tenant._id) },
    });
    expect(assigned.statusCode).toBe(200);
    expect(String(assigned.payload.data.tenant._id)).toBe(String(tenant._id));

    // The reversed receipt gave up the bank reference, so the new receipt can carry it.
    const second = await callController(createPayment, { user, body: receiptBody(tenant, unit, row.transactionReferenceCode, { collectionId: String(row._id) }) });
    expect(second.statusCode).toBe(200);
    stored = await CoopCollection.findById(row._id).lean();
    expect(stored.matchingStatus).toBe("captured");
    expect(String(stored.matchedReceipt)).toBe(String(second.payload._id));
  });

  it("cancelling the reversal links the row back while it is still open", async () => {
    const { tenant, unit, company, user } = await setup();
    const row = await coopRow(company, tenant, "CB0002_14122026");
    const r = await callController(createPayment, { user, body: receiptBody(tenant, unit, row.transactionReferenceCode, { collectionId: String(row._id) }) });

    await callController(reversePayment, { user, params: { id: String(r.payload._id) }, body: { reason: "Oops" } });
    expect((await CoopCollection.findById(row._id).lean()).matchingStatus).toBe("unmatched");

    const undo = await callController(cancelReversal, { user, params: { id: String(r.payload._id) }, body: {} });
    expect(undo.statusCode).toBe(200);
    const stored = await CoopCollection.findById(row._id).lean();
    expect(stored.matchingStatus).toBe("captured");
    expect(String(stored.matchedReceipt)).toBe(String(r.payload._id));
    expect(String(stored.tenant)).toBe(String(tenant._id));
    expect(stored.metadata.releaseHistory.map((n) => n.action)).toEqual(["receipt_reversed", "reversal_cancelled"]);
    void company;
  });

  it("links a receipt recorded from the KCB page, and releases it when that unposted receipt is deleted", async () => {
    const { tenant, unit, company, user } = await setup();
    const row = await KcbCollection.create({
      business: company._id, transactionReference: "KCB-REF-1", amount: 5000,
      transactionDate: new Date(), tenant: tenant._id, matchingStatus: "matched_tenant",
    });

    const draft = await callController(createPayment, {
      user, body: receiptBody(tenant, unit, "KCB-REF-1", { collectionId: String(row._id), isConfirmed: false }),
    });
    expect(draft.statusCode).toBe(200);
    let stored = await KcbCollection.findById(row._id).lean();
    expect(stored.matchingStatus).toBe("captured");
    expect(String(stored.matchedReceipt)).toBe(String(draft.payload._id));

    const del = await callController(deletePayment, { user, params: { id: String(draft.payload._id) } });
    expect(del.statusCode).toBe(200);
    stored = await KcbCollection.findById(row._id).lean();
    expect(stored.matchingStatus).toBe("unmatched");
    expect(stored.matchedReceipt).toBeNull();
    expect(stored.metadata.releaseHistory[0].action).toBe("receipt_deleted");
  });

  it("a released M-Pesa payment is not snapped back to the tenant its account number points at", async () => {
    const { tenant, unit, company, user } = await setup();
    await Tenant.findByIdAndUpdate(tenant._id, { tenantCode: "TT0006" });
    const row = await MpesaCollection.create({
      business: company._id, shortCode: "600100", source: "callback_confirmation",
      transactionCode: "TKM1234567", transactionDate: new Date(), amount: 5000,
      accountReference: "TT0006", msisdn: "", matchingStatus: "unmatched", tenant: tenant._id,
    });
    const r = await callController(createPayment, { user, body: receiptBody(tenant, unit, "TKM1234567", { collectionId: String(row._id), paymentMethod: "mobile_money" }) });
    await callController(reversePayment, { user, params: { id: String(r.payload._id) }, body: { reason: "Paid to wrong account" } });

    const list = await callController(listMpesaCollections, { query: {}, user: { company: company._id }, userCompany: String(company._id) });
    const listed = list.payload.data.find((x) => String(x._id) === String(row._id));
    expect(listed.matchingStatus).toBe("unmatched");
    expect(listed.tenant).toBeNull();
    expect(listed.matchedReceipt).toBeNull();
    expect((await MpesaCollection.findById(row._id).lean()).tenant).toBeNull();
  });
});

describe("bank auto receipts post to the configured account", () => {
  it("records bank transfer + source, and posts to the configured account even when a deactivated one shares its name", async () => {
    const { createAutoReceipt } = await import("../controllers/propertyController/rentPayment.js");
    const ChartOfAccount = (await import("../models/ChartOfAccount.js")).default;
    const FinancialLedgerEntry = (await import("../models/FinancialLedgerEntry.js")).default;
    const { tenant, unit, company } = await setup();

    const bankTemplate = await ChartOfAccount.findOne({ business: company._id, type: "asset", isHeader: { $ne: true }, name: /bank/i }).lean();
    const { _id, createdAt, updatedAt, __v, ...base } = bankTemplate;
    void _id; void createdAt; void updatedAt; void __v;
    await ChartOfAccount.create({ ...base, code: "1191", name: "Co-op Bank Collections", isActive: false, deletedAt: new Date() });
    const live = await ChartOfAccount.create({ ...base, code: "1192", name: "Co-op Bank Collections", isActive: true });

    const receipt = await createAutoReceipt({
      businessId: String(company._id), tenantId: String(tenant._id), unitId: String(unit._id),
      amount: 2500, referenceNumber: "CB0099_14122026", paymentDate: new Date(),
      cashbookAccountId: String(live._id), cashbookAccountName: "Co-op Bank Collections",
      configName: "Co-op Bank B2B", description: "Co-op Bank Auto – CB0099_14122026",
      paymentMethod: "bank_transfer", source: "coop_b2b",
    });

    expect(receipt.paymentMethod).toBe("bank_transfer");
    expect(receipt.metadata).toMatchObject({ autoReceiptSource: "coop_b2b", cashbookAccountId: String(live._id) });
    expect(receipt.isConfirmed).toBe(true);
    const debits = await FinancialLedgerEntry.find({ business: company._id, sourceTransactionId: String(receipt._id), direction: "debit" }).lean();
    expect(debits.length).toBeGreaterThan(0);
    expect(debits.every((e) => String(e.accountId) === String(live._id))).toBe(true);
  });
});
