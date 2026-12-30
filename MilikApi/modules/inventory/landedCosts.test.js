// Extra costs on a delivery (landed costs): spread over the lines, added to the stock's average cost,
// the sold share to cost of sales, claimable VAT kept out, the right person credited — and the books'
// Inventory always equal to on hand × average cost. Runs on the in-memory replica set.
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
import { createSale } from "./controllers/posSalesController.js";
import { openSession } from "./controllers/posSessionController.js";
import {
  createPurchaseOrder, receiveGoods, cancelReceipt, addReceiptExtraCosts, removeReceiptExtraCost,
} from "./controllers/purchaseOrdersController.js";
import { resolveSupplierApAccount } from "./services/inventoryAccountingService.js";
import { createCostType, deleteCostType, updateCostType } from "./controllers/costTypesController.js";
import { getSupplierStatement } from "./controllers/suppliersController.js";

let seq = 0;
const r2 = (n) => Math.round(n * 100) / 100 + 0;

const setup = async () => {
  const company = await createTestCompany({ modules: { inventory: true } });
  await createTestChartOfAccounts(company._id);
  const user = await createTestUser({ company });
  const business = company._id;
  const call = (fn, opts = {}) => callController(fn, { user, headers: {}, ...opts });
  const shop = await InvLocation.create({ business, name: "Shop", code: `LSHOP-${++seq}`, type: "retail" });
  const till = await InvTill.create({ business, location: shop._id, name: `LTill ${seq}` });
  const supplier = await InvSupplier.create({ business, name: `Supplier ${seq}` });
  const transporter = await InvSupplier.create({ business, name: `Kamau Transport ${seq}` });
  const product = (over = {}) => InvProduct.create({ business, name: `LItem ${++seq}`, sku: `LSKU-${seq}`, sellingPrice: 500, costPrice: 0, vatRate: 0, ...over });
  const order = async (lines) => (await call(createPurchaseOrder, {
    body: { supplier: String(supplier._id), location: String(shop._id), lines: lines.map(([p, qty, unitCost]) => ({ product: String(p._id), qtyOrdered: qty, unitCost })) },
  })).payload.data;
  const receive = async (po, extraCosts = []) => (await call(receiveGoods, {
    params: { id: String(po._id) },
    body: { lines: po.lines.map((l) => ({ lineId: String(l._id), qtyReceived: l.qtyOrdered })), extraCosts },
  })).payload.data;
  const accountBalance = async (accId) => {
    const [row] = await FinancialLedgerEntry.aggregate([
      { $match: { business: new mongoose.Types.ObjectId(String(business)), accountId: new mongoose.Types.ObjectId(String(accId)), status: { $nin: ["void"] } } },
      { $group: { _id: null, dr: { $sum: { $cond: [{ $eq: ["$direction", "debit"] }, "$amount", 0] } }, cr: { $sum: { $cond: [{ $eq: ["$direction", "credit"] }, "$amount", 0] } } } },
    ]);
    return r2((row?.dr ?? 0) - (row?.cr ?? 0));
  };
  const byCode = async (code) => {
    const acc = await ChartOfAccount.findOne({ business, code }).lean();
    return acc ? accountBalance(acc._id) : 0;
  };
  const owed = async (s) => r2(-(await accountBalance((await resolveSupplierApAccount(business, String(s._id)))._id)));
  const cost = async (p) => (await InvProduct.findById(p._id).lean()).costPrice;
  // the books' Inventory equals what the stock is worth (on hand × average cost)
  const assertBooksMatchStock = async () => {
    const levels = await InvStockLevel.find({ business }).lean();
    let worth = 0;
    for (const l of levels) worth += l.qty * (await InvProduct.findById(l.product).lean()).costPrice;
    expect(Math.abs((await byCode("1300")) - r2(worth))).toBeLessThan(0.05);
  };
  const sell = async (p, qty) => {
    const session = (await call(openSession, { body: { till: String(till._id), openingFloat: 0 } })).payload.data;
    return call(createSale, { body: { location: String(shop._id), session: String(session._id), lines: [{ product: String(p._id), qty }], payments: [{ method: "cash", amount: qty * 500 }] } });
  };
  return { business, call, supplier, transporter, product, order, receive, byCode, owed, cost, assertBooksMatchStock, sell };
};

