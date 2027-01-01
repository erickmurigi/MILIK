import mongoose from "mongoose";
import InvProduct from "../models/InvProduct.js";
import InvSerial from "../models/InvSerial.js";
import InvStockEntry from "../models/InvStockEntry.js";
import InvLocation from "../models/InvLocation.js";
import InvSupplier from "../models/InvSupplier.js";
import { SERIAL_KINDS } from "../services/stockSerials.js";
import { createError } from "../../../utils/error.js";
import {
  resolveActiveBusinessId,
  currentUserId,
  parseBoolean,
} from "../services/inventoryScope.js";
import { getMultiLocationBalances, getMultiProductBalances, getProductTotals, runInvTransaction, ensureBusinessSeeded, companyOnHand } from "../services/stockLedger.js";
import { postCostRevaluationLedger, refreshInvBalances } from "../services/inventoryAccountingService.js";
import { andInto, productSearchFilter } from "../services/inventorySearch.js";
import { marginSettings, marginFilter, marginFlag, marginCounts } from "../services/margins.js";


// The selling/buying extras shared by create and update. Only keys present in the body are returned.
/** "imei", "dual_imei", "dual imei", "two imeis", "serial"… → the kind (null when it isn't one). */
const importSerialKind = (v) => {
  const t = String(v ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (!t || t === "serial" || t === "serial_number") return "serial";
  if (t === "imei") return "imei";
  if (["dual_imei", "two_imeis", "two_imei", "dual_sim", "imei_x2"].includes(t)) return "dual_imei";
  return SERIAL_KINDS.includes(t) ? t : null;
};

const productExtras = async (business, b) => {
  const out = {};
  if (b.brand !== undefined) out.brand = String(b.brand || "").trim();
  if (b.supplierCode !== undefined) out.supplierCode = String(b.supplierCode || "").trim();
  for (const k of ["reorderQty", "minPrice"]) {
    if (b[k] === undefined) continue;
    const n = Number(b[k] || 0);
    if (!Number.isFinite(n) || n < 0) throw createError(400, k === "minPrice" ? "Lowest price cannot be negative" : "Reorder quantity cannot be negative");
    out[k] = n;
  }
  // serial-tracked: what identifies a unit (serial / one IMEI / two IMEIs). Units already on the shelf keep
  // their numbers when it changes; the checks apply to units coming in from then on.
  if (b.serialKind !== undefined) {
    const kind = importSerialKind(b.serialKind);
    if (!kind) throw createError(400, "Unit number must be serial, imei or dual_imei");
    out.serialKind = kind;
  }
  if (b.allowDiscount !== undefined) out.allowDiscount = parseBoolean(b.allowDiscount, true);
  if (b.sellOnPos !== undefined) out.sellOnPos = parseBoolean(b.sellOnPos, true);
  if (b.preferredSupplier !== undefined) {
    const id = b.preferredSupplier ? String(b.preferredSupplier) : "";
    if (id && !mongoose.Types.ObjectId.isValid(id)) throw createError(400, "Invalid supplier");
    if (id && !(await InvSupplier.exists({ _id: id, business }))) throw createError(404, "Supplier not found");
    out.preferredSupplier = id || null;
  }
  return out;
};

export const listProducts = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const filter = { business };

    const active = parseBoolean(req.query.active);
    if (active !== undefined) filter.active = active;
    if (req.query.category && mongoose.Types.ObjectId.isValid(String(req.query.category))) {
      filter.category = String(req.query.category);
    }
    if (req.query.trackStock !== undefined) filter.trackStock = parseBoolean(req.query.trackStock);
    if (req.query.pos === "1") filter.sellOnPos = { $ne: false }; // the till only offers what it sells
    if (req.query.supplier && mongoose.Types.ObjectId.isValid(String(req.query.supplier))) filter.preferredSupplier = String(req.query.supplier);
    if (req.query.vatRate !== undefined && req.query.vatRate !== "" && [0, 8, 16].includes(Number(req.query.vatRate))) {
      filter.vatRate = Number(req.query.vatRate);
    }
    // substring, every word must match (name / SKU / barcode / description) - $text only found whole words
    andInto(filter, productSearchFilter(req.query.search));
    // margin alerts are judged with the company's VAT pricing and target, so read them once per request
    const wantsMargins = req.query.summary === "1" || req.query.margin || req.query.withMargin === "1";
    const margins = wantsMargins ? await marginSettings(business) : null;
    andInto(filter, req.query.margin ? marginFilter(String(req.query.margin), margins) : null);

    const limit = Math.min(Math.max(Number(req.query.limit || 50), 1), 1000);
    const page = Math.max(Number(req.query.page || 1), 1);
    const skip = (page - 1) * limit;

    const [products, total, summary, marginAlerts] = await Promise.all([
      InvProduct.find(filter)
        .populate("category", "name")
        .sort({ name: 1, _id: 1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      InvProduct.countDocuments(filter),
      req.query.summary === "1" ? productListSummary(business, filter) : null,
      // toolbar margin counts cover the whole catalogue (not this filter), so the tags read the same on every view
      req.query.summary === "1" ? marginCounts(InvProduct, { business: new mongoose.Types.ObjectId(String(business)) }, margins) : undefined,
    ]);
    if (margins) for (const p of products) p.marginFlag = marginFlag(p, margins);

    // Attach stock on hand: the balance at one location when ?location= is given, otherwise (?withStock=true) the total
    // across every location - the same figure the low-stock report compares with the reorder level.
    const hasLocation = req.query.location && mongoose.Types.ObjectId.isValid(String(req.query.location));
    if (hasLocation || req.query.withStock === "true") {
      const productIds = products.map((p) => p._id);
      if (hasLocation) {
        // one location (the till): read only that location's rows
        const locBalances = await getMultiProductBalances(business, String(req.query.location), productIds);
        for (const p of products) p.stockBalance = locBalances[String(p._id)] ?? 0;
      } else {
        const balanceMap = await getMultiLocationBalances(business, productIds);
        for (const p of products) {
          p.stockBalance = Object.values(balanceMap).reduce((sum, byProduct) => sum + (byProduct[String(p._id)] ?? 0), 0);
        }
      }
    }

    res.json({
      success: true, data: products, total, page, pages: Math.ceil(total / limit),
      summary: summary && { ...summary, marginAlerts, pricesIncludeVat: margins?.pricesIncludeVat },
      margins: margins || undefined,
    });
  } catch (err) {
    next(err);
  }
};

// Toolbar figures for the products list, over the whole filter (not just the page): stock value
// (on hand × average cost) and how many tracked products are at or below their reorder level.
async function productListSummary(business, filter) {
  await ensureBusinessSeeded(business);
  // aggregate() does not cast like find(): ids must be ObjectIds here
  const match = { ...filter, business: new mongoose.Types.ObjectId(String(business)) };
  if (typeof match.category === "string") match.category = new mongoose.Types.ObjectId(match.category);
  if (match.trackStock === false) return { stockValue: 0, lowStock: 0 };
  match.trackStock = { $ne: false };
  const [row] = await InvProduct.aggregate([
    { $match: match },
    { $lookup: {
      from: "invstocklevels",
      let: { pid: "$_id" },
      pipeline: [
        { $match: { $expr: { $and: [{ $eq: ["$business", new mongoose.Types.ObjectId(String(business))] }, { $eq: ["$product", "$$pid"] }] } } },
        { $group: { _id: null, qty: { $sum: "$qty" } } },
      ],
      as: "lv",
    } },
    { $addFields: { onHand: { $ifNull: [{ $first: "$lv.qty" }, 0] } } },
    { $group: {
      _id: null,
      stockValue: { $sum: { $multiply: [{ $max: ["$onHand", 0] }, { $ifNull: ["$costPrice", 0] }] } },
      lowStock: { $sum: { $cond: [{ $and: [{ $ne: ["$active", false] }, { $gt: ["$reorderLevel", 0] }, { $lte: ["$onHand", "$reorderLevel"] }] }, 1, 0] } },
    } },
  ]);
  return { stockValue: Math.round((row?.stockValue || 0) * 100) / 100, lowStock: row?.lowStock || 0 };
}

export const getProduct = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const product = await InvProduct.findOne({ _id: req.params.id, business })
      .populate("category", "name")
      .populate("preferredSupplier", "name")
      .lean();
    if (!product) throw createError(404, "Product not found");

    // Attach balances across all locations
    if (req.query.withStock === "true") {
      const [locations, balanceMap] = await Promise.all([
        InvLocation.find({ business, active: true }).select("name").lean(),
        getMultiLocationBalances(business, [product._id]),
      ]);
      // total over every location (inactive ones included) = what the low-stock report and the product list show
      product.stockBalance = Object.values(balanceMap).reduce((sum, byProduct) => sum + (byProduct[String(product._id)] ?? 0), 0);
      product.stockByLocation = locations.map((loc) => ({
        location: loc._id,
        locationName: loc.name,
        balance: balanceMap[String(loc._id)]?.[String(product._id)] ?? 0,
      }));
    }

    res.json({ success: true, data: product });
  } catch (err) {
    next(err);
  }
};

