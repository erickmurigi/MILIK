import mongoose from "mongoose";

// Real cash an advocate sends Pink House specifically to recover one or more rechargeable owner
// expenses (a "sale_owner_expense" PaymentVoucher, the asset recognized on 1313 Owner Expense
// Recoverable) — a direct receivable settlement: Dr [cashbook] / Cr 1313, posted by
// propertySaleAccountingService.js's postAdvocateRechargeRemittance. An owner's statement
// (ownerStatementService.js) only shows a rechargeable expense as recovered once one of these posts
// against it — never merely because the voucher itself was paid to the service provider.
const allocationSchema = new mongoose.Schema(
  {
    voucher: { type: mongoose.Schema.Types.ObjectId, ref: "PaymentVoucher", required: true },
    amount: { type: Number, required: true, min: 0 },
  },
  { _id: false }
);

const saleAdvocateRechargeRemittanceSchema = new mongoose.Schema(
  {
    business: { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true },
    remittanceNumber: { type: String, required: true, trim: true },
    advocate: { type: mongoose.Schema.Types.ObjectId, ref: "SaleAdvocate", required: true, index: true },
    // Every allocation must belong to this same owner — a recharge remittance is always one owner's
    // recovery, even when it settles several of that owner's vouchers in one go.
    owner: { type: mongoose.Schema.Types.ObjectId, ref: "SaleOwner", required: true, index: true },
    allocations: { type: [allocationSchema], default: [] },
    amount: { type: Number, required: true, min: 0 },
    date: { type: Date, required: true, default: Date.now },
    // Where the advocate took the money from. "owner_trust" (the normal case when selling on an owner's
    // behalf): it came out of the trust money the advocate holds for `deal`, so on top of settling 1313
    // it also reduces what's held (1314) and what's owed to the owner (2185) — and counts as spent in
    // that deal's trust balance (dealProgress.js). "direct": the advocate (or owner) paid it some other
    // way, so only 1313 moves. Records made before this field existed are "direct".
    source: { type: String, enum: ["owner_trust", "direct"], default: "direct" },
    deal: { type: mongoose.Schema.Types.ObjectId, ref: "SaleDeal", default: null },
    // The company account the money actually landed in
    cashbook: { type: mongoose.Schema.Types.ObjectId, ref: "ChartOfAccount", default: null },
    reference: { type: String, trim: true, default: "" },
    notes: { type: String, trim: true, default: "" },
    // Same voided/audit-trail pattern used throughout this module — the record stays, the GL is
    // reversed, and every outstanding-balance aggregate excludes it.
    status: { type: String, enum: ["posted", "cancelled"], default: "posted" },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

saleAdvocateRechargeRemittanceSchema.index({ business: 1, remittanceNumber: 1 }, { unique: true });
saleAdvocateRechargeRemittanceSchema.index({ business: 1, advocate: 1, date: -1 });
saleAdvocateRechargeRemittanceSchema.index({ business: 1, date: -1 }); // list date range
saleAdvocateRechargeRemittanceSchema.index({ business: 1, owner: 1 });
// Trust spent per deal (dealProgress.js's dealAdvocateTrustBalances)
saleAdvocateRechargeRemittanceSchema.index({ business: 1, deal: 1, source: 1 }, { partialFilterExpression: { deal: { $type: "objectId" } } });
// Per-voucher recovered totals (recoverableExpense.js)
saleAdvocateRechargeRemittanceSchema.index({ business: 1, "allocations.voucher": 1 });

export default mongoose.model("SaleAdvocateRechargeRemittance", saleAdvocateRechargeRemittanceSchema);
