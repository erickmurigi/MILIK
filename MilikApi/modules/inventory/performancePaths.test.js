// The speed-ups on the Inventory / POS server must give exactly the same stock, costs and books:
// company-wide on hand read from the running rows, multi-line stock entries in one engine call,
// queued chart-balance refreshes, the level-first dashboard figures and the one-location till grid.
// Runs against the in-memory replica set (test/setup.js).
import { describe, it, expect } from "vitest";
import mongoose from "mongoose";
import { callController } from "../../test/callController.js";
import { createTestCompany, createTestUser, createTestChartOfAccounts } from "../../test/factories.js";
import ChartOfAccount from "../../models/ChartOfAccount.js";
import FinancialLedgerEntry from "../../models/FinancialLedgerEntry.js";
import InvLocation from "./models/InvLocation.js";
import InvProduct from "./models/InvProduct.js";
import InvStockEntry from "./models/InvStockEntry.js";
import InvTill from "./models/InvTill.js";
import { createManualEntry, listStockMovements } from "./controllers/stockMovementsController.js";
import { listProducts, updateProduct } from "./controllers/productsController.js";
import { getDashboard } from "./controllers/dashboardController.js";
import { createSale } from "./controllers/posSalesController.js";
import { openSession } from "./controllers/posSessionController.js";
import { postStockEntry, companyOnHand, ensureBusinessSeeded, getStockBalance, resetStockSeedCache } from "./services/stockLedger.js";
import { refreshInvBalances } from "./services/inventoryAccountingService.js";

let seq = 0;

const setup = async () => {
  const company = await createTestCompany({ modules: { inventory: true } });
  await createTestChartOfAccounts(company._id);
  const user = await createTestUser({ company });
  const business = company._id;
  const call = (fn, opts = {}) => callController(fn, { user, headers: {}, ...opts });
  const shop = await InvLocation.create({ business, name: "Shop", code: `PSHOP-${++seq}`, type: "retail" });
  const store = await InvLocation.create({ business, name: "Store", code: `PSTORE-${seq}`, type: "warehouse" });
  const till = await InvTill.create({ business, location: shop._id, name: `PTill ${seq}` });
  const product = (over = {}) =>
    InvProduct.create({ business, name: `Perf ${++seq}`, sku: `PF-${seq}`, sellingPrice: 100, costPrice: 0, vatRate: 0, ...over });
  const opening = (p, qty, unitCost, location = shop) =>
    call(createManualEntry, { body: { location: String(location._id), product: String(p._id), type: "opening", qty, unitCost } });
  const cost = async (p) => Number((await InvProduct.findById(p._id).lean()).costPrice);
  // every journal the module writes must balance
  const booksBalance = async () => {
    const [row] = await FinancialLedgerEntry.aggregate([
      { $match: { business: new mongoose.Types.ObjectId(String(business)) } },
      { $group: { _id: null, dr: { $sum: "$debit" }, cr: { $sum: "$credit" } } },
    ]);
    return Math.round(((row?.dr ?? 0) - (row?.cr ?? 0)) * 100) / 100;
  };
  return { business, call, shop, store, till, product, opening, cost, booksBalance };
};

