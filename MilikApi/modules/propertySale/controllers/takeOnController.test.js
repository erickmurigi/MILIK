// Take-on of sales made before going live on Milik (Phileo UAT 2 — "migrated totals match").
import { describe, it, expect } from "vitest";
import { callController } from "../../../test/callController.js";
import { createTestCompany, createTestUser } from "../../../test/factories.js";
import FinancialLedgerEntry from "../../../models/FinancialLedgerEntry.js";
import SaleListing from "../models/SaleListing.js";
import SaleBuyer from "../models/SaleBuyer.js";
import SaleDeal from "../models/SaleDeal.js";
import SalePayment from "../models/SalePayment.js";
import SalePaymentSchedule from "../models/SalePaymentSchedule.js";
import SaleCommission from "../models/SaleCommission.js";
import SaleProject from "../models/SaleProject.js";
import { importTakeOnSales, splitBalance } from "./takeOnController.js";
import { updatePayment } from "./paymentsController.js";

let seq = 0;
const setup = async () => {
  const company = await createTestCompany({ modules: { propertySale: true } });
  const user = await createTestUser({ company });
  const business = company._id;
  const n = ++seq;
  const project = await SaleProject.create({ business, projectNumber: `PRJ-T${n}`, name: `Sabaki ${n}` });
  const unit = (u, extra = {}) => SaleListing.create({ business, listingNumber: `L-T${n}-${u}`, title: `Plot ${u}`, unitNumber: u, project: project._id, askingPrice: 1_000_000, ...extra });
  const [a1, a2, a3] = await Promise.all([unit("A1"), unit("A2"), unit("A3")]);
  const run = (rows, dryRun = false) => callController(importTakeOnSales, { user, body: rows, query: dryRun ? { dryRun: "1" } : {} });
  return { company, user, business, project, a1, a2, a3, run };
};

const row = (over = {}) => ({
  unit: "A1", buyerName: "Jane Wanjiru", buyerPhone: "0712345678", agreedPrice: "1,000,000", saleDate: "15/03/2025",
  paidBeforeGoLive: "400000", balanceAsAt: "2026-11-30", instalments: "3", firstDueDate: "2026-01-05", monthsBetween: "1", ...over,
});

describe("take-on import", () => {
  it("brings in a sale, its paid-to-date line and the remaining plan, with nothing posted to the books", async () => {
    const ctx = await setup();
    const res = await ctx.run([row({ _row: 2 })]);
    expect(res.payload.failed).toEqual([]);
    expect(res.payload.totals).toMatchObject({ sales: 1, agreedPrice: 1_000_000, paid: 400_000, balance: 600_000, newBuyers: 1 });

    const deal = await SaleDeal.findOne({ business: ctx.business }).lean();
    expect(deal).toMatchObject({ isTakeOn: true, agreedPrice: 1_000_000, status: "active" });
    expect((await SaleListing.findById(ctx.a1._id).lean()).status).toBe("under_contract");

    const pay = await SalePayment.findOne({ business: ctx.business }).lean();
    expect(pay).toMatchObject({ isTakeOn: true, amount: 400_000, status: "paid" });

    const plan = await SalePaymentSchedule.find({ business: ctx.business }).sort({ installmentNumber: 1 }).lean();
    expect(plan.map((p) => [p.expectedAmount, p.status])).toEqual([
      [400_000, "paid"], [200_000, "overdue"], [200_000, "overdue"], [200_000, "overdue"],
    ]);
    expect(plan[0].amountPaid).toBe(400_000);

    expect(await FinancialLedgerEntry.countDocuments({ business: ctx.business })).toBe(0);
    expect(await SaleCommission.countDocuments({ business: ctx.business })).toBe(0);
  });

  it("a check run saves nothing but reports the same totals and problems", async () => {
    const ctx = await setup();
    const res = await ctx.run([row(), row({ unit: "A2", paidBeforeGoLive: "2000000" }), row({ unit: "ZZ" })], true);
    expect(res.payload.dryRun).toBe(true);
    expect(res.payload.totals.sales).toBe(1);
    expect(res.payload.failed.map((f) => f.error)).toEqual([
      "Paid Before Go-Live is more than the Agreed Price",
      expect.stringMatching(/Unit "ZZ" not found/),
    ]);
    expect(await SaleDeal.countDocuments({ business: ctx.business })).toBe(0);
    expect(await SaleBuyer.countDocuments({ business: ctx.business })).toBe(0);
  });

  it("matches an existing buyer, reuses a buyer of two units, and refuses a unit already sold or repeated", async () => {
    const ctx = await setup();
    const existing = await SaleBuyer.create({ business: ctx.business, buyerNumber: "BYR-X", fullName: "Peter Otieno", idNumber: "22334455" });
    const res = await ctx.run([
      row({ unit: "A1", buyerName: "Peter Otieno", buyerIdNumber: "22334455", buyerPhone: "" }),
      row({ unit: "A2", buyerName: "Mary Atieno", buyerPhone: "0799000111" }),
      row({ unit: "A3", buyerName: "Mary Atieno", buyerPhone: "+254 799 000 111", paidBeforeGoLive: "1000000" }),
      row({ unit: "A3", buyerName: "Someone" }),
    ]);
    expect(res.payload.successful).toHaveLength(3);
    expect(res.payload.failed[0].error).toMatch(/already has a sale|also on row/);
    expect(await SaleBuyer.countDocuments({ business: ctx.business })).toBe(2);
    expect(String((await SaleDeal.findOne({ listing: ctx.a1._id }).lean()).buyer)).toBe(String(existing._id));
    // fully paid: no instalments left, only the paid-before line
    const a3Deal = await SaleDeal.findOne({ listing: ctx.a3._id }).lean();
    expect(await SalePaymentSchedule.countDocuments({ deal: a3Deal._id })).toBe(1);

    const again = await ctx.run([row({ unit: "A2", buyerName: "Mary Atieno", buyerPhone: "0799000111" })]);
    expect(again.payload.failed[0].error).toMatch(/already has a sale/);
  });

  it("refuses a phone that belongs to a different existing buyer", async () => {
    const ctx = await setup();
    await SaleBuyer.create({ business: ctx.business, buyerNumber: "BYR-Y", fullName: "John Kamau", phone: "0712345678" });
    const res = await ctx.run([row()]);
    expect(res.payload.failed[0].error).toMatch(/belongs to John Kamau/);
    expect(await SaleDeal.countDocuments({ business: ctx.business })).toBe(0);
  });

  it("the paid-before-go-live line can't be edited (it would post to the books)", async () => {
    const ctx = await setup();
    await ctx.run([row()]);
    const pay = await SalePayment.findOne({ business: ctx.business }).lean();
    await expect(callController(updatePayment, { user: ctx.user, params: { id: String(pay._id) }, body: { amount: 1 } }))
      .rejects.toThrow(/before going live/);
  });

  it("splits a balance into equal instalments, the last one taking the rounding, month ends kept", () => {
    const plan = splitBalance(1_000_000, 3, new Date(Date.UTC(2027, 0, 31)), 1);
    expect(plan.map((p) => p.amount)).toEqual([333_333.33, 333_333.33, 333_333.34]);
    expect(plan.map((p) => p.dueDate.toISOString().slice(0, 10))).toEqual(["2027-01-31", "2027-02-28", "2027-03-31"]);
  });
});
