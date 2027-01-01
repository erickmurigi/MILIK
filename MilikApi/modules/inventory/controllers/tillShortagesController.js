// Till cash differences and shortages charged to staff (/api/inventory/till-shortages).
// How a difference comes about and is booked: services/tillShortages.js.
import mongoose from "mongoose";
import POSSession from "../models/POSSession.js";
import POSShortageCharge from "../models/POSShortageCharge.js";
import POSShortageRecovery from "../models/POSShortageRecovery.js";
import ChartOfAccount from "../../../models/ChartOfAccount.js";
import User from "../../../models/User.js";
import { runInvTransaction } from "../services/stockLedger.js";
import { resolveVoidDate } from "../../../services/ledgerPostingService.js";
import { createError } from "../../../utils/error.js";
import { round2 } from "../../../utils/math.js";
import { resolveActiveBusinessId, currentUserId, dayRangeFilter, nextSequenceNumber } from "../services/inventoryScope.js";
import {
  postShortageChargeLedger, reverseShortageChargeLedger, postShortageRecoveryLedger, reverseShortageRecoveryLedger, refreshInvBalances,
} from "../services/inventoryAccountingService.js";
import { assertNotOnDraftPayroll, beyondGap, VARIANCE_REASONS } from "../services/tillShortages.js";
import { personName } from "../services/posPins.js";
import { claimPaymentReference, releasePaymentReference } from "../../../services/paymentReferenceGuard.js";
import { logAuditEvent } from "../../../utils/auditLogger.js";

const EPS = 0.009;
const oid = (v) => new mongoose.Types.ObjectId(String(v));
const pageArgs = (q) => {
  const limit = Math.min(Math.max(Number(q.limit || 50), 1), 500);
  const page = Math.max(Number(q.page || 1), 1);
  return { limit, page, skip: (page - 1) * limit };
};
const kes = (n) => `KES ${Number(n || 0).toFixed(2)}`;
const closerNameOf = (s) => s.closedByName || (s.closedBy ? personName(s.closedBy) : "") || "Not recorded";
const remainingOf = (c) => round2(Number(c.amount || 0) - Number(c.recovered || 0));

const diffFilter = (business, q) => {
  const filter = { business: oid(business), status: "closed", hasCashDiff: true };
  const range = dayRangeFilter({ from: q.from, to: q.to });
  if (range) filter.closedAt = range;
  if (q.kind === "short") filter.cashVariance = { $lt: 0 };
  else if (q.kind === "over") filter.cashVariance = { $gt: 0 };
  if (["pending", "written_off", "charged"].includes(q.decision)) filter.varianceDecision = q.decision;
  if (mongoose.isValidObjectId(String(q.cashier || ""))) filter.closedBy = oid(q.cashier);
  if (q.beyond === "1") filter.$expr = { $gt: [{ $abs: "$cashVariance" }, { $add: [{ $ifNull: ["$cashDiffAllowed", 0] }, EPS] }] };
  return filter;
};

