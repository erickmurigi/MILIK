// Separates Property Sales money from the other modules' accounts it used to share a code with.
//
// Until Dec 2026 three Property Sales roles used codes other modules' standard charts also create:
//   2150 Buyer Deposit Held               ↔ PMS "Landlord Funds Held"
//   2160 Other Customer Charges Held      ↔ Car Wash "Staff Commissions Payable"
//   2165 Buyer Advance / Unapplied Receipts ↔ Clients "Deferred Revenue — Client Contracts"
// They now use 2151 / 2163 / 2166. For each company this script:
//   - account used ONLY by Property Sales  → gets the new code (history stays attached, nothing re-posts)
//   - account shared with another module    → the Property Sales entries (and their reversals) move to the
//                                             Property Sales account, so a later void still reverses cleanly
//   - both accounts' balances are re-totalled; an override saved under the old code is copied to the new
// Amounts, dates, documents and every other module's entries are untouched. Each moved entry keeps
// metadata.accountMovedFrom. An account with Property Sales entries inside a closed/locked accounting
// period is listed and skipped unless --include-closed is passed (moving changes no totals, only which
// account a closed month's line sits on).
//
// Usage (preview writes nothing):
//   node scripts/fixPropertySaleAccountCodes.js                       every company
//   node scripts/fixPropertySaleAccountCodes.js --companyCode=ABR     one company
//   add --apply to make the changes, --include-closed to also move entries in closed periods
import mongoose from "mongoose";
import dotenv from "dotenv";
import Company from "../models/Company.js";
import ChartOfAccount from "../models/ChartOfAccount.js";
import FinancialLedgerEntry from "../models/FinancialLedgerEntry.js";
import AccountingPeriod from "../models/AccountingPeriod.js";
import SaleSettings from "../modules/propertySale/models/SaleSettings.js";
import { resolvePSAccount, PS_LEGACY_CODES } from "../modules/propertySale/services/propertySaleAccountingService.js";
import { aggregateChartOfAccountBalances } from "../services/chartAccountAggregationService.js";

dotenv.config();
const APPLY = process.argv.includes("--apply");
const INCLUDE_CLOSED = process.argv.includes("--include-closed");
const getArg = (name) => {
  const match = process.argv.find((a) => a.startsWith(`--${name}=`));
  return match ? match.slice(name.length + 3).trim() : "";
};
const PS = /^property_sale/;
// the other module's standard name for the old code, restored when a shared account still carries ours
const OTHER_MODULE_NAME = { "2150": "Landlord Funds Held", "2160": "Car Wash Staff Commissions Payable", "2165": "Deferred Revenue — Client Contracts" };
const PS_NAME = { "2150": "Buyer Deposit Held", "2160": "Other Customer Charges Held", "2165": "Buyer Advance / Unapplied Receipts" };
const r2 = (n) => Math.round(Number(n || 0) * 100) / 100;

