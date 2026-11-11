// Buyer Statement of Account: draft generation from a deal's purchase price + additionalCharges +
// payment allocations, totals, and the draft-freely-regeneratable / approved-is-frozen lifecycle.
// Mirrors ownerStatement.test.js's shape, scoped to one deal/buyer instead of one owner/project.
import { describe, it, expect } from "vitest";
import { callController } from "../../../test/callController.js";
import { createTestCompany, createTestChartOfAccounts, createTestUser } from "../../../test/factories.js";
import SaleBuyer from "../models/SaleBuyer.js";
import SaleListing from "../models/SaleListing.js";
import SaleBuyerStatement from "../models/SaleBuyerStatement.js";
import SaleBuyerStatementLine from "../models/SaleBuyerStatementLine.js";
import { createDeal } from "./dealsController.js";
import { createPayment, voidPayment } from "./paymentsController.js";
import { addChargeType } from "./settingsController.js";
import {
  approveStatement, createDraftStatement, deleteDraftStatement, getStatement, listStatements, reverseStatementApproval,
} from "./buyerStatementsController.js";

let seq = 0;
const periodStart = () => { const d = new Date(); d.setDate(1); d.setHours(0, 0, 0, 0); return d.toISOString(); };
const periodEnd = () => { const d = new Date(); d.setMonth(d.getMonth() + 1, 0); d.setHours(23, 59, 59, 999); return d.toISOString(); };

const setup = async () => {
  const company = await createTestCompany({ modules: { propertySale: true, accounts: true } });
  await createTestChartOfAccounts(company._id);
  const user = await createTestUser({ company });
  const business = company._id;
  const call = (fn, opts = {}) => callController(fn, { user, ...opts });

  await call(addChargeType, { body: { code: "water_deposit", name: "Water Deposit", treatment: "deposit_liability" } });

  const n = ++seq;
  const listing = await SaleListing.create({ business, listingNumber: `L-BS-${n}`, title: `Plot ${n}`, askingPrice: 1_000_000, unitNumber: `U${n}` });
  const buyer = await SaleBuyer.create({ business, buyerNumber: `B-BS-${n}`, fullName: `Buyer ${n}`, phone: `0700${n}`, email: `bbs${n}@example.com` });
  const dealRes = await call(createDeal, {
    body: {
      listing: String(listing._id), buyer: String(buyer._id), agreedPrice: 1_000_000,
      additionalCharges: [{ chargeType: "water_deposit", label: "Water Deposit", amount: 50_000 }],
    },
  });
  const deal = dealRes.payload;

  return { business, call, buyer, deal };
};

describe("buyer statement — generation and totals", () => {
  it("accrues the purchase price and the additional charge, nets off a split payment correctly", async () => {
    const { call, deal } = await setup();
    await call(createPayment, {
      body: {
        deal: String(deal._id), amount: 300_000, paymentType: "installment",
        allocations: [{ chargeType: "purchase_price", amount: 280_000 }, { chargeType: "water_deposit", amount: 20_000 }],
      },
    });

    const res = await call(createDraftStatement, { body: { deal: String(deal._id), periodStart: periodStart(), periodEnd: periodEnd() } });
    expect(res.statusCode).toBe(201);
    expect(res.payload).toMatchObject({
      status: "draft",
      totalObligation: 1_050_000, // 1,000,000 price + 50,000 charge
      totalPaid: 300_000,
      netBalance: 750_000,
    });

    const full = await call(getStatement, { params: { id: String(res.payload._id) } });
    expect(full.payload.lines.length).toBe(4); // price accrual + charge accrual + 2 payment allocation lines
    const categories = full.payload.lines.map((l) => l.category);
    expect(categories.filter((c) => c === "purchase_price_accrual")).toHaveLength(1);
    expect(categories.filter((c) => c === "charge_accrual")).toHaveLength(1);
    expect(categories.filter((c) => c === "payment_allocation")).toHaveLength(2);
    expect(full.payload.lines[full.payload.lines.length - 1].runningBalance).toBe(750_000);
  });

  it("an unallocated payment counts entirely toward the purchase price, same fallback as the GL posting", async () => {
    const { call, deal } = await setup();
    await call(createPayment, { body: { deal: String(deal._id), amount: 100_000, paymentType: "installment" } });

    const res = await call(createDraftStatement, { body: { deal: String(deal._id), periodStart: periodStart(), periodEnd: periodEnd() } });
    const full = await call(getStatement, { params: { id: String(res.payload._id) } });
    const paymentLine = full.payload.lines.find((l) => l.category === "payment_allocation");
    expect(paymentLine).toMatchObject({ chargeType: "purchase_price", amount: 100_000, direction: "credit" });
  });

  it("voiding a payment drops it from a regenerated draft", async () => {
    const { call, deal } = await setup();
    const payRes = await call(createPayment, { body: { deal: String(deal._id), amount: 200_000, paymentType: "installment" } });
    await call(voidPayment, { params: { id: String(payRes.payload._id) } });

    const res = await call(createDraftStatement, { body: { deal: String(deal._id), periodStart: periodStart(), periodEnd: periodEnd() } });
    expect(res.payload.totalPaid).toBe(0);
    expect(res.payload.netBalance).toBe(1_050_000);
  });

  it("regenerating a draft replaces its lines rather than duplicating them", async () => {
    const { call, deal } = await setup();
    const first = await call(createDraftStatement, { body: { deal: String(deal._id), periodStart: periodStart(), periodEnd: periodEnd() } });
    const second = await call(createDraftStatement, { body: { deal: String(deal._id), periodStart: periodStart(), periodEnd: periodEnd() } });
    expect(second.statusCode).toBe(200);
    expect(String(second.payload._id)).toBe(String(first.payload._id));
    const lines = await SaleBuyerStatementLine.find({ statement: first.payload._id }).lean();
    expect(lines.length).toBe(2); // price + charge accrual, still not duplicated
  });

  it("approving freezes the statement — further writes are rejected", async () => {
    const { call, deal } = await setup();
    const draft = await call(createDraftStatement, { body: { deal: String(deal._id), periodStart: periodStart(), periodEnd: periodEnd() } });
    const approved = await call(approveStatement, { params: { id: String(draft.payload._id) } });
    expect(approved.payload.status).toBe("approved");

    await expect(
      call(createDraftStatement, { body: { deal: String(deal._id), periodStart: periodStart(), periodEnd: periodEnd() } })
    ).rejects.toThrow(/already has an approved statement/);

    const doc = await SaleBuyerStatement.findById(draft.payload._id);
    doc.notes = "trying to edit an approved statement";
    await expect(doc.save()).rejects.toThrow(/cannot be modified/i);
  });

  it("a period with no activity returns a zeroed statement, not an error", async () => {
    const { call, deal } = await setup();
    const res = await call(createDraftStatement, { body: { deal: String(deal._id), periodStart: "2020-01-01", periodEnd: "2020-01-31" } });
    expect(res.payload).toMatchObject({ totalObligation: 0, totalPaid: 0, netBalance: 0 });
  });
});

