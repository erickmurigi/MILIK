// System Administration → Health: is Milik working for every client right now?
// Server load, database, scheduled jobs, SMS/email delivery, payment callbacks, licences and
// security signals — one parallel read, Milik admins only.
import express from "express";
import mongoose from "mongoose";
import { verifyUser } from "../controllers/verifyToken.js";
import { isSystemAdminUser } from "../utils/permissionControl.js";
import { createError } from "../utils/error.js";
import { getPressureSnapshot } from "../utils/pressureMonitor.js";
import { getJobHealth, getWorkers } from "../utils/jobHealth.js";
import Company from "../models/Company.js";
import SmsLog from "../models/SmsLog.js";
import AuditLog from "../models/AuditLog.js";
import MpesaCollection from "../models/MpesaCollection.js";
import CoopCollection from "../models/CoopCollection.js";
import KcbCollection from "../models/KcbCollection.js";

const router = express.Router();
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

router.use(verifyUser, (req, _res, next) =>
  isSystemAdminUser(req.user) ? next() : next(createError(403, "Only Milik admins can see platform health")));

const pingDb = async () => {
  const started = process.hrtime.bigint();
  try {
    await mongoose.connection.db.admin().ping();
    return { ok: true, pingMs: Number(process.hrtime.bigint() - started) / 1e6 };
  } catch (err) {
    return { ok: false, error: err?.message || "ping failed" };
  }
};

// sent / failed counts per channel over a window, plus the companies failing most
const messaging = async (since7d, since24h) => {
  const [byChannel, topFailing] = await Promise.all([
    SmsLog.aggregate([
      { $match: { sentAt: { $gte: since7d } } },
      {
        $group: {
          _id: { channel: "$channel", status: "$status" },
          week: { $sum: 1 },
          day: { $sum: { $cond: [{ $gte: ["$sentAt", since24h] }, 1, 0] } },
        },
      },
    ]),
    SmsLog.aggregate([
      { $match: { sentAt: { $gte: since7d }, status: "failed" } },
      { $sort: { sentAt: -1 } },
      { $group: { _id: { business: "$business", channel: "$channel" }, failed: { $sum: 1 }, lastAt: { $first: "$sentAt" }, lastError: { $first: "$error" } } },
      { $sort: { failed: -1 } },
      { $limit: 10 },
    ]),
  ]);
  const totals = {};
  for (const row of byChannel) {
    const ch = row._id.channel || "sms";
    totals[ch] ||= { sentWeek: 0, failedWeek: 0, sentDay: 0, failedDay: 0, pendingWeek: 0 };
    if (row._id.status === "failed") { totals[ch].failedWeek += row.week; totals[ch].failedDay += row.day; }
    else if (row._id.status === "pending") totals[ch].pendingWeek += row.week;
    else { totals[ch].sentWeek += row.week; totals[ch].sentDay += row.day; }
  }
  return { totals, topFailing };
};

// unmatched collections (money received but not applied) and the latest callback per channel
const payments = async (since7d) => {
  const sources = [
    ["M-Pesa", MpesaCollection],
    ["Co-op Bank", CoopCollection],
    ["KCB", KcbCollection],
  ];
  // `_id >= sinceId` walks the _id index over just the week's records (an ObjectId starts with its
  // creation time); M-Pesa has no createdAt-first index, so createdAt alone read every collection ever.
  const sinceId = mongoose.Types.ObjectId.createFromTime(Math.floor(since7d.getTime() / 1000));
  const recentUnmatched = { _id: { $gte: sinceId }, createdAt: { $gte: since7d }, matchingStatus: "unmatched" };
  const results = await Promise.all(sources.map(async ([label, Model]) => {
    const [unmatched, last, byCompany] = await Promise.all([
      Model.aggregate([
        { $match: recentUnmatched },
        { $group: { _id: null, count: { $sum: 1 }, amount: { $sum: "$amount" } } },
      ]),
      Model.findOne({}).sort({ _id: -1 }).select("createdAt").lean(), // newest record, off the _id index
      Model.aggregate([
        { $match: recentUnmatched },
        { $group: { _id: "$business", count: { $sum: 1 }, amount: { $sum: "$amount" } } },
        { $sort: { count: -1 } },
        { $limit: 5 },
      ]),
    ]);
    return {
      source: label,
      unmatchedWeek: unmatched[0]?.count || 0,
      unmatchedAmount: unmatched[0]?.amount || 0,
      lastReceivedAt: last?.createdAt || null,
      byCompany,
    };
  }));
  return results;
};

