// Reports narrowed by project (one phase) or several projects (their combined totals) — Phileo keeps a
// project per phase and needs phase-level and combined figures.
import { describe, it, expect } from "vitest";
import { callController } from "../../../test/callController.js";
import { createTestCompany, createTestUser } from "../../../test/factories.js";
import SaleProject from "../models/SaleProject.js";
import SaleListing from "../models/SaleListing.js";
import SaleBuyer from "../models/SaleBuyer.js";
import SaleDeal from "../models/SaleDeal.js";
import SalePayment from "../models/SalePayment.js";
import SaleLead from "../models/SaleLead.js";
import { getConversionFunnel, getSalesOverview } from "./reportsController.js";

describe("report project filter", () => {
  it("shows one phase, several phases combined, or everything", async () => {
    const company = await createTestCompany({ modules: { propertySale: true } });
    const user = await createTestUser({ company });
    const business = company._id;
    const [p1, p2, p3] = await Promise.all([1, 2, 3].map((n) => SaleProject.create({ business, projectNumber: `PF-${n}`, name: `Phase ${n}` })));
    let n = 0;
    const sale = async (project, price, paid) => {
      n += 1;
      const listing = await SaleListing.create({ business, listingNumber: `PF-L${n}`, title: `Plot ${n}`, unitNumber: `U${n}`, askingPrice: price, project: project._id, status: "under_contract" });
      const buyer = await SaleBuyer.create({ business, buyerNumber: `PF-B${n}`, fullName: `Buyer ${n}` });
      const deal = await SaleDeal.create({ business, dealNumber: `PF-D${n}`, listing: listing._id, buyer: buyer._id, agreedPrice: price, dealDate: new Date() });
      await SalePayment.create({ business, paymentNumber: `PF-P${n}`, deal: deal._id, amount: paid, status: "paid", paymentDate: new Date() });
    };
    await sale(p1, 1_000_000, 100_000);
    await sale(p2, 2_000_000, 200_000);
    await sale(p3, 4_000_000, 400_000);
    await SaleLead.create({ business, leadNumber: "PF-LD1", fullName: "Lead One", phone: "0711000001", interestedProject: p1._id });
    await SaleLead.create({ business, leadNumber: "PF-LD2", fullName: "Lead Two", phone: "0711000002", interestedProject: p3._id });

    const overview = async (projectId) => (await callController(getSalesOverview, { user, query: projectId ? { projectId } : {} })).payload;
    expect((await overview()).money).toMatchObject({ contractValue: 7_000_000, collected: 700_000 });
    expect((await overview(String(p1._id))).money).toMatchObject({ contractValue: 1_000_000, collected: 100_000 });
    const combined = await overview(`${p1._id},${p2._id}`);
    expect(combined.money).toMatchObject({ contractValue: 3_000_000, collected: 300_000, owed: 2_700_000 });
    expect(combined.inventory.total).toBe(2);
    expect(combined.projects.map((p) => p.name).sort()).toEqual(["Phase 1", "Phase 2"]);

    const funnel = (await callController(getConversionFunnel, { user, query: { projectId: String(p1._id) } })).payload;
    expect(funnel.leads.total).toBe(1);

    await expect(callController(getSalesOverview, { user, query: { projectId: "nope" } })).rejects.toThrow(/Invalid project/);
  });
});
