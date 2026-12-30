import mongoose from "mongoose";
import InvCostType from "../models/InvCostType.js";
import InvSupplier from "../models/InvSupplier.js";
import InvPurchaseOrder from "../models/InvPurchaseOrder.js";
import { createError } from "../../../utils/error.js";
import { resolveActiveBusinessId, parseBoolean, currentUserId } from "../services/inventoryScope.js";

const NAME_CI = { locale: "en", strength: 2 };

/** The fields a request may set, checked; `partial` checks only what was sent. */
const cleanBody = async (business, b = {}, partial = false) => {
  const out = {};
  if (!partial || b.name !== undefined) {
    const name = String(b.name || "").trim();
    if (!name) throw createError(400, "Enter the cost name (e.g. Transport)");
    if (name.length > 80) throw createError(400, "Keep the name under 80 characters");
    out.name = name;
  }
  if (!partial || b.spreadBy !== undefined) out.spreadBy = b.spreadBy === "qty" ? "qty" : "value";
  if (!partial || b.vat !== undefined) out.vat = Boolean(b.vat);
  if (!partial || b.vatRate !== undefined) {
    const rate = b.vatRate === undefined || b.vatRate === "" ? 16 : Number(b.vatRate);
    if (!(rate >= 0 && rate <= 100)) throw createError(400, "VAT % must be between 0 and 100");
    out.vatRate = rate;
  }
  if (out.vat && out.vatRate === 0) throw createError(400, "Enter the VAT %, or untick VAT");
  if (!partial || b.payTo !== undefined) out.payTo = ["supplier", "other", "paid"].includes(b.payTo) ? b.payTo : "supplier";
  if (!partial || b.party !== undefined || b.payTo !== undefined) {
    if ((out.payTo ?? b.payTo) === "other" && b.party) {
      if (!mongoose.Types.ObjectId.isValid(String(b.party))) throw createError(400, "Choose the usual supplier again");
      const s = await InvSupplier.findOne({ _id: String(b.party), business }).select("_id").lean();
      if (!s) throw createError(404, "That supplier was not found");
      out.party = s._id;
    } else out.party = null;
  }
  return out;
};

export const listCostTypes = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const filter = { business };
    const active = parseBoolean(req.query.active);
    if (active !== undefined) filter.active = active;
    const data = await InvCostType.find(filter).populate("party", "name").collation(NAME_CI).sort({ name: 1 }).lean();
    res.json({ success: true, data });
  } catch (err) { next(err); }
};

const dupCheck = async (business, name, exceptId = null) => {
  const q = { business, name };
  if (exceptId) q._id = { $ne: exceptId };
  if (await InvCostType.exists(q).collation(NAME_CI)) throw createError(409, `${name} is already on the list`);
};

export const createCostType = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const body = await cleanBody(business, req.body);
    await dupCheck(business, body.name);
    const doc = await InvCostType.create({ ...body, business, createdBy: currentUserId(req) || null });
    res.status(201).json({ success: true, data: doc });
  } catch (err) { next(err); }
};

export const updateCostType = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const doc = await InvCostType.findOne({ _id: req.params.id, business });
    if (!doc) throw createError(404, "Cost type not found");
    // re-check the whole record with the changes on top (VAT tick + rate, payer + supplier go together)
    const body = await cleanBody(business, { ...doc.toObject(), ...req.body });
    if (body.name && body.name !== doc.name) await dupCheck(business, body.name, doc._id);
    if (req.body.active !== undefined) body.active = Boolean(req.body.active);
    doc.set(body);
    await doc.save();
    res.json({ success: true, data: doc });
  } catch (err) { next(err); }
};

export const deleteCostType = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const doc = await InvCostType.findOne({ _id: req.params.id, business }).lean();
    if (!doc) throw createError(404, "Cost type not found");
    if (await InvPurchaseOrder.exists({ business, "receipts.extraCosts.costType": doc._id })) {
      throw createError(400, `${doc.name} is on past deliveries, so it can only be deactivated`);
    }
    await InvCostType.deleteOne({ _id: doc._id });
    res.json({ success: true, message: "Cost type deleted" });
  } catch (err) { next(err); }
};
