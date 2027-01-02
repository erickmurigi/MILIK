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
    // Margin alerts: products whose margin (price before VAT vs cost) is under this % are flagged as "low margin";
    // below cost is always flagged. 0 = only flag below cost.
    minMarginPercent:     { type: Number, default: 10, min: 0, max: 100 },
    // Shelf prices already include VAT (most retail). Off = VAT is added on top at the till.
    // new companies: shelf prices include VAT (how shops price). Existing companies keep their saved choice.
    pricesIncludeVat:     { type: Boolean, default: true },
    // every till PIN in the company has exactly this many digits, so the pad signs in on the last digit
    pinLength:            { type: Number, enum: [4, 6], default: 4 },
    // Largest discount a cashier may give on a line, as % of its price. Bigger discounts and any
    // price change need the "Change prices / discount above the limit" permission (pos-terminal.override).
    maxDiscountPercent:   { type: Number, default: 100, min: 0, max: 100 },
    // how the cashier's discount limit is set: a % of the item's price, or a fixed KES amount per item
    maxDiscountType:      { type: String, enum: ["percent", "amount"], default: "percent" },
    maxDiscountAmount:    { type: Number, default: 0, min: 0 },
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
    // Cash difference at close: a gap up to this (KES, either way) closes as normal. Beyond it the cashier
    // counts again, then gives a reason and a manager approves (services/tillShortages.js).
    cashDiffAllowed:      { type: Number, default: 100, min: 0, max: 1000000 },
    // M-Pesa prompt at the till (STK push): on = the cashier can send the payment request to the customer's
    // phone. mpesaPromptShortCode picks the company M-Pesa account (Setup → M-Pesa); "" = the primary one.
    mpesaPromptEnabled:   { type: Boolean, default: false },
    mpesaPromptShortCode: { type: String, trim: true, default: "" },
  },
  { timestamps: true }
);

export default mongoose.model("InvPOSSettings", invPOSSettingsSchema);