// Item type — one choice that sets the stock switches (QuickBooks/Lightspeed item types):
//   stock    counted by quantity             trackStock
//   batch    batch numbers + expiry dates    trackStock + trackBatches
//   serial   one serial / IMEI per unit      trackStock + serialized
//   service  no stock (delivery, labour)     nothing tracked
export const ITEM_TYPES = ["stock", "batch", "serial", "service"];
export const itemTypeOf = (p) => (p?.trackStock === false ? "service" : p?.serialized ? "serial" : p?.trackBatches ? "batch" : "stock");
const flagsFor = (type) => ({ trackStock: type !== "service", trackBatches: type === "batch", serialized: type === "serial" });

/** The stock switches a body asks for: `itemType`, or the old separate flags (never both serial and batch). */
const requestedFlags = (body, current = null) => {
  if (body.itemType !== undefined) {
    if (!ITEM_TYPES.includes(body.itemType)) throw createError(400, "Item type must be stock, batch, serial or service");
    return flagsFor(body.itemType);
  }
  const base = current ? { trackStock: current.trackStock !== false, trackBatches: !!current.trackBatches, serialized: !!current.serialized } : { trackStock: true, trackBatches: false, serialized: false };
  const next = {
    trackStock: body.trackStock !== undefined ? parseBoolean(body.trackStock, true) : base.trackStock,
    trackBatches: body.trackBatches !== undefined ? parseBoolean(body.trackBatches, false) : base.trackBatches,
    serialized: body.serialized !== undefined ? parseBoolean(body.serialized, false) : base.serialized,
  };
  if (next.trackBatches && next.serialized) throw createError(400, "Pick one: serial numbers or batches & expiry, not both");
  if (!next.trackStock) { next.trackBatches = false; next.serialized = false; }
  return next;
};

