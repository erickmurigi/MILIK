import mongoose from "mongoose";

const coopCollectionSchema = new mongoose.Schema(
  {
    business:                 { type: mongoose.Schema.Types.ObjectId, ref: "Company",    required: true },
    coopConfigId:             { type: mongoose.Schema.Types.ObjectId,                    default: null  },
    institutionCode:          { type: String, trim: true, default: '' },
    transactionReferenceCode: { type: String, trim: true, required: true },
    documentReferenceNumber:  { type: String, trim: true, default: '' },
    tenantCode:               { type: String, trim: true, default: '' },
    amount:                   { type: Number, default: 0 },
    currency:                 { type: String, trim: true, default: 'KES' },
    paymentDate:              { type: Date, default: null },
    transactionDate:          { type: Date, default: null },
    bankCode:                 { type: String, trim: true, default: '' },
    branchCode:               { type: String, trim: true, default: '' },
    paymentMode:              { type: String, trim: true, default: '' },
    payerName:                { type: String, trim: true, default: '' },
    accountNumber:            { type: String, trim: true, default: '' },
    accountName:              { type: String, trim: true, default: '' },
    matchingStatus: {
      type:    String,
      enum:    ['unmatched', 'matched_tenant', 'captured', 'ignored'],
      default: 'unmatched',
    },
    tenant:        { type: mongoose.Schema.Types.ObjectId, ref: 'Tenant',      default: null },
    matchedReceipt:{ type: mongoose.Schema.Types.ObjectId, ref: 'RentPayment', default: null },
    rawPayload:    { type: mongoose.Schema.Types.Mixed,                         default: null },
    // Same shape as MpesaCollection's metadata — carries autoReceiptSkipReason so staff can see
    // why a matched payment didn't auto-post, without adding a dedicated column for it.
    metadata:      { type: mongoose.Schema.Types.Mixed,                         default: {} },
  },
  { timestamps: true }
);

coopCollectionSchema.index({ business: 1, transactionReferenceCode: 1 }, { unique: true });
coopCollectionSchema.index({ business: 1, matchingStatus: 1 });
// Finds the row a receipt came from when that receipt is reversed (services/collectionReceiptLink.js).
coopCollectionSchema.index({ business: 1, matchedReceipt: 1 });
coopCollectionSchema.index({ business: 1, createdAt: -1 });
coopCollectionSchema.index({ business: 1, tenantCode: 1 });
// listCoopCollections sorts by transactionDate (falling back to createdAt) — nothing above
// covers transactionDate at all, so this list has never been index-backed for its sort,
// with or without a status filter.
coopCollectionSchema.index({ business: 1, matchingStatus: 1, transactionDate: -1 });
coopCollectionSchema.index({ business: 1, transactionDate: -1 });

// Every index above is business-prefixed. routes/platformHealth.js's payments() aggregates/findOne
// filter by createdAt with NO business filter at all (platform-wide, Milik-admin-only health check)
// — this is what backs that query instead of a full collection scan.
coopCollectionSchema.index({ createdAt: -1 });

const CoopCollection = mongoose.model("CoopCollection", coopCollectionSchema);
export default CoopCollection;
