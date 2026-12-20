import mongoose from "mongoose";

const DEAL_STATUSES = ["active", "closed", "cancelled"];
// The four standard ways property is bought in Kenya: outright cash (closes fast, no drawn-out
// timeline to project), a developer's own structured installment plan, bank/mortgage financing, or
// an off-plan purchase (paid in installments against a construction/handover milestone schedule).
// Drives whether the deal form asks for an Expected Closing Date at all — cash deals don't need one.
const PAYMENT_PLANS = ["cash", "installment", "mortgage", "off_plan"];
// Separate from saleAgreementUploaded/saleAgreementUrl (a simple upload flag) — this tracks what the
// company's own lawyers have OFFICIALLY CONFIRMED, which the system must never infer just because a
// file was uploaded, a reservation was made, or a deposit was received. See services/chargeTypes.js's
// sibling comment style; this lives here since it's deal-specific, not a company-wide setting.
const LEGAL_STATUSES = ["not_prepared", "under_preparation", "sent_to_customer", "pending_signature", "signed_confirmed", "cancelled"];

const saleDealSchema = new mongoose.Schema(
  {
    business: { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true },
    dealNumber: { type: String, required: true, trim: true },
    offer: { type: mongoose.Schema.Types.ObjectId, ref: "SaleOffer", default: null },
    listing: { type: mongoose.Schema.Types.ObjectId, ref: "SaleListing", required: true, index: true },
    buyer: { type: mongoose.Schema.Types.ObjectId, ref: "SaleBuyer", required: true, index: true },
    agent: { type: mongoose.Schema.Types.ObjectId, ref: "SaleAgent", default: null },
    // Explicit per-deal override of which advocate handles this sale's conveyancing — e.g. the buyer
    // brought their own advocate, different from whichever one the project/listing defaults to. When
    // unset, visibility and trust-account scoping (middleware/advocateScope.js) fall back to the
    // listing's project's assignedAdvocate, then the listing's own assignedAdvocate (for a standalone
    // listing with no project). When set, it overrides those defaults entirely for this one deal.
    advocate: { type: mongoose.Schema.Types.ObjectId, ref: "SaleAdvocate", default: null },
    agreedPrice: { type: Number, required: true, min: 0 },
    paymentPlan: { type: String, enum: PAYMENT_PLANS, default: "installment" },
    dealDate: { type: Date, default: Date.now },
    expectedClosingDate: { type: Date, default: null },
    actualClosingDate: { type: Date, default: null },
    status: { type: String, enum: DEAL_STATUSES, default: "active", index: true },
    saleAgreementUploaded: { type: Boolean, default: false },
    saleAgreementUrl: { type: String, trim: true, default: "" },
    titleTransferDate: { type: Date, default: null },
    handoverNotes: { type: String, trim: true, default: "" },
    // Outcome of handing the sold unit over to PMS on close (when the project is linked to a PMS property):
    // "linked", or "failed"/"skipped" with the reason, so a failure is shown on the deal and can be retried
    pmsHandoff: {
      status:  { type: String, enum: ["linked", "failed", "skipped", null], default: null },
      message: { type: String, default: "" },
      at:      { type: Date, default: null },
    },
    stampDutyAmount: { type: Number, default: 0 },
    // A sale made before the company started using Milik, brought in by the take-on import
    // (services/takeOnImport.js): no commissions were created and its pre-go-live payments never touch the books.
    isTakeOn: { type: Boolean, default: false },
    notes: { type: String, trim: true, default: "" },
    // Company-defined obligations beyond the purchase price (agreedPrice) — see
    // services/chargeTypes.js and SaleSettings.saleChargeTypes. Each row keeps a stable _id so
    // SalePayment.allocations and a buyer statement can reference one specific charge. Empty for
    // every existing deal and every company that never configures charge types.
    additionalCharges: [{
      chargeType: { type: String, required: true, trim: true },
      label:      { type: String, required: true, trim: true },
      amount:     { type: Number, required: true, min: 0 },
    }],
    // ── Deposit-only deals (project.collectionMode "deposit_only", snapshotted here at creation) ──
    // The buyer pays the deposit to a programme / financier, never to the company: the company only confirms
    // it (depositConfirmations — no cash posting). When the confirmed total reaches depositAmount the agency
    // commission is earned and the deal closes. The balance of the price is the programme's business, so it
    // is never shown as owed. Empty / "full_price" for every other deal.
    collectionMode:     { type: String, enum: ["full_price", "deposit_only"], default: "full_price" },
    depositPct:         { type: Number, min: 0, max: 100, default: null },
    depositAmount:      { type: Number, min: 0, default: null },
    programmeReference: { type: String, trim: true, default: "" }, // allocation / application number on the programme portal
    depositConfirmations: [{
      date:        { type: Date, required: true },
      amount:      { type: Number, required: true, min: 0.01 },
      reference:   { type: String, trim: true, default: "" },  // the programme's receipt reference
      notes:       { type: String, trim: true, default: "" },
      confirmedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
      confirmedAt: { type: Date, default: Date.now },
      voided:      { type: Boolean, default: false },
      voidedAt:    { type: Date, default: null },
      voidedBy:    { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
      voidReason:  { type: String, trim: true, default: "" },
    }],
    depositCompletedAt: { type: Date, default: null },
    legalStatus: {
      status:            { type: String, enum: LEGAL_STATUSES, default: "not_prepared" },
      documentReference: { type: String, trim: true, default: "" },
      confirmedAt:       { type: Date, default: null },
      confirmedBy:       { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
      lawFirm:           { type: String, trim: true, default: "" },
    },
    documents: [{
      label:        { type: String, trim: true, default: "" },
      originalName: { type: String, trim: true },
      filename:     { type: String, trim: true },
      mimetype:     { type: String, trim: true },
      size:         { type: Number, default: 0 },
      uploadedAt:   { type: Date, default: Date.now },
      uploadedBy:   { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    }],
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

saleDealSchema.index({ business: 1, dealNumber: 1 }, { unique: true });
saleDealSchema.index({ business: 1, status: 1, createdAt: -1 });
// Unfiltered list/dashboard sort by newest, and report date-window filters
saleDealSchema.index({ business: 1, createdAt: -1 });
saleDealSchema.index({ business: 1, dealDate: -1 });
saleDealSchema.index({ business: 1, actualClosingDate: 1 });
saleDealSchema.index({ business: 1, listing: 1 });
saleDealSchema.index({ business: 1, buyer: 1 });
// Deposits-pending report: open deposit-only deals
saleDealSchema.index({ business: 1, collectionMode: 1, status: 1 });
// Agent-scoped deal list: filter by agent, newest first (supersedes the old { business, agent } prefix)
saleDealSchema.index({ business: 1, agent: 1, createdAt: -1 });
saleDealSchema.index({ business: 1, advocate: 1 });
saleDealSchema.index({ business: 1, offer: 1 });

export default mongoose.model("SaleDeal", saleDealSchema);