describe("buyer statement — overlap guard and reversal", () => {
  it("rejects a new period that starts on or before an already-approved statement's end", async () => {
    const { call, deal } = await setup();
    const draft = await call(createDraftStatement, { body: { deal: String(deal._id), periodStart: periodStart(), periodEnd: periodEnd() } });
    await call(approveStatement, { params: { id: String(draft.payload._id) } });

    const midStart = () => { const d = new Date(); d.setDate(15); d.setHours(0, 0, 0, 0); return d.toISOString(); };
    const nextEnd = () => { const d = new Date(); d.setMonth(d.getMonth() + 2, 0); d.setHours(23, 59, 59, 999); return d.toISOString(); };
    await expect(
      call(createDraftStatement, { body: { deal: String(deal._id), periodStart: midStart(), periodEnd: nextEnd() } })
    ).rejects.toThrow(/overlaps the already-approved statement/);
  });

  it("flips an approved statement back to draft, preserving its frozen figures, and allows re-approval", async () => {
    const { call, deal } = await setup();
    const draft = await call(createDraftStatement, { body: { deal: String(deal._id), periodStart: periodStart(), periodEnd: periodEnd() } });
    await call(approveStatement, { params: { id: String(draft.payload._id) } });

    const reversed = await call(reverseStatementApproval, { params: { id: String(draft.payload._id) } });
    expect(reversed.payload.status).toBe("draft");
    expect(reversed.payload.reversedAt).toBeTruthy();

    const reapproved = await call(approveStatement, { params: { id: String(draft.payload._id) } });
    expect(reapproved.payload.status).toBe("approved");
  });

  it("deletes a draft on request, but refuses to delete an approved one", async () => {
    const { call, deal } = await setup();
    const draft = await call(createDraftStatement, { body: { deal: String(deal._id), periodStart: periodStart(), periodEnd: periodEnd() } });
    const del = await call(deleteDraftStatement, { params: { id: String(draft.payload._id) } });
    expect(del.payload).toMatchObject({ success: true });
    expect(await SaleBuyerStatement.findById(draft.payload._id).lean()).toBeNull();

    const draft2 = await call(createDraftStatement, { body: { deal: String(deal._id), periodStart: periodStart(), periodEnd: periodEnd() } });
    await call(approveStatement, { params: { id: String(draft2.payload._id) } });
    await expect(call(deleteDraftStatement, { params: { id: String(draft2.payload._id) } })).rejects.toThrow(/cannot be deleted/);
  });

  it("lists statements scoped by deal", async () => {
    const { call, deal } = await setup();
    const draft = await call(createDraftStatement, { body: { deal: String(deal._id), periodStart: periodStart(), periodEnd: periodEnd() } });
    const list = await call(listStatements, { query: { deal: String(deal._id) } });
    expect(list.payload.data.map((s) => String(s._id))).toEqual([String(draft.payload._id)]);
  });
});
