// Car Wash scalability pass: equivalence tests for the endpoints moved into the database, plus
// regressions for the bugs found along the way.
import { describe, it, expect } from "vitest";
import mongoose from "mongoose";
import CarWashJob from "../models/CarWashJob.js";
import CarWashPayment from "../models/CarWashPayment.js";
import CarWashCustomer from "../models/CarWashCustomer.js";
import CarWashCreditAccount from "../models/CarWashCreditAccount.js";
import CarWashAccountStatement from "../models/CarWashAccountStatement.js";
import CarWashExpense from "../models/CarWashExpense.js";
import CarWashDeposit from "../models/CarWashDeposit.js";
import CarWashStaff from "../models/CarWashStaff.js";
import CarWashStaffDamage from "../models/CarWashStaffDamage.js";
import { listUnpaidJobs } from "./mpesaCallbackController.js";
import { processDueBilling } from "./creditAccountsController.js";
import { listJobs } from "./jobsController.js";
import { listExpenses } from "./expensesController.js";
import { listDeposits } from "./depositsController.js";
import { listDamagesBalances } from "./damagesController.js";
import { listCustomersEnriched, backfillCustomerStats } from "./loyaltyController.js";
import { round2 } from "../../../utils/math.js";
import { callController } from "../../../test/callController.js";
import { createTestCompany, createTestUser } from "../../../test/factories.js";

// the shared fake res has no set(); listCustomersEnriched sets Cache-Control
const withResSet = (fn) => (req, res, next) => { res.set = () => res; return fn(req, res, next); };

let seq = 0;
const setup = async () => {
  const company = await createTestCompany({ modules: { carwash: true } });
  const user = await createTestUser({ company });
  return { company, user, business: company._id };
};
const job = (business, o = {}) => CarWashJob.create({ business, jobNumber: `CW-S-${++seq}`, plateNumber: `KAA${seq}A`, price: 500, status: "done", ...o });
const pay = (business, j, amount, method = "cash") => CarWashPayment.create({ business, job: j._id, amount, method });

// previous listUnpaidJobs body (reference)
const oldUnpaid = async (business) => {
  const since = new Date(); since.setMonth(since.getMonth() - 6);
  const jobs = await CarWashJob.find({ business, status: { $nin: ["cancelled"] }, createdAt: { $gte: since } })
    .select("jobNumber plateNumber customerName serviceName price discountAmount createdAt creditAccount").sort({ createdAt: -1 }).lean();
  if (!jobs.length) return [];
  const payTotals = await CarWashPayment.aggregate([
    { $match: { business: new mongoose.Types.ObjectId(String(business)), job: { $in: jobs.map((j) => j._id) } } },
    { $group: { _id: "$job", paid: { $sum: "$amount" } } },
  ]);
  const paidMap = new Map(payTotals.map((p) => [String(p._id), round2(p.paid)]));
  const unpaid = [];
  for (const j of jobs) {
    const net = round2(Math.max(0, Number(j.price || 0) - Number(j.discountAmount || 0)));
    const paid = paidMap.get(String(j._id)) || 0;
    const outstanding = round2(net - paid);
    if (outstanding > 0) unpaid.push({ ...j, net, paid, outstanding });
  }
  return unpaid.slice(0, 500);
};

