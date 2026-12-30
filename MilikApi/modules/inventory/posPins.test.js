// Till PINs + manager PIN approvals. Runs on the in-memory replica set.
import { describe, it, expect } from "vitest";
import { callController } from "../../test/callController.js";
import { createTestCompany, createTestUser, createTestChartOfAccounts } from "../../test/factories.js";
import User from "../../models/User.js";
import AuditLog from "../../models/AuditLog.js";
import InvLocation from "./models/InvLocation.js";
import InvProduct from "./models/InvProduct.js";
import InvTill from "./models/InvTill.js";
import InvPosPin from "./models/InvPosPin.js";
import POSApprovalUse from "./models/POSApprovalUse.js";
import POSSale from "./models/POSSale.js";
import { createSale, voidSale } from "./controllers/posSalesController.js";
import { openSession, closeSession } from "./controllers/posSessionController.js";
import { getXRead } from "./controllers/tillMovementsController.js";
import { createManualEntry } from "./controllers/stockMovementsController.js";
import { createReturn } from "./controllers/posReturnsController.js";
import { listPins, setUserPin, verifyPin, removeUserPin } from "./controllers/posPinsController.js";
import { requirePosRight, permissionSubject, assertGoodPin } from "./services/posPins.js";

let seq = 0;

// Runs route middlewares then the controller, the way Express would.
const route = (middlewares, handler) => async (req, res, next) => {
  for (const mw of middlewares) {
    let passed = false;
    let failure = null;
    await mw(req, res, (err) => { passed = true; failure = err || null; });
    if (failure) return next(failure);
    if (!passed) return undefined;
  }
  return handler(req, res, next);
};

const setup = async () => {
  await Promise.all([InvPosPin.init(), POSApprovalUse.init()]);
  const company = await createTestCompany({ modules: { inventory: true } });
  await createTestChartOfAccounts(company._id);
  const business = company._id;
  const manager = await createTestUser({ company });
  // A cashier: may sell, nothing else.
  const cashierReqUser = await createTestUser({
    company, adminAccess: false, surname: "Jane", otherNames: "Cashier", moduleAccess: { inventory: "View only" },
    permissions: { "pos-terminal": { view: true, sell: true }, "pos-sessions": { view: true, open: true } },
  });
  const cashierUser = permissionSubject(await User.findById(cashierReqUser._id).lean());
  const asManager = (fn, opts = {}) => callController(fn, { user: manager, headers: {}, ...opts });
  const asCashier = (fn, opts = {}) => callController(fn, { user: cashierUser, headers: {}, ...opts });

  const shop = await InvLocation.create({ business, name: "Shop", code: `PSHOP-${++seq}`, type: "retail" });
  const till = await InvTill.create({ business, location: shop._id, name: `PTill ${seq}` });
  const product = await InvProduct.create({ business, name: `PItem ${++seq}`, sku: `PSKU-${seq}`, sellingPrice: 100, costPrice: 0, vatRate: 0 });
  await asManager(createManualEntry, { body: { location: String(shop._id), product: String(product._id), type: "opening", qty: 50, unitCost: 40 } });
  const session = (await asManager(openSession, { body: { till: String(till._id), openingFloat: 1000 } })).payload.data;
  const saleBody = (extra = {}, line = {}) => ({
    location: String(shop._id), session: String(session._id),
    lines: [{ product: String(product._id), qty: 1, ...line }], payments: [{ method: "cash", amount: 100 }], ...extra,
  });
  const setPin = (userId, pin, as = asManager) => as(setUserPin, { params: { userId: String(userId) }, body: { pin } });
  const verify = (body, as = asManager) => as(verifyPin, { body });
  return { business, manager, cashierUser, asManager, asCashier, session, saleBody, setPin, verify, product };
};

