import mongoose from "mongoose";
import SequenceCounter from "../../models/SequenceCounter.js";
import { getPmsBillingSettings } from "../../utils/sequenceService.js";
import PaymentVoucher from "../../models/PaymentVoucher.js";
import Company from "../../models/Company.js";
import ExpenseRequisition from "../../models/ExpenseRequisition.js";
import { cancelLandlordCharges, chargeLandlords } from "../../services/landlordChargeService.js";
import ChartOfAccount from "../../models/ChartOfAccount.js";
import Property from "../../models/Property.js";
import Landlord from "../../models/Landlord.js";
import "../../models/User.js";
import ServiceProvider from "../../models/ServiceProvider.js";
import FinancialLedgerEntry from "../../models/FinancialLedgerEntry.js";
import { refreshLedgerOwnerKeys } from "../../services/ledgerOwnerKey.js";
import SaleOwner from "../../modules/propertySale/models/SaleOwner.js";
import SaleProject from "../../modules/propertySale/models/SaleProject.js";
import { resolvePSAccount } from "../../modules/propertySale/services/propertySaleAccountingService.js";
import { emitToCompany } from "../../utils/socketManager.js";
import { postEntry, postReversal } from "../../services/ledgerPostingService.js";
import { aggregateChartOfAccountBalances } from "../../services/chartAccountAggregationService.js";
import { resolveAuditActorUserId } from "../../utils/systemActor.js";
import { enforceDifferentApprover } from "../../utils/approvalControls.js";
import { ensureSystemChartOfAccounts, MODULE_CONTROLLED_LIABILITY_CODES } from "../../services/chartOfAccountsService.js";
import SaleSettings from "../../modules/propertySale/models/SaleSettings.js";
import { resolveConfiguredAccountingDefaultAccount } from "../../services/companyAccountingDefaultsService.js";
import {
  resolvePropertyAccountingContext,
  resolveLandlordRemittancePayableAccount,
  resolveTenantDepositPayableAccount,
  ensurePropertyControlAccount,
} from "../../services/propertyAccountingService.js";
import Tenant from "../../models/Tenant.js";
import Unit from "../../models/Unit.js";
import TenantInvoice from "../../models/TenantInvoice.js";
import {
  computeTenantDepositPosition,
  findUnbilledRentPeriods,
  normalizeTenantDepositHolder,
  syncTenantDepositRefundState,
} from "../../services/tenantDepositService.js";
import { syncProcessedStatementSettlementState } from "../../services/processedStatementSettlementService.js";
import { createError } from "../../utils/error.js";
import { hasCompanyActionPermission } from "../../utils/permissionControl.js";
import { escapeRegex } from "../../utils/escapeRegex.js";
import { resolveWhtPayableAccount } from "../../services/withholdingTaxService.js";
import { assertVoucherReferenceUnused } from "../../services/voucherReference.js";
import { cleanVoucherReference, voucherReferenceKey } from "../../utils/voucherReference.js";
import { parsePagination } from "../../utils/pagination.js";
import { resolveBusinessId as resolveActiveBusinessId } from "../../utils/requestContext.js";
import { logAuditEvent } from "../../utils/auditLogger.js";
import { isSelfManagingLandlordCompany } from "../../utils/companyModules.js";

const isValidObjectId = (value) => mongoose.Types.ObjectId.isValid(String(value || ""));

// How the payment is made. Stored on the voucher; the bank or M-Pesa details come from the payee bank block.
const PAYMENT_METHODS = ["bank_transfer", "mobile_money", "cash", "cheque", "other"];

// Payee bank details. They are optional and never block a voucher: the system records payments.
const PAYEE_BANK_KEYS = ["bankName", "branchName", "accountName", "accountNumber", "mobileNumber"];
const pickPayeeBank = (src = {}) => Object.fromEntries(PAYEE_BANK_KEYS.map((k) => [k, String(src?.[k] || "").trim()]));

// A voucher's payee bank starts from the linked service provider, landlord, or (for a
// sale_owner_expense voucher) property-sale owner. Anything typed on the voucher wins, and
// blanks are filled from the record.
const resolvePayeeBank = async ({ businessId, serviceProvider = null, landlord = null, saleOwner = null, requested = null }) => {
  const own = pickPayeeBank(requested || {});
  const fields = PAYEE_BANK_KEYS.join(" ");
  let source = null;
  if (serviceProvider) {
    source = await ServiceProvider.findOne({ _id: serviceProvider, business: businessId }).select(fields).lean();
  } else if (landlord) {
    source = await Landlord.findOne({ _id: landlord, company: businessId }).select(fields).lean();
  } else if (saleOwner) {
    source = await SaleOwner.findOne({ _id: saleOwner, business: businessId }).select(fields).lean();
  }
  if (!source) return own;
  return Object.fromEntries(PAYEE_BANK_KEYS.map((k) => [k, own[k] || String(source[k] || "").trim()]));
};

const VOUCHER_CATEGORIES = PaymentVoucher.schema.path("category").enumValues;
const OBJECT_ID = /^[0-9a-fA-F]{24}$/;
const MAX_VOUCHER_AMOUNT = 1e12;
const roundMoney = (value) => Math.round(Number(value) * 100) / 100;

const optionalId = (value, label) => {
  if (value === undefined || value === null || value === "") return null;
  const raw = typeof value === "object" && value?._id ? value._id : value;
  if (!OBJECT_ID.test(String(raw))) throw createError(400, `Invalid ${label}.`);
  return String(raw);
};

const optionalDate = (value, label) => {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value === "object" && !(value instanceof Date)) throw createError(400, `${label} is not a valid date.`);
  const date = new Date(value);
  if (Number.isNaN(date.getTime()) || date.getFullYear() < 2000 || date.getFullYear() > 2100) throw createError(400, `${label} is not a valid date.`);
  return date;
};

// a payment can't have been made tomorrow (a day of slack for time zones)
const assertNotFuture = (date, label) => {
  if (date && date.getTime() > Date.now() + 24 * 60 * 60 * 1000) throw createError(400, `${label} cannot be in the future.`);
};

const cleanText = (value, max, label) => {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string" && typeof value !== "number") throw createError(400, `${label} is not valid.`);
  const text = String(value).trim();
  if (text.length > max) throw createError(400, `${label} is too long (at most ${max} characters).`);
  return text;
};

/** Validates and normalises the voucher fields present in a request body. Only fields that were sent are returned. */
const sanitizeVoucherFields = (body = {}) => {
  const has = (key) => Object.prototype.hasOwnProperty.call(body, key);
  const out = {};

  if (has("category")) {
    const category = String(body.category || "").trim();
    if (category && !VOUCHER_CATEGORIES.includes(category)) throw createError(400, "Invalid voucher category");
    out.category = category;
  }
  for (const [key, label] of [
    ["property", "property"], ["landlord", "landlord"], ["liabilityAccount", "liability account"], ["debitAccount", "debit account"],
    ["settlementAccount", "settlement account"], ["whtAccountId", "withholding tax account"], ["sourceRequisition", "source requisition"],
    ["serviceProvider", "service provider"], ["saleProject", "sale project"], ["saleOwner", "sale owner"],
  ]) {
    if (has(key)) out[key] = optionalId(body[key], label);
  }
  if (has("amount")) {
    const amount = Number(body.amount);
    if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_VOUCHER_AMOUNT) throw createError(400, "Valid voucher amount is required");
    out.amount = roundMoney(amount);
  }
  if (has("whtAmount")) {
    const wht = Number(body.whtAmount || 0);
    if (!Number.isFinite(wht) || wht < 0 || wht > MAX_VOUCHER_AMOUNT) throw createError(400, "Withholding tax amount is not valid");
    out.whtAmount = roundMoney(wht);
  }
  if (has("dueDate")) {
    out.dueDate = optionalDate(body.dueDate, "Due date");
    if (!out.dueDate) throw createError(400, "Due date is required");
  }
  if (has("paidDate")) {
    out.paidDate = optionalDate(body.paidDate, "Paid date");
    assertNotFuture(out.paidDate, "Paid date");
  }
  if (has("reference")) {
    cleanText(body.reference, 100, "Reference");
    out.reference = cleanVoucherReference(body.reference);
  }
  if (has("narration")) out.narration = cleanText(body.narration, 1000, "Narration");
  if (has("payeeName")) out.payeeName = cleanText(body.payeeName, 150, "Payee name");
  if (has("payeeBank")) out.payeeBank = pickPayeeBank(body.payeeBank);
  if (has("paymentMethod")) {
    const method = String(body.paymentMethod || "bank_transfer").trim();
    if (!PAYMENT_METHODS.includes(method)) throw createError(400, "Choose a valid payment method");
    out.paymentMethod = method;
  }
  return out;
};

const MAX_VOUCHER_LINES = 50;
// Landlord-side vouchers post to a property control account (and a sale_owner_expense voucher posts to
// the single Owner Expense Recoverable account, 1313) and each covers one scope, so their lines never
// pick an expense account of their own
const CONTROL_ACCOUNT_CATEGORIES = new Set(["landlord_maintenance", "landlord_other", "landlord_remittance", "deposit_refund", "sale_owner_expense"]);

const linesHaveExpenseAccounts = (lines = []) =>
  Array.isArray(lines) && lines.length > 0 && lines.every((line) => line?.expenseAccount);

const linesHavePayableAccounts = (lines = []) =>
  Array.isArray(lines) && lines.length > 0 && lines.every((line) => line?.payableAccount);

// The header payable is only needed when some line has no payable of its own
const resolveHeaderPayable = async ({ businessId, requested, lines = [] }) => {
  if (isValidObjectId(requested)) {
    await ensureSelectablePayable({ businessId, liabilityAccountId: requested });
    return requested;
  }
  if (linesHavePayableAccounts(lines)) return null;
  const fallback = await resolveConfiguredAccountingDefaultAccount({ businessId, field: "accountsPayableAccount" });
  if (!fallback) {
    throw createError(400, "Set the Accounts Payable default in Accounting Defaults, or give each line's expense item a payable account.");
  }
  return fallback._id;
};

// Each payable a voucher credits (on accrual) or debits (on settlement), with the amount it carries
const payableGroupsFor = (voucher) => {
  const lines = voucher.lines?.length ? voucher.lines : null;
  const groups = new Map();
  for (const row of lines || [{ amount: voucher.amount, payableAccount: null }]) {
    const accountId = row.payableAccount || voucher.liabilityAccount;
    if (!accountId) throw createError(400, "A payable account is required for this voucher.");
    const key = String(accountId);
    const group = groups.get(key) || { accountId, amount: 0 };
    group.amount = roundMoney(group.amount + Math.abs(Number(row.amount || 0)));
    groups.set(key, group);
  }
  return Array.from(groups.values());
};

/**
 * Validates the lines a voucher is saved with and returns them with totals.
 * Returns null when no lines were sent, so a single-amount voucher keeps its header fields.
 */
const resolveVoucherLines = async ({ businessId, rawLines, category, property = null }) => {
  if (!Array.isArray(rawLines) || rawLines.length === 0) return null;
  if (rawLines.length > MAX_VOUCHER_LINES) throw createError(400, `A voucher can have at most ${MAX_VOUCHER_LINES} lines.`);

  const controlled = CONTROL_ACCOUNT_CATEGORIES.has(category);
  const lines = [];
  for (const raw of rawLines) {
    const amount = roundMoney(Number(raw?.amount));
    if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_VOUCHER_AMOUNT) {
      throw createError(400, "Each voucher line needs an amount greater than zero.");
    }
    const whtRate = Number(raw?.whtRate || 0);
    if (!Number.isFinite(whtRate) || whtRate < 0 || whtRate > 100) {
      throw createError(400, "Withholding tax rate must be between 0 and 100.");
    }
    const whtAmount = roundMoney((amount * whtRate) / 100);
    if (whtAmount >= amount) throw createError(400, "Withholding tax must be less than the line amount.");

    let linePropertyId = raw?.property || property || null;
    if (linePropertyId && !isValidObjectId(linePropertyId)) throw createError(400, "Invalid property on a voucher line.");
    if (controlled && String(linePropertyId || "") !== String(property || "")) {
      throw createError(400, "A landlord voucher covers one property. Create a separate voucher for each property.");
    }

    let expenseAccountId = null;
    if (!controlled && raw?.expenseAccount) {
      if (!isValidObjectId(raw.expenseAccount)) throw createError(400, "Invalid expense account on a voucher line.");
      await ensureExplicitDebitAccount({ businessId, debitAccountId: raw.expenseAccount, voucherCategory: category });
      expenseAccountId = raw.expenseAccount;
    }

    let payableAccountId = null;
    if (!controlled && raw?.payableAccount) {
      if (!isValidObjectId(raw.payableAccount)) throw createError(400, "Invalid payable account on a voucher line.");
      await ensureSelectablePayable({ businessId, liabilityAccountId: raw.payableAccount });
      payableAccountId = raw.payableAccount;
    }

    lines.push({
      description: String(raw?.description || "").trim().slice(0, 200),
      property: linePropertyId,
      expenseItem: raw?.expenseItem && isValidObjectId(raw.expenseItem) ? raw.expenseItem : null,
      expenseAccount: expenseAccountId,
      payableAccount: payableAccountId,
      amount,
      whtRate,
      whtAmount,
    });
  }

  const propertyIds = [...new Set(lines.map((line) => line.property).filter(Boolean).map(String))];
  if (propertyIds.length) {
    const found = await Property.countDocuments({ _id: { $in: propertyIds }, business: businessId });
    if (found !== propertyIds.length) throw createError(400, "A property on a voucher line was not found for this business.");
  }

  return {
    lines,
    amount: roundMoney(lines.reduce((sum, line) => sum + line.amount, 0)),
    whtAmount: roundMoney(lines.reduce((sum, line) => sum + line.whtAmount, 0)),
  };
};