export const createProduct = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const {
      name, sku, barcode, category, unitOfMeasure,
      costPrice, sellingPrice, vatRate, reorderLevel,
      description, imageUrl,
    } = req.body;
    const flags = requestedFlags(req.body);

    if (!name?.trim()) throw createError(400, "Product name is required");
    if (sellingPrice === undefined || sellingPrice === null || isNaN(Number(sellingPrice))) {
      throw createError(400, "Selling price is required and must be a number");
    }
    if (Number(sellingPrice) < 0) throw createError(400, "Selling price cannot be negative");
    if (Number(costPrice || 0) < 0) throw createError(400, "Cost price cannot be negative");
    const parsedVat = Number(vatRate || 0);
    if (![0, 8, 16].includes(parsedVat)) throw createError(400, "VAT rate must be 0, 8, or 16");
    if (Number(reorderLevel || 0) < 0) throw createError(400, "Reorder level cannot be negative");
    const extras = await productExtras(business, req.body);

    const product = await InvProduct.create({
      business,
      name: String(name).trim(),
      sku: sku ? String(sku).trim().toUpperCase() : undefined,
      barcode: barcode ? String(barcode).trim() : undefined,
      category: category && mongoose.Types.ObjectId.isValid(String(category)) ? String(category) : undefined,
      unitOfMeasure: unitOfMeasure ? String(unitOfMeasure).trim() : "pcs",
      costPrice: Number(costPrice || 0),
      sellingPrice: Number(sellingPrice),
      vatRate: parsedVat, vatType: parsedVat > 0 ? "standard" : req.body.vatType === "zero_rated" ? "zero_rated" : "exempt", // 0%: zero-rated or exempt (KRA eTIMS tax C / A)
      ...flags,
      reorderLevel: Number(reorderLevel || 0),
      description: description ? String(description).trim() : "",
      imageUrl: imageUrl ? String(imageUrl).trim() : "",
      ...extras,
    });

    res.status(201).json({ success: true, data: product });
  } catch (err) {
    next(err);
  }
};

