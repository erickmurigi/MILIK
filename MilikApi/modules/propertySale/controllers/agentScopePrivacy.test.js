// Data privacy for sales agents kept to their own records (Sale Settings → Agent visibility "own"):
// buyers and buyer statements are scoped like leads/offers/deals already were, agent records can't be
// used to escape the scope, and the login ↔ agent link is validated. See middleware/agentScope.js.
import { describe, it, expect } from "vitest";
import { callController } from "../../../test/callController.js";
import { createTestCompany, createTestUser } from "../../../test/factories.js";
import User from "../../../models/User.js";
import AuditLog from "../../../models/AuditLog.js";
import SaleAgent from "../models/SaleAgent.js";
import SaleBuyer from "../models/SaleBuyer.js";
import SaleLead from "../models/SaleLead.js";
import SaleOffer from "../models/SaleOffer.js";
import SaleDeal from "../models/SaleDeal.js";
import SaleListing from "../models/SaleListing.js";
import SaleBuyerStatement from "../models/SaleBuyerStatement.js";
import { attachAgentScope } from "../middleware/agentScope.js";
import { createBuyer, getBuyer, listBuyers, sendBuyerSms, updateBuyer } from "./buyersController.js";
import { createAgent, deleteAgent, getAgent, getMyAgentScope, listAgents, updateAgent } from "./agentsController.js";
import { getStatement, listStatements } from "./buyerStatementsController.js";
import { createOffer } from "./offersController.js";

let seq = 0;
const setup = async () => {
  const company = await createTestCompany();
  const business = company._id;
  const manager = await createTestUser({ company }); // admin, no agent profile
  // run a controller as `who` behind the real attachAgentScope middleware, the way the sale routers do
  const as = (who) => async (fn, { query = {}, body = {}, params = {} } = {}) => {
    const req = { user: who, query, body, params, headers: {} };
    await attachAgentScope(req, {}, (err) => { if (err) throw err; });
    return callController(fn, { user: who, query, body, params, saleAgentId: req.saleAgentId, saleAgentSelf: req.saleAgentSelf });
  };
  // A sales agent login exactly like production: not an admin, Property Sales at "Full access", linked to an agent
  const mkAgentUser = async (name, { permissions } = {}) => {
    const user = await createTestUser({ company, adminAccess: false });
    if (permissions) {
      await User.updateOne({ _id: user._id }, { $set: { permissions } });
      user.permissions = permissions;
    }
    user.moduleAccess = { propertySale: "Full access" };
    const agent = await SaleAgent.create({ business, agentNumber: `AG-${++seq}`, fullName: name, userId: user._id });
    return { user, agent, call: as(user) };
  };
  const mkBuyer = (overrides = {}) => SaleBuyer.create({ business, buyerNumber: `B-${++seq}`, fullName: `Buyer ${seq}`, phone: `07000000${String(seq).padStart(2, "0")}`, ...overrides });
  const mkListing = () => SaleListing.create({ business, listingNumber: `L-${++seq}`, title: `Unit ${seq}`, propertyType: "apartment", askingPrice: 1_000_000, status: "available" });
  return { company, business, manager, call: as(manager), as, mkAgentUser, mkBuyer, mkListing };
};

