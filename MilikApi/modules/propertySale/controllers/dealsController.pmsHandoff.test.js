import { describe, it, expect } from "vitest";
import { callController } from "../../../test/callController.js";
import { createTestCompany, createTestUser, createTestProperty } from "../../../test/factories.js";
import SaleProject from "../models/SaleProject.js";
import SaleListing from "../models/SaleListing.js";
import SaleBuyer from "../models/SaleBuyer.js";
import SaleDeal from "../models/SaleDeal.js";
import SalePayment from "../models/SalePayment.js";
import SaleSettings from "../models/SaleSettings.js";
import Unit from "../../../models/Unit.js";
import Tenant from "../../../models/Tenant.js";
import Lease from "../../../models/Lease.js";
import CompanySettings from "../../../models/CompanySettings.js";
import { closeDeal } from "./dealsController.js";
import { handlePmsHandoffOnDealClose } from "../services/pmsHandoffService.js";

let seq = 0;

// closeDeal fires the PMS handoff in the background (never blocks or fails the deal-close
// response — see dealsController.js) — tests that assert on its result have to wait for it.
const waitFor = async (check, { timeout = 3000, interval = 25 } = {}) => {
  const start = Date.now();
  for (;;) {
    const result = await check();
    if (result) return result;
    if (Date.now() - start > timeout) throw new Error("waitFor timed out");
    await new Promise((r) => setTimeout(r, interval));
  }
};

const setup = async ({ pmsHandoffEnabled = false } = {}) => {
  const company = await createTestCompany({ modules: { propertySale: true } });
  const user = await createTestUser({ company });
  const business = company._id;
  await SaleSettings.create({ business, pmsHandoffEnabled });
  const { property } = await createTestProperty({ company });
  const project = await SaleProject.create({
    business,
    projectNumber: `PRJ-${++seq}`,
    name: `Project ${seq}`,
    pmsProperty: pmsHandoffEnabled ? property._id : null,
  });
  const n = ++seq;
  const listing = await SaleListing.create({
    business,
    listingNumber: `L-${n}`,
    title: `Unit ${n}`,
    askingPrice: 1_000_000,
    project: project._id,
    unitNumber: `U${n}`,
    propertyType: "Apartment",
    status: "under_contract",
  });
  const buyer = await SaleBuyer.create({
    business, buyerNumber: `B-${n}`, fullName: `Buyer ${n}`, phone: "0700000000", email: `b${n}@example.com`,
  });
  const deal = await SaleDeal.create({
    business, dealNumber: `DL-${n}`, listing: listing._id, buyer: buyer._id, agreedPrice: 1_000_000, status: "active",
  });
  await SalePayment.create({ business, paymentNumber: `P-${n}`, deal: deal._id, amount: 1_000_000, status: "paid" });
  return { business, user, property, project, listing, buyer, deal };
};

describe("PMS handoff on deal close", () => {
  it("is a no-op when pmsHandoffEnabled is false (default) — zero behavior change", async () => {
    const { business, user, deal, listing } = await setup({ pmsHandoffEnabled: false });
    const res = await callController(closeDeal, { user, params: { id: String(deal._id) }, body: {} });
    expect(res.statusCode).toBe(200);
    expect(await Unit.countDocuments({ business })).toBe(0);
    expect(await Tenant.countDocuments({ business })).toBe(0);
    expect((await SaleListing.findById(listing._id).lean()).pmsTenant).toBeNull();
  });

  it("is a no-op when the project has no PMS property linked, even if the company has it enabled", async () => {
    const { business, user, deal, listing } = await setup({ pmsHandoffEnabled: true });
    await SaleProject.updateOne({ _id: (await SaleListing.findById(listing._id)).project }, { pmsProperty: null });
    await callController(closeDeal, { user, params: { id: String(deal._id) }, body: {} });
    expect(await Unit.countDocuments({ business })).toBe(0);
    expect((await SaleListing.findById(listing._id).lean()).pmsTenant).toBeNull();
  });

  it("creates a rent-free PMS tenant on the linked unit, ends its auto-created lease, and sets pmsTenant", async () => {
    const { business, user, property, deal, listing, buyer } = await setup({ pmsHandoffEnabled: true });

    const res = await callController(closeDeal, { user, params: { id: String(deal._id) }, body: {} });
    expect(res.statusCode).toBe(200);

    const updatedListing = await waitFor(async () => {
      const l = await SaleListing.findById(listing._id).lean();
      return l.pmsTenant ? l : null;
    });

    const unit = await Unit.findOne({ business, property: property._id, unitNumber: listing.unitNumber }).lean();
    expect(unit).toBeTruthy();
    expect(unit.rent).toBe(0);
    expect(unit.deposit).toBe(0);
    expect(unit.status).toBe("occupied"); // never owner_occupied — see decision in pmsHandoffService.js

    const tenant = await Tenant.findById(updatedListing.pmsTenant).lean();
    expect(tenant).toBeTruthy();
    expect(tenant.rent).toBe(0);
    expect(tenant.name).toBe(buyer.fullName);
    expect(String(tenant.unit)).toBe(String(unit._id));

    // No active Lease — this is what keeps autoRentInvoicingService from ever billing them rent.
    const activeLeases = await Lease.find({ business, tenant: tenant._id, status: "active" }).lean();
    expect(activeLeases).toHaveLength(0);
    const terminatedLeases = await Lease.find({ business, tenant: tenant._id, status: "terminated" }).lean();
    expect(terminatedLeases.length).toBeGreaterThan(0);
  });

  it("registers the listing's propertyType into CompanySettings.unitTypes when not already configured", async () => {
    const { business, user, deal } = await setup({ pmsHandoffEnabled: true });
    expect(await CompanySettings.findOne({ company: business, "unitTypes.name": /^Apartment$/i }).lean()).toBeNull();

    await callController(closeDeal, { user, params: { id: String(deal._id) }, body: {} });

    const settings = await waitFor(async () => {
      const s = await CompanySettings.findOne({ company: business }).lean();
      return s?.unitTypes?.some((t) => t.name === "Apartment") ? s : null;
    });
    expect(settings.unitTypes.some((t) => t.name === "Apartment" && t.isActive)).toBe(true);
  });

  it("is idempotent — a second handoff run does not create a duplicate tenant", async () => {
    const { business, deal } = await setup({ pmsHandoffEnabled: true });

    await handlePmsHandoffOnDealClose({ business, deal });
    const tenantCountAfterFirst = await Tenant.countDocuments({ business });
    expect(tenantCountAfterFirst).toBe(1);

    await handlePmsHandoffOnDealClose({ business, deal });
    expect(await Tenant.countDocuments({ business })).toBe(tenantCountAfterFirst);
  });
});
