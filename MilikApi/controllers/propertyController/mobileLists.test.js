import { describe, it, expect } from "vitest";
import { callController } from "../../test/callController.js";
import { createTestLease, createTestUser } from "../../test/factories.js";
import Tenant from "../../models/Tenant.js";
import { getProperties } from "./property.js";
import { getTenants } from "./tenants.js";

describe("lists the mobile app leans on", () => {
  it("gives pickers the property without its ledger balance", async () => {
    const { company, property, landlord } = await createTestLease({});
    const user = await createTestUser({ company });
    const { payload } = await callController(getProperties, { user, query: { view: "picker", limit: "500" } });
    expect(payload.data).toHaveLength(1);
    expect(payload.data[0]).toMatchObject({ propertyName: property.propertyName, propertyCode: property.propertyCode, status: "active" });
    expect(String(payload.data[0].landlords[0].landlordId)).toBe(String(landlord._id));
    expect(payload.data[0]).not.toHaveProperty("pctrlBalance");
  });

  it("does not answer the with-balance filter from the full list it just worked out", async () => {
    const { company, tenant } = await createTestLease({});
    const user = await createTestUser({ company });
    await Tenant.updateOne({ _id: tenant._id }, { balance: 0 });
    expect((await callController(getTenants, { user, query: { status: "active" } })).payload.data).toHaveLength(1);
    expect((await callController(getTenants, { user, query: { status: "active", hasBalance: "true" } })).payload.data).toHaveLength(0);
  });
});
