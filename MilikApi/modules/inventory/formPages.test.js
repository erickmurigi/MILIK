// The full-page forms' server side: product till rules (lowest price, no discounts, not sold at the till),
// many-line stock entries (all or nothing), purchase-order line checks on edit, supplier terms + balance.
import { describe, it, expect } from "vitest";
import mongoose from "mongoose";
import { callController } from "../../test/callController.js";
import { createTestCompany, createTestUser, createTestChartOfAccounts } from "../../test/factories.js";
import InvLocation from "./models/InvLocation.js";
import InvProduct from "./models/InvProduct.js";
import InvTill from "./models/InvTill.js";
import InvStockEntry from "./models/InvStockEntry.js";
import { createSale } from "./controllers/posSalesController.js";
import { openSession } from "./controllers/posSessionController.js";
import { createManualEntry } from "./controllers/stockMovementsController.js";
import { createSupplier, getSupplier, updateSupplier } from "./controllers/suppliersController.js";
import { createPurchaseOrder, updatePurchaseOrder } from "./controllers/purchaseOrdersController.js";
import { createProduct, listProducts } from "./controllers/productsController.js";

let seq = 0;
const setup = async () => {
  const company = await createTestCompany({ modules: { inventory: true } });
  await createTestChartOfAccounts(company._id);
  const user = await createTestUser({ company });
  const business = company._id;
  const call = (fn, opts = {}) => callController(fn, { user, headers: {}, ...opts });
  const shop = await InvLocation.create({ business, name: "Shop", code: `FSHOP-${++seq}`, type: "retail" });
  const cashier = {
    ...(await createTestUser({ company, adminAccess: false })),
    permissions: { "pos-terminal": { view: true, sell: true }, "pos-sessions": { view: true, open: true, close: true } },
  };
  return { business, call, shop, cashier, user };
};

const stockOf = async (business, product) => {
  const [row] = await InvStockEntry.aggregate([
    { $match: { business: new mongoose.Types.ObjectId(String(business)), product: new mongoose.Types.ObjectId(String(product)) } },
    { $group: { _id: null, qty: { $sum: "$qty" } } },
  ]);
  return row?.qty ?? 0;
};

describe("product rules at the till", () => {
  const till = async (t, productFields) => {
    const product = await InvProduct.create({ business: t.business, name: `FItem ${++seq}`, sku: `FSKU-${seq}`, sellingPrice: 100, costPrice: 0, vatRate: 0, trackStock: false, ...productFields });
    const tl = await InvTill.create({ business: t.business, location: t.shop._id, name: `FTill ${seq}` });
    const session = (await t.call(openSession, { body: { till: String(tl._id), openingFloat: 0 } })).payload.data;
    const sell = (user, line, pay = 100) => callController(createSale, {
      user, headers: {},
      body: { location: String(t.shop._id), session: String(session._id), lines: [{ product: String(product._id), qty: 1, ...line }], payments: [{ method: "cash", amount: pay }] },
    });
    return { product, sell };
  };
  const codeOf = async (p) => { try { await p; return "ok"; } catch (e) { return e?.data?.code || e.message; } };

  it("needs a manager to sell below the product's lowest price", async () => {
    const t = await setup();
    const { sell } = await till(t, { minPrice: 80 });
    expect(await codeOf(sell(t.cashier, { discount: 10 }, 90))).toBe("ok");          // 90 ≥ 80
    expect(await codeOf(sell(t.cashier, { discount: 30 }, 70))).toBe("APPROVAL_REQUIRED"); // 70 < 80
    expect(await codeOf(sell(t.user, { discount: 30 }, 70))).toBe("ok");             // the owner may
  });

  it("needs a manager for any discount when discounts are off", async () => {
    const t = await setup();
    const { sell } = await till(t, { allowDiscount: false });
    expect(await codeOf(sell(t.cashier, {}, 100))).toBe("ok");
    expect(await codeOf(sell(t.cashier, { discount: 1 }, 99))).toBe("APPROVAL_REQUIRED");
  });

  it("refuses a product that isn't sold at the till, and hides it from the till's list", async () => {
    const t = await setup();
    const { sell, product } = await till(t, { sellOnPos: false });
    await expect(sell(t.user, {}, 100)).rejects.toThrow(/not sold at the till/);
    const ids = (r) => r.payload.data.map((p) => String(p._id));
    expect(ids(await t.call(listProducts, { query: { pos: "1", limit: "100" } }))).not.toContain(String(product._id));
    expect(ids(await t.call(listProducts, { query: { limit: "100" } }))).toContain(String(product._id));
  });

  it("saves the buying and selling extras on a product", async () => {
    const t = await setup();
    const sup = (await t.call(createSupplier, { body: { name: "Bidco" } })).payload.data;
    const p = (await t.call(createProduct, { body: {
      name: "Oil 1L", sellingPrice: 300, costPrice: 200, vatRate: 16, brand: "Elianto",
      minPrice: 250, allowDiscount: false, sellOnPos: true, preferredSupplier: String(sup._id), supplierCode: "BD-OIL1", reorderQty: 24,
    } })).payload.data;
    expect(p).toMatchObject({ brand: "Elianto", minPrice: 250, allowDiscount: false, supplierCode: "BD-OIL1", reorderQty: 24 });
    expect(String(p.preferredSupplier)).toBe(String(sup._id));
    await expect(t.call(createProduct, { body: { name: "X", sellingPrice: 1, minPrice: -1 } })).rejects.toThrow(/Lowest price/);
  });
});

