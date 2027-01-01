// IMEIs and dual-SIM phones: what identifies a unit (serial / one IMEI / two IMEIs), the checks on new units
// (check digit, the box barcode, an IMEI on another phone), one phone = one unit found by either IMEI, and
// the "check as you scan" endpoint. Runs on the in-memory replica set.
import { describe, it, expect } from "vitest";
import { callController } from "../../test/callController.js";
import { createTestCompany, createTestUser, createTestChartOfAccounts } from "../../test/factories.js";
import InvLocation from "./models/InvLocation.js";
import InvProduct from "./models/InvProduct.js";
import InvTill from "./models/InvTill.js";
import InvSerial from "./models/InvSerial.js";
import POSSale from "./models/POSSale.js";
import { createSale } from "./controllers/posSalesController.js";
import { openSession } from "./controllers/posSessionController.js";
import { createManualEntry } from "./controllers/stockMovementsController.js";
import { createProduct, updateProduct } from "./controllers/productsController.js";
import { createStockTake, saveStockTakeCounts, postStockTake } from "./controllers/stockTakesController.js";
import { serialHistory, serialsInStockAt, listSerials, checkIncomingSerials, setSecondImei } from "./controllers/serialsController.js";
import { isImei, splitPair } from "./services/stockSerials.js";

let seq = 0;

