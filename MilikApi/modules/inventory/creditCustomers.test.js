// Credit customers: a till sale on credit puts the customer in debt (POS Trade Debtors, 1280); their
// payments later clear it. 1280 must always equal what customers owe, whatever order sales, returns,
// payments and voids happen in. Runs on the in-memory replica set.
import { describe, it, expect } from "vitest";
import mongoose from "mongoose";
import { callController } from "../../test/callController.js";
import { createTestCompany, createTestUser, createTestChartOfAccounts } from "../../test/factories.js";
import ChartOfAccount from "../../models/ChartOfAccount.js";
import FinancialLedgerEntry from "../../models/FinancialLedgerEntry.js";
import InvLocation from "./models/InvLocation.js";
import InvProduct from "./models/InvProduct.js";
import InvTill from "./models/InvTill.js";
import POSSale from "./models/POSSale.js";
import { createSale, voidSale } from "./controllers/posSalesController.js";
import { openSession } from "./controllers/posSessionController.js";
import { createReturn } from "./controllers/posReturnsController.js";
import {
  listCreditCustomers, getCreditCustomer, getCreditStatement, listCreditPayments, createCreditPayment, voidCreditPayment,
} from "./controllers/creditCustomersController.js";
import { customerKeyOf } from "./services/posCredit.js";

let seq = 0;
const r2 = (n) => Math.round(n * 100) / 100 + 0;

const setup = async () => {
  const company = await createTestCompany({ modules: { inventory: true } });
  await createTestChartOfAccounts(company._id);
  const user = await createTestUser({ company });
  const business = company._id;
  const call = (fn, opts = {}) => callController(fn, { user, headers: {}, ...opts });
  const shop = await InvLocation.create({ business, name: "Shop", code: `CSHOP-${++seq}`, type: "retail" });
  const till = await InvTill.create({ business, location: shop._id, name: `CTill ${seq}` });
  // a service keeps no stock, so sales need no deliveries first
  const item = await InvProduct.create({ business, name: `CItem ${seq}`, sku: `CSKU-${seq}`, sellingPrice: 500, costPrice: 0, vatRate: 0, trackStock: false });
  const cash = await ChartOfAccount.findOne({ business, code: "1100" }).lean();
  const session = (await call(openSession, { body: { till: String(till._id), openingFloat: 0 } })).payload.data;

  const sell = async (qty, payments, customer = { customerName: "Jane Wanjiru", customerPhone: "0712 345 678" }) =>
    (await call(createSale, {
      body: { location: String(shop._id), session: String(session._id), lines: [{ product: String(item._id), qty }], payments, ...customer },
    })).payload.data;
  const pay = (key, amount, extra = {}) => call(createCreditPayment, {
    body: { customerKey: key, amount, cashbookAccountId: String(cash._id), paymentDate: new Date().toISOString(), ...extra },
  });
  const byCode = async (code) => {
    const acc = await ChartOfAccount.findOne({ business, code }).lean();
    if (!acc) return 0;
    const [row] = await FinancialLedgerEntry.aggregate([
      { $match: { business: new mongoose.Types.ObjectId(String(business)), accountId: acc._id, status: { $nin: ["void", "draft"] } } },
      { $group: { _id: null, net: { $sum: { $cond: [{ $eq: ["$direction", "debit"] }, "$amount", { $multiply: ["$amount", -1] }] } } } },
    ]);
    return r2(row?.net ?? 0);
  };
  const customers = async (query = {}) => (await call(listCreditCustomers, { query })).payload;
  // 1280 = what customers owe, and the page says so
  const assertBooksMatchOwed = async () => {
    const list = await customers({ status: "all" });
    expect(list.summary.booksValue).toBe(await byCode("1280"));
    expect(list.summary.booksDifference).toBe(0);
    return list;
  };
  return { business, call, session, item, cash, sell, pay, byCode, customers, assertBooksMatchOwed };
};

