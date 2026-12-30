// Contract between the mobile Inventory back-office screens (MilikMobile/app/(app)/inventory/**: product / supplier /
// purchase order / location forms, low stock → order, stock entries, stock takes, transfers, expiring, valuation, dashboard)
// and the real controllers. Bodies and params are built with the same helpers the screens use (MilikMobile/utils/inventory.ts,
// pure: no React Native), then answered by the real controller, and the test reads the keys the screens read.
// Runs on the in-memory replica set.
import { describe, it, expect } from "vitest";
import { callController } from "../../test/callController.js";
import { createTestCompany, createTestUser, createTestChartOfAccounts } from "../../test/factories.js";
import InvLocation from "./models/InvLocation.js";
import InvSupplier from "./models/InvSupplier.js";
import InvCategory from "./models/InvCategory.js";
import InvProduct from "./models/InvProduct.js";
import InvBatch from "./models/InvBatch.js";
import { createProduct, updateProduct, getProduct, listProducts } from "./controllers/productsController.js";
import { createSupplier, updateSupplier, getSupplier } from "./controllers/suppliersController.js";
import { createPurchaseOrder, updatePurchaseOrder, getPurchaseOrder, receiveGoods } from "./controllers/purchaseOrdersController.js";
import { createManualEntry, getLowStock, stockValuation } from "./controllers/stockMovementsController.js";
import { expiringBatches } from "./controllers/batchesController.js";
import { createStockTake, getStockTake, saveStockTakeCounts, postStockTake } from "./controllers/stockTakesController.js";
import { createTransfer, updateTransfer, dispatchTransfer, receiveTransfer, getTransfer } from "./controllers/stockTransfersController.js";
import { getDashboard } from "./controllers/dashboardController.js";
import { getStockBalance } from "./services/stockLedger.js";
import {
  batchWriteOffDraft, createTakeBody, emptyEntryLine, emptyPoLine, emptyProductForm, emptySupplierForm,
  entryTotals, lowStockOrder, manualEntryBody, normalizeDashboard, perUnit, poBody, poFormFromOrder,
  productBody, productFormError, productToForm, receiveBody, stockEntryFormError, supplierBody, supplierFormError, supplierToForm,
  suggestQty, takeCountsBody, takeCountsOf, takeFigures, transferBody, transferFormError, transferFormFrom, transferReceiveBody,
  valuationGroups, vatKeyOf, itemTypeOf, entrySerialQty, takeSerialsOf, takeDirty, transferSerialsPending, cleanSerials,
} from "../../../MilikMobile/utils/inventory.ts";
import { todayISO } from "../../../MilikMobile/utils/pmsFormat.ts";

// axios drops undefined / null params and sends strings; bodies go through JSON
const wire = (o = {}) => Object.fromEntries(
  Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== "").map(([k, v]) => [k, String(v)]),
);
const json = (o = {}) => JSON.parse(JSON.stringify(o));
const day = (n) => {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + n)).toISOString().slice(0, 10);
};

let seq = 0;
const setup = async () => {
  const company = await createTestCompany({ modules: { inventory: true } });
  await createTestChartOfAccounts(company._id);
  const user = await createTestUser({ company });
  const business = company._id;
  const call = (fn, { query = {}, body = {}, params = {} } = {}) =>
    callController(fn, { user, query: wire(query), body: json(body), params, headers: {} });
  const shop = await InvLocation.create({ business, name: "Shop", code: `MSHOP-${++seq}`, type: "retail" });
  const store = await InvLocation.create({ business, name: "Store", code: `MSTORE-${seq}`, type: "warehouse" });
  const supplier = await InvSupplier.create({ business, name: `Supplier ${seq}`, leadTimeDays: 3, paymentTermsDays: 30 });
  const category = await InvCategory.create({ business, name: `Cat ${seq}` });
  const product = (over = {}) =>
    InvProduct.create({ business, name: `MItem ${++seq}`, sku: `MSKU-${seq}`, sellingPrice: 100, costPrice: 50, vatRate: 16, ...over });
  const opening = (p, location, qty, extra = {}) => call(createManualEntry, {
    body: manualEntryBody(
      { type: "opening", location: String(location._id), reference: "", notes: "Opening", lines: [{ ...emptyEntryLine(), product: String(p._id), qty: String(qty), ...extra }] },
      new Map([[String(p._id), p]]),
    ),
  });
  return { business, user, call, shop, store, supplier, category, product, opening };
};

