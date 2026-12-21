// End-to-end books audit for Property Sales, through the real controllers on the in-memory DB.
// After EVERY step: the trial balance balances, the balance sheet difference is 0, equity equals the
// year's profit, every Property Sales control account agrees with its sub-ledger (Ledger Diagnostics),
// and no Property Sales posting lands on a PMS / Car Wash / Clients account.
//   A. deposit-only (Boma Yangu-style) lifecycle + the sales overview dashboard
//   B. edge cases on a full-price deal: charge types, invoices, recharges, advocate trust, statements,
//      back-dated payment, duplicate reference, overpayment, trust refund
//   C. multi-company isolation
import { describe, it, expect } from "vitest";
import { callController } from "../../../test/callController.js";
import { createTestCompany, createTestChartOfAccounts, createTestUser, allowSelfApproval } from "../../../test/factories.js";
import { getAccountByCode } from "../../../test/factories.financial.js";
import ChartOfAccount from "../../../models/ChartOfAccount.js";
import FinancialLedgerEntry from "../../../models/FinancialLedgerEntry.js";
import { getBalanceSheetReport, getIncomeStatementReport, getTrialBalanceReport } from "../../../controllers/propertyController/financialReports.js";
import { createPaymentVoucher } from "../../../controllers/propertyController/paymentVoucher.js";
import SaleOwner from "../models/SaleOwner.js";
import SaleProject from "../models/SaleProject.js";
import SaleBuyer from "../models/SaleBuyer.js";
import SaleListing from "../models/SaleListing.js";
import SaleDeal from "../models/SaleDeal.js";
import SalePayment from "../models/SalePayment.js";
import SaleAdvocate from "../models/SaleAdvocate.js";
import SaleOwnerCommission from "../models/SaleOwnerCommission.js";
import { propertySaleReconciliations } from "../services/saleReconciliations.js";
import { cancelDeal, createDeal } from "./dealsController.js";
import { createPayment, voidPayment } from "./paymentsController.js";
import { addChargeType } from "./settingsController.js";
import { createInvoice } from "./invoicesController.js";
import { createDraftStatement } from "./buyerStatementsController.js";
import { createOwnerPayout } from "./ownerPayoutsController.js";
import { getAdvocateTrustBalance } from "./advocateTrustController.js";
import { createRechargeRemittance, listOutstandingRecharges } from "./rechargeRemittancesController.js";
import { getSalesOverview } from "./reportsController.js";
import {
  commissionReceivableReport, confirmDealDeposit, createReceipt, voidDealDepositConfirmation, writeOffOwnerCommission,
} from "./depositOnlyController.js";

const TODAY = new Date();
const YEAR_START = `${TODAY.getFullYear()}-01-01`;
// Accounts owned by other modules: PMS (2100/2110/2150), Car Wash (2160-2162, 4400-4402, 5310-5313),
// Clients (2165/2136). A Property Sales posting must never touch one.
const FOREIGN_CODES = ["2100", "2110", "2150", "2160", "2161", "2162", "2165", "2136", "4400", "4401", "4402", "5310", "5311", "5312", "5313"];
let seq = 0;

