// Reverses payment voucher PM0101 for Great Lansba Realtors (GLR) — a confirmed, user-verified
// duplicate of PM0100. Both vouchers were created 43 seconds apart on 2026-11-06, same payee,
// identical narration ("LOMBO FLAT REPAIRS HOUSE 01 NOVEMBER 2026"), same amount (KES 17,125),
// same property, same category (manager_property / Management Expense, account 5200). The user
// confirmed only one real repair job/payment occurred — PM0101 is the extra, duplicate entry.
//
// Neither voucher had been marked "paid" (no settlement account, no cash posted) — only the
// accrual leg (Dr 5200 Management Expense / Cr 2222 Property expenses payable) exists for each.
// This script performs exactly the same reversal the app's own
// `PATCH /payment-vouchers/:id/status {status:"reversed"}` endpoint would perform (same
// postReversal + aggregateChartOfAccountBalances calls, same voucher field updates), run directly
// since this is a one-off, pre-confirmed data correction rather than a UI action.
//
// Usage:
//   node scripts/reverseGLRDuplicateVoucherPM0101.js                 (dry run, default)
//   node scripts/reverseGLRDuplicateVoucherPM0101.js --apply         (writes the reversal)
import mongoose from "mongoose";
import dotenv from "dotenv";
import Company from "../models/Company.js";
import PaymentVoucher from "../models/PaymentVoucher.js";
import FinancialLedgerEntry from "../models/FinancialLedgerEntry.js";
import { postReversal } from "../services/ledgerPostingService.js";
import { aggregateChartOfAccountBalances } from "../services/chartAccountAggregationService.js";

dotenv.config();
const apply = process.argv.includes("--apply");
const SYSTEM_ACTOR_REASON = "Reversed: confirmed duplicate of PM0100 (same repair job, same day, entered twice)";

async function main() {
  const mongoUrl = process.env.MONGO_URL || process.env.MONGODB_URL;
  if (!mongoUrl) throw new Error("MONGO_URL is required.");
  await mongoose.connect(mongoUrl);

  const company = await Company.findOne({ companyCode: "GLR" }).lean();
  if (!company) throw new Error("Company GLR (Great Lansba Realtors) not found.");
  console.log(`\n=== ${company.companyName} (${company.companyCode}) — ${apply ? "APPLYING" : "DRY RUN"} ===`);

  const voucher = await PaymentVoucher.findOne({ business: company._id, voucherNo: "PM0101" });
  if (!voucher) throw new Error("PM0101 not found.");
  if (voucher.status === "reversed") {
    console.log("PM0101 is already reversed — nothing to do.");
    await mongoose.disconnect();
    return;
  }
  if (voucher.status !== "approved") {
    console.log(`Expected PM0101 to be "approved", found "${voucher.status}" — stopping without changes.`);
    await mongoose.disconnect();
    return;
  }
  if (Number(voucher.amount) !== 17125) {
    console.log(`Expected amount 17125, found ${voucher.amount} — stopping without changes.`);
    await mongoose.disconnect();
    return;
  }

  const originalEntries = await FinancialLedgerEntry.find({
    business: voucher.business,
    sourceTransactionType: "payment_voucher",
    sourceTransactionId: String(voucher._id),
    $or: [{ reversalOf: { $exists: false } }, { reversalOf: null }],
    status: "approved",
  }).select("_id accountId journalGroupId").lean();

  console.log(`Found ${originalEntries.length} live ledger legs to reverse for PM0101.`);
  originalEntries.forEach((e) => console.log(`  leg=${e._id} account=${e.accountId}`));

  if (!apply) {
    console.log("\nDry run only — no changes written. Re-run with --apply to write.");
    await mongoose.disconnect();
    return;
  }

  const session = await mongoose.startSession();
  const touchedAccountIds = new Set(originalEntries.map((e) => String(e.accountId)));
  try {
    await session.withTransaction(async () => {
      for (const entry of originalEntries) {
        const result = await postReversal({ entryId: entry._id, reason: SYSTEM_ACTOR_REASON, userId: null, session });
        if (result?.reversalEntry?.accountId) touchedAccountIds.add(String(result.reversalEntry.accountId));
      }
    });
  } finally {
    await session.endSession();
  }

  await aggregateChartOfAccountBalances(voucher.business, Array.from(touchedAccountIds));

  voucher.status = "reversed";
  voucher.reversedAt = new Date();
  voucher.reversedBy = null;
  voucher.reversalReason = SYSTEM_ACTOR_REASON;
  await voucher.save();

  console.log(`\nApplied: PM0101 reversed, ${originalEntries.length} ledger legs reversed, accounts re-aggregated: ${Array.from(touchedAccountIds).join(", ")}`);

  await mongoose.disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
