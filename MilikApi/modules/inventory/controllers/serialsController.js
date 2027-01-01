import mongoose from "mongoose";
import InvSerial, { SERIAL_STATUSES } from "../models/InvSerial.js";
import InvStockEntry from "../models/InvStockEntry.js";
import POSSale from "../models/POSSale.js";
import InvProduct from "../models/InvProduct.js";
import InvLocation from "../models/InvLocation.js";
import { createError } from "../../../utils/error.js";
import { cleanSerials, isImei, isSerialized, resolveUnits, serialKindOf } from "../services/stockSerials.js";
import { logAuditEvent } from "../../../utils/auditLogger.js";
import { resolveActiveBusinessId, currentUserId, escapeRegex, dayRangeFilter } from "../services/inventoryScope.js";

// Serial numbers / IMEIs of serial-tracked products: the Serial Numbers list (search any unit, where
// it is, what happened to it), one unit's full history (warranty: who bought it and when), and the
// units in stock at a branch (the pickers on the till, transfers and write-offs).
const isId = (v) => mongoose.Types.ObjectId.isValid(String(v || ""));

export const listSerials = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const filter = { business };
    if (isId(req.query.product)) filter.product = String(req.query.product);
    if (isId(req.query.location)) filter.location = String(req.query.location);
    if (req.query.status && SERIAL_STATUSES.includes(String(req.query.status))) filter.status = String(req.query.status);
    const search = String(req.query.search || "").trim();
    if (search) {
      const rx = { $regex: escapeRegex(search.toUpperCase()) };
      filter.$or = [{ serial: rx }, { serial2: rx }]; // a dual-SIM phone by either IMEI
    }
    // "Last moved" between two EAT days (the list's own sort field)
    const moved = dayRangeFilter({ from: req.query.from, to: req.query.to });
    if (moved) filter.updatedAt = moved;
    const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 50));
    const page = Math.max(1, Number(req.query.page) || 1);

    const [rows, total] = await Promise.all([
      InvSerial.find(filter)
        .populate("product", "name sku serialKind")
        .populate("location", "name")
        .populate("posSale", "receiptNumber customerName customerPhone createdAt")
        .sort({ updatedAt: -1 })
        .skip((page - 1) * limit).limit(limit)
        .lean(),
      InvSerial.countDocuments(filter),
    ]);
    res.json({ success: true, data: rows, total, page, pages: Math.ceil(total / limit) });
  } catch (err) { next(err); }
};

/** GET /serials/history?serial=X[&product=] — every move of that unit, newest first, with the sale(s). */
export const serialHistory = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const serial = String(req.query.serial || "").trim().toUpperCase();
    if (!serial) throw createError(400, "Enter a serial number");
    const match = { business, $or: [{ serial }, { serial2: serial }] }; // either IMEI of a dual-SIM phone
    if (isId(req.query.product)) match.product = String(req.query.product);
    const units = await InvSerial.find(match)
      .populate("product", "name sku serialKind")
      .populate("location", "name")
      .populate("posSale", "receiptNumber customerName customerPhone createdAt")
      .lean();
    if (!units.length) throw createError(404, `No unit with serial ${serial}`);

    const entries = await InvStockEntry.find({ business, serials: { $in: [...new Set(units.map((u) => u.serial))] }, product: { $in: units.map((u) => u.product?._id || u.product) } })
      .populate("location", "name")
      .populate("createdBy", "name surname otherNames username")
      .sort({ createdAt: -1 })
      .limit(200)
      .lean();
    const saleIds = [...new Set(entries.map((e) => e.posSale).filter(Boolean).map(String))];
    const sales = saleIds.length
      ? await POSSale.find({ business, _id: { $in: saleIds } }).select("receiptNumber customerName customerPhone createdAt status").lean()
      : [];
    const saleById = new Map(sales.map((s) => [String(s._id), s]));
    res.json({
      success: true,
      data: units.map((u) => ({
        ...u,
        history: entries
          .filter((e) => String(e.product) === String(u.product?._id || u.product) && (e.serials || []).includes(u.serial))
          .map((e) => ({
            _id: e._id, type: e.type, qty: e.qty > 0 ? 1 : -1, reference: e.reference, notes: e.notes,
            location: e.location, createdBy: e.createdBy, createdAt: e.createdAt,
            sale: e.posSale ? saleById.get(String(e.posSale)) || null : null,
          })),
      })),
    });
  } catch (err) { next(err); }
};

/** GET /serials/in-stock?product=&location= — the serials on the shelf there, oldest first. */
export const serialsInStockAt = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    // ?serial=X&location=Y — a scanned serial / IMEI at the till: which product it is, if it's on the shelf here
    if (req.query.serial && isId(req.query.location)) {
      const serial = String(req.query.serial).trim().toUpperCase();
      const unit = await InvSerial.findOne({ business, $or: [{ serial }, { serial2: serial }], location: String(req.query.location), status: "in_stock" })
        .populate("product", "name sku sellingPrice costPrice vatRate unitOfMeasure serialized serialKind trackStock minPrice allowDiscount").lean();
      if (!unit) throw createError(404, `${serial} is not in stock here`);
      return res.json({ success: true, data: { serial: unit.serial, serial2: unit.serial2 || "", product: unit.product } });
    }
    if (!isId(req.query.product) || !isId(req.query.location)) throw createError(400, "Product and location are required");
    const rows = await InvSerial.find({ business, product: String(req.query.product), location: String(req.query.location), status: "in_stock" })
      .select("serial serial2 receivedAt")
      .sort({ receivedAt: 1, serial: 1 })
      .limit(2000)
      .lean();
    // dual-SIM phones: IMEI 1 → IMEI 2, so a picker finds a phone by either number (absent when none)
    const seconds = Object.fromEntries(rows.filter((r) => r.serial2).map((r) => [r.serial, r.serial2]));
    res.json({ success: true, data: rows.map((r) => r.serial), ...(Object.keys(seconds).length ? { seconds } : {}) });
  } catch (err) { next(err); }
};

