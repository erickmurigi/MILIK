// System Administration → Analytics: which clients actually use Milik, how much, and who is at risk.
// Milik admins only. Built from UsageDaily (utils/usageTracker.js) plus the work each company did
// in the last 30 days (receipts, invoices, deals, car wash jobs, POS sales, vouchers, SMS).
import express from "express";
import mongoose from "mongoose";
import { verifyUser } from "../controllers/verifyToken.js";
import { isSystemAdminUser } from "../utils/permissionControl.js";
import { createError } from "../utils/error.js";
import UsageDaily from "../models/UsageDaily.js";
import Company from "../models/Company.js";
import User from "../models/User.js";
import ClientContract from "../modules/clients/models/ClientContract.js";
import { nairobiDay } from "../utils/usageTracker.js";

const router = express.Router();
const DAY_MS = 86400000;
const CACHE_MS = 2 * 60 * 1000;

router.use(verifyUser, (req, _res, next) =>
  isSystemAdminUser(req.user) ? next() : next(createError(403, "Only Milik admins can see usage analytics")));

// collection → label; every one is scoped by `business` and stamped with createdAt
const WORK = [
  ["rentpayments", "Receipts", { isReversed: { $ne: true } }],
  ["tenantinvoices", "Rent invoices", {}],
  ["saledeals", "Sales deals", {}],
  ["salepayments", "Sale payments", {}],
  ["carwashjobs", "Car wash jobs", {}],
  ["possales", "POS sales", {}],
  ["paymentvouchers", "Payment vouchers", {}],
  ["clientinvoices", "Client invoices", {}],
];

const MODULE_LABELS = {
  propertyManagement: "Property Mgmt", accounts: "Accounts", propertySale: "Property Sales", carwash: "Car Wash",
  hr: "HR & Payroll", inventory: "Inventory", pos: "POS", clients: "Contract Mgmt", legal: "Legal", general: "General",
};
const TRACKED_MODULES = Object.keys(MODULE_LABELS).filter((k) => k !== "general");
const PAYING_PLANS = new Set(["subscription", "perpetual"]);

const clamp01 = (n) => Math.max(0, Math.min(1, n));

/**
 * 0–100. Weighted toward habit: how many working days they used Milik (40), share of their users
 * who are active (25), share of switched-on modules actually opened (20), and real work done (15).
 */
export const healthScore = ({ activeDays30, activeUsers30, totalUsers, modulesUsed, modulesEnabled, work30 }) => {
  const habit = clamp01(activeDays30 / 21); // ~working days in 30
  const seats = totalUsers ? clamp01(activeUsers30 / totalUsers) : 0;
  const adoption = modulesEnabled ? clamp01(modulesUsed / modulesEnabled) : 0;
  const work = clamp01(Math.log10(1 + work30) / 3); // 1,000 records a month = full marks
  return Math.round(habit * 40 + seats * 25 + adoption * 20 + work * 15);
};

// a failing collection shows as zero work rather than breaking the whole page, but it is logged
const logWorkError = (collection) => (err) => {
  console.error(`[usage-analytics] work count failed for ${collection}:`, err?.message || err);
  return [];
};

const workDone = async (since) => {
  const out = new Map(); // business → { total, byType }
  // An ObjectId starts with its creation second, so `_id >= sinceId` walks the _id index over just
  // the last 30 days' records. createdAt alone has no index here (they all lead with business), so
  // it used to read every record of every company in all these collections.
  const sinceId = mongoose.Types.ObjectId.createFromTime(Math.floor(since.getTime() / 1000));
  await Promise.all(WORK.map(async ([collection, label, extra]) => {
    const rows = await mongoose.connection.db.collection(collection).aggregate([
      { $match: { _id: { $gte: sinceId }, createdAt: { $gte: since }, ...extra } },
      { $group: { _id: "$business", n: { $sum: 1 } } },
    ]).toArray().catch(logWorkError(collection));
    for (const r of rows) {
      if (!r._id) continue;
      const k = String(r._id);
      const entry = out.get(k) || { total: 0, byType: {} };
      entry.total += r.n;
      entry.byType[label] = r.n;
      out.set(k, entry);
    }
  }));
  // SMS actually delivered
  const sms = await mongoose.connection.db.collection("smslogs").aggregate([
    { $match: { sentAt: { $gte: since }, status: "sent", channel: "sms" } },
    { $group: { _id: "$business", n: { $sum: 1 } } },
  ]).toArray().catch(logWorkError("smslogs"));
  for (const r of sms) {
    if (!r._id) continue;
    const k = String(r._id);
    const entry = out.get(k) || { total: 0, byType: {} };
    entry.total += r.n;
    entry.byType["SMS sent"] = r.n;
    out.set(k, entry);
  }
  return out;
};

