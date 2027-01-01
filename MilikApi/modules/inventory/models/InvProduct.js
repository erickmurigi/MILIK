import mongoose from "mongoose";

// Product catalog — no stock stored here; stock lives in InvStockEntry per location.
const invProductSchema = new mongoose.Schema(
  {
    business:      { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true },
    name:          { type: String, required: true, trim: true },
    sku:           { type: String, trim: true, uppercase: true, default: null },
    barcode:       { type: String, trim: true, default: "" },
    category:      { type: mongoose.Schema.Types.ObjectId, ref: "InvCategory", default: null },
    unitOfMeasure: { type: String, trim: true, default: "pcs" },
    costPrice:     { type: Number, default: 0, min: 0 },
    sellingPrice:  { type: Number, default: 0, min: 0 },
    vatRate:       { type: Number, default: 0, min: 0, max: 100 },   // percentage, e.g. 16
    // Only matters at 0% VAT: zero-rated (eTIMS tax C) or exempt (tax A, the default for 0%).
    vatType:       { type: String, enum: ["standard", "zero_rated", "exempt"], default: "standard" },
    trackStock:    { type: Boolean, default: true },
    serialized:    { type: Boolean, default: false },   // track individual units by serial/IMEI
    // serial-tracked only: what identifies a unit — any serial, one IMEI (checked: 15 digits + check digit),
    // or two IMEIs (dual-SIM phones: IMEI 1 is the unit's number, IMEI 2 is kept on the same unit)
    serialKind:    { type: String, enum: ["serial", "imei", "dual_imei"], default: "serial" },
    trackBatches:  { type: Boolean, default: false },   // batch numbers + expiry dates (InvBatch); needs trackStock
    reorderLevel:  { type: Number, default: 0, min: 0 },
    reorderQty:    { type: Number, default: 0, min: 0 },     // how many to order when low (0 = Low Stock suggests)
    brand:         { type: String, trim: true, default: "" },
    preferredSupplier: { type: mongoose.Schema.Types.ObjectId, ref: "InvSupplier", default: null },
    supplierCode:  { type: String, trim: true, default: "" }, // the supplier's own code for it, for orders
    minPrice:      { type: Number, default: 0, min: 0 },      // the till won't sell below this without a manager (0 = no floor)
    allowDiscount: { type: Boolean, default: true },          // false: any discount at the till needs a manager
    sellOnPos:     { type: Boolean, default: true },          // false: not offered at the till (raw materials, internal use)
    description:   { type: String, trim: true, default: "" },
    imageUrl:      { type: String, trim: true, default: "" },
    active:        { type: Boolean, default: true },
    createdBy:     { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    updatedBy:     { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

// unique only when a SKU is set: many products may have none (sparse does not skip nulls in a compound index)
invProductSchema.index({ business: 1, sku: 1 }, { unique: true, partialFilterExpression: { sku: { $type: "string" } } });
invProductSchema.index({ business: 1, barcode: 1 }, { sparse: true });
invProductSchema.index({ business: 1, active: 1, name: 1 });
// the products list / till grid sort { name: 1, _id: 1 }: walked in order and stopped at the page, whatever else is filtered
invProductSchema.index({ business: 1, name: 1, _id: 1 });
invProductSchema.index({ business: 1, category: 1 });
// (no text index: searches match substrings with regexes, services/inventorySearch.js; $text is never used)

invProductSchema.pre("save", function (next) {
  if (this.sku === "") this.sku = null;
  if (this.barcode === "") this.barcode = null;
  next();
});

export default mongoose.model("InvProduct", invProductSchema);
