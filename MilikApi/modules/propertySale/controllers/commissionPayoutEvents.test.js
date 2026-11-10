// listCommissionPayoutEvents now unwinds/sorts/pages tranches in the database — same rows, order,
// totals, date filter and isReversible flag the old load-everything-then-sort-in-JS version produced.
import { describe, it, expect } from "vitest";
import mongoose from "mongoose";
import { callController } from "../../../test/callController.js";
import { createTestCompany, createTestUser } from "../../../test/factories.js";
import SaleAgent from "../models/SaleAgent.js";
import SaleCommission from "../models/SaleCommission.js";
import { listCommissionPayoutEvents } from "./commissionsController.js";

const oid = () => new mongoose.Types.ObjectId();

const setup = async () => {
  const company = await createTestCompany({ modules: { propertySale: true } });
  const user = await createTestUser({ company });
  const business = company._id;
  const agentA = await SaleAgent.create({ business, agentNumber: "AG-A", fullName: "Agent A", phone: "0711000001" });
  const agentB = await SaleAgent.create({ business, agentNumber: "AG-B", fullName: "Agent B", phone: "0711000002" });
  const tranche = (amount, date, extra = {}) => ({ amount, whtAmount: 0, netAmount: amount, method: "mpesa", date: new Date(date), reference: `R-${amount}`, ...extra });
  const base = { business, deal: oid(), saleAmount: 1_000_000, commissionRate: 1, commissionAmount: 10_000 };
  const c1 = await SaleCommission.create({ ...base, commissionNumber: "COM-1", agent: agentA._id, status: "paid", payouts: [tranche(4_000, "2026-01-05"), tranche(6_000, "2026-03-01")] });
  const c2 = await SaleCommission.create({ ...base, commissionNumber: "COM-2", agent: agentB._id, status: "approved", payouts: [tranche(3_000, "2026-02-10"), tranche(2_000, "2026-03-01")] });
  await SaleCommission.create({ ...base, commissionNumber: "COM-3", agent: agentA._id, status: "pending", payouts: [] });
  const call = (query = {}) => callController(listCommissionPayoutEvents, { user, query });
  return { call, c1, c2, agentA };
};

describe("listCommissionPayoutEvents", () => {
  it("one row per tranche, newest first, ties kept in commission then tranche order, reversible only on a paid commission's last tranche", async () => {
    const { call, c1, c2 } = await setup();
    const { payload } = await call();
    expect(payload.total).toBe(4);
    expect(payload.pages).toBe(1);
    expect(payload.data.map((e) => [e.commissionNumber, e.amount])).toEqual([
      ["COM-1", 6_000], ["COM-2", 2_000], ["COM-2", 3_000], ["COM-1", 4_000],
    ]);
    expect(payload.data.map((e) => e.isReversible)).toEqual([true, false, false, false]);
    expect(String(payload.data[0].commissionId)).toBe(String(c1._id));
    expect(payload.data[1].commissionStatus).toBe("approved");
    expect(payload.data[1].agent.fullName).toBe("Agent B");
    expect(String(payload.data[2]._id)).toBe(String(c2.payouts[0]._id));
  });

  it("pages, filters by tranche date and by agent", async () => {
    const { call, agentA } = await setup();
    const p2 = await call({ page: 2, limit: 3 });
    expect(p2.payload.total).toBe(4);
    expect(p2.payload.pages).toBe(2);
    expect(p2.payload.data.map((e) => e.amount)).toEqual([4_000]);

    const window = await call({ dateFrom: "2026-02-01", dateTo: "2026-02-28" });
    expect(window.payload.data.map((e) => e.amount)).toEqual([3_000]);
    expect(window.payload.total).toBe(1);

    const byAgent = await call({ agentId: String(agentA._id) });
    expect(byAgent.payload.data.map((e) => e.amount)).toEqual([6_000, 4_000]);

    const search = await call({ search: "com-2" });
    expect(search.payload.data.map((e) => e.amount)).toEqual([2_000, 3_000]);
  });
});
