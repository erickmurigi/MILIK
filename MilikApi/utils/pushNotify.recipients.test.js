// Payment notifications go to everyone who can see Property Management in the company. Company
// admins see it without their module ticks being set, so they were never notified; Milik's own
// admins (superAdminAccess) can open every client and must stay out.
import { describe, it, expect } from "vitest";
import { resolveUsersWithModuleAccess } from "./pushNotify.js";
import { createTestCompany, createTestUser } from "../test/factories.js";
import User from "../models/User.js";

describe("resolveUsersWithModuleAccess", () => {
  it("includes ticked users and company admins, not Milik admins or other companies", async () => {
    const company = await createTestCompany();
    const other = await createTestCompany();
    const ticked = await createTestUser({ company, adminAccess: false });
    await User.updateOne({ _id: ticked.id }, { $set: { "moduleAccess.propertyMgmt": "Full access" } });
    const companyAdmin = await createTestUser({ company, adminAccess: true });
    const plain = await createTestUser({ company, adminAccess: false });
    const milikAdmin = await createTestUser({ company, adminAccess: true, superAdminAccess: true });
    const otherAdmin = await createTestUser({ company: other, adminAccess: true });

    const ids = await resolveUsersWithModuleAccess(company._id, "propertyMgmt");
    expect(ids).toContain(ticked.id);
    expect(ids).toContain(companyAdmin.id);
    expect(ids).not.toContain(plain.id);
    expect(ids).not.toContain(milikAdmin.id);
    expect(ids).not.toContain(otherAdmin.id);
  });
});
