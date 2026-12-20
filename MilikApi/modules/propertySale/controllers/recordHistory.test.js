// A unit's price history and a customer's agent history (Phileo: per-unit price history; reassignment
// history kept on the customer record).
import { describe, it, expect } from "vitest";
import { callController } from "../../../test/callController.js";
import { createTestCompany, createTestUser } from "../../../test/factories.js";
import SaleProject from "../models/SaleProject.js";
import SaleListing from "../models/SaleListing.js";
import SaleBuyer from "../models/SaleBuyer.js";
import SaleLead from "../models/SaleLead.js";
import SaleAgent from "../models/SaleAgent.js";
import { updateListing, approveListingPrice } from "./listingsController.js";
import { updateUnitPrices } from "./projectsController.js";
import { updateBuyer } from "./buyersController.js";
import { transferAgentBook } from "./agentsController.js";
import { updateLead } from "./leadsController.js";
import { getBuyerAgentHistory, getListingPriceHistory } from "./recordHistoryController.js";

describe("record history", () => {
  it("shows every price change on a unit, single and bulk, newest first", async () => {
    const company = await createTestCompany({ modules: { propertySale: true } });
    const user = await createTestUser({ company });
    const business = company._id;
    const call = (fn, o) => callController(fn, { user, ...o });
    const project = await SaleProject.create({ business, projectNumber: "RH-P1", name: "Phase 1" });
    const unit = await SaleListing.create({ business, listingNumber: "RH-L1", title: "Plot 1", unitNumber: "1", askingPrice: 1_000_000, project: project._id });

    await call(updateListing, { params: { id: String(unit._id) }, body: { askingPrice: 1_100_000 } });
    await call(updateUnitPrices, { params: { id: String(project._id) }, body: { mode: "percent", value: 10 } });
    await call(approveListingPrice, { params: { id: String(unit._id) }, body: { approvedPrice: 1_150_000, reason: "Early buyer" } });

    const { payload } = await call(getListingPriceHistory, { params: { id: String(unit._id) } });
    expect(payload.data.map((h) => [h.what, h.from, h.to, h.bulk])).toEqual([
      ["Approved price", null, 1_150_000, false],
      ["Standard price", 1_100_000, 1_210_000, true],
      ["Standard price", 1_000_000, 1_100_000, false],
    ]);
    expect(payload.data[0].reason).toBe("Early buyer");
  });

  it("shows a customer's agent moves, including as a lead and through an agent transfer", async () => {
    const company = await createTestCompany({ modules: { propertySale: true } });
    const user = await createTestUser({ company });
    const business = company._id;
    const call = (fn, o) => callController(fn, { user, ...o });
    const [a, b, c] = await Promise.all(["Anne", "Ben", "Cate"].map((name, i) => SaleAgent.create({ business, agentNumber: `RH-A${i}`, fullName: name })));
    const buyer = await SaleBuyer.create({ business, buyerNumber: "RH-B1", fullName: "Jane", assignedAgent: a._id });
    const lead = await SaleLead.create({ business, leadNumber: "RH-LD1", fullName: "Jane", phone: "0711222333", convertedBuyer: buyer._id });

    await call(updateLead, { params: { id: String(lead._id) }, body: { assignedAgent: String(a._id), assignmentReason: "walk-in" } });
    await call(updateBuyer, { params: { id: String(buyer._id) }, body: { assignedAgent: String(b._id), assignmentReason: "Anne on leave" } });
    await call(transferAgentBook, { params: { id: String(b._id) }, body: { toAgent: String(c._id), reason: "Ben left" } });

    const { payload } = await call(getBuyerAgentHistory, { params: { id: String(buyer._id) } });
    expect(payload.data.map((h) => [h.stage, h.from, h.to, h.how])).toEqual([
      ["customer", "Ben", "Cate", "agent transfer"],
      ["customer", "Anne", "Ben", ""],
      ["lead", "Unassigned", "Anne", ""],
    ]);
    expect(payload.data[0].reason).toBe("Ben left");
  });
});
