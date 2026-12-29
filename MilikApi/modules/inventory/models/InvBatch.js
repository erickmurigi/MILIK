import mongoose from "mongoose";

// Batch (lot) stock for products with trackBatches on: a breakdown of the same on-hand figure
// InvStockLevel carries, per (business, location, product, batchNumber). The engine
// (services/stockBatches.js) moves these in the same transaction as the stock entry, so the batches of
// a product at a location always add up to its InvStockLevel there.
//
// batchNumber "" is the unbatched bucket: stock that was on hand before batch tracking was turned on,
// stock found in a stock take, or a positive adjustment without a batch. It has no expiry.
//
// Batches only split quantities — cost stays the product's weighted average and the books don't change.
const invBatchSchema = new mongoose.Schema(
  {
    business:    { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true },
    location:    { type: mongoose.Schema.Types.ObjectId, ref: "InvLocation", required: true },
    product:     { type: mongoose.Schema.Types.ObjectId, ref: "InvProduct", required: true },
    batchNumber: { type: String, trim: true, default: "" },
    expiryDate:  { type: Date, default: null },
    qtyOnHand:   { type: Number, default: 0 },
    receivedAt:  { type: Date, default: Date.now },   // first time this batch arrived here (FEFO tie-break)
  },
  { timestamps: true }
);

invBatchSchema.index({ business: 1, location: 1, product: 1, batchNumber: 1 }, { unique: true });
invBatchSchema.index({ business: 1, product: 1, location: 1, expiryDate: 1, receivedAt: 1 });
invBatchSchema.index({ business: 1, expiryDate: 1, qtyOnHand: 1 });

export default mongoose.model("InvBatch", invBatchSchema);