describe("many-line stock entries", () => {
  it("posts every line together", async () => {
    const t = await setup();
    const a = await InvProduct.create({ business: t.business, name: `FA ${++seq}`, sku: `FA-${seq}`, sellingPrice: 10, costPrice: 5, trackStock: true });
    const b = await InvProduct.create({ business: t.business, name: `FB ${++seq}`, sku: `FB-${seq}`, sellingPrice: 10, costPrice: 5, trackStock: true });
    const r = await t.call(createManualEntry, { body: {
      location: String(t.shop._id), type: "opening", notes: "Opening",
      lines: [{ product: String(a._id), qty: 10, unitCost: 4 }, { product: String(b._id), qty: 5 }],
    } });
    expect(r.payload.count).toBe(2);
    expect(await stockOf(t.business, a._id)).toBe(10);
    expect(await stockOf(t.business, b._id)).toBe(5);
  });

  it("posts nothing when one line fails", async () => {
    const t = await setup();
    const a = await InvProduct.create({ business: t.business, name: `FC ${++seq}`, sku: `FC-${seq}`, sellingPrice: 10, costPrice: 5, trackStock: true });
    const b = await InvProduct.create({ business: t.business, name: `FD ${++seq}`, sku: `FD-${seq}`, sellingPrice: 10, costPrice: 5, trackStock: true });
    await t.call(createManualEntry, { body: { location: String(t.shop._id), type: "opening", notes: "Opening", lines: [{ product: String(a._id), qty: 3 }, { product: String(b._id), qty: 1 }] } });
    // a: 3 on hand, write off 2 is fine; b: 1 on hand, writing off 4 must fail — and a must stay at 3
    await expect(t.call(createManualEntry, { body: {
      location: String(t.shop._id), type: "writeoff", notes: "Damaged",
      lines: [{ product: String(a._id), qty: 2 }, { product: String(b._id), qty: 4 }],
    } })).rejects.toThrow();
    expect(await stockOf(t.business, a._id)).toBe(3);
    expect(await stockOf(t.business, b._id)).toBe(1);
  });

  it("refuses the same product twice and still takes the old one-line body", async () => {
    const t = await setup();
    const a = await InvProduct.create({ business: t.business, name: `FE ${++seq}`, sku: `FE-${seq}`, sellingPrice: 10, costPrice: 5, trackStock: true });
    await expect(t.call(createManualEntry, { body: { location: String(t.shop._id), type: "opening", notes: "x", lines: [{ product: String(a._id), qty: 1 }, { product: String(a._id), qty: 2 }] } }))
      .rejects.toThrow(/listed twice/);
    const one = await t.call(createManualEntry, { body: { location: String(t.shop._id), type: "opening", notes: "x", product: String(a._id), qty: 4 } });
    expect(one.payload.newBalance).toBe(4);
  });
});

describe("suppliers and purchase orders", () => {
  it("keeps terms and bank details, and shows open orders", async () => {
    const t = await setup();
    const sup = (await t.call(createSupplier, { body: {
      name: "Kamau Traders", paymentTermsDays: 30, leadTimeDays: 3, city: "Nairobi",
      bankDetails: { bankName: "KCB", accountNumber: " 123 ", evil: "x" }, business: "someone-else",
    } })).payload.data;
    expect(sup).toMatchObject({ paymentTermsDays: 30, leadTimeDays: 3, city: "Nairobi" });
    expect(sup.bankDetails.accountNumber).toBe("123");
    expect(sup.bankDetails.evil).toBeUndefined();
    expect(String(sup.business)).toBe(String(t.business));

    const prod = await InvProduct.create({ business: t.business, name: `FP ${++seq}`, sku: `FP-${seq}`, sellingPrice: 10, costPrice: 5, trackStock: true });
    await t.call(createPurchaseOrder, { body: { supplier: String(sup._id), location: String(t.shop._id), lines: [{ product: String(prod._id), qtyOrdered: 2, unitCost: 5 }] } });
    const got = await t.call(getSupplier, { params: { id: String(sup._id) } });
    expect(got.payload.summary.openOrders).toBe(1);
    expect(got.payload.summary.owed).toBe(0);

    const upd = (await t.call(updateSupplier, { params: { id: String(sup._id) }, body: { paymentTermsDays: 999 } })).payload.data;
    expect(upd.paymentTermsDays).toBe(365);
  });

  it("checks the lines when an order is edited", async () => {
    const t = await setup();
    const sup = (await t.call(createSupplier, { body: { name: "S" } })).payload.data;
    const prod = await InvProduct.create({ business: t.business, name: `FQ ${++seq}`, sku: `FQ-${seq}`, sellingPrice: 10, costPrice: 5, trackStock: true });
    const po = (await t.call(createPurchaseOrder, { body: { supplier: String(sup._id), location: String(t.shop._id), orderDate: "2026-12-01", lines: [{ product: String(prod._id), qtyOrdered: 2, unitCost: 5 }] } })).payload.data;
    expect(new Date(po.orderDate).toISOString().slice(0, 10)).toBe("2026-12-01");
    const edit = (lines) => t.call(updatePurchaseOrder, { params: { id: String(po._id) }, body: { lines } });
    await expect(edit([{ product: String(prod._id), qtyOrdered: 1 }, { product: String(prod._id), qtyOrdered: 1 }])).rejects.toThrow(/Duplicate/);
    await expect(edit([{ product: String(prod._id), qtyOrdered: 0 }])).rejects.toThrow(/positive/);
    await expect(edit([])).rejects.toThrow(/At least one line/);
  });
});
