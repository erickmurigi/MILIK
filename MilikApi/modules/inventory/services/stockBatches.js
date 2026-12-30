import InvBatch from "../models/InvBatch.js";
import InvStockLevel from "../models/InvStockLevel.js";
import { createError } from "../../../utils/error.js";

// ─── Batch numbers and expiry dates ──────────────────────────────────────────────────────────
// For products with trackBatches on, postStockEntries (stockLedger.js) calls into here inside its
// transaction so every stock move also moves batch quantities (InvBatch). Batches only split the
// quantity — cost stays the weighted average and the books don't change.
//
// Rules
//   in   an entry names its batch (`batch` + `expiryDate`, or `batches: [{ batchNumber, expiryDate, qty }]`
//        to put stock back exactly where it came from). Without one it goes to the unbatched bucket ("")
//        — unless the entry has `requireBatch` (goods received, opening stock), then it is refused.
//   out  an entry that names batches takes from exactly those; otherwise FEFO: unbatched stock first
//        (it is the oldest — on hand before tracking started, or found in a count), then earliest
//        expiry, then oldest received; batches without an expiry go after dated ones.
//        `blockExpired` (till sales) refuses to sell from an expired batch.
//   Every entry of a batch-tracked product gets `batchAllocations` [{ batchNumber, expiryDate, qty }]
//   so a void, return or transfer can put the stock back into the same batches.
//
// Legacy stock: the first time a batch-tracked product moves at a location, whatever its stock level
// holds beyond its batches is put in the unbatched bucket (and anything the batches hold beyond the
// level — stock that moved while tracking was off — is taken out FEFO), so batches always add up to
// the stock level and turning tracking on never breaks existing stock.

const roundQty = (n) => Math.round(Number(n) * 1000) / 1000;
const EPS = 1e-9;
const pairKey = (location, product) => `${location}:${product}`;

/** Start of today (UTC) — a batch is expired once its expiry date is before today. */
export const startOfToday = (now = new Date()) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
export const isExpired = (expiryDate, now = new Date()) => !!expiryDate && new Date(expiryDate) < startOfToday(now);
export const fmtDate = (d) => {
  if (!d) return "";
  const x = new Date(d);
  return `${String(x.getUTCDate()).padStart(2, "0")}/${String(x.getUTCMonth() + 1).padStart(2, "0")}/${x.getUTCFullYear()}`;
};
export const batchLabel = (batchNumber) => batchNumber || "Unbatched";

/** FEFO order: unbatched first, then earliest expiry, then no expiry, then oldest received. */
export const fefoSort = (a, b) => {
  if (!a.batchNumber !== !b.batchNumber) return a.batchNumber ? 1 : -1;
  const ea = a.expiryDate ? new Date(a.expiryDate).getTime() : Infinity;
  const eb = b.expiryDate ? new Date(b.expiryDate).getTime() : Infinity;
  if (ea !== eb) return ea - eb;
  return new Date(a.receivedAt || 0).getTime() - new Date(b.receivedAt || 0).getTime();
};

const cleanDate = (v) => {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};

/**
 * Picks `qty` out of earlier allocations (a sale line's or transfer line's `batches`), skipping what
 * `used(a)` says is already spent. Stock that can't be matched (allocations missing — e.g. the product
 * was batch-tracked after the sale) goes to the unbatched bucket. `fromEnd` walks the last allocation
 * first. Returns [{ batchNumber, expiryDate, qty, index }] (index = -1 for the unbatched remainder).
 */
export const pickFromAllocations = (allocs = [], qty, { used = () => 0, fromEnd = false } = {}) => {
  const out = [];
  let left = roundQty(qty);
  const order = (allocs || []).map((a, index) => ({ a, index }));
  if (fromEnd) order.reverse();
  for (const { a, index } of order) {
    if (left <= EPS) break;
    const free = roundQty(Number(a.qty || 0) - Number(used(a) || 0));
    if (free <= EPS) continue;
    const take = roundQty(Math.min(free, left));
    out.push({ batchNumber: a.batchNumber || "", expiryDate: a.expiryDate || null, qty: take, index });
    left = roundQty(left - take);
  }
  if (left > EPS && out.length) out.push({ batchNumber: "", expiryDate: null, qty: left, index: -1 });
  return out;
};

