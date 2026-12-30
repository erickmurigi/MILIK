// Endpoints for deposit-only deals (see services/depositOnlyService.js): deposit confirmations on a deal,
// commission receipts from owners (programmes / developers), write-offs, and the three reports.
import mongoose from "mongoose";
import { createError } from "../../../utils/error.js";
import { round2 } from "../../../utils/math.js";
import SaleDeal from "../models/SaleDeal.js";
import SaleOwner from "../models/SaleOwner.js";
import SaleOwnerCommission from "../models/SaleOwnerCommission.js";
import SaleCommissionReceipt from "../models/SaleCommissionReceipt.js";
import { currentUserId, resolveActiveBusinessId } from "../services/businessScope.js";
import { agentFilter } from "../middleware/agentScope.js";
import { advocateProjectFilter } from "../middleware/advocateScope.js";
import { logAuditEvent } from "../../../utils/auditLogger.js";
import { saleDateRange, withSaleDateRange } from "../services/saleDateRange.js";
import {
  allocateCommissionReceipt, confirmDeposit, confirmedDepositTotal, createCommissionReceipt,
  openCommissionsForOwner, voidCommissionReceipt, voidDepositConfirmation, writeOffCommission,
} from "../services/depositOnlyService.js";

const oid = (v) => new mongoose.Types.ObjectId(String(v));
const DAY = 86_400_000;

const dealScope = async (req, business) => ({
  ...agentFilter(req),
  ...(req.saleAdvocateId ? await advocateProjectFilter(req, business, "listing") : {}),
});

const dealResponse = (deal) => {
  const confirmed = confirmedDepositTotal(deal);
  return { ...deal.toObject(), totalPaid: confirmed, balance: round2(Number(deal.depositAmount || 0) - confirmed) };
};

// ── Deposit confirmations ─────────────────────────────────────────────────────

export const confirmDealDeposit = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const deal = await confirmDeposit({ business, dealId: req.params.id, body: req.body, userId, extraFilter: await dealScope(req, business) });
    logAuditEvent({
      req, company: business, actor: { id: userId }, action: "deals.deposit_confirmed", category: "propertySale",
      severity: deal.depositCompletedAt ? "important" : "info", targetType: "SaleDeal", targetId: deal._id, targetName: deal.dealNumber,
      message: `Deposit of KES ${round2(Number(req.body.amount)).toLocaleString()} confirmed on ${deal.dealNumber}${deal.depositCompletedAt ? " — deposit complete, commission earned" : ""}`,
    });
    res.status(200).json(dealResponse(deal));
  } catch (err) {
    next(err);
  }
};

export const voidDealDepositConfirmation = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const deal = await voidDepositConfirmation({
      business, dealId: req.params.id, confirmationId: req.params.confirmationId, reason: req.body?.reason,
      userId, extraFilter: await dealScope(req, business),
    });
    logAuditEvent({
      req, company: business, actor: { id: userId }, action: "deals.deposit_confirmation_voided", category: "propertySale",
      severity: "important", targetType: "SaleDeal", targetId: deal._id, targetName: deal.dealNumber,
      message: `Deposit confirmation voided on ${deal.dealNumber}: ${req.body?.reason || ""}`,
    });
    res.status(200).json(dealResponse(deal));
  } catch (err) {
    next(err);
  }
};

// ── Commission receipts ───────────────────────────────────────────────────────

const populateReceipt = (q) => q
  .populate("owner", "fullName ownerNumber")
  .populate("cashbook", "code name")
  .populate({ path: "allocations.ownerCommission", select: "commissionNumber deal receivableAmount" })
  .populate({ path: "allocations.deal", select: "dealNumber" });

export const listCommissionReceipts = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const page = Math.max(Number(req.query.page || 1), 1);
    const limit = Math.min(Math.max(Number(req.query.limit || 50), 1), 200);
    const filter = { business };
    if (req.query.owner && mongoose.isValidObjectId(String(req.query.owner))) filter.owner = req.query.owner;
    if (req.query.status === "void") filter.status = "void";
    else if (req.query.status !== "all") filter.status = "active";
    if (req.query.onAccount === "true") filter.unallocatedAmount = { $gt: 0.005 };
    withSaleDateRange(filter, "date", req.query.dateFrom, req.query.dateTo);
    const [data, total, sums] = await Promise.all([
      populateReceipt(SaleCommissionReceipt.find(filter).sort({ date: -1, createdAt: -1 }).skip((page - 1) * limit).limit(limit)).lean(),
      SaleCommissionReceipt.countDocuments(filter),
      SaleCommissionReceipt.aggregate([
        { $match: { ...filter, business: oid(business), ...(filter.owner && { owner: oid(filter.owner) }) } },
        { $group: { _id: null, received: { $sum: "$amountReceived" }, wht: { $sum: "$whtAmount" }, gross: { $sum: "$grossAmount" }, onAccount: { $sum: "$unallocatedAmount" } } },
      ]),
    ]);
    const s = sums[0] || {};
    res.status(200).json({
      data, total, page, pages: Math.max(Math.ceil(total / limit), 1),
      totals: { received: round2(s.received || 0), wht: round2(s.wht || 0), gross: round2(s.gross || 0), onAccount: round2(s.onAccount || 0) },
    });
  } catch (err) {
    next(err);
  }
};

