// The Inventory / POS engine: running stock, weighted average cost, all-or-nothing sales and their books.
// Each test is one rule a shop owner relies on. Runs against the in-memory replica set (test/setup.js).
import { describe, it, expect } from "vitest";
import mongoose from "mongoose";
import { callController } from "../../test/callController.js";
import { createTestCompany, createTestUser, createTestChartOfAccounts } from "../../test/factories.js";
import ChartOfAccount from "../../models/ChartOfAccount.js";
import FinancialLedgerEntry from "../../models/FinancialLedgerEntry.js";
import InvLocation from "./models/InvLocation.js";
import InvProduct from "./models/InvProduct.js";
import InvSupplier from "./models/InvSupplier.js";
import InvStockEntry from "./models/InvStockEntry.js";
import InvStockLevel from "./models/InvStockLevel.js";
import InvTill from "./models/InvTill.js";
import InvPOSSettings from "./models/InvPOSSettings.js";
import POSSession from "./models/POSSession.js";
import POSSale from "./models/POSSale.js";
import { createSale, voidSale } from "./controllers/posSalesController.js";
import { openSession, closeSession } from "./controllers/posSessionController.js";
import { createManualEntry, stockValuation, getLowStock } from "./controllers/stockMovementsController.js";
import { createPurchaseOrder, receiveGoods, cancelReceipt, listPurchaseOrders } from "./controllers/purchaseOrdersController.js";
import { cashOut } from "./controllers/tillMovementsController.js";
import { createSupplierPayment, voidSupplierPayment } from "./controllers/supplierPaymentsController.js";
import { updateProduct } from "./controllers/productsController.js";
import { postStockEntry, getStockBalance } from "./services/stockLedger.js";
import { priceLine } from "./services/posPricing.js";

let seq = 0;

const setup = async ({ settings = null } = {}) => {
  const company = await createTestCompany({ modules: { inventory: true } });
  await createTestChartOfAccounts(company._id);
  const user = await createTestUser({ company });
  const business = company._id;
  const call = (fn, opts = {}) => callController(fn, { user, headers: {}, ...opts });

  const shop = await InvLocation.create({ business, name: "Shop", code: `SHOP-${++seq}`, type: "retail" });
  const till = await InvTill.create({ business, location: shop._id, name: `Till ${seq}` });
  if (settings) await InvPOSSettings.create({ business, ...settings });
  const product = (over = {}) =>
    InvProduct.create({ business, name: `Item ${++seq}`, sku: `SKU-${seq}`, sellingPrice: 100, costPrice: 0, vatRate: 0, ...over });
  const opening = (p, qty, unitCost) =>
    call(createManualEntry, { body: { location: String(shop._id), product: String(p._id), type: "opening", qty, unitCost } });
  const open = async () => (await call(openSession, { body: { till: String(till._id), openingFloat: 1000 } })).payload.data;
  const sell = (session, lines, payments, extra = {}) =>
    call(createSale, { body: { location: String(shop._id), session: String(session._id), lines, payments, ...extra } });
  const account = (code) => ChartOfAccount.findOne({ business, code }).lean();
  const balanceOf = async (code) => {
    const acc = await account(code);
    if (!acc) return 0;
    const [row] = await FinancialLedgerEntry.aggregate([
      { $match: { business: new mongoose.Types.ObjectId(String(business)), accountId: acc._id } },
      { $group: { _id: null, dr: { $sum: "$debit" }, cr: { $sum: "$credit" } } },
    ]);
    return Math.round(((row?.dr ?? 0) - (row?.cr ?? 0)) * 100) / 100;
  };
  // Every journal the module writes must balance: total debits == total credits for the company.
  const booksBalance = async () => {
    const [row] = await FinancialLedgerEntry.aggregate([
      { $match: { business: new mongoose.Types.ObjectId(String(business)) } },
      { $group: { _id: null, dr: { $sum: "$debit" }, cr: { $sum: "$credit" } } },
    ]);
    return Math.round(((row?.dr ?? 0) - (row?.cr ?? 0)) * 100) / 100;
  };
  return { company, user, business, call, shop, till, product, opening, open, sell, account, balanceOf, booksBalance };
};

