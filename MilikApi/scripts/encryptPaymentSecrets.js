// One-time: encrypt M-Pesa / Co-op / KCB / Equity secrets that were saved before encryption-at-rest
// (new saves are already sealed by controllers/company.js). The readers decrypt "enc:" values and pass
// plain ones through, so payments keep working before, during and after this runs.
//
// Run it where the server runs, with the SAME .env: the key comes from EMAIL_CONFIG_SECRET (or
// JWT_SECRET). Encrypting with a different key would make the secrets unreadable.
//
//   node scripts/encryptPaymentSecrets.js           preview only — lists what would change, writes nothing
//   node scripts/encryptPaymentSecrets.js --apply   encrypts and saves
//
// Safe to re-run: already-encrypted values are skipped. Secret values are never printed.
import mongoose from "mongoose";
import dotenv from "dotenv";
import Company from "../models/Company.js";
import { encryptStoredSecret, decryptStoredSecret } from "../utils/smtpMailer.js";
import {
  MPESA_SECRET_FIELDS, KCB_SECRET_FIELDS, COOP_SECRET_FIELDS, EQUITY_SECRET_FIELDS,
} from "../utils/companyModules.js";

dotenv.config();

const APPLY = process.argv.includes("--apply");

// [path under paymentIntegration, secret fields, is a list]
const TARGETS = [
  ["mpesaPaybills", MPESA_SECRET_FIELDS, true],
  ["mpesaPaybill", MPESA_SECRET_FIELDS, false], // legacy single paybill
  ["coopB2BConfigs", COOP_SECRET_FIELDS, true],
  ["kcbB2BConfigs", KCB_SECRET_FIELDS, true],
  ["equityB2BConfigs", EQUITY_SECRET_FIELDS, true],
];

const isPlain = (value) => typeof value === "string" && value.trim() !== "" && !value.startsWith("enc:");

const sealed = (value) => {
  const encrypted = encryptStoredSecret(value);
  if (decryptStoredSecret(encrypted) !== value) throw new Error("encryption round-trip check failed");
  return encrypted;
};

const run = async () => {
  await mongoose.connect(process.env.MONGO_URL || process.env.MONGO || process.env.MONGODB_URI);
  // raw collection: no Company hooks or validation normalizer run on these documents
  const companies = await Company.collection
    .find({}, { projection: { companyName: 1, paymentIntegration: 1 } })
    .toArray();

  let companiesChanged = 0;
  let secretsSealed = 0;
  for (const company of companies) {
    const pi = company.paymentIntegration || {};
    const $set = {};
    const found = [];
    for (const [path, fields, isList] of TARGETS) {
      const configs = isList ? (Array.isArray(pi[path]) ? pi[path] : []) : (pi[path] ? [pi[path]] : []);
      configs.forEach((config, i) => {
        for (const field of fields) {
          if (!isPlain(config?.[field])) continue;
          $set[`paymentIntegration.${path}${isList ? `.${i}` : ""}.${field}`] = sealed(config[field]);
          found.push(`${path}${isList ? `[${i}]` : ""}.${field}`);
        }
      });
    }
    if (!found.length) continue;
    companiesChanged += 1;
    secretsSealed += found.length;
    console.log(`${company.companyName || company._id}: ${found.length} plain secret(s) — ${found.join(", ")}`);
    if (APPLY) await Company.collection.updateOne({ _id: company._id }, { $set });
  }

  console.log(`\n${APPLY ? "Encrypted" : "Would encrypt"} ${secretsSealed} secret(s) in ${companiesChanged} of ${companies.length} companies.`);
  if (!APPLY && secretsSealed) console.log("Preview only — nothing was written. Re-run with --apply to encrypt.");
  await mongoose.disconnect();
};

run().catch(async (err) => {
  console.error("FAILED:", err.message);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
