// M-Pesa prompt at the till (STK push): the sale only goes through once the money has landed, takes the
// amount and code from the paid request (never the screen), a paid request pays one sale only, a void
// gives it back, a late callback is covered by the status query, and Buy Goods tills prompt correctly.
// Safaricom is faked (axios get/post spied). Runs on the in-memory replica set.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

import { callController } from "../../test/callController.js";
import { createTestCompany, createTestUser, createTestChartOfAccounts } from "../../test/factories.js";
import Company from "../../models/Company.js";
import InvLocation from "./models/InvLocation.js";
import InvProduct from "./models/InvProduct.js";
import InvTill from "./models/InvTill.js";
import InvPOSSettings from "./models/InvPOSSettings.js";
import POSMpesaRequest from "./models/POSMpesaRequest.js";
import POSSale from "./models/POSSale.js";
import { createSale, voidSale } from "./controllers/posSalesController.js";
import { openSession } from "./controllers/posSessionController.js";
import { requestMpesaPrompt, getMpesaPrompt, listUnclaimedMpesa, recordPosStkCallback } from "./controllers/posMpesaController.js";
import { forgetStkTokens, toMsisdn } from "../../services/mpesaStk.js";
import axios from "axios";
import mongoose from "mongoose";

// Safaricom, faked: every prompt accepted; the status query answers with daraja.queryResult (null = still processing)
const daraja = { posts: [], queryResult: null };
const fakeDaraja = () => {
  vi.spyOn(axios, "get").mockImplementation(async () => ({ data: { access_token: "tok", expires_in: 3599 } }));
  vi.spyOn(axios, "post").mockImplementation(async (url, body) => {
    daraja.posts.push({ url, body });
    if (url.includes("stkpushquery")) {
      if (daraja.queryResult === null) throw Object.assign(new Error("processing"), { response: { data: { errorCode: "500.001.1001" } } });
      return { data: { ResultCode: String(daraja.queryResult), ResultDesc: daraja.queryResult === 0 ? "Processed" : "Cancelled" } };
    }
    return { data: { ResponseCode: "0", CheckoutRequestID: `ws_CO_${daraja.posts.length}_${Date.now()}`, MerchantRequestID: "m1" } };
  });
};

let seq = 0;
afterEach(() => vi.restoreAllMocks());
beforeEach(() => { fakeDaraja(); daraja.posts.length = 0; daraja.queryResult = null; forgetStkTokens(); process.env.MPESA_CALLBACK_BASE_URL = "https://milik.test"; });

const setup = async ({ kind = "paybill" } = {}) => {
  await POSMpesaRequest.init();
  const company = await createTestCompany({ modules: { inventory: true } });
  await createTestChartOfAccounts(company._id);
  const business = company._id;
  await Company.updateOne({ _id: business }, { $set: { "paymentIntegration.mpesaPaybills": [{
    name: "Shop", enabled: true, isActive: true, shortCode: "174379", kind, tillNumber: kind === "buygoods" ? "5678901" : "",
    consumerKey: "ck", consumerSecret: "cs", passkey: "pk",
  }] } });
  await InvPOSSettings.create({ business, mpesaPromptEnabled: true });
  const user = await createTestUser({ company });
  const as = (fn, opts = {}) => callController(fn, { user, headers: {}, ...opts });
  const shop = await InvLocation.create({ business, name: "Shop", code: `MSHOP-${++seq}`, type: "retail" });
  const till = await InvTill.create({ business, location: shop._id, name: `MTill ${seq}` });
  const item = await InvProduct.create({ business, name: `MItem ${seq}`, sku: `MSKU-${seq}`, sellingPrice: 500, costPrice: 0, vatRate: 0, trackStock: false });
  const session = (await as(openSession, { body: { till: String(till._id), openingFloat: 0 } })).payload.data;
  const prompt = async (amount = 500) => (await as(requestMpesaPrompt, { body: { session: String(session._id), phone: "0712 345 678", amount } })).payload.data;
  const callback = (req, { code = 0, receipt = "SLK4ABC123", amount } = {}) => recordPosStkCallback(String(business),
    { Body: { stkCallback: { CheckoutRequestID: req.checkoutRequestId, ResultCode: code, ResultDesc: code ? "Cancelled" : "Processed",
      ...(code ? {} : { CallbackMetadata: { Item: [{ Name: "Amount", Value: amount ?? req.amount }, { Name: "MpesaReceiptNumber", Value: receipt }, { Name: "PhoneNumber", Value: 254712345678 }] } }) } } });
  const sell = (stkRequest, extraPayments = []) => as(createSale, { body: {
    location: String(shop._id), session: String(session._id), lines: [{ product: String(item._id), qty: 1 }],
    payments: [{ method: "mpesa", amount: 1, stkRequest: String(stkRequest) }, ...extraPayments],
  } });
  return { business, shop, session, as, prompt, callback, sell };
};

