import mongoose from "mongoose";
import InvStockTake, { UNCOUNTED_RULES } from "../models/InvStockTake.js";
import InvStockLevel from "../models/InvStockLevel.js";
import InvProduct from "../models/InvProduct.js";
import InvCategory from "../models/InvCategory.js";
import { createError } from "../../../utils/error.js";
import {
  resolveActiveBusinessId,
  currentUserId,
  escapeRegex,
  dayRangeFilter,
  nextSequenceNumber,
} from "../services/inventoryScope.js";
import { postStockEntries, runInvTransaction, getMultiProductBalances, ensureBusinessSeeded } from "../services/stockLedger.js";
import { cleanSerials, serialsInStock, normalizeScanned } from "../services/stockSerials.js";
import { postStockAdjustmentLedger, refreshInvBalances } from "../services/inventoryAccountingService.js";
import { assertOwnedRefs } from "../services/ownership.js";
import { logAuditEvent } from "../../../utils/auditLogger.js";

// ─── Stock take (full physical count) ───────────────────────────────────────────────────────
// start   snapshot every active stock-tracked product at one location (optionally one category)
// count   save counted quantities as often as needed; products missing from the snapshot can be added
// post    ONE transaction: each counted line becomes an "adjustment" entry of (counted − on hand NOW),
//         booked Dr/Cr 1300 vs 5010 at the average cost; the take is marked posted. On hand at posting
//         (not at the snapshot) is the baseline, so a sale rung up mid-count isn't adjusted away twice.
// cancel  only while counting; nothing was ever posted, so nothing to undo.

const roundQty = (n) => Math.round(Number(n) * 1000) / 1000;
const round2 = (n) => Math.round(Number(n) * 100) / 100;
const isId = (v) => mongoose.Types.ObjectId.isValid(String(v || ""));
const isDupKey = (err) => err?.code === 11000 || /E11000/.test(String(err?.message || ""));

const populateTake = (q) =>
  q
    .populate("location", "name type")
    .populate("category", "name")
    .populate("createdBy", "name username surname otherNames")
    .populate("postedBy", "name username surname otherNames")
    .populate("cancelledBy", "name username surname otherNames");

const parseCount = (v) => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) throw createError(400, "Counted quantities must be zero or more");
  return roundQty(n);
};

const productLine = (p, onHand) => ({
  product: p._id,
  productName: p.name || "",
  sku: p.sku || "",
  barcode: p.barcode || "",
  unitOfMeasure: p.unitOfMeasure || "pcs",
  expectedQty: roundQty(onHand ?? 0),
  countedQty: null,
  unitCost: Number(p.costPrice) || 0,
  serialized: !!p.serialized, // serial-tracked: count by scanning units
});

export const listStockTakes = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const filter = { business };
    if (req.query.status) filter.status = String(req.query.status).trim();
    if (isId(req.query.location)) filter.location = String(req.query.location);
    if (req.query.search) filter.takeNumber = new RegExp(escapeRegex(String(req.query.search).trim()), "i");
    const dayRange = dayRangeFilter({ date: req.query.date, from: req.query.from, to: req.query.to });
    if (dayRange) filter.startedAt = dayRange;

    const limit = Math.min(Math.max(Number(req.query.limit || 30), 1), 1000);
    const page = Math.max(Number(req.query.page || 1), 1);
    const skip = (page - 1) * limit;

    const aggMatch = { ...filter, business: new mongoose.Types.ObjectId(String(business)) };
    if (typeof aggMatch.location === "string") aggMatch.location = new mongoose.Types.ObjectId(aggMatch.location);

    const [takes, total, [agg]] = await Promise.all([
      populateTake(InvStockTake.find(filter).select("-lines"))
        .sort({ startedAt: -1, _id: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      InvStockTake.countDocuments(filter),
      InvStockTake.aggregate([
        { $match: aggMatch },
        { $group: {
          _id: null,
          counting: { $sum: { $cond: [{ $eq: ["$status", "counting"] }, 1, 0] } },
          posted: { $sum: { $cond: [{ $eq: ["$status", "posted"] }, 1, 0] } },
        } },
      ]),
    ]);
    const summary = { counting: agg?.counting || 0, posted: agg?.posted || 0 };

    res.json({ success: true, data: takes, total, page, pages: Math.max(1, Math.ceil(total / limit)), summary });
  } catch (err) {
    next(err);
  }
};

