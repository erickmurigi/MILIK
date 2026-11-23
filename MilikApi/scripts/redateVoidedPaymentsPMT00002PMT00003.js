// Smooths a pre-existing (not caused by today's work) monthly-chart distortion on PHML's dashboard:
// two buyer payments (PMT-00002, PMT-00003 — KES 4,000,000 each, on a now-deleted SalePayment record)
// were recorded 22 Sept 2026 and voided 13 Oct 2026. Voiding always dates its reversal to the day it
// happened (standard, correct behavior everywhere in this codebase) — but since the Income Statement
// counts both "approved" and "reversed" status entries (so a reversed entry still shows at face value in
// ITS OWN period, offset by its reversal wherever THAT lands), the original credit stayed fully visible in
// September with nothing to offset it there, while the void's debit landed alone in October. Net effect
// over time is correctly zero, but September showed +8,000,000 "income" and October showed -8,000,000,
// neither of which ever really happened.
//
// Fix: for each payment, post two new, dated, balanced pairs — Dr 4410/Cr 1311 on the ORIGINAL's own date
// (cancelling its September contribution) and Dr 1311/Cr 4410 on the VOID's own date (cancelling its
// October contribution). 1311 (Property Sale Receipts Control) is a real, already-registered system
// account with a zero live balance, not classified as cash/bank (so it never touches the Cash Flow chart)
// or income/expense (so it never touches any P&L on its own) — it only carries a temporary, three-week-old
// historical dip between the two dates, invisible today, before netting back to exactly zero on 13 Oct.
// 4410's own cumulative balance is unchanged; only which PERIOD each month's contribution is zero in
// changes, from "+8M then -8M" to "0 and 0".
//
// Usage:
//   node scripts/redateVoidedPaymentsPMT00002PMT00003.js             (dry run, default)
//   node scripts/redateVoidedPaymentsPMT00002PMT00003.js --apply     (writes the fix)
import mongoose from "mongoose";
import dotenv from "dotenv";
import ChartOfAccount from "../models/ChartOfAccount.js";
import FinancialLedgerEntry from "../models/FinancialLedgerEntry.js";
import Company from "../models/Company.js";
import { postEntries } from "../services/ledgerPostingService.js";
import { resolvePSAccount } from "../modules/propertySale/services/propertySaleAccountingService.js";
import { aggregateChartOfAccountBalances } from "../services/chartAccountAggregationService.js";

dotenv.config();
const apply = process.argv.includes("--apply");

const PAYMENT_IDS = ["6ac8c31f19cf98fa36113a7f", "6ace2450a1991f5bf6a32c4a"];
const EXPECTED_AMOUNT = 4000000;

async function main() {
  const mongoUrl = process.env.MONGO_URL || process.env.MONGODB_URL;
  if (!mongoUrl) throw new Error("MONGO_URL is required.");
  await mongoose.connect(mongoUrl);

  const company = await Company.findOne({ companyCode: "PHML" }).lean();
  if (!company) throw new Error("Company PHML (Pink House Management Limited) not found.");
  const business = company._id;
  console.log(`\n=== ${company.companyName} — ${apply ? "APPLYING" : "DRY RUN"} ===`);

  const revenueAcc = await ChartOfAccount.findOne({ business, code: "4410" }).lean();
  if (!revenueAcc) throw new Error("4410 Property Sale Revenue account not found.");
  const suspenseAcc = await resolvePSAccount(business, "1311");

  const plans = [];
  for (const paymentId of PAYMENT_IDS) {
    const entries = await FinancialLedgerEntry.find({
      business, accountId: revenueAcc._id, sourceTransactionType: "property_sale_payment", sourceTransactionId: paymentId,
    }).select("amount direction status transactionDate notes").lean();

    const original = entries.find((e) => e.status === "reversed" && e.direction === "credit");
    const void_ = entries.find((e) => e.status === "approved" && e.direction === "debit" && /void/i.test(e.notes || ""));
    if (!original || !void_) throw new Error(`Payment ${paymentId}: couldn't find the expected original+void pair on 4410 — stop and check by hand.`);
    if (original.amount !== EXPECTED_AMOUNT || void_.amount !== EXPECTED_AMOUNT) {
      throw new Error(`Payment ${paymentId}: amount is ${original.amount}/${void_.amount}, expected ${EXPECTED_AMOUNT} — stop and check by hand.`);
    }
    plans.push({ paymentId, amount: original.amount, originalDate: original.transactionDate, voidDate: void_.transactionDate });
  }

  console.log("\nPlan:");
  for (const p of plans) {
    console.log(`  Payment ${p.paymentId} (KES ${p.amount}):`);
    console.log(`    ${p.originalDate.toISOString()}  Dr 4410 / Cr 1311  ${p.amount}  (cancels the original's September contribution)`);
    console.log(`    ${p.voidDate.toISOString()}  Dr 1311 / Cr 4410  ${p.amount}  (cancels the void's October contribution)`);
  }

  if (!apply) {
    console.log("\nDry run only — pass --apply to write this correction.");
    await mongoose.disconnect();
    return;
  }

  for (const p of plans) {
    const noteSuffix = `payment ${p.paymentId}, voided ${p.voidDate.toISOString().slice(0, 10)}`;

    const originalBase = {
      business,
      sourceTransactionType: "manual_adjustment",
      sourceTransactionId: `${p.paymentId}:redate:original`,
      transactionDate: p.originalDate,
      statementPeriodStart: p.originalDate,
      statementPeriodEnd: p.originalDate,
      journalGroupId: new mongoose.Types.ObjectId(),
      category: "ADJUSTMENT",
      allowUnscoped: true,
      createdBy: null,
      notes: `Re-dating fix: cancels this voided payment's own-period revenue, which its void (booked three weeks later) couldn't offset in the same month — ${noteSuffix}`,
    };
    await postEntries([
      { ...originalBase, accountId: revenueAcc._id, direction: "debit", amount: p.amount },
      { ...originalBase, accountId: suspenseAcc._id, direction: "credit", amount: p.amount },
    ]);

    const voidBase = {
      business,
      sourceTransactionType: "manual_adjustment",
      sourceTransactionId: `${p.paymentId}:redate:void`,
      transactionDate: p.voidDate,
      statementPeriodStart: p.voidDate,
      statementPeriodEnd: p.voidDate,
      journalGroupId: new mongoose.Types.ObjectId(),
      category: "ADJUSTMENT",
      allowUnscoped: true,
      createdBy: null,
      notes: `Re-dating fix: offsets this voided payment's own void, which otherwise showed as a lone revenue drop with nothing to balance it that month — ${noteSuffix}`,
    };
    await postEntries([
      { ...voidBase, accountId: suspenseAcc._id, direction: "debit", amount: p.amount },
      { ...voidBase, accountId: revenueAcc._id, direction: "credit", amount: p.amount },
    ]);
  }

  await aggregateChartOfAccountBalances(business, [revenueAcc._id, suspenseAcc._id]);

  const [after4410, after1311] = await Promise.all([
    ChartOfAccount.findById(revenueAcc._id).lean(),
    ChartOfAccount.findById(suspenseAcc._id).lean(),
  ]);
  console.log(`\nDone. 4410 balance now ${after4410.balance} (unchanged); 1311 balance now ${after1311.balance} (should be 0).`);

  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error("FAILED:", err.message);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
