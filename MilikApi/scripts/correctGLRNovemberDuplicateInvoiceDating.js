// Corrects the transactionDate of reversal ledger entries left over from the GLR double-booking
// incident (see services/autoRentInvoicingService.js's "GLR double-booking incident" comment and
// commit 24f8c68, which fixed the root cause the day after this happened — cron's idempotencyKey
// format didn't match the manual-booking path's, so the unique index never caught the cross-path
// duplicate).
//
// What happened: on 2026-11-02 the recurring-billing cron created a second, duplicate batch of
// November rent invoices (176 of them, KES 1,876,590) for tenants who already had a legitimate
// November invoice. Each duplicate's original posting (Dr 1200 Tenant Receivables / Cr 4100 Rent
// Income) was dated 2026-10-31 — the invoice's billing-period start, a normal "generate a few days
// early" pattern. The duplicates were caught and reversed the same day or over the following weeks
// (2026-11-02 through 2026-11-20), but the reversal legs were dated to whenever the delete actually
// ran, not back to the original entry's date. Across both months combined this nets to zero and the
// trial balance has never been wrong — but month-by-month, it overstates October's income by
// KES 1,876,590 and makes November look like it collapsed by the same amount, when no real money
// or business event was involved on either side: it is the same duplicate being born and un-born.
//
// Fix: these invoices were never paid, never allocated, and carry no further dependency (deleteTenantInvoice
// already refuses to delete a paid/partially-paid/allocated invoice, so every one of the 176 is a
// clean, dead duplicate) — so, unlike a real correcting entry, there is nothing to post; the reversal
// leg's date is simply wrong. This moves ONLY that date, for the 352 reversal legs (2 accounts ×
// 176 invoices) belonging to these specific invoices' journal groups, to match their own paired
// original entry's transactionDate. No amount, account, or status changes. Original ("approved")
// legs are never touched. Neither account's balance changes in value — only when each pair of
// amounts is recognised in the monthly reports.
//
// Usage:
//   node scripts/correctGLRNovemberDuplicateInvoiceDating.js                 (dry run, default)
//   node scripts/correctGLRNovemberDuplicateInvoiceDating.js --apply         (writes the correction)
import mongoose from "mongoose";
import dotenv from "dotenv";
import Company from "../models/Company.js";
import TenantInvoice from "../models/TenantInvoice.js";
import FinancialLedgerEntry from "../models/FinancialLedgerEntry.js";

dotenv.config();
const apply = process.argv.includes("--apply");

async function main() {
  const mongoUrl = process.env.MONGO_URL || process.env.MONGODB_URL;
  if (!mongoUrl) throw new Error("MONGO_URL is required.");
  await mongoose.connect(mongoUrl);

  const company = await Company.findOne({ companyCode: "GLR" }).lean();
  if (!company) throw new Error("Company GLR (Great Lansba Realtors) not found.");
  console.log(`\n=== ${company.companyName} (${company.companyCode}) — ${apply ? "APPLYING" : "DRY RUN"} ===`);

  const dupeInvoices = await TenantInvoice.find({
    business: company._id,
    category: "RENT_CHARGE",
    "metadata.periodKey": "monthly:2026-11-01",
    status: "reversed",
  }).select("_id invoiceNumber journalGroupId amount").lean();

  if (dupeInvoices.length !== 176) {
    console.log(`Expected 176 duplicate invoices, found ${dupeInvoices.length} — stopping without changes. Re-check scope before re-running.`);
    await mongoose.disconnect();
    return;
  }

  const groupIds = dupeInvoices.map((d) => d.journalGroupId).filter(Boolean);
  const legs = await FinancialLedgerEntry.find({ business: company._id, journalGroupId: { $in: groupIds } })
    .select("journalGroupId accountId status transactionDate debit credit")
    .lean();

  const byGroup = new Map();
  for (const leg of legs) {
    const key = String(leg.journalGroupId);
    if (!byGroup.has(key)) byGroup.set(key, []);
    byGroup.get(key).push(leg);
  }

  let toCorrect = 0;
  let alreadyCorrect = 0;
  let mismatched = 0;
  const ops = [];

  for (const [groupId, groupLegs] of byGroup) {
    const original = groupLegs.filter((l) => l.status === "approved");
    const reversal = groupLegs.filter((l) => l.status === "reversed");
    if (original.length !== 2 || reversal.length !== 2) {
      mismatched++;
      console.log(`  journalGroup=${groupId}: expected 2 approved + 2 reversed legs, found ${original.length} + ${reversal.length} — skipping this group.`);
      continue;
    }
    const originalDate = original[0].transactionDate;
    for (const rev of reversal) {
      if (rev.transactionDate.getTime() === originalDate.getTime()) {
        alreadyCorrect++;
        continue;
      }
      toCorrect++;
      ops.push({
        updateOne: {
          filter: { _id: rev._id },
          update: { $set: { transactionDate: originalDate } },
        },
      });
    }
  }

  console.log(`\nJournal groups: ${byGroup.size}  Mismatched/skipped: ${mismatched}`);
  console.log(`Reversal legs already correctly dated: ${alreadyCorrect}`);
  console.log(`Reversal legs to correct: ${toCorrect}`);

  if (!apply) {
    console.log("\nDry run only — no changes written. Re-run with --apply to write.");
    await mongoose.disconnect();
    return;
  }

  if (ops.length) {
    const result = await FinancialLedgerEntry.bulkWrite(ops, { ordered: false });
    console.log(`\nApplied: modified ${result.modifiedCount} ledger entries.`);
  } else {
    console.log("\nNothing to apply.");
  }

  await mongoose.disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
