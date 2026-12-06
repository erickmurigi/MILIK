import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import mongoose from "mongoose";
import axios from "axios";

// Which permission resources the caller holds ("sms", "email"); everything else is refused.
const granted = new Set();
vi.mock("../../utils/permissionControl.js", async (importOriginal) => ({
  ...(await importOriginal()),
  hasCompanyActionPermission: ({ resource }) => granted.has(resource),
}));

const { default: router } = await import("./communications.js");
const { createTestCompany } = await import("../../test/factories.js");
const { default: Company } = await import("../../models/Company.js");
const { default: SmsLog } = await import("../../models/SmsLog.js");

// Runs a route's middleware + handler (after verifyUser) and resolves with the response or the error status.
const runRoute = (method, path, init) => new Promise((resolve) => {
  const layer = router.stack.find((l) => l.route?.path === path && l.route.methods[method]);
  const handlers = layer.route.stack.slice(1).map((s) => s.handle);
  const req = { params: {}, query: {}, body: {}, headers: {}, cookies: {}, ...init };
  const res = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(payload) { resolve({ statusCode: this.statusCode, payload }); return this; },
  };
  let i = 0;
  const next = (err) => {
    if (err) return resolve({ statusCode: err.status || err.statusCode || 500, payload: { message: err.message } });
    return Promise.resolve(handlers[i++](req, res, next)).catch(next);
  };
  next();
});

const userFor = (company) => ({ _id: String(new mongoose.Types.ObjectId()), company: String(company._id) });

describe("communications routes", () => {
  let company;
  let user;
  beforeEach(async () => {
    granted.clear();
    company = await createTestCompany();
    user = userFor(company);
  });
  afterEach(() => {
    delete process.env.COMMS_MAX_RECIPIENTS_PER_SEND;
    vi.restoreAllMocks();
  });

  describe("manual send", () => {
    it("logs a hand-typed SMS as a real send (not a test) under the 'manual' type", async () => {
      granted.add("sms");
      await Company.collection.updateOne({ _id: company._id }, { $set: { "communication.smsProfiles": [{
        _id: new mongoose.Types.ObjectId(), name: "Main", provider: "custom_http", enabled: true,
        callbackUrl: "https://sms.test/send", apiKeyEncrypted: "key", senderId: "MILIK", accountUsername: "u",
      }] } });
      const post = vi.spyOn(axios, "post").mockResolvedValue({ data: { messageId: "MSG-1", status: "Success" } });

      const { statusCode, payload } = await runRoute("post", "/send-manual", {
        user, body: { business: String(company._id), channel: "sms", to: "0711000000", body: "Water off tomorrow" },
      });
      expect(statusCode).toBe(200);
      expect(post).toHaveBeenCalledTimes(1);
      expect(payload.summary).toMatchObject({ sentCount: 1, failedCount: 0 });
      const log = await SmsLog.findOne({ business: company._id }).lean();
      expect(log).toMatchObject({ channel: "sms", status: "sent", isTest: false, templateKey: "manual", to: "+254711000000", providerMessageId: "MSG-1" });
    });

    it("needs the email permission for a manual email, and logs it failed while email is off", async () => {
      granted.add("sms");
      const body = { business: String(company._id), channel: "email", to: "a@b.co", subject: "Hi", body: "Hello" };
      expect((await runRoute("post", "/send-manual", { user, body })).statusCode).toBe(403);

      granted.add("email");
      const { statusCode, payload } = await runRoute("post", "/send-manual", { user, body });
      expect(statusCode).toBe(200);
      expect(payload.results[0]).toMatchObject({ status: "failed" });
      const log = await SmsLog.findOne({ business: company._id }).lean();
      expect(log).toMatchObject({ channel: "email", status: "failed", isTest: false, templateKey: "manual", subject: "Hi" });
    });
  });

  describe("log permissions follow the log's channel", () => {
    it("deleting an email log entry needs the email permission, not SMS", async () => {
      const [emailLog, smsLog] = await SmsLog.insertMany([
        { business: company._id, channel: "email", to: "a@b.co", body: "x", status: "failed", error: "SMTP timeout" },
        { business: company._id, channel: "sms", to: "0711000000", body: "x", status: "failed", error: "Timeout" },
      ]);
      const del = (log) => runRoute("delete", "/sms-logs/:id", { user, params: { id: String(log._id) }, query: { business: String(company._id) } });

      granted.add("sms");
      expect((await del(emailLog)).statusCode).toBe(403);
      expect(await SmsLog.exists({ _id: emailLog._id })).toBeTruthy();

      granted.clear();
      granted.add("email");
      expect((await del(smsLog)).statusCode).toBe(403);
      expect((await del(emailLog)).statusCode).toBe(200);
      expect(await SmsLog.exists({ _id: emailLog._id })).toBeNull();
    });

    it("listing email logs through /sms-logs needs the email permission", async () => {
      granted.add("email");
      const query = { business: String(company._id), channel: "email" };
      expect((await runRoute("get", "/sms-logs", { user, query })).statusCode).toBe(200);
      expect((await runRoute("get", "/sms-logs", { user, query: { ...query, channel: "sms" } })).statusCode).toBe(403);
    });
  });

  describe("recipient cap", () => {
    const ids = (n) => Array.from({ length: n }, () => String(new mongoose.Types.ObjectId()));
    const body = (n) => ({ business: String(company._id), contextType: "tenant_bulk", channel: "sms", templateKey: "tenant_notice_sms", recordIds: ids(n) });

    it("refuses more than 2,000 recipients per send or preview", async () => {
      granted.add("sms").add("tenants");
      for (const path of ["/send", "/preview"]) {
        const { statusCode, payload } = await runRoute("post", path, { user, body: body(2001) });
        expect(statusCode).toBe(400);
        expect(payload.message).toBe("Up to 2,000 recipients per send — split it into smaller groups.");
      }
    });

    it("takes the limit from COMMS_MAX_RECIPIENTS_PER_SEND", async () => {
      granted.add("sms").add("tenants");
      process.env.COMMS_MAX_RECIPIENTS_PER_SEND = "3";
      const { statusCode, payload } = await runRoute("post", "/send", { user, body: body(4) });
      expect(statusCode).toBe(400);
      expect(payload.message).toMatch(/^Up to 3 recipients per send/);
    });
  });
});
