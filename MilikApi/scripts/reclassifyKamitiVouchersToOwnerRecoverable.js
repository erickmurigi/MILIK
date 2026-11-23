// User-confirmed correction: a batch of ~200 payment vouchers (PM0001–PM0200-ish) for Northern Bypass
// Plots site-development costs — bush clearance, beaconing, and a site-launch event (goats/"mbuzi", a
// chef, tents, diesel, drinks) — were recorded under the plain "Company Operational" category instead of
// "Sale Owner Expense", so they posted as PHML's own non-recoverable cost (accounts 5501, 5502, "KAMITI
// OTHER EXPENSES") instead of as a receivable from the Northern Bypass Plots owner (1313 Owner Expense
// Recoverable) — the same mechanism a later, correctly-categorized batch (PM0201+) already uses, and
// which has already recovered real money via two advocate-trust remittances. The user confirmed these
// older ones were ALSO meant to be billed back to the owner, just like PM0201+.
//
// For each affected voucher this:
//   1. Posts a new, dated-to-the-ORIGINAL-transaction-date entry: Dr 1313 Owner Expense Recoverable /
//      Cr [whichever of 5501/5502/KAMITI OTHER EXPENSES it originally hit], for that entry's own amount.
//      This fully cancels the expense account's contribution from this voucher (the new credit offsets
//      the original debit) and stands up the correct receivable — dated to match, so no new monthly-chart
//      distortion is introduced (see the two prior "redate" scripts for why that matters).
//   2. Updates the voucher's own category/saleOwner/saleProject/debitAccount fields to match the PM0201+
//      pattern exactly, so going forward the voucher list, owner statement, and recoverable-expense
//      screens all show it correctly too — not just the GL.
// Vouchers that are "reversed" (no live GL impact) are left untouched entirely — nothing to reclassify.
//
// Usage:
//   node scripts/reclassifyKamitiVouchersToOwnerRecoverable.js             (dry run, default)
//   node scripts/reclassifyKamitiVouchersToOwnerRecoverable.js --apply     (writes the fix)
import mongoose from "mongoose";
import dotenv from "dotenv";
import ChartOfAccount from "../models/ChartOfAccount.js";
import FinancialLedgerEntry from "../models/FinancialLedgerEntry.js";
import PaymentVoucher from "../models/PaymentVoucher.js";
import Company from "../models/Company.js";
import SaleProject from "../modules/propertySale/models/SaleProject.js";
import { postEntries } from "../services/ledgerPostingService.js";
import { resolvePSAccount } from "../modules/propertySale/services/propertySaleAccountingService.js";
import { aggregateChartOfAccountBalances } from "../services/chartAccountAggregationService.js";

dotenv.config();
const apply = process.argv.includes("--apply");

// Verified live on 2026-11-23 — if this doesn't match, something changed since this script was written
// and re-verifying by hand before proceeding is safer than silently reclassifying a different amount.
const EXPECTED_TOTAL = 1046740.98;

