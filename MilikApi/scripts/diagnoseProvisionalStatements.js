// READ-ONLY diagnostic. Never writes anything.
// Before "provisional" becomes a preview that can never be processed: how many provisional
// statements were already approved or processed (posted to Landlord Payable, froze Bal B/F)?
// Those stay exactly as they are — this only counts them.
//
// Usage:
//   node scripts/diagnoseProvisionalStatements.js                 (every company, summary)
//   node scripts/diagnoseProvisionalStatements.js --companyCode=GLR   (one company, each statement listed)
import mongoose from "mongoose";
import dotenv from "dotenv";
import Company from "../models/Company.js";
import LandlordStatement from "../models/LandlordStatement.js";
import ProcessedStatement from "../models/ProcessedStatement.js";

dotenv.config();
const getArg = (name) => {
  const match = process.argv.find((a) => a.startsWith(`--${name}=`));
  return match ? match.slice(name.length + 3).trim() : "";
};
const day = (d) => (d ? new Date(d).toISOString().slice(0, 10) : "-");
const typeOf = (s) => String(s?.metadata?.statementType || s?.metadata?.workspace?.statementType || "provisional").toLowerCase();

async function main() {
  await mongoose.connect(process.env.MONGO_URL || process.env.MONGODB_URL);
  const code = getArg("companyCode");
  const only = code ? await Company.findOne({ companyCode: code.toUpperCase() }).select("_id").lean() : null;
  if (code && !only) throw new Error(`No company with code ${code}`);
  const companies = await Company.find(only ? { _id: only._id } : {}).select("_id companyName companyCode").sort({ companyName: 1 }).lean();

  console.log("[provisional statements · read-only]\n");
  console.log(`${"Company".padEnd(34)} ${"approved/sent".padStart(14)} ${"of which prov.".padStart(15)} ${"processed".padStart(10)} ${"of which prov.".padStart(15)}`);
  for (const company of companies) {
    const [approved, processed] = await Promise.all([
      LandlordStatement.find({ business: company._id, status: { $in: ["approved", "sent"] } })
        .select("_id statementNumber periodStart periodEnd status metadata.statementType metadata.workspace.statementType").lean(),
      ProcessedStatement.find({ business: company._id, status: { $nin: ["reversed", "cancelled", "void"] } })
        .select("_id periodStart periodEnd statementType status sourceStatement property").lean(),
    ]);
    if (!approved.length && !processed.length) continue;
    const provApproved = approved.filter((s) => typeOf(s) === "provisional");
    const provProcessed = processed.filter((p) => String(p.statementType || "").toLowerCase() === "provisional");
    console.log(`${`${company.companyCode || "-"} ${company.companyName}`.slice(0, 34).padEnd(34)} ${String(approved.length).padStart(14)} ${String(provApproved.length).padStart(15)} ${String(processed.length).padStart(10)} ${String(provProcessed.length).padStart(15)}`);
    if (only) {
      provApproved.forEach((s) => console.log(`   approved  ${s.statementNumber || s._id}  ${day(s.periodStart)} → ${day(s.periodEnd)}  ${s.status}`));
      provProcessed.forEach((p) => console.log(`   processed ${p._id}  ${day(p.periodStart)} → ${day(p.periodEnd)}  ${p.status}`));
    }
  }
  console.log("\nNothing was changed. Statements already processed keep working exactly as they are.");
  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error(err.message);
  await mongoose.disconnect();
  process.exit(1);
});