export const updateProduct = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const product = await InvProduct.findOne({ _id: req.params.id, business });
    if (!product) throw createError(404, "Product not found");

    const b = req.body;
    if (b.name !== undefined) {
      if (!String(b.name).trim()) throw createError(400, "Product name cannot be empty");
      product.name = String(b.name).trim();
    }
    if (b.sku !== undefined) product.sku = b.sku ? String(b.sku).trim().toUpperCase() : null;
    if (b.barcode !== undefined) product.barcode = b.barcode ? String(b.barcode).trim() : null;
    if (b.unitOfMeasure !== undefined) product.unitOfMeasure = String(b.unitOfMeasure).trim() || "pcs";
    if (b.description !== undefined) product.description = String(b.description).trim();
    if (b.imageUrl !== undefined) product.imageUrl = String(b.imageUrl).trim();
    // Cost is the weighted average the stock engine keeps. A manual change while stock is on hand is a
    // revaluation and is booked (below) so the Inventory account still equals the stock valuation.
    let newCost = null;
    if (b.costPrice !== undefined) {
      if (isNaN(Number(b.costPrice)) || Number(b.costPrice) < 0) throw createError(400, "Cost price cannot be negative");
      newCost = Math.round(Number(b.costPrice) * 10000) / 10000;
      if (newCost === Number(product.costPrice || 0)) newCost = null;
    }
    if (b.sellingPrice !== undefined) {
      if (isNaN(Number(b.sellingPrice)) || Number(b.sellingPrice) < 0) throw createError(400, "Selling price cannot be negative");
      product.sellingPrice = Number(b.sellingPrice);
    }
    if (b.vatRate !== undefined) {
      const vat = Number(b.vatRate);
      if (![0, 8, 16].includes(vat)) throw createError(400, "VAT rate must be 0, 8, or 16");
      product.vatRate = vat; product.vatType = vat > 0 ? "standard" : b.vatType === "zero_rated" ? "zero_rated" : "exempt";
    }
    if (b.reorderLevel !== undefined) {
      if (isNaN(Number(b.reorderLevel)) || Number(b.reorderLevel) < 0) throw createError(400, "Reorder level cannot be negative");
      product.reorderLevel = Number(b.reorderLevel);
    }
    const flags = requestedFlags(b, product);
    const stockOnHand = async () => (await getProductTotals(business, { productIds: [String(product._id)] })).get(String(product._id)) ?? 0;
    if (!flags.trackStock && product.trackStock !== false) {
      const onHand = await stockOnHand();
      if (onHand !== 0) throw createError(400, `${product.name} still has ${onHand} in stock — write it off or adjust it to zero before making it a service`);
    }
    // Serial numbers can't be made up for units already on the shelf: start from zero, then receive
    // (or enter opening stock for) the units with their serials.
    if (flags.serialized && !product.serialized) {
      const onHand = await stockOnHand();
      if (onHand !== 0) throw createError(400, `${product.name} has ${onHand} in stock without serial numbers. Adjust it to zero first, then enter the units again with their serials (Stock Adjustments → Opening).`);
      await InvSerial.updateMany({ business, product: product._id, status: "in_stock" }, { $set: { status: "removed", lastType: "adjustment" } });
    }
    // Turning batches on keeps existing stock: it becomes "Unbatched" at its first move (stockBatches.js).
    product.set(flags);
    if (b.active !== undefined) product.active = Boolean(b.active);
    product.set(await productExtras(business, b));
    if (b.category !== undefined) {
      product.category = b.category && mongoose.Types.ObjectId.isValid(String(b.category))
        ? String(b.category)
        : undefined;
    }

    await product.save();

    if (newCost !== null) {
      const userId = currentUserId(req);
      const touched = await runInvTransaction(async (txn) => {
        const fresh = await InvProduct.findOne({ _id: product._id, business }).select("name sku costPrice").session(txn);
        const held = (await companyOnHand(business, [product._id], txn)).get(String(product._id));
        const onHand = Math.round(Number(held ?? 0) * 1000) / 1000;
        const oldCost = Number(fresh.costPrice || 0);
        await InvProduct.updateOne({ _id: fresh._id }, { $set: { costPrice: newCost } }, { session: txn });
        return onHand > 0
          ? postCostRevaluationLedger({ businessId: business, product: fresh, qtyOnHand: onHand, oldCost, newCost, userId, session: txn })
          : [];
      });
      await refreshInvBalances(business, touched);
      product.costPrice = newCost;
    }

    res.json({ success: true, data: product });
  } catch (err) {
    next(err);
  }
};

export const deleteProduct = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const product = await InvProduct.findOne({ _id: req.params.id, business }).lean();
    if (!product) throw createError(404, "Product not found");

    const hasEntries = await InvStockEntry.exists({ business, product: product._id });
    if (hasEntries) throw createError(400, "Cannot delete a product with stock movements. Deactivate it instead.");

    await InvProduct.deleteOne({ _id: product._id });
    res.json({ success: true, message: "Product deleted" });
  } catch (err) {
    next(err);
  }
};