/**
 * Runs a voucher edit / status change / removal while holding a short "processing" claim on the voucher, so a double click
 * (or two users) can't post the same voucher, or reverse it, twice at the same moment.
 */
const withVoucherLock = (handler) => async (req, res, next) => {
  let claimedId = null;
  try {
    if (!OBJECT_ID.test(String(req.params?.id || ""))) return next(createError(404, "Payment voucher not found"));
    const business = await resolveBusinessId(req);
    if (business) {
      const claimed = await PaymentVoucher.findOneAndUpdate(
        { _id: req.params.id, business, $or: [{ processingAt: null }, { processingAt: { $lt: new Date(Date.now() - 60 * 1000) } }] },
        { $set: { processingAt: new Date() } },
        { new: true, timestamps: false }
      ).select("_id").lean();
      if (claimed) claimedId = claimed._id;
      else if (await PaymentVoucher.exists({ _id: req.params.id, business })) {
        return next(createError(409, "This voucher is being processed by another request. Wait a moment and try again."));
      }
    }
  } catch (err) {
    return next(err);
  }
  // the claim is let go BEFORE the response goes out, so a follow-up request sent the moment this one returns never finds it held
  let released = false;
  const release = async () => {
    if (released || !claimedId) return;
    released = true;
    await PaymentVoucher.updateOne({ _id: claimedId }, { $set: { processingAt: null } }, { timestamps: false }).catch(() => null);
  };
  const sendJson = res.json.bind(res);
  res.json = (body) => { release().then(() => sendJson(body)); return res; };
  try {
    await handler(req, res, (err) => release().then(() => next(err)));
  } finally {
    await release();
  }
};

const normalizeDate = (value, fallback = new Date()) => {
  const date = value ? new Date(value) : new Date(fallback);
  return Number.isNaN(date.getTime()) ? new Date(fallback) : date;
};

const buildStatementPeriod = (value) => {
  const dt = normalizeDate(value, new Date());
  const year = dt.getFullYear();
  const month = dt.getMonth();
  return {
    start: new Date(year, month, 1, 0, 0, 0, 0),
    end: new Date(year, month + 1, 0, 23, 59, 59, 999),
  };
};

const resolveVoucherPostingDate = ({ voucher = {}, statementDate = null } = {}) => {
  const candidates = [
    statementDate,
    voucher?.paidDate,
    voucher?.paidAt,
    voucher?.approvedAt,
    voucher?.createdAt,
    voucher?.updatedAt,
    voucher?.dueDate,
  ];

  for (const candidate of candidates) {
    if (!candidate) continue;
    const parsed = normalizeDate(candidate, null);
    if (parsed instanceof Date && !Number.isNaN(parsed.getTime())) {
      return parsed;
    }
  }

  return new Date();
};

// Delegates to the shared resolver (utils/requestContext.js) — the same x-active-company-id
// header + canAccessCompanyId-gated explicit-id handling every other module uses, so a company
// switch here behaves identically to everywhere else in the app rather than only picking it up
// once a fresh JWT round-trips. Falls back to the voucher's own business (by :id) when neither
// the header/JWT nor an explicit business/company param resolves anything — covers requests
// (e.g. a stale/odd client) that otherwise carry no company context at all.
const resolveBusinessId = async (req) => {
  const active = resolveActiveBusinessId(req);
  if (active) return active;

  if (req?.params?.id && isValidObjectId(req.params.id)) {
    const existing = await PaymentVoucher.findById(req.params.id).select("business").lean();
    if (existing?.business) return existing.business;
  }

  return null;
};

const resolveActorUserId = async (req, businessId) =>
  resolveAuditActorUserId({
    req,
    businessId,
    fallbackErrorMessage: "No valid company user could be resolved for voucher posting.",
  });

const resolveVoucherLandlordContext = async ({
  businessId,
  propertyId,
  landlordId = null,
  voucherCategory = "",
} = {}) => {
  if (!propertyId && !voucherRequiresProperty(voucherCategory)) {
    return {
      property: null,
      propertyId: null,
      businessId,
      landlordId: null,
      controlAccountId: null,
      unscoped: true,
    };
  }

  return resolvePropertyAccountingContext({
    propertyId,
    landlordId,
    businessId,
  });
};

// Seeds the "payment_voucher" counter from the highest existing voucherNo under the given
// prefix, the first time it's generated for a business — so migrating off the old
// direct-collection-max lookup doesn't collide with historical numbers. Only runs when no
// counter exists yet (one-time, not a per-call collection scan). A concurrent first call
// racing this exact same seed is benign — upsert's E11000 just means the other call already
// seeded it, so this is deliberately swallowed, not retried.
const resyncVoucherCounter = async (businessId, prefix) => {
  const escapedPrefix = prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const latest = await PaymentVoucher.findOne(
    { business: businessId, voucherNo: { $regex: new RegExp(`^${escapedPrefix}\\d+$`, "i") } },
    { voucherNo: 1 },
    { sort: { voucherNo: -1 } }
  ).lean();

  const maxSeq = latest?.voucherNo
    ? parseInt(String(latest.voucherNo).replace(new RegExp(`^${escapedPrefix}`, "i"), ""), 10) || 0
    : 0;

  try {
    await SequenceCounter.updateOne(
      { business: String(businessId), key: "payment_voucher", sequence: { $lt: maxSeq } },
      { $set: { sequence: maxSeq } },
      { upsert: true }
    );
  } catch (err) {
    if (err?.code !== 11000) throw err;
  }
};

const generateVoucherNo = async (businessId) => {
  const { voucherPrefix: prefix } = await getPmsBillingSettings(businessId);
  const existingCounter = await SequenceCounter.exists({ business: String(businessId), key: "payment_voucher" });
  if (!existingCounter) {
    await resyncVoucherCounter(businessId, prefix);
  }
  const counter = await SequenceCounter.findOneAndUpdate(
    { business: String(businessId), key: "payment_voucher" },
    { $inc: { sequence: 1 } },
    { upsert: true, new: true }
  ).lean();
  return `${prefix}${String(counter.sequence).padStart(4, "0")}`;
};

// A switched-off account takes no new postings: say so up front, before any leg of the voucher is written.
const assertAccountActive = (account, label) => {
  if (account?.active === false || account?.isActive === false) {
    throw createError(400, `${label} ${account.code || ""} ${account.name || ""} is inactive. Reactivate it in Chart of Accounts or choose another account.`.replace(/s+/g, " "));
  }
  return account;
};

// A payable the user picks for a voucher (header or line). Stricter than ensureLiabilityAccount, which
// also runs at approve/pay time on payables the system itself chose (e.g. a requisition's own AP entry):
// here the account must also not be one the system posts to by itself (agent commissions, owner
// clearing, landlord funds, payroll, VAT, ...) — Property Sales overrides included.
const ensureSelectablePayable = async ({ businessId, liabilityAccountId }) => {
  const account = await ensureLiabilityAccount({ businessId, liabilityAccountId });
  let reserved = account.isSystem && MODULE_CONTROLLED_LIABILITY_CODES.has(String(account.code || "").trim());
  if (!reserved) {
    const settings = await SaleSettings.findOne({ business: businessId }).select("accountingDefaults").lean();
    const defaults = settings?.accountingDefaults || {};
    reserved = Object.values(defaults instanceof Map ? Object.fromEntries(defaults) : defaults)
      .some((id) => id && String(id) === String(account._id));
  }
  if (reserved) {
    throw createError(400, `${account.code} ${account.name} is managed by the system and can't hold supplier bills. Pick an Accounts Payable account (e.g. 2120), and update the expense item's payable account if it points here.`);
  }
  return account;
};

const ensureLiabilityAccount = async ({ businessId, liabilityAccountId }) => {
  if (!liabilityAccountId || !isValidObjectId(liabilityAccountId)) {
    throw createError(400, "A valid liability posting account is required.");
  }

  const account = await ChartOfAccount.findOne({
    _id: liabilityAccountId,
    business: businessId,
    isPosting: { $ne: false },
    $or: [
      { type: "liability" },
      { type: "Liability" },
      { accountType: "liability" },
      { accountType: "Liability" },
      { nature: "liability" },
      { nature: "Liability" },
      { accountNature: "liability" },
      { accountNature: "Liability" },
    ],
  }).lean();

  if (!account) {
    throw createError(400, "Selected liability posting account was not found for this business.");
  }

  return assertAccountActive(account, "Liability account");
};

const ensureExplicitDebitAccount = async ({ businessId, debitAccountId, voucherCategory }) => {
  if (!debitAccountId || !isValidObjectId(debitAccountId)) {
    throw createError(400, "A valid debit posting account is required for this voucher category.");
  }

  const account = await ChartOfAccount.findOne({
    _id: debitAccountId,
    business: businessId,
    isPosting: { $ne: false },
  }).lean();

  if (!account) {
    throw createError(400, "Selected debit posting account was not found for this business.");
  }

  const normalizedCategory = String(voucherCategory || "");
  if (normalizedCategory === "petty_cash_float") {
    if (account.type !== "asset" || !isCashbookLikeAccount(account)) {
      throw createError(400, "Petty cash float vouchers must debit a petty-cash or cashbook asset account.");
    }
    return assertAccountActive(account, "Debit account");
  }

  if (account.type !== "expense") {
    throw createError(400, "Selected debit posting account must be an expense account for this voucher category.");
  }

  return assertAccountActive(account, "Expense account");
};

const ensureSettlementAccount = async ({ businessId, settlementAccountId }) => {
  if (!settlementAccountId || !isValidObjectId(settlementAccountId)) {
    throw createError(400, "A valid settlement cashbook account is required to mark a voucher as paid.");
  }

  const account = await ChartOfAccount.findOne({
    _id: settlementAccountId,
    business: businessId,
    isPosting: { $ne: false },
    type: "asset",
  }).lean();

  if (!account) {
    throw createError(400, "Selected settlement account was not found for this business.");
  }

  if (!isCashbookLikeAccount(account)) {
    throw createError(400, "Settlement account must be a cash, bank, M-Pesa, wallet, till, or petty-cash asset account.");
  }

  return assertAccountActive(account, "Settlement account");
};

