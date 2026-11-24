// Saving a licence must touch only the licence: it once reset a company's modules, payment
// integration and email profiles because it saved a partially-loaded Company document.
import { describe, it, expect } from "vitest";
import { callController } from "../test/callController.js";
import { routeHandler } from "../test/routeHandler.js";
import { createTestCompany, createTestUser } from "../test/factories.js";
import Company from "../models/Company.js";
import licenceRouter from "./licences.js";

const saveLicence = routeHandler(licenceRouter, "put", "/:companyId");

describe("PUT /api/licences/:companyId", () => {
  it("updates the licence without touching modules, mode or payment settings", async () => {
    const admin = await createTestCompany();
    const customer = await createTestCompany();
    await Company.updateOne({ _id: customer._id }, {
      $set: {
        "modules.propertySale": true, "modules.accounts": true, companyMode: "real_estate_agency",
        "paymentIntegration.coopB2BConfigs": [{ label: "Main" }],
      },
    });
    const before = await Company.findById(customer._id).lean();
    const user = await createTestUser({ company: admin, isSystemAdmin: true });

    const res = await callController(saveLicence, { user, params: { companyId: String(customer._id) }, body: { plan: "internal", maxUsers: 5 } });
    expect(res.statusCode ?? 200).toBe(200);

    const after = await Company.findById(customer._id).lean();
    expect(after.licence.plan).toBe("internal");
    expect(after.licence.maxUsers).toBe(5);
    expect(after.modules).toEqual(before.modules);
    expect(after.companyMode).toBe(before.companyMode);
    expect(after.paymentIntegration).toEqual(before.paymentIntegration);
    expect(after.unitTypes).toEqual(before.unitTypes);
  });
});
