// Buyer invoices (Phileo/Sabaki Green Estate spec test 6.1): a numbered, PERSISTED snapshot of a
// deal's purchase price + additional charges at the moment it's issued — must never silently change
// if the deal's charges are edited afterward, unlike the live Statement of Account.
import { describe, it, expect } from "vitest";
import { callController } from "../../../test/callController.js";
import { createTestCompany, createTestUser } from "../../../test/factories.js";
import SaleListing from "../models/SaleListing.js";
import SaleBuyer from "../models/SaleBuyer.js";
import SaleAgent from "../models/SaleAgent.js";
import { attachAgentScope } from "../middleware/agentScope.js";
import { createDeal, updateDeal } from "./dealsController.js";
import { createInvoice, getInvoice, listInvoices } from "./invoicesController.js";
import { addChargeType } from "./settingsController.js";

let seq = 0;

const setup = async () => {
  const company = await createTestCompany({ modules: { propertySale: true, accounts: true } });
  const user = await createTestUser({ company });
  const business = company._id;
  const call = (fn, opts = {}) => callController(fn, { user, ...opts });

  const chargeRes = await call(addChargeType, { body: { code: "water_deposit", name: "Water Deposit", treatment: "deposit_liability" } });
  expect(chargeRes.statusCode).toBe(201);

  const n = ++seq;
  const listing = await SaleListing.create({ business, listingNumber: `L-INV-${n}`, title: `Unit ${n}`, askingPrice: 1_000_000, unitNumber: `U${n}` });
  const buyer = await SaleBuyer.create({ business, buyerNumber: `B-INV-${n}`, fullName: `Buyer ${n}`, phone: `0700${n}`, email: `binv${n}@example.com` });
  const dealRes = await call(createDeal, {
    body: {
      listing: String(listing._id), buyer: String(buyer._id), agreedPrice: 1_000_000,
      additionalCharges: [{ chargeType: "water_deposit", label: "Water Deposit", amount: 50_000 }],
    },
  });
  const deal = dealRes.payload;

  return { business, call, deal };
};

describe("buyer invoices", () => {
  it("snapshots the deal's price + charges as separate lines, numbered sequentially", async () => {
    const { call, deal } = await setup();

    const res = await call(createInvoice, { body: { deal: String(deal._id) } });
    expect(res.statusCode).toBe(201);
    expect(res.payload.invoiceNumber).toBe("INV-00001");
    expect(res.payload.lines).toEqual([
      { label: "Purchase Price", amount: 1_000_000 },
      { label: "Water Deposit", amount: 50_000 },
    ]);
    expect(res.payload.totalAmount).toBe(1_050_000);
    expect(res.payload.deal.dealNumber).toBe(deal.dealNumber);

    const res2 = await call(createInvoice, { body: { deal: String(deal._id) } });
    expect(res2.payload.invoiceNumber).toBe("INV-00002");
  });

  it("an already-issued invoice keeps its original lines even after the deal's charges are edited", async () => {
    const { call, deal } = await setup();
    const invoiceRes = await call(createInvoice, { body: { deal: String(deal._id) } });
    const invoiceId = invoiceRes.payload._id;

    await call(updateDeal, {
      params: { id: String(deal._id) },
      body: { additionalCharges: [{ chargeType: "water_deposit", label: "Water Deposit", amount: 90_000 }] },
    });

    const { payload } = await call(getInvoice, { params: { id: String(invoiceId) } });
    expect(payload.lines).toEqual([
      { label: "Purchase Price", amount: 1_000_000 },
      { label: "Water Deposit", amount: 50_000 },
    ]);
    expect(payload.totalAmount).toBe(1_050_000);
  });

  it("lists a deal's invoices, newest first", async () => {
    const { call, deal } = await setup();
    await call(createInvoice, { body: { deal: String(deal._id) } });
    await call(createInvoice, { body: { deal: String(deal._id) } });

    const { payload } = await call(listInvoices, { query: { deal: String(deal._id) } });
    expect(payload.total).toBe(2);
    expect(payload.data.map((i) => i.invoiceNumber)).toEqual(["INV-00002", "INV-00001"]);
  });

  it("rejects an invoice for a deal that doesn't exist", async () => {
    const { call } = await setup();
    await expect(
      call(createInvoice, { body: { deal: "64b000000000000000000000" } })
    ).rejects.toThrow(/Deal not found/);
  });

  it("filters by issueDate range", async () => {
    const { call, deal } = await setup();
    const res = await call(createInvoice, { body: { deal: String(deal._id) } });
    const todayStr = new Date().toISOString().slice(0, 10);
    const future = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);

    const inRange = await call(listInvoices, { query: { dateFrom: todayStr, dateTo: todayStr } });
    expect(inRange.payload.data.map((i) => String(i._id))).toContain(String(res.payload._id));

    const outOfRange = await call(listInvoices, { query: { dateFrom: future } });
    expect(outOfRange.payload.data.map((i) => String(i._id))).not.toContain(String(res.payload._id));
  });
});

describe("buyer invoices — sales-agent scoping", () => {
  const setupScoped = async () => {
    const company = await createTestCompany({ modules: { propertySale: true, accounts: true } });
    const business = company._id;
    const as = (who) => async (fn, { query = {}, body = {}, params = {} } = {}) => {
      const req = { user: who, query, body, params, headers: {} };
      await attachAgentScope(req, {}, (err) => { if (err) throw err; });
      return callController(fn, { user: who, query, body, params, saleAgentId: req.saleAgentId });
    };
    const mkAgentUser = async (name) => {
      const user = await createTestUser({ company, adminAccess: false });
      const agent = await SaleAgent.create({ business, agentNumber: `AG-${++seq}`, fullName: name, userId: user._id });
      return { user, agent, call: as(user) };
    };
    const manager = await createTestUser({ company });
    const mkDealFor = async (agentCall, agentId) => {
      const n = ++seq;
      const listing = await SaleListing.create({ business, listingNumber: `L-INVS-${n}`, title: `Unit ${n}`, askingPrice: 1_000_000, unitNumber: `U${n}` });
      const buyer = await SaleBuyer.create({ business, buyerNumber: `B-INVS-${n}`, fullName: `Buyer ${n}`, phone: `0711${n}`, assignedAgent: agentId });
      const { payload } = await agentCall(createDeal, { body: { listing: String(listing._id), buyer: String(buyer._id), agreedPrice: 1_000_000 } });
      return payload;
    };
    return { business, manager, managerCall: as(manager), mkAgentUser, mkDealFor };
  };

  it("an agent only sees invoices on their own deals; a manager sees all", async () => {
    const { managerCall, mkAgentUser, mkDealFor } = await setupScoped();
    const a = await mkAgentUser("Agent A");
    const b = await mkAgentUser("Agent B");
    const dealA = await mkDealFor(a.call, a.agent._id);
    const dealB = await mkDealFor(b.call, b.agent._id);
    const invA = await a.call(createInvoice, { body: { deal: String(dealA._id) } });
    const invB = await b.call(createInvoice, { body: { deal: String(dealB._id) } });

    const aList = await a.call(listInvoices);
    expect(aList.payload.data.map((i) => String(i._id))).toEqual([String(invA.payload._id)]);

    await expect(a.call(getInvoice, { params: { id: String(invB.payload._id) } })).rejects.toThrow(/not found/i);
    const bOwn = await b.call(getInvoice, { params: { id: String(invB.payload._id) } });
    expect(String(bOwn.payload._id)).toBe(String(invB.payload._id));

    const mgrList = await managerCall(listInvoices);
    expect(mgrList.payload.data.length).toBe(2);
  });
});
