// Milik licences. Each company's licence points at a client + contract in the licence provider company
// (Milik Software Limited): the contract carries the monthly fee (billing frequency per client) and the
// one-off implementation fee, and Contract Management bills it. Status is derived here from that
// contract's unpaid invoices, and a suspended licence locks the company until it is paid.
//
//   unmanaged  plan "none" — never enforced
//   setup      a paid plan with no active contract linked yet — never enforced
//   trial      trial running (plan "trial")
//   active     nothing overdue
//   grace      an invoice is past due, but within the grace days
//   suspended  past the grace days, the contract ended, or the trial ran out
import Company, { COMPANY_CACHE_TOPIC } from "../models/Company.js";
import { invalidate } from "../utils/cacheBus.js";
import User from "../models/User.js";
import ClientContract from "../modules/clients/models/ClientContract.js";
import ClientInvoice, { CLIENT_INVOICE_OPEN_STATUSES } from "../modules/clients/models/ClientInvoice.js";
import { logAuditEvent } from "../utils/auditLogger.js";
import { createError } from "../utils/error.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const ENDED_CONTRACT = new Set(["terminated", "cancelled", "expired"]);
const NOT_YET_LIVE = new Set(["draft", "pending_approval"]);
const fmt = (d) => new Date(d).toISOString().slice(0, 10);
// Licence dates are calendar days in Kenya (UTC+3): a trial "ending 20 Dec" runs through the whole of
// 20 Dec, to 23:59:59 Nairobi time — not until 03:00 that morning (UTC midnight).
const KENYA_OFFSET_MS = 3 * 60 * 60 * 1000;
const endOfKenyaDay = (value) => {
  const d = new Date(value);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1) - KENYA_OFFSET_MS - 1);
};

export const getLicenceProvider = () =>
  Company.findOne({ isLicenceProvider: true }).select("_id companyName").lean();

export const requireLicenceProvider = async () => {
  const provider = await getLicenceProvider();
  if (!provider) throw createError(409, "No company is set as the licence provider (Milik Software Limited)");
  return provider;
};

// Pure: what a licence's status is, given its contract and that contract's overdue invoices.
// overdue = { amount, oldestDue } or null.
export const computeLicenceStatus = ({ licence = {}, contract = null, overdue = null, now = new Date() }) => {
  const plan = licence.plan || "none";
  const base = { overdueAmount: 0, oldestOverdueDue: null, suspendsOn: null };

  if (plan === "none") return { ...base, status: "unmanaged", statusReason: "" };
  if (plan === "internal") return { ...base, status: "active", statusReason: "Internal company" };

  if (plan === "trial") {
    const lastDay = licence.trialEndsAt ? new Date(licence.trialEndsAt) : null;
    const ends = lastDay ? endOfKenyaDay(lastDay) : null;
    if (ends && now > ends) return { ...base, status: "suspended", statusReason: `Trial ended on ${fmt(lastDay)}` };
    return { ...base, status: "trial", statusReason: lastDay ? `Trial ends on ${fmt(lastDay)}` : "Trial with no end date", suspendsOn: ends };
  }

  // A perpetual licence is owned outright: its contract only covers support, so an unpaid or ended
  // support contract is a warning (grace, never suspended) — the client is never locked out.
  const perpetual = plan === "perpetual";
  if (!contract) return { ...base, status: perpetual ? "active" : "setup", statusReason: perpetual ? "Perpetual licence (no support contract)" : "No contract linked" };
  if (NOT_YET_LIVE.has(contract.status)) return { ...base, status: "setup", statusReason: `Contract ${contract.contractNumber || ""} is not active yet`.replace("  ", " ") };
  if (perpetual && (ENDED_CONTRACT.has(contract.status) || contract.status === "suspended")) {
    return { ...base, status: "active", statusReason: `Perpetual licence — support contract ${contract.contractNumber || ""} is ${contract.status}`.replace("  ", " ") };
  }
  if (ENDED_CONTRACT.has(contract.status)) return { ...base, status: "suspended", statusReason: `Contract ${contract.contractNumber || ""} is ${contract.status}` };
  if (contract.status === "suspended") return { ...base, status: "suspended", statusReason: `Contract ${contract.contractNumber || ""} is suspended` };

  if (!overdue || !(overdue.amount > 0.005) || !overdue.oldestDue) return { ...base, status: "active", statusReason: "Paid up" };

  const oldestDue = new Date(overdue.oldestDue);
  const suspendsOn = new Date(oldestDue.getTime() + Math.max(0, Number(licence.graceDays ?? 7)) * DAY_MS);
  const amount = Math.round(overdue.amount * 100) / 100;
  const detail = { overdueAmount: amount, oldestOverdueDue: oldestDue, suspendsOn };
  if (perpetual) {
    return { ...detail, suspendsOn: null, status: "grace", statusReason: `Support overdue ${amount.toLocaleString("en-KE")} since ${fmt(oldestDue)} — perpetual licence, not suspended` };
  }
  if (now >= suspendsOn) {
    return { ...detail, status: "suspended", statusReason: `Overdue ${amount.toLocaleString("en-KE")} since ${fmt(oldestDue)}` };
  }
  return { ...detail, status: "grace", statusReason: `Overdue ${amount.toLocaleString("en-KE")} since ${fmt(oldestDue)} — suspends on ${fmt(suspendsOn)}` };
};

