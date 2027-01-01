// Cash differences at the till's close, and shortages charged to staff.
//
//   1. A gap up to the company's allowed amount (POS settings cashDiffAllowed, KES 100 by default) closes
//      as normal: a shortage is the company's loss (Dr 5020), an overage its gain.
//   2. Beyond it, the first count is refused with "count again" (and kept on the shift: countAttempts).
//   3. Still beyond it after the recount: the cashier gives a reason, and someone with "Approve closing
//      with a cash difference" (pos-sessions.variance) approves, by their own login or a manager PIN.
//   4. Managers are told at once (push).
//   5. A shortage beyond the gap waits for a manager's decision: write it off, or charge it to the
//      cashier (POSShortageCharge), got back in cash or from salary (POSShortageRecovery).
//   6. Payroll: an open charge set to "from salary" is added to the employee's next payroll run as a
//      deduction; when that run is approved the deduction clears the receivable (Dr 2174 / Cr 1285), and
//      reversing the run undoes it.
import mongoose from "mongoose";
import Company from "../../../models/Company.js";
import POSShortageCharge from "../models/POSShortageCharge.js";
import POSShortageRecovery from "../models/POSShortageRecovery.js";
import { runInvTransaction } from "./stockLedger.js";
import { postShortageRecoveryLedger, reverseShortageRecoveryLedger, refreshInvBalances } from "./inventoryAccountingService.js";
import { nextSequenceNumber } from "./inventoryScope.js";
import { loadStaff } from "./posPins.js";
import { sendPushToUsers, resolveUsersWithModuleAccess } from "../../../utils/pushNotify.js";
import { hasCompanyActionPermission } from "../../../utils/permissionControl.js";
import { round2 } from "../../../utils/math.js";
import { createError } from "../../../utils/error.js";

export const DEFAULT_CASH_DIFF_ALLOWED = 100;
const EPS = 0.009;

export const allowedGapOf = (settings) => {
  const n = Number(settings?.cashDiffAllowed);
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_CASH_DIFF_ALLOWED;
};
export const beyondGap = (variance, allowed) => Math.abs(round2(Number(variance || 0))) > Number(allowed) + EPS;

// why the drawer didn't match; "Cash missing" only makes sense for a shortage
export const VARIANCE_REASONS = {
  miscount:            "Counting mistake",
  wrong_change:        "Wrong change given",
  unrecorded_movement: "Cash in / out not recorded",
  missing_cash:        "Cash missing",
  other:               "Other",
};
export const cleanVarianceReason = (raw, { short }) => {
  const code = String(raw || "").trim();
  if (!code) return "";
  if (!VARIANCE_REASONS[code] || (code === "missing_cash" && !short)) throw createError(400, "Choose why the count is off");
  return code;
};

const codedError = (status, message, data) => Object.assign(createError(status, message), { data });
export const countOffError = (message) => codedError(409, message, { code: "CASH_COUNT_OFF" });
export const reasonNeededError = (message, short) => codedError(409, message, { code: "CASH_DIFF_REASON", direction: short ? "short" : "over" });

