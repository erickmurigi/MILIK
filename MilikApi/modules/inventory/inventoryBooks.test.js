// The Inventory account (1300) must always equal what the stock is worth — on hand (and on the road)
// × average cost — whatever order things happen in. Each case here is one that used to leave the books
// off. Runs on the in-memory replica set.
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
import InvStockLevel from "./models/InvStockLevel.js";
import InvStockTransfer from "./models/InvStockTransfer.js";
import { createSale } from "./controllers/posSalesController.js";
import { openSession } from "./controllers/posSessionController.js";
import { createReturn } from "./controllers/posReturnsController.js";
import { createPurchaseOrder, receiveGoods, cancelReceipt } from "./controllers/purchaseOrdersController.js";
import { createTransfer, dispatchTransfer, receiveTransfer } from "./controllers/stockTransfersController.js";
import { stockValuation } from "./controllers/stockMovementsController.js";
import { postStockEntries } from "./services/stockLedger.js";
import { postInvJournal } from "./services/inventoryAccountingService.js";

let seq = 0;
const r2 = (n) => Math.round(n * 100) / 100 + 0;

const setup = async () => {
  const company = await createTestCompany({ modules: { inventory: true } });
  await createTestChartOfAccounts(company._id);
  const user = await createTestUser({ company });
  const business = company._id;
  const call = (fn, opts = {}) => callController(fn, { user, headers: {}, ...opts });
  const shop = await InvLocation.create({ business, name: "Shop", code: `BSHOP-${++seq}`, type: "retail" });
  const store = await InvLocation.create({ business, name: "Store", code: `BSTORE-${seq}`, type: "warehouse" });
  const till = await InvTill.create({ business, location: shop._id, name: `BTill ${seq}` });
  const supplier = await InvSupplier.create({ business, name: `Supplier ${seq}` });
  const product = (over = {}) => InvProduct.create({ business, name: `BItem ${++seq}`, sku: `BSKU-${seq}`, sellingPrice: 500, costPrice: 0, vatRate: 0, ...over });
  const receive = async (p, qty, unitCost, location = shop) => {
    const po = (await call(createPurchaseOrder, {
      body: { supplier: String(supplier._id), location: String(location._id), lines: [{ product: String(p._id), qtyOrdered: qty, unitCost }] },
    })).payload.data;
    return (await call(receiveGoods, { params: { id: String(po._id) }, body: { lines: [{ lineId: String(po.lines[0]._id), qtyReceived: qty }] } })).payload.data;
  };
  let session = null;
  const sell = async (lines, method = "cash") => {
    session ||= (await call(openSession, { body: { till: String(till._id), openingFloat: 0 } })).payload.data;
    const total = lines.reduce((s, [, qty, price = 500]) => s + qty * price, 0);
    return (await call(createSale, {
      body: { location: String(shop._id), session: String(session._id), lines: lines.map(([p, qty, price]) => ({ product: String(p._id), qty, ...(price ? { unitPrice: price } : {}) })), payments: [{ method, amount: total }] },
    })).payload.data;
  };
  const byCode = async (code) => {
    const acc = await ChartOfAccount.findOne({ business, code }).lean();
    if (!acc) return 0;
    const [row] = await FinancialLedgerEntry.aggregate([
      { $match: { business: new mongoose.Types.ObjectId(String(business)), accountId: acc._id, status: { $nin: ["void", "draft"] } } },
      { $group: { _id: null, dr: { $sum: { $cond: [{ $eq: ["$direction", "debit"] }, "$amount", 0] } }, cr: { $sum: { $cond: [{ $eq: ["$direction", "credit"] }, "$amount", 0] } } } },
    ]);
    return r2((row?.dr ?? 0) - (row?.cr ?? 0));
  };
  // shelf + road, at the product's average cost — and the valuation report says the same
  const stockWorth = async () => {
    let worth = 0;
    for (const l of await InvStockLevel.find({ business }).lean()) worth += l.qty * (await InvProduct.findById(l.product).lean()).costPrice;
    for (const t of await InvStockTransfer.find({ business, status: { $in: ["in_transit", "partially_received"] } }).lean()) {
      for (const l of t.lines) worth += (l.qtyDispatched - l.qtyReceived) * (await InvProduct.findById(l.product).lean()).costPrice;
    }
    return r2(worth);
  };
  const assertBooksMatchStock = async () => {
    const books = await byCode("1300");
    expect(Math.abs(books - (await stockWorth()))).toBeLessThan(0.02);
    const report = (await call(stockValuation, { query: {} })).payload;
    expect(Math.abs(report.booksValue - books)).toBeLessThan(0.001);
    expect(Math.abs(report.booksDifference)).toBeLessThan(0.02);
  };
  return { business, call, shop, store, supplier, product, receive, sell, byCode, stockWorth, assertBooksMatchStock };
};

