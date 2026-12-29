// Stock take (full physical count): snapshot → count → post moves stock to the count and books the
// value difference to Inventory (1300) vs Inventory Adjustments (5010), all in one transaction.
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
import InvStockTake from "./models/InvStockTake.js";
import { createManualEntry } from "./controllers/stockMovementsController.js";
import {
  createStockTake, saveStockTakeCounts, postStockTake, cancelStockTake, listStockTakes, getStockTake,
} from "./controllers/stockTakesController.js";
import { getStockBalance } from "./services/stockLedger.js";

let seq = 0;

const setup = async () => {
  const company = await createTestCompany({ modules: { inventory: true } });
  await createTestChartOfAccounts(company._id);
  const user = await createTestUser({ company });
  const business = company._id;
  const call = (fn, opts = {}) => callController(fn, { user, headers: {}, ...opts });
  const shop = await InvLocation.create({ business, name: "Shop", code: `SHOP-${++seq}`, type: "retail" });
  const product = (over = {}) =>
    InvProduct.create({ business, name: `Item ${++seq}`, sku: `SKU-${seq}`, sellingPrice: 100, costPrice: 0, vatRate: 0, ...over });
  const manual = (p, type, qty, unitCost) =>
    call(createManualEntry, { body: { location: String(shop._id), product: String(p._id), type, qty, unitCost } });
  const start = async (body = {}) => (await call(createStockTake, { body: { location: String(shop._id), ...body } })).payload.data;
  const count = async (take, counts, extra = {}) =>
    (await call(saveStockTakeCounts, { params: { id: String(take._id) }, body: { counts, ...extra } })).payload.data;
  const post = async (take, body = {}) => (await call(postStockTake, { params: { id: String(take._id) }, body })).payload.data;
  const balance = (p) => getStockBalance(business, String(shop._id), String(p._id));
  const balanceOf = async (code) => {
    const acc = await ChartOfAccount.findOne({ business, code }).lean();
    if (!acc) return 0;
    const [row] = await FinancialLedgerEntry.aggregate([
      { $match: { business: new mongoose.Types.ObjectId(String(business)), accountId: acc._id } },
      { $group: { _id: null, dr: { $sum: "$debit" }, cr: { $sum: "$credit" } } },
    ]);
    return Math.round(((row?.dr ?? 0) - (row?.cr ?? 0)) * 100) / 100;
  };
  const booksBalance = async () => {
    const [row] = await FinancialLedgerEntry.aggregate([
      { $match: { business: new mongoose.Types.ObjectId(String(business)) } },
      { $group: { _id: null, dr: { $sum: "$debit" }, cr: { $sum: "$credit" } } },
    ]);
    return Math.round(((row?.dr ?? 0) - (row?.cr ?? 0)) * 100) / 100;
  };
  return { business, call, shop, product, manual, start, count, post, balance, balanceOf, booksBalance };
};