const shortDate = (d) => (d ? new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Africa/Nairobi" }) : "");

/**
 * POST /serials/check { product, serials: [..] } — units about to come IN (a delivery, opening stock, units
 * found on a count), checked as they are scanned, before anything is posted. Read-only.
 * → { results: [{ input, serial, serial2, problem, warning }] } in the order given:
 *   problem  blocks the delivery (not an IMEI, the box barcode, an IMEI on another phone, already in stock…)
 *   warning  worth a look but allowed (a unit sold before coming back in: a swap or a refurbished unit)
 */
export const checkIncomingSerials = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    if (!isId(req.body?.product)) throw createError(400, "Pick the product");
    const list = cleanSerials(req.body?.serials).slice(0, 2000);
    const p = await InvProduct.findOne({ _id: String(req.body.product), business }).select("name sku barcode serialized serialKind trackStock").lean();
    if (!p) throw createError(404, "Product not found");
    if (!isSerialized(p) || !list.length) return res.json({ success: true, data: { results: [] } });

    const { keys, seconds, units, problems } = await resolveUnits({ business, p, list, incoming: true });
    const byInput = new Map();
    for (const x of problems) if (!byInput.has(x.input)) byInput.set(x.input, x.message);
    const inStock = [...units.values()].filter((u) => u?.status === "in_stock");
    const locs = inStock.length
      ? new Map((await InvLocation.find({ business, _id: { $in: [...new Set(inStock.map((u) => String(u.location)))] } }).select("name").lean()).map((l) => [String(l._id), l.name]))
      : new Map();
    const results = list.map((input, i) => {
      const u = units.get(keys[i]);
      let problem = byInput.get(input) || "";
      let warning = "";
      if (!problem && u?.status === "in_stock") problem = `Already in stock at ${locs.get(String(u.location)) || "another branch"}`;
      if (!problem && u?.status === "in_transit") problem = "On its way between branches: receive it on the transfer";
      if (!problem && u?.status === "sold") warning = `Sold ${shortDate(u.soldAt)}${u.lastRef ? ` on ${u.lastRef}` : ""}. Check it before taking it in`;
      return { input, serial: keys[i], serial2: seconds[i] || "", problem, warning };
    });
    res.json({ success: true, data: { results } });
  } catch (err) { next(err); }
};

/**
 * PATCH /serials/second { product, serial, serial2 } — adds (or corrects) IMEI 2 of a dual-SIM phone already
 * on record: stock received before the product was set to two IMEIs. serial may be either IMEI.
 */
export const setSecondImei = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    if (!isId(req.body?.product)) throw createError(400, "Pick the product");
    const serial = String(req.body?.serial || "").trim().toUpperCase();
    const serial2 = String(req.body?.serial2 || "").trim().toUpperCase();
    const p = await InvProduct.findOne({ _id: String(req.body.product), business }).select("name serialized serialKind").lean();
    if (!p) throw createError(404, "Product not found");
    if (serialKindOf(p) !== "dual_imei") throw createError(400, `${p.name} isn't set to two IMEIs per unit (Products → Unit number)`);
    if (!isImei(serial2)) throw createError(400, /^\d{15}$/.test(serial2) ? `${serial2} is not a valid IMEI (the check digit is wrong)` : "IMEI 2 must be 15 digits");
    const unit = await InvSerial.findOne({ business, product: p._id, $or: [{ serial }, { serial2: serial }] }).select("serial serial2").lean();
    if (!unit) throw createError(404, `No ${p.name} with IMEI ${serial}`);
    if (unit.serial === serial2) throw createError(400, "IMEI 2 can't be the same as IMEI 1");
    const clash = await InvSerial.findOne({ business, _id: { $ne: unit._id }, $or: [{ serial: serial2 }, { serial2 }] }).select("serial product").populate("product", "name").lean();
    if (clash) throw createError(409, `${serial2} is already recorded on ${clash.product?.name || "another phone"} (${clash.serial})`);
    await InvSerial.updateOne({ _id: unit._id, business }, { $set: { serial2 } });
    logAuditEvent({
      req, company: business, actor: { id: currentUserId(req) },
      action: "inventory.serials.update", category: "inventory", severity: "important",
      targetType: "InvSerial", targetId: unit._id, targetName: unit.serial,
      message: unit.serial2 ? `Changed IMEI 2 of ${p.name} ${unit.serial} from ${unit.serial2} to ${serial2}` : `Added IMEI 2 ${serial2} to ${p.name} ${unit.serial}`,
      changes: [{ field: "serial2", from: unit.serial2 || "", to: serial2 }],
    });
    res.json({ success: true, data: { serial: unit.serial, serial2 } });
  } catch (err) { next(err); }
};
