import mongoose from "mongoose";
import { posEtimsStatusSchema } from "./posEtimsStatus.js";

// A customer return against one POS sale: what came back, whether it went back on the shelf, and how
// the money went back. Amounts are the customer's own figures from the sale line (VAT and discount
// included), pro-rated per unit, so a full return refunds exactly what was paid.
const returnLineSchema = new mongoose.Schema(
  {
    saleLine:    { type: mongoose.Schema.Types.ObjectId, required: true }, // POSSale.lines._id
    product:     { type: mongoose.Schema.Types.ObjectId, ref: "InvProduct", required: true },
    productName: { type: String, trim: true, default: "" },
    sku:         { type: String, trim: true, default: "" },
    qty:         { type: Number, required: true, min: 0.001 },
    netAmount:   { type: Number, default: 0 },  // excl. VAT
    vatAmount:   { type: Number, default: 0 },
    lineTotal:   { type: Number, default: 0 },  // refunded for this line, VAT included
    costPrice:   { type: Number, default: 0 },  // the cost it left at on the sale
    restock:     { type: Boolean, default: true }, // false = damaged / not resellable
    // batch-tracked products: the sale's batches this return came out of (restocked into them)
    batches: [{
      _id: false,
      batchNumber: { type: String, trim: true, default: "" },
      expiryDate:  { type: Date, default: null },
      qty:         { type: Number, default: 0 },
    }],
    serials:     { type: [String], default: undefined }, // serial-tracked: the units that came back
  },
  { _id: true }
);

const refundLineSchema = new mongoose.Schema(
  {
    method: { type: String, required: true, trim: true, lowercase: true },
    amount: { type: Number, required: true, min: 0 },
    ref:    { type: String, trim: true, default: "" },
  },
  { _id: false }
);

const posReturnSchema = new mongoose.Schema(
  {
    business:     { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true, index: true },
    returnNumber: { type: String, required: true, trim: true },
    sale:         { type: mongoose.Schema.Types.ObjectId, ref: "POSSale", required: true, index: true },
    receiptNumber:{ type: String, trim: true, default: "" },     // the original receipt, for search/print
    location:     { type: mongoose.Schema.Types.ObjectId, ref: "InvLocation", required: true },
    session:      { type: mongoose.Schema.Types.ObjectId, ref: "POSSession", default: null }, // till that paid any cash back
    lines:        [returnLineSchema],
    refunds:      [refundLineSchema],
    totalNet:     { type: Number, default: 0 },
    totalVat:     { type: Number, default: 0 },
    totalRefund:  { type: Number, default: 0 },
    totalCost:    { type: Number, default: 0 },  // cost of the restocked part
    reason:       { type: String, trim: true, default: "" },
    customerName: { type: String, trim: true, default: "" },
    customerPhone:{ type: String, trim: true, default: "" },
    etims:        { type: posEtimsStatusSchema, default: undefined }, // KRA eTIMS credit note (services/posEtims.js)
    createdBy:    { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null }, // the PIN cashier when one is signed in
    createdByName:{ type: String, trim: true, default: undefined }, // "Milik Admin" (services/posActor.js)
    deviceUser:   { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null }, // signed-in account, when a PIN cashier did it
    approvedBy:   { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null }, // manager whose PIN allowed the refund
  },
  { timestamps: true }
);

posReturnSchema.index({ business: 1, returnNumber: 1 }, { unique: true });
posReturnSchema.index({ business: 1, createdAt: -1 });
posReturnSchema.index({ business: 1, session: 1 });
posReturnSchema.index({ business: 1, location: 1, createdAt: -1 });

export default mongoose.model("POSReturn", posReturnSchema);
