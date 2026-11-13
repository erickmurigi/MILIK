// READ-ONLY. Never writes anything, never needs --apply.
//
// Surfaces every tenant who is carrying BOTH (a) unapplied receipt credit — money sitting on a
// RentPayment with no invoice attached — AND (b) at least one open (outstanding > 0) invoice,
// so a human can decide, per tenant, whether to clear it via the Milik Admin "Statement
// Allocations" page (/landlord/statement-allocations -> pick tenant -> Payments tab ->
// Reallocate on the unapplied row).
//
// This deliberately does NOT try to auto-match or auto-apply anything, including rows that look
// like an obvious single-invoice, single-credit case — see autoApplyHeldPrepayments.js for the
// one subset (explicitly isPrepayment-tagged credit) that's safe to apply automatically, because
// the system itself already declared an intended destination for that money. A plain unapplied
// row carries no such declaration: the amount might be a genuine leftover overpayment waiting
// for the next invoice, a deliberate float the landlord asked to hold, or (rarely) a data
// artifact — only a human looking at the tenant's actual history can tell which, so this script
// only reports, it never guesses.
//
// Usage:
//   node scripts/reportUnappliedCreditVsOpenInvoices.js --companyCode=HWP
//   node scripts/reportUnappliedCreditVsOpenInvoices.js --all
import mongoose from "mongoose";
import dotenv from "dotenv";
import Company from "../models/Company.js";
import RentPayment from "../models/RentPayment.js";
import TenantInvoice from "../models/TenantInvoice.js";
import Tenant from "../models/Tenant.js";

dotenv.config();

const getArg = (name, fallback = "") => {
  const prefix = `--${name}=`;
  const match = process.argv.find((arg) => arg.startsWith(prefix));
  return match ? match.slice(prefix.length) : fallback;
};
const all = process.argv.includes("--all");
const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;

async function processCompany(company) {
  // Every confirmed, live receipt that has ANY allocation row with no invoice attached
  const receipts = await RentPayment.find({
    business: company._id,
    isConfirmed: true,
    isReversed: { $ne: true },
    isCancelled: { $ne: true },
    allocations: { $elemMatch: { invoice: null } },
  }).select("_id tenant receiptNumber allocations");

  if (!receipts.length) return { rows: [], tenantsWithCredit: 0 };

  const unappliedByTenant = new Map(); // tenantId -> { total, isPrepaymentOnly, receipts: [{receiptNumber, amount, billItemKey}] }
  for (const r of receipts) {
    const unappliedLines = r.allocations.filter((a) => !a.invoice && Number(a.appliedAmount || 0) > 0.005);
    if (!unappliedLines.length) continue;
    const key = String(r.tenant);
    if (!unappliedByTenant.has(key)) unappliedByTenant.set(key, { total: 0, lines: [] });
    const entry = unappliedByTenant.get(key);
    for (const line of unappliedLines) {
      entry.total = round2(entry.total + Number(line.appliedAmount || 0));
      entry.lines.push({
        receiptNumber: r.receiptNumber,
        amount: round2(Number(line.appliedAmount || 0)),
        isPrepayment: Boolean(line.isPrepayment),
        billItemKey: line.billItemKey || null,
      });
    }
  }

  if (!unappliedByTenant.size) return { rows: [], tenantsWithCredit: 0 };

  const tenantIds = [...unappliedByTenant.keys()];
  const openInvoicesByTenant = new Map();
  const openInvoices = await TenantInvoice.find({
    business: company._id,
    tenant: { $in: tenantIds },
    status: { $nin: ["cancelled", "reversed"] },
    outstanding: { $gt: 0 },
  }).select("tenant invoiceNumber category outstanding invoiceDate").lean();
  for (const inv of openInvoices) {
    const key = String(inv.tenant);
    if (!openInvoicesByTenant.has(key)) openInvoicesByTenant.set(key, []);
    openInvoicesByTenant.get(key).push(inv);
  }

  const rows = [];
  for (const [tenantId, credit] of unappliedByTenant) {
    const openInvs = openInvoicesByTenant.get(tenantId);
    if (!openInvs || !openInvs.length) continue; // credit exists but nothing open to apply it to — fine as-is
    rows.push({ tenantId, credit, openInvs });
  }
  if (!rows.length) return { rows: [], tenantsWithCredit: unappliedByTenant.size };

  const tenants = await Tenant.find({ _id: { $in: rows.map((r) => r.tenantId) } })
    .select("name firstName lastName tenantCode").lean();
  const tenantById = new Map(tenants.map((t) => [String(t._id), t]));

  console.log(`\n=== ${company.companyName} (${company.companyCode || company._id}) ===`);
  for (const row of rows) {
    const t = tenantById.get(row.tenantId);
    const tName = t?.name || `${t?.firstName || ""} ${t?.lastName || ""}`.trim() || "Unknown";
    console.log(`  ${tName}${t?.tenantCode ? ` (${t.tenantCode})` : ""} — tenant ${row.tenantId}`);
    console.log(`    Unapplied credit: Ksh ${row.credit.total.toLocaleString()}`);
    for (const line of row.credit.lines) {
      console.log(`      - ${line.receiptNumber}: Ksh ${line.amount.toLocaleString()}${line.isPrepayment ? ` (held as "${line.billItemKey}")` : " (untagged)"}`);
    }
    console.log(`    Open invoice(s):`);
    for (const inv of row.openInvs) {
      console.log(`      - ${inv.invoiceNumber} (${inv.category}) — Ksh ${inv.outstanding.toLocaleString()} outstanding`);
    }
  }

  return { rows, tenantsWithCredit: unappliedByTenant.size };
}

async function main() {
  const mongoUrl = process.env.MONGO_URL || process.env.MONGODB_URL;
  if (!mongoUrl) throw new Error("MONGO_URL is required.");
  await mongoose.connect(mongoUrl);

  const companyCode = getArg("companyCode");
  if (!companyCode && !all) throw new Error("Pass --companyCode=X or --all.");

  const companies = companyCode
    ? [await Company.findOne({ companyCode }).lean()]
    : await Company.find({}).select("_id companyName companyCode").lean();
  if (companyCode && !companies[0]) throw new Error(`Company ${companyCode} not found.`);

  let totalTenants = 0;
  for (const company of companies) {
    const { rows } = await processCompany(company);
    totalTenants += rows.length;
  }
  console.log(`\n=== TOTAL: ${totalTenants} tenant(s) with unapplied credit sitting beside an open invoice — review and reallocate via /landlord/statement-allocations ===`);

  await mongoose.disconnect();
  process.exit(0);
}

main().catch((err) => {
  console.error("FAILED:", err?.stack || err);
  process.exit(1);
});
