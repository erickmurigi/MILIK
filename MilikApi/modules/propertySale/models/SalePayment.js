import mongoose from "mongoose";

const PAYMENT_TYPES = ["deposit", "installment", "final_payment", "other"];
const PAYMENT_METHODS = ["cash", "mpesa", "bank_transfer", "cheque", "other"];
const PAYMENT_STATUSES = ["pending", "paid", "cancelled"];
// "direct" (default) = the company receives the money itself, exactly like before this field existed.
// "advocate_trust" = the advocate physically collected the money into their own trust account —
// the GL debit side goes to 1314 Advocate Trust Receivable instead of the cashbook until remitted.
const COLLECTION_METHODS = ["direct", "advocate_trust"];

const salePaymentSchema = new mongoose.Schema(
  {
    business: { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true },
    paymentNumber: { type: String, required: true, trim: true },
    deal: { type: mongoose.Schema.Types.ObjectId, ref: "SaleDeal", required: true, index: true },
    listing: { type: mongoose.Schema.Types.ObjectId, ref: "SaleListing", default: null },
    buyer: { type: mongoose.Schema.Types.ObjectId, ref: "SaleBuyer", default: null },
    paymentType: { type: String, enum: PAYMENT_TYPES, default: "installment" },
    amount: { type: Number, required: true, min: 0 },
    paymentDate: { type: Date, default: Date.now },
    paymentMethod: { type: String, enum: PAYMENT_METHODS, default: "bank_transfer" },
    cashbook: { type: mongoose.Schema.Types.ObjectId, ref: "ChartOfAccount", default: null },
    // The advocate who physically collected this payment (only meaningful when collectionMethod is
    // "advocate_trust", but stored regardless so a deal's advocate history stays visible either way).
    advocate: { type: mongoose.Schema.Types.ObjectId, ref: "SaleAdvocate", default: null },
    collectionMethod: { type: String, enum: COLLECTION_METHODS, default: "direct" },
    // Why this payment was taken differently from its project's "money collected by" setting (required
    // when it is — paymentsController.js). Empty when it matches.
    collectionOverrideReason: { type: String, trim: true, default: "" },
    reference: { type: String, trim: true, default: "" },
    // Set only when an "advocate_trust" payment is voided — voidPayment requires this (plus
    // refundConfirmed in the request) because voiding such a payment represents a real refund the
    // advocate must have actually made to the buyer, not just a data-entry correction.
    refundReference: { type: String, trim: true, default: "" },
    status: { type: String, enum: PAYMENT_STATUSES, default: "paid" },
    // Set once status flips to "paid" — either immediately on create (paymentConfirmation: "on_save",
    // every existing company's default) or later via confirmPayment ("on_review"). Null for a payment
    // still "pending".
    confirmedAt: { type: Date, default: null },
    confirmedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    notes: { type: String, trim: true, default: "" },
    // "Paid before going live on Milik" — the take-on import's one line per sale. Counts towards what
    // the buyer has paid, but it is not money received now: never posted to the books, left out of
    // the period collection figures, and can't be edited (void it and re-import instead).
    isTakeOn: { type: Boolean, default: false },
    // Splits `amount` across the deal's purchase price and/or its additionalCharges (SaleDeal.js) —
    // see services/chargeTypes.js. Empty for every existing payment and every payment that never
    // touches a deal's additional charges: that's the entire backward-compatibility mechanism for
    // this feature (sumPaidForDeal, postPropertySalePaymentLedger, etc. all treat an empty array as
    // "the whole amount is the purchase price," exactly today's behavior).
    allocations: [{
      _id: false,
      chargeType: { type: String, required: true, trim: true },
      amount:     { type: Number, required: true, min: 0.01 },
    }],
    // Bank slip / M-Pesa screenshot etc. attached as proof while the payment is still "pending" —
    // evidence alone never confirms a payment (same reuse-not-blind-trust discipline as everywhere
    // else in this module). Same shape as SaleDeal.documents.
    attachments: [{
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

salePaymentSchema.index({ business: 1, paymentNumber: 1 }, { unique: true });
salePaymentSchema.index({ business: 1, deal: 1, createdAt: -1 });
salePaymentSchema.index({ business: 1, deal: 1, status: 1 });
salePaymentSchema.index({ business: 1, paymentDate: -1 });
// totalCollected aggregate ({business, status:"paid"}) and status-filtered date sorts. `amount` on the
// end lets the payments-page total be summed from the index alone, without opening every payment.
// (Supersedes business_1_status_1_paymentDate_-1, which can be dropped once this one is built.)
salePaymentSchema.index({ business: 1, status: 1, paymentDate: -1, amount: 1 });
salePaymentSchema.index({ business: 1, buyer: 1 });
salePaymentSchema.index({ business: 1, deal: 1, paymentType: 1, status: 1 });
salePaymentSchema.index({ business: 1, paymentType: 1 });
salePaymentSchema.index({ business: 1, paymentMethod: 1 });

export default mongoose.model("SalePayment", salePaymentSchema);
