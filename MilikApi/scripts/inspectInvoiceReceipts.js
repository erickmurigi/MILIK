// READ-ONLY diagnostic. Never writes anything.
// Shows every receipt that references an invoice (or one receipt by number), with the flags that
// decide whether it appears in the Receipts list — so "Receipt X has allocated money to this
// invoice" can be traced to a real record.
//
// Usage:
//   node scripts/inspectInvoiceReceipts.js --invoice=DINV00379
//   node scripts/inspectInvoiceReceipts.js --receipt=REC01846
//   (add --company=<companyId> if the number exists in more than one company)
import mongoose from "mongoose";
import dotenv from "dotenv";
import RentPayment from "../models/RentPayment.js";
import TenantInvoice from "../models/TenantInvoice.js";
import Tenant from "../models/Tenant.js";
import Company from "../models/Company.js";

dotenv.config();

const getArg = (name) => {
  const match = process.argv.find((a) => a.startsWith(`--${name}=`));
  return match ? match.slice(name.length + 3).trim() : "";
};

const describeReceipt = async (r, invoiceId) => {
  const tenant = r.tenant ? await Tenant.findById(r.tenant).select("name tenantCode").lean() : null;
  const company = await Company.findById(r.business).select("companyName").lean();
  const lines = (r.allocations || []).filter((a) => !invoiceId || String(a.invoice) === String(invoiceId));
  console.log(`\n${r.receiptNumber || "(no number)"}  _id=${r._id}`);
  console.log(`  company:   ${company?.companyName || r.business}`);
  console.log(`  tenant:    ${tenant ? `${tenant.tenantCode || ""} ${tenant.name || ""}` : r.tenant}`);
  console.log(`  amount:    ${r.amount}   date: ${r.paymentDate?.toISOString?.().slice(0, 10)}   method: ${r.paymentMethod}   ref: ${r.referenceNumber || "-"}`);
  console.log(`  confirmed: ${r.isConfirmed}   cancelled: ${r.isCancelled}   reversed: ${r.isReversed}   reversalOf: ${r.reversalOf || "-"}   ledgerType: ${r.ledgerType}   posting: ${r.postingStatus}`);
  console.log(`  description: ${r.description || "-"}`);
  console.log(`  allocations${invoiceId ? " to this invoice" : ""}:`);
  (invoiceId ? lines : r.allocations || []).forEach((a) =>
    console.log(`    invoice ${a.invoiceNumber || a.invoice}  applied ${a.appliedAmount}  (${a.priorityGroup || a.category || ""})`));
  const visibleInList = r.ledgerType === "receipts" && !r.reversalOf && r.isConfirmed && !r.isCancelled && !r.isReversed;
  console.log(`  shows in the Receipts list (Active filter): ${visibleInList ? "yes" : "NO"}`);
};

async function main() {
  const mongoUrl = process.env.MONGO_URL || process.env.MONGODB_URL;
  if (!mongoUrl) throw new Error("MONGO_URL is required.");
  await mongoose.connect(mongoUrl);

  const invoiceNo = getArg("invoice");
  const receiptNo = getArg("receipt");
  const companyId = getArg("company");
  const scope = companyId ? { business: new mongoose.Types.ObjectId(companyId) } : {};
  if (!invoiceNo && !receiptNo) throw new Error("Pass --invoice=DINV00379 or --receipt=REC01846");

  if (receiptNo) {
    const receipts = await RentPayment.find({ ...scope, receiptNumber: receiptNo }).lean();
    if (!receipts.length) console.log(`No receipt numbered ${receiptNo}.`);
    for (const r of receipts) await describeReceipt(r);
  }

  if (invoiceNo) {
    const invoices = await TenantInvoice.find({ ...scope, invoiceNumber: invoiceNo }).select("_id business invoiceNumber amount status category tenant").lean();
    if (!invoices.length) console.log(`No invoice numbered ${invoiceNo}.`);
    for (const inv of invoices) {
      console.log(`\n=== Invoice ${inv.invoiceNumber} (${inv.category}) amount ${inv.amount} status ${inv.status}  _id=${inv._id}`);
      const receipts = await RentPayment.find({ business: inv.business, "allocations.invoice": inv._id }).lean();
      if (!receipts.length) console.log("  No receipt references this invoice.");
      for (const r of receipts) await describeReceipt(r, inv._id);
    }
  }

  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error(err);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
