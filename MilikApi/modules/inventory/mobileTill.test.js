// The mobile till (MilikMobile/app/(app)/pos/**) against the server. Imports only the phone's pure helpers:
//  (a) its pricing gives the same cents as the server's posPricing (and the web till's copy);
//  (b) the sale / return / close / cash / void bodies it builds are accepted by the real controllers;
//  (c) quick-cash and the note-and-coin count match the web and the server;
//  (d) the receipt HTML follows Receipt Settings and the paper width.
import { describe, it, expect } from "vitest";
import { callController } from "../../test/callController.js";
import { createTestCompany, createTestUser, createTestChartOfAccounts } from "../../test/factories.js";
import User from "../../models/User.js";
import InvLocation from "./models/InvLocation.js";
import InvProduct from "./models/InvProduct.js";
import InvTill from "./models/InvTill.js";
import InvPOSSettings from "./models/InvPOSSettings.js";
import InvPosPin from "./models/InvPosPin.js";
import POSApprovalUse from "./models/POSApprovalUse.js";
import POSSale from "./models/POSSale.js";
import { createSale, voidSale } from "./controllers/posSalesController.js";
import { openSession, closeSession } from "./controllers/posSessionController.js";
import { cashIn, cashOut, getXRead } from "./controllers/tillMovementsController.js";
import { createReturn } from "./controllers/posReturnsController.js";
import { createManualEntry } from "./controllers/stockMovementsController.js";
import { serialsInStockAt } from "./controllers/serialsController.js";
import { setUserPin, verifyPin } from "./controllers/posPinsController.js";
import { permissionSubject } from "./services/posPins.js";
import { tallyCashCount } from "./services/posBlindClose.js";
import * as serverPricing from "./services/posPricing.js";
import * as webPricing from "../../../MilikClient/src/pages/Inventory/posPricing.js";
import * as webCashCount from "../../../MilikClient/src/pages/Inventory/cashCountMath.js";
import * as mobilePricing from "../../../MilikMobile/utils/posPricing.ts";
import {
  addToCart, approvalNeeded, cashCountRows, cashCountTotal, cashMovementBody, cashierFromVerify, cashierPinExpired, checkoutProblem,
  closeBody, defaultRefunds, emptyDiscount, outgoingPayments, quickCash, returnBody, returnLines, returnProblem, returnTotal,
  saleBody, saleTotals, setLineDiscount, shouldLock, showKraPin, tillVoidBody, tillsByBranch, DEFAULT_METHODS, NOTES, COINS,
  addSerialToCart, setCartSerials, setLineQty, isSerialPos,
} from "../../../MilikMobile/utils/pos.ts";
import { buildReceiptHtml, receiptWidthPt } from "../../../MilikMobile/utils/posReceiptHtml.ts";

const json = (o) => JSON.parse(JSON.stringify(o)); // what axios puts on the wire
// a controller error in the shape axios hands the phone (err.response.status / .data)
const asAxios = (err) => ({ response: { status: err.status || err.statusCode, data: { message: err.message, ...(err.data || {}) } } });
const catchErr = async (p) => { try { await p; } catch (e) { return e; } throw new Error("expected the call to fail"); };

let seq = 0;
const setup = async ({ pricesIncludeVat = false } = {}) => {
  await Promise.all([InvPosPin.init(), POSApprovalUse.init()]);
  const company = await createTestCompany({ modules: { inventory: true } });
  await createTestChartOfAccounts(company._id);
  const user = await createTestUser({ company });
  const business = company._id;
  if (pricesIncludeVat) await InvPOSSettings.create({ business, pricesIncludeVat: true });
  const call = (fn, opts = {}) => callController(fn, { user, headers: {}, ...opts, body: json(opts.body || {}) });
  const shop = await InvLocation.create({ business, name: "Shop", code: `MT-${++seq}`, type: "retail" });
  const till = await InvTill.create({ business, location: shop._id, name: `MTill ${seq}` });
  const product = async (over = {}, stock = 100) => {
    const p = await InvProduct.create({ business, name: `MItem ${++seq}`, sku: `MSKU-${seq}`, sellingPrice: 100, costPrice: 0, vatRate: 0, ...over });
    if (stock) await call(createManualEntry, { body: { location: String(shop._id), product: String(p._id), type: "opening", qty: stock, unitCost: 40 } });
    return p.toObject();
  };
  const session = (await call(openSession, { body: { till: String(till._id), openingFloat: 1000 } })).payload.data;
  return { company, business, user, call, shop, till, product, session };
};

