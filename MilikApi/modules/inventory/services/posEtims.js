/**
 * KRA eTIMS for the POS till. Reuses the Contract Management eTIMS engine (modules/clients/services/
 * etimsService.js): the same company eTIMS settings (ClientEtimsSettings — one doc per company), the same
 * EtimsSubmission log, invoice-number sequence, claim-before-send, backoff and 15-minute retry cron.
 * This file only plugs the till's documents into it:
 *   pos_sale   — a completed sale            → KRA sales invoice (rcptTyCd S)
 *   pos_return — a refund (POSReturn)         → credit note (R) against the sale's KRA invoice
 *   pos_void   — a voided sale                → credit note (R) for the whole sale
 *
 * Runs only when the company's eTIMS is on AND the till setting "Send till sales to KRA eTIMS"
 * (InvPOSSettings.kraETIMSEnabled) is on. Always after the sale's transaction has committed and never
 * fails the sale: KRA slow or down = the sale is done, its eTIMS stays pending and the retry job sends it.
 */
import QRCode from "qrcode";
import POSSale from "../models/POSSale.js";
import POSReturn from "../models/POSReturn.js";
import InvProduct from "../models/InvProduct.js";
import InvPOSSettings from "../models/InvPOSSettings.js";
import ClientEtimsSettings from "../../clients/models/ClientEtimsSettings.js";
import EtimsSubmission from "../../clients/models/EtimsSubmission.js";
import {
  registerEtimsDocumentLoader, submitDocument, etimsDeferredError, cancelPendingSubmission,
} from "../../clients/services/etimsService.js";
import { ETIMS_PAYMENT_TYPES } from "../../clients/services/etimsOscuProvider.js";
import { createError } from "../../../utils/error.js";
import { round2 } from "../../../utils/math.js";

// How long (POS_ETIMS_WAIT_MS, default 3 s) the till waits for KRA before answering with "pending" so the receipt can usually print the
// KRA number straight away. The send carries on in the background after that.
const waitMs = () => Number(process.env.POS_ETIMS_WAIT_MS || 3000);
// Safety net: a queued row the server never got to send (restart) is picked up by the retry cron.
const QUEUE_RETRY_MS = 2 * 60 * 1000;

export const KRA_PIN_RE = /^[A-Z]\d{9}[A-Z]$/;

// Optional customer KRA PIN at checkout: blank is fine, anything else must look like A123456789B.
export const cleanCustomerPin = (value) => {
  const pin = String(value ?? "").trim().toUpperCase();
  if (!pin) return "";
  if (!KRA_PIN_RE.test(pin)) throw createError(400, "The customer's KRA PIN should look like A123456789B");
  return pin;
};

const METHOD_TO_KRA = { cash: ETIMS_PAYMENT_TYPES.cash, credit: ETIMS_PAYMENT_TYPES.credit, card: ETIMS_PAYMENT_TYPES.card, mpesa: ETIMS_PAYMENT_TYPES.mobileMoney };

export const paymentTypeFor = (payments = []) => {
  const codes = [...new Set(payments.filter((p) => Number(p.amount) > 0).map((p) => METHOD_TO_KRA[String(p.method || "").toLowerCase()] || ETIMS_PAYMENT_TYPES.other))];
  if (!codes.length) return ETIMS_PAYMENT_TYPES.cash;
  if (codes.length === 1) return codes[0];
  if (codes.length === 2 && codes.includes(ETIMS_PAYMENT_TYPES.cash) && codes.includes(ETIMS_PAYMENT_TYPES.credit)) return ETIMS_PAYMENT_TYPES.cashCredit;
  return ETIMS_PAYMENT_TYPES.other;
};

// eTIMS tax category input for etimsOscuProvider.classifyLine: 16% → B, 8% → E, 0% zero-rated → C,
// 0% otherwise (the product form's "0% (Exempt)") → A.
export const lineTaxType = (vatRate, product) => {
  if (Number(vatRate) > 0) return "vat";
  return product?.vatType === "zero_rated" ? "zero_rated" : "exempt";
};

// One till line (sale line or return line + its sale line) in the invoice-line shape the shared payload
// builder takes ("line" tax mode: amounts already worked out, VAT inclusive total).
const toEtimsLine = ({ name, qty, netAmount, vatAmount, lineTotal, vatRate, unitPrice, discount }, product) => ({
  itemName: name,
  description: name,
  quantity: Number(qty) || 1,
  amount: round2(netAmount),
  taxAmount: round2(vatAmount),
  totalAmount: round2(lineTotal),
  taxType: lineTaxType(vatRate, product),
  taxRate: Number(vatRate) || 0,
  discountPercent: Number(unitPrice) > 0 ? round2((Number(discount || 0) / Number(unitPrice)) * 100) : 0,
});

