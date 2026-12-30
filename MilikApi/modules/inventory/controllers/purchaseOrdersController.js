import mongoose from "mongoose";
import InvProduct from "../models/InvProduct.js";
import InvPurchaseOrder from "../models/InvPurchaseOrder.js";
import { createError } from "../../../utils/error.js";
import {
  resolveActiveBusinessId,
  currentUserId,
  dayRangeFilter,
} from "../services/inventoryScope.js";
import InvSupplierPayment from "../models/InvSupplierPayment.js";
import InvStockEntry from "../models/InvStockEntry.js";
import { postStockEntries, runInvTransaction } from "../services/stockLedger.js";
import { cleanExtraCosts, applyExtraCosts, removeExtraCosts } from "../services/landedCosts.js";
import { andInto, purchaseOrderSearchFilter } from "../services/inventorySearch.js";
import { nextSequenceNumber } from "../../../utils/sequenceService.js";
import { postPurchaseReceiptLedger, reversePurchaseReceiptLedger, postCostResidualLedger, refreshInvBalances } from "../services/inventoryAccountingService.js";
import InvSupplier from "../models/InvSupplier.js";
import InvLocation from "../models/InvLocation.js";
import User from "../../../models/User.js";
import { logAuditEvent } from "../../../utils/auditLogger.js";

// ─── GL Repair: retroactively post missing receipt GL entries ─────────────────
// Safe to call multiple times — postPurchaseReceiptLedger has an idempotency guard.
export const repairReceiptGL = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId   = currentUserId(req);

    // When logged in as system admin the token id is "milik-admin" (not a valid ObjectId).
    // Fall back to the first real user that has access to this company.
    const resolveRepairUserId = async (order) => {
      const candidates = [
        userId,
        order.updatedBy ? String(order.updatedBy) : null,
        order.createdBy ? String(order.createdBy) : null,
      ].filter((v) => v && mongoose.Types.ObjectId.isValid(v));
      if (candidates.length) return candidates[0];

      const anyUser = await User.findOne({
        $or: [
          { company: business },
          { accessibleCompanies: business },
          { "companyAssignments.company": business },
        ],
      }).select("_id").lean();
      return anyUser?._id ? String(anyUser._id) : null;
    };

    // Find all POs that have at least one active receipt without a posted GL
    const orders = await InvPurchaseOrder.find({
      business,
      "receipts.status": "active",
      "receipts.glStatus": { $ne: "posted" },
    }).lean();

    if (!orders.length) {
      return res.json({ success: true, message: "No unposted receipts found", repaired: 0, failed: 0 });
    }

    let repaired = 0;
    let failed   = 0;
    const errors = [];

    for (const order of orders) {
      const effectiveUserId = await resolveRepairUserId(order);
      if (!effectiveUserId) {
        errors.push({ po: order.poNumber, error: "Could not resolve a valid userId for this business" });
        failed++;
        continue;
      }

      const activeReceipts  = (order.receipts || []).filter(
        (r) => r.status === "active" && r.glStatus !== "posted"
      );

      for (const receipt of activeReceipts) {
        // Collect stock entry IDs from this receipt's lines
        const stockEntryIds = (receipt.lines || [])
          .map((l) => l.stockEntryId)
          .filter(Boolean);

        if (!stockEntryIds.length) continue;

        // Load the actual stock entry documents (postPurchaseReceiptLedger needs totalCost etc.)
        const stockEntries = await InvStockEntry.find({
          _id: { $in: stockEntryIds },
          business,
        }).lean();

        let receiptOk = true;
        for (const stockEntry of stockEntries) {
          try {
            await postPurchaseReceiptLedger({
              businessId: business,
              stockEntry,
              poNumber:   order.poNumber,
              supplierId: order.supplier,
              userId:     effectiveUserId,
              vatAmount:  (receipt.lines || []).find((l) => String(l.stockEntryId) === String(stockEntry._id))?.vatAmount || 0,
            });
            repaired++;
          } catch (err) {
            receiptOk = false;
            failed++;
            errors.push({ po: order.poNumber, stockEntry: String(stockEntry._id), error: err.message });
            console.error("[INV GL REPAIR]", order.poNumber, err.message);
          }
        }

        // Update glStatus on the receipt subdocument
        await InvPurchaseOrder.updateOne(
          { _id: order._id, "receipts._id": receipt._id },
          { $set: { "receipts.$.glStatus": receiptOk ? "posted" : "failed" } }
        );
      }
    }

    res.json({ success: true, repaired, failed, errors: errors.length ? errors : undefined });
  } catch (err) {
    next(err);
  }
};

