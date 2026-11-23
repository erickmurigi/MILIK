// Corrects scripts/reclassifyNorthernBypassPlotsRevenue.js's own mistake: it posted the whole KES
// 16,599,990 owner-revenue reclassification as ONE journal dated the day it ran (2026-11-23), but the
// original (wrong) revenue it's correcting was recognized back in September/October. Dumping the entire
// correction into November distorted that one month's Income Statement into a huge, misleading net loss
// with nothing to offset it, even though the true, cumulative position (4410 = 0, 2185 = 14,989,990) was
// already correct.
//
// This script:
//   1. Reverses that single lump-sum correction journal (via the standard postReversal mechanism).
//   2. Reposts it as NINE separate Dr 4410 / Cr 2185 pairs, one per original mis-posted payment, each
//      dated to match that payment's own transactionDate — so every month's Income Statement nets to
//      zero contribution from this project, instead of one lump landing in November. The cumulative
//      4410/2185 balances end up exactly where they were after the first (lump) correction — only the
//      PERIOD the correction lands in changes, not the amount.
//
// Usage:
//   node scripts/redateNorthernBypassPlotsReclassification.js             (dry run, default)
//   node scripts/redateNorthernBypassPlotsReclassification.js --apply     (writes the fix)
import mongoose from "mongoose";
import dotenv from "dotenv";
import ChartOfAccount from "../models/ChartOfAccount.js";
import FinancialLedgerEntry from "../models/FinancialLedgerEntry.js";
import SaleProject from "../modules/propertySale/models/SaleProject.js";
import { postEntries, postReversal } from "../services/ledgerPostingService.js";
import { resolvePSAccount } from "../modules/propertySale/services/propertySaleAccountingService.js";
import { aggregateChartOfAccountBalances } from "../services/chartAccountAggregationService.js";

dotenv.config();
const apply = process.argv.includes("--apply");

async function main() {
  const mongoUrl = process.env.MONGO_URL || process.env.MONGODB_URL;
  if (!mongoUrl) throw new Error("MONGO_URL is required.");
  await mongoose.connect(mongoUrl);

  const project = await SaleProject.findOne({ name: "NORTHERN BYPASS PLOTS" }).lean();
  if (!project) throw new Error("Project NORTHERN BYPASS PLOTS not found.");
  const business = project.business;
  console.log(`\n=== NORTHERN BYPASS PLOTS (business ${business}) — ${apply ? "APPLYING" : "DRY RUN"} ===`);

  const revenueAcc = await ChartOfAccount.findOne({ business, code: "4410" }).lean();
  const clearingAcc = await resolvePSAccount(business, "2185");

  // Find the lump-sum correction's own two legs (sourceTransactionType "manual_adjustment", posted
  // against the project id, still approved — i.e. not already reversed by a previous run of this script).
  const lumpEntries = await FinancialLedgerEntry.find({
    business,
    sourceTransactionType: "manual_adjustment",
    sourceTransactionId: String(project._id),
    status: { $nin: ["reversed", "void"] },
  }).lean();
  console.log(`Found ${lumpEntries.length} live leg(s) of the original lump correction.`);
  if (lumpEntries.length !== 2) {
    throw new Error(`Expected exactly 2 live legs of the lump correction, found ${lumpEntries.length} — stop and check by hand.`);
  }
  const lumpAmount = lumpEntries[0].amount;
  if (!lumpEntries.every((e) => e.amount === lumpAmount)) {
    throw new Error("The two legs of the lump correction don't share the same amount — stop and check by hand.");
  }

  // The original, still-live (non-reversed) 4410 credit legs this correction is meant to offset —
  // one per real buyer payment on this owner-linked project.
  const originalCredits = await FinancialLedgerEntry.find({
    business, accountId: revenueAcc._id, direction: "credit", status: "approved",
    sourceTransactionType: "property_sale_payment",
  }).select("amount transactionDate sourceTransactionId").sort({ transactionDate: 1 }).lean();
  const sumOriginals = originalCredits.reduce((s, e) => s + e.amount, 0);
  console.log(`${originalCredits.length} original payment credit(s) totalling ${sumOriginals}.`);
  if (Math.round(sumOriginals * 100) !== Math.round(lumpAmount * 100)) {
    throw new Error(`Original credits total (${sumOriginals}) doesn't match the lump correction amount (${lumpAmount}) — stop and check by hand.`);
  }

  console.log("\nPlan:");
  console.log(`  1. Reverse the lump correction (${lumpAmount} dated ${lumpEntries[0].transactionDate.toISOString().slice(0, 10)}).`);
  console.log(`  2. Repost as ${originalCredits.length} dated entries:`);
  for (const c of originalCredits) {
    console.log(`     ${c.transactionDate.toISOString().slice(0, 10)}  Dr 4410 / Cr 2185  ${c.amount}`);
  }

  if (!apply) {
    console.log("\nDry run only — pass --apply to write this correction.");
    await mongoose.disconnect();
    return;
  }

  for (const entry of lumpEntries) {
    await postReversal({ entryId: entry._id, reason: "Re-dating the owner-revenue reclassification to match the original payments' own periods, instead of lumping it all into the month it was discovered", userId: null });
  }

  const payloads = [];
  for (const c of originalCredits) {
    const journalGroupId = new mongoose.Types.ObjectId();
    const base = {
      business,
      sourceTransactionType: "manual_adjustment",
      sourceTransactionId: `${project._id}:${c.sourceTransactionId}`,
      transactionDate: c.transactionDate,
      statementPeriodStart: c.transactionDate,
      statementPeriodEnd: c.transactionDate,
      journalGroupId,
      category: "ADJUSTMENT",
      allowUnscoped: true,
      createdBy: null,
      notes: "Reclassification: owner-linked deal proceeds moved from Property Sale Revenue to Owner Clearing, dated to match the original payment — corrects historical postings predating the postPropertySalePaymentLedger owner-routing fix",
    };
    payloads.push(
      { ...base, accountId: revenueAcc._id, direction: "debit", amount: c.amount },
      { ...base, accountId: clearingAcc._id, direction: "credit", amount: c.amount }
    );
  }
  // One postEntries call per pair (each needs its own journalGroupId) rather than one call for all 18
  // legs sharing a group — postEntries' own transaction wraps each call, and journalGroupId must be
  // unique per logical journal for the per-group balance check to mean anything.
  for (let i = 0; i < payloads.length; i += 2) {
    await postEntries([payloads[i], payloads[i + 1]]);
  }

  await aggregateChartOfAccountBalances(business, [revenueAcc._id, clearingAcc._id]);

  const [after4410, after2185] = await Promise.all([
    ChartOfAccount.findById(revenueAcc._id).lean(),
    ChartOfAccount.findById(clearingAcc._id).lean(),
  ]);
  console.log(`\nDone. 4410 balance now ${after4410.balance}; 2185 balance now ${after2185.balance}.`);

  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error("FAILED:", err.message);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
