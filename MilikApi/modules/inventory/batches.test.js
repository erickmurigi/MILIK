// Batch numbers + expiry dates: FEFO at the till, exact put-back on void / return / transfer, expired
// stock refused at the till but writable-off, batches always adding up to the stock level, books
// unchanged. Runs on the in-memory replica set.
import { describe, it, expect } from "vitest";
import mongoose from "mongoose";
import { callController } from "../../test/callController.js";
import { createTestCompany, createTestUser, createTestChartOfAccounts } from "../../test/factories.js";
import ChartOfAccount from "../../models/ChartOfAccount.js";
import FinancialLedgerEntry from "../../models/FinancialLedgerEntry.js";
import InvLocation from "./models/InvLocation.js";
import InvProduct from "./models/InvProduct.js";
import InvSupplier from "./models/InvSupplier.js";
import InvTill from "./models/InvTill.js";
import InvBatch from "./models/InvBatch.js";
import InvStockLevel from "./models/InvStockLevel.js";
import InvStockEntry from "./models/InvStockEntry.js";
import InvPOSSettings from "./models/InvPOSSettings.js";
import POSSale from "./models/POSSale.js";
import { createSale, voidSale } from "./controllers/posSalesController.js";
import { openSession } from "./controllers/posSessionController.js";
import { createManualEntry } from "./controllers/stockMovementsController.js";
import { createReturn } from "./controllers/posReturnsController.js";
import { createPurchaseOrder, receiveGoods, cancelReceipt } from "./controllers/purchaseOrdersController.js";
import { createTransfer, dispatchTransfer, receiveTransfer, cancelTransfer } from "./controllers/stockTransfersController.js";
import { updateProduct } from "./controllers/productsController.js";
import { expiringBatches } from "./controllers/batchesController.js";
import { getStockBalance } from "./services/stockLedger.js";

let seq = 0;
const r2 = (n) => Math.round(n * 100) / 100 + 0;
const day = (n) => {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + n)).toISOString().slice(0, 10);
};

const setup = async () => {
  const company = await createTestCompany({ modules: { inventory: true } });
  await createTestChartOfAccounts(company._id);
  const user = await createTestUser({ company });
  const business = company._id;
  const call = (fn, opts = {}) => callController(fn, { user, headers: {}, ...opts });
  const shop = await InvLocation.create({ business, name: "Shop", code: `BSHOP-${++seq}`, type: "retail" });
  const store = await InvLocation.create({ business, name: "Store", code: `BSTORE-${seq}`, type: "warehouse" });
  const till = await InvTill.create({ business, location: shop._id, name: `BTill ${seq}` });
  const product = (over = {}) =>
    InvProduct.create({ business, name: `BItem ${++seq}`, sku: `BSKU-${seq}`, sellingPrice: 100, costPrice: 0, vatRate: 0, trackBatches: true, ...over });
  const receive = (p, qty, batch, expiryDate, { cost = 40, location = shop } = {}) =>
    call(createManualEntry, { body: { location: String(location._id), product: String(p._id), type: "opening", qty, unitCost: cost, batch, expiryDate } });
  const open = async () => (await call(openSession, { body: { till: String(till._id), openingFloat: 1000 } })).payload.data;
  const sell = async (session, p, qty) =>
    (await call(createSale, { body: { location: String(shop._id), session: String(session._id), lines: [{ product: String(p._id), qty }], payments: [{ method: "cash", amount: qty * 100 }] } })).payload.data;
  const batches = async (p, location = shop) => Object.fromEntries(
    (await InvBatch.find({ business, product: p._id, location: location._id }).lean()).map((b) => [b.batchNumber || "-", b.qtyOnHand])
  );
  // the sum of every product's batches at a location equals its stock level there
  const assertInvariant = async () => {
    const levels = await InvStockLevel.find({ business }).lean();
    for (const l of levels) {
      const p = await InvProduct.findById(l.product).lean();
      if (!p.trackBatches) continue;
      const rows = await InvBatch.find({ business, product: l.product, location: l.location }).lean();
      expect(r2(rows.reduce((s, b) => s + b.qtyOnHand, 0))).toBe(r2(l.qty));
    }
  };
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
  return { business, call, shop, store, product, receive, open, sell, batches, assertInvariant, balanceOf, booksBalance };
};