// Lock follows the licence only when enforcement put it there: a manual lock is never lifted here.
export const nextLockState = ({ company, status }) => {
  const licence = company.licence || {};
  const shouldLock = status === "suspended" && licence.autoSuspend !== false;
  if (shouldLock && !company.locked) return { locked: true, lockedByLicence: true };
  if (!shouldLock && company.locked && licence.lockedByLicence) return { locked: false, lockedByLicence: false };
  return null;
};

// One query for every licensed contract's overdue invoices: contractId -> { amount, oldestDue }.
const loadOverdueByContract = async (providerId, contractIds, now) => {
  if (!contractIds.length) return new Map();
  const rows = await ClientInvoice.aggregate([
    { $match: { business: providerId, contract: { $in: contractIds }, status: { $in: CLIENT_INVOICE_OPEN_STATUSES }, dueDate: { $lt: now } } },
    {
      $project: {
        contract: 1, dueDate: 1,
        outstanding: {
          $subtract: [
            { $ifNull: ["$adjustedTotal", { $subtract: [{ $add: [{ $ifNull: ["$total", 0] }, { $ifNull: ["$debitedAmount", 0] }] }, { $ifNull: ["$creditedAmount", 0] }] }] },
            { $ifNull: ["$paidAmount", 0] },
          ],
        },
      },
    },
    { $match: { outstanding: { $gt: 0.005 } } },
    { $group: { _id: "$contract", amount: { $sum: "$outstanding" }, oldestDue: { $min: "$dueDate" } } },
  ]);
  return new Map(rows.map((r) => [String(r._id), { amount: r.amount, oldestDue: r.oldestDue }]));
};

// Recomputes licences (all managed ones, or just `companyIds`), saves the changes, and locks/unlocks.
export const refreshLicences = async ({ companyIds = null, req = null, now = new Date() } = {}) => {
  const filter = companyIds ? { _id: { $in: companyIds } } : { "licence.plan": { $nin: ["none", null] } };
  const companies = await Company.find(filter).select("companyName locked licence").lean();
  if (!companies.length) return { checked: 0, changed: 0, locked: 0, unlocked: 0 };

  const provider = await getLicenceProvider();
  const contractIds = provider ? companies.map((c) => c.licence?.contract).filter(Boolean) : [];
  const [contracts, overdueMap] = await Promise.all([
    contractIds.length ? ClientContract.find({ _id: { $in: contractIds }, business: provider._id }).select("status contractNumber").lean() : [],
    provider ? loadOverdueByContract(provider._id, contractIds, now) : new Map(),
  ]);
  const contractById = new Map(contracts.map((c) => [String(c._id), c]));

  const ops = [];
  const events = [];
  let locked = 0, unlocked = 0;
  for (const company of companies) {
    const licence = company.licence || {};
    const contractId = licence.contract ? String(licence.contract) : null;
    const result = computeLicenceStatus({
      licence,
      contract: contractId ? contractById.get(contractId) || null : null,
      overdue: contractId ? overdueMap.get(contractId) || null : null,
      now,
    });
    const lock = nextLockState({ company, status: result.status });
    const $set = {
      "licence.status": result.status,
      "licence.statusReason": result.statusReason,
      "licence.overdueAmount": result.overdueAmount,
      "licence.oldestOverdueDue": result.oldestOverdueDue,
      "licence.suspendsOn": result.suspendsOn,
      "licence.checkedAt": now,
    };
    if (lock) {
      $set.locked = lock.locked;
      $set["licence.lockedByLicence"] = lock.lockedByLicence;
      if (lock.locked) locked += 1; else unlocked += 1;
    }
    // timestamps: false — an hourly status check must not bump Company.updatedAt: printed documents
    // (statement PDFs/Excel) key their caches on it, so touching it re-rendered every document hourly
    ops.push({ updateOne: { filter: { _id: company._id }, update: { $set }, timestamps: false } });
    if (result.status !== licence.status || lock) events.push({ company, from: licence.status, result, lock });
  }
  if (ops.length) {
    await Company.bulkWrite(ops, { ordered: false });
    // bulkWrite skips the Company query hooks, so drop the cached copies here — otherwise a lock or
    // unlock takes up to a minute to reach signed-in sessions (verifyToken's company cache)
    ops.forEach((op) => invalidate(COMPANY_CACHE_TOPIC, String(op.updateOne.filter._id)));
  }

  await Promise.all(events.map(({ company, from, result, lock }) => logAuditEvent({
    req,
    company: company._id,
    action: "licence.status_change",
    category: "company",
    severity: result.status === "suspended" || lock ? "critical" : "important",
    targetType: "Company",
    targetId: company._id,
    targetName: company.companyName,
    message: `Licence ${from || "unmanaged"} → ${result.status}${lock ? (lock.locked ? " (company locked)" : " (company unlocked)") : ""}: ${result.statusReason || "—"}`,
    metadata: { from, to: result.status, lock },
  })));

  return { checked: companies.length, changed: events.length, locked, unlocked };
};

