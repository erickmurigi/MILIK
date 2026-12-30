// Serial numbers / IMEIs and item types: every move of a serial-tracked product names its units —
// receiving, selling, voiding, returning, transferring, counting, writing off, cancelling a delivery —
// and the units in stock always add up to the stock level. Runs on the in-memory replica set.
import { describe, it, expect } from "vitest";
import { callController } from "../../test/callController.js";
import { createTestCompany, createTestUser, createTestChartOfAccounts } from "../../test/factories.js";
import InvLocation from "./models/InvLocation.js";
import InvProduct from "./models/InvProduct.js";
import InvSupplier from "./models/InvSupplier.js";
import InvTill from "./models/InvTill.js";
import InvSerial from "./models/InvSerial.js";
import InvStockLevel from "./models/InvStockLevel.js";
import { createSale, voidSale } from "./controllers/posSalesController.js";
import { openSession } from "./controllers/posSessionController.js";
import { createManualEntry } from "./controllers/stockMovementsController.js";
import { createReturn } from "./controllers/posReturnsController.js";
import { createPurchaseOrder, receiveGoods, cancelReceipt } from "./controllers/purchaseOrdersController.js";
import { createTransfer, dispatchTransfer, receiveTransfer, cancelTransfer } from "./controllers/stockTransfersController.js";
import { createProduct, updateProduct } from "./controllers/productsController.js";
import { createStockTake, saveStockTakeCounts, postStockTake } from "./controllers/stockTakesController.js";
import { serialHistory, serialsInStockAt } from "./controllers/serialsController.js";

let seq = 0;

const setup = async () => {
  const company = await createTestCompany({ modules: { inventory: true } });
  await createTestChartOfAccounts(company._id);
  const user = await createTestUser({ company });
  const business = company._id;
  const call = (fn, opts = {}) => callController(fn, { user, headers: {}, ...opts });
  const shop = await InvLocation.create({ business, name: "Shop", code: `SSHOP-${++seq}`, type: "retail" });
  const store = await InvLocation.create({ business, name: "Westlands", code: `SWEST-${seq}`, type: "retail" });
  const till = await InvTill.create({ business, location: shop._id, name: `STill ${seq}` });
  const phone = () => InvProduct.create({ business, name: `Phone ${++seq}`, sku: `PH-${seq}`, sellingPrice: 1000, costPrice: 0, vatRate: 0, serialized: true });
  const opening = (p, serials, { location = shop, cost = 600 } = {}) =>
    call(createManualEntry, { body: { location: String(location._id), product: String(p._id), type: "opening", qty: serials.length, unitCost: cost, serials } });
  const open = async () => (await call(openSession, { body: { till: String(till._id), openingFloat: 1000 } })).payload.data;
  const sell = async (session, p, serials) =>
    (await call(createSale, { body: { location: String(shop._id), session: String(session._id), lines: [{ product: String(p._id), qty: serials.length, serials }], payments: [{ method: "cash", amount: serials.length * 1000 }] } })).payload.data;
  const units = async (p, status = "in_stock", location = shop) =>
    (await InvSerial.find({ business, product: p._id, status, ...(location ? { location: location._id } : {}) }).lean()).map((s) => s.serial).sort();
  // units in stock at each location always equal the stock level there
  const assertInvariant = async () => {
    for (const l of await InvStockLevel.find({ business }).lean()) {
      const p = await InvProduct.findById(l.product).lean();
      if (!p.serialized) continue;
      expect(await InvSerial.countDocuments({ business, product: l.product, location: l.location, status: "in_stock" })).toBe(l.qty);
    }
  };
  return { business, call, shop, store, till, phone, opening, open, sell, units, assertInvariant };
};