export const getCommissionReceipt = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    if (!mongoose.isValidObjectId(String(req.params.id))) return next(createError(404, "Receipt not found"));
    const receipt = await populateReceipt(SaleCommissionReceipt.findOne({ _id: req.params.id, business })).lean();
    if (!receipt) return next(createError(404, "Receipt not found"));
    res.status(200).json(receipt);
  } catch (err) {
    next(err);
  }
};

// Earned, not fully paid commissions a payer still owes — what a receipt can be matched to
export const listOpenCommissions = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    if (!mongoose.isValidObjectId(String(req.query.owner))) return next(createError(400, "Choose a payer"));
    const rows = await openCommissionsForOwner(business, req.query.owner)
      .populate("deal", "dealNumber programmeReference")
      .populate("buyer", "fullName")
      .populate("listing", "title unitNumber")
      .lean();
    res.status(200).json(rows.map((c) => ({
      ...c,
      outstandingAmount: round2(Number(c.receivableAmount || 0) - Number(c.receivedAmount || 0) - Number(c.writtenOffAmount || 0)),
    })));
  } catch (err) {
    next(err);
  }
};

export const createReceipt = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const receipt = await createCommissionReceipt({ business, body: req.body, userId });
    logAuditEvent({
      req, company: business, actor: { id: userId }, action: "sale_commission_receipts.create", category: "propertySale",
      severity: "important", targetType: "SaleCommissionReceipt", targetId: receipt._id, targetName: receipt.receiptNumber,
      message: `Commission receipt ${receipt.receiptNumber}: KES ${receipt.amountReceived.toLocaleString()} received${receipt.whtAmount ? ` (+ KES ${receipt.whtAmount.toLocaleString()} WHT)` : ""}`,
    });
    res.status(201).json(await populateReceipt(SaleCommissionReceipt.findById(receipt._id)).lean());
  } catch (err) {
    next(err);
  }
};

export const allocateReceipt = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const receipt = await allocateCommissionReceipt({ business, receiptId: req.params.id, body: req.body, userId: currentUserId(req) });
    res.status(200).json(await populateReceipt(SaleCommissionReceipt.findById(receipt._id)).lean());
  } catch (err) {
    next(err);
  }
};

export const voidReceipt = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const receipt = await voidCommissionReceipt({ business, receiptId: req.params.id, reason: req.body?.reason, userId });
    logAuditEvent({
      req, company: business, actor: { id: userId }, action: "sale_commission_receipts.void", category: "propertySale",
      severity: "critical", targetType: "SaleCommissionReceipt", targetId: receipt._id, targetName: receipt.receiptNumber,
      message: `Commission receipt ${receipt.receiptNumber} voided: ${req.body?.reason || ""}`,
    });
    res.status(200).json(receipt);
  } catch (err) {
    next(err);
  }
};

// ── Write-off ─────────────────────────────────────────────────────────────────

export const writeOffOwnerCommission = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const commission = await writeOffCommission({ business, commissionId: req.params.id, reason: req.body?.reason, date: req.body?.date || null, userId });
    logAuditEvent({
      req, company: business, actor: { id: userId }, action: "sale_owner_commissions.write_off", category: "propertySale",
      severity: "critical", targetType: "SaleOwnerCommission", targetId: commission._id, targetName: commission.commissionNumber,
      message: `Agency commission ${commission.commissionNumber} written off (KES ${commission.writtenOffAmount.toLocaleString()}): ${req.body?.reason || ""}`,
    });
    res.status(200).json(commission.toObject({ virtuals: true }));
  } catch (err) {
    next(err);
  }
};

// ── Reports ───────────────────────────────────────────────────────────────────

const AGE_BUCKETS = ["current", "d1_30", "d31_60", "d61_90", "d90plus"];
const bucketFor = (daysPastDue) =>
  daysPastDue <= 0 ? "current" : daysPastDue <= 30 ? "d1_30" : daysPastDue <= 60 ? "d31_60" : daysPastDue <= 90 ? "d61_90" : "d90plus";