const productsById = async (business, ids) => {
  const docs = await InvProduct.find({ _id: { $in: [...new Set(ids.map(String))] }, business }).select("vatType").lean();
  return new Map(docs.map((p) => [String(p._id), p]));
};

const customerOf = (sale) => ({ name: sale.customerName || null, taxPin: sale.customerPin || null, phone: sale.customerPhone || null });

// The till's copy of the outcome (models/posEtimsStatus.js). A row being retried automatically shows as
// pending; "failed" only once the retries have stopped.
export const etimsBlock = (row) => ({
  status: row.status === "submitted" ? "sent"
    : row.status === "cancelled" ? "cancelled"
    : row.status === "failed" && !row.nextRetryAt ? "failed"
    : "pending",
  invoiceNumber: row.cuInvoiceNumber || "",
  etimsInvoiceNo: row.etimsInvoiceNo ?? null,
  receiptSignature: row.receiptSignature || "",
  internalData: row.internalData || "",
  qrUrl: row.qrUrl || "",
  sentAt: row.submittedAt || null,
  error: row.error || "",
  attempts: row.attempts || 0,
});

const stamp = (Model, business, id, field) => ({ submission }) =>
  Model.updateOne({ _id: id, business }, { $set: { [field]: etimsBlock(submission) } });

// The original sale's KRA invoice number, sending the sale first if it is still waiting.
const originalInvoiceNo = async ({ business, sale, settings, provider }) => {
  let original = await EtimsSubmission.findOne({ business, documentType: "pos_sale", documentId: sale._id }).lean();
  if (original && original.status !== "submitted" && original.status !== "cancelled") {
    await submitDocument({ business, documentType: "pos_sale", documentId: sale._id, settings, provider }).catch(() => null);
    original = await EtimsSubmission.findOne({ _id: original._id }).lean();
  }
  if (original?.status === "submitted" && original.etimsInvoiceNo) return original.etimsInvoiceNo;
  throw etimsDeferredError(`Waiting for KRA to accept sale ${sale.receiptNumber} first`);
};

registerEtimsDocumentLoader("pos_sale", async ({ business, documentId }) => {
  const sale = await POSSale.findOne({ _id: documentId, business }).lean();
  if (!sale) throw createError(404, "Sale not found");
  const products = await productsById(business, sale.lines.map((l) => l.product));
  return {
    document: {
      issueDate: sale.createdAt,
      taxCalculation: "line",
      lineItems: sale.lines.map((l) => toEtimsLine({ name: l.productName, qty: l.qty, netAmount: l.netAmount, vatAmount: l.vatAmount, lineTotal: l.lineTotal, vatRate: l.vatRate, unitPrice: l.unitPrice, discount: l.discount }, products.get(String(l.product)))),
    },
    number: sale.receiptNumber,
    customer: customerOf(sale),
    paymentTypeCode: paymentTypeFor(sale.payments),
    receiptType: "S",
    orgInvcNo: 0,
    remark: "",
    recordOutcome: stamp(POSSale, business, sale._id, "etims"),
  };
});

registerEtimsDocumentLoader("pos_return", async ({ business, documentId, settings, provider }) => {
  const ret = await POSReturn.findOne({ _id: documentId, business }).lean();
  if (!ret) throw createError(404, "Return not found");
  const sale = await POSSale.findOne({ _id: ret.sale, business }).lean();
  if (!sale) throw createError(404, "The original sale was not found");
  const orgInvcNo = await originalInvoiceNo({ business, sale, settings, provider });
  const saleLines = new Map(sale.lines.map((l) => [String(l._id), l]));
  const products = await productsById(business, ret.lines.map((l) => l.product));
  return {
    document: {
      issueDate: ret.createdAt,
      taxCalculation: "line",
      lineItems: ret.lines.map((l) => {
        const sl = saleLines.get(String(l.saleLine)) || {};
        return toEtimsLine({ name: l.productName, qty: l.qty, netAmount: l.netAmount, vatAmount: l.vatAmount, lineTotal: l.lineTotal, vatRate: sl.vatRate, unitPrice: sl.unitPrice, discount: sl.discount }, products.get(String(l.product)));
      }),
    },
    number: ret.returnNumber,
    customer: customerOf(sale),
    paymentTypeCode: paymentTypeFor(ret.refunds),
    receiptType: "R",
    refundReasonCode: "06", // KRA: refund
    orgInvcNo,
    remark: ret.reason || "",
    recordOutcome: stamp(POSReturn, business, ret._id, "etims"),
  };
});

