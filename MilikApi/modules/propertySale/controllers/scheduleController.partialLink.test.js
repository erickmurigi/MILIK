// Per-instalment paid/outstanding tracking (Phileo acceptance test 6.3) — a payment can now cover an
// installment only partly. The one thing this must prove above all else: a partial link must NEVER
// flip status to "paid" (it stays exactly as date-driven as before — upcoming/overdue), only a full
// match does; "Part Paid" is a display label the frontend derives from amountPaid vs expectedAmount,
// not a stored status of its own.
import { describe, it, expect } from "vitest";
import { callController } from "../../../test/callController.js";
import { createTestCompany, createTestUser } from "../../../test/factories.js";
import SaleListing from "../models/SaleListing.js";
import SaleBuyer from "../models/SaleBuyer.js";
import SaleDeal from "../models/SaleDeal.js";
import SalePaymentSchedule from "../models/SalePaymentSchedule.js";
import SalePayment from "../models/SalePayment.js";
import { linkPaymentToSchedule, unlinkPaymentFromSchedule } from "./scheduleController.js";

let seq = 0;

const setup = async () => {
  const company = await createTestCompany();
  const user = await createTestUser({ company });
  const business = company._id;
  const call = (fn, o = {}) => callController(fn, { user, ...o });
  const n = ++seq;
  const listing = await SaleListing.create({ business, listingNumber: `L-PL-${n}`, title: `Unit ${n}`, askingPrice: 1_000_000, unitNumber: `U${n}` });
  const buyer = await SaleBuyer.create({ business, buyerNumber: `B-PL-${n}`, fullName: `Buyer ${n}`, phone: `0722002${n}` });
  const deal = await SaleDeal.create({ business, dealNumber: `D-PL-${n}`, listing: listing._id, buyer: buyer._id, agreedPrice: 1_000_000, status: "active" });
  const item = await SalePaymentSchedule.create({
    business, deal: deal._id, installmentNumber: 1,
    dueDate: new Date(Date.now() + 24 * 60 * 60 * 1000), expectedAmount: 100_000, status: "upcoming",
  });
  const payment = await SalePayment.create({ business, deal: deal._id, paymentNumber: `PMT-PL-${n}`, amount: 60_000, status: "paid" });
  return { call, item, payment, business };
};

describe("Instalment partial linking", () => {
  it("a payment covering only part of an installment leaves status upcoming/overdue, not paid", async () => {
    const { call, item, payment } = await setup();

    const res = await call(linkPaymentToSchedule, { params: { id: String(item._id) }, body: { paymentId: String(payment._id), amount: 60_000 } });
    expect(res.statusCode).toBe(200);
    expect(res.payload.amountPaid).toBe(60_000);
    expect(res.payload.status).toBe("upcoming"); // still date-driven — not flipped to "paid"
    expect(res.payload.linkedPayments).toHaveLength(1);
  });

  it("a second payment completing the balance flips status to paid", async () => {
    const { call, item, payment, business } = await setup();
    await call(linkPaymentToSchedule, { params: { id: String(item._id) }, body: { paymentId: String(payment._id), amount: 60_000 } });

    const payment2 = await SalePayment.create({ business, deal: item.deal, paymentNumber: "PMT-PL-2nd", amount: 40_000, status: "paid" });
    const res = await call(linkPaymentToSchedule, { params: { id: String(item._id) }, body: { paymentId: String(payment2._id), amount: 40_000 } });

    expect(res.payload.amountPaid).toBe(100_000);
    expect(res.payload.status).toBe("paid");
    expect(res.payload.linkedPayments).toHaveLength(2);
  });

  it("omitting amount defaults to as much as the installment still needs", async () => {
    const { call, item, business } = await setup();
    const bigPayment = await SalePayment.create({ business, deal: item.deal, paymentNumber: "PMT-PL-BIG", amount: 500_000, status: "paid" });

    const res = await call(linkPaymentToSchedule, { params: { id: String(item._id) }, body: { paymentId: String(bigPayment._id) } });
    expect(res.payload.amountPaid).toBe(100_000); // capped at the installment's own expectedAmount
    expect(res.payload.status).toBe("paid");
  });

  it("rejects an amount beyond what the installment still needs", async () => {
    const { call, item, payment } = await setup();
    await expect(
      call(linkPaymentToSchedule, { params: { id: String(item._id) }, body: { paymentId: String(payment._id), amount: 150_000 } })
    ).rejects.toThrow(/only has/i);
  });

  it("unlinking a partial payment reverts amountPaid back to zero", async () => {
    const { call, item, payment } = await setup();
    await call(linkPaymentToSchedule, { params: { id: String(item._id) }, body: { paymentId: String(payment._id), amount: 60_000 } });

    const res = await call(unlinkPaymentFromSchedule, { params: { id: String(item._id), paymentId: String(payment._id) } });
    expect(res.payload.amountPaid).toBe(0);
    expect(res.payload.linkedPayments).toHaveLength(0);
  });

  it("unlinking the payment that completed an installment drops it back to upcoming/overdue", async () => {
    const { call, item, payment, business } = await setup();
    await call(linkPaymentToSchedule, { params: { id: String(item._id) }, body: { paymentId: String(payment._id), amount: 60_000 } });
    const payment2 = await SalePayment.create({ business, deal: item.deal, paymentNumber: "PMT-PL-2nd-b", amount: 40_000, status: "paid" });
    const paid = await call(linkPaymentToSchedule, { params: { id: String(item._id) }, body: { paymentId: String(payment2._id), amount: 40_000 } });
    expect(paid.payload.status).toBe("paid");

    const res = await call(unlinkPaymentFromSchedule, { params: { id: String(item._id), paymentId: String(payment2._id) } });
    expect(res.payload.amountPaid).toBe(60_000);
    expect(res.payload.status).toBe("upcoming"); // back to date-driven since it's no longer fully covered
  });
});
