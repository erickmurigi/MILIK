// Client payment terms now inherit: contract (if set) -> client (if set) -> company default
// (Billing Settings). Before this, every client and contract stored an explicit 30 (the schema
// default), so changing the company default would have no effect on them. This clears a client's
// or contract's payment terms where they equal the company default — same due dates today, but they
// now follow the default when it changes. Values that differ from the default are kept as overrides.
//
// Contracts are the only terms billing runs used before; client terms were ignored. A contract whose
// client has a non-default term would switch to the client's term once cleared, so those contracts
// are listed and left alone (keep the override) — review them by hand.
//
// Dry run by default: node scripts/migrateClientPaymentTermsInheritance.js
// Apply the change:   node scripts/migrateClientPaymentTermsInheritance.js --apply
// One company only:   node scripts/migrateClientPaymentTermsInheritance.js --apply --business=<companyId>
import "dotenv/config";
import mongoose from "mongoose";

const apply = process.argv.includes("--apply");
const businessArg = (process.argv.find((a) => a.startsWith("--business=")) || "").slice("--business=".length);

await mongoose.connect(process.env.MONGO_URL, { serverSelectionTimeoutMS: 30000 });
const db = mongoose.connection.db;
const settingsCol = db.collection("companysettings");
const clientsCol = db.collection("clients");
const contractsCol = db.collection("clientcontracts");

const isNet = (type) => !type || type === "net";
const businessFilter = businessArg ? { business: new mongoose.Types.ObjectId(businessArg) } : {};
const businesses = await clientsCol.distinct("business", businessFilter);

let clientsCleared = 0;
let contractsCleared = 0;
for (const business of businesses) {
  const settings = await settingsCol.findOne({ company: business }, { projection: { clientBilling: 1 } });
  const defDays = Number(settings?.clientBilling?.defaultPaymentTermsDays ?? 30);
  const defType = settings?.clientBilling?.defaultPaymentTermsType || "net";
  const sameAsDefault = (days, type) => days != null && Number(days) === defDays && (type || "net") === defType;

  const clients = await clientsCol.find({ business }, { projection: { name: 1, terms: 1 } }).toArray();
  const overrideClients = new Map(); // clients that keep their own (non-default) terms
  const clearClientIds = [];
  for (const c of clients) {
    const days = c.terms?.paymentTermsDays;
    if (days == null) continue;
    if (sameAsDefault(days, c.terms?.paymentTermsType)) clearClientIds.push(c._id);
    else overrideClients.set(String(c._id), `${days} (${c.terms?.paymentTermsType || "net"})`);
  }

  const contracts = await contractsCol.find({ business, paymentTermsDays: { $ne: null } }, { projection: { contractNumber: 1, client: 1, paymentTermsDays: 1, paymentTermsType: 1 } }).toArray();
  const clearContractIds = [];
  const review = [];
  for (const k of contracts) {
    if (!sameAsDefault(k.paymentTermsDays, k.paymentTermsType)) continue; // a real override — keep
    const clientOverride = overrideClients.get(String(k.client));
    if (clientOverride && isNet(k.paymentTermsType)) review.push(`${k.contractNumber}: contract ${k.paymentTermsDays} days, client ${clientOverride}`);
    else clearContractIds.push(k._id);
  }

  console.log(`\nCompany ${business} — default ${defDays} (${defType})`);
  console.log(`  clients: ${clearClientIds.length} cleared to default, ${overrideClients.size} keep their own terms`);
  console.log(`  contracts: ${clearContractIds.length} cleared to inherit, ${contracts.length - clearContractIds.length - review.length} keep their own terms`);
  for (const line of review) console.log(`  REVIEW (kept): ${line}`);

  if (apply) {
    if (clearClientIds.length) await clientsCol.updateMany({ _id: { $in: clearClientIds } }, { $set: { "terms.paymentTermsDays": null, "terms.paymentTermsType": "net" } });
    if (clearContractIds.length) await contractsCol.updateMany({ _id: { $in: clearContractIds } }, { $set: { paymentTermsDays: null, paymentTermsType: "net" } });
  }
  clientsCleared += clearClientIds.length;
  contractsCleared += clearContractIds.length;
}

console.log(`\n${apply ? "Applied" : "Dry run"}: ${clientsCleared} client(s), ${contractsCleared} contract(s)${apply ? " cleared" : " would be cleared — rerun with --apply"}`);
await mongoose.disconnect();
