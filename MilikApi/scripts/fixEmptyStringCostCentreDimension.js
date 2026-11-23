// System-wide data cleanup: dimensions.costCentre is an ObjectId-typed field (default null) meaning
// "no cost centre tag" — but before ledgerPostingService.js's sanitizeDimensions guard existed (added to
// postEntry, the single chokepoint every ledger posting goes through), a caller that passed "" instead of
// omitting the field got it stored as the literal string "" with no error, since document construction
// doesn't cast-validate eagerly. That silently poisons the entry: any later .populate("dimensions.costCentre")
// — e.g. the Journal Entries list page — throws "Cast to ObjectId failed ... for model CostCentre" the
// moment it touches one, instead of just finding nothing to populate.
//
// sanitizeDimensions has stopped this from recurring (confirmed: the newest affected row predates this
// script by three weeks, no new ones since), but it never retroactively cleaned up what was already
// written. This is a pure data-hygiene fix — "" and null mean exactly the same thing here (no cost centre
// tag) for every reader of this field, including tagReports.js's cost-centre breakdown, which already
// excludes non-ObjectId values via `$type: "objectId"` either way — so no financial figure, report total,
// or tag grouping changes; this only stops the populate crash.
//
// Usage:
//   node scripts/fixEmptyStringCostCentreDimension.js             (dry run, default — reports the count)
//   node scripts/fixEmptyStringCostCentreDimension.js --apply     (writes the fix)
import mongoose from "mongoose";
import dotenv from "dotenv";

dotenv.config();
const apply = process.argv.includes("--apply");

async function main() {
  const mongoUrl = process.env.MONGO_URL || process.env.MONGODB_URL;
  if (!mongoUrl) throw new Error("MONGO_URL is required.");
  await mongoose.connect(mongoUrl);
  const db = mongoose.connection.db;

  const ledgerCollection = db.collection("financialledgerentries");
  const ledgerFilter = { "dimensions.costCentre": "" };
  const ledgerCount = await ledgerCollection.countDocuments(ledgerFilter);
  console.log(`\n${apply ? "APPLYING" : "DRY RUN"}: ${ledgerCount} financialledgerentries have dimensions.costCentre stored as "".`);

  // The manual multi-line Journal Entry screen (a separate model/collection, not the module auto-postings
  // above) has the exact same ObjectId-typed costCentre field per line, and the same pre-fix history —
  // just 4 rows, found while investigating the ledger side of this.
  const journalCollection = db.collection("journalentries");
  const journalFilter = { "lines.dimensions.costCentre": "" };
  const journalCount = await journalCollection.countDocuments(journalFilter);
  console.log(`${apply ? "APPLYING" : "DRY RUN"}: ${journalCount} journalentries have a line with dimensions.costCentre stored as "".`);

  if (!apply) {
    console.log("Dry run only — pass --apply to set them all to null.");
    await mongoose.disconnect();
    return;
  }

  const ledgerResult = await ledgerCollection.updateMany(ledgerFilter, { $set: { "dimensions.costCentre": null } });
  console.log(`financialledgerentries: matched ${ledgerResult.matchedCount}, modified ${ledgerResult.modifiedCount}.`);

  // arrayFilters targets only the offending line(s) within each document's `lines` array.
  const journalResult = await journalCollection.updateMany(
    journalFilter,
    { $set: { "lines.$[line].dimensions.costCentre": null } },
    { arrayFilters: [{ "line.dimensions.costCentre": "" }] }
  );
  console.log(`journalentries: matched ${journalResult.matchedCount}, modified ${journalResult.modifiedCount}.`);

  const [ledgerRemaining, journalRemaining] = await Promise.all([
    ledgerCollection.countDocuments(ledgerFilter),
    journalCollection.countDocuments(journalFilter),
  ]);
  console.log(`Remaining with "" after fix — ledger: ${ledgerRemaining}, journals: ${journalRemaining}.`);

  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error("FAILED:", err.message);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
