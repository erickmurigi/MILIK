import mongoose from "mongoose";
import InvStockEntry from "../models/InvStockEntry.js";
import InvProduct from "../models/InvProduct.js";
import { createError } from "../../../utils/error.js";
import {
  resolveActiveBusinessId,
  currentUserId,
  escapeRegex,
  dayRangeFilter,
} from "../services/inventoryScope.js";
import { andInto, movementSearchFilter } from "../services/inventorySearch.js";
import InvStockLevel from "../models/InvStockLevel.js";
import InvStockTransfer from "../models/InvStockTransfer.js";
import "../models/InvCategory.js"; // registers the model getLowStock populates
import {
  postStockEntries, getStockBalance as computeBalance, runInvTransaction, getProductTotals, ensureBusinessSeeded,
} from "../services/stockLedger.js";
import { postStockAdjustmentLedger, refreshInvBalances, accountBookBalance } from "../services/inventoryAccountingService.js";
import { assertOwnedRefs } from "../services/ownership.js";
import { logAuditEvent } from "../../../utils/auditLogger.js";

const MANUAL_TYPES = new Set(["adjustment", "writeoff", "opening", "return"]);

export const listStockMovements = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const filter = { business };

    if (req.query.location && mongoose.Types.ObjectId.isValid(String(req.query.location))) {
      filter.location = String(req.query.location);
    }
    if (req.query.product && mongoose.Types.ObjectId.isValid(String(req.query.product))) {
      filter.product = String(req.query.product);
    }
    if (req.query.type) {
      const types = String(req.query.type).split(",").map((s) => s.trim()).filter(Boolean);
      filter.type = types.length === 1 ? types[0] : { $in: types };
    }
    if (req.query.reference) {
      filter.reference = new RegExp(escapeRegex(String(req.query.reference).trim()), "i");
    }
    const dayRange = dayRangeFilter(req.query);
    if (dayRange) filter.createdAt = dayRange;
    // free-text search: reference / notes, or the product's name / SKU / barcode
    andInto(filter, await movementSearchFilter(business, req.query.search));

    const limit = Math.min(Math.max(Number(req.query.limit || 50), 1), 1000);
    const page = Math.max(Number(req.query.page || 1), 1);
    const skip = (page - 1) * limit;
    const SORT = { createdAt: -1, _id: -1 };

    // Stock card: one product (optionally one location) with no other filter → every row carries the
    // balance after it, worked out from the whole history, so page 2 doesn't restart from zero.
    const stockCard = !!filter.product && Object.keys(filter).every((k) => ["business", "product", "location"].includes(k));
    const aggMatch = stockCard ? {
      business: new mongoose.Types.ObjectId(String(business)),
      product: new mongoose.Types.ObjectId(filter.product),
      ...(filter.location ? { location: new mongoose.Types.ObjectId(filter.location) } : {}),
    } : null;
    const sumQty = (pipeline) => InvStockEntry.aggregate([{ $match: aggMatch }, ...pipeline, { $group: { _id: null, qty: { $sum: "$qty" } } }])
      .then(([r]) => Number(r?.qty || 0));

    // toolbar figures over the whole filter (not a stock card): value of stock in and out (at cost)
    const valueSummary = () => {
      const match = { ...filter, business: new mongoose.Types.ObjectId(String(business)) };
      for (const k of ["location", "product"]) if (typeof match[k] === "string") match[k] = new mongoose.Types.ObjectId(match[k]);
      return InvStockEntry.aggregate([
        { $match: match },
        { $group: {
          _id: null,
          valueIn: { $sum: { $cond: [{ $gt: ["$qty", 0] }, "$totalCost", 0] } },
          valueOut: { $sum: { $cond: [{ $lt: ["$qty", 0] }, "$totalCost", 0] } },
        } },
      ]).then(([agg]) => ({ valueIn: Math.round(Number(agg?.valueIn || 0) * 100) / 100, valueOut: Math.round(Number(agg?.valueOut || 0) * 100) / 100 }));
    };

    const [entries, total, allQty, newerQty, values] = await Promise.all([
      InvStockEntry.find(filter)
        .populate("location", "name type")
        .populate("product", "name sku unitOfMeasure")
        .populate("createdBy", "name username surname otherNames")
        .sort(SORT)
        .skip(skip)
        .limit(limit)
        .lean(),
      InvStockEntry.countDocuments(filter),
      stockCard ? sumQty([]) : null,
      stockCard && skip > 0 ? sumQty([{ $sort: SORT }, { $limit: skip }]) : 0,
      !stockCard && req.query.summary ? valueSummary() : null,
    ]);

    let summary = null;
    if (stockCard) {
      let running = Math.round((allQty - newerQty) * 1e6) / 1e6;
      for (const e of entries) {
        e.balanceAfter = running;
        running = Math.round((running - Number(e.qty || 0)) * 1e6) / 1e6;
      }
      summary = { balance: allQty };
    } else if (values) {
      summary = values;
    }

    res.json({ success: true, data: entries, total, page, pages: Math.ceil(total / limit), summary });
  } catch (err) {
    next(err);
  }
};

