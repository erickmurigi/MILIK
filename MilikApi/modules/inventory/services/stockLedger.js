import mongoose from "mongoose";
import InvStockEntry from "../models/InvStockEntry.js";
import InvStockLevel from "../models/InvStockLevel.js";
import InvProduct from "../models/InvProduct.js";
import InvStockTransfer from "../models/InvStockTransfer.js";
import { createError } from "../../../utils/error.js";
import { syncBatchBuckets, moveBatches } from "./stockBatches.js";
import { checkSerialRows, moveSerials } from "./stockSerials.js";

// ─── The stock engine ────────────────────────────────────────────────────────────────────────
// Every stock movement in the module goes through postStockEntries. In ONE transaction it:
//   1. checks and moves the running stock figure (InvStockLevel), refusing to take more than is on
//      hand, so two tills can never both sell the last unit;
//   2. keeps each product's cost as a weighted average (costPrice), the way QuickBooks/Xero value
//      stock: a delivery blends its cost into what's on hand, everything going out leaves at that
//      average;
//   3. writes the history rows (InvStockEntry).
// Callers that also post accounting entries or save a document pass their own `session`, so the
// stock, the cost, the books and the document all commit together or not at all.

const VALID_TYPES = new Set([
  "purchase", "sale", "return", "transfer_out", "transfer_in",
  "adjustment", "writeoff", "opening",
]);

// How an entry treats the weighted-average cost:
//   in         stock arriving at its own unitCost — blended into the average
//   out        stock leaving — always at the current average (the caller's unitCost is ignored)
//   reverse_in undoing an earlier arrival (a cancelled delivery) at that arrival's unitCost
//   carry      moving between locations — the average doesn't change
const COST_MODES = new Set(["in", "out", "reverse_in", "carry"]);
const defaultCostMode = (type, qty) => {
  if (type === "transfer_in" || type === "transfer_out") return "carry";
  return qty > 0 ? "in" : "out";
};

const oid = (v) => new mongoose.Types.ObjectId(String(v));
const roundQty = (n) => Math.round(Number(n) * 1000) / 1000;
const roundCost = (n) => Math.round(Number(n) * 10000) / 10000;
const round2 = (n) => Math.round(Number(n) * 100) / 100;
const pairKey = (location, product) => `${location}:${product}`;

const isStockLevelDupKey = (err) =>
  (err?.code === 11000 || /E11000/.test(String(err?.message || ""))) && /invstocklevel|invbatch/i.test(String(err?.message || ""));

/**
 * Runs fn(session) in one MongoDB transaction. withTransaction already retries write conflicts;
 * this also retries the rare duplicate-key race when two requests create the same stock row at once
 * (the loser re-runs and finds the winner's row).
 */
export const runInvTransaction = async (fn, { retries = 3 } = {}) => {
  for (let attempt = 1; ; attempt += 1) {
    const session = await mongoose.startSession();
    try {
      let out;
      await session.withTransaction(async () => {
        // which businesses had complete running rows BEFORE this attempt's snapshot (see companyOnHand)
        session.invSeeded = new Set(seededBusinesses);
        out = await fn(session);
      });
      return out;
    } catch (err) {
      if (attempt < retries && isStockLevelDupKey(err)) continue;
      throw err;
    } finally {
      await session.endSession();
    }
  }
};

// Sums a pair's history into a new running row, inside the caller's transaction.
const seedLevel = async (business, location, product, session) => {
  const [row] = await InvStockEntry.aggregate([
    { $match: { business: oid(business), location: oid(location), product: oid(product) } },
    { $group: { _id: null, qty: { $sum: "$qty" } } },
  ]).session(session);
  await InvStockLevel.create([{ business, location, product, qty: roundQty(row?.qty ?? 0) }], { session });
};

/**
 * Posts stock movements and returns the saved entries, in input order.
 * qty > 0 = stock in, qty < 0 = stock out. Each entry may set `costMode` (see COST_MODES).
 * Pass `session` to join the caller's transaction; without one the call runs its own.
 * `allowNegative` lets a movement take stock below zero (never used for sales).
 * Batch-tracked products (trackBatches) also take per entry: `batch` + `expiryDate`, or
 * `batches: [{ batchNumber, expiryDate, qty }]`, `requireBatch` and `blockExpired` (stockBatches.js);
 * the saved entry carries `batchAllocations`.
 * Serial-tracked products (serialized) take `serials: [..]` per entry, exactly |qty| of them
 * (stockSerials.js); the saved entry carries them.
 */