/**
 * What each payer owes. Ages each commission against the payer's expected-payment rule:
 *   "days"                → due earnedAt + N days; bucketed by days past due
 *   "none"                → no due date: shown by how long it has been owed, never overdue
 *   "on_buyer_completion" → shown as waiting on the buyer, never overdue
 * Money received on account (not yet matched) is shown per payer and taken off the net owed.
 */
export const commissionReceivableReport = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const asOf = (req.query.asOf && saleDateRange("", req.query.asOf)?.$lte) || new Date(); // end of that day in EAT
    const ownerFilter = req.query.owner && mongoose.isValidObjectId(String(req.query.owner)) ? { owner: oid(req.query.owner) } : {};
    const [commissions, onAccountRows] = await Promise.all([
      SaleOwnerCommission.find({
        business, ...ownerFilter, collectionMode: "deposit_only", status: "approved",
        collectionStatus: { $in: ["earned", "partly_paid"] }, earnedAt: { $lte: asOf },
      })
        .select("commissionNumber owner deal buyer listing commissionAmount vatAmount receivableAmount receivedAmount writtenOffAmount earnedAt collectionStatus")
        .populate("deal", "dealNumber programmeReference")
        .populate("buyer", "fullName")
        .populate("listing", "title unitNumber")
        .sort({ earnedAt: 1 })
        .lean(),
      SaleCommissionReceipt.aggregate([
        { $match: { business: oid(business), ...ownerFilter, status: "active", unallocatedAmount: { $gt: 0.005 }, date: { $lte: asOf } } },
        { $group: { _id: "$owner", onAccount: { $sum: "$unallocatedAmount" } } },
      ]),
    ]);
    const ownerIds = [...new Set([...commissions.map((c) => String(c.owner)), ...onAccountRows.map((r) => String(r._id))])];
    const owners = await SaleOwner.find({ business, _id: { $in: ownerIds } }).select("fullName ownerNumber commissionTerms").lean();
    const ownerById = new Map(owners.map((o) => [String(o._id), o]));
    const onAccountByOwner = new Map(onAccountRows.map((r) => [String(r._id), round2(r.onAccount)]));

    const groups = new Map();
    for (const id of ownerIds) {
      const o = ownerById.get(id);
      groups.set(id, {
        owner: { _id: id, fullName: o?.fullName || "", ownerNumber: o?.ownerNumber || "" },
        expectedPayment: o?.commissionTerms?.expectedPayment || "none",
        expectedPaymentDays: o?.commissionTerms?.expectedPaymentDays ?? 30,
        outstanding: 0, onAccount: onAccountByOwner.get(id) || 0, net: 0, oldestEarnedAt: null,
        buckets: Object.fromEntries(AGE_BUCKETS.map((b) => [b, 0])),
        commissions: [],
      });
    }
    for (const c of commissions) {
      const g = groups.get(String(c.owner));
      const outstanding = round2(Number(c.receivableAmount || 0) - Number(c.receivedAmount || 0) - Number(c.writtenOffAmount || 0));
      if (outstanding <= 0.005) continue;
      const daysOwed = Math.max(0, Math.floor((asOf - new Date(c.earnedAt)) / DAY));
      let dueDate = null;
      let bucket = null;
      if (g.expectedPayment === "days") {
        dueDate = new Date(new Date(c.earnedAt).getTime() + g.expectedPaymentDays * DAY);
        bucket = bucketFor(Math.floor((asOf - dueDate) / DAY));
        g.buckets[bucket] = round2(g.buckets[bucket] + outstanding);
      }
      g.outstanding = round2(g.outstanding + outstanding);
      if (!g.oldestEarnedAt || new Date(c.earnedAt) < new Date(g.oldestEarnedAt)) g.oldestEarnedAt = c.earnedAt;
      g.commissions.push({
        _id: c._id, commissionNumber: c.commissionNumber, deal: c.deal, buyer: c.buyer, listing: c.listing,
        earnedAt: c.earnedAt, daysOwed, dueDate, bucket, collectionStatus: c.collectionStatus,
        receivableAmount: c.receivableAmount, receivedAmount: c.receivedAmount, outstanding,
      });
    }
    const payers = [...groups.values()].map((g) => ({ ...g, net: round2(g.outstanding - g.onAccount) }))
      .filter((g) => g.outstanding > 0.005 || g.onAccount > 0.005)
      .sort((a, b) => b.net - a.net);
    const totals = payers.reduce((t, g) => ({
      outstanding: round2(t.outstanding + g.outstanding), onAccount: round2(t.onAccount + g.onAccount), net: round2(t.net + g.net),
    }), { outstanding: 0, onAccount: 0, net: 0 });
    res.status(200).json({ asOf, payers, totals });
  } catch (err) {
    next(err);
  }
};

