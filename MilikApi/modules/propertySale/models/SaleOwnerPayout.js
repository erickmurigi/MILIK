import mongoose from "mongoose";

// A physical payout of an owner's net sale proceeds — either from the company's own cash
// ("company_cashbook") or paid directly by the conveyancing advocate out of trust funds they
// hold for a specific deal ("advocate_trust"). See propertySaleAccountingService.js's
// postSaleOwnerPayout (Dr 2185 Owner Clearing / Cr 1314 or Cr Cashbook) for the GL side, and
// dealProgress.js's dealAdvocateTrustBalance for the deal-scoped trust-funds guard an
// advocate_trust payout must be checked against before it is created.
const SOURCES = ["company_cashbook", "advocate_trust"];

const saleOwnerPayoutSchema = new mongoose.Schema(
  {
    business: { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true },
    payoutNumber: { type: String, required: true, trim: true },
    owner: { type: mongoose.Schema.Types.ObjectId, ref: "SaleOwner", required: true, index: true },
    // Nullable — a payout need not be tied to one specific deal (an owner's net balance can span
    // several completed deals under their projects). For "advocate_trust", EITHER `deal` is set
    // (single-deal payout, the original behavior) OR `allocations` is set (a combined payout drawing
    // trust from several of the owner's deals in one go — e.g. the advocate collected proceeds across
    // 3 plots and hands it all to the owner in one payment) — never both.
    deal: { type: mongoose.Schema.Types.ObjectId, ref: "SaleDeal", default: null, index: true },
    // Per-deal breakdown of a combined advocate_trust payout — each entry's `amount` is that deal's own
    // full slice (including its share of any cgtAmount), so sum(allocations.amount) === amount +
    // cgtAmount exactly. dealAdvocateTrustBalance (dealProgress.js) reads this to know how much of a
    // given deal's trust this payout actually drew, the same way it reads the single `deal` field for a
    // non-allocated payout — both must stay in sync with that function if either shape ever changes.
    allocations: {
      type: [{ _id: false, deal: { type: mongoose.Schema.Types.ObjectId, ref: "SaleDeal", required: true }, amount: { type: Number, required: true, min: 0 } }],
      default: [],
    },
    amount: { type: Number, required: true, min: 0 },
    // Capital Gains Tax withheld from the owner's gross entitlement for this payout (computed externally
    // via KRA iTax, entered here for record-keeping) — CGT is always the OWNER's own personal obligation,
    // never a liability on this company's books (we're never the remitting party, unlike WHT on a
    // broker's commission), so this is pure audit metadata: it reduces what the owner is entitled to and
    // what actually left the trust/cashbook, but posts no separate GL leg of its own. See
    // postSaleOwnerPayout — the full (amount + cgtAmount) clears 2185, matching how the owner's claim was
    // reduced, even though only `amount` is cash the owner physically received.
    cgtAmount: { type: Number, default: 0, min: 0 },
    cgtReference: { type: String, trim: true, default: "" },
    date: { type: Date, default: Date.now },
    source: { type: String, enum: SOURCES, default: "company_cashbook" },
    // No correction path existed before this field — a mis-entered payout permanently corrupted the
    // owner's outstanding balance forever (resolveOwnerOutstandingBalance subtracts every payout with no
    // way to exclude a bad one). "cancelled" is the same voided/audit-trail pattern SalePayment already
    // uses — the record stays, the GL is reversed, and every balance aggregate excludes it going forward.
    status: { type: String, enum: ["paid", "cancelled"], default: "paid" },
    // The advocate who physically paid the owner — required when source is "advocate_trust".
    advocate: { type: mongoose.Schema.Types.ObjectId, ref: "SaleAdvocate", default: null },
    // The company account the money actually left from — only meaningful for "company_cashbook".
    cashbook: { type: mongoose.Schema.Types.ObjectId, ref: "ChartOfAccount", default: null },
    reference: { type: String, trim: true, default: "" },
    notes: { type: String, trim: true, default: "" },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

saleOwnerPayoutSchema.index({ business: 1, payoutNumber: 1 }, { unique: true });
saleOwnerPayoutSchema.index({ business: 1, owner: 1, date: -1 });
saleOwnerPayoutSchema.index({ business: 1, deal: 1 });
// Combined multi-deal payouts: the trust-balance and advocate-scope lookups match deal OR allocations.deal
saleOwnerPayoutSchema.index({ business: 1, "allocations.deal": 1 });
// Unfiltered payout list, newest first
saleOwnerPayoutSchema.index({ business: 1, date: -1 });

export default mongoose.model("SaleOwnerPayout", saleOwnerPayoutSchema);
