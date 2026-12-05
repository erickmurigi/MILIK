// Saves on every ledger entry whose money it is (ownerKey), so financial reports can be summed from an index
// instead of reading every entry. New postings get the key automatically; this fills in the older ones.
//
//   node scripts/backfillLedgerOwnerKeys.js           only counts what would change (writes nothing)
//   node scripts/backfillLedgerOwnerKeys.js --apply   writes the keys and builds the report index
//
// Safe to run again at any time: it recomputes every entry and writes only the ones that differ. Reports are
// right before, during and after it runs: until a company has no entry left without a key, its reports keep
// working the owner out from each entry's metadata, as they always did.
import "dotenv/config";
import mongoose from "mongoose";
import FinancialLedgerEntry from "../models/FinancialLedgerEntry.js";
import { ledgerOwnerKey } from "../services/ledgerOwnerKey.js";

const apply = process.argv.includes("--apply");
await mongoose.connect(process.env.MONGO_URL, { serverSelectionTimeoutMS: 30000, autoIndex: false, autoCreate: false });

const BATCH = 1000;
let scanned = 0;
let changed = 0;
let ops = [];
const byKey = {};
const flush = async () => {
  if (apply && ops.length) await FinancialLedgerEntry.collection.bulkWrite(ops, { ordered: false });
  ops = [];
};

const cursor = FinancialLedgerEntry.collection.find(
  {},
  { projection: { sourceTransactionType: 1, category: 1, property: 1, metadata: 1, ownerKey: 1 }, batchSize: BATCH },
);
for await (const entry of cursor) {
  scanned += 1;
  const key = ledgerOwnerKey(entry);
  byKey[key] = (byKey[key] || 0) + 1;
  if (entry.ownerKey !== key) {
    changed += 1;
    ops.push({ updateOne: { filter: { _id: entry._id }, update: { $set: { ownerKey: key } } } });
    if (ops.length >= BATCH) await flush();
  }
  if (scanned % 50000 === 0) console.log(`  ...${scanned.toLocaleString()} entries checked`);
}
await flush();

console.log(`Ledger entries checked: ${scanned.toLocaleString()}`);
console.log(`Owner keys ${apply ? "written" : "to write"}: ${changed.toLocaleString()}`);
console.log("By owner:", byKey);

if (apply) {
  // the app builds these on start too; doing it here means the reports speed up straight away
  console.log("Building the report indexes (can take a few minutes on a large ledger)...");
  await FinancialLedgerEntry.createIndexes();
  console.log("Done. The old index business_1_status_1_transactionDate_1_accountId_1 is no longer used and can be dropped.");
} else {
  console.log("Nothing was written. Run again with --apply to save the keys.");
}
await mongoose.disconnect();