describe("company-wide on hand from the running rows", () => {
  it("gives the same figure as summing the history, before and after the business is seeded", async () => {
    const t = await setup();
    const p = await t.product();
    await t.opening(p, 10, 10);
    await t.opening(p, 5, 10, t.store);
    await postStockEntry({ business: t.business, location: String(t.shop._id), product: String(p._id), type: "adjustment", qty: -3 });

    resetStockSeedCache(); // as if this process had not seeded the business yet → sums the history
    const fromHistory = await companyOnHand(t.business, [p._id]);
    await ensureBusinessSeeded(t.business);
    const fromLevels = await companyOnHand(t.business, [p._id]);
    expect(fromHistory.get(String(p._id))).toBe(12);
    expect(fromLevels.get(String(p._id))).toBe(12);
  });

  it("blends a delivery's cost with the stock held at every location (levels path)", async () => {
    const t = await setup();
    await ensureBusinessSeeded(t.business);
    const p = await t.product();
    await t.opening(p, 10, 10);           // shop 10 @ 10
    await t.opening(p, 10, 10, t.store);  // store 10 @ 10
    // 20 arriving @ 40 blend with all 20 held: (20×10 + 20×40) / 40 = 25
    await postStockEntry({ business: t.business, location: String(t.shop._id), product: String(p._id), type: "purchase", qty: 20, unitCost: 40 });
    expect(await t.cost(p)).toBe(25);
  });

  it("a manual cost change revalues the whole company's stock", async () => {
    const t = await setup();
    await ensureBusinessSeeded(t.business);
    const p = await t.product();
    await t.opening(p, 4, 10);
    await t.opening(p, 6, 10, t.store);
    await t.call(updateProduct, { params: { id: String(p._id) }, body: { costPrice: 12 } });
    expect(await t.cost(p)).toBe(12);
    // the revaluation is on hand (10) × the change (2)
    const reval = await FinancialLedgerEntry.find({ business: t.business, sourceTransactionType: { $regex: /reval/i } }).lean();
    const debit = reval.reduce((s, e) => s + (e.direction === "debit" ? Number(e.amount) : 0), 0);
    expect(Math.round(debit * 100) / 100).toBe(20);
    expect(await t.booksBalance()).toBe(0);
  });
});

describe("multi-line stock entries in one engine call", () => {
  it("posts every line, costs each in order and books each one", async () => {
    const t = await setup();
    const a = await t.product();
    const b = await t.product();
    const c = await t.product();
    const res = await t.call(createManualEntry, { body: {
      location: String(t.shop._id), type: "opening",
      lines: [
        { product: String(a._id), qty: 10, unitCost: 5 },
        { product: String(b._id), qty: 3, unitCost: 20 },
        { product: String(c._id), qty: 1, unitCost: 7 },
      ],
    } });
    expect(res.statusCode).toBe(201);
    expect(res.payload.count).toBe(3);
    expect(res.payload.data.map((e) => e.totalCost)).toEqual([50, 60, 7]);
    expect(await getStockBalance(t.business, String(t.shop._id), String(b._id))).toBe(3);
    expect([await t.cost(a), await t.cost(b), await t.cost(c)]).toEqual([5, 20, 7]);
    expect(await t.booksBalance()).toBe(0);
  });

  it("is all or nothing: one line short of stock posts none of them", async () => {
    const t = await setup();
    const a = await t.product();
    const b = await t.product();
    await t.opening(a, 10, 5);
    await t.opening(b, 2, 5);
    const before = await InvStockEntry.countDocuments({ business: t.business });
    await expect(t.call(createManualEntry, { body: {
      location: String(t.shop._id), type: "writeoff",
      lines: [{ product: String(a._id), qty: 4 }, { product: String(b._id), qty: 9 }],
    } })).rejects.toThrow(/Not enough stock/);
    expect(await InvStockEntry.countDocuments({ business: t.business })).toBe(before);
    expect(await getStockBalance(t.business, String(t.shop._id), String(a._id))).toBe(10);
  });

  it("the Adjustments toolbar figures still come back with the page", async () => {
    const t = await setup();
    const a = await t.product();
    await t.opening(a, 10, 5);
    await t.call(createManualEntry, { body: { location: String(t.shop._id), product: String(a._id), type: "writeoff", qty: 2 } });
    const { payload } = await t.call(listStockMovements, { query: { type: "adjustment,writeoff,opening,return", summary: "1" } });
    expect(payload.total).toBe(2);
    expect(payload.summary).toEqual({ valueIn: 50, valueOut: 10 });
  });
});

