// One-off fix: a KES 250 utility invoice at GREAT LANSBA REALTORS (invoice 6acf8089ea453888709e31ff) was reversed
// twice on 3 Nov 2026. A half-finished reversal attempt credited 1200 Tenant Receivables 250 with no other side
// (09:48), then the full reversal posted (09:49). The journal no longer balanced, so a "GL Balance Correction"
// (Ledger Health, 10:10) debited 4102 Utility Recharge Income 250 to balance it. Net result:
//   1200 Tenant Receivables      250 too low (and a phantom KES 250 credit on that tenant)
//   4102 Utility Recharge Income 250 too low
//
// Fix: void the two entries that should never have existed — the stray half-reversal and the balancing
// correction — the same way the app voids its own failed reversals and Ledger Health corrections (status "void",
// kept on file, excluded from every report). The invoice then nets to exactly zero, as a reversed invoice should.
//
// Usage:
//   node scripts/fixGreatLansbaDoubleReversal250.js            (dry run, default — writes nothing)
//   node scripts/fixGreatLansbaDoubleReversal250.js --apply    (voids the two entries)
import mongoose from "mongoose";
import dotenv from "dotenv";
import FinancialLedgerEntry from "../models/FinancialLedgerEntry.js";
import ChartOfAccount from "../models/ChartOfAccount.js";
import { aggregateChartOfAccountBalances } from "../services/chartAccountAggregationService.js";
import { logAuditEvent } from "../utils/auditLogger.js";

dotenv.config();
const apply = process.argv.includes("--apply");
const INVOICE_ID = "6acf8089ea453888709e31ff";
const LIVE = ["approved", "reversed"];
const r2 = (n) => Math.round(n * 100) / 100;

async function main() {
  await mongoose.connect(process.env.MONGO_URL || process.env.MONGODB_URL);
  const invoiceEntries = await FinancialLedgerEntry.find({ sourceTransactionType: "invoice", sourceTransactionId: INVOICE_ID }).sort({ createdAt: 1 }).lean();
  if (!invoiceEntries.length) throw new Error("Invoice entries not found");
  const business = invoiceEntries[0].business;
  const groupId = invoiceEntries[0].journalGroupId;
  const [recv, income] = await Promise.all([
    ChartOfAccount.findOne({ business, code: "1200" }).lean(),
    ChartOfAccount.findOne({ business, code: "4102" }).lean(),
  ]);

  // The stray half-reversal: an approved reversal crediting 1200 by 250, with a twin that has its income leg
  const recvReversals = invoiceEntries.filter((e) => e.status === "approved" && e.reversalOf && String(e.accountId) === String(recv._id) && r2(e.credit) === 250);
  const incomeReversals = invoiceEntries.filter((e) => e.status === "approved" && e.reversalOf && String(e.accountId) === String(income._id) && r2(e.debit) === 250);
  if (recvReversals.length !== 2 || incomeReversals.length !== 1) {
    throw new Error(`Safety check failed: expected 2 receivable reversals and 1 income reversal, found ${recvReversals.length} and ${incomeReversals.length}. Already fixed?`);
  }
  const stray = recvReversals[0]; // the earlier one (09:48); 09:49 is paired with the income reversal
  const correction = await FinancialLedgerEntry.findOne({
    business, journalGroupId: groupId, sourceTransactionType: "manual_adjustment", status: "approved", accountId: income._id, debit: 250,
  }).lean();
  if (!correction) throw new Error("Safety check failed: the Ledger Health correction entry wasn't found. Already fixed?");

  const toVoid = [stray, correction];
  const net = async (accountId, excluded = []) => {
    const rows = await FinancialLedgerEntry.find({ business, sourceTransactionId: { $in: [INVOICE_ID, String(groupId)] }, accountId, status: { $in: LIVE }, _id: { $nin: excluded } }).lean();
    return r2(rows.reduce((s, e) => s + (e.debit || 0) - (e.credit || 0), 0));
  };
  const groupDiff = async (excluded = []) => {
    const rows = await FinancialLedgerEntry.find({ business, journalGroupId: groupId, status: { $in: LIVE }, _id: { $nin: excluded } }).lean();
    return r2(rows.reduce((s, e) => s + (e.debit || 0) - (e.credit || 0), 0));
  };
  const ids = toVoid.map((e) => e._id);

  console.log(`\n=== GREAT LANSBA KES 250 double reversal — ${apply ? "APPLYING" : "DRY RUN"} ===`);
  console.log("Will void:");
  for (const e of toVoid) console.log(`  ${e._id} ${e.createdAt.toISOString().slice(0, 19)} ${e.sourceTransactionType} Dr ${e.debit || 0} Cr ${e.credit || 0}`);
  console.log(`1200 Tenant Receivables on this invoice: now ${await net(recv._id)}, after ${await net(recv._id, ids)} (should be 0)`);
  console.log(`4102 Utility Recharge Income on this invoice: now ${await net(income._id)}, after ${await net(income._id, ids)} (should be 0)`);
  const after = await groupDiff(ids);
  console.log(`Journal balance after: ${after} (must be 0)`);
  if (after !== 0) throw new Error("Safety check failed: the journal would not balance after voiding");

  if (apply) {
    await FinancialLedgerEntry.updateMany(
      { _id: { $in: ids }, status: "approved" },
      { $set: { status: "void", "metadata.voidReason": "Duplicate half-reversal and its balancing correction (fixed 21 Dec 2026)" } },
      { _bypassImmutability: true },
    );
    await aggregateChartOfAccountBalances(business, [String(recv._id), String(income._id)]);
    await logAuditEvent({
      company: business, actor: { name: "Milik support", email: "" },
      action: "ledger.repair.void_duplicate_reversal", category: "accounting", severity: "important",
      targetType: "FinancialLedgerEntry", targetId: stray._id, targetName: `Invoice ${INVOICE_ID}`,
      message: "Voided a duplicate KES 250 invoice reversal and the correction that balanced it; Tenant Receivables and Utility Recharge Income restored",
      metadata: { voidedEntryIds: ids.map(String) },
    });
    console.log("Applied. Both entries voided, account balances recomputed, audit logged.");
  }
  await mongoose.disconnect();
}

main().catch(async (err) => { console.error(err.message || err); await mongoose.disconnect(); process.exit(1); });
