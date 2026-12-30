import mongoose from "mongoose";

// Extra cost types (landed costs): Transport, Clearing & forwarding, Import duty… — picked from a dropdown
// on Receive goods. Each carries how that cost is usually handled, so a row fills itself in:
// how it is spread over the delivery, whether VAT is charged on it (and at what rate), and who usually
// charges it. Everything can still be changed on the delivery itself.
const invCostTypeSchema = new mongoose.Schema(
  {
    business:  { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true, index: true },
    name:      { type: String, required: true, trim: true },
    spreadBy:  { type: String, enum: ["value", "qty"], default: "value" },
    vat:       { type: Boolean, default: false },
    vatRate:   { type: Number, default: 16, min: 0, max: 100 },
    payTo:     { type: String, enum: ["supplier", "other", "paid"], default: "supplier" },
    party:     { type: mongoose.Schema.Types.ObjectId, ref: "InvSupplier", default: null }, // payTo "other": their usual transporter / agent
    active:    { type: Boolean, default: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

invCostTypeSchema.index({ business: 1, name: 1 }, { unique: true, collation: { locale: "en", strength: 2 } });

export default mongoose.model("InvCostType", invCostTypeSchema);
