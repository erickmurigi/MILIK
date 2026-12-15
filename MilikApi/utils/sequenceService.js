import SequenceCounter from "../models/SequenceCounter.js";
import CompanySettings from "../models/CompanySettings.js";

// Normalizes a company-configured document prefix: uppercase, letters/digits only, falls back to the
// system default if blank/invalid. Mirrors the equivalent private helper in clientSequenceService.js.
export const cleanPrefix = (prefix, fallback) =>
  String(prefix || fallback).trim().toUpperCase().replace(/[^A-Z0-9]/g, "") || fallback;

// Every field here defaults to the literal that was hardcoded before CompanySettings.pmsBilling
// existed — a company that never visits Operational Settings keeps today's exact prefixes.
const PMS_BILLING_PREFIX_DEFAULTS = {
  invoicePrefix: "INV",
  depositInvoicePrefix: "DINV",
  creditNotePrefix: "CN",
  debitNotePrefix: "DN",
  receiptPrefix: "REC",
  landlordReceiptPrefix: "LRC",
  tenantCodePrefix: "TT",
  voucherPrefix: "PM",
  agreementNumberPrefix: "AGR",
  inspectionPrefix: "INSP",
  journalPrefix: "JRN",
  propertyCodePrefix: "PRO",
  unitCodePrefix: "U",
};

// Single source of truth for every PMS document-numbering prefix, shared by every generator
// (tenant code, voucher, lease agreement, inspection, journal, property code, unit code, plus the
// pre-existing invoice/receipt family). Counter keys never embed the prefix, so changing one here
// never disturbs an in-progress sequence or collides with past numbers.
export const getPmsBillingSettings = async (businessId) => {
  const settings = await CompanySettings.findOne({ company: businessId }).select("pmsBilling").lean();
  const b = settings?.pmsBilling || {};
  const result = {};
  for (const [field, fallback] of Object.entries(PMS_BILLING_PREFIX_DEFAULTS)) {
    result[field] = cleanPrefix(b[field], fallback);
  }
  return result;
};

/**
 * Next number in a no-separator family (CWJ00001, CWD0001 — same style as TT0001/REC00001).
 * - one atomic counter per (business, key); the key never embeds the prefix, so a company can
 *   change its prefix without restarting or colliding;
 * - `seed()` (optional) runs only when the counter doesn't exist yet and starts it from there
 *   (e.g. the number of records already created), so numbering carries on instead of restarting;
 * - skips any number already taken in `Model.field` (a manually typed number) — never a duplicate.
 * Padding is a minimum width, not a cap: after 99999 comes 100000.
 */
export const nextPrefixedNumber = async ({ business, key, prefix, pad = 4, Model = null, field = null, seed = null }) => {
  if (seed && !(await SequenceCounter.exists({ business, key }))) {
    const start = Math.max(0, Math.floor(Number(await seed()) || 0));
    try {
      await SequenceCounter.updateOne({ business, key }, { $max: { sequence: start } }, { upsert: true });
    } catch (err) {
      if (err?.code !== 11000) throw err; // another request created it first — fine
    }
  }
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const counter = await SequenceCounter.findOneAndUpdate(
      { business, key },
      { $inc: { sequence: 1 } },
      { new: true, upsert: true },
    );
    const number = `${prefix}${String(counter.sequence).padStart(pad, "0")}`;
    if (!Model || !field || !(await Model.exists({ business, [field]: number }))) return number;
  }
  throw new Error(`Could not find a free ${prefix} number — check for manually entered numbers`);
};

/**
 * Atomically increments the named counter and returns a formatted sequence string.
 * Safe under concurrent writes — uses findOneAndUpdate with upsert.
 * If the resulting number conflicts with an existing document, jumps past the
 * current max (pass `conflictCheck` to enable this).
 *
 * @param {string} business    - business ObjectId string
 * @param {string} key         - counter key, e.g. "po", "transfer", "receipt"
 * @param {string} prefix      - number prefix, e.g. "PO", "TRF", "RCP"
 * @param {number} padLength   - zero-pad width (default 5)
 * @param {object} [conflictCheck] - { Model, field } to check for existing docs
 */
export const nextSequenceNumber = async (
  business,
  key,
  prefix,
  padLength = 5,
  conflictCheck = null,
) => {
  const counter = await SequenceCounter.findOneAndUpdate(
    { business, key },
    { $inc: { sequence: 1 } },
    { new: true, upsert: true },
  );

  let seq = counter.sequence;

  if (conflictCheck) {
    const { Model, field = key } = conflictCheck;
    const candidate = `${prefix}-${String(seq).padStart(padLength, "0")}`;
    const exists = await Model.exists({ business, [field]: candidate });
    if (exists) {
      const maxDoc = await Model.findOne({ business, [field]: { $regex: `^${prefix}-` } })
        .sort({ [field]: -1 })
        .select(field)
        .lean();
      if (maxDoc) {
        const currentMax = parseInt(String(maxDoc[field]).split("-")[1], 10) || 0;
        if (currentMax >= seq) {
          seq = currentMax + 1;
          await SequenceCounter.findOneAndUpdate(
            { business, key },
            { $max: { sequence: seq } },
            { upsert: true },
          );
        }
      }
    }
  }

  return `${prefix}-${String(seq).padStart(padLength, "0")}`;
};

/**
 * Atomically reserves a contiguous block of `count` sequence numbers in one
 * round trip (single $inc), instead of one findOneAndUpdate per document.
 * Use for bulk-import/batch-create flows where numbers don't need the
 * conflictCheck jump logic.
 */
export const reserveSequenceBlock = async (business, key, prefix, count, padLength = 5) => {
  if (count <= 0) return [];
  const counter = await SequenceCounter.findOneAndUpdate(
    { business, key },
    { $inc: { sequence: count } },
    { new: true, upsert: true },
  );
  const last = counter.sequence;
  const first = last - count + 1;
  const numbers = [];
  for (let seq = first; seq <= last; seq++) {
    numbers.push(`${prefix}-${String(seq).padStart(padLength, "0")}`);
  }
  return numbers;
};