describe("listUnpaidJobs (aggregation)", () => {
  it("returns exactly what the previous load-everything version returned", async () => {
    const { user, business } = await setup();
    const day = (n) => new Date(Date.now() - n * 86_400_000);
    await job(business, { createdAt: day(1) });                                             // unpaid
    const partial = await job(business, { createdAt: day(2), discountAmount: 50 }); await pay(business, partial, 200);
    const paid = await job(business, { createdAt: day(3) }); await pay(business, paid, 500);
    const over = await job(business, { createdAt: day(4) }); await pay(business, over, 600);
    const cents = await job(business, { createdAt: day(5), price: 100 });
    await pay(business, cents, 33.33); await pay(business, cents, 33.33); await pay(business, cents, 33.34); // float sum, settled
    const cent = await job(business, { createdAt: day(6), price: 100 }); await pay(business, cent, 99.99);   // one cent left
    await job(business, { createdAt: day(7), price: 100, discountAmount: 150 });              // discount above price
    await job(business, { createdAt: day(8), status: "cancelled" });
    await job(business, { createdAt: day(250) });                                             // outside the 6-month window

    const res = await callController(listUnpaidJobs, { user });
    const expected = await oldUnpaid(business);
    expect(res.payload.data.map((j) => ({ ...j, _id: String(j._id) }))).toEqual(expected.map((j) => ({ ...j, _id: String(j._id) })));
    expect(res.payload.data.map((j) => j.outstanding)).toEqual([500, 250, 0.01]);
  });

  it("returns an empty list with no jobs", async () => {
    const { user } = await setup();
    expect((await callController(listUnpaidJobs, { user })).payload.data).toEqual([]);
  });
});

describe("monthly billing cron", () => {
  it.skipIf(new Date().getDate() > 28)("bills every due account of one business (no statement-number collision)", async () => {
    const { business } = await setup();
    const customer = await CarWashCustomer.create({ business, name: "No Phone Fleet" });
    const accounts = await CarWashCreditAccount.create([1, 2, 3].map((n) => ({
      business, customer: customer._id, accountNumber: `CWAC-BILL-${n}`, accountType: "monthly", billingDay: new Date().getDate(),
    })));
    for (const acc of accounts) await job(business, { creditAccount: acc._id });

    const results = await processDueBilling(business);
    expect(results).toHaveLength(3);
    const numbers = (await CarWashAccountStatement.find({ business }).lean()).map((s) => s.statementNumber);
    expect(new Set(numbers).size).toBe(3);
  });
});

describe("listJobs status filter", () => {
  it("accepts a comma list (washboard open stages) and still treats a single value as before", async () => {
    const { user, business } = await setup();
    for (const status of ["waiting", "washing", "ready", "done", "cancelled"]) await job(business, { status });
    const multi = await callController(listJobs, { user, query: { status: "waiting,washing,drying,ready" } });
    expect(multi.payload.jobs.map((j) => j.status).sort()).toEqual(["ready", "waiting", "washing"]);
    const single = await callController(listJobs, { user, query: { status: "done" } });
    expect(single.payload.jobs.map((j) => j.status)).toEqual(["done"]);
  });

  it("payment-method filter returns each job paid that way once", async () => {
    const { user, business } = await setup();
    const a = await job(business); await pay(business, a, 100, "mpesa"); await pay(business, a, 100, "mpesa");
    const b = await job(business); await pay(business, b, 100, "cash");
    const res = await callController(listJobs, { user, query: { paymentMethod: "mpesa" } });
    expect(res.payload.jobs.map((j) => String(j._id))).toEqual([String(a._id)]);
  });
});

