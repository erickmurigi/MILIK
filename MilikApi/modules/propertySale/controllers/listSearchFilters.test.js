// The Payments and Commissions search boxes find what their placeholders promise (buyer / agent / deal, not
// just the record number), and the figures above each list follow the same filters as the rows.
import { describe, it, expect } from "vitest";
import mongoose from "mongoose";
import { callController } from "../../../test/callController.js";
import { createTestCompany, createTestUser } from "../../../test/factories.js";
import SaleAgent from "../models/SaleAgent.js";
import SaleBuyer from "../models/SaleBuyer.js";
import SaleDeal from "../models/SaleDeal.js";
import SalePayment from "../models/SalePayment.js";
import SaleCommission from "../models/SaleCommission.js";
import { listPayments } from "./paymentsController.js";
import { listCommissions } from "./commissionsController.js";

const oid = () => new mongoose.Types.ObjectId();

const setup = async () => {
  const company = await createTestCompany({ modules: { propertySale: true } });
  const user = await createTestUser({ company });
  const business = company._id;
  const mary = await SaleBuyer.create({ business, buyerNumber: "B-1", fullName: "Mary Atieno" });
  const john = await SaleBuyer.create({ business, buyerNumber: "B-2", fullName: "John Kamau" });
  const peter = await SaleAgent.create({ business, agentNumber: "AG-1", fullName: "Peter Otieno", phone: "0711000001" });
  const grace = await SaleAgent.create({ business, agentNumber: "AG-2", fullName: "Grace Njeri", phone: "0711000002" });
  const dMary = await SaleDeal.create({ business, dealNumber: "D-100", listing: oid(), buyer: mary._id, agent: peter._id, agreedPrice: 1_000_000 });
  const dJohn = await SaleDeal.create({ business, dealNumber: "D-200", listing: oid(), buyer: john._id, agent: grace._id, agreedPrice: 2_000_000 });
  // Mary's payments carry no buyer of their own: they are found through her deal
  await SalePayment.create({ business, paymentNumber: "P-1", deal: dMary._id, amount: 100_000, status: "paid", paymentDate: new Date("2026-02-10T09:00:00Z") });
  await SalePayment.create({ business, paymentNumber: "P-2", deal: dMary._id, amount: 50_000, status: "paid", paymentDate: new Date("2026-03-10T09:00:00Z"), reference: "QJX123" });
  await SalePayment.create({ business, paymentNumber: "P-3", deal: dJohn._id, buyer: john._id, amount: 400_000, status: "paid", paymentDate: new Date("2026-03-11T09:00:00Z") });
  const base = { business, saleAmount: 1_000_000, commissionRate: 1, status: "pending" };
  await SaleCommission.create({ ...base, commissionNumber: "C-1", deal: dMary._id, agent: peter._id, commissionAmount: 10_000 });
  await SaleCommission.create({ ...base, commissionNumber: "C-2", deal: dJohn._id, agent: grace._id, commissionAmount: 20_000 });
  return { user };
};

describe("Property Sales list search and figures", () => {
  it("payments: search by buyer (through the deal) or reference; Collected follows search and dates", async () => {
    const { user } = await setup();
    const call = async (query) => (await callController(listPayments, { user, query })).payload;

    const byBuyer = await call({ search: "atieno" });
    expect(byBuyer.data.map((p) => p.paymentNumber).sort()).toEqual(["P-1", "P-2"]);
    expect(byBuyer.totalCollected).toBe(150_000);

    expect((await call({ search: "qjx" })).data.map((p) => p.paymentNumber)).toEqual(["P-2"]);

    const march = await call({ dateFrom: "2026-03-01", dateTo: "2026-03-31" });
    expect(march.total).toBe(2);
    expect(march.totalCollected).toBe(450_000);

    expect((await call({ status: "pending" })).totalCollected).toBe(0);
  });

  it("commissions: search by agent name or deal number; the status tiles follow the search", async () => {
    const { user } = await setup();
    const call = async (query) => (await callController(listCommissions, { user, query })).payload;

    const byAgent = await call({ search: "otieno" });
    expect(byAgent.data.map((c) => c.commissionNumber)).toEqual(["C-1"]);
    expect(byAgent.stats.pending).toEqual({ count: 1, amount: 10_000 });

    expect((await call({ search: "d-200" })).data.map((c) => c.commissionNumber)).toEqual(["C-2"]);
    expect((await call({ search: "c-2" })).data.map((c) => c.commissionNumber)).toEqual(["C-2"]);
    expect((await call({})).stats.pending).toEqual({ count: 2, amount: 30_000 });
  });
});
