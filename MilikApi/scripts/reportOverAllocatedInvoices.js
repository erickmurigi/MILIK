// READ-ONLY. Never writes anything.
//
// Finds the REAL root cause behind "tenant.balance looks settled but a specific invoice still
// shows Partially Paid": a receipt whose FORMAL RentPayment.allocations record claims it paid
// invoice X, but invoice X had already been fully covered by other receipts before this one, in
// the chronological order the trusted balance engine (computeTenantInvoiceSnapshots, in
// tenantInvoices.js) replays them. That engine correctly caps each invoice at its own amount and
// pushes the overflow into "unapplied" for that receipt — which is mathematically correct in
// aggregate (tenant.balance nets out right) but leaves the genuinely-still-open invoice with
// nobody's money pointed at it, and leaves no visible "unapplied credit" row anywhere in the
// admin UI (the overflow only exists inside the replay, never persisted as its own allocation
// row) — so this is invisible to both reportUnappliedCreditVsOpenInvoices.js and the Statement
// Allocations page's Payments tab.
//
// This script reuses the exact same trusted engine used everywhere else (no new matching logic),
// comparing its receiptAllocations[].unappliedAmount against what each receipt's OWN stored
// allocations array claims, to surface every receipt+invoice pair where this has happened.
//
// Usage:
//   node scripts/reportOverAllocatedInvoices.js --companyCode=HWP
//   node scripts/reportOverAllocatedInvoices.js --all
import mongoose from "mongoose";
import dotenv from "dotenv";
import Company from "../models/Company.js";
import Tenant from "../models/Tenant.js";
import RentPayment from "../models/RentPayment.js";
import { computeTenantInvoiceSnapshots } from "../controllers/propertyController/tenantInvoices.js";

dotenv.config();
const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;

const getArg = (name, fallback = "") => {
  const prefix = `--${name}=`;
  const match = process.argv.find((arg) => arg.startsWith(prefix));
  return match ? match.slice(prefix.length) : fallback;
};
const all = process.argv.includes("--all");

async function processCompany(company) {
  // Candidate tenants: any tenant with at least one RentPayment carrying a formal
  // allocation row (invoice != null) — i.e. anyone this pattern could possibly affect.
  const tenantIds = await RentPayment.distinct("tenant", {
    business: company._id,
    isConfirmed: true, isReversed: { $ne: true }, isCancelled: { $ne: true },
    "allocations.invoice": { $ne: null },
  });
  if (!tenantIds.length) return { hits: 0 };

  console.log(`\n=== ${company.companyName} (${company.companyCode || company._id}) — ${tenantIds.length} tenant(s) to check ===`);
  let hits = 0;

  for (const tenantId of tenantIds) {
    const { receiptAllocations = [] } = await computeTenantInvoiceSnapshots({ businessId: company._id, tenantId });
    const overflowReceipts = receiptAllocations.filter((r) => Math.abs(Number(r.unappliedAmount || 0)) > 0.005);
    if (!overflowReceipts.length) continue;

    // Confirm these are genuinely formally-allocated receipts (not real isPrepayment/unapplied
    // rows, which are legitimate and already covered by reportUnappliedCreditVsOpenInvoices.js).
    const receiptDocs = await RentPayment.find({ _id: { $in: overflowReceipts.map((r) => r.receiptId) } })
      .select("receiptNumber allocations").lean();
    const byId = new Map(receiptDocs.map((d) => [String(d._id), d]));

    const genuineHits = [];
    for (const r of overflowReceipts) {
      const doc = byId.get(r.receiptId);
      const allFormalRowsTargetInvoices = (doc?.allocations || []).every((a) => a.invoice);
      if (allFormalRowsTargetInvoices && (doc?.allocations || []).length > 0) {
        genuineHits.push(r);
      }
    }
    if (!genuineHits.length) continue;

    const tenant = await Tenant.findById(tenantId).select("name firstName lastName tenantCode").lean();
    const tName = tenant?.name || `${tenant?.firstName || ""} ${tenant?.lastName || ""}`.trim() || "Unknown";
    console.log(`  ${tName}${tenant?.tenantCode ? ` (${tenant.tenantCode})` : ""} — tenant ${tenantId}`);
    for (const r of genuineHits) {
      hits++;
      console.log(`    ${r.receiptNumber}: amount=${r.amount}, only ${r.allocatedAmount} could be honored by its formally-targeted invoice(s), Ksh ${round2(r.unappliedAmount)} is phantom overflow`);
    }
  }

  return { hits };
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

  let totalHits = 0;
  for (const company of companies) {
    const { hits } = await processCompany(company);
    totalHits += hits;
  }
  console.log(`\n=== TOTAL: ${totalHits} over-allocated receipt row(s) found ===`);

  await mongoose.disconnect();
  process.exit(0);
}

main().catch((err) => {
  console.error("FAILED:", err?.stack || err);
  process.exit(1);
});
