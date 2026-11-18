// Second pass of the sales-agent privacy work: shared inventory with owner-only edits, manager bulk tools
// (bulk assign customers, transfer an agent's book) and lead ownership history.
import { describe, it, expect } from "vitest";
import { callController } from "../../../test/callController.js";
import { createTestCompany, createTestUser } from "../../../test/factories.js";
import AuditLog from "../../../models/AuditLog.js";
import SaleAgent from "../models/SaleAgent.js";
import SaleBuyer from "../models/SaleBuyer.js";
import SaleLead from "../models/SaleLead.js";
import SaleDeal from "../models/SaleDeal.js";
import SaleListing from "../models/SaleListing.js";
import SaleProject from "../models/SaleProject.js";
import { attachAgentScope, blockScopedAgent } from "../middleware/agentScope.js";
import { assignBuyers } from "./buyersController.js";
import { transferAgentBook } from "./agentsController.js";
import { createListing, getListing, listListings, updateListing } from "./listingsController.js";
import { updateLead } from "./leadsController.js";

let seq = 0;
const setup = async () => {
  const company = await createTestCompany();
  const business = company._id;
  const manager = await createTestUser({ company });
  const as = (who) => async (fn, { query = {}, body = {}, params = {} } = {}) => {
    const req = { user: who, query, body, params, headers: {} };
    await attachAgentScope(req, {}, (err) => { if (err) throw err; });
    return callController(fn, { user: who, query, body, params, saleAgentId: req.saleAgentId, saleAgentSelf: req.saleAgentSelf });
  };
  const mkAgentUser = async (name) => {
    const user = await createTestUser({ company, adminAccess: false });
    const agent = await SaleAgent.create({ business, agentNumber: `AG-${++seq}`, fullName: name, userId: user._id, commissionRate: 4 });
    return { user, agent, call: as(user) };
  };
  const mkListing = (overrides = {}) => SaleListing.create({ business, listingNumber: `L-${++seq}`, title: `Unit ${seq}`, propertyType: "apartment", askingPrice: 1_000_000, status: "available", ...overrides });
  return { company, business, manager, call: as(manager), mkAgentUser, mkListing };
};

describe("inventory is shared, edits are not", () => {
  it("every sales agent sees every unit, but not another agent's commission terms", async () => {
    const ctx = await setup();
    const a = await ctx.mkAgentUser("Agent A");
    const b = await ctx.mkAgentUser("Agent B");
    const bUnit = await ctx.mkListing({ assignedAgent: b.agent._id });
    await ctx.mkListing();
    expect((await a.call(listListings)).payload.total).toBe(2);
    const seen = (await a.call(getListing, { params: { id: String(bUnit._id) } })).payload;
    expect(seen.assignedAgent.fullName).toBe("Agent B");
    expect(seen.assignedAgent.commissionRate).toBeUndefined();
    const own = (await b.call(getListing, { params: { id: String(bUnit._id) } })).payload;
    expect(own.assignedAgent.commissionRate).toBe(4);
  });

  it("an agent's new listing is theirs and can't join a project; they can't reassign it", async () => {
    const ctx = await setup();
    const a = await ctx.mkAgentUser("Agent A");
    const b = await ctx.mkAgentUser("Agent B");
    const { payload } = await a.call(createListing, { body: { title: "Resale flat", propertyType: "apartment", askingPrice: 5_000_000, assignedAgent: String(b.agent._id) } });
    expect(String(payload.assignedAgent?._id || payload.assignedAgent)).toBe(String(a.agent._id));
    const project = await SaleProject.create({ business: ctx.business, projectNumber: `P-${++seq}`, name: "Phase 1" });
    await expect(a.call(createListing, { body: { title: "Sneaky", propertyType: "apartment", askingPrice: 1, project: String(project._id) } }))
      .rejects.toThrow(/Project units are managed/);
    const updated = (await a.call(updateListing, { params: { id: String(payload._id) }, body: { assignedAgent: String(b.agent._id), title: "Renamed" } })).payload;
    expect(updated.title).toBe("Renamed");
    expect(String(updated.assignedAgent?._id || updated.assignedAgent)).toBe(String(a.agent._id));
  });

  // routes/projects.js and routes/listings.js put this guard on project inventory, bulk imports and price approval
  it("the scoped-agent route guard refuses a sales agent and passes a manager", async () => {
    const guard = blockScopedAgent("nope");
    const run = (saleAgentId) => new Promise((resolve) => guard({ saleAgentId }, {}, (err) => resolve(err || null)));
    expect((await run("64b000000000000000000001"))?.status).toBe(403);
    expect(await run(null)).toBeNull();
  });
});