describe("mobile back office: product form", () => {
  it("creates and edits a product with every form field; the form reads back what was saved", async () => {
    const { call, supplier, category } = await setup();
    const f = {
      ...emptyProductForm(), name: "Unga 2kg", brand: "Jogoo", sku: "UNGA2", barcode: "6161100000011", category: String(category._id),
      unitOfMeasure: "pcs", costPrice: "150", sellingPrice: "200", vatRate: "0z", minPrice: "180", allowDiscount: false,
      sellOnPos: true, preferredSupplier: String(supplier._id), supplierCode: "JG-2", reorderLevel: "10", reorderQty: "24",
      itemType: "batch",
    };
    expect(productFormError(f)).toBeNull();
    const { statusCode, payload } = await call(createProduct, { body: productBody(f) });
    expect(statusCode).toBe(201);
    const p = payload.data;
    expect(p).toMatchObject({ name: "Unga 2kg", brand: "Jogoo", vatRate: 0, vatType: "zero_rated", minPrice: 180, allowDiscount: false,
      supplierCode: "JG-2", reorderLevel: 10, reorderQty: 24, trackBatches: true });
    expect(vatKeyOf(p)).toBe("0z");

    const { payload: got } = await call(getProduct, { params: { id: String(p._id) }, query: { withStock: "true" } });
    const back = productToForm(got.data);
    expect(back).toMatchObject({ name: "Unga 2kg", brand: "Jogoo", category: String(category._id), preferredSupplier: String(supplier._id),
      vatRate: "0z", minPrice: "180", supplierCode: "JG-2", reorderQty: "24", itemType: "batch", allowDiscount: false });
    // per-unit profit: 0% VAT, 200 - 150
    expect(perUnit(back, false)).toMatchObject({ profit: 50, vat: 0 });

    // edit: exempt, back on discounts, supplier cleared
    const { payload: upd } = await call(updateProduct, {
      params: { id: String(p._id) }, body: productBody({ ...back, vatRate: "0", allowDiscount: true, preferredSupplier: "" }),
    });
    expect(upd.data).toMatchObject({ vatRate: 0, vatType: "exempt", allowDiscount: true });
    expect(upd.data.preferredSupplier ?? null).toBeNull();
  });

  it("list with a branch gives the stock held there", async () => {
    const { call, shop, store, product, opening } = await setup();
    const p = await product();
    await opening(p, shop, 7);
    await opening(p, store, 3);
    const { payload } = await call(listProducts, { query: { location: String(shop._id), trackStock: "true", active: "true", limit: 1000 } });
    expect(payload.data.find((x) => String(x._id) === String(p._id)).stockBalance).toBe(7);
  });
});

describe("mobile back office: supplier form", () => {
  it("creates, reads back with its summary, and checks the KRA PIN", async () => {
    const { call } = await setup();
    const f = { ...emptySupplierForm(), name: "Bidco", kraPin: "p051234567x", phone: "0711000000", paymentTermsDays: "30", leadTimeDays: "5",
      bankDetails: { bankName: "KCB", branchName: "Thika", accountName: "Bidco Ltd", accountNumber: "1234", mobileNumber: "" } };
    expect(supplierFormError(f)).toBeNull();
    expect(supplierFormError({ ...f, kraPin: "123" })).toMatch(/PIN/i);
    const { statusCode, payload } = await call(createSupplier, { body: supplierBody(f) });
    expect(statusCode).toBe(201);
    const { payload: got } = await call(getSupplier, { params: { id: String(payload.data._id) } });
    expect(got.data).toMatchObject({ name: "Bidco", kraPin: "P051234567X", paymentTermsDays: 30, leadTimeDays: 5 });
    expect(got.data.bankDetails).toMatchObject({ bankName: "KCB", accountNumber: "1234" });
    expect(got.summary).toMatchObject({ owed: expect.any(Number), openOrders: 0, lastOrder: null });
    expect(supplierToForm(got.data)).toMatchObject({ name: "Bidco", paymentTermsDays: "30", leadTimeDays: "5" });

    const { payload: upd } = await call(updateSupplier, { params: { id: String(payload.data._id) }, body: supplierBody({ ...supplierToForm(got.data), leadTimeDays: "7" }) });
    expect(upd.data.leadTimeDays).toBe(7);
  });
});

