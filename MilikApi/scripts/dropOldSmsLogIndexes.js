// One-time: drop the two SMS/email log indexes the newer ones replaced. Each old index is the start of a
// newer, longer one (business+sentAt → business+sentAt+createdAt; business+channel+sentAt →
// business+channel+sentAt+createdAt), so every query they served is served by the newer one, and
// MongoDB no longer has to update them on every message logged.
//
//   node scripts/dropOldSmsLogIndexes.js           preview only
//   node scripts/dropOldSmsLogIndexes.js --apply   builds any missing new index first, then drops the old two
//
// Safe to re-run: missing indexes are skipped.
import mongoose from "mongoose";
import dotenv from "dotenv";
import SmsLog from "../models/SmsLog.js";

dotenv.config();

const APPLY = process.argv.includes("--apply");
const OLD = {
  "business_1_sentAt_-1": "business_1_sentAt_-1_createdAt_-1",
  "business_1_channel_1_sentAt_-1": "business_1_channel_1_sentAt_-1_createdAt_-1",
};

const run = async () => {
  await mongoose.connect(process.env.MONGO_URL || process.env.MONGO || process.env.MONGODB_URI);
  if (APPLY) await SmsLog.createIndexes(); // the replacements must exist before anything is dropped
  const names = new Set((await SmsLog.collection.indexes()).map((idx) => idx.name));

  for (const [oldName, replacement] of Object.entries(OLD)) {
    if (!names.has(oldName)) { console.log(`${oldName}: not present — skipped`); continue; }
    if (!names.has(replacement)) {
      console.log(`${oldName}: kept — its replacement ${replacement} doesn't exist yet${APPLY ? " (index build failed?)" : " (built by --apply)"}`);
      continue;
    }
    if (APPLY) {
      await SmsLog.collection.dropIndex(oldName);
      console.log(`${oldName}: dropped (replaced by ${replacement})`);
    } else {
      console.log(`${oldName}: would drop (replaced by ${replacement})`);
    }
  }
  if (!APPLY) console.log("\nPreview only — nothing was changed. Re-run with --apply.");
  await mongoose.disconnect();
};

run().catch(async (err) => {
  console.error("FAILED:", err.message);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