// ─── Shifts that closed with a cash difference ───────────────────────────────
export const listCashDifferences = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const filter = diffFilter(business, req.query);
    const { limit, page, skip } = pageArgs(req.query);
    const [rows, total, [sum]] = await Promise.all([
      POSSession.find(filter).sort({ closedAt: -1 }).skip(skip).limit(limit)
        .select("sessionNumber till location closedBy closedByName closedAt expectedCash closingFloat cashVariance cashDiffAllowed countAttempts varianceReason varianceNote varianceApprovedByName varianceDecision varianceDecisionNote varianceDecidedAt")
        .populate("till", "name").populate("location", "name").populate("closedBy", "surname otherNames email").lean(),
      POSSession.countDocuments(filter),
      POSSession.aggregate([
        { $match: filter },
        { $group: {
          _id: null,
          shortCount: { $sum: { $cond: [{ $lt: ["$cashVariance", 0] }, 1, 0] } },
          shortTotal: { $sum: { $cond: [{ $lt: ["$cashVariance", 0] }, { $abs: "$cashVariance" }, 0] } },
          overCount:  { $sum: { $cond: [{ $gt: ["$cashVariance", 0] }, 1, 0] } },
          overTotal:  { $sum: { $cond: [{ $gt: ["$cashVariance", 0] }, "$cashVariance", 0] } },
          pendingCount: { $sum: { $cond: [{ $eq: ["$varianceDecision", "pending"] }, 1, 0] } },
          pendingTotal: { $sum: { $cond: [{ $eq: ["$varianceDecision", "pending"] }, { $abs: "$cashVariance" }, 0] } },
        } },
      ]),
    ]);
    const charges = rows.length
      ? await POSShortageCharge.find({ business, session: { $in: rows.map((r) => r._id) }, status: { $ne: "cancelled" } })
        .select("session chargeNumber amount recovered status recoverBy staffName").lean()
      : [];
    const chargeBySession = new Map(charges.map((c) => [String(c.session), c]));
    const data = rows.map((s) => ({
      ...s,
      closedBy: s.closedBy ? { _id: s.closedBy._id } : null,
      closedByName: closerNameOf(s),
      reasonLabel: VARIANCE_REASONS[s.varianceReason] || "",
      beyondGap: beyondGap(s.cashVariance, s.cashDiffAllowed ?? 0),
      charge: chargeBySession.get(String(s._id)) || null,
    }));
    const summary = {
      shortCount: sum?.shortCount || 0, shortTotal: round2(sum?.shortTotal || 0),
      overCount: sum?.overCount || 0, overTotal: round2(sum?.overTotal || 0),
      pendingCount: sum?.pendingCount || 0, pendingTotal: round2(sum?.pendingTotal || 0),
      net: round2((sum?.overTotal || 0) - (sum?.shortTotal || 0)),
    };
    res.json({ success: true, data, total, page, pages: Math.max(1, Math.ceil(total / limit)), summary });
  } catch (err) { next(err); }
};

// ─── By cashier: one shortage is a mistake, a pattern is a problem ───────────
export const cashDifferencesByCashier = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const base = { business: oid(business), status: "closed" };
    const range = dayRangeFilter({ from: req.query.from, to: req.query.to });
    if (range) base.closedAt = range;
    const grouped = await POSSession.aggregate([
      { $match: base },
      { $group: {
        _id: { user: "$closedBy", label: { $cond: [{ $ifNull: ["$closedBy", false] }, null, "$closedByName"] } },
        label: { $max: "$closedByName" },
        shifts: { $sum: 1 },
        diffShifts: { $sum: { $cond: [{ $eq: ["$hasCashDiff", true] }, 1, 0] } },
        shortCount: { $sum: { $cond: [{ $lte: ["$cashVariance", -0.01] }, 1, 0] } },
        shortTotal: { $sum: { $cond: [{ $lt: ["$cashVariance", 0] }, { $abs: "$cashVariance" }, 0] } },
        overCount:  { $sum: { $cond: [{ $gte: ["$cashVariance", 0.01] }, 1, 0] } },
        overTotal:  { $sum: { $cond: [{ $gt: ["$cashVariance", 0] }, "$cashVariance", 0] } },
        beyondCount: { $sum: { $cond: [{ $gt: [{ $abs: "$cashVariance" }, { $add: [{ $ifNull: ["$cashDiffAllowed", 1e12] }, EPS] }] }, 1, 0] } },
        lastShortAt: { $max: { $cond: [{ $lt: ["$cashVariance", 0] }, "$closedAt", null] } },
      } },
      { $match: { diffShifts: { $gt: 0 } } },
    ]);
    const userIds = grouped.map((g) => g._id.user).filter(Boolean);
    const [users, charged] = await Promise.all([
      User.find({ _id: { $in: userIds } }).select("surname otherNames email").lean(),
      POSShortageCharge.aggregate([
        { $match: { business: oid(business), status: { $ne: "cancelled" }, ...(range ? { chargedAt: range } : {}) } },
        { $lookup: { from: "possessions", localField: "session", foreignField: "_id", as: "s", pipeline: [{ $project: { closedBy: 1 } }] } },
        { $group: { _id: { $first: "$s.closedBy" }, charged: { $sum: "$amount" }, recovered: { $sum: "$recovered" } } },
      ]),
    ]);
    const nameById = new Map(users.map((u) => [String(u._id), personName(u)]));
    const chargedBy = new Map(charged.map((c) => [String(c._id), c]));
    const data = grouped.map((g) => {
      const id = g._id.user ? String(g._id.user) : null;
      const ch = id ? chargedBy.get(id) : null;
      return {
        key: id || `n:${g.label || "unknown"}`,
        userId: id,
        name: (id && nameById.get(id)) || g.label || "Not recorded",
        shifts: g.shifts,
        diffShifts: g.diffShifts,
        shortCount: g.shortCount,
        shortTotal: round2(g.shortTotal),
        overCount: g.overCount,
        overTotal: round2(g.overTotal),
        beyondCount: g.beyondCount,
        shortRate: g.shifts ? round2((g.shortCount / g.shifts) * 100) : 0,
        lastShortAt: g.lastShortAt,
        charged: round2(ch?.charged || 0),
        stillOwed: round2((ch?.charged || 0) - (ch?.recovered || 0)),
      };
    }).sort((a, b) => b.shortTotal - a.shortTotal || b.shortCount - a.shortCount);
    res.json({ success: true, data, total: data.length, page: 1, pages: 1 });
  } catch (err) { next(err); }
};

