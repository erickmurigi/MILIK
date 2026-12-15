// Expenses list: from–to date range (web), single `date` still works (mobile), totals follow the
// filter, and "200 per page" really returns more than 100 rows.
import { describe, it, expect } from "vitest";
import { listExpenses } from "./expensesController.js";
import CarWashExpense from "../models/CarWashExpense.js";
import "../models/CarWashBranch.js"; // registered for populate("branch")
import { callController } from "../../../test/callController.js";
import { createTestCompany, createTestUser } from "../../../test/factories.js";

let n = 0;
const expense = (company, day, extra = {}) => ({
  business: company._id, expenseNumber: `T${++n}`, category: "Supplies", amount: 100, status: "paid",
  expenseDate: new Date(`2026-12-${day}T09:00:00`), ...extra,
});

describe("listExpenses", () => {
  it("filters by a date range and keeps the single-date filter", async () => {
    const company = await createTestCompany({ modules: { carwash: true } });
    const user = await createTestUser({ company });
    await CarWashExpense.create([
      expense(company, "01"),
      expense(company, "05", { amount: 200 }),
      expense(company, "06", { amount: 50, status: "draft" }),
      expense(company, "07", { amount: 300, status: "cancelled" }),
      expense(company, "20", { amount: 400 }),
    ]);

    const range = await callController(listExpenses, { user, query: { startDate: "2026-12-02", endDate: "2026-12-10" } });
    expect(range.statusCode).toBe(200);
    expect(range.payload.expenses.map((e) => e.amount).sort((a, b) => a - b)).toEqual([50, 200, 300]);
    expect(range.payload.summary).toMatchObject({ totalAmount: 250, totalCount: 2 }); // cancelled excluded
    expect(range.payload.summary.draft).toMatchObject({ amount: 50, count: 1 });

    const single = await callController(listExpenses, { user, query: { date: "2026-12-20" } });
    expect(single.payload.expenses.map((e) => e.amount)).toEqual([400]);
  });

  it("honours page sizes above 100", async () => {
    const company = await createTestCompany({ modules: { carwash: true } });
    const user = await createTestUser({ company });
    await CarWashExpense.insertMany(Array.from({ length: 120 }, () => expense(company, "05")));
    const res = await callController(listExpenses, { user, query: { limit: "200" } });
    expect(res.payload.expenses).toHaveLength(120);
    expect(res.payload.pagination).toMatchObject({ limit: 200, total: 120, pages: 1 });
  });
});
