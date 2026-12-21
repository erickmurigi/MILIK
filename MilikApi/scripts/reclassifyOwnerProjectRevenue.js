// Moves buyer money on an owner-linked ("sell on behalf of owner") project out of 4410 Property Sale
// Revenue and into 2185 Owner Clearing, where it belonged all along: the money is the owner's, not ours.
// Postings made before postPropertySalePaymentLedger learned to route owner-linked deals to 2185 landed
// in revenue instead. Same fix that was done by hand for Pink House's NORTHERN BYPASS PLOTS
// (reclassifyNorthernBypassPlotsRevenue.js + redateNorthernBypassPlotsReclassification.js), made generic
// and dated right first time: one Dr 4410 / Cr 2185 pair per mis-posted payment, on that payment's date,
// so each month's Income Statement is corrected in the month the wrong revenue appeared.
//
// Safe to re-run: payments already reclassified (a live manual_adjustment keyed "<project>:<payment>")
// are skipped.
//
// Usage:
//   node scripts/reclassifyOwnerProjectRevenue.js --project "UMOJA ONE"                   (dry run)
//   node scripts/reclassifyOwnerProjectRevenue.js --project "UMOJA ONE" --expect 11000000 --apply
// --expect is required with --apply: the total must match what was agreed, or nothing is written.
import mongoose from "mongoose";
import dotenv from "dotenv";
import ChartOfAccount from "../models/ChartOfAccount.js";
import FinancialLedgerEntry from "../models/FinancialLedgerEntry.js";
import SaleProject from "../modules/propertySale/models/SaleProject.js";
import SaleListing from "../modules/propertySale/models/SaleListing.js";
import SaleDeal from "../modules/propertySale/models/SaleDeal.js";
import SalePayment from "../modules/propertySale/models/SalePayment.js";
import { postEntries } from "../services/ledgerPostingService.js";
import { resolvePSAccount } from "../modules/propertySale/services/propertySaleAccountingService.js";
import { aggregateChartOfAccountBalances } from "../services/chartAccountAggregationService.js";
import { logAuditEvent } from "../utils/auditLogger.js";

dotenv.config();
const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i > -1 ? process.argv[i + 1] : null;
};
const apply = process.argv.includes("--apply");
const projectName = arg("--project");
const expect = arg("--expect") != null ? Number(arg("--expect")) : null;
const cents = (n) => Math.round(Number(n || 0) * 100);
const day = (d) => new Date(d).toISOString().slice(0, 10);

