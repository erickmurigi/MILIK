import express from "express";
import AuditLog from "../models/AuditLog.js";
import User from "../models/User.js";
import RentPayment from "../models/RentPayment.js";
import Tenant from "../models/Tenant.js";
import { verifyUser } from "../controllers/verifyToken.js";

const router = express.Router();

const isSystemAdmin = (user = {}) => Boolean(user?.isSystemAdmin || user?.superAdminAccess);
const actorName = (user = {}) =>
  [user?.surname, user?.otherNames].filter(Boolean).join(" ").trim() ||
  user?.email ||
  "System";

const receiptName = (payment = {}) => payment?.receiptNumber || payment?.referenceNumber || String(payment?._id || "receipt");

const ALL_COMPANIES = "all";

const canViewCompanyAudit = (user = {}, companyId = "") => {
  if (isSystemAdmin(user)) return true;
  if (companyId === ALL_COMPANIES) return false;
  if (!companyId) return false;
  const assignedIds = [
    user?.company?._id || user?.company,
    user?.primaryCompany?._id || user?.primaryCompany,
    ...(Array.isArray(user?.accessibleCompanies) ? user.accessibleCompanies.map((item) => item?._id || item) : []),
    ...(Array.isArray(user?.companyAssignments) ? user.companyAssignments.map((item) => item?.company?._id || item?.company) : []),
  ].filter(Boolean).map(String);

  // userControl just means "allowed to sign in at all" (models/User.js) and defaults true for
  // every normal user — it was wrongly OR'd in here, which made this effectively true for any
  // active user assigned to the company, not just admins. Real admin-role flags only.
  const hasAdminRole = Boolean(user?.adminAccess || user?.setupAccess || user?.companySetupAccess);
  return hasAdminRole && assignedIds.includes(String(companyId));
};

const shouldIncludeCategory = (categoryFilter, category) =>
  categoryFilter === "all" || categoryFilter === category;

const shouldIncludeSeverity = (severityFilter, severity) =>
  severityFilter === "all" || severityFilter === severity;