describe("weighted average cost", () => {
  it("blends a delivery into the average and costs sales at it", async () => {
    const t = await setup();
    const p = await t.product();
    await t.opening(p, 100, 50);
    expect((await InvProduct.findById(p._id).lean()).costPrice).toBe(50);

    const supplier = await InvSupplier.create({ business: t.business, name: `Supplier ${seq}` });
    const po = (await t.call(createPurchaseOrder, {
      body: { supplier: String(supplier._id), location: String(t.shop._id), lines: [{ product: String(p._id), qtyOrdered: 10, unitCost: 80 }] },
    })).payload.data;
    await t.call(receiveGoods, { params: { id: String(po._id) }, body: { lines: [{ lineId: String(po.lines[0]._id), qtyReceived: 10 }] } });

    // (100 × 50 + 10 × 80) / 110 = 52.7273 — the old code set the cost to the last price paid (80).
    const avg = (await InvProduct.findById(p._id).lean()).costPrice;
    expect(avg).toBeCloseTo(52.7273, 4);

    const session = await t.open();
    const sale = (await t.sell(session, [{ product: String(p._id), qty: 5 }], [{ method: "cash", amount: 500 }])).payload.data;
    expect(sale.lines[0].costPrice).toBeCloseTo(52.7273, 4);
    expect(await t.balanceOf("5000")).toBeCloseTo(round(5 * 52.7273), 2);

    // Inventory account == stock valuation: 105 left at the average.
    const val = (await t.call(stockValuation)).payload;
    expect(val.grandTotal).toBeCloseTo(round(105 * 52.7273), 1);
    expect(await t.balanceOf("1300")).toBeCloseTo(val.grandTotal, 0);
    expect(await t.booksBalance()).toBe(0);
  });

  it("books opening stock to Opening Balance Equity, not to profit", async () => {
    const t = await setup();
    const p = await t.product();
    await t.opening(p, 10, 40);
    expect(await t.balanceOf("1300")).toBe(400);
    expect(await t.balanceOf("3050")).toBe(-400);
    expect(await t.balanceOf("5010")).toBe(0);
  });

  it("books a manual cost change on stock in hand as a revaluation", async () => {
    const t = await setup();
    const p = await t.product();
    await t.opening(p, 10, 40);
    await t.call(updateProduct, { params: { id: String(p._id) }, body: { costPrice: 45 } });
    expect(await t.balanceOf("1300")).toBe(450);
    expect(await t.balanceOf("5010")).toBe(-50);
    expect(await t.booksBalance()).toBe(0);
  });
});

