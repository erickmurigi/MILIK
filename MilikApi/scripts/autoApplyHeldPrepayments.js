// Finds tenants carrying a RentPayment allocation row explicitly tagged isPrepayment:true
// (money the system was TOLD to hold for a specific future charge — rent, deposit, or a named
// utility, via billItemKey) for which a matching open invoice has since appeared, but the
// normal invoice-creation hook (autoApplyPrepayments, in controllers/propertyController/
// rentPayment.js) never ran against it — e.g. the invoice was created by a path that doesn't
// call the hook (bulk import, auto-invoicing before the hook existed, a one-off backfill).
//
// This script re-drives that SAME, already-tested autoApplyPrepayments() function per
// tenant+billItemKey — it does not reimplement any matching/FIFO/GL-posting logic, so there is
// no new money-movement rule to get wrong here, only a missed trigger being fired late. It
// reuses the exact code path the system already trusts for this at invoice-creation time.
//
// Deliberately narrow — this is the "safe" half of the floating-credit problem. A plain
// unapplied allocation row with NO isPrepayment tag (just leftover money with no declared
// destination) is intentionally NOT touched: the system has no reliable signal for where that
// money should go, and guessing in bulk on production financial data is unsafe. Run
// reportUnappliedCreditVsOpenInvoices.js to see those — they need a human decision via the
// Milik Admin "Statement Allocations" page (/landlord/statement-allocations → pick tenant →
// Payments tab → Reallocate on the unapplied row).
//
// Naturally idempotent: once a held row is applied, it no longer matches the
// invoice:null + isPrepayment:true query, so re-running finds nothing left to do for it.
//
// Usage:
//   node scripts/autoApplyHeldPrepayments.js --companyCode=HWP            (dry run, default)
//   node scripts/autoApplyHeldPrepayments.js --companyCode=HWP --apply
//   node scripts/autoApplyHeldPrepayments.js --all                        (every company, dry run)
//   node scripts/autoApplyHeldPrepayments.js --all --apply
import mongoose from "mongoose";
import dotenv from "dotenv";
import Company from "../models/Company.js";
import RentPayment from "../models/RentPayment.js";
import TenantInvoice from "../models/TenantInvoice.js";
import { autoApplyPrepayments } from "../controllers/propertyController/rentPayment.js";
import { recomputeTenantFinancialState } from "../controllers/propertyController/tenantInvoices.js";
import { resolveAuditActorUserId } from "../utils/systemActor.js";

dotenv.config();

const getArg = (name, fallback = "") => {
  const prefix = `--${name}=`;
  const match = process.argv.find((arg) => arg.startsWith(prefix));
  return match ? match.slice(prefix.length) : fallback;
};
const apply = process.argv.includes("--apply");
const all = process.argv.includes("--all");

// Inverse of the billItemKey derivation inside autoApplyPrepayments itself.
const billItemKeyToInvoiceQuery = (billItemKey) => {
  if (billItemKey === "rent") return { category: "RENT_CHARGE" };
  if (billItemKey === "deposit") return { category: "DEPOSIT_CHARGE" };
  if (typeof billItemKey === "string" && billItemKey.startsWith("utility:")) {
    return { category: "UTILITY_CHARGE", "metadata.utilityType": billItemKey.slice("utility:".length) };
  }
  return null;
};

async function processCompany(company) {
  console.log(`\n=== ${company.companyName} (${company.companyCode || company._id}) — ${apply ? "APPLYING" : "DRY RUN"} ===`);

  const receipts = await RentPayment.find({
    business: company._id,
    isConfirmed: true,
    isReversed: { $ne: true },
    isCancelled: { $ne: true },
    // a reversal entry copies its original's held-prepayment row: it is not money to apply (Dec 2026 —
    // applying it released a bounced receipt's credit in the ledger a second time)
    reversalOf: null,
    allocations: { $elemMatch: { invoice: null, isPrepayment: true } },
  }).select("_id tenant allocations journalGroupId receiptNumber");

  if (!receipts.length) { console.log("  (none)"); return { fixed: 0, amount: 0 }; }

  // Only run autoApplyPrepayments once per tenant+billItemKey — it internally re-targets to
  // the tenant's earliest matching open invoice and sweeps every held receipt of that type.
  const seen = new Set();
  let fixedCount = 0, fixedAmount = 0, skipped = 0;
  let actorId = null;

  for (const receipt of receipts) {
    const heldLines = receipt.allocations.filter(
      (a) => !a.invoice && a.isPrepayment && Number(a.appliedAmount || 0) > 0.005
    );
    for (const line of heldLines) {
      const key = `${receipt.tenant}:${line.billItemKey}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const invQuery = billItemKeyToInvoiceQuery(line.billItemKey);
      if (!invQuery) {
        console.log(`  SKIP (unrecognized billItemKey "${line.billItemKey}"): tenant=${receipt.tenant}`);
        skipped++;
        continue;
      }

      const openInvoice = await TenantInvoice.findOne({
        business: company._id, tenant: receipt.tenant,
        status: { $nin: ["cancelled", "reversed"] }, outstanding: { $gt: 0 },
        ...invQuery,
      }).sort({ invoiceDate: 1 }).lean();

      if (!openInvoice) continue; // nothing open to apply this credit to yet — correctly still held

      console.log(`  tenant ${receipt.tenant}: held "${line.billItemKey}" credit Ksh ${line.appliedAmount} -> open invoice ${openInvoice.invoiceNumber} (Ksh ${openInvoice.outstanding} outstanding)`);
      fixedCount++;
      fixedAmount += Number(line.appliedAmount || 0);

      if (!apply) continue;

      if (!actorId) actorId = await resolveAuditActorUserId({ businessId: company._id });
      await autoApplyPrepayments({ businessId: company._id, tenantId: receipt.tenant, invoice: openInvoice, actorId });
      await recomputeTenantFinancialState({ businessId: company._id, tenantId: receipt.tenant });
    }
  }

  console.log(
    `  TOTAL ${apply ? "applied" : "would apply"}: ~Ksh ${fixedAmount.toLocaleString()} across ${fixedCount} match(es)` +
    (skipped ? `; ${skipped} skipped` : "")
  );
  return { fixed: fixedCount, amount: fixedAmount };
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

  let totalFixed = 0, totalAmount = 0;
  for (const company of companies) {
    const { fixed, amount } = await processCompany(company);
    totalFixed += fixed;
    totalAmount += amount;
  }
  console.log(`\n=== GRAND TOTAL ${apply ? "applied" : "would apply"}: ~Ksh ${totalAmount.toLocaleString()} across ${totalFixed} match(es) ===`);

  await mongoose.disconnect();
  process.exit(0);
}

main().catch((err) => {
  console.error("FAILED:", err?.stack || err);
  process.exit(1);
});
