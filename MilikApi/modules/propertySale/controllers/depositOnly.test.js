// Deposit-only deals (e.g. Boma Yangu): the buyer pays a deposit to the programme, the company confirms it,
// earns its agency commission at deposit complete (a receivable from the programme), and collects it whenever
// the programme pays.
import { describe, it, expect } from "vitest";
import { callController } from "../../../test/callController.js";
import { createTestCompany, createTestChartOfAccounts, createTestUser } from "../../../test/factories.js";
import { getAccountByCode } from "../../../test/factories.financial.js";
import SaleOwner from "../models/SaleOwner.js";
import SaleProject from "../models/SaleProject.js";
import SaleBuyer from "../models/SaleBuyer.js";
import SaleListing from "../models/SaleListing.js";
import SaleDeal from "../models/SaleDeal.js";
import SaleOwnerCommission from "../models/SaleOwnerCommission.js";
import SaleAgent from "../models/SaleAgent.js";
import SaleCommission from "../models/SaleCommission.js";
import FinancialLedgerEntry from "../../../models/FinancialLedgerEntry.js";
import { propertySaleReconciliations } from "../services/saleReconciliations.js";

// Ledger Diagnostics: the 1315 control account must agree with what owners still owe, to the shilling
const expectReceivableReconciles = async (business) => {
  const recs = await propertySaleReconciliations(business);
  const rec = recs.find((r) => r.key === "sale-agency-receivable");
  expect(rec).toBeTruthy();
  expect(rec.difference).toBe(0);
};
import { cancelDeal, closeDeal, createDeal, createDealFromOffer, updateDeal } from "./dealsController.js";
import SaleOffer from "../models/SaleOffer.js";
import { createPayment } from "./paymentsController.js";
import { createProject, updateProject } from "./projectsController.js";
import {
  allocateReceipt, commissionEarnedVsReceivedReport, commissionReceivableReport, confirmDealDeposit, createReceipt,
  depositsPendingReport, voidDealDepositConfirmation, voidReceipt, writeOffOwnerCommission,
} from "./depositOnlyController.js";

let seq = 0;

const setup = async ({ terms = {}, projectRate = 2 } = {}) => {
  const company = await createTestCompany({ modules: { propertySale: true, accounts: true } });
  await createTestChartOfAccounts(company._id);
  const user = await createTestUser({ company });
  const business = company._id;
  const call = (fn, opts = {}) => callController(fn, { user, ...opts });
  const programme = await SaleOwner.create({
    business, ownerNumber: `OWN-${++seq}`, fullName: "Boma Yangu", commissionTerms: { expectedPayment: "none", ...terms },
  });
  const project = await SaleProject.create({
    business, projectNumber: `PRJ-${++seq}`, name: `AHP Phase ${seq}`, owner: programme._id,
    collectionMode: "deposit_only", defaultDepositPct: 5, agencyCommissionRate: projectRate, agencyCommissionType: "percentage",
  });
  const cash = await getAccountByCode(business, "1100");

  const newDeal = async (body = {}) => {
    const n = ++seq;
    const listing = await SaleListing.create({ business, listingNumber: `L-${n}`, title: `Unit ${n}`, askingPrice: 2_000_000, project: project._id, unitNumber: `A${n}` });
    const buyer = await SaleBuyer.create({ business, buyerNumber: `B-${n}`, fullName: `Buyer ${n}` });
    const res = await call(createDeal, { body: { listing: String(listing._id), buyer: String(buyer._id), agreedPrice: 2_000_000, programmeReference: `BY-${n}`, ...body } });
    return res.payload;
  };
  const confirm = (deal, amount, date = "2026-11-01", reference = "BY-RCPT") =>
    call(confirmDealDeposit, { params: { id: String(deal._id) }, body: { amount, date, reference } });
  const commissionOf = (deal) => SaleOwnerCommission.findOne({ business, deal: deal._id });
  const balances = async () => {
    // every entry counts: a reversal is a counter-entry, so the original (marked reversed) and its reversal net to zero
    const rows = await FinancialLedgerEntry.find({ business }).populate("accountId", "code").lean();
    const net = {};
    let dr = 0, cr = 0;
    for (const r of rows) {
      const code = r.accountId?.code;
      const signed = r.direction === "debit" ? r.amount : -r.amount;
      net[code] = Math.round(((net[code] || 0) + signed) * 100) / 100;
      if (r.direction === "debit") dr += r.amount; else cr += r.amount;
    }
    return { net, balanced: Math.abs(dr - cr) < 0.005 };
  };
  return { business, call, programme, project, cash, newDeal, confirm, commissionOf, balances };
};

