import mongoose from "mongoose";
import InvSupplierPayment from "../models/InvSupplierPayment.js";
import InvSupplier from "../models/InvSupplier.js";
import InvPurchaseOrder from "../models/InvPurchaseOrder.js";
import { runInvTransaction } from "../services/stockLedger.js";
import { resolveVoidDate } from "../../../services/ledgerPostingService.js";
import ChartOfAccount from "../../../models/ChartOfAccount.js";
import { createError } from "../../../utils/error.js";
import { resolveActiveBusinessId, currentUserId, dayRangeFilter } from "../services/inventoryScope.js";
import { nextSequenceNumber } from "../../../utils/sequenceService.js";
import { postSupplierPaymentLedger, reverseSupplierPaymentLedger, refreshInvBalances } from "../services/inventoryAccountingService.js";
import { claimPaymentReference, releasePaymentReference } from "../../../services/paymentReferenceGuard.js";
import { logAuditEvent } from "../../../utils/auditLogger.js";

// Posting cash and bank accounts money moves through (supplier payments, credit customers' payments).
export const listCashbookAccounts = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const accounts = await ChartOfAccount.find({
      business,
      type:      "asset",
      subGroup:  { $regex: /^(cashbooks|bank accounts)$/i },
      isPosting: true,
      isHeader:  false,
      $or: [{ isActive: true }, { isActive: { $exists: false } }],
    })
      .select("_id code name type isPosting isHeader")
      .sort({ code: 1 })
      .lean();
    res.json(accounts);
  } catch (err) {
    next(err);
  }
};

const populatePayment = (q) =>
  q
    .populate("supplier",          "name phone email")
    .populate("purchaseOrder",     "poNumber totalAmount")
    .populate("cashbookAccountId", "name code type")
    .populate("createdBy",         "name username");

export const listSupplierPayments = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const filter = { business };
    if (req.query.supplier)     filter.supplier     = String(req.query.supplier);
    if (req.query.purchaseOrder)filter.purchaseOrder = String(req.query.purchaseOrder);
    if (req.query.status)       filter.status       = String(req.query.status);
    const dayRange = dayRangeFilter({ from: req.query.from, to: req.query.to });
    if (dayRange) filter.paymentDate = dayRange;

    const limit = Math.min(Math.max(Number(req.query.limit || 50), 1), 1000);
    const page = Math.max(Number(req.query.page || 1), 1);
    const [payments, total] = await Promise.all([
      populatePayment(InvSupplierPayment.find(filter))
        .sort({ paymentDate: -1, createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      InvSupplierPayment.countDocuments(filter),
    ]);

    res.json({ success: true, data: payments, total, page, pages: Math.max(1, Math.ceil(total / limit)) });
  } catch (err) {
    next(err);
  }
};