/** A valid IMEI: 14 digits + the Luhn check digit. */
const imei = (n) => {
  const body = String(35693803000000 + n).padStart(14, "0");
  let sum = 0;
  for (let i = 0; i < 14; i += 1) {
    let d = Number(body[i]);
    if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return body + ((10 - (sum % 10)) % 10);
};
const badCheck = (code) => code.slice(0, 14) + ((Number(code[14]) + 1) % 10);

const setup = async () => {
  const company = await createTestCompany({ modules: { inventory: true } });
  await createTestChartOfAccounts(company._id);
  const user = await createTestUser({ company });
  const business = company._id;
  const call = (fn, opts = {}) => callController(fn, { user, headers: {}, ...opts });
  const shop = await InvLocation.create({ business, name: "Shop", code: `ISHOP-${++seq}`, type: "retail" });
  const till = await InvTill.create({ business, location: shop._id, name: `ITill ${seq}` });
  const product = (serialKind, extra = {}) => InvProduct.create({
    business, name: `Phone ${++seq}`, sku: `IPH-${seq}`, barcode: `6901234${String(seq).padStart(6, "0")}`,
    sellingPrice: 1000, costPrice: 0, vatRate: 0, serialized: true, serialKind, ...extra,
  });
  const opening = (p, serials) =>
    call(createManualEntry, { body: { location: String(shop._id), product: String(p._id), type: "opening", qty: serials.length, unitCost: 600, serials } });
  const open = async () => (await call(openSession, { body: { till: String(till._id), openingFloat: 1000 } })).payload.data;
  return { business, call, shop, till, product, opening, open };
};

describe("IMEI helpers", () => {
  it("checks the IMEI check digit and splits pairs", () => {
    expect(isImei(imei(1))).toBe(true);
    expect(isImei(badCheck(imei(1)))).toBe(false);
    expect(isImei("12345")).toBe(false);
    expect(splitPair(` ${imei(1)} / ${imei(2)} `)).toEqual([imei(1), imei(2)]);
    expect(splitPair(`${imei(1)}\t${imei(2)}`)).toEqual([imei(1), imei(2)]);
    expect(splitPair(imei(1))).toEqual([imei(1)]);
  });
});

describe("single IMEI", () => {
  it("refuses a wrong check digit, the box barcode and an IMEI already on another product", async () => {
    const t = await setup();
    const p = await t.product("imei");
    await expect(t.opening(p, [badCheck(imei(10))])).rejects.toMatchObject({ status: 400, message: expect.stringContaining("check digit") });
    await expect(t.opening(p, ["12345"])).rejects.toMatchObject({ status: 400, message: expect.stringContaining("not an IMEI") });
    await expect(t.opening(p, [p.barcode])).rejects.toMatchObject({ status: 400, message: expect.stringContaining("own barcode") });
    await t.opening(p, [imei(10)]);
    const other = await t.product("imei");
    await expect(t.opening(other, [imei(10)])).rejects.toMatchObject({ status: 400, message: expect.stringContaining(`already recorded on ${p.name}`) });
  });

  it("a plain serial product refuses its own barcode but takes any other serial", async () => {
    const t = await setup();
    const p = await t.product("serial");
    await expect(t.opening(p, [p.barcode])).rejects.toMatchObject({ status: 400, message: expect.stringContaining("own barcode") });
    await t.opening(p, ["LNV-0001"]);
    expect(await InvSerial.countDocuments({ business: t.business, product: p._id, status: "in_stock" })).toBe(1);
  });
});

describe("dual-SIM phones", () => {
  it("a new phone needs both IMEIs; it is one unit found by either", async () => {
    const t = await setup();
    const p = await t.product("dual_imei");
    await expect(t.opening(p, [imei(20)])).rejects.toMatchObject({ status: 400, message: expect.stringContaining("needs both IMEIs") });
    await expect(t.opening(p, [`${imei(20)}/${imei(20)}`])).rejects.toMatchObject({ message: expect.stringContaining("the same number") });
    await expect(t.opening(p, [`${imei(20)}/${badCheck(imei(21))}`])).rejects.toMatchObject({ message: expect.stringContaining("check digit") });
    // the two IMEIs of one phone listed as two phones
    await expect(t.opening(p, [`${imei(20)}/${imei(21)}`, `${imei(21)}/${imei(20)}`])).rejects.toMatchObject({ status: 400 });

    await t.opening(p, [`${imei(20)}/${imei(21)}`, `${imei(22)} ${imei(23)}`]);
    const units = await InvSerial.find({ business: t.business, product: p._id }).sort({ serial: 1 }).lean();
    expect(units.map((u) => [u.serial, u.serial2])).toEqual([[imei(20), imei(21)], [imei(22), imei(23)]]);

    // IMEI 2 of a phone can't become another phone's IMEI 1
    await expect(t.opening(p, [`${imei(21)}/${imei(24)}`])).rejects.toBeTruthy();
    const other = await t.product("dual_imei");
    await expect(t.opening(other, [`${imei(23)}/${imei(25)}`])).rejects.toMatchObject({ message: expect.stringContaining("already recorded on") });

    // the till finds it by IMEI 2; the in-stock list carries IMEI 2; search and history by IMEI 2
    const hit = (await t.call(serialsInStockAt, { query: { serial: imei(21), location: String(t.shop._id) } })).payload.data;
    expect([hit.serial, hit.serial2]).toEqual([imei(20), imei(21)]);
    const list = (await t.call(serialsInStockAt, { query: { product: String(p._id), location: String(t.shop._id) } })).payload;
    expect(list.seconds[imei(20)]).toBe(imei(21));
    const found = (await t.call(listSerials, { query: { search: imei(23).slice(-6) } })).payload.data;
    expect(found.map((u) => u.serial)).toEqual([imei(22)]);
    const hist = (await t.call(serialHistory, { query: { serial: imei(21) } })).payload.data;
    expect(hist[0].serial).toBe(imei(20));
    expect(hist[0].history.length).toBe(1);

    // sold by IMEI 2: IMEI 1 leaves, and the receipt line keeps both
    const session = await t.open();
    const sale = (await t.call(createSale, { body: { location: String(t.shop._id), session: String(session._id), lines: [{ product: String(p._id), qty: 1, serials: [imei(23)] }], payments: [{ method: "cash", amount: 1000 }] } })).payload.data;
    const doc = await POSSale.findById(sale._id).lean();
    expect(doc.lines[0].serials).toEqual([imei(22)]);
    expect(doc.lines[0].serials2).toEqual([imei(23)]);
    expect((await InvSerial.findOne({ business: t.business, serial: imei(22) }).lean()).status).toBe("sold");
  });

  it("a stock take scanned by IMEI 2 matches the books; legacy stock gets IMEI 2 added later", async () => {
    const t = await setup();
    const p = await t.product("serial");
    await t.opening(p, [imei(30)]); // received before the product was set to two IMEIs
    await t.call(updateProduct, { params: { id: String(p._id) }, body: { serialKind: "dual_imei" } });
    // the old unit still sells / moves on IMEI 1 alone; a new one needs both
    await expect(t.opening(p, [imei(32)])).rejects.toMatchObject({ message: expect.stringContaining("needs both IMEIs") });
    await t.opening(p, [`${imei(32)}/${imei(33)}`]);

    await expect(t.call(setSecondImei, { body: { product: String(p._id), serial: imei(30), serial2: badCheck(imei(31)) } })).rejects.toMatchObject({ status: 400 });
    await expect(t.call(setSecondImei, { body: { product: String(p._id), serial: imei(30), serial2: imei(33) } })).rejects.toMatchObject({ status: 409 });
    await t.call(setSecondImei, { body: { product: String(p._id), serial: imei(30), serial2: imei(31) } });
    expect((await InvSerial.findOne({ business: t.business, serial: imei(30) }).lean()).serial2).toBe(imei(31));

    const take = (await t.call(createStockTake, { body: { location: String(t.shop._id) } })).payload.data;
    await t.call(saveStockTakeCounts, { params: { id: String(take._id) }, body: { serials: { [String(p._id)]: [imei(31), imei(33)] } } });
    const posted = (await t.call(postStockTake, { params: { id: String(take._id) }, body: {} })).payload.data;
    expect(posted.lines.find((l) => String(l.product) === String(p._id)).variance).toBe(0);
    expect(await InvSerial.countDocuments({ business: t.business, product: p._id, status: "in_stock" })).toBe(2);
  });
});

describe("check as you scan", () => {
  it("flags each unit before the delivery is posted", async () => {
    const t = await setup();
    const p = await t.product("dual_imei");
    await t.opening(p, [`${imei(40)}/${imei(41)}`]);
    const sold = await t.product("imei");
    await t.opening(sold, [imei(50)]);
    const session = await t.open();
    await t.call(createSale, { body: { location: String(t.shop._id), session: String(session._id), lines: [{ product: String(sold._id), qty: 1, serials: [imei(50)] }], payments: [{ method: "cash", amount: 1000 }] } });

    const res = (await t.call(checkIncomingSerials, { body: { product: String(p._id), serials: [`${imei(42)}/${imei(43)}`, `${imei(41)}/${imei(40)}`, imei(44), p.barcode] } })).payload.data.results;
    expect(res[0]).toMatchObject({ serial: imei(42), serial2: imei(43), problem: "", warning: "" });
    expect(res[1].problem).toContain("Already in stock at Shop");
    expect(res[2].problem).toContain("needs both IMEIs");
    expect(res[3].problem).toBeTruthy();

    const back = (await t.call(checkIncomingSerials, { body: { product: String(sold._id), serials: [imei(50)] } })).payload.data.results;
    expect(back[0]).toMatchObject({ problem: "" });
    expect(back[0].warning).toContain("Sold");
  });

  it("product unit-number setting is saved and validated", async () => {
    const t = await setup();
    const made = (await t.call(createProduct, { body: { name: `Dual ${++seq}`, sellingPrice: 10, itemType: "serial", serialKind: "dual_imei" } })).payload.data;
    expect(made.serialKind).toBe("dual_imei");
    await expect(t.call(updateProduct, { params: { id: String(made._id) }, body: { serialKind: "triple" } })).rejects.toMatchObject({ status: 400 });
  });
});
