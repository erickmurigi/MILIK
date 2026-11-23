// A reversed receipt stays on record but gives up its transaction code (M-Pesa/bank reference), so the
// corrected receipt can carry the same reference. Undoing the reversal takes the code back — refused
// once a corrected receipt already uses it.
import { describe, it, expect } from "vitest";
import { callController } from "../../test/callController.js";
import { createTestLease, createTestUser, createTestChartOfAccounts } from "../../test/factories.js";
import { createPayment, reversePayment, cancelReversal } from "./rentPayment.js";
import RentPayment from "../../models/RentPayment.js";
import PaymentReferenceLock from "../../models/PaymentReferenceLock.js";

const receipt = (tenant, unit, referenceNumber, extra = {}) => ({
  tenant: String(tenant._id), unit: String(unit._id), amount: 5000,
  referenceNumber, cashbook: "Main Cashbook", paymentMethod: "mobile_money",
  paymentDate: new Date(2026, 10, 5), month: 11, year: 2026, isConfirmed: true, ...extra,
});

const setup = async () => {
  const { tenant, unit, company } = await createTestLease({});
  await createTestChartOfAccounts(company._id);
  const user = await createTestUser({ company });
  return { tenant, unit, company, user };
};

describe("reversed receipt frees its reference", () => {
  it("lets the corrected receipt reuse the transaction code, and keeps the reversed one on record", async () => {
    const { tenant, unit, company, user } = await setup();
    const first = await callController(createPayment, { user, body: receipt(tenant, unit, "TKL9X2AB01") });
    expect(first.statusCode).toBe(200);

    const rev = await callController(reversePayment, { user, params: { id: String(first.payload._id) }, body: { reason: "Wrong tenant" } });
    expect(rev.statusCode).toBe(200);
    expect(await PaymentReferenceLock.findOne({ business: company._id, referenceKey: "tkl9x2ab01" }).lean()).toBeNull();

    const corrected = await callController(createPayment, { user, body: receipt(tenant, unit, "tkl9x2ab01") });
    expect(corrected.statusCode).toBe(200);

    const all = await RentPayment.find({ business: company._id, referenceNumber: /tkl9x2ab01/i }).lean();
    expect(all).toHaveLength(2);
    expect(all.filter((r) => r.isReversed)).toHaveLength(1);
    const lock = await PaymentReferenceLock.findOne({ business: company._id, referenceKey: "tkl9x2ab01" }).lean();
    expect(String(lock.sourceId)).toBe(String(corrected.payload._id));
  });

  it("still rejects a second live receipt with the same code", async () => {
    const { tenant, unit, user } = await setup();
    await callController(createPayment, { user, body: receipt(tenant, unit, "TKL9X2AB02") });
    await expect(callController(createPayment, { user, body: receipt(tenant, unit, "TKL9X2AB02") })).rejects.toThrow(/already (used|exists)/i);
  });

  it("refuses to undo a reversal once the code is reused, and allows it (reclaiming the code) when free", async () => {
    const { tenant, unit, company, user } = await setup();
    const a = await callController(createPayment, { user, body: receipt(tenant, unit, "TKL9X2AB03") });
    await callController(reversePayment, { user, params: { id: String(a.payload._id) }, body: { reason: "Duplicate" } });
    await callController(createPayment, { user, body: receipt(tenant, unit, "TKL9X2AB03") });

    await expect(callController(cancelReversal, { user, params: { id: String(a.payload._id) }, body: {} })).rejects.toThrow(/now used on receipt/i);
    expect((await RentPayment.findById(a.payload._id).lean()).isReversed).toBe(true);

    const b = await callController(createPayment, { user, body: receipt(tenant, unit, "TKL9X2AB04") });
    await callController(reversePayment, { user, params: { id: String(b.payload._id) }, body: { reason: "Oops" } });
    const undo = await callController(cancelReversal, { user, params: { id: String(b.payload._id) }, body: {} });
    expect(undo.statusCode).toBe(200);
    const lock = await PaymentReferenceLock.findOne({ business: company._id, referenceKey: "tkl9x2ab04" }).lean();
    expect(String(lock.sourceId)).toBe(String(b.payload._id));
  });
});
