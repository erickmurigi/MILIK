import mongoose from "mongoose";
import InvPaymentMethod from "../models/InvPaymentMethod.js";
import ChartOfAccount from "../../../models/ChartOfAccount.js";
import { createError } from "../../../utils/error.js";
import { resolveActiveBusinessId, parseBoolean } from "../services/inventoryScope.js";

const BUILT_IN_METHODS = [
  { code: "cash",   name: "Cash",   icon: "💵", requireRef: false, refLabel: "",            sortOrder: 0 },
  { code: "mpesa",  name: "M-Pesa", icon: "📱", requireRef: true,  refLabel: "M-Pesa Code", sortOrder: 1 },
  { code: "card",   name: "Card",   icon: "💳", requireRef: false,  refLabel: "Card Auth",  sortOrder: 2 },
  { code: "credit", name: "Credit", icon: "📋", requireRef: false, refLabel: "",            sortOrder: 3 },
];

// A method's takings account must be a real, postable asset account of this company (a cashbook, bank,
// M-Pesa or debtors account). Empty clears it (the default for the code is used).
const resolveLedgerAccount = async (business, raw) => {
  if (raw === undefined) return undefined;
  if (!raw) return null;
  if (!mongoose.Types.ObjectId.isValid(String(raw))) throw createError(400, "Invalid account");
  const acc = await ChartOfAccount.findOne({ _id: raw, business, type: "asset", isPosting: { $ne: false }, isHeader: { $ne: true } }).select("_id").lean();
  if (!acc) throw createError(400, "Choose a cash, bank, M-Pesa or debtors account for this payment method");
  return acc._id;
};

// The accounts a payment method's takings can go to — cashbooks and bank accounts, plus any debtors
// account (credit sales). Served here so whoever manages tills can pick one without supplier rights.
export const listTakingsAccounts = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const data = await ChartOfAccount.find({
      business,
      type: "asset",
      isPosting: { $ne: false },
      isHeader: { $ne: true },
      $and: [
        { $or: [{ isActive: true }, { isActive: { $exists: false } }] },
        { $or: [{ subGroup: { $regex: /^(cashbooks|bank accounts)$/i } }, { name: { $regex: /debtor|receivable/i } }] },
      ],
    }).select("_id code name").sort({ code: 1 }).lean();
    res.json({ success: true, data });
  } catch (err) { next(err); }
};

export const listPaymentMethods = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    await seedBuiltIns(business, req.user?._id);
    const filter = { business };
    const active = parseBoolean(req.query.active);
    if (active !== undefined) filter.active = active;
    const data = await InvPaymentMethod.find(filter).sort({ sortOrder: 1, name: 1 }).populate("ledgerAccount", "code name").lean();
    res.json({ success: true, data });
  } catch (err) { next(err); }
};

export const createPaymentMethod = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const { name, code, icon, requireRef, refLabel, sortOrder } = req.body;
    if (!name?.trim()) throw createError(400, "Name is required");
    if (!code?.trim()) throw createError(400, "Code is required");
    const ledgerAccount = await resolveLedgerAccount(business, req.body.ledgerAccount);
    const doc = await InvPaymentMethod.create({
      business,
      name: String(name).trim(),
      code: String(code).trim().toLowerCase(),
      icon: icon || "",
      requireRef: Boolean(requireRef),
      refLabel: refLabel ? String(refLabel).trim() : "",
      sortOrder: sortOrder !== undefined ? Number(sortOrder) : 10,
      ledgerAccount: ledgerAccount ?? null,
      builtIn: false,
      createdBy: req.user?._id || null,
    });
    res.status(201).json({ success: true, data: doc });
  } catch (err) { next(err); }
};

export const updatePaymentMethod = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const doc = await InvPaymentMethod.findOne({ _id: req.params.id, business });
    if (!doc) throw createError(404, "Payment method not found");
    if (req.body.name !== undefined) doc.name = String(req.body.name).trim();
    if (req.body.icon !== undefined) doc.icon = String(req.body.icon).trim();
    if (req.body.requireRef !== undefined) doc.requireRef = Boolean(req.body.requireRef);
    if (req.body.refLabel !== undefined) doc.refLabel = String(req.body.refLabel).trim();
    if (req.body.sortOrder !== undefined) doc.sortOrder = Number(req.body.sortOrder);
    if (req.body.active !== undefined) doc.active = Boolean(req.body.active);
    const ledgerAccount = await resolveLedgerAccount(business, req.body.ledgerAccount);
    if (ledgerAccount !== undefined) doc.ledgerAccount = ledgerAccount;
    await doc.save();
    res.json({ success: true, data: doc });
  } catch (err) { next(err); }
};

export const deletePaymentMethod = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const doc = await InvPaymentMethod.findOne({ _id: req.params.id, business }).lean();
    if (!doc) throw createError(404, "Payment method not found");
    if (doc.builtIn) throw createError(400, "Built-in payment methods cannot be deleted");
    await InvPaymentMethod.deleteOne({ _id: doc._id });
    res.json({ success: true, message: "Payment method deleted" });
  } catch (err) { next(err); }
};

// One upsert batch instead of an exists() + create() round trip per method on every list call.
async function seedBuiltIns(businessId, userId) {
  await InvPaymentMethod.bulkWrite(
    BUILT_IN_METHODS.map((m) => ({
      updateOne: {
        filter: { business: businessId, code: m.code },
        update: { $setOnInsert: { business: businessId, ...m, builtIn: true, active: true, createdBy: userId || null } },
        upsert: true,
      },
    })),
    { ordered: false }
  ).catch((err) => { if (err?.code !== 11000) throw err; });
}