// One take with its lines. While counting, each line also carries currentQty — on hand right now —
// which is what posting will measure the count against.
export const getStockTake = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const take = await populateTake(InvStockTake.findOne({ _id: req.params.id, business })).lean();
    if (!take) throw createError(404, "Stock take not found");
    if (take.status === "counting" && take.lines.length) {
      const balances = await getMultiProductBalances(business, String(take.location._id || take.location), take.lines.map((l) => String(l.product)));
      for (const l of take.lines) l.currentQty = balances[String(l.product)] ?? 0;
    }
    res.json({ success: true, data: take });
  } catch (err) {
    next(err);
  }
};

export const createStockTake = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const { location, category, notes } = req.body;
    if (!isId(location)) throw createError(400, "Valid location is required");
    if (category && !isId(category)) throw createError(400, "Invalid category");
    const uncountedRule = req.body.uncountedRule || "skip";
    if (!UNCOUNTED_RULES.includes(uncountedRule)) throw createError(400, "uncountedRule must be skip or zero");

    await assertOwnedRefs(business, { locations: [location] });
    if (category && !(await InvCategory.exists({ _id: category, business }))) throw createError(404, "Category not found");
    if (await InvStockTake.exists({ business, location, status: "counting" })) {
      throw createError(409, "This location already has a stock take being counted — post or cancel it first");
    }

    const productFilter = { business, active: true, trackStock: true };
    if (category) productFilter.category = category;
    const products = await InvProduct.find(productFilter)
      .select("name sku barcode unitOfMeasure costPrice serialized")
      .sort({ name: 1 })
      .lean();
    if (!products.length) throw createError(400, "No active stock-tracked products to count");
    const balances = await getMultiProductBalances(business, String(location), products.map((p) => String(p._id)));

    const takeNumber = await nextSequenceNumber(business, "stock_take", "STK");
    let take;
    try {
      take = await InvStockTake.create({
        business,
        takeNumber,
        location: String(location),
        category: category ? String(category) : null,
        status: "counting",
        uncountedRule,
        lines: products.map((p) => productLine(p, balances[String(p._id)])),
        startedAt: new Date(),
        notes: notes ? String(notes).trim() : "",
        createdBy: userId,
        updatedBy: userId,
      });
    } catch (err) {
      if (isDupKey(err) && /one_open_take_per_location/.test(String(err?.message || ""))) {
        throw createError(409, "This location already has a stock take being counted — post or cancel it first");
      }
      throw err;
    }

    logAuditEvent({
      req, company: business, actor: { id: userId },
      action: "inventory.stock_take.start",
      category: "inventory",
      severity: "info",
      targetType: "InvStockTake",
      targetId: take._id,
      targetName: take.takeNumber,
      message: `Started stock take ${take.takeNumber} (${take.lines.length} products)`,
      metadata: { location: String(location), category: category ? String(category) : null },
    });

    res.status(201).json({ success: true, data: take });
  } catch (err) {
    next(err);
  }
};

