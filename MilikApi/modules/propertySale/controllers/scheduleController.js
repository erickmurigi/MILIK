import mongoose from "mongoose";
import { auditSale, auditMoney } from "../services/saleAudit.js";
import { createError } from "../../../utils/error.js";
import SalePaymentSchedule from "../models/SalePaymentSchedule.js";
import SaleDeal from "../models/SaleDeal.js";
import SalePayment from "../models/SalePayment.js";
import { round2 } from "../../../utils/math.js";
import { currentUserId, parseLimit, parsePagination, resolveActiveBusinessId } from "../services/businessScope.js";
import { sendRemindersForItems } from "../services/overdueReminderService.js";
import { agentFilter, ownDealIds } from "../middleware/agentScope.js";
import { ownAdvocateDealIds } from "../middleware/advocateScope.js";

// Agent- or advocate-scoped users only see schedule items on their own deals (query fragment; empty for everyone else)
const dealScope = async (req, business) => {
  if (req.saleAdvocateId) return { deal: { $in: await ownAdvocateDealIds(req, business) } };
  const ids = await ownDealIds(req, business);
  return ids ? { deal: { $in: ids } } : {};
};

const recomputeStatuses = async (business, dealId) => {
  const now   = new Date();
  const items = await SalePaymentSchedule.find({ business, deal: dealId }).select("_id status dueDate").lean();
  const ops   = items.map((item) => {
    if (item.status === "paid" || item.status === "waived") return null;
    const newStatus = item.dueDate < now ? "overdue" : "upcoming";
    if (newStatus === item.status) return null;
    return { updateOne: { filter: { _id: item._id }, update: { $set: { status: newStatus } } } };
  }).filter(Boolean);
  if (ops.length) await SalePaymentSchedule.bulkWrite(ops);
};

// Business-wide variant of recomputeStatuses for cross-deal endpoints: two indexed updateMany calls
// (upcoming past due -> overdue, overdue not yet due -> upcoming). Paid/waived items are never touched.
const recomputeBusinessStatuses = async (business) => {
  const now = new Date();
  await Promise.all([
    SalePaymentSchedule.updateMany({ business, status: "upcoming", dueDate: { $lt: now } }, { $set: { status: "overdue" } }),
    SalePaymentSchedule.updateMany({ business, status: "overdue", dueDate: { $gte: now } }, { $set: { status: "upcoming" } }),
  ]);
};

export const listSchedule = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const { dealId } = req.query;
    if (!dealId) return next(createError(400, "dealId is required"));

    // Check the deal is the caller's (and exists in this business) before touching its rows
    if (!mongoose.isValidObjectId(String(dealId))) return next(createError(400, "Invalid deal"));
    if (req.saleAgentId && !(await SaleDeal.exists({ _id: dealId, business, agent: req.saleAgentId }))) return next(createError(404, "Deal not found"));
    if (req.saleAdvocateId && !(await SaleDeal.exists({ _id: dealId, business, ...(await dealScope(req, business)) }))) return next(createError(404, "Deal not found"));

    await recomputeStatuses(business, dealId);

    const items = await SalePaymentSchedule.find({ business, deal: dealId })
      .populate("linkedPayment", "paymentNumber amount paymentDate status")
      .populate("linkedPayments.payment", "paymentNumber amount paymentDate status")
      .sort({ installmentNumber: 1 })
      .lean();

    res.status(200).json({ data: items, total: items.length });
  } catch (err) { next(err); }
};

