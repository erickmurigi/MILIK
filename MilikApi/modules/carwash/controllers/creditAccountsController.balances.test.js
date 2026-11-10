// 1. Account balances are now computed in one aggregation (jobs joined to their payments in the
//    database) instead of loading every job of the account into Node. The previous JS
//    implementation is the reference: balances must be identical, including shared plates, a job
//    reachable both by plate and by creditAccount, cancelled jobs, discounts above price,
//    overpayment, float-cent payments and accounts with no activity.
// 2. Regression: several payment-total aggregates matched on the string business id, which
//    aggregate() never casts, so they always saw zero payments — recent-job balances on the account
//    page, statement lines/opening balance, and FIFO account payments (which then charged a
//    partially paid job its full price again).
import { describe, it, expect } from "vitest";
import mongoose from "mongoose";
import CarWashCustomer from "../models/CarWashCustomer.js";
import CarWashCreditAccount from "../models/CarWashCreditAccount.js";
import CarWashJob from "../models/CarWashJob.js";
import CarWashPayment from "../models/CarWashPayment.js";
import { computeAccountBalance, listAccounts, getAccount, recordAccountPayment, generateStatement } from "./creditAccountsController.js";
import { round2 } from "../../../utils/math.js";
import { callController } from "../../../test/callController.js";
import { createTestCompany, createTestUser } from "../../../test/factories.js";

// ── previous implementation (reference) ──
const oldBalances = async (business, accounts) => {
  const businessOid = new mongoose.Types.ObjectId(String(business));
  const allPlates = [...new Set(accounts.flatMap((a) => (a.plates || []).filter(Boolean)))];
  const or = [{ creditAccount: { $in: accounts.map((a) => a._id) } }];
  if (allPlates.length) or.push({ plateNumber: { $in: allPlates } });
  const allJobs = await CarWashJob.find({ business: businessOid, status: { $nin: ["cancelled"] }, $or: or })
    .select("_id price discountAmount creditAccount plateNumber").lean();
  const rows = await CarWashPayment.aggregate([
    { $match: { business: businessOid, job: { $in: allJobs.map((j) => j._id) } } },
    { $group: { _id: "$job", paid: { $sum: "$amount" } } },
  ]);
  const paidByJob = new Map(rows.map((r) => [String(r._id), Number(r.paid)]));
  const plateToAccounts = new Map();
  accounts.forEach((acc) => (acc.plates || []).forEach((p) => {
    if (!plateToAccounts.has(p)) plateToAccounts.set(p, new Set());
    plateToAccounts.get(p).add(String(acc._id));
  }));
  const accountJobs = new Map(accounts.map((a) => [String(a._id), new Set()]));
  for (const job of allJobs) {
    if (job.creditAccount) accountJobs.get(String(job.creditAccount))?.add(job);
    for (const id of plateToAccounts.get(job.plateNumber) || []) accountJobs.get(id)?.add(job);
  }
  const out = {};
  for (const [id, jobs] of accountJobs) {
    let inv = 0, paid = 0;
    for (const j of jobs) { inv += Math.max(0, Number(j.price || 0) - Number(j.discountAmount || 0)); paid += paidByJob.get(String(j._id)) || 0; }
    out[id] = round2(Math.max(0, inv - paid));
  }
  return out;
};

