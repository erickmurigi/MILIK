// READ-ONLY diagnostic. Dumps a single tenant's raw TenantInvoice + RentPayment allocation
// state so a specific invoice/credit mismatch can be understood from real data instead of
// guessed from UI screenshots. Never writes anything.
//
// Usage:
//   node scripts/diagnoseTenantInvoiceState.js --tenantId=6a950316b4d3cb37ebe3018f
import mongoose from "mongoose";
import dotenv from "dotenv";
import Tenant from "../models/Tenant.js";
import TenantInvoice from "../models/TenantInvoice.js";
import RentPayment from "../models/RentPayment.js";

dotenv.config();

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
  if (!tenantId) throw new Error("Pass --tenantId=X");

  const tenant = await Tenant.findById(tenantId).select("name firstName lastName tenantCode balance business").lean();
  if (!tenant) throw new Error(`Tenant ${tenantId} not found.`);
  console.log(`\n=== Tenant: ${tenant.name || `${tenant.firstName || ""} ${tenant.lastName || ""}`} (${tenant.tenantCode || tenantId}) ===`);
  console.log(`tenant.balance (server-authoritative field): ${tenant.balance}`);

  const invoices = await TenantInvoice.find({ tenant: tenantId })
    .select("invoiceNumber category amount outstanding status invoiceDate")
    .sort({ invoiceDate: 1 })
    .lean();
  console.log(`\n--- TenantInvoice records (${invoices.length}) ---`);
  for (const inv of invoices) {
    console.log(`  ${inv.invoiceNumber} | ${inv.category} | amount=${inv.amount} outstanding=${inv.outstanding} status=${inv.status} | ${inv.invoiceDate?.toISOString?.().slice(0, 10)}`);
  }

  const invoiceOutstandingSum = invoices.reduce((s, i) => s + Number(i.outstanding || 0), 0);
  console.log(`\nSum of all TenantInvoice.outstanding: ${invoiceOutstandingSum}`);

  const receipts = await RentPayment.find({ tenant: tenantId, isCancelled: { $ne: true }, isReversed: { $ne: true } })
    .select("receiptNumber amount isConfirmed allocations allocationSummary")
    .sort({ paymentDate: 1 })
    .lean();
  console.log(`\n--- RentPayment records (${receipts.length}) ---`);
  let unappliedSum = 0;
  for (const r of receipts) {
    console.log(`  ${r.receiptNumber} | amount=${r.amount} confirmed=${r.isConfirmed}`);
    console.log(`    allocationSummary: ${JSON.stringify(r.allocationSummary)}`);
    for (const a of r.allocations || []) {
      const flag = !a.invoice ? " <-- UNAPPLIED" : "";
      if (!a.invoice) unappliedSum += Number(a.appliedAmount || 0);
      console.log(`      invoice=${a.invoice || "null"} invoiceNumber=${a.invoiceNumber || ""} category=${a.category} applied=${a.appliedAmount} isPrepayment=${a.isPrepayment} billItemKey=${a.billItemKey}${flag}`);
    }
  }
  console.log(`\nSum of unapplied allocation rows across all receipts: ${unappliedSum}`);
  console.log(`\nCheck: outstanding(${invoiceOutstandingSum}) - unapplied(${unappliedSum}) = ${invoiceOutstandingSum - unappliedSum}  (should equal tenant.balance = ${tenant.balance})`);

  await mongoose.disconnect();
  process.exit(0);
}

main().catch((err) => {
  console.error("FAILED:", err?.stack || err);
  process.exit(1);
});