const loadShortShift = async (business, id) => {
  if (!mongoose.isValidObjectId(String(id || ""))) throw createError(404, "Shift not found");
  const s = await POSSession.findOne({ _id: id, business, status: "closed" })
    .select("sessionNumber closedBy closedByName cashVariance varianceDecision").populate("closedBy", "surname otherNames email").lean();
  if (!s) throw createError(404, "Shift not found");
  if (!(Number(s.cashVariance) <= -0.01)) throw createError(400, "This shift was not short");
  return s;
};

// ─── Decide: the company takes the loss ──────────────────────────────────────
export const writeOffShortage = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const s = await loadShortShift(business, req.params.id);
    if (s.varianceDecision === "charged") throw createError(400, "This shortage is charged to staff — cancel the charge instead");
    const note = String(req.body?.note || "").trim().slice(0, 500);
    await POSSession.updateOne({ _id: s._id, business }, { $set: { varianceDecision: "written_off", varianceDecidedBy: userId || null, varianceDecidedAt: new Date(), varianceDecisionNote: note } });
    logAuditEvent({
      req, company: business, actor: { id: userId }, action: "inventory.pos.shortage_write_off", category: "inventory", severity: "important",
      targetType: "POSSession", targetId: s._id, targetName: s.sessionNumber,
      message: `Wrote off till shortage of ${kes(Math.abs(s.cashVariance))} on shift ${s.sessionNumber}${note ? `: ${note}` : ""}`,
    });
    res.json({ success: true, data: { _id: s._id, varianceDecision: "written_off" } });
  } catch (err) { next(err); }
};

// ─── Staff a shortage can be charged to ──────────────────────────────────────
// The till login that closed the shift is offered first; payroll needs the HR employee they are.
export const shortageStaffOptions = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const HREmployee = mongoose.models.HREmployee;
    const employees = HREmployee
      ? await HREmployee.find({ company: business, status: { $ne: "Terminated" } }).select("surname otherNames employeeNumber phoneNumber email").sort({ surname: 1 }).limit(1000).lean()
      : [];
    res.json({
      success: true,
      data: {
        payroll: employees.length > 0,
        employees: employees.map((e) => ({ _id: e._id, name: `${e.surname} ${e.otherNames}`.trim(), employeeNumber: e.employeeNumber || "", phone: e.phoneNumber || "", email: e.email || "" })),
      },
    });
  } catch (err) { next(err); }
};