describe("agent scope: buyers", () => {
  it("a sales agent sees only their own customers — assigned, or reached through their own offer, deal or lead", async () => {
    const ctx = await setup();
    const a = await ctx.mkAgentUser("Agent A");
    const b = await ctx.mkAgentUser("Agent B");
    const assigned = await ctx.mkBuyer({ assignedAgent: a.agent._id });
    const viaOffer = await ctx.mkBuyer();
    const viaDeal = await ctx.mkBuyer();
    const viaLead = await ctx.mkBuyer();
    const others = await ctx.mkBuyer({ assignedAgent: b.agent._id });
    const unowned = await ctx.mkBuyer();
    const listing = await ctx.mkListing();
    await SaleOffer.create({ business: ctx.business, offerNumber: `O-${++seq}`, listing: listing._id, buyer: viaOffer._id, agent: a.agent._id, offerAmount: 900_000 });
    await SaleDeal.create({ business: ctx.business, dealNumber: `D-${++seq}`, listing: listing._id, buyer: viaDeal._id, agent: a.agent._id, agreedPrice: 900_000 });
    await SaleLead.create({ business: ctx.business, leadNumber: `LD-${++seq}`, fullName: "Lead", assignedAgent: a.agent._id, convertedBuyer: viaLead._id, status: "converted" });

    const { payload } = await a.call(listBuyers);
    const ids = payload.data.map((x) => String(x._id)).sort();
    expect(ids).toEqual([assigned, viaOffer, viaDeal, viaLead].map((x) => String(x._id)).sort());

    // someone else's (or nobody's) customer behaves like a missing record on every endpoint
    await expect(a.call(getBuyer, { params: { id: String(others._id) } })).rejects.toThrow(/Buyer not found/);
    await expect(a.call(updateBuyer, { params: { id: String(others._id) }, body: { notes: "x" } })).rejects.toThrow(/Buyer not found/);
    await expect(a.call(sendBuyerSms, { params: { id: String(unowned._id) }, body: { body: "hi" } })).rejects.toThrow(/Buyer not found/);

    // managers (no agent profile) still see everyone
    const all = await ctx.call(listBuyers);
    expect(all.payload.total).toBe(6);
  });

  it("a sales agent's new buyer is their own, and they can't move customers between agents", async () => {
    const ctx = await setup();
    const a = await ctx.mkAgentUser("Agent A");
    const b = await ctx.mkAgentUser("Agent B");
    const { payload: created } = await a.call(createBuyer, { body: { fullName: "New Customer", assignedAgent: String(b.agent._id), kycFiles: [{ url: "/x", name: "forged" }] } });
    expect(String(created.assignedAgent._id)).toBe(String(a.agent._id)); // returned populated, like list/get
    expect(created.kycFiles).toHaveLength(0); // files only through the upload endpoint
    await expect(a.call(updateBuyer, { params: { id: String(created._id) }, body: { assignedAgent: String(b.agent._id) } }))
      .rejects.toThrow(/Only a sales manager/);
  });

  it("a manager moves a customer with a reason, and the move is on the audit log", async () => {
    const ctx = await setup();
    const a = await ctx.mkAgentUser("Agent A");
    const b = await ctx.mkAgentUser("Agent B");
    const buyer = await ctx.mkBuyer({ assignedAgent: a.agent._id });
    await expect(ctx.call(updateBuyer, { params: { id: String(buyer._id) }, body: { assignedAgent: String(b.agent._id) } }))
      .rejects.toThrow(/reason/);
    const { payload } = await ctx.call(updateBuyer, { params: { id: String(buyer._id) }, body: { assignedAgent: String(b.agent._id), assignmentReason: "Agent A left" } });
    expect(String(payload.assignedAgent._id)).toBe(String(b.agent._id));
    const log = await AuditLog.findOne({ company: ctx.business, action: "propertySale.buyers.reassign" }).lean();
    expect(log.message).toMatch(/Agent A.*Agent B.*Agent A left/);
    // B now sees the customer, A no longer does
    expect((await b.call(listBuyers)).payload.total).toBe(1);
    expect((await a.call(listBuyers)).payload.total).toBe(0);
  });

  it("a manager can list the customers nobody owns yet", async () => {
    const ctx = await setup();
    const a = await ctx.mkAgentUser("Agent A");
    await ctx.mkBuyer({ assignedAgent: a.agent._id });
    const unowned = await ctx.mkBuyer();
    const { payload } = await ctx.call(listBuyers, { query: { assignedAgent: "none" } });
    expect(payload.data.map((x) => String(x._id))).toEqual([String(unowned._id)]);
  });

  it("a sales agent can't make an offer for another agent's customer", async () => {
    const ctx = await setup();
    const a = await ctx.mkAgentUser("Agent A");
    const b = await ctx.mkAgentUser("Agent B");
    const othersBuyer = await ctx.mkBuyer({ assignedAgent: b.agent._id });
    const listing = await ctx.mkListing();
    await expect(a.call(createOffer, { body: { listing: String(listing._id), buyer: String(othersBuyer._id), offerAmount: 900_000 } }))
      .rejects.toThrow(/Buyer not found/);
  });
});

describe("agent scope: who is scoped", () => {
  it("a sales agent at module 'Full access' stays scoped — only an explicit see-all grant lifts it", async () => {
    const ctx = await setup();
    const plain = await ctx.mkAgentUser("Plain Agent");
    const mgr = await ctx.mkAgentUser("Selling Manager", { permissions: { "sale-records": { viewAll: true } } });
    await ctx.mkBuyer();
    await ctx.mkBuyer();
    expect((await plain.call(getMyAgentScope)).payload.ownRecordsOnly).toBe(true);
    expect((await plain.call(listBuyers)).payload.total).toBe(0);
    const me = (await mgr.call(getMyAgentScope)).payload;
    expect(me.ownRecordsOnly).toBe(false);
    expect(me.agent.fullName).toBe("Selling Manager");
    expect((await mgr.call(listBuyers)).payload.total).toBe(2);
  });
});