describe("batch numbers and expiry dates", () => {
  it("sells earliest expiry first, spans batches, and records what it took", async () => {
    const t = await setup();
    const p = await t.product();
    await t.receive(p, 5, "LATE", day(60));
    await t.receive(p, 5, "EARLY", day(20));
    const session = await t.open();

    const s1 = await t.sell(session, p, 3);
    expect(s1.lines[0].batches.map((b) => [b.batchNumber, b.qty])).toEqual([["EARLY", 3]]);
    expect(await t.batches(p)).toEqual({ LATE: 5, EARLY: 2 });

    const s2 = await t.sell(session, p, 4); // 2 EARLY + 2 LATE
    expect(s2.lines[0].batches.map((b) => [b.batchNumber, b.qty])).toEqual([["EARLY", 2], ["LATE", 2]]);
    const entry = await InvStockEntry.findOne({ posSale: s2._id, type: "sale" }).lean();
    expect(entry.batchAllocations.map((b) => [b.batchNumber, b.qty])).toEqual([["EARLY", 2], ["LATE", 2]]);
    expect(entry.batch).toBe("EARLY, LATE");
    expect(await t.batches(p)).toEqual({ LATE: 3, EARLY: 0 });
    await t.assertInvariant();
  });

  it("a void puts the stock back into the same batches", async () => {
    const t = await setup();
    const p = await t.product();
    await t.receive(p, 2, "A", day(10));
    await t.receive(p, 5, "B", day(40));
    const session = await t.open();
    const sale = await t.sell(session, p, 4);
    expect(await t.batches(p)).toEqual({ A: 0, B: 3 });
    await t.call(voidSale, { params: { id: String(sale._id) }, body: { voidReason: "Wrong item" } });
    expect(await t.batches(p)).toEqual({ A: 2, B: 5 });
    expect(await getStockBalance(t.business, t.shop._id, p._id)).toBe(7);
    await t.assertInvariant();
    expect(await t.booksBalance()).toBe(0);
  });

  it("a return restocks into the batch it was sold from", async () => {
    const t = await setup();
    const p = await t.product();
    await t.receive(p, 2, "A", day(10));
    await t.receive(p, 5, "B", day(40));
    const session = await t.open();
    const sale = await t.sell(session, p, 4); // A 2, B 2
    const lineId = sale.lines[0]._id;
    const back = async (qty) => t.call(createReturn, {
      body: { sale: sale._id, lines: [{ saleLine: lineId, qty, restock: true }], refunds: [{ method: "cash", amount: qty * 100 }], session: session._id, reason: "Return" },
    });
    const first = await back(1); // latest batch first: B
    expect(first.payload.data.lines[0].batches.map((b) => [b.batchNumber, b.qty])).toEqual([["B", 1]]);
    expect(await t.batches(p)).toEqual({ A: 0, B: 4 });
    await back(2); // 1 B + 1 A
    expect(await t.batches(p)).toEqual({ A: 1, B: 5 });
    const after = await POSSale.findById(sale._id).lean();
    expect(after.lines[0].batches.map((b) => [b.batchNumber, b.qtyReturned])).toEqual([["A", 1], ["B", 2]]);
    await t.assertInvariant();
    expect(await t.booksBalance()).toBe(0);
  });

  it("refuses to sell an expired batch unless the setting allows it", async () => {
    const t = await setup();
    const p = await t.product();
    await t.receive(p, 3, "OLD", day(-2));
    await t.receive(p, 2, "NEW", day(30));
    const session = await t.open();

    // within the in-date stock: the expired batch is skipped
    const ok = await t.sell(session, p, 2);
    expect(ok.lines[0].batches.map((b) => b.batchNumber)).toEqual(["NEW"]);
    // more than is in date: refused, naming the product and batch
    await expect(t.sell(session, p, 1)).rejects.toThrow(new RegExp(`${p.name} batch OLD expired on`));
    expect(await t.batches(p)).toEqual({ OLD: 3, NEW: 0 });

    await InvPOSSettings.updateOne({ business: t.business }, { $set: { allowExpiredSale: true } }, { upsert: true });
    const sold = await t.sell(session, p, 1);
    expect(sold.lines[0].batches.map((b) => b.batchNumber)).toEqual(["OLD"]);
    await t.assertInvariant();
  });

  it("expired stock can be written off, and the Expiring Stock list shows it", async () => {
    const t = await setup();
    const p = await t.product();
    await t.receive(p, 4, "GONE", day(-1));
    await t.receive(p, 6, "SOON", day(15));
    await t.receive(p, 6, "LATER", day(80));

    const list = (await t.call(expiringBatches, { query: { days: "30" } })).payload;
    expect(list.data.map((r) => r.batchNumber)).toEqual(["GONE", "SOON"]);
    expect(list.summary.expiredCount).toBe(1);
    expect(list.summary.value).toBe(400); // 10 × 40
    const expiredOnly = (await t.call(expiringBatches, { query: { days: "expired" } })).payload;
    expect(expiredOnly.data.map((r) => r.batchNumber)).toEqual(["GONE"]);

    await t.call(createManualEntry, { body: { location: String(t.shop._id), product: String(p._id), type: "writeoff", qty: 4, batch: "GONE", notes: "Expired" } });
    expect(await t.batches(p)).toEqual({ GONE: 0, SOON: 6, LATER: 6 });
    expect(await t.balanceOf("1300")).toBe(480); // 12 × 40
    // a named batch can't give more than it holds
    await expect(t.call(createManualEntry, { body: { location: String(t.shop._id), product: String(p._id), type: "writeoff", qty: 1, batch: "GONE" } }))
      .rejects.toThrow(/Batch GONE .* has only 0 left/);
    await t.assertInvariant();
    expect(await t.booksBalance()).toBe(0);
  });

  it("a transfer carries its batches and expiry dates to the other location", async () => {
    const t = await setup();
    const p = await t.product();
    await t.receive(p, 3, "T1", day(10));
    await t.receive(p, 5, "T2", day(50));
    const tr = (await t.call(createTransfer, {
      body: { fromLocation: String(t.shop._id), toLocation: String(t.store._id), lines: [{ product: String(p._id), qtyDispatched: 6 }] },
    })).payload.data;
    const sent = (await t.call(dispatchTransfer, { params: { id: String(tr._id) } })).payload.data;
    expect(sent.lines[0].batches.map((b) => [b.batchNumber, b.qty])).toEqual([["T1", 3], ["T2", 3]]);
    expect(await t.batches(p)).toEqual({ T1: 0, T2: 2 });

    await t.call(receiveTransfer, { params: { id: String(tr._id) }, body: { lines: [{ lineId: String(tr.lines[0]._id), qtyReceived: 4 }] } });
    expect(await t.batches(p, t.store)).toEqual({ T1: 3, T2: 1 });
    const t1 = await InvBatch.findOne({ business: t.business, product: p._id, location: t.store._id, batchNumber: "T1" }).lean();
    expect(t1.expiryDate.toISOString().slice(0, 10)).toBe(day(10));

    // cancel: the 2 still on the road go back into T2 at the shop
    await t.call(cancelTransfer, { params: { id: String(tr._id) } });
    expect(await t.batches(p)).toEqual({ T1: 0, T2: 4 });
    await t.assertInvariant();
    expect(await t.booksBalance()).toBe(0);
  });

  it("deliveries need a batch number; cancelling a receipt takes it out of that batch", async () => {
    const t = await setup();
    const p = await t.product();
    const supplier = await InvSupplier.create({ business: t.business, name: `Supplier ${seq}` });
    const po = (await t.call(createPurchaseOrder, {
      body: { supplier: String(supplier._id), location: String(t.shop._id), lines: [{ product: String(p._id), qtyOrdered: 10, unitCost: 50 }] },
    })).payload.data;
    const lineId = String(po.lines[0]._id);
    await expect(t.call(receiveGoods, { params: { id: String(po._id) }, body: { lines: [{ lineId, qtyReceived: 4 }] } }))
      .rejects.toThrow(/Enter the batch number/);
    await expect(t.receive(p, 5)).rejects.toThrow(/Enter the batch number/); // opening stock too

    const got = (await t.call(receiveGoods, { params: { id: String(po._id) }, body: { lines: [{ lineId, qtyReceived: 4, batchNumber: "PO-1", expiryDate: day(90) }] } })).payload.data;
    await t.call(receiveGoods, { params: { id: String(po._id) }, body: { lines: [{ lineId, qtyReceived: 6, batchNumber: "PO-2", expiryDate: day(120) }] } });
    expect(await t.batches(p)).toEqual({ "PO-1": 4, "PO-2": 6 });
    expect(got.receipts[0].lines[0].batchNumber).toBe("PO-1");

    await t.call(cancelReceipt, { params: { id: String(po._id), receiptId: String(got.receipts[0]._id) }, body: {} });
    expect(await t.batches(p)).toEqual({ "PO-1": 0, "PO-2": 6 });
    await t.assertInvariant();
    expect(await t.booksBalance()).toBe(0);
  });

  it("turning batches on keeps the stock already on hand (as Unbatched, sold first)", async () => {
    const t = await setup();
    const p = await t.product({ trackBatches: false });
    await t.receive(p, 10, "", null);
    await t.call(updateProduct, { params: { id: String(p._id) }, body: { trackBatches: true } });
    await t.receive(p, 5, "NEWLOT", day(30));
    expect(await t.batches(p)).toEqual({ "-": 10, NEWLOT: 5 });

    const session = await t.open();
    const sale = await t.sell(session, p, 12); // the old stock first, then the new lot
    expect(sale.lines[0].batches.map((b) => [b.batchNumber, b.qty])).toEqual([["", 10], ["NEWLOT", 2]]);
    // a positive adjustment without a batch goes to Unbatched
    await t.call(createManualEntry, { body: { location: String(t.shop._id), product: String(p._id), type: "adjustment", qty: 1 } });
    expect(await t.batches(p)).toEqual({ "-": 1, NEWLOT: 3 });
    await t.assertInvariant();
  });

  it("books are the same with or without batches", async () => {
    const t = await setup();
    const session = await t.open();
    const run = async (p, withBatch) => {
      await t.receive(p, 5, withBatch ? "X1" : "", withBatch ? day(5) : null, { cost: 30 });
      await t.receive(p, 5, withBatch ? "X2" : "", withBatch ? day(50) : null, { cost: 50 });
      const sale = await t.sell(session, p, 7);
      await t.call(createManualEntry, { body: { location: String(t.shop._id), product: String(p._id), type: "writeoff", qty: 1 } });
      return sale;
    };
    const plain = await t.product({ trackBatches: false });
    const s1 = await run(plain, false);
    const after1300 = await t.balanceOf("1300");
    const after5000 = await t.balanceOf("5000");
    const batched = await t.product();
    const s2 = await run(batched, true);
    // the second run adds exactly the same to stock and cost of sales
    expect(r2((await t.balanceOf("1300")) - after1300)).toBe(after1300);
    expect(r2((await t.balanceOf("5000")) - after5000)).toBe(after5000);
    expect(s2.lines[0].costPrice).toBe(s1.lines[0].costPrice);
    expect((await InvProduct.findById(batched._id).lean()).costPrice).toBe((await InvProduct.findById(plain._id).lean()).costPrice);
    expect(await t.booksBalance()).toBe(0);
    await t.assertInvariant();
  });
});
