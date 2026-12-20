// The Property Sales dashboard overview: money owed/overdue, closed deals with no buyer payments,
// inventory value, projects and agents — all from one request.
import { describe, it, expect } from "vitest";
import { callController } from "../../../test/callController.js";
import { createTestCompany, createTestUser } from "../../../test/factories.js";
import SaleProject from "../models/SaleProject.js";
import SaleListing from "../models/SaleListing.js";
import SaleBuyer from "../models/SaleBuyer.js";
import SaleAgent from "../models/SaleAgent.js";
import SaleDeal from "../models/SaleDeal.js";
import SalePayment from "../models/SalePayment.js";
import SalePaymentSchedule from "../models/SalePaymentSchedule.js";
import SaleOffer from "../models/SaleOffer.js";
import { getSalesOverview } from "./reportsController.js";

const daysFromNow = (n) => new Date(Date.now() + n * 86_400_000);
let seq = 0;

describe("sales dashboard overview", () => {
  it("adds up what is owed, overdue and due soon, and flags closed deals with no buyer payments", async () => {
    const company = await createTestCompany({ modules: { propertySale: true, accounts: true } });
    const user = await createTestUser({ company });
    const business = company._id;
    const project = await SaleProject.create({ business, projectNumber: "PRJ-1", name: "Kitengela Plots" });
    const agent = await SaleAgent.create({ business, agentNumber: "AG-1", fullName: "Jane Agent" });
    const unit = async (status = "available", asking = 1_000_000) => {
      const n = ++seq;
      return SaleListing.create({ business, listingNumber: `L-${n}`, title: `Plot ${n}`, unitNumber: String(n), askingPrice: asking, project: project._id, status });
    };
    const deal = async ({ price, paid = 0, status = "active", listingStatus = "under_contract" }) => {
      const n = ++seq;
      const buyer = await SaleBuyer.create({ business, buyerNumber: `B-${n}`, fullName: `Buyer ${n}`, phone: `0711${n}` });
      const listing = await unit(listingStatus, price);
      const d = await SaleDeal.create({ business, dealNumber: `D-${n}`, listing: listing._id, buyer: buyer._id, agent: agent._id, agreedPrice: price, status, dealDate: new Date() });
      if (paid) await SalePayment.create({ business, paymentNumber: `P-${n}`, deal: d._id, amount: paid, status: "paid", paymentDate: new Date() });
      return { d, listing };
    };

    await unit("available", 2_000_000);
    const { d: active } = await deal({ price: 1_000_000, paid: 400_000 });
    await SalePaymentSchedule.create({ business, deal: active._id, installmentNumber: 1, dueDate: daysFromNow(-10), expectedAmount: 300_000, amountPaid: 100_000, status: "upcoming" });
    await SalePaymentSchedule.create({ business, deal: active._id, installmentNumber: 2, dueDate: daysFromNow(15), expectedAmount: 200_000, status: "upcoming" });
    await deal({ price: 3_000_000, status: "closed", listingStatus: "sold" }); // closed, no buyer payments recorded
    const { listing: offerUnit } = await deal({ price: 500_000, status: "cancelled", listingStatus: "available" }); // ignored
    await SaleOffer.create({ business, offerNumber: "O-1", listing: offerUnit._id, buyer: (await SaleBuyer.create({ business, buyerNumber: "BX", fullName: "Offer Buyer", phone: "0799" }))._id, offerAmount: 450_000, status: "pending" });

    const { statusCode, payload } = await callController(getSalesOverview, { user, query: {} });
    expect(statusCode).toBe(200);
    expect(payload.money).toMatchObject({
      contractValue: 4_000_000,
      invoiced: 300_000,        // only the instalment already due (the one due in 15 days is not billed yet)
      collected: 400_000,
      owed: 3_600_000,          // 600k on the active deal + 3m on the closed one
      overdueAmount: 200_000,   // 300k due 10 days ago, 100k of it paid
      overdueCount: 1,
      next30Amount: 200_000,
      next30Count: 1,
      closedNoPayments: 1,
      closedNoPaymentsValue: 3_000_000,
    });
    expect(payload.inventory.available.count).toBe(2);
    expect(payload.offers).toMatchObject({ count: 1, value: 450_000 });
    const m = payload.months[new Date().getMonth()];
    expect(m.salesValue).toBe(4_000_000);
    expect(m.collected).toBe(400_000);
    expect(payload.projects[0]).toMatchObject({ name: "Kitengela Plots", salesValue: 4_000_000, collected: 400_000 });
    expect(payload.agents[0]).toMatchObject({ name: "Jane Agent", deals: 2, value: 4_000_000 });
  }, 60000);

  it("deposit-only deals count the deposit, not the price: expected, collected, owed; confirmed = settled", async () => {
    const company = await createTestCompany({ modules: { propertySale: true, accounts: true } });
    const user = await createTestUser({ company });
    const business = company._id;
    const project = await SaleProject.create({ business, projectNumber: "PRJ-D", name: "Kasarani Homes" });
    const make = async ({ price, deposit, confirmed = [], status = "active" }) => {
      const n = ++seq;
      const buyer = await SaleBuyer.create({ business, buyerNumber: `DB-${n}`, fullName: `Dep Buyer ${n}`, phone: `0722${n}` });
      const listing = await SaleListing.create({ business, listingNumber: `DL-${n}`, title: `House ${n}`, unitNumber: String(n), askingPrice: price, project: project._id, status: status === "closed" ? "sold" : "under_contract" });
      return SaleDeal.create({
        business, dealNumber: `DD-${n}`, listing: listing._id, buyer: buyer._id, agreedPrice: price, status, dealDate: new Date(),
        collectionMode: "deposit_only", depositPct: 5, depositAmount: deposit,
        depositConfirmations: confirmed.map(([amount, voided]) => ({ date: new Date(), amount, voided: Boolean(voided) })),
      });
    };
    await make({ price: 960_000, deposit: 48_000, confirmed: [[48_000]], status: "closed" }); // settled
    await make({ price: 640_000, deposit: 32_000, confirmed: [[10_000], [5_000, true]] });   // 10k confirmed, 5k voided

    const { payload } = await callController(getSalesOverview, { user, query: {} });
    expect(payload.money).toMatchObject({
      contractValue: 1_600_000,   // sales value stays the full price
      expected: 80_000,           // 48k + 32k deposits
      collected: 58_000,          // 48k + 10k (the voided 5k doesn't count)
      owed: 22_000,               // only the unconfirmed deposit
      closedNoPayments: 0,        // a confirmed deposit-only deal is paid, never "no payments"
      depositOnlyDeals: 2,
      depositsPending: 1,
      depositsPendingAmount: 22_000,
    });
    const m = payload.months[new Date().getMonth()];
    expect(m.salesValue).toBe(1_600_000);
    expect(m.expected).toBe(80_000);
    expect(m.collected).toBe(58_000);
    expect(payload.projects[0]).toMatchObject({ name: "Kasarani Homes", depositOnly: true, salesValue: 1_600_000, expected: 80_000, collected: 58_000 });
  }, 60000);

  it("projects plus other properties add up to the headline figures", async () => {
    const company = await createTestCompany({ modules: { propertySale: true, accounts: true } });
    const user = await createTestUser({ company });
    const business = company._id;
    const project = await SaleProject.create({ business, projectNumber: "PRJ-9", name: "Umoja One" });
    const sell = async ({ inProject, price, paid }) => {
      const n = ++seq;
      const buyer = await SaleBuyer.create({ business, buyerNumber: `RB-${n}`, fullName: `R Buyer ${n}`, phone: `0722${n}` });
      const listing = await SaleListing.create({ business, listingNumber: `RL-${n}`, title: `Unit ${n}`, unitNumber: String(n), askingPrice: price, status: "under_contract", ...(inProject ? { project: project._id } : {}) });
      const d = await SaleDeal.create({ business, dealNumber: `RD-${n}`, listing: listing._id, buyer: buyer._id, agreedPrice: price, status: "active", dealDate: new Date() });
      await SalePayment.create({ business, paymentNumber: `RP-${n}`, deal: d._id, amount: paid, status: "paid", paymentDate: new Date() });
    };
    await sell({ inProject: true, price: 1_000_000, paid: 300_000 });
    await sell({ inProject: false, price: 2_000_000, paid: 700_000 }); // standalone property

    const { payload } = await callController(getSalesOverview, { user, query: {} });
    expect(payload.projects).toHaveLength(1);
    expect(payload.otherProperties).toMatchObject({ units: 1, salesValue: 2_000_000, collected: 700_000 });
    const rows = [...payload.projects, payload.otherProperties];
    expect(rows.reduce((t, r) => t + r.collected, 0)).toBe(payload.money.collected);
    expect(rows.reduce((t, r) => t + r.salesValue, 0)).toBe(payload.money.contractValue);
  }, 60000);
});