describe("agent records and the login link", () => {
  it("a scoped sales agent can't change agent records — not even their own login link or rate", async () => {
    const ctx = await setup();
    const a = await ctx.mkAgentUser("Agent A");
    await expect(a.call(updateAgent, { params: { id: String(a.agent._id) }, body: { userId: null } })).rejects.toThrow(/can't change agent records/);
    await expect(a.call(updateAgent, { params: { id: String(a.agent._id) }, body: { commissionRate: 50 } })).rejects.toThrow(/can't change agent records/);
    await expect(a.call(createAgent, { body: { fullName: "Friend" } })).rejects.toThrow(/can't change agent records/);
  });

  it("a scoped sales agent sees other agents' public details only", async () => {
    const ctx = await setup();
    const a = await ctx.mkAgentUser("Agent A");
    const b = await ctx.mkAgentUser("Agent B");
    await SaleAgent.updateOne({ _id: b.agent._id }, { $set: { idNumber: "12345678", commissionRate: 7, notes: "private" } });
    const { payload } = await a.call(listAgents);
    const seenB = payload.data.find((x) => String(x._id) === String(b.agent._id));
    expect(seenB.fullName).toBe("Agent B");
    expect(seenB.idNumber).toBeUndefined();
    expect(seenB.commissionRate).toBeUndefined();
    expect(seenB.userId).toBeUndefined();
    expect(payload.stats.active.avgRate).toBeUndefined();
    const own = (await a.call(getAgent, { params: { id: String(a.agent._id) } })).payload;
    expect(own.commissionRate).toBeDefined();
  });

  it("refuses a second agent on the same login, and a login from another company", async () => {
    const ctx = await setup();
    const a = await ctx.mkAgentUser("Agent A");
    await expect(ctx.call(createAgent, { body: { fullName: "Duplicate", userId: a.user._id } })).rejects.toThrow(/already linked to agent Agent A/);
    const outsider = await createTestUser({ company: await createTestCompany() });
    await expect(ctx.call(createAgent, { body: { fullName: "Outsider", userId: outsider._id } })).rejects.toThrow(/doesn't belong to this company/);
  });

  it("logs link changes and won't delete an agent who still has a login or customers", async () => {
    const ctx = await setup();
    const a = await ctx.mkAgentUser("Agent A");
    await expect(ctx.call(deleteAgent, { params: { id: String(a.agent._id) } })).rejects.toThrow(/linked to a user account/);
    await ctx.call(updateAgent, { params: { id: String(a.agent._id) }, body: { userId: null } });
    expect(await AuditLog.exists({ company: ctx.business, action: "propertySale.agents.link_user" })).toBeTruthy();
    await ctx.mkBuyer({ assignedAgent: a.agent._id });
    await expect(ctx.call(deleteAgent, { params: { id: String(a.agent._id) } })).rejects.toThrow(/1 buyers/);
  });
});

describe("agent scope: buyer statements", () => {
  it("a sales agent sees statements for their own deals only", async () => {
    const ctx = await setup();
    const a = await ctx.mkAgentUser("Agent A");
    const b = await ctx.mkAgentUser("Agent B");
    const listing = await ctx.mkListing();
    const mkStatement = async (agent) => {
      const buyer = await ctx.mkBuyer({ assignedAgent: agent._id });
      const deal = await SaleDeal.create({ business: ctx.business, dealNumber: `D-${++seq}`, listing: listing._id, buyer: buyer._id, agent: agent._id, agreedPrice: 1_000_000 });
      return SaleBuyerStatement.create({ business: ctx.business, deal: deal._id, buyer: buyer._id, statementNumber: `S-${++seq}`, periodStart: new Date("2026-01-01"), periodEnd: new Date("2026-01-31"), status: "draft" });
    };
    const mine = await mkStatement(a.agent);
    const theirs = await mkStatement(b.agent);
    const { payload } = await a.call(listStatements);
    expect(payload.data.map((s) => String(s._id))).toEqual([String(mine._id)]);
    await expect(a.call(getStatement, { params: { id: String(theirs._id) } })).rejects.toThrow(/Statement not found/);
    expect((await ctx.call(listStatements)).payload.total).toBe(2);
  });
});
