import mongoose from "mongoose";
import Company from "../../../models/Company.js";
import POSSession from "../models/POSSession.js";
import POSMpesaRequest from "../models/POSMpesaRequest.js";
import InvPOSSettings from "../models/InvPOSSettings.js";
import { createError } from "../../../utils/error.js";
import { round2 } from "../../../utils/math.js";
import { resolveActiveBusinessId, currentUserId } from "../services/inventoryScope.js";
import { assertBranch } from "../services/posBranches.js";
import { readCashier } from "../services/posPins.js";
import { builtInAdminLabel } from "../services/posActor.js";
import {
  toMsisdn, localPhone, resolveStkConfig, hasStkCredentials, sendStkPush, queryStkPush,
  readStkCallbackMeta, stkFailureMessage, callbackBase,
} from "../../../services/mpesaStk.js";

// M-Pesa prompt at the till. The cashier sends the prompt, the screen polls GET /:id until the money has
// landed (callback, or our own status query when the callback is late), then makes the sale with
// { method: "mpesa", stkRequest: id } — posSalesController takes the amount and code from the request.

const MAX_AMOUNT = 250000;         // M-Pesa's per-transaction ceiling
const ONE_AT_A_TIME_MS = 90 * 1000; // a second prompt on the same till within this waits for the first
const QUERY_AFTER_MS = 20 * 1000;   // ask Safaricom ourselves once the callback is this late…
const QUERY_EVERY_MS = 10 * 1000;   // …and not more often than this
const UNCLAIMED_DAYS = 3;

const view = (r) => ({
  _id: r._id,
  status: r.status,
  phone: r.phone,
  amount: r.amount,
  paidAmount: r.paidAmount,
  receiptNumber: r.receiptNumber,
  paidAt: r.paidAt,
  createdAt: r.createdAt,
  requestedByName: r.requestedByName,
  message:
    r.status === "pending" ? "Waiting for the customer to enter their M-Pesa PIN."
    : r.status === "paid" ? `Received KES ${round2(r.paidAmount).toLocaleString("en-KE")}${r.receiptNumber ? ` · ${r.receiptNumber}` : ""}.`
    : r.status === "used" ? "Already used on a sale."
    : stkFailureMessage(r.resultCode, r.resultDesc),
});

export const requestMpesaPrompt = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const { session, phone } = req.body || {};
    const amount = Number(req.body?.amount);
    if (!session || !mongoose.Types.ObjectId.isValid(String(session))) throw createError(400, "Valid session is required");
    const msisdn = toMsisdn(phone);
    if (!msisdn) throw createError(400, "Enter the customer's M-Pesa number, e.g. 0712345678");
    if (!Number.isInteger(amount) || amount < 1) throw createError(400, "M-Pesa takes whole shillings — enter an amount of at least KES 1 without cents");
    if (amount > MAX_AMOUNT) throw createError(400, `M-Pesa allows at most KES ${MAX_AMOUNT.toLocaleString("en-KE")} per payment`);

    const [openSession, settings, company, recent] = await Promise.all([
      POSSession.findOne({ _id: session, business, status: "open" }).select("location").lean(),
      InvPOSSettings.findOne({ business }).select("mpesaPromptEnabled mpesaPromptShortCode").lean(),
      Company.findById(business).select("paymentIntegration").lean(),
      POSMpesaRequest.findOne({ business, session, status: "pending", createdAt: { $gte: new Date(Date.now() - ONE_AT_A_TIME_MS) } })
        .sort({ createdAt: -1 }).lean(),
    ]);
    if (!openSession) throw createError(400, "This till session is not open");
    await assertBranch(req, business, openSession.location);
    if (!settings?.mpesaPromptEnabled) throw createError(400, "M-Pesa prompts are switched off. Turn them on in POS Settings.");
    if (recent) {
      return res.status(409).json({ success: false, message: "A prompt was just sent from this till — wait for the customer to answer it first.", data: view(recent) });
    }
    const { config } = resolveStkConfig(company, settings.mpesaPromptShortCode);
    if (!config) throw createError(400, "The M-Pesa account chosen in POS Settings was not found in Setup → M-Pesa");
    if (!hasStkCredentials(config)) {
      throw createError(400, `M-Pesa account ${config.shortCode} is missing its consumer key, secret, passkey${config.kind === "buygoods" ? " or till number" : ""} (Setup → M-Pesa)`);
    }
    const base = callbackBase();
    if (!base) throw createError(500, "MPESA_CALLBACK_BASE_URL is not set on the server");

    const pinCashier = await readCashier(req);
    const sent = await sendStkPush(config, {
      msisdn,
      amount,
      accountRef: "POS",
      description: "Shop payment",
      // "/pay/" not "/mpesa/": Safaricom refuses callback URLs containing the word M-Pesa
      callbackUrl: `${base}/api/pos/pay/stk-callback/${business}`,
    });
    const doc = await POSMpesaRequest.create({
      business,
      location: openSession.location,
      session,
      phone: localPhone(msisdn),
      amount,
      shortCode: String(config.shortCode),
      kind: config.kind === "buygoods" ? "buygoods" : "paybill",
      tillNumber: config.kind === "buygoods" ? String(config.tillNumber || "") : "",
      checkoutRequestId: sent.CheckoutRequestID,
      merchantRequestId: sent.MerchantRequestID || "",
      requestedBy: pinCashier?.userId || currentUserId(req) || null,
      requestedByName: pinCashier?.name || builtInAdminLabel(req, pinCashier) || "",
    });
    res.status(201).json({ success: true, data: view(doc.toObject()), message: `Prompt sent to ${localPhone(msisdn)}. Ask the customer to enter their M-Pesa PIN.` });
  } catch (err) {
    next(err);
  }
};