const populatePO = (q) =>
  q
    .populate("supplier", "name contactName phone email address kraPin paymentTermsDays bankDetails")
    .populate("location", "name type")
    .populate("lines.product", "name sku unitOfMeasure costPrice sellingPrice vatRate trackBatches serialized")
    .populate("receipts.lines.product", "name sku")
    .populate("receipts.extraCosts.party", "name")
    .populate("receipts.extraCosts.cashbookAccountId", "name code")
    .populate("createdBy", "name username surname otherNames")
    .populate("updatedBy", "name username surname otherNames");

export const listPurchaseOrders = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const filter = { business };

    if (req.query.status) filter.status = String(req.query.status).trim();
    if (req.query.supplier && mongoose.Types.ObjectId.isValid(String(req.query.supplier))) {
      filter.supplier = String(req.query.supplier);
    }
    if (req.query.location && mongoose.Types.ObjectId.isValid(String(req.query.location))) {
      filter.location = String(req.query.location);
    }
    // PO number or supplier (name / contact / phone), every word must match
    andInto(filter, await purchaseOrderSearchFilter(business, req.query.search));
    const dayRange = dayRangeFilter({ from: req.query.from, to: req.query.to });
    if (dayRange) filter.orderDate = dayRange;

    const limit = Math.min(Math.max(Number(req.query.limit || 30), 1), 1000);
    const page = Math.max(Number(req.query.page || 1), 1);
    const skip = (page - 1) * limit;

    // toolbar figures over the whole filter: order value, open / part-received counts, and what is
    // still owed to suppliers (goods received on active receipts less confirmed payments)
    const aggMatch = { ...filter, business: new mongoose.Types.ObjectId(String(business)) };
    for (const k of ["supplier", "location"]) if (typeof aggMatch[k] === "string") aggMatch[k] = new mongoose.Types.ObjectId(aggMatch[k]);
    const receivedExpr = {
      $sum: {
        $map: {
          input: { $filter: { input: { $ifNull: ["$receipts", []] }, as: "r", cond: { $eq: ["$$r.status", "active"] } } },
          as: "r",
          in: { $sum: { $map: { input: "$$r.lines", as: "l", in: { $add: [{ $multiply: ["$$l.qty", "$$l.unitCost"] }, { $ifNull: ["$$l.vatAmount", 0] }] } } } },
        },
      },
    };

    const [orders, total, [agg]] = await Promise.all([
      populatePO(InvPurchaseOrder.find(filter))
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      InvPurchaseOrder.countDocuments(filter),
      InvPurchaseOrder.aggregate([
        { $match: aggMatch },
        { $project: { status: 1, totalAmount: 1, received: receivedExpr } },
        { $lookup: {
          from: InvSupplierPayment.collection.name,
          let: { po: "$_id" },
          pipeline: [
            // business first: lets each order's lookup use { business, purchaseOrder } instead of scanning every payment
            { $match: { business: aggMatch.business, status: "confirmed", $expr: { $eq: ["$purchaseOrder", "$$po"] } } },
            { $group: { _id: null, amount: { $sum: "$amount" } } },
          ],
          as: "paid",
        } },
        { $group: {
          _id: null,
          value: { $sum: { $cond: [{ $eq: ["$status", "cancelled"] }, 0, "$totalAmount"] } },
          open: { $sum: { $cond: [{ $in: ["$status", ["draft", "sent"]] }, 1, 0] } },
          partial: { $sum: { $cond: [{ $eq: ["$status", "partially_received"] }, 1, 0] } },
          received: { $sum: "$received" },
          // per order, so one overpaid order never hides what is owed on the others
          owed: { $sum: { $max: [0, { $subtract: ["$received", { $ifNull: [{ $arrayElemAt: ["$paid.amount", 0] }, 0] }] }] } },
        } },
      ]),
    ]);

    // what has been paid against each PO on this page
    const paidRows = orders.length ? await InvSupplierPayment.aggregate([
      { $match: { business: aggMatch.business, status: "confirmed", purchaseOrder: { $in: orders.map((o) => o._id) } } },
      { $group: { _id: "$purchaseOrder", amount: { $sum: "$amount" } } },
    ]) : [];
    const paidBy = new Map(paidRows.map((r) => [String(r._id), r.amount]));
    const r2 = (n) => Math.round(Number(n || 0) * 100) / 100;
    for (const o of orders) o.paidAmount = r2(paidBy.get(String(o._id)));
    const summary = {
      value: r2(agg?.value),
      open: agg?.open || 0,
      partial: agg?.partial || 0,
      owed: r2(agg?.owed),
    };

    res.json({ success: true, data: orders, total, page, pages: Math.max(1, Math.ceil(total / limit)), summary });
  } catch (err) {
    next(err);
  }
};

