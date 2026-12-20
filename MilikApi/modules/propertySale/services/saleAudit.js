// One line per Property Sales action in the company Audit Log (who did what, to which record, when).
// Fire-and-forget: logAuditEvent never throws, so a failed audit write never fails the user's action.
import { logAuditEvent } from "../../../utils/auditLogger.js";

const money = (n) => `KES ${Number(n || 0).toLocaleString("en-KE", { maximumFractionDigits: 2 })}`;

export const auditSale = (req, business, { action, targetType, target, label, message, severity = "important", changes = [], metadata = {} }) =>
  logAuditEvent({
    req, company: business, action: `propertySale.${action}`, category: "propertySale", severity,
    targetType, targetId: target?._id || target || "", targetName: label || "", message, changes, metadata,
  });

export { money as auditMoney };
