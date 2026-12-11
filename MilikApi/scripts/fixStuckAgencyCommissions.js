// Recognises Property Sales agency commission stuck on 2186 "Agency Commission Payable (Unremitted)".
//
// Until Dec 2026 a staged agency-commission tier was deferred (waiting for the advocate to pay it over
// from trust) whenever the deal had EVER had trust money — even when the money behind it came straight to
// the company, or the trust had already been paid out to the owner. The advocate can't pay those over, so
// they sat on 2186 for good. For each such commission this recognises the part trust can no longer cover
// (Dr 2186 / Cr 4430 Commission Income, no cash moves), newest unpaid tiers first. Anything still in trust
// stays deferred and is paid over as normal.
//
// Usage (preview writes nothing):
//   node scripts/fixStuckAgencyCommissions.js                    every company
//   node scripts/fixStuckAgencyCommissions.js --companyCode=PL-SG one company
//   add --apply to post
import mongoose from "mongoose";
import dotenv from "dotenv";
import Company from "../models/Company.js";
import { recognizeStuckAgencyCommissions } from "../modules/propertySale/services/agencyCommissionOutstanding.js";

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

  let total = 0, count = 0;
  for (const company of companies) {
    const lines = await recognizeStuckAgencyCommissions({ business: company._id, apply: APPLY });
    if (!lines.length) continue;
    console.log(`${company.companyName} (${company.companyCode})`);
    for (const l of lines) {
      console.log(`  ${l.commissionNumber}: deferred ${kes(l.deferredOutstanding)}, still in trust ${kes(l.heldInTrust)} → recognise ${kes(l.recognised)}${l.leftStuck > 0 ? ` (KES ${kes(l.leftStuck)} part-paid tier left — check by hand)` : ""}`);
      total += l.recognised; count += 1;
    }
    console.log("");
  }
  console.log(`${APPLY ? "Recognised" : "Would recognise"}: KES ${kes(total)} across ${count} commission(s).`);
  if (!APPLY && count) console.log("Run again with --apply to post.");
}

main()
  .catch((err) => { console.error(err); process.exitCode = 1; })
  .finally(() => mongoose.disconnect());
