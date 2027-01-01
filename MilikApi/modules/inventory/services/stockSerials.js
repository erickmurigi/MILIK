import InvSerial from "../models/InvSerial.js";
import InvLocation from "../models/InvLocation.js";
import InvProduct from "../models/InvProduct.js";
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
//
// What identifies a unit is the product's `serialKind`:
//   serial     any serial number (laptops, TVs)
//   imei       one IMEI: 15 digits with a valid check digit (single-SIM phones)
//   dual_imei  two IMEIs (dual-SIM phones). IMEI 1 is the unit's number everywhere (sales, transfers,
//              returns); IMEI 2 is kept on the same unit (`serial2`). A new phone comes in as "IMEI1/IMEI2";
//              after that either IMEI finds it, and is turned into IMEI 1 before anything moves.
// A new unit's number is refused when it is the product's own barcode / SKU (the box barcode scanned by
// mistake). An IMEI belongs to one phone only, whatever the product.

export const SERIAL_KINDS = ["serial", "imei", "dual_imei"];
export const serialKindOf = (p) => (p?.serialKind === "imei" || p?.serialKind === "dual_imei" ? p.serialKind : "serial");

/** Trims, upper-cases and drops blanks. */
export const cleanSerials = (list) =>
  (Array.isArray(list) ? list : String(list || "").split(/[\n,;]+/))
    .map((s) => String(s || "").trim().toUpperCase())
    .filter(Boolean);

