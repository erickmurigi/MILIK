import SequenceCounter from "../models/SequenceCounter.js";

// Normalizes a company-configured document prefix: uppercase, letters/digits only, falls back to the
// system default if blank/invalid. Mirrors the equivalent private helper in clientSequenceService.js.
export const cleanPrefix = (prefix, fallback) =>
  String(prefix || fallback).trim().toUpperCase().replace(/[^A-Z0-9]/g, "") || fallback;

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
