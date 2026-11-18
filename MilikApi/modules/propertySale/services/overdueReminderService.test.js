// sendOverdueScheduleReminders/processAllOverdueReminders drive the daily "PS OverdueReminder" cron
// (server.js) — they must send for exactly the items that are actually overdue, flip "upcoming" rows
// that are now overdue first (same as scheduleController.getOverdueSchedule does), and
// processAllOverdueReminders must only touch businesses that opted in via
// SaleSettings.autoOverdueReminders.enabled. The automatic path also must never attempt a channel the
// business hasn't actually configured (resolveConfiguredChannels) — a plain company with no SMS/email
// profile set up must get "skipped" counts, never a wasted send attempt.
import { describe, it, expect } from "vitest";
import { createTestCompany, createTestUser } from "../../../test/factories.js";
import SaleListing from "../models/SaleListing.js";
import SaleBuyer from "../models/SaleBuyer.js";
import SaleDeal from "../models/SaleDeal.js";
import SalePaymentSchedule from "../models/SalePaymentSchedule.js";
import SaleSettings from "../models/SaleSettings.js";
import { sendOverdueScheduleReminders, processAllOverdueReminders } from "./overdueReminderService.js";

let seq = 0;

// `withSms: false` leaves the company with no communication profile at all — used by the
// channel-safety tests to prove an unconfigured channel is skipped, not attempted.
const setup = async ({ withSms = true } = {}) => {
  const company = await createTestCompany({
    communication: withSms ? { smsProfiles: [{ enabled: true, provider: "generic", name: "Test SMS" }] } : {},
  });
  await createTestUser({ company });
  const business = company._id;
  const n = ++seq;
  const listing = await SaleListing.create({ business, listingNumber: `L-ORS-${n}`, title: `Unit ${n}`, askingPrice: 1_000_000, unitNumber: `U${n}` });
  const buyer = await SaleBuyer.create({ business, buyerNumber: `B-ORS-${n}`, fullName: `Buyer ${n}`, phone: `0722000${n}`, email: `ors${n}@example.com` });
  const deal = await SaleDeal.create({ business, dealNumber: `D-ORS-${n}`, listing: listing._id, buyer: buyer._id, agreedPrice: 1_000_000, status: "active" });
  return { business, deal };
};

describe("sendOverdueScheduleReminders", () => {
  it("flips an upcoming item past its due date to overdue, then sends for it", async () => {
    const { business, deal } = await setup();
    await SalePaymentSchedule.create({
      business, deal: deal._id, installmentNumber: 1,
      dueDate: new Date(Date.now() - 24 * 60 * 60 * 1000),
      expectedAmount: 100_000, status: "upcoming",
    });

    const result = await sendOverdueScheduleReminders(business);
    expect(result.total).toBe(1);
    expect(result.sent).toBe(1);
    expect(result.failed).toBe(0);

    const item = await SalePaymentSchedule.findOne({ business, deal: deal._id });
    expect(item.status).toBe("overdue");
  });

  it("also sends for an item due today, before it's overdue (not just after)", async () => {
    const { business, deal } = await setup();
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0); // start of today — "due today", not yet overdue
    await SalePaymentSchedule.create({
      business, deal: deal._id, installmentNumber: 1,
      dueDate: today, expectedAmount: 100_000, status: "upcoming",
    });

    const result = await sendOverdueScheduleReminders(business);
    expect(result.total).toBe(1);
    expect(result.sent).toBe(1);
  });

  it("sends nothing for a business with no overdue items", async () => {
    const { business, deal } = await setup();
    await SalePaymentSchedule.create({
      business, deal: deal._id, installmentNumber: 1,
      dueDate: new Date(Date.now() + 24 * 60 * 60 * 1000),
      expectedAmount: 100_000, status: "upcoming",
    });

    const result = await sendOverdueScheduleReminders(business);
    expect(result).toEqual({ sent: 0, failed: 0, skipped: 0, total: 0, errors: [] });
  });

  it("skips every item (not an attempted-and-failed send) when the business has no channel configured at all", async () => {
    const { business, deal } = await setup({ withSms: false });
    await SalePaymentSchedule.create({
      business, deal: deal._id, installmentNumber: 1,
      dueDate: new Date(Date.now() - 24 * 60 * 60 * 1000), expectedAmount: 100_000, status: "overdue",
    });

    const result = await sendOverdueScheduleReminders(business);
    expect(result).toEqual({ sent: 0, failed: 0, skipped: 1, total: 1, errors: [] });
  });

  it("pins to the requested channel even if 'both' was asked for but only one is configured", async () => {
    const { business, deal } = await setup(); // SMS configured, email not
    await SalePaymentSchedule.create({
      business, deal: deal._id, installmentNumber: 1,
      dueDate: new Date(Date.now() - 24 * 60 * 60 * 1000), expectedAmount: 100_000, status: "overdue",
    });

    const result = await sendOverdueScheduleReminders(business, { channel: "both" });
    expect(result).toEqual({ sent: 1, failed: 0, skipped: 0, total: 1, errors: [] });
  });
});

describe("processAllOverdueReminders", () => {
  it("only processes businesses that opted in via autoOverdueReminders", async () => {
    const optedIn = await setup();
    const optedOut = await setup();
    await SalePaymentSchedule.create({
      business: optedIn.business, deal: optedIn.deal._id, installmentNumber: 1,
      dueDate: new Date(Date.now() - 24 * 60 * 60 * 1000), expectedAmount: 50_000, status: "overdue",
    });
    await SalePaymentSchedule.create({
      business: optedOut.business, deal: optedOut.deal._id, installmentNumber: 1,
      dueDate: new Date(Date.now() - 24 * 60 * 60 * 1000), expectedAmount: 50_000, status: "overdue",
    });
    await SaleSettings.create({ business: optedIn.business, autoOverdueReminders: { enabled: true } });
    // optedOut's SaleSettings is left absent entirely — matches "every company until they visit
    // Settings" default (ensureSettings only creates one lazily, on first touch).

    const results = await processAllOverdueReminders();
    expect(results).toHaveLength(1);
    expect(String(results[0].business)).toBe(String(optedIn.business));
    expect(results[0].sent).toBe(1);
  });

  it("returns an empty list when no business has opted in", async () => {
    await setup();
    const results = await processAllOverdueReminders();
    expect(results).toEqual([]);
  });
});
