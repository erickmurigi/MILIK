// Shared validation for SaleOffer.additionalCharges / SaleDeal.additionalCharges — the company-defined
// extra financial obligations (Water Deposit, Survey Fee, etc.) that ride alongside a deal's own
// purchase price (offerAmount/agreedPrice, untouched by any of this). See SaleSettings.js's
// chargeTypeSchema for where these are configured.
import SaleSettings from "../models/SaleSettings.js";
import { round2 } from "../../../utils/math.js";

// Reserved — this obligation is always the deal/offer's own price field, never a configured charge
// type row. Kept in sync with settingsController.js's own copy of this same constant.
export const RESERVED_CHARGE_TYPE_CODE = "purchase_price";

// Reserved — a payment that exceeds every current obligation (purchase price remaining + all
// additionalCharges remaining) allocates the excess here instead of being blocked. Tracked exactly
// like any other charge type (sumPaidByChargeType, the GL posting loop) but has no cap of its own and
// is never a configured SaleSettings.saleChargeTypes row — same reserved-code treatment as
// RESERVED_CHARGE_TYPE_CODE, just at the opposite end (overflow, not the deal's own price).
export const UNAPPLIED_CHARGE_TYPE_CODE = "unapplied";

// Every charge type the business has ever created, active or archived — archived is "hidden from the
// picker for NEW rows" (enforced by the frontend), not "no longer valid data": an existing deal/payment
// that already references an archived code must keep working exactly as before, forever, the same way
// an archived pipeline stage or lead source never invalidates an existing lead that already used it.
export const loadChargeTypesByCode = async (business) => {
  const settings = await SaleSettings.findOne({ business }).select("saleChargeTypes").lean();
  return new Map((settings?.saleChargeTypes || []).map((c) => [c.code, c]));
};

// Validates and normalizes a raw additionalCharges array against the business's known charge types.
// Returns { charges } on success (charges is always an array, even if empty) or { error } on failure.
// `rawCharges === undefined` (the field wasn't part of this update at all) returns {} — the caller
// should leave the existing value untouched in that case, same convention as every other optional
// field in sanitizeOfferBody/sanitizeDealBody.
export const sanitizeAdditionalCharges = (rawCharges, chargeTypesByCode) => {
  if (rawCharges === undefined) return {};
  if (!Array.isArray(rawCharges)) return { error: "additionalCharges must be a list" };

  const seen = new Set();
  const charges = [];
  for (const row of rawCharges) {
    const chargeType = String(row?.chargeType || "").trim();
    if (!chargeType) return { error: "Each additional charge needs a chargeType" };
    if (chargeType === RESERVED_CHARGE_TYPE_CODE) {
      return { error: `"${RESERVED_CHARGE_TYPE_CODE}" can't be used as an additional charge — it's always the deal's own price` };
    }
    if (seen.has(chargeType)) return { error: `Charge type "${chargeType}" is listed more than once` };
    const def = chargeTypesByCode.get(chargeType);
    if (!def) return { error: `Unknown charge type "${chargeType}" — add it in Settings first` };
    // A charge type marked allowTBA ("To be advised") may be left blank on a new offer/deal — it's
    // simply 0 (no obligation yet) until someone fills in the real amount later by editing
    // additionalCharges as normal, the same generic path every other edit already goes through.
    const amountBlank = row?.amount === "" || row?.amount === null || row?.amount === undefined;
    const amount = amountBlank && def.allowTBA ? 0 : Number(row?.amount);
    if (!Number.isFinite(amount) || amount < 0) return { error: `Invalid amount for "${def.name}"` };
    seen.add(chargeType);
    charges.push({ chargeType, label: String(row?.label || def.name).trim(), amount });
  }
  return { charges };
};

// Suggested amount for a charge type on a new offer/deal, given its calcMethod/calcValue (a
// SaleSettings.saleChargeTypes row) and the relevant listing/offer context. Returns null when there's
// nothing to suggest — calcMethod is "fixed" (no rule at all) or a required input is missing (e.g.
// per_area with no size on the listing) — the caller leaves the amount for staff to type by hand,
// identical to this feature not existing.
// null/undefined/"" all mean "not provided" — distinct from a genuine 0, which IS a usable input
// (Number.isFinite(Number(null)) is true in JS, since Number(null) === 0, so this can't be a bare
// Number.isFinite(Number(v)) check or a missing field would silently compute as if it were zero).
const providedNumber = (v) => (v === null || v === undefined || v === "" ? null : (Number.isFinite(Number(v)) ? Number(v) : null));

