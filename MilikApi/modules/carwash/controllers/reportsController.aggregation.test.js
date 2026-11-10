// The service report now groups payments by job before joining jobs (and filters jobType on the
// joined job instead of pre-loading every job id of that type), and the staff report sums
// commissions per staff id before joining staff. These tests run the previous pipelines as the
// reference and assert the reports still return exactly the same figures.
import { describe, it, expect } from "vitest";
import mongoose from "mongoose";
import CarWashJob from "../models/CarWashJob.js";
import CarWashPayment from "../models/CarWashPayment.js";
import CarWashStaff from "../models/CarWashStaff.js";
import CarWashStaffCommission from "../models/CarWashStaffCommission.js";
import { serviceReport, staffReport } from "./reportsController.js";
import { callController } from "../../../test/callController.js";
import { createTestCompany, createTestUser } from "../../../test/factories.js";

const FROM = "2026-03-01";
const TO = "2026-03-31";
const start = new Date(2026, 2, 1, 0, 0, 0, 0);
const end = new Date(2026, 3, 1, 0, 0, 0, 0); // exclusive, same as parseDateRangePair
const inRange = new Date(2026, 2, 10, 12);

// ── previous pipelines (reference) ──
const oldServicePaymentRows = async (businessId, jobType) => {
  const paymentMatch = { business: businessId, paymentDate: { $gte: start, $lt: end } };
  if (jobType) {
    const ids = await CarWashJob.find({ business: businessId, jobType }).select("_id").lean();
    paymentMatch.job = { $in: ids.map((j) => j._id) };
  }
  return CarWashPayment.aggregate([
    { $match: paymentMatch },
    { $lookup: { from: "carwashjobs", localField: "job", foreignField: "_id", as: "jobDoc" } },
    { $unwind: { path: "$jobDoc", preserveNullAndEmptyArrays: true } },
    { $group: {
      _id: { $ifNull: ["$jobDoc.serviceName", "Unspecified"] },
      revenue: { $sum: "$amount" }, payments: { $sum: 1 },
      cash: { $sum: { $cond: [{ $eq: ["$method", "cash"] }, "$amount", 0] } },
      mpesa: { $sum: { $cond: [{ $eq: ["$method", "mpesa"] }, "$amount", 0] } },
    } },
  ]);
};

const oldCommissionRows = (businessId) => CarWashStaffCommission.aggregate([
  { $match: { business: businessId, earnedAt: { $gte: start, $lt: end }, status: { $ne: "cancelled" } } },
  { $lookup: { from: "carwashstaffs", localField: "staff", foreignField: "_id", as: "staffDoc" } },
  { $unwind: { path: "$staffDoc", preserveNullAndEmptyArrays: true } },
  { $group: {
    _id: { staffId: { $ifNull: ["$staffDoc._id", null] }, staffName: { $ifNull: ["$staffDoc.name", "Unassigned"] } },
    totalCommission: { $sum: "$commissionAmount" }, commissionCount: { $sum: 1 },
  } },
]);

let seq = 0;
const seed = async () => {
  const company = await createTestCompany({ modules: { carwash: true } });
  const user = await createTestUser({ company });
  const business = company._id;
  const [alice, bob, gone] = await CarWashStaff.create([
    { business, name: "Alice", startDate: start },
    { business, name: "Bob", startDate: start },
    { business, name: "Gone", startDate: start },
  ]);
  const job = (o) => CarWashJob.create({ business, jobNumber: `CW-R-${++seq}`, price: 500, status: "done", createdAt: inRange, ...o });
  const j1 = await job({ plateNumber: "KAA001A", serviceName: "Wash", assignedStaff: [alice._id] });
  const j2 = await job({ plateNumber: "KAA002A", serviceName: "Wash", assignedStaff: [alice._id, bob._id] });
  const j3 = await job({ jobType: "carpet", itemDescription: "Rug", serviceName: "Carpet clean", price: 1000, assignedStaff: [bob._id] });
  const j4 = await job({ plateNumber: "KAA004A", serviceName: "Polish", status: "cancelled" });
  const j5 = await job({ plateNumber: "KAA005A", serviceName: "Wash", createdAt: new Date(2026, 1, 20) }); // older job, paid in range
  const pay = (jobId, amount, method, paymentDate = inRange) => CarWashPayment.create({ business, job: jobId, amount, method, paymentDate });
  await Promise.all([
    pay(j1._id, 300, "cash"), pay(j1._id, 200, "mpesa"),
    pay(j2._id, 500, "mpesa"),
    pay(j3._id, 1000, "cash"),
    pay(j5._id, 250, "card"),
    pay(new mongoose.Types.ObjectId(), 75, "cash"),                 // orphan: its job no longer exists
    pay(j1._id, 999, "cash", new Date(2026, 1, 28, 23, 59)),         // before the range
    pay(j2._id, 11, "cash", new Date(2026, 2, 31, 23, 59, 59, 999)), // last millisecond — included
    pay(j2._id, 13, "cash", end),                                    // first millisecond after — excluded
  ]);
  const comm = (jobId, staff, commissionAmount, o = {}) => CarWashStaffCommission.create({ business, job: jobId, staff, commissionAmount, earnedAt: inRange, ...o });
  await Promise.all([
    comm(j1._id, alice._id, 50), comm(j2._id, alice._id, 30), comm(j2._id, bob._id, 30),
    comm(j3._id, bob._id, 100, { status: "cancelled" }),
    comm(j3._id, gone._id, 40),
    comm(j4._id, gone._id, 7),
    comm(j5._id, alice._id, 999, { earnedAt: new Date(2026, 1, 20) }),
  ]);
  await CarWashStaff.deleteOne({ _id: gone._id }); // commissions now point at a missing staff doc
  return { business, user, j4 };
};

