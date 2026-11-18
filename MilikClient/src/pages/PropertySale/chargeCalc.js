// Mirrors MilikApi's chargeTypes.js calcChargeAmount exactly (same methods, same rounding) — a
// client-side suggestion only, so a charge type's amount can auto-fill as the staff picks it without
// a round trip. The backend never trusts this value; it only ever stores whatever amount is actually
// submitted, so a mismatch here is cosmetic, never a correctness issue.
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

// null/undefined/"" all mean "not provided" — distinct from a genuine 0, which IS a usable input
// (Number.isFinite(Number(null)) is true in JS, since Number(null) === 0, so this can't be a bare
// Number.isFinite(Number(v)) check or a missing field would silently compute as if it were zero).
const providedNumber = (v) => (v === null || v === undefined || v === "" ? null : (Number.isFinite(Number(v)) ? Number(v) : null));

// `def` is a SaleSettings.saleChargeTypes row ({ calcMethod, calcValue, ... }). `price`/`size`/
// `monthlyServiceCharge` come from the listing/offer currently being edited. Returns null when
// there's nothing to suggest (calcMethod "fixed", or a required input is missing) — the caller leaves
// the amount for staff to type by hand, identical to this feature not existing.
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
