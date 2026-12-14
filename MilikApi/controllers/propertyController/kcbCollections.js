import mongoose from "mongoose";
import ChartOfAccount from "../../models/ChartOfAccount.js";
import Company from "../../models/Company.js";
import KcbCollection from "../../models/KcbCollection.js";
import RentPayment from "../../models/RentPayment.js";
import Tenant from "../../models/Tenant.js";
import { createAutoReceipt } from "./rentPayment.js";
import { createError } from "../../utils/error.js";
import { parsePagination } from "../../utils/pagination.js";
import { round2 } from "../../utils/math.js";
import { redactSecrets } from "../../utils/redactSecrets.js";
import { sendPushToUsers, resolveUsersWithModuleAccess } from "../../utils/pushNotify.js";
import { getRawKcbB2BConfigs } from "../../utils/companyModules.js";
import { tenantScopeMatch } from "../../utils/propertyScope.js";
import { resolveBusinessId } from "../../utils/requestContext.js";
import { resolveCollectionActor, manualAssignmentStamp, logCollectionAction } from "../../services/collectionAudit.js";

const isValidObjectId = (v)  => mongoose.Types.ObjectId.isValid(String(v || ""));
const normalizeText  = (v)   => String(v  || "").trim();
const normalizeUpper = (v)   => normalizeText(v).toUpperCase();
const safeLower      = (v)   => normalizeText(v).toLowerCase();
const escapeRegExp   = (v)   => String(v || "").replace(/[|\\{}()\[\]^$+*?.]/g, "\\$&");

// Split "1177572#TNT0001" → "TNT0001"; if no "#" return the full value. KCB's public IPN docs
// don't confirm whether customerReference is ever a composite string like Co-op's, so this stays
// a safe no-op when there's no "#" — same helper shape as coopB2BCollections.js for consistency.
const parseTenantCode = (ref = "") => {
  const s = normalizeUpper(ref);
  const idx = s.indexOf("#");
  return idx !== -1 ? s.slice(idx + 1).trim() : s;
};

const buildResponse = (transactionID, statusCode, statusMessage) => ({
  transactionID: normalizeText(transactionID),
  statusCode,
  statusMessage,
});

const findConfig = (company, tillNumber) =>
  getRawKcbB2BConfigs(company?.paymentIntegration || {}).find(
    (c) => safeLower(c.tillNumber) === safeLower(tillNumber)
  ) || null;

const findCompanyByTill = (tillNumber) =>
  Company.findOne({
    "paymentIntegration.kcbB2BConfigs.tillNumber": tillNumber,
  }).lean();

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

// Mirrors attemptAutoReceipt in mpesaCollections.js / attemptAutoReceiptForCoop exactly — same
// guard order, same shared createAutoReceipt call (idempotent via claimPaymentReference inside
// it), same skip-reason bookkeeping — just reading/writing KcbCollection + a KCB config.
const attemptAutoReceiptForKcb = async ({ stored, config }) => {
  const tenant = stored?.tenant;
  if (!tenant?._id) return;
  if (stored.matchingStatus === "captured" || stored.matchingStatus === "ignored") return;

  const unitId = tenant?.unit?._id || tenant?.unit;
  if (!unitId) {
    console.warn("[KCB-AutoReceipt] No unit on tenant=%s collection=%s — skipping", tenant._id, stored._id);
    await KcbCollection.findByIdAndUpdate(stored._id, {
      $set: { "metadata.autoReceiptSkipReason": "Tenant has no unit assigned" },
    });
    return;
  }

  const configAccountId = config?.defaultCashbookAccountId;
  if (!configAccountId) {
    console.warn("[KCB-AutoReceipt] No cashbook account on config — skipping collection=%s", stored._id);
    await KcbCollection.findByIdAndUpdate(stored._id, {
      $set: { "metadata.autoReceiptSkipReason": "KCB config has no default cashbook account" },
    });
    return;
  }

  try {
    // Resolve cashbook name live from ChartOfAccount (avoids stale config cache)
    let cashbookAccountId   = configAccountId;
    let cashbookAccountName = config?.defaultCashbookAccountName || "KCB Bank";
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
      referenceNumber: stored.transactionReference,
      paymentDate: stored.transactionDate instanceof Date ? stored.transactionDate : new Date(),
      cashbookAccountId,
      cashbookAccountName,
      configName: config?.name || "KCB Bank",
      paymentMethod: "bank_transfer",
      source: "kcb_ipn",
      description: `KCB Bank Auto – ${stored.transactionReference}${stored.payerName ? ` – ${stored.payerName}` : ""}`,
    });
    await KcbCollection.findByIdAndUpdate(stored._id, {
      $set: { matchingStatus: "captured", matchedReceipt: receipt._id, "metadata.autoReceiptSkipReason": "" },
    });

    resolveUsersWithModuleAccess(stored.business, "propertyMgmt")
      .then((userIds) => sendPushToUsers(userIds, {
        title: "Rent payment received",
        body: `KES ${round2(stored.amount).toLocaleString()} from ${tenant.name || "a tenant"} via KCB Bank`,
        data: { type: "rent_payment_received", tenantId: String(tenant._id) },
      }))
      .catch(() => {});
  } catch (err) {
    if (err.isDuplicate) {
      await KcbCollection.findByIdAndUpdate(stored._id, {
        $set: { matchingStatus: "captured", matchedReceipt: err.existingId, "metadata.autoReceiptSkipReason": "" },
      });
      console.warn("[KCB-AutoReceipt] Duplicate ref=%s linked to existing=%s", stored.transactionReference, err.existingId);
    } else {
      await KcbCollection.findByIdAndUpdate(stored._id, {
        $set: { "metadata.autoReceiptSkipReason": err.message || "Auto-receipt failed" },
      });
      console.error("[KCB-AutoReceipt] Failed ref=%s tenant=%s: %s", stored.transactionReference, tenant._id, err.message);
    }
  }
};

