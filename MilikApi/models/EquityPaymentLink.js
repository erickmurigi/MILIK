import mongoose from "mongoose";

// One row per Equity Jenga "Payment Link" we generate. Unlike CoopCollection/KcbCollection (one
// row per bank-pushed notification for a payment the tenant made unprompted), Equity has no
// pay-anytime-to-a-fixed-till product — we must call Jenga's create-payment-link API first
// (Jenga then delivers the link to the customer by SMS/email itself), and the tenant is already
// known at creation time. Jenga's IPN calls back later with the outcome. See
// equityPaymentLinks.js for the full flow and the real documentation this is built from.
const equityPaymentLinkSchema = new mongoose.Schema(
  {
    business:         { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true },
    equityConfigId:    { type: mongoose.Schema.Types.ObjectId,                 default: null  },
    tenant:           { type: mongoose.Schema.Types.ObjectId, ref: "Tenant",   required: true },
    createdBy:        { type: mongoose.Schema.Types.ObjectId, ref: "User",     default: null  },
    externalRef:      { type: String, trim: true, required: true },
    paymentLinkRef:   { type: String, trim: true, default: '' },
    amount:           { type: Number, required: true },
    currency:         { type: String, trim: true, default: 'KES' },
    description:      { type: String, trim: true, default: '' },
    notifications:    { type: [String], default: ['SMS'] },
    payerName:        { type: String, trim: true, default: '' },
    payerPhone:       { type: String, trim: true, default: '' },
    payerEmail:       { type: String, trim: true, default: '' },
    expiryDate:       { type: Date, default: null },
    status: {
      type:    String,
      enum:    ['pending', 'sent', 'paid', 'failed', 'expired', 'cancelled'],
      default: 'pending',
    },
    failureReason:    { type: String, trim: true, default: '' },
    matchedReceipt:   { type: mongoose.Schema.Types.ObjectId, ref: 'RentPayment', default: null },
    rawCreateResponse:{ type: mongoose.Schema.Types.Mixed, default: null },
    rawIpnPayload:    { type: mongoose.Schema.Types.Mixed, default: null },
    paidAt:           { type: Date, default: null },
    metadata:         { type: mongoose.Schema.Types.Mixed, default: {} },
  },
  { timestamps: true }
);

equityPaymentLinkSchema.index({ business: 1, externalRef: 1 }, { unique: true });
equityPaymentLinkSchema.index({ business: 1, status: 1 });
equityPaymentLinkSchema.index({ business: 1, createdAt: -1 });
equityPaymentLinkSchema.index({ business: 1, tenant: 1 });
// Finds the link a receipt came from when that receipt is reversed (services/collectionReceiptLink.js).
equityPaymentLinkSchema.index({ business: 1, matchedReceipt: 1 });

const EquityPaymentLink = mongoose.model("EquityPaymentLink", equityPaymentLinkSchema);
export default EquityPaymentLink;
