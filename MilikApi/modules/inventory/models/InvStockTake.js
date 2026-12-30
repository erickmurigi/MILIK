import mongoose from "mongoose";

// A full physical count of one location (optionally one category). Created with a snapshot of every
// active stock-tracked product and what the books say is on hand; counters fill in countedQty; posting
// moves each counted line to its count with "adjustment" entries (services/stockLedger.js) and books
// the value difference to 1300 / 5010. Variance is worked out against on-hand AT POSTING, so sales
// rung up while the count was going on aren't double counted.
const TAKE_STATUSES = ["counting", "posted", "cancelled"];
const UNCOUNTED_RULES = ["skip", "zero"];

const takeLineSchema = new mongoose.Schema(
  {
    product:        { type: mongoose.Schema.Types.ObjectId, ref: "InvProduct", required: true },
    productName:    { type: String, trim: true, default: "" },
    sku:            { type: String, trim: true, default: "" },
    barcode:        { type: String, trim: true, default: "" },
    unitOfMeasure:  { type: String, trim: true, default: "pcs" },
    expectedQty:    { type: Number, default: 0 },           // on hand when the take was started
    serialized:     { type: Boolean, default: false },       // serial-tracked: counted by scanning units
    countedQty:     { type: Number, default: null, min: 0 }, // null = not counted yet
    countedSerials: { type: [String], default: undefined },  // serial-tracked: the units scanned on the shelf
    unitCost:       { type: Number, default: 0, min: 0 },    // average cost (snapshot; refreshed at posting)
    expectedAtPost: { type: Number, default: null },         // on hand at the moment of posting
    variance:       { type: Number, default: null },         // counted − expectedAtPost (posted takes)
    varianceValue:  { type: Number, default: null },         // value of the adjustment booked
    notes:          { type: String, trim: true, default: "" },
  },
  { _id: true }
);

const invStockTakeSchema = new mongoose.Schema(
  {
    business:      { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true, index: true },
    takeNumber:    { type: String, required: true, trim: true },
    location:      { type: mongoose.Schema.Types.ObjectId, ref: "InvLocation", required: true },
    category:      { type: mongoose.Schema.Types.ObjectId, ref: "InvCategory", default: null },
    status:        { type: String, enum: TAKE_STATUSES, default: "counting", index: true },
    uncountedRule: { type: String, enum: UNCOUNTED_RULES, default: "skip" },
    lines:         [takeLineSchema],
    // list figures, kept in step on every save so the list never loads the lines
    lineCount:     { type: Number, default: 0 },
    countedCount:  { type: Number, default: 0 },
    adjustedCount: { type: Number, default: 0 },
    varianceValue: { type: Number, default: 0 },
    startedAt:     { type: Date, default: Date.now },
    postedAt:      { type: Date, default: null },
    postedBy:      { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    cancelledAt:   { type: Date, default: null },
    cancelledBy:   { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    notes:         { type: String, trim: true, default: "" },
    createdBy:     { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    updatedBy:     { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

invStockTakeSchema.pre("save", function syncCounts() {
  this.lineCount = this.lines.length;
  this.countedCount = this.lines.filter((l) => l.countedQty !== null && l.countedQty !== undefined).length;
});

invStockTakeSchema.index({ business: 1, takeNumber: 1 }, { unique: true });
invStockTakeSchema.index({ business: 1, startedAt: -1 });
invStockTakeSchema.index({ business: 1, status: 1, startedAt: -1 });
invStockTakeSchema.index({ business: 1, location: 1, startedAt: -1 });
// one open count per location — the database is the final guard against two people starting one at once
invStockTakeSchema.index(
  { business: 1, location: 1 },
  { unique: true, partialFilterExpression: { status: "counting" }, name: "one_open_take_per_location" }
);

export { TAKE_STATUSES, UNCOUNTED_RULES };
export default mongoose.model("InvStockTake", invStockTakeSchema);