/** 15 digits whose last one is the Luhn check digit (every real IMEI). */
export const isImei = (code) => {
  const s = String(code || "");
  if (!/^\d{15}$/.test(s)) return false;
  let sum = 0;
  for (let i = 0; i < 15; i += 1) {
    let d = s.charCodeAt(i) - 48;
    if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return sum % 10 === 0;
};

/** "IMEI1/IMEI2", "IMEI1 | IMEI2" or "IMEI1 IMEI2" → the codes (one when it's a single number). */
export const splitPair = (entry) => String(entry || "").trim().toUpperCase().split(/\s*[/|]\s*|\s+/).filter(Boolean);

const outStatus = (type) => (type === "sale" ? "sold" : type === "transfer_out" ? "in_transit" : "removed");

export const isSerialized = (p) => !!(p && p.serialized && p.trackStock !== false);

const locationNames = async (business, ids, session) => {
  const uniq = [...new Set(ids.filter(Boolean).map(String))];
  if (!uniq.length) return new Map();
  const locs = await InvLocation.find({ business, _id: { $in: uniq } }).select("name").session(session).lean();
  return new Map(locs.map((l) => [String(l._id), l.name]));
};

/** Why `code` can't be a NEW unit of product `p` ("" when it can). */
export const newUnitProblem = (code, p) => {
  const barcode = String(p?.barcode || "").trim().toUpperCase();
  if (barcode && code === barcode) return `${code} is the product's own barcode. Scan the serial / IMEI barcode on the unit`;
  if (p?.sku && code === String(p.sku).toUpperCase()) return `${code} is the product's SKU, not a unit's serial number`;
  if (serialKindOf(p) !== "serial" && !isImei(code)) {
    return /^\d{15}$/.test(code) ? `${code} is not a valid IMEI (the check digit is wrong). Scan it again` : `${code} is not an IMEI (15 digits)`;
  }
  return "";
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

/**
 * Turns what was typed / scanned for product `p` into its units:
 *   keys      the unit numbers (IMEI 1 for a dual-SIM phone), same order as `list`
 *   seconds   IMEI 2 of each (dual_imei only; "" when none is on record)
 *   units     key → the unit on record (null for a new one)
 *   problems  [{ input, message }] — only checked when `incoming` (a new unit's number, an IMEI already on
 *             another phone / product, a dual-SIM phone with one IMEI, both IMEIs of one phone listed twice)
 * Read-only: used by the stock engine (inside its transaction) and by the "check as you scan" endpoint.
 */
export const resolveUnits = async ({ business, p, list, incoming = true, session = null }) => {
  const kind = serialKindOf(p);
  const pid = String(p._id);
  const parsed = list.map((input) => ({ input, parts: kind === "dual_imei" ? splitPair(input) : [String(input).trim().toUpperCase()] }));
  const codes = [...new Set(parsed.flatMap((x) => x.parts))];
  const q = kind === "serial"
    ? InvSerial.find({ business, product: pid, serial: { $in: codes } })
    : InvSerial.find({ business, $or: [{ serial: { $in: codes } }, { serial2: { $in: codes } }] });
  const found = codes.length ? await q.select("product serial serial2 status location soldAt lastRef").session(session).lean() : [];
  const mineByCode = new Map();
  const otherByCode = new Map();
  for (const u of found) {
    const target = String(u.product) === pid ? mineByCode : otherByCode;
    target.set(u.serial, u);
    if (u.serial2) target.set(u.serial2, u);
  }
  let otherNames = new Map();
  if (incoming && otherByCode.size) {
    const ids = [...new Set([...otherByCode.values()].map((u) => String(u.product)))];
    const prods = await InvProduct.find({ _id: { $in: ids } }).select("name").session(session).lean();
    otherNames = new Map(prods.map((x) => [String(x._id), x.name]));
  }

  const keys = [];
  const seconds = [];
  const units = new Map();
  const problems = [];
  const problem = (input, message) => problems.push({ input, message });
  for (const { input, parts } of parsed) {
    const fallback = parts[0] || String(input);
    if (parts.length > 2) { problem(input, `${input}: one phone has at most two IMEIs`); keys.push(fallback); seconds.push(""); continue; }
    if (incoming) {
      const other = parts.map((c) => otherByCode.get(c)).find(Boolean);
      if (other) {
        const c = parts.find((x) => otherByCode.get(x) === other);
        problem(input, `${c} is already recorded on ${otherNames.get(String(other.product)) || "another product"}`);
      }
    }
    if (parts.length === 2) {
      const [a, b] = parts;
      if (a === b) { problem(input, `${a}: IMEI 1 and IMEI 2 are the same number. Scan the second IMEI`); keys.push(a); seconds.push(""); continue; }
      const ua = mineByCode.get(a) || null;
      const ub = mineByCode.get(b) || null;
      if (ua && ub && ua !== ub) { problem(input, `${a} and ${b} are two different phones on record`); keys.push(a); seconds.push(""); continue; }
      const u = ua || ub;
      if (u) {
        const other = u.serial === a ? b : a;
        if (u.serial2 && u.serial2 !== other && u.serial !== other) problem(input, `${u.serial} is on record with IMEI 2 ${u.serial2}, not ${other}`);
        keys.push(u.serial);
        seconds.push(u.serial2 || (incoming && u.serial !== other ? other : ""));
        units.set(u.serial, u);
      } else {
        if (incoming) for (const c of parts) { const why = newUnitProblem(c, p); if (why) problem(input, why); }
        keys.push(a);
        seconds.push(b);
        units.set(a, null);
      }
      continue;
    }
    const code = fallback;
    const u = mineByCode.get(code) || null;
    if (u) {
      keys.push(u.serial);
      seconds.push(kind === "dual_imei" ? u.serial2 || "" : "");
      units.set(u.serial, u);
    } else {
      if (incoming) {
        if (kind === "dual_imei") problem(input, `${code}: a dual-SIM phone needs both IMEIs (IMEI 1, then IMEI 2)`);
        else { const why = newUnitProblem(code, p); if (why) problem(input, why); }
      }
      keys.push(code);
      seconds.push("");
      units.set(code, null);
    }
  }
  // both IMEIs of one phone (or the same unit twice) in one list
  const seen = new Map();
  parsed.forEach(({ parts }, i) => {
    const codes = [...new Set([keys[i], ...(kind === "dual_imei" ? [...parts, seconds[i]] : [])].filter(Boolean))];
    const j = codes.map((c) => seen.get(c)).find((x) => x !== undefined && x !== i);
    if (j !== undefined) problem(list[i], `${list[i]} is the same phone as ${list[j]}`);
    for (const c of codes) if (!seen.has(c)) seen.set(c, i);
  });
  return { keys, seconds, units, problems };
};

/** Moves the units, in entry order, inside the caller's transaction. */
export const moveSerials = async ({ business, rows, productMap, session }) => {
  const mine = rows.filter((r) => isSerialized(productMap.get(r.product)) && r.serials?.length);
  if (!mine.length) return;
  const now = new Date();
  for (const r of mine) {
    const p = productMap.get(r.product);
    const name = p?.name || "this product";
    const kind = serialKindOf(p);
    // what was scanned → the units (IMEI 2 → IMEI 1; a new dual-SIM phone "A/B" → A, with B kept)
    const incoming = r.qty > 0 && r.type !== "transfer_in";
    const resolved = await resolveUnits({ business, p, list: r.serials, incoming, session });
    if (incoming && resolved.problems.length) throw createError(400, `${name}: ${resolved.problems[0].message}`);
    if (new Set(resolved.keys).size !== resolved.keys.length) throw createError(400, `${name}: one unit is listed twice`);
    r.serials = resolved.keys;
    if (kind === "dual_imei") r.serials2 = resolved.seconds;
    const existing = [...resolved.units.values()].filter(Boolean);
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
        r.serials.map((serial, i) => ({
          updateOne: {
            filter: { business, product: r.product, serial },
            update: {
              $set: {
                status: "in_stock", location: r.location, lastType: r.type, lastRef: String(r.reference || ""),
                ...(r.serials2?.[i] ? { serial2: r.serials2[i] } : {}),
              },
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

/**
 * Scanned units → their numbers on record (IMEI 2 → IMEI 1); units not on record stay as typed
 * ("A/B" for a new dual-SIM phone), for the stock engine to check. Stock take uses it to compare
 * what's on the shelf with the books.
 */
export const normalizeScanned = async ({ business, p, list, session = null }) => {
  const clean = cleanSerials(list);
  if (!clean.length || serialKindOf(p) === "serial") return clean;
  const { keys, units } = await resolveUnits({ business, p, list: clean, incoming: false, session });
  return keys.map((k, i) => (units.get(k) ? k : clean[i]));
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