export const setSchedule = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId   = currentUserId(req);
    const { dealId, items } = req.body;

    if (!dealId) return next(createError(400, "dealId is required"));
    if (!Array.isArray(items) || items.length === 0) return next(createError(400, "items must be a non-empty array"));

    const deal = await SaleDeal.findOne({ _id: dealId, business, ...agentFilter(req) }).lean();
    if (!deal) return next(createError(404, "Deal not found"));
    if (deal.status !== "active") return next(createError(400, "Can only set schedule on an active deal"));

    // Paid/waived installments survive the replace, so they count toward the total
    // and their installment numbers must not be reused by the new items.
    const retained = await SalePaymentSchedule.find({ business, deal: dealId, status: { $in: ["paid", "waived"] } })
      .select("installmentNumber expectedAmount").lean();
    const retainedTotal = retained.reduce((s, r) => s + Number(r.expectedAmount || 0), 0);
    const maxRetainedNumber = retained.reduce((m, r) => Math.max(m, r.installmentNumber || 0), 0);

    const newTotal = items.reduce((s, i) => s + Number(i.expectedAmount || 0), 0);
    const totalScheduled = round2(retainedTotal + newTotal);
    if (Math.abs(totalScheduled - deal.agreedPrice) > 1) {
      const retainedNote = retained.length ? ` (includes ${retainedTotal.toLocaleString()} from ${retained.length} paid/waived installment${retained.length === 1 ? "" : "s"})` : "";
      return next(createError(400, `Schedule total (${totalScheduled.toLocaleString()})${retainedNote} must equal agreed price (${deal.agreedPrice.toLocaleString()})`));
    }

    const now = new Date();
    const docs = items.map((item, idx) => ({
      business,
      deal:              dealId,
      installmentNumber: maxRetainedNumber + idx + 1,
      dueDate:           new Date(item.dueDate),
      expectedAmount:    Number(item.expectedAmount),
      description:       item.description || `Installment ${maxRetainedNumber + idx + 1}`,
      status:            new Date(item.dueDate) < now ? "overdue" : "upcoming",
      linkedPayment:     null,
      createdBy:         userId,
      updatedBy:         userId,
    }));

    // Reject invalid items before anything is deleted
    for (const d of docs) {
      const invalid = new SalePaymentSchedule(d).validateSync();
      if (invalid) return next(createError(400, `Invalid installment: ${invalid.message}`));
    }

    // Replace all existing schedule items for this deal. Keep a copy of what is being removed so a failed
    // insert (e.g. a concurrent request) restores the previous schedule instead of leaving the deal with none.
    const removable = { business, deal: dealId, status: { $nin: ["paid", "waived"] } };
    const previous = await SalePaymentSchedule.find(removable).lean();
    await SalePaymentSchedule.deleteMany(removable);
    let created;
    try {
      created = await SalePaymentSchedule.insertMany(docs);
    } catch (insertErr) {
      if (previous.length) {
        await SalePaymentSchedule.insertMany(previous, { ordered: false }).catch((e) =>
          console.error("[propertySale] schedule restore failed for deal", String(dealId), e?.message)
        );
      }
      throw insertErr;
    }

    auditSale(req, business, { action: "schedule.set", targetType: "SaleDeal", target: dealId, message: `Set the payment plan: ${created.length} instalment(s), ${auditMoney(created.reduce((t, i) => t + Number(i.expectedAmount || 0), 0))}` });
    res.status(200).json({ data: created, total: created.length });
  } catch (err) { next(err); }
};

export const updateScheduleItem = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId   = currentUserId(req);
    const { dueDate, expectedAmount, description, status } = req.body;

    const item = await SalePaymentSchedule.findOne({ _id: req.params.id, business, ...(await dealScope(req, business)) });
    if (!item) return next(createError(404, "Schedule item not found"));
    if (item.status === "paid") return next(createError(400, "Cannot edit a paid installment"));

    if (dueDate)          item.dueDate         = new Date(dueDate);
    if (expectedAmount != null) item.expectedAmount = Number(expectedAmount);
    if (description != null)    item.description    = description;
    if (status && ["upcoming", "overdue", "waived"].includes(status)) item.status = status;
    item.updatedBy = userId;

    const changed = item.modifiedPaths().filter((f) => ["dueDate", "expectedAmount", "description", "status"].includes(f));
    const waived = changed.includes("status") && item.status === "waived";
    await item.save();
    if (changed.length) {
      auditSale(req, business, {
        action: waived ? "schedule.waive" : "schedule.update", targetType: "SalePaymentSchedule", target: item, label: `Instalment ${item.installmentNumber}`,
        message: `${waived ? "Waived" : "Edited"} instalment ${item.installmentNumber} · ${auditMoney(item.expectedAmount)} (${changed.join(", ")})`,
        metadata: { deal: String(item.deal) },
      });
    }
    res.status(200).json(item);
  } catch (err) { next(err); }
};

