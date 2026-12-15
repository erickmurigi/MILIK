// The Payments page toolbar shows totals for every payment matching the filters, not just the page.
import { describe, it, expect } from "vitest";
import mongoose from "mongoose";
import { listPayments } from "./paymentsController.js";
import CarWashPayment from "../models/CarWashPayment.js";
import { callController } from "../../../test/callController.js";
import { createTestCompany, createTestUser } from "../../../test/factories.js";

// raw insert: these rows only need to exist for the list, not go through recordPayment's posting
const pay = (company, extra) => CarWashPayment.collection.insertOne({
  business: company._id, job: new mongoose.Types.ObjectId(), amount: 100, method: "cash",
  reference: "", paymentDate: new Date(), ...extra,
});

describe("listPayments summary", () => {
  it("totals amount and counts pending/flagged across all pages, scoped to the company", async () => {
    const company = await createTestCompany({ modules: { carwash: true } });
    const user = await createTestUser({ company });
    await pay(company, { amount: 500, reconciliationStatus: "pending" });
    await pay(company, { amount: 250 }); // no status stored → counts as pending
    await pay(company, { amount: 300, reconciliationStatus: "reconciled", method: "mpesa" });
    await pay(company, { amount: 50, reconciliationStatus: "flagged" });
    const other = await createTestCompany({ modules: { carwash: true } });
    await pay(other, { amount: 99999 });

    const res = await callController(listPayments, { user, query: { limit: 1, page: 1 } });
    expect(res.statusCode).toBe(200);
    expect(res.payload.payments).toHaveLength(1);
    expect(res.payload.summary).toEqual({ count: 4, amount: 1100, pending: 2, flagged: 1 });
    expect(res.payload.pagination.totalAmount).toBe(1100); // older clients still read this

    const mpesa = await callController(listPayments, { user, query: { method: "mpesa" } });
    expect(mpesa.payload.summary).toEqual({ count: 1, amount: 300, pending: 0, flagged: 0 });
  });
});