const makeCompany = async () => {
  const company = await createTestCompany({ modules: { propertySale: true, accounts: true } });
  await createTestChartOfAccounts(company._id);
  await allowSelfApproval(company);
  const user = await createTestUser({ company });
  const business = company._id;
  const call = (fn, opts = {}) => callController(fn, { user, ...opts });
  const report = async (fn, query = {}) => (await call(fn, { query })).payload;

  // debit − credit per account code over every posted line (reversals are their own opposite lines)
  const net = async () => {
    const rows = await FinancialLedgerEntry.find({ business, status: { $in: ["approved", "reversed"] } }).populate("accountId", "code").lean();
    const out = {};
    for (const r of rows) {
      const code = r.accountId?.code;
      out[code] = Math.round(((out[code] || 0) + Number(r.debit || 0) - Number(r.credit || 0)) * 100) / 100;
    }
    return new Proxy(out, { get: (o, k) => o[k] || 0 });
  };

  /** Full books check, run after every step. Returns profit + per-code GL nets. */
  const books = async (label) => {
    const [trial, sheet, income] = await Promise.all([
      report(getTrialBalanceReport), report(getBalanceSheetReport),
      report(getIncomeStatementReport, { startDate: YEAR_START, endDate: TODAY.toISOString().slice(0, 10) }),
    ]);
    const profit = income.summary.netProfit;
    expect(trial.totals.balanced, `${label}: trial balance`).toBe(true);
    expect(sheet.summary.difference, `${label}: balance sheet difference`).toBe(0);
    expect(sheet.summary.totalEquity, `${label}: equity = profit`).toBe(profit);
    const recs = await propertySaleReconciliations(business);
    expect(recs.map((r) => ({ key: r.key, d: r.difference })), `${label}: control vs sub-ledger ${JSON.stringify(recs)}`)
      .toEqual(recs.map((r) => ({ key: r.key, d: 0 })));
    // Property Sales postings never land on another module's account
    const foreign = await ChartOfAccount.find({ business, code: { $in: FOREIGN_CODES } }).select("_id code").lean();
    const stray = await FinancialLedgerEntry.find({
      business, sourceTransactionType: /^property_sale/, accountId: { $in: foreign.map((a) => a._id) },
    }).populate("accountId", "code").lean();
    expect(stray.map((s) => `${s.sourceTransactionType}→${s.accountId?.code}`), `${label}: PS posting on a foreign account`).toEqual([]);
    return { profit, gl: await net(), trial, recs };
  };

  return { company, business, user, call, report, books, net };
};