describe("stock take", () => {
  it("snapshots active tracked products, then posting moves stock to the count and books the difference", async () => {
    const t = await setup();
    const a = await t.product();
    const b = await t.product();
    const c = await t.product();
    await t.product({ trackStock: false });
    await t.product({ active: false });
    await t.manual(a, "opening", 10, 50);
    await t.manual(b, "opening", 5, 20);
    await t.manual(c, "opening", 8, 10);

    const take = await t.start();
    expect(take.takeNumber).toMatch(/^STK-\d+$/);
    expect(take.lines).toHaveLength(3);
    expect(take.lines.find((l) => String(l.product) === String(a._id)).expectedQty).toBe(10);

    // a: 2 missing; b: 3 found; c: counted exactly
    await t.count(take, { [a._id]: 8, [b._id]: 8, [c._id]: 8 });
    const openingValue = 10 * 50 + 5 * 20 + 8 * 10;
    const posted = await t.post(take);

    expect(posted.status).toBe("posted");
    expect(posted.adjustedCount).toBe(2);
    expect(posted.varianceValue).toBe(-100 + 60);
    expect(await t.balance(a)).toBe(8);
    expect(await t.balance(b)).toBe(8);
    expect(await t.balance(c)).toBe(8);

    const entries = await InvStockEntry.find({ business: t.business, reference: take.takeNumber }).lean();
    expect(entries).toHaveLength(2);
    expect(entries.every((e) => e.type === "adjustment" && e.notes === `Stock take ${take.takeNumber}`)).toBe(true);

    // 1300 down 100 (2 × 50), up 60 (3 × 20); 5010 the other side
    expect(await t.balanceOf("1300")).toBe(openingValue - 100 + 60);
    expect(await t.balanceOf("5010")).toBe(100 - 60);
    expect(await t.booksBalance()).toBe(0);
    // found stock came in at the average, so the average didn't move
    expect((await InvProduct.findById(b._id).lean()).costPrice).toBe(20);
  });

  it("measures the count against on hand at posting, so sales during the count aren't adjusted twice", async () => {
    const t = await setup();
    const a = await t.product();
    await t.manual(a, "opening", 10, 50);
    const take = await t.start();
    await t.manual(a, "writeoff", 3); // moved during the count: on hand now 7
    await t.count(take, { [a._id]: 7 });
    const detail = (await t.call(getStockTake, { params: { id: String(take._id) } })).payload.data;
    expect(detail.lines[0].currentQty).toBe(7);

    const posted = await t.post(take);
    expect(posted.lines[0].expectedAtPost).toBe(7);
    expect(posted.lines[0].variance).toBe(0);
    expect(posted.adjustedCount).toBe(0);
    expect(await t.balance(a)).toBe(7);
  });

  it("leaves uncounted lines alone by default, or sets them to zero when asked", async () => {
    const t = await setup();
    const a = await t.product();
    const b = await t.product();
    await t.manual(a, "opening", 10, 5);
    await t.manual(b, "opening", 4, 25);

    const skip = await t.start();
    await t.count(skip, { [a._id]: 9 });
    await t.post(skip);
    expect(await t.balance(a)).toBe(9);
    expect(await t.balance(b)).toBe(4);

    const zero = await t.start({ uncountedRule: "zero" });
    await t.count(zero, { [a._id]: 9 });
    const posted = await t.post(zero);
    expect(await t.balance(a)).toBe(9);
    expect(await t.balance(b)).toBe(0);
    expect(posted.lines.find((l) => String(l.product) === String(b._id)).countedQty).toBe(0);
    expect(await t.balanceOf("1300")).toBe(10 * 5 + 4 * 25 - 5 - 100);
    expect(await t.booksBalance()).toBe(0);
  });

  it("refuses to post nothing, to post twice, or to start a second open take at one location", async () => {
    const t = await setup();
    const a = await t.product();
    await t.manual(a, "opening", 2, 10);
    const take = await t.start();
    await expect(t.start()).rejects.toThrow(/already has a stock take/);
    await expect(t.post(take)).rejects.toThrow(/Nothing has been counted/);

    await t.count(take, { [a._id]: 1 });
    await t.post(take);
    await expect(t.post(take)).rejects.toThrow(/already posted/);
    await expect(t.count(take, { [a._id]: 3 })).rejects.toThrow(/Only a stock take being counted/);
    expect(await t.balance(a)).toBe(1);
    expect(await InvStockEntry.countDocuments({ business: t.business, reference: take.takeNumber })).toBe(1);

    // the location is free again once the take is posted
    const next = await t.start();
    expect(next.takeNumber).not.toBe(take.takeNumber);
  });

  it("cancels a take being counted without touching stock, and frees the location", async () => {
    const t = await setup();
    const a = await t.product();
    await t.manual(a, "opening", 6, 10);
    const take = await t.start();
    await t.count(take, { [a._id]: 1 });
    const cancelled = (await t.call(cancelStockTake, { params: { id: String(take._id) } })).payload.data;
    expect(cancelled.status).toBe("cancelled");
    await expect(t.post(take)).rejects.toThrow(/already cancelled/);
    await expect(t.call(cancelStockTake, { params: { id: String(take._id) } })).rejects.toThrow(/already cancelled/);
    expect(await t.balance(a)).toBe(6);
    await t.start();
  });

  it("adds a product that wasn't on the snapshot, filters by category, and lists with a summary", async () => {
    const t = await setup();
    const catId = new mongoose.Types.ObjectId();
    const { default: InvCategory } = await import("./models/InvCategory.js");
    await InvCategory.create({ _id: catId, business: t.business, name: `Cat ${seq}` });
    const inCat = await t.product({ category: catId });
    const other = await t.product();
    await t.manual(inCat, "opening", 3, 10);

    const take = await t.start({ category: String(catId) });
    expect(take.lines).toHaveLength(1);
    const counted = await t.count(take, { [other._id]: 2 });
    expect(counted.lines).toHaveLength(2);
    expect(counted.lineCount).toBe(2);
    expect(counted.countedCount).toBe(1);
    await t.post(take);
    expect(await t.balance(other)).toBe(2);
    expect(await t.balance(inCat)).toBe(3);

    await t.start();
    const list = (await t.call(listStockTakes, { query: {} })).payload;
    expect(list.total).toBe(2);
    expect(list.summary).toEqual({ counting: 1, posted: 1 });
    expect(list.data[0].lines).toBeUndefined();
    const search = (await t.call(listStockTakes, { query: { search: take.takeNumber, status: "posted" } })).payload;
    expect(search.total).toBe(1);
    expect(await InvStockTake.countDocuments({ business: t.business })).toBe(2);
  });
});
