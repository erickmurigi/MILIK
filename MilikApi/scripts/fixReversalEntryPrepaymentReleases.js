// Undoes prepayment releases that were wrongly made from a receipt's REVERSAL ENTRY.
//
// Until Dec 2026, "apply held prepayments" (autoApplyPrepayments) also picked up the reversal entry of a
// reversed receipt — it copies the original's held-prepayment row. So when a tenant's overpaying receipt
// bounced and was reversed, the next bill "used" that bounced money again: a release journal moved it in
// the ledger (Dr Unallocated Receipts / Cr Tenant Receivable) and the reversal entry's row was marked
// applied. Tenant balances were not affected (reversal entries never count towards them), but Tenant
// Receivables and Unallocated Receipts in the books were both understated by the bounced amount.
//
// For each such release this script, with --apply:
//   - reverses the release journal (every leg of it, in one transaction), dated today
//   - puts the reversal entry's allocations back as a copy of its original receipt's (what it was created as)
//   - re-totals the accounts touched
// Nothing else changes. Safe to run twice (a reversed release is no longer found).
//
// Usage (preview writes nothing):
//   node scripts/fixReversalEntryPrepaymentReleases.js                  every company
//   node scripts/fixReversalEntryPrepaymentReleases.js --companyCode=GLR
//   add --apply to make the changes
import mongoose from "mongoose";
import dotenv from "dotenv";
import Company from "../models/Company.js";
import RentPayment from "../models/RentPayment.js";
import FinancialLedgerEntry from "../models/FinancialLedgerEntry.js";
import { postReversal } from "../services/ledgerPostingService.js";
import { aggregateChartOfAccountBalances } from "../services/chartAccountAggregationService.js";

dotenv.config();
const APPLY = process.argv.includes("--apply");
const getArg = (name) => {
  const match = process.argv.find((a) => a.startsWith(`--${name}=`));
  return match ? match.slice(name.length + 3).trim() : "";
};
const r2 = (n) => Math.round(Number(n || 0) * 100) / 100;

async function main() {
  await mongoose.connect(process.env.MONGO_URL || process.env.MONGODB_URL);
  const code = getArg("companyCode");
  const companies = code
    ? await Company.find({ companyCode: code.toUpperCase() }).select("_id companyName companyCode").lean()
    : await Company.find({}).select("_id companyName companyCode").lean();
  if (code && !companies.length) throw new Error(`No company with code ${code}`);
  console.log(`${APPLY ? "APPLYING" : "PREVIEW (nothing is written)"}\n`);

  let found = 0, total = 0;
  for (const company of companies) {
    const business = company._id;
    const reversalEntries = await RentPayment.find({ business, reversalOf: { $ne: null } }).select("_id receiptNumber reversalOf").lean();
    if (!reversalEntries.length) continue;
    const byId = new Map(reversalEntries.map((r) => [String(r._id), r]));
    const releases = await FinancialLedgerEntry.find({
      business, sourceTransactionType: "rent_payment", "metadata.allocationRelease": true,
      status: "approved", reversalOf: null, sourceTransactionId: { $in: [...byId.keys()] },
    }).select("_id journalGroupId sourceTransactionId accountId debit credit metadata.releasedAmount").lean();
    if (!releases.length) continue;

    const groups = new Map();
    for (const leg of releases) {
      const key = String(leg.journalGroupId || leg._id);
      if (!groups.has(key)) groups.set(key, { receipt: byId.get(String(leg.sourceTransactionId)), legs: [] });
      groups.get(key).legs.push(leg);
    }
    console.log(`${company.companyName} (${company.companyCode || company._id})`);
    const touchedAccounts = new Set();
    const fixedReceipts = new Set();
    for (const { receipt, legs } of groups.values()) {
      const amount = r2(legs.reduce((s, l) => s + Number(l.debit || 0), 0));
      found += 1; total += amount;
      console.log(`  ${receipt.receiptNumber || receipt._id} (reversal entry) — release of KES ${amount.toLocaleString("en-KE")} to undo`);
      if (!APPLY) continue;
      const session = await mongoose.startSession();
      try {
        await session.withTransaction(async () => {
          for (const leg of legs) await postReversal({ entryId: leg._id, reason: "Release made from a reversal entry — bounced money applied twice (Dec 2026 fix)", session });
        });
      } finally {
        await session.endSession();
      }
      legs.forEach((l) => touchedAccounts.add(String(l.accountId)));
      fixedReceipts.add(String(receipt._id));
    }
    if (APPLY) {
      // the reversal entry goes back to being a copy of its original receipt
      for (const id of fixedReceipts) {
        const entry = byId.get(id);
        const original = await RentPayment.findById(entry.reversalOf).select("allocations allocationSummary").lean();
        if (original) {
          await RentPayment.collection.updateOne({ _id: entry._id }, { $set: { allocations: original.allocations || [], allocationSummary: original.allocationSummary || {} } });
        }
      }
      if (touchedAccounts.size) await aggregateChartOfAccountBalances(business, [...touchedAccounts]);
    }
    console.log("");
  }
  console.log(`${APPLY ? "Undone" : "Would undo"}: ${found} release(s), KES ${r2(total).toLocaleString("en-KE")}.`);
  if (!APPLY && found) console.log("Run again with --apply to undo them.");
  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error(err?.message || err);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