export const linkPaymentToSchedule = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId   = currentUserId(req);
    const { paymentId } = req.body;

    const item    = await SalePaymentSchedule.findOne({ _id: req.params.id, business, ...(await dealScope(req, business)) });
    if (!item)    return next(createError(404, "Schedule item not found"));
    if (item.status === "paid") return next(createError(400, "Already marked as paid"));

    const payment = await SalePayment.findOne({ _id: paymentId, business, deal: item.deal, status: "paid" }).lean();
    if (!payment) return next(createError(404, "Payment not found or not confirmed"));

    // Explicit amount lets a payment cover an installment only partly (test 6.3) — defaults to
    // "as much as this installment still needs, capped at what the payment itself is worth" so the
    // existing one-click "fully covers it" use is unchanged when the caller omits it.
    const remaining = round2(Number(item.expectedAmount || 0) - Number(item.amountPaid || 0));
    const amount = req.body.amount != null ? round2(Number(req.body.amount)) : Math.min(remaining, Number(payment.amount || 0));
    if (!Number.isFinite(amount) || amount <= 0) return next(createError(400, "Invalid amount"));
    if (amount > remaining + 0.01) {
      return next(createError(400, `This installment only has KES ${remaining.toLocaleString()} left to cover — allocate the rest elsewhere`));
    }

    item.linkedPayments.push({ payment: payment._id, amount });
    item.amountPaid    = round2(Number(item.amountPaid || 0) + amount);
    item.linkedPayment = payment._id; // legacy "latest linked payment" field, kept in lockstep
    // Only a FULL match flips the lifecycle status to "paid" — a partial amount leaves status exactly
    // as it already was (upcoming/overdue, still following the due date); "Part Paid" is a display
    // label the frontend derives from amountPaid vs expectedAmount, not a status value of its own.
    if (item.amountPaid >= item.expectedAmount - 0.01) item.status = "paid";
    item.updatedBy = userId;
    await item.save();

    const populated = await SalePaymentSchedule.findById(item._id)
      .populate("linkedPayment", "paymentNumber amount paymentDate status")
      .populate("linkedPayments.payment", "paymentNumber amount paymentDate status")
      .lean();
    res.status(200).json(populated);
  } catch (err) { next(err); }
};

// Reverses one payment's contribution to this installment (test 6.3's necessary counterpart to
// linking — a staff member who linked the wrong payment, or the wrong amount, needs a way to undo it
// without going around the schedule entirely). Recomputes amountPaid and, if the item had been
// flipped to "paid" by that contribution, drops it back to a date-driven upcoming/overdue status.
export const unlinkPaymentFromSchedule = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId   = currentUserId(req);
    const { paymentId } = req.params;

    const item = await SalePaymentSchedule.findOne({ _id: req.params.id, business, ...(await dealScope(req, business)) });
    if (!item) return next(createError(404, "Schedule item not found"));

    const idx = item.linkedPayments.findIndex((l) => String(l.payment) === String(paymentId));
    if (idx === -1) return next(createError(404, "That payment isn't linked to this installment"));

    const [removed] = item.linkedPayments.splice(idx, 1);
    item.amountPaid = round2(Math.max(0, Number(item.amountPaid || 0) - Number(removed.amount || 0)));
    item.linkedPayment = item.linkedPayments.length
      ? item.linkedPayments[item.linkedPayments.length - 1].payment
      : null;
    if (item.status === "paid" && item.amountPaid < item.expectedAmount - 0.01) {
      item.status = item.dueDate < new Date() ? "overdue" : "upcoming";
    }
    item.updatedBy = userId;
    await item.save();

    const populated = await SalePaymentSchedule.findById(item._id)
      .populate("linkedPayment", "paymentNumber amount paymentDate status")
      .populate("linkedPayments.payment", "paymentNumber amount paymentDate status")
      .lean();
    res.status(200).json(populated);
  } catch (err) { next(err); }
};

export const deleteScheduleItem = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const item     = await SalePaymentSchedule.findOne({ _id: req.params.id, business, ...(await dealScope(req, business)) });
    if (!item)     return next(createError(404, "Schedule item not found"));
    if (item.status === "paid") return next(createError(400, "Cannot delete a paid installment — waive it instead"));
    await item.deleteOne();
    auditSale(req, business, { action: "schedule.delete", targetType: "SalePaymentSchedule", target: item, label: `Instalment ${item.installmentNumber}`, message: `Deleted instalment ${item.installmentNumber} · ${auditMoney(item.expectedAmount)}`, metadata: { deal: String(item.deal) } });
    res.status(200).json({ message: "Deleted" });
  } catch (err) { next(err); }
};

export const listAllSchedule = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const { status, dealId, dateFrom, dateTo } = req.query;
    const { page, limit, skip } = parsePagination(req, { defaultLimit: 100, maxLimit: 200 });

    const filter = { business };
    // "upcoming,overdue" = everything still owed (what the dashboard counts)
    if (status)  filter.status = String(status).includes(",") ? { $in: String(status).split(",").map((x) => x.trim()).filter(Boolean) } : status;
    if (dealId)  filter.deal   = dealId;
    const ownDeals = req.saleAdvocateId ? await ownAdvocateDealIds(req, business) : await ownDealIds(req, business);
    if (ownDeals) filter.$and = [{ deal: { $in: ownDeals } }];
    if (dateFrom || dateTo) {
      filter.dueDate = {};
      if (dateFrom) filter.dueDate.$gte = new Date(dateFrom);
      if (dateTo)   filter.dueDate.$lte = new Date(dateTo);
    }

    await recomputeBusinessStatuses(business);

    const [total, items] = await Promise.all([
      SalePaymentSchedule.countDocuments(filter),
      SalePaymentSchedule.find(filter)
        .populate({
          path: "deal",
          select: "dealNumber agreedPrice status",
          populate: [
            { path: "listing", select: "title listingNumber" },
            { path: "buyer",   select: "fullName phone" },
          ],
        })
        .populate("linkedPayment", "paymentNumber amount paymentDate")
        .sort({ dueDate: 1 })
        .skip(skip)
        .limit(limit)
        .lean(),
    ]);

    res.status(200).json({ data: items, total, page, limit });
  } catch (err) { next(err); }
};