let seq = 0;
const seed = async () => {
  const company = await createTestCompany({ modules: { carwash: true } });
  const other = await createTestCompany({ modules: { carwash: true } });
  const user = await createTestUser({ company });
  const business = company._id;
  const customer = await CarWashCustomer.create({ business, name: "Fleet Co", plates: ["KAA001A"] });
  const acc = (o) => CarWashCreditAccount.create({ business, customer: customer._id, accountNumber: `CWAC-${++seq}`, ...o });
  const A = await acc({ accountType: "monthly", plates: ["KAA001A", "KAA002A"] });
  const B = await acc({ accountType: "credit", plates: ["KAA002A", "KAA003A"] });
  const C = await acc({ accountType: "credit", plates: [] });               // no activity at all
  const D = await acc({ accountType: "voucher", plates: [] });
  const job = (o) => CarWashJob.create({ business, jobNumber: `CW-B-${++seq}`, status: "done", ...o });
  const pay = (j, amount, b = business) => CarWashPayment.create({ business: b, job: j._id, amount, method: "cash" });

  const jA1 = await job({ creditAccount: A._id, plateNumber: "KAA001A", price: 1000, discountAmount: 100, paymentStatus: "partial" });
  await pay(jA1, 400);
  const jA2 = await job({ creditAccount: A._id, plateNumber: "KZZ999Z", price: 500, paymentStatus: "paid" });
  await pay(jA2, 500);
  await job({ plateNumber: "KAA002A", price: 300 });                              // shared plate: owed to A and B
  await job({ creditAccount: B._id, plateNumber: "KAA001A", price: 200 });       // B by account, A by plate
  await job({ creditAccount: B._id, plateNumber: "KAA003A", price: 9999, status: "cancelled" });
  await job({ creditAccount: B._id, plateNumber: "KAA003A", price: 100, discountAmount: 150 });
  const jOver = await job({ creditAccount: A._id, plateNumber: "KAA001A", price: 100 });
  await pay(jOver, 150);
  const jF = await job({ creditAccount: D._id, plateNumber: "KBB111B", price: 100.01 });
  await pay(jF, 33.33); await pay(jF, 33.33); await pay(jF, 33.34);
  await CarWashJob.create({ business: other._id, jobNumber: "CW-OTHER", plateNumber: "KAA001A", price: 777, status: "done" });
  return { business, user, A, B, C, D, jA1 };
};

describe("credit account balances (aggregation)", () => {
  it("listAccounts balances equal the previous JS computation", async () => {
    const { business, user, A, B, C, D } = await seed();
    const res = await callController(listAccounts, { user, query: {} });
    const got = Object.fromEntries(res.payload.data.map((a) => [String(a._id), a.currentBalance]));
    const accounts = await CarWashCreditAccount.find({ business }).lean();
    expect(got).toEqual(await oldBalances(business, accounts));
    expect(got[String(A._id)]).toBe(round2(900 + 500 + 300 + 200 + 100 - 400 - 500 - 150));
    expect(got[String(B._id)]).toBe(300 + 200);
    expect(got[String(C._id)]).toBe(0);
    expect(got[String(D._id)]).toBe(0.01);
  });

  it("computeAccountBalance equals the previous computation for every account, and is 0 with no jobs", async () => {
    const { business, A, B, C, D } = await seed();
    for (const acc of [A, B, C, D]) {
      const [expected] = Object.values(await oldBalances(business, [acc]));
      expect(await computeAccountBalance(business, acc._id, acc.plates), acc.accountNumber).toBe(expected);
    }
    expect(await computeAccountBalance(business, new mongoose.Types.ObjectId(), [])).toBe(0);
  });
});

describe("payment totals on account pages and payments see existing payments", () => {
  it("getAccount reports what each recent job has already been paid", async () => {
    const { user, A, jA1 } = await seed();
    const res = await callController(getAccount, { user, params: { id: String(A._id) } });
    const line = res.payload.data.jobs.find((j) => String(j._id) === String(jA1._id));
    expect(line).toMatchObject({ paidAmount: 400, outstanding: 500 });
  });

  it("an account payment settles only what a partially paid job still owes, then moves to the next job", async () => {
    const { business, user, A, jA1 } = await seed();
    const later = await CarWashJob.create({ business, jobNumber: "CW-LATER", creditAccount: A._id, plateNumber: "KAA001A", price: 300, status: "done", createdAt: new Date(Date.now() + 1000) });
    // FIFO: jA1 still owes 500, the unlinked shared-plate job (KAA002A) gets linked and owes 300, then `later`.
    const res = await callController(recordAccountPayment, { user, params: { id: String(A._id) }, body: { amount: 1100, method: "cash" } });
    const byJob = Object.fromEntries(res.payload.data.allocations.map((a) => [String(a.jobId), a.applied]));
    expect(byJob[String(jA1._id)]).toBe(500);
    expect(byJob[String(later._id)]).toBe(300);
    expect(res.payload.data.excessCredit).toBe(0);
    expect((await CarWashJob.findById(jA1._id)).paymentStatus).toBe("paid");
  });

  it("a generated statement carries each job's paid amount and nets prior payments into the opening balance", async () => {
    const { user, A } = await seed();
    const res = await callController(generateStatement, {
      user, params: { id: String(A._id) },
      body: { periodStart: new Date(Date.now() - 86_400_000).toISOString(), periodEnd: new Date(Date.now() + 86_400_000).toISOString() },
    });
    const stmt = res.payload.data;
    expect(stmt.totalPaid).toBe(400 + 500 + 150);
    expect(stmt.openingBalance).toBe(0);
  });
});
