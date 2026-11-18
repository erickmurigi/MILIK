// calcChargeAmount (Phileo spec 3.2: "Calculate charges automatically from rules") and the
// allowTBA relaxation in sanitizeAdditionalCharges. Pure-function tests, no DB/controller needed.
import { describe, it, expect } from "vitest";
import { calcChargeAmount, sanitizeAdditionalCharges } from "./chargeTypes.js";

describe("calcChargeAmount", () => {
  it("fixed (the default, and every charge type that existed before this feature) never suggests anything", () => {
    expect(calcChargeAmount({ calcMethod: "fixed" }, { price: 1_000_000, size: 100, monthlyServiceCharge: 4_500 })).toBeNull();
    expect(calcChargeAmount({ calcMethod: "fixed", calcValue: 5 }, { price: 1_000_000 })).toBeNull();
    // no calcMethod at all — every charge type row created before this feature shipped
    expect(calcChargeAmount({}, { price: 1_000_000 })).toBeNull();
    expect(calcChargeAmount(undefined, { price: 1_000_000 })).toBeNull();
  });

  it("percentage_of_price", () => {
    expect(calcChargeAmount({ calcMethod: "percentage_of_price", calcValue: 2 }, { price: 1_000_000 })).toBe(20_000);
    expect(calcChargeAmount({ calcMethod: "percentage_of_price", calcValue: 2 }, { price: null })).toBeNull();
  });

  it("per_area", () => {
    expect(calcChargeAmount({ calcMethod: "per_area", calcValue: 150 }, { size: 80 })).toBe(12_000);
    expect(calcChargeAmount({ calcMethod: "per_area", calcValue: 150 }, { size: null })).toBeNull();
  });

  it("monthly_fee_multiple — the exact spec example: Service Charge Deposit = monthly fee × 3, fee 4,500 -> 13,500", () => {
    expect(calcChargeAmount({ calcMethod: "monthly_fee_multiple", calcValue: 3 }, { monthlyServiceCharge: 4_500 })).toBe(13_500);
    expect(calcChargeAmount({ calcMethod: "monthly_fee_multiple", calcValue: 3 }, { monthlyServiceCharge: null })).toBeNull();
  });

  it("a calcValue that isn't a finite number never suggests anything, regardless of method", () => {
    expect(calcChargeAmount({ calcMethod: "percentage_of_price", calcValue: null }, { price: 1_000_000 })).toBeNull();
    expect(calcChargeAmount({ calcMethod: "percentage_of_price", calcValue: "" }, { price: 1_000_000 })).toBeNull();
  });
});

describe("sanitizeAdditionalCharges — allowTBA", () => {
  const byCode = (rows) => new Map(rows.map((r) => [r.code, r]));

  it("a charge type with allowTBA defaults a blank amount to 0 instead of rejecting it", () => {
    const types = byCode([{ code: "survey_fee", name: "Survey Fee", allowTBA: true }]);
    const { charges, error } = sanitizeAdditionalCharges([{ chargeType: "survey_fee" }], types);
    expect(error).toBeUndefined();
    expect(charges).toEqual([{ chargeType: "survey_fee", label: "Survey Fee", amount: 0 }]);
  });

  it("a charge type WITHOUT allowTBA still rejects a blank amount — unchanged, default behavior", () => {
    const types = byCode([{ code: "water_deposit", name: "Water Deposit" }]);
    const { error } = sanitizeAdditionalCharges([{ chargeType: "water_deposit" }], types);
    expect(error).toMatch(/Invalid amount/);
  });

  it("allowTBA doesn't force 0 when a real amount is given", () => {
    const types = byCode([{ code: "survey_fee", name: "Survey Fee", allowTBA: true }]);
    const { charges } = sanitizeAdditionalCharges([{ chargeType: "survey_fee", amount: 15_000 }], types);
    expect(charges[0].amount).toBe(15_000);
  });
});
