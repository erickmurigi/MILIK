// The Jobs page toolbar shows totals for every job matching the filters, not just the page shown.
import { describe, it, expect } from "vitest";
import { listJobs } from "./jobsController.js";
import CarWashJob from "../models/CarWashJob.js";
import { callController } from "../../../test/callController.js";
import { createTestCompany, createTestUser } from "../../../test/factories.js";

let seq = 0;
const job = (company, extra) =>
  CarWashJob.create({ business: company._id, jobNumber: `CW-T${++seq}`, jobType: "vehicle", plateNumber: `KAB${seq}`, serviceName: "Wash", price: 500, ...extra });

describe("listJobs summary", () => {
  it("totals value after discount, skips cancelled jobs, counts unpaid, across all pages", async () => {
    const company = await createTestCompany({ modules: { carwash: true } });
    const user = await createTestUser({ company });
    await job(company, { price: 1000, discountAmount: 200, paymentStatus: "paid" });
    await job(company, { price: 500, paymentStatus: "unpaid" });
    await job(company, { price: 300, paymentStatus: "partial" });
    await job(company, { price: 900, status: "cancelled" });
    const other = await createTestCompany({ modules: { carwash: true } });
    await job(other, { price: 99999 });

    const res = await callController(listJobs, { user, query: { limit: 2, page: 1 } });
    expect(res.statusCode).toBe(200);
    expect(res.payload.jobs).toHaveLength(2);
    expect(res.payload.summary).toEqual({ count: 4, value: 1600, unpaid: 2 });

    const paidOnly = await callController(listJobs, { user, query: { paymentStatus: "paid" } });
    expect(paidOnly.payload.summary).toEqual({ count: 1, value: 800, unpaid: 0 });
  });
});
