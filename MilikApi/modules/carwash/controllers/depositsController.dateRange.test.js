// Deposits list: from–to date range (web), single `date` still works (mobile), totals follow the filter.
import { describe, it, expect } from "vitest";
import { listDeposits } from "./depositsController.js";
import CarWashDeposit from "../models/CarWashDeposit.js";
import "../models/CarWashBranch.js"; // registered for populate("branch")
import { callController } from "../../../test/callController.js";
import { createTestCompany, createTestUser } from "../../../test/factories.js";

let n = 0;
const deposit = (company, day, extra = {}) => CarWashDeposit.create({
  business: company._id, depositNumber: `T${++n}`, amount: 100, depositDate: new Date(`2026-12-${day}T09:00:00`), ...extra,
});

describe("listDeposits date range", () => {
  it("filters by dateFrom–dateTo and keeps the single-date filter", async () => {
    const company = await createTestCompany({ modules: { carwash: true } });
    const user = await createTestUser({ company });
    await deposit(company, "01", { amount: 100 });
    await deposit(company, "05", { amount: 200, status: "confirmed" });
    await deposit(company, "07", { amount: 300, status: "cancelled" });
    await deposit(company, "20", { amount: 400 });

    const range = await callController(listDeposits, { user, query: { dateFrom: "2026-12-02", dateTo: "2026-12-10" } });
    expect(range.statusCode).toBe(200);
    expect(range.payload.deposits.map((d) => d.amount).sort()).toEqual([200, 300]);
    expect(range.payload.summary.totalAmount).toBe(200); // cancelled excluded
    expect(range.payload.summary.totalCount).toBe(1);

    const single = await callController(listDeposits, { user, query: { date: "2026-12-20" } });
    expect(single.payload.deposits.map((d) => d.amount)).toEqual([400]);
  });
});