describe("mobile back office: purchase orders", () => {
  it("low stock → order these → edit (clear the date) → receive, batch number required for batch products", async () => {
    const { call, shop, supplier, product, opening } = await setup();
    const a = await product({ reorderLevel: 10, reorderQty: 24, preferredSupplier: supplier._id, costPrice: 40 });
    const b = await product({ reorderLevel: 5, preferredSupplier: supplier._id, trackBatches: true, costPrice: 30 });
    await opening(a, shop, 2);

    const { payload: low } = await call(getLowStock);
    const mine = low.data.filter((i) => [String(a._id), String(b._id)].includes(String(i.product._id)));
    expect(mine).toHaveLength(2);
    expect(suggestQty(mine.find((i) => String(i.product._id) === String(a._id)))).toBe(24);
    expect(suggestQty(mine.find((i) => String(i.product._id) === String(b._id)))).toBe(10);
    const draft = lowStockOrder(mine);
    expect(draft.supplier).toBe(String(supplier._id));

    const form = { supplier: draft.supplier, location: String(shop._id), orderDate: todayISO(), expectedDate: day(3), notes: "", lines: [...draft.lines, emptyPoLine()] };
    const { statusCode, payload } = await call(createPurchaseOrder, { body: poBody(form, false) });
    expect(statusCode).toBe(201);
    const po = payload.data;
    expect(po.lines).toHaveLength(2);
    // low-stock lines take the product's VAT (16% by default): ticked, order saved excl. VAT
    expect(po.vatMode).toBe("exclusive");
    expect(po.subtotal).toBe(24 * 40 + 10 * 30);
    expect(po.vatTotal).toBe(201.6);
    expect(po.totalAmount).toBe(1461.6);

    // edit: cleared expected date is cleared on the server too
    const { payload: full } = await call(getPurchaseOrder, { params: { id: String(po._id) } });
    const edit = poFormFromOrder(full.data);
    const { payload: upd } = await call(updatePurchaseOrder, { params: { id: String(po._id) }, body: poBody({ ...edit, expectedDate: "" }, true) });
    expect(upd.data.expectedDate ?? null).toBeNull();

    const lineOf = (p) => upd.data.lines.find((l) => String(l.product?._id ?? l.product) === String(p._id));
    // no batch number for the batch product → refused
    await expect(call(receiveGoods, { params: { id: String(po._id) },
      body: receiveBody([{ lineId: String(lineOf(b)._id), qty: 10, unitCost: 30 }]) })).rejects.toMatchObject({ status: 400 });
    const { statusCode: rc } = await call(receiveGoods, { params: { id: String(po._id) }, body: receiveBody([
      { lineId: String(lineOf(a)._id), qty: 24, unitCost: 40 },
      { lineId: String(lineOf(b)._id), qty: 10, unitCost: 30, batchNumber: " L77 ", expiryDate: day(60) },
    ], "DN-1") });
    expect(rc).toBe(200);
    const batch = await InvBatch.findOne({ product: b._id, location: shop._id }).lean();
    expect(batch).toMatchObject({ batchNumber: "L77", qtyOnHand: 10 });
    expect(batch.expiryDate.toISOString().slice(0, 10)).toBe(day(60));
  });
});

