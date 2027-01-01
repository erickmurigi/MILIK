// Customer returns & refunds: stock back, money back, books right. Runs on the in-memory replica set.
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
import POSReturn from "./models/POSReturn.js";
import { createSale, voidSale } from "./controllers/posSalesController.js";
import { openSession, closeSession } from "./controllers/posSessionController.js";
import { createManualEntry } from "./controllers/stockMovementsController.js";
import { createReturn } from "./controllers/posReturnsController.js";
import { getStockBalance } from "./services/stockLedger.js";
import { computeSessionTotals } from "./services/posSessionTotals.js";

let seq = 0;
const r2 = (n) => Math.round(n * 100) / 100 + 0; // + 0 turns -0 into 0

const setup = async () => {
  const company = await createTestCompany({ modules: { inventory: true } });
  await createTestChartOfAccounts(company._id);
  const user = await createTestUser({ company });
  const business = company._id;
  const call = (fn, opts = {}) => callController(fn, { user, headers: {}, ...opts });
  const shop = await InvLocation.create({ business, name: "Shop", code: `RSHOP-${++seq}`, type: "retail" });
  const till = await InvTill.create({ business, location: shop._id, name: `RTill ${seq}` });
  const product = async (over = {}, stock = 50, cost = 40) => {
    const p = await InvProduct.create({ business, name: `RItem ${++seq}`, sku: `RSKU-${seq}`, sellingPrice: 100, costPrice: 0, vatRate: 0, ...over });
    if (stock) await call(createManualEntry, { body: { location: String(shop._id), product: String(p._id), type: "opening", qty: stock, unitCost: cost } });
    return p;
  };
  const open = async () => (await call(openSession, { body: { till: String(till._id), openingFloat: 1000 } })).payload.data;
  const sell = async (session, lines, payments, extra = {}) =>
    (await call(createSale, { body: { location: String(shop._id), session: String(session._id), lines, payments, ...extra } })).payload.data;
  const giveBack = (body) => call(createReturn, { body });
  const balanceOf = async (code) => {
    const acc = await ChartOfAccount.findOne({ business, code }).lean();
    if (!acc) return 0;
    const [row] = await FinancialLedgerEntry.aggregate([
      { $match: { business: new mongoose.Types.ObjectId(String(business)), accountId: acc._id } },
      { $group: { _id: null, dr: { $sum: "$debit" }, cr: { $sum: "$credit" } } },
    ]);
    return r2((row?.dr ?? 0) - (row?.cr ?? 0));
  };
  const booksBalance = async () => {
    const [row] = await FinancialLedgerEntry.aggregate([
      { $match: { business: new mongoose.Types.ObjectId(String(business)) } },
      { $group: { _id: null, dr: { $sum: "$debit" }, cr: { $sum: "$credit" } } },
    ]);
    return r2((row?.dr ?? 0) - (row?.cr ?? 0));
  };
  const stock = (p) => getStockBalance(business, shop._id, p._id);
  return { business, call, shop, product, open, sell, giveBack, balanceOf, booksBalance, stock };
};