describe("Credit customers", () => {
  it("a credit sale is owed until paid: payment clears 1280 into the cashbook", async () => {
    const t = await setup();
    await t.sell(2, [{ method: "credit", amount: 1000 }]);
    const key = customerKeyOf({ customerPhone: "0712345678" });
    let list = await t.assertBooksMatchOwed();
    expect(list.summary.owed).toBe(1000);
    expect(list.data[0]).toMatchObject({ key, balance: 1000, openSales: 1 });

    const cashBefore = await t.byCode("1100");
    const res = await t.pay(key, 400, { reference: "QWE123XYZ" });
    expect(res.statusCode).toBe(201);
    expect(res.payload.data.allocations).toHaveLength(1);
    expect(await t.byCode("1280")).toBe(600);
    expect(r2((await t.byCode("1100")) - cashBefore)).toBe(400);
    list = await t.assertBooksMatchOwed();
    expect(list.summary.owed).toBe(600);

    // can't take more than is owed
    await expect(t.pay(key, 700)).rejects.toMatchObject({ status: 400 });
    // the same M-Pesa code can't be used twice
    await expect(t.pay(key, 100, { reference: "QWE123XYZ" })).rejects.toMatchObject({ status: 409 });

    const st = (await t.call(getCreditStatement, { query: { key } })).payload.data;
    expect(st.transactions.map((x) => x.type)).toEqual(["CHARGE", "PAYMENT"]);
    expect(st.closingBalance).toBe(600);
  });

  it("one customer whatever way the phone was typed; payments clear the oldest receipt first", async () => {
    const t = await setup();
    const first = await t.sell(2, [{ method: "credit", amount: 1000 }], { customerName: "Jane", customerPhone: "0712 345 678" });
    const second = await t.sell(2, [{ method: "credit", amount: 1000 }], { customerName: "Jane W", customerPhone: "+254712345678" });
    const list = await t.customers();
    expect(list.data).toHaveLength(1);
    expect(list.data[0]).toMatchObject({ balance: 2000, openSales: 2, customerName: "Jane W" });

    const res = await t.pay(list.data[0].key, 1500);
    expect(res.payload.data.allocations.map((a) => [a.receiptNumber, a.amount])).toEqual([[first.receiptNumber, 1000], [second.receiptNumber, 500]]);
    const one = (await t.call(getCreditCustomer, { query: { key: list.data[0].key } })).payload.data;
    expect(one.openSales.map((s) => [s.receiptNumber, s.balance])).toEqual([[second.receiptNumber, 500]]);
    await t.assertBooksMatchOwed();
  });

  it("only the credit part of a mixed sale is owed; picked receipts must add up", async () => {
    const t = await setup();
    const a = await t.sell(2, [{ method: "cash", amount: 300 }, { method: "credit", amount: 700 }]);
    const b = await t.sell(1, [{ method: "credit", amount: 500 }]);
    const [c] = (await t.customers()).data;
    expect(c.balance).toBe(1200);
    await expect(t.pay(c.key, 600, { allocations: [{ sale: String(b._id), amount: 500 }] })).rejects.toMatchObject({ status: 400 });
    await expect(t.pay(c.key, 600, { allocations: [{ sale: String(b._id), amount: 600 }] })).rejects.toMatchObject({ status: 400 });
    const res = await t.pay(c.key, 500, { allocations: [{ sale: String(b._id), amount: 500 }] });
    expect(res.payload.data.allocations).toEqual([expect.objectContaining({ receiptNumber: b.receiptNumber, amount: 500 })]);
    expect((await POSSale.findById(a._id).lean()).creditPaid).toBe(0);
    await t.assertBooksMatchOwed();
  });

  it("voiding a payment puts the debt back, in the books too", async () => {
    const t = await setup();
    const sale = await t.sell(2, [{ method: "credit", amount: 1000 }]);
    const [c] = (await t.customers()).data;
    const p = (await t.pay(c.key, 1000)).payload.data;
    expect((await t.customers()).data).toHaveLength(0); // nothing owed: off the default list
    await expect(t.call(voidCreditPayment, { params: { id: String(p._id) }, body: {} })).rejects.toMatchObject({ status: 400 });
    await t.call(voidCreditPayment, { params: { id: String(p._id) }, body: { reason: "Bounced cheque" } });
    expect((await POSSale.findById(sale._id).lean()).creditPaid).toBe(0);
    expect(await t.byCode("1280")).toBe(1000);
    await expect(t.call(voidCreditPayment, { params: { id: String(p._id) }, body: { reason: "Again" } })).rejects.toMatchObject({ status: 400 });
    const st = (await t.call(getCreditStatement, { query: { key: c.key } })).payload.data;
    expect(st.transactions.map((x) => x.type)).toEqual(["CHARGE", "PAYMENT", "DEBIT_NOTE"]);
    expect(st.closingBalance).toBe(1000);
    expect((await t.call(listCreditPayments, { query: {} })).payload.total).toBe(0); // voided: hidden by default
    expect((await t.call(listCreditPayments, { query: { status: "voided" } })).payload.total).toBe(1);
    await t.assertBooksMatchOwed();
  });

  it("a return can only take off credit still owed; a sale with payments can't be voided", async () => {
    const t = await setup();
    const sale = await t.sell(2, [{ method: "credit", amount: 1000 }]);
    const [c] = (await t.customers()).data;
    await t.pay(c.key, 800);
    const line = sale.lines[0];
    const giveBack = (amount) => t.call(createReturn, {
      body: { sale: sale._id, lines: [{ saleLine: line._id, qty: 1, restock: false }], refunds: [{ method: "credit", amount }], reason: "Faulty" },
    });
    // 500 back but only 200 is still owed: the other 300 must go back as cash
    await expect(giveBack(500)).rejects.toThrow(/Only KES 200.00/);
    await expect(t.call(voidSale, { params: { id: String(sale._id) }, body: { voidReason: "Mistake" } })).rejects.toMatchObject({ status: 400 });
    await t.call(createReturn, {
      body: { sale: sale._id, lines: [{ saleLine: line._id, qty: 1, restock: false }], refunds: [{ method: "credit", amount: 200 }, { method: "mpesa", amount: 300, ref: "RFD123ABC" }], reason: "Faulty" },
    });
    expect(await t.byCode("1280")).toBe(0);
    const list = await t.assertBooksMatchOwed();
    expect(list.summary.owed).toBe(0);
    await expect(t.pay(c.key, 1)).rejects.toMatchObject({ status: 400 });
  });
});