registerEtimsDocumentLoader("pos_void", async ({ business, documentId, settings, provider }) => {
  const sale = await POSSale.findOne({ _id: documentId, business }).lean();
  if (!sale) throw createError(404, "Sale not found");
  if (sale.status !== "voided") throw createError(400, "Only a voided sale gets a void credit note");
  const orgInvcNo = await originalInvoiceNo({ business, sale, settings, provider });
  const products = await productsById(business, sale.lines.map((l) => l.product));
  return {
    document: {
      issueDate: sale.voidedAt || new Date(),
      taxCalculation: "line",
      lineItems: sale.lines.map((l) => toEtimsLine({ name: l.productName, qty: l.qty, netAmount: l.netAmount, vatAmount: l.vatAmount, lineTotal: l.lineTotal, vatRate: l.vatRate, unitPrice: l.unitPrice, discount: l.discount }, products.get(String(l.product)))),
    },
    number: `${sale.receiptNumber}-VOID`,
    customer: customerOf(sale),
    paymentTypeCode: paymentTypeFor(sale.payments),
    receiptType: "R",
    refundReasonCode: "13", // KRA: other reason
    orgInvcNo,
    remark: sale.voidReason ? `Void: ${sale.voidReason}` : "Void",
    recordOutcome: stamp(POSSale, business, sale._id, "etimsVoid"),
  };
});

// Company eTIMS on + this company's till set to send. Returns the settings doc or null.
// Remembered per company for 30 s so a till with eTIMS off costs nothing per sale (no queries, no
// waits); saving the POS settings clears it on this server, other servers pick it up within 30 s.
const SETTINGS_TTL_MS = 30 * 1000;
const settingsMemo = new Map(); // business → { at, value }
export const forgetPosEtimsSettings = (business) => settingsMemo.delete(String(business));
export const posEtimsSettings = async (business) => {
  const key = String(business);
  const hit = settingsMemo.get(key);
  if (hit && Date.now() - hit.at < SETTINGS_TTL_MS) return hit.value;
  const pos = await InvPOSSettings.findOne({ business }).select("kraETIMSEnabled").lean();
  const company = pos?.kraETIMSEnabled ? await ClientEtimsSettings.findOne({ business }).lean() : null;
  const value = company?.enabled ? company : null;
  if (settingsMemo.size > 5000) settingsMemo.clear();
  settingsMemo.set(key, { at: Date.now(), value });
  return value;
};

// Read-only summary for the POS settings screen. Never includes the device key.
export const posEtimsCompanyStatus = async (business) => {
  const s = await ClientEtimsSettings.findOne({ business }).select("enabled environment kraPin branchId deviceSerial lastInitializedAt").lean();
  return {
    configured: Boolean(s?.kraPin && s?.deviceSerial),
    enabled: Boolean(s?.enabled),
    environment: s?.environment || "sandbox",
    kraPin: s?.kraPin || "",
    branchId: s?.branchId || "",
    lastInitializedAt: s?.lastInitializedAt || null,
  };
};

const KINDS = {
  sale:   { documentType: "pos_sale",   Model: POSSale,   field: "etims",     number: (d) => d.receiptNumber },
  return: { documentType: "pos_return", Model: POSReturn, field: "etims",     number: (d) => d.returnNumber },
  void:   { documentType: "pos_void",   Model: POSSale,   field: "etimsVoid", number: (d) => `${d.receiptNumber}-VOID` },
};

const withTimeout = (promise, ms) =>
  Promise.race([promise, new Promise((resolve) => { const t = setTimeout(resolve, ms, null); t.unref?.(); })]);

/**
 * Queues one till document for KRA and waits up to WAIT_MS for the answer. Returns
 * { field, etims } to show on the response (etims null = nothing to send), never throws.
 */