// Open deposit-only deals whose deposit isn't fully confirmed
export const depositsPendingReport = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const deals = await SaleDeal.find({ business, collectionMode: "deposit_only", status: "active", ...(await dealScope(req, business)) })
      .select("dealNumber buyer listing agreedPrice depositPct depositAmount depositConfirmations dealDate programmeReference")
      .populate("buyer", "fullName phone")
      .populate({ path: "listing", select: "title unitNumber project", populate: { path: "project", select: "name" } })
      .sort({ dealDate: 1 })
      .lean();
    const now = Date.now();
    const rows = deals.map((d) => {
      const confirmed = confirmedDepositTotal(d);
      return {
        _id: d._id, dealNumber: d.dealNumber, programmeReference: d.programmeReference, buyer: d.buyer, listing: d.listing,
        agreedPrice: d.agreedPrice, depositPct: d.depositPct, depositAmount: d.depositAmount,
        confirmed, remaining: round2(Number(d.depositAmount || 0) - confirmed),
        dealDate: d.dealDate, daysOpen: Math.max(0, Math.floor((now - new Date(d.dealDate)) / DAY)),
      };
    });
    const totals = rows.reduce((t, r) => ({
      deposit: round2(t.deposit + r.depositAmount), confirmed: round2(t.confirmed + r.confirmed), remaining: round2(t.remaining + r.remaining),
    }), { deposit: 0, confirmed: 0, remaining: 0 });
    res.status(200).json({ data: rows, totals, count: rows.length });
  } catch (err) {
    next(err);
  }
};

// Earned vs received vs written off, per month of a year — the accrual next to the cash
export const commissionEarnedVsReceivedReport = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const year = Number(req.query.year) || new Date().getFullYear();
    const start = new Date(Date.UTC(year, 0, 1));
    const end = new Date(Date.UTC(year + 1, 0, 1));
    const bId = oid(business);
    const ownerFilter = req.query.owner && mongoose.isValidObjectId(String(req.query.owner)) ? { owner: oid(req.query.owner) } : {};
    const monthOf = (field) => ({ $month: { date: field, timezone: "Africa/Nairobi" } });
    const [earned, received, writtenOff] = await Promise.all([
      SaleOwnerCommission.aggregate([
        { $match: { business: bId, ...ownerFilter, collectionMode: "deposit_only", status: "approved", earnedAt: { $gte: start, $lt: end } } },
        { $group: { _id: monthOf("$earnedAt"), commission: { $sum: "$commissionAmount" }, vat: { $sum: "$vatAmount" }, count: { $sum: 1 } } },
      ]),
      SaleCommissionReceipt.aggregate([
        { $match: { business: bId, ...ownerFilter, status: "active", date: { $gte: start, $lt: end } } },
        { $group: { _id: monthOf("$date"), received: { $sum: "$amountReceived" }, wht: { $sum: "$whtAmount" }, gross: { $sum: "$grossAmount" } } },
      ]),
      SaleOwnerCommission.aggregate([
        { $match: { business: bId, ...ownerFilter, collectionMode: "deposit_only", "writeOff.at": { $gte: start, $lt: end } } },
        { $group: { _id: monthOf("$writeOff.at"), writtenOff: { $sum: "$writtenOffAmount" } } },
      ]),
    ]);
    const byMonth = (rows) => new Map(rows.map((r) => [r._id, r]));
    const e = byMonth(earned), r = byMonth(received), w = byMonth(writtenOff);
    const months = Array.from({ length: 12 }, (_, i) => {
      const m = i + 1;
      return {
        month: m,
        deals: e.get(m)?.count || 0,
        commissionEarned: round2(e.get(m)?.commission || 0),
        vat: round2(e.get(m)?.vat || 0),
        received: round2(r.get(m)?.received || 0),
        wht: round2(r.get(m)?.wht || 0),
        cleared: round2(r.get(m)?.gross || 0),
        writtenOff: round2(w.get(m)?.writtenOff || 0),
      };
    });
    const totals = months.reduce((t, m) => {
      for (const k of ["deals", "commissionEarned", "vat", "received", "wht", "cleared", "writtenOff"]) t[k] = round2((t[k] || 0) + m[k]);
      return t;
    }, {});
    res.status(200).json({ year, months, totals });
  } catch (err) {
    next(err);
  }
};
