import crypto from "crypto";
import mongoose from "mongoose";
import ChartOfAccount from "../../models/ChartOfAccount.js";
import Company from "../../models/Company.js";
import CoopCollection from "../../models/CoopCollection.js";
import RentPayment from "../../models/RentPayment.js";
import Tenant from "../../models/Tenant.js";
import { createAutoReceipt } from "./rentPayment.js";
import { createError } from "../../utils/error.js";
import { parsePagination } from "../../utils/pagination.js";
import { round2 } from "../../utils/math.js";
import { redactSecrets } from "../../utils/redactSecrets.js";
import { logAuditEvent } from "../../utils/auditLogger.js";
import { sendPushToUsers, resolveUsersWithModuleAccess } from "../../utils/pushNotify.js";
import { decryptStoredSecret } from "../../utils/smtpMailer.js";
import { tenantScopeMatch } from "../../utils/propertyScope.js";
import { resolveBusinessId } from "../../utils/requestContext.js";
import { resolveCollectionActor, manualAssignmentStamp, logCollectionAction } from "../../services/collectionAudit.js";

const isValidObjectId = (v)  => mongoose.Types.ObjectId.isValid(String(v || ""));
const normalizeText  = (v)   => String(v  || "").trim();
const normalizeUpper = (v)   => normalizeText(v).toUpperCase();

// See payerName in the advice handler: a value that only echoes the account code or the
// validated account name isn't the payer.
const coopPayerName = (request = {}, docRef = "") => {
  const info = normalizeText(request.AdditionalInfo);
  const echoes = [docRef, request.AccountNumber, request.AccountName].map(normalizeUpper);
  return info && !echoes.includes(normalizeUpper(info)) ? info : "";
};
const safeLower      = (v)   => normalizeText(v).toLowerCase();
const escapeRegExp   = (v)   => String(v || "").replace(/[|\\{}()\[\]^$+*?.]/g, "\\$&");

// Split "1177572#TNT0001" → "TNT0001"; if no "#" return the full value.
const parseTenantCode = (ref = "") => {
  const s = normalizeUpper(ref);
  const idx = s.indexOf("#");
  return idx !== -1 ? s.slice(idx + 1).trim() : s;
};

const authenticateRequest = (header = {}, config = {}) => {
  const id  = normalizeText(header.connectionID);
  const pw  = normalizeText(header.connectionPassword);
  return (
    id  === normalizeText(config.connectionID) &&
    pw  === decryptStoredSecret(normalizeText(config.connectionPassword)) &&
    Boolean(id) && Boolean(pw)
  );
};

// Co-op's spec: a successful validation or payment reply carries statusCode "200". Anything else (we
// sent "000") makes their side log the call as FAILED even though the body says success.
const SUCCESS_CODE = "200";

const buildResponse = (messageID, statusCode, statusDescription, response = null) => ({
  header:   { messageID: normalizeText(messageID), statusCode, statusDescription },
  response: response || null,
});

const findConfig = (company, institutionCode) =>
  (company?.paymentIntegration?.coopB2BConfigs || []).find(
    (c) => safeLower(c.institutionCode) === safeLower(institutionCode)
  ) || null;

const findCompanyByInstitution = (institutionCode) =>
  Company.findOne({
    "paymentIntegration.coopB2BConfigs.institutionCode": institutionCode,
  }).lean();

// One Milik-wide endpoint (/api/coop-b2b/account|advise): the connection ID in the header
// identifies the client company. The legacy /:institutionCode/... URLs still resolve by code.
const resolveCoopTarget = async (institutionCode, header = {}) => {
  if (institutionCode) {
    const company = await findCompanyByInstitution(institutionCode);
    return { company, config: company ? findConfig(company, institutionCode) : null };
  }
  const connectionID = normalizeText(header.connectionID);
  if (!connectionID) return { company: null, config: null };
  const company = await Company.findOne({
    "paymentIntegration.coopB2BConfigs.connectionID": connectionID,
  }).lean();
  const config = (company?.paymentIntegration?.coopB2BConfigs || []).find(
    (c) => normalizeText(c.connectionID) === connectionID
  ) || null;
  return { company, config };
};