// An import row's stock switches: an "itemType" column (stock / batch / serial / service), or the old
// trackStock / serialized columns. Serial and batch never both.
const importFlags = (r) => {
  const t = String(r.itemType ?? r.item_type ?? r.type ?? "").trim().toLowerCase();
  if (ITEM_TYPES.includes(t)) return flagsFor(t);
  const trackStock = String(r.trackStock ?? r.track_stock ?? "true").toLowerCase() !== "false";
  return { trackStock, trackBatches: false, serialized: trackStock && String(r.serialized ?? "false").toLowerCase() === "true" };
};

export const bulkImportProducts = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    if (!rows.length) throw createError(400, "No rows provided");
    if (rows.length > 500) throw createError(400, "Maximum 500 rows per import");

    const VAT_ALLOWED = new Set([0, 8, 16]);
    const results = { created: 0, skipped: 0, errors: [] };

    // Validate every row in memory first, then insert in one batch instead of
    // one create() round trip per row.
    const skuSeen = new Map();
    const toInsert = [];
    rows.forEach((r, i) => {
      const rowNum = i + 2; // 1-indexed + header
      const name = String(r.name || "").trim();
      if (!name) { results.errors.push({ row: rowNum, reason: "Name is required" }); results.skipped++; return; }

      const sellingPrice = Number(r.sellingPrice ?? r.selling_price ?? 0);
      if (isNaN(sellingPrice) || sellingPrice < 0) { results.errors.push({ row: rowNum, name, reason: "Invalid selling price" }); results.skipped++; return; }

      const vatRate = Number(r.vatRate ?? r.vat_rate ?? r.vat ?? 16);
      const resolvedVat = VAT_ALLOWED.has(vatRate) ? vatRate : 16;

      const sku = r.sku ? String(r.sku).trim().toUpperCase() : null;
      const barcode = r.barcode ? String(r.barcode).trim() : null;

      // Catch in-batch duplicate SKUs up front — a unique-index race inside the
      // same insertMany batch can't otherwise be attributed to a single row.
      if (sku && skuSeen.has(sku)) {
        results.errors.push({ row: rowNum, name, reason: `Duplicate SKU "${sku}" within this import` });
        results.skipped++;
        return;
      }
      if (sku) skuSeen.set(sku, rowNum);

      toInsert.push({
        rowNum,
        name,
        doc: {
          business,
          name,
          sku: sku || null,
          barcode: barcode || null,
          category: undefined,
          unitOfMeasure: r.unitOfMeasure || r.unit_of_measure || r.unit || "pcs",
          costPrice: Number(r.costPrice ?? r.cost_price ?? r.cost ?? 0),
          sellingPrice,
          vatRate: resolvedVat,
          ...importFlags(r),
          serialKind: importSerialKind(r.serialKind ?? r.serial_kind ?? r.unitNumber) || "serial",
          reorderLevel: Number(r.reorderLevel ?? r.reorder_level ?? 0),
          description: String(r.description || "").trim(),
        },
      });
    });

    if (toInsert.length) {
      try {
        const inserted = await InvProduct.insertMany(toInsert.map((r) => r.doc), { ordered: false });
        results.created += inserted.length;
      } catch (bulkErr) {
        const insertedDocs = bulkErr.insertedDocs || [];
        results.created += insertedDocs.length;
        const writeErrors = bulkErr.writeErrors || [];
        if (writeErrors.length) {
          for (const we of writeErrors) {
            const row = toInsert[we.index];
            const code = we.code ?? we.err?.code;
            const reason = code === 11000 ? "Duplicate SKU" : (we.errmsg || we.err?.errmsg || "Insert failed");
            results.errors.push({ row: row?.rowNum, name: row?.name, reason });
            results.skipped++;
          }
        } else {
          for (const row of toInsert) {
            results.errors.push({ row: row.rowNum, name: row.name, reason: bulkErr.message || "Insert failed" });
            results.skipped++;
          }
        }
      }
    }

    res.status(201).json({ success: true, ...results });
  } catch (err) {
    next(err);
  }
};

// Lookup by barcode or SKU — used by POS scanner
export const lookupProduct = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const q = String(req.query.q || "").trim();
    if (!q) throw createError(400, "Search query is required");

    const product = await InvProduct.findOne({
      business,
      active: true,
      ...(req.query.pos === "1" ? { sellOnPos: { $ne: false } } : {}),
      $or: [{ barcode: q }, { sku: q.toUpperCase() }],
    })
      .populate("category", "name")
      .lean();

    if (!product) throw createError(404, "Product not found");
    res.json({ success: true, data: product });
  } catch (err) {
    next(err);
  }
};