export const getProductBalance = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const { location, product } = req.query;

    if (!location || !mongoose.Types.ObjectId.isValid(String(location))) {
      throw createError(400, "Valid location is required");
    }
    if (!product || !mongoose.Types.ObjectId.isValid(String(product))) {
      throw createError(400, "Valid product is required");
    }

    const balance = await computeBalance(business, String(location), String(product));
    res.json({ success: true, data: { balance } });
  } catch (err) {
    next(err);
  }
};

// Manual stock entry: adjustment, write-off, opening stock, customer return. One transaction: the
// stock move, its cost and its journal. Stock going out always leaves at the average cost (a typed
// cost would make the books disagree with the valuation); a write-off always takes stock OUT.
// One manual stock document: a type (count correction, write-off, opening, return), a location, and one
// or many lines ({ product, qty, unitCost, batch, expiryDate, notes }). Every line posts in ONE
// transaction — all or nothing, so opening stock for 200 products never half-posts. The old single-line
// body (product / qty / … at the top level) still works.
export const createManualEntry = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const { location, type, reference, notes } = req.body;

    if (!location || !mongoose.Types.ObjectId.isValid(String(location))) {
      throw createError(400, "Valid location is required");
    }
    if (!type || !MANUAL_TYPES.has(type)) {
      throw createError(400, `Type must be one of: ${[...MANUAL_TYPES].join(", ")}`);
    }
    const single = !Array.isArray(req.body.lines);
    const rawLines = single
      ? [{ product: req.body.product, qty: req.body.qty, unitCost: req.body.unitCost, batch: req.body.batch, expiryDate: req.body.expiryDate, serials: req.body.serials }]
      : req.body.lines;
    if (!rawLines.length) throw createError(400, "Add at least one line");
    if (rawLines.length > 500) throw createError(400, "Up to 500 lines per entry");

    const seen = new Set();
    const lines = rawLines.map((l) => {
      if (!l.product || !mongoose.Types.ObjectId.isValid(String(l.product))) throw createError(400, "Valid product is required");
      const rawQty = Number(l.qty);
      if (!Number.isFinite(rawQty) || rawQty === 0) throw createError(400, "Qty must be a number other than zero");
      if (l.unitCost !== undefined && l.unitCost !== null && l.unitCost !== "" && !(Number(l.unitCost) >= 0)) {
        throw createError(400, "Unit cost cannot be negative");
      }
      const qty = type === "writeoff" ? -Math.abs(rawQty) : rawQty;
      if ((type === "opening" || type === "return") && qty < 0) {
        throw createError(400, `${type === "opening" ? "Opening stock" : "A return"} must be a positive quantity`);
      }
      const batch = l.batch ? String(l.batch).trim() : "";
      const key = `${l.product}|${batch}`;
      if (seen.has(key)) throw createError(400, "A product (and batch) is listed twice: combine the quantities");
      seen.add(key);
      return {
        product: String(l.product),
        qty,
        typedCost: l.unitCost !== undefined && l.unitCost !== null && l.unitCost !== "" ? Number(l.unitCost) : null,
        batch,
        expiryDate: l.expiryDate ? new Date(l.expiryDate) : null,
        serials: l.serials, // serial-tracked: the units coming in / going out (checked by the stock engine)
        notes: l.notes ? String(l.notes).trim() : "",
      };
    });

    await assertOwnedRefs(business, { locations: [location] });
    const productIds = [...new Set(lines.map((l) => l.product))];
    const products = await InvProduct.find({ _id: { $in: productIds }, business, active: true }).lean();
    const byId = new Map(products.map((p) => [String(p._id), p]));
    for (const id of productIds) {
      const p = byId.get(id);
      if (!p) throw createError(404, "Product not found");
      if (!p.trackStock) throw createError(400, `${p.name} is not stock-tracked`);
    }
    const docNotes = notes ? String(notes).trim() : "";
    const ref = reference ? String(reference).trim() : `MANUAL-${type.toUpperCase()}`;

    const { entries, touched } = await runInvTransaction(async (txn) => {
      // every line through the engine in ONE call (it costs them in order, exactly as line by line did),
      // instead of re-reading products, levels and history once per line — 500 opening lines stay quick
      const entries = await postStockEntries(lines.map((l) => {
        const invProduct = byId.get(l.product);
        return {
          business,
          location: String(location),
          product: l.product,
          type,
          qty: l.qty,
          unitCost: l.qty > 0 ? (l.typedCost ?? (Number(invProduct.costPrice) || 0)) : undefined,
          reference: ref,
          batch: l.batch,
          expiryDate: l.expiryDate,
          // batch-tracked products: opening stock needs its batch; a named batch going out is taken from
          // exactly that batch (writing off an expired batch), otherwise FEFO
          requireBatch: type === "opening",
          serials: l.serials,
          notes: l.notes || docNotes,
          createdBy: userId,
        };
      }), { session: txn });
      const touched = [];
      for (const entry of entries) { // sequential: one transaction session
        touched.push(...(await postStockAdjustmentLedger({ businessId: business, stockEntry: entry, userId, session: txn })));
      }
      return { entries, touched };
    });

    await refreshInvBalances(business, touched);

    if (type === "writeoff" || type === "adjustment") {
      for (const entry of entries) {
        const invProduct = byId.get(String(entry.product));
        logAuditEvent({
          req, company: business, actor: { id: userId },
          action: `inventory.stock.${type}`,
          category: "inventory",
          severity: type === "writeoff" ? "critical" : "important",
          targetType: "InvProduct",
          targetId: String(entry.product),
          targetName: invProduct?.name || String(entry.product),
          message: `${type === "writeoff" ? "Wrote off" : "Adjusted"} ${Math.abs(entry.qty)} unit(s) of ${invProduct?.name || "a product"}${entry.notes ? `: ${entry.notes}` : ""}`,
          metadata: { qty: entry.qty, unitCost: entry.unitCost, location: String(location), reference: ref },
        });
      }
    }

    if (single) {
      const newBalance = await computeBalance(business, String(location), lines[0].product);
      return res.status(201).json({ success: true, data: entries[0], newBalance });
    }
    res.status(201).json({ success: true, data: entries, count: entries.length });
  } catch (err) {
    next(err);
  }
};

