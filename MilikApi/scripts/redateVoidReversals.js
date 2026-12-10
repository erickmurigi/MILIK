// Moves EXISTING reversals onto the date of what they reverse — the "void date" rule new reversals
// already follow (ledgerPostingService.resolveVoidDate). Before Dec 2026 every reversal was dated
// the day it was made, so reversing an October statement in December showed negative income in
// December and double income in October once re-processed.
//
// Only what the new rule covers: reversals of processed statements and of tenant invoices / debit
// & credit notes without VAT. Only when BOTH the original month and the month the reversal sits in
// are open accounting periods (closed or locked periods never change). All of one document's
// reversal legs move together, so every month stays balanced. Amounts, accounts and everything
// else stay exactly as posted; each moved entry keeps metadata.voidDateMovedFrom for the audit trail.
//
// Usage (preview writes nothing):
//   node scripts/redateVoidReversals.js --companyCode=GLR
//   node scripts/redateVoidReversals.js --companyCode=GLR --apply
import mongoose from "mongoose";
import dotenv from "dotenv";
import Company from "../models/Company.js";
import FinancialLedgerEntry from "../models/FinancialLedgerEntry.js";
import AccountingPeriod from "../models/AccountingPeriod.js";
import TenantInvoice from "../models/TenantInvoice.js";

dotenv.config();
const APPLY = process.argv.includes("--apply");
const getArg = (name) => {
  const match = process.argv.find((a) => a.startsWith(`--${name}=`));
  return match ? match.slice(name.length + 3).trim() : "";
};
const SOURCES = ["processed_statement", "invoice", "invoice_note"];
const r2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const day = (d) => (d ? new Date(d).toISOString().slice(0, 10) : "-");
const monthKey = (d) => `${new Date(d).getFullYear()}-${new Date(d).getMonth()}`;
const monthStart = (d) => new Date(new Date(d).getFullYear(), new Date(d).getMonth(), 1, 0, 0, 0, 0);
const monthEnd = (d) => new Date(new Date(d).getFullYear(), new Date(d).getMonth() + 1, 0, 23, 59, 59, 999);

async function main() {
  await mongoose.connect(process.env.MONGO_URL || process.env.MONGODB_URL);
  const code = getArg("companyCode");
  const company = code ? await Company.findOne({ companyCode: code.toUpperCase() }).select("_id companyName").lean() : null;
  if (!company) {
    const list = await Company.find({}).select("companyName companyCode").sort({ companyName: 1 }).lean();
    console.log("Pass --companyCode=<code>. Companies:");
    list.forEach((c) => console.log(`  ${String(c.companyCode || "-").padEnd(10)} ${c.companyName}`));
    return mongoose.disconnect();
  }
  const business = company._id;
  const blockedPeriods = await AccountingPeriod.find({ business, status: { $in: ["closed", "locked"] } }).select("startDate endDate name status").lean();
  const blockedOn = (date) => blockedPeriods.find((p) => new Date(date) >= new Date(p.startDate) && new Date(date) <= new Date(p.endDate));

  const reversals = await FinancialLedgerEntry.find({ business, sourceTransactionType: { $in: SOURCES }, reversalOf: { $ne: null } })
    .select("_id reversalOf sourceTransactionType sourceTransactionId transactionDate debit credit accountId metadata").lean();
  const originals = new Map(
    (await FinancialLedgerEntry.find({ _id: { $in: reversals.map((r) => r.reversalOf) } }).select("_id transactionDate").lean())
      .map((o) => [String(o._id), o])
  );
  const taxedInvoices = new Set(
    (await TenantInvoice.find({ business, _id: { $in: reversals.filter((r) => r.sourceTransactionType === "invoice").map((r) => r.sourceTransactionId).filter((id) => mongoose.Types.ObjectId.isValid(id)) }, "taxSnapshot.taxAmount": { $gt: 0 } }).select("_id").lean())
      .map((i) => String(i._id))
  );

  // one decision per document: every reversal leg of it moves, or none does
  const byDoc = new Map();
  for (const r of reversals) {
    const key = `${r.sourceTransactionType}|${r.sourceTransactionId}`;
    if (!byDoc.has(key)) byDoc.set(key, []);
    byDoc.get(key).push(r);
  }

  console.log(`${APPLY ? "APPLYING" : "PREVIEW (nothing is written)"} — ${company.companyName}\n`);
  let moved = 0, legsMoved = 0, blocked = 0, alreadyRight = 0;
  for (const [key, legs] of byDoc) {
    const [source, docId] = key.split("|");
    const target = legs.map((l) => originals.get(String(l.reversalOf))?.transactionDate).filter(Boolean)
      .reduce((min, d) => (!min || new Date(d) < min ? new Date(d) : min), null);
    if (!target) continue;
    const toMove = legs.filter((l) => monthKey(l.transactionDate) !== monthKey(target));
    if (!toMove.length) { alreadyRight += 1; continue; }
    const reasons = [];
    if (source === "invoice" && taxedInvoices.has(docId)) reasons.push("invoice carried VAT");
    const targetBlock = blockedOn(target);
    if (targetBlock) reasons.push(`${targetBlock.status} period ${targetBlock.name || day(targetBlock.startDate)}`);
    for (const l of toMove) {
      const b = blockedOn(l.transactionDate);
      if (b) { reasons.push(`reversal sits in ${b.status} period ${b.name || day(b.startDate)}`); break; }
    }
    const effect = r2(toMove.reduce((s, l) => s + Number(l.credit || 0) - Number(l.debit || 0), 0));
    const label = `${source.padEnd(19)} ${docId}  ${toMove.length} leg(s)  ${day(toMove[0].transactionDate)} → ${day(target)}`;
    if (reasons.length) {
      blocked += 1;
      console.log(`  SKIP ${label}  (${[...new Set(reasons)].join("; ")})`);
      continue;
    }
    console.log(`  MOVE ${label}${Math.abs(effect) > 0.009 ? `  (net ${effect})` : ""}`);
    moved += 1;
    legsMoved += toMove.length;
    if (!APPLY) continue;
    await FinancialLedgerEntry.collection.bulkWrite(toMove.map((l) => ({
      updateOne: {
        filter: { _id: l._id },
        update: { $set: {
          transactionDate: target,
          statementPeriodStart: monthStart(target),
          statementPeriodEnd: monthEnd(target),
          "metadata.voidDateMovedFrom": l.transactionDate,
          "metadata.voidDateMovedAt": new Date(),
        } },
      },
    })), { ordered: true });
  }

  console.log(`\n${APPLY ? "Moved" : "Would move"} ${moved} document(s) (${legsMoved} ledger legs). Skipped ${blocked}. Already on the right month: ${alreadyRight}.`);
  if (!APPLY && moved) console.log("Run again with --apply to move them.");
  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error(err?.message || err);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