describe("deposit-only deals", () => {
  it("a deposit-only project needs an owner (the payer)", async () => {
    const company = await createTestCompany({ modules: { propertySale: true } });
    const user = await createTestUser({ company });
    await expect(callController(createProject, { user, body: { name: "AHP", collectionMode: "deposit_only" } }))
      .rejects.toThrow(/needs an owner/);
  });

  it("creates the deal with its deposit and a not-yet-earned commission; nothing is posted", async () => {
    const { business, newDeal, commissionOf, balances } = await setup();
    const deal = await newDeal();
    expect(deal).toMatchObject({ collectionMode: "deposit_only", depositPct: 5, depositAmount: 100_000, totalPaid: 0, balance: 100_000, programmeReference: expect.stringMatching(/^BY-/) });
    const c = await commissionOf(deal);
    expect(c).toMatchObject({ collectionMode: "deposit_only", collectionStatus: "not_earned", commissionAmount: 40_000, receivableAmount: 40_000, status: "pending" });
    expect(await FinancialLedgerEntry.countDocuments({ business })).toBe(0);
    expect((await balances()).balanced).toBe(true);
  });

  it("a sale converted from an offer keeps the deposit % and programme number from the convert form", async () => {
    const { business, project, call } = await setup();
    const listing = await SaleListing.create({ business, listingNumber: "L-OFR", title: "Unit OFR", askingPrice: 2_000_000, project: project._id, unitNumber: "OFR1" });
    const buyer = await SaleBuyer.create({ business, buyerNumber: "B-OFR", fullName: "Offer Buyer" });
    const offer = await SaleOffer.create({ business, offerNumber: "OFR-DO", listing: listing._id, buyer: buyer._id, offerAmount: 2_000_000, status: "accepted" });
    const res = await call(createDealFromOffer, { params: { offerId: String(offer._id) }, body: { agreedPrice: 2_000_000, depositPct: 10, programmeReference: "BY-777" } });
    expect(res.payload).toMatchObject({ collectionMode: "deposit_only", depositPct: 10, depositAmount: 200_000, programmeReference: "BY-777" });
  });

  it("uses the deposit % given on the deal, and a commission based on the deposit when the project says so", async () => {
    const { business, project, newDeal, commissionOf } = await setup();
    await SaleProject.updateOne({ _id: project._id }, { agencyCommissionBasis: "deposit", agencyCommissionRate: 10 });
    const deal = await newDeal({ depositPct: 10 });
    expect(deal.depositAmount).toBe(200_000);
    expect((await commissionOf(deal)).commissionAmount).toBe(20_000); // 10% of the 200,000 deposit
    expect(business).toBeTruthy();
  });

  it("agency commission is on the price by default; switching the project to the deposit re-prices only unearned ones", async () => {
    const { call, project, newDeal, confirm, commissionOf } = await setup();
    const earned = await newDeal();
    const open = await newDeal();
    expect((await commissionOf(open)).commissionAmount).toBe(40_000); // 2% of the 2,000,000 price
    await confirm(earned, 100_000);
    await call(updateProject, { params: { id: String(project._id) }, body: { agencyCommissionBasis: "deposit" } });
    expect((await commissionOf(open)).commissionAmount).toBe(2_000);    // 2% of the 100,000 deposit
    expect((await commissionOf(earned)).commissionAmount).toBe(40_000); // already earned and posted: untouched
  });

  it("earns the commission only when the confirmed deposit is complete, then closes the deal and sells the unit", async () => {
    const { business, newDeal, confirm, commissionOf, balances } = await setup();
    const deal = await newDeal();

    const part = await confirm(deal, 60_000, "2026-10-10");
    expect(part.payload).toMatchObject({ status: "active", totalPaid: 60_000, balance: 40_000 });
    expect((await commissionOf(deal)).collectionStatus).toBe("not_earned");
    await expect(confirm(deal, 50_000)).rejects.toThrow(/Only KES 40,000/);

    const done = await confirm(deal, 40_000, "2026-11-05");
    expect(done.payload).toMatchObject({ status: "closed", balance: 0 });
    const c = await commissionOf(deal);
    expect(c).toMatchObject({ collectionStatus: "earned", status: "approved" });
    expect(c.earnedAt.toISOString().slice(0, 10)).toBe("2026-11-05");
    expect((await SaleListing.findById(deal.listing._id ?? deal.listing).lean()).status).toBe("sold");

    const { net, balanced } = await balances();
    expect(balanced).toBe(true);
    expect(net["1315"]).toBe(40_000);   // owed by the programme
    expect(net["4430"]).toBe(-40_000);  // commission income
    expect(net["1100"]).toBeUndefined(); // no cash: the deposit went to the programme
    await expect(confirm(deal, 1)).rejects.toThrow(/already fully confirmed|not a deposit-only|cancelled/);
    expect(business).toBeTruthy();
  });

  it("adds output VAT on top when the payer's terms say so", async () => {
    const { newDeal, confirm, commissionOf, balances } = await setup({ terms: { vatApplies: true, vatRate: 16 } });
    const deal = await newDeal();
    expect((await commissionOf(deal))).toMatchObject({ commissionAmount: 40_000, vatAmount: 6_400, receivableAmount: 46_400 });
    await confirm(deal, 100_000);
    const { net, balanced } = await balances();
    expect(balanced).toBe(true);
    expect(net["1315"]).toBe(46_400);
    expect(net["4430"]).toBe(-40_000);
    expect(net["2140"]).toBe(-6_400);
  });

  it("refuses ordinary payments and manual closing on a deposit-only deal", async () => {
    const { call, cash, newDeal } = await setup();
    const deal = await newDeal();
    await expect(call(createPayment, { body: { deal: String(deal._id), amount: 1000, paymentType: "installment", cashbook: String(cash._id), paymentDate: "2026-11-01" } }))
      .rejects.toThrow(/confirm the deposit/);
    await expect(call(closeDeal, { params: { id: String(deal._id) }, body: {} })).rejects.toThrow(/closes by itself/);
  });

  it("follows price and deposit % edits until the deposit is complete, then locks them", async () => {
    const { call, newDeal, confirm, commissionOf } = await setup();
    const deal = await newDeal();
    const edited = await call(updateDeal, { params: { id: String(deal._id) }, body: { agreedPrice: 3_000_000 } });
    expect(edited.payload).toMatchObject({ depositAmount: 150_000, balance: 150_000 });
    expect((await commissionOf(deal)).commissionAmount).toBe(60_000);
    await confirm(deal, 150_000);
    await expect(call(updateDeal, { params: { id: String(deal._id) }, body: { depositPct: 10 } })).rejects.toThrow(/can no longer change/);
  });

  it("collects the commission whenever the programme pays: oldest first, with WHT, part-payments and on-account money", async () => {
    const { business, call, programme, cash, newDeal, confirm, commissionOf, balances } = await setup();
    const d1 = await newDeal(); await confirm(d1, 100_000, "2026-09-01");
    const d2 = await newDeal(); await confirm(d2, 100_000, "2026-10-01");

    // 50,000 gross (45,000 to the bank + 5,000 withheld), matched oldest first
    // tax withheld as a % of the gross: 45,000 reached the bank at 10% withheld → 50,000 gross, 5,000 WHT
    const r1 = await call(createReceipt, { body: { owner: String(programme._id), date: "2026-11-10", amountReceived: 45_000, whtRate: 10, cashbook: String(cash._id), matchMode: "oldest" } });
    expect(r1.payload).toMatchObject({ grossAmount: 50_000, whtAmount: 5_000, whtRate: 10, unallocatedAmount: 0 });
    expect(await commissionOf(d1)).toMatchObject({ receivedAmount: 40_000, collectionStatus: "paid" });
    expect(await commissionOf(d2)).toMatchObject({ receivedAmount: 10_000, collectionStatus: "partly_paid" });

    // money with no breakdown sits on account, then is matched when the statement arrives
    const r2 = await call(createReceipt, { body: { owner: String(programme._id), date: "2026-11-12", amountReceived: 30_000, cashbook: String(cash._id), matchMode: "on_account" } });
    expect(r2.payload.unallocatedAmount).toBe(30_000);
    const report = await call(commissionReceivableReport, { query: {} });
    expect(report.payload.totals).toMatchObject({ outstanding: 30_000, onAccount: 30_000, net: 0 });
    expect(report.payload.payers[0].commissions[0]).toMatchObject({ bucket: null, outstanding: 30_000 }); // no fixed timing → never overdue

    await call(allocateReceipt, { params: { id: String(r2.payload._id) }, body: { matchMode: "manual", allocations: [{ ownerCommission: String((await commissionOf(d2))._id), amount: 30_000 }] } });
    expect(await commissionOf(d2)).toMatchObject({ receivedAmount: 40_000, collectionStatus: "paid" });

    // over-matching is refused
    const r3 = await call(createReceipt, { body: { owner: String(programme._id), date: "2026-11-13", amountReceived: 1_000, cashbook: String(cash._id), matchMode: "on_account" } });
    await expect(call(allocateReceipt, { params: { id: String(r3.payload._id) }, body: { matchMode: "manual", allocations: [{ ownerCommission: String((await commissionOf(d1))._id), amount: 1_000 }] } }))
      .rejects.toThrow(/can't take that amount/);

    const { net, balanced } = await balances();
    expect(balanced).toBe(true);
    expect(net["1315"]).toBe(-1_000); // all 80,000 earned is cleared; the extra 1,000 is on account
    expect(net["1100"]).toBe(76_000);
    expect(net["1316"]).toBe(5_000);
    await expectReceivableReconciles(business);

    const month = await call(commissionEarnedVsReceivedReport, { query: { year: "2026" } });
    expect(month.payload.totals).toMatchObject({ deals: 2, commissionEarned: 80_000, received: 76_000, wht: 5_000 });
    expect(business).toBeTruthy();
  });

  it("voiding a receipt reverses it and reopens the commissions it paid", async () => {
    const { business, call, programme, cash, newDeal, confirm, commissionOf, balances } = await setup();
    const deal = await newDeal(); await confirm(deal, 100_000);
    const r = await call(createReceipt, { body: { owner: String(programme._id), date: "2026-11-10", amountReceived: 40_000, cashbook: String(cash._id) } });
    expect((await commissionOf(deal)).collectionStatus).toBe("paid");
    await call(voidReceipt, { params: { id: String(r.payload._id) }, body: { reason: "Bounced" } });
    expect(await commissionOf(deal)).toMatchObject({ receivedAmount: 0, collectionStatus: "earned" });
    const { net, balanced } = await balances();
    expect(balanced).toBe(true);
    expect(net["1315"]).toBe(40_000);
    expect(net["1100"] || 0).toBe(0);
    await expectReceivableReconciles(business);
  });

  it("cancelling before payment reverses the earned commission; after payment it is refused", async () => {
    const { call, programme, cash, newDeal, confirm, commissionOf, balances } = await setup();
    const unpaid = await newDeal(); await confirm(unpaid, 100_000);
    // a closed deal can't be cancelled through the normal path, so un-complete it first by voiding the deposit
    const dealDoc = await SaleDeal.findById(unpaid._id).lean();
    await call(voidDealDepositConfirmation, { params: { id: String(unpaid._id), confirmationId: String(dealDoc.depositConfirmations[0]._id) }, body: { reason: "Entered on the wrong buyer" } });
    expect(await commissionOf(unpaid)).toMatchObject({ collectionStatus: "not_earned", status: "pending" });
    expect((await SaleDeal.findById(unpaid._id).lean()).status).toBe("active");
    await call(cancelDeal, { params: { id: String(unpaid._id) }, body: { cancellationReason: "Allocation withdrawn" } });
    expect((await commissionOf(unpaid)).status).toBe("cancelled");
    let { net, balanced } = await balances();
    expect(balanced).toBe(true);
    expect(net["1315"] || 0).toBe(0);
    expect(net["4430"] || 0).toBe(0);

    const paid = await newDeal(); await confirm(paid, 100_000);
    await call(createReceipt, { body: { owner: String(programme._id), date: "2026-11-10", amountReceived: 10_000, cashbook: String(cash._id) } });
    const paidDoc = await SaleDeal.findById(paid._id).lean();
    await expect(call(voidDealDepositConfirmation, { params: { id: String(paid._id), confirmationId: String(paidDoc.depositConfirmations[0]._id) }, body: { reason: "x" } }))
      .rejects.toThrow(/already paid/);
    ({ balanced } = await balances());
    expect(balanced).toBe(true);
  });

  it("writes off a commission that will never be paid, for the unpaid balance only", async () => {
    const { business, call, programme, cash, newDeal, confirm, commissionOf, balances } = await setup();
    const deal = await newDeal(); await confirm(deal, 100_000);
    await call(createReceipt, { body: { owner: String(programme._id), date: "2026-11-10", amountReceived: 15_000, cashbook: String(cash._id) } });
    const c = await commissionOf(deal);
    await expect(call(writeOffOwnerCommission, { params: { id: String(c._id) }, body: {} })).rejects.toThrow(/reason/);
    await call(writeOffOwnerCommission, { params: { id: String(c._id) }, body: { reason: "Buyer defaulted, programme won't pay" } });
    expect(await commissionOf(deal)).toMatchObject({ writtenOffAmount: 25_000, collectionStatus: "written_off" });
    const { net, balanced } = await balances();
    expect(balanced).toBe(true);
    expect(net["1315"] || 0).toBe(0);
    expect(net["5330"]).toBe(25_000);
    await expectReceivableReconciles(business);
    await expect(call(writeOffOwnerCommission, { params: { id: String(c._id) }, body: { reason: "again" } })).rejects.toThrow(/already written off/);
  });

  it("ages against the payer's terms when it has them, and lists deposits still pending", async () => {
    const { call, newDeal, confirm } = await setup({ terms: { expectedPayment: "days", expectedPaymentDays: 30 } });
    const old = await newDeal(); await confirm(old, 100_000, "2026-01-05");
    const pending = await newDeal(); await confirm(pending, 20_000, "2026-11-01");
    const report = await call(commissionReceivableReport, { query: { asOf: "2026-06-30" } });
    expect(report.payload.payers[0].buckets.d90plus).toBe(40_000); // due 4 Feb, ~146 days late on 30 Jun
    const deposits = await call(depositsPendingReport, { query: {} });
    expect(deposits.payload.data).toHaveLength(1);
    expect(deposits.payload.data[0]).toMatchObject({ confirmed: 20_000, remaining: 80_000 });
  });

  it("an agent's % applies to the deposit, earned with it as the company's own cost; an employee has no WHT", async () => {
    const { business, call, newDeal, confirm, balances } = await setup();
    const broker = await SaleAgent.create({ business, agentNumber: `AG-${++seq}`, fullName: "Outside Broker", commissionRate: 3 });
    const employee = await SaleAgent.create({ business, agentNumber: `AG-${++seq}`, fullName: "Staff Seller", commissionRate: 3, agentType: "employee" });
    const flat = await SaleAgent.create({ business, agentNumber: `AG-${++seq}`, fullName: "Flat Fee", commissionRate: 15_000, commissionType: "flat" });

    const d1 = await newDeal({ agent: String(broker._id) });
    const c1 = await SaleCommission.findOne({ business, deal: d1._id }).lean();
    // 3% of the 100,000 deposit, not of the 2,000,000 price
    expect(c1).toMatchObject({ owner: null, releaseSchedule: [], status: "pending", saleAmount: 2_000_000, commissionBase: 100_000, commissionAmount: 3_000, whtRate: 5 });
    await confirm(d1, 100_000);
    expect((await SaleCommission.findById(c1._id).lean()).status).toBe("approved");
    const { net, balanced } = await balances();
    expect(balanced).toBe(true);
    expect(net["5320"]).toBe(3_000);   // company expense, not charged to the programme
    expect(net["2180"]).toBe(-3_000);  // payable to the broker
    expect(net["2185"]).toBeUndefined();

    const d2 = await newDeal({ agent: String(employee._id) });
    expect(await SaleCommission.findOne({ business, deal: d2._id }).lean()).toMatchObject({ whtRate: 0, whtAmount: 0, netAmount: 3_000 });

    // A deposit % edit before the deposit is complete moves the agent's commission with it
    await call(updateDeal, { params: { id: String(d2._id) }, body: { depositPct: 10 } });
    expect(await SaleCommission.findOne({ business, deal: d2._id }).lean()).toMatchObject({ commissionBase: 200_000, commissionAmount: 6_000, netAmount: 6_000 });

    const d3 = await newDeal({ agent: String(flat._id) });
    expect(await SaleCommission.findOne({ business, deal: d3._id }).lean()).toMatchObject({ commissionType: "flat", commissionAmount: 15_000 });
  });

  it("full-price projects keep today's behaviour but use the project's own rate", async () => {
    const { business, call, programme } = await setup();
    const project = await SaleProject.create({ business, projectNumber: `PRJ-${++seq}`, name: `Plots ${seq}`, owner: programme._id, agencyCommissionRate: 4 });
    const listing = await SaleListing.create({ business, listingNumber: `L-${++seq}`, title: "Plot", askingPrice: 1_000_000, project: project._id, unitNumber: "P1" });
    const buyer = await SaleBuyer.create({ business, buyerNumber: `B-${seq}`, fullName: "Cash Buyer" });
    const res = await call(createDeal, { body: { listing: String(listing._id), buyer: String(buyer._id), agreedPrice: 1_000_000, depositPct: 5 } });
    expect(res.payload).toMatchObject({ collectionMode: "full_price", depositPct: null, balance: 1_000_000 });
    const c = await SaleOwnerCommission.findOne({ business, deal: res.payload._id }).lean();
    expect(c).toMatchObject({ collectionMode: "full_price", commissionAmount: 40_000, status: "approved" });
  });
});