export const getPurchaseOrder = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const order = await populatePO(
      InvPurchaseOrder.findOne({ _id: req.params.id, business })
    ).lean();
    if (!order) throw createError(404, "Purchase order not found");
    res.json({ success: true, data: order });
  } catch (err) {
    next(err);
  }
};

// VAT on purchases. The order says how its prices were typed (vatMode); each line has its own rate
// (0 = exempt / zero-rated). Stock is valued without the VAT; the VAT is claimed back (1290).
const VAT_MODES = ["exclusive", "inclusive", "none"];
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const vatModeOf = (v, fallback = "none") => (VAT_MODES.includes(v) ? v : fallback);
/** Money for qty × price at rate%, typed in mode: { net, vat, gross }. */
export const lineMoney = (qty, price, rate, mode) => {
  const gross0 = r2(Number(qty) * Number(price));
  const rt = mode === "none" ? 0 : Math.max(0, Number(rate) || 0);
  if (!rt) return { net: gross0, vat: 0, gross: gross0 };
  if (mode === "inclusive") {
    const vat = r2(gross0 - (gross0 * 100) / (100 + rt));
    return { net: r2(gross0 - vat), vat, gross: gross0 };
  }
  const vat = r2((gross0 * rt) / 100);
  return { net: gross0, vat, gross: r2(gross0 + vat) };
};
const orderTotals = (lines) => ({
  subtotal: r2(lines.reduce((s, l) => s + Number(l.netCost || 0), 0)),
  vatTotal: r2(lines.reduce((s, l) => s + Number(l.vatAmount || 0), 0)),
  totalAmount: r2(lines.reduce((s, l) => s + Number(l.totalCost || 0), 0)),
});
const priceLine = (line, mode) => {
  const m = lineMoney(line.qtyOrdered, line.unitCost, line.vatRate, mode);
  line.netCost = m.net; line.vatAmount = m.vat; line.totalCost = m.gross;
  return line;
};
// a line without its own rate takes the product's VAT rate
const productRates = async (business, lines, mode) => {
  if (mode === "none" || !Array.isArray(lines)) return new Map();
  const missing = lines.filter((l) => l?.vatRate === undefined || l?.vatRate === null || l?.vatRate === "")
    .map((l) => String(l.product)).filter((id) => mongoose.Types.ObjectId.isValid(id));
  if (!missing.length) return new Map();
  const rows = await InvProduct.find({ _id: { $in: missing }, business }).select("vatRate").lean();
  return new Map(rows.map((p) => [String(p._id), Number(p.vatRate) || 0]));
};

// Order lines, checked the same way on create and edit: a real product, listed once, qty above zero,
// cost not negative, VAT rate 0–100. Returns the lines to save and the order totals.
const orderLines = (lines, mode = "none", rates = new Map()) => {
  if (!Array.isArray(lines) || !lines.length) throw createError(400, "At least one line is required");
  const seenProducts = new Set();
  const processed = lines.map((l) => {
    if (!l.product || !mongoose.Types.ObjectId.isValid(String(l.product))) throw createError(400, "Each line must have a valid product");
    if (seenProducts.has(String(l.product))) throw createError(400, "Duplicate products in lines — combine quantities instead");
    seenProducts.add(String(l.product));
    const qtyOrdered = Number(l.qtyOrdered);
    if (!Number.isFinite(qtyOrdered) || qtyOrdered <= 0) throw createError(400, "Each line qtyOrdered must be positive");
    const unitCost = Number(l.unitCost || 0);
    if (!Number.isFinite(unitCost) || unitCost < 0) throw createError(400, "Unit cost cannot be negative");
    const given = l.vatRate === undefined || l.vatRate === null || l.vatRate === "" ? null : Number(l.vatRate);
    if (given !== null && (!Number.isFinite(given) || given < 0 || given > 100)) throw createError(400, "VAT rate must be between 0 and 100");
    const vatRate = mode === "none" ? 0 : given ?? rates.get(String(l.product)) ?? 0;
    return priceLine({ product: String(l.product), qtyOrdered, qtyReceived: 0, unitCost, vatRate }, mode);
  });
  return { lines: processed, ...orderTotals(processed) };
};
// What an order names must be this company's: its supplier, its receiving location and its products —
// and only stock-kept products (a service has no stock to receive; its bill is an expense).
const checkOrderRefs = async (business, { supplier, location, lines }) => {
  const productIds = Array.isArray(lines) ? [...new Set(lines.map((l) => String(l?.product || "")).filter((id) => mongoose.Types.ObjectId.isValid(id)))] : [];
  const [sup, loc, products] = await Promise.all([
    supplier ? InvSupplier.exists({ _id: String(supplier), business }) : true,
    location ? InvLocation.exists({ _id: String(location), business }) : true,
    productIds.length ? InvProduct.find({ _id: { $in: productIds }, business }).select("name trackStock").lean() : [],
  ]);
  if (!sup) throw createError(404, "Supplier not found");
  if (!loc) throw createError(404, "Receiving location not found");
  if (products.length !== productIds.length) throw createError(404, "A product on this order was not found");
  const service = products.find((p) => p.trackStock === false);
  if (service) throw createError(400, `${service.name} is a service — it isn't received into stock. Record its bill as an expense instead`);
};