async function main() {
  const mongoUrl = process.env.MONGO_URL || process.env.MONGODB_URL;
  if (!mongoUrl) throw new Error("MONGO_URL is required.");
  await mongoose.connect(mongoUrl);

  const company = await Company.findOne({ companyCode: "PHML" }).lean();
  if (!company) throw new Error("Company PHML (Pink House Management Limited) not found.");
  const business = company._id;
  const project = await SaleProject.findOne({ name: "NORTHERN BYPASS PLOTS", business }).lean();
  if (!project?.owner) throw new Error("Northern Bypass Plots project or its owner not found.");
  console.log(`\n=== ${company.companyName} — ${apply ? "APPLYING" : "DRY RUN"} ===`);

  const [acc5501, acc5502, accOther] = await Promise.all([
    ChartOfAccount.findOne({ business, code: "5501" }).lean(),
    ChartOfAccount.findOne({ business, code: "5502" }).lean(),
    ChartOfAccount.findOne({ business, name: "KAMITI OTHER EXPENSES" }).lean(),
  ]);
  const wrongAccounts = [acc5501, acc5502, accOther].filter(Boolean);
  const wrongAccountIds = wrongAccounts.map((a) => a._id);
  const recoverableAcc = await resolvePSAccount(business, "1313");

  const debitLegs = await FinancialLedgerEntry.find({
    business, accountId: { $in: wrongAccountIds }, direction: "debit", status: "approved",
    sourceTransactionType: "payment_voucher",
  }).select("accountId amount transactionDate sourceTransactionId").sort({ transactionDate: 1 }).lean();

  const total = debitLegs.reduce((s, e) => s + e.amount, 0);
  console.log(`${debitLegs.length} live debit legs across ${wrongAccounts.map((a) => a.code || a.name).join(", ")}, totalling KES ${total}.`);
  if (Math.round(total * 100) !== Math.round(EXPECTED_TOTAL * 100)) {
    throw new Error(`Total is ${total}, expected ${EXPECTED_TOTAL} — stop and check by hand.`);
  }

  const voucherIds = [...new Set(debitLegs.map((e) => e.sourceTransactionId))];
  const vouchers = await PaymentVoucher.find({ _id: { $in: voucherIds } }).select("voucherNo status category").lean();
  const paidVoucherIds = new Set(vouchers.filter((v) => v.status !== "reversed").map((v) => String(v._id)));
  console.log(`${vouchers.length} distinct vouchers found; ${paidVoucherIds.size} live (non-reversed), ${vouchers.length - paidVoucherIds.size} already reversed (skipped).`);

  const accountById = new Map(wrongAccounts.map((a) => [String(a._id), a]));

  if (!apply) {
    console.log("\nDry run only — pass --apply to write this correction.");
    console.log(`Sample (first 3): ${debitLegs.slice(0, 3).map((e) => `${e.transactionDate.toISOString().slice(0, 10)} ${accountById.get(String(e.accountId))?.code || accountById.get(String(e.accountId))?.name} ${e.amount}`).join(" | ")}`);
    await mongoose.disconnect();
    return;
  }

  let posted = 0;
  for (const leg of debitLegs) {
    if (!paidVoucherIds.has(String(leg.sourceTransactionId))) continue; // reversed voucher — nothing to reclassify
    const wrongAcc = accountById.get(String(leg.accountId));
    const base = {
      business,
      sourceTransactionType: "manual_adjustment",
      sourceTransactionId: `${leg.sourceTransactionId}:owner-recoverable-reclass`,
      transactionDate: leg.transactionDate,
      statementPeriodStart: leg.transactionDate,
      statementPeriodEnd: leg.transactionDate,
      journalGroupId: new mongoose.Types.ObjectId(),
      category: "ADJUSTMENT",
      allowUnscoped: true,
      createdBy: null,
      notes: `Reclassified to Owner Expense Recoverable — confirmed billable back to the Northern Bypass Plots owner, previously miscategorized as Company Operational (voucher ${leg.sourceTransactionId})`,
    };
    await postEntries([
      { ...base, accountId: recoverableAcc._id, direction: "debit", amount: leg.amount },
      { ...base, accountId: wrongAcc._id, direction: "credit", amount: leg.amount },
    ]);
    posted += 1;
  }
  console.log(`Posted ${posted} reclassification journals.`);

  const voucherUpdate = await PaymentVoucher.updateMany(
    { _id: { $in: [...paidVoucherIds] } },
    { $set: { category: "sale_owner_expense", saleOwner: project.owner, saleProject: project._id, debitAccount: recoverableAcc._id } }
  );
  console.log(`Updated ${voucherUpdate.modifiedCount} voucher records (category/saleOwner/saleProject/debitAccount).`);

  await aggregateChartOfAccountBalances(business, [recoverableAcc._id, ...wrongAccountIds]);

  const after = await ChartOfAccount.find({ _id: { $in: [recoverableAcc._id, ...wrongAccountIds] } }).select("code name balance").lean();
  console.log("\nFinal balances:");
  for (const a of after) console.log(`  ${a.code || a.name}: ${a.balance}`);

  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error("FAILED:", err.message);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
