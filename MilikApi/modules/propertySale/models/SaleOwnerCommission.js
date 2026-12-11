import mongoose from "mongoose";
import { round2 } from "../../../utils/math.js";

const STATUSES = ["pending", "approved", "cancelled"];

// The company's own agency commission for selling on an owner's behalf — structurally parallel to
// SaleCommission (the broker's cut) but simpler: no WHT, no payout/disbursement, since this is the
// company's own recognized revenue, never paid out to a third party. Created once per deal, alongside
// the broker SaleCommission, only when the deal's listing -> project resolves to a non-null owner.
const saleOwnerCommissionSchema = new mongoose.Schema(
  {
    business: { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true },
    commissionNumber: { type: String, required: true, trim: true },
    deal: { type: mongoose.Schema.Types.ObjectId, ref: "SaleDeal", required: true, index: true },
    owner: { type: mongoose.Schema.Types.ObjectId, ref: "SaleOwner", required: true, index: true },
    listing: { type: mongoose.Schema.Types.ObjectId, ref: "SaleListing", default: null },
    buyer: { type: mongoose.Schema.Types.ObjectId, ref: "SaleBuyer", default: null },
    saleAmount: { type: Number, required: true, min: 0 },
    commissionRate: { type: Number, required: true, min: 0 },
    commissionType: { type: String, enum: ["percentage", "flat"], default: "percentage" },
    commissionAmount: { type: Number, required: true, min: 0 },
    status: { type: String, enum: STATUSES, default: "pending", index: true },
    // Snapshot of SaleSettings.commissionReleaseSchedule.ownerCommissionTiers at creation time. Empty =
    // immediate release (today's exact behavior) — nothing below is used.
    releaseSchedule: {
      type: [{ _id: false, thresholdPct: Number, releasePct: Number }],
      default: [],
    },
    // True when releaseSchedule was set per-deal (buyer/broker agreed different terms) rather than
    // copied from company settings — resyncOpenCommissionReleaseSchedules skips these so a later
    // company-wide schedule edit never overwrites a deal-negotiated one.
    releaseScheduleOverridden: { type: Boolean, default: false },
    releasedAmount: { type: Number, default: 0, min: 0 },
    tierReleases: [{
      _id: { type: mongoose.Schema.Types.ObjectId, default: () => new mongoose.Types.ObjectId() },
      thresholdPct: Number,
      releasePct: Number,
      amount: Number,
      accruedAt: { type: Date, default: Date.now },
      // True when this tier's income was deferred (the deal had advocate-trust money at release time,
      // so the cash wasn't in the company's hands yet) — posted to 2186 Agency Commission Payable
      // (Unremitted) instead of straight to 4430, pending an explicit SaleAgencyCommissionPayout. False
      // for a tier recognized immediately (the deal's proceeds were already in the company's own
      // cashbook, so there's nothing for an advocate to hand over).
      deferred: { type: Boolean, default: false },
      // set when a deferred tier was recognised from money the company already holds, because the
      // advocate's trust could no longer pay it over (recognizeDeferredAgencyTier)
      recognizedAt: { type: Date, default: null },
    }],
    // ── Deposit-only deals: the commission is a RECEIVABLE from the owner (the programme), not a deduction
    // from owner money the company holds. Earned once the deal's deposit is complete (one 100% tier, posted
    // Dr 1315 / Cr 4430 [+ Cr output VAT]); then collected over time through SaleCommissionReceipt matching.
    // receivableAmount = commissionAmount + vatAmount (what the owner owes, before any WHT it deducts).
    collectionMode:   { type: String, enum: ["full_price", "deposit_only"], default: "full_price" },
    vatRate:          { type: Number, min: 0, default: 0 },
    vatAmount:        { type: Number, min: 0, default: 0 },
    receivableAmount: { type: Number, min: 0, default: 0 },
    receivedAmount:   { type: Number, min: 0, default: 0 }, // cleared by matched receipts (gross of WHT)
    writtenOffAmount: { type: Number, min: 0, default: 0 },
    writeOff: {
      at:     { type: Date, default: null },
      by:     { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
      reason: { type: String, trim: true, default: "" },
    },
    // not_earned → earned → partly_paid → paid, or written_off. "none" for full-price commissions.
    collectionStatus: { type: String, enum: ["none", "not_earned", "earned", "partly_paid", "paid", "written_off"], default: "none", index: true },
    earnedAt:         { type: Date, default: null },
    notes: { type: String, trim: true, default: "" },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

// Outstanding owed by the owner on a deposit-only commission
saleOwnerCommissionSchema.virtual("outstandingAmount").get(function () {
  return round2(Math.max(0, Number(this.receivableAmount || 0) - Number(this.receivedAmount || 0) - Number(this.writtenOffAmount || 0)));
});

saleOwnerCommissionSchema.pre("validate", function (next) {
  for (const f of ["commissionAmount", "releasedAmount", "vatAmount", "receivableAmount", "receivedAmount", "writtenOffAmount"]) {
    if (typeof this[f] === "number" && this.isModified(f)) this[f] = round2(this[f]);
  }
  next();
});

saleOwnerCommissionSchema.index({ business: 1, commissionNumber: 1 }, { unique: true });
saleOwnerCommissionSchema.index({ business: 1, owner: 1, status: 1 });
saleOwnerCommissionSchema.index({ business: 1, deal: 1 });
saleOwnerCommissionSchema.index({ business: 1, status: 1, createdAt: -1 });
// Receivables: open deposit-only commissions per payer, oldest first
saleOwnerCommissionSchema.index({ business: 1, owner: 1, collectionStatus: 1, earnedAt: 1 });

export default mongoose.model("SaleOwnerCommission", saleOwnerCommissionSchema);