export const postStockEntries = async (entries = [], { session = null, allowNegative = false } = {}) => {
  if (!entries.length) return [];
  if (!session) return runInvTransaction((s) => postStockEntries(entries, { session: s, allowNegative }));

  const business = entries[0].business;
  const rows = entries.map((e) => {
    if (!VALID_TYPES.has(e.type)) throw createError(400, `Invalid stock entry type: ${e.type}`);
    const qty = roundQty(e.qty);
    if (!Number.isFinite(qty) || qty === 0) throw createError(400, "Stock entry qty cannot be zero");
    if (String(e.business) !== String(business)) throw createError(400, "Stock entries must belong to one business");
    const costMode = e.costMode || defaultCostMode(e.type, qty);
    if (!COST_MODES.has(costMode)) throw createError(400, `Invalid cost mode: ${costMode}`);
    if (costMode === "in" && qty < 0) throw createError(400, "Stock arriving must have a positive qty");
    if ((costMode === "out" || costMode === "reverse_in") && qty > 0) throw createError(400, "Stock leaving must have a negative qty");
    return { ...e, qty, costMode, location: String(e.location), product: String(e.product) };
  });

  // Products, with the current average cost, read inside the transaction.
  const productIds = [...new Set(rows.map((r) => r.product))];
  const products = await InvProduct.find({ _id: { $in: productIds }, business }).select("name sku barcode costPrice trackStock trackBatches serialized serialKind").session(session);
  const productMap = new Map(products.map((p) => [String(p._id), p]));
  for (const id of productIds) if (!productMap.has(id)) throw createError(404, `Product ${id} not found`);
  // A service keeps no stock: it must never gain a stock figure or a cost in Inventory. Returns are the
  // one exception — a unit sold while the item was still stock-kept can come back after the switch.
  for (const r of rows) {
    const p = productMap.get(r.product);
    if (p.trackStock === false && r.type !== "return") throw createError(400, `${p.name} is a service — it has no stock to move`);
  }
  checkSerialRows(rows, productMap); // serial-tracked: exactly |qty| serials per entry

  // Make sure every touched (location, product) has its running row.
  const pairs = [...new Map(rows.map((r) => [pairKey(r.location, r.product), r])).values()];
  const existing = await InvStockLevel.find({
    business,
    $or: pairs.map((p) => ({ location: p.location, product: p.product })),
  }).select("location product").session(session).lean();
  const have = new Set(existing.map((l) => pairKey(l.location, l.product)));
  for (const p of pairs) {
    if (!have.has(pairKey(p.location, p.product))) await seedLevel(business, p.location, p.product, session);
  }

  // Batch-tracked products: batches made to add up to the level before it moves (legacy stock).
  await syncBatchBuckets({ business, rows, productMap, session });

  // Company-wide on-hand, needed only to blend an arriving cost into the average.
  const costProducts = [...new Set(rows.filter((r) => r.costMode === "in" || r.costMode === "reverse_in").map((r) => r.product))];
  const onHand = costProducts.length ? await companyOnHand(business, costProducts, session) : new Map();

  // Walk the entries in order, costing each and moving the average.
  const avg = new Map(products.map((p) => [String(p._id), Number(p.costPrice) || 0]));
  for (const r of rows) {
    const current = avg.get(r.product);
    const held = onHand.get(r.product) ?? 0;
    const q = Math.abs(r.qty);
    if (r.costMode === "in") {
      const cost = Math.max(0, Number(r.unitCost) || 0);
      r.unitCost = cost;
      avg.set(r.product, held > 0 ? roundCost((held * current + q * cost) / (held + q)) : roundCost(cost));
      onHand.set(r.product, held + q);
    } else if (r.costMode === "reverse_in") {
      const cost = Math.max(0, Number(r.unitCost) || 0);
      r.unitCost = cost;
      const left = held - q;
      const next = left > 0 ? Math.max(0, roundCost((held * current - q * cost) / left)) : current;
      avg.set(r.product, next);
      onHand.set(r.product, left);
      // The books take back exactly q × cost. What the stock was worth before, less that, less what is
      // left on the shelf at the new average, is value with no stock behind it: units already sold went
      // out at a blended average, and none (or too few) are left to carry the difference. The caller
      // books it to cost of sales so Inventory still equals the stock valuation.
      r.costResidual = round2(held * current - q * cost - Math.max(0, left) * next);
    } else if (r.costMode === "out") {
      r.unitCost = current;
      onHand.set(r.product, held - q);
    } else {
      r.unitCost = r.unitCost !== undefined && r.unitCost !== null ? Math.max(0, Number(r.unitCost) || 0) : current;
    }
  }

  // Move the running figures — a net take is conditional on enough being on hand.
  const net = new Map();
  for (const r of rows) {
    const k = pairKey(r.location, r.product);
    net.set(k, { location: r.location, product: r.product, qty: roundQty((net.get(k)?.qty ?? 0) + r.qty) });
  }
  for (const { location, product, qty } of net.values()) {
    if (qty === 0) continue;
    const filter = { business, location, product };
    if (qty < 0 && !allowNegative) filter.qty = { $gte: -qty };
    const res = await InvStockLevel.updateOne(filter, { $inc: { qty } }, { session });
    if (res.matchedCount === 0) {
      const level = await InvStockLevel.findOne({ business, location, product }).select("qty").session(session).lean();
      const name = productMap.get(product)?.name || "this product";
      throw createError(409, `Not enough stock of ${name}. Available: ${roundQty(level?.qty ?? 0)}, needed: ${-qty}`);
    }
  }

  // Batch quantities move with the level (FEFO out, named batch in) — see stockBatches.js.
  await moveBatches({ business, rows, productMap, session, allowNegative });
  await moveSerials({ business, rows, productMap, session });

  const saved = await InvStockEntry.insertMany(
    rows.map((r) => ({
      business,
      location: r.location,
      product: r.product,
      type: r.type,
      qty: r.qty,
      unitCost: r.unitCost,
      totalCost: round2(Math.abs(r.qty) * r.unitCost),
      reference: String(r.reference || "").trim(),
      purchaseOrder: r.purchaseOrder || null,
      stockTransfer: r.stockTransfer || null,
      posSale: r.posSale || null,
      batch: String(r.batch || "").trim(),
      expiryDate: r.expiryDate || null,
      batchAllocations: r.batchAllocations || [],
      serials: r.serials || [],
      ...(r.serials2?.some(Boolean) ? { serials2: r.serials2 } : {}), // dual-SIM phones: IMEI 2 of each unit
      notes: String(r.notes || "").trim(),
      createdBy: r.createdBy || null,
    })),
    { session, ordered: true }
  );

  for (const p of products) {
    const next = avg.get(String(p._id));
    if (next !== (Number(p.costPrice) || 0)) {
      await InvProduct.updateOne({ _id: p._id }, { $set: { costPrice: next } }, { session });
    }
  }

  // reverse_in only: value left in Inventory with no stock behind it, per entry (see the cost walk)
  saved.costResidual = round2(rows.reduce((s, r) => s + (Math.abs(r.costResidual || 0) >= 0.01 ? r.costResidual : 0), 0));
  return saved;
};

