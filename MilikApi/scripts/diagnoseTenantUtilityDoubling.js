// READ-ONLY diagnostic. Never writes anything.
//
// From April 2026 until the Dec 2026 fix, saving a tenant from Edit Tenant could double their
// recurring utilities: the form showed the tenant's saved utilities twice (once as "from the unit",
// once as "additional") and saved the sum. Monthly billing reads tenant.utilities, so a doubled row
// means doubled utility invoices from then on.
//
// This lists, per company, active tenants with a utility row that looks doubled, using two signals:
//   1. their recurring utility invoices for that utility jumped to exactly 2x (or 4x, 8x) an earlier amount;
//   2. the tenant's charge is exactly 2x/4x the same-named utility on their unit.
// Review each one before changing anything.
//
// Usage:
//   node scripts/diagnoseTenantUtilityDoubling.js                 (all companies)
//   node scripts/diagnoseTenantUtilityDoubling.js --company=<id>  (one company)
import mongoose from "mongoose";
import dotenv from "dotenv";
import Tenant from "../models/Tenant.js";
import Unit from "../models/Unit.js";
import TenantInvoice from "../models/TenantInvoice.js";
import Company from "../models/Company.js";

dotenv.config();

const getArg = (name, fallback = "") => {
  const match = process.argv.find((a) => a.startsWith(`--${name}=`));
  return match ? match.slice(name.length + 3) : fallback;
};

const nameOf = (row = {}) => String(row.utilityLabel || row.utility || "").trim().toLowerCase();
const POWERS = [2, 4, 8];
const isPowerMultiple = (big, small) => small > 0 && POWERS.some((p) => Math.abs(big - small * p) < 0.005);

async function main() {
  const mongoUrl = process.env.MONGO_URL || process.env.MONGODB_URL;
  if (!mongoUrl) throw new Error("MONGO_URL is required.");
  await mongoose.connect(mongoUrl);

  const companyId = getArg("company");
  const tenantFilter = { status: { $nin: ["moved_out", "terminated", "inactive", "evicted"] }, "utilities.0": { $exists: true } };
  if (companyId) tenantFilter.business = new mongoose.Types.ObjectId(companyId);

  const tenants = await Tenant.find(tenantFilter).select("business name tenantCode unit utilities").lean();
  console.log(`Checking ${tenants.length} tenant(s) with recurring utilities...\n`);

  const unitIds = [...new Set(tenants.map((t) => String(t.unit || "")).filter(Boolean))];
  const units = await Unit.find({ _id: { $in: unitIds } }).select("unitNumber utilities").lean();
  const unitById = new Map(units.map((u) => [String(u._id), u]));

  const invoices = await TenantInvoice.find({
    tenant: { $in: tenants.map((t) => t._id) },
    category: "UTILITY_CHARGE",
    "metadata.sourceTransactionType": "recurring_tenant_utility",
  }).select("tenant amount invoiceDate metadata.utilityType status").sort({ invoiceDate: 1 }).lean();
  const invByTenant = new Map();
  for (const inv of invoices) {
    const key = String(inv.tenant);
    if (!invByTenant.has(key)) invByTenant.set(key, []);
    invByTenant.get(key).push(inv);
  }

  const companies = await Company.find({ _id: { $in: [...new Set(tenants.map((t) => String(t.business)))] } }).select("companyName").lean();
  const companyName = new Map(companies.map((c) => [String(c._id), c.companyName]));

  const findings = [];
  for (const t of tenants) {
    const unit = unitById.get(String(t.unit || ""));
    const unitRows = Array.isArray(unit?.utilities) ? unit.utilities : [];
    const tInvoices = invByTenant.get(String(t._id)) || [];

    for (const row of t.utilities || []) {
      if (row.isIncluded) continue;
      const charge = Number(row.unitCharge || 0);
      if (charge <= 0) continue;
      const reasons = [];

      // 1. invoice history for this utility jumped to a power-of-two multiple
      const history = tInvoices
        .filter((inv) => nameOf({ utility: inv.metadata?.utilityType }) === String(row.utility || "").trim().toLowerCase()
          || nameOf({ utility: inv.metadata?.utilityType }) === nameOf(row))
        .filter((inv) => inv.status !== "cancelled" && inv.status !== "reversed");
      const amounts = history.map((inv) => Number(inv.amount || 0));
      const firstSmaller = amounts.find((a) => a > 0 && a < charge && isPowerMultiple(charge, a));
      if (firstSmaller) {
        const jumpAt = history.find((inv, i) => i > 0 && Number(inv.amount) === charge && Number(history[i - 1].amount) < charge);
        reasons.push(`invoices went from ${firstSmaller} to ${charge}${jumpAt ? ` around ${jumpAt.invoiceDate?.toISOString?.().slice(0, 10)}` : ""}`);
      }

      // 2. tenant charge is a power-of-two multiple of the unit's same-named utility
      const unitRow = unitRows.find((u) => nameOf(u) === nameOf(row) && !u.isIncluded);
      if (unitRow && Number(unitRow.unitCharge) > 0 && isPowerMultiple(charge, Number(unitRow.unitCharge))) {
        reasons.push(`unit charges ${unitRow.unitCharge}, tenant is billed ${charge}`);
      }

      if (reasons.length) {
        findings.push({
          company: companyName.get(String(t.business)) || String(t.business),
          tenant: `${t.tenantCode || ""} ${t.name || ""}`.trim(),
          unit: unit?.unitNumber || "",
          utility: row.utilityLabel || row.utility,
          charge,
          recent: amounts.slice(-6).join(", "),
          why: reasons.join("; "),
        });
      }
    }
  }

  if (!findings.length) {
    console.log("No tenant utilities look doubled.");
  } else {
    let last = "";
    for (const f of findings.sort((a, b) => a.company.localeCompare(b.company) || a.tenant.localeCompare(b.tenant))) {
      if (f.company !== last) { console.log(`\n=== ${f.company} ===`); last = f.company; }
      console.log(`  ${f.tenant} (unit ${f.unit || "-"}) · ${f.utility}: billed ${f.charge}/cycle · last invoices [${f.recent}] · ${f.why}`);
    }
    console.log(`\n${findings.length} utility row(s) to review. Nothing was changed.`);
  }

  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error(err);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
