import mongoose from "mongoose";

const invPOSSettingsSchema = new mongoose.Schema(
  {
    business:          { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true, unique: true },
    receiptHeader:     { type: String, trim: true, default: "" },
    receiptFooter:     { type: String, trim: true, default: "Thank you for your business!" },
    showVATBreakdown:  { type: Boolean, default: true },
    showCashierName:   { type: Boolean, default: true },
    showReceiptNumber: { type: Boolean, default: true },
    autoReceiptPrint:  { type: Boolean, default: true },
    // Thermal roll width the receipt is laid out for: 80mm (most counters) or 58mm (small / portable printers).
    receiptPaper:      { type: String, enum: ["80", "58"], default: "80" },
    currency:          { type: String, trim: true, default: "KES" },
    currencySymbol:    { type: String, trim: true, default: "Ksh" },
    vatPIN:            { type: String, trim: true, default: "" },
    kraETIMSEnabled:   { type: Boolean, default: false },
    decimalPlaces:     { type: Number, default: 2, min: 0, max: 4 },
    // Convenience only — used to auto-suggest a selling price from cost price when a product is
    // created/edited. Never enforced or recalculated elsewhere.
    defaultMarkupPercent: { type: Number, default: 0, min: 0, max: 1000 },
    // Shelf prices already include VAT (most retail). Off = VAT is added on top at the till.
    pricesIncludeVat:     { type: Boolean, default: false },
    // Largest discount a cashier may give on a line, as % of its price. Bigger discounts and any
    // price change need the "Change prices / discount above the limit" permission (pos-terminal.override).
    maxDiscountPercent:   { type: Number, default: 100, min: 0, max: 100 },
    // Blind close: cashiers count the drawer without seeing what the till expects (stops "making the
    // count fit"). Only staff with "See expected cash" (pos-sessions.expected) see it before closing.
    blindClose:           { type: Boolean, default: true },
    // Till PINs: cashierPins on = the till opens locked and each cashier signs in with their PIN (sales go
    // under that person). Then optionally lock after every sale, and after this many idle minutes (0 = never).
    cashierPins:          { type: Boolean, default: false },
    requirePinPerSale:    { type: Boolean, default: false },
    pinIdleLockMinutes:   { type: Number, default: 5, min: 0, max: 240 },
    // Batch-tracked products: off = the till refuses to sell from a batch past its expiry date.
    allowExpiredSale:     { type: Boolean, default: false },
  },
  { timestamps: true }
);

export default mongoose.model("InvPOSSettings", invPOSSettingsSchema);
