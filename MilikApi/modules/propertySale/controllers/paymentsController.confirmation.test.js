// Pending payment -> confirm workflow (Phileo acceptance tests 6.4, 6.6, 6.7). The one thing this
// must prove above all else: on paymentConfirmation "on_review", a newly recorded payment posts
// NOTHING to the books (no GL entries, no commission tier movement, excluded from sumPaidForDeal)
// until confirmPayment is called — and confirmPayment is gated on a permission separate from "create".
import { describe, it, expect } from "vitest";
import { callController } from "../../../test/callController.js";
import { createTestCompany, createTestChartOfAccounts, createTestUser } from "../../../test/factories.js";
import User from "../../../models/User.js";
import SaleListing from "../models/SaleListing.js";
import SaleBuyer from "../models/SaleBuyer.js";
import SaleDeal from "../models/SaleDeal.js";
import FinancialLedgerEntry from "../../../models/FinancialLedgerEntry.js";
import { createDeal, getDeal } from "./dealsController.js";
import { createPayment, confirmPayment } from "./paymentsController.js";
import { updatePaymentConfirmation } from "./settingsController.js";

let seq = 0;

const setup = async ({ onReview = true } = {}) => {
  const company = await createTestCompany({ modules: { propertySale: true, accounts: true } });
  await createTestChartOfAccounts(company._id);
  const user = await createTestUser({ company });
  const business = company._id;
  const call = (fn, opts = {}) => callController(fn, { user, ...opts });

  if (onReview) {
    const res = await call(updatePaymentConfirmation, { body: { mode: "on_review" } });
    expect(res.statusCode).toBe(200);
  }

  const n = ++seq;
  const listing = await SaleListing.create({ business, listingNumber: `L-CF-${n}`, title: `Unit ${n}`, askingPrice: 1_000_000, unitNumber: `U${n}` });
  const buyer = await SaleBuyer.create({ business, buyerNumber: `B-CF-${n}`, fullName: `Buyer ${n}`, phone: `0722003${n}` });
  const dealRes = await call(createDeal, { body: { listing: String(listing._id), buyer: String(buyer._id), agreedPrice: 1_000_000 } });
  const deal = dealRes.payload;
  const dealTotals = async () => (await call(getDeal, { params: { id: String(deal._id) } })).payload;
  const ledgerFor = (sourceTransactionId) => FinancialLedgerEntry.find({ business, sourceTransactionType: "property_sale_payment", sourceTransactionId }).lean();
  return { business, call, deal, dealTotals, ledgerFor, company };
};

describe("Payment recording with paymentConfirmation: on_review", () => {
  it("records the payment as pending, posts nothing to the books, and leaves it out of totalPaid", async () => {
    const { call, deal, dealTotals, ledgerFor } = await setup();

    const payRes = await call(createPayment, { body: { deal: String(deal._id), amount: 400_000, paymentType: "installment" } });
    expect(payRes.statusCode).toBe(201);
    expect(payRes.payload.status).toBe("pending");
    expect(payRes.payload.confirmedAt).toBeFalsy();

    const entries = await ledgerFor(String(payRes.payload._id));
    expect(entries.length).toBe(0); // nothing posted to the books yet

    const deal2 = await dealTotals();
    expect(deal2.totalPaid).toBe(0); // a pending payment doesn't count toward sale-price progress
  });

  it("confirmPayment flips it to paid, posts GL, and it now counts toward totalPaid", async () => {
    const { call, deal, dealTotals, ledgerFor } = await setup();
    const payRes = await call(createPayment, { body: { deal: String(deal._id), amount: 400_000, paymentType: "installment" } });

    const confirmed = await call(confirmPayment, { params: { id: String(payRes.payload._id) } });
    expect(confirmed.statusCode).toBe(200);
    expect(confirmed.payload.status).toBe("paid");
    expect(confirmed.payload.confirmedAt).toBeTruthy();

    const entries = await ledgerFor(String(payRes.payload._id));
    expect(entries.length).toBeGreaterThan(0);

    const deal2 = await dealTotals();
    expect(deal2.totalPaid).toBe(400_000);
  });

  it("rejects confirming a payment that isn't pending", async () => {
    const { call, deal } = await setup();
    const payRes = await call(createPayment, { body: { deal: String(deal._id), amount: 400_000, paymentType: "installment" } });
    await call(confirmPayment, { params: { id: String(payRes.payload._id) } });

    await expect(
      call(confirmPayment, { params: { id: String(payRes.payload._id) } })
    ).rejects.toThrow(/only a pending payment/i);
  });

  it("rejects confirming a payment that would now overpay the deal", async () => {
    const { call, deal } = await setup();
    // Both record fine while still pending — sumPaidForDeal only counts CONFIRMED payments, so two
    // pending ones that together exceed the price don't trip createPayment's own pre-insert cap check.
    const pay1 = await call(createPayment, { body: { deal: String(deal._id), amount: 1_000_000, paymentType: "installment" } });
    const pay2 = await call(createPayment, { body: { deal: String(deal._id), amount: 50_000, paymentType: "installment" } });

    await call(confirmPayment, { params: { id: String(pay1.payload._id) } }); // fully pays the deal
    await expect(
      call(confirmPayment, { params: { id: String(pay2.payload._id) } })
    ).rejects.toThrow(/exceeds/i);
  });
});

