// Car Wash numbering: CWJ00001-style numbers on the shared atomic counter.
import { describe, it, expect } from "vitest";
import { nextCarWashNumber, getCarWashPrefixes } from "./carwashNumbers.js";
import CarWashJob from "../models/CarWashJob.js";
import CarWashStaffSaving from "../models/CarWashStaffSaving.js";
import Company from "../../../models/Company.js";
import { createTestCompany } from "../../../test/factories.js";

let seq = 0;
const oldJob = (company, jobNumber) =>
  CarWashJob.create({ business: company._id, jobNumber: jobNumber || `CW-20261214-${String(++seq).padStart(4, "0")}`, jobType: "vehicle", plateNumber: `KAB${++seq}`, serviceName: "Wash", price: 500 });

describe("nextCarWashNumber", () => {
  it("starts a new company at CWJ00001 and counts up, 4 digits for other types", async () => {
    const company = await createTestCompany({ modules: { carwash: true } });
    expect(await nextCarWashNumber(company._id, "job")).toBe("CWJ00001");
    expect(await nextCarWashNumber(company._id, "job")).toBe("CWJ00002");
    expect(await nextCarWashNumber(company._id, "deposit")).toBe("CWD0001");
    expect(await nextCarWashNumber(company._id, "expense")).toBe("CWE0001");
    expect(await nextCarWashNumber(company._id, "commissionPayout")).toBe("CWP0001");
    expect(await nextCarWashNumber(company._id, "creditAccount")).toBe("CWA0001");
    expect(await nextCarWashNumber(company._id, "statement")).toBe("CWT0001");
  });

  it("carries on from the jobs a company already has, leaving old numbers alone", async () => {
    const company = await createTestCompany({ modules: { carwash: true } });
    await oldJob(company); await oldJob(company); await oldJob(company);
    expect(await nextCarWashNumber(company._id, "job")).toBe("CWJ00004");
    expect(await CarWashJob.countDocuments({ business: company._id, jobNumber: /^CW-2026/ })).toBe(3);
  });

  it("never hands out the same number twice when many saves happen at once", async () => {
    const company = await createTestCompany({ modules: { carwash: true } });
    const numbers = await Promise.all(Array.from({ length: 25 }, () => nextCarWashNumber(company._id, "job")));
    expect(new Set(numbers).size).toBe(25);
    expect([...numbers].sort()).toEqual(Array.from({ length: 25 }, (_, i) => `CWJ${String(i + 1).padStart(5, "0")}`));
  });

  it("skips a number someone already typed in manually", async () => {
    const company = await createTestCompany({ modules: { carwash: true } });
    expect(await nextCarWashNumber(company._id, "job")).toBe("CWJ00001");
    await oldJob(company, "CWJ00002");
    expect(await nextCarWashNumber(company._id, "job")).toBe("CWJ00003");
  });

  it("uses the company's own prefix, keeps counting, and keeps companies apart", async () => {
    const company = await createTestCompany({ modules: { carwash: true } });
    const other = await createTestCompany({ modules: { carwash: true } });
    expect(await nextCarWashNumber(company._id, "job")).toBe("CWJ00001");
    await Company.updateOne({ _id: company._id }, { $set: { "carwashSettings.numberPrefixes.job": "lex-j" } });
    expect((await getCarWashPrefixes(company._id)).job).toBe("LEXJ");
    expect(await nextCarWashNumber(company._id, "job")).toBe("LEXJ00002");
    expect(await nextCarWashNumber(other._id, "job")).toBe("CWJ00001");
  });

  it("seeds savings payouts from existing payouts only, not every savings row", async () => {
    const company = await createTestCompany({ modules: { carwash: true } });
    const staff = company._id; // any ObjectId: the counter only counts rows
    await CarWashStaffSaving.collection.insertMany([
      { business: company._id, staff, type: "deduction", amount: 100, savingsPayoutNumber: "" },
      { business: company._id, staff, type: "deduction", amount: 100 },
      { business: company._id, staff, type: "disbursement", amount: 200, savingsPayoutNumber: "CWS-20261201-0001" },
    ]);
    expect(await nextCarWashNumber(company._id, "savingsPayout")).toBe("CWS0002");
  });
});