let cache = { at: 0, data: null };

const buildOverview = async (now = Date.now()) => {
  const today = nairobiDay(now);
  const d7 = nairobiDay(now - 6 * DAY_MS);
  const d30 = nairobiDay(now - 29 * DAY_MS);
  const d60 = nairobiDay(now - 59 * DAY_MS);
  const since30 = new Date(now - 30 * DAY_MS);

  const [usage, prevUsage, companies, userCounts, work, daily] = await Promise.all([
    UsageDaily.aggregate([
      { $match: { day: { $gte: d30, $lte: today } } },
      { $project: { company: 1, user: 1, day: 1, requests: 1, actions: 1, lastAt: 1, modules: { $objectToArray: "$modules" } } },
      {
        $group: {
          _id: "$company",
          days: { $addToSet: "$day" },
          users: { $addToSet: "$user" },
          users7: { $addToSet: { $cond: [{ $gte: ["$day", d7] }, "$user", null] } },
          requests: { $sum: "$requests" },
          actions: { $sum: "$actions" },
          lastAt: { $max: "$lastAt" },
          modules: { $push: "$modules" },
        },
      },
    ]),
    UsageDaily.aggregate([
      { $match: { day: { $gte: d60, $lt: d30 } } },
      { $group: { _id: "$company", requests: { $sum: "$requests" }, lastAt: { $max: "$lastAt" } } },
    ]),
    Company.find({ isLicenceProvider: { $ne: true } })
      .select("companyName companyCode modules isActive accountStatus locked licence.plan licence.status licence.maxUsers licence.contract createdAt").lean(),
    // same membership rule as the company detail below (home company OR accessibleCompanies),
    // never the per-company system audit actor or Milik admins; a user counts once per company
    User.aggregate([
      { $match: { isActive: { $ne: false }, isSystemAuditUser: { $ne: true }, superAdminAccess: { $ne: true } } },
      { $project: { companies: { $setUnion: [["$company"], { $ifNull: ["$accessibleCompanies", []] }] } } },
      { $unwind: "$companies" },
      { $group: { _id: "$companies", n: { $sum: 1 } } },
    ]),
    workDone(since30),
    UsageDaily.aggregate([
      { $match: { day: { $gte: d30, $lte: today } } },
      { $group: { _id: "$day", users: { $addToSet: "$user" }, companies: { $addToSet: "$company" }, requests: { $sum: "$requests" } } },
      { $project: { users: { $size: "$users" }, companies: { $size: "$companies" }, requests: 1 } },
      { $sort: { _id: 1 } },
    ]),
  ]);

  const usageBy = new Map(usage.map((u) => [String(u._id), u]));
  const prevBy = new Map(prevUsage.map((u) => [String(u._id), u]));
  const usersBy = new Map(userCounts.map((u) => [String(u._id), u.n]));

  const contractIds = companies.map((c) => c.licence?.contract).filter(Boolean);
  const contracts = contractIds.length
    ? await ClientContract.find({ _id: { $in: contractIds } }).select("mrr status").lean()
    : [];
  const mrrBy = new Map(contracts.map((c) => [String(c._id), Number(c.mrr || 0)]));

  const rows = companies.map((c) => {
    const id = String(c._id);
    const u = usageBy.get(id);
    const prev = prevBy.get(id);
    const enabled = TRACKED_MODULES.filter((k) => c.modules?.[k]);
    const used = new Map();
    for (const list of u?.modules || []) for (const { k, v } of list) used.set(k, (used.get(k) || 0) + v);
    const modulesUsed = enabled.filter((k) => used.get(k));
    const unusedModules = enabled.filter((k) => !used.get(k));
    const totalUsers = usersBy.get(id) || 0;
    const activeUsers30 = u?.users?.length || 0;
    const activeUsers7 = (u?.users7 || []).filter(Boolean).length;
    const w = work.get(id) || { total: 0, byType: {} };
    const requests30 = u?.requests || 0;
    const requestsPrev = prev?.requests || 0;
    const trendPct = requestsPrev ? Math.round(((requests30 - requestsPrev) / requestsPrev) * 100) : null;
    const lastActiveAt = u?.lastAt || prev?.lastAt || null;
    const plan = c.licence?.plan || "none";
    const paying = PAYING_PLANS.has(plan);
    const live = c.isActive !== false && String(c.accountStatus || "").toLowerCase() !== "archived";
    const score = healthScore({
      activeDays30: u?.days?.length || 0, activeUsers30, totalUsers,
      modulesUsed: modulesUsed.length, modulesEnabled: enabled.length, work30: w.total,
    });
    const idleDays = lastActiveAt ? Math.floor((now - new Date(lastActiveAt).getTime()) / DAY_MS) : null;

    const flags = [];
    if (live && (paying || plan === "trial")) {
      if (idleDays == null || idleDays >= 14) flags.push("at_risk");
      else if (trendPct != null && trendPct <= -50 && requestsPrev >= 50) flags.push("at_risk");
    }
    if (live && unusedModules.length && (u?.days?.length || 0) >= 3) flags.push("unused_modules");
    const maxUsers = c.licence?.maxUsers || 0;
    if (live && ((maxUsers && totalUsers >= Math.ceil(maxUsers * 0.9)) || (score >= 80 && activeUsers30 >= 5))) flags.push("upsell");

    return {
      _id: c._id,
      companyName: c.companyName,
      companyCode: c.companyCode,
      live,
      locked: Boolean(c.locked),
      plan,
      licenceStatus: c.licence?.status || "unmanaged",
      mrr: c.licence?.contract ? mrrBy.get(String(c.licence.contract)) || 0 : 0,
      score,
      lastActiveAt,
      idleDays,
      activeDays30: u?.days?.length || 0,
      activeUsers7,
      activeUsers30,
      totalUsers,
      maxUsers,
      modulesEnabled: enabled,
      modulesUsed,
      unusedModules,
      requests30,
      actions30: u?.actions || 0,
      trendPct,
      work30: w.total,
      workByType: w.byType,
      flags,
    };
  });

  const liveRows = rows.filter((r) => r.live);
  // MRR reflects actual billing (any company on an active/grace licence), not the account-engagement
  // "live" flag — otherwise a company deactivated for an unrelated reason silently drops out of
  // reported revenue even while still being billed. Matches the Licences panel's own total exactly.
  const mrr = rows.filter((r) => ["active", "grace"].includes(r.licenceStatus)).reduce((s, r) => s + r.mrr, 0);
  const summary = {
    companies: liveRows.length,
    activeCompanies7: liveRows.filter((r) => r.activeUsers7 > 0).length,
    activeCompanies30: liveRows.filter((r) => r.activeUsers30 > 0).length,
    activeUsers7: liveRows.reduce((s, r) => s + r.activeUsers7, 0),
    activeUsers30: liveRows.reduce((s, r) => s + r.activeUsers30, 0),
    totalUsers: liveRows.reduce((s, r) => s + r.totalUsers, 0),
    mrr,
    atRisk: liveRows.filter((r) => r.flags.includes("at_risk")).length,
    unusedModules: liveRows.filter((r) => r.flags.includes("unused_modules")).length,
    upsell: liveRows.filter((r) => r.flags.includes("upsell")).length,
    trackingSince: (await UsageDaily.findOne({}).sort({ day: 1 }).select("day").lean())?.day || null,
  };

  return { generatedAt: new Date(now), summary, daily, companies: rows.sort((a, b) => b.score - a.score), moduleLabels: MODULE_LABELS };
};