const findAccountByFlexibleShape = async ({
  businessId,
  codes = [],
  namePatterns = [],
  typeHints = [],
  groupHints = [],
}) => {
  const or = [];

  if (codes.length > 0) {
    or.push({ code: { $in: codes } });
    or.push({ accountCode: { $in: codes } });
  }

  for (const pattern of namePatterns) {
    or.push({ name: { $regex: pattern, $options: "i" } });
    or.push({ accountName: { $regex: pattern, $options: "i" } });
    or.push({ title: { $regex: pattern, $options: "i" } });
  }

  const typeOr = [];
  for (const hint of typeHints) {
    typeOr.push({ type: hint });
    typeOr.push({ type: hint.toLowerCase() });
    typeOr.push({ type: hint.toUpperCase() });
    typeOr.push({ accountType: hint });
    typeOr.push({ accountType: hint.toLowerCase() });
    typeOr.push({ accountType: hint.toUpperCase() });
    typeOr.push({ nature: hint });
    typeOr.push({ nature: hint.toLowerCase() });
    typeOr.push({ nature: hint.toUpperCase() });
    typeOr.push({ accountNature: hint });
    typeOr.push({ accountNature: hint.toLowerCase() });
    typeOr.push({ accountNature: hint.toUpperCase() });
  }

  const groupOr = [];
  for (const hint of groupHints) {
    groupOr.push({ group: hint });
    groupOr.push({ group: hint.toLowerCase() });
    groupOr.push({ group: hint.toUpperCase() });
    groupOr.push({ accountGroup: hint });
    groupOr.push({ accountGroup: hint.toLowerCase() });
    groupOr.push({ accountGroup: hint.toUpperCase() });
    groupOr.push({ category: hint });
    groupOr.push({ category: hint.toLowerCase() });
    groupOr.push({ category: hint.toUpperCase() });
    groupOr.push({ subType: hint });
    groupOr.push({ subType: hint.toLowerCase() });
    groupOr.push({ subType: hint.toUpperCase() });
  }

  const baseAnd = [
    { business: businessId },
    { isPosting: { $ne: false } },
  ];

  if (typeOr.length > 0) {
    baseAnd.push({ $or: typeOr });
  }

  if (groupOr.length > 0) {
    baseAnd.push({ $or: groupOr });
  }

  if (or.length > 0) {
    baseAnd.push({ $or: or });
  }

  return ChartOfAccount.findOne({ $and: baseAnd }).sort({ createdAt: 1 }).lean();
};

const findAnyExpensePostingAccount = async (businessId) => {
  const account = await ChartOfAccount.findOne({
    business: businessId,
    isPosting: { $ne: false },
    $or: [
      { type: "expense" },
      { type: "Expense" },
      { type: "EXPENSE" },
      { accountType: "expense" },
      { accountType: "Expense" },
      { accountType: "EXPENSE" },
      { nature: "expense" },
      { nature: "Expense" },
      { nature: "EXPENSE" },
      { accountNature: "expense" },
      { accountNature: "Expense" },
      { accountNature: "EXPENSE" },
      { group: "expense" },
      { group: "Expense" },
      { group: "EXPENSE" },
      { accountGroup: "expense" },
      { accountGroup: "Expense" },
      { accountGroup: "EXPENSE" },
      { category: "expense" },
      { category: "Expense" },
      { category: "EXPENSE" },
    ],
  })
    .sort({ createdAt: 1 })
    .lean();

  if (account) return account;

  const nameFallback = await ChartOfAccount.findOne({
    business: businessId,
    isPosting: { $ne: false },
    $or: [
      { name: { $regex: "expense|cost|repair|maintenance|deduction", $options: "i" } },
      { accountName: { $regex: "expense|cost|repair|maintenance|deduction", $options: "i" } },
      { title: { $regex: "expense|cost|repair|maintenance|deduction", $options: "i" } },
    ],
  })
    .sort({ createdAt: 1 })
    .lean();

  return nameFallback || null;
};

const resolveVoucherDebitAccount = async ({ voucher, businessId, accountingContext = null }) => {
  await ensureSystemChartOfAccounts(businessId);

  if (voucherRequiresExplicitDebitAccount(voucher.category)) {
    return ensureExplicitDebitAccount({
      businessId,
      debitAccountId: voucher.debitAccount,
      voucherCategory: voucher.category,
    });
  }

  if (isManagerHeldDepositRefund(voucher)) {
    // the manager is handing back cash it holds in trust: releases the deposit liability, never touches the landlord
    return resolveTenantDepositPayableAccount(businessId);
  }

  if (voucher.category === "deposit_refund" && !isLandlordHeldDepositRefund(voucher)) {
    // pre-settlement vouchers with no tenant link keep the posting they were made with
    return resolveLandlordRemittancePayableAccount(businessId);
  }

  if (voucher.category === "sale_owner_expense") {
    const account = await resolvePSAccount(businessId, "1313");
    if (!account?._id) {
      throw createError(400, "Owner Expense Recoverable account (1313) could not be resolved for this voucher.");
    }
    return account;
  }

  // A landlord-held refund the manager pays on the landlord's behalf is a landlord deduction, posted exactly like one
  if (["landlord_maintenance", "landlord_other"].includes(voucher.category) || isLandlordHeldDepositRefund(voucher)) {
    const context =
      accountingContext ||
      (await resolvePropertyAccountingContext({
        propertyId: voucher.property,
        landlordId: voucher.landlord || null,
        businessId,
      }));

    const propertyDoc = context?.property || {};
    const controlAccount = await ensurePropertyControlAccount({
      businessId,
      propertyId: context.propertyId || voucher.property,
      propertyCode: propertyDoc.propertyCode,
      propertyName: propertyDoc.propertyName,
    });

    if (!controlAccount?._id) {
      throw createError(400, "Property control account could not be resolved for this voucher.");
    }

    return controlAccount;
  }

  let account = null;

  if (voucher.category === "landlord_maintenance") {
    account =
      (await findAccountByFlexibleShape({
        businessId,
        codes: ["5100", "5101", "510", "EXP-MAINT", "MAINT-EXP"],
        namePatterns: [
          "^maintenance expense$",
          "maintenance",
          "repair",
          "repairs",
          "repairs expense",
          "maintenance cost",
        ],
        typeHints: ["expense"],
        groupHints: ["expense", "maintenance"],
      })) ||
      (await findAccountByFlexibleShape({
        businessId,
        namePatterns: ["expense", "cost"],
        typeHints: ["expense"],
        groupHints: ["expense"],
      }));
  } else {
    account =
      (await findAccountByFlexibleShape({
        businessId,
        codes: ["5200", "5201", "520", "GEN-EXP", "OTHER-EXP"],
        namePatterns: [
          "^management expense$",
          "other expense",
          "general expense",
          "administrative expense",
          "landlord expense",
          "expense",
        ],
        typeHints: ["expense"],
        groupHints: ["expense", "other"],
      })) ||
      (await findAccountByFlexibleShape({
        businessId,
        namePatterns: ["expense", "cost"],
        typeHints: ["expense"],
        groupHints: ["expense"],
      }));
  }

  if (!account?._id) {
    account = await findAnyExpensePostingAccount(businessId);
  }

  if (!account?._id) {
    throw createError(400, 
      "A posting expense account could not be resolved for this voucher. Please create at least one posting expense account in Chart of Accounts for this business."
    );
  }

  return account;
};

// Deliberately NOT landlord_remittance — those vouchers settle a prior statement's already-computed
// remittance and must never be pulled back in as a NEW statement deduction (see the matching
// sourceProcessedStatement: null exclusion in landlordStatementService.js's own voucher query).
const PROPERTY_REQUIRED_CATEGORIES = new Set([
  "landlord_maintenance",
  "deposit_refund",
  "landlord_other",
  "landlord_remittance",
  "manager_property",
]);
const EXPLICIT_DEBIT_ACCOUNT_CATEGORIES = new Set([
  "manager_property",
  "company_operational",
  "petty_cash_float",
  "petty_cash_expense",
]);

const getExpenseCategory = (voucherCategory) => {
  if (voucherCategory === "landlord_maintenance") return "maintenance";
  if (["landlord_other", "manager_property"].includes(voucherCategory)) return "other";
  return null;
};

// A deposit refund is always made for one tenant, paid on the spot, and never for more than is still held.
// The holder is snapshotted from the tenant so the posting stays right if the setting changes later.
const resolveDepositRefundContext = async ({ businessId, tenantId, amount, status, waiveUnbilledRent = false }) => {
  if (!tenantId || !isValidObjectId(tenantId)) {
    throw createError(400, "A deposit refund must be made for a tenant. Use Settle Deposit on the tenant.");
  }
  if (status !== "paid") {
    throw createError(400, "A deposit refund is paid on the spot. Save it as paid with the cash or bank account it was paid from.");
  }

  const tenant = await Tenant.findOne({ _id: tenantId, business: businessId }).select("_id unit depositHeldBy moveInDate moveOutDate terminationDate rent").lean();
  if (!tenant) throw createError(404, "Tenant not found for this company.");
  const unit = tenant.unit ? await Unit.findOne({ _id: tenant.unit, business: businessId }).select("property").lean() : null;
  if (!unit?.property) throw createError(400, "The tenant's unit has no property, so the refund cannot be posted.");

  const requested = Math.round(Math.abs(Number(amount || 0)) * 100) / 100;
  const position = await computeTenantDepositPosition(tenant._id, businessId);
  if (requested > position.available + 0.009) {
    throw createError(400, `Only KES ${position.available.toLocaleString()} of deposit is still held for this tenant.`);
  }
  if (!waiveUnbilledRent) {
    const unbilled = await findUnbilledRentPeriods({ tenant, businessId });
    if (unbilled.length) {
      throw createError(400, `Rent was never billed for ${unbilled.map((row) => row.label).join(", ")}. Bill it before refunding the deposit, or confirm it is not owed.`);
    }
  }

  return {
    tenantId: tenant._id,
    propertyId: unit.property,
    depositHeldBy: normalizeTenantDepositHolder(tenant.depositHeldBy),
  };
};

// deposit_refund vouchers made by the deposit settlement carry the tenant and the holder at refund time
const isManagerHeldDepositRefund = (voucher) =>
  voucher?.category === "deposit_refund" && Boolean(voucher?.tenant) && voucher?.depositHeldBy === "Management Company";
const isLandlordHeldDepositRefund = (voucher) =>
  voucher?.category === "deposit_refund" && Boolean(voucher?.tenant) && voucher?.depositHeldBy === "Landlord";

const voucherRequiresProperty = (voucherCategory) =>
  PROPERTY_REQUIRED_CATEGORIES.has(String(voucherCategory || ""));

const voucherRequiresExplicitDebitAccount = (voucherCategory) =>
  EXPLICIT_DEBIT_ACCOUNT_CATEGORIES.has(String(voucherCategory || ""));

// A sale_owner_expense voucher recharges a cost to one property-sale owner — mirrors how a
// landlord voucher requires a property, but for the unrelated SaleOwner/SaleProject pair.
const SALE_OWNER_REQUIRED_CATEGORIES = new Set(["sale_owner_expense"]);
const voucherRequiresSaleOwner = (voucherCategory) =>
  SALE_OWNER_REQUIRED_CATEGORIES.has(String(voucherCategory || ""));

// Validates the sale owner (required for sale_owner_expense) and, if given, the sale project
// belong to this business. A voucher with no saleOwnerId is a no-op — every other category.
const resolveVoucherSaleOwnerContext = async ({ businessId, saleOwnerId = null, saleProjectId = null }) => {
  if (!saleOwnerId) return { saleOwnerId: null, saleProjectId: null };

  const owner = await SaleOwner.findOne({ _id: saleOwnerId, business: businessId }).select("_id").lean();
  if (!owner) throw createError(400, "Selected sale owner was not found for this business.");

  let projectId = null;
  if (saleProjectId) {
    const project = await SaleProject.findOne({ _id: saleProjectId, business: businessId }).select("_id").lean();
    if (!project) throw createError(400, "Selected sale project was not found for this business.");
    projectId = project._id;
  }

  return { saleOwnerId: owner._id, saleProjectId: projectId };
};

const isCashbookLikeAccount = (account = {}) => {
  const text = `${account?.name || ""} ${account?.group || ""} ${account?.subGroup || ""}`.toLowerCase();
  return account?.type === "asset" && /cash|bank|m-?pesa|mobile|wallet|petty|till|collection/.test(text);
};



const syncLinkedProcessedStatementForVoucher = async ({ voucher, businessId = null } = {}) => {
  // Prefer the dedicated field; fall back to legacy reference-as-ObjectId for old records.
  const referenceId = String(
    voucher?.sourceProcessedStatement || voucher?.reference || ""
  ).trim();
  if (!referenceId || !mongoose.Types.ObjectId.isValid(referenceId)) return null;

  try {
    return await syncProcessedStatementSettlementState({
      statementId: referenceId,
      businessId: businessId || voucher?.business || null,
    });
  } catch (error) {
    console.error("Failed to sync processed statement after voucher change:", error);
    return null;
  }
};