describe("item types", () => {
  it("item type sets the switches; serial and batch never both; service has no stock", async () => {
    const t = await setup();
    const make = (body) => t.call(createProduct, { body: { name: `X ${++seq}`, sellingPrice: 10, ...body } });
    const s = (await make({ itemType: "serial" })).payload.data;
    expect([s.trackStock, s.serialized, s.trackBatches]).toEqual([true, true, false]);
    const svc = (await make({ itemType: "service", serialized: true })).payload.data;
    expect([svc.trackStock, svc.serialized, svc.trackBatches]).toEqual([false, false, false]);
    await expect(make({ serialized: true, trackBatches: true })).rejects.toMatchObject({ status: 400, message: expect.stringContaining("Pick one") });
  });

  it("serial numbers can't be switched on while unserialised stock is on the shelf", async () => {
    const t = await setup();
    const p = await InvProduct.create({ business: t.business, name: `Plain ${++seq}`, sellingPrice: 10 });
    await t.call(createManualEntry, { body: { location: String(t.shop._id), product: String(p._id), type: "opening", qty: 3, unitCost: 5 } });
    await expect(t.call(updateProduct, { params: { id: String(p._id) }, body: { itemType: "serial" } }))
      .rejects.toMatchObject({ status: 400, message: expect.stringContaining("without serial numbers") });
  });
});

