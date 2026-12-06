// Property Sales Setup writes (types, commission/accounting defaults, templates) used to need only the
// module enabled — a View only user could change them. Writes now need sale-settings.update or company
// setup rights; reads stay open to module users.
import { describe, it, expect } from "vitest";
import { createTestCompany, createTestUser } from "../../../test/factories.js";
import { requireSaleSettingsWrite } from "./settings.js";

const run = (method, user) => new Promise((resolve) => {
  requireSaleSettingsWrite({ method, user, headers: {}, query: {}, body: {}, params: {} }, {}, (err) => resolve(err || null));
});

const salesUser = async (company, level, overrides = {}) => ({
  ...(await createTestUser({ company, adminAccess: false })),
  moduleAccess: { propertySale: level },
  permissions: {},
  ...overrides,
});

describe("sale settings write gate", () => {
  it("rejects a View only sales user on a write, allows the read", async () => {
    const company = await createTestCompany({ modules: { propertySale: true } });
    const viewer = await salesUser(company, "View only");
    expect((await run("PUT", viewer))?.status).toBe(403);
    expect((await run("POST", viewer))?.status).toBe(403);
    expect(await run("GET", viewer)).toBeNull();
  });

  it("lets a company admin write", async () => {
    const company = await createTestCompany({ modules: { propertySale: true } });
    const admin = await createTestUser({ company });
    expect(await run("PUT", admin)).toBeNull();
  });

  it("lets a setupAccess user write even with View only on the module", async () => {
    const company = await createTestCompany({ modules: { propertySale: true } });
    const setup = await salesUser(company, "View only", { setupAccess: true });
    expect(await run("DELETE", setup)).toBeNull();
  });

  it("Full access passes unless sale-settings.update is explicitly denied; View only passes with an explicit grant", async () => {
    const company = await createTestCompany({ modules: { propertySale: true } });
    expect(await run("PUT", await salesUser(company, "Full access"))).toBeNull();
    const denied = await salesUser(company, "Full access", { permissions: { "sale-settings": { update: false } } });
    expect((await run("PUT", denied))?.status).toBe(403);
    const granted = await salesUser(company, "View only", { permissions: { "sale-settings": { update: true } } });
    expect(await run("PUT", granted)).toBeNull();
  });
});
