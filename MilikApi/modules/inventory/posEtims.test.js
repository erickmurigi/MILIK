// KRA eTIMS on the till: sales → KRA invoices, refunds / voids → credit notes, offline-safe retries.
// Runs on the in-memory replica set; KRA is a fake provider (never a real endpoint).
import { describe, it, expect, vi, beforeEach } from "vitest";

// The machine running tests can be slow: wait long enough for the fake KRA by default; the "slow KRA"
// test shortens it.
const LONG_WAIT = "15000";
vi.hoisted(() => { process.env.POS_ETIMS_WAIT_MS = "15000"; });

const kra = vi.hoisted(() => ({ mode: "ok", delayMs: 0, calls: [], rcptNo: 100 }));
vi.mock("../clients/services/etimsOscuProvider.js", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    createOscuProvider: () => ({
      initialize: async () => ({ resultCd: "000", data: { info: {} } }),
      testConnection: async () => ({ resultCd: "000" }),
      saveSales: async (payload) => {
        kra.calls.push(payload);
        if (kra.delayMs) await new Promise((r) => setTimeout(r, kra.delayMs));
        if (kra.mode === "down") throw Object.assign(new Error("connect ETIMEDOUT"), { code: "ETIMEDOUT" });
        kra.rcptNo += 1;
        return { resultCd: "000", resultMsg: "It is succeeded", data: { rcptNo: kra.rcptNo, intrlData: `INTRL${kra.rcptNo}`, rcptSign: `SIGN${kra.rcptNo}`, sdcId: "KRACU0100000001" } };
      },
    }),
  };
});

import { callController } from "../../test/callController.js";
import { createTestCompany, createTestUser, createTestChartOfAccounts } from "../../test/factories.js";
import InvLocation from "./models/InvLocation.js";
import InvProduct from "./models/InvProduct.js";
import InvTill from "./models/InvTill.js";
import InvPOSSettings from "./models/InvPOSSettings.js";
import POSSale from "./models/POSSale.js";
import POSReturn from "./models/POSReturn.js";
import ClientEtimsSettings from "../clients/models/ClientEtimsSettings.js";
import EtimsSubmission from "../clients/models/EtimsSubmission.js";
import { createSale, voidSale, listSales } from "./controllers/posSalesController.js";
import { openSession } from "./controllers/posSessionController.js";
import { createReturn } from "./controllers/posReturnsController.js";
import { getSaleEtims, resendSaleEtims } from "./controllers/posEtimsController.js";
import { getPOSSettings } from "./controllers/posSettingsController.js";
import { processEtimsRetries } from "../clients/services/etimsService.js";

vi.setConfig({ testTimeout: 120000 }); // each test builds a company + chart of accounts; slow machines need it

let seq = 0;
const later = (ms = 10 * 60000) => new Date(Date.now() + ms);
const waitFor = async (check, ms = 3000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return false;
};

const setup = async ({ companyEtims = true, tillEtims = true, maxAttempts = 6 } = {}) => {
  const company = await createTestCompany({ modules: { inventory: true } });
  await createTestChartOfAccounts(company._id);
  const user = await createTestUser({ company });
  const business = company._id;
  const call = (fn, opts = {}) => callController(fn, { user, headers: {}, ...opts });
  await ClientEtimsSettings.create({ business, enabled: companyEtims, environment: "sandbox", kraPin: "P051234567X", branchId: "00", deviceSerial: "DVC-1", maxAttempts });
  // these figures price VAT on top (new companies default to VAT-inclusive shelf prices)
  await InvPOSSettings.create({ business, kraETIMSEnabled: tillEtims, pricesIncludeVat: false });
  const shop = await InvLocation.create({ business, name: "Shop", code: `ESHOP-${++seq}`, type: "retail" });
  const till = await InvTill.create({ business, location: shop._id, name: `ETill ${seq}` });
  const product = (over = {}) => InvProduct.create({ business, name: `EItem ${++seq}`, sku: `ESKU-${seq}`, sellingPrice: 100, costPrice: 0, vatRate: 16, trackStock: false, ...over });
  const session = (await call(openSession, { body: { till: String(till._id), openingFloat: 1000 } })).payload.data;
  const sell = async (lines, payments, extra = {}) =>
    (await call(createSale, { body: { location: String(shop._id), session: String(session._id), lines, payments, ...extra } })).payload.data;
  return { business, call, product, session, sell };
};

beforeEach(() => { kra.mode = "ok"; kra.delayMs = 0; kra.calls.length = 0; process.env.POS_ETIMS_WAIT_MS = LONG_WAIT; });

