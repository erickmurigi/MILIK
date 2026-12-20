// Maker-checker (segregation of duties) for every approval of a money / financial document.
//
// Rule, decided here once for every document type:
// - Company setting (default ON), per document: the approver must be a different person from whoever
//   prepared the document. CompanySettings.differentApproverByDocument holds each document's own choice;
//   a document without one follows CompanySettings.requireDifferentApprover. No admin bypass — an admin exemption would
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

// Every document that has an approval step checked against its preparer. A company can switch the
// "different person" rule per document (CompanySettings.differentApproverByDocument) while the company-wide
// requireDifferentApprover (default ON) is on; switching that off turns the rule off everywhere. `labels` are the
// documentLabel words the controllers already pass, so callers need no key of their own.
export const APPROVAL_DOCUMENTS = [
  { key: "journal_entry",            module: "Accounts",            label: "Journal entries",            labels: ["journal entry"] },
  { key: "payment_voucher",          module: "Accounts",            label: "Payment vouchers",           labels: ["payment voucher"] },
  { key: "expense_requisition",      module: "Accounts",            label: "Expense requisitions",       labels: ["expense requisition"] },
  { key: "petty_cash",               module: "Accounts",            label: "Petty cash top-ups",         labels: ["petty cash top-up"] },
  { key: "landlord_advance",         module: "Property Management", label: "Landlord advances",          labels: ["landlord advance"] },
  { key: "landlord_statement",       module: "Property Management", label: "Landlord statements",        labels: ["landlord statement"] },
  { key: "buyer_statement",          module: "Property Sales",      label: "Buyer statements",           labels: ["buyer statement"] },
  { key: "owner_statement",          module: "Property Sales",      label: "Owner statements",           labels: ["owner statement"] },
  { key: "offer_discount",           module: "Property Sales",      label: "Offer discounts",            labels: ["offer"] },
  { key: "reservation_cancellation", module: "Property Sales",      label: "Reservation cancellations",  labels: ["reservation cancellation"] },
  { key: "commission_payout",        module: "Property Sales",      label: "Commission payouts (approver can't pay)", labels: ["commission"] },
  { key: "carwash_expense",          module: "Car Wash",            label: "Car Wash expenses",          labels: ["expense"] },
  { key: "leave_application",        module: "HR",                  label: "Leave applications",         labels: ["leave application"] },
  { key: "payroll",                  module: "HR",                  label: "Payroll",                    labels: ["payroll"] },
];
const DOCUMENT_KEYS = new Set(APPROVAL_DOCUMENTS.map((d) => d.key));
const KEY_BY_LABEL = new Map(APPROVAL_DOCUMENTS.flatMap((d) => d.labels.map((l) => [l, d.key])));
export const isApprovalDocumentKey = (key) => DOCUMENT_KEYS.has(key);
export const approvalDocumentKey = (labelOrKey = "") =>
  DOCUMENT_KEYS.has(labelOrKey) ? labelOrKey : KEY_BY_LABEL.get(String(labelOrKey).trim().toLowerCase()) || null;

// Saved per-document choices as a plain object, whether read lean (object) or as a Mongoose Map
const overridesOf = (settings) => {
  const raw = settings?.differentApproverByDocument;
  if (!raw) return {};
  return raw instanceof Map ? Object.fromEntries(raw) : { ...raw };
};

// The rule for one document (setting only; the one-user exemption is applied by the callers)
// The company switch (requireDifferentApprover, default ON) is the master: OFF turns the rule off for every
// document. When ON, each document follows its own tick (default ticked).
export const differentApproverSettingFor = (settings, documentKey = null) => {
  // Missing field (older settings documents) = default ON.
  if (settings?.requireDifferentApprover === false) return false;
  const own = documentKey ? overridesOf(settings)[documentKey] : undefined;
  return own !== false;
};

// A document's own tick, regardless of the master switch (what the settings table shows)
export const documentTickFor = (settings, documentKey) => overridesOf(settings)[documentKey] !== false;

export const isDifferentApproverRequired = async (companyId, documentKey = null) => {
  if (!toId(companyId)) return true;
  const settings = await CompanySettings.findOne({ company: companyId })
    .select("requireDifferentApprover differentApproverByDocument").lean();
  return differentApproverSettingFor(settings, documentKey);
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

// For the browser: per document, does the rule bite right now? { journal_entry: true, payroll: false, ... }
// `settings` may be passed in when already loaded (it needs requireDifferentApprover + differentApproverByDocument).
export const differentApproverEnforcedByDocument = async (companyId, settings = undefined) => {
  const s = settings === undefined
    ? await CompanySettings.findOne({ company: companyId }).select("requireDifferentApprover differentApproverByDocument").lean()
    : settings;
  const anyOn = APPROVAL_DOCUMENTS.some((d) => differentApproverSettingFor(s, d.key));
  const onlyOne = anyOn ? await hasOnlyOneActiveUser(companyId) : true;
  return Object.fromEntries(APPROVAL_DOCUMENTS.map((d) => [d.key, !onlyOne && differentApproverSettingFor(s, d.key)]));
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
  documentKey = null,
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

  if (!(await isDifferentApproverRequired(companyId, documentKey || approvalDocumentKey(documentLabel)))) return allowed;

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
