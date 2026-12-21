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
    // "full" bills the whole sale (price + charges); "instalment" bills one payment-schedule item.
    kind:         { type: String, enum: ["full", "instalment"], default: "full" },
    scheduleItem: { type: mongoose.Schema.Types.ObjectId, ref: "SalePaymentSchedule", default: null },
    // When the buyer should pay: the instalment's own due date, else issue date + SaleSettings.invoiceDueDays.
    // Null on invoices raised before due dates existed.
    dueDate:      { type: Date, default: null },
    // An invoice is never edited or deleted. A wrong one is voided (with a reason) and a new one issued;
    // only one live ("issued") invoice may exist per instalment, and per sale for whole-sale invoices.
    status:       { type: String, enum: ["issued", "void"], default: "issued" },
    voidReason:   { type: String, trim: true, default: "" },
    voidedBy:     { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    voidedAt:     { type: Date, default: null },
    createdBy:    { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

saleInvoiceSchema.index({ business: 1, invoiceNumber: 1 }, { unique: true });
saleInvoiceSchema.index({ business: 1, deal: 1, createdAt: -1 });
// Invoices page (all sales, newest first)
saleInvoiceSchema.index({ business: 1, createdAt: -1 });
saleInvoiceSchema.index({ business: 1, scheduleItem: 1 }, { partialFilterExpression: { scheduleItem: { $type: "objectId" } } });
// At most one live invoice per instalment and one live whole-sale invoice per sale, enforced by the database so
// a double-click or two people at once can't issue two. (Invoices from before `status` existed aren't covered;
// createInvoice's own check treats them as live.)
saleInvoiceSchema.index({ business: 1, scheduleItem: 1, status: 1 }, { unique: true, partialFilterExpression: { scheduleItem: { $type: "objectId" }, status: "issued" } });
saleInvoiceSchema.index({ business: 1, deal: 1, kind: 1, status: 1 }, { unique: true, partialFilterExpression: { kind: "full", status: "issued" } });

export default mongoose.model("SaleInvoice", saleInvoiceSchema);
