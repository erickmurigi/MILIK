import mongoose from "mongoose";
import { auditSale, auditMoney } from "../services/saleAudit.js";
import { createError } from "../../../utils/error.js";
import SaleInvoice from "../models/SaleInvoice.js";
import SaleDeal from "../models/SaleDeal.js";
import SalePaymentSchedule from "../models/SalePaymentSchedule.js";
import SaleSettings from "../models/SaleSettings.js";
import { currentUserId, generateSequentialNumber, resolveActiveBusinessId } from "../services/businessScope.js";
import { agentFilter, ownDealIds } from "../middleware/agentScope.js";
import { ownAdvocateDealIds } from "../middleware/advocateScope.js";
import { paidSplitByDeal } from "./collectionsReportsController.js";
import { startOfTodayNairobi } from "../services/offerExpiryService.js";
import { round2 } from "../../../utils/math.js";

const DAY_MS = 86_400_000;
// Live = not void. Invoices from before `status` existed have none, and count as issued.
const LIVE = { status: { $ne: "void" } };
const oid = (v) => new mongoose.Types.ObjectId(String(v));

// Agent- or advocate-scoped users only see invoices on their own deals (same pattern as
// scheduleController.js/paymentsController.js's dealScope — empty fragment for everyone else).
const dealScope = async (req, business) => {
  if (req.saleAdvocateId) return { deal: { $in: await ownAdvocateDealIds(req, business) } };
  const ids = await ownDealIds(req, business);
  return ids ? { deal: { $in: ids } } : {};
};

const populateInvoice = (query) =>
  query.populate([
    {
      path: "deal",
      select: "dealNumber agreedPrice status",
      populate: [
        { path: "listing", select: "title listingNumber propertyType location town" },
        { path: "buyer",   select: "fullName buyerNumber phone email" },
      ],
    },
    { path: "scheduleItem", select: "installmentNumber dueDate expectedAmount amountPaid status description" },
  ]);

// A deal's current billable lines — purchase price first, then every additionalCharges row, the same
// order a Buyer Statement/the payment allocation UI already use. Snapshotted once, at invoice creation.
const buildInvoiceLines = (deal) => [
  { label: "Purchase Price", amount: round2(deal.agreedPrice) },
  ...(deal.additionalCharges || []).map((c) => ({ label: c.label, amount: round2(c.amount) })),
];

const instalmentLabel = (item, count) =>
  item.description || `Instalment ${item.installmentNumber}${count ? ` of ${count}` : ""}`;

/**
 * Adds paidAmount, balance and paymentStatus to each invoice, worked out from real payments (never stored,
 * so it can't go stale):
 *  - instalment invoice: what has been linked to that instalment
 *  - whole-sale invoice: everything paid on the sale toward its price and charges (not unapplied money)
 * paymentStatus: void | waived | paid | part_paid | overdue | unpaid. A part-paid invoice past its due date
 * is "overdue" too; the amounts tell the two apart.
 */
const withPaymentStatus = async (business, invoices) => {
  const fullDealIds = [...new Set(invoices.filter((i) => i.kind !== "instalment" && i.status !== "void").map((i) => String(i.deal?._id || i.deal)))];
  const paidByDeal = await paidSplitByDeal(business, fullDealIds.map(oid));
  const today = startOfTodayNairobi();
  return invoices.map((inv) => {
    const total = round2(inv.totalAmount);
    let paid = 0;
    let waived = false;
    if (inv.kind === "instalment") {
      const item = inv.scheduleItem;
      waived = item?.status === "waived";
      paid = item?.status === "paid" ? total : Math.min(round2(item?.amountPaid || 0), total);
    } else {
      const split = paidByDeal.get(String(inv.deal?._id || inv.deal));
      paid = Math.min(round2((split?.price || 0) + (split?.charges || 0)), total);
    }
    const balance = round2(Math.max(total - paid, 0));
    let paymentStatus;
    if (inv.status === "void") paymentStatus = "void";
    else if (waived) paymentStatus = "waived";
    else if (balance <= 0.01) paymentStatus = "paid";
    else if (inv.dueDate && new Date(inv.dueDate) < today) paymentStatus = "overdue";
    else paymentStatus = paid > 0 ? "part_paid" : "unpaid";
    return { ...inv, paidAmount: round2(paid), balance, paymentStatus };
  });
};