/** Single-entry convenience wrapper — same rules as postStockEntries. */
export const postStockEntry = async ({ session = null, allowNegative = false, ...entry }) => {
  const [saved] = await postStockEntries([entry], { session, allowNegative });
  return saved;
};

// ─── Reading stock ───────────────────────────────────────────────────────────────────────────
// The first read for a business sums its full history into running rows once (per process);
// after that every read is a plain indexed lookup and a missing row means zero.
const seededBusinesses = new Set();

export const ensureBusinessSeeded = async (business) => {
  const key = String(business);
  if (seededBusinesses.has(key)) return;
  const rows = await InvStockEntry.aggregate([
    { $match: { business: oid(business) } },
    { $group: { _id: { location: "$location", product: "$product" }, qty: { $sum: "$qty" } } },
  ]);
  if (rows.length) {
    try {
      await InvStockLevel.bulkWrite(
        rows.map((r) => ({
          updateOne: {
            filter: { business: oid(business), location: r._id.location, product: r._id.product },
            update: { $setOnInsert: { qty: roundQty(r.qty) } },
            upsert: true,
          },
        })),
        { ordered: false }
      );
    } catch (err) {
      // A transaction created the same row a moment earlier — its row already holds the right figure.
      if (!(err?.code === 11000 || /E11000/.test(String(err?.message || "")))) throw err;
    }
  }
  seededBusinesses.add(key);
};