// ─────────────────────────────────────────────────────────────────────────────────────────────────
describe("A. deposit-only lifecycle keeps the books whole", { timeout: 240000 }, () => {
  it("partial/complete confirmations, void, receipt with WHT, write-off, cancel, and the dashboard", async () => {
    const c = await makeCompany();
    const { business, call, books } = c;
    const cash = await getAccountByCode(business, "1100");
    const programme = await SaleOwner.create({
      business, ownerNumber: `OWN-${++seq}`, fullName: "Boma Yangu", commissionTerms: { expectedPayment: "none", vatApplies: true, vatRate: 16 },
    });
    const project = await SaleProject.create({
      business, projectNumber: `PRJ-${++seq}`, name: "AHP Phase 1", owner: programme._id,
      collectionMode: "deposit_only", defaultDepositPct: 5, agencyCommissionRate: 2, agencyCommissionType: "percentage",
    });
    const newDeal = async () => {
      const n = ++seq;
      const listing = await SaleListing.create({ business, listingNumber: `L-${n}`, title: `Unit ${n}`, askingPrice: 2_000_000, project: project._id, unitNumber: `A${n}` });
      const buyer = await SaleBuyer.create({ business, buyerNumber: `B-${n}`, fullName: `Buyer ${n}` });
      return (await call(createDeal, { body: { listing: String(listing._id), buyer: String(buyer._id), agreedPrice: 2_000_000, programmeReference: `BY-${n}` } })).payload;
    };
    const confirm = (deal, amount, date) => call(confirmDealDeposit, { params: { id: String(deal._id) }, body: { amount, date, reference: `BY-R-${++seq}` } });
    const voidConfirmation = async (deal, index, reason = "Wrong buyer") => {
      const doc = await SaleDeal.findById(deal._id).lean();
      return call(voidDealDepositConfirmation, { params: { id: String(deal._id), confirmationId: String(doc.depositConfirmations[index]._id) }, body: { reason } });
    };
    const commissionOf = (deal) => SaleOwnerCommission.findOne({ business, deal: deal._id }).lean();

    // 1. deal 1: 5% of 2,000,000 = 100,000 deposit; commission 2% = 40,000 + 16% VAT = 46,400. Nothing posts yet.
    const d1 = await newDeal();
    expect(d1).toMatchObject({ collectionMode: "deposit_only", depositAmount: 100_000 });
    expect(await commissionOf(d1)).toMatchObject({ commissionAmount: 40_000, vatAmount: 6_400, receivableAmount: 46_400, collectionStatus: "not_earned" });
    let s = await books("deal created");
    expect(s.profit).toBe(0);

    // 2. partial confirmation — still nothing earned
    await confirm(d1, 60_000, "2026-10-10");
    s = await books("partial confirmation");
    expect(s.gl["1315"]).toBe(0);

    // 3. completing confirmation earns: Dr 1315 46,400 / Cr 4430 40,000 / Cr VAT 6,400
    const done = await confirm(d1, 40_000, "2026-11-05");
    expect(done.payload.status).toBe("closed");
    s = await books("deposit complete");
    expect(s.gl["1315"]).toBe(46_400);
    expect(s.gl["4430"]).toBe(-40_000);
    expect(s.gl["2140"]).toBe(-6_400);
    expect(s.profit).toBe(40_000);

    // 4. deal 2 completes, the confirmation is voided (un-earns), then re-confirmed (earns again)
    const d2 = await newDeal();
    await confirm(d2, 100_000, "2026-11-06");
    s = await books("deal 2 earned");
    expect(s.gl["1315"]).toBe(92_800);
    await voidConfirmation(d2, 0);
    expect(await commissionOf(d2)).toMatchObject({ collectionStatus: "not_earned", status: "pending" });
    expect((await SaleDeal.findById(d2._id).lean()).status).toBe("active");
    s = await books("deal 2 confirmation voided");
    expect(s.gl["1315"]).toBe(46_400);
    expect(s.profit).toBe(40_000);
    await confirm(d2, 100_000, "2026-11-07");
    s = await books("deal 2 re-confirmed");
    expect(s.gl["1315"]).toBe(92_800);
    expect(s.profit).toBe(80_000);

    // 5. receipt from the programme: 41,760 to the bank at 10% WHT → 46,400 gross (oldest first: deal 1)
    const r1 = await call(createReceipt, { body: { owner: String(programme._id), date: "2026-11-20", amountReceived: 42_400, whtRate: 10, cashbook: String(cash._id), matchMode: "oldest" } });
    expect(r1.payload).toMatchObject({ grossAmount: 46_400, whtAmount: 4_000, unallocatedAmount: 0 });
    expect(await commissionOf(d1)).toMatchObject({ receivedAmount: 46_400, collectionStatus: "paid" });
    s = await books("receipt with WHT");
    expect(s.gl["1100"]).toBe(42_400); // WHT is 10% of the 40,000 fee before VAT
    expect(s.gl["1316"]).toBe(4_000);
    expect(s.gl["1315"]).toBe(46_400);

    // 6. part-payment on deal 2, then the rest is written off
    await call(createReceipt, { body: { owner: String(programme._id), date: "2026-11-25", amountReceived: 10_000, cashbook: String(cash._id), matchMode: "oldest" } });
    s = await books("part receipt deal 2");
    const c2 = await commissionOf(d2);
    await call(writeOffOwnerCommission, { params: { id: String(c2._id) }, body: { reason: "Programme won't pay" } });
    expect(await commissionOf(d2)).toMatchObject({ writtenOffAmount: 36_400, collectionStatus: "written_off" });
    s = await books("write-off");
    expect(s.gl["1315"]).toBe(0);
    // of the 36,400 written off, the VAT in it (36,400 × 6,400 / 46,400) is held as relief to claim, not expensed
    expect(s.gl["1317"]).toBe(5_020.69);
    expect(s.gl["5330"]).toBe(31_379.31);
    expect(s.profit).toBe(80_000 - 31_379.31);
    const receivable = await call(commissionReceivableReport, { query: {} });
    expect(receivable.payload.totals.net ?? receivable.payload.totals.outstanding).toBe(s.gl["1315"]);

    // 7. deal 3 earns, can't be cancelled while closed; void the confirmation then cancel → GL for it nets to zero
    const d3 = await newDeal();
    await confirm(d3, 100_000, "2026-12-01");
    s = await books("deal 3 earned");
    expect(s.gl["1315"]).toBe(46_400);
    await expect(call(cancelDeal, { params: { id: String(d3._id) }, body: { cancellationReason: "x" } })).rejects.toThrow(/closed/);
    await voidConfirmation(d3, 0, "Allocation withdrawn");
    await call(cancelDeal, { params: { id: String(d3._id) }, body: { cancellationReason: "Allocation withdrawn" } });
    expect((await commissionOf(d3)).status).toBe("cancelled");
    s = await books("deal 3 cancelled");
    expect(s.gl["1315"]).toBe(0);
    expect(s.profit).toBe(80_000 - 31_379.31);

    // 8. deal 4 is half-way (one live + one voided confirmation); deal 5 is cancelled with a partial deposit
    const d4 = await newDeal();
    await confirm(d4, 25_000, "2026-12-02");
    await confirm(d4, 5_000, "2026-12-03");
    await voidConfirmation(d4, 1, "Duplicate");
    const d5 = await newDeal();
    await confirm(d5, 30_000, "2026-12-02");
    await call(cancelDeal, { params: { id: String(d5._id) }, body: { cancellationReason: "Buyer withdrew" } });
    s = await books("deals 4/5");

    // 9. Dashboard: deposit-only money uses the deposit and agrees with the live confirmations
    const overview = (await call(getSalesOverview, { query: { year: String(TODAY.getFullYear()) } })).payload;
    const live = await SaleDeal.find({ business, status: { $in: ["active", "closed"] } }).lean();
    const confirmedLive = live.reduce((t, d) => t + d.depositConfirmations.filter((x) => !x.voided).reduce((a, x) => a + x.amount, 0), 0);
    const expectedLive = live.reduce((t, d) => t + d.depositAmount, 0);
    expect(confirmedLive).toBe(225_000); // d1 100k + d2 100k + d4 25k
    expect(overview.money).toMatchObject({
      contractValue: 6_000_000, expected: expectedLive, collected: confirmedLive, owed: 75_000,
      depositOnlyDeals: 3, depositsPending: 1, depositsPendingAmount: 75_000, closedNoPayments: 0,
    });
    // agency money the programme still owes: sub-ledger = GL 1315 (no money on account)
    expect(overview.commissions.agencyReceivable).toBe(s.gl["1315"]);
    expect(overview.projects[0]).toMatchObject({ expected: expectedLive, collected: confirmedLive });
  });

  // FIXED Dec 2026 (was): voiding a commission receipt that part-paid a commission which was later written off puts the
  // receipt's amount back on 1315 (GL), but the commission stays "written_off" so no sub-ledger, report or
  // dashboard shows it as owed — Ledger Diagnostics' 1315 check goes out by exactly the voided amount.
  it("a receipt on a commission since written off can't be voided, so 1315 keeps agreeing with what is owed", async () => {
    const c = await makeCompany();
    const { business, call, books } = c;
    const cash = await getAccountByCode(business, "1100");
    const programme = await SaleOwner.create({ business, ownerNumber: `OWN-${++seq}`, fullName: "Boma Yangu", commissionTerms: { expectedPayment: "none" } });
    const project = await SaleProject.create({
      business, projectNumber: `PRJ-${++seq}`, name: "AHP", owner: programme._id, collectionMode: "deposit_only", defaultDepositPct: 5, agencyCommissionRate: 2, agencyCommissionType: "percentage",
    });
    const listing = await SaleListing.create({ business, listingNumber: `L-${++seq}`, title: "Unit", askingPrice: 2_000_000, project: project._id, unitNumber: `W${seq}` });
    const buyer = await SaleBuyer.create({ business, buyerNumber: `B-${seq}`, fullName: "Buyer" });
    const deal = (await call(createDeal, { body: { listing: String(listing._id), buyer: String(buyer._id), agreedPrice: 2_000_000 } })).payload;
    await call(confirmDealDeposit, { params: { id: String(deal._id) }, body: { amount: 100_000, date: "2026-11-01" } });
    const receipt = (await call(createReceipt, { body: { owner: String(programme._id), date: "2026-11-10", amountReceived: 10_000, cashbook: String(cash._id) } })).payload;
    const commission = await SaleOwnerCommission.findOne({ business, deal: deal._id }).lean();
    await call(writeOffOwnerCommission, { params: { id: String(commission._id) }, body: { reason: "Won't pay" } }); // writes off 30,000
    await books("written off");
    const { voidReceipt } = await import("./depositOnlyController.js");
    await expect(call(voidReceipt, { params: { id: String(receipt._id) }, body: { reason: "Cheque bounced" } })).rejects.toThrow(/written off/);
    await books("void refused after write-off");
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────
const fullPriceSetup = async () => {
  const c = await makeCompany();
  const { business, call } = c;
  const cash = await getAccountByCode(business, "1100");
  await call(addChargeType, { body: { code: "water_deposit", name: "Water Deposit", treatment: "deposit_liability" } });
  await call(addChargeType, { body: { code: "legal_fee", name: "Legal Fee", treatment: "fee_income" } });
  const advocate = await SaleAdvocate.create({ business, advocateNumber: `ADV-${++seq}`, fullName: "John Advocate", phone: `0733${seq}` });
  const owner = await SaleOwner.create({ business, ownerNumber: `OWN-${++seq}`, fullName: "Jane Owner", phone: `0722${seq}` });
  const project = await SaleProject.create({ business, projectNumber: `PRJ-${++seq}`, name: `Sabaki ${seq}`, owner: owner._id, assignedAdvocate: advocate._id });
  const newDeal = async () => {
    const n = ++seq;
    const listing = await SaleListing.create({ business, listingNumber: `L-${n}`, title: `Plot ${n}`, askingPrice: 1_000_000, project: project._id, unitNumber: `P${n}` });
    const buyer = await SaleBuyer.create({ business, buyerNumber: `B-${n}`, fullName: `Buyer ${n}`, phone: `0700${n}` });
    return (await call(createDeal, {
      body: {
        listing: String(listing._id), buyer: String(buyer._id), agreedPrice: 1_000_000,
        additionalCharges: [{ chargeType: "water_deposit", label: "Water Deposit", amount: 50_000 }, { chargeType: "legal_fee", label: "Legal Fee", amount: 20_000 }],
      },
    })).payload;
  };
  return { ...c, cash, advocate, owner, project, newDeal };
};

describe("B. full-price edge cases keep the books whole", { timeout: 240000 }, () => {
  it("charges, invoice, back-dated payment, duplicate ref, overpayment, trust, owner payout, recharge, statement", async () => {
    const c = await fullPriceSetup();
    const { business, call, books, cash, advocate, owner, newDeal } = c;
    const deal = await newDeal();
    let s = await books("deal created");
    const profitAtStart = s.profit; // owner commission recognized at creation (no staged schedule)

    // invoice is a document only — no GL
    const before = await FinancialLedgerEntry.countDocuments({ business });
    const inv = await call(createInvoice, { body: { deal: String(deal._id) } });
    expect(inv.payload.totalAmount).toBe(1_070_000);
    expect(await FinancialLedgerEntry.countDocuments({ business })).toBe(before);

    // back-dated (prior month) direct payment split across price + both charges
    const p1 = await call(createPayment, {
      body: {
        deal: String(deal._id), amount: 220_000, paymentType: "installment", paymentMethod: "mpesa", reference: "QAB12CD34", cashbook: String(cash._id), paymentDate: "2026-11-15",
        allocations: [{ chargeType: "purchase_price", amount: 180_000 }, { chargeType: "water_deposit", amount: 20_000 }, { chargeType: "legal_fee", amount: 20_000 }],
      },
    });
    expect(p1.statusCode).toBe(201);
    s = await books("back-dated payment");
    expect(s.gl["1100"]).toBe(220_000);
    expect(s.gl["2163"]).toBe(-20_000); // water deposit held on PS's own account
    expect(s.gl["4440"]).toBe(-20_000); // legal fee income
    expect(s.profit).toBe(profitAtStart + 20_000);
    // it lands in November's books, not December's
    const nov = (await c.report(getIncomeStatementReport, { startDate: "2026-11-01", endDate: "2026-11-30" })).summary;
    expect(nov.totalIncome).toBe(20_000);
    const novTrial = await c.report(getTrialBalanceReport, { asOfDate: "2026-11-30" });
    expect(novTrial.totals.balanced).toBe(true);
    expect(novTrial.rows.find((r) => r.code === "1100")?.netBalance).toBe(220_000);

    // duplicate reference (case-insensitive) rejected, nothing posted
    const n0 = await FinancialLedgerEntry.countDocuments({ business });
    await expect(call(createPayment, { body: { deal: String(deal._id), amount: 1_000, paymentType: "installment", reference: "qab12cd34", cashbook: String(cash._id) } }))
      .rejects.toThrow(/already used/i);
    // overpayment of the price, and of a charge, rejected
    await expect(call(createPayment, { body: { deal: String(deal._id), amount: 900_000, paymentType: "installment", cashbook: String(cash._id) } }))
      .rejects.toThrow(/exceeds/);
    await expect(call(createPayment, { body: { deal: String(deal._id), amount: 40_000, paymentType: "installment", cashbook: String(cash._id), allocations: [{ chargeType: "water_deposit", amount: 40_000 }] } }))
      .rejects.toThrow(/exceeds/);
    expect(await FinancialLedgerEntry.countDocuments({ business })).toBe(n0);
    expect(await SalePayment.countDocuments({ business })).toBe(1);
    await books("rejections");

    // advocate trust receipt (Dr 1314) and settlement to the owner out of trust (Cr 1314)
    const p3 = await call(createPayment, { body: { deal: String(deal._id), amount: 300_000, paymentType: "installment", collectionMethod: "advocate_trust", reference: "TRUST-1" } });
    s = await books("trust receipt");
    expect(s.gl["1314"]).toBe(300_000);
    await call(createOwnerPayout, { body: { owner: String(owner._id), deal: String(deal._id), amount: 150_000, source: "advocate_trust", advocate: String(advocate._id), reference: "TR-OUT-1" } });
    s = await books("owner payout from trust");
    expect(s.gl["1314"]).toBe(150_000);
    const trust = (await call(getAdvocateTrustBalance, { params: { advocateId: String(advocate._id) } })).payload;
    expect(trust.outstanding).toBe(150_000);

    // recharge: owner expense voucher (recoverable) partly remitted by the advocate
    const liability = await getAccountByCode(business, "2120");
    const voucher = (await call(createPaymentVoucher, {
      body: { category: "sale_owner_expense", saleOwner: String(owner._id), liabilityAccount: String(liability._id), amount: 15_000, dueDate: "2026-11-01", status: "approved" },
    })).payload;
    s = await books("recoverable voucher");
    // repaid out of the owner's trust money on this deal: also lowers what's held (1314) and owed (2185)
    await call(createRechargeRemittance, { body: { advocate: String(advocate._id), owner: String(owner._id), deal: String(deal._id), cashbook: String(cash._id), allocations: [{ voucher: String(voucher._id), amount: 10_000 }] } });
    s = await books("recharge remittance");
    expect(s.gl["1314"]).toBe(140_000);
    expect((await call(getAdvocateTrustBalance, { params: { advocateId: String(advocate._id) } })).payload.outstanding).toBe(140_000);
    const outstanding = (await call(listOutstandingRecharges, { query: { advocate: String(advocate._id) } })).payload.data;
    expect(outstanding.reduce((t, v) => t + v.outstanding, 0)).toBe(5_000);
    expect(s.gl["1313"]).toBe(5_000); // 1313 control = outstanding recharges

    // buyer statement agrees with the ledger: price + charges − payments credited for this deal
    const stmt = (await call(createDraftStatement, { body: { deal: String(deal._id), periodStart: "2026-11-01", periodEnd: new Date(TODAY.getFullYear(), 11, 31).toISOString() } })).payload;
    const paymentIds = (await SalePayment.find({ business, deal: deal._id }).select("_id").lean()).map((p) => String(p._id));
    const credits = await FinancialLedgerEntry.find({ business, sourceTransactionType: "property_sale_payment", sourceTransactionId: { $in: paymentIds } }).lean();
    const paidPerGl = credits.filter((e) => e.direction === "credit").reduce((t, e) => t + e.credit, 0);
    expect(credits.filter((e) => e.direction === "debit").reduce((t, e) => t + e.debit, 0)).toBe(paidPerGl); // legs balance
    expect(stmt).toMatchObject({ totalObligation: 1_070_000, totalPaid: paidPerGl, netBalance: 1_070_000 - paidPerGl });
    expect(paidPerGl).toBe(520_000);

    // void the back-dated direct payment: books still whole, the statement follows
    await call(voidPayment, { params: { id: String(p1.payload._id) } });
    s = await books("void direct payment");
    expect(s.gl["2163"]).toBe(0);
    expect(s.gl["4440"]).toBe(0);
    const stmt2 = (await call(createDraftStatement, { body: { deal: String(deal._id), periodStart: "2026-11-01", periodEnd: new Date(TODAY.getFullYear(), 11, 31).toISOString() } })).payload;
    expect(stmt2).toMatchObject({ totalPaid: 300_000, netBalance: 770_000 });
    expect(p3.statusCode).toBe(201);
  });

  // FIXED Dec 2026 (was): an advocate-trust payment can be voided ("refunded") for its full amount even after
  // part of that money has already been paid out of trust to the owner — the refund is larger than what
  // the advocate still holds, and the deal's trust balance goes negative.
  it("refusing a trust refund larger than what is still held in trust", async () => {
    const c = await fullPriceSetup();
    const { call, advocate, owner, newDeal, books } = c;
    const deal = await newDeal();
    const pay = await call(createPayment, { body: { deal: String(deal._id), amount: 300_000, paymentType: "installment", collectionMethod: "advocate_trust", reference: "TRUST-R" } });
    await call(createOwnerPayout, { body: { owner: String(owner._id), deal: String(deal._id), amount: 250_000, source: "advocate_trust", advocate: String(advocate._id), reference: "TR-OUT-R" } });
    await expect(call(voidPayment, { params: { id: String(pay.payload._id) }, body: { refundConfirmed: true, refundReference: "REFUND-1" } }))
      .rejects.toThrow(/trust/i);
    const s = await books("after trust refund attempt");
    expect(s.gl["1314"]).toBe(50_000);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────
describe("C. multi-company isolation", { timeout: 240000 }, () => {
  it("another company's Property Sales activity never shows in this company's reports", async () => {
    const a = await fullPriceSetup();
    const b = await fullPriceSetup();
    const dealA = await a.newDeal();
    await a.call(createPayment, { body: { deal: String(dealA._id), amount: 100_000, paymentType: "installment", cashbook: String(a.cash._id), reference: "SAME-REF" } });
    const snapshot = async () => {
      const s = await a.books("company A");
      const overview = (await a.call(getSalesOverview, { query: {} })).payload;
      return { profit: s.profit, gl: { ...s.gl }, money: overview.money, recs: s.recs, rows: s.trial.rows.map((r) => [r.code, r.netBalance]) };
    };
    const beforeB = await snapshot();

    // company B: same reference is fine there, plus trust money and a payout
    const dealB = await b.newDeal();
    await b.call(createPayment, { body: { deal: String(dealB._id), amount: 400_000, paymentType: "installment", cashbook: String(b.cash._id), reference: "SAME-REF" } });
    await b.call(createPayment, { body: { deal: String(dealB._id), amount: 200_000, paymentType: "installment", collectionMethod: "advocate_trust", reference: "B-TRUST" } });
    await b.books("company B");

    expect(await snapshot()).toEqual(beforeB);
    // A's user asking for B's books by id gets A's own figures, never B's
    const forged = await a.report(getTrialBalanceReport, { business: String(b.business) });
    expect(forged.rows.map((r) => [r.code, r.netBalance])).toEqual(beforeB.rows);
    await expect(a.call(createPayment, { body: { deal: String(dealB._id), amount: 1, paymentType: "installment" } })).rejects.toThrow(/Deal not found/);
  });
});
