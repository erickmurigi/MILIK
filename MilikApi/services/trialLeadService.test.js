import { describe, it, expect, beforeEach } from "vitest";
import mongoose from "mongoose";
import TrialRequest from "../models/TrialRequest.js";
import SaleLead from "../modules/propertySale/models/SaleLead.js";
import SaleSettings from "../modules/propertySale/models/SaleSettings.js";
import SaleBuyer from "../modules/propertySale/models/SaleBuyer.js";
import Client from "../modules/clients/models/Client.js";
import { createTestCompany } from "../test/factories.js";
import { syncTrialRequestsToLeads } from "./trialLeadService.js";
import { ensureClientForProviderBuyer, resetSalesCrmProviderCache } from "./salesCrmClientLink.js";

const stage = (name, order) => ({ _id: new mongoose.Types.ObjectId(), name, order, isActive: true });

describe("website trial requests → Sales CRM leads", () => {
  let provider;
  beforeEach(async () => {
    provider = await createTestCompany({ isLicenceProvider: true });
    await SaleSettings.create({
      business: provider._id,
      pipelineStages: ["New", "Contacted", "Demo Booked", "Demo Done", "Proposal Sent", "Negotiating", "Converted", "Lost"].map(stage),
    });
  });

  it("creates one lead per person, maps old demo statuses, merges repeats, and is safe to re-run", async () => {
    await TrialRequest.create([
      { name: "Jane Wanjiru", email: "jane@acme.co.ke", phone: "0712345678", company: "Acme Homes", selectedModules: ["property_management"], portfolioSize: "120 units", city: "Nairobi" },
      { name: "Demo Person", email: "demo@x.co.ke", phone: "0722000000", company: "X Ltd" },
    ]);
    // the old demo flow wrote statuses outside the current enum
    await TrialRequest.collection.updateOne({ email: "demo@x.co.ke" }, { $set: { status: "demo_started" } });

    const first = await syncTrialRequestsToLeads();
    expect(first).toEqual({ created: 2, merged: 0 });

    const jane = await SaleLead.findOne({ email: "jane@acme.co.ke" }).lean();
    expect(jane.source).toBe("website_trial");
    expect(jane.status).toBe("new");
    expect(jane.purchaseRequirements).toBe("Property Management");
    expect(jane.notes).toContain("Acme Homes");
    expect(jane.nextFollowUpDate).toBeTruthy();
    expect((await SaleLead.findOne({ email: "demo@x.co.ke" }).lean()).status).toBe("demo_done");

    // nothing new on a second run
    expect(await syncTrialRequestsToLeads()).toEqual({ created: 0, merged: 0 });

    // same phone, different email → folded into Jane's lead
    await TrialRequest.create({ name: "Jane W", email: "jane.w@gmail.com", phone: "+254712345678", company: "Acme Homes" });
    expect(await syncTrialRequestsToLeads()).toEqual({ created: 0, merged: 1 });
    expect(await SaleLead.countDocuments({ business: provider._id })).toBe(2);

    // the website form sent again by the same email → a note on the existing lead
    const t = await TrialRequest.findOne({ email: "jane@acme.co.ke" }).lean();
    await syncTrialRequestsToLeads({ trialIds: [t._id], resubmitted: true });
    expect((await SaleLead.findOne({ email: "jane@acme.co.ke" }).lean()).notes).toMatch(/Requested a trial again/);
  });

  it("falls back to built-in stages when the company has none configured", async () => {
    await SaleSettings.updateOne({ business: provider._id }, { $set: { pipelineStages: [] } });
    await TrialRequest.create({ name: "Old Demo", email: "old@demo.co.ke", phone: "0733000000" });
    await TrialRequest.collection.updateOne({ email: "old@demo.co.ke" }, { $set: { status: "demo_started" } });
    await syncTrialRequestsToLeads();
    expect((await SaleLead.findOne({ email: "old@demo.co.ke" }).lean()).status).toBe("demo_done");
  });
});

describe("Sales CRM buyer → Contract Management client (licence provider only)", () => {
  beforeEach(() => resetSalesCrmProviderCache());

  it("creates a prospect client for a provider buyer, matches an existing one, and ignores other companies", async () => {
    const provider = await createTestCompany({ isLicenceProvider: true });
    const other = await createTestCompany();

    const buyer = { business: provider._id, fullName: "Acme Homes", email: "Ops@Acme.co.ke", phone: "0712345678", buyerNumber: "BYR-00001" };
    const client = await ensureClientForProviderBuyer(buyer);
    expect(client.status).toBe("prospect");
    expect(client.email).toBe("ops@acme.co.ke");
    expect(client.clientCode).toMatch(/^CLT-/);

    const again = await ensureClientForProviderBuyer({ ...buyer, email: "", phone: "+254712345678" });
    expect(String(again._id)).toBe(String(client._id));

    expect(await ensureClientForProviderBuyer({ ...buyer, business: other._id, email: "z@z.co.ke" })).toBeNull();
    expect(await Client.countDocuments({ business: other._id })).toBe(0);
  });

  it("runs automatically when a provider buyer is saved", async () => {
    const provider = await createTestCompany({ isLicenceProvider: true });
    await SaleBuyer.create({ business: provider._id, buyerNumber: "BYR-00009", fullName: "Hook Test Ltd", phone: "0799000000" });
    let found = null;
    for (let i = 0; i < 40 && !found; i += 1) {
      found = await Client.findOne({ business: provider._id, name: "Hook Test Ltd" }).lean();
      if (!found) await new Promise((r) => setTimeout(r, 50));
    }
    expect(found?.status).toBe("prospect");
  });
});