const buildDerivedCriticalEvents = async ({ companyId, category, severity, limit }) => {
  const events = [];

  if (shouldIncludeCategory(category, "finance") && shouldIncludeSeverity(severity, "critical")) {
    const reversedReceipts = await RentPayment.find({
      business: companyId,
      isReversed: true,
      reversedAt: { $ne: null },
    })
      .select("receiptNumber referenceNumber amount reversalReason reversalEntry reversedAt reversedBy tenant updatedAt")
      .populate("reversedBy", "surname otherNames email")
      .populate("tenant", "name tenantCode")
      .sort({ reversedAt: -1, updatedAt: -1 })
      .limit(limit)
      .lean();

    reversedReceipts.forEach((payment) => {
      events.push({
        _id: `derived-receipt-reversal-${payment._id}`,
        company: companyId,
        actor: payment.reversedBy?._id || null,
        actorName: actorName(payment.reversedBy),
        actorEmail: payment.reversedBy?.email || "",
        action: "receipts.reverse",
        category: "finance",
        severity: "critical",
        targetType: "Receipt",
        targetId: String(payment._id),
        targetName: receiptName(payment),
        message: `Reversed receipt ${receiptName(payment)}`,
        metadata: {
          source: "receipt_record",
          amount: payment.amount,
          reason: payment.reversalReason || "",
          tenant: payment.tenant?.name || payment.tenant?.tenantCode || payment.tenant || "",
          reversalEntry: payment.reversalEntry || null,
        },
        createdAt: payment.reversedAt || payment.updatedAt,
        updatedAt: payment.updatedAt,
      });
    });
  }

  if (shouldIncludeCategory(category, "property") && shouldIncludeSeverity(severity, "critical")) {
    const terminatedTenants = await Tenant.find({
      business: companyId,
      status: { $in: ["terminated", "moved_out"] },
      $or: [{ terminationDate: { $ne: null } }, { moveOutDate: { $ne: null } }],
    })
      .select("name tenantCode unit terminationDate moveOutDate terminationReason depositRefundAmount depositRefundStatus updatedAt")
      .sort({ updatedAt: -1 })
      .limit(limit)
      .lean();

    terminatedTenants.forEach((tenant) => {
      events.push({
        _id: `derived-tenant-termination-${tenant._id}`,
        company: companyId,
        actor: null,
        actorName: "System",
        actorEmail: "",
        action: "tenants.terminate",
        category: "property",
        severity: "important",
        targetType: "Tenant",
        targetId: String(tenant._id),
        targetName: tenant.name || tenant.tenantCode || String(tenant._id),
        message: `Terminated tenant ${tenant.name || tenant.tenantCode || tenant._id}`,
        metadata: {
          source: "tenant_record",
          terminationDate: tenant.terminationDate || tenant.moveOutDate || null,
          terminationReason: tenant.terminationReason || "",
          depositRefundAmount: tenant.depositRefundAmount || 0,
          depositRefundStatus: tenant.depositRefundStatus || "",
          unit: tenant.unit || null,
        },
        createdAt: tenant.updatedAt || tenant.terminationDate || tenant.moveOutDate,
        updatedAt: tenant.updatedAt,
      });
    });

    const transferredTenants = await Tenant.find({
      business: companyId,
      "unitTransferHistory.0": { $exists: true },
    })
      .select("name tenantCode unitTransferHistory updatedAt")
      .populate("unitTransferHistory.transferredBy", "surname otherNames email")
      .sort({ updatedAt: -1 })
      .limit(limit)
      .lean();

    transferredTenants.forEach((tenant) => {
      (tenant.unitTransferHistory || []).forEach((transfer) => {
        events.push({
          _id: `derived-tenant-transfer-${tenant._id}-${transfer._id || transfer.effectiveDate || transfer.toUnit}`,
          company: companyId,
          actor: transfer.transferredBy?._id || null,
          actorName: actorName(transfer.transferredBy),
          actorEmail: transfer.transferredBy?.email || "",
          action: "tenants.transfer_unit",
          category: "property",
          severity: "important",
          targetType: "Tenant",
          targetId: String(tenant._id),
          targetName: tenant.name || tenant.tenantCode || String(tenant._id),
          message: `Transferred tenant ${tenant.name || tenant.tenantCode || tenant._id} to another unit`,
          metadata: {
            source: "tenant_transfer_history",
            fromUnit: transfer.fromUnit || null,
            toUnit: transfer.toUnit || null,
            effectiveDate: transfer.effectiveDate || null,
            reason: transfer.reason || "",
          },
          createdAt: transfer.effectiveDate || tenant.updatedAt,
          updatedAt: tenant.updatedAt,
        });
      });
    });
  }

  return events;
};

// Shared by both the list and export routes — builds the Mongo query + resolves the actor/date
// filters the frontend's Activities tab exposes (category, severity, actor, from/to).
const buildLogQuery = (req, companyId) => {
  const category = String(req.query.category || "all");
  const severity = String(req.query.severity || "all");
  const actor = String(req.query.actor || "").trim();
  const from = req.query.from ? new Date(String(req.query.from)) : null;
  const to = req.query.to ? new Date(String(req.query.to)) : null;

  // "all" = every company (Milik admins only — the routes check canViewCompanyAudit first).
  const query = companyId === ALL_COMPANIES ? {} : { company: companyId };
  if (category !== "all") query.category = category;
  const q = String(req.query.q || "").trim();
  if (q) {
    const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    query.$and = [...(query.$and || []), { $or: [{ message: re }, { targetName: re }, { action: re }, { actorName: re }, { actorEmail: re }] }];
  }
  if (severity !== "all") query.severity = severity;
  if (actor) {
    if (/^[a-f\d]{24}$/i.test(actor)) query.actor = actor;
    else {
      const re = new RegExp(actor.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      query.$or = [{ actorName: re }, { actorEmail: re }];
    }
  }
  if (from || to) {
    query.createdAt = {};
    if (from && !Number.isNaN(from.getTime())) query.createdAt.$gte = from;
    if (to && !Number.isNaN(to.getTime())) query.createdAt.$lte = new Date(to.setHours(23, 59, 59, 999));
  }
  return { query, category, severity };
};

router.get("/", verifyUser, async (req, res, next) => {
  try {
    const companyId = String(req.query.companyId || req.user?.company?._id || req.user?.company || "");
    if (!canViewCompanyAudit(req.user, companyId)) {
      return res.status(403).json({ message: "You are not allowed to view this company activity log" });
    }

    const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 300);
    const { query, category, severity } = buildLogQuery(req, companyId);

    // ?page= asks for server-side paging over the stored log (System Admin's Audit panel), so every
    // event is reachable and the total is exact. Derived events aren't stored rows and can't be paged
    // alongside them, so they're only folded into the unpaged read below.
    if (req.query.page !== undefined) {
      const page = Math.max(Number.parseInt(req.query.page, 10) || 1, 1);
      const [logs, total, critical] = await Promise.all([
        AuditLog.find(query).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
        AuditLog.countDocuments(query),
        severity === "all" || severity === "critical"
          ? AuditLog.countDocuments({ ...query, severity: "critical" })
          : 0,
      ]);
      return res.json({ logs, total, critical, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) });
    }

    const logs = await AuditLog.find(query)
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean();

    // Derived events aren't stored rows, so they can't match an actor/date-range query the same
    // way — only fold them in on an unfiltered-by-actor-or-date request.
    const derivedEvents = (companyId !== ALL_COMPANIES && !req.query.actor && !req.query.from && !req.query.to && !req.query.q)
      ? await buildDerivedCriticalEvents({ companyId, category, severity, limit })
      : [];
    const explicitEventKeys = new Set(
      logs.map((log) => `${log.action}:${String(log.targetId || "")}`)
    );
    const mergedLogs = [
      ...logs,
      ...derivedEvents.filter((event) => !explicitEventKeys.has(`${event.action}:${String(event.targetId || "")}`)),
    ]
      .filter((event) => event.createdAt)
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
      .slice(0, limit);

    res.json({ logs: mergedLogs });
  } catch (error) {
    next(error);
  }
});