const populateQuery = (query) =>
  query
    .populate({
      path:    "tenant",
      select:  "name tenantCode phone unit business",
      populate: {
        path:    "unit",
        select:  "unitNumber property",
        populate: { path: "property", select: "propertyName" },
      },
    })
    .populate({
      path:   "matchedReceipt",
      select: "receiptNumber referenceNumber amount paymentDate isConfirmed postingStatus tenant",
    });

const findTenantByCode = (businessId, tenantCode) => {
  if (!tenantCode) return null;
  return Tenant.findOne({
    business: businessId,
    tenantCode: { $regex: `^${escapeRegExp(normalizeUpper(tenantCode))}$`, $options: "i" },
  })
    .select("name tenantCode phone unit business")
    .populate({ path: "unit", select: "unitNumber property", populate: { path: "property", select: "propertyName" } })
    .lean();
};

// Mirrors attemptAutoReceipt in mpesaCollections.js exactly — same guard order, same shared
// createAutoReceipt call (idempotent via claimPaymentReference inside it), same skip-reason
// bookkeeping — just reading/writing CoopCollection + a Co-op config instead of MpesaCollection.
const attemptAutoReceiptForCoop = async ({ stored, config }) => {
  const tenant = stored?.tenant;
  if (!tenant?._id) return;
  if (stored.matchingStatus === "captured" || stored.matchingStatus === "ignored") return;

  const unitId = tenant?.unit?._id || tenant?.unit;
  if (!unitId) {
    console.warn("[Coop-AutoReceipt] No unit on tenant=%s collection=%s — skipping", tenant._id, stored._id);
    await CoopCollection.findByIdAndUpdate(stored._id, {
      $set: { "metadata.autoReceiptSkipReason": "Tenant has no unit assigned" },
    });
    return;
  }

  const configAccountId = config?.defaultCashbookAccountId;
  if (!configAccountId) {
    console.warn("[Coop-AutoReceipt] No cashbook account on config — skipping collection=%s", stored._id);
    await CoopCollection.findByIdAndUpdate(stored._id, {
      $set: { "metadata.autoReceiptSkipReason": "Co-op B2B config has no default cashbook account" },
    });
    return;
  }

  try {
    // Resolve cashbook name live from ChartOfAccount (avoids stale config cache)
    let cashbookAccountId   = configAccountId;
    let cashbookAccountName = config?.defaultCashbookAccountName || "Co-op Bank";
    if (isValidObjectId(String(cashbookAccountId))) {
      const acct = await ChartOfAccount.findOne(
        { _id: cashbookAccountId, business: String(stored.business) },
        { name: 1 }
      ).lean();
      if (acct?.name) cashbookAccountName = acct.name;
    }

    const receipt = await createAutoReceipt({
      businessId: String(stored.business),
      tenantId: String(tenant._id),
      unitId: String(unitId),
      amount: stored.amount,
      referenceNumber: stored.transactionReferenceCode,
      paymentDate: stored.transactionDate instanceof Date ? stored.transactionDate : new Date(),
      cashbookAccountId,
      cashbookAccountName,
      configName: config?.name || "Co-op Bank B2B",
      paymentMethod: "bank_transfer",
      source: "coop_b2b",
      description: `Co-op Bank Auto – ${stored.transactionReferenceCode}${stored.payerName ? ` – ${stored.payerName}` : ""}`,
    });
    await CoopCollection.findByIdAndUpdate(stored._id, {
      $set: { matchingStatus: "captured", matchedReceipt: receipt._id, "metadata.autoReceiptSkipReason": "" },
    });

    resolveUsersWithModuleAccess(stored.business, "propertyMgmt")
      .then((userIds) => sendPushToUsers(userIds, {
        title: "Rent payment received",
        body: `KES ${round2(stored.amount).toLocaleString()} from ${tenant.name || "a tenant"} via Co-op Bank`,
        data: { type: "rent_payment_received", tenantId: String(tenant._id) },
      }))
      .catch(() => {});
  } catch (err) {
    if (err.isDuplicate) {
      await CoopCollection.findByIdAndUpdate(stored._id, {
        $set: { matchingStatus: "captured", matchedReceipt: err.existingId, "metadata.autoReceiptSkipReason": "" },
      });
      console.warn("[Coop-AutoReceipt] Duplicate ref=%s linked to existing=%s", stored.transactionReferenceCode, err.existingId);
    } else {
      await CoopCollection.findByIdAndUpdate(stored._id, {
        $set: { "metadata.autoReceiptSkipReason": err.message || "Auto-receipt failed" },
      });
      console.error("[Coop-AutoReceipt] Failed ref=%s tenant=%s: %s", stored.transactionReferenceCode, tenant._id, err.message);
    }
  }
};