// Low stock: tracked products with a reorder level whose total on hand (every location) is at or below
// it — including products that have never had any stock at all (those were missed before).
export const getLowStock = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const products = await InvProduct.find({ business, active: true, trackStock: true, reorderLevel: { $gt: 0 } })
      .populate("category", "name")
      .populate("preferredSupplier", "name")
      .lean();
    if (!products.length) return res.json({ success: true, data: [], total: 0 });

    const totals = await getProductTotals(business, { productIds: products.map((p) => String(p._id)) });
    const items = products
      .map((p) => {
        const balance = totals.get(String(p._id)) ?? 0;
        return { product: p, balance, reorderLevel: p.reorderLevel, deficit: Math.max(0, p.reorderLevel - balance) };
      })
      .filter((item) => item.balance <= item.reorderLevel)
      .sort((a, b) => a.balance - b.balance);

    res.json({ success: true, data: items, total: items.length });
  } catch (err) {
    next(err);
  }
};

// Stock valuation: on hand × the product's weighted average cost, per location. This is the figure
// the Inventory (1300) account carries — the old report used an arbitrary "last" entry cost.
export const stockValuation = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    await ensureBusinessSeeded(business);
    const match = { business: new mongoose.Types.ObjectId(String(business)), qty: { $gt: 0 } };
    if (req.query.location && mongoose.Types.ObjectId.isValid(String(req.query.location))) {
      match.location = new mongoose.Types.ObjectId(String(req.query.location));
    }

    const rows = await InvStockLevel.aggregate([
      { $match: match },
      { $lookup: { from: "invproducts", localField: "product", foreignField: "_id", as: "productDoc" } },
      { $unwind: "$productDoc" },
      { $lookup: { from: "invlocations", localField: "location", foreignField: "_id", as: "locationDoc" } },
      { $unwind: "$locationDoc" },
      {
        $project: {
          _id: 0,
          location: { _id: "$location", name: "$locationDoc.name" },
          product: { _id: "$product", name: "$productDoc.name", sku: "$productDoc.sku", unitOfMeasure: "$productDoc.unitOfMeasure" },
          balance: "$qty",
          unitCost: { $ifNull: ["$productDoc.costPrice", 0] },
          totalValue: { $round: [{ $multiply: ["$qty", { $ifNull: ["$productDoc.costPrice", 0] }] }, 2] },
        },
      },
      { $sort: { "location.name": 1, "product.name": 1 } },
    ]);

    // Goods dispatched but not yet received belong to no shelf, but they are still the company's stock
    // (the Inventory account still holds them). Shown as their own group when the whole business is being
    // valued, at the product's current average cost — the same cost the books carry them at (a delivery
    // that arrives while they are on the road blends into their cost too).
    let transitRows = [];
    if (!match.location && req.query.inTransit !== "0") {
      transitRows = await InvStockTransfer.aggregate([
        { $match: { business: match.business, status: { $in: ["in_transit", "partially_received"] } } },
        { $unwind: "$lines" },
        { $addFields: { onRoad: { $subtract: ["$lines.qtyDispatched", { $ifNull: ["$lines.qtyReceived", 0] }] } } },
        { $match: { onRoad: { $gt: 0 } } },
        { $lookup: { from: "invproducts", localField: "lines.product", foreignField: "_id", as: "productDoc" } },
        { $unwind: "$productDoc" },
        { $group: {
          _id: "$lines.product",
          product: { $first: { _id: "$lines.product", name: "$productDoc.name", sku: "$productDoc.sku", unitOfMeasure: "$productDoc.unitOfMeasure" } },
          balance: { $sum: "$onRoad" },
          totalValue: { $sum: { $multiply: ["$onRoad", { $ifNull: ["$productDoc.costPrice", 0] }] } },
          transfers: { $addToSet: "$transferNumber" },
        } },
        { $sort: { "product.name": 1 } },
      ]);
      transitRows = transitRows.map((r) => ({
        location: { _id: null, name: "In transit" },
        product: r.product,
        balance: r.balance,
        unitCost: r.balance > 0 ? Math.round((r.totalValue / r.balance) * 100) / 100 : 0,
        totalValue: Math.round(r.totalValue * 100) / 100,
        inTransit: true,
        transfers: r.transfers,
      }));
    }
    const all = [...rows, ...transitRows];
    const grandTotal = Math.round(all.reduce((acc, r) => acc + r.totalValue, 0) * 100) / 100;
    const inTransitValue = Math.round(transitRows.reduce((acc, r) => acc + r.totalValue, 0) * 100) / 100;
    // Stock vs books: the whole company's stock should equal the Inventory account (1300) to the cent
    const books = match.location || req.query.inTransit === "0" ? null : await accountBookBalance(match.business, "1300");
    res.json({
      success: true, data: all, grandTotal, inTransitValue,
      ...(books === null ? {} : { booksValue: books, booksDifference: Math.round((books - grandTotal) * 100) / 100 }),
    });
  } catch (err) {
    next(err);
  }
};