const populateVoucherQuery = (query) =>
  query
    .populate("property", "propertyName name")
    .populate("landlord", "name landlordName")
    .populate("tenant", "name tenantCode")
    .populate("saleOwner", "fullName ownerNumber")
    .populate("saleProject", "name projectNumber")
    .populate("approvedBy", "surname otherNames email")
    .populate("paidBy", "surname otherNames email")
    .populate("reversedBy", "surname otherNames email")
    .populate("liabilityAccount", "code name type accountType nature accountNature")
    .populate("debitAccount", "code name type accountType nature accountNature")
    .populate("settlementAccount", "code name type accountType nature accountNature group subGroup")
    .populate("expenseRecord", "property unit category amount description date receiptNumber receiptImage paidBy paymentMethod cashbook")
    .populate("sourceRequisition", "requisitionNo referenceNo status title amount property linkedVoucher")
    .populate("serviceProvider", "name subjectToWht whtRate");

const createExpenseRecordForVoucher = async (voucher, { statementDate = null } = {}) => {
  // the expense record is what puts a deduction on the landlord statement
  const expenseCategory = isLandlordHeldDepositRefund(voucher) ? "other" : getExpenseCategory(voucher.category);
  // A charge paid from the tenant's deposit was already recovered when the deposit was settled
  if (!expenseCategory || voucher.sourceInvoice) return null;
  if (voucher.expenseRecord) return { _id: voucher.expenseRecord };

  const amounts = new Map(); // each property's own landlord pays its share
  for (const row of voucher.lines?.length ? voucher.lines : [voucher]) {
    const property = String(row.property || voucher.property);
    amounts.set(property, roundMoney((amounts.get(property) || 0) + Number(row.amount || 0)));
  }
  return chargeLandlords({
    business: voucher.business,
    sourceId: voucher._id,
    items: [...amounts].map(([property, amount]) => ({ property, amount })),
    category: expenseCategory,
    description: String(voucher.narration || voucher.reference || `Payment voucher ${voucher.voucherNo}`).trim(),
    date: normalizeDate(resolveVoucherPostingDate({ voucher, statementDate })),
  });
};

const resolveVoucherSourceRequisition = async ({
  businessId,
  requisitionId = null,
  propertyId = null,
  currentVoucherId = null,
}) => {
  if (!requisitionId || !isValidObjectId(requisitionId)) {
    return null;
  }

  const requisition = await ExpenseRequisition.findOne({
    _id: requisitionId,
    business: businessId,
  });

  if (!requisition) {
    throw createError(400, "Source expense requisition was not found.");
  }

  if (!["approved", "converted"].includes(String(requisition.status || ""))) {
    throw createError(400, "Only approved expense requisitions can be converted into payment vouchers.");
  }

  if (propertyId && String(requisition.property || "") !== String(propertyId || "")) {
    throw createError(400, "Selected property must match the approved source requisition.");
  }

  if (requisition.linkedVoucher) {
    const sameVoucher = currentVoucherId && String(requisition.linkedVoucher) === String(currentVoucherId);
    if (!sameVoucher) {
      const linkedVoucher = await PaymentVoucher.findOne({
        _id: requisition.linkedVoucher,
        business: businessId,
      })
        .select("_id status voucherNo")
        .lean();

      if (linkedVoucher && linkedVoucher.status !== "reversed") {
        throw createError(400, `Expense requisition ${requisition.requisitionNo || requisition.referenceNo} is already linked to voucher ${linkedVoucher.voucherNo}.`);
      }
    }
  }

  return requisition;
};

// Links a voucher (paying a contractor, etc.) back to the move-out charge invoice whose cost
// was already recovered from the landlord's remittance when the deposit was settled — see
// incomeOwnershipService.js / landlordStatementService.js. Deliberately permissive about which
// invoice can be linked (any invoice in this business): the whole point is this is picked by a
// human who knows which charge the payment is for, not re-derived from category/metadata here.
const resolveVoucherSourceInvoice = async ({ businessId, invoiceId = null, currentVoucherId = null }) => {
  if (!invoiceId || !isValidObjectId(invoiceId)) return null;

  const invoice = await TenantInvoice.findOne({ _id: invoiceId, business: businessId })
    .select("_id invoiceNumber category metadata")
    .lean();
  if (!invoice) {
    throw createError(400, "Source invoice was not found.");
  }

  const existingLink = await PaymentVoucher.findOne({
    sourceInvoice: invoice._id,
    business: businessId,
    status: { $ne: "reversed" },
  })
    .select("_id voucherNo")
    .lean();
  if (existingLink && (!currentVoucherId || String(existingLink._id) !== String(currentVoucherId))) {
    throw createError(400, `Invoice ${invoice.invoiceNumber || invoice._id} is already linked to voucher ${existingLink.voucherNo}.`);
  }

  return invoice;
};

const syncRequisitionAfterVoucherLink = async ({ requisition, voucher, actorUserId = null }) => {
  if (!requisition || !voucher) return;
  requisition.linkedVoucher = voucher._id;
  requisition.status = "converted";
  requisition.convertedAt = new Date();
  requisition.convertedBy = actorUserId || requisition.convertedBy || null;
  await requisition.save();
};

const releaseSourceRequisitionFromVoucher = async ({ voucher, businessId }) => {
  if (!voucher?.sourceRequisition) return;

  const requisition = await ExpenseRequisition.findOne({
    _id: voucher.sourceRequisition,
    business: businessId,
  });

  if (!requisition) return;
  if (String(requisition.linkedVoucher || "") !== String(voucher._id || "")) return;

  requisition.linkedVoucher = null;
  if (requisition.status === "converted") {
    requisition.status = "approved";
  }
  requisition.convertedAt = null;
  requisition.convertedBy = null;
  await requisition.save();
};

const deleteExpenseRecordForVoucher = (voucher) =>
  cancelLandlordCharges({ business: voucher.business, sourceId: voucher._id, recordId: voucher.expenseRecord });

const reverseVoucherLedgerEntries = async ({ voucher, userId, reason }) => {
  const originalEntries = await FinancialLedgerEntry.find({
    business: voucher.business,
    sourceTransactionType: "payment_voucher",
    sourceTransactionId: String(voucher._id),
    $or: [{ reversalOf: { $exists: false } }, { reversalOf: null }],
    status: "approved",
  }).select("_id accountId journalGroupId metadata").lean();

  if (!originalEntries.length) return [];

  const reversalResults = [];
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      for (const entry of originalEntries) {
        const result = await postReversal({
          entryId: entry._id,
          reason: reason || `Voucher ${voucher.voucherNo} reversed`,
          userId,
          session,
        });
        reversalResults.push(result);
      }
    });
  } finally {
    await session.endSession();
  }

  const touchedAccountIds = new Set();
  originalEntries.forEach((entry) => {
    if (entry?.accountId) touchedAccountIds.add(String(entry.accountId));
  });
  reversalResults.forEach((result) => {
    if (result?.reversalEntry?.accountId) {
      touchedAccountIds.add(String(result.reversalEntry.accountId));
    }
  });

  if (touchedAccountIds.size > 0) {
    await aggregateChartOfAccountBalances(voucher.business, Array.from(touchedAccountIds));
  }

  return reversalResults;
};

const liveVoucherEntries = (voucher) => FinancialLedgerEntry.find({
  business: voucher.business,
  sourceTransactionType: "payment_voucher",
  sourceTransactionId: String(voucher._id),
  $or: [{ reversalOf: { $exists: false } }, { reversalOf: null }],
  status: "approved",
}).select("_id accountId").lean();

/**
 * Runs a posting step (accrual and/or settlement) so that a failure part-way leaves nothing behind: whatever legs this step
 * wrote are reversed and the voucher goes back to the fields it had, instead of sitting "paid" with half its entries.
 */
const withPostingRollback = async ({ voucher, actorUserId, work }) => {
  const before = voucher.toObject();
  const keep = new Set((await liveVoucherEntries(voucher)).map((e) => String(e._id)));
  try {
    return await work();
  } catch (error) {
    try {
      const fresh = (await liveVoucherEntries(voucher)).filter((e) => !keep.has(String(e._id)));
      for (const entry of fresh) {
        await postReversal({ entryId: entry._id, reason: `Auto-reversal: posting of voucher ${voucher.voucherNo} failed`, userId: actorUserId }).catch(() => null);
      }
      if (fresh.length) {
        await aggregateChartOfAccountBalances(voucher.business, [...new Set(fresh.map((e) => String(e.accountId)).filter(Boolean))]).catch(() => null);
      }
      if (keep.size === 0) await deleteExpenseRecordForVoucher(voucher).catch(() => null);
      await PaymentVoucher.updateOne({ _id: voucher._id }, {
        $set: {
          status: before.status,
          ledgerEntries: before.ledgerEntries || [],
          journalGroupId: before.journalGroupId || null,
          expenseRecord: before.expenseRecord || null,
          approvedAt: before.approvedAt || null,
          approvedBy: before.approvedBy || null,
          paidAt: before.paidAt || null,
          paidBy: before.paidBy || null,
          paidDate: before.paidDate || null,
        },
      });
    } catch (rollbackError) {
      console.error("[PaymentVoucher] rollback after failed posting also failed for %s:", voucher.voucherNo, rollbackError?.message);
    }
    throw error;
  }
};