describe("M-Pesa prompt at the till", () => {
  it("phone numbers: 07/01/+254/254 accepted, anything else refused", () => {
    expect(toMsisdn("0712 345 678")).toBe("254712345678");
    expect(toMsisdn("+254 110 000 000")).toBe("254110000000");
    expect(toMsisdn("0201234567")).toBe("");
    expect(toMsisdn("12345")).toBe("");
  });

  it("sends the prompt, then the sale takes amount and code from the paid request; it can't pay twice", async () => {
    const t = await setup();
    const sent = await t.prompt(500);
    expect(sent.status).toBe("pending");
    const push = daraja.posts.find((p) => p.url.includes("processrequest")).body;
    expect(push).toMatchObject({ TransactionType: "CustomerPayBillOnline", PartyB: "174379", Amount: 500, PhoneNumber: "254712345678" });
    expect(push.CallBackURL).toBe(`https://milik.test/api/pos/pay/stk-callback/${t.business}`);

    // not paid yet: no sale
    await expect(t.sell(sent._id)).rejects.toMatchObject({ status: 400 });
    // a second prompt on the same till waits for the first
    await expect(t.as(requestMpesaPrompt, { body: { session: String(t.session._id), phone: "0712345678", amount: 500 } }))
      .resolves.toMatchObject({ statusCode: 409 });

    const req = await POSMpesaRequest.findById(sent._id).lean();
    await t.callback(req);
    expect((await t.as(getMpesaPrompt, { params: { id: String(sent._id) } })).payload.data).toMatchObject({ status: "paid", receiptNumber: "SLK4ABC123", paidAmount: 500 });

    const sale = (await t.sell(sent._id)).payload.data; // screen's amount 1 ignored
    expect(sale.payments).toEqual([expect.objectContaining({ method: "mpesa", amount: 500, ref: "SLK4ABC123" })]);
    expect((await POSMpesaRequest.findById(sent._id).lean())).toMatchObject({ status: "used", sale: sale._id });
    await expect(t.sell(sent._id)).rejects.toMatchObject({ status: 409 });
  });

  it("a void puts the payment back as unclaimed, and another sale can take it", async () => {
    const t = await setup();
    const sent = await t.prompt(500);
    await t.callback(await POSMpesaRequest.findById(sent._id).lean(), { receipt: "SLK4VOID01" });
    const sale = (await t.sell(sent._id)).payload.data;
    await t.as(voidSale, { params: { id: String(sale._id) }, body: { voidReason: "Wrong item" } });
    const unclaimed = (await t.as(listUnclaimedMpesa, { query: { location: String(t.shop._id) } })).payload.data;
    expect(unclaimed.map((r) => String(r._id))).toEqual([String(sent._id)]);
    const again = (await t.sell(sent._id)).payload.data;
    expect(again.payments[0].ref).toBe("SLK4VOID01");
    expect(await POSSale.countDocuments({ business: t.business, status: "completed" })).toBe(1);
  });

  it("a payment bigger than the sale is refused (only cash gives change)", async () => {
    const t = await setup();
    const sent = await t.prompt(800);
    await t.callback(await POSMpesaRequest.findById(sent._id).lean(), { receipt: "SLK4BIG001" });
    await expect(t.sell(sent._id)).rejects.toThrow(/must not exceed/);
    expect((await POSMpesaRequest.findById(sent._id).lean()).status).toBe("paid"); // still usable elsewhere
  });

  it("cancelled on the phone → failed with a cashier message; cents are refused before prompting", async () => {
    const t = await setup();
    await expect(t.as(requestMpesaPrompt, { body: { session: String(t.session._id), phone: "0712345678", amount: 99.5 } })).rejects.toThrow(/whole shillings/);
    const sent = await t.prompt(500);
    await t.callback(await POSMpesaRequest.findById(sent._id).lean(), { code: 1032 });
    expect((await t.as(getMpesaPrompt, { params: { id: String(sent._id) } })).payload.data).toMatchObject({ status: "failed", message: expect.stringMatching(/cancelled/) });
  });

  it("late callback: the status check marks it paid; the code is filled in when the callback finally comes", async () => {
    const t = await setup();
    const sent = await t.prompt(500);
    await POSMpesaRequest.collection.updateOne({ _id: new mongoose.Types.ObjectId(String(sent._id)) }, { $set: { createdAt: new Date(Date.now() - 60000) } });
    daraja.queryResult = 0;
    expect((await t.as(getMpesaPrompt, { params: { id: String(sent._id) } })).payload.data).toMatchObject({ status: "paid", paidAmount: 500, receiptNumber: "" });
    const sale = (await t.sell(sent._id)).payload.data;
    expect(sale.payments[0].ref).toMatch(/^ws_CO_/); // the request id stands in for the code
    await t.callback(await POSMpesaRequest.findById(sent._id).lean(), { receipt: "SLK4LATE01" });
    expect((await POSMpesaRequest.findById(sent._id).lean())).toMatchObject({ status: "used", receiptNumber: "SLK4LATE01" });
  });

  it("Buy Goods: the Store number prompts, the till number receives", async () => {
    const t = await setup({ kind: "buygoods" });
    await t.prompt(500);
    const push = daraja.posts.find((p) => p.url.includes("processrequest")).body;
    expect(push).toMatchObject({ BusinessShortCode: "174379", TransactionType: "CustomerBuyGoodsOnline", PartyB: "5678901" });
  });

  it("switched off in POS settings → no prompt", async () => {
    const t = await setup();
    await InvPOSSettings.updateOne({ business: t.business }, { $set: { mpesaPromptEnabled: false } });
    await expect(t.prompt(500)).rejects.toThrow(/switched off/);
    expect(daraja.posts).toHaveLength(0);
  });
});
