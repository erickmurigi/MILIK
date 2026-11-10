import mongoose from "mongoose";
import PaymentVoucher from "../../../models/PaymentVoucher.js";
import SaleAdvocateRechargeRemittance from "../models/SaleAdvocateRechargeRemittance.js";
import { round2 } from "../../../utils/math.js";

const toId = (v) => new mongoose.Types.ObjectId(String(v));

// Each of an owner's recoverable-expense vouchers (approved/paid "sale_owner_expense" PaymentVouchers —
// the asset recognized on 1313 Owner Expense Recoverable) with its own still-outstanding balance,
// oldest-due-first, net of whatever's already been recovered against that SAME voucher via
// SaleAdvocateRechargeRemittance.allocations — an advocate deliberately remits cash earmarked for one or
// more named vouchers (see propertySaleAccountingService.js's postAdvocateRechargeRemittance, Dr
// cashbook / Cr 1313). Fully recovered vouchers (outstanding <= 0) are left out.
//
// Owner-scoped, not deal-scoped — a recharge made on one deal can be recovered independently of which
// deal of the same owner it's tied to.
//
// A caller allocating a remittance against outstanding expenses walks this list oldest-first, taking
// min(voucher.outstanding, amountLeftToAllocate) from each.
export const outstandingRecoverableExpenseVouchers = async (business, ownerId) =>
  (await outstandingRecoverableExpenseVouchersByOwner(business, [ownerId])).get(String(ownerId));

// Batch form of the above (the one implementation both use): every owner's list in 2 queries total.
// Returns a Map keyed by owner id string, with an entry (possibly []) for every id passed in.
export const outstandingRecoverableExpenseVouchersByOwner = async (business, ownerIds) => {
  const out = new Map(ownerIds.map((id) => [String(id), []]));
  if (!ownerIds.length) return out;
  const vouchers = await PaymentVoucher.find({
    business, saleOwner: { $in: ownerIds }, category: "sale_owner_expense", status: { $in: ["approved", "paid"] },
  }).select("amount dueDate paidDate narration payeeName voucherNo saleProject saleOwner").sort({ dueDate: 1, _id: 1 }).lean();
  if (!vouchers.length) return out;

  const voucherIds = vouchers.map((v) => toId(v._id));
  const rechargeRows = await SaleAdvocateRechargeRemittance.aggregate([
    { $match: { business: toId(business), status: { $ne: "cancelled" }, "allocations.voucher": { $in: voucherIds } } },
    { $unwind: "$allocations" },
    { $match: { "allocations.voucher": { $in: voucherIds } } },
    { $group: { _id: "$allocations.voucher", total: { $sum: "$allocations.amount" } } },
  ]);
  const recoveredByVoucher = new Map();
  for (const r of rechargeRows) {
    const key = String(r._id);
    recoveredByVoucher.set(key, round2((recoveredByVoucher.get(key) || 0) + (r.total || 0)));
  }

  // vouchers are already oldest-due-first, so each owner's list keeps that order
  for (const v of vouchers) {
    const outstanding = round2(Math.max(0, Number(v.amount || 0) - (recoveredByVoucher.get(String(v._id)) || 0)));
    if (!(outstanding > 0)) continue;
    out.get(String(v.saleOwner))?.push({
      voucherId: v._id,
      amount: round2(v.amount || 0),
      outstanding,
      dueDate: v.dueDate || null,
      paidDate: v.paidDate || null,
      narration: v.narration || "",
      payeeName: v.payeeName || "",
      voucherNo: v.voucherNo || "",
      saleProject: v.saleProject || null,
    });
  }
  return out;
};

// Outstanding recoverable-expense balance for an owner — the sum of outstandingRecoverableExpenseVouchers
// above. Owner-scoped, not deal-scoped (see that function's comment for why).
export const outstandingRecoverableExpense = async (business, ownerId) =>
  round2((await outstandingRecoverableExpenseVouchers(business, ownerId)).reduce((sum, v) => sum + v.outstanding, 0));
