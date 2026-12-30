// Purchase order and stock transfer note as PDFs, built with the shared print kit (same letterhead,
// tables, totals and footer as invoices and receipts) and rendered through the shared PDF queue + cache.
import mongoose from "mongoose";
import InvPurchaseOrder from "../models/InvPurchaseOrder.js";
import InvStockTransfer from "../models/InvStockTransfer.js";
import Company from "../../../models/Company.js";
import { documentPageHtml, formatDate, formatDateTime } from "../../../utils/printKitCore.js";
import { COMPANY_PRINT_FIELDS } from "../../../utils/printCompanyFields.js";
import { renderHtmlToPdf } from "../../../utils/pdfRender.js";
import { resolveActiveBusinessId } from "../services/inventoryScope.js";
import { createError } from "../../../utils/error.js";

const USER_FIELDS = "name username surname otherNames";
const amt = (n) => Number(n || 0).toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qty = (n) => Number(n || 0).toLocaleString("en-KE", { maximumFractionDigits: 3 });
const personName = (u) => (u && ([u.otherNames, u.surname].filter(Boolean).join(" ") || u.name || u.username)) || "";
const itemName = (p) => [p?.name || "Product", p?.sku].filter(Boolean).join(" · ");
const safe = (v) => String(v || "").replace(/[^\w.-]+/g, "-");

const PO_STATUS = {
  draft: ["Draft", "neutral"], sent: ["Sent", "info"], partially_received: ["Part received", "warning"],
  received: ["Received", "success"], cancelled: ["Cancelled", "danger"],
};
const TR_STATUS = {
  draft: ["Draft", "neutral"], in_transit: ["In transit", "info"], partially_received: ["Part received", "warning"],
  received: ["Received", "success"], cancelled: ["Cancelled", "danger"],
};
const statusOf = (map, s) => (map[s] ? { label: map[s][0], tone: map[s][1] } : null);

const sendPdf = (req, res, pdf, filename) => {
  res.set({
    "Content-Type": "application/pdf",
    "Content-Disposition": `${req.query.download ? "attachment" : "inline"}; filename="${filename}"`,
    "Content-Length": pdf.length,
    "Cache-Control": "private, no-store",
  });
  res.end(pdf);
};

export const purchaseOrderHtml = (po, company) => {
  const sup = po.supplier || {};
  const currency = company?.baseCurrency || "KES";
  const withVat = po.vatMode === "exclusive" || po.vatMode === "inclusive";
  const priceLabel = po.vatMode === "inclusive" ? "Unit cost (incl. VAT)" : withVat ? "Unit cost (excl. VAT)" : "Unit cost";
  return documentPageHtml({
    company,
    docType: "Purchase Order",
    docNumber: po.poNumber,
    status: statusOf(PO_STATUS, po.status),
    watermark: po.status === "cancelled" ? "CANCELLED" : "",
    meta: [
      ["Order date", formatDate(po.orderDate)],
      ...(po.expectedDate ? [["Deliver by", formatDate(po.expectedDate)]] : []),
      ["Terms", Number(sup.paymentTermsDays) > 0 ? `${Number(sup.paymentTermsDays)} days` : "On delivery"],
    ],
    parties: [
      { heading: "Supplier", name: sup.name || "-", lines: [sup.contactName, sup.phone, sup.email, [sup.address, sup.city].filter(Boolean).join(", "), sup.kraPin ? `KRA PIN ${sup.kraPin}` : ""].filter(Boolean) },
      { heading: "Deliver to", name: po.location?.name || "-", lines: [] },
    ],
    table: {
      columns: [
        { label: "#", narrow: true, value: (_, i) => i + 1 },
        { label: "Item", value: (l) => itemName(l.product) + (l.product?.supplierCode ? ` · your code ${l.product.supplierCode}` : "") },
        { label: "Qty", align: "right", value: (l) => `${qty(l.qtyOrdered)} ${l.product?.unitOfMeasure || ""}`.trim() },
        { label: priceLabel, align: "right", value: (l) => amt(l.unitCost) },
        ...(withVat ? [{ label: "VAT", align: "right", value: (l) => (Number(l.vatRate) ? `${Number(l.vatRate)}%` : "Exempt") }] : []),
        { label: `Amount (${currency})`, align: "right", value: (l) => amt(l.totalCost || Number(l.qtyOrdered || 0) * Number(l.unitCost || 0)) },
      ],
      rows: po.lines || [],
    },
    totals: [
      ...(withVat ? [
        { label: `Subtotal excl. VAT (${currency})`, value: amt(po.subtotal) },
        { label: `VAT (${currency})`, value: amt(po.vatTotal) },
      ] : []),
      { label: `Order total (${currency})`, value: amt(po.totalAmount), hero: true },
    ],
    amountWords: { amount: Number(po.totalAmount || 0), currency },
    notes: po.notes ? [{ heading: "Notes", text: po.notes }] : [],
    signatures: [{ label: "Prepared by", name: personName(po.createdBy) }, { label: "Approved by" }],
    stamp: true,
    preparedBy: personName(po.createdBy),
    footerNote: "Please quote this PO number on your delivery note and invoice.",
  });
};