const cleanRecovery = async (business, body, amount) => {
  const recoverBy = body.recoverBy === "payroll" ? "payroll" : "cash";
  let employee = null;
  let installment = null;
  if (recoverBy === "payroll") {
    if (!Number.isInteger(amount)) throw createError(400, "Salary deductions are in whole shillings — charge a whole amount");
    if (!mongoose.isValidObjectId(String(body.employee || ""))) throw createError(400, "Choose the employee whose salary it comes from");
    const HREmployee = mongoose.models.HREmployee;
    const emp = HREmployee && await HREmployee.findOne({ _id: body.employee, company: business, status: { $ne: "Terminated" } }).select("_id").lean();
    if (!emp) throw createError(404, "That employee was not found");
    employee = emp._id;
    if (body.installment !== undefined && body.installment !== null && body.installment !== "") {
      installment = Number(body.installment);
      if (!Number.isInteger(installment) || installment <= 0) throw createError(400, "The amount per pay run must be a whole number above zero");
    }
  }
  return { recoverBy, employee, installment };
};

// ─── Decide: the cashier makes it good ───────────────────────────────────────
export const chargeShortage = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const s = await loadShortShift(business, req.params.id);
    if (s.varianceDecision === "charged") throw createError(400, "This shortage is already charged");
    const short = round2(Math.abs(Number(s.cashVariance)));
    const amount = round2(Number(req.body?.amount));
    if (!Number.isFinite(amount) || amount <= 0) throw createError(400, "Enter the amount to charge");
    if (amount > short + EPS) throw createError(400, `The shift was ${kes(short)} short — charge no more than that`);
    const note = String(req.body?.note || "").trim().slice(0, 1000);
    if (!note) throw createError(400, "Note how this was agreed (e.g. \"Jane agreed in writing on 2 Jan\")");
    let staffUser = mongoose.isValidObjectId(String(req.body?.staffUser || "")) ? req.body.staffUser : (s.closedBy?._id || null);
    const user = staffUser ? await User.findById(staffUser).select("surname otherNames email").lean() : null;
    if (staffUser && !user) throw createError(404, "That staff member was not found");
    const staffName = (user ? personName(user) : "") || String(req.body?.staffName || "").trim() || closerNameOf(s);
    if (!staffName || staffName === "Not recorded") throw createError(400, "Choose who makes it good");
    const recovery = await cleanRecovery(business, req.body || {}, amount);
    const chargeNumber = await nextSequenceNumber(business, "pos_shortage_charge", "TSC");

    const { charge, touched } = await runInvTransaction(async (txn) => {
      const claimed = await POSSession.findOneAndUpdate(
        { _id: s._id, business, varianceDecision: { $ne: "charged" } },
        { $set: { varianceDecision: "charged", varianceDecidedBy: userId || null, varianceDecidedAt: new Date(), varianceDecisionNote: note } },
        { new: true, session: txn }
      );
      if (!claimed) throw createError(409, "This shortage was charged just now — reload");
      const [created] = await POSShortageCharge.create([{
        business, chargeNumber, session: s._id, sessionNumber: s.sessionNumber, amount,
        staffUser: user?._id || null, staffName, ...recovery, note, chargedAt: new Date(), chargedBy: userId || null,
      }], { session: txn });
      const accountIds = await postShortageChargeLedger({ businessId: business, charge: created, userId, session: txn });
      return { charge: created, touched: accountIds };
    });
    await refreshInvBalances(business, touched);
    logAuditEvent({
      req, company: business, actor: { id: userId }, action: "inventory.pos.shortage_charge", category: "inventory", severity: "critical",
      targetType: "POSShortageCharge", targetId: charge._id, targetName: charge.chargeNumber,
      message: `Charged ${kes(amount)} till shortage (shift ${s.sessionNumber}) to ${staffName}, got back ${recovery.recoverBy === "payroll" ? "from salary" : "in cash"}: ${note}`,
    });
    res.status(201).json({ success: true, data: charge.toObject() });
  } catch (err) { next(err); }
};