const orderDateOf = (v) => {
  if (!v) return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw createError(400, "Invalid order date");
  return d;
};

export const createPurchaseOrder = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const { supplier, location, lines = [], expectedDate, notes, orderDate } = req.body;
    // not sent (older apps) = no VAT, exactly as before
    const vatMode = vatModeOf(req.body.vatMode);

    if (!supplier || !mongoose.Types.ObjectId.isValid(String(supplier))) {
      throw createError(400, "Valid supplier is required");
    }
    if (!location || !mongoose.Types.ObjectId.isValid(String(location))) {
      throw createError(400, "Valid receiving location is required");
    }
    const { lines: processedLines, subtotal, vatTotal, totalAmount } = orderLines(lines, vatMode, await productRates(business, lines, vatMode));
    await checkOrderRefs(business, { supplier, location, lines });

    const poNumber = await nextSequenceNumber(business, "po", "PO");

    const order = await InvPurchaseOrder.create({
      business,
      poNumber,
      supplier: String(supplier),
      location: String(location),
      lines: processedLines,
      orderDate: orderDateOf(orderDate) || new Date(),
      expectedDate: expectedDate ? new Date(expectedDate) : null,
      vatMode,
      subtotal,
      vatTotal,
      totalAmount,
      notes: notes ? String(notes).trim() : "",
      status: "draft",
      createdBy: userId,
      updatedBy: userId,
    });

    res.status(201).json({ success: true, data: order });
  } catch (err) {
    next(err);
  }
};

export const updatePurchaseOrder = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const order = await InvPurchaseOrder.findOne({ _id: req.params.id, business });
    if (!order) throw createError(404, "Purchase order not found");
    if (!["draft", "sent"].includes(order.status)) {
      throw createError(400, "Only draft or sent purchase orders can be edited");
    }

    await checkOrderRefs(business, {
      supplier: req.body.supplier && mongoose.Types.ObjectId.isValid(String(req.body.supplier)) ? req.body.supplier : null,
      location: req.body.location && mongoose.Types.ObjectId.isValid(String(req.body.location)) ? req.body.location : null,
      lines: req.body.lines,
    });
    if (req.body.supplier && mongoose.Types.ObjectId.isValid(String(req.body.supplier))) {
      order.supplier = String(req.body.supplier);
    }
    if (req.body.location && mongoose.Types.ObjectId.isValid(String(req.body.location))) {
      order.location = String(req.body.location);
    }
    if (req.body.expectedDate !== undefined) {
      order.expectedDate = req.body.expectedDate ? new Date(req.body.expectedDate) : null;
    }
    if (req.body.notes !== undefined) order.notes = String(req.body.notes).trim();
    if (req.body.orderDate) order.orderDate = orderDateOf(req.body.orderDate);
    if (req.body.status && ["draft", "sent"].includes(req.body.status)) {
      order.status = req.body.status;
    }

    const vatMode = vatModeOf(req.body.vatMode, order.vatMode || "none");
    if (Array.isArray(req.body.lines)) {
      const { lines, ...totals } = orderLines(req.body.lines, vatMode, await productRates(business, req.body.lines, vatMode));
      order.lines = lines;
      Object.assign(order, totals);
    } else if (vatMode !== order.vatMode) {
      order.lines.forEach((l) => { if (vatMode === "none") l.vatRate = 0; priceLine(l, vatMode); });
      Object.assign(order, orderTotals(order.lines));
    }
    order.vatMode = vatMode;

    order.updatedBy = userId;
    await order.save();
    res.json({ success: true, data: order });
  } catch (err) {
    next(err);
  }
};

