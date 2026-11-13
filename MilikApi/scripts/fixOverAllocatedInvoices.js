// Corrects the exact historical data problem reportOverAllocatedInvoices.js finds: a receipt
// whose FORMAL RentPayment.allocations record claims it paid invoice X, but invoice X was
// already fully covered by other receipts before it, in the same chronological replay order the
// trusted balance engine (computeTenantInvoiceSnapshots) already uses everywhere else in the
// system. That engine SILENTLY caps the overflow into "unapplied" at read time — mathematically
// correct for tenant.balance, but the DB-stored allocation record is left claiming money landed
// somewhere it provably couldn't have, and the genuinely-still-open invoice is left with nobody's
// money pointed at it.
//
// The fix re-derives nothing new: it takes computeTenantInvoiceSnapshots' own `rows` output for
// the affected receipt (the exact allocation the trusted engine already computed as real) and
// persists it as that receipt's new `allocations`, with the overflow turned into a genuine
// invoice:null unapplied row — so it becomes visible as a normal "Unapplied" row in the Milik
// Admin Statement Allocations page's Payments tab, same as any other floating credit. It does NOT
// guess which invoice that freed money should go to next; that remains a human decision via the
// existing Reallocate panel there.
//
// Document-only / GL-neutral: this only rewrites which TenantInvoice a receipt's PMS bookkeeping
// record claims to have paid down. It does not touch FinancialLedgerEntry — a receipt's GL
// posting happens once, at the total-amount level, independent of which specific invoice its
// formal allocation record names (confirmed against postPropertySalePaymentLedger-equivalent
// rent-payment posting; there is nothing to reverse or re-post here).
//
// Naturally idempotent: once a receipt's allocations are rewritten to match the replay, it no
// longer has a nonzero unappliedAmount next to formal-only rows, so re-running finds nothing left
// to fix for it. Calls recomputeTenantFinancialState once per affected tenant at the end —
// the exact same function the "Repair" button / reallocatePayment already use — so every
// affected invoice's outstanding/status and tenant.balance end up fully consistent.
//
// Usage:
//   node scripts/fixOverAllocatedInvoices.js --companyCode=HWP            (dry run, default)
//   node scripts/fixOverAllocatedInvoices.js --companyCode=HWP --apply
//   node scripts/fixOverAllocatedInvoices.js --all                        (every company, dry run)
//   node scripts/fixOverAllocatedInvoices.js --all --apply
import mongoose from "mongoose";
import dotenv from "dotenv";
import Company from "../models/Company.js";
import Tenant from "../models/Tenant.js";
import RentPayment from "../models/RentPayment.js";
import { computeTenantInvoiceSnapshots, recomputeTenantFinancialState } from "../controllers/propertyController/tenantInvoices.js";

dotenv.config();
const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;

const getArg = (name, fallback = "") => {
  const prefix = `--${name}=`;
  const match = process.argv.find((arg) => arg.startsWith(prefix));
  return match ? match.slice(prefix.length) : fallback;
};
const apply = process.argv.includes("--apply");
const all = process.argv.includes("--all");

const CATEGORY_TO_SUMMARY = {
  RENT_CHARGE: "rent", DEPOSIT_CHARGE: "deposit", UTILITY_CHARGE: "utility",
  LATE_PENALTY_CHARGE: "latePenalty", DEBIT_NOTE: "debitNote",
};
const rebuildAllocationSummary = (allocations) => {
  const s = { rent: 0, deposit: 0, utility: 0, latePenalty: 0, debitNote: 0, other: 0, unapplied: 0 };
  for (const a of allocations) {
    const key = !a.invoice ? "unapplied" : CATEGORY_TO_SUMMARY[String(a.category || "").toUpperCase()] || "other";
    s[key] = round2((s[key] || 0) + Number(a.appliedAmount || 0));
  }
  return s;
};