const batchedRows = (rows, productMap) =>
  rows.filter((r) => {
    const p = productMap.get(r.product);
    return p && p.trackBatches && p.trackStock !== false;
  });

/**
 * Before the stock level moves: makes each touched batch-tracked (location, product)'s batches add up
 * to its stock level (see "Legacy stock" above).
 */
export const syncBatchBuckets = async ({ business, rows, productMap, session }) => {
  const mine = batchedRows(rows, productMap);
  if (!mine.length) return;
  const pairs = [...new Map(mine.map((r) => [pairKey(r.location, r.product), r])).values()];
  const or = pairs.map((p) => ({ location: p.location, product: p.product }));
  // one after the other: both run on the caller's transaction, and a session can't run operations in parallel
  const levels = await InvStockLevel.find({ business, $or: or }).select("location product qty").session(session).lean();
  const batches = await InvBatch.find({ business, $or: or }).select("location product batchNumber expiryDate receivedAt qtyOnHand").session(session).lean();
  const levelOf = new Map(levels.map((l) => [pairKey(l.location, l.product), roundQty(l.qty)]));
  const byPair = new Map();
  for (const b of batches) {
    const k = pairKey(b.location, b.product);
    if (!byPair.has(k)) byPair.set(k, []);
    byPair.get(k).push(b);
  }
  for (const p of pairs) {
    const k = pairKey(p.location, p.product);
    const list = byPair.get(k) || [];
    const sum = roundQty(list.reduce((s, b) => s + Number(b.qtyOnHand || 0), 0));
    let diff = roundQty((levelOf.get(k) ?? 0) - sum);
    if (diff === 0) continue;
    if (diff < 0) {
      // batches hold more than the shelf: stock left while tracking was off — take it out FEFO
      for (const b of list.filter((x) => x.qtyOnHand > 0).sort(fefoSort)) {
        if (diff >= -EPS) break;
        const take = roundQty(Math.min(b.qtyOnHand, -diff));
        await InvBatch.updateOne({ _id: b._id }, { $inc: { qtyOnHand: -take } }, { session });
        diff = roundQty(diff + take);
      }
      if (diff === 0) continue;
    }
    await InvBatch.updateOne(
      { business, location: p.location, product: p.product, batchNumber: "" },
      { $inc: { qtyOnHand: diff }, $setOnInsert: { receivedAt: new Date(0), expiryDate: null } },
      { upsert: true, session }
    );
  }
};

const addToBatch = async ({ business, r, batchNumber, expiryDate, qty, session }) => {
  const set = batchNumber && expiryDate ? { expiryDate } : {};
  const doc = await InvBatch.findOneAndUpdate(
    { business, location: r.location, product: r.product, batchNumber },
    {
      $inc: { qtyOnHand: qty },
      ...(Object.keys(set).length ? { $set: set } : {}),
      $setOnInsert: { receivedAt: batchNumber ? new Date() : new Date(0), ...(Object.keys(set).length ? {} : { expiryDate: null }) },
    },
    { upsert: true, new: true, session }
  ).lean();
  return { batchNumber, expiryDate: doc?.expiryDate || null, qty };
};

const takeFromBatch = async ({ business, r, batchNumber, qty, allowNegative, name, session }) => {
  const filter = { business, location: r.location, product: r.product, batchNumber };
  if (!allowNegative) filter.qtyOnHand = { $gte: qty - EPS };
  const doc = await InvBatch.findOneAndUpdate(filter, { $inc: { qtyOnHand: -qty } }, { new: true, session }).lean();
  if (!doc) {
    const have = await InvBatch.findOne({ business, location: r.location, product: r.product, batchNumber }).select("qtyOnHand").session(session).lean();
    throw createError(409, `Batch ${batchLabel(batchNumber)} of ${name} has only ${roundQty(have?.qtyOnHand ?? 0)} left, needed: ${qty}`);
  }
  return { batchNumber, expiryDate: doc.expiryDate || null, qty };
};

/**
 * After the stock level moves: moves the batches for every batch-tracked row and sets
 * r.batchAllocations / r.batch / r.expiryDate on it (written to the stock entry).
 */