// Receive goods against PO lines (supports partial). One transaction: stock in (blending the delivery's
// cost into each product's average), the supplier payable, and the PO update — all or nothing. Two
// people receiving the same PO at once can't double the stock: the second re-reads the PO and finds
// nothing left to receive.
export const receiveGoods = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const receivedLines = req.body.lines; // [{ lineId, qtyReceived, unitCost?, batchNumber?, expiryDate?, serials? }]
    if (!Array.isArray(receivedLines) || !receivedLines.length) {
      throw createError(400, "Provide lines with quantities received");
    }

    // transport, clearing, duty… paid to get this delivery onto the shelf (services/landedCosts.js)
    const extraCosts = await cleanExtraCosts(business, req.body.extraCosts);

    const { order, touched, allReceived } = await runInvTransaction(async (txn) => {
      const order = await InvPurchaseOrder.findOne({ _id: req.params.id, business }).session(txn);
      if (!order) throw createError(404, "Purchase order not found");
      if (!["sent", "draft", "partially_received"].includes(order.status)) {
        throw createError(400, "Purchase order cannot receive goods in its current status");
      }

      const workItems = [];
      for (const recv of receivedLines) {
        const line = order.lines.id(recv.lineId);
        if (!line) throw createError(400, `Line ${recv.lineId} not found on this PO`);
        const pending = Number(line.qtyOrdered) - Number(line.qtyReceived);
        const requested = Number(recv.qtyReceived || 0);
        if (!Number.isFinite(requested)) throw createError(400, "Received quantity must be a number");
        const qty = Math.min(requested, pending);
        if (qty <= 0) continue;
        // the price is typed the way the order is (excl. / incl. VAT); stock goes in at the price without VAT
        const price = Number(recv.unitCost ?? line.unitCost ?? 0);
        if (!Number.isFinite(price) || price < 0) throw createError(400, "Unit cost cannot be negative");
        const money = lineMoney(qty, price, line.vatRate, order.vatMode || "none");
        const unitCost = qty > 0 ? money.net / qty : 0;
        workItems.push({
          line, qty, unitCost, price, vatAmount: money.vat, hasNewCost: recv.unitCost !== undefined,
          batchNumber: String(recv.batchNumber || "").trim(), expiryDate: recv.expiryDate || null,
          serials: recv.serials, // serial-tracked: one serial per unit received (checked by the stock engine)
        });
      }
      if (!workItems.length) throw createError(400, "Nothing to receive - enter a quantity above zero for at least one line");

      const effectiveUserId = userId || String(order.updatedBy || order.createdBy || "") || null;
      const entries = await postStockEntries(
        workItems.map(({ line, qty, unitCost, batchNumber, expiryDate, serials }) => ({
          business,
          location: String(order.location),
          product: String(line.product),
          type: "purchase",
          qty,
          unitCost,
          costMode: "in",
          // batch-tracked products: the batch number is required on a delivery (ignored otherwise)
          batch: batchNumber,
          expiryDate,
          requireBatch: true,
          serials,
          reference: order.poNumber,
          purchaseOrder: order._id,
          notes: `Goods received from PO ${order.poNumber}`,
          createdBy: effectiveUserId,
        })),
        { session: txn }
      );

      const touched = [];
      for (const [i, stockEntry] of entries.entries()) {
        touched.push(...await postPurchaseReceiptLedger({
          businessId: business, stockEntry, poNumber: order.poNumber, supplierId: order.supplier, userId: effectiveUserId,
          vatAmount: workItems[i].vatAmount, session: txn,
        }));
      }

      order.receipts.push({
        grnRef: req.body.grnRef ? String(req.body.grnRef).trim() : "",
        receivedAt: new Date(),
        receivedBy: effectiveUserId,
        lines: workItems.map(({ line, qty, unitCost, vatAmount }, i) => ({
          lineRef: line._id,
          product: line.product,
          qty,
          unitCost,
          vatRate: Number(line.vatRate) || 0,
          vatAmount,
          stockEntryId: entries[i]._id,
          batchNumber: entries[i].batchAllocations?.[0]?.batchNumber || "",
          expiryDate: entries[i].batchAllocations?.[0]?.expiryDate || null,
          ...(entries[i].serials?.length ? { serials: entries[i].serials } : {}),
        })),
        status: "active",
        glStatus: "posted",
        glError: "",
      });
      if (extraCosts.length) {
        touched.push(...await applyExtraCosts({
          business, order, receipt: order.receipts[order.receipts.length - 1], costs: extraCosts, userId: effectiveUserId, session: txn,
        }));
      }

      workItems.forEach(({ line, qty, price, hasNewCost }) => {
        line.qtyReceived = Number(line.qtyReceived) + qty;
        if (hasNewCost) line.unitCost = price;
        priceLine(line, order.vatMode || "none");
      });
      const allReceived = order.lines.every((l) => Number(l.qtyReceived) >= Number(l.qtyOrdered));
      const anyReceived = order.lines.some((l) => Number(l.qtyReceived) > 0);
      order.status = allReceived ? "received" : anyReceived ? "partially_received" : order.status;
      if (allReceived) order.receivedAt = new Date();
      Object.assign(order, orderTotals(order.lines));
      order.updatedBy = userId;
      await order.save({ session: txn });
      return { order, touched, allReceived };
    });

    await refreshInvBalances(business, touched);

    logAuditEvent({
      req, company: business, actor: { id: userId },
      action: "inventory.purchase_orders.receive_goods",
      category: "inventory",
      severity: "important",
      targetType: "InvPurchaseOrder",
      targetId: order._id,
      targetName: order.poNumber,
      message: `Received goods on PO ${order.poNumber}${allReceived ? " (fully received)" : " (partial)"}`,
      metadata: { totalAmount: order.totalAmount, status: order.status },
    });

    res.json({ success: true, data: order });
  } catch (err) {
    next(err);
  }
};