describe("running stock", () => {
  it("never lets two tills sell the last unit", async () => {
    const t = await setup();
    const p = await t.product();
    await t.opening(p, 1, 10);
    const session = await t.open();
    const results = await Promise.allSettled([
      t.sell(session, [{ product: String(p._id), qty: 1 }], [{ method: "cash", amount: 100 }]),
      t.sell(session, [{ product: String(p._id), qty: 1 }], [{ method: "cash", amount: 100 }]),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(String(results.find((r) => r.status === "rejected").reason?.message)).toMatch(/Not enough stock/);
    expect(await getStockBalance(t.business, String(t.shop._id), String(p._id))).toBe(0);
    expect(await POSSale.countDocuments({ business: t.business })).toBe(1);
  });

  it("refuses a write-off bigger than what is on hand, and a write-off always takes stock out", async () => {
    const t = await setup();
    const p = await t.product();
    await t.opening(p, 10, 10);
    await expect(t.call(createManualEntry, { body: { location: String(t.shop._id), product: String(p._id), type: "writeoff", qty: 50 } }))
      .rejects.toThrow(/Not enough stock/);
    await t.call(createManualEntry, { body: { location: String(t.shop._id), product: String(p._id), type: "writeoff", qty: 3 } });
    expect(await getStockBalance(t.business, String(t.shop._id), String(p._id))).toBe(7);
  });

  it("builds the running figure from history the first time an item is touched", async () => {
    const t = await setup();
    const p = await t.product();
    // History written before running figures existed.
    await InvStockEntry.create([
      { business: t.business, location: t.shop._id, product: p._id, type: "opening", qty: 12, unitCost: 5, totalCost: 60 },
      { business: t.business, location: t.shop._id, product: p._id, type: "sale", qty: -2, unitCost: 5, totalCost: 10 },
    ]);
    await postStockEntry({ business: t.business, location: String(t.shop._id), product: String(p._id), type: "adjustment", qty: -1 });
    const level = await InvStockLevel.findOne({ business: t.business, product: p._id }).lean();
    expect(level.qty).toBe(9);
  });

  it("lists items that are low, including ones that never had stock", async () => {
    const t = await setup();
    const never = await t.product({ reorderLevel: 5 });
    const plenty = await t.product({ reorderLevel: 5 });
    await t.opening(plenty, 50, 1);
    const ids = (await t.call(getLowStock)).payload.data.map((i) => String(i.product._id));
    expect(ids).toContain(String(never._id));
    expect(ids).not.toContain(String(plenty._id));
  });
});

describe("POS sale rules", () => {
  it("prices VAT-inclusive shelves correctly", async () => {
    expect(priceLine({ unitPrice: 116, qty: 1, vatRate: 16 }, { pricesIncludeVat: true })).toEqual({ netAmount: 100, vatAmount: 16, lineTotal: 116 });
    expect(priceLine({ unitPrice: 100, qty: 1, vatRate: 16 }, { pricesIncludeVat: false })).toEqual({ netAmount: 100, vatAmount: 16, lineTotal: 116 });

    const t = await setup({ settings: { pricesIncludeVat: true } });
    const p = await t.product({ sellingPrice: 116, vatRate: 16, trackStock: false });
    const session = await t.open();
    const sale = (await t.sell(session, [{ product: String(p._id), qty: 1 }], [{ method: "cash", amount: 116 }])).payload.data;
    expect(sale.grandTotal).toBe(116);
    expect(sale.totalVat).toBe(16);
    expect(await t.balanceOf("4000")).toBe(-100);
    expect(await t.balanceOf("2190")).toBe(-16);
  });

  it("books takings to the right cashbooks and keeps change out of the cash figure", async () => {
    const t = await setup();
    const p = await t.product({ trackStock: false });
    const session = await t.open();
    const sale = (await t.sell(session, [{ product: String(p._id), qty: 3 }], [
      { method: "mpesa", amount: 100, ref: `QX${seq}ABC` },
      { method: "cash", amount: 500 },
    ])).payload.data;
    expect(sale.change).toBe(300);
    expect(sale.payments.find((x) => x.method === "cash").amount).toBe(200);
    expect(await t.balanceOf("1100")).toBe(200); // Cash on Hand
    expect(await t.balanceOf("1130")).toBe(100); // M-Pesa
    expect(await t.balanceOf("1310")).toBe(0);
    expect(await t.booksBalance()).toBe(0);
  });

  it("refuses M-Pesa/card above the total, a discount bigger than the price, and a credit sale with no customer", async () => {
    const t = await setup();
    const p = await t.product({ trackStock: false });
    const session = await t.open();
    const line = [{ product: String(p._id), qty: 1 }];
    await expect(t.sell(session, line, [{ method: "card", amount: 150 }])).rejects.toThrow(/Only cash can be more/);
    await expect(t.sell(session, [{ ...line[0], discount: 150 }], [{ method: "cash", amount: 100 }])).rejects.toThrow(/more than its price/);
    await expect(t.sell(session, line, [{ method: "credit", amount: 100 }])).rejects.toThrow(/customer's name/);
    const credit = (await t.sell(session, line, [{ method: "credit", amount: 100 }], { customerName: "Wanjiru", customerPhone: "0712345678" })).payload.data;
    expect(credit.grandTotal).toBe(100);
    expect(await t.balanceOf("1280")).toBe(100); // POS Trade Debtors — not money in the till
  });

  it("needs a manager to change a price or give more than the discount limit", async () => {
    const t = await setup({ settings: { maxDiscountPercent: 10 } });
    // req.user carries the permissions, the way the session token does.
    const cashier = {
      ...(await createTestUser({ company: t.company, adminAccess: false })),
      permissions: { "pos-terminal": { view: true, sell: true, override: false } },
    };
    const p = await t.product({ trackStock: false });
    const session = await t.open();
    const asCashier = (lines) => callController(createSale, {
      user: cashier, headers: {},
      body: { location: String(t.shop._id), session: String(session._id), lines, payments: [{ method: "cash", amount: 100 }] },
    });
    await expect(asCashier([{ product: String(p._id), qty: 1, unitPrice: 60 }])).rejects.toThrow(/needs a manager/);
    await expect(asCashier([{ product: String(p._id), qty: 1, discount: 20 }])).rejects.toThrow(/needs a manager/);
    // Within the limit is fine; the admin may override.
    expect((await asCashier([{ product: String(p._id), qty: 1, discount: 10 }])).statusCode).toBe(201);
    const byAdmin = (await t.sell(session, [{ product: String(p._id), qty: 1, unitPrice: 60 }], [{ method: "cash", amount: 60 }])).payload.data;
    expect(byAdmin.lines[0].priceOverridden).toBe(true);
  });

  it("a fixed-amount discount limit: up to KES 15 off an item, more needs a manager", async () => {
    const t = await setup({ settings: { maxDiscountType: "amount", maxDiscountAmount: 15, maxDiscountPercent: 100 } });
    const cashier = {
      ...(await createTestUser({ company: t.company, adminAccess: false })),
      permissions: { "pos-terminal": { view: true, sell: true, override: false } },
    };
    const p = await t.product({ trackStock: false });
    const session = await t.open();
    const asCashier = (lines) => callController(createSale, {
      user: cashier, headers: {},
      body: { location: String(t.shop._id), session: String(session._id), lines, payments: [{ method: "cash", amount: 100 }] },
    });
    await expect(asCashier([{ product: String(p._id), qty: 1, discount: 16 }])).rejects.toThrow(/discount above KES 15 off an item/);
    expect((await asCashier([{ product: String(p._id), qty: 1, discount: 15 }])).statusCode).toBe(201);
  });

  it("voids once, puts the stock back once, and reverses the books", async () => {
    const t = await setup();
    const p = await t.product();
    await t.opening(p, 5, 20);
    const session = await t.open();
    const sale = (await t.sell(session, [{ product: String(p._id), qty: 2 }], [{ method: "cash", amount: 200 }])).payload.data;
    const results = await Promise.allSettled([
      t.call(voidSale, { params: { id: String(sale._id) }, body: { voidReason: "wrong item" } }),
      t.call(voidSale, { params: { id: String(sale._id) }, body: { voidReason: "wrong item" } }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await getStockBalance(t.business, String(t.shop._id), String(p._id))).toBe(5);
    expect(await t.balanceOf("4000")).toBe(0);
    expect(await t.balanceOf("1100")).toBe(0);
    expect(await t.balanceOf("1300")).toBe(100);
    expect(await t.booksBalance()).toBe(0);
  });
});

describe("till close", () => {
  it("books a cash shortage and frees the till", async () => {
    const t = await setup();
    const p = await t.product({ trackStock: false });
    const session = await t.open();
    await t.sell(session, [{ product: String(p._id), qty: 2 }], [{ method: "cash", amount: 200 }]);
    // Float 1,000 + cash sales 200 = 1,200 expected; 1,150 counted.
    const closed = (await t.call(closeSession, { params: { id: String(session._id) }, body: { closingFloat: 1150 } })).payload.data;
    expect(closed.expectedCash).toBe(1200);
    expect(closed.cashVariance).toBe(-50);
    expect(await t.balanceOf("5020")).toBe(50);
    expect(await t.balanceOf("1100")).toBe(150);
    await expect(t.call(closeSession, { params: { id: String(session._id) }, body: { closingFloat: 1150 } })).rejects.toThrow(/already closed/);
    expect((await InvTill.findById(t.till._id).lean()).openSession).toBeNull();
    await expect(t.sell(session, [{ product: String(p._id), qty: 1 }], [{ method: "cash", amount: 100 }])).rejects.toThrow(/not open|closed/);
  });

  it("can't open two sessions on one till at once", async () => {
    const t = await setup();
    const results = await Promise.allSettled([t.open(), t.open()]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await POSSession.countDocuments({ business: t.business, status: "open" })).toBe(1);
  });
});

describe("deliveries and supplier payments", () => {
  it("won't un-receive goods that have already been sold", async () => {
    const t = await setup();
    const p = await t.product();
    const supplier = await InvSupplier.create({ business: t.business, name: `Supplier ${seq}` });
    const po = (await t.call(createPurchaseOrder, {
      body: { supplier: String(supplier._id), location: String(t.shop._id), lines: [{ product: String(p._id), qtyOrdered: 4, unitCost: 25 }] },
    })).payload.data;
    const received = (await t.call(receiveGoods, { params: { id: String(po._id) }, body: { lines: [{ lineId: String(po.lines[0]._id), qtyReceived: 4 }] } })).payload.data;
    const session = await t.open();
    await t.sell(session, [{ product: String(p._id), qty: 3 }], [{ method: "cash", amount: 300 }]);
    await expect(t.call(cancelReceipt, { params: { id: String(po._id), receiptId: String(received.receipts[0]._id) }, body: {} }))
      .rejects.toThrow(/Not enough stock/);
    expect(await getStockBalance(t.business, String(t.shop._id), String(p._id))).toBe(1);
  });

  it("posts supplier payments to the books, and reverses them on void", async () => {
    const t = await setup();
    const supplier = await InvSupplier.create({ business: t.business, name: `Supplier ${seq}` });
    const bank = await t.account("1110");
    const pay = (await t.call(createSupplierPayment, {
      body: { supplier: String(supplier._id), amount: 750, cashbookAccountId: String(bank._id), paymentDate: new Date().toISOString() },
    })).payload.data;
    expect(await t.balanceOf("1110")).toBe(-750);
    await t.call(voidSupplierPayment, { params: { id: String(pay._id) } });
    expect(await t.balanceOf("1110")).toBe(0);
    expect(await t.booksBalance()).toBe(0);
  });
});

describe("till cash and supplier balances", () => {
  it("lets a cashier take out cash taken from sales, not just the float", async () => {
    const t = await setup();
    const p = await t.product({ trackStock: false });
    const session = await t.open();
    await t.sell(session, [{ product: String(p._id), qty: 5 }], [{ method: "cash", amount: 500 }]);
    // float 1,000 + cash sales 500 = 1,500 in the drawer
    expect((await t.call(cashOut, { params: { id: String(session._id) }, body: { amount: 1400 } })).statusCode).toBe(201);
    await expect(t.call(cashOut, { params: { id: String(session._id) }, body: { amount: 101 } })).rejects.toThrow(/Insufficient cash/);
  });

  it("takes supplier payments off what the PO list says is owed", async () => {
    const t = await setup();
    const p = await t.product();
    const supplier = await InvSupplier.create({ business: t.business, name: `Supplier ${seq}` });
    const po = (await t.call(createPurchaseOrder, {
      body: { supplier: String(supplier._id), location: String(t.shop._id), lines: [{ product: String(p._id), qtyOrdered: 10, unitCost: 100 }] },
    })).payload.data;
    await t.call(receiveGoods, { params: { id: String(po._id) }, body: { lines: [{ lineId: String(po.lines[0]._id), qtyReceived: 10 }] } });
    const bank = await t.account("1110");
    await t.call(createSupplierPayment, {
      body: { supplier: String(supplier._id), purchaseOrder: String(po._id), amount: 400, cashbookAccountId: String(bank._id), paymentDate: new Date().toISOString() },
    });
    const list = (await t.call(listPurchaseOrders, { query: {} })).payload;
    expect(list.data[0].paidAmount).toBe(400);
    expect(list.summary.owed).toBe(600);
  });
});

function round(n) { return Math.round(n * 100) / 100; }
