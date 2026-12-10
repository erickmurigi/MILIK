// READ-ONLY diagnostic. Never writes anything.
// Explains an income account's figure for a date range: every posting in the range, split into
// ordinary postings and REVERSALS — and for each reversal, the date of the posting it reverses. A
// month showing negative income is usually reversals dated "today" of postings from earlier months.
//
// Usage:
//   node scripts/diagnoseIncomeByMonth.js --companyCode=GLR --from=2026-12-01 --to=2026-12-09
//   add --accounts=4200,44000 to limit to some account codes (default: every income account)
import mongoose from "mongoose";
import dotenv from "dotenv";
import Company from "../models/Company.js";
import ChartOfAccount from "../models/ChartOfAccount.js";
import FinancialLedgerEntry from "../models/FinancialLedgerEntry.js";

dotenv.config();
const getArg = (name) => {
  const match = process.argv.find((a) => a.startsWith(`--${name}=`));
  return match ? match.slice(name.length + 3).trim() : "";
};
const r2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const f = (n) => r2(n).toLocaleString("en-KE", { minimumFractionDigits: 2 }).padStart(14);
const day = (d) => (d ? new Date(d).toISOString().slice(0, 10) : "-");
const month = (d) => (d ? new Date(d).toISOString().slice(0, 7) : "-");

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
  const from = new Date(`${getArg("from")}T00:00:00`);
  const to = new Date(`${getArg("to")}T23:59:59.999`);
  const codes = getArg("accounts").split(",").map((s) => s.trim()).filter(Boolean);
  const accounts = await ChartOfAccount.find({ business: company._id, type: "income", ...(codes.length ? { code: { $in: codes } } : {}) }).select("_id code name").lean();

  console.log(`${company.companyName} · income postings ${day(from)} → ${day(to)}\n`);
  for (const account of accounts) {
    const entries = await FinancialLedgerEntry.find({ business: company._id, accountId: account._id, status: { $in: ["approved", "reversed"] }, transactionDate: { $gte: from, $lte: to } })
      .select("transactionDate debit credit sourceTransactionType reversalOf metadata notes").sort({ transactionDate: 1 }).lean();
    if (!entries.length) continue;
    const originals = await FinancialLedgerEntry.find({ _id: { $in: entries.map((e) => e.reversalOf).filter(Boolean) } }).select("transactionDate sourceTransactionType").lean();
    const originalById = new Map(originals.map((o) => [String(o._id), o]));
    let ordinary = 0, reversedEarlier = 0, reversedSameRange = 0;
    const earlierByMonth = {};
    const bySource = {};
    for (const e of entries) {
      const net = r2(Number(e.credit || 0) - Number(e.debit || 0));
      if (e.reversalOf) {
        const original = originalById.get(String(e.reversalOf));
        if (original && new Date(original.transactionDate) < from) {
          reversedEarlier += net;
          const key = `${month(original.transactionDate)} · ${original.sourceTransactionType}`;
          earlierByMonth[key] = r2((earlierByMonth[key] || 0) + net);
        } else reversedSameRange += net;
      } else {
        ordinary += net;
        bySource[e.sourceTransactionType] = r2((bySource[e.sourceTransactionType] || 0) + net);
      }
    }
    console.log(`═══ ${account.code} ${account.name}`);
    console.log(`  Ordinary postings in range          ${f(ordinary)}   ${Object.entries(bySource).map(([k, v]) => `${k} ${v}`).join(", ")}`);
    console.log(`  Reversals of postings in range      ${f(reversedSameRange)}`);
    console.log(`  Reversals of EARLIER months' postings ${f(reversedEarlier)}${Math.abs(reversedEarlier) > 0.009 ? "   ⚠ these pull this range down" : ""}`);
    Object.entries(earlierByMonth).forEach(([k, v]) => console.log(`      reverses ${k}: ${f(v)}`));
    console.log(`  = Shown on the Income Statement     ${f(ordinary + reversedSameRange + reversedEarlier)}\n`);
  }
  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error(err?.message || err);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