export const moveBatches = async ({ business, rows, productMap, session, allowNegative = false }) => {
  for (const r of batchedRows(rows, productMap)) {
    const name = productMap.get(r.product)?.name || "this product";
    const q = Math.abs(r.qty);
    const named = Array.isArray(r.batches) && r.batches.length
      ? r.batches.map((b) => ({ batchNumber: String(b.batchNumber || "").trim(), expiryDate: cleanDate(b.expiryDate), qty: roundQty(Math.abs(Number(b.qty))) }))
      : String(r.batch || "").trim()
        ? [{ batchNumber: String(r.batch).trim(), expiryDate: cleanDate(r.expiryDate), qty: q }]
        : null;
    if (named) {
      if (named.some((b) => !(b.qty > 0))) throw createError(400, `Batch quantities for ${name} must be more than zero`);
      const total = roundQty(named.reduce((s, b) => s + b.qty, 0));
      if (Math.abs(total - q) > 0.0005) throw createError(400, `Batch quantities for ${name} add up to ${total}, not ${q}`);
    }

    const allocs = [];
    if (r.qty > 0) {
      if (!named && r.requireBatch) throw createError(400, `Enter the batch number for ${name}`);
      for (const b of named || [{ batchNumber: "", expiryDate: null, qty: q }]) {
        allocs.push(await addToBatch({ business, r, batchNumber: b.batchNumber, expiryDate: b.batchNumber ? b.expiryDate : null, qty: b.qty, session }));
      }
    } else if (named) {
      for (const b of named) allocs.push(await takeFromBatch({ business, r, batchNumber: b.batchNumber, qty: b.qty, allowNegative, name, session }));
    } else {
      // FEFO
      const list = (await InvBatch.find({ business, location: r.location, product: r.product, qtyOnHand: { $gt: 0 } })
        .select("batchNumber expiryDate receivedAt qtyOnHand").session(session).lean()).sort(fefoSort);
      const usable = r.blockExpired ? list.filter((b) => !isExpired(b.expiryDate)) : list;
      if (r.blockExpired) {
        const free = roundQty(usable.reduce((s, b) => s + b.qtyOnHand, 0));
        if (free + EPS < q) {
          const stale = list.find((b) => isExpired(b.expiryDate));
          throw Object.assign(
            createError(409, `${name} batch ${batchLabel(stale?.batchNumber)} expired on ${fmtDate(stale?.expiryDate)} — it cannot be sold. Only ${free} in date.`),
            { data: { code: "BATCH_EXPIRED", product: r.product, batchNumber: stale?.batchNumber || "", expiryDate: stale?.expiryDate || null } }
          );
        }
      }
      let left = q;
      for (const b of usable) {
        if (left <= EPS) break;
        const take = roundQty(Math.min(b.qtyOnHand, left));
        allocs.push(await takeFromBatch({ business, r, batchNumber: b.batchNumber, qty: take, allowNegative, name, session }));
        left = roundQty(left - take);
      }
      // only with allowNegative (or a stale bucket): the shortfall comes off the unbatched bucket
      if (left > EPS) {
        await InvBatch.updateOne(
          { business, location: r.location, product: r.product, batchNumber: "" },
          { $inc: { qtyOnHand: -left }, $setOnInsert: { receivedAt: new Date(0), expiryDate: null } },
          { upsert: true, session }
        );
        allocs.push({ batchNumber: "", expiryDate: null, qty: left });
      }
    }

    // merge repeats (same batch twice) and stamp the entry
    const merged = [];
    for (const a of allocs) {
      const hit = merged.find((m) => m.batchNumber === a.batchNumber);
      if (hit) hit.qty = roundQty(hit.qty + a.qty);
      else merged.push({ ...a });
    }
    r.batchAllocations = merged;
    r.batch = merged.map((a) => batchLabel(a.batchNumber)).join(", ");
    const dated = merged.map((a) => a.expiryDate).filter(Boolean).map((d) => new Date(d));
    r.expiryDate = dated.length ? new Date(Math.min(...dated.map((d) => d.getTime()))) : null;
  }
};