export const createInvoice = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId   = currentUserId(req);
    const deal = await SaleDeal.findOne({ _id: req.body.deal, business, ...agentFilter(req) }).lean();
    if (!deal) return next(createError(404, "Deal not found"));
    if (deal.status === "cancelled") return next(createError(400, "This sale is cancelled — it can't be invoiced"));
    // The payer/programme pays the price on a deposit-only sale; the company only confirms the deposit
    if (deal.collectionMode === "deposit_only") return next(createError(400, "Deposit-only sales aren't invoiced — record the deposit confirmation instead"));

    const issueDate = req.body.issueDate ? new Date(req.body.issueDate) : new Date();
    if (Number.isNaN(issueDate.getTime())) return next(createError(400, "Invalid issue date"));

    let lines;
    let kind = "full";
    let scheduleItem = null;
    let dueDate = null;

    if (req.body.scheduleItem) {
      if (!mongoose.Types.ObjectId.isValid(String(req.body.scheduleItem))) return next(createError(400, "Invalid instalment"));
      const item = await SalePaymentSchedule.findOne({ _id: req.body.scheduleItem, business, deal: deal._id }).lean();
      if (!item) return next(createError(404, "Instalment not found on this sale"));
      if (item.status === "paid") return next(createError(400, `Instalment ${item.installmentNumber} is already paid`));
      if (item.status === "waived") return next(createError(400, `Instalment ${item.installmentNumber} was waived`));
      const existing = await SaleInvoice.findOne({ business, scheduleItem: item._id, ...LIVE }).select("invoiceNumber").lean();
      if (existing) return next(createError(409, `Instalment ${item.installmentNumber} already has invoice ${existing.invoiceNumber} — void it first to issue a new one`));
      const count = await SalePaymentSchedule.countDocuments({ business, deal: deal._id });
      kind = "instalment";
      scheduleItem = item._id;
      dueDate = item.dueDate;
      lines = [{ label: instalmentLabel(item, count), amount: round2(item.expectedAmount) }];
    } else {
      const existing = await SaleInvoice.findOne({ business, deal: deal._id, kind: { $ne: "instalment" }, ...LIVE }).select("invoiceNumber").lean();
      if (existing) return next(createError(409, `This sale already has invoice ${existing.invoiceNumber} — void it first to issue a new one, or invoice an instalment instead`));
      lines = buildInvoiceLines(deal);
      if (req.body.dueDate) {
        dueDate = new Date(req.body.dueDate);
        if (Number.isNaN(dueDate.getTime())) return next(createError(400, "Invalid due date"));
      } else {
        const settings = await SaleSettings.findOne({ business }).select("invoiceDueDays").lean();
        dueDate = new Date(issueDate.getTime() + Number(settings?.invoiceDueDays ?? 14) * DAY_MS);
      }
    }
    if (dueDate && dueDate < new Date(issueDate.toISOString().slice(0, 10))) {
      return next(createError(400, "The due date can't be before the issue date"));
    }

    const totalAmount = round2(lines.reduce((s, l) => s + l.amount, 0));
    const invoiceNumber = await generateSequentialNumber(SaleInvoice, business, "INV");
    let invoice;
    try {
      invoice = await SaleInvoice.create({
        business, deal: deal._id, invoiceNumber, issueDate, dueDate, kind, scheduleItem, lines, totalAmount, createdBy: userId,
      });
    } catch (err) {
      // Someone issued the same invoice a moment ago (unique live-invoice index)
      if (err?.code === 11000 && !err?.keyPattern?.invoiceNumber) {
        return next(createError(409, kind === "instalment" ? "This instalment was just invoiced — refresh to see it" : "This sale was just invoiced — refresh to see it"));
      }
      throw err;
    }

    auditSale(req, business, { action: "invoices.create", targetType: "SaleInvoice", target: invoice, label: invoiceNumber, message: `Raised invoice ${invoiceNumber} for sale ${deal.dealNumber}${kind === "instalment" ? ` (${lines[0].label})` : ""} · ${auditMoney(totalAmount)}` });
    const populated = await populateInvoice(SaleInvoice.findById(invoice._id)).lean();
    const [out] = await withPaymentStatus(business, [populated]);
    res.status(201).json(out);
  } catch (err) {
    next(err);
  }
};