export const queuePosEtims = async ({ business, kind, doc, waitMs: wait = waitMs(), provider = null }) => {
  const cfg = KINDS[kind];
  try {
    if (!cfg || !doc?._id) return null;
    const settings = await posEtimsSettings(business);
    if (!settings) return null;

    // A refund or void only goes to KRA if the sale itself was sent (or queued) to KRA.
    if (kind !== "sale") {
      const saleId = kind === "return" ? doc.sale?._id || doc.sale : doc._id; // a return's sale may be populated
      const original = await EtimsSubmission.findOne({ business, documentType: "pos_sale", documentId: saleId }).select("status").lean();
      if (!original || original.status === "cancelled") return null;
      // Voided before KRA ever received the sale: send neither — the sale is simply never reported.
      if (kind === "void") {
        const cancelled = await cancelPendingSubmission({ business, documentType: "pos_sale", documentId: saleId, reason: "Sale voided before KRA received it" });
        if (cancelled) {
          const etims = etimsBlock(cancelled);
          await POSSale.updateOne({ _id: saleId, business }, { $set: { etims } });
          return { field: "etims", etims };
        }
      }
    }

    const row = await EtimsSubmission.findOneAndUpdate(
      { business, documentType: cfg.documentType, documentId: doc._id },
      { $setOnInsert: { business, documentType: cfg.documentType, documentId: doc._id, documentNumber: cfg.number(doc), environment: settings.environment, status: "pending", nextRetryAt: new Date(Date.now() + QUEUE_RETRY_MS) } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ).lean();
    await cfg.Model.updateOne({ _id: doc._id, business, [cfg.field]: { $exists: false } }, { $set: { [cfg.field]: etimsBlock(row) } });

    const send = submitDocument({ business, documentType: cfg.documentType, documentId: doc._id, settings, provider })
      .catch((err) => console.error("[POS eTIMS] %s %s not sent yet (will retry): %s", kind, cfg.number(doc), err?.message || err));
    await withTimeout(send, wait);
    const fresh = await cfg.Model.findOne({ _id: doc._id, business }).select(cfg.field).lean();
    return { field: cfg.field, etims: fresh?.[cfg.field] || etimsBlock(row) };
  } catch (err) {
    console.error("[POS eTIMS] could not queue %s: %s", kind, err?.message || err);
    return null;
  }
};

// Sales History filter (?etims=pending|failed|sent|attention). "attention" = the sale or its void credit
// note not yet accepted by KRA. Anything else = no filter.
export const posEtimsListFilter = (value) => {
  const v = String(value || "").trim().toLowerCase();
  if (["pending", "failed", "sent"].includes(v)) return { "etims.status": v };
  if (v === "attention") {
    const open = { $in: ["pending", "failed"] };
    return { $or: [{ "etims.status": open }, { "etimsVoid.status": open }] };
  }
  return null;
};

// Controller hook: queue + put the outcome on the document being returned to the till (one line there).
export const attachPosEtims = async (doc, { business, kind }) => {
  const out = await queuePosEtims({ business, kind, doc });
  try {
    if (out && doc) doc[out.field] = out.etims;
  } catch { /* the response just goes without it; Sales History shows the status */ }
  return doc;
};

/**
 * "Resend to KRA" for one sale: its own invoice first, then any refund / void credit notes not yet
 * accepted. Forced, so a row whose automatic retries ran out is tried again.
 */
export const resendPosSaleEtims = async ({ business, saleId, userId = null, provider = null }) => {
  const settings = await ClientEtimsSettings.findOne({ business }).lean();
  if (!settings?.enabled) throw createError(400, "KRA eTIMS is off for this company");
  const sale = await POSSale.findOne({ _id: saleId, business }).select("_id receiptNumber").lean();
  if (!sale) throw createError(404, "Sale not found");
  const returnIds = (await POSReturn.find({ business, sale: sale._id }).select("_id").lean()).map((r) => r._id);
  const rows = await EtimsSubmission.find({
    business,
    $or: [{ documentType: { $in: ["pos_sale", "pos_void"] }, documentId: sale._id }, { documentType: "pos_return", documentId: { $in: returnIds } }],
    status: { $nin: ["submitted", "cancelled"] },
  }).select("documentType documentId").lean();
  const order = { pos_sale: 0, pos_return: 1, pos_void: 2 };
  rows.sort((a, b) => order[a.documentType] - order[b.documentType]);
  if (!rows.length) {
    const any = await EtimsSubmission.exists({ business, documentType: "pos_sale", documentId: sale._id });
    if (!any) throw createError(400, "This sale was made before KRA eTIMS was switched on for the till");
  }
  for (const row of rows) {
    await submitDocument({ business, documentType: row.documentType, documentId: row.documentId, userId, force: true, settings, provider })
      .catch((err) => console.error("[POS eTIMS] resend %s failed: %s", row.documentType, err?.message || err));
  }
  return POSSale.findOne({ _id: sale._id, business }).select("receiptNumber etims etimsVoid").lean();
};

// The KRA details a receipt prints, with the QR code drawn as SVG on the server (the qrcode package is
// already an API dependency; the client has none).
export const posEtimsForReceipt = async ({ business, saleId }) => {
  const sale = await POSSale.findOne({ _id: saleId, business }).select("receiptNumber etims etimsVoid").lean();
  if (!sale) throw createError(404, "Sale not found");
  const qrUrl = sale.etims?.status === "sent" ? sale.etims.qrUrl : "";
  const qrSvg = qrUrl ? await QRCode.toString(qrUrl, { type: "svg", margin: 0, errorCorrectionLevel: "M" }) : "";
  return { etims: sale.etims || null, etimsVoid: sale.etimsVoid || null, qrSvg };
};