export const calcChargeAmount = (def, { price, size, monthlyServiceCharge } = {}) => {
  const value = providedNumber(def?.calcValue);
  if (!def || value === null) return null;
  switch (def.calcMethod) {
    case "percentage_of_price": {
      const p = providedNumber(price);
      return p === null ? null : round2((p * value) / 100);
    }
    case "per_area": {
      const s = providedNumber(size);
      return s === null ? null : round2(s * value);
    }
    case "monthly_fee_multiple": {
      const m = providedNumber(monthlyServiceCharge);
      return m === null ? null : round2(m * value);
    }
    case "fixed":
    default:
      return null;
  }
};

// Validates a SalePayment's `allocations` against the DEAL'S OWN additionalCharges (not the full
// company catalogue — only what this specific deal actually has agreed to) plus the always-valid
// "purchase_price". Returns {} when rawAllocations wasn't sent at all (the caller keeps today's
// single-lump-sum-against-the-price behavior, unchanged), { allocations } on success, or { error }.
export const sanitizePaymentAllocations = (rawAllocations, amount, dealAdditionalCharges = []) => {
  if (rawAllocations === undefined) return {};
  if (!Array.isArray(rawAllocations) || !rawAllocations.length) return { error: "allocations must be a non-empty list" };

  const chargeByType = new Map(dealAdditionalCharges.map((c) => [c.chargeType, c]));
  const seen = new Set();
  let sum = 0;
  const allocations = [];
  for (const row of rawAllocations) {
    const chargeType = String(row?.chargeType || "").trim();
    const lineAmount = Number(row?.amount);
    if (!chargeType) return { error: "Each allocation needs a chargeType" };
    if (chargeType !== RESERVED_CHARGE_TYPE_CODE && chargeType !== UNAPPLIED_CHARGE_TYPE_CODE && !chargeByType.has(chargeType)) {
      return { error: `"${chargeType}" is not a charge on this deal` };
    }
    if (!Number.isFinite(lineAmount) || lineAmount <= 0) return { error: `Invalid allocation amount for "${chargeType}"` };
    if (seen.has(chargeType)) return { error: `"${chargeType}" is allocated more than once` };
    seen.add(chargeType);
    sum = round2(sum + lineAmount);
    allocations.push({ chargeType, amount: lineAmount });
  }
  if (Math.abs(sum - Number(amount)) > 0.01) {
    return { error: `Allocations (KES ${sum.toLocaleString()}) must add up to the payment amount (KES ${Number(amount).toLocaleString()})` };
  }
  return { allocations };
};

// A charge type's agreed cap on a specific deal — agreedPrice for "purchase_price", or the matching
// additionalCharges row's amount (0 if the deal has no such charge — sanitizePaymentAllocations
// already prevents a NEW payment from allocating to one the deal doesn't have).
export const chargeCapForDeal = (chargeType, deal) =>
  chargeType === RESERVED_CHARGE_TYPE_CODE
    ? deal.agreedPrice
    : chargeType === UNAPPLIED_CHARGE_TYPE_CODE
      ? Infinity
      : (deal.additionalCharges || []).find((c) => c.chargeType === chargeType)?.amount || 0;

export const chargeLabelForDeal = (chargeType, deal) =>
  chargeType === RESERVED_CHARGE_TYPE_CODE
    ? "Purchase Price"
    : chargeType === UNAPPLIED_CHARGE_TYPE_CODE
      ? "Unapplied / Advance Credit"
      : (deal.additionalCharges || []).find((c) => c.chargeType === chargeType)?.label || chargeType;

// Shared by offersController.js/dealsController.js: validates `rawAdditionalCharges` (a DB lookup is
// needed, so this can't live inside either controller's sync sanitize*Body) and, on success, sets
// `body.additionalCharges` in place. Returns an error string, or null on success / when the field
// wasn't part of this request at all.
export const applyAdditionalCharges = async (body, rawAdditionalCharges, business) => {
  if (rawAdditionalCharges === undefined) return null;
  const chargeTypesByCode = await loadChargeTypesByCode(business);
  const { charges, error } = sanitizeAdditionalCharges(rawAdditionalCharges, chargeTypesByCode);
  if (error) return error;
  body.additionalCharges = charges;
  return null;
};