// Voids a wrong invoice (kept on file, marked void) so a correct one can be issued in its place.
export const voidInvoice = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const reason = String(req.body?.reason || "").trim();
    if (!reason) return next(createError(400, "Give a reason for voiding this invoice"));
    const scope = await dealScope(req, business);
    const invoice = await SaleInvoice.findOneAndUpdate(
      { _id: req.params.id, business, ...LIVE, ...scope },
      { $set: { status: "void", voidReason: reason, voidedBy: currentUserId(req), voidedAt: new Date() } },
      { new: true },
    ).lean();
    if (!invoice) return next(createError(404, "Invoice not found, or already void"));
    auditSale(req, business, { action: "invoices.void", targetType: "SaleInvoice", target: invoice, label: invoice.invoiceNumber, message: `Voided invoice ${invoice.invoiceNumber} · ${auditMoney(invoice.totalAmount)}: ${reason}`, metadata: { reason } });
    const populated = await populateInvoice(SaleInvoice.findById(invoice._id)).lean();
    const [out] = await withPaymentStatus(business, [populated]);
    res.status(200).json(out);
  } catch (err) {
    next(err);
  }
};

export const listInvoices = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const { deal = "", dateFrom = "", dateTo = "", status = "" } = req.query;
    const page  = Math.max(1, parseInt(req.query.page)  || 1);
    const limit = Math.min(200, parseInt(req.query.limit) || 50);
    const skip  = (page - 1) * limit;

    const filter = { business };
    const scope = await dealScope(req, business); // {} or { deal: { $in: ownIds } }
    if (scope.deal) filter.$and = [{ deal: scope.deal }];
    if (deal) {
      if (!mongoose.Types.ObjectId.isValid(String(deal))) return next(createError(400, "Invalid deal"));
      filter.deal = oid(deal); // intersects with $and above when both are set
    }
    // Void invoices are audit trail only: hidden unless asked for
    if (status === "void") filter.status = "void";
    else if (status !== "all") filter.status = { $ne: "void" };
    if (dateFrom || dateTo) {
      filter.issueDate = {};
      if (dateFrom) filter.issueDate.$gte = new Date(dateFrom);
      if (dateTo)   filter.issueDate.$lte = new Date(`${dateTo}T23:59:59.999Z`);
    }

    const [invoices, total] = await Promise.all([
      populateInvoice(SaleInvoice.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit)).lean(),
      SaleInvoice.countDocuments(filter),
    ]);

    res.status(200).json({ data: await withPaymentStatus(business, invoices), total, page, pages: Math.ceil(total / limit) || 1 });
  } catch (err) {
    next(err);
  }
};

export const getInvoice = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const scope = await dealScope(req, business);
    const invoice = await populateInvoice(SaleInvoice.findOne({ _id: req.params.id, business, ...scope })).lean();
    if (!invoice) return next(createError(404, "Invoice not found"));
    const [out] = await withPaymentStatus(business, [invoice]);
    res.status(200).json(out);
  } catch (err) {
    next(err);
  }
};
