// Re-runs recomputeTenantFinancialState for one tenant — the exact function the admin
// "Statement Allocations" Repair button and reallocatePayment's post-commit step already call.
// Used here to surface the actual error when that post-commit call fails silently (it's wrapped
// in a .catch(console.error) in reallocatePayment, so the admin UI never sees a failure reason).
//
// Usage:
//   node scripts/recomputeOneTenant.js --tenantId=X --businessId=Y
import mongoose from "mongoose";
import dotenv from "dotenv";
import { recomputeTenantFinancialState } from "../controllers/propertyController/tenantInvoices.js";
import Tenant from "../models/Tenant.js";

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
  let businessId = getArg("businessId");
  if (!tenantId) throw new Error("Pass --tenantId=X");

  if (!businessId) {
    const t = await Tenant.findById(tenantId).select("business").lean();
    if (!t) throw new Error("Tenant not found");
    businessId = String(t.business);
  }

  console.log(`Recomputing tenant ${tenantId} (business ${businessId})...`);
  try {
    await recomputeTenantFinancialState({ businessId, tenantId });
    console.log("recomputeTenantFinancialState completed without throwing.");
  } catch (e) {
    console.error("recomputeTenantFinancialState THREW:", e?.stack || e);
  }

  const after = await Tenant.findById(tenantId).select("balance").lean();
  console.log(`tenant.balance AFTER recompute: ${after?.balance}`);

  await mongoose.disconnect();
  process.exit(0);
}

main().catch((err) => {
  console.error("FAILED:", err?.stack || err);
  process.exit(1);
});
