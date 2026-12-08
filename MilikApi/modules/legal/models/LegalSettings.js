import mongoose from "mongoose";

// Milik Legal setup, one document per company, created on first read with the defaults in
// services/legalSettingsService.js. Everything a firm may want to change (numbering, practice areas,
// matter types and stages, rates, fee note rules, trust approval limits, reminder times) lives here, so
// no legal rule is hard-coded in the matter, diary, billing or trust code.

export const ETIMS_TIMINGS = ["on_fee_note", "on_payment"];
export const TIME_GROUPINGS = ["advocate", "entry"];

const practiceAreaSchema = new mongoose.Schema(
  {
    code:   { type: String, trim: true, uppercase: true, required: true },
    name:   { type: String, trim: true, required: true },
    active: { type: Boolean, default: true },
  },
  { _id: false }
);

const matterTypeSchema = new mongoose.Schema(
  {
    key:          { type: String, trim: true, required: true },
    name:         { type: String, trim: true, required: true },
    practiceArea: { type: String, trim: true, uppercase: true, required: true },
    stages:       { type: [String], default: [] },
    active:       { type: Boolean, default: true },
  },
  { _id: false }
);

const userRateSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    rate: { type: Number, min: 0, required: true },
  },
  { _id: false }
);

const legalSettingsSchema = new mongoose.Schema(
  {
    business: { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true, unique: true },

    matterNumbering: {
      prefix:      { type: String, trim: true, uppercase: true, default: "MAT" },
      // Tokens: {PREFIX} {AREA} {YYYY} {YY} {SEQ}. {SEQ} is required.
      format:      { type: String, trim: true, default: "{PREFIX}/{AREA}/{YYYY}/{SEQ}" },
      seqDigits:   { type: Number, min: 1, max: 8, default: 4 },
      resetYearly: { type: Boolean, default: true },
    },

    practiceAreas: { type: [practiceAreaSchema], default: [] },
    matterTypes:   { type: [matterTypeSchema], default: [] },

    time: {
      billingUnitMinutes: { type: Number, min: 1, max: 60, default: 6 },
      defaultHourlyRate:  { type: Number, min: 0, default: 0 },
      userRates:          { type: [userRateSchema], default: [] },
    },

    feeNotes: {
      approvalRequired:     { type: Boolean, default: true },
      etimsTiming:          { type: String, enum: ETIMS_TIMINGS, default: "on_fee_note" },
      interestRatePercent:  { type: Number, min: 0, max: 100, default: 14 },
      interestGraceDays:    { type: Number, min: 0, max: 365, default: 30 },
      groupTimeBy:          { type: String, enum: TIME_GROUPINGS, default: "advocate" },
    },

    trust: {
      // Client-money cashbooks (ChartOfAccount). Chosen once the trust ledger is switched on.
      clientAccounts:        [{ type: mongoose.Schema.Types.ObjectId, ref: "ChartOfAccount" }],
      // Payments out of client money above this amount need a second approver. 0 = every payment.
      dualApprovalThreshold: { type: Number, min: 0, default: 0 },
    },

    reminders: {
      dailyDigestTime:       { type: String, trim: true, default: "06:00" },
      dayBeforeReminder:     { type: Boolean, default: true },
      dayBeforeTime:         { type: String, trim: true, default: "17:00" },
      notifyClientByDefault: { type: Boolean, default: false },
      limitationWarningDays: { type: [Number], default: [90, 30, 7] },
    },

    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

export default mongoose.model("LegalSettings", legalSettingsSchema);
