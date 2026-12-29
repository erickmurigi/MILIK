// The till at close and after a sale: blind close, note-and-coin count, SMS receipts.
import { describe, it, expect, vi } from "vitest";
import { callController } from "../../test/callController.js";
import { createTestCompany, createTestUser, createTestChartOfAccounts } from "../../test/factories.js";
import InvLocation from "./models/InvLocation.js";
import InvProduct from "./models/InvProduct.js";
import InvTill from "./models/InvTill.js";
import InvPOSSettings from "./models/InvPOSSettings.js";
import POSSale from "./models/POSSale.js";
import { createSale } from "./controllers/posSalesController.js";
import { openSession, closeSession } from "./controllers/posSessionController.js";
import { getXRead, cashOut, cashIn } from "./controllers/tillMovementsController.js";
import mongoose from "mongoose";
import ChartOfAccount from "../../models/ChartOfAccount.js";
import FinancialLedgerEntry from "../../models/FinancialLedgerEntry.js";
import { smsReceipt, receiptSmsText } from "./controllers/posReceiptSmsController.js";
import { listTills } from "./controllers/tillsController.js";
import InvStaffBranch from "./models/InvStaffBranch.js";

const sent = [];
vi.mock("../../services/communicationService.js", async (importOriginal) => ({
  ...(await importOriginal()),
  sendAdHocSms: vi.fn(async (args) => { sent.push(args); return { messageId: "m-1" }; }),
}));

let seq = 0;
const setup = async () => {
  const company = await createTestCompany({ modules: { inventory: true } });
  await createTestChartOfAccounts(company._id);
  const user = await createTestUser({ company });
  const business = company._id;
  const call = (fn, opts = {}) => callController(fn, { user, headers: {}, ...opts });
  const shop = await InvLocation.create({ business, name: "Shop", code: `TSHOP-${++seq}`, type: "retail" });
  const till = await InvTill.create({ business, location: shop._id, name: `TTill ${seq}` });
  const product = await InvProduct.create({ business, name: `TItem ${++seq}`, sku: `TSKU-${seq}`, sellingPrice: 100, costPrice: 0, vatRate: 0, trackStock: false });
  const session = (await call(openSession, { body: { till: String(till._id), openingFloat: 1000 } })).payload.data;
  const sell = async (qty, extra = {}) => (await call(createSale, {
    body: { location: String(shop._id), session: String(session._id), lines: [{ product: String(product._id), qty }], payments: [{ method: "cash", amount: qty * 100 }], ...extra },
  })).payload.data;
  const cashier = {
    ...(await createTestUser({ company, adminAccess: false })),
    permissions: { "pos-terminal": { view: true, sell: true }, "pos-sessions": { view: true, open: true, close: true } },
  };
  return { business, call, session, sell, cashier, shop, till, product };
};

describe("blind close", () => {
  it("hides takings and the expected cash from a cashier while the shift is open", async () => {
    const t = await setup();
    await t.sell(3);
    const asCashier = (await callController(getXRead, { user: t.cashier, headers: {}, params: { id: String(t.session._id) } })).payload.data.summary;
    expect(asCashier.blind).toBe(true);
    expect(asCashier.salesCount).toBe(1);
    for (const k of ["expectedCash", "cashSales", "totalSales", "netSales"]) expect(asCashier[k]).toBeUndefined();

    // the manager / owner sees it all
    const asOwner = (await t.call(getXRead, { params: { id: String(t.session._id) } })).payload.data.summary;
    expect(asOwner.blind).toBeUndefined();
    expect(asOwner.expectedCash).toBe(1300);

    // a cash-out that's too big doesn't tell the cashier what's in the drawer
    await expect(callController(cashOut, { user: t.cashier, headers: {}, params: { id: String(t.session._id) }, body: { amount: 5000 } }))
      .rejects.toThrow(/^Insufficient cash in the till for that amount$/);
  });

  it("shows everything when blind close is switched off", async () => {
    const t = await setup();
    await InvPOSSettings.create({ business: t.business, blindClose: false });
    const s = (await callController(getXRead, { user: t.cashier, headers: {}, params: { id: String(t.session._id) } })).payload.data.summary;
    expect(s.blind).toBeUndefined();
    expect(s.expectedCash).toBe(1000);
  });
});