const buildHealth = async () => {
  const now = Date.now();
  const since24h = new Date(now - DAY);
  const since7d = new Date(now - 7 * DAY);

  const [db, jobs, msg, pay, licenceCounts, attention, locked, security, viewAs, workers] = await Promise.all([
    pingDb(),
    getJobHealth(now),
    messaging(since7d, since24h),
    payments(since7d),
    Company.aggregate([{ $group: { _id: { $ifNull: ["$licence.status", "unmanaged"] }, count: { $sum: 1 } } }]),
    Company.find({ "licence.status": { $in: ["grace", "suspended"] } })
      .select("companyName licence.status licence.statusReason licence.suspendsOn licence.overdueAmount locked").sort({ "licence.status": -1 }).limit(20).lean(),
    Company.countDocuments({ locked: true }),
    AuditLog.aggregate([
      { $match: { createdAt: { $gte: since24h }, action: { $in: ["auth.2fa_failed", "auth.2fa_recovery_used", "auth.2fa_reset"] } } },
      { $group: { _id: "$action", count: { $sum: 1 }, lastAt: { $max: "$createdAt" } } },
    ]),
    AuditLog.find({ createdAt: { $gte: new Date(now - 7 * DAY) }, action: "support.view_as_started" })
      .select("company message createdAt").sort({ createdAt: -1 }).limit(10).lean(),
    getWorkers(now),
  ]);

  // company names for every id shown
  const ids = new Set();
  msg.topFailing.forEach((r) => r._id.business && ids.add(String(r._id.business)));
  pay.forEach((p) => p.byCompany.forEach((r) => r._id && ids.add(String(r._id))));
  viewAs.forEach((v) => v.company && ids.add(String(v.company)));
  const names = Object.fromEntries(
    (await Company.find({ _id: { $in: [...ids] } }).select("companyName").lean()).map((c) => [String(c._id), c.companyName])
  );

  return {
    generatedAt: new Date(now),
    server: { ...getPressureSnapshot(), node: process.version, environment: process.env.NODE_ENV || "development" },
    database: { ...db, state: mongoose.connection.readyState },
    jobs,
    // every server process that reported in the last few minutes (each records its own load)
    workers: workers.map((w) => ({ worker: w.worker, startedAt: w.startedAt, updatedAt: w.updatedAt, ...w.snapshot })),
    messaging: {
      totals: msg.totals,
      topFailing: msg.topFailing.map((r) => ({ company: names[String(r._id.business)] || "—", channel: r._id.channel, failed: r.failed, lastAt: r.lastAt, lastError: r.lastError })),
    },
    payments: pay.map((p) => ({ ...p, byCompany: p.byCompany.map((r) => ({ company: names[String(r._id)] || "—", count: r.count, amount: r.amount })) })),
    licences: {
      counts: Object.fromEntries(licenceCounts.map((r) => [r._id, r.count])),
      attention,
      lockedCompanies: locked,
    },
    security: {
      last24h: Object.fromEntries(security.map((r) => [r._id, { count: r.count, lastAt: r.lastAt }])),
      viewAsSessions: viewAs.map((v) => ({ company: names[String(v.company)] || "—", message: v.message, at: v.createdAt })),
    },
  };
};

// Short-lived cache, same pattern as routes/usageAnalytics.js: this endpoint now has two callers
// (the Health tab, which auto-polls every 60s, and System Admin Overview's status banner) that can
// land within moments of each other, and every field here comes from several real aggregates across
// SmsLog/Mpesa/Coop/Kcb/AuditLog/Company — not worth re-running twice for the same few seconds.
// Short enough that "is everything OK right now" never feels stale; ?refresh=1 bypasses it.
const CACHE_MS = 15 * 1000;
let cache = { at: 0, data: null };

router.get("/", async (req, res, next) => {
  try {
    if (req.query.refresh === "1" || !cache.data || Date.now() - cache.at > CACHE_MS) {
      cache = { at: Date.now(), data: await buildHealth() };
    }
    res.json(cache.data);
  } catch (err) {
    next(err);
  }
});

export default router;