// Save progress: { counts: { [productId]: qty | null }, notes?, uncountedRule?, lineNotes?: { [productId]: text } }.
// A product not on the take yet is added (expected = what is on hand now, usually 0).
export const saveStockTakeCounts = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const take = await InvStockTake.findOne({ _id: req.params.id, business });
    if (!take) throw createError(404, "Stock take not found");
    if (take.status !== "counting") throw createError(400, "Only a stock take being counted can be changed");

    const counts = req.body.counts && typeof req.body.counts === "object" ? req.body.counts : {};
    const lineNotes = req.body.lineNotes && typeof req.body.lineNotes === "object" ? req.body.lineNotes : {};
    const byProduct = new Map(take.lines.map((l) => [String(l.product), l]));

    // serial-tracked products: { serials: { [productId]: ["SN1", ...] } } — the scanned units ARE the count
    const serialCounts = req.body.serials && typeof req.body.serials === "object" ? req.body.serials : {};
    for (const [id, list] of Object.entries(serialCounts)) if (!(id in counts)) counts[id] = cleanSerials(list).length;
    const ids = Object.keys(counts);
    for (const id of ids) if (!isId(id)) throw createError(400, "Invalid product id");
    const parsed = new Map(ids.map((id) => [id, parseCount(counts[id])]));

    const newIds = ids.filter((id) => !byProduct.has(id));
    if (newIds.length) {
      const products = await InvProduct.find({ _id: { $in: newIds }, business })
        .select("name sku barcode unitOfMeasure costPrice trackStock serialized")
        .lean();
      if (products.length !== newIds.length) throw createError(404, "Product not found");
      const untracked = products.find((p) => !p.trackStock);
      if (untracked) throw createError(400, `${untracked.name} is not stock-tracked`);
      const balances = await getMultiProductBalances(business, String(take.location), newIds);
      for (const p of products) {
        take.lines.push(productLine(p, balances[String(p._id)]));
        byProduct.set(String(p._id), take.lines[take.lines.length - 1]);
      }
    }

    for (const [id, qty] of parsed) byProduct.get(id).countedQty = qty;
    for (const [id, list] of Object.entries(serialCounts)) {
      const line = byProduct.get(String(id));
      if (!line) continue;
      const serials = cleanSerials(list);
      if (new Set(serials).size !== serials.length) throw createError(400, "A serial number was scanned twice");
      line.countedSerials = serials;
      line.countedQty = serials.length;
    }
    for (const [id, text] of Object.entries(lineNotes)) {
      const line = byProduct.get(String(id));
      if (line) line.notes = String(text || "").trim().slice(0, 300);
    }
    if (req.body.notes !== undefined) take.notes = String(req.body.notes || "").trim();
    if (req.body.uncountedRule !== undefined) {
      if (!UNCOUNTED_RULES.includes(req.body.uncountedRule)) throw createError(400, "uncountedRule must be skip or zero");
      take.uncountedRule = req.body.uncountedRule;
    }
    take.updatedBy = userId;
    await take.save();

    res.json({ success: true, data: take });
  } catch (err) {
    next(err);
  }
};