export const transferNoteHtml = (t, company) => {
  const currency = company?.baseCurrency || "KES";
  const received = ["received", "partially_received"].includes(t.status);
  return documentPageHtml({
    company,
    docType: "Stock Transfer",
    docNumber: t.transferNumber,
    status: statusOf(TR_STATUS, t.status),
    watermark: t.status === "cancelled" ? "CANCELLED" : "",
    meta: [
      ["Created", formatDate(t.createdAt)],
      ...(t.dispatchedAt ? [["Dispatched", formatDateTime(t.dispatchedAt)]] : []),
      ...(t.receivedAt ? [["Received", formatDateTime(t.receivedAt)]] : []),
    ],
    parties: [
      { heading: "From", name: t.fromLocation?.name || "-", lines: t.dispatchedBy ? [`Dispatched by ${personName(t.dispatchedBy)}`] : [] },
      { heading: "To", name: t.toLocation?.name || "-", lines: t.receivedBy ? [`Received by ${personName(t.receivedBy)}`] : [] },
    ],
    table: {
      columns: [
        { label: "#", narrow: true, value: (_, i) => i + 1 },
        { label: "Item", value: (l) => itemName(l.product) },
        { label: "Sent", align: "right", value: (l) => `${qty(l.qtyDispatched)} ${l.product?.unitOfMeasure || ""}`.trim() },
        { label: "Received", align: "right", value: (l) => (received ? qty(l.qtyReceived) : "") },
        { label: `Value (${currency})`, align: "right", value: (l) => (Number(l.unitCost) ? amt(Number(l.unitCost) * Number(l.qtyDispatched || 0)) : "") },
      ],
      rows: t.lines || [],
    },
    notes: t.notes ? [{ heading: "Notes", text: t.notes }] : [],
    signatures: [
      { label: "Dispatched by", name: personName(t.dispatchedBy) },
      { label: "Delivered by" },
      { label: "Received by", name: personName(t.receivedBy) },
    ],
  });
};

export const downloadPurchaseOrderPdf = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    if (!mongoose.isValidObjectId(req.params.id)) throw createError(404, "Purchase order not found");
    const [po, company] = await Promise.all([
      InvPurchaseOrder.findOne({ _id: req.params.id, business })
        .populate("supplier", "name contactName phone email address city kraPin paymentTermsDays")
        .populate("location", "name")
        .populate("lines.product", "name sku unitOfMeasure supplierCode")
        .populate("createdBy", USER_FIELDS)
        .lean(),
      Company.findById(business).select(COMPANY_PRINT_FIELDS).lean(),
    ]);
    if (!po) throw createError(404, "Purchase order not found");
    const pdf = await renderHtmlToPdf(purchaseOrderHtml(po, company), "Purchase order PDF");
    sendPdf(req, res, pdf, `Purchase Order ${safe(po.poNumber)}.pdf`);
  } catch (err) { next(err); }
};

export const downloadTransferPdf = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    if (!mongoose.isValidObjectId(req.params.id)) throw createError(404, "Transfer not found");
    const [t, company] = await Promise.all([
      InvStockTransfer.findOne({ _id: req.params.id, business })
        .populate("fromLocation", "name")
        .populate("toLocation", "name")
        .populate("lines.product", "name sku unitOfMeasure")
        .populate("dispatchedBy", USER_FIELDS)
        .populate("receivedBy", USER_FIELDS)
        .lean(),
      Company.findById(business).select(COMPANY_PRINT_FIELDS).lean(),
    ]);
    if (!t) throw createError(404, "Transfer not found");
    const pdf = await renderHtmlToPdf(transferNoteHtml(t, company), "Transfer note PDF");
    sendPdf(req, res, pdf, `Stock Transfer ${safe(t.transferNumber)}.pdf`);
  } catch (err) { next(err); }
};
