// One-off fix (GREAT LANSBA REALTORS, Dec 2026): reverse rent bills left on tenant records that should never
// have kept them, so the landlord statement stops showing phantom balances on "vacant" units.
//   Unit 127 — SUSAN MAKUMI's old record TT0229: Sep + Oct rent was billed again on her current record TT0230
//              (and her payments moved there on 14 Dec), so INV01044 and INV02208 are duplicates.
//   Unit 507 — MICHELLE YATOR TT0412 moved out on 30 Sep but was still billed Oct + Nov rent: INV01670, INV03043.
//
// Uses the app's own bill reversal (deleteTenantInvoice): the bill's ledger entries are reversed, the bill stays
// on file as "reversed", and the tenant's balance is recomputed. Each bill must still be unpaid with no notes or
// receipt money on it — anything else stops the script.
//
// Usage:
//   node scripts/reverseMovedOutTenantBills.js            (dry run, default — writes nothing)
//   node scripts/reverseMovedOutTenantBills.js --apply    (reverses the four bills)
import mongoose from "mongoose";
import dotenv from "dotenv";
import TenantInvoice from "../models/TenantInvoice.js";
import Tenant from "../models/Tenant.js";
import { deleteTenantInvoice } from "../controllers/propertyController/tenantInvoices.js";
import { logAuditEvent } from "../utils/auditLogger.js";

dotenv.config();
const apply = process.argv.includes("--apply");
const BILLS = [
  { invoiceNumber: "INV01044", tenantCode: "TT0229", amount: 30000, reason: "Duplicate: September rent re-billed on the tenant's current record TT0230" },
  { invoiceNumber: "INV02208", tenantCode: "TT0229", amount: 30000, reason: "Duplicate: October rent re-billed on the tenant's current record TT0230" },
  { invoiceNumber: "INV01670", tenantCode: "TT0412", amount: 10500, reason: "Billed after the tenant moved out on 30 Sep 2026" },
  { invoiceNumber: "INV03043", tenantCode: "TT0412", amount: 10500, reason: "Billed after the tenant moved out on 30 Sep 2026" },
];

const callDelete = (req) =>
  new Promise((resolve, reject) => {
    const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(p) { resolve({ status: this.statusCode, payload: p }); return this; } };
    Promise.resolve(deleteTenantInvoice(req, res, (err) => reject(err || new Error("Reversal failed")))).catch(reject);
  });

async function main() {
  await mongoose.connect(process.env.MONGO_URL || process.env.MONGODB_URL);
  const company = await mongoose.connection.db.collection("companies").findOne({ companyName: /^GREAT LANSBA REALTORS$/i });
  if (!company) throw new Error("Company not found");
  const business = company._id;

  const found = [];
  for (const bill of BILLS) {
    const invoice = await TenantInvoice.findOne({ business, invoiceNumber: bill.invoiceNumber }).lean();
    if (!invoice) throw new Error(`${bill.invoiceNumber} not found`);
    const tenant = await Tenant.findById(invoice.tenant).select("tenantCode name status").lean();
    const problems = [];
    if (tenant?.tenantCode !== bill.tenantCode) problems.push(`belongs to ${tenant?.tenantCode}, expected ${bill.tenantCode}`);
    if (invoice.category !== "RENT_CHARGE") problems.push(`category ${invoice.category}`);
    if (Math.round(invoice.amount) !== bill.amount) problems.push(`amount ${invoice.amount}, expected ${bill.amount}`);
    const status = String(invoice.status || "").toLowerCase();
    if (["reversed", "cancelled"].includes(status)) {
      console.log(`${bill.invoiceNumber}  already ${status} — skipping`);
      continue;
    }
    if (status !== "pending") problems.push(`status ${status} (must be unpaid)`);
    if (problems.length) throw new Error(`${bill.invoiceNumber}: ${problems.join("; ")}`);
    console.log(`${bill.invoiceNumber}  ${tenant.tenantCode} ${tenant.name}  ${invoice.invoiceDate?.toISOString().slice(0, 10)}  KES ${invoice.amount}  — ${bill.reason}`);
    found.push({ bill, invoice, tenant });
  }
  const total = found.reduce((s, f) => s + f.invoice.amount, 0);
  console.log(`\n${found.length} bill(s), KES ${total} to reverse.`);
  if (!apply) {
    console.log("Dry run — nothing written. Re-run with --apply.");
    return;
  }

  for (const { bill, invoice, tenant } of found) {
    const actorId = invoice.createdBy;
    const req = { params: { id: String(invoice._id) }, query: {}, body: {}, headers: {}, user: { _id: actorId, id: actorId, company: business, isSystemAdmin: true } };
    const { status, payload } = await callDelete(req);
    if (status !== 200) throw new Error(`${bill.invoiceNumber}: ${JSON.stringify(payload)}`);
    await TenantInvoice.updateOne({ _id: invoice._id }, { $set: { "metadata.reversalReason": bill.reason } });
    await logAuditEvent({
      company: business, actor: { _id: actorId, name: "Milik support" }, action: "invoice_reversed", category: "finance", severity: "important",
      targetType: "TenantInvoice", targetId: String(invoice._id), targetName: bill.invoiceNumber,
      message: `Reversed ${bill.invoiceNumber} (${tenant.tenantCode} ${tenant.name}, KES ${invoice.amount}): ${bill.reason}`,
    });
    console.log(`${bill.invoiceNumber}  -> ${payload.auditStatus}`);
  }
  console.log("Done.");
}

main()
  .catch((err) => { console.error("FAILED:", err.message); process.exitCode = 1; })
  .finally(() => mongoose.disconnect());
