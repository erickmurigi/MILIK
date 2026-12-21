// Two Pink House clean-ups, both found in the Dec 2026 Property Sales books check.
//
// 1. 2180 "Agent Commissions Payable" was renamed "EXPENSES PAYABLE" and used as the payable on supplier
//    vouchers, because a sales-only company was never given an Accounts Payable account (2120 was
//    PMS-only). Those vouchers net to zero on 2180, so no journal is needed: rename it back and create
//    2120 Accrued Expenses (the Accounts Payable default) so new vouchers have somewhere proper to go.
//    New vouchers can no longer pick 2180 at all (paymentVoucher.js ensureSelectablePayable).
//
// 2. The advocate repaid Pink House's recharged owner expenses (RCG-00001, RCG-00002) out of the
//    owner's trust money, but they were recorded as plain Dr bank / Cr 1313. That left 1314 (money the
//    advocate holds) and 2185 (owed to the owner) both overstated. Each remittance is marked
//    source "owner_trust" against a deal with enough unspent trust, and gets the missing
//    Dr 2185 / Cr 1314 pair on its own date — the same legs a new remittance now posts by itself.
//
// Usage:
//   node scripts/fixPinkHousePayablesAndTrustRecharges.js            (dry run)
//   node scripts/fixPinkHousePayablesAndTrustRecharges.js --apply
import mongoose from "mongoose";
import dotenv from "dotenv";
import ChartOfAccount from "../models/ChartOfAccount.js";
import FinancialLedgerEntry from "../models/FinancialLedgerEntry.js";
import SaleProject from "../modules/propertySale/models/SaleProject.js";
import SaleListing from "../modules/propertySale/models/SaleListing.js";
import SaleDeal from "../modules/propertySale/models/SaleDeal.js";
import SaleAdvocateRechargeRemittance from "../modules/propertySale/models/SaleAdvocateRechargeRemittance.js";
import { postEntries } from "../services/ledgerPostingService.js";
import { ensureSystemChartOfAccounts } from "../services/chartOfAccountsService.js";
import { resolvePSAccount } from "../modules/propertySale/services/propertySaleAccountingService.js";
import { dealAdvocateTrustBalances } from "../modules/propertySale/services/dealProgress.js";
import { aggregateChartOfAccountBalances } from "../services/chartAccountAggregationService.js";
import { logAuditEvent } from "../utils/auditLogger.js";

dotenv.config();
const apply = process.argv.includes("--apply");
const PROJECT = "NORTHERN BYPASS PLOTS";
const REMITTANCES = ["RCG-00001", "RCG-00002"];
const EXPECTED_TOTAL = 1_046_741;
const day = (d) => new Date(d).toISOString().slice(0, 10);
const r2 = (n) => Math.round(n * 100) / 100;