// ─── Charges ─────────────────────────────────────────────────────────────────
export const listShortageCharges = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const filter = { business: oid(business) };
    if (["open", "recovered", "cancelled"].includes(req.query.status)) filter.status = req.query.status;
    else filter.status = { $ne: "cancelled" }; // cancelled ones are audit trail: shown when asked for
    const range = dayRangeFilter({ from: req.query.from, to: req.query.to });
    if (range) filter.chargedAt = range;
    const term = String(req.query.search || "").trim();
    if (term) filter.$or = [{ staffName: { $regex: term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" } }, { chargeNumber: term.toUpperCase() }, { sessionNumber: term.toUpperCase() }];
    const { limit, page, skip } = pageArgs(req.query);
    const [rows, total, [sum]] = await Promise.all([
      POSShortageCharge.find(filter).sort({ chargedAt: -1 }).skip(skip).limit(limit)
        .populate("employee", "surname otherNames employeeNumber").populate("chargedBy", "surname otherNames email").lean(),
      POSShortageCharge.countDocuments(filter),
      POSShortageCharge.aggregate([
        { $match: { business: oid(business), status: "open" } },
        { $group: { _id: null, owed: { $sum: { $subtract: ["$amount", "$recovered"] } }, open: { $sum: 1 } } },
      ]),
    ]);
    res.json({
      success: true,
      data: rows.map((c) => ({ ...c, remaining: remainingOf(c), employeeName: c.employee ? `${c.employee.surname} ${c.employee.otherNames}`.trim() : "", chargedByName: c.chargedBy ? personName(c.chargedBy) : "" })),
      total, page, pages: Math.max(1, Math.ceil(total / limit)),
      summary: { owed: round2(sum?.owed || 0), open: sum?.open || 0 },
    });
  } catch (err) { next(err); }
};

export const getShortageCharge = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    if (!mongoose.isValidObjectId(String(req.params.id || ""))) throw createError(404, "Charge not found");
    const [charge, recoveries] = await Promise.all([
      POSShortageCharge.findOne({ _id: req.params.id, business }).populate("employee", "surname otherNames employeeNumber").populate("chargedBy", "surname otherNames email").lean(),
      POSShortageRecovery.find({ business, charge: req.params.id }).sort({ date: 1, createdAt: 1 }).populate("createdBy", "surname otherNames email").lean(),
    ]);
    if (!charge) throw createError(404, "Charge not found");
    res.json({ success: true, data: { ...charge, remaining: remainingOf(charge), recoveries } });
  } catch (err) { next(err); }
};

// change how it is got back (cash ↔ salary, the amount per pay run)
export const updateShortageCharge = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const charge = await POSShortageCharge.findOne({ _id: req.params.id, business });
    if (!charge) throw createError(404, "Charge not found");
    if (charge.status !== "open") throw createError(400, `This charge is ${charge.status}`);
    await assertNotOnDraftPayroll(charge._id);
    const remaining = remainingOf(charge);
    const recovery = await cleanRecovery(business, req.body || {}, Number.isInteger(remaining) ? remaining : charge.amount);
    if (recovery.recoverBy === "payroll" && !Number.isInteger(remaining)) throw createError(400, `KES ${remaining.toFixed(2)} is left — record the cents in cash first, then switch to salary`);
    Object.assign(charge, recovery);
    await charge.save();
    logAuditEvent({
      req, company: business, actor: { id: userId }, action: "inventory.pos.shortage_charge_update", category: "inventory", severity: "important",
      targetType: "POSShortageCharge", targetId: charge._id, targetName: charge.chargeNumber,
      message: `${charge.chargeNumber}: now got back ${recovery.recoverBy === "payroll" ? `from salary${recovery.installment ? ` (KES ${recovery.installment} per pay run)` : ""}` : "in cash"}`,
    });
    res.json({ success: true, data: charge.toObject() });
  } catch (err) { next(err); }
};

