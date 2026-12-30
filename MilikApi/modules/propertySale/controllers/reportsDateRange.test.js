// Property Sales date ranges: whole East Africa Time days, both ends inclusive, on the sales-agents
// report, the conversion funnel and the offers list.
import { describe, it, expect } from "vitest";
import mongoose from "mongoose";
import { callController } from "../../../test/callController.js";
import { createTestCompany, createTestUser } from "../../../test/factories.js";
import SaleAgent from "../models/SaleAgent.js";
import SaleDeal from "../models/SaleDeal.js";
import SaleCommission from "../models/SaleCommission.js";
import SaleOffer from "../models/SaleOffer.js";
import SaleLead from "../models/SaleLead.js";
import SaleBuyer from "../models/SaleBuyer.js";
import { saleDateRange } from "../services/saleDateRange.js";
import { getAgentsPerformance, getConversionFunnel } from "./reportsController.js";
import { listOffers } from "./offersController.js";

const oid = () => new mongoose.Types.ObjectId();
// 00:30 on that day in Nairobi = 21:30Z the day before, the case UTC day bounds got wrong
const eatEarly = (ymd) => new Date(`${ymd}T00:30:00+03:00`);
const setCreatedAt = (Model, _id, date) => Model.collection.updateOne({ _id }, { $set: { createdAt: date } });

describe("saleDateRange", () => {
  it("covers whole EAT days, both ends inclusive", () => {
    const r = saleDateRange("2026-03-01", "2026-03-31");
    expect(r.$gte.toISOString()).toBe("2026-02-28T21:00:00.000Z");
    expect(r.$lte.toISOString()).toBe("2026-03-31T20:59:59.999Z");
    expect(saleDateRange("", "")).toBeNull();
    expect(saleDateRange("not a date", "")).toBeNull();
    expect(Object.keys(saleDateRange("2026-03-01", ""))).toEqual(["$gte"]);
  });
});

describe("date ranges on reports and lists", () => {
  const setup = async () => {
    const company = await createTestCompany({ modules: { propertySale: true } });
    const user = await createTestUser({ company });
    const business = company._id;
    const agent = await SaleAgent.create({ business, agentNumber: "AG-1", fullName: "Agent One", phone: "0711000001" });

    // two March deals (one closed, one at 00:30 EAT on 1 March), one February deal
    const d1 = await SaleDeal.create({ business, dealNumber: "D-1", listing: oid(), buyer: oid(), agent: agent._id, agreedPrice: 1_000_000, status: "closed", dealDate: eatEarly("2026-03-01") });
    await SaleDeal.create({ business, dealNumber: "D-2", listing: oid(), buyer: oid(), agent: agent._id, agreedPrice: 2_000_000, status: "active", dealDate: new Date("2026-03-31T12:00:00Z") });
    await SaleDeal.create({ business, dealNumber: "D-3", listing: oid(), buyer: oid(), agent: agent._id, agreedPrice: 4_000_000, status: "closed", dealDate: new Date("2026-02-10T12:00:00Z") });

    const base = { business, deal: d1._id, agent: agent._id, saleAmount: 1_000_000, commissionRate: 1 };
    const tranche = (amount, date) => ({ amount, whtAmount: 0, netAmount: amount, method: "mpesa", date });
    // raised in February, paid 3,000 in February and 7,000 in March
    const c1 = await SaleCommission.create({ ...base, commissionNumber: "C-1", commissionAmount: 10_000, status: "paid", payouts: [tranche(3_000, new Date("2026-02-20T09:00:00Z")), tranche(7_000, new Date("2026-03-05T09:00:00Z"))] });
    // raised in March, still owed
    const c2 = await SaleCommission.create({ ...base, commissionNumber: "C-2", commissionAmount: 20_000, status: "approved" });
    // raised in February, still owed
    const c3 = await SaleCommission.create({ ...base, commissionNumber: "C-3", commissionAmount: 40_000, status: "pending" });
    await setCreatedAt(SaleCommission, c1._id, new Date("2026-02-15T09:00:00Z"));
    await setCreatedAt(SaleCommission, c2._id, new Date("2026-03-10T09:00:00Z"));
    await setCreatedAt(SaleCommission, c3._id, new Date("2026-02-15T09:00:00Z"));

    const buyer = await SaleBuyer.create({ business, buyerNumber: "B-1", fullName: "Jane Wanjiru" });
    const o1 = await SaleOffer.create({ business, offerNumber: "O-1", listing: oid(), buyer: buyer._id, offerAmount: 900_000, offerDate: eatEarly("2026-03-01") });
    await SaleOffer.create({ business, offerNumber: "O-2", listing: oid(), buyer: oid(), offerAmount: 900_000, offerDate: new Date("2026-04-01T06:00:00Z") });
    const lead = await SaleLead.create({ business, leadNumber: "L-1", fullName: "Lead One", phone: "0711000009" });
    await setCreatedAt(SaleLead, lead._id, new Date("2026-03-15T09:00:00Z"));
    await SaleLead.create({ business, leadNumber: "L-2", fullName: "Lead Two", phone: "0711000010" }); // today

    return { user, o1 };
  };

  it("sales agents: deals by deal date, owed by date raised, paid by payout date", async () => {
    const { user } = await setup();
    const all = (await callController(getAgentsPerformance, { user, query: {} })).payload.agents[0];
    expect(all).toMatchObject({ totalDeals: 3, closedDeals: 2, totalRevenue: 5_000_000, commPaid: 10_000, commPending: 60_000 });

    const march = (await callController(getAgentsPerformance, { user, query: { dateFrom: "2026-03-01", dateTo: "2026-03-31" } })).payload.agents[0];
    expect(march).toMatchObject({ totalDeals: 2, closedDeals: 1, activeDeals: 1, totalRevenue: 1_000_000, commPaid: 7_000, commPending: 20_000, closeRate: 50 });

    const feb = (await callController(getAgentsPerformance, { user, query: { dateFrom: "2026-02-01", dateTo: "2026-02-28" } })).payload.agents[0];
    expect(feb).toMatchObject({ totalDeals: 1, closedDeals: 1, commPaid: 3_000, commPending: 40_000 });

    const none = (await callController(getAgentsPerformance, { user, query: { dateFrom: "2025-01-01", dateTo: "2025-01-31" } })).payload.agents;
    expect(none).toEqual([]);
  });

  it("conversion funnel and offers list follow the range", async () => {
    const { user, o1 } = await setup();
    const funnel = (await callController(getConversionFunnel, { user, query: { dateFrom: "2026-03-01", dateTo: "2026-03-31" } })).payload;
    expect(funnel.leads.total).toBe(1);
    expect(funnel.offers.total).toBe(1);
    expect(funnel.deals.total).toBe(2);

    const offers = (await callController(listOffers, { user, query: { dateFrom: "2026-03-01", dateTo: "2026-03-31" } })).payload;
    expect(offers.total).toBe(1);
    expect(String(offers.data[0]._id)).toBe(String(o1._id));

    // the offers search box finds an offer by its buyer, not just its number
    const byBuyer = (await callController(listOffers, { user, query: { search: "wanj" } })).payload;
    expect(byBuyer.data.map((o) => o.offerNumber)).toEqual(["O-1"]);
  });
});
