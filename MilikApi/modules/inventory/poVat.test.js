// VAT on purchase orders: prices typed excl. or incl. VAT, a rate per line (0 = exempt), stock valued
// without the VAT, the VAT on 1290 to claim back, and the supplier owed the full bill. Old orders (no
// vatMode) stay exactly as before. Runs on the in-memory replica set.
import { describe, it, expect } from "vitest";
import mongoose from "mongoose";
import { callController } from "../../test/callController.js";
import { createTestCompany, createTestUser, createTestChartOfAccounts } from "../../test/factories.js";
import ChartOfAccount from "../../models/ChartOfAccount.js";
import FinancialLedgerEntry from "../../models/FinancialLedgerEntry.js";
import InvLocation from "./models/InvLocation.js";
import InvProduct from "./models/InvProduct.js";
import InvSupplier from "./models/InvSupplier.js";
import { createPurchaseOrder, updatePurchaseOrder, receiveGoods, cancelReceipt } from "./controllers/purchaseOrdersController.js";
import { resolveSupplierApAccount } from "./services/inventoryAccountingService.js";

let seq = 0;
const r2 = (n) => Math.round(n * 100) / 100 + 0;

const setup = async () => {
  const company = await createTestCompany({ modules: { inventory: true } });
  await createTestChartOfAccounts(company._id);
  const user = await createTestUser({ company });
  const business = company._id;
  const call = (fn, opts = {}) => callController(fn, { user, headers: {}, ...opts });
  const shop = await InvLocation.create({ business, name: "Shop", code: `VSHOP-${++seq}`, type: "retail" });
  const supplier = await InvSupplier.create({ business, name: `VAT Supplier ${seq}` });
  const product = (vatRate) => InvProduct.create({ business, name: `VItem ${++seq}`, sku: `VSKU-${seq}`, sellingPrice: 500, costPrice: 0, vatRate });
  const order = async (vatMode, lines) => (await call(createPurchaseOrder, {
    body: {
      supplier: String(supplier._id), location: String(shop._id), ...(vatMode ? { vatMode } : {}),
      lines: lines.map(([p, qty, unitCost, vatRate]) => ({ product: String(p._id), qtyOrdered: qty, unitCost, ...(vatRate !== undefined ? { vatRate } : {}) })),
    },
  })).payload.data;
  const receive = async (po) => (await call(receiveGoods, {
    params: { id: String(po._id) },
    body: { lines: po.lines.map((l) => ({ lineId: String(l._id), qtyReceived: l.qtyOrdered })) },
  })).payload.data;
  const balance = async (accId) => {
    const [row] = await FinancialLedgerEntry.aggregate([
      { $match: { business: new mongoose.Types.ObjectId(String(business)), accountId: new mongoose.Types.ObjectId(String(accId)), status: { $nin: ["void"] } } },
      { $group: { _id: null, dr: { $sum: { $cond: [{ $eq: ["$direction", "debit"] }, "$amount", 0] } }, cr: { $sum: { $cond: [{ $eq: ["$direction", "credit"] }, "$amount", 0] } } } },
    ]);
    return r2((row?.dr ?? 0) - (row?.cr ?? 0));
  };
  const byCode = async (code) => {
    const acc = await ChartOfAccount.findOne({ business, code }).lean();
    return acc ? balance(acc._id) : 0;
  };
  const owed = async () => r2(-(await balance((await resolveSupplierApAccount(business, String(supplier._id)))._id)));
  const cost = async (p) => (await InvProduct.findById(p._id).lean()).costPrice;
  return { call, product, order, receive, byCode, owed, cost };
};

describe("VAT on purchase orders", () => {
  it("excl. VAT: the product's rate is used, an exempt line has none; stock at net, VAT to claim, supplier owed the lot", async () => {
    const t = await setup();
    const taxed = await t.product(16);
    const exempt = await t.product(16);
    const po = await t.order("exclusive", [[taxed, 10, 100], [exempt, 5, 200, 0]]);
    expect(po.lines.map((l) => [l.vatRate, l.netCost, l.vatAmount, l.totalCost])).toEqual([[16, 1000, 160, 1160], [0, 1000, 0, 1000]]);
    expect([po.subtotal, po.vatTotal, po.totalAmount]).toEqual([2000, 160, 2160]);

    await t.receive(po);
    expect(await t.cost(taxed)).toBe(100);
    expect(await t.cost(exempt)).toBe(200);
    expect(await t.byCode("1300")).toBe(2000);
    expect(await t.byCode("1290")).toBe(160);
    expect(await t.owed()).toBe(2160);
  });

  it("incl. VAT: the VAT is taken out of the typed price; cancelling the delivery undoes it all", async () => {
    const t = await setup();
    const p = await t.product(16);
    const po = await t.order("inclusive", [[p, 10, 116]]);
    expect([po.subtotal, po.vatTotal, po.totalAmount]).toEqual([1000, 160, 1160]);
    const received = await t.receive(po);
    expect(await t.cost(p)).toBe(100);
    expect(received.receipts[0].lines[0]).toMatchObject({ unitCost: 100, vatAmount: 160 });
    expect(await t.byCode("1290")).toBe(160);
    expect(await t.owed()).toBe(1160);

    await t.call(cancelReceipt, { params: { id: String(po._id), receiptId: String(received.receipts[0]._id) }, body: { reason: "wrong delivery" } });
    expect(await t.byCode("1290")).toBe(0);
    expect(await t.byCode("1300")).toBe(0);
    expect(await t.owed()).toBe(0);
  });

  it("an order sent without vatMode (older apps) has no VAT, exactly as before; switching mode reprices it", async () => {
    const t = await setup();
    const p = await t.product(16);
    const po = await t.order(null, [[p, 10, 100]]);
    expect([po.vatMode, po.vatTotal, po.totalAmount]).toEqual(["none", 0, 1000]);
    const updated = (await t.call(updatePurchaseOrder, {
      params: { id: String(po._id) },
      body: { vatMode: "exclusive", lines: [{ product: String(p._id), qtyOrdered: 10, unitCost: 100 }] },
    })).payload.data;
    expect([updated.vatMode, updated.vatTotal, updated.totalAmount]).toEqual(["exclusive", 160, 1160]);
  });
});