describe("mobile back office: stock entries + expiring", () => {
  it("multi-line count correction and write-off post together; the form catches going below zero", async () => {
    const { business, call, shop, product, opening } = await setup();
    const a = await product();
    const b = await product();
    await opening(a, shop, 10);
    await opening(b, shop, 4);
    const products = new Map([[String(a._id), a], [String(b._id), b]]);
    const onHand = new Map([[String(a._id), 10], [String(b._id), 4]]);

    const f = { type: "adjustment", location: String(shop._id), reference: "COUNT-1", notes: "Shelf count", lines: [
      { ...emptyEntryLine(), product: String(a._id), counted: "8", qty: "-2" },
      { ...emptyEntryLine(), product: String(b._id), counted: "6", qty: "2", unitCost: "55" },
      emptyEntryLine(),
    ] };
    expect(stockEntryFormError(f, products, onHand)).toBeNull();
    expect(stockEntryFormError({ ...f, lines: [{ ...emptyEntryLine(), product: String(b._id), qty: "-5" }] }, products, onHand)).toMatch(/only 4 on hand/);
    expect(stockEntryFormError({ ...f, notes: "" }, products, onHand)).toMatch(/reason/i);
    expect(entryTotals(f, products)).toMatchObject({ inQty: 2, inValue: 110, outQty: 2, outValue: 100 });

    const { statusCode } = await call(createManualEntry, { body: manualEntryBody(f, products) });
    expect(statusCode).toBe(201);
    expect(await getStockBalance(business, String(shop._id), String(a._id))).toBe(8);
    expect(await getStockBalance(business, String(shop._id), String(b._id))).toBe(6);

    // write-off: typed positive, always taken out
    await call(createManualEntry, { body: manualEntryBody({ type: "writeoff", location: String(shop._id), reference: "", notes: "Damaged",
      lines: [{ ...emptyEntryLine(), product: String(a._id), qty: "3" }] }, products) });
    expect(await getStockBalance(business, String(shop._id), String(a._id))).toBe(5);
  });

  it("opening stock of a batch product needs its batch; Expiring → write off takes exactly that batch", async () => {
    const { business, call, shop, product, opening } = await setup();
    const p = await product({ trackBatches: true });
    const products = new Map([[String(p._id), p]]);
    const noBatch = { type: "opening", location: String(shop._id), reference: "", notes: "Start", lines: [{ ...emptyEntryLine(), product: String(p._id), qty: "5" }] };
    expect(stockEntryFormError(noBatch, products, null)).toMatch(/batch/i);
    await opening(p, shop, 5, { batch: "OLD", expiryDate: day(-2) });
    await opening(p, shop, 7, { batch: "NEW", expiryDate: day(200) });

    const { payload } = await call(expiringBatches, { query: { days: "expired", location: String(shop._id) } });
    expect(payload.summary).toMatchObject({ count: 1, qty: 5, expiredCount: 1 });
    const row = payload.data[0];
    expect(row).toMatchObject({ batchNumber: "OLD", qtyOnHand: 5 });
    expect(row.daysLeft).toBeLessThan(0);

    const d = batchWriteOffDraft(row);
    expect(d).toMatchObject({ type: "writeoff", location: String(shop._id), product: String(p._id), qty: "5", batch: "OLD" });
    const f = { type: d.type, location: d.location, reference: "", notes: d.notes, lines: [{ ...emptyEntryLine(), product: d.product, qty: d.qty, batch: d.batch }] };
    expect(stockEntryFormError(f, products, new Map([[String(p._id), 12]]))).toBeNull();
    await call(createManualEntry, { body: manualEntryBody(f, products) });
    const left = Object.fromEntries((await InvBatch.find({ business, product: p._id }).lean()).map((x) => [x.batchNumber, x.qtyOnHand]));
    expect(left).toEqual({ OLD: 0, NEW: 7 });
  });
});