// What a PO currently has in stock, line by line, at the cost each part arrived at: active receipts
// carry their own cost; quantities received before receipts were recorded (older POs) use the line cost.
const receivedStockRows = (order) => {
  const rows = [];
  for (const line of order.lines) {
    let covered = 0;
    for (const r of order.receipts || []) {
      if (r.status !== "active") continue;
      for (const rl of r.lines) {
        if (String(rl.lineRef) !== String(line._id)) continue;
        covered += Number(rl.qty);
        rows.push({ product: String(line.product), qty: Number(rl.qty), unitCost: Number(rl.unitCost) || 0, batch: rl.batchNumber || "", serials: rl.serials || [] });
      }
    }
    const legacy = Math.round((Number(line.qtyReceived) - covered) * 1000) / 1000;
    if (legacy > 0) rows.push({ product: String(line.product), qty: legacy, unitCost: Number(line.unitCost) || 0 });
  }
  return rows.filter((r) => r.qty > 0);
};

// Takes received stock back out and reverses its payable, inside the caller's transaction. Refuses (409)
// if the goods have already been sold or moved — you can't un-receive what's no longer on the shelf.
const reverseReceivedStock = async ({ business, order, rows, stockEntryIds, userId, note, txn }) => {
  const taken = await postStockEntries(
    rows.map((r) => ({
      business,
      location: String(order.location),
      product: r.product,
      type: "adjustment",
      qty: -r.qty,
      unitCost: r.unitCost,
      costMode: "reverse_in",
      batch: r.batch || "", // batch-tracked: out of the batch it arrived in (FEFO when not recorded)
      serials: r.serials || [], // serial-tracked: exactly the units that arrived
      reference: order.poNumber,
      purchaseOrder: order._id,
      notes: note,
      createdBy: userId,
    })),
    { session: txn }
  );
  const by = userId || String(order.updatedBy || order.createdBy || "");
  const touched = await reversePurchaseReceiptLedger({ businessId: business, stockEntryIds, poNumber: order.poNumber, userId: by, session: txn });
  // value the books took back that the shelf no longer matches (stock sold since at a blended average)
  touched.push(...await postCostResidualLedger({
    businessId: business, amount: taken.costResidual, sourceId: order._id, label: `PO ${order.poNumber} goods taken back`, userId: by, session: txn,
  }));
  return touched;
};

const allPurchaseEntryIds = async (business, order, txn) =>
  (await InvStockEntry.find({ business, purchaseOrder: order._id, type: "purchase" }).select("_id").session(txn).lean())
    .map((e) => String(e._id));

