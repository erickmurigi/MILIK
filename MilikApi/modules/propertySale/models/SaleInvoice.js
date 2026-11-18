import mongoose from "mongoose";

// A numbered, permanent record of what was billed on a deal at one point in time — purchase price +
// every additionalCharges row, SNAPSHOTTED into `lines` at generation. Deliberately never recomputed:
// if the deal's additionalCharges are edited later, an already-issued invoice must keep showing exactly
// what it said when it was issued (same reasoning as a payment receipt never changing after the fact).
const saleInvoiceSchema = new mongoose.Schema(
  {
    business:     { type: mongoose.Schema.Types.ObjectId, ref: "Company",  required: true },
    deal:         { type: mongoose.Schema.Types.ObjectId, ref: "SaleDeal", required: true, index: true },
    invoiceNumber:{ type: String, required: true, trim: true },
    issueDate:    { type: Date, default: Date.now },
    lines: [{
      _id:    false,
      label:  { type: String, required: true, trim: true },
      amount: { type: Number, required: true, min: 0 },
    }],
    totalAmount:  { type: Number, required: true, min: 0 },
    createdBy:    { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

saleInvoiceSchema.index({ business: 1, invoiceNumber: 1 }, { unique: true });
saleInvoiceSchema.index({ business: 1, deal: 1, createdAt: -1 });

export default mongoose.model("SaleInvoice", saleInvoiceSchema);
