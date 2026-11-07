// Regression test for the Nov 2026 scalability fix: listMpesaCollections used to run one
// findTenantMatch + one findReceiptMatch DB round trip PER ROW that still needed a match
// (up to ~2×page-size queries per poll). Both are now resolved via one batched query each
// (batchFindTenantMatches / batchFindReceiptMatches in mpesaCollections.js) — this verifies
// the batched resolution produces the exact same matches a human reading the per-row rules
// (exact tenantCode, else phone; transactionCode/receiptNumber regex + amount tolerance) would.
import { describe, it, expect } from "vitest";
import { listMpesaCollections } from "./mpesaCollections.js";
import { callController } from "../../test/callController.js";
import { createTestLease } from "../../test/factories.js";
import { createTestInvoice, createTestReceipt } from "../../test/factories.landlord.js";
import Tenant from "../../models/Tenant.js";
import MpesaCollection from "../../models/MpesaCollection.js";

describe("listMpesaCollections", () => {
  it("batch-resolves tenant (by code and by phone) and receipt (by code+amount) matches for rows with no prior reference", async () => {
    const leaseBundle = await createTestLease({ rentAmount: 10000 });
    const { tenant, company } = leaseBundle;

    await Tenant.findByIdAndUpdate(tenant._id, { tenantCode: "TC100", phone: "0712345678" });

    const invoiceBundle = await createTestInvoice({ leaseBundle, category: "RENT_CHARGE", amount: 10000 });
    const { receipt } = await createTestReceipt({
      invoiceBundle,
      amount: 10000,
      referenceNumber: "QAZ123XYZ1",
      receiptNumber: "QAZ123XYZ1",
    });

    // Row A: matched by exact tenantCode + receipt code/amount — should end up fully "captured".
    const rowA = await MpesaCollection.create({
      business: company._id,
      shortCode: "600100",
      source: "callback_confirmation",
      transactionCode: "QAZ123XYZ1",
      transactionDate: new Date(),
      amount: 10000,
      accountReference: "tc100", // lowercase on purpose — matching is case-insensitive
      msisdn: "",
      matchingStatus: "unmatched",
    });

    // Row B: matched only by phone (no account reference, no receipt code/amount match) —
    // tenant should resolve, matchedReceipt should stay null, status stays "unmatched".
    const rowB = await MpesaCollection.create({
      business: company._id,
      shortCode: "600100",
      source: "callback_confirmation",
      transactionCode: "DIFFCODE9999",
      transactionDate: new Date(),
      amount: 1,
      accountReference: "",
      msisdn: "254712345678",
      matchingStatus: "unmatched",
    });

    const result = await callController(listMpesaCollections, {
      query: {},
      user: { company: company._id },
      userCompany: String(company._id),
    });

    expect(result.statusCode).toBe(200);
    const byId = new Map(result.payload.data.map((row) => [String(row._id), row]));

    const resolvedA = byId.get(String(rowA._id));
    expect(resolvedA.tenant?.tenantCode).toBe("TC100");
    expect(resolvedA.matchedReceipt?.receiptNumber).toBe(receipt.receiptNumber);
    expect(resolvedA.matchingStatus).toBe("captured");

    const resolvedB = byId.get(String(rowB._id));
    expect(resolvedB.tenant?.tenantCode).toBe("TC100");
    expect(resolvedB.matchedReceipt).toBeNull();
    expect(resolvedB.matchingStatus).toBe("unmatched");

    // Persisted, not just returned in the response.
    const storedA = await MpesaCollection.findById(rowA._id).lean();
    expect(String(storedA.tenant)).toBe(String(tenant._id));
    expect(String(storedA.matchedReceipt)).toBe(String(receipt._id));
  });
});