describe("manager bulk tools", () => {
  it("bulk assign: unowned customers move freely; owned ones need a reason; each move is audited", async () => {
    const ctx = await setup();
    const a = await ctx.mkAgentUser("Agent A");
    const b = await ctx.mkAgentUser("Agent B");
    const free1 = await SaleBuyer.create({ business: ctx.business, buyerNumber: `B-${++seq}`, fullName: "Free 1" });
    const free2 = await SaleBuyer.create({ business: ctx.business, buyerNumber: `B-${++seq}`, fullName: "Free 2" });
    const owned = await SaleBuyer.create({ business: ctx.business, buyerNumber: `B-${++seq}`, fullName: "Owned", assignedAgent: a.agent._id });

    const first = await ctx.call(assignBuyers, { body: { ids: [String(free1._id), String(free2._id)], assignedAgent: String(b.agent._id) } });
    expect(first.payload.updated).toBe(2);
    await expect(ctx.call(assignBuyers, { body: { ids: [String(owned._id)], assignedAgent: String(b.agent._id) } })).rejects.toThrow(/reason/);
    const second = await ctx.call(assignBuyers, { body: { ids: [String(owned._id), String(free1._id)], assignedAgent: String(b.agent._id), reason: "Rebalancing" } });
    expect(second.payload).toMatchObject({ updated: 1, unchanged: 1 });
    expect(await SaleBuyer.countDocuments({ business: ctx.business, assignedAgent: b.agent._id })).toBe(3);
    expect(await AuditLog.countDocuments({ company: ctx.business, action: "propertySale.buyers.reassign" })).toBe(3);
  });

  it("transfer an agent's book: leads and customers move, deals and commissions stay", async () => {
    const ctx = await setup();
    const a = await ctx.mkAgentUser("Leaving Agent");
    const b = await ctx.mkAgentUser("Taking Over");
    await SaleLead.create({ business: ctx.business, leadNumber: `LD-${++seq}`, fullName: "Lead", assignedAgent: a.agent._id });
    const buyer = await SaleBuyer.create({ business: ctx.business, buyerNumber: `B-${++seq}`, fullName: "Customer", assignedAgent: a.agent._id });
    const listing = await ctx.mkListing();
    const deal = await SaleDeal.create({ business: ctx.business, dealNumber: `D-${++seq}`, listing: listing._id, buyer: buyer._id, agent: a.agent._id, agreedPrice: 1_000_000 });

    await expect(ctx.call(transferAgentBook, { params: { id: String(a.agent._id) }, body: { toAgent: String(b.agent._id) } })).rejects.toThrow(/reason/);
    await expect(a.call(transferAgentBook, { params: { id: String(a.agent._id) }, body: { toAgent: String(b.agent._id), reason: "x" } })).rejects.toThrow(/can't change agent records/);
    const { payload } = await ctx.call(transferAgentBook, { params: { id: String(a.agent._id) }, body: { toAgent: String(b.agent._id), reason: "Left the company" } });
    expect(payload).toMatchObject({ leads: 1, buyers: 1, to: "Taking Over" });
    expect(String((await SaleDeal.findById(deal._id).lean()).agent)).toBe(String(a.agent._id));
    expect(await AuditLog.exists({ company: ctx.business, action: "propertySale.agents.transfer_book" })).toBeTruthy();
  });
});

describe("lead ownership history", () => {
  it("records who moved a lead between agents", async () => {
    const ctx = await setup();
    const a = await ctx.mkAgentUser("Agent A");
    const b = await ctx.mkAgentUser("Agent B");
    const lead = await SaleLead.create({ business: ctx.business, leadNumber: `LD-${++seq}`, fullName: "Hot Lead", assignedAgent: a.agent._id });
    await ctx.call(updateLead, { params: { id: String(lead._id) }, body: { assignedAgent: String(b.agent._id), assignmentReason: "Speaks the language" } });
    const log = await AuditLog.findOne({ company: ctx.business, action: "propertySale.leads.reassign" }).lean();
    expect(log.message).toMatch(/Agent A.*Agent B.*Speaks the language/);
  });
});