const ensureVoucherAccrualPosting = async ({ voucher, actorUserId, statementDate = null, direct = false }) => {
  // If the voucher was created from a requisition that already generated GL entries,
  // skip the accrual step — expense + AP liability were already posted at requisition approval.
  if (voucher.sourceRequisition) {
    const owed = await FinancialLedgerEntry.findOne({
      business: voucher.business,
      sourceTransactionType: "expense_requisition",
      sourceTransactionId: String(voucher.sourceRequisition),
      status: "approved",
      "metadata.postingRole": "ap_invoice_liability",
    }).select("accountId credit").lean();
    if (owed) {
      // The payment must clear exactly what the requisition recorded as owed, on the same account
      if (roundMoney(owed.credit) !== roundMoney(voucher.amount)) {
        throw createError(400, `This voucher must match its approved requisition (${roundMoney(owed.credit).toLocaleString()}).`);
      }
      voucher.liabilityAccount = owed.accountId;
      voucher.lines.forEach((line) => { line.payableAccount = null; });
      voucher.expenseRecord = (await createExpenseRecordForVoucher(voucher, { statementDate }))?._id || null;
      return { voucher, entries: [], expenseRecord: voucher.expenseRecord, journalGroupId: voucher.journalGroupId || null, reused: false, skippedForRequisition: true };
    }
  }

  const existingEntries = await FinancialLedgerEntry.find({
    business: voucher.business,
    sourceTransactionType: "payment_voucher",
    sourceTransactionId: String(voucher._id),
    $or: [{ reversalOf: { $exists: false } }, { reversalOf: null }],
    status: "approved",
  }).select("_id accountId journalGroupId").lean();

  if (existingEntries.length > 0) {
    return {
      voucher,
      entries: existingEntries,
      expenseRecord: voucher.expenseRecord || null,
      journalGroupId: existingEntries[0]?.journalGroupId || voucher.journalGroupId || null,
      reused: true,
    };
  }

  const accountingContext = await resolveVoucherLandlordContext({
    propertyId: voucher.property || null,
    landlordId: voucher.landlord || null,
    businessId: voucher.business,
    voucherCategory: voucher.category,
  });

  // A voucher paid on the spot goes straight from the expense to cash, so it never touches a payable
  const payableGroups = direct ? [] : payableGroupsFor(voucher);
  for (const group of payableGroups) {
    await ensureLiabilityAccount({ businessId: voucher.business, liabilityAccountId: group.accountId });
  }

  const lines = voucher.lines?.length ? voucher.lines : null;
  const needsDefaultDebit = !lines || lines.some((line) => CONTROL_ACCOUNT_CATEGORIES.has(voucher.category) || !line.expenseAccount);
  const defaultDebitAccount = needsDefaultDebit
    ? await resolveVoucherDebitAccount({ voucher, businessId: voucher.business, accountingContext })
    : null;

  const debitGroups = new Map();
  for (const row of lines || [{ amount: voucher.amount, property: null, expenseAccount: null }]) {
    const useLineAccount = Boolean(lines && row.expenseAccount && !CONTROL_ACCOUNT_CATEGORIES.has(voucher.category));
    const accountId = useLineAccount ? row.expenseAccount : defaultDebitAccount._id;
    const property = row.property || accountingContext.propertyId || null;
    const key = `${String(accountId)}|${String(property || "")}`;
    const group = debitGroups.get(key) || { accountId, property, amount: 0 };
    group.amount = roundMoney(group.amount + Math.abs(Number(row.amount || 0)));
    debitGroups.set(key, group);
  }
  const headerDebitAccountId = defaultDebitAccount?._id || lines[0].expenseAccount;

  const postingDate = normalizeDate(resolveVoucherPostingDate({ voucher, statementDate }));

  const expenseRecord = await createExpenseRecordForVoucher(voucher, { statementDate: postingDate });

  const { start, end } = buildStatementPeriod(postingDate);
  const txDate = postingDate;
  const journalGroupId = new mongoose.Types.ObjectId();
  const _voucherCategoryLabel = {
    landlord_maintenance: "Landlord Maintenance",
    landlord_other: "Landlord Expense",
    deposit_refund: "Deposit Refund",
    manager_property: "Property Expense",
    company_operational: "Company Operational Expense",
    petty_cash_float: "Petty Cash Float",
    petty_cash_expense: "Petty Cash Expense",
    service_provider: "Service Provider Payment",
    landlord_advance: "Landlord Advance",
    landlord_standing_order: "Landlord Standing Order",
    sale_owner_expense: "Owner Expense Recoverable",
  }[voucher.category] || "Payment Voucher";
  const narration = String(voucher.narration || voucher.reference || `${_voucherCategoryLabel} — ${voucher.voucherNo}`).trim();
  const amount = Math.abs(Number(voucher.amount || 0));

  const debitLegs = [];
  const creditLegs = [];
  try {
    const accrualBase = {
      business: accountingContext.businessId,
      property: accountingContext.propertyId || null,
      landlord: accountingContext.landlordId || null,
      allowUnscoped: Boolean(accountingContext.unscoped),
      serviceProvider: voucher.serviceProvider || null,
      sourceTransactionType: "payment_voucher",
      sourceTransactionId: String(voucher._id),
      transactionDate: txDate,
      statementPeriodStart: start,
      statementPeriodEnd: end,
      category: voucher.category === "deposit_refund" && !isLandlordHeldDepositRefund(voucher) ? "ADJUSTMENT" : "EXPENSE_DEDUCTION",
      tenant: voucher.tenant || null,
      amount,
      journalGroupId,
      payer: "manager",
      notes: narration,
      createdBy: actorUserId,
      approvedBy: actorUserId,
      approvedAt: new Date(),
      status: "approved",
    };

    for (const group of debitGroups.values()) {
      const leg = await postEntry({
        ...accrualBase,
        property: group.property,
        // each leg posts its own group's share: postEntry takes the posted figure from `amount`, so the
        // voucher total in accrualBase must never reach a leg (it did, unbalancing multi-account vouchers)
        amount: group.amount,
        direction: "debit",
        debit: group.amount,
        credit: 0,
        accountId: group.accountId,
        receiver: isManagerHeldDepositRefund(voucher) ? "tenant" : voucher.category === "deposit_refund" ? "landlord" : "vendor",
        metadata: {
          voucherNo: voucher.voucherNo,
          voucherCategory: voucher.category,
          depositHeldBy: voucher.depositHeldBy || null,
          postingRole: isManagerHeldDepositRefund(voucher)
            ? "tenant_deposit_release"
            : isLandlordHeldDepositRefund(voucher) || ["landlord_maintenance", "landlord_other"].includes(voucher.category)
              ? "property_control_deduction"
              : voucher.category === "deposit_refund"
                ? "landlord_payable_reduction"
                : voucher.category === "sale_owner_expense" ? "owner_recoverable_accrual" : "expense_or_deduction",
          includeInLandlordStatement: false,
          expenseRecordId: expenseRecord?._id ? String(expenseRecord._id) : null,
        },
      });
      debitLegs.push(leg);
    }

    for (const group of payableGroups) {
      const leg = await postEntry({
        ...accrualBase,
        amount: group.amount,
        direction: "credit",
        debit: 0,
        credit: group.amount,
        accountId: group.accountId,
        receiver: voucher.category === "deposit_refund" ? "tenant" : "vendor",
        metadata: {
          voucherNo: voucher.voucherNo,
          voucherCategory: voucher.category,
          postingRole: "liability_accrual",
          includeInLandlordStatement: false,
          offsetOfEntryId: String(debitLegs[0]._id),
          expenseRecordId: expenseRecord?._id ? String(expenseRecord._id) : null,
        },
      });
      creditLegs.push(leg);
    }

    voucher.landlord = accountingContext.landlordId;
    voucher.debitAccount = headerDebitAccountId;
    voucher.journalGroupId = journalGroupId;
    voucher.ledgerEntries = [...debitLegs, ...creditLegs].map((leg) => leg._id);
    voucher.expenseRecord = expenseRecord?._id || null;
    await voucher.save();

    await aggregateChartOfAccountBalances(voucher.business, [
      ...Array.from(debitGroups.values()).map((group) => String(group.accountId)),
      ...payableGroups.map((group) => String(group.accountId)),
    ]);

    return {
      voucher,
      entries: [...debitLegs, ...creditLegs],
      expenseRecord,
      journalGroupId,
      reused: false,
    };
  } catch (error) {
    for (const leg of [...debitLegs, ...creditLegs]) {
      await postReversal({ entryId: leg._id, reason: `Auto-reversal: GL balance protection for voucher accrual ${voucher.voucherNo}`, userId: actorUserId }).catch(() => null);
    }
    if (expenseRecord?._id) {
      await deleteExpenseRecordForVoucher(voucher).catch(() => null);
    }
    throw error;
  }
};

const ensureVoucherSettlementPosting = async ({ voucher, actorUserId, paidDate = null, direct = false }) => {
  const existingSettlementEntries = await FinancialLedgerEntry.find({
    business: voucher.business,
    sourceTransactionType: "payment_voucher",
    sourceTransactionId: String(voucher._id),
    $or: [{ reversalOf: { $exists: false } }, { reversalOf: null }],
    status: "approved",
    "metadata.postingRole": { $in: ["liability_settlement", "cashbook_outflow"] },
  }).select("_id accountId journalGroupId metadata").lean();

  if (existingSettlementEntries.length > 0) {
    return {
      voucher,
      entries: existingSettlementEntries,
      journalGroupId: existingSettlementEntries[0]?.journalGroupId || null,
      reused: true,
    };
  }

  const payableGroups = direct ? [] : payableGroupsFor(voucher);
  const [settlementAccount, accountingContext] = await Promise.all([
    ensureSettlementAccount({
      businessId: voucher.business,
      settlementAccountId: voucher.settlementAccount,
    }),
    resolveVoucherLandlordContext({
      propertyId: voucher.property || null,
      landlordId: voucher.landlord || null,
      businessId: voucher.business,
      voucherCategory: voucher.category,
    }),
  ]);
  for (const group of payableGroups) {
    await ensureLiabilityAccount({ businessId: voucher.business, liabilityAccountId: group.accountId });
  }

  const txDate = normalizeDate(paidDate || voucher.paidDate || voucher.paidAt || new Date());
  const { start, end } = buildStatementPeriod(txDate);
  const journalGroupId = voucher.journalGroupId || new mongoose.Types.ObjectId();
  const _voucherCategoryLabel = {
    landlord_maintenance: "Landlord Maintenance",
    landlord_other: "Landlord Expense",
    deposit_refund: "Deposit Refund",
    manager_property: "Property Expense",
    company_operational: "Company Operational Expense",
    petty_cash_float: "Petty Cash Float",
    petty_cash_expense: "Petty Cash Expense",
    service_provider: "Service Provider Payment",
    landlord_advance: "Landlord Advance",
    landlord_standing_order: "Landlord Standing Order",
    sale_owner_expense: "Owner Expense Recoverable",
  }[voucher.category] || "Payment Voucher";
  const narration = String(voucher.narration || voucher.reference || `${_voucherCategoryLabel} — ${voucher.voucherNo}`).trim();
  const amount = Math.abs(Number(voucher.amount || 0));
  const whtAmount = Math.max(0, Math.round(Number(voucher.whtAmount || 0) * 100) / 100);
  const netCashAmount = Math.max(0, Math.round((amount - whtAmount) * 100) / 100);

  const baseEntry = {
    business: accountingContext.businessId,
    property: accountingContext.propertyId || null,
    landlord: accountingContext.landlordId || null,
    allowUnscoped: Boolean(accountingContext.unscoped),
    serviceProvider: voucher.serviceProvider || null,
    sourceTransactionType: "payment_voucher",
    sourceTransactionId: String(voucher._id),
    transactionDate: txDate,
    statementPeriodStart: start,
    statementPeriodEnd: end,
    category: voucher.category === "petty_cash_float" ? "ADJUSTMENT" : "EXPENSE_DEDUCTION",
    journalGroupId,
    payer: "manager",
    receiver: "vendor",
    notes: narration,
    createdBy: actorUserId,
    approvedBy: actorUserId,
    approvedAt: new Date(),
    status: "approved",
  };

  // Tax withheld is a credit leg too: without its account the entry would not balance, so refuse before posting anything.
  let whtAccount = null;
  if (whtAmount > 0) {
    if (whtAmount >= amount) throw createError(400, "Withholding tax must be less than the voucher amount.");
    whtAccount = await resolveWhtPayableAccount({ businessId: voucher.business, accountId: voucher.whtAccountId });
  }

  const debitLegs = [];
  let creditLeg, whtLeg;
  try {
    for (const group of payableGroups) {
      const leg = await postEntry({
        ...baseEntry,
        amount: group.amount,
        direction: "debit",
        accountId: group.accountId,
        metadata: {
          voucherNo: voucher.voucherNo,
          voucherCategory: voucher.category,
          postingRole: "liability_settlement",
          includeInLandlordStatement: false,
        },
      });
      debitLegs.push(leg);
    }

    // Cr Cashbook — net cash paid to vendor (gross - WHT if applicable)
    creditLeg = await postEntry({
      ...baseEntry,
      amount: whtAmount > 0 ? netCashAmount : amount,
      direction: "credit",
      accountId: settlementAccount._id,
      metadata: {
        voucherNo: voucher.voucherNo,
        voucherCategory: voucher.category,
        postingRole: "cashbook_outflow",
        includeInLandlordStatement: false,
        offsetOfEntryId: debitLegs[0] ? String(debitLegs[0]._id) : null,
      },
    });

    // Cr WHT Payable — tax withheld from vendor
    whtLeg = null;
    const touchedAccounts = [...payableGroups.map((group) => String(group.accountId)), String(settlementAccount._id)];
    if (whtAccount) {
      whtLeg = await postEntry({
        ...baseEntry,
        amount: whtAmount,
        direction: "credit",
        accountId: whtAccount._id,
        metadata: {
          voucherNo: voucher.voucherNo,
          voucherCategory: voucher.category,
          postingRole: "wht_payable",
          includeInLandlordStatement: false,
        },
      });
      touchedAccounts.push(String(whtAccount._id));
    }

    voucher.journalGroupId = journalGroupId;
    voucher.ledgerEntries = Array.from(new Set([
      ...(Array.isArray(voucher.ledgerEntries) ? voucher.ledgerEntries.map((entry) => String(entry)) : []),
      ...debitLegs.map((leg) => String(leg._id)),
      String(creditLeg._id),
      ...(whtLeg ? [String(whtLeg._id)] : []),
    ]));
    await voucher.save();

    await aggregateChartOfAccountBalances(voucher.business, touchedAccounts);

    return {
      voucher,
      entries: [...debitLegs, creditLeg, ...(whtLeg ? [whtLeg] : [])],
      journalGroupId,
      reused: false,
    };
  } catch (error) {
    const rollbackIds = [...debitLegs.map((leg) => leg._id), creditLeg?._id, whtLeg?._id].filter(Boolean);
    for (const id of rollbackIds) {
      await postReversal({ entryId: id, reason: `Auto-reversal: GL balance protection for voucher settlement ${voucher.voucherNo}`, userId: actorUserId }).catch(() => null);
    }
    throw error;
  }
};

