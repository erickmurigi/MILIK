import AuditLog from "../models/AuditLog.js";

const toId = (value) => (value?._id || value ? String(value?._id || value) : "");

export const getActorName = (user = {}) =>
  [user?.surname, user?.otherNames].filter(Boolean).join(" ").trim() ||
  user?.name ||
  user?.email ||
  "";

// "Critical" must stay meaningful: everyday record edits (create/update/transfer…) are never
// critical, whatever the caller passed. Deletes, reversals, voids, write-offs and anything about users,
// roles, the company, licences, settings, security or the books keep the severity they were given.
const ROUTINE_ACTION = /\.(create|created|update|updated|transfer_unit|rollback_transfer|reinstate|terminate|document_added|interaction\.created|update_reservation|legal_status_update|link_user|reassign|transfer_book|update_price|bulk_reprice|signed_copy)$/;
const SENSITIVE_ACTION = /^(users|roles|company|licence|settings|auth|support|finance|accounting_period|hr[.]payroll|hr[.]employees[.]update_sensitive)([.]|$)/;
export const effectiveSeverity = (action = "", severity = "important") =>
  severity === "critical" && ROUTINE_ACTION.test(action) && !SENSITIVE_ACTION.test(action) ? "important" : severity;

export const logAuditEvent = async ({
  req = null,
  company,
  actor = null,
  action,
  category = "system",
  severity = "important",
  targetType = "",
  targetId = "",
  targetName = "",
  message,
  changes = [],
  metadata = {},
}) => {
  try {
    const companyId = toId(company);
    if (!companyId || !action || !message) return null;

    const requestUser = req?.user || {};
    const actorPayload = actor || requestUser;
    const actorId = toId(actorPayload?.id || actorPayload?._id);

    return await AuditLog.create({
      company: companyId,
      actor: /^[a-f\d]{24}$/i.test(actorId) ? actorId : null,
      actorName: getActorName(actorPayload),
      actorEmail: actorPayload?.email || "",
      action,
      category,
      severity: effectiveSeverity(action, severity),
      targetType,
      targetId: toId(targetId),
      targetName,
      message,
      changes: Array.isArray(changes) ? changes : [],
      metadata,
      ipAddress: req?.ip || req?.headers?.["x-forwarded-for"] || "",
      userAgent: req?.headers?.["user-agent"] || "",
    });
  } catch (error) {
    console.warn("Audit log write failed:", error?.message || error);
    return null;
  }
};

// Many events from one request in a single write (e.g. one per unit of a bulk reprice), so each record
// keeps its own history without N round trips. Same fields and rules as logAuditEvent; never throws.
export const logAuditEvents = async ({ req = null, company, actor = null, category = "system", severity = "important", entries = [] }) => {
  try {
    const companyId = toId(company);
    if (!companyId || !entries.length) return [];
    const actorPayload = actor || req?.user || {};
    const actorId = toId(actorPayload?.id || actorPayload?._id);
    const shared = {
      company: companyId,
      actor: /^[a-f\d]{24}$/i.test(actorId) ? actorId : null,
      actorName: getActorName(actorPayload),
      actorEmail: actorPayload?.email || "",
      category,
      ipAddress: req?.ip || req?.headers?.["x-forwarded-for"] || "",
      userAgent: req?.headers?.["user-agent"] || "",
    };
    return await AuditLog.insertMany(entries.filter((e) => e.action && e.message).map((e) => ({
      ...shared,
      action: e.action,
      severity: effectiveSeverity(e.action, e.severity || severity),
      targetType: e.targetType || "",
      targetId: toId(e.targetId),
      targetName: e.targetName || "",
      message: e.message,
      changes: Array.isArray(e.changes) ? e.changes : [],
      metadata: e.metadata || {},
    })), { ordered: false });
  } catch (error) {
    console.warn("Audit log write failed:", error?.message || error);
    return [];
  }
};

// Builds a [{ field, from, to }] list for only the fields that actually changed between two plain
// objects — pass the field list explicitly (don't diff every key) so irrelevant/internal fields
// (updatedAt, __v, computed totals) never leak into the audit trail as noise.
export const diffFields = (before = {}, after = {}, fields = []) => {
  const changes = [];
  for (const field of fields) {
    const from = before?.[field];
    const to = after?.[field];
    const same = from === to || (from == null && to == null) || JSON.stringify(from ?? null) === JSON.stringify(to ?? null);
    if (!same) changes.push({ field, from: from ?? null, to: to ?? null });
  }
  return changes;
};