async function main() {
  if (!projectName) throw new Error('Pass --project "<project name>".');
  if (apply && expect == null) throw new Error("--apply needs --expect <agreed total>.");
  const mongoUrl = process.env.MONGO_URL || process.env.MONGODB_URL;
  if (!mongoUrl) throw new Error("MONGO_URL is required.");
  await mongoose.connect(mongoUrl);

  const projects = await SaleProject.find({ name: projectName }).lean();
  if (projects.length !== 1) throw new Error(`Expected exactly 1 project named "${projectName}", found ${projects.length}.`);
  const project = projects[0];
  if (!project.owner) throw new Error("Project has no owner — its revenue is genuinely the company's. Nothing to do.");
  const business = project.business;
  console.log(`\n=== ${projectName} (business ${business}) — ${apply ? "APPLYING" : "DRY RUN"} ===`);

  const listingIds = await SaleListing.find({ business, project: project._id }).distinct("_id");
  // Deposit-only deals never post buyer money to 4410; a project switched to deposit-only later can
  // still hold older full-price deals, so this is checked per deal (its own snapshot), not per project.
  const deals = await SaleDeal.find({ business, listing: { $in: listingIds }, collectionMode: { $ne: "deposit_only" } })
    .select("dealNumber").lean();
  const dealNo = new Map(deals.map((d) => [String(d._id), d.dealNumber]));
  const payments = await SalePayment.find({ business, deal: { $in: deals.map((d) => d._id) } })
    .select("deal paymentNumber amount").lean();
  const paymentById = new Map(payments.map((p) => [String(p._id), p]));

  const revenueAcc = await ChartOfAccount.findOne({ business, code: "4410" }).lean();
  const clearingAcc = await resolvePSAccount(business, "2185");
  if (!revenueAcc || !clearingAcc) throw new Error("4410 or 2185 account missing.");

  // Live 4410 credits from these payments (a reversed payment's credit is status "reversed" and skipped)
  const credits = await FinancialLedgerEntry.find({
    business, accountId: revenueAcc._id, direction: "credit", status: "approved",
    sourceTransactionType: "property_sale_payment",
    sourceTransactionId: { $in: [...paymentById.keys()] },
  }).select("amount transactionDate sourceTransactionId").sort({ transactionDate: 1 }).lean();

  const doneKeys = new Set(await FinancialLedgerEntry.find({
    business, sourceTransactionType: "manual_adjustment",
    sourceTransactionId: { $in: credits.map((c) => `${project._id}:${c.sourceTransactionId}`) },
    status: "approved",
  }).distinct("sourceTransactionId"));

  const todo = credits.filter((c) => !doneKeys.has(`${project._id}:${c.sourceTransactionId}`));
  const total = todo.reduce((s, c) => s + cents(c.amount), 0) / 100;

  console.log(`${deals.length} deal(s), ${payments.length} payment(s); ${credits.length} live revenue credit(s), ${credits.length - todo.length} already reclassified.`);
  console.log("\nPlan (Dr 4410 Property Sale Revenue / Cr 2185 Owner Clearing):");
  for (const c of todo) {
    const p = paymentById.get(c.sourceTransactionId);
    console.log(`  ${day(c.transactionDate)}  ${dealNo.get(String(p.deal)) || "?"}  ${p.paymentNumber || p._id}  ${c.amount.toLocaleString()}`);
  }
  console.log(`  TOTAL ${total.toLocaleString()}`);
  console.log(`\n4410 balance now ${revenueAcc.balance?.toLocaleString()}; 2185 balance now ${clearingAcc.balance?.toLocaleString()}`);

  if (!todo.length) { console.log("\nNothing to do."); await mongoose.disconnect(); return; }
  if (!apply) {
    console.log(`\nDry run only — to write it: --expect ${total} --apply`);
    await mongoose.disconnect();
    return;
  }
  if (cents(expect) !== cents(total)) throw new Error(`Total ${total} doesn't match --expect ${expect} — nothing written.`);

  for (const c of todo) {
    const p = paymentById.get(c.sourceTransactionId);
    const base = {
      business,
      sourceTransactionType: "manual_adjustment",
      sourceTransactionId: `${project._id}:${c.sourceTransactionId}`,
      transactionDate: c.transactionDate,
      statementPeriodStart: c.transactionDate,
      statementPeriodEnd: c.transactionDate,
      journalGroupId: new mongoose.Types.ObjectId(),
      category: "ADJUSTMENT",
      allowUnscoped: true,
      createdBy: null,
      notes: `Reclassification: ${dealNo.get(String(p.deal)) || ""} ${p.paymentNumber || ""} is the owner's money (project ${projectName}), moved from Property Sale Revenue to Owner Clearing on the original payment date`,
      metadata: { reclassification: "owner_project_revenue", project: String(project._id), payment: c.sourceTransactionId },
    };
    await postEntries([
      { ...base, accountId: revenueAcc._id, direction: "debit", amount: c.amount },
      { ...base, accountId: clearingAcc._id, direction: "credit", amount: c.amount },
    ]);
  }
  await aggregateChartOfAccountBalances(business, [revenueAcc._id, clearingAcc._id]);

  await logAuditEvent({
    company: business, action: "ledger_reclassification", category: "accounting",
    targetType: "SaleProject", targetId: String(project._id), targetName: projectName,
    message: `Moved KES ${total} of owner money on ${projectName} from 4410 Property Sale Revenue to 2185 Owner Clearing (${todo.length} payment(s), dated to each payment)`,
  }).catch(() => {});

  const [a, b] = await Promise.all([ChartOfAccount.findById(revenueAcc._id).lean(), ChartOfAccount.findById(clearingAcc._id).lean()]);
  console.log(`\nDone. 4410 balance now ${a.balance}; 2185 balance now ${b.balance}.`);
  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error("FAILED:", err.message);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
