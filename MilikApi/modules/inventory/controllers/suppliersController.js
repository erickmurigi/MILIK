import InvSupplier from "../models/InvSupplier.js";
import InvPurchaseOrder from "../models/InvPurchaseOrder.js";
import { createError } from "../../../utils/error.js";
import { resolveActiveBusinessId, escapeRegex, parseBoolean } from "../services/inventoryScope.js";
import { resolveSupplierApAccount } from "../services/inventoryAccountingService.js";
import { phoneSearchRegex } from "../../../utils/listSearch.js";
import ChartOfAccount from "../../../models/ChartOfAccount.js";
import FinancialLedgerEntry from "../../../models/FinancialLedgerEntry.js";
import mongoose from "mongoose";
import { dayStart, dayEnd } from "../services/inventoryScope.js";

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

// ─── Supplier statement ──────────────────────────────────────────────────────
// Read straight from the supplier's own payable account in the books (2000-SUPnnn), so the statement
// always agrees with the ledger: deliveries and their extra costs raise what we owe (credits), payments
// and reversals bring it down (debits). Same shape as the Client statement (shared StatementLedgerTab on
// the web): opening balance at `from`, then each line with a running balance.
const STATEMENT_KIND = {
  pos_purchase_receipt: "Delivery",
  inv_landed_cost: "Extra cost",
  inv_supplier_payment: "Payment",
};

export const getSupplierStatement = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const supplier = await InvSupplier.findOne({ _id: req.params.id, business }).select("name phone email kraPin apAccountId").lean();
    if (!supplier) throw createError(404, "Supplier not found");
    const from = req.query.from ? dayStart(req.query.from) : null;
    const to = req.query.to ? dayEnd(req.query.to) : null;
    if ((from && Number.isNaN(from.getTime())) || (to && Number.isNaN(to.getTime()))) throw createError(400, "Invalid statement date");

    const empty = { supplier, openingBalance: 0, closingBalance: 0, totalCharges: 0, totalPayments: 0, currentBalance: 0, unappliedCredits: 0, transactions: [] };
    if (!supplier.apAccountId) return res.json({ success: true, data: empty });

    const base = { business: new mongoose.Types.ObjectId(String(business)), accountId: supplier.apAccountId, status: { $in: ["approved", "reversed"] } };
    // owed = credits − debits
    const owedExpr = { $sum: { $cond: [{ $eq: ["$direction", "credit"] }, "$amount", { $multiply: ["$amount", -1] }] } };
    const [[before], [all], rows] = await Promise.all([
      from ? FinancialLedgerEntry.aggregate([{ $match: { ...base, transactionDate: { $lt: from } } }, { $group: { _id: null, owed: owedExpr } }]) : [[]],
      FinancialLedgerEntry.aggregate([{ $match: base }, { $group: { _id: null, owed: owedExpr } }]),
      FinancialLedgerEntry.find({ ...base, ...(from || to ? { transactionDate: { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) } } : {}) })
        .select("transactionDate direction amount notes sourceTransactionType reversalOf createdAt")
        .sort({ transactionDate: 1, createdAt: 1, _id: 1 }).limit(5000).lean(),
    ]);
    const r2 = (n) => Math.round(Number(n) * 100) / 100;
    let balance = r2(before?.owed || 0);
    const openingBalance = balance;
    let totalCharges = 0;
    let totalPayments = 0;
    const transactions = rows.map((e) => {
      const owedUp = e.direction === "credit";
      const amount = r2(owedUp ? e.amount : -e.amount);
      balance = r2(balance + amount);
      if (owedUp) totalCharges += e.amount; else totalPayments += e.amount;
      const kind = e.reversalOf ? "Reversal" : STATEMENT_KIND[e.sourceTransactionType] || (owedUp ? "Bill" : "Payment");
      return {
        _id: e._id, date: e.transactionDate, amount, balance, kind,
        // shared ledger types: owed up = CHARGE; a reversal reads as a credit note; money out = PAYMENT
        type: owedUp ? "CHARGE" : e.reversalOf ? "CREDIT_NOTE" : "PAYMENT",
        description: e.notes || kind,
      };
    });
    res.json({
      success: true,
      data: {
        supplier, openingBalance, closingBalance: balance,
        totalCharges: r2(totalCharges), totalPayments: r2(totalPayments),
        currentBalance: r2(all?.owed || 0), unappliedCredits: 0, transactions,
      },
    });
  } catch (err) { next(err); }
};
