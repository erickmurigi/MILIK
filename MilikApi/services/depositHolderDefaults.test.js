import { describe, it, expect } from "vitest";
import { callController } from "../test/callController.js";
import { createTestProperty, createTestTenant, createTestUnit, createTestUser } from "../test/factories.js";
import {
  previewDepositHolderDefault,
  updateDepositHolderDefault,
} from "../controllers/propertyController/companySettings.js";
import { getDepositHolderDefault } from "./depositHolderDefaults.js";
import CompanySettings from "../models/CompanySettings.js";
import Property from "../models/Property.js";
import Tenant from "../models/Tenant.js";
import RentPayment from "../models/RentPayment.js";
import TenantInvoice from "../models/TenantInvoice.js";

const setup = async () => {
  const { tenant: plain, unit, property, company } = await createTestTenant({ depositHeldBy: "Management Company" });
  const { tenant: holding } = await createTestTenant({ unit: (await createTestUnit({ property, company })).unit, property, company, depositHeldBy: "Management Company" });
  const { tenant: invoiced } = await createTestTenant({ unit: (await createTestUnit({ property, company })).unit, property, company, depositHeldBy: "Management Company" });
  const { property: letting } = await createTestProperty({ company, letManage: "Letting", depositHeldBy: "landlord" });
  const user = await createTestUser({ company });

  // holding: 20,000 deposit collected, 5,000 applied -> 15,000 still held by the manager
  await RentPayment.collection.insertMany([
    { business: company._id, tenant: holding._id, isConfirmed: true, isCancelled: false, isReversed: false, reversalOf: null, amount: 20000, allocationSummary: { deposit: 20000 } },
    { business: company._id, tenant: holding._id, isConfirmed: true, isCancelled: false, isReversed: false, reversalOf: null, amount: 5000, paymentMethod: "deposit_applied", allocationSummary: {} },
  ]);
  // invoiced: deposit invoice raised but not paid yet
  await TenantInvoice.collection.insertOne({ business: company._id, tenant: invoiced._id, category: "DEPOSIT_CHARGE", status: "pending", amount: 10000 });

  return { company, user, property, letting, plain, holding, invoiced, unit };
};

describe("deposit holder default", () => {
  it("previews without writing, then applies to properties and safe tenants only", async () => {
    const { company, user, property, letting, plain, holding, invoiced } = await setup();

    const preview = await callController(previewDepositHolderDefault, { user, query: { holder: "landlord" } });
    expect(preview.payload.propertiesToUpdate).toBe(1); // the Letting property is already landlord
    expect(preview.payload.tenantsToUpdate).toBe(1);
    expect(preview.payload.lockedTenants.map((t) => [String(t._id), t.reason, t.depositHeld]).sort()).toEqual([
      [String(holding._id), "deposit_held", 15000],
      [String(invoiced._id), "open_deposit_invoice", 0],
    ].sort());
    expect((await Tenant.findById(plain._id).lean()).depositHeldBy).toBe("Management Company");

    const res = await callController(updateDepositHolderDefault, { user, body: { holder: "landlord" } });
    expect(res.payload).toMatchObject({ depositHolderDefault: "landlord", propertiesUpdated: 1, tenantsUpdated: 1 });

    expect((await CompanySettings.findOne({ company: company._id }).lean()).depositHolderDefault).toBe("landlord");
    expect(await getDepositHolderDefault(company._id)).toBe("landlord");
    expect((await Property.findById(property._id).lean()).depositHeldBy).toBe("landlord");
    expect((await Property.findById(letting._id).lean()).depositHeldBy).toBe("landlord");
    expect((await Tenant.findById(plain._id).lean()).depositHeldBy).toBe("Landlord");
    expect((await Tenant.findById(holding._id).lean()).depositHeldBy).toBe("Management Company");
    expect((await Tenant.findById(invoiced._id).lean()).depositHeldBy).toBe("Management Company");
  });

  it("keeps pure Letting properties with the landlord when switching back", async () => {
    const { user, property, letting, plain } = await setup();
    await callController(updateDepositHolderDefault, { user, body: { holder: "landlord" } });
    await callController(updateDepositHolderDefault, { user, body: { holder: "propertyManager" } });
    expect((await Property.findById(property._id).lean()).depositHeldBy).toBe("propertyManager");
    expect((await Property.findById(letting._id).lean()).depositHeldBy).toBe("landlord");
    expect((await Tenant.findById(plain._id).lean()).depositHeldBy).toBe("Management Company");
  });

  it("rejects an unknown holder", async () => {
    const { user } = await setup();
    await expect(callController(updateDepositHolderDefault, { user, body: { holder: "agent" } })).rejects.toMatchObject({ status: 400 });
  });
});