export const createPaymentVoucher = async (req, res, next) => {
  try {
    const businessId = await resolveBusinessId(req);
    if (!businessId) {
      return next(createError(400, "User must have a company context"));
    }

    const fields = sanitizeVoucherFields(req.body || {});
    const input = { ...(req.body || {}), ...fields };

    const status = input.status === undefined || input.status === null || input.status === "" ? "draft" : input.status;
    if (!["draft", "approved", "paid"].includes(status)) {
      return next(createError(400, "A new voucher can only be saved as draft, approved or paid."));
    }

    const voucherCategory = String(input.category || "").trim();
    if (!voucherCategory) {
      return next(createError(400, "Voucher category is required"));
    }
    if (voucherCategory.startsWith("petty_cash_")) {
      return next(createError(400, "Record this in Petty Cash Management, so the petty cash balance stays right."));
    }

    const depositRefund = voucherCategory === "deposit_refund"
      ? await resolveDepositRefundContext({ businessId, tenantId: input.tenant, amount: input.amount, status, waiveUnbilledRent: input.waiveUnbilledRent === true })
      : null;
    if (depositRefund) {
      input.property = depositRefund.propertyId;
      input.lines = [];
      input.whtAmount = 0;
    }

    if (voucherRequiresProperty(voucherCategory) && (!input.property || !isValidObjectId(input.property))) {
      return next(createError(400, "Property is required for this voucher category"));
    }

    if (!voucherRequiresProperty(voucherCategory) && input.property && !isValidObjectId(input.property)) {
      return next(createError(400, "Invalid property supplied"));
    }

    if (voucherRequiresSaleOwner(voucherCategory) && !input.saleOwner) {
      return next(createError(400, "Sale owner is required for this voucher category"));
    }

    const lineResult = await resolveVoucherLines({
      businessId,
      rawLines: input.lines,
      category: voucherCategory,
      property: input.property || null,
    });
    if (lineResult) {
      input.amount = lineResult.amount;
      input.whtAmount = lineResult.whtAmount;
    }
    const usesLineAccounts = linesHaveExpenseAccounts(lineResult?.lines);

    if (voucherRequiresExplicitDebitAccount(voucherCategory) && !usesLineAccounts && (!input.debitAccount || !isValidObjectId(input.debitAccount))) {
      return next(createError(400, "Debit posting account is required for this voucher category"));
    }

    // A voucher created directly as "paid" (no draft/approved accrual step) never needs a payable
    // account, regardless of category — standard accounting practice: a payable only matters when
    // there's a real time gap between recognizing the obligation and settling it (the draft -> approved
    // -> paid flow, where "approved" posts Dr Expense/Cr Payable and "paid" later posts Dr Payable/Cr
    // Cash). Paid-on-the-spot has no such gap, so it posts straight Dr Expense/Cr Cash. This used to be
    // gated to non-control-account categories only (CONTROL_ACCOUNT_CATEGORIES), which wrongly forced
    // landlord_maintenance/landlord_other/deposit_refund/sale_owner_expense through an unnecessary
    // payable hop even when paid immediately, demanding a configured Accounts Payable default that has
    // nothing to do with the transaction. Any payable the request (or an expense item's own default)
    // would otherwise have supplied is deliberately ignored here — a paid-now voucher never has one.
    const directPayment = status === "paid";
    const headerPayable = directPayment
      ? null
      : await resolveHeaderPayable({
        businessId,
        requested: input.liabilityAccount,
        lines: lineResult?.lines || [],
      });

    const amount = Number(input.amount || 0);
    if (!Number.isFinite(amount) || amount <= 0) {
      return next(createError(400, "Valid voucher amount is required"));
    }

    if (!input.dueDate) {
      return next(createError(400, "Due date is required"));
    }

    const sourceRequisition = await resolveVoucherSourceRequisition({
      businessId,
      requisitionId: input.sourceRequisition || null,
      propertyId: input.property || null,
    });

    const sourceInvoice = await resolveVoucherSourceInvoice({
      businessId,
      invoiceId: input.sourceInvoice || null,
    });

    const accountingContext = await resolveVoucherLandlordContext({
      businessId,
      propertyId: input.property || null,
      landlordId: input.landlord || null,
      voucherCategory,
    });

    const saleOwnerContext = await resolveVoucherSaleOwnerContext({
      businessId,
      saleOwnerId: input.saleOwner || null,
      saleProjectId: input.saleProject || null,
    });

    // A voucher raised from a requisition pays that requisition's vendor unless another is picked:
    // without it the vendor's payable (posted on the requisition) was never cleared when paid.
    if (!(input.serviceProvider && isValidObjectId(input.serviceProvider)) && sourceRequisition?.serviceProvider) {
      input.serviceProvider = String(sourceRequisition.serviceProvider);
    }

    const whtAmt = Math.max(0, Math.round(Number(input.whtAmount || 0) * 100) / 100);
    const payeeBank = await resolvePayeeBank({
      businessId,
      serviceProvider: input.serviceProvider && isValidObjectId(input.serviceProvider) ? input.serviceProvider : null,
      landlord: accountingContext.landlordId || null,
      saleOwner: saleOwnerContext.saleOwnerId || null,
      requested: input.payeeBank,
    });

    const payload = {
      payeeBank,
      paymentMethod: input.paymentMethod || "bank_transfer",
      category: voucherCategory,
      property: input.property || null,
      landlord: accountingContext.landlordId || null,
      saleOwner: saleOwnerContext.saleOwnerId || null,
      saleProject: saleOwnerContext.saleProjectId || null,
      liabilityAccount: headerPayable,
      debitAccount: input.debitAccount || null,
      settlementAccount: input.settlementAccount || null,
      amount,
      whtAmount:    whtAmt,
      whtNetAmount: Math.max(0, Math.round((amount - whtAmt) * 100) / 100),
      lines: lineResult?.lines || [],
      whtAccountId: input.whtAccountId || null,
      serviceProvider: input.serviceProvider && isValidObjectId(input.serviceProvider) ? input.serviceProvider : null,
      // Only kept when there's no registered service provider — that name is the
      // source of truth for the Payee display once one is linked.
      payeeName: input.serviceProvider && isValidObjectId(input.serviceProvider) ? "" : String(input.payeeName || "").trim(),
      dueDate: input.dueDate,
      paidDate: input.paidDate || null,
      narration: input.narration,
      status,
      reference: input.reference || "",
      business: businessId,
      sourceRequisition: sourceRequisition?._id || null,
      sourceInvoice: sourceInvoice?._id || null,
      tenant: depositRefund?.tenantId || null,
      depositHeldBy: depositRefund?.depositHeldBy || null,
    };

    const whtLimit = Number(payload.whtAmount || 0);
    if (whtLimit > 0 && whtLimit >= amount) {
      return next(createError(400, "Withholding tax must be less than the voucher amount."));
    }

    // a voucher that will be posted needs usable accounts: say so now, before it is saved
    if (status === "approved" || status === "paid") {
      for (const group of directPayment ? [] : payableGroupsFor(payload)) {
        await ensureLiabilityAccount({ businessId, liabilityAccountId: group.accountId });
      }
      if (voucherRequiresExplicitDebitAccount(voucherCategory) && !usesLineAccounts) {
        await ensureExplicitDebitAccount({ businessId, debitAccountId: payload.debitAccount, voucherCategory });
      }
      if (status === "paid") {
        await ensureSettlementAccount({ businessId, settlementAccountId: payload.settlementAccount });
      }
    }

    await assertVoucherReferenceUnused({ business: businessId, reference: payload.reference });

    const actorUserId = await resolveActorUserId(req, businessId);
    payload.createdBy = actorUserId;
    // Saving straight as approved/paid is the preparer approving their own voucher. A voucher raised
    // from an already-approved requisition is exempt: that requisition was the approval step. So is a
    // deposit refund (system-only category, created mid-way through the multi-step Settle Deposit
    // flow, which can't stop half-done) — TODO: give deposit settlement its own approval step.
    const selfApproval = (status === "approved" || status === "paid") && !sourceRequisition && voucherCategory !== "deposit_refund"
      ? await enforceDifferentApprover({
        req,
        companyId: businessId,
        approverId: actorUserId,
        preparerIds: [actorUserId],
        documentLabel: "payment voucher",
        message: "You are preparing this payment voucher, so a different person must approve it. Save it as a draft for someone else to approve.",
        targetType: "PaymentVoucher",
      })
      : null;

    // two people saving at once can be handed the same next number: the unique index refuses the second, which simply asks for another
    let voucher = null;
    for (let attempt = 0; attempt < 5 && !voucher; attempt += 1) {
      const voucherNo = await generateVoucherNo(businessId);
      try {
        voucher = await new PaymentVoucher({ ...payload, voucherNo }).save();
      } catch (saveError) {
        if (saveError?.code !== 11000) throw saveError;
        if (saveError?.keyPattern?.referenceKey) {
          throw createError(409, `Reference "${payload.reference}" is already used by another payment voucher. Each payment voucher must have its own reference.`);
        }
        if (!saveError?.keyPattern?.voucherNo) throw saveError;
      }
    }
    if (!voucher) throw createError(503, "Could not allocate a voucher number. Please try again.");

    if (sourceRequisition) {
      await syncRequisitionAfterVoucherLink({
        requisition: sourceRequisition,
        voucher,
        actorUserId,
      });
    }

    if (voucher.status === "approved" || voucher.status === "paid") {
      const postingDate = voucher.status === "paid"
        ? normalizeDate(voucher.paidDate || new Date())
        : new Date();

      if (voucher.status === "approved") {
        voucher.approvedBy = actorUserId;
        voucher.approvedAt = voucher.approvedAt || postingDate;
      }

      if (voucher.status === "paid") {
        voucher.approvedBy = voucher.approvedBy || actorUserId;
        voucher.approvedAt = voucher.approvedAt || postingDate;
        voucher.paidBy = actorUserId;
        voucher.paidAt = voucher.paidAt || postingDate;
        voucher.paidDate = voucher.paidDate || postingDate;
      }

      try {
        await withPostingRollback({
          voucher,
          actorUserId,
          work: async () => {
            if (voucher.status === "paid") {
              await ensureSettlementAccount({ businessId, settlementAccountId: voucher.settlementAccount });
            }
            const accrual = await ensureVoucherAccrualPosting({ voucher, actorUserId, statementDate: postingDate, direct: directPayment });
            if (voucher.status === "paid") {
              await ensureVoucherSettlementPosting({ voucher, actorUserId, paidDate: postingDate, direct: directPayment && !accrual.skippedForRequisition });
            }
            await voucher.save();
          },
        });
      } catch (postingError) {
        // posting failed: don't leave a saved voucher that claims to be approved/paid with no (or half) its entries
        await releaseSourceRequisitionFromVoucher({ voucher, businessId }).catch(() => null);
        await PaymentVoucher.deleteOne({ _id: voucher._id }).catch(() => null);
        throw postingError;
      }
    }

    if (voucher.tenant) await syncTenantDepositRefundState(voucher.tenant, businessId);
    await selfApproval?.record({ targetId: voucher._id, targetName: voucher.voucherNo });

    emitToCompany(businessId, "voucher:new", { voucherId: voucher._id });
    const populated = await populateVoucherQuery(PaymentVoucher.findById(voucher._id)).lean();
    res.status(201).json(populated);
  } catch (err) {
    next(err);
  }
};

export const getPaymentVouchers = async (req, res, next) => {
  try {
    const business = await resolveBusinessId(req);
    if (!business) {
      return next(createError(400, "User must have a company context"));
    }

    const { category, status, property, landlord, saleOwner, saleProject, search, startDate, endDate } = req.query;
    const filter = { business };

    // filters arrive from the query string: only plain, valid values are accepted (no objects, no malformed ids)
    if (category) {
      if (typeof category !== "string" || !VOUCHER_CATEGORIES.includes(category)) return next(createError(400, "Invalid category filter"));
      filter.category = category;
    }
    if (status) {
      if (typeof status !== "string" || !["draft", "approved", "paid", "reversed"].includes(status)) return next(createError(400, "Invalid status filter"));
      filter.status = status;
    } else if (req.query.includeReversed !== "true") {
      // reversed vouchers are kept for the audit trail but stay out of the working list unless asked for
      filter.status = { $ne: "reversed" };
    }
    if (property) {
      if (typeof property !== "string" || !OBJECT_ID.test(property)) return next(createError(400, "Invalid property filter"));
      filter.property = property;
    }
    if (landlord) {
      if (typeof landlord !== "string" || !OBJECT_ID.test(landlord)) return next(createError(400, "Invalid landlord filter"));
      filter.landlord = landlord;
    }
    if (saleOwner) {
      if (typeof saleOwner !== "string" || !OBJECT_ID.test(saleOwner)) return next(createError(400, "Invalid sale owner filter"));
      filter.saleOwner = saleOwner;
    }
    if (saleProject) {
      if (typeof saleProject !== "string" || !OBJECT_ID.test(saleProject)) return next(createError(400, "Invalid sale project filter"));
      filter.saleProject = saleProject;
    }

    if (startDate || endDate) {
      filter.dueDate = {};
      if (startDate) {
        const from = new Date(startDate);
        if (Number.isNaN(from.getTime())) return next(createError(400, "Invalid start date filter"));
        filter.dueDate.$gte = from;
      }
      if (endDate) {
        const to = new Date(endDate);
        if (Number.isNaN(to.getTime())) return next(createError(400, "Invalid end date filter"));
        to.setHours(23, 59, 59, 999);
        filter.dueDate.$lte = to;
      }
    }

    const term = typeof search === "string" ? search.trim().slice(0, 100) : "";
    if (term) {
      const re = new RegExp(escapeRegex(term), "i");
      filter.$or = [{ voucherNo: re }, { reference: re }, { narration: re }, { payeeName: re }];
    }

    const { page: pageNum, limit: limitNum, skip } = parsePagination(req, { defaultLimit: 50, maxLimit: 200 });

    const [rows, total] = await Promise.all([
      populateVoucherQuery(
        PaymentVoucher.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limitNum)
      ).lean(),
      PaymentVoucher.countDocuments(filter),
    ]);

    res.status(200).json({ success: true, data: rows, total, page: pageNum, pages: Math.max(1, Math.ceil(total / limitNum)) });
  } catch (err) {
    next(err);
  }
};