describe("note-and-coin count", () => {
  it("closes on the counted notes and coins and books the difference", async () => {
    const t = await setup();
    await t.sell(2); // drawer should hold 1,200
    const closed = (await t.call(closeSession, {
      params: { id: String(t.session._id) },
      body: { cashCount: [{ denom: 1000, qty: 1 }, { denom: 100, qty: 1 }, { denom: 50, qty: 1 }, { denom: 20, qty: 2 }, { denom: 5, qty: 0 }] },
    })).payload.data;
    expect(closed.closingFloat).toBe(1190);
    expect(closed.cashVariance).toBe(-10);
    expect(closed.cashCount).toEqual([{ denom: 1000, qty: 1 }, { denom: 100, qty: 1 }, { denom: 50, qty: 1 }, { denom: 20, qty: 2 }]);
  });

  it("refuses part-coins and a note counted twice", async () => {
    const t = await setup();
    const close = (cashCount) => t.call(closeSession, { params: { id: String(t.session._id) }, body: { cashCount } });
    await expect(close([{ denom: 100, qty: 1.5 }])).rejects.toThrow(/whole number/);
    await expect(close([{ denom: 100, qty: 1 }, { denom: 100, qty: 2 }])).rejects.toThrow(/counted twice/);
  });
});

describe("SMS receipts", () => {
  it("texts the receipt, tags the sale and keeps the number", async () => {
    const t = await setup();
    const sale = await t.sell(2, { customerName: "Jane" });
    const r = await t.call(smsReceipt, { params: { id: String(sale._id) }, body: { phone: "0712 345 678" } });
    expect(r.payload.data.phone).toBe("0712345678");
    const msg = sent.at(-1);
    expect(msg.phone).toBe("0712345678");
    expect(msg.contextType).toBe("pos_sale");
    expect(msg.body).toContain(sale.receiptNumber);
    expect(msg.body).toContain("KES 200.00");
    const after = await POSSale.findById(sale._id).lean();
    expect(after.smsSentAt).toBeTruthy();
    expect(after.customerPhone).toBe("0712345678");
  });

  it("asks for a valid phone", async () => {
    const t = await setup();
    const sale = await t.sell(1);
    await expect(t.call(smsReceipt, { params: { id: String(sale._id) }, body: { phone: "12" } })).rejects.toThrow();
  });

  it("fits a short receipt in one SMS", () => {
    const text = receiptSmsText({ receiptNumber: "RCP-000123", createdAt: new Date(), grandTotal: 1340, change: 160, payments: [{ method: "cash", amount: 1500 }], lines: [{ qty: 3 }] }, "Mama Mboga Shop");
    expect(text.length).toBeLessThanOrEqual(160);
  });
});

