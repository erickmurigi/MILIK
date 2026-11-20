import mongoose from "mongoose";
import { createError } from "../../../utils/error.js";
import SaleInvoice from "../models/SaleInvoice.js";
import SaleDeal from "../models/SaleDeal.js";
import { currentUserId, generateSequentialNumber, resolveActiveBusinessId } from "../services/businessScope.js";
import { agentFilter, ownDealIds } from "../middleware/agentScope.js";
import { ownAdvocateDealIds } from "../middleware/advocateScope.js";
import { round2 } from "../../../utils/math.js";

// Agent- or advocate-scoped users only see invoices on their own deals (same pattern as
// scheduleController.js/paymentsController.js's dealScope — empty fragment for everyone else).
const dealScope = async (req, business) => {
  if (req.saleAdvocateId) return { deal: { $in: await ownAdvocateDealIds(req, business) } };
  const ids = await ownDealIds(req, business);
  return ids ? { deal: { $in: ids } } : {};
};

const populateInvoice = (query) =>
  query.populate({
    path: "deal",
    select: "dealNumber agreedPrice status",
    populate: [
      { path: "listing", select: "title listingNumber propertyType" },
      { path: "buyer",   select: "fullName buyerNumber phone email" },
    ],
  });

// A deal's current billable lines — purchase price first, then every additionalCharges row, the same
// order a Buyer Statement/the payment allocation UI already use. Snapshotted once, at invoice creation.
const buildInvoiceLines = (deal) => [
  { label: "Purchase Price", amount: round2(deal.agreedPrice) },
  ...(deal.additionalCharges || []).map((c) => ({ label: c.label, amount: round2(c.amount) })),
];

export const createInvoice = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId   = currentUserId(req);
    const deal = await SaleDeal.findOne({ _id: req.body.deal, business, ...agentFilter(req) }).lean();
    if (!deal) return next(createError(404, "Deal not found"));

    const lines = buildInvoiceLines(deal);
    const totalAmount = round2(lines.reduce((s, l) => s + l.amount, 0));
    const invoiceNumber = await generateSequentialNumber(SaleInvoice, business, "INV");

    const invoice = await SaleInvoice.create({
      business, deal: deal._id, invoiceNumber, lines, totalAmount, createdBy: userId,
    });

    const populated = await populateInvoice(SaleInvoice.findById(invoice._id)).lean();
    res.status(201).json(populated);
  } catch (err) {
    next(err);
  }
};

export const listInvoices = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const { deal = "", dateFrom = "", dateTo = "" } = req.query;
    const page  = Math.max(1, parseInt(req.query.page)  || 1);
    const limit = Math.min(200, parseInt(req.query.limit) || 50);
    const skip  = (page - 1) * limit;

    const filter = { business };
    const scope = await dealScope(req, business); // {} or { deal: { $in: ownIds } }
    if (scope.deal) filter.$and = [{ deal: scope.deal }];
    if (deal) filter.deal = new mongoose.Types.ObjectId(String(deal)); // intersects with $and above when both are set
    if (dateFrom || dateTo) {
      filter.issueDate = {};
      if (dateFrom) filter.issueDate.$gte = new Date(dateFrom);
      if (dateTo)   filter.issueDate.$lte = new Date(`${dateTo}T23:59:59.999`);
    }

    const [invoices, total] = await Promise.all([
      populateInvoice(SaleInvoice.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit)).lean(),
      SaleInvoice.countDocuments(filter),
    ]);

    res.status(200).json({ data: invoices, total, page, pages: Math.ceil(total / limit) || 1 });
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
    res.status(200).json(invoice);
  } catch (err) {
    next(err);
  }
};
