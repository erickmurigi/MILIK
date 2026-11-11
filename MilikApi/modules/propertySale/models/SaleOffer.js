import mongoose from "mongoose";

const OFFER_STATUSES = ["pending", "negotiating", "accepted", "rejected", "expired", "withdrawn"];
const RESERVATION_RELEASE_STATUSES = ["held", "released", "forfeited"];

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
    reservationExpiryDate:    { type: Date, default: null },
    reservationReleaseStatus: { type: String, enum: RESERVATION_RELEASE_STATUSES, default: "held" },
    reservationReleasedBy:    { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    reservationReleasedAt:    { type: Date, default: null },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

saleOfferSchema.index({ business: 1, offerNumber: 1 }, { unique: true });
saleOfferSchema.index({ business: 1, listing: 1, status: 1 });
saleOfferSchema.index({ business: 1, buyer: 1 });
saleOfferSchema.index({ business: 1, createdAt: -1 });
// Agent-scoped offer list: filter by agent, newest first
saleOfferSchema.index({ business: 1, agent: 1, createdAt: -1 });

export default mongoose.model("SaleOffer", saleOfferSchema);
