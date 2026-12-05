// Finds landlord money that older statements got wrong, company by company.
//
// Check only (changes nothing): node scripts/closeDoubleCountedLandlordBalances.js
// Fix what is safe to fix:      node scripts/closeDoubleCountedLandlordBalances.js --apply
import "dotenv/config";
import mongoose from "mongoose";
import Company from "../models/Company.js";
import ProcessedStatement from "../models/ProcessedStatement.js";
import Property from "../models/Property.js";
import TenantInvoice from "../models/TenantInvoice.js";
import User from "../models/User.js";
import { closeDoubleCountedBalances, findMissedLandlordMoney } from "../services/landlordPayableService.js";
import { moveLandlordVat } from "../services/landlordVatService.js";

const apply = process.argv.includes("--apply");
await mongoose.connect(process.env.MONGO_URL, { serverSelectionTimeoutMS: 30000, autoIndex: false, autoCreate: false });

const money = (n) => `Ksh ${Math.abs(Number(n)).toLocaleString()}`;
let affected = 0;
for (const business of await TenantInvoice.distinct("business")) {
  const user = await User.findOne({ company: business }).select("_id").lean();
  const missed = await findMissedLandlordMoney(business);
  const { closed, check } = await closeDoubleCountedBalances({ business, apply });
  const vat = await moveLandlordVat({ business, userId: user?._id, apply: apply && Boolean(user) });
  if (!closed.length && !check.length && !vat.amount && !missed.length) continue;
  affected += 1;

  const [company, properties, processed] = await Promise.all([
    Company.findById(business).select("companyName").lean(),
    Property.find({ business }).select("propertyName").lean(),
    ProcessedStatement.countDocuments({ business, status: { $ne: "reversed" } }),
  ]);
  const name = new Map(properties.map((p) => [String(p._id), p.propertyName]));
  console.log(`\n${company?.companyName || business} (${properties.length} properties, ${processed} processed statements)`);
  closed.forEach((r) => console.log(`  ${apply ? "Closed" : "Could be paid twice"}: ${name.get(String(r.property))}, ${money(r.amount)} on ${r.from}, also part of ${r.to}`));
  check.forEach((r) => console.log(`  MAY HAVE BEEN PAID TWICE: ${name.get(String(r.property))}, ${money(r.amount)} on ${r.from}, also part of ${r.to}${r.nextUnpaid > 0 ? ` (${money(r.nextUnpaid)} still unpaid there: pay that much less)` : ""}`));
  for (const r of missed) {
    const say = (amount, how) => amount && console.log(`  ${amount > 0 ? "LANDLORD IS OWED" : "LANDLORD WAS OVERPAID"}: ${r.property}, about ${money(amount)} ${how}`);
    const list = (when) => r.receipts.filter((x) => x.when === when).forEach((x) =>
      console.log(`      ${x.number || "No number"}, ${x.tenant || "tenant"}, paid ${new Date(x.date).toLocaleDateString("en-GB")}: landlord's share ${x.amount < 0 ? "-" : ""}${money(x.amount)} (${x.reason})`));
    say(r.automatic, "(the next statement puts this right)");
    list("automatic");
    say(r.older, "(from older months: check and settle by hand)");
    list("older");
  }
  if (vat.alreadyPaid) console.log(`  CHECK: ${money(vat.amount)} VAT on landlords' rent; ${money(vat.alreadyPaid)} of it was already paid to KRA. Not changed.`);
  else if (vat.amount) console.log(`  ${apply && user ? "Moved" : "Books only"}: ${money(vat.amount)} VAT on landlords' rent shown as the company's debt to KRA`);
  (vat.failed || []).forEach((line) => console.log(`  FAILED: ${line}`));
}
console.log(affected ? `\n${affected} compan${affected === 1 ? "y" : "ies"} affected.` : "\nNo company is affected.");
if (!apply) console.log("This was a check only. Nothing was changed.");
await mongoose.disconnect();