describe("queued chart-balance refreshes", () => {
  it("every caller ends with the right balance, however many ask at once", async () => {
    const t = await setup();
    const p = await t.product();
    await t.opening(p, 10, 5); // Dr 1300 50 / Cr 3050 50
    const inv = await ChartOfAccount.findOne({ business: t.business, code: "1300" }).lean();
    const eq = await ChartOfAccount.findOne({ business: t.business, code: "3050" }).lean();
    expect(inv.balance).toBe(50);
    // knock the cached balances out, then refresh from many callers at once (some merge, some queue)
    await ChartOfAccount.updateMany({ _id: { $in: [inv._id, eq._id] } }, { $set: { balance: 999 } });
    const first = refreshInvBalances(t.business, [inv._id]);
    await Promise.resolve();
    await Promise.all([
      first,
      refreshInvBalances(t.business, [eq._id]),
      refreshInvBalances(t.business, [inv._id, eq._id]),
      refreshInvBalances(t.business, []),
    ]);
    expect((await ChartOfAccount.findById(inv._id).lean()).balance).toBe(50);
    expect(Math.abs((await ChartOfAccount.findById(eq._id).lean()).balance)).toBe(50);
  });

  it("sales rung up at the same moment all reach the chart balances", async () => {
    const t = await setup();
    const p = await t.product({ trackStock: false });
    const session = (await t.call(openSession, { body: { till: String(t.till._id), openingFloat: 0 } })).payload.data;
    const sell = () => t.call(createSale, { body: {
      location: String(t.shop._id), session: String(session._id),
      lines: [{ product: String(p._id), qty: 1 }], payments: [{ method: "cash", amount: 100 }],
    } });
    await Promise.all([sell(), sell(), sell()]);
    const revenue = await ChartOfAccount.findOne({ business: t.business, code: "4000" }).lean();
    expect(Math.abs(revenue.balance)).toBe(300);
    expect(await t.booksBalance()).toBe(0);
  });
});

describe("dashboard stock figures (level-first)", () => {
  it("values stock and counts low / out exactly as before", async () => {
    const t = await setup();
    const never = await t.product({ reorderLevel: 5 });               // never stocked → out
    const low = await t.product({ reorderLevel: 5 });                 // 3 on hand → low
    const plenty = await t.product({ reorderLevel: 5 });              // 50 → fine
    const zero = await t.product({ reorderLevel: 2 });                // stocked then written off to 0 → out
    const noLevel = await t.product();                                // no reorder level → never low/out
    const inactive = await t.product({ reorderLevel: 5 });           // deactivated below → ignored
    await t.opening(low, 3, 10);
    await t.opening(plenty, 30, 2);
    await t.opening(plenty, 20, 2, t.store);
    await t.opening(zero, 4, 1);
    await t.call(createManualEntry, { body: { location: String(t.shop._id), product: String(zero._id), type: "writeoff", qty: 4 } });
    await t.opening(noLevel, 1, 100);
    await t.opening(inactive, 2, 1000);
    await InvProduct.updateOne({ _id: inactive._id }, { $set: { active: false } });
    void never;

    const { payload } = await t.call(getDashboard, { query: {} });
    const d = payload.data;
    expect(d.counts.lowStock).toBe(1);
    expect(d.counts.outOfStock).toBe(2);
    expect(d.stockValue).toBe(3 * 10 + 50 * 2 + 100);
  });
});

describe("till product grid at one location", () => {
  it("shows the stock at that location only", async () => {
    const t = await setup();
    const p = await t.product();
    await t.opening(p, 7, 1);
    await t.opening(p, 30, 1, t.store);
    const shop = (await t.call(listProducts, { query: { active: "true", pos: "1", location: String(t.shop._id) } })).payload.data;
    expect(shop.find((x) => String(x._id) === String(p._id)).stockBalance).toBe(7);
    const all = (await t.call(listProducts, { query: { withStock: "true" } })).payload.data;
    expect(all.find((x) => String(x._id) === String(p._id)).stockBalance).toBe(37);
    const empty = (await t.call(listProducts, { query: { location: String(new mongoose.Types.ObjectId()) } })).payload.data;
    expect(empty.find((x) => String(x._id) === String(p._id)).stockBalance).toBe(0);
  });
});