// One transaction: the payment and its journal (Dr supplier payable / Cr cashbook). These payments used
// to post to a ledger type the ledger didn't accept, so none ever reached the books and the failure was
// only logged — now the payment simply doesn't save if its journal can't.
export const createSupplierPayment = async (req, res, next) => {
  let business = null;
  let claimed = null;
  const paymentId = new mongoose.Types.ObjectId();
  try {
    business = resolveActiveBusinessId(req);
    const userId   = currentUserId(req);
    const { supplier, purchaseOrder, amount, cashbookAccountId, paymentDate, reference, notes } = req.body;

    if (!supplier || !mongoose.Types.ObjectId.isValid(String(supplier))) throw createError(400, "Supplier is required");
    const amt = Math.round(Number(amount) * 100) / 100;
    if (!Number.isFinite(amt) || amt <= 0) throw createError(400, "Amount must be positive");
    if (!cashbookAccountId || !mongoose.Types.ObjectId.isValid(String(cashbookAccountId))) throw createError(400, "Cashbook account is required");
    if (!paymentDate || Number.isNaN(new Date(paymentDate).getTime())) throw createError(400, "Payment date is required");

    const [cashbookAcc, supplierDoc, poDoc] = await Promise.all([
      ChartOfAccount.findOne({ _id: cashbookAccountId, business }).lean(),
      InvSupplier.findOne({ _id: supplier, business }).select("_id").lean(),
      purchaseOrder && mongoose.Types.ObjectId.isValid(String(purchaseOrder))
        ? InvPurchaseOrder.findOne({ _id: purchaseOrder, business, supplier }).select("_id").lean()
        : null,
    ]);
    if (!supplierDoc) throw createError(404, "Supplier not found");
    if (purchaseOrder && !poDoc) throw createError(404, "That purchase order is not from this supplier");
    if (!cashbookAcc) throw createError(404, "Cashbook account not found");
    if (!cashbookAcc.isPosting || cashbookAcc.isHeader || cashbookAcc.type !== "asset") {
      throw createError(400, "Pay from a cash, bank or M-Pesa account");
    }

    const ref = reference ? String(reference).trim() : "";
    if (ref) {
      await claimPaymentReference({ business, reference: ref, sourceModel: "InvSupplierPayment", sourceId: paymentId });
      claimed = ref;
    }
    const paymentNumber = await nextSequenceNumber(business, "supplier_payment", "SPY");

    const touched = await runInvTransaction(async (txn) => {
      const [payment] = await InvSupplierPayment.create([{
        _id: paymentId,
        business,
        paymentNumber,
        supplier:            String(supplier),
        purchaseOrder:       poDoc ? String(poDoc._id) : null,
        amount:              amt,
        cashbookAccountId:   String(cashbookAccountId),
        cashbookAccountName: cashbookAcc.name,
        paymentDate:         new Date(paymentDate),
        reference:           ref,
        notes:               notes ? String(notes).trim() : "",
        status:   "confirmed",
        createdBy: userId,
        updatedBy: userId,
      }], { session: txn });
      return postSupplierPaymentLedger({ businessId: business, payment, userId, session: txn });
    });
    await refreshInvBalances(business, touched);

    const populated = await populatePayment(InvSupplierPayment.findById(paymentId)).lean();
    res.status(201).json({ success: true, data: populated });
  } catch (err) {
    if (claimed) {
      await releasePaymentReference({ business, reference: claimed, sourceModel: "InvSupplierPayment", sourceId: paymentId }).catch(() => {});
    }
    next(err);
  }
};

export const voidSupplierPayment = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId   = currentUserId(req);
    const existing = await InvSupplierPayment.findOne({ _id: req.params.id, business }).select("status paymentDate").lean();
    if (!existing) throw createError(404, "Payment not found");
    if (existing.status === "voided") throw createError(400, "Payment is already voided");
    const reversalDate = await resolveVoidDate({ businessId: business, originalDate: existing.paymentDate });

    const { payment, touched } = await runInvTransaction(async (txn) => {
      const payment = await InvSupplierPayment.findOneAndUpdate(
        { _id: req.params.id, business, status: { $ne: "voided" } },
        { $set: { status: "voided", voidedAt: new Date(), voidedBy: userId, updatedBy: userId } },
        { new: true, session: txn }
      );
      if (!payment) throw createError(400, "Payment is already voided");
      const touched = await reverseSupplierPaymentLedger({ businessId: business, paymentId: payment._id, userId, session: txn, reversalDate });
      return { payment, touched };
    });
    await releasePaymentReference({ business, reference: payment.reference, sourceModel: "InvSupplierPayment", sourceId: payment._id }).catch(() => {});
    await refreshInvBalances(business, touched);

    logAuditEvent({
      req, company: business, actor: { id: userId },
      action: "inventory.supplier_payments.void",
      category: "inventory",
      severity: "critical",
      targetType: "InvSupplierPayment",
      targetId: payment._id,
      targetName: payment.paymentNumber,
      message: `Voided supplier payment ${payment.paymentNumber} of KES ${Number(payment.amount || 0).toLocaleString()}`,
      metadata: { amount: payment.amount, supplier: String(payment.supplier || "") },
    });

    res.json({ success: true, data: payment });
  } catch (err) {
    next(err);
  }
};
