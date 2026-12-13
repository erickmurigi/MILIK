// Repairs payment vouchers posted unbalanced by the multi-line voucher bug (fixed 11 Dec 2026).
//
// A voucher whose lines went to more than one expense (or payable) account posted the voucher TOTAL on
// every expense/payable line instead of each line's own share — e.g. lines of 22,000 on Repairs and
// 8,000 on Fuel posted 30,000 to each — so the trial balance and profit were off. This sets each line
// back to its share, worked out from the voucher's own lines. Reversed vouchers already cancel out and
// are only listed. Amounts on everything else are untouched; each fixed entry keeps
// metadata.repairedFromAmount.
//
// Usage (preview writes nothing):
//   node scripts/repairUnbalancedVoucherAccruals.js                    every company
//   node scripts/repairUnbalancedVoucherAccruals.js --companyCode=GLR  one company
//   add --apply to fix
import mongoose from "mongoose";
import dotenv from "dotenv";
import Company from "../models/Company.js";
import { repairUnbalancedVoucherAccruals } from "../services/voucherAccrualRepair.js";

dotenv.config();
const APPLY = process.argv.includes("--apply");
const getArg = (name) => {
  const match = process.argv.find((a) => a.startsWith(`--${name}=`));
  return match ? match.slice(name.length + 3).trim() : "";
};
const kes = (n) => Number(n || 0).toLocaleString("en-KE", { minimumFractionDigits: 2 });

async function main() {
  await mongoose.connect(process.env.MONGO_URL || process.env.MONGODB_URL);
  const code = getArg("companyCode");
  const companies = code
    ? await Company.find({ companyCode: code.toUpperCase() }).select("_id companyName companyCode").lean()
    : await Company.find({}).select("_id companyName companyCode").lean();
  if (code && !companies.length) throw new Error(`No company with code ${code}`);
  console.log(`${APPLY ? "APPLYING" : "PREVIEW (nothing is written)"}\n`);

  let count = 0;
  for (const company of companies) {
    const lines = await repairUnbalancedVoucherAccruals({ business: company._id, apply: APPLY });
    if (!lines.length) continue;
    console.log(`${company.companyName} (${company.companyCode})`);
    for (const l of lines) console.log(`  ${l.voucherNo}: debits ${kes(l.debits)} vs credits ${kes(l.credits)} → ${l.action}`);
    console.log("");
    count += lines.length;
  }
  console.log(count ? `${count} voucher(s) listed.${APPLY ? "" : " Run again with --apply to fix."}` : "No unbalanced vouchers found.");
}

main()
  .catch((err) => { console.error(err); process.exitCode = 1; })
  .finally(() => mongoose.disconnect());
