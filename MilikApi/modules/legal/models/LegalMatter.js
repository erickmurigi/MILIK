import mongoose from "mongoose";

// A matter (case file). The client is a Contract Management Client, so fee notes, receipts, statements
// and eTIMS work on it unchanged. A matter can only be opened against a cleared (or overridden)
// conflict check that covers the client and every party; see legalMatterService.

export const MATTER_STATUSES = ["open", "on_hold", "closed"];
// Which side of the matter a party is on. Our client's side vs the other side drives the conflict check:
// acting against someone who is (or was) our client is a conflict; acting for them again is not.
export const PARTY_SIDES = ["ours", "opposing", "neutral"];
export const PARTY_ROLES = [
  "plaintiff", "defendant", "applicant", "respondent", "petitioner", "appellant",
  "interested_party", "opposing_counsel", "vendor", "purchaser", "chargor", "chargee",
  "beneficiary", "deceased", "other",
];
export const FEE_TYPES = ["hourly", "fixed", "scale", "retainer", "mixed"];

const partySchema = new mongoose.Schema(
  {
    name:         { type: String, trim: true, required: true },
    side:         { type: String, enum: PARTY_SIDES, default: "opposing" },
    role:         { type: String, enum: PARTY_ROLES, default: "other" },
    idNumber:     { type: String, trim: true, uppercase: true, default: "" },
    taxPin:       { type: String, trim: true, uppercase: true, default: "" },
    phone:        { type: String, trim: true, default: "" },
    representedBy:{ type: String, trim: true, default: "" },
  },
  { _id: true }
);

const legalMatterSchema = new mongoose.Schema(
  {
    business:     { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true },
    matterNumber: { type: String, trim: true, required: true },
    client:       { type: mongoose.Schema.Types.ObjectId, ref: "Client", required: true },
    title:        { type: String, trim: true, required: true },
    description:  { type: String, trim: true, default: "" },

    practiceArea: { type: String, trim: true, uppercase: true, required: true },
    matterType:   { type: String, trim: true, required: true },
    stage:        { type: String, trim: true, default: "" },
    status:       { type: String, enum: MATTER_STATUSES, default: "open" },

    court: {
      name:       { type: String, trim: true, default: "" },
      station:    { type: String, trim: true, default: "" },
      division:   { type: String, trim: true, default: "" },
      caseNumber: { type: String, trim: true, default: "" },
    },
    parties: { type: [partySchema], default: [] },

    responsibleAdvocate: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    originatingAdvocate: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    team:                [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],

    feeArrangement: {
      type:          { type: String, enum: FEE_TYPES, default: "hourly" },
      fixedAmount:   { type: Number, min: 0, default: 0 },
      estimate:      { type: Number, min: 0, default: 0 },
      rateOverrides: [{ _id: false, user: { type: mongoose.Schema.Types.ObjectId, ref: "User" }, rate: { type: Number, min: 0 } }],
    },

    limitationDate: { type: Date, default: null },
    fileLocation: {
      place:     { type: String, trim: true, default: "" },
      heldBy:    { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
      updatedAt: { type: Date, default: null },
    },

    // Ethical walls: stored now, enforced when walls ship.
    restricted:   { type: Boolean, default: false },
    allowedUsers: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],

    // Every conflict check that cleared this matter's names (opening, then any party added later).
    conflictChecks: [{ type: mongoose.Schema.Types.ObjectId, ref: "LegalConflictCheck" }],
    // Normalised name tokens of the client and every party, so conflict searches use an index.
    nameTokens:     { type: [String], default: [] },

    openedAt:     { type: Date, default: Date.now },
    openedBy:     { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    closedAt:     { type: Date, default: null },
    closedBy:     { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    closingNotes: { type: String, trim: true, default: "" },
    updatedBy:    { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

legalMatterSchema.index({ business: 1, matterNumber: 1 }, { unique: true });
legalMatterSchema.index({ business: 1, status: 1, openedAt: -1 });
legalMatterSchema.index({ business: 1, client: 1 });
legalMatterSchema.index({ business: 1, responsibleAdvocate: 1, status: 1 });
legalMatterSchema.index({ business: 1, nameTokens: 1 });
legalMatterSchema.index({ business: 1, "parties.idNumber": 1 }, { partialFilterExpression: { "parties.idNumber": { $type: "string", $gt: "" } } });
legalMatterSchema.index({ business: 1, "parties.taxPin": 1 }, { partialFilterExpression: { "parties.taxPin": { $type: "string", $gt: "" } } });
legalMatterSchema.index({ business: 1, limitationDate: 1 }, { partialFilterExpression: { limitationDate: { $type: "date" } } });

export default mongoose.model("LegalMatter", legalMatterSchema);