// Header totals for the schedule page: one aggregate instead of two 500-row list fetches.
// Statuses are recomputed first so overdue/upcoming are correct. due30 = upcoming items due within
// the next 30 days (after the recompute every upcoming item has dueDate >= now).
export const getScheduleSummary = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    await recomputeBusinessStatuses(business);

    const now = new Date();
    const cutoff = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
    const ownDeals = req.saleAdvocateId ? await ownAdvocateDealIds(req, business) : await ownDealIds(req, business);
    const rows = await SalePaymentSchedule.aggregate([
      { $match: { business: new mongoose.Types.ObjectId(String(business)), status: { $in: ["overdue", "upcoming"] }, ...(ownDeals && { deal: { $in: ownDeals } }) } },
      // outstanding = expectedAmount - amountPaid — a partially-linked installment (status stays
      // upcoming/overdue, never flips to "paid" on a partial match) must only count what it still
      // actually needs here, not its full original amount.
      { $addFields: { outstanding: { $max: [0, { $subtract: ["$expectedAmount", { $ifNull: ["$amountPaid", 0] }] }] } } },
      {
        $group: {
          _id: "$status",
          count: { $sum: 1 },
          amount: { $sum: "$outstanding" },
          due30Count: { $sum: { $cond: [{ $lte: ["$dueDate", cutoff] }, 1, 0] } },
          due30Amount: { $sum: { $cond: [{ $lte: ["$dueDate", cutoff] }, "$outstanding", 0] } },
        },
      },
    ]);

    const by = Object.fromEntries(rows.map((r) => [r._id, r]));
    const overdue  = by.overdue  || {};
    const upcoming = by.upcoming || {};
    const pick = (r) => ({ count: r.count || 0, amount: r.amount || 0 });

    res.status(200).json({
      overdue:  pick(overdue),
      upcoming: pick(upcoming),
      due30:    { count: upcoming.due30Count || 0, amount: upcoming.due30Amount || 0 },
      // Flat aliases matching the names the page uses
      overdueAmt:  overdue.amount  || 0,
      due30Amt:    upcoming.due30Amount || 0,
      upcomingAmt: upcoming.amount || 0,
    });
  } catch (err) { next(err); }
};

export const getOverdueSchedule = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    // Optional ?limit=N (clamped 1..200); omitted keeps the historical 200-item behaviour.
    const limit = parseLimit(req.query.limit, 200, 200);
    await recomputeBusinessStatuses(business);
    const filter = { business, status: "overdue", ...(await dealScope(req, business)) };
    const [items, total] = await Promise.all([
      SalePaymentSchedule.find(filter)
        .select("deal installmentNumber dueDate expectedAmount description status")
        .populate("deal", "dealNumber agreedPrice status")
        .sort({ dueDate: 1 })
        .limit(limit)
        .lean(),
      SalePaymentSchedule.countDocuments(filter),
    ]);
    res.status(200).json({ data: items, total });
  } catch (err) { next(err); }
};

export const sendReminders = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const { itemIds = [], channel = "sms", customMessage = "" } = req.body;
    if (!itemIds.length) return next(createError(400, "No schedule item IDs provided"));
    if (!["sms", "email", "both"].includes(channel)) return next(createError(400, "channel must be sms, email, or both"));

    const items = await SalePaymentSchedule.find({
      business, _id: { $in: itemIds }, ...(await dealScope(req, business)),
      status: { $in: ["overdue", "upcoming"] },
    })
      .populate({
        path: "deal",
        select: "dealNumber agreedPrice",
        populate: [
          { path: "listing", select: "title" },
          { path: "buyer",   select: "fullName phone email" },
        ],
      })
      .lean();

    const { sent, failed, total, errors } = await sendRemindersForItems(business, items, { channel, customMessage });
    res.status(200).json({ sent, failed, total, errors });
  } catch (err) {
    next(err);
  }
};