export const getPaymentVoucher = async (req, res, next) => {
  try {
    const business = await resolveBusinessId(req);
    if (!business) {
      return next(createError(400, "User must have a company context"));
    }

    if (!OBJECT_ID.test(String(req.params.id || ""))) return next(createError(404, "Payment voucher not found"));

    const row = await populateVoucherQuery(
      PaymentVoucher.findOne({ _id: req.params.id, business })
    ).lean();

    if (!row) return next(createError(404, "Payment voucher not found"));
    res.status(200).json(row);
  } catch (err) {
    next(err);
  }
};

const updatePaymentVoucherHandler = async (req, res, next) => {
  try {
    const business = await resolveBusinessId(req);
    if (!business) {
      return next(createError(400, "User must have a company context"));
    }

    // sanitizeVoucherFields only ever returns the editable fields (status, ledger links and audit fields can't be set from here)
    const payload = sanitizeVoucherFields(req.body || {});
    if (Object.prototype.hasOwnProperty.call(payload, "category") && !payload.category) {
      return next(createError(400, "Voucher category is required"));
    }
    if (Object.prototype.hasOwnProperty.call(payload, "landlord") && !payload.landlord) {
      payload.landlord = null;
    }
    if (Object.prototype.hasOwnProperty.call(payload, "saleOwner") && !payload.saleOwner) {
      payload.saleOwner = null;
    }
    if (Object.prototype.hasOwnProperty.call(payload, "saleProject") && !payload.saleProject) {
      payload.saleProject = null;
    }

    if (Object.prototype.hasOwnProperty.call(payload, "serviceProvider")) {
      payload.serviceProvider = payload.serviceProvider && isValidObjectId(payload.serviceProvider) ? payload.serviceProvider : null;
      // A linked service provider's own name is the source of truth for Payee display —
      // clear any free-text payeeName so the two can't disagree.
      payload.payeeName = payload.serviceProvider ? "" : String(payload.payeeName || "").trim();
    } else if (Object.prototype.hasOwnProperty.call(payload, "payeeName")) {
      payload.payeeName = String(payload.payeeName || "").trim();
    }

    const existing = await PaymentVoucher.findOne({ _id: req.params.id, business }).lean();
    if (!existing) return next(createError(404, "Payment voucher not found"));

    // deposit refunds are created by the deposit settlement only, already paid: reverse and redo instead of editing
    if (existing.category === "deposit_refund" || payload.category === "deposit_refund") {
      return next(createError(400, "Deposit refunds cannot be edited. Reverse the refund and settle the deposit again from the tenant."));
    }

    if (Object.prototype.hasOwnProperty.call(payload, "payeeBank")) {
      payload.payeeBank = await resolvePayeeBank({
        businessId: business,
        serviceProvider: payload.serviceProvider ?? existing.serviceProvider,
        landlord: payload.landlord ?? existing.landlord,
        saleOwner: payload.saleOwner ?? existing.saleOwner,
        requested: payload.payeeBank,
      });
    }

    if (existing.status !== "draft") {
      return next(createError(400, "Only draft vouchers can be edited."));
    }

    if (Object.prototype.hasOwnProperty.call(req.body || {}, "lines")) {
      const lineResult = await resolveVoucherLines({
        businessId: business,
        rawLines: req.body.lines,
        category: payload.category || existing.category || "",
        property: Object.prototype.hasOwnProperty.call(payload, "property") ? payload.property || null : existing.property || null,
      });
      payload.lines = lineResult?.lines || [];
      if (lineResult) {
        payload.amount = lineResult.amount;
        payload.whtAmount = lineResult.whtAmount;
      }
    }

    const effectiveLines = payload.lines ?? existing.lines ?? [];
    if (Object.prototype.hasOwnProperty.call(payload, "liabilityAccount")) {
      // An explicit edit clearing the liability account is a mistake to flag, not a cue to silently
      // substitute the company's default payable (that substitution is only meant for a brand-new
      // voucher that never specified one) — unless the lines already carry their own payable accounts,
      // in which case no header-level liability account is needed at all.
      if (!payload.liabilityAccount && !linesHavePayableAccounts(effectiveLines)) {
        return next(createError(400, "Liability account is required."));
      }
      payload.liabilityAccount = await resolveHeaderPayable({
        businessId: business,
        requested: payload.liabilityAccount,
        lines: effectiveLines,
      });
    }
    const effectiveAmount = payload.amount ?? Number(existing.amount || 0);
    const effectiveWht = payload.whtAmount ?? Number(existing.whtAmount || 0);
    if (effectiveWht > 0 && effectiveWht >= effectiveAmount) {
      return next(createError(400, "Withholding tax must be less than the voucher amount."));
    }
    if (payload.amount !== undefined || payload.whtAmount !== undefined) {
      payload.whtNetAmount = Math.max(0, roundMoney(effectiveAmount - effectiveWht));
    }

    if (Object.prototype.hasOwnProperty.call(payload, "reference")) {
      const key = voucherReferenceKey(payload.reference);
      if (key !== (existing.referenceKey || voucherReferenceKey(existing.reference))) {
        await assertVoucherReferenceUnused({ business, reference: payload.reference, excludeId: existing._id });
      }
      payload.referenceKey = key;
    }

    const requestedSourceRequisitionId = Object.prototype.hasOwnProperty.call(payload, "sourceRequisition")
      ? payload.sourceRequisition
      : existing.sourceRequisition;

    if (existing.sourceRequisition && Object.prototype.hasOwnProperty.call(payload, "sourceRequisition")) {
      payload.sourceRequisition = existing.sourceRequisition;
    }

    const requestedSourceInvoiceId = Object.prototype.hasOwnProperty.call(payload, "sourceInvoice")
      ? payload.sourceInvoice
      : existing.sourceInvoice;

    if (existing.sourceInvoice && Object.prototype.hasOwnProperty.call(payload, "sourceInvoice")) {
      payload.sourceInvoice = existing.sourceInvoice;
    }

    const effectiveCategory = payload.category || existing.category || "";
    const propertyId = Object.prototype.hasOwnProperty.call(payload, "property")
      ? payload.property || null
      : existing.property || null;

    if (voucherRequiresProperty(effectiveCategory) && !isValidObjectId(propertyId)) {
      return next(createError(400, "Property is required for this voucher category."));
    }

    const saleOwnerId = Object.prototype.hasOwnProperty.call(payload, "saleOwner")
      ? payload.saleOwner || null
      : existing.saleOwner || null;
    const saleProjectId = Object.prototype.hasOwnProperty.call(payload, "saleProject")
      ? payload.saleProject || null
      : existing.saleProject || null;

    if (voucherRequiresSaleOwner(effectiveCategory) && !isValidObjectId(saleOwnerId)) {
      return next(createError(400, "Sale owner is required for this voucher category."));
    }

    if (voucherRequiresExplicitDebitAccount(effectiveCategory) && !linesHaveExpenseAccounts(effectiveLines) && !isValidObjectId(payload.debitAccount || existing.debitAccount || null)) {
      return next(createError(400, "Debit posting account is required for this voucher category."));
    }
    const [sourceRequisition, sourceInvoice, accountingContext, saleOwnerContext] = await Promise.all([
      resolveVoucherSourceRequisition({
        businessId: business,
        requisitionId: requestedSourceRequisitionId || null,
        propertyId,
        currentVoucherId: existing._id,
      }),
      resolveVoucherSourceInvoice({
        businessId: business,
        invoiceId: requestedSourceInvoiceId || null,
        currentVoucherId: existing._id,
      }),
      resolveVoucherLandlordContext({
        businessId: business,
        propertyId: propertyId || null,
        landlordId: payload.landlord || existing.landlord || null,
        voucherCategory: payload.category || existing.category || "",
      }),
      resolveVoucherSaleOwnerContext({
        businessId: business,
        saleOwnerId,
        saleProjectId,
      }),
    ]);

    payload.landlord = accountingContext.landlordId || null;
    payload.sourceRequisition = sourceRequisition?._id || existing.sourceRequisition || null;
    payload.sourceInvoice = sourceInvoice?._id || existing.sourceInvoice || null;
    const effectiveProvider = Object.prototype.hasOwnProperty.call(payload, "serviceProvider") ? payload.serviceProvider : existing.serviceProvider;
    if (!effectiveProvider && sourceRequisition?.serviceProvider) {
      payload.serviceProvider = sourceRequisition.serviceProvider;
      payload.payeeName = "";
    }
    payload.saleOwner = saleOwnerContext.saleOwnerId || null;
    payload.saleProject = saleOwnerContext.saleProjectId || null;

    const updated = await populateVoucherQuery(
      PaymentVoucher.findOneAndUpdate(
        { _id: req.params.id, business },
        { $set: payload },
        { new: true, runValidators: true }
      )
    ).lean();

    if (sourceRequisition) {
      const actorUserId = await resolveActorUserId(req, business);
      await syncRequisitionAfterVoucherLink({
        requisition: sourceRequisition,
        voucher: updated,
        actorUserId,
      });
    }

    emitToCompany(updated.business, "voucher:updated", { voucherId: updated._id });
    res.status(200).json(updated);
  } catch (err) {
    next(err);
  }
};