router.get("/", async (req, res, next) => {
  try {
    if (req.query.refresh === "1" || !cache.data || Date.now() - cache.at > CACHE_MS) {
      cache = { at: Date.now(), data: await buildOverview() };
    }
    res.json(cache.data);
  } catch (err) {
    next(err);
  }
});

/** One company: 90 days of activity, modules, and every user with when they last used Milik. */
router.get("/companies/:companyId", async (req, res, next) => {
  try {
    const { companyId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(companyId)) return next(createError(400, "Invalid company"));
    const cid = new mongoose.Types.ObjectId(companyId);
    const now = Date.now();
    const d30 = nairobiDay(now - 29 * DAY_MS);
    const d90 = nairobiDay(now - 89 * DAY_MS);

    const [company, daily, perUser, modules, users] = await Promise.all([
      Company.findById(cid).select("companyName companyCode modules licence.plan licence.status licence.maxUsers").lean(),
      UsageDaily.aggregate([
        { $match: { company: cid, day: { $gte: d90 } } },
        { $group: { _id: "$day", users: { $sum: 1 }, requests: { $sum: "$requests" }, actions: { $sum: "$actions" } } },
        { $sort: { _id: 1 } },
      ]),
      UsageDaily.aggregate([
        { $match: { company: cid, day: { $gte: d90 } } },
        { $project: { user: 1, day: 1, requests: 1, actions: 1, lastAt: 1, modules: { $objectToArray: "$modules" } } },
        {
          $group: {
            _id: "$user",
            lastAt: { $max: "$lastAt" },
            days30: { $sum: { $cond: [{ $gte: ["$day", d30] }, 1, 0] } },
            requests30: { $sum: { $cond: [{ $gte: ["$day", d30] }, "$requests", 0] } },
            actions30: { $sum: { $cond: [{ $gte: ["$day", d30] }, "$actions", 0] } },
            modules: { $push: "$modules" },
          },
        },
      ]),
      UsageDaily.aggregate([
        { $match: { company: cid, day: { $gte: d30 } } },
        { $project: { user: 1, modules: { $objectToArray: "$modules" } } },
        { $unwind: "$modules" },
        { $group: { _id: "$modules.k", requests: { $sum: "$modules.v" }, users: { $addToSet: "$user" } } },
        { $project: { requests: 1, users: { $size: "$users" } } },
        { $sort: { requests: -1 } },
      ]),
      User.find({ $or: [{ company: cid }, { accessibleCompanies: cid }], superAdminAccess: { $ne: true }, isSystemAuditUser: { $ne: true } })
        .select("surname otherNames email profile isActive locked lastLogin createdAt").lean(),
    ]);
    if (!company) return next(createError(404, "Company not found"));

    const byUser = new Map(perUser.map((u) => [String(u._id), u]));
    const userRows = users.map((u) => {
      const a = byUser.get(String(u._id));
      const mods = new Map();
      for (const list of a?.modules || []) for (const { k, v } of list) mods.set(k, (mods.get(k) || 0) + v);
      const topModule = [...mods.entries()].filter(([k]) => k !== "general").sort((x, y) => y[1] - x[1])[0]?.[0] || null;
      return {
        _id: u._id,
        name: `${u.surname || ""} ${u.otherNames || ""}`.trim() || u.email,
        email: u.email,
        profile: u.profile,
        isActive: u.isActive !== false && !u.locked,
        lastActiveAt: a?.lastAt || null,
        lastLogin: u.lastLogin || null,
        activeDays30: a?.days30 || 0,
        requests30: a?.requests30 || 0,
        actions30: a?.actions30 || 0,
        topModule,
      };
    }).sort((x, y) => new Date(y.lastActiveAt || 0) - new Date(x.lastActiveAt || 0));

    res.json({ company, daily, modules, users: userRows, moduleLabels: MODULE_LABELS });
  } catch (err) {
    next(err);
  }
});

export default router;