// Poll target. A late callback is covered by asking Safaricom directly (STK query).
export const getMpesaPrompt = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    if (!mongoose.Types.ObjectId.isValid(String(req.params.id))) throw createError(400, "Invalid request");
    let doc = await POSMpesaRequest.findOne({ _id: req.params.id, business }).lean();
    if (!doc) throw createError(404, "M-Pesa request not found");

    const age = Date.now() - new Date(doc.createdAt).getTime();
    const lastAsked = doc.lastQueryAt ? Date.now() - new Date(doc.lastQueryAt).getTime() : Infinity;
    if (doc.status === "pending" && age > QUERY_AFTER_MS && lastAsked > QUERY_EVERY_MS) {
      // claim the query slot first so two polling screens don't both call Safaricom
      const claimed = await POSMpesaRequest.findOneAndUpdate(
        { _id: doc._id, status: "pending", $or: [{ lastQueryAt: null }, { lastQueryAt: { $lt: new Date(Date.now() - QUERY_EVERY_MS) } }] },
        { $set: { lastQueryAt: new Date() } },
        { new: true }
      ).lean();
      if (claimed) {
        const company = await Company.findById(business).select("paymentIntegration").lean();
        const { config } = resolveStkConfig(company, doc.shortCode);
        if (config && hasStkCredentials(config)) {
          const { resultCode, resultDesc } = await queryStkPush(config, doc.checkoutRequestId);
          if (resultCode === 0) {
            // paid — the query doesn't carry the M-Pesa code; the callback fills it in if it ever comes
            doc = await POSMpesaRequest.findOneAndUpdate(
              { _id: doc._id, status: "pending" },
              { $set: { status: "paid", resultCode: 0, resultDesc: resultDesc || "Paid (confirmed by status check)", paidAmount: doc.amount, paidPhone: doc.phone, paidAt: new Date() } },
              { new: true }
            ).lean() || (await POSMpesaRequest.findById(doc._id).lean());
          } else if (resultCode !== null) {
            doc = await POSMpesaRequest.findOneAndUpdate(
              { _id: doc._id, status: "pending" },
              { $set: { status: "failed", resultCode, resultDesc } },
              { new: true }
            ).lean() || (await POSMpesaRequest.findById(doc._id).lean());
          }
        }
      }
    }
    res.json({ success: true, data: view(doc) });
  } catch (err) {
    next(err);
  }
};

// Money that landed but no sale took it (cart abandoned, sale failed, sale voided) — at this branch.
export const listUnclaimedMpesa = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const { location } = req.query;
    if (!location || !mongoose.Types.ObjectId.isValid(String(location))) throw createError(400, "Valid location is required");
    await assertBranch(req, business, location);
    const rows = await POSMpesaRequest.find({
      business,
      location,
      status: "paid",
      paidAt: { $gte: new Date(Date.now() - UNCLAIMED_DAYS * 24 * 3600 * 1000) },
    }).sort({ paidAt: -1 }).limit(50).lean();
    res.json({ success: true, data: rows.map(view) });
  } catch (err) {
    next(err);
  }
};

// Safaricom calls this (public, IP-whitelisted). Answer at once; record the outcome after.
export const handlePosStkCallback = async (req, res) => {
  res.status(200).json({ ResultCode: 0, ResultDesc: "Accepted" });
  await recordPosStkCallback(req.params.businessId, req.body);
};

export const recordPosStkCallback = async (businessId, body) => {
  try {
    const business = String(businessId || "");
    const stk = body?.Body?.stkCallback;
    const checkoutRequestId = String(stk?.CheckoutRequestID || "").trim();
    if (!mongoose.Types.ObjectId.isValid(business) || !checkoutRequestId) return;
    const doc = await POSMpesaRequest.findOne({ business, checkoutRequestId }).lean();
    if (!doc) { console.warn("[POS STK] no request for CheckoutRequestID=%s", checkoutRequestId); return; }
    const resultCode = Number(stk.ResultCode);

    if (resultCode !== 0) {
      await POSMpesaRequest.updateOne(
        { _id: doc._id, status: "pending" },
        { $set: { status: "failed", resultCode, resultDesc: String(stk.ResultDesc || "").trim() } }
      );
      return;
    }
    const meta = readStkCallbackMeta(stk);
    if (!meta.receiptNumber) return;
    // the same M-Pesa code can only ever belong to one request
    const clash = await POSMpesaRequest.findOne({ receiptNumber: meta.receiptNumber, _id: { $ne: doc._id } }).select("_id").lean();
    if (clash) { console.warn("[POS STK] receipt %s already recorded", meta.receiptNumber); return; }
    const paid = {
      receiptNumber: meta.receiptNumber,
      paidPhone: localPhone(meta.msisdn),
      resultCode: 0,
      resultDesc: String(stk.ResultDesc || "").trim(),
    };
    if (doc.status === "pending" || doc.status === "failed") {
      // failed → paid: a status check said "not paid" but the money did arrive — the callback wins
      await POSMpesaRequest.updateOne(
        { _id: doc._id, status: { $in: ["pending", "failed"] } },
        { $set: { ...paid, status: "paid", paidAmount: round2(meta.amount || doc.amount), paidAt: new Date() } }
      );
    } else if (!doc.receiptNumber) {
      // already paid via the status check (maybe already on a sale): just fill in the M-Pesa code
      await POSMpesaRequest.updateOne({ _id: doc._id, receiptNumber: "" }, { $set: paid });
    }
  } catch (err) {
    console.error("[POS STK] callback error:", err.message);
  }
};
