import mongoose from "mongoose";
import InvSerial, { SERIAL_STATUSES } from "../models/InvSerial.js";
import InvStockEntry from "../models/InvStockEntry.js";
import POSSale from "../models/POSSale.js";
import { createError } from "../../../utils/error.js";
import { resolveActiveBusinessId, escapeRegex, dayRangeFilter } from "../services/inventoryScope.js";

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
    if (search) filter.serial = { $regex: escapeRegex(search.toUpperCase()) };
    // "Last moved" between two EAT days (the list's own sort field)
    const moved = dayRangeFilter({ from: req.query.from, to: req.query.to });
    if (moved) filter.updatedAt = moved;
    const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 50));
    const page = Math.max(1, Number(req.query.page) || 1);

    const [rows, total] = await Promise.all([
      InvSerial.find(filter)
        .populate("product", "name sku")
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
    const match = { business, serial };
    if (isId(req.query.product)) match.product = String(req.query.product);
    const units = await InvSerial.find(match)
      .populate("product", "name sku")
      .populate("location", "name")
      .populate("posSale", "receiptNumber customerName customerPhone createdAt")
      .lean();
    if (!units.length) throw createError(404, `No unit with serial ${serial}`);

    const entries = await InvStockEntry.find({ business, serials: serial, product: { $in: units.map((u) => u.product?._id || u.product) } })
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
          .filter((e) => String(e.product) === String(u.product?._id || u.product))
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
      const unit = await InvSerial.findOne({ business, serial, location: String(req.query.location), status: "in_stock" })
        .populate("product", "name sku sellingPrice costPrice vatRate unitOfMeasure serialized trackStock minPrice allowDiscount").lean();
      if (!unit) throw createError(404, `${serial} is not in stock here`);
      return res.json({ success: true, data: { serial: unit.serial, product: unit.product } });
    }
    if (!isId(req.query.product) || !isId(req.query.location)) throw createError(400, "Product and location are required");
    const rows = await InvSerial.find({ business, product: String(req.query.product), location: String(req.query.location), status: "in_stock" })
      .select("serial receivedAt")
      .sort({ receivedAt: 1, serial: 1 })
      .limit(2000)
      .lean();
    res.json({ success: true, data: rows.map((r) => r.serial) });
  } catch (err) { next(err); }
};
