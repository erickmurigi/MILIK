import mongoose from "mongoose";
import { posEtimsStatusSchema } from "./posEtimsStatus.js";

const PAYMENT_METHODS = ["cash", "mpesa", "card", "credit", "mixed"];
const SALE_STATUSES   = ["completed", "voided"];

const saleLineSchema = new mongoose.Schema(
  {
    product:      { type: mongoose.Schema.Types.ObjectId, ref: "InvProduct", required: true },
    productName:  { type: String, trim: true, default: "" },  // snapshot at time of sale
    sku:          { type: String, trim: true, default: "" },
    qty:          { type: Number, required: true, min: 0.001 },
    unitPrice:    { type: Number, required: true, min: 0 },
    discount:     { type: Number, default: 0, min: 0 },       // amount, not %
    vatRate:      { type: Number, default: 0 },
    vatAmount:    { type: Number, default: 0 },
    netAmount:    { type: Number, default: 0 },               // line amount excluding VAT
    lineTotal:    { type: Number, default: 0 },               // what the customer pays for the line, VAT included (services/posPricing.js)
    costPrice:    { type: Number, default: 0 },               // weighted average cost at the moment of sale (COGS)
    priceOverridden: { type: Boolean, default: false },       // price changed or discount above the limit (needed pos-terminal.override)
    approvedBy:      { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null }, // manager whose PIN allowed the override
    qtyReturned:  { type: Number, default: 0, min: 0 },       // taken back so far (POSReturn)
    amountReturned: { type: Number, default: 0, min: 0 },     // refunded so far for this line, VAT included
    vatReturned:  { type: Number, default: 0, min: 0 },       // VAT part of amountReturned
    // batch-tracked products: the batches this line was sold from (FEFO), so a return goes back to them
    batches: [{
      _id: false,
      batchNumber: { type: String, trim: true, default: "" },
      expiryDate:  { type: Date, default: null },
      qty:         { type: Number, default: 0 },
      qtyReturned: { type: Number, default: 0 },
    }],
    // serial-tracked products: the units handed over, and those since taken back (POSReturn)
    serials:         { type: [String], default: undefined },
    serials2:        { type: [String], default: undefined }, // dual-SIM phones: IMEI 2 of each unit above, same order (receipt)
    serialsReturned: { type: [String], default: undefined },
  },
  { _id: true }
);

const paymentLineSchema = new mongoose.Schema(
  {
    method: { type: String, required: true, trim: true, lowercase: true },
    amount: { type: Number, required: true, min: 0 },   // what this method actually covers — cash is stored net of change
    ref:    { type: String, trim: true, default: "" },  // M-Pesa ref, card auth
  },
  { _id: false }
);

const posSaleSchema = new mongoose.Schema(
  {
    // no single-field indexes: every query starts with business, so the compound indexes below cover them
    business:      { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true },
    location:      { type: mongoose.Schema.Types.ObjectId, ref: "InvLocation", required: true },
    session:       { type: mongoose.Schema.Types.ObjectId, ref: "POSSession", required: true },
    receiptNumber: { type: String, required: true, trim: true },
    status:        { type: String, enum: SALE_STATUSES, default: "completed" },
    lines:         [saleLineSchema],
    payments:      [paymentLineSchema],
    subtotal:      { type: Number, default: 0 },
    totalDiscount: { type: Number, default: 0 },
    totalVat:      { type: Number, default: 0 },
    grandTotal:    { type: Number, default: 0 },
    pricesIncludeVat: { type: Boolean, default: false },      // how this sale was priced, for the receipt
    amountTendered:{ type: Number, default: 0 },              // everything handed over, before change
    change:        { type: Number, default: 0 },
    customerName:  { type: String, trim: true, default: "" },
    customerPhone: { type: String, trim: true, default: "" },
    customerPin:   { type: String, trim: true, uppercase: true, default: "" }, // customer's KRA PIN, sent to eTIMS
    cashier:       { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    cashierName:   { type: String, trim: true, default: undefined }, // "Milik Admin": the built-in admin has no user record (services/posActor.js)
    voidedByName:  { type: String, trim: true, default: undefined },
    voidedBy:      { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    voidedAt:      { type: Date, default: null },
    voidReason:    { type: String, trim: true, default: "" },
    // Till PINs: the signed-in device account when a PIN cashier made the sale (cashier = the PIN person),
    // and the manager whose PIN allowed a price change / the void when the cashier lacked the right.
    deviceUser:    { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    approvedBy:    { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    voidApprovedBy:{ type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    creditApprovedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: undefined }, // manager whose PIN allowed the credit (or going over the limit)
    notes:         { type: String, trim: true, default: "" },
    smsSentAt:     { type: Date, default: null },             // last receipt texted to the customer
    smsSentTo:     { type: String, trim: true, default: "" },
    returnedTotal: { type: Number, default: 0 },              // refunded so far across all returns
    creditPaid:    { type: Number, default: 0 },              // credit part paid off later by the customer (POSCreditPayment)
    etims:         { type: posEtimsStatusSchema, default: undefined }, // KRA eTIMS for the sale (services/posEtims.js)
    etimsVoid:     { type: posEtimsStatusSchema, default: undefined }, // KRA credit note when the sale was voided
  },
  { timestamps: true }
);

posSaleSchema.index({ business: 1, receiptNumber: 1 }, { unique: true });
posSaleSchema.index({ business: 1, createdAt: -1 }); // the Sales list with no status/till filter, and the dashboard's recent sales
posSaleSchema.index({ business: 1, location: 1, createdAt: -1 });
posSaleSchema.index({ business: 1, session: 1, createdAt: -1 });
posSaleSchema.index({ business: 1, status: 1, createdAt: -1 });
posSaleSchema.index({ business: 1, "etims.status": 1, createdAt: -1 }, { partialFilterExpression: { "etims.status": { $exists: true } } });
posSaleSchema.index({ business: 1, cashier: 1, createdAt: -1 });
// credit customers' balances (services/posCredit.js): only sales with a credit part
posSaleSchema.index({ business: 1, createdAt: 1 }, { name: "credit_sales", partialFilterExpression: { "payments.method": "credit" } });
posSaleSchema.index({ business: 1, cashier: 1, status: 1, createdAt: -1 });

export default mongoose.model("POSSale", posSaleSchema);