async function main() {
  await mongoose.connect(process.env.MONGO_URL || process.env.MONGODB_URL);
  const code = getArg("companyCode");
  const companies = code
    ? await Company.find({ companyCode: code.toUpperCase() }).select("_id companyName companyCode").lean()
    : await Company.find({}).select("_id companyName companyCode").lean();
  if (code && !companies.length) throw new Error(`No company with code ${code}`);
  console.log(`${APPLY ? "APPLYING" : "PREVIEW (nothing is written)"}\n`);

  let recoded = 0, moved = 0, skipped = 0;
  for (const company of companies) {
    const business = company._id;
    const lines = [];
    const touched = new Set();
    const periods = await AccountingPeriod.find({ business, status: { $in: ["closed", "locked"] } }).select("startDate endDate").lean();
    const inClosed = (d) => periods.some((p) => new Date(d) >= new Date(p.startDate) && new Date(d) <= new Date(p.endDate));

    for (const [newCode, oldCode] of Object.entries(PS_LEGACY_CODES)) {
      const legacy = await ChartOfAccount.findOne({ business, code: oldCode }).select("_id name").lean();
      if (!legacy) continue;
      const psEntries = await FinancialLedgerEntry.find({ business, accountId: legacy._id, sourceTransactionType: PS })
        .select("_id transactionDate debit credit").lean();
      if (!psEntries.length) continue;
      const otherCount = await FinancialLedgerEntry.countDocuments({ business, accountId: legacy._id, sourceTransactionType: { $not: PS } });
      const net = r2(psEntries.reduce((s, e) => s + Number(e.credit || 0) - Number(e.debit || 0), 0));
      const existingNew = await ChartOfAccount.findOne({ business, code: newCode }).select("_id").lean();
      const closedCount = psEntries.filter((e) => inClosed(e.transactionDate)).length;

      if (!otherCount && !existingNew) {
        // it holds only Property Sales money, so it also takes the Property Sales name if it carries another module's
        const rename = legacy.name !== PS_NAME[oldCode] ? PS_NAME[oldCode] : null;
        lines.push(`  RECODE ${oldCode} "${legacy.name}" → ${newCode}${rename ? ` "${rename}"` : ""}  (only Property Sales uses it: ${psEntries.length} entries, balance ${net})`);
        recoded += 1;
        if (APPLY) await ChartOfAccount.updateOne({ _id: legacy._id }, { $set: { code: newCode, moduleScopes: ["propertySale"], ...(rename ? { name: rename } : {}) } });
        continue;
      }
      if (closedCount && !INCLUDE_CLOSED) {
        lines.push(`  SKIP   ${oldCode} "${legacy.name}" — ${closedCount} of its ${psEntries.length} Property Sales entries are in closed/locked periods (re-run with --include-closed)`);
        skipped += 1;
        continue;
      }
      lines.push(`  MOVE   ${psEntries.length} Property Sales entries (balance ${net}) off ${oldCode} "${legacy.name}" (shared: ${otherCount} other entries stay) → ${newCode}`);
      moved += 1;
      if (!APPLY) continue;
      const target = await resolvePSAccount(business, newCode);
      await FinancialLedgerEntry.collection.bulkWrite(psEntries.map((e) => ({
        updateOne: { filter: { _id: e._id }, update: { $set: { accountId: target._id, "metadata.accountMovedFrom": String(legacy._id), "metadata.accountMovedAt": new Date() } } },
      })), { ordered: false });
      if (legacy.name === PS_NAME[oldCode]) await ChartOfAccount.updateOne({ _id: legacy._id }, { $set: { name: OTHER_MODULE_NAME[oldCode] } });
      touched.add(String(legacy._id));
      touched.add(String(target._id));
    }

    // an override saved under the old code now also answers to the new one
    const settings = await SaleSettings.findOne({ business }).select("accountingDefaults").lean();
    const defaults = settings?.accountingDefaults || {};
    for (const [newCode, oldCode] of Object.entries(PS_LEGACY_CODES)) {
      const oldVal = defaults instanceof Map ? defaults.get(oldCode) : defaults[oldCode];
      const newVal = defaults instanceof Map ? defaults.get(newCode) : defaults[newCode];
      if (oldVal && !newVal) {
        lines.push(`  COPY   accounting-default override ${oldCode} → ${newCode}`);
        if (APPLY) await SaleSettings.updateOne({ business }, { $set: { [`accountingDefaults.${newCode}`]: oldVal } });
      }
    }

    if (APPLY && touched.size) await aggregateChartOfAccountBalances(business, [...touched]);
    if (lines.length) console.log(`${company.companyName} (${company.companyCode || company._id})\n${lines.join("\n")}\n`);
  }
  console.log(`${APPLY ? "Done" : "Would do"}: ${recoded} recoded, ${moved} moved, ${skipped} skipped.`);
  if (!APPLY && (recoded || moved)) console.log("Run again with --apply to make these changes.");
  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error(err?.message || err);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
