import axios from "axios";
import crypto from "crypto";
import mongoose from "mongoose";
import ChartOfAccount from "../../models/ChartOfAccount.js";
import Company from "../../models/Company.js";
import EquityPaymentLink from "../../models/EquityPaymentLink.js";
import RentPayment from "../../models/RentPayment.js";
import Tenant from "../../models/Tenant.js";
import { createAutoReceipt } from "./rentPayment.js";
import { createError } from "../../utils/error.js";
import { parsePagination } from "../../utils/pagination.js";
import { round2 } from "../../utils/math.js";
import { redactSecrets } from "../../utils/redactSecrets.js";
import { sendPushToUsers, resolveUsersWithModuleAccess } from "../../utils/pushNotify.js";
import { getRawEquityB2BConfigs } from "../../utils/companyModules.js";
import { tenantScopeMatch } from "../../utils/propertyScope.js";

// Equity's Jenga API has no pay-anytime-to-a-fixed-till product (unlike Co-op/KCB) — the only
// documented inbound-notification path is: call Jenga's create-payment-link API (Jenga then
// delivers the link to the customer by SMS/email itself), and Jenga calls back our per-config
// IPN URL once it's paid. Everything below is built from developer.jengahq.io's own "Payment
// Link as API", "Instant Payment Notifications", "Authentication" and "Generate Signature"
// guides — nothing here is guessed.
//
// Sandbox base — flip EQUITY_JENGA_ENV=live for production; defaults to sandbox so an
// unconfigured env never accidentally talks to the live bank.
const JENGA_BASE = String(process.env.EQUITY_JENGA_ENV || "").toLowerCase() === "live"
  ? "https://api.finserve.africa"
  : "https://uat.finserve.africa";

const isValidObjectId = (v) => mongoose.Types.ObjectId.isValid(String(v || ""));
const normalizeText   = (v) => String(v || "").trim();
const escapeRegExp    = (v) => String(v || "").replace(/[|\\{}()\[\]^$+*?.]/g, "\\$&");

const getBusinessId = (req) => normalizeText(req.userCompany || req.user?.company?._id || req.user?.company || "");

const findConfig = (company, configId) =>
  getRawEquityB2BConfigs(company?.paymentIntegration || {}).find(
    (c) => String(c._id || "") === String(configId || "")
  ) || null;

// POST .../authentication/api/v3/authenticate/merchant — fetched fresh per call (no caching):
// link creation isn't a hot path, and a stale cached token would just mean an extra round trip
// retried on 401, not a bug — simpler to always fetch fresh.
const getEquityAccessToken = async (config) => {
  const { data } = await axios.post(
    `${JENGA_BASE}/authentication/api/v3/authenticate/merchant`,
    { merchantCode: config.merchantCode, consumerSecret: config.consumerSecret },
    { headers: { "Content-Type": "application/json", "Api-Key": config.apiKey }, timeout: 15000 }
  );
  const accessToken = normalizeText(data?.accessToken);
  if (!accessToken) throw new Error("Equity/Jenga did not return an access token");
  return accessToken;
};

// Jenga's "Generate Signature" guide: concatenate the request fields in the order each API
// defines (no separators), sign with RSA-SHA256/PKCS#1 v1.5 using the merchant's private key,
// then Base64-encode. For Payment Link creation the order is documented as:
// paymentLink.expiryDate + paymentLink.amount + paymentLink.currency + paymentLink.amountOption
// + paymentLink.externalRef
const signJengaRequest = (stringToSign, privateKeyPem) =>
  crypto.createSign("RSA-SHA256").update(stringToSign).sign(privateKeyPem, "base64");

