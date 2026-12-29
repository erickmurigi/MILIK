import InvSupplier from "../models/InvSupplier.js";
import InvPurchaseOrder from "../models/InvPurchaseOrder.js";
import { createError } from "../../../utils/error.js";
import { resolveActiveBusinessId, escapeRegex, parseBoolean } from "../services/inventoryScope.js";
import { resolveSupplierApAccount } from "../services/inventoryAccountingService.js";
import { phoneSearchRegex } from "../../../utils/listSearch.js";
import ChartOfAccount from "../../../models/ChartOfAccount.js";

const BANK_KEYS = ["bankName", "branchName", "accountName", "accountNumber", "mobileNumber"];
const cleanBank = (b) => Object.fromEntries(BANK_KEYS.map((k) => [k, b && b[k] != null ? String(b[k]).trim() : ""]));
const cleanDays = (v) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(Math.max(n, 0), 365) : 0;
};
const str = (v) => (v != null ? String(v).trim() : "");

// Everything a supplier form may set, cleaned. Only keys present in the body are returned (for updates).
const supplierFields = (body) => {
  const out = {};
  for (const k of ["name", "contactName", "phone", "address", "city", "notes"]) if (body[k] !== undefined) out[k] = str(body[k]);
  if (body.email !== undefined) out.email = str(body.email).toLowerCase();
  if (body.kraPin !== undefined) out.kraPin = str(body.kraPin).toUpperCase();
  if (body.paymentTermsDays !== undefined) out.paymentTermsDays = cleanDays(body.paymentTermsDays);
  if (body.leadTimeDays !== undefined) out.leadTimeDays = cleanDays(body.leadTimeDays);
  if (body.bankDetails !== undefined) out.bankDetails = cleanBank(body.bankDetails);
  if (body.active !== undefined) out.active = body.active !== false && body.active !== "false";
  return out;
};

export const listSuppliers = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const filter = { business };

    const active = parseBoolean(req.query.active);
    if (active !== undefined) filter.active = active;
    if (req.query.search) {
      const term = String(req.query.search).trim();
      const rx = new RegExp(escapeRegex(term), "i");
      // Only match phone when the term is phone-like (6+ digits) — otherwise a short numeric search
      // becomes a substring match against every supplier's raw phone digits.
      const phone = phoneSearchRegex(term);
      filter.$or = [{ name: rx }, { contactName: rx }, { email: rx }, ...(phone ? [{ phone }] : [])];
    }

    const limit = Math.min(Math.max(Number(req.query.limit || 50), 1), 1000);
    const page = Math.max(Number(req.query.page || 1), 1);
    const skip = (page - 1) * limit;

    const [suppliers, total] = await Promise.all([
      InvSupplier.find(filter).sort({ name: 1 }).skip(skip).limit(limit).lean(),
      InvSupplier.countDocuments(filter),
    ]);

    res.json({ success: true, data: suppliers, total, page, pages: Math.ceil(total / limit) });
  } catch (err) {
    next(err);
  }
};

export const getSupplier = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const supplier = await InvSupplier.findOne({ _id: req.params.id, business }).lean();
    if (!supplier) throw createError(404, "Supplier not found");
    // what we owe them (their payables account) + their open orders, for the supplier page
    const [account, openOrders, lastOrder] = await Promise.all([
      supplier.apAccountId ? ChartOfAccount.findOne({ _id: supplier.apAccountId, business }).select("balance code").lean() : null,
      InvPurchaseOrder.countDocuments({ business, supplier: supplier._id, status: { $in: ["draft", "sent", "partially_received"] } }),
      InvPurchaseOrder.findOne({ business, supplier: supplier._id }).sort({ orderDate: -1 }).select("poNumber orderDate").lean(),
    ]);
    res.json({
      success: true,
      data: supplier,
      summary: {
        owed: Math.round(Number(account?.balance || 0) * 100) / 100,
        accountCode: account?.code || "",
        openOrders,
        lastOrder: lastOrder ? { poNumber: lastOrder.poNumber, orderDate: lastOrder.orderDate } : null,
      },
    });
  } catch (err) {
    next(err);
  }
};

export const createSupplier = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const fields = supplierFields(req.body || {});
    if (!fields.name) throw createError(400, "Supplier name is required");
    delete fields.active;

    const supplier = await InvSupplier.create({ business, ...fields });

    // Auto-create AP sub-ledger account under 2000 — await so the response includes apAccountId
    try {
      const apAccount = await resolveSupplierApAccount(String(business), String(supplier._id));
      supplier.apAccountId = apAccount._id;
    } catch (err) {
      console.error("[INV GL] resolveSupplierApAccount failed on create:", err.message);
    }

    res.status(201).json({ success: true, data: supplier });
  } catch (err) {
    next(err);
  }
};

export const updateSupplier = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const supplier = await InvSupplier.findOne({ _id: req.params.id, business });
    if (!supplier) throw createError(404, "Supplier not found");

    const fields = supplierFields(req.body || {});
    if (fields.name !== undefined && !fields.name) throw createError(400, "Supplier name is required");
    supplier.set(fields);

    await supplier.save();
    res.json({ success: true, data: supplier });
  } catch (err) {
    next(err);
  }
};

export const deleteSupplier = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const supplier = await InvSupplier.findOne({ _id: req.params.id, business }).lean();
    if (!supplier) throw createError(404, "Supplier not found");

    const inUse = await InvPurchaseOrder.exists({ business, supplier: supplier._id });
    if (inUse) throw createError(400, "Cannot delete a supplier that has purchase orders. Deactivate it instead.");

    await InvSupplier.deleteOne({ _id: supplier._id });
    res.json({ success: true, message: "Supplier deleted" });
  } catch (err) {
    next(err);
  }
};