const removeAllExtraCosts = async ({ business, order, userId, txn, reason }) => {
  const touched = [];
  for (const receipt of order.receipts) {
    if (receipt.status !== "active") continue;
    touched.push(...await removeExtraCosts({ business, order, receipt, userId, session: txn, reason }));
  }
  return touched;
};

// POST /:id/receipts/:receiptId/extra-costs { extraCosts: [...] } — a bill that arrives after the goods
// (clearing, duty). The share of units already sold goes straight to cost of sales.
export const addReceiptExtraCosts = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const costs = await cleanExtraCosts(business, req.body.extraCosts);
    if (!costs.length) throw createError(400, "Add at least one extra cost");
    const { order, touched } = await runInvTransaction(async (txn) => {
      const order = await InvPurchaseOrder.findOne({ _id: req.params.id, business }).session(txn);
      if (!order) throw createError(404, "Purchase order not found");
      const receipt = order.receipts.id(req.params.receiptId);
      if (!receipt) throw createError(404, "Delivery not found on this purchase order");
      const touched = await applyExtraCosts({ business, order, receipt, costs, userId, session: txn });
      order.updatedBy = userId;
      await order.save({ session: txn });
      return { order, touched };
    });
    await refreshInvBalances(business, touched);
    logAuditEvent({
      req, company: business, actor: { id: userId },
      action: "inventory.purchase_orders.extra_costs", category: "inventory", severity: "important",
      targetType: "InvPurchaseOrder", targetId: order._id, targetName: order.poNumber,
      message: `Added extra costs to PO ${order.poNumber}: ${costs.map((c) => `${c.description} ${c.amount}`).join(", ")}`,
    });
    const populated = await populatePO(InvPurchaseOrder.findById(order._id)).lean();
    res.json({ success: true, data: populated });
  } catch (err) { next(err); }
};

// POST /:id/receipts/:receiptId/extra-costs/:costId/remove — reverses one extra cost.
export const removeReceiptExtraCost = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const { order, touched } = await runInvTransaction(async (txn) => {
      const order = await InvPurchaseOrder.findOne({ _id: req.params.id, business }).session(txn);
      if (!order) throw createError(404, "Purchase order not found");
      const receipt = order.receipts.id(req.params.receiptId);
      if (!receipt) throw createError(404, "Delivery not found on this purchase order");
      const cost = receipt.extraCosts.id(req.params.costId);
      if (!cost || cost.status !== "active") throw createError(404, "That extra cost was not found or is already removed");
      const touched = await removeExtraCosts({ business, order, receipt, costId: cost._id, userId, session: txn });
      order.updatedBy = userId;
      await order.save({ session: txn });
      return { order, touched };
    });
    await refreshInvBalances(business, touched);
    const populated = await populatePO(InvPurchaseOrder.findById(order._id)).lean();
    res.json({ success: true, data: populated });
  } catch (err) { next(err); }
};

export const cancelPurchaseOrder = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);

    const { order, touched } = await runInvTransaction(async (txn) => {
      const order = await InvPurchaseOrder.findOne({ _id: req.params.id, business }).session(txn);
      if (!order) throw createError(404, "Purchase order not found");
      if (["received", "cancelled"].includes(order.status)) {
        throw createError(400, "Cannot cancel a received or already-cancelled purchase order");
      }
      let touched = [];
      if (order.status === "partially_received") {
        touched = await removeAllExtraCosts({ business, order, userId, txn, reason: `PO ${order.poNumber} cancelled` });
        touched = [...touched, ...await reverseReceivedStock({
          business, order, rows: receivedStockRows(order), stockEntryIds: await allPurchaseEntryIds(business, order, txn),
          userId, note: `PO ${order.poNumber} cancelled — received goods taken back out`, txn,
        })];
        for (const r of order.receipts) {
          if (r.status !== "active") continue;
          r.status = "cancelled";
          r.cancelledAt = new Date();
          r.cancelledBy = userId;
          r.cancelReason = "Purchase order cancelled";
        }
        for (const line of order.lines) line.qtyReceived = 0;
      }
      order.status = "cancelled";
      order.updatedBy = userId;
      await order.save({ session: txn });
      return { order, touched };
    });

    await refreshInvBalances(business, touched);

    logAuditEvent({
      req, company: business, actor: { id: userId },
      action: "inventory.purchase_orders.cancel",
      category: "inventory",
      severity: "critical",
      targetType: "InvPurchaseOrder",
      targetId: order._id,
      targetName: order.poNumber,
      message: `Cancelled purchase order ${order.poNumber}`,
      metadata: { totalAmount: order.totalAmount },
    });

    res.json({ success: true, data: order });
  } catch (err) {
    next(err);
  }
};

