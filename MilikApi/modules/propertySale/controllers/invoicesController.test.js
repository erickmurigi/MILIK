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
import { createInvoice, getInvoice, listInvoices, voidInvoice } from "./invoicesController.js";
import SalePaymentSchedule from "../models/SalePaymentSchedule.js";
import SaleInvoice from "../models/SaleInvoice.js";
import SaleDeal from "../models/SaleDeal.js";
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

    // a second whole-sale invoice is refused until the first is voided
    await expect(call(createInvoice, { body: { deal: String(deal._id) } })).rejects.toThrow(/already has invoice INV-00001/);
    await call(voidInvoice, { params: { id: String(res.payload._id) }, body: { reason: "Wrong charges" } });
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
    const first = await call(createInvoice, { body: { deal: String(deal._id) } });
    await call(voidInvoice, { params: { id: String(first.payload._id) }, body: { reason: "Reissue" } });
    await call(createInvoice, { body: { deal: String(deal._id) } });

    // void invoices are hidden unless asked for
    const { payload } = await call(listInvoices, { query: { deal: String(deal._id) } });
    expect(payload.data.map((i) => i.invoiceNumber)).toEqual(["INV-00002"]);
    const all = await call(listInvoices, { query: { deal: String(deal._id), status: "all" } });
    expect(all.payload.data.map((i) => i.invoiceNumber)).toEqual(["INV-00002", "INV-00001"]);
    expect(all.payload.data[1].paymentStatus).toBe("void");
  });

  it("gives a whole-sale invoice a due date from the company's payment days, and an unpaid status", async () => {
    const { call, deal } = await setup();
    const res = await call(createInvoice, { body: { deal: String(deal._id), issueDate: "2030-03-01" } });
    expect(new Date(res.payload.dueDate).toISOString().slice(0, 10)).toBe("2030-03-15");
    expect(res.payload).toMatchObject({ kind: "full", paymentStatus: "unpaid", paidAmount: 0, balance: 1_050_000 });
  });

  it("invoices one instalment once, at its own due date, and tracks it as it's paid", async () => {
    const { business, call, deal } = await setup();
    const mk = (n, due, amount) => SalePaymentSchedule.create({ business, deal: deal._id, installmentNumber: n, dueDate: new Date(due), expectedAmount: amount });
    const item = await mk(1, "2020-01-10", 300_000);
    await mk(2, "2099-02-10", 700_000);

    const res = await call(createInvoice, { body: { deal: String(deal._id), scheduleItem: String(item._id), issueDate: "2020-01-01" } });
    expect(res.payload).toMatchObject({ kind: "instalment", totalAmount: 300_000, paymentStatus: "overdue" });
    expect(res.payload.lines).toEqual([{ label: "Instalment 1 of 2", amount: 300_000 }]);
    expect(new Date(res.payload.dueDate).toISOString().slice(0, 10)).toBe("2020-01-10");
    await expect(call(createInvoice, { body: { deal: String(deal._id), scheduleItem: String(item._id) } })).rejects.toThrow(/already has invoice/);

    await SalePaymentSchedule.updateOne({ _id: item._id }, { $set: { amountPaid: 100_000 } });
    expect((await call(getInvoice, { params: { id: String(res.payload._id) } })).payload).toMatchObject({ paidAmount: 100_000, balance: 200_000, paymentStatus: "overdue" });
    await SalePaymentSchedule.updateOne({ _id: item._id }, { $set: { amountPaid: 300_000, status: "paid" } });
    expect((await call(getInvoice, { params: { id: String(res.payload._id) } })).payload.paymentStatus).toBe("paid");
    await expect(call(createInvoice, { body: { deal: String(deal._id), scheduleItem: String(item._id) } })).rejects.toThrow(/already paid/);

    // a whole-sale invoice can still be raised alongside instalment invoices
    const whole = await call(createInvoice, { body: { deal: String(deal._id) } });
    expect(whole.payload.kind).toBe("full");
  });

  it("needs a reason to void, and a void invoice can't be voided again", async () => {
    const { call, deal } = await setup();
    const res = await call(createInvoice, { body: { deal: String(deal._id) } });
    await expect(call(voidInvoice, { params: { id: String(res.payload._id) }, body: {} })).rejects.toThrow(/reason/);
    const voided = await call(voidInvoice, { params: { id: String(res.payload._id) }, body: { reason: "Duplicate" } });
    expect(voided.payload).toMatchObject({ status: "void", voidReason: "Duplicate", paymentStatus: "void" });
    await expect(call(voidInvoice, { params: { id: String(res.payload._id) }, body: { reason: "Again" } })).rejects.toThrow(/already void/);
  });

  it("rejects an invoice for a deal that doesn't exist", async () => {
    const { call } = await setup();
    await expect(
      call(createInvoice, { body: { deal: "64b000000000000000000000" } })
    ).rejects.toThrow(/Deal not found/);
  });

  it("treats an invoice from before invoice statuses existed as live: it blocks a second one and can be voided", async () => {
    const { business, call, deal } = await setup();
    const legacy = await SaleInvoice.collection.insertOne({
      business, deal: deal._id, invoiceNumber: "INV-OLD-1", issueDate: new Date(), lines: [{ label: "Purchase Price", amount: 1_000_000 }], totalAmount: 1_000_000,
    });
    await expect(call(createInvoice, { body: { deal: String(deal._id) } })).rejects.toThrow(/already has invoice INV-OLD-1/);
    const voided = await call(voidInvoice, { params: { id: String(legacy.insertedId) }, body: { reason: "Duplicate" } });
    expect(voided.payload.status).toBe("void");
    expect((await call(createInvoice, { body: { deal: String(deal._id) } })).statusCode).toBe(201);
  });

  it("refuses to invoice a deposit-only sale", async () => {
    const { business, call, deal } = await setup();
    await SaleDeal.updateOne({ _id: deal._id, business }, { $set: { collectionMode: "deposit_only" } });
    await expect(call(createInvoice, { body: { deal: String(deal._id) } })).rejects.toThrow(/Deposit-only sales aren't invoiced/);
  });

  it("the database itself allows only one live invoice per instalment and per whole sale", async () => {
    const { business, deal } = await setup();
    await SaleInvoice.init();
    const base = { business, deal: deal._id, issueDate: new Date(), lines: [{ label: "x", amount: 1 }], totalAmount: 1 };
    const scheduleItem = new SaleInvoice()._id;
    await SaleInvoice.create({ ...base, invoiceNumber: "U-1", kind: "instalment", scheduleItem });
    await expect(SaleInvoice.create({ ...base, invoiceNumber: "U-2", kind: "instalment", scheduleItem })).rejects.toMatchObject({ code: 11000 });
    await SaleInvoice.create({ ...base, invoiceNumber: "U-3" });
    await expect(SaleInvoice.create({ ...base, invoiceNumber: "U-4" })).rejects.toMatchObject({ code: 11000 });
    // void ones don't count
    await SaleInvoice.updateOne({ business, invoiceNumber: "U-3" }, { $set: { status: "void" } });
    await expect(SaleInvoice.create({ ...base, invoiceNumber: "U-5" })).resolves.toBeTruthy();
  });

  it("filters by issueDate range", async () => {
    const { call, deal } = await setup();
    const res = await call(createInvoice, { body: { deal: String(deal._id) } });
    const todayStr = new Date(Date.now() + 3 * 3_600_000).toISOString().slice(0, 10); // today in EAT, the day filters use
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
