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
import { attachAgentScope, blockScopedAgent, blockScopedAgentUnless } from "../middleware/agentScope.js";
import { assignUnits } from "./projectsController.js";
import { createAgent } from "./agentsController.js";
import User from "../../../models/User.js";
import { getScopedPermissions } from "../../../utils/permissionControl.js";
import { grantDefaultAgentRights } from "../services/agentDefaultRights.js";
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
      .rejects.toThrow(/right to add units to a project/);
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

describe("project-unit rights a manager can give an agent", () => {
  const grant = (user, actions) => { user.permissions = { "sale-project-units": Object.fromEntries(actions.map((a) => [a, true])) }; };

  it("with the 'add' right an agent adds a single unit to a project, assigned to them", async () => {
    const ctx = await setup();
    const a = await ctx.mkAgentUser("Agent A");
    const project = await SaleProject.create({ business: ctx.business, projectNumber: `P-${++seq}`, name: "Phase 2" });
    const body = { title: "Unit 7", propertyType: "apartment", askingPrice: 3_000_000, project: String(project._id), unitNumber: "7" };
    await expect(a.call(createListing, { body })).rejects.toThrow(/right to add units/);
    grant(a.user, ["add"]);
    const { payload } = await a.call(createListing, { body });
    expect(String(payload.project?._id || payload.project)).toBe(String(project._id));
    expect(String(payload.assignedAgent?._id || payload.assignedAgent)).toBe(String(a.agent._id));
  });

  it("adding existing listings: an agent brings in only their own standalone listings", async () => {
    const ctx = await setup();
    const a = await ctx.mkAgentUser("Agent A");
    const b = await ctx.mkAgentUser("Agent B");
    grant(a.user, ["assign"]);
    const project = await SaleProject.create({ business: ctx.business, projectNumber: `P-${++seq}`, name: "Phase 3" });
    const mine = await ctx.mkListing({ assignedAgent: a.agent._id });
    const theirs = await ctx.mkListing({ assignedAgent: b.agent._id });
    const { payload } = await a.call(assignUnits, { params: { id: String(project._id) }, body: { items: [
      { listingId: String(mine._id), unitNumber: "A1" }, { listingId: String(theirs._id), unitNumber: "A2" },
    ] } });
    expect(payload.assigned).toBe(1);
    expect(payload.failed).toEqual([{ listingId: String(theirs._id), error: expect.stringMatching(/not assigned to you/) }]);
    expect((await SaleListing.findById(theirs._id).lean()).project).toBeNull();
  });

  // routes/projects.js guards Generate units / Add existing listings with this
  it("the rights guard refuses an agent without the right and passes one with it, and managers", async () => {
    const ctx = await setup();
    const guard = blockScopedAgentUnless("sale-project-units", "generate", "nope");
    const run = (req) => new Promise((resolve) => guard({ headers: {}, query: {}, body: {}, ...req }, {}, (err) => resolve(err || null)));
    const user = { _id: "64b000000000000000000009", company: String(ctx.business), adminAccess: false };
    expect((await run({ saleAgentId: "64b000000000000000000001", user }))?.status).toBe(403);
    // Module "Full access" style grants of other rights never count
    expect((await run({ saleAgentId: "64b000000000000000000001", user: { ...user, permissions: { "sale-project-units": { assign: true } } } }))?.status).toBe(403);
    expect(await run({ saleAgentId: "64b000000000000000000001", user: { ...user, permissions: { "sale-project-units": { generate: true } } } })).toBeNull();
    expect(await run({ saleAgentId: null, user })).toBeNull();
  });
});

describe("default agent rights", () => {
  const rightsOf = async (userId, business) =>
    getScopedPermissions(await User.findById(userId).lean(), String(business))?.["sale-project-units"] || {};

  it("every agent login gets the unit rights on start-up, except one a manager unticked; non-agents get nothing", async () => {
    const ctx = await setup();
    const a = await ctx.mkAgentUser("Agent A");
    const b = await ctx.mkAgentUser("Agent B");
    const bUser = await User.findById(b.user._id);
    bUser.set("permissions", { "sale-project-units": { add: false } });
    bUser.companyAssignments.forEach((x) => { x.permissions = { "sale-project-units": { add: false } }; });
    bUser.markModified("companyAssignments");
    await bUser.save();

    expect(await grantDefaultAgentRights()).toBeGreaterThanOrEqual(2);
    expect(await rightsOf(a.user._id, ctx.business)).toEqual({ generate: true, assign: true, add: true, createProject: true });
    expect(await rightsOf(b.user._id, ctx.business)).toEqual({ generate: true, assign: true, add: false, createProject: true });
    expect(await rightsOf(ctx.manager._id, ctx.business)).toEqual({});
    expect(await grantDefaultAgentRights({ business: ctx.business })).toBe(0); // already done — nothing to change
  });

  it("linking a login to a new agent grants the rights straight away", async () => {
    const ctx = await setup();
    const user = await createTestUser({ company: ctx.company, adminAccess: false });
    await ctx.call(createAgent, { body: { fullName: "New Agent", userId: String(user._id), commissionRate: 3, commissionType: "percentage" } });
    expect(await rightsOf(user._id, ctx.business)).toEqual({ generate: true, assign: true, add: true, createProject: true });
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
