// One row per user per company per day (East Africa time): how much they used Milik and in which
// modules. Counts only — never what was viewed or typed. Written in batches by utils/usageTracker.js;
// read by System Administration → Analytics. Kept 13 months (TTL on expireAt).
import mongoose from "mongoose";

const usageDailySchema = new mongoose.Schema(
  {
    company: { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    day: { type: String, required: true }, // YYYY-MM-DD, Africa/Nairobi
    requests: { type: Number, default: 0 }, // every successful call (views included)
    actions: { type: Number, default: 0 }, // changes: create / edit / delete / post
    modules: { type: Map, of: Number, default: () => new Map() }, // module key → requests
    firstAt: { type: Date, default: null },
    lastAt: { type: Date, default: null },
    expireAt: { type: Date, required: true },
  },
  { versionKey: false }
);

usageDailySchema.index({ company: 1, user: 1, day: 1 }, { unique: true });
usageDailySchema.index({ day: 1, company: 1 });
usageDailySchema.index({ company: 1, day: 1 });
usageDailySchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model("UsageDaily", usageDailySchema);
