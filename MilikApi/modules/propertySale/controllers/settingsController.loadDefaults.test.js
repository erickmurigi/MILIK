// loadDefaults seeds a settings collection with sensible starter rows the first time a company
// touches it. Customer Types is the newest seedable collection (Investor / End User / Agent) —
// this proves it seeds correctly and still refuses to re-seed once rows already exist.
import { describe, it, expect } from "vitest";
import { callController } from "../../../test/callController.js";
import { createTestCompany, createTestUser } from "../../../test/factories.js";
import { getSettings, loadDefaults } from "./settingsController.js";

const setup = async () => {
  const company = await createTestCompany();
  const user = await createTestUser({ company });
  const call = (fn, opts = {}) => callController(fn, { user, ...opts });
  return { call };
};

describe("loadDefaults: customer-types", () => {
  it("seeds Investor / End User / Agent for a company with no customer types yet", async () => {
    const { call } = await setup();
    const res = await call(loadDefaults, { params: { collection: "customer-types" } });
    expect(res.statusCode).toBe(200);
    const names = res.payload.settings.customerTypes.map((c) => c.name);
    expect(names).toEqual(["Investor", "End User", "Agent"]);
    expect(res.payload.settings.customerTypes.every((c) => c.isActive)).toBe(true);

    const { payload } = await call(getSettings);
    expect(payload.settings.customerTypes.map((c) => c.name)).toEqual(["Investor", "End User", "Agent"]);
  });

  it("rejects re-seeding once the company already has customer types", async () => {
    const { call } = await setup();
    await call(loadDefaults, { params: { collection: "customer-types" } });
    await expect(
      call(loadDefaults, { params: { collection: "customer-types" } })
    ).rejects.toThrow(/already has entries/i);
  });

  it("rejects an unknown collection key", async () => {
    const { call } = await setup();
    await expect(
      call(loadDefaults, { params: { collection: "not-a-real-collection" } })
    ).rejects.toThrow(/unknown collection/i);
  });
});