// ── 4. alert the managers ───────────────────────────────────────────────────────
/** Push to everyone who decides on till shortages (pos-shortages.decide), except whoever closed. Never throws. */
export const alertCashDifference = async ({ business, session, closerName, closerId = null }) => {
  try {
    const v = round2(Number(session.cashVariance || 0));
    const [company, candidates] = await Promise.all([
      Company.findById(business).lean(),
      resolveUsersWithModuleAccess(business, "inventory", ["Full access"]),
    ]);
    if (!company || !candidates.length) return 0;
    const staff = await Promise.all(candidates.filter((id) => id !== String(closerId || "")).map((id) => loadStaff(business, id)));
    const to = staff
      .filter((s) => s && hasCompanyActionPermission({ user: s.subject, company, moduleKey: "inventory", resource: "pos-shortages", action: "decide" }))
      .map((s) => String(s.user._id));
    if (!to.length) return 0;
    const reason = VARIANCE_REASONS[session.varianceReason];
    await sendPushToUsers(to, {
      title: `Till ${v < 0 ? "short" : "over"} KES ${Math.abs(v).toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
      body: `Shift ${session.sessionNumber} closed by ${closerName || "staff"}${reason ? ` · ${reason}` : ""}`,
      data: { type: "till_cash_difference", sessionId: String(session._id) },
    });
    return to.length;
  } catch (err) {
    console.error("[TillShortages] alert failed:", err?.message);
    return 0;
  }
};

// ── 6. payroll ──────────────────────────────────────────────────────────────────
const remainingOf = (c) => round2(Number(c.amount || 0) - Number(c.recovered || 0));
/** Whole shillings, as payroll deducts: what this run takes from one charge. */
const takeFrom = (c) => {
  const left = Math.floor(remainingOf(c) + EPS);
  const cap = Number(c.installment) > 0 ? Math.floor(Number(c.installment)) : left;
  return Math.max(0, Math.min(left, cap));
};

/** Open "from salary" charges by employee id, oldest first — loaded once per payroll run. What another
 *  draft run already takes counts as taken, so two drafts at once never deduct the same shilling twice. */
export const payrollChargesByEmployee = async (companyId, { periodId = null } = {}) => {
  const charges = await POSShortageCharge.find({ business: companyId, status: "open", recoverBy: "payroll", employee: { $ne: null } })
    .select("chargeNumber sessionNumber amount recovered installment employee chargedAt").sort({ chargedAt: 1 }).lean();
  if (!charges.length) return new Map();
  const HRPayslip = mongoose.models.HRPayslip;
  const onDrafts = HRPayslip ? await HRPayslip.aggregate([
    { $match: { company: new mongoose.Types.ObjectId(String(companyId)), status: "Draft", "tillShortages.charge": { $in: charges.map((c) => c._id) }, ...(periodId ? { payrollPeriod: { $ne: new mongoose.Types.ObjectId(String(periodId)) } } : {}) } },
    { $unwind: "$tillShortages" },
    { $group: { _id: "$tillShortages.charge", amount: { $sum: "$tillShortages.amount" } } },
  ]) : [];
  const reserved = new Map(onDrafts.map((r) => [String(r._id), r.amount]));
  const map = new Map();
  for (const raw of charges) {
    const c = { ...raw, recovered: round2(Number(raw.recovered || 0) + (reserved.get(String(raw._id)) || 0)) };
    const k = String(c.employee);
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(c);
  }
  return map;
};

/** Adds till shortage deductions to a payslip being built, never taking net pay below zero. */
export const addShortageDeductions = (slip, charges = []) => {
  const lines = [];
  let net = Number(slip.netSalary || 0);
  for (const c of charges) {
    const amount = Math.min(takeFrom(c), Math.floor(net));
    if (amount <= 0) continue;
    net -= amount;
    lines.push({ charge: c._id, chargeNumber: c.chargeNumber, amount });
  }
  if (!lines.length) return slip;
  const total = lines.reduce((s, l) => s + l.amount, 0);
  return {
    ...slip,
    otherDeductions: [...(slip.otherDeductions || []), ...lines.map((l) => ({ name: `Till shortage ${l.chargeNumber}`, amount: l.amount }))],
    totalDeductions: Number(slip.totalDeductions || 0) + total,
    netSalary: Math.max(0, Number(slip.netSalary || 0) - total),
    tillShortages: lines,
  };
};

/** A charge on a payroll run not yet approved can't be changed by hand: the payslip would go wrong. */
export const assertNotOnDraftPayroll = async (chargeId) => {
  const HRPayslip = mongoose.models.HRPayslip;
  if (!HRPayslip) return;
  const slip = await HRPayslip.findOne({ "tillShortages.charge": chargeId, status: "Draft" }).select("payrollPeriod").populate("payrollPeriod", "label").lean();
  if (slip) throw createError(409, `This shortage is on the draft payroll ${slip.payrollPeriod?.label || ""} — change it there first (re-run that payroll after)`);
};

/**
 * A payroll run was approved: each till shortage deduction on it is got back (Dr 2174 / Cr 1285).
 * Idempotent (resync calls it again): a charge already recovered by this run is skipped.
 * Returns { recovered, problems[] } — a deduction that can no longer apply is reported, never thrown.
 */
export const postPayrollShortageRecoveries = async ({ period, companyId, userId, deductionsAccount }) => {
  const HRPayslip = mongoose.models.HRPayslip;
  const slips = await HRPayslip.find({ payrollPeriod: period._id, company: companyId, "tillShortages.0": { $exists: true }, status: { $in: ["Approved", "Paid"] } })
    .select("tillShortages snapshot.name").lean();
  const problems = [];
  let recovered = 0;
  const touched = [];
  const date = new Date(period.year, period.month, 0); // last day of the payroll month, as the payroll journal
  for (const slip of slips) {
    for (const line of slip.tillShortages) {
      const done = await POSShortageRecovery.exists({ charge: line.charge, payrollPeriod: period._id, kind: "payroll", status: "confirmed" });
      if (done) continue;
      try {
        const recoveryNumber = await nextSequenceNumber(companyId, "pos_shortage_recovery", "TSR");
        const accountIds = await runInvTransaction(async (txn) => {
          const charge = await POSShortageCharge.findOne({ _id: line.charge, business: companyId }).session(txn);
          if (!charge || charge.status !== "open") throw createError(409, `${line.chargeNumber} is no longer open`);
          if (line.amount > remainingOf(charge) + EPS) throw createError(409, `${line.chargeNumber} only has KES ${remainingOf(charge).toFixed(2)} left`);
          charge.recovered = round2(Number(charge.recovered || 0) + line.amount);
          if (remainingOf(charge) <= EPS) charge.status = "recovered";
          await charge.save({ session: txn });
          const [rec] = await POSShortageRecovery.create([{
            business: companyId, recoveryNumber, charge: charge._id, chargeNumber: charge.chargeNumber, staffName: charge.staffName,
            kind: "payroll", amount: line.amount, date, accountId: deductionsAccount._id, accountName: deductionsAccount.name || "",
            payrollPeriod: period._id, payslip: slip._id, periodLabel: period.label || "", createdBy: userId || null,
          }], { session: txn });
          return postShortageRecoveryLedger({ businessId: companyId, charge, recovery: rec, fromAccountId: deductionsAccount._id, userId, session: txn });
        });
        touched.push(...accountIds);
        recovered += line.amount;
      } catch (err) {
        problems.push(`${line.chargeNumber} (${slip.snapshot?.name || "employee"}): ${err.message}`);
      }
    }
  }
  await refreshInvBalances(companyId, touched);
  return { recovered, problems };
};

/** A payroll run was reversed: what it got back on till shortages is owed again. */
export const reversePayrollShortageRecoveries = async ({ period, companyId, userId }) => {
  const recs = await POSShortageRecovery.find({ business: companyId, payrollPeriod: period._id, kind: "payroll", status: "confirmed" }).select("_id").lean();
  if (!recs.length) return 0;
  const touched = await runInvTransaction(async (txn) => {
    const ids = [];
    for (const { _id } of recs) {
      const rec = await POSShortageRecovery.findOneAndUpdate(
        { _id, status: "confirmed" },
        { $set: { status: "voided", voidedAt: new Date(), voidedBy: userId || null, voidReason: `Payroll ${period.label || ""} reversed` } },
        { new: true, session: txn }
      );
      if (!rec) continue;
      await POSShortageCharge.updateOne(
        { _id: rec.charge, business: companyId },
        [{ $set: { recovered: { $round: [{ $max: [0, { $subtract: ["$recovered", rec.amount] }] }, 2] }, status: { $cond: [{ $eq: ["$status", "cancelled"] }, "cancelled", "open"] } } }],
        { session: txn }
      );
      ids.push(...(await reverseShortageRecoveryLedger({ businessId: companyId, recoveryIds: [rec._id], reason: `Payroll ${period.label || ""} reversed`, userId, session: txn })));
    }
    return ids;
  });
  await refreshInvBalances(companyId, touched);
  return recs.length;
};
