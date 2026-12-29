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
import "../models/InvCategory.js"; // registers the model getLowStock populates
import {
  postStockEntry, getStockBalance as computeBalance, runInvTransaction, getProductTotals, ensureBusinessSeeded,
} from "../services/stockLedger.js";
import { postStockAdjustmentLedger, refreshInvBalances } from "../services/inventoryAccountingService.js";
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

    const [entries, total, allQty, newerQty] = await Promise.all([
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
    ]);

    let summary = null;
    if (stockCard) {
      let running = Math.round((allQty - newerQty) * 1e6) / 1e6;
      for (const e of entries) {
        e.balanceAfter = running;
        running = Math.round((running - Number(e.qty || 0)) * 1e6) / 1e6;
      }
      summary = { balance: allQty };
    } else if (req.query.summary) {
      // toolbar figures over the whole filter: value of stock in and out (at cost)
      const match = { ...filter, business: new mongoose.Types.ObjectId(String(business)) };
      for (const k of ["location", "product"]) if (typeof match[k] === "string") match[k] = new mongoose.Types.ObjectId(match[k]);
      const [agg] = await InvStockEntry.aggregate([
        { $match: match },
        { $group: {
          _id: null,
          valueIn: { $sum: { $cond: [{ $gt: ["$qty", 0] }, "$totalCost", 0] } },
          valueOut: { $sum: { $cond: [{ $lt: ["$qty", 0] }, "$totalCost", 0] } },
        } },
      ]);
      summary = { valueIn: Math.round(Number(agg?.valueIn || 0) * 100) / 100, valueOut: Math.round(Number(agg?.valueOut || 0) * 100) / 100 };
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
export const createManualEntry = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const { location, product, type, unitCost, reference, batch, expiryDate, notes } = req.body;

    if (!location || !mongoose.Types.ObjectId.isValid(String(location))) {
      throw createError(400, "Valid location is required");
    }
    if (!product || !mongoose.Types.ObjectId.isValid(String(product))) {
      throw createError(400, "Valid product is required");
    }
    if (!type || !MANUAL_TYPES.has(type)) {
      throw createError(400, `Type must be one of: ${[...MANUAL_TYPES].join(", ")}`);
    }
    const rawQty = Number(req.body.qty);
    if (!Number.isFinite(rawQty) || rawQty === 0) throw createError(400, "Qty must be a number other than zero");
    if (unitCost !== undefined && unitCost !== null && unitCost !== "" && !(Number(unitCost) >= 0)) {
      throw createError(400, "Unit cost cannot be negative");
    }
    const qty = type === "writeoff" ? -Math.abs(rawQty) : rawQty;
    if ((type === "opening" || type === "return") && qty < 0) {
      throw createError(400, `${type === "opening" ? "Opening stock" : "A return"} must be a positive quantity`);
    }

    await assertOwnedRefs(business, { locations: [location] });
    const invProduct = await InvProduct.findOne({ _id: product, business, active: true }).lean();
    if (!invProduct) throw createError(404, "Product not found");
    if (!invProduct.trackStock) throw createError(400, `${invProduct.name} is not stock-tracked`);
    const typedCost = unitCost !== undefined && unitCost !== null && unitCost !== "" ? Number(unitCost) : null;

    const { entry, touched } = await runInvTransaction(async (txn) => {
      const entry = await postStockEntry({
        session: txn,
        business,
        location: String(location),
        product: String(product),
        type,
        qty,
        unitCost: qty > 0 ? (typedCost ?? (Number(invProduct.costPrice) || 0)) : undefined,
        reference: reference ? String(reference).trim() : `MANUAL-${type.toUpperCase()}`,
        batch: batch ? String(batch).trim() : "",
        expiryDate: expiryDate ? new Date(expiryDate) : null,
        notes: notes ? String(notes).trim() : "",
        createdBy: userId,
      });
      const touched = await postStockAdjustmentLedger({ businessId: business, stockEntry: entry, userId, session: txn });
      return { entry, touched };
    });

    await refreshInvBalances(business, touched);
    const newBalance = await computeBalance(business, String(location), String(product));

    if (type === "writeoff" || type === "adjustment") {
      logAuditEvent({
        req, company: business, actor: { id: userId },
        action: `inventory.stock.${type}`,
        category: "inventory",
        severity: type === "writeoff" ? "critical" : "important",
        targetType: "InvProduct",
        targetId: product,
        targetName: invProduct.name || String(product),
        message: `${type === "writeoff" ? "Wrote off" : "Adjusted"} ${Math.abs(qty)} unit(s) of ${invProduct.name}${notes ? `: ${notes}` : ""}`,
        metadata: { qty, unitCost: entry.unitCost, location: String(location) },
      });
    }

    res.status(201).json({ success: true, data: entry, newBalance });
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

    const grandTotal = Math.round(rows.reduce((acc, r) => acc + r.totalValue, 0) * 100) / 100;
    res.json({ success: true, data: rows, grandTotal });
  } catch (err) {
    next(err);
  }
};