// a mobile cart from products: [product, qty, line discount]
let key = 0;
const cartOf = (rows) => rows.reduce((cart, [p, qty, discount = 0]) => {
  const added = addToCart(cart, { ...p, _id: String(p._id) }, ++key);
  const line = added[added.length - 1];
  return setLineDiscount(added.map((l) => (l._key === line._key ? { ...l, qty } : l)), line._key, discount);
}, []);

const form = (t, totals, over = {}) => ({
  location: String(t.shop._id), session: String(t.session._id), saleLines: totals.saleLines,
  payments: [{ method: "cash", amount: String(totals.grandTotal) }], amountTendered: "",
  customerName: "", customerPhone: "", customerPin: "", notes: "", orderRef: "", ...over,
});

describe("(a) mobile pricing = server pricing", () => {
  const carts = [
    [{ unitPrice: 99.99, qty: 3, discount: 3.33, vatRate: 16 }],
    [{ unitPrice: 0.1, qty: 7, vatRate: 16 }, { unitPrice: 1234.56, qty: 1.5, discount: 10, vatRate: 8 }, { unitPrice: 55, qty: 2, vatRate: 0 }],
    [{ unitPrice: 333.33, qty: 0.333, discount: 0.01, vatRate: 16 }, { unitPrice: 19.99, qty: 13, discount: 1.99, vatRate: 14 }],
    [{ unitPrice: 1, qty: 1, vatRate: 16 }, { unitPrice: 2.5, qty: 4, discount: 2.5, vatRate: 16 }],
  ];
  it("priceLine / priceSale / refundForLine give the same cents, VAT on top and included", () => {
    for (const lines of carts) {
      for (const pricesIncludeVat of [false, true]) {
        const m = mobilePricing.priceSale(lines, { pricesIncludeVat });
        expect(m).toEqual(serverPricing.priceSale(lines, { pricesIncludeVat }));
        expect(m).toEqual(webPricing.priceSale(lines, { pricesIncludeVat }));
        for (const l of m.lines) {
          for (const q of [0.5, 1, l.qty]) {
            const sold = { ...l, qtyReturned: 0, amountReturned: 0, vatReturned: 0 };
            expect(mobilePricing.refundForLine(sold, q)).toEqual(serverPricing.refundForLine(sold, q));
          }
        }
      }
    }
  });

  for (const pricesIncludeVat of [false, true]) {
    it(`a saved sale has exactly the phone's totals (line + bill discount, mixed VAT, ${pricesIncludeVat ? "VAT included" : "VAT on top"})`, async () => {
      const t = await setup({ pricesIncludeVat });
      const a = await t.product({ sellingPrice: 99.99, vatRate: 16 });
      const b = await t.product({ sellingPrice: 1234.56, vatRate: 8 });
      const c = await t.product({ sellingPrice: 55, vatRate: 0, trackStock: false }, 0);
      const cart = cartOf([[a, 3, 3.33], [b, 1.5, 10], [c, 2]]);
      for (const cartDiscount of [emptyDiscount(), { type: "percent", value: "7.5" }, { type: "amount", value: "123.45" }]) {
        const totals = saleTotals(cart, cartDiscount, pricesIncludeVat);
        const { statusCode, payload } = await t.call(createSale, { body: saleBody(form(t, totals)) });
        expect(statusCode).toBe(201);
        const sale = payload.data;
        expect(sale.grandTotal).toBe(totals.grandTotal);
        expect(sale.totalVat).toBe(totals.totalVat);
        expect(sale.totalDiscount).toBe(totals.totalDiscount);
        expect(sale.subtotal).toBe(totals.subtotal);
        sale.lines.forEach((l, i) => expect(l.lineTotal).toBe(totals.priced.lines[i].lineTotal));
      }
    });
  }
});