describe("till PINs", () => {
  it("weak PINs are refused", () => {
    for (const bad of ["1111", "1234", "0000", "4321", "1212", "9876", "123", "12a4", "1234567", "2580"]) {
      expect(() => assertGoodPin(bad)).toThrow();
    }
    expect(assertGoodPin("4719")).toBe("4719");
    expect(assertGoodPin("830152")).toBe("830152");
  });

  it("a manager sets a PIN; the list never shows hashes; a PIN can't be shared or too easy", async () => {
    const t = await setup();
    const res = await t.setPin(t.cashierUser._id, "4719");
    expect(res.statusCode).toBe(200);
    const list = (await t.asManager(listPins)).payload.data;
    const row = list.find((r) => r.userId === t.cashierUser._id);
    expect(row.hasPin).toBe(true);
    expect(row.canSell).toBe(true);
    // cash out follows "open a session" until it is set on its own
    expect(row.approves).toEqual(["cashout"]);
    expect(JSON.stringify(list)).not.toMatch(/pinHash|pinKey/);
    expect(list.find((r) => r.userId === t.manager._id).hasPin).toBe(false);

    await expect(t.setPin(t.manager._id, "4719")).rejects.toMatchObject({ status: 409, message: "That PIN is taken, choose another" });
    await expect(t.setPin(t.manager._id, "1234")).rejects.toMatchObject({ status: 400 });
    expect(await InvPosPin.countDocuments({ business: t.business })).toBe(1);

    // a cashier can't set (or learn) the manager's PIN
    await expect(t.setPin(t.manager._id, "5820", t.asCashier)).rejects.toMatchObject({ status: 403 });
    await t.asManager(removeUserPin, { params: { userId: t.cashierUser._id } });
    expect(await InvPosPin.countDocuments({ business: t.business })).toBe(0);
  });

  it("verify finds the person by PIN; wrong PINs lock after 5 tries", async () => {
    const t = await setup();
    await t.setPin(t.cashierUser._id, "4719");
    const ok = (await t.verify({ pin: "4719", purpose: "cashier" })).payload.data;
    expect(ok.userId).toBe(t.cashierUser._id);
    expect(ok.name).toBe("Jane Cashier");
    expect(ok.token).toBeTruthy();

    // a cashier PIN can't approve anything
    await expect(t.verify({ pin: "4719", purpose: "approve", action: "void" })).rejects.toMatchObject({ status: 403 });
    await expect(t.verify({ pin: "5555", purpose: "cashier" })).rejects.toMatchObject({ status: 400, message: "Wrong PIN, try again" });

    for (let i = 0; i < 5; i += 1) {
      await expect(t.verify({ pin: "9999", purpose: "cashier", userId: t.cashierUser._id })).rejects.toMatchObject({ status: 400 });
    }
    // locked now, even with the right PIN
    await expect(t.verify({ pin: "4719", purpose: "cashier" })).rejects.toMatchObject({ status: 429 });
    const rec = await InvPosPin.findOne({ user: t.cashierUser._id }).lean();
    expect(new Date(rec.lockedUntil).getTime()).toBeGreaterThan(Date.now());
    await new Promise((r) => setTimeout(r, 200)); // audit write is fire-and-forget
    expect(await AuditLog.countDocuments({ company: t.business, action: "inventory.pos.pin_locked" })).toBe(1);

    // a reset clears the lock
    await t.setPin(t.cashierUser._id, "4720");
    expect((await t.verify({ pin: "4720", purpose: "cashier" })).statusCode).toBe(200);
  });

  it("a manager approval lets a cashier change a price once, and records who approved", async () => {
    const t = await setup();
    await t.setPin(t.manager._id, "8305");
    await expect(t.asCashier(createSale, { body: t.saleBody({}, { unitPrice: 80 }) }))
      .rejects.toMatchObject({ status: 403, data: { code: "APPROVAL_REQUIRED", approvalAction: "override" } });

    const approval = (await t.verify({ pin: "8305", purpose: "approve", action: "override" }, t.asCashier)).payload.data;
    const sale = (await t.asCashier(createSale, { body: t.saleBody({ approvalToken: approval.token, payments: [{ method: "cash", amount: 80 }] }, { unitPrice: 80 }) })).payload.data;
    expect(sale.grandTotal).toBe(80);
    expect(String(sale.approvedBy)).toBe(t.manager._id);
    expect(String(sale.lines[0].approvedBy)).toBe(t.manager._id);
    expect(String(sale.cashier)).toBe(t.cashierUser._id);

    // single use
    await expect(t.asCashier(createSale, { body: t.saleBody({ approvalToken: approval.token, payments: [{ method: "cash", amount: 80 }] }, { unitPrice: 80 }) }))
      .rejects.toMatchObject({ status: 403, message: "This approval was already used. Ask the manager again" });
    // issued to another signed-in account: refused
    const other = (await t.verify({ pin: "8305", purpose: "approve", action: "override" }, t.asManager)).payload.data;
    await expect(t.asCashier(createSale, { body: t.saleBody({ approvalToken: other.token, payments: [{ method: "cash", amount: 80 }] }, { unitPrice: 80 }) }))
      .rejects.toMatchObject({ status: 403 });
  });

  it("a refund the cashier can't do goes through with a manager approval; a token for another action is refused", async () => {
    const t = await setup();
    await t.setPin(t.manager._id, "8305");
    const sale = (await t.asCashier(createSale, { body: t.saleBody() })).payload.data;
    const refund = (extra = {}) => ({
      sale: sale._id, lines: [{ saleLine: sale.lines[0]._id, qty: 1, restock: true }],
      refunds: [{ method: "cash", amount: 100 }], session: t.session._id, reason: "Faulty", ...extra,
    });
    const doReturn = route([requirePosRight("pos-terminal", "refund", "refund")], createReturn);

    await expect(t.asCashier(doReturn, { body: refund() })).rejects.toMatchObject({ status: 403, data: { code: "APPROVAL_REQUIRED", approvalAction: "refund" } });

    const voidOk = (await t.verify({ pin: "8305", purpose: "approve", action: "void" }, t.asCashier)).payload.data;
    await expect(t.asCashier(doReturn, { body: refund({ approvalToken: voidOk.token }) }))
      .rejects.toMatchObject({ status: 403, message: "This approval was for Void sale, not Refund" });

    const ok = (await t.verify({ pin: "8305", purpose: "approve", action: "refund" }, t.asCashier)).payload.data;
    const ret = await t.asCashier(doReturn, { body: refund({ approvalToken: ok.token }) });
    expect(ret.statusCode).toBe(201);
    expect(String(ret.payload.data.approvedBy._id || ret.payload.data.approvedBy)).toBe(t.manager._id);
    expect(String(ret.payload.data.createdBy._id || ret.payload.data.createdBy)).toBe(t.cashierUser._id);
  });

  it("a void with a manager approval records the approver", async () => {
    const t = await setup();
    await t.setPin(t.manager._id, "8305");
    const sale = (await t.asCashier(createSale, { body: t.saleBody() })).payload.data;
    const doVoid = route([requirePosRight("pos-terminal", "void", "void")], voidSale);
    await expect(t.asCashier(doVoid, { params: { id: sale._id }, body: { voidReason: "Wrong item" } })).rejects.toMatchObject({ status: 403 });
    const ok = (await t.verify({ pin: "8305", purpose: "approve", action: "void" }, t.asCashier)).payload.data;
    const res = await t.asCashier(doVoid, { params: { id: sale._id }, body: { voidReason: "Wrong item", approvalToken: ok.token } });
    expect(res.payload.data.status).toBe("voided");
    expect(String(res.payload.data.voidApprovedBy)).toBe(t.manager._id);
  });

  it("a cashier token makes the PIN person the sale's cashier, with their rights", async () => {
    const t = await setup();
    await t.setPin(t.cashierUser._id, "4719");
    // the till is signed in as the manager; the cashier types their PIN
    const pin = (await t.verify({ pin: "4719", purpose: "cashier" })).payload.data;
    const sale = (await t.asManager(createSale, { body: t.saleBody({ cashierToken: pin.token }) })).payload.data;
    expect(String(sale.cashier)).toBe(t.cashierUser._id);
    expect(String(sale.deviceUser)).toBe(t.manager._id);

    // the cashier's rights count, not the signed-in manager's: a price change needs approval
    await expect(t.asManager(createSale, { body: t.saleBody({ cashierToken: pin.token }, { unitPrice: 80 }) }))
      .rejects.toMatchObject({ status: 403 });
    // a cashier token from another signed-in account is refused
    await expect(t.asCashier(createSale, { body: t.saleBody({ cashierToken: pin.token }) }))
      .rejects.toMatchObject({ status: 400, data: { code: "CASHIER_PIN_EXPIRED" } });
    // without a token nothing changes
    const plain = (await t.asManager(createSale, { body: t.saleBody() })).payload.data;
    expect(String(plain.cashier)).toBe(t.manager._id);
    expect(plain.deviceUser ?? null).toBe(null);
    expect(await POSSale.countDocuments({ business: t.business })).toBe(2);
  });

  it("two people on one drawer: the X-read splits takings by cashier; closing needs the person at the till to hold the right", async () => {
    const t = await setup();
    await t.setPin(t.cashierUser._id, "4719");
    const pin = (await t.verify({ pin: "4719", purpose: "cashier" })).payload.data;
    await t.asManager(createSale, { body: t.saleBody({ cashierToken: pin.token }) });
    await t.asManager(createSale, { body: t.saleBody({ cashierToken: pin.token }) });
    await t.asManager(createSale, { body: t.saleBody() });
    const xr = (await t.asManager(getXRead, { params: { id: String(t.session._id) } })).payload.data;
    const rows = Object.fromEntries(xr.summary.byCashier.map((r) => [r.cashier, r]));
    expect(rows[t.cashierUser._id]).toMatchObject({ name: "Jane Cashier", salesCount: 2, totalSales: 200, cashSales: 200 });
    expect(rows[t.manager._id]).toMatchObject({ salesCount: 1, totalSales: 100 });

    // the cashier (no "close" right) can't close it from the manager's logged-in till
    const close = route([requirePosRight("pos-sessions", "close")], closeSession);
    await expect(t.asManager(close, { params: { id: String(t.session._id) }, body: { closingFloat: 1300, cashierToken: pin.token } }))
      .rejects.toMatchObject({ status: 403 });
    const closed = (await t.asManager(close, { params: { id: String(t.session._id) }, body: { closingFloat: 1300 } })).payload.data;
    expect(String(closed.closedBy?._id || closed.closedBy)).toBe(t.manager._id);
  });
});