// ─── Collect: money paid back ────────────────────────────────────────────────
export const repayShortage = async (req, res, next) => {
  let business = null;
  let claimed = null;
  const recoveryId = new mongoose.Types.ObjectId();
  try {
    business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const { cashbookAccountId, date, reference } = req.body || {};
    const amount = round2(Number(req.body?.amount));
    if (!Number.isFinite(amount) || amount <= 0) throw createError(400, "Enter an amount above zero");
    if (!mongoose.isValidObjectId(String(cashbookAccountId || ""))) throw createError(400, "Choose the account the money went into");
    if (!date || Number.isNaN(new Date(date).getTime())) throw createError(400, "Enter the date");
    const [acc, existing] = await Promise.all([
      ChartOfAccount.findOne({ _id: cashbookAccountId, business }).select("name type isPosting isHeader").lean(),
      POSShortageCharge.findOne({ _id: req.params.id, business }).select("status amount recovered").lean(),
    ]);
    if (!acc) throw createError(404, "That account was not found");
    if (!acc.isPosting || acc.isHeader || acc.type !== "asset") throw createError(400, "Receive into a cash, bank or M-Pesa account");
    if (!existing) throw createError(404, "Charge not found");
    if (existing.status !== "open") throw createError(400, `This charge is ${existing.status}`);
    if (amount > remainingOf(existing) + EPS) throw createError(400, `Only ${kes(remainingOf(existing))} is still owed`);
    await assertNotOnDraftPayroll(existing._id);
    const ref = String(reference || "").trim();
    if (ref) {
      await claimPaymentReference({ business, reference: ref, sourceModel: "POSShortageRecovery", sourceId: recoveryId });
      claimed = ref;
    }
    const recoveryNumber = await nextSequenceNumber(business, "pos_shortage_recovery", "TSR");
    const { rec, touched } = await runInvTransaction(async (txn) => {
      const charge = await POSShortageCharge.findOne({ _id: req.params.id, business }).session(txn);
      if (!charge || charge.status !== "open") throw createError(409, "This charge changed just now — reload");
      if (amount > remainingOf(charge) + EPS) throw createError(409, `Only ${kes(remainingOf(charge))} is still owed — reload`);
      charge.recovered = round2(Number(charge.recovered || 0) + amount);
      if (remainingOf(charge) <= EPS) charge.status = "recovered";
      await charge.save({ session: txn });
      const [created] = await POSShortageRecovery.create([{
        _id: recoveryId, business, recoveryNumber, charge: charge._id, chargeNumber: charge.chargeNumber, staffName: charge.staffName,
        kind: "cash", amount, date: new Date(date), accountId: acc._id, accountName: acc.name, reference: ref, createdBy: userId || null,
      }], { session: txn });
      const accountIds = await postShortageRecoveryLedger({ businessId: business, charge, recovery: created, fromAccountId: acc._id, userId, session: txn });
      return { rec: created, touched: accountIds };
    });
    claimed = null;
    await refreshInvBalances(business, touched);
    logAuditEvent({
      req, company: business, actor: { id: userId }, action: "inventory.pos.shortage_repay", category: "inventory", severity: "important",
      targetType: "POSShortageRecovery", targetId: rec._id, targetName: rec.recoveryNumber,
      message: `${rec.staffName} paid back ${kes(amount)} on till shortage ${rec.chargeNumber} into ${acc.name}`,
    });
    res.status(201).json({ success: true, data: rec.toObject() });
  } catch (err) {
    if (claimed) await releasePaymentReference({ business, reference: claimed, sourceModel: "POSShortageRecovery", sourceId: recoveryId }).catch(() => {});
    next(err);
  }
};