// Every call Co-op makes lands in the Audit Log, refused ones included, so "payments stopped arriving"
// can be told apart from "the bank stopped calling" or "the bank's password no longer matches".
// The password is never stored: only its length and a short fingerprint, enough to compare both sides.
const fingerprint = (value) => (value ? crypto.createHash("sha256").update(value).digest("hex").slice(0, 6) : "");

const logBankCall = ({ req, step, target, body }) => {
  const { company, config } = target || {};
  const header = req.body?.header || {};
  const request = req.body?.request || {};
  const reply = body?.header || {};
  const sentId = normalizeText(header.connectionID);
  if (!company?._id) {
    console.warn("[Co-op B2B] %s call for unknown connection id=%s code=%s ip=%s: %s",
      step, sentId || "-", req.params?.institutionCode || "-", req.ip || "-", reply.statusDescription);
    return;
  }
  const sentPw = normalizeText(header.connectionPassword);
  let savedPw = "";
  try { savedPw = decryptStoredSecret(normalizeText(config?.connectionPassword)); } catch { savedPw = ""; }
  const ok = reply.statusCode === SUCCESS_CODE;
  const ref = normalizeText(request.TransactionReferenceCode || request.DocumentReferenceNumber || request.AccountNumber);
  void logAuditEvent({
    req,
    company: company._id,
    actor: { name: "Co-op Bank" },
    action: `coop.bank_call.${step}`,
    category: "finance",
    severity: ok ? "info" : "important",
    targetType: "CoopBankCall",
    targetName: ref,
    message: `Co-op ${step === "account" ? "account check" : "payment"}${ref ? ` ${ref}` : ""}: ${reply.statusDescription} (${reply.statusCode})`
      + ` · password ${!sentPw ? "not sent" : sentPw === savedPw ? "matches" : `does NOT match (bank sent ${sentPw.length} characters, Milik has ${savedPw.length})`}`,
    metadata: {
      step,
      statusCode: reply.statusCode,
      statusDescription: reply.statusDescription,
      messageID: normalizeText(header.messageID),
      accountReference: normalizeText(request.AccountNumber || request.DocumentReferenceNumber),
      amount: request.TotalAmount ?? request.PaymentAmount ?? null,
      connectionId: { sent: sentId, matches: sentId === normalizeText(config?.connectionID) },
      password: {
        sentLength: sentPw.length,
        savedLength: savedPw.length,
        sentFingerprint: fingerprint(sentPw),
        savedFingerprint: fingerprint(savedPw),
        matches: Boolean(sentPw) && sentPw === savedPw,
      },
      integrationEnabled: Boolean(config?.enabled),
    },
  });
};

const replyAndLog = ({ req, res, step, target, body }) => {
  logBankCall({ req, step, target, body });
  return res.json(body);
};

// ─── Public callbacks (Co-op Bank calls these) ───────────────────────────────

export const handleCoopValidation = async (req, res, next) => {
  const { institutionCode } = req.params;
  const { header = {}, request = {} } = req.body || {};
  const messageID = normalizeText(header.messageID);
  let target = {};
  const send = (code, description, response) =>
    replyAndLog({ req, res, step: "account", target, body: buildResponse(messageID, code, description, response) });

  try {
    const { company, config } = (target = await resolveCoopTarget(institutionCode, header));
    if (!company) {
      // No code in the URL means the connection ID was the lookup key, so treat it as bad credentials.
      return institutionCode ? send("999", "Institution not found") : send("400", "Authentication failed");
    }

    if (!config?.enabled) {
      return send("999", "Integration not active");
    }

    if (!authenticateRequest(header, config)) {
      return send("400", "Authentication failed");
    }

    const rawRef   = normalizeText(request.TransactionReferenceCode || request.AccountNumber || "");
    const tenantCode = parseTenantCode(rawRef);

    if (!tenantCode) {
      return send("001", "Invalid account reference");
    }

    const tenant = await findTenantByCode(company._id, tenantCode);
    if (!tenant) {
      return send("001", "Account not found");
    }

    return send(SUCCESS_CODE, "Customer validated successfully", {
      TransactionReferenceCode: rawRef,
      TransactionDate:          normalizeText(request.TransactionDate),
      TotalAmount:              0,
      Currency:                 "KES",
      AdditionalInfo:           normalizeText(tenant.name),
      AccountNumber:            rawRef,
      AccountName:              normalizeText(tenant.name),
      InstitutionCode:          normalizeText(config.institutionCode),
      InstitutionName:          normalizeText(config.institutionName),
    });
  } catch (err) {
    console.error("Co-op B2B validation error:", err);
    return send("999", "Internal error");
  }
};