/**
 * productId -> company-wide on hand (every location), read inside `session` when given. Once the business's
 * running rows are known to be complete in this process (ensureBusinessSeeded ran, and every pair touched
 * since got its row from seedLevel), this sums a handful of InvStockLevel rows instead of the product's
 * whole movement history — the delivery hot path stays flat as history grows. Before that it sums the
 * history, exactly as it always did.
 */
export const companyOnHand = async (business, productIds = [], session = null) => {
  const ids = [...new Set(productIds.map(String))].map(oid);
  const out = new Map();
  if (!ids.length) return out;
  // a transaction trusts only what was seeded before it started (its snapshot may predate a seed run)
  const seeded = session?.invSeeded ? session.invSeeded.has(String(business)) : seededBusinesses.has(String(business));
  const Model = seeded ? InvStockLevel : InvStockEntry;
  const q = Model.aggregate([
    { $match: { business: oid(business), product: { $in: ids } } },
    { $group: { _id: "$product", qty: { $sum: "$qty" } } },
  ]);
  // Goods on the road between branches are off every shelf but still the company's stock, still in the
  // Inventory account: a delivery's cost must blend with them too, or the average comes out wrong.
  const road = InvStockTransfer.aggregate([
    { $match: { business: oid(business), status: { $in: ["in_transit", "partially_received"] }, "lines.product": { $in: ids } } },
    { $unwind: "$lines" },
    { $match: { "lines.product": { $in: ids } } },
    { $group: { _id: "$lines.product", qty: { $sum: { $subtract: ["$lines.qtyDispatched", { $ifNull: ["$lines.qtyReceived", 0] }] } } } },
  ]);
  if (session) { q.session(session); road.session(session); }
  // sequential: a transaction session can't run operations in parallel
  for (const t of await q) out.set(String(t._id), Number(t.qty) || 0);
  for (const t of await road) if (Number(t.qty) > 0) out.set(String(t._id), roundQty((out.get(String(t._id)) || 0) + Number(t.qty)));
  return out;
};

/** Test hook: forget which businesses were seeded (the test database is wiped between files). */
export const resetStockSeedCache = () => seededBusinesses.clear();

export const getStockBalance = async (business, location, product) => {
  await ensureBusinessSeeded(business);
  const level = await InvStockLevel.findOne({ business, location, product }).select("qty").lean();
  return roundQty(level?.qty ?? 0);
};

/** productId -> balance for several products in one location. */
export const getMultiProductBalances = async (business, location, productIds = []) => {
  const ids = productIds.filter((id) => mongoose.Types.ObjectId.isValid(String(id)));
  if (!ids.length) return {};
  await ensureBusinessSeeded(business);
  const rows = await InvStockLevel.find({ business, location, product: { $in: ids } }).select("product qty").lean();
  return Object.fromEntries(rows.map((r) => [String(r.product), roundQty(r.qty)]));
};

/** locationId -> productId -> balance, across every location. */
export const getMultiLocationBalances = async (business, productIds = []) => {
  const ids = productIds.filter((id) => mongoose.Types.ObjectId.isValid(String(id)));
  if (!ids.length) return {};
  await ensureBusinessSeeded(business);
  const rows = await InvStockLevel.find({ business, product: { $in: ids } }).select("location product qty").lean();
  const map = {};
  for (const r of rows) {
    const loc = String(r.location);
    (map[loc] ||= {})[String(r.product)] = roundQty(r.qty);
  }
  return map;
};

/** productId -> total on hand across every location (optionally one location). */
export const getProductTotals = async (business, { location = null, productIds = null } = {}) => {
  await ensureBusinessSeeded(business);
  const match = { business: oid(business) };
  if (location) match.location = oid(location);
  if (productIds) match.product = { $in: productIds.map(oid) };
  const rows = await InvStockLevel.aggregate([
    { $match: match },
    { $group: { _id: "$product", qty: { $sum: "$qty" } } },
  ]);
  return new Map(rows.map((r) => [String(r._id), roundQty(r.qty)]));
};

/** Throws 409 if the current balance can't cover requiredQty (a read-only pre-check; the real guard is postStockEntries). */
export const assertSufficientStock = async (business, location, product, requiredQty) => {
  const balance = await getStockBalance(business, location, product);
  if (balance < requiredQty) {
    throw createError(409, `Not enough stock. Available: ${balance}, needed: ${requiredQty}`);
  }
  return balance;
};