// Licences tied to a provider client's contracts — after a payment, only those need rechecking.
// A user takes one seat, in their home (primary) company — not `company`, which follows them as they
// switch between companies. Milik's own system/admin accounts never take a seat.
export const seatFilter = (companyId) => ({
  isActive: { $ne: false },
  isSystemAuditUser: { $ne: true },
  isSystemAdmin: { $ne: true },
  superAdminAccess: { $ne: true },
  $or: [{ primaryCompany: companyId }, { primaryCompany: null, company: companyId }],
});

// Seat limit: maxUsers 0 means unlimited.
export const assertSeatAvailable = async (companyId, adding = 1, { excludeUserId = null } = {}) => {
  const company = await Company.findById(companyId).select("companyName licence.maxUsers").lean();
  const max = Number(company?.licence?.maxUsers || 0);
  if (!max) return;
  const filter = seatFilter(company._id);
  if (excludeUserId) filter._id = { $ne: excludeUserId };
  const used = await User.countDocuments(filter);
  if (used + adding > max) {
    throw createError(409, `${company.companyName} is licensed for ${max} user${max === 1 ? "" : "s"} and already has ${used}. Ask Milik to add seats.`);
  }
};

// ── Recheck soon after the provider records a payment ─────────────────────────────────────────────
// Payments reach a licence invoice by many paths (receipts, credit, M-Pesa matching, credit notes,
// reversals), so instead of hooking each one: any successful write to Contract Management by the
// provider company schedules one debounced recheck. A client who pays is unlocked within seconds.
const RECHECK_DELAY_MS = 5000;
const PROVIDER_TTL_MS = 5 * 60 * 1000;
let recheckTimer = null;
let providerCache = { id: null, at: 0 };

const providerId = async () => {
  if (Date.now() - providerCache.at > PROVIDER_TTL_MS) {
    const p = await getLicenceProvider();
    providerCache = { id: p ? String(p._id) : null, at: Date.now() };
  }
  return providerCache.id;
};

export const scheduleLicenceRecheck = () => {
  if (recheckTimer) return;
  recheckTimer = setTimeout(() => {
    recheckTimer = null;
    refreshLicences().catch((err) => console.error("[Licence] recheck failed:", err?.message || err));
  }, RECHECK_DELAY_MS);
  recheckTimer.unref?.();
};

export const licenceRecheckOnWrite = (req, res, next) => {
  if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return next();
  res.on("finish", () => {
    if (res.statusCode >= 400) return;
    const active = String(req.headers?.["x-company-id"] || req.user?.company || "");
    providerId()
      .then((id) => { if (id && active === id) scheduleLicenceRecheck(); })
      .catch(() => {});
  });
  next();
};
