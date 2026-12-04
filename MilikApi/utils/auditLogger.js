import AuditLog from "../models/AuditLog.js";

const toId = (value) => (value?._id || value ? String(value?._id || value) : "");

export const getActorName = (user = {}) =>
  [user?.surname, user?.otherNames].filter(Boolean).join(" ").trim() ||
  user?.name ||
  user?.email ||
  "";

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
      severity,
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
