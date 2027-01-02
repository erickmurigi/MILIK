import mongoose from "mongoose";

// One M-Pesa prompt sent from the till (services/mpesaStk.js). The sale is only made once the money has
// landed: the till polls this record, then creates the sale with { method: "mpesa", stkRequest: id } and the
// server takes the amount and M-Pesa code from here (never from the screen) and marks it "used".
//   pending → paid (callback or status query said paid) → used (a sale took it)
//   pending → failed (cancelled, wrong PIN, timed out…)
// A "paid" request nobody used (cart abandoned, sale failed) shows as an unclaimed payment at the till.
// Voiding the sale puts it back to "paid".
const posMpesaRequestSchema = new mongoose.Schema(
  {
    business:   { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true },
    location:   { type: mongoose.Schema.Types.ObjectId, ref: "InvLocation", required: true },
    session:    { type: mongoose.Schema.Types.ObjectId, ref: "POSSession", required: true },
    phone:      { type: String, trim: true, required: true },    // 07xxxxxxxx, as prompted
    amount:     { type: Number, required: true, min: 1 },         // whole shillings asked for
    shortCode:  { type: String, trim: true, required: true },     // the M-Pesa account used (Setup → M-Pesa)
    kind:       { type: String, enum: ["paybill", "buygoods"], default: "paybill" },
    tillNumber: { type: String, trim: true, default: "" },
    checkoutRequestId: { type: String, trim: true, required: true },
    merchantRequestId: { type: String, trim: true, default: "" },
    status:     { type: String, enum: ["pending", "paid", "failed", "used"], default: "pending" },
    resultCode: { type: Number, default: null },
    resultDesc: { type: String, trim: true, default: "" },
    receiptNumber: { type: String, trim: true, uppercase: true, default: "" }, // the M-Pesa code
    paidAmount: { type: Number, default: 0 },
    paidPhone:  { type: String, trim: true, default: "" },
    paidAt:     { type: Date, default: null },
    sale:       { type: mongoose.Schema.Types.ObjectId, ref: "POSSale", default: null },
    lastQueryAt:{ type: Date, default: null },                    // last time we asked Safaricom (callback late)
    requestedBy:     { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    requestedByName: { type: String, trim: true, default: "" },
  },
  { timestamps: true }
);

posMpesaRequestSchema.index({ checkoutRequestId: 1 }, { unique: true });
posMpesaRequestSchema.index({ business: 1, location: 1, status: 1, paidAt: -1 }); // unclaimed payments at a branch
posMpesaRequestSchema.index({ business: 1, session: 1, createdAt: -1 });          // one prompt at a time per till
posMpesaRequestSchema.index({ business: 1, sale: 1 }, { partialFilterExpression: { sale: { $type: "objectId" } } });

export default mongoose.model("POSMpesaRequest", posMpesaRequestSchema);