// ─── Merchant-triggered: generate and send a Payment Link ───────────────────
export const createEquityPaymentLink = async (req, res, next) => {
  try {
    const businessId = getBusinessId(req);
    if (!isValidObjectId(businessId)) return next(createError(400, "Valid business id is required"));

    const { tenantId, configId, amount, description, expiryDate, notifications } = req.body || {};
    if (!isValidObjectId(tenantId)) return next(createError(400, "A valid tenant is required"));
    const amountNum = round2(Number(amount || 0));
    if (amountNum <= 0) return next(createError(400, "Amount must be greater than zero"));

    const company = await Company.findById(businessId).lean();
    if (!company) return next(createError(404, "Company not found"));

    const config = findConfig(company, configId) || getRawEquityB2BConfigs(company.paymentIntegration || {})[0];
    if (!config) return next(createError(422, "No Equity Bank configuration has been set up yet"));
    if (!config.enabled) return next(createError(422, "This Equity Bank configuration is disabled"));
    if (!config.merchantCode || !config.apiKey || !config.consumerSecret || !config.privateKeyPem) {
      return next(createError(422, "Equity Bank configuration is incomplete — merchant code, API key, consumer secret and private key are all required"));
    }

    const tenant = await Tenant.findOne({ _id: tenantId, business: businessId })
      .select("name tenantCode phone email unit business")
      .lean();
    if (!tenant) return next(createError(404, "Tenant not found"));

    const externalRef = `EQ-${Date.now()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
    const linkNotifications = Array.isArray(notifications) && notifications.length
      ? notifications.filter((n) => ["SMS", "EMAIL"].includes(String(n).toUpperCase())).map((n) => String(n).toUpperCase())
      : ["SMS"];
    const expiry = expiryDate ? new Date(expiryDate) : new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const expiryDateStr = expiry.toISOString().slice(0, 10);
    const currency = "KES";

    const signingString = `${expiryDateStr}${amountNum}${currency}OPEN${externalRef}`;
    const signature = signJengaRequest(signingString, config.privateKeyPem);
    const accessToken = await getEquityAccessToken(config);

    const [firstName, ...rest] = normalizeText(tenant.name).split(" ");
    const payload = {
      customers: [{
        firstName: firstName || tenant.name || "Tenant",
        lastName: rest.join(" ") || tenant.tenantCode || "",
        email: normalizeText(tenant.email),
        phoneNumber: normalizeText(tenant.phone).replace(/^0/, "254").replace(/^\+/, ""),
        countryCode: "KE",
        postalOrZipCode: "00100",
        customerExternalRef: externalRef,
      }],
      paymentLink: {
        expiryDate: expiryDateStr,
        saleDate: new Date().toISOString().slice(0, 10),
        paymentLinkType: "SINGLE",
        saleType: "SERVICE",
        name: `Rent payment – ${tenant.tenantCode || tenant.name}`,
        description: normalizeText(description) || `Rent payment for ${tenant.name}`,
        externalRef,
        amountOption: "OPEN",
        amount: amountNum,
        currency,
      },
      notifications: linkNotifications,
    };

    let jengaResponse;
    try {
      const { data } = await axios.post(
        `${JENGA_BASE}/api-checkout/api/v1/create/payment-link`,
        payload,
        {
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`,
            Signature: signature,
          },
          timeout: 20000,
        }
      );
      jengaResponse = data;
      if (data?.status !== true) {
        return next(createError(502, data?.message || "Equity/Jenga rejected the payment link request"));
      }
    } catch (err) {
      const msg = err?.response?.data?.message || err.message || "Failed to reach Equity/Jenga";
      return next(createError(502, `Equity Bank payment link failed: ${msg}`));
    }

    const stored = await EquityPaymentLink.create({
      business:        businessId,
      equityConfigId:  config._id || null,
      tenant:          tenant._id,
      createdBy:       req.user?.id || req.user?._id || null,
      externalRef,
      paymentLinkRef:  normalizeText(jengaResponse?.data?.paymentLinkRef),
      amount:          amountNum,
      currency,
      description:     payload.paymentLink.description,
      notifications:   linkNotifications,
      payerName:       tenant.name,
      payerPhone:       normalizeText(tenant.phone),
      payerEmail:       normalizeText(tenant.email),
      expiryDate:       expiry,
      status:           "sent",
      rawCreateResponse: redactSecrets(jengaResponse),
    });

    return res.json({ success: true, data: { ...stored.toObject(), rawCreateResponse: undefined } });
  } catch (err) {
    next(err);
  }
};

