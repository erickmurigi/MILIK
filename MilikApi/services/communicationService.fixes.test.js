import { describe, it, expect } from "vitest";
import mongoose from "mongoose";
import { previewCommunication, sendCommunication } from "./communicationService.js";
import { createTestCompany, createTestTenant } from "../test/factories.js";
import Company from "../models/Company.js";
import SmsLog from "../models/SmsLog.js";

const withEmailProfile = (companyId, extra = {}) => Company.collection.updateOne({ _id: companyId }, { $set: {
  "communication.emailProfiles": [{
    _id: new mongoose.Types.ObjectId(), name: "Main", enabled: true, senderName: "Test Co", senderEmail: "noreply@test.co",
    smtpHost: "smtp.test.co", smtpPort: 587, username: "user", passwordEncrypted: "pw",
  }],
  ...extra,
} });

describe("communication placeholders use the company currency", () => {
  it("renders money in the company's base currency, not KES", async () => {
    const company = await createTestCompany({ baseCurrency: "USD" });
    const { tenant } = await createTestTenant({ company, phone: "0711000000" });
    const preview = await previewCommunication({
      businessId: String(company._id), contextType: "tenant_bulk", channel: "sms", templateKey: "tenant_notice_sms",
      recordIds: [String(tenant._id)], customBody: "Rent {rent}",
    });
    expect(preview.previews[0].body).toBe("Rent USD 15,000.00");
  });
});

describe("email sends when email is turned off", () => {
  const sendEmail = async (company, tenant) => sendCommunication({
    businessId: String(company._id), contextType: "tenant_bulk", channel: "email", templateKey: "tenant_notice_email",
    recordIds: [String(tenant._id)], customSubject: "Notice", customBody: "Hello",
  });

  it("logs a failure, not a send, when EMAIL_ENABLED is false", async () => {
    expect(process.env.EMAIL_ENABLED).toBe("false");
    const company = await createTestCompany();
    await withEmailProfile(company._id);
    const { tenant } = await createTestTenant({ company, email: "tenant@test.co" });

    const result = await sendEmail(company, tenant);
    expect(result.summary).toMatchObject({ sentCount: 0, failedCount: 1 });
    expect(result.results[0]).toMatchObject({ status: "failed", message: "Email sending is turned off" });
    const logs = await SmsLog.find({ business: company._id }).lean();
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ channel: "email", status: "failed", error: "Email sending is turned off", subject: "Notice" });
  });

  it("logs a failure when the company has email turned off", async () => {
    const company = await createTestCompany();
    await withEmailProfile(company._id, { "communication.emailEnabled": false });
    const { tenant } = await createTestTenant({ company, email: "tenant@test.co" });

    const result = await sendEmail(company, tenant);
    expect(result.results[0]).toMatchObject({ status: "failed", message: "Email sending is turned off for this company" });
    expect(await SmsLog.countDocuments({ business: company._id, status: "sent" })).toBe(0);
    expect(await SmsLog.countDocuments({ business: company._id, status: "failed" })).toBe(1);
  });
});
