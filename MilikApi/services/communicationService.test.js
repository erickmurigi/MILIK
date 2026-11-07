// Regression tests for two Nov 2026 fixes to the SMS composer backend:
//
// 1. SMS_ALLOWED_TEMPLATE_KEYS.tenant_bulk used to also list receipt_sms_tenant/invoice_sms_tenant/
//    penalty_notice_sms/meter_usage_notification_sms — each needs a specific record's data (amount,
//    receiptNumber, etc.) a bare tenant pick in the generic bulk-SMS screen can never supply. Picking
//    one there produced a broken, every-placeholder-missing preview. They now only appear under
//    their own per-record contexts ('receipt', 'invoice', 'penalty_invoice', 'meter_reading').
// 2. The Receipt SMS template's payload didn't include the tenant's balance, even though it's meant
//    to read as a payment confirmation. buildReceiptPayload now resolves a fresh {balance}/
//    {balanceLine} from the tenant doc loaded at send time.
import { describe, it, expect } from "vitest";
import { getAvailableTemplates, previewCommunication } from "./communicationService.js";
import { createTestLease } from "../test/factories.js";
import { createTestInvoice, createTestReceipt } from "../test/factories.landlord.js";
import Tenant from "../models/Tenant.js";

describe("getAvailableTemplates — context-to-template mapping", () => {
  it("does not offer receipt/invoice/penalty/meter-reading templates under the generic tenant_bulk context", async () => {
    const { company } = await createTestLease({});
    const result = await getAvailableTemplates({ businessId: String(company._id), contextType: "tenant_bulk" });
    const keys = result.channels.sms.templates.map((t) => t.key);

    expect(keys).toContain("tenant_notice_sms");
    expect(keys).toContain("overdue_reminder_tenant");
    expect(keys).not.toContain("receipt_sms_tenant");
    expect(keys).not.toContain("invoice_sms_tenant");
    expect(keys).not.toContain("penalty_notice_sms");
    expect(keys).not.toContain("meter_usage_notification_sms");
  });

  it("still offers receipt_sms_tenant under its own per-record 'receipt' context", async () => {
    const { company } = await createTestLease({});
    const result = await getAvailableTemplates({ businessId: String(company._id), contextType: "receipt" });
    const keys = result.channels.sms.templates.map((t) => t.key);
    expect(keys).toEqual(["receipt_sms_tenant"]);
  });
});

describe("buildReceiptPayload — balance placeholder", () => {
  it("resolves {balanceLine} as still-owing when the tenant has an outstanding balance", async () => {
    const leaseBundle = await createTestLease({});
    const { tenant, company } = leaseBundle;
    const invoiceBundle = await createTestInvoice({ leaseBundle, amount: 10000 });
    const { receipt } = await createTestReceipt({ invoiceBundle, amount: 4000 }); // partial payment

    await Tenant.findByIdAndUpdate(tenant._id, { balance: 6000 });

    const preview = await previewCommunication({
      businessId: String(company._id),
      contextType: "receipt",
      channel: "sms",
      templateKey: "receipt_sms_tenant",
      recordIds: [String(receipt._id)],
    });

    expect(preview.previews).toHaveLength(1);
    expect(preview.previews[0].body).toContain("Balance due: KES 6,000.00");
    expect(preview.previews[0].missingPlaceholders).not.toContain("balanceLine");
  });

  it("resolves {balanceLine} as in-credit when the tenant has overpaid", async () => {
    const leaseBundle = await createTestLease({});
    const { tenant, company } = leaseBundle;
    const invoiceBundle = await createTestInvoice({ leaseBundle, amount: 10000 });
    const { receipt } = await createTestReceipt({ invoiceBundle, amount: 10000 });

    await Tenant.findByIdAndUpdate(tenant._id, { balance: -1500 });

    const preview = await previewCommunication({
      businessId: String(company._id),
      contextType: "receipt",
      channel: "sms",
      templateKey: "receipt_sms_tenant",
      recordIds: [String(receipt._id)],
    });

    expect(preview.previews[0].body).toContain("You are in credit: KES 1,500.00");
  });
});