describe("Inventory account = stock value", () => {
  it("cancelling a delivery after some was sold: the leftover value goes to cost of sales, not left in Inventory", async () => {
    const t = await setup();
    const p = await t.product();
    const first = await t.receive(p, 10, 100);
    await t.receive(p, 10, 200); // average 150
    await t.sell([[p, 10]]); // 10 out at 150
    const cogsBefore = await t.byCode("5000");
    // take the first delivery (10 @ 100) back out: no units left, but the books still held 500
    await t.call(cancelReceipt, { params: { id: String(first._id), receiptId: String(first.receipts[0]._id) }, body: {} });
    expect(await t.byCode("1300")).toBe(0);
    expect(r2((await t.byCode("5000")) - cogsBefore)).toBe(500);
    await t.assertBooksMatchStock();
  });

  it("cancelling part of the stock: what's left keeps its true cost and the books follow", async () => {
    const t = await setup();
    const p = await t.product();
    await t.receive(p, 10, 100);
    const second = await t.receive(p, 10, 300); // average 200
    await t.sell([[p, 5]]); // 15 left @ 200 = 3000
    await t.call(cancelReceipt, { params: { id: String(second._id), receiptId: String(second.receipts[0]._id) }, body: {} });
    // 5 left; books 3000 − 3000 = 0 before the fix, the 5 units would sit at a cost of 0
    await t.assertBooksMatchStock();
  });

  it("a delivery that lands while stock is on the road blends with it too", async () => {
    const t = await setup();
    const p = await t.product();
    await t.receive(p, 10, 100, t.store);
    const tr = (await t.call(createTransfer, { body: { fromLocation: String(t.store._id), toLocation: String(t.shop._id), lines: [{ product: String(p._id), qtyDispatched: 6 }] } })).payload.data;
    await t.call(dispatchTransfer, { params: { id: String(tr._id) } });
    await t.receive(p, 4, 200, t.store); // 14 company-wide @ (1000 + 800) / 14
    expect((await InvProduct.findById(p._id).lean()).costPrice).toBeCloseTo(1800 / 14, 3);
    await t.assertBooksMatchStock();
    const sent = await InvStockTransfer.findById(tr._id).lean();
    await t.call(receiveTransfer, { params: { id: String(tr._id) }, body: { lines: [{ lineId: String(sent.lines[0]._id), qtyReceived: 6 }] } });
    await t.assertBooksMatchStock();
  });

  it("a service keeps no stock: no cost of sales out of Inventory, never on an order, never moved", async () => {
    const t = await setup();
    const stock = await t.product();
    const service = await t.product({ trackStock: false, costPrice: 80, sellingPrice: 300, name: `Fitting ${seq}` });
    await t.receive(stock, 5, 100);
    const sale = await t.sell([[stock, 1], [service, 2, 300]]);
    expect(sale.lines.find((l) => String(l.product) === String(service._id)).costPrice).toBe(0);
    expect(await t.byCode("5000")).toBe(100);
    await t.assertBooksMatchStock();

    await expect(t.call(createPurchaseOrder, {
      body: { supplier: String(t.supplier._id), location: String(t.shop._id), lines: [{ product: String(service._id), qtyOrdered: 1, unitCost: 50 }] },
    })).rejects.toMatchObject({ status: 400 });
    await expect(postStockEntries([{ business: t.business, location: String(t.shop._id), product: String(service._id), type: "adjustment", qty: 3, unitCost: 10 }]))
      .rejects.toMatchObject({ status: 400 });
  });

  it("an order must name this company's supplier, location and products", async () => {
    const t = await setup();
    const p = await t.product();
    const other = await setup();
    await expect(t.call(createPurchaseOrder, {
      body: { supplier: String(other.supplier._id), location: String(t.shop._id), lines: [{ product: String(p._id), qtyOrdered: 1, unitCost: 5 }] },
    })).rejects.toMatchObject({ status: 404 });
    await expect(t.call(createPurchaseOrder, {
      body: { supplier: String(t.supplier._id), location: String(other.shop._id), lines: [{ product: String(p._id), qtyOrdered: 1, unitCost: 5 }] },
    })).rejects.toMatchObject({ status: 404 });
  });

  it("a return's cost back on the shelf matches the stock records to the cent", async () => {
    const t = await setup();
    const a = await t.product();
    const b = await t.product();
    await t.receive(a, 3, 33.335);
    await t.receive(b, 3, 10.005);
    const sale = await t.sell([[a, 3], [b, 3]]);
    const ret = (await t.call(createReturn, {
      body: { sale: String(sale._id), reason: "Changed mind", lines: sale.lines.map((l) => ({ saleLine: String(l._id), qty: 1 })), refunds: [{ method: "cash", amount: 1000 }], session: String(sale.session) },
    })).payload.data;
    expect(ret.totalCost).toBe(r2(r2(sale.lines[0].costPrice) + r2(sale.lines[1].costPrice)));
    await t.assertBooksMatchStock();
  });

  it("an inventory journal that doesn't balance is refused and nothing is saved", async () => {
    const t = await setup();
    const acc = await ChartOfAccount.findOne({ business: t.business, code: { $exists: true }, isPosting: { $ne: false } }).lean();
    const g = new mongoose.Types.ObjectId();
    const base = { business: t.business, sourceTransactionType: "pos_stock_adjustment", sourceTransactionId: "x", transactionDate: new Date(), statementPeriodStart: new Date(), statementPeriodEnd: new Date(), journalGroupId: g, category: "POS_STOCK_ADJUSTMENT", allowUnscoped: true };
    await expect(postInvJournal([
      { ...base, accountId: acc._id, direction: "debit", amount: 100 },
      { ...base, accountId: acc._id, direction: "credit", amount: 99.99 },
    ])).rejects.toThrow(/does not balance/);
    await expect(postInvJournal([{ ...base, accountId: null, direction: "debit", amount: 1 }])).rejects.toThrow(/no account/);
    expect(await FinancialLedgerEntry.countDocuments({ business: t.business, journalGroupId: g })).toBe(0);
  });
});
