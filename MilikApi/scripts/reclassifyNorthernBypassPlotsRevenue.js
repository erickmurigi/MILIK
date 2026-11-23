// One-off correction for "NORTHERN BYPASS PLOTS" (an owner-linked, full_price SaleProject) — fixes
// propertySaleAccountingService.js's historical bug where an owner-linked deal's buyer payments were
// credited to 4410 Property Sale Revenue (the company's own income) instead of 2185 Owner Clearing /
// Payable (what's actually owed to the project's owner). The code fix (postPropertySalePaymentLedger
// now routes an owner-linked purchase_price payment to 2185) only changes future postings — every
// payment already posted before the fix still sits in 4410 and needs this one reclassification journal:
//
//   Dr 4410 Property Sale Revenue   [amount]   — removes the owner's proceeds from company income
//   Cr 2185 Owner Clearing / Payable [amount]  — restores them as what's actually owed to the owner
//
// Verified before writing this script (see conversation): every ledger entry ever posted to this
// business's 4410 account belongs to a Northern Bypass Plots deal payment (or a reversal leg of one) —
// its sibling project for the same business, PINKS RIDGE MWALIMU FARM, has no owner and has posted
// nothing to 4410 yet — so the account's entire current balance is safe to move in one journal, with
// no risk of touching unrelated, correctly-booked revenue.
//
// Usage:
//   node scripts/reclassifyNorthernBypassPlotsRevenue.js             (dry run, default)
//   node scripts/reclassifyNorthernBypassPlotsRevenue.js --apply     (writes the reclassification)
import mongoose from "mongoose";
import dotenv from "dotenv";
import ChartOfAccount from "../models/ChartOfAccount.js";
import SaleProject from "../modules/propertySale/models/SaleProject.js";
import { postEntries } from "../services/ledgerPostingService.js";
import { resolvePSAccount } from "../modules/propertySale/services/propertySaleAccountingService.js";
import { aggregateChartOfAccountBalances } from "../services/chartAccountAggregationService.js";

dotenv.config();
const apply = process.argv.includes("--apply");

// The exact balance confirmed live on 2026-11-23 — if this doesn't match, the account has moved since
// (a new payment posted, or this script already ran) and re-verifying by hand before proceeding is safer
// than silently reclassifying a different amount.
const EXPECTED_AMOUNT = 16599990;

async function main() {
  const mongoUrl = process.env.MONGO_URL || process.env.MONGODB_URL;
  if (!mongoUrl) throw new Error("MONGO_URL is required.");
  await mongoose.connect(mongoUrl);

  const project = await SaleProject.findOne({ name: "NORTHERN BYPASS PLOTS" }).lean();
  if (!project) throw new Error("Project NORTHERN BYPASS PLOTS not found.");
  const business = project.business;
  console.log(`\n=== NORTHERN BYPASS PLOTS (project ${project._id}, business ${business}) — ${apply ? "APPLYING" : "DRY RUN"} ===`);

  const revenueAcc = await ChartOfAccount.findOne({ business, code: "4410" }).lean();
  if (!revenueAcc) throw new Error("4410 Property Sale Revenue account not found for this business.");
  const currentBalance = Math.round(Number(revenueAcc.balance || 0) * 100) / 100;
  console.log(`4410 ${revenueAcc.name}: current balance = ${currentBalance}`);

  if (currentBalance !== EXPECTED_AMOUNT) {
    throw new Error(
      `Safety check failed: 4410 balance is ${currentBalance}, expected ${EXPECTED_AMOUNT}. ` +
      `Something changed since this script was written — re-verify by hand before proceeding.`
    );
  }

  const clearingAcc = await resolvePSAccount(business, "2185");
  console.log(`2185 ${clearingAcc.name || "Owner Clearing / Payable"} (${clearingAcc._id})`);
  console.log(`\nWill post: Dr 4410 ${EXPECTED_AMOUNT} / Cr 2185 ${EXPECTED_AMOUNT}`);

  if (!apply) {
    console.log("\nDry run only — pass --apply to write this journal.");
    await mongoose.disconnect();
    return;
  }

  const journalGroupId = new mongoose.Types.ObjectId();
  const now = new Date();
  const base = {
    business,
    // "manual_adjustment" / "ADJUSTMENT" — the schema's generic one-off-correction pair
    // (models/FinancialLedgerEntry.js's SOURCE_TYPES/LEDGER_CATEGORIES); there is no dedicated
    // property-sale enum value for a historical reclassification like this one.
    sourceTransactionType: "manual_adjustment",
    sourceTransactionId: String(project._id),
    transactionDate: now,
    statementPeriodStart: now,
    statementPeriodEnd: now,
    journalGroupId,
    category: "ADJUSTMENT",
    allowUnscoped: true,
    createdBy: null,
    notes: "Reclassification: owner-linked deal proceeds moved from Property Sale Revenue to Owner Clearing — corrects historical postings predating the postPropertySalePaymentLedger owner-routing fix",
  };

  await postEntries([
    { ...base, accountId: revenueAcc._id,  direction: "debit",  amount: EXPECTED_AMOUNT },
    { ...base, accountId: clearingAcc._id, direction: "credit", amount: EXPECTED_AMOUNT },
  ]);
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