// CSV export — same filters as the list view, capped higher since it's a one-off download rather
// than a page render. Streams as an attachment so large exports don't have to buffer in the browser.
router.get("/export", verifyUser, async (req, res, next) => {
  try {
    const companyId = String(req.query.companyId || req.user?.company?._id || req.user?.company || "");
    if (!canViewCompanyAudit(req.user, companyId)) {
      return res.status(403).json({ message: "You are not allowed to export this company activity log" });
    }

    const { query } = buildLogQuery(req, companyId);
    const allCompanies = companyId === ALL_COMPANIES;
    let logsQuery = AuditLog.find(query).sort({ createdAt: -1 }).limit(5000);
    // a cross-company export needs to say whose event each row is
    if (allCompanies) logsQuery = logsQuery.populate("company", "companyName");
    const logs = await logsQuery.lean();

    const esc = (value) => {
      const s = value == null ? "" : String(value);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const header = [...(allCompanies ? ["Company"] : []), "Date", "Actor", "Actor Email", "Action", "Category", "Severity", "Message", "Target Type", "Target Name", "Changes"];
    const rows = logs.map((log) => [
      ...(allCompanies ? [log.company?.companyName || ""] : []),
      new Date(log.createdAt).toISOString(),
      log.actorName || "System",
      log.actorEmail || "",
      log.action,
      log.category,
      log.severity,
      log.message,
      log.targetType || "",
      log.targetName || "",
      (log.changes || []).map((c) => `${c.field}: ${c.from ?? "—"} -> ${c.to ?? "—"}`).join("; "),
    ]);
    const csv = [header, ...rows].map((row) => row.map(esc).join(",")).join("\r\n");

    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="activity-log-${Date.now()}.csv"`);
    res.send(csv);
  } catch (error) {
    next(error);
  }
});

router.get("/sessions", verifyUser, async (req, res, next) => {
  try {
    const companyId = String(req.query.companyId || req.user?.company?._id || req.user?.company || "");
    if (!canViewCompanyAudit(req.user, companyId)) {
      return res.status(403).json({ message: "You are not allowed to view this company sessions page" });
    }

    const users = await User.find({
      isSystemAuditUser: { $ne: true },
      $or: [
        { company: companyId },
        { primaryCompany: companyId },
        { accessibleCompanies: companyId },
      ],
    })
      .select("surname otherNames email profile adminAccess setupAccess companySetupAccess userControl isActive locked lastLogin updatedAt createdAt")
      .sort({ lastLogin: -1, updatedAt: -1 })
      .lean();

    res.json({ sessions: users });
  } catch (error) {
    next(error);
  }
});

export default router;
