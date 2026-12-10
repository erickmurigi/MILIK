// Lease fees raised before the Dec 2026 fixes can sit in the books the wrong way:
//   1. posted to a fallback income account (e.g. 4101 Service Charge Income) instead of the company's
//      Lease / Agreement Fee Income account, and/or
//   2. tagged as landlord money (old debit notes saved "include in landlord statement: yes"), so the
//      company's Income Statement leaves them out.
// This finds every lease fee (Lease Fee page, Add Tenant, Debit Notes — invoices and debit notes) and,
// with --apply, makes each one company income in the lease fee income account:
//   - the lease fee's own flags: not landlord money (the company's lease-fee rule decides, as for new ones)
//   - its ledger entries' owner key recomputed (the report key the owner-key backfill also writes)
//   - posted ledger entries are never edited: a reclassification pair is POSTED on the lease fee's own
//     date — Dr the account it went to / Cr the lease fee income account — linked to the lease fee, so
//     reversing the lease fee later reverses the reclass too. Only the lease fee part of an old note is
//     reclassed; any utility/rent line on the same note is left alone.
// Nothing is posted into a closed or locked accounting period — those are listed so you can reopen
// the period (or open a posting window) and run again. Amounts, receipts and balances owed never change.
//
// Usage (preview writes nothing):
//   node scripts/repairLeaseFeeIncome.js --companyCode=GLR
//   node scripts/repairLeaseFeeIncome.js --companyCode=GLR --apply
//   (or --company=<companyId>)
//   add --to-account=<code> to use an income account other than the one in Accounting Defaults
import mongoose from "mongoose";
import dotenv from "dotenv";
import FinancialLedgerEntry from "../models/FinancialLedgerEntry.js";
import ChartOfAccount from "../models/ChartOfAccount.js";
import CompanySettings from "../models/CompanySettings.js";
import AccountingPeriod from "../models/AccountingPeriod.js";
import TenantInvoice from "../models/TenantInvoice.js";
import TenantInvoiceNote from "../models/TenantInvoiceNote.js";
import Company from "../models/Company.js";
import { ledgerOwnerKey, LEASE_FEE_KEYS } from "../services/ledgerOwnerKey.js";
import { aggregateChartOfAccountBalances } from "../services/chartAccountAggregationService.js";
import { postEntries } from "../services/ledgerPostingService.js";

const RECLASS_KIND = "lease_fee_reclass";

dotenv.config();

const APPLY = process.argv.includes("--apply");
const getArg = (name) => {
  const match = process.argv.find((a) => a.startsWith(`--${name}=`));
  return match ? match.slice(name.length + 3).trim() : "";
};
const kes = (n) => `KES ${Number(n || 0).toLocaleString("en-KE", { minimumFractionDigits: 2 })}`;
const day = (d) => (d ? new Date(d).toISOString().slice(0, 10) : "-");