// ─── Public callback (KCB Buni calls this) ───────────────────────────────────
//
// KCB's IPN is a single post-credit notification — unlike Co-op/M-Pesa's validate-then-confirm
// pair, there is no separate pre-payment validation step documented for it, so this is the only
// inbound endpoint.
//
// SECURITY NOTE: KCB sends a `Signature` header on this callback, but neither the signing
// algorithm nor where to obtain KCB's verification key is published in their public developer
// docs (confirmed unanswered in community threads as of this writing). Until that's obtained
// directly from KCB, this endpoint relies on the kcbIPWhitelist route middleware (KCB_IPS env
// var) as the real defense, exactly like Co-op Bank's callback. Do not remove the IP whitelist
// without adding real signature verification in its place.
export const handleKcbIpn = async (req, res, next) => {
  const body = req.body || {};

  try {
    const tillNumber = normalizeText(body.tillNumber);
    const transactionReference = normalizeText(body.transactionReference);

    if (!tillNumber || !transactionReference) {
      return res.json(buildResponse(transactionReference, 1, "tillNumber and transactionReference are required"));
    }

    const company = await findCompanyByTill(tillNumber);
    if (!company) {
      console.warn("[KCB-IPN] Unknown tillNumber=%s", tillNumber);
      return res.json(buildResponse(transactionReference, 1, "Till not recognised"));
    }

    const config = findConfig(company, tillNumber);
    if (!config?.enabled) {
      return res.json(buildResponse(transactionReference, 1, "Integration not active"));
    }

    // Dedup — KCB may retry on a non-200 or timeout; return success so they stop retrying.
    const existing = await KcbCollection.findOne({
      business: company._id,
      transactionReference,
    }).lean();

    if (existing) {
      return res.json(buildResponse(transactionReference, 0, "Notification already received"));
    }

    const amount = round2(body.transactionAmount || 0);
    const customerReference = normalizeText(body.customerReference);
    const tenantCode = parseTenantCode(customerReference);
    const tenant = await findTenantByCode(company._id, tenantCode);
    const matchingStatus = tenant ? "matched_tenant" : "unmatched";
    const transactionDate = body.timestamp ? new Date(body.timestamp) : new Date();

    const stored = await KcbCollection.create({
      business:                company._id,
      kcbConfigId:              config._id || null,
      tillNumber,
      organizationShortCode:   normalizeText(body.organizationShortCode),
      transactionReference,
      requestId:               normalizeText(body.requestId),
      channelCode:             normalizeText(body.channelCode),
      customerReference,
      tenantCode,
      amount,
      currency:                normalizeText(body.currency) || "KES",
      transactionDate,
      payerName:               normalizeText(body.customerName),
      payerMobileNumber:       normalizeText(body.customerMobileNumber),
      narration:               normalizeText(body.narration),
      creditAccountIdentifier: normalizeText(body.creditAccountIdentifier),
      matchingStatus,
      tenant:                  tenant?._id || null,
      rawPayload:              redactSecrets(body),
    });

    // Auto-post straight to a Receipt when the tenant was identified — mirrors Co-op/M-Pesa's
    // confirmation handling. Never throws; a skip reason is recorded on the row for a manual
    // Record if it can't post.
    if (tenant?._id) {
      await attemptAutoReceiptForKcb({ stored: { ...stored.toObject(), tenant }, config });
    }

    return res.json(buildResponse(transactionReference, 0, "Notification received"));
  } catch (err) {
    console.error("KCB IPN error:", err);
    return res.json(buildResponse(normalizeText(req.body?.transactionReference), 1, "Internal error"));
  }
};

