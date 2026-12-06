import { describe, it, expect } from "vitest";
import mongoose from "mongoose";
import { getAvailableTemplates, resendSmsLog, sendCommunication } from "./communicationService.js";
import { createTestLease } from "../test/factories.js";
import Company from "../models/Company.js";
import SmsLog from "../models/SmsLog.js";

const withSecretProfile = async (companyId) => {
  await Company.collection.updateOne({ _id: companyId }, { $set: {
    "communication.smsProfiles": [{ _id: new mongoose.Types.ObjectId(), name: "Main", provider: "africas_talking", enabled: false, apiKeyEncrypted: "enc:SECRET", username: "acct" }],
  } });
};

describe("communication safety", () => {
  it("never returns the company's SMS/email credentials or the raw preview payload", async () => {
    const { company, tenant } = await createTestLease({});
    await withSecretProfile(company._id);

    const templates = await getAvailableTemplates({ businessId: String(company._id), contextType: "tenant_bulk" });
    expect(JSON.stringify(templates)).not.toContain("SECRET");
    expect(templates.company).toMatchObject({ companyName: expect.any(String) });

    const sent = await sendCommunication({
      businessId: String(company._id), contextType: "tenant_bulk", channel: "sms", templateKey: "tenant_notice_sms", recordIds: [String(tenant._id)],
    });
    const text = JSON.stringify(sent);
    expect(text).not.toContain("SECRET");
    expect(sent.previews.every((item) => item.payload === undefined)).toBe(true);

    // the profile is disabled, so nothing went out: the failure is on record
    const logs = await SmsLog.find({ business: company._id }).lean();
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ status: "failed" });

    // Resend with no active profile is refused, and the claimed log goes back to "failed"
    await expect(resendSmsLog({ businessId: String(company._id), logId: logs[0]._id })).rejects.toMatchObject({ status: 400 });
    expect((await SmsLog.findById(logs[0]._id).lean()).status).toBe("failed");
  });

  it("refuses to resend an email log or a duplicate-recipient skip", async () => {
    const { company } = await createTestLease({});
    const [email, duplicate] = await SmsLog.insertMany([
      { business: company._id, channel: "email", to: "a@b.co", body: "x", status: "failed", error: "SMTP timeout" },
      { business: company._id, channel: "sms", to: "0711000000", body: "x", status: "failed", error: "Duplicate" },
    ]);
    for (const log of [email, duplicate]) {
      await expect(resendSmsLog({ businessId: String(company._id), logId: log._id })).rejects.toMatchObject({ status: 400 });
      expect((await SmsLog.findById(log._id).lean()).status).toBe("failed");
    }
    const otherCompany = new mongoose.Types.ObjectId();
    await expect(resendSmsLog({ businessId: String(otherCompany), logId: duplicate._id })).rejects.toBeTruthy();
  });
});
