import { describe, it, expect } from "vitest";
import { callController } from "../test/callController.js";
import { createTestTenant, createTestUser, createTestChartOfAccounts } from "../test/factories.js";
import { getTenantOpeningInvoices, postTenantOpeningInvoices } from "../controllers/propertyController/tenantInvoices.js";
import { proration } from "./tenantOpeningInvoices.js";
import TenantInvoice from "../models/TenantInvoice.js";

// Moved in on 18 Dec 2026, Nairobi time (stored as 21:00 UTC on the 17th, as the web sends it)
const MOVE_IN = new Date(Date.UTC(2026, 11, 17, 21));

const setup = async () => {
  const { tenant, unit, company } = await createTestTenant({});
  await createTestChartOfAccounts(company._id);
  tenant.set({
    rent: 31000, moveInDate: MOVE_IN, depositAmount: 31000, depositHeldBy: "Management Company",
    utilities: [{ utility: "Water", utilityLabel: "Water", unitCharge: 500 }, { utility: "Garbage", utilityLabel: "Garbage", unitCharge: 300, isIncluded: true }],
    otherDeposits: [{ depositType: "Key Deposit", amount: 1000, refundable: true }],
  });
  await tenant.save();
  const user = await createTestUser({ company });
  return { tenant, unit, company, user };
};

describe("tenant opening invoices", () => {
  it("prorates from the Nairobi move-in day", () => {
    expect(proration({ moveInDate: MOVE_IN, rent: 31000 })).toEqual({ daysInMonth: 31, remainingDays: 14, proratedAmount: 14000 });
    expect(proration({ moveInDate: new Date(Date.UTC(2026, 10, 30, 21)), rent: 30000 })).toBeNull(); // 1 Dec in Nairobi
  });

  it("previews rent, billed utilities and deposits", async () => {
    const { tenant, user } = await setup();
    const { payload } = await callController(getTenantOpeningInvoices, { user, params: { tenantId: String(tenant._id) } });
    expect(payload.data.items.map((i) => [i.key, i.amount])).toEqual([
      ["rent", 14000], ["utility", 500], ["deposit", 31000], ["other_deposit_0", 1000],
    ]);
  });

  it("posts the chosen invoices like the web did, and never twice", async () => {
    const { tenant, user, unit } = await setup();
    const post = (keys, firstMonthRent) => callController(postTenantOpeningInvoices, {
      user, params: { tenantId: String(tenant._id) }, body: { keys, ...(firstMonthRent != null ? { firstMonthRent } : {}) },
    });
    const res = await post(["rent", "utility", "deposit", "other_deposit_0"], 13500);
    expect(res.statusCode).toBeLessThan(300);

    const rows = await TenantInvoice.find({ tenant: tenant._id }).sort({ amount: 1 }).lean();
    const byKey = Object.fromEntries(rows.map((r) => [r.metadata?.billItemKey, r]));
    expect(Object.keys(byKey).sort()).toEqual(["deposit:key_deposit", "deposit:security", "rent", "utility:water"]);
    expect(byKey.rent.amount).toBe(13500);
    expect(byKey.rent.description).toBe(`Dec/26 Rent - ${unit.unitNumber}`);
    expect(byKey.rent.invoiceDate.toISOString()).toBe("2026-11-30T21:00:00.000Z"); // 1 Dec, midnight Nairobi
    expect(byKey["utility:water"].description).toBe("Dec/26 Water");
    expect(byKey["deposit:security"].category).toBe("DEPOSIT_CHARGE");
    expect(byKey["deposit:key_deposit"].metadata.sourceTransactionType).toBe("tenant_onboarding");

    await expect(post(["rent", "deposit"])).rejects.toMatchObject({ status: 409 });
    expect(await TenantInvoice.countDocuments({ tenant: tenant._id })).toBe(4);
  });
});
