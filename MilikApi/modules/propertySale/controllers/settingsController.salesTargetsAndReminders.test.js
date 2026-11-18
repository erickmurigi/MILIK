// Sales Targets (company-wide revenue goals shown against reportsController.getSalesReport's actual
// figures on the dashboard), the auto-overdue-reminders opt-in switch, and the Sale Agreement Template
// — three small, independent settings added alongside the existing Offer Letter Template.
import { describe, it, expect } from "vitest";
import { callController } from "../../../test/callController.js";
import { createTestCompany, createTestUser } from "../../../test/factories.js";
import { getSettings, updateSalesTargets, updateAutoOverdueReminders, updateSaleAgreementTemplate } from "./settingsController.js";

const setup = async () => {
  const company = await createTestCompany();
  const user = await createTestUser({ company });
  const call = (fn, opts = {}) => callController(fn, { user, ...opts });
  return { call };
};

describe("Sales Targets settings", () => {
  it("defaults to null for a company that never touches it", async () => {
    const { call } = await setup();
    const { payload } = await call(getSettings);
    expect(payload.settings.salesTargets).toMatchObject({ monthlyRevenue: null, annualRevenue: null });
  });

  it("saves both targets", async () => {
    const { call } = await setup();
    const res = await call(updateSalesTargets, { body: { monthlyRevenue: 5_000_000, annualRevenue: 60_000_000 } });
    expect(res.payload.settings.salesTargets).toMatchObject({ monthlyRevenue: 5_000_000, annualRevenue: 60_000_000 });
  });

  it("allows clearing a target back to blank/null", async () => {
    const { call } = await setup();
    await call(updateSalesTargets, { body: { monthlyRevenue: 1_000_000, annualRevenue: 12_000_000 } });
    const res = await call(updateSalesTargets, { body: { monthlyRevenue: "", annualRevenue: 12_000_000 } });
    expect(res.payload.settings.salesTargets).toMatchObject({ monthlyRevenue: null, annualRevenue: 12_000_000 });
  });

  it("rejects a negative target", async () => {
    const { call } = await setup();
    await expect(call(updateSalesTargets, { body: { monthlyRevenue: -5, annualRevenue: "" } })).rejects.toThrow(/non-negative/);
  });
});

describe("Auto Overdue Reminders switch", () => {
  it("defaults to off, auto channel", async () => {
    const { call } = await setup();
    const { payload } = await call(getSettings);
    expect(payload.settings.autoOverdueReminders).toMatchObject({ enabled: false, channel: "auto" });
  });

  it("can be turned on and back off", async () => {
    const { call } = await setup();
    const on = await call(updateAutoOverdueReminders, { body: { enabled: true } });
    expect(on.payload.settings.autoOverdueReminders).toMatchObject({ enabled: true, channel: "auto" });
    const off = await call(updateAutoOverdueReminders, { body: { enabled: false } });
    expect(off.payload.settings.autoOverdueReminders).toMatchObject({ enabled: false });
  });

  it("accepts an explicit channel", async () => {
    const { call } = await setup();
    const res = await call(updateAutoOverdueReminders, { body: { enabled: true, channel: "email" } });
    expect(res.payload.settings.autoOverdueReminders).toMatchObject({ enabled: true, channel: "email" });
  });

  it("rejects a non-boolean value", async () => {
    const { call } = await setup();
    await expect(call(updateAutoOverdueReminders, { body: { enabled: "yes" } })).rejects.toThrow(/true or false/);
  });

  it("rejects an invalid channel", async () => {
    const { call } = await setup();
    await expect(call(updateAutoOverdueReminders, { body: { enabled: true, channel: "carrier_pigeon" } })).rejects.toThrow(/channel must be/);
  });
});

describe("Sale Agreement Template settings", () => {
  it("defaults to an empty body", async () => {
    const { call } = await setup();
    const { payload } = await call(getSettings);
    expect(payload.settings.saleAgreementTemplate).toMatchObject({ body: "" });
  });

  it("saves a custom body containing the required token", async () => {
    const { call } = await setup();
    const res = await call(updateSaleAgreementTemplate, { body: { body: "Dear {buyerName}. {paymentScheduleTable}" } });
    expect(res.payload.settings.saleAgreementTemplate.body).toBe("Dear {buyerName}. {paymentScheduleTable}");
  });

  it("rejects a non-empty template missing the {paymentScheduleTable} placeholder", async () => {
    const { call } = await setup();
    await expect(
      call(updateSaleAgreementTemplate, { body: { body: "Dear {buyerName}, here is the agreement." } })
    ).rejects.toThrow(/\{paymentScheduleTable\}/);
  });

  it("resets to the built-in wording by saving an empty body", async () => {
    const { call } = await setup();
    await call(updateSaleAgreementTemplate, { body: { body: "Dear {buyerName}. {paymentScheduleTable}" } });
    const res = await call(updateSaleAgreementTemplate, { body: { body: "" } });
    expect(res.payload.settings.saleAgreementTemplate).toMatchObject({ body: "" });
  });
});
