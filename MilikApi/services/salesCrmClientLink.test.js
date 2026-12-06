import { describe, it, expect, beforeEach } from "vitest";
import Company from "../models/Company.js";
import Client from "../modules/clients/models/Client.js";
import { createTestCompany } from "../test/factories.js";
import { ensureClientForProviderBuyer, resetSalesCrmProviderCache } from "./salesCrmClientLink.js";

describe("Sales CRM → Contract Management client link", () => {
  beforeEach(() => resetSalesCrmProviderCache());

  it("creates a client for a new provider buyer, and fills in missing details on an existing one without overwriting", async () => {
    const provider = await createTestCompany();
    await Company.updateOne({ _id: provider._id }, { $set: { isLicenceProvider: true } });

    const created = await ensureClientForProviderBuyer({ business: provider._id, fullName: "Acme Ltd", email: "Ops@Acme.co", phone: "", buyerNumber: "B-1" });
    expect(created.email).toBe("ops@acme.co");
    expect(created.status).toBe("prospect");

    // same buyer later gains a phone (e.g. a lead converted onto it): matched by email, phone filled in
    await ensureClientForProviderBuyer({ business: provider._id, fullName: "Acme Limited", email: "ops@acme.co", phone: "0712345678" });
    const clients = await Client.find({ business: provider._id }).lean();
    expect(clients).toHaveLength(1);
    expect(clients[0].phone).toBeTruthy();
    expect(clients[0].name).toBe("Acme Ltd"); // existing details are never overwritten
  });

  it("leaves other companies' buyers alone", async () => {
    const provider = await createTestCompany();
    await Company.updateOne({ _id: provider._id }, { $set: { isLicenceProvider: true } });
    const other = await createTestCompany();
    expect(await ensureClientForProviderBuyer({ business: other._id, fullName: "X", email: "x@y.co" })).toBeNull();
    expect(await Client.countDocuments({ business: other._id })).toBe(0);
  });
});
