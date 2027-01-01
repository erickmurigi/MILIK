import mongoose from "mongoose";

const SESSION_STATUSES = ["open", "closed"];

const posSessionSchema = new mongoose.Schema(
  {
    business:        { type: mongoose.Schema.Types.ObjectId, ref: "Company",     required: true },
    location:        { type: mongoose.Schema.Types.ObjectId, ref: "InvLocation", required: true, index: true },
    till:            { type: mongoose.Schema.Types.ObjectId, ref: "InvTill",     default: null },
    sessionNumber:   { type: String, required: true, trim: true },
    status:          { type: String, enum: SESSION_STATUSES, default: "open", index: true },
    openedBy:        { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    closedBy:        { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    openedByName:    { type: String, trim: true, default: undefined }, // "Milik Admin" (services/posActor.js)
    closedByName:    { type: String, trim: true, default: undefined },
    openedAt:        { type: Date, default: Date.now },
    closedAt:        { type: Date, default: null },
    openingFloat:    { type: Number, default: 0, min: 0 },
    closingFloat:    { type: Number, default: 0 },
    expectedCash:    { type: Number, default: 0 },
    cashVariance:    { type: Number, default: 0 },
    totalCashIn:     { type: Number, default: 0 },
    totalCashOut:    { type: Number, default: 0 },
    totalSales:      { type: Number, default: 0 },
    totalCash:       { type: Number, default: 0 },
    totalMpesa:      { type: Number, default: 0 },
    totalCard:       { type: Number, default: 0 },
    totalCredit:     { type: Number, default: 0 },
    totalVoids:      { type: Number, default: 0 },
    totalRefunds:    { type: Number, default: 0 },   // customer returns paid back from this till (all methods)
    // the drawer count at close, note by note and coin by coin (closingFloat = the sum)
    cashCount:     [{ _id: false, denom: { type: Number, required: true }, qty: { type: Number, required: true, min: 0 } }],
    cashRefunds:     { type: Number, default: 0 },   // the cash part, already taken off expectedCash
    salesCount:      { type: Number, default: 0 },
    // Stamped by every sale inside its transaction, so a sale and a close on the same session
    // conflict and run one after the other — a close can never miss a sale committing alongside it.
    lastSaleAt:      { type: Date, default: null },
    notes:           { type: String, trim: true, default: "" },
    // ── Cash difference at close (services/tillShortages.js) ──
    // every count of the drawer at close, first one included: a recount can't hide the first figure
    countAttempts:   [{ _id: false, total: { type: Number, required: true }, at: { type: Date, default: Date.now }, by: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null } }],
    cashDiffAllowed: { type: Number, default: undefined },   // the company's allowed gap when it closed
    hasCashDiff:     { type: Boolean, default: undefined },  // true when counted ≠ expected (list index)
    varianceReason:  { type: String, enum: ["", "miscount", "wrong_change", "unrecorded_movement", "missing_cash", "other"], default: "" },
    varianceNote:    { type: String, trim: true, default: "" },
    varianceApprovedBy:     { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    varianceApprovedByName: { type: String, trim: true, default: "" },
    // shortages: "pending" = over the allowed gap, waiting for a manager; "written_off" = the company's loss;
    // "charged" = the cashier makes it good (POSShortageCharge). Overages and balanced shifts: "".
    varianceDecision:     { type: String, enum: ["", "pending", "written_off", "charged"], default: "" },
    varianceDecidedBy:    { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    varianceDecidedAt:    { type: Date, default: null },
    varianceDecisionNote: { type: String, trim: true, default: "" },
  },
  { timestamps: true }
);

posSessionSchema.index({ business: 1, sessionNumber: 1 }, { unique: true });
posSessionSchema.index({ business: 1, location: 1, status: 1 });
posSessionSchema.index({ business: 1, till: 1, status: 1 });
posSessionSchema.index({ business: 1, openedAt: -1 });
posSessionSchema.index({ business: 1, closedAt: -1 }, { name: "cash_diffs", partialFilterExpression: { hasCashDiff: true } });

export default mongoose.model("POSSession", posSessionSchema);
