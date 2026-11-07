// Regression tests for the Nov 2026 "Auto Receipt SMS" feature: a tenant should get a
// confirmation text (including their current balance) the moment a genuine incoming payment is
// confirmed, gated by the global CompanySettings.autoReceiptSms.enabled toggle (Operational
// Settings > Receipt SMS), and deliberately never for paidDirectToLandlord/deposit-applied
// settlements since no new money actually arrived from the tenant in that case.
//
// Tests exercise `sendReceiptConfirmationSmsIfEnabled` directly — the exported, fully-awaitable
// core function — rather than through createPayment/confirmPayment's fire-and-forget wrapper,
// which is never awaited by its caller and would make a test race the real send.
import { describe, it, expect } from "vitest";
import { sendReceiptConfirmationSmsIfEnabled } from "./rentPayment.js";
import { createTestLease, createTestCompanySettings } from "../../test/factories.js";
import { createTestInvoice, createTestReceipt } from "../../test/factories.landlord.js";
import SmsLog from "../../models/SmsLog.js";

describe("sendReceiptConfirmationSmsIfEnabled", () => {
  it("does nothing when autoReceiptSms is not enabled (default)", async () => {
    const leaseBundle = await createTestLease({});
    const { company } = leaseBundle;
    const invoiceBundle = await createTestInvoice({ leaseBundle, amount: 10000 });
    const { receipt } = await createTestReceipt({ invoiceBundle, amount: 10000 });

    const result = await sendReceiptConfirmationSmsIfEnabled({
      _id: receipt._id,
      business: company._id,
      paidDirectToLandlord: false,
    });

    expect(result).toBeNull();
    const logs = await SmsLog.find({ recordId: String(receipt._id) }).lean();
    expect(logs).toHaveLength(0);
  });

  it("attempts the receipt_sms_tenant send once autoReceiptSms is enabled for the company", async () => {
    const leaseBundle = await createTestLease({});
    const { company } = leaseBundle;
    await createTestCompanySettings({ company, autoReceiptSms: { enabled: true } });
    const invoiceBundle = await createTestInvoice({ leaseBundle, amount: 10000 });
    const { receipt } = await createTestReceipt({ invoiceBundle, amount: 10000 });

    // sendCommunication's own SmsLog write is itself fire-and-forget (pre-existing, out of this
    // feature's scope), so assert on the returned attempt record instead of polling SmsLog —
    // that's populated synchronously before sendCommunication resolves, so it can't race.
    const result = await sendReceiptConfirmationSmsIfEnabled({
      _id: receipt._id,
      business: company._id,
      paidDirectToLandlord: false,
    });

    expect(result.contextType).toBe("receipt");
    expect(result.template.key).toBe("receipt_sms_tenant");
    expect(result.previews).toHaveLength(1);
    expect(result.previews[0].recordId).toBe(String(receipt._id));
    expect(result.results).toHaveLength(1);
  });

  it("never sends for a paidDirectToLandlord settlement, even when enabled", async () => {
    const leaseBundle = await createTestLease({});
    const { company } = leaseBundle;
    await createTestCompanySettings({ company, autoReceiptSms: { enabled: true } });
    const invoiceBundle = await createTestInvoice({ leaseBundle, amount: 10000 });
    const { receipt } = await createTestReceipt({ invoiceBundle, amount: 10000 });

    const result = await sendReceiptConfirmationSmsIfEnabled({
      _id: receipt._id,
      business: company._id,
      paidDirectToLandlord: true,
    });

    expect(result).toBeNull();
    const logs = await SmsLog.find({ recordId: String(receipt._id) }).lean();
    expect(logs).toHaveLength(0);
  });
});