export const handleCoopAdvise = async (req, res, next) => {
  const { institutionCode } = req.params;
  const { header = {}, request = {} } = req.body || {};
  const messageID = normalizeText(header.messageID);
  let target = {};
  const send = (code, description, response) =>
    replyAndLog({ req, res, step: "advise", target, body: buildResponse(messageID, code, description, response) });

  try {
    const { company, config } = (target = await resolveCoopTarget(institutionCode, header));
    if (!company) {
      return institutionCode ? send("999", "Institution not found") : send("400", "Authentication failed");
    }

    if (!config?.enabled) {
      return send("999", "Integration not active");
    }

    if (!authenticateRequest(header, config)) {
      return send("400", "Authentication failed");
    }

    const txRef = normalizeUpper(request.TransactionReferenceCode || "");
    const docRef = normalizeText(request.DocumentReferenceNumber || request.AccountNumber || "");
    const amount = round2(request.TotalAmount || request.PaymentAmount || 0);

    if (!txRef) {
      return send("001", "TransactionReferenceCode is required");
    }

    // Dedup — Co-op may retry; return 200 success so they don't keep retrying.
    const existing = await CoopCollection.findOne({
      business: company._id,
      transactionReferenceCode: txRef,
    }).lean();

    if (existing) {
      return send(SUCCESS_CODE, "Payment already received", {
        TransactionReferenceCode: txRef,
        TransactionDate:          normalizeText(request.TransactionDate),
        TransactionAmount:        String(amount),
        TotalAmount:              String(amount),
        AccountNumber:            docRef,
        AccountName:              normalizeText(request.AccountName),
        InstitutionCode:          normalizeText(config.institutionCode),
        InstitutionName:          normalizeText(config.institutionName),
        Currency:                 "KES",
        AdditionalInfo:           "",
      });
    }

    const tenantCode = parseTenantCode(docRef || txRef);
    const tenant     = await findTenantByCode(company._id, tenantCode);
    const matchingStatus = tenant ? "matched_tenant" : "unmatched";

    const paymentDate   = request.PaymentDate   ? new Date(request.PaymentDate)   : null;
    const transactionDate = request.TransactionDate ? new Date(request.TransactionDate) : new Date();

    const stored = await CoopCollection.create({
      business:                company._id,
      coopConfigId:            config._id  || null,
      institutionCode:         normalizeText(config.institutionCode),
      transactionReferenceCode: txRef,
      documentReferenceNumber: docRef,
      tenantCode,
      amount,
      currency:                normalizeText(request.Currency) || "KES",
      paymentDate:             paymentDate   || transactionDate,
      transactionDate,
      bankCode:                normalizeText(request.BankCode),
      branchCode:              normalizeText(request.BranchCode),
      paymentMode:             normalizeText(request.PaymentMode),
      // Co-op doesn't send who paid: AccountName (and sometimes AdditionalInfo) is the tenant name
      // Milik itself returned at validation, and AdditionalInfo otherwise repeats the account code.
      // Neither is the payer, so only a value that is neither is kept.
      payerName:               coopPayerName(request, docRef),
      accountNumber:           normalizeText(request.AccountNumber || docRef),
      accountName:             normalizeText(request.AccountName),
      matchingStatus,
      tenant:                  tenant?._id || null,
      rawPayload:              redactSecrets(req.body),
    });

    // Auto-post straight to a Receipt when the tenant was identified — mirrors M-Pesa's
    // confirmation callback (attemptAutoReceipt), so a clean Co-op match never needs a manual
    // "Record" click. Never throws; a skip reason is recorded on the row for a manual Record.
    if (tenant?._id) {
      await attemptAutoReceiptForCoop({ stored: { ...stored.toObject(), tenant }, config });
    }

    return send(SUCCESS_CODE, "Payment successfully received", {
      TransactionReferenceCode: txRef,
      TransactionDate:          normalizeText(request.TransactionDate),
      TransactionAmount:        String(amount),
      TotalAmount:              String(amount),
      AccountNumber:            normalizeText(request.AccountNumber || docRef),
      AccountName:              normalizeText(request.AccountName),
      InstitutionCode:          normalizeText(config.institutionCode),
      InstitutionName:          normalizeText(config.institutionName),
      Currency:                 "KES",
      AdditionalInfo:           tenantCode,
    });
  } catch (err) {
    console.error("Co-op B2B advice error:", err);
    return send("999", "Internal error");
  }
};

