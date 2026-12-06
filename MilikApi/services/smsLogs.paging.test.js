import { describe, it, expect } from "vitest";
import mongoose from "mongoose";
import SmsLog from "../models/SmsLog.js";
import { exportSmsLogs, getSmsLogs } from "./communicationService.js";

describe("message log pages", () => {
  it("pages and searches on the server, newest first, without an in-memory sort", async () => {
    const business = new mongoose.Types.ObjectId();
    await SmsLog.syncIndexes();
    const base = Date.now();
    await SmsLog.insertMany(Array.from({ length: 30 }, (_, i) => ({
      business, channel: i % 3 === 0 ? "sms" : "email", status: i % 2 ? "sent" : "failed",
      to: `user${i}@x.co`, subject: i === 4 ? "Rent statement March" : "Receipt", profileName: "Main",
      sentAt: new Date(base - i * 60_000),
    })));

    const page1 = await getSmsLogs({ businessId: business, channel: "email", status: "failed", limit: 3, page: 1 });
    const page2 = await getSmsLogs({ businessId: business, channel: "email", status: "failed", limit: 3, page: 2 });
    const allFailedEmail = await SmsLog.countDocuments({ business, channel: "email", status: "failed" });
    expect(page1.pagination).toMatchObject({ total: allFailedEmail, pages: Math.ceil(allFailedEmail / 3) });
    expect(page1.logs).toHaveLength(3);
    const times = [...page1.logs, ...page2.logs].map((log) => +new Date(log.sentAt));
    expect(times).toEqual([...times].sort((a, b) => b - a));
    expect(new Set([...page1.logs, ...page2.logs].map((log) => String(log._id))).size).toBe(6);

    // search reaches email-only fields like the subject
    const found = await getSmsLogs({ businessId: business, channel: "email", status: "failed", search: "rent statement", limit: 25 });
    expect(found.logs.map((log) => log.to)).toEqual(["user4@x.co"]);

    const plan = await SmsLog.find({ business, channel: "email", status: "failed" })
      .sort({ sentAt: -1, createdAt: -1 }).limit(3).explain("queryPlanner");
    const text = JSON.stringify(plan.queryPlanner.winningPlan);
    expect(text).toContain("business_1_channel_1_status_1_sentAt_-1_createdAt_-1");
    expect(text).not.toContain('"SORT"');
  });
});

describe("message log filters", () => {
  it("filters by type and date, counts follow the filters, and lists the types for the dropdown", async () => {
    const business = new mongoose.Types.ObjectId();
    const day = (d) => new Date(`2026-11-${String(d).padStart(2, "0")}T10:00:00.000Z`);
    await SmsLog.insertMany([
      { business, channel: "sms", status: "sent", templateKey: "invoice_reminder", to: "0700", sentAt: day(1) },
      { business, channel: "sms", status: "failed", templateKey: "invoice_reminder", to: "0701", sentAt: day(5) },
      { business, channel: "sms", status: "sent", templateKey: "tenant_notice_sms", to: "0702", sentAt: day(5) },
      { business, channel: "sms", status: "sent", templateKey: "tenant_notice_sms", to: "0703", sentAt: day(20) },
      { business, channel: "email", status: "sent", templateKey: "receipt_email_tenant", to: "a@x.co", sentAt: day(5) },
    ]);

    const byType = await getSmsLogs({ businessId: business, channel: "sms", templateKey: "invoice_reminder" });
    expect(byType.pagination.total).toBe(2);
    expect(byType.counts).toMatchObject({ all: 2, sent: 1, failed: 1 });
    // the type list ignores the chosen type, so the dropdown still offers the others
    expect(byType.types.map((t) => t.key).sort()).toEqual(["invoice_reminder", "tenant_notice_sms"]);

    const inRange = await getSmsLogs({ businessId: business, channel: "sms", from: "2026-11-02", to: "2026-11-10" });
    expect(inRange.logs.map((l) => l.to).sort()).toEqual(["0701", "0702"]);
    expect(inRange.counts).toMatchObject({ all: 2, sent: 1, failed: 1 });

    const exported = await exportSmsLogs({ businessId: business, channel: "sms", status: "sent", from: "2026-11-02" });
    expect(exported.map((l) => l.to).sort()).toEqual(["0702", "0703"]);
  });
});