async function main() {
  await mongoose.connect(process.env.MONGO_URL || process.env.MONGODB_URL);
  const code = getArg("companyCode");
  let companyId = getArg("company");
  if (code) {
    const byCode = await Company.findOne({ companyCode: new RegExp(`^${code.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i") }).select("_id").lean();
    if (!byCode) throw new Error(`No company with code ${code}`);
    companyId = String(byCode._id);
  }
  if (!companyId || !mongoose.Types.ObjectId.isValid(companyId)) {
    const list = await Company.find({}).select("companyName companyCode").sort({ companyName: 1 }).lean();
    console.log("Pass --companyCode=<code>. Companies:");
    list.forEach((c) => console.log(`  ${String(c.companyCode || "-").padEnd(10)} ${c.companyName}`));
    await mongoose.disconnect();
    return;
  }
  const business = new mongoose.Types.ObjectId(companyId);

  const company = await Company.findById(business).select("companyName").lean();
  const settings = await CompanySettings.findOne({ company: business }).select("incomeRules accountingDefaults").lean();
  const beneficiary = settings?.incomeRules?.leaseFeeBeneficiary || "manager";

  const toCode = getArg("to-account");
  const target = toCode
    ? await ChartOfAccount.findOne({ business, code: toCode }).lean()
    : settings?.accountingDefaults?.leaseAgreementFeeIncomeAccount
    ? await ChartOfAccount.findOne({ _id: settings.accountingDefaults.leaseAgreementFeeIncomeAccount, business }).lean()
    : null;
  if (target && String(target.type || "").toLowerCase() !== "income") throw new Error(`${target.code} ${target.name} is not an income account.`);

  console.log(`${APPLY ? "APPLYING" : "PREVIEW (nothing is written)"} — ${company?.companyName || companyId}`);
  console.log(`Lease fees belong to: ${beneficiary === "landlord" ? "THE LANDLORD (Settings → Income Rules)" : "the company"}`);
  console.log(`Lease fee income account: ${target ? `${target.code} ${target.name}` : "NOT SET — set Lease / Agreement Fee Income Account in Accounting Defaults, or pass --to-account=<code>"}\n`);
  if (beneficiary === "landlord") {
    console.log("NOTE: while Income Rules give lease fees to the landlord, no report will show them as company income.");
    console.log("      Change that setting first if they are the company's. Flags and accounts are still repaired.\n");
  }

  const leaseKeyMatch = { "metadata.billItemKey": { $in: LEASE_FEE_KEYS } };
  const [notes, invoices] = await Promise.all([
    TenantInvoiceNote.find({ business, noteType: "DEBIT_NOTE", status: { $ne: "reversed" }, ...leaseKeyMatch }).lean(),
    TenantInvoice.find({
      business, category: "OTHER_CHARGE", status: { $nin: ["cancelled", "reversed"] },
      $or: [leaseKeyMatch, { "metadata.sourceTransactionType": "lease_agreement_fee" }],
    }).lean(),
  ]);
  const docs = [
    ...notes.map((d) => ({ kind: "note", model: TenantInvoiceNote, doc: d, number: d.noteNumber, date: d.noteDate, source: "invoice_note" })),
    ...invoices.map((d) => ({ kind: "invoice", model: TenantInvoice, doc: d, number: d.invoiceNumber, date: d.invoiceDate, source: "invoice" })),
  ].sort((a, b) => new Date(a.date) - new Date(b.date));

  const entries = await FinancialLedgerEntry.find({
    business,
    sourceTransactionType: { $in: ["invoice", "invoice_note"] },
    sourceTransactionId: { $in: docs.map((d) => String(d.doc._id)) },
    status: "approved",
    reversalOf: null,
  }).lean();
  const accounts = new Map(
    (await ChartOfAccount.find({ _id: { $in: [...new Set(entries.map((e) => String(e.accountId)))] } }).select("code name type").lean())
      .map((a) => [String(a._id), a])
  );
  const periods = await AccountingPeriod.find({ business, status: { $in: ["closed", "locked"] } }).select("startDate endDate status name").lean();
  const closedPeriodOf = (date) => periods.find((p) => new Date(date) >= new Date(p.startDate) && new Date(date) <= new Date(p.endDate));

  const totals = { count: 0, amount: 0, flagFix: 0, keyFix: 0, moved: 0, movedAmount: 0, blocked: 0 };
  const touchedAccounts = new Set();

  for (const item of docs) {
    const legs = entries.filter((e) => String(e.sourceTransactionId) === String(item.doc._id));
    // the lease fee's income leg(s): income account, OTHER_CHARGE ledger category ("ADJUSTMENT")
    const reclassedIds = new Set(legs.filter((e) => e.metadata?.postingKind === RECLASS_KIND).map((e) => String(e.metadata?.reclassOf || "")));
    const incomeLegs = legs.filter((e) =>
      e.metadata?.postingKind !== RECLASS_KIND &&
      e.direction === "credit" &&
      String(accounts.get(String(e.accountId))?.type || "").toLowerCase() === "income" &&
      e.category === "ADJUSTMENT");
    const flagWrong = item.doc.metadata?.includeInLandlordStatement !== false;
    const keyChanges = legs.filter((e) => ledgerOwnerKey(e) !== e.ownerKey);
    const wrongAccountLegs = target ? incomeLegs.filter((e) => String(e.accountId) !== String(target._id) && !reclassedIds.has(String(e._id))) : [];
    const closed = closedPeriodOf(item.date);

    const amount = Number(item.doc.amount || 0);
    const accountLabel = incomeLegs.map((e) => { const a = accounts.get(String(e.accountId)); return a ? `${a.code} ${a.name}` : "?"; }).join(", ") || "no income entry";
    const problems = [
      flagWrong ? "tagged as landlord money" : null,
      keyChanges.length ? `owner key on ${keyChanges.length} entr${keyChanges.length === 1 ? "y" : "ies"}` : null,
      wrongAccountLegs.length ? `posted to ${accountLabel}` : null,
    ].filter(Boolean);
    totals.count += 1;
    totals.amount += amount;
    if (!problems.length) continue;

    console.log(`  ${item.number.padEnd(10)} ${day(item.date)}  ${kes(amount).padStart(16)}  — ${problems.join("; ")}${closed && wrongAccountLegs.length ? `  [${closed.status} period ${closed.name || day(closed.startDate)}: account NOT moved]` : ""}`);
    if (flagWrong) totals.flagFix += 1;
    if (keyChanges.length) totals.keyFix += 1;
    if (wrongAccountLegs.length && closed) totals.blocked += 1;
    if (wrongAccountLegs.length && !closed) { totals.moved += 1; totals.movedAmount += wrongAccountLegs.reduce((s, e) => s + Number(e.amount || e.credit || 0), 0); }
    if (!APPLY) continue;

    await item.model.updateOne({ _id: item.doc._id }, { $set: { "metadata.includeInLandlordStatement": false, "metadata.includeInCategoryTotals": false } });
    // owner key = the report grouping key; written straight to the collection, as the backfill does
    if (keyChanges.length) {
      await FinancialLedgerEntry.collection.bulkWrite(
        keyChanges.map((e) => ({ updateOne: { filter: { _id: e._id }, update: { $set: { ownerKey: ledgerOwnerKey(e) } } } })),
        { ordered: false }
      );
    }
    if (!closed && wrongAccountLegs.length) {
      const newIds = [];
      for (const leg of wrongAccountLegs) {
        const journalGroupId = new mongoose.Types.ObjectId();
        const common = {
          business,
          property: leg.property || null,
          landlord: leg.landlord || null,
          tenant: leg.tenant || null,
          unit: leg.unit || null,
          sourceTransactionType: item.source,
          sourceTransactionId: String(item.doc._id),
          transactionDate: leg.transactionDate,
          statementPeriodStart: leg.statementPeriodStart || leg.transactionDate,
          statementPeriodEnd: leg.statementPeriodEnd || leg.transactionDate,
          category: "ADJUSTMENT",
          amount: Number(leg.amount || leg.credit || 0),
          journalGroupId,
          createdBy: leg.createdBy || null,
          notes: `Lease fee reclass — ${item.number}`,
          metadata: { ...(leg.metadata || {}), includeInLandlordStatement: false, includeInCategoryTotals: false, postingKind: RECLASS_KIND, reclassOf: String(leg._id) },
        };
        const posted = await postEntries([
          { ...common, accountId: leg.accountId, direction: "debit" },
          { ...common, accountId: target._id, direction: "credit" },
        ]);
        (posted || []).forEach((e) => newIds.push(e._id));
        touchedAccounts.add(String(leg.accountId));
        touchedAccounts.add(String(target._id));
      }
      // linked to the lease fee: reversing it later reverses the reclass too; its account follows
      const update = { $push: { ledgerEntries: { $each: newIds } }, $set: { chartAccount: target._id } };
      if (item.kind === "note" && Array.isArray(item.doc.lines) && item.doc.lines.length) {
        update.$set.lines = item.doc.lines.map((l) => (String(l.category).toUpperCase() === "OTHER_CHARGE" ? { ...l, chartAccount: target._id } : l));
      }
      await item.model.updateOne({ _id: item.doc._id }, update);
    }
  }

  if (APPLY && touchedAccounts.size) await aggregateChartOfAccountBalances(business, [...touchedAccounts]);

  console.log(`\nLease fees found: ${totals.count} (${kes(totals.amount)})`);
  console.log(`  ${APPLY ? "Fixed" : "To fix"} — landlord tag: ${totals.flagFix}, owner keys: ${totals.keyFix}, moved to ${target ? target.code : "(no target account)"}: ${totals.moved} (${kes(totals.movedAmount)})`);
  if (totals.blocked) console.log(`  ${totals.blocked} sit in a closed/locked period and were NOT moved — reopen the period and run again, or post a reclass journal.`);
  if (!APPLY) console.log("\nRun again with --apply to make these changes.");
  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error(err?.message || err);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
