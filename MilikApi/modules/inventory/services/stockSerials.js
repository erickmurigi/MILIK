import InvSerial from "../models/InvSerial.js";
import InvLocation from "../models/InvLocation.js";
import { createError } from "../../../utils/error.js";

// ─── Serial numbers / IMEIs ──────────────────────────────────────────────────────────────────
// For products with `serialized` on, postStockEntries (stockLedger.js) calls moveSerials inside its
// transaction, so every stock move names exactly which units moved:
//   in   each serial becomes "in stock" at the entry's location. A unit already in stock anywhere is
//        refused (the same phone can't be on two shelves); a transfer in only takes units in transit.
//   out  each serial must be in stock at the entry's location. A sale marks it sold (with the sale),
//        a transfer out marks it in transit, anything else (write-off, count, cancelled delivery)
//        marks it removed.
// |qty| must equal the number of serials, so the units in stock always add up to the stock level.
// Cost stays the product's weighted average, as for any other product (QuickBooks/Lightspeed do the same).

/** Trims, upper-cases and drops blanks. */
export const cleanSerials = (list) =>
  (Array.isArray(list) ? list : String(list || "").split(/[\n,;]+/))
    .map((s) => String(s || "").trim().toUpperCase())
    .filter(Boolean);

const outStatus = (type) => (type === "sale" ? "sold" : type === "transfer_out" ? "in_transit" : "removed");

export const isSerialized = (p) => !!(p && p.serialized && p.trackStock !== false);

const locationNames = async (business, ids, session) => {
  const uniq = [...new Set(ids.filter(Boolean).map(String))];
  if (!uniq.length) return new Map();
  const locs = await InvLocation.find({ business, _id: { $in: uniq } }).select("name").session(session).lean();
  return new Map(locs.map((l) => [String(l._id), l.name]));
};

/** Checks every serialized row names the right number of serials (before anything moves). */
export const checkSerialRows = (rows, productMap) => {
  for (const r of rows) {
    const p = productMap.get(r.product);
    if (!isSerialized(p)) { r.serials = []; continue; }
    const serials = cleanSerials(r.serials);
    const need = Math.abs(r.qty);
    if (!Number.isInteger(need)) throw createError(400, `${p.name} is counted in whole units (serial numbers)`);
    if (new Set(serials).size !== serials.length) throw createError(400, `A serial number is listed twice for ${p.name}`);
    if (serials.length !== need) {
      throw createError(400, `${p.name} needs ${need} serial number${need === 1 ? "" : "s"} (${serials.length} entered)`);
    }
    r.serials = serials;
  }
};

/** Moves the units, in entry order, inside the caller's transaction. */
export const moveSerials = async ({ business, rows, productMap, session }) => {
  const mine = rows.filter((r) => isSerialized(productMap.get(r.product)) && r.serials?.length);
  if (!mine.length) return;
  const now = new Date();
  for (const r of mine) {
    const name = productMap.get(r.product)?.name || "this product";
    const existing = await InvSerial.find({ business, product: r.product, serial: { $in: r.serials } })
      .select("serial status location").session(session).lean();
    const bySerial = new Map(existing.map((s) => [s.serial, s]));

    if (r.qty > 0) {
      const inStock = existing.filter((s) => s.status === "in_stock");
      if (inStock.length) {
        const names = await locationNames(business, inStock.map((s) => s.location), session);
        const s = inStock[0];
        throw createError(409, `${name} ${s.serial} is already in stock at ${names.get(String(s.location)) || "another branch"}`);
      }
      if (r.type === "transfer_in") {
        const bad = r.serials.find((x) => bySerial.get(x)?.status !== "in_transit");
        if (bad) throw createError(409, `${name} ${bad} is not on its way here`);
      }
      // one round trip for the whole delivery (50 phones = 1 write, not 50), same upsert per unit
      await InvSerial.bulkWrite(
        r.serials.map((serial) => ({
          updateOne: {
            filter: { business, product: r.product, serial },
            update: {
              $set: { status: "in_stock", location: r.location, lastType: r.type, lastRef: String(r.reference || "") },
              $setOnInsert: { receivedAt: now },
            },
            upsert: true,
          },
        })),
        { session, ordered: true }
      );
    } else {
      const missing = r.serials.find((x) => {
        const s = bySerial.get(x);
        return !s || s.status !== "in_stock" || String(s.location) !== String(r.location);
      });
      if (missing) {
        const s = bySerial.get(missing);
        if (s?.status === "in_stock") {
          const names = await locationNames(business, [s.location], session);
          throw createError(409, `${name} ${missing} is at ${names.get(String(s.location)) || "another branch"}, not here`);
        }
        throw createError(409, s ? `${name} ${missing} is not in stock (${s.status.replace("_", " ")})` : `${name} ${missing} is not in stock`);
      }
      const status = outStatus(r.type);
      await InvSerial.updateMany(
        { business, product: r.product, serial: { $in: r.serials } },
        {
          $set: {
            status, lastType: r.type, lastRef: String(r.reference || ""),
            ...(status === "sold" ? { posSale: r.posSale || null, soldAt: now } : {}),
          },
        },
        { session }
      );
    }
  }
};

/** Marks sold units as returned without putting them back on the shelf (a damaged return). */
export const markSerialsReturned = async ({ business, product, serials, reference, session }) => {
  const list = cleanSerials(serials);
  if (!list.length) return;
  await InvSerial.updateMany(
    { business, product, serial: { $in: list }, status: "sold" },
    { $set: { status: "returned", lastType: "return", lastRef: String(reference || "") } },
    { session }
  );
};

/** The serials of a product in stock at a location, oldest first. */
export const serialsInStock = async (business, location, product, { session = null } = {}) => {
  const q = InvSerial.find({ business, product, location, status: "in_stock" }).select("serial").sort({ receivedAt: 1, serial: 1 });
  if (session) q.session(session);
  return (await q.lean()).map((s) => s.serial);
};
