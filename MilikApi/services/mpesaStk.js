import axios from "axios";
import { getRawMpesaPaybillConfigs, getPrimaryMpesaPaybillConfig } from "../utils/companyModules.js";

// M-Pesa STK push (Lipa na M-Pesa Online) for any module, on a company's own M-Pesa setup
// (Setup → M-Pesa). Paybill: the short code sends the prompt and receives the money. Buy Goods: the
// Store number (short code) sends the prompt and owns the passkey, the till number receives the money.

const baseUrl = () => (process.env.MPESA_ENVIRONMENT === "production" ? "https://api.safaricom.co.ke" : "https://sandbox.safaricom.co.ke");

export const callbackBase = () => String(process.env.MPESA_CALLBACK_BASE_URL || "").replace(/\/$/, "");

/** 07xx / 01xx / +2547xx / 2547xx → 2547xxxxxxxx, or "" when it isn't a Kenyan mobile number. */
export const toMsisdn = (phone) => {
  const digits = String(phone || "").replace(/[^\d]/g, "");
  const msisdn = digits.startsWith("254") ? digits : digits.startsWith("0") ? `254${digits.slice(1)}` : digits.length === 9 ? `254${digits}` : digits;
  return /^254[17]\d{8}$/.test(msisdn) ? msisdn : "";
};

/** 2547xxxxxxxx → 07xxxxxxxx for showing and storing. */
export const localPhone = (msisdn) => (String(msisdn).startsWith("254") ? `0${String(msisdn).slice(3)}` : String(msisdn || ""));

const passkeyOf = (config) => config?.passkey || config?.passKey || "";

export const hasStkCredentials = (config) =>
  Boolean(config?.consumerKey && config?.consumerSecret && config?.shortCode && passkeyOf(config) && (config.kind !== "buygoods" || config.tillNumber));

/** What the screen may know about a company's M-Pesa accounts (never a secret). */
export const describeMpesaAccount = (config) => ({
  shortCode: String(config?.shortCode || ""),
  name: String(config?.name || ""),
  kind: config?.kind === "buygoods" ? "buygoods" : "paybill",
  tillNumber: config?.kind === "buygoods" ? String(config?.tillNumber || "") : "",
  ready: hasStkCredentials(config),
});

/**
 * The M-Pesa account to prompt from: the one with this short code, else the company's primary.
 * @returns {{ config: object|null, configs: object[] }}
 */
export const resolveStkConfig = (company, shortCode = "") => {
  const configs = getRawMpesaPaybillConfigs(company?.paymentIntegration);
  const wanted = String(shortCode || "").trim();
  const config = (wanted && configs.find((c) => String(c?.shortCode || "").trim() === wanted)) || (!wanted ? getPrimaryMpesaPaybillConfig(configs) : null);
  return { config: config ? { ...config, passkey: passkeyOf(config) } : null, configs };
};

// Daraja tokens live ~1 hour; reuse one per consumer key instead of asking before every prompt.
const tokens = new Map();
const accessToken = async (config) => {
  const hit = tokens.get(config.consumerKey);
  if (hit && hit.expiresAt > Date.now()) return hit.token;
  const auth = Buffer.from(`${config.consumerKey}:${config.consumerSecret}`).toString("base64");
  const { data } = await axios.get(`${baseUrl()}/oauth/v1/generate?grant_type=client_credentials`, {
    headers: { Authorization: `Basic ${auth}` },
    timeout: 10000,
  });
  const lifeMs = Math.max(60, Number(data?.expires_in) || 3599) * 1000;
  tokens.set(config.consumerKey, { token: data.access_token, expiresAt: Date.now() + lifeMs - 120000 });
  return data.access_token;
};
export const forgetStkTokens = () => tokens.clear(); // tests

// yyyyMMddHHmmss in Nairobi time (Daraja's own clock)
const timestampNow = () => new Date(Date.now() + 3 * 3600 * 1000).toISOString().replace(/[^0-9]/g, "").slice(0, 14);

const darajaError = (err) => {
  const msg = err?.response?.data?.errorMessage || err?.response?.data?.ResultDesc || err?.response?.data?.CustomerMessage;
  const out = new Error(msg ? `M-Pesa: ${msg}` : "M-Pesa could not be reached. Try again.");
  out.status = msg ? 400 : 502;
  return out;
};