describe("mobile back office: stock take", () => {
  it("start → count (only changes sent) → review figures match what posting does", async () => {
    const { business, call, shop, product, opening } = await setup();
    const a = await product();
    const b = await product();
    const c = await product();
    await opening(a, shop, 10);
    await opening(b, shop, 5);
    await opening(c, shop, 3);

    const { statusCode, payload } = await call(createStockTake, { body: createTakeBody({ location: String(shop._id), category: "", uncountedZero: false, notes: "Year end" }) });
    expect(statusCode).toBe(201);
    const id = String(payload.data._id);
    const { payload: got } = await call(getStockTake, { params: { id } });
    const lines = got.data.lines.filter((l) => [a, b, c].some((p) => String(p._id) === String(l.product)));
    expect(lines.every((l) => typeof l.currentQty === "number")).toBe(true);

    const saved = takeCountsOf(got.data.lines);
    const counts = { ...saved, [String(a._id)]: "8", [String(b._id)]: "5" };
    const body = takeCountsBody(counts, saved);
    expect(Object.keys(body.counts).sort()).toEqual([String(a._id), String(b._id)].sort());
    await call(saveStockTakeCounts, { params: { id }, body });
    const { payload: again } = await call(getStockTake, { params: { id } });
    expect(takeCountsBody(counts, takeCountsOf(again.data.lines)).counts).toEqual({});

    const fig = takeFigures(again.data.lines, counts);
    expect(fig.skip).toMatchObject({ changed: 1, unitsDown: 2, valueDown: 100 });
    expect(fig.withZero.changed).toBe(1 + (again.data.lines.length - 2));

    await call(postStockTake, { params: { id }, body: { uncountedRule: "skip" } });
    expect(await getStockBalance(business, String(shop._id), String(a._id))).toBe(8);
    expect(await getStockBalance(business, String(shop._id), String(c._id))).toBe(3);
  });
});

describe("mobile back office: transfers + valuation", () => {
  it("create → edit → dispatch → part receive; valuation shows the rest in transit", async () => {
    const { call, shop, store, product, opening } = await setup();
    const p = await product({ costPrice: 20 });
    await opening(p, store, 10);

    const f = { fromLocation: String(store._id), toLocation: String(shop._id), notes: "Weekend", lines: [{ product: String(p._id), qty: "4" }, { product: "", qty: "" }] };
    expect(transferFormError(f)).toBeNull();
    expect(transferFormError({ ...f, toLocation: f.fromLocation })).toMatch(/different/);
    const { statusCode, payload } = await call(createTransfer, { body: transferBody(f) });
    expect(statusCode).toBe(201);
    const id = String(payload.data._id);

    const { payload: got } = await call(getTransfer, { params: { id } });
    const edit = transferFormFrom(got.data);
    expect(edit.lines).toEqual([{ product: String(p._id), qty: "4" }]);
    await call(updateTransfer, { params: { id }, body: transferBody({ ...edit, lines: [{ product: String(p._id), qty: "6" }] }) });
    const { payload: sent } = await call(dispatchTransfer, { params: { id } });
    expect(sent.data.status).toBe("in_transit");

    const line = sent.data.lines[0];
    await call(receiveTransfer, { params: { id }, body: transferReceiveBody([{ lineId: String(line._id), qty: 4 }]) });
    const { payload: after } = await call(getTransfer, { params: { id } });
    expect(after.data.status).toBe("partially_received");

    const { payload: val } = await call(stockValuation);
    const groups = valuationGroups(val.data);
    expect(groups.map((g) => g.name)).toEqual(expect.arrayContaining(["Shop", "Store", "In transit"]));
    expect(groups.find((g) => g.inTransit).total).toBe(40);
    expect(val.inTransitValue).toBe(40);
    expect(val.grandTotal).toBe(200);
  });
});