// What the browser gets: any credential-looking field in the bank's payload masked.
const toClientRow = (row) => {
  if (!row) return row;
  const plain = typeof row.toObject === "function" ? row.toObject() : row;
  return { ...plain, rawPayload: redactSecrets(plain.rawPayload) };
};

// ─── Management (authenticated) ──────────────────────────────────────────────

export const listKcbCollections = async (req, res, next) => {
  try {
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
        { transactionReference: re },
        { customerReference:    re },
        { tenantCode:           re },
        { payerName:            re },
      ];
    }

    // Property-level access: a limited user sees only payments matched to tenants on their properties.
    const tenantScope = await tenantScopeMatch(req);
    Object.assign(filters, tenantScope);

    const [total, summaryRows, rows] = await Promise.all([
      KcbCollection.countDocuments(filters),
      KcbCollection.aggregate([
        { $match: { business: new mongoose.Types.ObjectId(businessId), ...tenantScope } },
        { $group: { _id: "$matchingStatus", count: { $sum: 1 }, totalAmount: { $sum: "$amount" } } },
      ]),
      populateQuery(
        KcbCollection.find(filters).sort({ transactionDate: -1, createdAt: -1 }).skip(skip).limit(limit)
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

export const assignTenantToKcbCollection = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { tenantId } = req.body || {};
    if (!isValidObjectId(id)) return next(createError(400, "Invalid collection id"));

    const businessId = normalizeText(req.userCompany || resolveBusinessId(req) || "");
    const collection = await KcbCollection.findOne({ _id: id, business: businessId });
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
    await logCollectionAction({ req, business: businessId, channel: "KCB", action: tenant ? "assign" : "unassign", row: collection, reference: collection.transactionReference, tenant, actor });

    if (collection.matchingStatus === "matched_tenant") {
      const configCompany = await findCompanyByTill(collection.tillNumber);
      const config = configCompany ? findConfig(configCompany, collection.tillNumber) : null;
      await attemptAutoReceiptForKcb({ stored: { ...collection.toObject(), tenant }, config });
    }

    const updated = await populateQuery(KcbCollection.findById(collection._id)).lean();
    return res.json({ success: true, data: toClientRow(updated) });
  } catch (err) {
    next(err);
  }
};

export const ignoreKcbCollection = async (req, res, next) => {
  try {
    const { id } = req.params;
    const businessId = normalizeText(req.userCompany || resolveBusinessId(req) || "");
    const collection = await KcbCollection.findOne({ _id: id, business: businessId });
    if (!collection) return next(createError(404, "Collection not found"));
    if (collection.matchingStatus === "captured") {
      return next(createError(400, "Cannot ignore a captured collection"));
    }
    collection.matchingStatus = "ignored";
    await collection.save();
    await logCollectionAction({ req, business: businessId, channel: "KCB", action: "ignore", row: collection, reference: collection.transactionReference, actor: await resolveCollectionActor(req) });
    return res.json({ success: true, data: toClientRow(collection) });
  } catch (err) {
    next(err);
  }
};

export const unignoreKcbCollection = async (req, res, next) => {
  try {
    const { id } = req.params;
    const businessId = normalizeText(req.userCompany || resolveBusinessId(req) || "");
    const collection = await KcbCollection.findOne({ _id: id, business: businessId });
    if (!collection) return next(createError(404, "Collection not found"));

    const tenant = collection.tenant
      ? await Tenant.findById(collection.tenant).select("_id").lean()
      : null;

    collection.matchingStatus = tenant ? "matched_tenant" : "unmatched";
    await collection.save();
    await logCollectionAction({ req, business: businessId, channel: "KCB", action: "restore", row: collection, reference: collection.transactionReference, actor: await resolveCollectionActor(req) });
    return res.json({ success: true, data: toClientRow(collection) });
  } catch (err) {
    next(err);
  }
};

export const deleteKcbCollection = async (req, res, next) => {
  try {
    const { id } = req.params;
    const businessId = normalizeText(req.userCompany || resolveBusinessId(req) || "");
    const collection = await KcbCollection.findOne({ _id: id, business: businessId });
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
