import mongoose from "mongoose";

const OFFER_STATUSES = ["pending", "negotiating", "accepted", "rejected", "expired", "withdrawn"];
const RESERVATION_RELEASE_STATUSES = ["held", "released", "forfeited"];
const RESERVATION_PAYMENT_STATUSES = ["pending", "paid"];

const saleOfferSchema = new mongoose.Schema(
  {
    business: { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true },
    offerNumber: { type: String, required: true, trim: true },
    listing: { type: mongoose.Schema.Types.ObjectId, ref: "SaleListing", required: true, index: true },
    buyer: { type: mongoose.Schema.Types.ObjectId, ref: "SaleBuyer", required: true, index: true },
    agent: { type: mongoose.Schema.Types.ObjectId, ref: "SaleAgent", default: null },
    offerAmount: { type: Number, required: true, min: 0 },
    counterOfferAmount: { type: Number, default: null },
    offerDate: { type: Date, default: Date.now },
    validityDate: { type: Date, default: null },
    status: { type: String, enum: OFFER_STATUSES, default: "pending", index: true },
    negotiationNotes: { type: String, trim: true, default: "" },
    notes: { type: String, trim: true, default: "" },
    // Company-defined obligations beyond the purchase price (offerAmount) — Water Deposit, Survey
    // Fee, etc. (see services/chargeTypes.js and SaleSettings.saleChargeTypes). Empty for every
    // existing offer and every company that never configures charge types.
    additionalCharges: [{
      _id: false,
      chargeType: { type: String, required: true, trim: true },
      label:      { type: String, required: true, trim: true },
      amount:     { type: Number, required: true, min: 0 },
    }],
    // Set once this offer is accepted and a reservation amount/expiry is agreed — independent of the
    // deal itself, since the reservation is a property of the accepted offer that precedes the sale
    // agreement. Default amount 0 / status "held" means no existing offer is affected.
    reservationAmount:        { type: Number, default: 0, min: 0 },
    // Stamped automatically the moment this offer first transitions to "accepted" (see
    // offersController.updateOfferStatus) — when the reservation itself began, distinct from
    // offerDate (when the offer was first made) and reservationExpiryDate (when it lapses).
    reservationDate:          { type: Date, default: null },
    reservationExpiryDate:    { type: Date, default: null },
    // Whether the reservationAmount has actually been received — a plain, manually-set status
    // (like reservationAmount itself), not derived from SalePayment records: the reservation is
    // agreed before any formal payment/allocation machinery exists for this offer.
    reservationPaymentStatus: { type: String, enum: RESERVATION_PAYMENT_STATUSES, default: "pending" },
    reservationReleaseStatus: { type: String, enum: RESERVATION_RELEASE_STATUSES, default: "held" },
    reservationReleasedBy:    { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    reservationReleasedAt:    { type: Date, default: null },
    // Set when the daily job (services/offerExpiryService.js) expired this offer, rather than a person.
    expiredAutomaticallyAt:   { type: Date, default: null },
    // Free-text conditions attached to the reservation (e.g. "subject to buyer's mortgage approval
    // by 30 Nov") — distinct from negotiationNotes (pre-acceptance back-and-forth) and notes
    // (general remarks), matching the doc's own named "Special Conditions" reservation field.
    specialConditions:        { type: String, trim: true, default: "" },
    // Set only via offersController.approveOfferDiscount — never through the generic update body.
    // Gates the pending -> accepted transition whenever offerAmount/counterOfferAmount undercuts
    // the listing's approved/standard price by more than SaleSettings.maxUnapprovedDiscountPercent.
    discountApprovedBy:     { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    discountApprovedAt:     { type: Date, default: null },
    // the price the approval was given at; it covers that price and higher (null on older approvals)
    discountApprovedAmount: { type: Number, default: null },
    // Cancelling a reservation (withdrawing an accepted offer) is requested by sales staff and only
    // takes effect when a manager approves it; the request and decision stay on the offer.
    cancellationRequest: {
      requestedBy:  { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
      requestedAt:  { type: Date, default: null },
      reason:       { type: String, trim: true, default: "" },
      feeOutcome:   { type: String, enum: ["", "released", "forfeited"], default: "" },
      decision:     { type: String, enum: ["", "pending", "approved", "rejected"], default: "" },
      decidedBy:    { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
      decidedAt:    { type: Date, default: null },
      decisionNote: { type: String, trim: true, default: "" },
    },
    discountApprovedReason: { type: String, trim: true, default: "" },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

saleOfferSchema.index({ business: 1, offerNumber: 1 }, { unique: true });
saleOfferSchema.index({ business: 1, listing: 1, status: 1 });
saleOfferSchema.index({ business: 1, buyer: 1 });
saleOfferSchema.index({ business: 1, createdAt: -1 });
saleOfferSchema.index({ business: 1, offerDate: -1 }); // Offers list / funnel date range
// Daily expiry job (services/offerExpiryService.js): accepted offers by reservation expiry; pending ones by status
saleOfferSchema.index({ business: 1, status: 1, reservationExpiryDate: 1 });
// Agent-scoped offer list: filter by agent, newest first
saleOfferSchema.index({ business: 1, agent: 1, createdAt: -1 });

export default mongoose.model("SaleOffer", saleOfferSchema);