describe("serial numbers", () => {
  it("receiving needs one serial per unit; a unit can't be in stock twice", async () => {
    const t = await setup();
    const p = await t.phone();
    await expect(t.opening(p, [])).rejects.toBeTruthy();
    await expect(t.call(createManualEntry, { body: { location: String(t.shop._id), product: String(p._id), type: "opening", qty: 2, unitCost: 600, serials: ["A1"] } }))
      .rejects.toMatchObject({ status: 400, message: expect.stringContaining("needs 2 serial numbers") });
    await t.opening(p, ["imei-1", "IMEI-2"]);
    expect(await t.units(p)).toEqual(["IMEI-1", "IMEI-2"]);
    await expect(t.opening(p, ["IMEI-2"], { location: t.store }))
      .rejects.toMatchObject({ status: 409, message: expect.stringContaining("already in stock at Shop") });
    await t.assertInvariant();
  });

  it("the till sells named units; a void puts exactly those back", async () => {
    const t = await setup();
    const p = await t.phone();
    await t.opening(p, ["S1", "S2", "S3"]);
    const session = await t.open();
    await expect(t.sell(session, p, ["S9"])).rejects.toMatchObject({ status: 409, message: expect.stringContaining("S9 is not in stock") });
    const sale = await t.sell(session, p, ["S2"]);
    expect(sale.lines[0].serials).toEqual(["S2"]);
    expect(await t.units(p)).toEqual(["S1", "S3"]);
    await expect(t.sell(session, p, ["S2"])).rejects.toMatchObject({ status: 409, message: expect.stringContaining("not in stock (sold)") });

    const found = (await t.call(serialsInStockAt, { query: { serial: "s3", location: String(t.shop._id) } })).payload.data;
    expect(found.product.name).toBe(p.name);
    const hist = (await t.call(serialHistory, { query: { serial: "S2" } })).payload.data[0];
    expect(hist.status).toBe("sold");
    expect(hist.history[0].sale.receiptNumber).toBe(sale.receiptNumber);

    await t.call(voidSale, { params: { id: String(sale._id) }, body: { voidReason: "Wrong phone" } });
    expect(await t.units(p)).toEqual(["S1", "S2", "S3"]);
    await t.assertInvariant();
  });

  it("returns bring back the units sold — restocked or marked returned when damaged", async () => {
    const t = await setup();
    const p = await t.phone();
    await t.opening(p, ["R1", "R2", "R3"]);
    const session = await t.open();
    const sale = await t.sell(session, p, ["R1", "R2"]);
    const lineId = String(sale.lines[0]._id);
    const back = (qty, serials, restock = true) => t.call(createReturn, {
      body: { sale: sale._id, lines: [{ saleLine: lineId, qty, restock, serials }], refunds: [{ method: "cash", amount: qty * 1000 }], session: session._id, reason: "Return" },
    });
    await expect(back(1)).rejects.toMatchObject({ status: 400, message: expect.stringContaining("Pick which") });
    await expect(back(1, ["R3"])).rejects.toMatchObject({ status: 400, message: expect.stringContaining("was not sold on this receipt") });
    const ret = (await back(1, ["R2"])).payload.data;
    expect(ret.lines[0].serials).toEqual(["R2"]);
    expect(await t.units(p)).toEqual(["R2", "R3"]);
    await back(1, undefined, false); // the last unit left on the receipt: R1, damaged
    expect(await t.units(p, "returned", null)).toEqual(["R1"]);
    expect(await t.units(p)).toEqual(["R2", "R3"]);
    await t.assertInvariant();
  });

  it("transfers carry the picked units; part receipt, then cancel sends the rest home", async () => {
    const t = await setup();
    const p = await t.phone();
    await t.opening(p, ["T1", "T2", "T3"]);
    const make = (serials) => t.call(createTransfer, {
      body: { fromLocation: String(t.shop._id), toLocation: String(t.store._id), lines: [{ product: String(p._id), qtyDispatched: 2, serials }] },
    });
    const noPick = (await make([])).payload.data;
    await expect(t.call(dispatchTransfer, { params: { id: String(noPick._id) } })).rejects.toMatchObject({ status: 400 });
    const tr = (await make(["T1", "T3"])).payload.data;
    await t.call(dispatchTransfer, { params: { id: String(tr._id) } });
    expect(await t.units(p, "in_transit", null)).toEqual(["T1", "T3"]);
    await t.call(receiveTransfer, { params: { id: String(tr._id) }, body: { lines: [{ lineId: String(tr.lines[0]._id), qtyReceived: 1, serials: ["T3"] }] } });
    expect(await t.units(p, "in_stock", t.store)).toEqual(["T3"]);
    await t.call(cancelTransfer, { params: { id: String(tr._id) } });
    expect(await t.units(p)).toEqual(["T1", "T2"]);
    await t.assertInvariant();
  });

  it("goods received on a PO name their serials; cancelling the receipt takes those units out", async () => {
    const t = await setup();
    const p = await t.phone();
    const supplier = await InvSupplier.create({ business: t.business, name: `Supplier ${seq}` });
    const po = (await t.call(createPurchaseOrder, {
      body: { supplier: String(supplier._id), location: String(t.shop._id), lines: [{ product: String(p._id), qtyOrdered: 3, unitCost: 500 }] },
    })).payload.data;
    const lineId = String(po.lines[0]._id);
    await expect(t.call(receiveGoods, { params: { id: String(po._id) }, body: { lines: [{ lineId, qtyReceived: 2 }] } }))
      .rejects.toMatchObject({ status: 400, message: expect.stringContaining("needs 2 serial numbers") });
    const got = (await t.call(receiveGoods, { params: { id: String(po._id) }, body: { lines: [{ lineId, qtyReceived: 2, serials: ["P1", "P2"] }] } })).payload.data;
    expect(got.receipts[0].lines[0].serials).toEqual(["P1", "P2"]);
    expect(await t.units(p)).toEqual(["P1", "P2"]);
    await t.call(cancelReceipt, { params: { id: String(po._id), receiptId: String(got.receipts[0]._id) }, body: { reason: "Wrong delivery" } });
    expect(await t.units(p)).toEqual([]);
    expect(await t.units(p, "removed", null)).toEqual(["P1", "P2"]);
    await t.assertInvariant();
  });

  it("write-offs name the unit; a stock take compares scanned units with the books", async () => {
    const t = await setup();
    const p = await t.phone();
    await t.opening(p, ["K1", "K2", "K3"]);
    await t.call(createManualEntry, { body: { location: String(t.shop._id), product: String(p._id), type: "writeoff", qty: 1, serials: ["K1"] } });
    expect(await t.units(p)).toEqual(["K2", "K3"]);

    const take = (await t.call(createStockTake, { body: { location: String(t.shop._id) } })).payload.data;
    // a typed count that differs isn't enough for a serial product
    await t.call(saveStockTakeCounts, { params: { id: String(take._id) }, body: { counts: { [String(p._id)]: 1 } } });
    await expect(t.call(postStockTake, { params: { id: String(take._id) }, body: {} }))
      .rejects.toMatchObject({ status: 400, message: expect.stringContaining("Scan the serial numbers") });
    // scanned: K2 missing, K4 turned up — the totals match (2 = 2) but both units move
    await t.call(saveStockTakeCounts, { params: { id: String(take._id) }, body: { serials: { [String(p._id)]: ["K3", "K4"] } } });
    await t.call(postStockTake, { params: { id: String(take._id) }, body: {} });
    expect(await t.units(p)).toEqual(["K3", "K4"]);
    expect(await t.units(p, "removed", null)).toEqual(["K1", "K2"]);
    await t.assertInvariant();
  });
});
