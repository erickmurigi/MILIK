// Who did what to an M-Pesa / Co-op / KCB collection row by hand (assign, ignore, restore).
// The assigner's name is stamped on the row (metadata.manualAssignment) so the list can show it,
// and every manual action goes to the system Audit Log.
import User from "../models/User.js";
import { logAuditEvent } from "../utils/auditLogger.js";

export const resolveCollectionActor = async (req) => {
  const id = req?.user?.id || req?.user?._id || null;
  if (req?.user?.isSystemAdmin || req?.user?.superAdminAccess) {
    return { id, name: "MILIK ADMIN", email: req.user.email || "" };
  }
  if (!id) return { id: null, name: "Unknown", email: "" };
  const user = await User.findById(id).select("surname otherNames profile email").lean().catch(() => null);
  return {
    id,
    name: (user && ([user.otherNames, user.surname].filter(Boolean).join(" ") || user.profile)) || "User",
    email: user?.email || req.user.email || "",
  };
};

export const manualAssignmentStamp = (actor) => ({
  assignedBy: actor?.id || null,
  assignedByName: actor?.name || "Unknown",
  assignedAt: new Date(),
});

const VERB = { assign: "assigned", unassign: "cleared the tenant on", ignore: "ignored", restore: "restored" };

/** Never throws: logAuditEvent swallows its own errors. */
export const logCollectionAction = ({ req, business, channel, action, row, reference, tenant = null, actor }) =>
  logAuditEvent({
    req,
    company: business,
    actor: actor ? { _id: actor.id, name: actor.name, email: actor.email } : null,
    action: `collections.${action}`,
    category: "finance",
    severity: "important",
    targetType: `${channel} collection`,
    targetId: row?._id,
    targetName: reference || "",
    message:
      `${actor?.name || "A user"} ${VERB[action] || action} ${channel} payment ${reference || ""} ` +
      `(KES ${Number(row?.amount || 0).toLocaleString()})` +
      (tenant ? ` to ${tenant.name || ""}${tenant.tenantCode ? ` (${tenant.tenantCode})` : ""}` : ""),
    metadata: {
      channel,
      reference: reference || "",
      amount: Number(row?.amount || 0),
      tenantId: tenant?._id ? String(tenant._id) : null,
      tenantCode: tenant?.tenantCode || "",
    },
  });
