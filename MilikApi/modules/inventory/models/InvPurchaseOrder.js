import mongoose from "mongoose";

const PO_STATUSES = ["draft", "sent", "partially_received", "received", "cancelled"];

const receiptLineSchema = new mongoose.Schema({
  lineRef:      { type: mongoose.Schema.Types.ObjectId },
  product:      { type: mongoose.Schema.Types.ObjectId, ref: "InvProduct" },
  qty:          { type: Number, default: 0 },
  unitCost:     { type: Number, default: 0 },   // stock cost per unit, excl. claimable VAT
  vatRate:      { type: Number, default: 0 },
  vatAmount:    { type: Number, default: 0 },   // VAT on this delivery line you can claim back (owed to the supplier too)
  stockEntryId: { type: mongoose.Schema.Types.ObjectId },
  batchNumber:  { type: String, trim: true, default: "" },   // batch-tracked products
  serials:      { type: [String], default: undefined },     // serial-tracked products: the units received
  expiryDate:   { type: Date, default: null },
}, { _id: true });

// Extra costs of getting a delivery onto the shelf (transport, clearing, duty, loading) — "landed costs".
// Spread over the receipt's lines and added to the stock's cost (services/landedCosts.js).
const extraCostSchema = new mongoose.Schema({
  costType:    { type: mongoose.Schema.Types.ObjectId, ref: "InvCostType", default: null }, // Setup → Extra Cost Types
  description: { type: String, trim: true, required: true }, // the cost type's name when one was picked
  amount:      { type: Number, required: true, min: 0 },   // excl. claimable VAT — what goes into the stock's cost
  vatRate:     { type: Number, default: 0, min: 0, max: 100 }, // 0 = no VAT on this charge
  vatAmount:   { type: Number, default: 0, min: 0 },       // VAT on the charge you can claim back (kept out of cost)
  payTo:       { type: String, enum: ["supplier", "other", "paid"], default: "supplier" },
  party:       { type: mongoose.Schema.Types.ObjectId, ref: "InvSupplier", default: null }, // payTo "other": transporter, clearing agent
  cashbookAccountId: { type: mongoose.Schema.Types.ObjectId, ref: "ChartOfAccount", default: null }, // payTo "paid"
  reference:   { type: String, trim: true, default: "" },  // their invoice / receipt number
  spreadBy:    { type: String, enum: ["value", "qty"], default: "value" },
  allocations: [{
    _id: false,
    lineRef:       { type: mongoose.Schema.Types.ObjectId },
    product:       { type: mongoose.Schema.Types.ObjectId, ref: "InvProduct" },
    amount:        { type: Number, default: 0 },  // this line's share
    toStock:       { type: Number, default: 0 },  // added to the cost of units still on hand
    toCostOfSales: { type: Number, default: 0 },  // the share of units already sold
  }],
  status:      { type: String, enum: ["active", "removed"], default: "active" },
  addedAt:     { type: Date, default: Date.now },
  addedBy:     { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  removedAt:   { type: Date, default: null },
  removedBy:   { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
}, { _id: true });

const receiptSchema = new mongoose.Schema({
  grnRef:       { type: String, trim: true, default: "" },
  receivedAt:   { type: Date, default: Date.now },
  receivedBy:   { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  lines:        [receiptLineSchema],
  extraCosts:   [extraCostSchema],
  status:       { type: String, enum: ["active", "cancelled"], default: "active" },
  cancelledAt:  { type: Date, default: null },
  cancelledBy:  { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  cancelReason: { type: String, trim: true, default: "" },
  glStatus:     { type: String, enum: ["posted", "pending", "failed"], default: "pending" },
  glError:      { type: String, trim: true, default: "" },
}, { _id: true });

const poLineSchema = new mongoose.Schema(
  {
    product:      { type: mongoose.Schema.Types.ObjectId, ref: "InvProduct", required: true },
    qtyOrdered:   { type: Number, required: true, min: 0 },
    qtyReceived:  { type: Number, default: 0, min: 0 },
    unitCost:     { type: Number, required: true, min: 0 },   // the price as typed (see the order's vatMode)
    vatRate:      { type: Number, default: 0, min: 0, max: 100 }, // % VAT on this item; 0 = exempt / zero-rated
    netCost:      { type: Number, default: 0 },   // line total excl. VAT
    vatAmount:    { type: Number, default: 0 },   // line VAT
    totalCost:    { type: Number, default: 0 },   // line total incl. VAT (what the supplier bills)
  },
  { _id: true }
);

const invPurchaseOrderSchema = new mongoose.Schema(
  {
    business:     { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true, index: true },
    poNumber:     { type: String, required: true, trim: true },
    supplier:     { type: mongoose.Schema.Types.ObjectId, ref: "InvSupplier", required: true },
    location:     { type: mongoose.Schema.Types.ObjectId, ref: "InvLocation", required: true },  // receive into
    status:       { type: String, enum: PO_STATUSES, default: "draft", index: true },
    lines:        [poLineSchema],
    receipts:     [receiptSchema],
    orderDate:    { type: Date, default: Date.now },
    expectedDate: { type: Date, default: null },
    receivedAt:   { type: Date, default: null },
    // how the line prices were typed: excl. VAT (VAT added on top), incl. VAT, or no VAT at all.
    // Orders from before VAT on purchases are "none", so nothing about them changes.
    vatMode:      { type: String, enum: ["exclusive", "inclusive", "none"], default: "none" },
    subtotal:     { type: Number, default: 0 },   // excl. VAT
    vatTotal:     { type: Number, default: 0 },
    totalAmount:  { type: Number, default: 0 },   // incl. VAT
    notes:        { type: String, trim: true, default: "" },
    createdBy:    { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    updatedBy:    { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

invPurchaseOrderSchema.index({ business: 1, poNumber: 1 }, { unique: true });
invPurchaseOrderSchema.index({ business: 1, status: 1, createdAt: -1 });
invPurchaseOrderSchema.index({ business: 1, supplier: 1, createdAt: -1 });
invPurchaseOrderSchema.index({ business: 1, location: 1, createdAt: -1 });

export default mongoose.model("InvPurchaseOrder", invPurchaseOrderSchema);
