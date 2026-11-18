// Buyer invoices (Phileo/Sabaki Green Estate spec test 6.1): a numbered, PERSISTED snapshot of a
// deal's purchase price + additional charges at the moment it's issued — must never silently change
// if the deal's charges are edited afterward, unlike the live Statement of Account.
import { describe, it, expect } from "vitest";
import { callController } from "../../../test/callController.js";
import { createTestCompany, createTestUser } from "../../../test/factories.js";
import SaleListing from "../models/SaleListing.js";
import SaleBuyer from "../models/SaleBuyer.js";
import { createDeal, updateDeal } from "./dealsController.js";
import { createInvoice, getInvoice, listInvoices } from "./invoicesController.js";
import { addChargeType } from "./settingsController.js";

let seq = 0;

const setup = async () => {
  const company = await createTestCompany({ modules: { propertySale: true, accounts: true } });
  const user = await createTestUser({ company });
  const business = company._id;
  const call = (fn, opts = {}) => callController(fn, { user, ...opts });

  const chargeRes = await call(addChargeType, { body: { code: "water_deposit", name: "Water Deposit", treatment: "deposit_liability" } });
  expect(chargeRes.statusCode).toBe(201);

  const n = ++seq;
  const listing = await SaleListing.create({ business, listingNumber: `L-INV-${n}`, title: `Unit ${n}`, askingPrice: 1_000_000, unitNumber: `U${n}` });
  const buyer = await SaleBuyer.create({ business, buyerNumber: `B-INV-${n}`, fullName: `Buyer ${n}`, phone: `0700${n}`, email: `binv${n}@example.com` });
  const dealRes = await call(createDeal, {
    body: {
      listing: String(listing._id), buyer: String(buyer._id), agreedPrice: 1_000_000,
      additionalCharges: [{ chargeType: "water_deposit", label: "Water Deposit", amount: 50_000 }],
    },
  });
  const deal = dealRes.payload;

  return { business, call, deal };
};

describe("buyer invoices", () => {
  it("snapshots the deal's price + charges as separate lines, numbered sequentially", async () => {
    const { call, deal } = await setup();

    const res = await call(createInvoice, { body: { deal: String(deal._id) } });
    expect(res.statusCode).toBe(201);
    expect(res.payload.invoiceNumber).toBe("INV-00001");
    expect(res.payload.lines).toEqual([
      { label: "Purchase Price", amount: 1_000_000 },
      { label: "Water Deposit", amount: 50_000 },
    ]);
    expect(res.payload.totalAmount).toBe(1_050_000);
    expect(res.payload.deal.dealNumber).toBe(deal.dealNumber);

    const res2 = await call(createInvoice, { body: { deal: String(deal._id) } });
    expect(res2.payload.invoiceNumber).toBe("INV-00002");
  });

  it("an already-issued invoice keeps its original lines even after the deal's charges are edited", async () => {
    const { call, deal } = await setup();
    const invoiceRes = await call(createInvoice, { body: { deal: String(deal._id) } });
    const invoiceId = invoiceRes.payload._id;

    await call(updateDeal, {
      params: { id: String(deal._id) },
      body: { additionalCharges: [{ chargeType: "water_deposit", label: "Water Deposit", amount: 90_000 }] },
    });

    const { payload } = await call(getInvoice, { params: { id: String(invoiceId) } });
    expect(payload.lines).toEqual([
      { label: "Purchase Price", amount: 1_000_000 },
      { label: "Water Deposit", amount: 50_000 },
    ]);
    expect(payload.totalAmount).toBe(1_050_000);
  });

  it("lists a deal's invoices, newest first", async () => {
    const { call, deal } = await setup();
    await call(createInvoice, { body: { deal: String(deal._id) } });
    await call(createInvoice, { body: { deal: String(deal._id) } });

    const { payload } = await call(listInvoices, { query: { deal: String(deal._id) } });
    expect(payload.total).toBe(2);
    expect(payload.data.map((i) => i.invoiceNumber)).toEqual(["INV-00002", "INV-00001"]);
  });

  it("rejects an invoice for a deal that doesn't exist", async () => {
    const { call } = await setup();
    await expect(
      call(createInvoice, { body: { deal: "64b000000000000000000000" } })
    ).rejects.toThrow(/Deal not found/);
  });
});