describe("mobile back office: serial numbers", () => {
  it("item type round-trips; opening, write-off, transfer and stock take name the units", async () => {
    const { business, call, shop, store } = await setup();
    // the one "Item type" choice sets the server's switches
    const { payload: made } = await call(createProduct, { body: productBody({ ...emptyProductForm(), name: "Phone X", sellingPrice: "20000", costPrice: "15000", itemType: "serial" }) });
    const p = made.data;
    expect(p).toMatchObject({ serialized: true, trackStock: true, trackBatches: false });
    expect(itemTypeOf(p)).toBe("serial");
    expect(productToForm(p).itemType).toBe("serial");
    const products = new Map([[String(p._id), p]]);

    // opening stock: the units scanned are the quantity; a count that doesn't match is stopped on the phone
    const open = { type: "opening", location: String(store._id), reference: "", notes: "Start", lines: [
      { ...emptyEntryLine(), product: String(p._id), qty: entrySerialQty("opening", "in", 3), serials: ["imei1", "IMEI2", "imei3"] },
    ] };
    expect(stockEntryFormError(open, products, null)).toBeNull();
    expect(stockEntryFormError({ ...open, lines: [{ ...open.lines[0], qty: "4" }] }, products, null)).toMatch(/needs 4 serial/);
    expect(manualEntryBody(open, products).lines[0].serials).toEqual(["IMEI1", "IMEI2", "IMEI3"]);
    expect((await call(createManualEntry, { body: manualEntryBody(open, products) })).statusCode).toBe(201);
    expect(await getStockBalance(business, String(store._id), String(p._id))).toBe(3);

    // write-off: the unit going out
    const off = { type: "writeoff", location: String(store._id), reference: "", notes: "Cracked", lines: [
      { ...emptyEntryLine(), product: String(p._id), qty: entrySerialQty("writeoff", "out", 1), serials: ["IMEI3"], serialDir: "out" },
    ] };
    expect(stockEntryFormError(off, products, new Map([[String(p._id), 3]]))).toBeNull();
    await call(createManualEntry, { body: manualEntryBody(off, products) });

    // transfer: units picked on the draft, ticked on arrival
    const tf = { fromLocation: String(store._id), toLocation: String(shop._id), notes: "", lines: [{ product: String(p._id), qty: "2", serials: ["IMEI1", "IMEI2"] }] };
    expect(transferFormError({ ...tf, lines: [{ ...tf.lines[0], serials: ["IMEI1"] }] }, products)).toMatch(/needs 2 serial/);
    expect(transferFormError(tf, products)).toBeNull();
    const { payload: tr } = await call(createTransfer, { body: transferBody(tf) });
    const id = String(tr.data._id);
    expect(transferFormFrom((await call(getTransfer, { params: { id } })).payload.data).lines[0].serials).toEqual(["IMEI1", "IMEI2"]);
    const { payload: sent } = await call(dispatchTransfer, { params: { id } });
    const line = sent.data.lines[0];
    expect(transferSerialsPending(line)).toEqual(["IMEI1", "IMEI2"]);
    await call(receiveTransfer, { params: { id }, body: transferReceiveBody([{ lineId: String(line._id), qty: 1, serials: ["imei2"] }]) });
    const { payload: after } = await call(getTransfer, { params: { id } });
    expect(transferSerialsPending(after.data.lines[0])).toEqual(["IMEI1"]);
    expect(await getStockBalance(business, String(shop._id), String(p._id))).toBe(1);

    // stock take at the shop: the units scanned are the count (only the serial map is sent for them)
    const { payload: take } = await call(createStockTake, { body: createTakeBody({ location: String(shop._id), category: "", uncountedZero: false, notes: "" }) });
    const tid = String(take.data._id);
    const { payload: got } = await call(getStockTake, { params: { id: tid } });
    const saved = takeCountsOf(got.data.lines);
    const savedSn = takeSerialsOf(got.data.lines);
    const serials = { ...savedSn, [String(p._id)]: cleanSerials(["imei2"]) };
    const body = takeCountsBody({ ...saved, [String(p._id)]: "1" }, saved, serials, savedSn);
    expect(body.counts[String(p._id)]).toBeUndefined();
    expect(body.serials).toEqual({ [String(p._id)]: ["IMEI2"] });
    await call(saveStockTakeCounts, { params: { id: tid }, body });
    const { payload: again } = await call(getStockTake, { params: { id: tid } });
    const nowSn = takeSerialsOf(again.data.lines);
    expect(nowSn[String(p._id)]).toEqual(["IMEI2"]);
    expect(takeDirty(takeCountsBody(takeCountsOf(again.data.lines), takeCountsOf(again.data.lines), nowSn, nowSn))).toBe(false);
  });
});

describe("mobile back office: locations + dashboard", () => {
  // (locations are set up on the web only: the phone has no location screens any more)
  it("dashboard normalises to the keys the screen reads", async () => {
    const { call } = await setup();
    const { statusCode: ds, payload: dash } = await call(getDashboard, { query: { date: todayISO() } });
    expect(ds).toBe(200);
    const d = normalizeDashboard(dash.data);
    expect(d.sales).toMatchObject({ count: 0, takings: 0 });
    expect(d.counts).toEqual(expect.objectContaining({ lowStock: expect.any(Number), openSessions: expect.any(Number), inTransit: expect.any(Number) }));
    expect(Number.isFinite(d.stockValue)).toBe(true);
    expect(Array.isArray(d.trend)).toBe(true);
  });
});