// ─── Equity/Jenga calls this once the link is paid or fails ──────────────────
//
// SECURITY: Equity's IPN auth is HTTP Basic Auth using credentials WE choose and register with
// Jenga HQ (Settings > IPN > New IPN) for this specific config — not a signature scheme, so
// there's no ambiguity to flag here the way there was for KCB. :configId in the URL tells us
// which company/config's credentials to check the Authorization header against.
export const handleEquityIpn = async (req, res, next) => {
  try {
    const { configId } = req.params;
    if (!isValidObjectId(configId)) return res.status(404).json({ status: false, message: "Unknown config" });

    const company = await Company.findOne({ "paymentIntegration.equityB2BConfigs._id": configId }).lean();
    if (!company) return res.status(404).json({ status: false, message: "Unknown config" });

    const config = findConfig(company, configId);
    if (!config?.enabled) return res.status(403).json({ status: false, message: "Integration not active" });

    const authHeader = normalizeText(req.headers.authorization);
    const expected = "Basic " + Buffer.from(`${config.ipnUsername}:${config.ipnPassword}`).toString("base64");
    if (!config.ipnUsername || !config.ipnPassword || authHeader !== expected) {
      console.warn("[Equity-IPN] Basic Auth mismatch for config=%s", configId);
      return res.status(401).json({ status: false, message: "Unauthorized" });
    }

    const body = req.body || {};
    const externalRef = normalizeText(body?.customer?.reference || body?.transaction?.reference);
    if (!externalRef) return res.json({ status: true, message: "Ignored — no reference" });

    const link = await EquityPaymentLink.findOne({ business: company._id, externalRef });
    if (!link) {
      console.warn("[Equity-IPN] Unknown externalRef=%s", externalRef);
      return res.json({ status: true, message: "Ignored — unknown reference" });
    }

    if (link.status === "paid") {
      return res.json({ status: true, message: "Already processed" });
    }

    const txStatus = normalizeText(body?.transaction?.status).toUpperCase();
    link.rawIpnPayload = redactSecrets(body);

    if (txStatus !== "SUCCESS") {
      link.status = "failed";
      link.failureReason = txStatus || "Payment not successful";
      await link.save();
      return res.json({ status: true, message: "Recorded failure" });
    }

    link.status = "paid";
    link.paidAt = new Date();
    await link.save();

    await attemptAutoReceiptForEquity({ link, config, business: company._id });
    return res.json({ status: true, message: "Payment recorded" });
  } catch (err) {
    console.error("Equity IPN error:", err);
    return res.status(500).json({ status: false, message: "Internal error" });
  }
};

// Mirrors attemptAutoReceiptForKcb — same shared createAutoReceipt call (idempotent via
// claimPaymentReference inside it), same skip-reason bookkeeping. Tenant is already known
// (chosen at link-creation time), so there's no matching step like the Collection flows.
const attemptAutoReceiptForEquity = async ({ link, config, business }) => {
  try {
    const tenant = await Tenant.findOne({ _id: link.tenant, business })
      .select("name unit")
      .lean();
    const unitId = tenant?.unit;
    if (!unitId) {
      console.warn("[Equity-AutoReceipt] No unit on tenant=%s link=%s — skipping", link.tenant, link._id);
      await EquityPaymentLink.findByIdAndUpdate(link._id, {
        $set: { "metadata.autoReceiptSkipReason": "Tenant has no unit assigned" },
      });
      return;
    }

    const configAccountId = config?.defaultCashbookAccountId;
    if (!configAccountId) {
      console.warn("[Equity-AutoReceipt] No cashbook account on config — skipping link=%s", link._id);
      await EquityPaymentLink.findByIdAndUpdate(link._id, {
        $set: { "metadata.autoReceiptSkipReason": "Equity config has no default cashbook account" },
      });
      return;
    }

    let cashbookAccountId   = configAccountId;
    let cashbookAccountName = config?.defaultCashbookAccountName || "Equity Bank";
    if (isValidObjectId(String(cashbookAccountId))) {
      const acct = await ChartOfAccount.findOne(
        { _id: cashbookAccountId, business: String(business) },
        { name: 1 }
      ).lean();
      if (acct?.name) cashbookAccountName = acct.name;
    }

    const receipt = await createAutoReceipt({
      businessId: String(business),
      tenantId: String(link.tenant),
      unitId: String(unitId),
      amount: link.amount,
      referenceNumber: link.externalRef,
      paymentDate: link.paidAt || new Date(),
      cashbookAccountId,
      cashbookAccountName,
      configName: config?.name || "Equity Bank",
      paymentMethod: "bank_transfer",
      source: "equity_link",
      description: `Equity Bank Auto – ${link.externalRef}${link.payerName ? ` – ${link.payerName}` : ""}`,
    });
    await EquityPaymentLink.findByIdAndUpdate(link._id, {
      $set: { matchedReceipt: receipt._id, "metadata.autoReceiptSkipReason": "" },
    });

    resolveUsersWithModuleAccess(business, "propertyMgmt")
      .then((userIds) => sendPushToUsers(userIds, {
        title: "Rent payment received",
        body: `KES ${round2(link.amount).toLocaleString()} from ${link.payerName || "a tenant"} via Equity Bank`,
        data: { type: "rent_payment_received", tenantId: String(link.tenant) },
      }))
      .catch(() => {});
  } catch (err) {
    if (err.isDuplicate) {
      await EquityPaymentLink.findByIdAndUpdate(link._id, {
        $set: { matchedReceipt: err.existingId, "metadata.autoReceiptSkipReason": "" },
      });
      console.warn("[Equity-AutoReceipt] Duplicate ref=%s linked to existing=%s", link.externalRef, err.existingId);
    } else {
      await EquityPaymentLink.findByIdAndUpdate(link._id, {
        $set: { "metadata.autoReceiptSkipReason": err.message || "Auto-receipt failed" },
      });
      console.error("[Equity-AutoReceipt] Failed ref=%s tenant=%s: %s", link.externalRef, link.tenant, err.message);
    }
  }
};

