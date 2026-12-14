import mongoose from "mongoose";

// One row per KCB Buni Instant Payment Notification (IPN) received. Mirrors CoopCollection.js
// exactly, field names adapted to what KCB's IPN payload actually carries (transactionReference,
// customerReference, tillNumber/organizationShortCode) — see the account-level sourcing notes in
// kcbCollections.js for why signature verification is not yet enforced on the inbound webhook.
const kcbCollectionSchema = new mongoose.Schema(
  {
    business:              { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true },
    kcbConfigId:            { type: mongoose.Schema.Types.ObjectId,                 default: null  },
    tillNumber:             { type: String, trim: true, default: '' },
    organizationShortCode:  { type: String, trim: true, default: '' },
    transactionReference:   { type: String, trim: true, required: true },
    requestId:              { type: String, trim: true, default: '' },
    channelCode:            { type: String, trim: true, default: '' },
    customerReference:      { type: String, trim: true, default: '' },
    tenantCode:             { type: String, trim: true, default: '' },
    amount:                 { type: Number, default: 0 },
    currency:               { type: String, trim: true, default: 'KES' },
    transactionDate:        { type: Date, default: null },
    payerName:              { type: String, trim: true, default: '' },
    payerMobileNumber:      { type: String, trim: true, default: '' },
    narration:              { type: String, trim: true, default: '' },
    creditAccountIdentifier:{ type: String, trim: true, default: '' },
    matchingStatus: {
      type:    String,
      enum:    ['unmatched', 'matched_tenant', 'captured', 'ignored'],
      default: 'unmatched',
    },
    tenant:        { type: mongoose.Schema.Types.ObjectId, ref: 'Tenant',      default: null },
    matchedReceipt:{ type: mongoose.Schema.Types.ObjectId, ref: 'RentPayment', default: null },
    rawPayload:    { type: mongoose.Schema.Types.Mixed,                         default: null },
    metadata:      { type: mongoose.Schema.Types.Mixed,                         default: {} },
  },
  { timestamps: true }
);

kcbCollectionSchema.index({ business: 1, transactionReference: 1 }, { unique: true });
kcbCollectionSchema.index({ business: 1, matchingStatus: 1 });
// Finds the row a receipt came from when that receipt is reversed (services/collectionReceiptLink.js).
kcbCollectionSchema.index({ business: 1, matchedReceipt: 1 });
kcbCollectionSchema.index({ business: 1, createdAt: -1 });
kcbCollectionSchema.index({ business: 1, tenantCode: 1 });
kcbCollectionSchema.index({ business: 1, matchingStatus: 1, transactionDate: -1 });
kcbCollectionSchema.index({ business: 1, transactionDate: -1 });

// Every index above is business-prefixed. routes/platformHealth.js's payments() aggregates/findOne
// filter by createdAt with NO business filter at all (platform-wide, Milik-admin-only health check)
// — this is what backs that query instead of a full collection scan.
kcbCollectionSchema.index({ createdAt: -1 });

const KcbCollection = mongoose.model("KcbCollection", kcbCollectionSchema);
export default KcbCollection;