describe("till cash in / out in the books", () => {
  const balance = async (business, accountId) => {
    const [row] = await FinancialLedgerEntry.aggregate([
      { $match: { business: new mongoose.Types.ObjectId(String(business)), accountId: new mongoose.Types.ObjectId(String(accountId)) } },
      { $group: { _id: null, dr: { $sum: "$debit" }, cr: { $sum: "$credit" } } },
    ]);
    return Math.round(((row?.dr ?? 0) - (row?.cr ?? 0)) * 100) / 100 + 0;
  };
  const all = async (business) => {
    const [row] = await FinancialLedgerEntry.aggregate([
      { $match: { business: new mongoose.Types.ObjectId(String(business)) } },
      { $group: { _id: null, dr: { $sum: "$debit" }, cr: { $sum: "$credit" } } },
    ]);
    return Math.round(((row?.dr ?? 0) - (row?.cr ?? 0)) * 100) / 100 + 0;
  };

  it("banking takings moves the money from till cash to the bank; a small bill goes to expenses", async () => {
    const t = await setup();
    const bank = await ChartOfAccount.create({ business: t.business, code: "1155", name: "Test Bank", type: "asset" });
    const fuel = await ChartOfAccount.create({ business: t.business, code: "6155", name: "Test Fuel", type: "expense" });
    const cashAcc = await ChartOfAccount.findOne({ business: t.business, code: "1100" }).lean();
    await t.sell(5); // drawer 1,500
    const before = await balance(t.business, cashAcc._id);

    const out = (body) => t.call(cashOut, { params: { id: String(t.session._id) }, body });
    expect((await out({ amount: 400, account: String(bank._id), reason: "Banked" })).statusCode).toBe(201);
    expect((await out({ amount: 50, account: String(fuel._id), reason: "Fuel" })).statusCode).toBe(201);
    expect(await balance(t.business, bank._id)).toBe(400);
    expect(await balance(t.business, fuel._id)).toBe(50);
    expect(await balance(t.business, cashAcc._id)).toBe(before - 450);

    // moved to the office safe (same cash account): no entry
    expect((await out({ amount: 100, reason: "To safe" })).statusCode).toBe(201);
    expect(await balance(t.business, cashAcc._id)).toBe(before - 450);
    expect(await all(t.business)).toBe(0);
  });

  it("cash in from the owner; control and wrong-type accounts are refused", async () => {
    const t = await setup();
    const owner = await ChartOfAccount.create({ business: t.business, code: "3155", name: "Test Owner", type: "equity" });
    const control = await ChartOfAccount.create({ business: t.business, code: "1255", name: "Test Debtors", type: "asset", isControl: true });
    const sales = await ChartOfAccount.create({ business: t.business, code: "4155", name: "Test Sales", type: "income" });
    const cashAcc = await ChartOfAccount.findOne({ business: t.business, code: "1100" }).lean();
    const before = await balance(t.business, cashAcc._id);

    await t.call(cashIn, { params: { id: String(t.session._id) }, body: { amount: 300, account: String(owner._id) } });
    expect(await balance(t.business, owner._id)).toBe(-300);
    expect(await balance(t.business, cashAcc._id)).toBe(before + 300);

    await expect(t.call(cashIn, { params: { id: String(t.session._id) }, body: { amount: 10, account: String(control._id) } })).rejects.toThrow(/only/);
    await expect(t.call(cashOut, { params: { id: String(t.session._id) }, body: { amount: 10, account: String(sales._id) } })).rejects.toThrow(/only/);
    expect(await all(t.business)).toBe(0);
  });
});

describe("branches", () => {
  it("a cashier works only at their branches; nothing ticked = every branch", async () => {
    const t = await setup();
    const other = await InvLocation.create({ business: t.business, name: "Branch B", code: `BR-${++seq}`, type: "retail" });
    const otherTill = await InvTill.create({ business: t.business, location: other._id, name: `B Till ${seq}` });
    const asCashier = (fn, opts) => callController(fn, { user: t.cashier, headers: {}, ...opts });
    const tillIds = async () => (await asCashier(listTills, { query: { active: "true", mine: "1" } })).payload.data.map((x) => String(x._id));

    // nothing ticked: both branches
    expect(await tillIds()).toEqual(expect.arrayContaining([String(t.till._id), String(otherTill._id)]));

    // Shop only
    await InvStaffBranch.create({ business: t.business, user: t.cashier._id, locations: [t.shop._id] });
    expect(await tillIds()).toEqual([String(t.till._id)]);
    await expect(asCashier(openSession, { body: { till: String(otherTill._id), openingFloat: 0 } })).rejects.toThrow(/not set up to work at Branch B/);
    // selling at their own branch still works
    const ok = await asCashier(createSale, {
      body: { location: String(t.shop._id), session: String(t.session._id), lines: [{ product: String(t.product._id), qty: 1 }], payments: [{ method: "cash", amount: 100 }] },
    });
    expect(ok.statusCode).toBe(201);

    // the owner / admin is never limited
    expect((await t.call(openSession, { body: { till: String(otherTill._id), openingFloat: 0 } })).statusCode).toBe(201);
  });
});