describe("branch-scoped and business-scoped aggregates", () => {
  it("a branch-scoped user's expense summary counts their branch's expenses", async () => {
    const { company, user, business } = await setup();
    const branch = new mongoose.Types.ObjectId();
    const branchUser = { ...user, companyAssignments: [{ company: String(company._id), carwashBranch: String(branch) }] };
    await CarWashExpense.create([
      { business, branch, expenseNumber: "CWE-1", category: "Soap", amount: 120, status: "paid" },
      { business, branch: new mongoose.Types.ObjectId(), expenseNumber: "CWE-2", category: "Soap", amount: 999, status: "paid" },
    ]);
    const res = await callController(listExpenses, { user: branchUser, query: {} });
    expect(res.payload.expenses).toHaveLength(1);
    expect(res.payload.summary.paid).toEqual({ amount: 120, count: 1 });
    expect(res.payload.summary.totalAmount).toBe(120);
  });

  it("a branch-scoped user's deposit summary counts their branch's deposits", async () => {
    const { company, user, business } = await setup();
    const branch = new mongoose.Types.ObjectId();
    const branchUser = { ...user, companyAssignments: [{ company: String(company._id), carwashBranch: String(branch) }] };
    await CarWashDeposit.create([
      { business, branch, depositNumber: "CWD-1", amount: 4000, status: "confirmed" },
      { business, branch: new mongoose.Types.ObjectId(), depositNumber: "CWD-2", amount: 999, status: "confirmed" },
    ]);
    const res = await callController(listDeposits, { user: branchUser, query: {} });
    expect(res.payload.deposits).toHaveLength(1);
    expect(res.payload.summary.confirmed).toEqual({ amount: 4000, count: 1 });
  });

  it("damages balances list staff with pending, deducted or waived damages", async () => {
    const { user, business } = await setup();
    const staff = await CarWashStaff.create({ business, name: "Dan", startDate: new Date() });
    await CarWashStaffDamage.create([
      { business, staff: staff._id, amount: 300, description: "Mirror", status: "pending" },
      { business, staff: staff._id, amount: 100, description: "Hose", status: "waived" },
    ]);
    const res = await callController(listDamagesBalances, { user });
    expect(res.payload.data).toHaveLength(1);
    expect(res.payload.data[0]).toMatchObject({ pendingAmount: 300, totalWaived: 100, totalDeducted: 0 });
  });
});

describe("customers list outstanding total", () => {
  it("equals the previous all-customer floor-at-zero sum", async () => {
    const { user, business } = await setup();
    await CarWashCustomer.create([
      { business, name: "Owes", plates: ["KCA1A"], stats: { outstanding: 120.5 } },
      { business, name: "Owes too", plates: ["KCA2A"], stats: { outstanding: 79.5 } },
      { business, name: "In credit", plates: ["KCA3A"], stats: { outstanding: -40 } },
      { business, name: "Settled", plates: ["KCA4A"], stats: { outstanding: 0 } },
      { business, name: "No stats", plates: ["KCA5A"] },
    ]);
    const [old] = await CarWashCustomer.aggregate([
      { $match: { business } },
      { $group: { _id: null, total: { $sum: { $max: [0, { $ifNull: ["$stats.outstanding", 0] }] } } } },
    ]);
    const res = await callController(withResSet(listCustomersEnriched), { user, query: {} });
    expect(res.payload.globalStats.totalOutstanding).toBe(round2(old.total));
    expect(res.payload.globalStats.totalOutstanding).toBe(200);
  });

  it("is 0 with no customers", async () => {
    const { user } = await setup();
    const res = await callController(withResSet(listCustomersEnriched), { user, query: {} });
    expect(res.payload.globalStats.totalOutstanding).toBe(0);
  });
});

describe("customer stats backfill (batched)", () => {
  it("recomputes every customer's stats, including customers with several plates", async () => {
    const { user, business } = await setup();
    const multi = await CarWashCustomer.create({ business, name: "Two cars", plates: ["KDA1A", "KDA2A"] });
    const single = await CarWashCustomer.create({ business, name: "One car", plates: ["KDB1A"] });
    await CarWashCustomer.create({ business, name: "No plates", plates: [] });
    const j1 = await job(business, { plateNumber: "KDA1A", price: 400 }); await pay(business, j1, 400);
    await job(business, { plateNumber: "KDA2A", price: 300, discountAmount: 50 });
    await job(business, { plateNumber: "KDB1A", price: 200, status: "cancelled" });
    const j4 = await job(business, { plateNumber: "KDB1A", price: 100 }); await pay(business, j4, 30);

    const res = await callController(backfillCustomerStats, { user });
    expect(res.payload).toMatchObject({ processed: 3, failed: 0 });
    expect((await CarWashCustomer.findById(multi._id).lean()).stats).toMatchObject({ totalJobs: 2, totalInvoiced: 650, totalPaid: 400, outstanding: 250 });
    expect((await CarWashCustomer.findById(single._id).lean()).stats).toMatchObject({ totalJobs: 1, totalInvoiced: 100, totalPaid: 30, outstanding: 70 });
  });
});
