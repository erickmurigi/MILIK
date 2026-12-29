import mongoose from "mongoose";

// Running stock on hand per (business, location, product). InvStockEntry stays the full history;
// this row is the live figure. Every sale, delivery and transfer updates it in the same transaction
// as its entry, so a stock check is one indexed read instead of summing years of movements, and two
// tills can never both sell the last unit (the decrement is conditional on qty >= the amount taken).
//
// A row is created from the summed history the first time a (location, product) pair is touched
// (services/stockLedger.js), so a missing row means "no history yet" once the business is seeded.
const invStockLevelSchema = new mongoose.Schema(
  {
    business: { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true },
    location: { type: mongoose.Schema.Types.ObjectId, ref: "InvLocation", required: true },
    product:  { type: mongoose.Schema.Types.ObjectId, ref: "InvProduct", required: true },
    qty:      { type: Number, default: 0 },
  },
  { timestamps: true }
);

invStockLevelSchema.index({ business: 1, location: 1, product: 1 }, { unique: true });
invStockLevelSchema.index({ business: 1, product: 1 });

export default mongoose.model("InvStockLevel", invStockLevelSchema);