describe("customer returns", () => {
  it("a part return then the rest refunds the sale to the cent, VAT included", async () => {
    const t = await setup();
    const p = await t.product({ sellingPrice: 99.99, vatRate: 16 });
    const session = await t.open();
    const sale = await t.sell(session, [{ product: String(p._id), qty: 3, discount: 3.33 }], [{ method: "cash", amount: 1000 }]);
    const line = sale.lines[0];

    const first = (await t.giveBack({ sale: sale._id, lines: [{ saleLine: line._id, qty: 1, restock: true }], refunds: [{ method: "cash", amount: r2(line.lineTotal / 3) }], session: session._id, reason: "Wrong size" }));
    expect(first.statusCode).toBe(201);
    const left = r2(line.lineTotal - first.payload.data.totalRefund);
    const second = await t.giveBack({ sale: sale._id, lines: [{ saleLine: line._id, qty: 2, restock: true }], refunds: [{ method: "cash", amount: left }], session: session._id, reason: "Changed mind" });
    expect(second.statusCode).toBe(201);

    const rets = await POSReturn.find({ sale: sale._id }).lean();
    expect(r2(rets.reduce((s, r) => s + r.totalRefund, 0))).toBe(r2(sale.grandTotal));
    expect(r2(rets.reduce((s, r) => s + r.totalVat, 0))).toBe(r2(sale.totalVat));
    const after = await POSSale.findById(sale._id).lean();
    expect(after.lines[0].qtyReturned).toBe(3);
    expect(after.returnedTotal).toBe(r2(sale.grandTotal));

    // nothing left to return
    await expect(t.giveBack({ sale: sale._id, lines: [{ saleLine: line._id, qty: 1 }], refunds: [{ method: "cash", amount: 1 }], session: session._id, reason: "Again" }))
      .rejects.toThrow(/can still be returned/);
    // sales and VAT net back to zero; books balance
    expect(await t.balanceOf("4000")).toBe(0);
    expect(await t.balanceOf("2190")).toBe(0);
    expect(await t.booksBalance()).toBe(0);
  });

  it("restocked goods go back on the shelf at cost; damaged ones don't", async () => {
    const t = await setup();
    const p = await t.product({}, 10, 40);
    const session = await t.open();
    const sale = await t.sell(session, [{ product: String(p._id), qty: 4 }], [{ method: "mpesa", amount: 400, ref: `QX${++seq}ABC` }]);
    const lineId = sale.lines[0]._id;
    expect(await t.stock(p)).toBe(6);
    expect(await t.balanceOf("5000")).toBe(160);

    await t.giveBack({ sale: sale._id, lines: [{ saleLine: lineId, qty: 1, restock: true }], refunds: [{ method: "mpesa", amount: 100, ref: "RF1" }], reason: "Unopened" });
    expect(await t.stock(p)).toBe(7);
    expect(await t.balanceOf("1300")).toBe(280); // 7 × 40
    expect(await t.balanceOf("5000")).toBe(120); // cost of the returned unit taken back off

    await t.giveBack({ sale: sale._id, lines: [{ saleLine: lineId, qty: 1, restock: false }], refunds: [{ method: "mpesa", amount: 100, ref: "RF2" }], reason: "Broken" });
    expect(await t.stock(p)).toBe(7); // damaged: not back in stock
    expect(await t.balanceOf("1300")).toBe(280);
    expect(await t.balanceOf("5000")).toBe(120); // its cost stays a cost
    expect(await t.balanceOf("1130")).toBe(200); // 400 in − 200 refunded
    expect(await t.balanceOf("4000")).toBe(-200);
    expect(await t.booksBalance()).toBe(0);
  });

  it("cash refunds come out of the till's expected cash, and the close counts them", async () => {
    const t = await setup();
    const p = await t.product();
    const session = await t.open();
    const sale = await t.sell(session, [{ product: String(p._id), qty: 2 }], [{ method: "cash", amount: 200 }]);
    await t.giveBack({ sale: sale._id, lines: [{ saleLine: sale.lines[0]._id, qty: 1, restock: true }], refunds: [{ method: "cash", amount: 100 }], session: session._id, reason: "Return" });

    const totals = await computeSessionTotals(session);
    expect(totals.expectedCash).toBe(1100); // 1,000 float + 200 − 100
    expect(totals.cashRefunds).toBe(100);
    expect(totals.totalRefunds).toBe(100);

    const closed = (await t.call(closeSession, { params: { id: String(session._id) }, body: { closingFloat: 1100 } })).payload.data;
    expect(closed.cashVariance).toBe(0);
    expect(closed.totalRefunds).toBe(100);
  });

  it("won't pay out more cash than the till holds, or cash without an open till", async () => {
    const t = await setup();
    const p = await t.product({ sellingPrice: 2000 });
    const session = await t.open();
    const sale = await t.sell(session, [{ product: String(p._id), qty: 1 }], [{ method: "mpesa", amount: 2000, ref: `QY${++seq}ABC` }]);
    const body = { sale: sale._id, lines: [{ saleLine: sale.lines[0]._id, qty: 1 }], refunds: [{ method: "cash", amount: 2000 }], reason: "Return" };
    await expect(t.giveBack(body)).rejects.toThrow(/open till/);
    await expect(t.giveBack({ ...body, session: session._id })).rejects.toThrow(/Not enough cash/);
  });

  it("the refund must equal the goods returned", async () => {
    const t = await setup();
    const p = await t.product();
    const session = await t.open();
    const sale = await t.sell(session, [{ product: String(p._id), qty: 2 }], [{ method: "cash", amount: 200 }]);
    await expect(t.giveBack({ sale: sale._id, lines: [{ saleLine: sale.lines[0]._id, qty: 1 }], refunds: [{ method: "cash", amount: 150 }], session: session._id, reason: "x" }))
      .rejects.toThrow(/in total/);
  });

  it("credit refunds are capped at what the sale put on credit", async () => {
    const t = await setup();
    const p = await t.product();
    const session = await t.open();
    const sale = await t.sell(session, [{ product: String(p._id), qty: 3 }], [{ method: "cash", amount: 200 }, { method: "credit", amount: 100 }], { customerName: "Jane", customerPhone: "0712345678" });
    const lineId = sale.lines[0]._id;
    await expect(t.giveBack({ sale: sale._id, lines: [{ saleLine: lineId, qty: 2 }], refunds: [{ method: "credit", amount: 200 }], reason: "x" }))
      .rejects.toThrow(/on credit/);
    expect((await t.giveBack({ sale: sale._id, lines: [{ saleLine: lineId, qty: 1 }], refunds: [{ method: "credit", amount: 100 }], reason: "x" })).statusCode).toBe(201);
    expect(await t.balanceOf("1280")).toBe(0); // the debt is cleared
    await expect(t.giveBack({ sale: sale._id, lines: [{ saleLine: lineId, qty: 1 }], refunds: [{ method: "credit", amount: 100 }], reason: "x" }))
      .rejects.toThrow(/not on credit|on credit/);
  });

  it("a sale with a return can't be voided", async () => {
    const t = await setup();
    const p = await t.product();
    const session = await t.open();
    const sale = await t.sell(session, [{ product: String(p._id), qty: 2 }], [{ method: "cash", amount: 200 }]);
    await t.giveBack({ sale: sale._id, lines: [{ saleLine: sale.lines[0]._id, qty: 1 }], refunds: [{ method: "cash", amount: 100 }], session: session._id, reason: "x" });
    await expect(t.call(voidSale, { params: { id: String(sale._id) }, body: { voidReason: "oops" } })).rejects.toThrow(/returned/);
  });

  it("a voided sale can't be returned", async () => {
    const t = await setup();
    const p = await t.product();
    const session = await t.open();
    const sale = await t.sell(session, [{ product: String(p._id), qty: 1 }], [{ method: "cash", amount: 100 }]);
    await t.call(voidSale, { params: { id: String(sale._id) }, body: { voidReason: "oops" } });
    await expect(t.giveBack({ sale: sale._id, lines: [{ saleLine: sale.lines[0]._id, qty: 1 }], refunds: [{ method: "cash", amount: 100 }], session: session._id, reason: "x" }))
      .rejects.toThrow(/voided/);
  });

  it("two returns of the last item at once: only one goes through", async () => {
    const t = await setup();
    const p = await t.product();
    const session = await t.open();
    const sale = await t.sell(session, [{ product: String(p._id), qty: 1 }], [{ method: "cash", amount: 100 }]);
    const body = { sale: sale._id, lines: [{ saleLine: sale.lines[0]._id, qty: 1, restock: true }], refunds: [{ method: "cash", amount: 100 }], session: session._id, reason: "x" };
    const results = await Promise.allSettled([t.giveBack(body), t.giveBack(body)]);
    expect(results.filter((r) => r.status === "fulfilled").length).toBe(1);
    expect(await POSReturn.countDocuments({ sale: sale._id })).toBe(1);
    expect(await t.stock(p)).toBe(50);
    expect(await t.booksBalance()).toBe(0);
  });
});