// What the browser gets: bank credentials masked (Co-op sends header.connectionPassword on every
// notification). Rows stored before the payer fix carry the account code as "payer" — blanked.
const toClientRow = (row) => {
  if (!row) return row;
  const plain = typeof row.toObject === "function" ? row.toObject() : row;
  const echoed = [plain.documentReferenceNumber, plain.tenantCode, plain.accountNumber, plain.accountName]
    .some((v) => v && String(v).trim().toUpperCase() === String(plain.payerName || "").trim().toUpperCase());
  return { ...plain, payerName: echoed ? "" : plain.payerName, rawPayload: redactSecrets(plain.rawPayload) };
};

// ─── Management (authenticated) ──────────────────────────────────────────────

export const listCoopCollections = async (req, res, next) => {
  try {
    // Was trusting req.query.business ahead of the caller's own company — any
    // authenticated user could list another company's Co-op B2B collections. Every
    // other function in this file already scopes by req.userCompany/req.user.company
    // alone (see assignTenantToCoopCollection etc. below); matched that.
    // resolveBusinessId covers Milik admins (requireCompanyPermission skips them before
    // req.userCompany is set); it honours ?business= only for users entitled to that company.
    const businessId = normalizeText(req.userCompany || resolveBusinessId(req) || "");
    if (!isValidObjectId(businessId)) {
      return next(createError(400, "Valid business id is required"));
    }

    const { page, limit, skip } = parsePagination(req, { defaultLimit: 50, maxLimit: 200 });

    const filters = { business: businessId };

    const status    = normalizeText(req.query.status);
    const search    = normalizeText(req.query.search);
    const dateFrom  = normalizeText(req.query.dateFrom);
    const dateTo    = normalizeText(req.query.dateTo);

    if (status) filters.matchingStatus = status;

    if (dateFrom || dateTo) {
      filters.transactionDate = {};
      if (dateFrom) { const d = new Date(dateFrom); d.setUTCHours(0, 0, 0, 0);       filters.transactionDate.$gte = d; }
      if (dateTo)   { const d = new Date(dateTo);   d.setUTCHours(23, 59, 59, 999);  filters.transactionDate.$lte = d; }
    }

    if (search) {
      const re = new RegExp(escapeRegExp(search), "i");
      filters.$or = [
        { transactionReferenceCode: re },
        { documentReferenceNumber:  re },
        { tenantCode:               re },
        { payerName:                re },
        { accountNumber:            re },
      ];
    }

    // Property-level access: a limited user sees only payments matched to tenants on their properties.
    const tenantScope = await tenantScopeMatch(req);
    Object.assign(filters, tenantScope);

    const [total, summaryRows, rows] = await Promise.all([
      CoopCollection.countDocuments(filters),
      CoopCollection.aggregate([
        { $match: { business: new mongoose.Types.ObjectId(businessId), ...tenantScope } },
        { $group: { _id: "$matchingStatus", count: { $sum: 1 }, totalAmount: { $sum: "$amount" } } },
      ]),
      populateQuery(
        CoopCollection.find(filters).sort({ transactionDate: -1, createdAt: -1 }).skip(skip).limit(limit)
      ).lean(),
    ]);

    // amounts: KES per status, so the page can show money waiting, not just a count.
    const summary = { unmatched: 0, matched_tenant: 0, captured: 0, ignored: 0, totalAmount: 0, amounts: {} };
    for (const row of summaryRows) {
      const key = row._id;
      if (key in summary) summary[key] = row.count;
      if (key) summary.amounts[key] = round2(row.totalAmount || 0);
      summary.totalAmount += row.totalAmount || 0;
    }

    return res.json({
      success: true,
      data:    rows.map(toClientRow),
      summary,
      total,
      page,
      limit,
      pages:   Math.ceil(total / limit),
    });
  } catch (err) {
    next(err);
  }
};

