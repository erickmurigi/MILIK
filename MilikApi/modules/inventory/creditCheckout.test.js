// Selling on credit at the till: the customer must have a name and phone, a cashier without "Sell on
// credit" needs a manager's PIN, going over a customer's limit needs someone with "Set credit limits",
// and one sale can carry several approvals at once. Runs on the in-memory replica set.
import { describe, it, expect } from "vitest";
import { callController } from "../../test/callController.js";
import { createTestCompany, createTestUser, createTestChartOfAccounts } from "../../test/factories.js";
import User from "../../models/User.js";
import InvLocation from "./models/InvLocation.js";
import InvProduct from "./models/InvProduct.js";
import InvTill from "./models/InvTill.js";
import InvPosPin from "./models/InvPosPin.js";
import POSApprovalUse from "./models/POSApprovalUse.js";
import POSSale from "./models/POSSale.js";
import { createSale } from "./controllers/posSalesController.js";
import { openSession } from "./controllers/posSessionController.js";
import { setUserPin, verifyPin } from "./controllers/posPinsController.js";
import { lookupCreditCustomers, setCreditLimit, listCreditCustomers } from "./controllers/creditCustomersController.js";
import { permissionSubject } from "./services/posPins.js";

let seq = 0;

const setup = async () => {
  await Promise.all([InvPosPin.init(), POSApprovalUse.init()]);
  const company = await createTestCompany({ modules: { inventory: true } });
  await createTestChartOfAccounts(company._id);
  const business = company._id;
  const manager = await createTestUser({ company });
  // may sell, nothing else: no credit, no price changes
  const cashierReq = await createTestUser({
    company, adminAccess: false, surname: "Jane", otherNames: "Cashier", moduleAccess: { inventory: "View only" },
    permissions: { "pos-terminal": { view: true, sell: true }, "pos-sessions": { view: true, open: true } },
  });
  const cashier = permissionSubject(await User.findById(cashierReq._id).lean());
  const asManager = (fn, opts = {}) => callController(fn, { user: manager, headers: {}, ...opts });
  const asCashier = (fn, opts = {}) => callController(fn, { user: cashier, headers: {}, ...opts });
  const shop = await InvLocation.create({ business, name: "Shop", code: `KSHOP-${++seq}`, type: "retail" });
  const till = await InvTill.create({ business, location: shop._id, name: `KTill ${seq}` });
  const item = await InvProduct.create({ business, name: `KItem ${seq}`, sku: `KSKU-${seq}`, sellingPrice: 100, costPrice: 0, vatRate: 0, trackStock: false });
  const session = (await asManager(openSession, { body: { till: String(till._id), openingFloat: 0 } })).payload.data;
  await asManager(setUserPin, { params: { userId: String(manager._id) }, body: { pin: "8305" } });
  const approve = async (action) => (await asCashier(verifyPin, { body: { pin: "8305", purpose: "approve", action } })).payload.data.token;
  const body = (extra = {}, line = {}) => ({
    location: String(shop._id), session: String(session._id), lines: [{ product: String(item._id), qty: 1, ...line }],
    payments: [{ method: "credit", amount: line.unitPrice ?? 100 }], customerName: "Jane Wanjiru", customerPhone: "0712 345 678", ...extra,
  });
  return { business, manager, asManager, asCashier, approve, body };
};

describe("Credit at the till", () => {
  it("needs the customer's phone, and a manager when the cashier can't give credit", async () => {
    const t = await setup();
    await expect(t.asManager(createSale, { body: t.body({ customerPhone: "" }) })).rejects.toThrow(/phone number/);
    await expect(t.asCashier(createSale, { body: t.body() }))
      .rejects.toMatchObject({ status: 403, data: { code: "APPROVAL_REQUIRED", approvalAction: "credit" } });
    const sale = (await t.asCashier(createSale, { body: t.body({ approvalTokens: { credit: await t.approve("credit") } }) })).payload.data;
    expect(String((await POSSale.findById(sale._id).lean()).creditApprovedBy)).toBe(String(t.manager._id));
  });

  it("a price change and credit on one sale: each approval asked once, both spent together", async () => {
    const t = await setup();
    const line = { unitPrice: 80 };
    await expect(t.asCashier(createSale, { body: t.body({}, line) })).rejects.toMatchObject({ data: { approvalAction: "override" } });
    const override = await t.approve("override");
    await expect(t.asCashier(createSale, { body: t.body({ approvalTokens: { override } }, line) })).rejects.toMatchObject({ data: { approvalAction: "credit" } });
    expect(await POSApprovalUse.countDocuments({ business: t.business })).toBe(0); // nothing spent yet
    const credit = await t.approve("credit");
    expect((await t.asCashier(createSale, { body: t.body({ approvalTokens: { override, credit } }, line) })).statusCode).toBe(201);
    expect(await POSApprovalUse.countDocuments({ business: t.business })).toBe(2);
  });

  it("a credit limit: going over needs a manager; the till lookup shows what's owed and the limit", async () => {
    const t = await setup();
    await t.asManager(createSale, { body: t.body() }); // owes 100
    const [found] = (await t.asCashier(lookupCreditCustomers, { query: { q: "+254712" } })).payload.data;
    expect(found).toMatchObject({ customerName: "Jane Wanjiru", owes: 100, creditLimit: null });

    await t.asManager(setCreditLimit, { body: { key: found.key, creditLimit: 150 } });
    expect((await t.asCashier(lookupCreditCustomers, { query: { q: "wanj" } })).payload.data[0]).toMatchObject({ creditLimit: 150, overLimit: false });
    // 100 + 100 > 150: over the limit, even with a plain credit approval
    await expect(t.asCashier(createSale, { body: t.body({ approvalTokens: { credit: await t.approve("credit") } }) }))
      .rejects.toMatchObject({ data: { approvalAction: "creditLimit" } });
    expect((await t.asCashier(createSale, { body: t.body({ approvalTokens: { creditLimit: await t.approve("creditLimit") } }) })).statusCode).toBe(201);
    const [row] = (await t.asManager(listCreditCustomers, { query: {} })).payload.data;
    expect(row).toMatchObject({ balance: 200, creditLimit: 150, overLimit: true });

    // blank removes the cap
    await t.asManager(setCreditLimit, { body: { key: found.key, creditLimit: "" } });
    expect((await t.asManager(listCreditCustomers, { query: {} })).payload.data[0].creditLimit).toBe(null);
    await expect(t.asManager(setCreditLimit, { body: { key: found.key, creditLimit: -5 } })).rejects.toMatchObject({ status: 400 });
  });
});