describe("extra costs on a delivery", () => {
  it("transport charged by a transporter goes into the stock's cost, its VAT kept out", async () => {
    const t = await setup();
    const p = await t.product();
    const po = await t.receive(await t.order([[p, 10, 100]]), [
      { description: "Transport", amount: 200, vatAmount: 32, payTo: "other", party: String(t.transporter._id), reference: "INV-77" },
    ]);
    expect(await t.cost(p)).toBe(120);
    expect(await t.owed(t.supplier)).toBe(1000);
    expect(await t.owed(t.transporter)).toBe(232);
    expect(await t.byCode("1290")).toBe(32);
    expect(await t.byCode("1300")).toBe(1200);
    expect(po.receipts[0].extraCosts[0].allocations[0].toStock).toBe(200);
    await t.assertBooksMatchStock();
  });

  it("spreads by value (or by quantity) over the lines; the supplier's own charge adds to their bill", async () => {
    const t = await setup();
    const a = await t.product();
    const b = await t.product();
    await t.receive(await t.order([[a, 10, 100], [b, 10, 300]]), [{ description: "Delivery", amount: 400, payTo: "supplier" }]);
    expect([await t.cost(a), await t.cost(b)]).toEqual([110, 330]);
    expect(await t.owed(t.supplier)).toBe(4400);

    const c = await t.product();
    const d = await t.product();
    await t.receive(await t.order([[c, 10, 100], [d, 30, 300]]), [{ description: "Loading", amount: 400, payTo: "supplier", spreadBy: "qty" }]);
    expect([await t.cost(c), await t.cost(d)]).toEqual([110, 310]);
    await t.assertBooksMatchStock();
  });

  it("a bill that arrives after some goods were sold: the sold share goes to cost of sales; removing it undoes everything", async () => {
    const t = await setup();
    const p = await t.product();
    const po = await t.receive(await t.order([[p, 10, 100]]));
    await t.sell(p, 4);
    const cogsBefore = await t.byCode("5000");
    const added = (await t.call(addReceiptExtraCosts, {
      params: { id: String(po._id), receiptId: String(po.receipts[0]._id) },
      body: { extraCosts: [{ description: "Clearing", amount: 100, payTo: "other", party: String(t.transporter._id) }] },
    })).payload.data;
    expect(await t.cost(p)).toBe(110); // 60 over the 6 left
    expect(r2((await t.byCode("5000")) - cogsBefore)).toBe(40);
    await t.assertBooksMatchStock();

    const costId = added.receipts[0].extraCosts[0]._id;
    await t.call(removeReceiptExtraCost, { params: { id: String(po._id), receiptId: String(po.receipts[0]._id), costId: String(costId) } });
    expect(await t.cost(p)).toBe(100);
    expect(await t.owed(t.transporter)).toBe(0);
    expect(r2((await t.byCode("5000")) - cogsBefore)).toBe(0);
    await t.assertBooksMatchStock();
  });

  it("paid on the spot comes out of the cashbook; cancelling the delivery removes its extra costs too", async () => {
    const t = await setup();
    const p = await t.product();
    const cash = await ChartOfAccount.findOne({ business: t.business, type: "asset", isPosting: { $ne: false }, code: "1100" }).lean()
      || await ChartOfAccount.create({ business: t.business, code: "1199", name: "Petty cash", type: "asset", group: "assets", isPosting: true });
    const before = await t.byCode(cash.code);
    const po = await t.receive(await t.order([[p, 5, 200]]), [{ description: "Boda to shop", amount: 50, payTo: "paid", cashbookAccountId: String(cash._id) }]);
    expect(r2((await t.byCode(cash.code)) - before)).toBe(-50);
    expect(await t.cost(p)).toBe(210);

    await t.call(cancelReceipt, { params: { id: String(po._id), receiptId: String(po.receipts[0]._id) }, body: {} });
    expect(r2((await t.byCode(cash.code)) - before)).toBe(0);
    expect(await t.byCode("1300")).toBe(0);
    await t.assertBooksMatchStock();
  });

  it("a cost type from Setup names the row; VAT comes from the ticked %; used types can only be deactivated", async () => {
    const t = await setup();
    const type = (await t.call(createCostType, { body: { name: "Clearing & forwarding", vat: true, vatRate: 16, payTo: "other", party: String(t.transporter._id) } })).payload.data;
    // same name in other capitals is refused
    await expect(t.call(createCostType, { body: { name: "clearing & FORWARDING" } })).rejects.toMatchObject({ status: 409 });
    // VAT ticked with no rate is refused
    await expect(t.call(createCostType, { body: { name: "Duty", vat: true, vatRate: 0 } })).rejects.toMatchObject({ status: 400 });

    const p = await t.product();
    const po = await t.receive(await t.order([[p, 10, 100]]), [
      { costType: String(type._id), amount: 250, vatRate: 16, payTo: "other", party: String(t.transporter._id) },
    ]);
    const c = po.receipts[0].extraCosts[0];
    expect(c.description).toBe("Clearing & forwarding");
    expect(String(c.costType)).toBe(String(type._id));
    expect(c.vatRate).toBe(16);
    expect(c.vatAmount).toBe(40);
    expect(await t.cost(p)).toBe(125);
    expect(await t.owed(t.transporter)).toBe(290);
    await t.assertBooksMatchStock();

    await expect(t.call(deleteCostType, { params: { id: String(type._id) } })).rejects.toMatchObject({ status: 400 });
    const off = (await t.call(updateCostType, { params: { id: String(type._id) }, body: { active: false } })).payload.data;
    expect(off.active).toBe(false);
  });

  it("the supplier statement reads their payable account: deliveries and charges up, reversals down", async () => {
    const t = await setup();
    const p = await t.product();
    const po = await t.receive(await t.order([[p, 10, 100]]), [{ description: "Delivery fee", amount: 50, payTo: "supplier" }]);
    const st = (await t.call(getSupplierStatement, { params: { id: String(t.supplier._id) }, query: {} })).payload.data;
    expect(st.openingBalance).toBe(0);
    expect(st.closingBalance).toBe(1050);
    expect(st.currentBalance).toBe(await t.owed(t.supplier));
    expect(st.transactions.map((x) => x.kind)).toEqual(["Delivery", "Extra cost"]);
    expect(st.transactions[1].balance).toBe(1050);
    await t.call(cancelReceipt, { params: { id: String(po._id), receiptId: String(po.receipts[0]._id) }, body: { reason: "wrong delivery" } });
    const after = (await t.call(getSupplierStatement, { params: { id: String(t.supplier._id) }, query: {} })).payload.data;
    expect(after.closingBalance).toBe(0);
    expect(after.transactions.filter((x) => x.kind === "Reversal").length).toBe(2);
    // a period after everything: it all sits in the opening balance
    const later = (await t.call(getSupplierStatement, { params: { id: String(t.supplier._id) }, query: { from: "2999-01-01" } })).payload.data;
    expect(later.transactions.length).toBe(0);
    expect(later.openingBalance).toBe(0);
  });

  it("refuses unclear costs", async () => {
    const t = await setup();
    const p = await t.product();
    const po = await t.order([[p, 1, 100]]);
    const bad = (extraCosts) => t.call(receiveGoods, { params: { id: String(po._id) }, body: { lines: [{ lineId: String(po.lines[0]._id), qtyReceived: 1 }], extraCosts } });
    await expect(bad([{ amount: 10 }])).rejects.toMatchObject({ status: 400, message: expect.stringContaining("Say what") });
    await expect(bad([{ description: "Duty", amount: 10, payTo: "other" }])).rejects.toMatchObject({ status: 400, message: expect.stringContaining("Choose who charged") });
    await expect(bad([{ description: "Duty", amount: 10, payTo: "paid" }])).rejects.toMatchObject({ status: 400, message: expect.stringContaining("cash or bank") });
  });
});