describe("Payment recording with paymentConfirmation: on_save (default — unchanged behavior)", () => {
  it("still confirms and posts immediately, exactly like before this feature existed", async () => {
    const { call, deal, dealTotals, ledgerFor } = await setup({ onReview: false });

    const payRes = await call(createPayment, { body: { deal: String(deal._id), amount: 400_000, paymentType: "installment" } });
    expect(payRes.payload.status).toBe("paid");
    expect(payRes.payload.confirmedAt).toBeTruthy();

    const entries = await ledgerFor(String(payRes.payload._id));
    expect(entries.length).toBeGreaterThan(0);

    const deal2 = await dealTotals();
    expect(deal2.totalPaid).toBe(400_000);
  });

  it("an explicit isConfirmed:false always creates pending, even on_save", async () => {
    const { call, deal } = await setup({ onReview: false });
    const payRes = await call(createPayment, { body: { deal: String(deal._id), amount: 400_000, paymentType: "installment", isConfirmed: false } });
    expect(payRes.payload.status).toBe("pending");
  });

  it("an explicit isConfirmed:true always confirms immediately, even on_review", async () => {
    const { call, deal } = await setup({ onReview: true });
    const payRes = await call(createPayment, { body: { deal: String(deal._id), amount: 400_000, paymentType: "installment", isConfirmed: true } });
    expect(payRes.payload.status).toBe("paid");
  });
});

describe("Payment confirmation safeguards", () => {
  it("a clerk without the confirm right cannot skip finance review by sending isConfirmed:true", async () => {
    const { deal, company, ledgerFor } = await setup({ onReview: true });
    const clerk = await createTestUser({ company, adminAccess: false });
    const permissions = { "sale-payments": { view: true, create: true, process: false } };
    await User.updateOne({ _id: clerk._id }, { $set: { permissions } });
    Object.assign(clerk, { permissions, moduleAccess: { propertySale: "Custom" } });
    const payRes = await callController(createPayment, { user: clerk, body: { deal: String(deal._id), amount: 400_000, paymentType: "installment", isConfirmed: true } });
    expect(payRes.statusCode).toBe(201);
    expect(payRes.payload.status).toBe("pending");
    expect((await ledgerFor(String(payRes.payload._id))).length).toBe(0);
  });

  it("confirming the same payment twice at once posts it only once", async () => {
    const { call, deal, ledgerFor } = await setup({ onReview: true });
    const payRes = await call(createPayment, { body: { deal: String(deal._id), amount: 400_000, paymentType: "installment" } });
    const id = String(payRes.payload._id);
    const results = await Promise.allSettled([call(confirmPayment, { params: { id } }), call(confirmPayment, { params: { id } })]);
    const ok = results.filter((r) => r.status === "fulfilled" && r.value.statusCode === 200);
    expect(ok).toHaveLength(1);
    const debits = (await ledgerFor(id)).filter((e) => e.direction === "debit").reduce((sum, e) => sum + Number(e.amount || 0), 0);
    expect(debits).toBe(400_000);
  });
});