export const voidShortageRepayment = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const reason = String(req.body?.reason || "").trim();
    if (!reason) throw createError(400, "Give a reason");
    const existing = await POSShortageRecovery.findOne({ _id: req.params.id, business }).select("kind status date").lean();
    if (!existing) throw createError(404, "Repayment not found");
    if (existing.kind === "payroll") throw createError(400, "A salary deduction is undone by reversing that payroll run");
    if (existing.status === "voided") throw createError(400, "Already voided");
    const reversalDate = await resolveVoidDate({ businessId: business, originalDate: existing.date });
    const { rec, touched } = await runInvTransaction(async (txn) => {
      const doc = await POSShortageRecovery.findOneAndUpdate(
        { _id: req.params.id, business, status: "confirmed" },
        { $set: { status: "voided", voidedAt: new Date(), voidedBy: userId || null, voidReason: reason } },
        { new: true, session: txn }
      );
      if (!doc) throw createError(409, "Already voided");
      const back = await POSShortageCharge.updateOne(
        { _id: doc.charge, business, recovered: { $gte: round2(doc.amount - EPS) } },
        [{ $set: { recovered: { $round: [{ $subtract: ["$recovered", doc.amount] }, 2] }, status: { $cond: [{ $eq: ["$status", "cancelled"] }, "cancelled", "open"] } } }],
        { session: txn }
      );
      if (!back.matchedCount) throw createError(409, "The charge does not show this repayment — nothing was voided");
      const accountIds = await reverseShortageRecoveryLedger({ businessId: business, recoveryIds: [doc._id], reason: `Repayment voided: ${reason}`, userId, session: txn, reversalDate });
      return { rec: doc, touched: accountIds };
    });
    await releasePaymentReference({ business, reference: rec.reference, sourceModel: "POSShortageRecovery", sourceId: rec._id }).catch(() => {});
    await refreshInvBalances(business, touched);
    logAuditEvent({
      req, company: business, actor: { id: userId }, action: "inventory.pos.shortage_repay_void", category: "inventory", severity: "critical",
      targetType: "POSShortageRecovery", targetId: rec._id, targetName: rec.recoveryNumber,
      message: `Voided ${kes(rec.amount)} repayment ${rec.recoveryNumber} on ${rec.chargeNumber}: ${reason}`,
    });
    res.json({ success: true, data: rec.toObject() });
  } catch (err) { next(err); }
};

// Cancel a charge: only while nothing has been got back. The shortage is the company's loss again.
export const cancelShortageCharge = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const reason = String(req.body?.reason || "").trim();
    if (!reason) throw createError(400, "Give a reason");
    const existing = await POSShortageCharge.findOne({ _id: req.params.id, business }).select("status recovered chargedAt").lean();
    if (!existing) throw createError(404, "Charge not found");
    if (existing.status === "cancelled") throw createError(400, "Already cancelled");
    if (Number(existing.recovered || 0) > EPS) throw createError(400, "Some of it has been got back — void those repayments first");
    await assertNotOnDraftPayroll(existing._id);
    const reversalDate = await resolveVoidDate({ businessId: business, originalDate: existing.chargedAt });
    const { charge, touched } = await runInvTransaction(async (txn) => {
      const doc = await POSShortageCharge.findOneAndUpdate(
        { _id: req.params.id, business, status: "open", recovered: { $lte: EPS } },
        { $set: { status: "cancelled", cancelledAt: new Date(), cancelledBy: userId || null, cancelReason: reason } },
        { new: true, session: txn }
      );
      if (!doc) throw createError(409, "This charge changed just now — reload");
      await POSSession.updateOne({ _id: doc.session, business }, { $set: { varianceDecision: "written_off", varianceDecidedBy: userId || null, varianceDecidedAt: new Date(), varianceDecisionNote: `Charge ${doc.chargeNumber} cancelled: ${reason}` } }, { session: txn });
      const accountIds = await reverseShortageChargeLedger({ businessId: business, chargeId: doc._id, userId, session: txn, reversalDate });
      return { charge: doc, touched: accountIds };
    });
    await refreshInvBalances(business, touched);
    logAuditEvent({
      req, company: business, actor: { id: userId }, action: "inventory.pos.shortage_charge_cancel", category: "inventory", severity: "critical",
      targetType: "POSShortageCharge", targetId: charge._id, targetName: charge.chargeNumber,
      message: `Cancelled till shortage charge ${charge.chargeNumber} (${kes(charge.amount)} on ${charge.staffName}) — written off: ${reason}`,
    });
    res.json({ success: true, data: charge.toObject() });
  } catch (err) { next(err); }
};
