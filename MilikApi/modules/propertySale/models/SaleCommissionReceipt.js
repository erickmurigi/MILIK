import mongoose from "mongoose";
import { round2 } from "../../../utils/math.js";

// Money an owner (a programme such as Boma Yangu, or a developer) pays the company for agency commissions
// earned on deposit-only deals. Posted once when it arrives — Dr cashbook (net) + Dr 1316 WHT recoverable /
// Cr 1315 Agency Commission Receivable (gross) — and matched to specific commissions now or later:
// matching only moves amounts between `allocations` and `unallocatedAmount` (and each commission's
// receivedAmount); it never touches the ledger, so a payment that arrives with no breakdown can sit
// "on account" for as long as it takes.
const saleCommissionReceiptSchema = new mongoose.Schema(
  {
    business:      { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true },
    receiptNumber: { type: String, required: true, trim: true },
    owner:         { type: mongoose.Schema.Types.ObjectId, ref: "SaleOwner", required: true, index: true },
    date:          { type: Date, required: true },
    amountReceived: { type: Number, required: true, min: 0.01 }, // what reached the bank
    whtAmount:     { type: Number, min: 0, default: 0 },          // tax the owner withheld (claimable)
    whtRate:       { type: Number, min: 0, max: 100, default: 0 }, // % of the gross it represents (as entered)
    grossAmount:   { type: Number, required: true, min: 0.01 },   // amountReceived + whtAmount = receivable cleared
    cashbook:      { type: mongoose.Schema.Types.ObjectId, ref: "ChartOfAccount", required: true },
    reference:     { type: String, trim: true, default: "" },
    notes:         { type: String, trim: true, default: "" },
    allocations: [{
      ownerCommission: { type: mongoose.Schema.Types.ObjectId, ref: "SaleOwnerCommission", required: true },
      deal:            { type: mongoose.Schema.Types.ObjectId, ref: "SaleDeal", default: null },
      amount:          { type: Number, required: true, min: 0.01 }, // gross amount applied to that commission
      allocatedAt:     { type: Date, default: Date.now },
      allocatedBy:     { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    }],
    unallocatedAmount: { type: Number, min: 0, default: 0 },
    status:      { type: String, enum: ["active", "void"], default: "active", index: true },
    voidedAt:    { type: Date, default: null },
    voidedBy:    { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    voidReason:  { type: String, trim: true, default: "" },
    createdBy:   { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

saleCommissionReceiptSchema.pre("validate", function (next) {
  for (const f of ["amountReceived", "whtAmount", "grossAmount", "unallocatedAmount"]) {
    if (typeof this[f] === "number") this[f] = round2(this[f]);
  }
  next();
});

saleCommissionReceiptSchema.index({ business: 1, receiptNumber: 1 }, { unique: true });
saleCommissionReceiptSchema.index({ business: 1, owner: 1, status: 1, date: -1 });
saleCommissionReceiptSchema.index({ business: 1, status: 1, date: -1 }); // list date range
saleCommissionReceiptSchema.index({ business: 1, "allocations.ownerCommission": 1 });

export default mongoose.model("SaleCommissionReceipt", saleCommissionReceiptSchema);