async function processCompany(company) {
  console.log(`\n=== ${company.companyName} (${company.companyCode || company._id}) — ${apply ? "APPLYING" : "DRY RUN"} ===`);

  const tenantIds = await RentPayment.distinct("tenant", {
    business: company._id,
    isConfirmed: true, isReversed: { $ne: true }, isCancelled: { $ne: true },
    "allocations.invoice": { $ne: null },
  });
  if (!tenantIds.length) { console.log("  (none)"); return { fixed: 0 }; }

  let fixedCount = 0, fixedAmount = 0;

  for (const tenantId of tenantIds) {
    const snapshotBundle = await computeTenantInvoiceSnapshots({ businessId: company._id, tenantId });
    const { receiptAllocations = [] } = snapshotBundle;
    const overflowReceipts = receiptAllocations.filter((r) => Math.abs(Number(r.unappliedAmount || 0)) > 0.005);
    if (!overflowReceipts.length) continue;

    const receiptDocs = await RentPayment.find({ _id: { $in: overflowReceipts.map((r) => r.receiptId) } });
    const byId = new Map(receiptDocs.map((d) => [String(d._id), d]));

    let tenantTouched = false;
    for (const r of overflowReceipts) {
      const doc = byId.get(r.receiptId);
      if (!doc) continue;
      const allFormalRowsTargetInvoices = (doc.allocations || []).every((a) => a.invoice);
      if (!allFormalRowsTargetInvoices || (doc.allocations || []).length === 0) continue; // genuine prepayment row — not this bug

      const overflow = round2(r.unappliedAmount);
      console.log(`  tenant ${tenantId} — ${doc.receiptNumber}: capping to what its invoice(s) could really take, Ksh ${overflow} moves to a genuine unapplied row`);
      fixedCount++;
      fixedAmount += overflow;
      tenantTouched = true;

      if (!apply) continue;

      const newAllocations = r.rows.map((row) => ({
        invoice: new mongoose.Types.ObjectId(row.invoice),
        invoiceNumber: row.invoiceNumber || "",
        category: row.category || "",
        priorityGroup: row.priorityGroup || "",
        utilityType: row.utilityType || "",
        depositHeldBy: row.depositHeldBy || "",
        invoiceLedgerMode: row.invoiceLedgerMode || "",
        appliedAmount: round2(row.appliedAmount),
        beforeOutstanding: round2(row.beforeOutstanding),
        afterOutstanding: round2(row.afterOutstanding),
        invoiceDate: row.invoiceDate || null,
        dueDate: row.dueDate || null,
        description: row.description || "",
        billItemKey: null,
        prepaymentLabel: null,
        isPrepayment: false,
        metadata: { correctedOverAllocation: true, correctedAt: new Date() },
      }));
      if (overflow > 0.005) {
        newAllocations.push({
          invoice: null, invoiceNumber: "",
          category: "", priorityGroup: "", utilityType: "",
          billItemKey: null, prepaymentLabel: null, isPrepayment: false,
          appliedAmount: overflow, beforeOutstanding: 0, afterOutstanding: 0,
          description: "Unapplied — corrected from a receipt formally recorded against an invoice that other receipts had already fully covered",
          metadata: { correctedOverAllocation: true, correctedAt: new Date() },
        });
      }

      doc.allocations = newAllocations;
      doc.allocationSummary = rebuildAllocationSummary(newAllocations);
      doc.markModified("allocations");
      doc.markModified("allocationSummary");
      await doc.save();
    }

    if (tenantTouched && apply) {
      await recomputeTenantFinancialState({ businessId: company._id, tenantId });
    }
  }

  console.log(`  TOTAL ${apply ? "corrected" : "would correct"}: Ksh ${round2(fixedAmount).toLocaleString()} across ${fixedCount} receipt(s)`);
  return { fixed: fixedCount };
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

  let totalFixed = 0;
  for (const company of companies) {
    const { fixed } = await processCompany(company);
    totalFixed += fixed;
  }
  console.log(`\n=== GRAND TOTAL ${apply ? "corrected" : "would correct"}: ${totalFixed} receipt(s) ===`);

  await mongoose.disconnect();
  process.exit(0);
}

main().catch((err) => {
  console.error("FAILED:", err?.stack || err);
  process.exit(1);
});
