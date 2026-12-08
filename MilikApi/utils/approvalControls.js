// Maker-checker (segregation of duties) for every approval of a money / financial document.
//
// Rule, decided here once for every document type:
// - Company setting CompanySettings.requireDifferentApprover (default ON): the approver must be a
//   different person from whoever prepared the document. No admin bypass — an admin exemption would
//   defeat the control.
// - Exception: a company with only ONE active user (Milik's own system/admin accounts not counted)
//   may self-approve, because nobody else exists to do it. That approval is recorded in the audit log
//   with metadata.selfApproved = true.
// - A document with no recorded preparer (older records saved before the field existed) can't be
//   checked, so it is allowed.
import mongoose from "mongoose";
import CompanySettings from "../models/CompanySettings.js";
import User from "../models/User.js";
import { logAuditEvent } from "./auditLogger.js";

const toId = (value) => {
  const raw = value?._id || value;
  return raw && mongoose.Types.ObjectId.isValid(String(raw)) ? String(raw) : "";
};

const cleanEmail = (value) => String(value || "").trim().toLowerCase();

export const isDifferentApproverRequired = async (companyId) => {
  if (!toId(companyId)) return true;
  const settings = await CompanySettings.findOne({ company: companyId }).select("requireDifferentApprover").lean();
  // Missing field (older settings documents) = default ON.
  return settings?.requireDifferentApprover !== false;
};

// Active people who can open this company, excluding Milik's own system/admin accounts (the same
// accounts the licence seat count leaves out). Only ever asks for 2 — all we need to know is "one or more than one".
export const hasOnlyOneActiveUser = async (companyId) => {
  const id = toId(companyId);
  if (!id) return false;
  const users = await User.find({
    isActive: { $ne: false },
    locked: { $ne: true },
    isSystemAuditUser: { $ne: true },
    isSystemAdmin: { $ne: true },
    superAdminAccess: { $ne: true },
    $or: [
      { company: id },
      { primaryCompany: id },
      { accessibleCompanies: id },
      { "companyAssignments.company": id },
    ],
  }).select("_id").limit(2).lean();
  return users.length <= 1;
};

// For the browser: is the rule actually in force for this company right now (setting ON and more
// than one active user)? Lets the UI disable Approve buttons without a round trip per document.
export const isDifferentApproverEnforced = async (companyId, requireDifferentApprover = undefined) => {
  const required = requireDifferentApprover === undefined
    ? await isDifferentApproverRequired(companyId)
    : requireDifferentApprover !== false;
  if (!required) return false;
  return !(await hasOnlyOneActiveUser(companyId));
};

export const selfApprovalMessage = (documentLabel = "document") =>
  `You prepared this ${documentLabel}, so a different person must approve it.`;

const blocked = (message) => {
  const error = new Error(message);
  error.status = 403;
  error.statusCode = 403;
  error.code = "SELF_APPROVAL_BLOCKED";
  return error;
};

/**
 * Throws 403 when the approver prepared the document and the company requires a different approver.
 * Returns { selfApproved, record } — call `await result.record()` AFTER the approval has been saved;
 * it writes the audit event (metadata.selfApproved = true) only for a single-user self-approval.
 *
 * @param {object}   p
 * @param {object}   [p.req]            request (for the audit actor / IP)
 * @param {string}   p.companyId
 * @param {string}   p.approverId       the user id that will be stored as the approver
 * @param {Array}    [p.preparerIds]    every user id that prepared / submitted the document
 * @param {string}   [p.approverEmail]  optional identity match by email (HR employees have no user link)
 * @param {Array}    [p.preparerEmails]
 * @param {string}   p.documentLabel    plain words, e.g. "payment voucher"
 * @param {string}   [p.message]        overrides the standard wording
 * @param {string}   [p.targetType] [p.targetId] [p.targetName]  for the audit event
 */
export const enforceDifferentApprover = async ({
  req = null,
  companyId,
  approverId,
  preparerIds = [],
  approverEmail = "",
  preparerEmails = [],
  documentLabel = "document",
  message = "",
  targetType = "",
  targetId = "",
  targetName = "",
}) => {
  const allowed = { selfApproved: false, record: async () => null };
  const approver = toId(approverId);
  const email = cleanEmail(approverEmail);

  const sameById = Boolean(approver) && preparerIds.some((id) => toId(id) === approver);
  const sameByEmail = Boolean(email) && preparerEmails.some((value) => cleanEmail(value) === email);
  if (!sameById && !sameByEmail) return allowed;

  if (!(await isDifferentApproverRequired(companyId))) return allowed;

  if (!(await hasOnlyOneActiveUser(companyId))) {
    throw blocked(message || selfApprovalMessage(documentLabel));
  }

  return {
    selfApproved: true,
    // overrides: { targetId, targetName } for documents that only get an id once saved
    record: (overrides = {}) => {
      const name = overrides.targetName ?? targetName;
      return logAuditEvent({
        req,
        company: companyId,
        action: "finance.approval.self_approved",
        category: "finance",
        severity: "important",
        targetType,
        targetId: overrides.targetId ?? targetId,
        targetName: name,
        message: `Self-approved ${documentLabel}${name ? ` ${name}` : ""}: the company has only one active user`,
        metadata: { selfApproved: true, documentLabel, approverId: approver || null },
      });
    },
  };
};