const expectServiceRevenueMatches = (rows, oldRows) => {
  const byName = new Map(rows.map((r) => [r.service, r]));
  for (const o of oldRows) {
    expect(byName.get(o._id), o._id).toMatchObject({ revenue: o.revenue, payments: o.payments, cash: o.cash, mpesa: o.mpesa });
  }
  const oldNames = new Set(oldRows.map((o) => o._id));
  for (const r of rows) if (!oldNames.has(r.service)) expect(r).toMatchObject({ revenue: 0, payments: 0, cash: 0, mpesa: 0 });
};

describe("service report payment figures", () => {
  it("match the previous per-payment join, with and without a jobType filter", async () => {
    const { business, user } = await seed();
    for (const jobType of [undefined, "vehicle", "carpet"]) {
      const res = await callController(serviceReport, { user, query: { from: FROM, to: TO, ...(jobType && { jobType }) } });
      const oldRows = await oldServicePaymentRows(business, jobType);
      expectServiceRevenueMatches(res.payload.data.rows, oldRows);
      expect(res.payload.data.totalRevenue).toBe(oldRows.reduce((s, r) => s + r.revenue, 0));
    }
    const all = await callController(serviceReport, { user, query: { from: FROM, to: TO } });
    expect(all.payload.data.totalRevenue).toBe(300 + 200 + 500 + 1000 + 250 + 75 + 11);
    expect(all.payload.data.rows.find((r) => r.service === "Unspecified")).toMatchObject({ revenue: 75, payments: 1 });
  });

  it("returns empty figures for a range with no activity", async () => {
    const { user } = await seed();
    const res = await callController(serviceReport, { user, query: { from: "2025-01-01", to: "2025-01-31" } });
    expect(res.payload.data).toMatchObject({ totalJobs: 0, totalRevenue: 0, serviceCount: 0, rows: [] });
  });
});

describe("staff report commission figures", () => {
  it("match the previous per-commission join (cancelled and out-of-range excluded, missing staff folded into Unassigned)", async () => {
    const { business, user } = await seed();
    const res = await callController(staffReport, { user, query: { from: FROM, to: TO } });
    const oldRows = await oldCommissionRows(business);
    const oldByName = new Map(oldRows.map((r) => [r._id.staffName, r]));

    expect(res.payload.data.totalCommission).toBe(oldRows.reduce((s, r) => s + r.totalCommission, 0));
    expect(res.payload.data.totalCommission).toBe(50 + 30 + 30 + 40 + 7);
    for (const row of res.payload.data.rows) {
      const o = oldByName.get(row.staff);
      expect(row.commission, row.staff).toBe(o ? o.totalCommission : 0);
      expect(row.commissionCount, row.staff).toBe(o ? o.commissionCount : 0);
    }
    expect(oldByName.get("Unassigned")).toMatchObject({ totalCommission: 47, commissionCount: 2 });
  });

  it("returns zero commission for a range with no activity", async () => {
    const { user } = await seed();
    const res = await callController(staffReport, { user, query: { from: "2025-01-01", to: "2025-01-31" } });
    expect(res.payload.data).toMatchObject({ totalJobs: 0, totalRevenue: 0, totalCommission: 0, rows: [] });
  });
});