describe("POS KRA eTIMS", () => {
  it("sends a completed sale to KRA and puts the KRA invoice on the sale", async () => {
    const t = await setup();
    const p = await t.product();
    const sale = await t.sell([{ product: String(p._id), qty: 2 }], [{ method: "cash", amount: 300 }], { customerName: "Wanjiku", customerPin: "a123456789b" });

    expect(sale.customerPin).toBe("A123456789B");
    expect(sale.etims.status).toBe("sent");
    expect(sale.etims.invoiceNumber).toMatch(/^KRACU0100000001\/\d+$/);
    expect(sale.etims.receiptSignature).toMatch(/^SIGN/);
    expect(sale.etims.qrUrl).toContain("P051234567X00SIGN");

    expect(kra.calls).toHaveLength(1);
    const payload = kra.calls[0];
    expect(payload).toMatchObject({ rcptTyCd: "S", orgInvcNo: 0, custTin: "A123456789B", custNm: "Wanjiku", pmtTyCd: "01", totItemCnt: 1 });
    expect(payload.totAmt).toBe(sale.grandTotal);
    expect(payload.taxAmtB).toBe(sale.totalVat);

    const row = await EtimsSubmission.findOne({ business: t.business, documentType: "pos_sale", documentId: sale._id }).lean();
    expect(row).toMatchObject({ status: "submitted", documentNumber: sale.receiptNumber });
    const stored = await POSSale.findById(sale._id).lean();
    expect(stored.etims.status).toBe("sent");

    // the receipt endpoint draws the QR code
    const receipt = (await t.call(getSaleEtims, { params: { id: String(sale._id) } })).payload.data;
    expect(receipt.qrSvg.startsWith("<svg")).toBe(true);
    expect(receipt.etims.invoiceNumber).toBe(stored.etims.invoiceNumber);
  });

  it("rejects a badly formed customer KRA PIN", async () => {
    const t = await setup();
    const p = await t.product();
    await expect(t.sell([{ product: String(p._id), qty: 1 }], [{ method: "cash", amount: 200 }], { customerPin: "12345" })).rejects.toMatchObject({ status: 400 });
  });

  it("KRA down: the sale still goes through, eTIMS stays pending and the retry job sends it", async () => {
    const t = await setup();
    const p = await t.product();
    kra.mode = "down";
    const sale = await t.sell([{ product: String(p._id), qty: 1 }], [{ method: "mpesa", amount: 116, ref: `QX${Date.now()}` }]);
    expect(sale.status).toBe("completed");
    expect(sale.etims.status).toBe("pending");
    expect(sale.etims.error).toContain("ETIMEDOUT");
    expect(await POSSale.countDocuments({ _id: sale._id })).toBe(1);

    kra.mode = "ok";
    const result = await processEtimsRetries({ now: later() });
    expect(result.submitted).toBeGreaterThanOrEqual(1);
    const after = await POSSale.findById(sale._id).lean();
    expect(after.etims.status).toBe("sent");
    expect(after.etims.attempts).toBe(2);
    // same invoice number on the retry, and M-Pesa is mobile money
    expect(kra.calls[0].invcNo).toBe(kra.calls[1].invcNo);
    expect(kra.calls[1].pmtTyCd).toBe("06");
  });

  it("KRA slow: the till answers pending without waiting, the send finishes in the background", async () => {
    const t = await setup();
    const p = await t.product();
    kra.delayMs = 4000;
    process.env.POS_ETIMS_WAIT_MS = "200";
    const sale = await t.sell([{ product: String(p._id), qty: 1 }], [{ method: "cash", amount: 116 }]);
    expect(sale.status).toBe("completed");
    expect(sale.etims.status).toBe("pending");
    expect(await waitFor(async () => (await POSSale.findById(sale._id).lean()).etims?.status === "sent", 15000)).toBe(true);
  });

  it("a refund becomes a KRA credit note against the original invoice", async () => {
    const t = await setup();
    const p = await t.product();
    const sale = await t.sell([{ product: String(p._id), qty: 2 }], [{ method: "cash", amount: 232 }]);
    expect(sale.etims.status).toBe("sent");

    const res = await t.call(createReturn, { body: { sale: String(sale._id), lines: [{ saleLine: String(sale.lines[0]._id), qty: 1, restock: true }], refunds: [{ method: "cash", amount: 116 }], session: String(t.session._id), reason: "Wrong size" } });
    expect(res.statusCode).toBe(201);
    const original = await EtimsSubmission.findOne({ documentType: "pos_sale", documentId: sale._id }).lean();
    expect(original.etimsInvoiceNo).toBeTruthy();
    expect(res.payload.data.etims.status).toBe("sent");

    const note = kra.calls[1];
    expect(note).toMatchObject({ rcptTyCd: "R", orgInvcNo: original.etimsInvoiceNo, rfdRsnCd: "06", remark: "Wrong size" });
    expect(note.totAmt).toBe(116);
    expect(note.taxAmtB).toBe(16);
    expect(note.invcNo).not.toBe(original.etimsInvoiceNo);
    const ret = await POSReturn.findById(res.payload.data._id).lean();
    expect(ret.etims.status).toBe("sent");
  });

  it("a refund made while the original is still waiting for KRA waits, then follows it", async () => {
    const t = await setup();
    const p = await t.product();
    kra.mode = "down";
    const sale = await t.sell([{ product: String(p._id), qty: 1 }], [{ method: "cash", amount: 116 }]);
    const res = await t.call(createReturn, { body: { sale: String(sale._id), lines: [{ saleLine: String(sale.lines[0]._id), qty: 1, restock: true }], refunds: [{ method: "cash", amount: 116 }], session: String(t.session._id), reason: "Faulty" } });
    expect(res.statusCode).toBe(201);
    expect(res.payload.data.etims.status).toBe("pending");

    kra.mode = "ok";
    await processEtimsRetries({ now: later(60 * 60000) });
    const types = kra.calls.filter((c) => c.tin).map((c) => c.rcptTyCd);
    expect(types.slice(-2)).toEqual(["S", "R"]);
    expect((await POSSale.findById(sale._id).lean()).etims.status).toBe("sent");
    expect((await POSReturn.findById(res.payload.data._id).lean()).etims.status).toBe("sent");
  });

  it("a void becomes a credit note for the whole sale", async () => {
    const t = await setup();
    const p = await t.product();
    const sale = await t.sell([{ product: String(p._id), qty: 3 }], [{ method: "cash", amount: 348 }]);
    const res = await t.call(voidSale, { params: { id: String(sale._id) }, body: { voidReason: "Rang up twice" } });
    expect(res.payload.data.etimsVoid.status).toBe("sent");
    const note = kra.calls[1];
    expect(note).toMatchObject({ rcptTyCd: "R", orgInvcNo: kra.calls[0].invcNo, rfdRsnCd: "13" });
    expect(note.totAmt).toBe(sale.grandTotal);
    const stored = await POSSale.findById(sale._id).lean();
    expect(stored.etims.status).toBe("sent");
    expect(stored.etimsVoid.status).toBe("sent");
  });

  it("a sale voided before KRA ever received it is never reported", async () => {
    const t = await setup();
    const p = await t.product();
    kra.mode = "down";
    const sale = await t.sell([{ product: String(p._id), qty: 1 }], [{ method: "cash", amount: 116 }]);
    kra.mode = "ok";
    const res = await t.call(voidSale, { params: { id: String(sale._id) }, body: { voidReason: "Mistake" } });
    expect(res.payload.data.etims.status).toBe("cancelled");
    expect(await EtimsSubmission.countDocuments({ documentType: "pos_void", documentId: sale._id })).toBe(0);
    await processEtimsRetries({ now: later() });
    expect(kra.calls).toHaveLength(1); // only the first failed attempt
  });

  it("eTIMS off (company or till): nothing is queued or sent", async () => {
    for (const opts of [{ tillEtims: false }, { companyEtims: false }]) {
      const t = await setup(opts);
      const p = await t.product();
      const sale = await t.sell([{ product: String(p._id), qty: 1 }], [{ method: "cash", amount: 116 }]);
      expect(sale.etims).toBeUndefined();
      expect(await EtimsSubmission.countDocuments({ business: t.business })).toBe(0);
    }
    expect(kra.calls).toHaveLength(0);
  });

  it("maps tax categories: 16% → B, 0% zero-rated → C, 0% exempt → A", async () => {
    const t = await setup();
    const std = await t.product({ vatRate: 16 });
    const zero = await t.product({ vatRate: 0, vatType: "zero_rated", sellingPrice: 50 });
    const exempt = await t.product({ vatRate: 0, sellingPrice: 30 });
    const sale = await t.sell(
      [{ product: String(std._id), qty: 1 }, { product: String(zero._id), qty: 2 }, { product: String(exempt._id), qty: 1 }],
      [{ method: "cash", amount: 1000 }]
    );
    expect(sale.etims.status).toBe("sent");
    const payload = kra.calls[0];
    expect(payload.itemList.map((i) => i.taxTyCd)).toEqual(["B", "C", "A"]);
    expect(payload).toMatchObject({ taxblAmtB: 116, taxAmtB: 16, taxblAmtC: 100, taxAmtC: 0, taxblAmtA: 30, taxAmtA: 0, totAmt: 246, totTaxAmt: 16 });
  });

  it("Resend to KRA sends a sale whose automatic retries ran out; Sales History filters by eTIMS status", async () => {
    const t = await setup({ maxAttempts: 1 });
    const p = await t.product();
    kra.mode = "down";
    const sale = await t.sell([{ product: String(p._id), qty: 1 }], [{ method: "cash", amount: 116 }]);
    expect(sale.etims.status).toBe("failed"); // one attempt allowed, so no automatic retry

    const failedList = (await t.call(listSales, { query: { etims: "attention" } })).payload;
    expect(failedList.data.map((s) => String(s._id))).toContain(String(sale._id));

    kra.mode = "ok";
    const res = await t.call(resendSaleEtims, { params: { id: String(sale._id) } });
    expect(res.payload.data.etims.status).toBe("sent");
    expect(res.payload.message).toBe("Sent to KRA");
    const sentList = (await t.call(listSales, { query: { etims: "attention" } })).payload;
    expect(sentList.data).toHaveLength(0);

    const settings = (await t.call(getPOSSettings)).payload.data;
    expect(settings.etimsCompany).toMatchObject({ configured: true, enabled: true, kraPin: "P051234567X" });
    expect(settings.etimsCompany.cmcKeyEncrypted).toBeUndefined();
  });
});
