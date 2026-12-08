import mongoose from "mongoose";

// One conflict search and its result, kept as a permanent record of who searched for what, what was
// found and who cleared it. The hits are a snapshot: later edits to clients or matters don't change
// what the searcher saw.

export const CONFLICT_STATUSES = ["clear", "possible_conflict", "conflict"];
export const HIT_KINDS = ["conflict", "related"];

const termSchema = new mongoose.Schema(
  {
    name:     { type: String, trim: true, required: true },
    side:     { type: String, enum: ["ours", "opposing", "neutral"], default: "opposing" },
    idNumber: { type: String, trim: true, uppercase: true, default: "" },
    taxPin:   { type: String, trim: true, uppercase: true, default: "" },
    key:      { type: String, default: "" }, // normalised name, used to prove a matter's names were searched
  },
  { _id: false }
);

const hitSchema = new mongoose.Schema(
  {
    term:      { type: String, default: "" },
    kind:      { type: String, enum: HIT_KINDS, required: true },
    source:    { type: String, enum: ["client", "party"], required: true },
    refId:     { type: mongoose.Schema.Types.ObjectId, default: null },
    matterId:  { type: mongoose.Schema.Types.ObjectId, default: null },
    label:     { type: String, default: "" },
    detail:    { type: String, default: "" },
    score:     { type: Number, default: 0 },
    reasons:   { type: [String], default: [] },
  },
  { _id: false }
);

const legalConflictCheckSchema = new mongoose.Schema(
  {
    business:   { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true },
    reference:  { type: String, trim: true, default: "" },
    purpose:    { type: String, trim: true, default: "" },
    terms:      { type: [termSchema], default: [] },
    hits:       { type: [hitSchema], default: [] },
    status:     { type: String, enum: CONFLICT_STATUSES, required: true },
    // clear, or a conflict someone with the override right accepted with a reason
    cleared:    { type: Boolean, default: false },
    override: {
      by:     { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
      at:     { type: Date, default: null },
      reason: { type: String, trim: true, default: "" },
    },
    matter:     { type: mongoose.Schema.Types.ObjectId, ref: "LegalMatter", default: null },
    searchedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

legalConflictCheckSchema.index({ business: 1, createdAt: -1 });
legalConflictCheckSchema.index({ business: 1, matter: 1 });

export default mongoose.model("LegalConflictCheck", legalConflictCheckSchema);