/**
 * Send the prompt to the customer's phone.
 * @returns {Promise<{ CheckoutRequestID: string, MerchantRequestID: string, CustomerMessage?: string }>}
 */
export const sendStkPush = async (config, { msisdn, amount, accountRef, description, callbackUrl }) => {
  const timestamp = timestampNow();
  const buyGoods = config.kind === "buygoods";
  try {
    const token = await accessToken(config);
    const { data } = await axios.post(
      `${baseUrl()}/mpesa/stkpush/v1/processrequest`,
      {
        BusinessShortCode: config.shortCode,
        Password: Buffer.from(`${config.shortCode}${config.passkey}${timestamp}`).toString("base64"),
        Timestamp: timestamp,
        TransactionType: buyGoods ? "CustomerBuyGoodsOnline" : "CustomerPayBillOnline",
        Amount: Math.round(Number(amount)),
        PartyA: msisdn,
        PartyB: buyGoods ? config.tillNumber : config.shortCode,
        PhoneNumber: msisdn,
        CallBackURL: callbackUrl,
        AccountReference: String(accountRef || "Payment").slice(0, 12),
        TransactionDesc: String(description || "Payment").slice(0, 13),
      },
      { headers: { Authorization: `Bearer ${token}` }, timeout: 15000 }
    );
    if (String(data?.ResponseCode) !== "0" || !data?.CheckoutRequestID) {
      const out = new Error(`M-Pesa: ${data?.ResponseDescription || data?.CustomerMessage || "the prompt was not accepted"}`);
      out.status = 400;
      throw out;
    }
    return data;
  } catch (err) {
    if (err.status) throw err;
    throw darajaError(err);
  }
};

/**
 * Ask Safaricom what happened to a prompt (used when the callback is late or never comes).
 * @returns {Promise<{ resultCode: number|null, resultDesc: string }>} resultCode null = still being processed
 */
export const queryStkPush = async (config, checkoutRequestId) => {
  const timestamp = timestampNow();
  try {
    const token = await accessToken(config);
    const { data } = await axios.post(
      `${baseUrl()}/mpesa/stkpushquery/v1/query`,
      {
        BusinessShortCode: config.shortCode,
        Password: Buffer.from(`${config.shortCode}${config.passkey}${timestamp}`).toString("base64"),
        Timestamp: timestamp,
        CheckoutRequestID: checkoutRequestId,
      },
      { headers: { Authorization: `Bearer ${token}` }, timeout: 10000 }
    );
    const code = Number(data?.ResultCode);
    return { resultCode: Number.isFinite(code) ? code : null, resultDesc: String(data?.ResultDesc || "") };
  } catch (err) {
    // "The transaction is being processed" comes back as an HTTP error with errorCode 500.001.1001
    if (String(err?.response?.data?.errorCode || "").startsWith("500.001.1001")) return { resultCode: null, resultDesc: "Still processing" };
    return { resultCode: null, resultDesc: "" };
  }
};

/** The fields of a successful STK callback's CallbackMetadata. */
export const readStkCallbackMeta = (stkCallback) => {
  const items = Array.isArray(stkCallback?.CallbackMetadata?.Item) ? stkCallback.CallbackMetadata.Item : [];
  const get = (name) => items.find((i) => String(i?.Name || "").trim() === name)?.Value;
  return {
    receiptNumber: String(get("MpesaReceiptNumber") || "").trim().toUpperCase(),
    amount: Number(get("Amount") || 0),
    msisdn: String(get("PhoneNumber") || ""),
    transactionDate: String(get("TransactionDate") || ""),
  };
};

// What a failed prompt means, in words a cashier can act on.
const FAILURES = {
  1: "The customer's M-Pesa balance is too low.",
  1032: "The customer cancelled the request on their phone.",
  1037: "The customer's phone did not respond (it may be off, out of coverage, or the prompt timed out). Try again.",
  2001: "The customer entered the wrong M-Pesa PIN.",
  17: "M-Pesa refused the request (transaction limit or a rule on the customer's account).",
  4999: "M-Pesa refused this account's credentials. An admin must re-check the consumer key, secret and passkey in Setup → M-Pesa.",
};
export const stkFailureMessage = (resultCode, resultDesc = "") => FAILURES[Number(resultCode)] || resultDesc || "The M-Pesa request failed.";