async function main() {
  const mongoUrl = process.env.MONGO_URL || process.env.MONGODB_URL;
  if (!mongoUrl) throw new Error("MONGO_URL is required.");
  await mongoose.connect(mongoUrl);

  const project = await SaleProject.findOne({ name: PROJECT }).lean();
  if (!project?.owner) throw new Error(`${PROJECT} not found or has no owner.`);
  const business = project.business;
  console.log(`\n=== Pink House (business ${business}) — ${apply ? "APPLYING" : "DRY RUN"} ===`);

  // ── 1. Payables ──
  const a2180 = await ChartOfAccount.findOne({ business, code: "2180" }).lean();
  const a2120 = await ChartOfAccount.findOne({ business, code: "2120" }).lean();
  console.log("\n1. Payables");
  console.log(`   2180 is named "${a2180?.name}" → will be "Agent Commissions Payable" (balance ${a2180?.balance}, all agents' commissions)`);
  console.log(`   2120 Accrued Expenses (Accounts Payable): ${a2120 ? "already exists" : "will be created"}`);

  // ── 2. Trust-sourced recharges ──
  const listingIds = await SaleListing.find({ business, project: project._id }).distinct("_id");
  const deals = await SaleDeal.find({ business, listing: { $in: listingIds } }).select("dealNumber createdAt").sort({ createdAt: 1 }).lean();
  const balances = await dealAdvocateTrustBalances(business, deals.map((d) => d._id));
  const left = new Map([...balances].map(([id, b]) => [id, b.available]));

  const rems = await SaleAdvocateRechargeRemittance.find({ business, remittanceNumber: { $in: REMITTANCES } }).sort({ date: 1 }).lean();
  if (rems.length !== REMITTANCES.length) throw new Error(`Expected ${REMITTANCES.length} remittances, found ${rems.length}.`);
  const total = r2(rems.reduce((s, r) => s + r.amount, 0));
  if (total !== EXPECTED_TOTAL) throw new Error(`Remittances total ${total}, expected ${EXPECTED_TOTAL} — stop and check.`);

  console.log("\n2. Recharges repaid from the owner's trust money (Dr 2185 Owner Clearing / Cr 1314 Advocate Trust)");
  const plan = [];
  for (const r of rems) {
    if (r.status !== "posted") throw new Error(`${r.remittanceNumber} is ${r.status} — stop and check.`);
    if (String(r.owner) !== String(project.owner)) throw new Error(`${r.remittanceNumber} is for a different owner.`);
    if (r.source === "owner_trust") { console.log(`   ${r.remittanceNumber} already done — skipped`); continue; }
    // Earliest deal of this owner's project with enough unspent trust money
    const deal = deals.find((d) => (left.get(String(d._id)) || 0) >= r.amount - 0.01);
    if (!deal) throw new Error(`No deal has ${r.amount} of unspent trust for ${r.remittanceNumber} — stop and check.`);
    left.set(String(deal._id), r2(left.get(String(deal._id)) - r.amount));
    plan.push({ r, deal });
    console.log(`   ${day(r.date)}  ${r.remittanceNumber}  ${r.amount.toLocaleString()}  from ${deal.dealNumber}'s trust (left after: ${left.get(String(deal._id)).toLocaleString()})`);
  }

  const [clearingAcc, trustAcc] = await Promise.all([resolvePSAccount(business, "2185"), resolvePSAccount(business, "1314")]);
  const [c, t] = await Promise.all([ChartOfAccount.findById(clearingAcc._id).lean(), ChartOfAccount.findById(trustAcc._id).lean()]);
  const moving = r2(plan.reduce((s, p) => s + p.r.amount, 0));
  console.log(`   2185 owed to owner: ${c.balance.toLocaleString()} → ${r2(c.balance - moving).toLocaleString()}`);
  console.log(`   1314 held by advocate: ${t.balance.toLocaleString()} → ${r2(t.balance - moving).toLocaleString()}`);

  if (!apply) {
    console.log("\nDry run only — pass --apply to write these.");
    await mongoose.disconnect();
    return;
  }

  // 1.
  await ChartOfAccount.updateOne({ _id: a2180._id }, { $set: { name: "Agent Commissions Payable" } });
  await ensureSystemChartOfAccounts(business, { force: true });

  // 2.
  for (const { r, deal } of plan) {
    const base = {
      business,
      sourceTransactionType: "property_sale_advocate_recharge_remittance",
      sourceTransactionId: String(r._id),
      transactionDate: r.date,
      statementPeriodStart: r.date,
      statementPeriodEnd: r.date,
      journalGroupId: new mongoose.Types.ObjectId(),
      category: "PROPERTY_SALE_ADVOCATE_RECHARGE_REMITTANCE",
      allowUnscoped: true,
      createdBy: null,
      metadata: { correction: "recharge_from_owner_trust" },
    };
    await postEntries([
      { ...base, accountId: clearingAcc._id, direction: "debit", amount: r.amount, notes: `Owner's share used to repay recharged expenses — ${r.remittanceNumber} (correction)` },
      { ...base, accountId: trustAcc._id, direction: "credit", amount: r.amount, notes: `Advocate trust used to repay recharged expenses — ${r.remittanceNumber} (correction)` },
    ]);
    await SaleAdvocateRechargeRemittance.updateOne({ _id: r._id }, { $set: { source: "owner_trust", deal: deal._id } });
  }
  await aggregateChartOfAccountBalances(business, [clearingAcc._id, trustAcc._id]);

  await logAuditEvent({
    company: business, action: "ledger_correction", category: "accounting",
    targetType: "ChartOfAccount", targetId: String(a2180._id), targetName: "2180",
    message: `Renamed 2180 back to Agent Commissions Payable, added 2120 Accrued Expenses, and recorded ${plan.map((p) => p.r.remittanceNumber).join(", ")} as repaid from the owner's trust money (Dr 2185 / Cr 1314 ${moving})`,
  }).catch(() => {});

  const [c2, t2] = await Promise.all([ChartOfAccount.findById(clearingAcc._id).lean(), ChartOfAccount.findById(trustAcc._id).lean()]);
  console.log(`\nDone. 2185 now ${c2.balance}; 1314 now ${t2.balance}.`);
  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error("FAILED:", err.message);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