// Reverses ALL receiving on a PO — works for both legacy (no receipt docs) and modern POs.
// Moves PO back to "sent" status.
export const cancelAllReceiving = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId   = currentUserId(req);

    const { order, touched } = await runInvTransaction(async (txn) => {
      const order = await InvPurchaseOrder.findOne({ _id: req.params.id, business }).session(txn);
      if (!order) throw createError(404, "Purchase order not found");
      if (!["received", "partially_received"].includes(order.status)) {
        throw createError(400, "Only received or partially received orders can have their receiving cancelled");
      }
      const rows = receivedStockRows(order);
      if (!rows.length) throw createError(400, "No received quantities to reverse");

      const touched = await removeAllExtraCosts({ business, order, userId, txn, reason: `Receiving cancelled — PO ${order.poNumber}` });
      touched.push(...await reverseReceivedStock({
        business, order, rows, stockEntryIds: await allPurchaseEntryIds(business, order, txn),
        userId, note: `Receiving cancelled — PO ${order.poNumber}`, txn,
      }));

      for (const line of order.lines) line.qtyReceived = 0;
      order.receipts = [];
      order.status   = "sent";
      order.receivedAt = null;
      order.updatedBy  = userId;
      await order.save({ session: txn });
      return { order, touched };
    });

    await refreshInvBalances(business, touched);
    const populated = await populatePO(InvPurchaseOrder.findById(order._id)).lean();
    res.json({ success: true, data: populated });
  } catch (err) {
    next(err);
  }
};

export const cancelReceipt = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const { id, receiptId } = req.params;

    const { order, touched } = await runInvTransaction(async (txn) => {
      const order = await InvPurchaseOrder.findOne({ _id: id, business }).session(txn);
      if (!order) throw createError(404, "Purchase order not found");
      const receipt = order.receipts.id(receiptId);
      if (!receipt) throw createError(404, "Receipt not found on this purchase order");
      if (receipt.status === "cancelled") throw createError(400, "Receipt is already cancelled");

      // its extra costs come off first, while its units still carry them
      const costTouched = await removeExtraCosts({ business, order, receipt, userId, session: txn, reason: `Receipt cancelled — PO ${order.poNumber}` });
      const stockTouched = await reverseReceivedStock({
        business, order,
        rows: receipt.lines.map((rl) => ({ product: String(rl.product), qty: Number(rl.qty), unitCost: Number(rl.unitCost) || 0, batch: rl.batchNumber || "", serials: rl.serials || [] })),
        stockEntryIds: receipt.lines.map((rl) => String(rl.stockEntryId)).filter(Boolean),
        userId, note: `Receipt cancelled — PO ${order.poNumber}`, txn,
      });
      const touched = [...costTouched, ...stockTouched];

      receipt.status      = "cancelled";
      receipt.cancelledAt = new Date();
      receipt.cancelledBy = userId;
      receipt.cancelReason = req.body.cancelReason ? String(req.body.cancelReason).trim() : "";

      // Recalculate qtyReceived per PO line from remaining active receipts
      for (const poLine of order.lines) {
        let total = 0;
        for (const r of order.receipts) {
          if (r.status !== "active") continue;
          for (const rl of r.lines) {
            if (String(rl.lineRef) === String(poLine._id)) total += Number(rl.qty);
          }
        }
        poLine.qtyReceived = Math.round(total * 1000) / 1000;
      }

      const anyActive   = order.receipts.some((r) => r.status === "active");
      const anyReceived = order.lines.some((l) => Number(l.qtyReceived) > 0);
      const allReceived = order.lines.every((l) => Number(l.qtyReceived) >= Number(l.qtyOrdered));
      if (!anyActive || !anyReceived) {
        order.status = ["received", "partially_received"].includes(order.status) ? "sent" : order.status;
      } else if (allReceived) {
        order.status = "received";
      } else {
        order.status = "partially_received";
      }
      order.updatedBy = userId;
      await order.save({ session: txn });
      return { order, touched };
    });

    await refreshInvBalances(business, touched);
    const populated = await populatePO(InvPurchaseOrder.findById(order._id)).lean();
    res.json({ success: true, data: populated });
  } catch (err) {
    next(err);
  }
};
