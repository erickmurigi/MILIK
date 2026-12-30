import mongoose from "mongoose";

// Money a credit customer pays later for till sales put on their account (POS Trade Debtors, 1280).
// A payment is applied to the customer's open credit sales (oldest first unless picked), so every
// shilling owed can be traced to the receipt it clears. Books: Dr the cash / bank / M-Pesa account /
// Cr 1280. Voiding reverses the journal and gives the sales back their open amount.
const allocationSchema = new mongoose.Schema(
  {
    sale:          { type: mongoose.Schema.Types.ObjectId, ref: "POSSale", required: true },
    receiptNumber: { type: String, trim: true, default: "" },
    amount:        { type: Number, required: true, min: 0.01 },
  },
  { _id: false }
);

const posCreditPaymentSchema = new mongoose.Schema(
  {
    business:            { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true },
    paymentNumber:       { type: String, required: true, trim: true },
    // the customer as the till knows them: phone when given, else the name (services/posCredit.js)
    customerKey:         { type: String, required: true, trim: true },
    customerName:        { type: String, trim: true, default: "" },
    customerPhone:       { type: String, trim: true, default: "" },
    amount:              { type: Number, required: true, min: 0.01 },
    cashbookAccountId:   { type: mongoose.Schema.Types.ObjectId, ref: "ChartOfAccount", required: true },
    cashbookAccountName: { type: String, trim: true, default: "" },
    paymentDate:         { type: Date, required: true },
    reference:           { type: String, trim: true, default: "" },
    notes:               { type: String, trim: true, default: "" },
    allocations:         { type: [allocationSchema], default: [] },
    status:              { type: String, enum: ["confirmed", "voided"], default: "confirmed" },
    voidedAt:            { type: Date, default: null },
    voidedBy:            { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    voidReason:          { type: String, trim: true, default: "" },
    createdBy:           { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

posCreditPaymentSchema.index({ business: 1, paymentNumber: 1 }, { unique: true });
posCreditPaymentSchema.index({ business: 1, customerKey: 1, paymentDate: -1 });
posCreditPaymentSchema.index({ business: 1, status: 1, paymentDate: -1 });

export default mongoose.model("POSCreditPayment", posCreditPaymentSchema);