const updatePaymentVoucherStatusHandler = async (req, res, next) => {
  try {
    const business = await resolveBusinessId(req);
    if (!business) {
      return next(createError(400, "User must have a company context"));
    }

    const { status } = req.body || {};
    const reason = cleanText(req.body?.reason, 500, "Reason");
    if (!["draft", "approved", "paid", "reversed"].includes(status)) {
      return next(createError(400, "Invalid status"));
    }

    const voucher = await PaymentVoucher.findOne({ _id: req.params.id, business });
    if (!voucher) return next(createError(404, "Payment voucher not found"));

    // an old deposit_refund draft has no tenant, so posting it would charge the landlord for any deposit
    if (voucher.category === "deposit_refund" && !voucher.tenant && ["approved", "paid"].includes(status)) {
      return next(createError(400, "This deposit refund is not linked to a tenant. Delete the draft and refund the deposit with Settle Deposit on the tenant."));
    }

    const actorUserId = await resolveActorUserId(req, business);

    // Paying a draft approves it on the way, so it needs the "approve" grant as well as "process".
    if (status === "paid" && voucher.status === "draft") {
      const company = req.companyContext || await Company.findById(business).select("modules").lean();
      if (!hasCompanyActionPermission({ user: req.user, company, moduleKey: "accounts", resource: "paymentVouchers", action: "approve" })) {
        return next(createError(403, "Paying a draft voucher approves it. You need the right to approve payment vouchers."));
      }
    }

    // Approving (or paying a draft, which approves it on the way) — the preparer can't be the approver.
    // A voucher raised from an already-approved requisition is exempt: that requisition was the approval step.
    const selfApproval = ["approved", "paid"].includes(status) && voucher.status === "draft" && !voucher.sourceRequisition
      ? await enforceDifferentApprover({
        req,
        companyId: business,
        approverId: actorUserId,
        preparerIds: [voucher.createdBy],
        documentLabel: "payment voucher",
        targetType: "PaymentVoucher",
        targetId: voucher._id,
        targetName: voucher.voucherNo,
      })
      : null;

    if (status === "draft") {
      if (voucher.status !== "draft") {
        return next(createError(400, "Approved, paid, or reversed vouchers cannot be moved back to draft."));
      }
      voucher.status = "draft";
    }

    if (status === "approved") {
      if (voucher.status === "reversed") {
        return next(createError(400, "Reversed vouchers cannot be approved again."));
      }
      if (voucher.status === "paid") {
        return next(createError(400, "Paid vouchers are already fully processed."));
      }
      // approving again must never replace the original approver (maker-checker audit trail)
      if (voucher.status === "approved") {
        return next(createError(400, "This voucher is already approved."));
      }

      const approvalDate = new Date();
      voucher.approvedAt = approvalDate;
      voucher.approvedBy = actorUserId;
      await withPostingRollback({
        voucher,
        actorUserId,
        work: async () => {
          await ensureVoucherAccrualPosting({ voucher, actorUserId, statementDate: approvalDate });
          voucher.status = "approved";
          await voucher.save();
        },
      });
    }

    if (status === "paid") {
      if (voucher.status === "reversed") {
        return next(createError(400, "Reversed vouchers cannot be marked as paid."));
      }

      // Allow settlement account to be provided inline (e.g. from the "Mark Paid" quick modal)
      const inlineSettlementId = req.body?.settlementAccount || null;
      if (inlineSettlementId && isValidObjectId(inlineSettlementId) && !voucher.settlementAccount) {
        voucher.settlementAccount = inlineSettlementId;
      }

      if (!voucher.settlementAccount || !isValidObjectId(voucher.settlementAccount)) {
        return next(createError(400, "Select a settlement cashbook account on the voucher before marking it as paid."));
      }

      const paidDate = optionalDate(req.body?.paidDate, "Paid date") || new Date();
      assertNotFuture(paidDate, "Paid date");
      voucher.approvedAt = voucher.approvedAt || paidDate;
      voucher.approvedBy = voucher.approvedBy || actorUserId;
      voucher.paidAt = paidDate;
      voucher.paidBy = actorUserId;
      voucher.paidDate = paidDate;
      await withPostingRollback({
        voucher,
        actorUserId,
        work: async () => {
          await ensureSettlementAccount({ businessId: business, settlementAccountId: voucher.settlementAccount });
          for (const group of payableGroupsFor(voucher)) {
            await ensureLiabilityAccount({ businessId: business, liabilityAccountId: group.accountId });
          }
          await ensureVoucherAccrualPosting({ voucher, actorUserId, statementDate: voucher.approvedAt || paidDate });
          await ensureVoucherSettlementPosting({ voucher, actorUserId, paidDate });
          voucher.status = "paid";
          await voucher.save();
        },
      });
    }

    if (status === "reversed") {
      if (voucher.status === "reversed") {
        return next(createError(400, "Voucher already reversed"));
      }

      await reverseVoucherLedgerEntries({
        voucher,
        userId: actorUserId,
        reason: reason || "Voucher reversed",
      });

      await deleteExpenseRecordForVoucher(voucher);

      voucher.status = "reversed";
      voucher.reversedAt = new Date();
      voucher.reversedBy = actorUserId;
      voucher.reversalReason = reason || "Voucher reversed";
      voucher.expenseRecord = null;

      await releaseSourceRequisitionFromVoucher({ voucher, businessId: business });
    }

    await voucher.save();
    await selfApproval?.record();
    await syncLinkedProcessedStatementForVoucher({ voucher, businessId: business });
    if (voucher.tenant) await syncTenantDepositRefundState(voucher.tenant, business);

    const updated = await populateVoucherQuery(PaymentVoucher.findById(voucher._id)).lean();

    emitToCompany(updated.business, "voucher:status", {
      voucherId: updated._id,
      status,
    });

    if (status === "paid" || status === "reversed") {
      logAuditEvent({
        req, company: business, actor: { id: actorUserId },
        action: `finance.payment_voucher.${status}`,
        category: "finance",
        severity: "critical",
        targetType: "PaymentVoucher",
        targetId: voucher._id,
        targetName: voucher.voucherNo,
        message: status === "paid"
          ? `Marked payment voucher ${voucher.voucherNo} as paid — KES ${Number(voucher.amount || 0).toLocaleString()}`
          : `Reversed payment voucher ${voucher.voucherNo}${reason ? `: ${reason}` : ""}`,
        metadata: { amount: voucher.amount, reason: reason || "" },
      });
    }

    res.status(200).json(updated);
  } catch (err) {
    next(err);
  }
};

const deletePaymentVoucherHandler = async (req, res, next) => {
  try {
    const business = await resolveBusinessId(req);
    if (!business) {
      return next(createError(400, "User must have a company context"));
    }

    const row = await PaymentVoucher.findOne({ _id: req.params.id, business });
    if (!row) return next(createError(404, "Payment voucher not found"));

    if (row.status !== "draft") {
      // removing a posted voucher reverses it, so it needs the same permission as an explicit reversal
      const company = req.companyContext || await Company.findById(business).select("modules").lean();
      if (!hasCompanyActionPermission({ user: req.user, company, moduleKey: "accounts", resource: "paymentVouchers", action: "reverse" })) {
        return next(createError(403, "You do not have permission to reverse payment vouchers."));
      }
      const actorUserId = await resolveActorUserId(req, business);

      if (row.status === "reversed") {
        // Already reversed — financial entries already undone; safe to hard-delete the voucher row.
        await deleteExpenseRecordForVoucher(row);
        await releaseSourceRequisitionFromVoucher({ voucher: row, businessId: business });
        await PaymentVoucher.findOneAndDelete({ _id: req.params.id, business });
        await syncLinkedProcessedStatementForVoucher({ voucher: row, businessId: business });
        emitToCompany(row.business, "voucher:deleted", { voucherId: row._id });
        return res.status(200).json({ success: true, message: "Reversed payment voucher deleted" });
      }

      // approved or paid — reverse the GL entries first, keep the row for audit trail
      await reverseVoucherLedgerEntries({
        voucher: row,
        userId: actorUserId,
        reason: `Voucher ${row.voucherNo} removed from active voucher list`,
      });

      row.status = "reversed";
      row.reversedAt = new Date();
      row.reversedBy = actorUserId;
      row.reversalReason = `Voucher removed from active list instead of hard deletion for audit safety.`;

      await deleteExpenseRecordForVoucher(row);
      await releaseSourceRequisitionFromVoucher({ voucher: row, businessId: business });
      await row.save();
      await syncLinkedProcessedStatementForVoucher({ voucher: row, businessId: business });
      if (row.tenant) await syncTenantDepositRefundState(row.tenant, business);

      emitToCompany(row.business, "voucher:reversed", { voucherId: row._id });

      logAuditEvent({
        req, company: business, actor: { id: actorUserId },
        action: "finance.payment_voucher.reverse",
        category: "finance",
        severity: "critical",
        targetType: "PaymentVoucher",
        targetId: row._id,
        targetName: row.voucherNo,
        message: `Reversed payment voucher ${row.voucherNo} via delete (removed from active list)`,
        metadata: { amount: row.amount },
      });

      return res.status(200).json({
        success: true,
        message: "Posted voucher reversed and retained in the audit trail. Draft vouchers only are physically deleted.",
        voucher: row,
      });
    }

    await releaseSourceRequisitionFromVoucher({ voucher: row, businessId: business });

    await PaymentVoucher.findOneAndDelete({ _id: req.params.id, business });
    await syncLinkedProcessedStatementForVoucher({ voucher: row, businessId: business });
    emitToCompany(row.business, "voucher:deleted", { voucherId: row._id });

    return res.status(200).json({ success: true, message: "Draft payment voucher deleted" });
  } catch (err) {
    next(err);
  }
};

/**
 * Corrects a property cost that was saved as the company's own: it becomes a property expense, leaves the company's
 * profit for the month it was in, and is deducted on the landlord's next statement. Amounts and accounts don't change.
 */
const chargeVoucherToLandlordHandler = async (req, res, next) => {
  try {
    const business = await resolveBusinessId(req);
    const voucher = await PaymentVoucher.findOne({ _id: req.params.id, business });
    if (!voucher) return next(createError(404, "Payment voucher not found"));
    if (voucher.category !== "company_operational") return next(createError(400, "Only company expenses can be moved to a landlord."));
    if (voucher.status === "reversed") return next(createError(400, "This voucher was reversed."));

    const property = req.body?.property || voucher.property;
    if (!property || !isValidObjectId(property)) return next(createError(400, "Choose the property this was spent on."));
    const company = await Company.findById(business).select("companyMode").lean();
    if (isSelfManagingLandlordCompany(company)) return next(createError(400, "This company owns its properties, so there is no landlord to charge."));
    const { landlordId } = await resolveVoucherLandlordContext({ propertyId: property, businessId: business, voucherCategory: "manager_property" });

    voucher.category = "manager_property";
    voucher.property = property;
    voucher.landlord = landlordId;
    const moved = Boolean(req.body?.property); // otherwise the voucher's own properties are kept
    if (moved) voucher.lines.forEach((line) => { line.property = null; });
    if (voucher.status !== "draft") {
      // Reports read who bears a cost from this label; the posting itself stays exactly as it was
      const entries = { business: voucher.business, sourceTransactionType: "payment_voucher", sourceTransactionId: String(voucher._id) };
      const label = { ...(moved ? { property: voucher.property, landlord: voucher.landlord } : {}), "metadata.voucherCategory": "manager_property" };
      const requisitionEntries = voucher.sourceRequisition
        ? { business: voucher.business, sourceTransactionType: "expense_requisition", sourceTransactionId: String(voucher.sourceRequisition) }
        : null;
      if (requisitionEntries) {
        await FinancialLedgerEntry.collection.updateMany(requisitionEntries, { $set: { property: voucher.property, landlord: voucher.landlord } });
      }
      await FinancialLedgerEntry.collection.updateMany(entries, { $set: label });
      // who bears the cost just changed, so the owner key the reports group by must follow
      await refreshLedgerOwnerKeys(FinancialLedgerEntry, requisitionEntries ? { $or: [entries, requisitionEntries] } : entries);
      voucher.expenseRecord = (await createExpenseRecordForVoucher(voucher, { statementDate: voucher.paidDate || voucher.approvedAt }))?._id || null;
    }
    await voucher.save();

    logAuditEvent({
      req, company: business, actor: { id: await resolveActorUserId(req, business) },
      action: "finance.payment_voucher.charge_landlord", category: "finance", severity: "warning",
      targetType: "PaymentVoucher", targetId: voucher._id, targetName: voucher.voucherNo,
      message: `Moved voucher ${voucher.voucherNo} from company expense to the landlord's account`, metadata: { amount: voucher.amount, property: String(property) },
    });
    return res.status(200).json(await populateVoucherQuery(PaymentVoucher.findById(voucher._id)).lean());
  } catch (err) {
    return next(err);
  }
};
export const chargeVoucherToLandlord = withVoucherLock(chargeVoucherToLandlordHandler);

export const updatePaymentVoucher = withVoucherLock(updatePaymentVoucherHandler);
export const updatePaymentVoucherStatus = withVoucherLock(updatePaymentVoucherStatusHandler);
export const deletePaymentVoucher = withVoucherLock(deletePaymentVoucherHandler);

// Payee bank for a chosen service provider, or for the landlord of a chosen property. The voucher form
// calls this when the payee changes, so the bank fills in at once. Read-only.
export const getPayeeBankPreview = async (req, res, next) => {
  try {
    const businessId = await resolveBusinessId(req);
    if (!businessId || !isValidObjectId(businessId)) return next(createError(400, "Company context required"));

    const serviceProvider = isValidObjectId(req.query.serviceProvider) ? req.query.serviceProvider : null;
    let landlord = null;
    if (!serviceProvider && isValidObjectId(req.query.property)) {
      const context = await resolveVoucherLandlordContext({
        businessId,
        propertyId: req.query.property,
        voucherCategory: String(req.query.category || ""),
      });
      landlord = context?.landlordId || null;
    }
    const saleOwner = !serviceProvider && !landlord && isValidObjectId(req.query.saleOwner) ? req.query.saleOwner : null;

    const payeeBank = await resolvePayeeBank({ businessId, serviceProvider, landlord, saleOwner });
    return res.status(200).json({ payeeBank });
  } catch (err) {
    return next(err);
  }
};