export const postStockTake = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    await ensureBusinessSeeded(business); // a missing stock row then means zero on hand

    const { take, touched, units } = await runInvTransaction(async (txn) => {
      const take = await InvStockTake.findOne({ _id: req.params.id, business }).session(txn);
      if (!take) throw createError(404, "Stock take not found");
      if (take.status !== "counting") throw createError(400, `This stock take is already ${take.status}`);
      if (req.body?.uncountedRule !== undefined) {
        if (!UNCOUNTED_RULES.includes(req.body.uncountedRule)) throw createError(400, "uncountedRule must be skip or zero");
        take.uncountedRule = req.body.uncountedRule;
      }
      const zeroUncounted = take.uncountedRule === "zero";
      if (!zeroUncounted && !take.lines.some((l) => l.countedQty !== null && l.countedQty !== undefined)) {
        throw createError(400, "Nothing has been counted yet");
      }

      const location = String(take.location);
      const productIds = take.lines.map((l) => l.product);
      // one after the other: a transaction session can't run operations in parallel
      const levels = await InvStockLevel.find({ business, location, product: { $in: productIds } }).select("product qty").session(txn).lean();
      const products = await InvProduct.find({ _id: { $in: productIds }, business }).select("name sku barcode costPrice serialized serialKind trackStock").session(txn).lean();
      const onHand = new Map(levels.map((l) => [String(l.product), roundQty(l.qty)]));
      const avgCost = new Map(products.map((p) => [String(p._id), Number(p.costPrice) || 0]));
      const serialProducts = new Map(products.filter((p) => p.serialized && p.trackStock !== false).map((p) => [String(p._id), p]));

      const work = [];
      for (const line of take.lines) {
        const pid = String(line.product);
        const now = onHand.get(pid) ?? 0;
        line.expectedAtPost = now;
        line.unitCost = avgCost.get(pid) ?? line.unitCost;
        const counted = line.countedQty ?? (zeroUncounted ? 0 : null);
        if (counted === null) { line.variance = null; line.varianceValue = null; continue; }
        if (line.countedQty === null || line.countedQty === undefined) line.countedQty = 0;
        const diff = roundQty(counted - now);
        line.variance = diff;
        line.varianceValue = 0;
        const sp = serialProducts.get(pid);
        if (sp) {
          // serial-tracked: the units on the books here vs the units scanned — missing ones go out,
          // unexpected ones come in (both by serial), even when the totals happen to match
          const scanned = line.countedSerials;
          if (!scanned && line.countedQty !== null && line.countedQty !== undefined && counted !== now && counted !== 0) {
            throw createError(400, `Scan the serial numbers of ${sp.name} on the shelf (a typed count isn't enough)`);
          }
          if (!scanned && counted === now) continue;
          const books = await serialsInStock(business, location, pid, { session: txn });
          // a dual-SIM phone may have been scanned by IMEI 2: compare by the unit's number (IMEI 1)
          const shelf = scanned ? await normalizeScanned({ business, p: sp, list: scanned, session: txn }) : [];
          const seen = new Set(shelf);
          if (seen.size !== shelf.length) throw createError(400, `${sp.name}: one phone was scanned twice (both of its IMEIs?)`);
          const onBooks = new Set(books);
          const missing = books.filter((x) => !seen.has(x));
          const found = shelf.filter((x) => !onBooks.has(x));
          if (missing.length) work.push({ line, diff: -missing.length, serials: missing });
          if (found.length) work.push({ line, diff: found.length, serials: found });
          continue;
        }
        if (diff !== 0) work.push({ line, diff });
      }

      const notes = `Stock take ${take.takeNumber}`;
      const saved = await postStockEntries(
        work.map(({ line, diff, serials }) => ({
          business,
          location,
          product: String(line.product),
          type: "adjustment",
          qty: diff,
          // stock found comes in at the average cost; stock missing leaves at it (engine rule)
          unitCost: diff > 0 ? Number(line.unitCost) || 0 : undefined,
          serials: serials || [],
          reference: take.takeNumber,
          notes,
          createdBy: userId,
        })),
        { session: txn }
      );

      const touched = [];
      let units = 0;
      for (let i = 0; i < saved.length; i += 1) {
        const entry = saved[i];
        const { line } = work[i];
        line.varianceValue = round2(Number(line.varianceValue || 0) + (entry.qty > 0 ? 1 : -1) * Number(entry.totalCost || 0));
        units += Math.abs(entry.qty);
        touched.push(...(await postStockAdjustmentLedger({ businessId: business, stockEntry: entry, userId, session: txn })));
      }

      take.adjustedCount = new Set(work.map((w) => String(w.line.product))).size;
      take.varianceValue = round2(take.lines.reduce((s, l) => s + (Number(l.varianceValue) || 0), 0));
      take.status = "posted";
      take.postedAt = new Date();
      take.postedBy = userId;
      take.updatedBy = userId;
      await take.save({ session: txn });
      return { take, touched, units };
    });

    await refreshInvBalances(business, touched);

    logAuditEvent({
      req, company: business, actor: { id: userId },
      action: "inventory.stock_take.post",
      category: "inventory",
      severity: "important",
      targetType: "InvStockTake",
      targetId: take._id,
      targetName: take.takeNumber,
      message: `Posted stock take ${take.takeNumber}: ${take.adjustedCount} line(s) adjusted, ${roundQty(units)} unit(s), value ${take.varianceValue}`,
      metadata: { location: String(take.location), adjustedCount: take.adjustedCount, varianceValue: take.varianceValue },
    });

    res.json({ success: true, data: take });
  } catch (err) {
    next(err);
  }
};

export const cancelStockTake = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const take = await InvStockTake.findOneAndUpdate(
      { _id: req.params.id, business, status: "counting" },
      { $set: { status: "cancelled", cancelledAt: new Date(), cancelledBy: userId, updatedBy: userId } },
      { new: true }
    ).select("-lines");
    if (!take) {
      const exists = await InvStockTake.findOne({ _id: req.params.id, business }).select("status").lean();
      if (!exists) throw createError(404, "Stock take not found");
      throw createError(400, `This stock take is already ${exists.status}`);
    }

    logAuditEvent({
      req, company: business, actor: { id: userId },
      action: "inventory.stock_take.cancel",
      category: "inventory",
      severity: "info",
      targetType: "InvStockTake",
      targetId: take._id,
      targetName: take.takeNumber,
      message: `Cancelled stock take ${take.takeNumber}`,
    });

    res.json({ success: true, data: take });
  } catch (err) {
    next(err);
  }
};