// ─── Management (authenticated) ──────────────────────────────────────────────

export const listEquityPaymentLinks = async (req, res, next) => {
  try {
    const businessId = getBusinessId(req);
    if (!isValidObjectId(businessId)) return next(createError(400, "Valid business id is required"));

    const { page, limit, skip } = parsePagination(req, { defaultLimit: 50, maxLimit: 200 });

    const filters = { business: businessId };
    const status = normalizeText(req.query.status);
    const search = normalizeText(req.query.search);
    if (status) filters.status = status;
    if (search) {
      const re = new RegExp(escapeRegExp(search), "i");
      filters.$or = [{ externalRef: re }, { payerName: re }, { payerPhone: re }];
    }

    // Property-level access: a limited user sees only links of tenants on their properties.
    const tenantScope = await tenantScopeMatch(req);
    Object.assign(filters, tenantScope);

    const [total, summaryRows, rows] = await Promise.all([
      EquityPaymentLink.countDocuments(filters),
      EquityPaymentLink.aggregate([
        { $match: { business: new mongoose.Types.ObjectId(businessId), ...tenantScope } },
        { $group: { _id: "$status", count: { $sum: 1 }, totalAmount: { $sum: "$amount" } } },
      ]),
      EquityPaymentLink.find(filters)
        .select("-rawIpnPayload -rawCreateResponse") // bank payloads stay server-side; the page doesn't use them
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .populate({
          path: "tenant",
          select: "name tenantCode phone unit",
          populate: { path: "unit", select: "unitNumber property", populate: { path: "property", select: "propertyName" } },
        })
        .populate({ path: "matchedReceipt", select: "receiptNumber referenceNumber amount paymentDate isConfirmed postingStatus tenant" })
        .lean(),
    ]);

    const summary = { pending: 0, sent: 0, paid: 0, failed: 0, expired: 0, cancelled: 0, totalAmount: 0 };
    for (const row of summaryRows) {
      const key = row._id;
      if (key in summary) summary[key] = row.count;
      if (key === "paid") summary.totalAmount += row.totalAmount || 0;
    }

    return res.json({ success: true, data: rows, summary, total, page, limit, pages: Math.ceil(total / limit) });
  } catch (err) {
    next(err);
  }
};

export const cancelEquityPaymentLink = async (req, res, next) => {
  try {
    const { id } = req.params;
    const businessId = getBusinessId(req);
    if (!isValidObjectId(id)) return next(createError(400, "Invalid payment link id"));

    const link = await EquityPaymentLink.findOne({ _id: id, business: businessId });
    if (!link) return next(createError(404, "Payment link not found"));
    if (link.status === "paid") return next(createError(400, "Cannot cancel a paid payment link"));

    link.status = "cancelled";
    await link.save();
    return res.json({ success: true, data: link });
  } catch (err) {
    next(err);
  }
};

export const deleteEquityPaymentLink = async (req, res, next) => {
  try {
    const { id } = req.params;
    const businessId = getBusinessId(req);
    if (!isValidObjectId(id)) return next(createError(400, "Invalid payment link id"));

    const link = await EquityPaymentLink.findOne({ _id: id, business: businessId });
    if (!link) return next(createError(404, "Payment link not found"));
    if (link.status === "paid") return next(createError(400, "Cannot delete a paid payment link"));

    await link.deleteOne();
    return res.json({ success: true, message: "Payment link deleted" });
  } catch (err) {
    next(err);
  }
};