describe("(b) the phone's bodies are accepted by the real controllers", () => {
  it("split payment with change, credit needs a name, M-Pesa needs its code", async () => {
    const t = await setup();
    const p = await t.product({ sellingPrice: 250, vatRate: 16 });
    const totals = saleTotals(cartOf([[p, 2]]), emptyDiscount(), false); // 580
    const payments = [{ method: "mpesa", amount: "300", ref: "qk12ab34cd" }, { method: "cash", amount: "280" }];
    expect(checkoutProblem({ cartCount: 1, payments, grandTotal: totals.grandTotal, customerName: "", methods: DEFAULT_METHODS })).toBe("");
    expect(checkoutProblem({ cartCount: 1, payments: [{ method: "mpesa", amount: "580" }], grandTotal: 580, customerName: "", methods: DEFAULT_METHODS }))
      .toMatch(/M-Pesa Code/);
    expect(checkoutProblem({ cartCount: 1, payments: [{ method: "credit", amount: "580" }], grandTotal: 580, customerName: " ", methods: DEFAULT_METHODS }))
      .toMatch(/customer's name/);
    // customer hands over 500 cash for the 280 → change 220, added to the cash line on the wire
    expect(outgoingPayments(payments, "800")).toEqual([{ method: "mpesa", amount: 300, ref: "qk12ab34cd" }, { method: "cash", amount: 500 }]);
    const sale = (await t.call(createSale, { body: saleBody(form(t, totals, { payments, amountTendered: "800", orderRef: "Table 4", notes: "no ice", customerName: "Wanjiku", customerPhone: "0712345678" })) })).payload.data;
    expect(sale.change).toBe(220);
    expect(sale.payments.map((x) => [x.method, x.amount])).toEqual([["mpesa", 300], ["cash", 280]]);
    expect(sale.notes).toBe("no ice | Ref: Table 4");
    expect(sale.customerName).toBe("Wanjiku");
  });

  it("a cashier's price change gets APPROVAL_REQUIRED the phone understands, then goes through with the manager token", async () => {
    const t = await setup();
    const p = await t.product({ sellingPrice: 100 });
    const cashierReq = await createTestUser({
      company: t.company, adminAccess: false, surname: "Jane", otherNames: "Cashier", moduleAccess: { inventory: "View only" },
      permissions: { "pos-terminal": { view: true, sell: true }, "pos-sessions": { view: true, open: true } },
    });
    const cashier = permissionSubject(await User.findById(cashierReq._id).lean());
    await t.call(setUserPin, { params: { userId: String(t.user._id) }, body: { pin: "8305" } });
    await t.call(setUserPin, { params: { userId: String(cashier._id) }, body: { pin: "4719" } });

    // the cashier signs in with their PIN on a phone signed in as the manager
    const signIn = (await t.call(verifyPin, { body: { pin: "4719", purpose: "cashier" } })).payload.data;
    const c = cashierFromVerify(signIn, 1000);
    expect(c).toMatchObject({ token: signIn.token, name: "Jane Cashier" });
    expect(c.expiresAt).toBe(1000 + signIn.expiresIn * 1000);
    expect(shouldLock(c, 1000, 5, 1000 + 5 * 60000)).toBe(true);
    expect(shouldLock(c, 1000, 0, 1000 + 60 * 60000)).toBe(false);

    const cart = cartOf([[p, 1]]).map((l) => ({ ...l, unitPrice: 80 }));
    const totals = saleTotals(cart, emptyDiscount(), false);
    const err = await catchErr(t.call(createSale, { body: saleBody(form(t, totals), { cashierToken: c.token }) }));
    expect(approvalNeeded(asAxios(err))).toBe("override");
    expect(cashierPinExpired(asAxios(err))).toBe(false);

    // the manager types their PIN on the same phone (approvals are tied to the phone's signed-in account)
    const approval = (await t.call(verifyPin, { body: { pin: "8305", purpose: "approve", action: "override" } })).payload.data;
    const sale = (await t.call(createSale, { body: saleBody(form(t, totals), { cashierToken: c.token, approvalToken: approval.token }) })).payload.data;
    expect(sale.grandTotal).toBe(80);
    expect(String(sale.cashier)).toBe(String(cashier._id));

    // a bad cashier token: the phone locks
    const expired = await catchErr(t.call(createSale, { body: saleBody(form(t, saleTotals(cartOf([[p, 1]]), emptyDiscount(), false)), { cashierToken: "nope" }) }));
    expect(cashierPinExpired(asAxios(expired))).toBe(true);
  });

  it("return (part damaged) and void bodies", async () => {
    const t = await setup();
    const p = await t.product({ sellingPrice: 99.99, vatRate: 16 });
    const q = await t.product({ sellingPrice: 40 });
    const totals = saleTotals(cartOf([[p, 3, 3.33], [q, 2]]), emptyDiscount(), false);
    const sale = (await t.call(createSale, { body: saleBody(form(t, totals)) })).payload.data;
    const full = json(await POSSale.findById(sale._id).lean());

    const qty = { [full.lines[0]._id]: "1", [full.lines[1]._id]: "5" }; // more than sold → capped at 2
    const lines = returnLines(full, qty);
    expect(lines[1].q).toBe(2);
    const total = returnTotal(lines);
    const refunds = defaultRefunds(full, total);
    expect(refunds).toEqual([{ method: "cash", amount: String(total), ref: "" }]);
    expect(returnProblem({ lines, reason: "", refunds, total, needsTill: true, till: String(t.session._id) })).toMatch(/reason/);
    const body = returnBody({ saleId: full._id, lines, damaged: { [full.lines[1]._id]: true }, refunds, session: String(t.session._id), reason: " Wrong size " });
    expect(body.lines).toEqual([{ saleLine: full.lines[0]._id, qty: 1, restock: true }, { saleLine: full.lines[1]._id, qty: 2, restock: false }]);
    const ret = await t.call(createReturn, { body });
    expect(ret.statusCode).toBe(201);
    expect(ret.payload.data.totalRefund).toBe(total);

    // a whole sale voided from the till
    const other = (await t.call(createSale, { body: saleBody(form(t, saleTotals(cartOf([[q, 1]]), emptyDiscount(), false))) })).payload.data;
    const v = await t.call(voidSale, { params: { id: String(other._id) }, body: tillVoidBody("  Wrong item ") });
    expect(v.payload.data.status).toBe("voided");
    expect(v.payload.data.voidReason).toBe("Wrong item");
  });

  it("serial products: pick / scan units, sale sends them, receipt prints S/N, return ticks the units", async () => {
    const t = await setup();
    const p = await t.product({ sellingPrice: 20000, serialized: true }, 0);
    await t.call(createManualEntry, { body: { location: String(t.shop._id), type: "opening", lines: [{ product: String(p._id), qty: 3, unitCost: 15000, serials: ["SN-A", "SN-B", "SN-C"] }] } });
    const pos = { ...p, _id: String(p._id) };
    expect(isSerialPos(pos)).toBe(true);

    // the till's picker list, and a scanned IMEI found on the shelf here
    const list = (await t.call(serialsInStockAt, { query: { product: String(p._id), location: String(t.shop._id) } })).payload.data;
    expect(list).toEqual(["SN-A", "SN-B", "SN-C"]);
    const scanned = (await t.call(serialsInStockAt, { query: { serial: "sn-c", location: String(t.shop._id) } })).payload.data;
    expect(scanned.serial).toBe("SN-C");

    let cart = setCartSerials([], pos, ["sn-a"], ++key);
    cart = addSerialToCart(cart, pos, scanned.serial, ++key);
    cart = addSerialToCart(cart, pos, "SN-C", ++key); // twice: ignored
    expect(cart).toHaveLength(1);
    expect(cart[0]).toMatchObject({ qty: 2, serials: ["SN-A", "SN-C"] });
    expect(setLineQty(cart, cart[0]._key, 5)[0].qty).toBe(2); // the units set the quantity
    const totals = saleTotals(cart, emptyDiscount(), false);
    expect(totals.saleLines[0].serials).toEqual(["SN-A", "SN-C"]);
    const sale = (await t.call(createSale, { body: saleBody(form(t, totals)) })).payload.data;
    const full = json(await POSSale.findById(sale._id).lean());
    expect(full.lines[0].serials).toEqual(["SN-A", "SN-C"]);

    const html = buildReceiptHtml(full, {}, { settings: { receiptPaper: "58" } });
    expect(html).toContain("S/N: SN-A, SN-C");

    // return one of the two: the ticked unit is the quantity
    const lines = returnLines(full, {}, { [full.lines[0]._id]: ["SN-C"] });
    expect(lines[0]).toMatchObject({ q: 1, picked: ["SN-C"], available: ["SN-A", "SN-C"] });
    const body = returnBody({ saleId: full._id, lines, damaged: {}, refunds: defaultRefunds(full, returnTotal(lines)), session: String(t.session._id), reason: "Faulty" });
    expect(body.lines[0]).toEqual({ saleLine: full.lines[0]._id, qty: 1, restock: true, serials: ["SN-C"] });
    expect((await t.call(createReturn, { body })).statusCode).toBe(201);
    const back = (await t.call(serialsInStockAt, { query: { product: String(p._id), location: String(t.shop._id) } })).payload.data;
    expect(back.sort()).toEqual(["SN-B", "SN-C"]);
  });

  it("cash in / out with an account choice, X-read, close on the note-and-coin count", async () => {
    const t = await setup();
    const p = await t.product({ sellingPrice: 100, trackStock: false }, 0);
    await t.call(createSale, { body: saleBody(form(t, saleTotals(cartOf([[p, 2]]), emptyDiscount(), false))) }); // +200 cash
    const id = String(t.session._id);
    expect((await t.call(cashIn, { params: { id }, body: cashMovementBody({ amount: 300, reason: "Top-up", account: "" }) })).statusCode).toBe(201);
    expect((await t.call(cashOut, { params: { id }, body: cashMovementBody({ amount: 50, reason: "Bread", account: "" }) })).statusCode).toBe(201);
    const x = (await t.call(getXRead, { params: { id } })).payload.data.summary;
    expect(x.expectedCash).toBe(1450);

    const count = { 1000: "1", 200: "2", 20: "2", 5: "", 1: "0.7" }; // 1,440 → 10 short
    const body = closeBody({ byTotal: false, total: "", count, notes: " torn note " });
    expect(body).toEqual({ cashCount: [{ denom: 1000, qty: 1 }, { denom: 200, qty: 2 }, { denom: 20, qty: 2 }], notes: "torn note" });
    const closed = (await t.call(closeSession, { params: { id }, body })).payload.data;
    expect(closed.closingFloat).toBe(1440);
    expect(closed.cashVariance).toBe(-10);
    expect(closeBody({ byTotal: true, total: "1440.5", count })).toEqual({ closingFloat: 1440.5 });
  });
});

describe("(c) quick cash and the drawer count match the web and the server", () => {
  it("quickCash: the next round notes above the total, at most four", () => {
    expect(quickCash(0)).toEqual([]);
    expect(quickCash(232)).toEqual([250, 300, 500, 1000]);
    expect(quickCash(500)).toEqual([1000, 2000, 5000]); // an exact round total: only the bigger notes
    expect(quickCash(1249.5)).toEqual([1250, 1300, 1500, 2000]);
    expect(quickCash(5000)).toEqual([]);
    expect(quickCash(4870)).toEqual([4900, 5000]);
  });
  it("cash count rows and total are the web's and the server's", () => {
    expect(NOTES).toEqual(webCashCount.NOTES);
    expect(COINS).toEqual(webCashCount.COINS);
    for (const count of [{}, { 1000: "3", 50: "1", 1: "9" }, { 500: 2.9, 40: "-1", 10: "abc", 5: "4" }]) {
      expect(cashCountRows(count)).toEqual(webCashCount.cashCountRows(count));
      expect(cashCountTotal(count)).toBe(webCashCount.cashCountTotal(count));
      expect(cashCountTotal(count)).toBe(tallyCashCount(cashCountRows(count)).total);
    }
  });
});

describe("(d) receipt HTML follows Receipt Settings", () => {
  const sale = {
    _id: "s1", receiptNumber: "RCP-0007", createdAt: "2026-12-29T09:05:00.000Z", pricesIncludeVat: false,
    cashier: { name: "Jane Cashier" }, location: { name: "Shop" }, customerName: "A <b>", customerPin: "A123456789B",
    lines: [
      { _id: "l1", productName: "Soda", qty: 2, discount: 5, lineTotal: 104.4, vatRate: 16, vatAmount: 14.4 },
      { _id: "l2", productName: "Bread", qty: 1, discount: 0, lineTotal: 54, vatRate: 8, vatAmount: 4 },
    ],
    payments: [{ method: "mpesa", amount: 100 }, { method: "cash", amount: 58.4 }],
    subtotal: 150, totalDiscount: 10, totalVat: 18.4, grandTotal: 158.4, change: 41.6,
    etims: { status: "sent", invoiceNumber: "CU-1", receiptSignature: "SIG" },
  };
  const company = { companyName: "Abri Shop", phone: "0700000000", taxPIN: "P051234567X", town: "Nairobi" };

  it("80mm with header, footer, cashier, VAT per rate, change on the cash line, eTIMS", () => {
    const html = buildReceiptHtml(sale, company, { tillName: "Till 1", settings: { receiptHeader: "Open 7 days\nKimathi St", receiptFooter: "Karibu tena" } });
    expect(html).toContain("size: 80mm auto");
    expect(html).toContain("<div class=\"biz-sub\">Open 7 days</div><div class=\"biz-sub\">Kimathi St</div>");
    expect(html).toContain("Karibu tena");
    expect(html).not.toContain("Thank you for your business!");
    expect(html).toContain("Jane Cashier");
    expect(html).toMatch(/VAT 16%<\/td><td class="r text-muted">14\.40/);
    expect(html).toMatch(/VAT 8%<\/td><td class="r text-muted">4\.00/);
    expect(html).toMatch(/Cash<\/td>\s*<td class="r">100\.00/); // 58.40 kept + 41.60 change = what was handed over
    expect(html).toContain("CU invoice no:</span> CU-1");
    expect(html).toContain("A &lt;b&gt;");
    expect(html).toContain("Till</td><td class=\"r\">Till 1");
    expect(receiptWidthPt({ receiptPaper: "80" })).toBe(227);
  });

  it("58mm, no cashier, one VAT total, default footer", () => {
    const html = buildReceiptHtml({ ...sale, etims: null }, company, { settings: { receiptPaper: "58", showCashierName: false, showVATBreakdown: false } });
    expect(html).toContain("size: 58mm auto");
    expect(html).toContain("width: 52mm");
    expect(html).not.toContain("Jane Cashier");
    expect(html).not.toContain("VAT 16%");
    expect(html).toMatch(/>VAT<\/td><td class="r text-muted">18\.40/);
    expect(html).toContain("Thank you for your business!");
    expect(html).not.toContain("KRA eTIMS");
    expect(receiptWidthPt({ receiptPaper: "58" })).toBe(164);
  });

  it("small helpers: eTIMS PIN field, tills by branch", () => {
    expect(showKraPin({ kraETIMSEnabled: true, etimsCompany: { enabled: true } })).toBe(true);
    expect(showKraPin({ kraETIMSEnabled: true, etimsCompany: { enabled: false } })).toBe(false);
    expect(tillsByBranch([{ _id: "1", name: "T1", location: { _id: "a", name: "CBD" } }, { _id: "2", name: "T2", location: { _id: "a", name: "CBD" } }, { _id: "3", name: "T3" }]))
      .toEqual([{ branch: "CBD", tills: [expect.objectContaining({ _id: "1" }), expect.objectContaining({ _id: "2" })] }, { branch: "Other", tills: [expect.objectContaining({ _id: "3" })] }]);
  });
});