export const assignTenantToCoopCollection = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { tenantId } = req.body || {};
    if (!isValidObjectId(id)) return next(createError(400, "Invalid collection id"));

    const businessId = normalizeText(req.userCompany || resolveBusinessId(req) || "");
    const collection = await CoopCollection.findOne({ _id: id, business: businessId });
    if (!collection) return next(createError(404, "Collection not found"));

    if (collection.matchingStatus === "captured") {
      return next(createError(400, "Collection already captured"));
    }

    if (tenantId && !isValidObjectId(tenantId)) {
      return next(createError(400, "Invalid tenant id"));
    }

    const tenant = tenantId
      ? await Tenant.findOne({ _id: tenantId, business: businessId }).select("name tenantCode phone unit business").lean()
      : null;

    const actor = await resolveCollectionActor(req);
    collection.tenant         = tenant?._id  || null;
    collection.matchingStatus = tenant ? "matched_tenant" : "unmatched";
    collection.metadata       = { ...(collection.metadata || {}), manualAssignment: manualAssignmentStamp(actor) };
    collection.markModified("metadata");
    await collection.save();
    await logCollectionAction({ req, business: businessId, channel: "Co-op", action: tenant ? "assign" : "unassign", row: collection, reference: collection.transactionReferenceCode, tenant, actor });

    // No receipt yet — attempt auto-receipt now that a tenant is known; if it fails the row
    // stays matched_tenant (tenant is stored) for a manual Record. Mirrors
    // assignTenantToCollection's call to attemptAutoReceipt in mpesaCollections.js.
    if (collection.matchingStatus === "matched_tenant") {
      const configCompany = await findCompanyByInstitution(collection.institutionCode);
      const config = configCompany ? findConfig(configCompany, collection.institutionCode) : null;
      await attemptAutoReceiptForCoop({ stored: { ...collection.toObject(), tenant }, config });
    }

    const updated = await populateQuery(CoopCollection.findById(collection._id)).lean();
    return res.json({ success: true, data: toClientRow(updated) });
  } catch (err) {
    next(err);
  }
};

export const ignoreCoopCollection = async (req, res, next) => {
  try {
    const { id } = req.params;
    const businessId = normalizeText(req.userCompany || resolveBusinessId(req) || "");
    const collection = await CoopCollection.findOne({ _id: id, business: businessId });
    if (!collection) return next(createError(404, "Collection not found"));
    if (collection.matchingStatus === "captured") {
      return next(createError(400, "Cannot ignore a captured collection"));
    }
    collection.matchingStatus = "ignored";
    await collection.save();
    await logCollectionAction({ req, business: businessId, channel: "Co-op", action: "ignore", row: collection, reference: collection.transactionReferenceCode, actor: await resolveCollectionActor(req) });
    return res.json({ success: true, data: toClientRow(collection) });
  } catch (err) {
    next(err);
  }
};

export const unignoreCoopCollection = async (req, res, next) => {
  try {
    const { id } = req.params;
    const businessId = normalizeText(req.userCompany || resolveBusinessId(req) || "");
    const collection = await CoopCollection.findOne({ _id: id, business: businessId });
    if (!collection) return next(createError(404, "Collection not found"));

    const tenant = collection.tenant
      ? await Tenant.findById(collection.tenant).select("_id").lean()
      : null;

    collection.matchingStatus = tenant ? "matched_tenant" : "unmatched";
    await collection.save();
    await logCollectionAction({ req, business: businessId, channel: "Co-op", action: "restore", row: collection, reference: collection.transactionReferenceCode, actor: await resolveCollectionActor(req) });
    return res.json({ success: true, data: toClientRow(collection) });
  } catch (err) {
    next(err);
  }
};

export const deleteCoopCollection = async (req, res, next) => {
  try {
    const { id } = req.params;
    const businessId = normalizeText(req.userCompany || resolveBusinessId(req) || "");
    const collection = await CoopCollection.findOne({ _id: id, business: businessId });
    if (!collection) return next(createError(404, "Collection not found"));
    if (collection.matchingStatus === "captured") {
      return next(createError(400, "Cannot delete a captured collection"));
    }
    await collection.deleteOne();
    return res.json({ success: true, message: "Collection deleted" });
  } catch (err) {
    next(err);
  }
};
