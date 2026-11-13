// READ-ONLY (except a final explicit, logged Tenant.updateOne test at the very end, which only
// writes the exact value this script itself just computed and prints its matched/modified counts).
// Isolates exactly where recomputeTenantFinancialState's balance write is going wrong: computes
// the snapshot bundle, replicates summarizeTenantSnapshotState's formula by hand, and compares
// against the persisted Tenant.balance.
//
// Usage:
//   node scripts/diagnoseSnapshotVsBalance.js --tenantId=X --businessId=Y
import mongoose from "mongoose";
import dotenv from "dotenv";
import { computeTenantInvoiceSnapshots } from "../controllers/propertyController/tenantInvoices.js";
import Tenant from "../models/Tenant.js";

dotenv.config();
const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;

const getArg = (name, fallback = "") => {
  const prefix = `--${name}=`;
  const match = process.argv.find((arg) => arg.startsWith(prefix));
  return match ? match.slice(prefix.length) : fallback;
};

async function main() {
  const mongoUrl = process.env.MONGO_URL || process.env.MONGODB_URL;
  if (!mongoUrl) throw new Error("MONGO_URL is required.");
  await mongoose.connect(mongoUrl);

  const tenantId = getArg("tenantId");
  let businessId = getArg("businessId");
  if (!tenantId) throw new Error("Pass --tenantId=X");
  if (!businessId) {
    const t = await Tenant.findById(tenantId).select("business").lean();
    businessId = String(t.business);
  }

  const before = await Tenant.findById(tenantId).select("balance business").lean();
  console.log(`Tenant.balance BEFORE: ${before.balance} | Tenant.business: ${before.business} | passed businessId: ${businessId}`);

  const snapshotBundle = await computeTenantInvoiceSnapshots({ businessId, tenantId });
  const { invoiceSnapshots = [], receiptAllocations = [] } = snapshotBundle;

  console.log(`\ninvoiceSnapshots (${invoiceSnapshots.length}):`);
  let outstandingSum = 0;
  for (const s of invoiceSnapshots) {
    console.log(`  _id=${s._id} invoiceNumber=${s.invoiceNumber} outstanding=${s.outstanding} computedStatus=${s.computedStatus} applied=${s.applied}`);
    outstandingSum += Math.max(0, Number(s.outstanding || 0));
  }
  outstandingSum = round2(outstandingSum);

  console.log(`\nreceiptAllocations (${receiptAllocations.length}) with nonzero unappliedAmount:`);
  let unappliedSum = 0;
  for (const r of receiptAllocations) {
    if (Math.abs(Number(r.unappliedAmount || 0)) > 0.005) {
      console.log(`  receiptNumber=${r.receiptNumber} amount=${r.amount} allocatedAmount=${r.allocatedAmount} unappliedAmount=${r.unappliedAmount}`);
    }
    unappliedSum += Math.abs(Number(r.unappliedAmount || 0));
  }
  unappliedSum = round2(unappliedSum);

  const computedBalance = round2(outstandingSum - unappliedSum);
  console.log(`\noutstandingSum=${outstandingSum} unappliedSum=${unappliedSum} => computedBalance should be ${computedBalance}`);

  console.log(`\n(read-only run — no write performed)`);

  await mongoose.disconnect();
  process.exit(0);
}

main().catch((err) => {
  console.error("FAILED:", err?.stack || err);
  process.exit(1);
});
