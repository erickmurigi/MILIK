// End-to-end audit of one FULL-PRICE Property Sales lifecycle against the books.
//
// After every step the GL must still be whole (trial balance balances, balance sheet difference 0,
// equity = profit) and every Property Sales control account must agree with the module's own records:
//   2185 Owner Clearing          = the owner's live outstanding balance (getOwnerOutstandingBalance)
//   2180 Agent Commission Payable = released (or approved, non-staged) commission − paid out
//   1312 Clawback Receivable      = clawbackReceivable.amount − settledAmount
//   2186 Agency Commission (Unremitted) = outstandingAgencyCommissions()
//   2166 Buyer Advance / Unapplied = "unapplied" allocations on paid payments
//   WHT payable                   = WHT withheld on commission payouts that still stand
//   1314 / 1315                   = propertySaleReconciliations() (Ledger Diagnostics' own checks)
//   1100 cash                     = direct receipts − cashbook payouts + agency commission received
// Buyer-side reports (receivables aging, sales overview) are checked against the payments and schedule.
//
// Control-account and report checks use expect.soft so ONE known bug doesn't hide every later step:
// a failing soft check is a real finding — its message says which step and which figure. See the
// "FIXED (Dec 2026)" comments for the bugs this audit found; they now guard against regressions.
import { describe, it, expect } from "vitest";
import mongoose from "mongoose";
import { callController } from "../../../test/callController.js";
import { createTestCompany, createTestChartOfAccounts, createTestUser, createTestProperty } from "../../../test/factories.js";
import { getAccountByCode } from "../../../test/factories.financial.js";
import ChartOfAccount from "../../../models/ChartOfAccount.js";
import FinancialLedgerEntry from "../../../models/FinancialLedgerEntry.js";
import Unit from "../../../models/Unit.js";
import Tenant from "../../../models/Tenant.js";
import SaleAgent from "../models/SaleAgent.js";
import SaleOwner from "../models/SaleOwner.js";
import SaleAdvocate from "../models/SaleAdvocate.js";
import SaleProject from "../models/SaleProject.js";
import SaleBuyer from "../models/SaleBuyer.js";
import SaleListing from "../models/SaleListing.js";
import SaleDeal from "../models/SaleDeal.js";
import SalePayment from "../models/SalePayment.js";
import SalePaymentSchedule from "../models/SalePaymentSchedule.js";
import SaleCommission from "../models/SaleCommission.js";
import SaleOwnerCommission from "../models/SaleOwnerCommission.js";
import SaleOwnerPayout from "../models/SaleOwnerPayout.js";
import SaleAgencyCommissionPayout from "../models/SaleAgencyCommissionPayout.js";
import { createDeal, closeDeal, cancelDeal } from "./dealsController.js";
import { createPayment, voidPayment } from "./paymentsController.js";
import { updateCommissionStatus } from "./commissionsController.js";
import { updateCommissionReleaseSchedule, updatePmsHandoff } from "./settingsController.js";
import { setSchedule, linkPaymentToSchedule } from "./scheduleController.js";
import { createDraftStatement, approveStatement, reverseStatementApproval } from "./ownerStatementsController.js";
import { createOwnerPayout, getOwnerOutstandingBalance } from "./ownerPayoutsController.js";
import { createAgencyCommissionPayout } from "./agencyCommissionPayoutsController.js";
import { getReceivables } from "./collectionsReportsController.js";
import { getSalesOverview } from "./reportsController.js";
import { outstandingAgencyCommissions } from "../services/agencyCommissionOutstanding.js";
import { propertySaleReconciliations } from "../services/saleReconciliations.js";
import { sumPaidForDeal } from "../services/dealProgress.js";
import { handlePmsHandoffOnDealClose } from "../services/pmsHandoffService.js";
import { getBalanceSheetReport, getIncomeStatementReport, getTrialBalanceReport } from "../../../controllers/propertyController/financialReports.js";

const DAY = 86_400_000;
const daysFromNow = (n) => new Date(Date.now() + n * DAY).toISOString();
const r2 = (n) => Math.round(Number(n || 0) * 100) / 100 + 0; // + 0 turns -0 into 0
// The current month — every posting in this test happens "now".
const periodStart = () => { const d = new Date(); d.setDate(1); d.setHours(0, 0, 0, 0); return d.toISOString(); };
const periodEnd = () => { const d = new Date(); d.setMonth(d.getMonth() + 1, 0); d.setHours(23, 59, 59, 999); return d.toISOString(); };

const waitFor = async (check, { timeout = 5000, interval = 25 } = {}) => {
  const start = Date.now();
  for (;;) {
    const result = await check();
    if (result) return result;
    if (Date.now() - start > timeout) throw new Error("waitFor timed out");
    await new Promise((r) => setTimeout(r, interval));
  }
};

let seq = 0;

const setup = async () => {
  const company = await createTestCompany({ modules: { propertySale: true, accounts: true } });
  await createTestChartOfAccounts(company._id);
  const business = company._id;
  const user = await createTestUser({ company });
  const approver = await createTestUser({ company }); // maker-checker: statements are approved by someone else
  const reportUser = { ...user, isSystemAdmin: true };
  const call = async (fn, opts = {}, as = user) => {
    const res = await callController(fn, { user: as, ...opts });
    return res;
  };

  // Staged release: broker 50% at 30% paid, the rest at 100%; owner (agency) 25% at 30%, rest at 100%.
  await call(updateCommissionReleaseSchedule, {
    body: {
      enabled: true,
      brokerCommissionTiers: [{ thresholdPct: 30, releasePct: 50 }, { thresholdPct: 100, releasePct: 100 }],
      ownerCommissionTiers: [{ thresholdPct: 30, releasePct: 25 }, { thresholdPct: 100, releasePct: 100 }],
    },
  });
  await call(updatePmsHandoff, { body: { enabled: true } });

  const { property } = await createTestProperty({ company });
  const n = ++seq;
  const owner = await SaleOwner.create({ business, ownerNumber: `OWN-${n}`, fullName: "Sabaki Developers Ltd", phone: "0722000222" });
  const advocate = await SaleAdvocate.create({ business, advocateNumber: `ADV-${n}`, fullName: "Wanjiru Advocates", phone: "0733000333" });
  const project = await SaleProject.create({
    business, projectNumber: `PRJ-${n}`, name: "Sabaki Green", owner: owner._id, assignedAdvocate: advocate._id, pmsProperty: property._id,
  });
  const agent = await SaleAgent.create({ business, agentNumber: `AG-${n}`, fullName: "Jane Agent", phone: "0711000111", commissionRate: 3, commissionType: "percentage" });
  const bank = await getAccountByCode(business, "1100");

  const makeDeal = async (price, unitNumber) => {
    const m = ++seq;
    const listing = await SaleListing.create({
      business, listingNumber: `L-${m}`, title: `Apartment ${unitNumber}`, askingPrice: price, project: project._id, unitNumber, propertyType: "Apartment",
    });
    const buyer = await SaleBuyer.create({ business, buyerNumber: `B-${m}`, fullName: `Buyer ${m}`, phone: `0700${String(m).padStart(6, "0")}`, email: `b${m}@example.com` });
    const res = await call(createDeal, {
      body: { listing: String(listing._id), buyer: String(buyer._id), agent: String(agent._id), agreedPrice: price, paymentPlan: "installment" },
    });
    expect(res.statusCode).toBe(201);
    return { deal: res.payload, listing, buyer };
  };

  let ref = 0;
  const pay = async (deal, amount, extra = {}) => {
    const res = await call(createPayment, {
      body: { deal: String(deal._id), amount, paymentType: "installment", cashbook: String(bank._id), reference: `RCPT-${++ref}`, ...extra },
    });
    expect(res.statusCode).toBe(201);
    return res.payload;
  };

  const report = async (fn, query = {}) => (await callController(fn, { user: reportUser, query: { business: String(business), ...query } })).payload;

  // debit − credit over every posted line on an account (same definition as saleReconciliations.glNet)
  const glNet = async (accountId) => {
    if (!accountId) return 0;
    const [row] = await FinancialLedgerEntry.aggregate([
      { $match: { business: new mongoose.Types.ObjectId(String(business)), accountId: new mongoose.Types.ObjectId(String(accountId)), status: { $in: ["approved", "reversed"] } } },
      { $group: { _id: null, d: { $sum: { $ifNull: ["$debit", 0] } }, c: { $sum: { $ifNull: ["$credit", 0] } } } },
    ]);
    return r2((row?.d || 0) - (row?.c || 0));
  };
  const glByCode = async (code) => glNet((await ChartOfAccount.findOne({ business, code }).select("_id").lean())?._id);

  const ownerOutstanding = async () => (await call(getOwnerOutstandingBalance, { params: { ownerId: String(owner._id) } })).payload.outstanding;

  /** Whole-books check + every control account vs its sub-ledger. Returns the figures for step-specific asserts. */
  const books = async (step) => {
    const [trial, sheet, income] = await Promise.all([
      report(getTrialBalanceReport),
      report(getBalanceSheetReport),
      report(getIncomeStatementReport, { startDate: new Date(new Date().getFullYear(), 0, 1).toISOString(), endDate: new Date(Date.now() + DAY).toISOString() }),
    ]);
    const profit = income.summary.netProfit;
    expect(trial.totals.balanced, `${step}: trial balance balanced`).toBe(true);
    expect(sheet.summary.difference, `${step}: balance sheet difference`).toBe(0);
    expect(sheet.summary.totalEquity, `${step}: equity = profit`).toBe(profit);

    // 2185 Owner Clearing (credit = owed to owner) vs owner's outstanding balance
    const ownerGl = r2(-(await glByCode("2185")));
    const ownerSub = r2(await ownerOutstanding());
    expect.soft(ownerSub, `${step}: owner outstanding (sub-ledger) vs 2185 GL ${ownerGl}`).toBe(ownerGl);

    // 2180 Agent Commission Payable vs unpaid released commission
    const commissions = await SaleCommission.find({ business }).lean();
    const commissionSub = r2(commissions.reduce((s, c) => {
      if (c.status === "cancelled") return s;
      const accrued = c.releaseSchedule?.length ? Number(c.releasedAmount || 0) : (["approved", "paid", "reversed"].includes(c.status) ? Number(c.commissionAmount) : 0);
      return s + accrued - Number(c.paidOutAmount || 0);
    }, 0));
    const commissionGl = r2(-(await glByCode("2180")));
    expect.soft(commissionSub, `${step}: unpaid released commission vs 2180 GL ${commissionGl}`).toBe(commissionGl);

    // 1312 clawback receivable
    const clawSub = r2(commissions.reduce((s, c) => s + (c.clawbackReceivable?.amount ? Number(c.clawbackReceivable.amount) - Number(c.clawbackReceivable.settledAmount || 0) : 0), 0));
    expect.soft(clawSub, `${step}: clawback receivable vs 1312 GL`).toBe(await glByCode("1312"));

    // 2186 deferred agency commission
    const dealIds = (await SaleDeal.find({ business }).select("_id").lean()).map((d) => d._id);
    const agencySub = r2((await outstandingAgencyCommissions(business, dealIds)).reduce((s, o) => s + o.outstanding, 0));
    expect.soft(agencySub, `${step}: outstanding agency commission vs 2186 GL`).toBe(r2(-(await glByCode("2186"))));

    // 2166 unapplied buyer credit
    const payments = await SalePayment.find({ business, status: "paid" }).lean();
    const unappliedSub = r2(payments.reduce((s, p) => s + (p.allocations || []).filter((a) => a.chargeType === "unapplied").reduce((t, a) => t + a.amount, 0), 0));
    expect.soft(unappliedSub, `${step}: unapplied buyer credit vs 2166 GL`).toBe(r2(-(await glByCode("2166"))));

    // WHT payable — withheld on commission payouts that still stand (a reversed commission undid its payouts)
    const whtEntry = await FinancialLedgerEntry.findOne({ business, "metadata.postingRole": "wht_payable" }).select("accountId").lean();
    const whtSub = r2(commissions.filter((c) => c.status !== "reversed" && c.status !== "cancelled") // a cancelled commission's WHT is reclaimed from KRA
      .reduce((s, c) => s + (c.payouts || []).reduce((t, p) => t + Number(p.whtAmount || 0), 0), 0));
    expect.soft(whtSub, `${step}: WHT withheld vs WHT payable GL`).toBe(whtEntry ? r2(-(await glNet(whtEntry.accountId))) : 0);

    // 1314 / 1315 — Ledger Diagnostics' own Property Sales checks
    for (const rec of await propertySaleReconciliations(business)) {
      expect.soft(rec.difference, `${step}: ${rec.key} gl=${rec.gl} subledger=${rec.subledger}`).toBe(0);
    }

    // 1100 cash: direct receipts − cashbook disbursements + agency commission received from the advocate
    const directIn = payments.filter((p) => p.collectionMethod !== "advocate_trust").reduce((s, p) => s + p.amount, 0);
    const commissionOut = commissions.filter((c) => c.status !== "reversed")
      .reduce((s, c) => s + (c.payouts || []).filter((p) => p.source !== "advocate_trust").reduce((t, p) => t + p.netAmount, 0), 0);
    const ownerOut = (await SaleOwnerPayout.find({ business, status: { $ne: "cancelled" }, source: "company_cashbook" }).lean()).reduce((s, p) => s + p.amount, 0);
    const agencyIn = (await SaleAgencyCommissionPayout.find({ business, status: { $ne: "cancelled" } }).lean()).reduce((s, p) => s + p.amount, 0);
    expect.soft(r2(directIn - commissionOut - ownerOut + agencyIn), `${step}: cash sub-ledger vs 1100 GL`).toBe(await glByCode("1100"));

    return { profit, ownerGl, ownerSub, commissionGl, trial };
  };

  return { business, user, approver, call, owner, advocate, project, agent, property, bank, makeDeal, pay, report, books, glByCode, ownerOutstanding };
};

describe("Property Sales — full-price sale, end to end, books checked after every step", { timeout: 300000 }, () => {
  it("deal → plan → payments (partial, trust, void, overpayment) → commission tiers/payouts → owner statement/payouts → close → PMS handoff", async () => {
    const ctx = await setup();
    const { business, call, approver, owner, advocate, project, agent, bank, makeDeal, pay, report, books, glByCode, ownerOutstanding } = ctx;

    // ── 1. Deal with a payment plan and a staged, WHT-bearing broker commission ─────────────────────
    const { deal, listing } = await makeDeal(2_000_000, "A-101");
    const dealId = String(deal._id);
    const scheduleRes = await call(setSchedule, {
      body: {
        dealId,
        items: [
          { dueDate: daysFromNow(-40), expectedAmount: 200_000, description: "Deposit" },
          { dueDate: daysFromNow(-10), expectedAmount: 800_000, description: "Instalment 1" },
          { dueDate: daysFromNow(20), expectedAmount: 1_000_000, description: "Instalment 2" },
        ],
      },
    });
    expect(scheduleRes.statusCode).toBe(200);
    const [item1, item2, item3] = scheduleRes.payload.data;
    const link = (item, payment, amount) => call(linkPaymentToSchedule, { params: { id: String(item._id) }, body: { paymentId: String(payment._id), amount } });

    const commission0 = await SaleCommission.findOne({ business, deal: dealId }).lean();
    expect(commission0).toMatchObject({ commissionAmount: 60_000, whtAmount: 3_000, status: "pending", releasedAmount: 0 });
    const ownerCommission0 = await SaleOwnerCommission.findOne({ business, deal: dealId }).lean();
    expect(ownerCommission0).toMatchObject({ commissionAmount: 60_000, releasedAmount: 0 }); // 3% company default, staged → nothing yet
    let b = await books("1. deal created");
    expect(b.ownerGl).toBe(0);

    // ── 2a. Deposit, direct to the bank ──────────────────────────────────────────────────────────────
    const p1 = await pay(deal, 200_000, { paymentType: "deposit" });
    await link(item1, p1, 200_000);
    b = await books("2a. deposit");
    expect(b.ownerGl).toBe(200_000); // owner-linked deal: buyer money is the owner's, never 2151/4410

    // ── 2b. Partial instalment (direct) + a second part into the advocate's trust → crosses 30% ────────
    const p2 = await pay(deal, 300_000);
    await link(item2, p2, 300_000);
    const p3 = await pay(deal, 400_000, { collectionMethod: "advocate_trust" });
    await link(item2, p3, 400_000);
    const c45 = await SaleCommission.findOne({ business, deal: dealId }).lean();
    expect(c45.releasedAmount).toBe(30_000);
    const oc45 = await SaleOwnerCommission.findOne({ business, deal: dealId }).lean();
    expect(oc45.releasedAmount).toBe(15_000);
    expect(oc45.tierReleases[0].deferred).toBe(true); // trust money on the deal → agency income deferred to 2186
    b = await books("2b. 45% paid, first tiers released");
    expect(b.ownerGl).toBe(900_000 - 30_000 - 15_000);
    expect(b.commissionGl).toBe(30_000);

    // Reports: 900,000 received; instalment 1 has 100,000 left and is 10 days overdue.
    let rec = (await report(getReceivables)).totals;
    let overview = (await report(getSalesOverview)).money;
    expect.soft(overview.collected, "2b. overview collected = money received").toBe(900_000);
    expect.soft(overview.overdueAmount, "2b. overview overdue").toBe(100_000);
    expect.soft(rec.balance, "2b. receivables balance").toBe(1_100_000);
    // FIXED Dec 2026 (was: receivables aging ignores amountPaid on a partly-paid instalment): the aging sums
    // expectedAmount (800,000) for an open instalment that already has 700,000 linked, so overdue reads
    // 800,000 and the buckets (800,000 + 1,000,000) add up to more than the 1,100,000 balance.
    expect.soft(rec.overdue, "2b. receivables overdue (unpaid part only)").toBe(100_000);
    expect.soft(r2(rec.overdue + rec.notDue + rec.unscheduled), "2b. receivables buckets add up to balance").toBe(rec.balance);

    // ── 2c. The direct 300,000 bounced → voided ───────────────────────────────────────────────────────
    await call(voidPayment, { params: { id: String(p2._id) } });
    b = await books("2c. payment voided");
    expect(b.ownerGl).toBe(600_000 - 45_000); // tiers stay released (one-way ratchet)
    rec = (await report(getReceivables)).totals;
    overview = (await report(getSalesOverview)).money;
    expect.soft(overview.collected, "2c. overview collected after void").toBe(600_000);
    expect.soft(rec.balance, "2c. receivables balance after void").toBe(1_400_000);
    // FIXED Dec 2026 (was: voidPayment leaves the voided payment linked to the schedule): instalment 1 still counts
    // the voided 300,000 as paid — the overview shows 100,000 overdue, the truth is 400,000.
    expect.soft(overview.overdueAmount, "2c. overview overdue after void").toBe(400_000);
    const item2AfterVoid = await SalePaymentSchedule.findById(item2._id).lean();
    expect.soft(item2AfterVoid.amountPaid, "2c. schedule amountPaid after void").toBe(400_000);

    // ── 2d. Another 400,000 direct → 50% ─────────────────────────────────────────────────────────────
    const p4 = await pay(deal, 400_000);
    const item2Now = await SalePaymentSchedule.findById(item2._id).lean();
    const left2 = r2(item2Now.expectedAmount - item2Now.amountPaid);
    const toItem2 = Math.min(left2, 400_000);
    if (toItem2 > 0) await link(item2, p4, toItem2);
    if (400_000 - toItem2 > 0) await link(item3, p4, r2(400_000 - toItem2));
    b = await books("2d. 50% paid");
    expect(b.ownerGl).toBe(1_000_000 - 45_000);

    // ── 3. Broker commission: approve (staged → no GL), partial payout with WHT ──────────────────────
    const commissionId = String(commission0._id);
    expect((await call(updateCommissionStatus, { params: { id: commissionId }, body: { status: "approved" } }, approver)).statusCode).toBe(200);
    await books("3. commission approved");
    await expect(call(updateCommissionStatus, {
      params: { id: commissionId }, body: { status: "paid", amount: 40_000, payoutDate: new Date().toISOString(), payoutMethod: "bank_transfer", cashbook: String(bank._id) },
    })).rejects.toThrow(/exceeds what's released/); // only 30,000 has released
    const partial = await call(updateCommissionStatus, {
      params: { id: commissionId },
      body: { status: "paid", amount: 10_000, payoutDate: new Date().toISOString(), payoutMethod: "bank_transfer", payoutReference: "EFT-COM-1", cashbook: String(bank._id) },
    });
    expect(partial.payload).toMatchObject({ status: "approved", paidOutAmount: 10_000 });
    expect(partial.payload.payouts[0]).toMatchObject({ amount: 10_000, whtAmount: 500, netAmount: 9_500 });
    b = await books("3. partial commission payout");
    expect(b.commissionGl).toBe(20_000);

    // ── 4. Owner statement: generate, approve, payout partial, reverse approval, payout rest ─────────
    const stmtBody = { owner: String(owner._id), project: String(project._id), periodStart: periodStart(), periodEnd: periodEnd() };
    const draft = await call(createDraftStatement, { body: stmtBody });
    expect(draft.statusCode).toBe(201);
    expect(draft.payload).toMatchObject({ grossProceeds: 1_000_000, companyCommission: 15_000, brokerCommission: 30_000, netBalance: 955_000 });
    expect(draft.payload.netBalance).toBe(r2(-(await glByCode("2185"))));
    const approved = await call(approveStatement, { params: { id: String(draft.payload._id) } }, approver);
    expect(approved.payload.status).toBe("approved");

    const op1 = await call(createOwnerPayout, { body: { owner: String(owner._id), amount: 300_000, cashbook: String(bank._id), reference: "EFT-OWN-1" } });
    expect(op1.statusCode).toBe(201);
    b = await books("4. owner partial payout");
    expect(b.ownerGl).toBe(655_000);

    await expect(call(createDraftStatement, { body: stmtBody })).rejects.toThrow(/already has an approved statement/);
    expect((await call(reverseStatementApproval, { params: { id: String(draft.payload._id) } })).payload.status).toBe("draft");
    const regenerated = await call(createDraftStatement, { body: stmtBody });
    expect(regenerated.payload).toMatchObject({ ownerPayouts: 300_000, netBalance: 655_000 });
    await books("4. statement approval reversed + regenerated");

    // Rest: 385,000 out of the advocate's trust for this deal, the agency's deferred 15,000 remitted
    // from trust to the company, and 270,000 from the company's bank.
    const op2 = await call(createOwnerPayout, {
      body: { owner: String(owner._id), deal: dealId, amount: 385_000, source: "advocate_trust", advocate: String(advocate._id), reference: "TR-OWN-1" },
    });
    expect(op2.statusCode).toBe(201);
    await books("4. owner payout from trust");
    const agencyPayout = await call(createAgencyCommissionPayout, {
      body: { advocate: String(advocate._id), allocations: [{ ownerCommission: String(oc45._id), amount: 15_000 }], cashbook: String(bank._id), reference: "AGY-1" },
    });
    expect(agencyPayout.statusCode).toBe(201);
    await books("4. agency commission remitted from trust");
    const op3 = await call(createOwnerPayout, { body: { owner: String(owner._id), amount: 270_000, cashbook: String(bank._id), reference: "EFT-OWN-2" } });
    expect(op3.statusCode).toBe(201);
    b = await books("4. owner fully paid to date");
    expect(b.ownerGl).toBe(0);
    expect(await glByCode("1314")).toBe(0); // trust fully disbursed

    // ── 2e. Final instalment with a 50,000 overpayment held as unapplied buyer credit → 100% ─────────
    const p5 = await pay(deal, 1_050_000, { allocations: [{ chargeType: "purchase_price", amount: 1_000_000 }, { chargeType: "unapplied", amount: 50_000 }] });
    expect(await sumPaidForDeal(business, deal._id)).toBe(2_000_000);
    const c100 = await SaleCommission.findOne({ business, deal: dealId }).lean();
    expect(c100.releasedAmount).toBe(60_000);
    const oc100 = await SaleOwnerCommission.findOne({ business, deal: dealId }).lean();
    expect(oc100).toMatchObject({ releasedAmount: 60_000, status: "approved" });
    b = await books("2e. fully paid + 50,000 overpayment");
    // GL: owner is owed the price portion only (1,000,000) less commissions released at 100% (45k agency + 30k broker).
    expect(b.ownerGl).toBe(925_000);
    // FIXED Dec 2026 (was: owner statement counts the buyer's unapplied credit as owner proceeds):
    // ownerStatementService uses payment.amount (1,050,000), not the purchase-price allocation the GL
    // credited to 2185 (1,000,000) — outstanding reads 975,000, so the owner can be paid the buyer's money.
    expect.soft(b.ownerSub, "2e. owner outstanding excludes unapplied overpayment").toBe(925_000);
    overview = (await report(getSalesOverview)).money;
    expect.soft(overview.collected, "2e. overview collected = all money received").toBe(2_050_000);
    expect.soft(overview.owed, "2e. overview owed").toBe(0);
    rec = await report(getReceivables);
    expect.soft(rec.total, "2e. fully-paid deal drops out of receivables").toBe(0);

    // ── 3b. Pay the rest of the commission (50,000; its WHT completes the 3,000) ─────────────────────
    const rest = await call(updateCommissionStatus, {
      params: { id: commissionId },
      body: { status: "paid", payoutDate: new Date().toISOString(), payoutMethod: "bank_transfer", payoutReference: "EFT-COM-2", cashbook: String(bank._id) },
    });
    expect(rest.payload).toMatchObject({ status: "paid", paidOutAmount: 60_000 });
    expect(rest.payload.payouts.reduce((s, p) => s + p.whtAmount, 0)).toBe(3_000);
    b = await books("3b. commission fully paid");
    expect(b.commissionGl).toBe(0);

    // ── 5. Close the deal → PMS handoff; a second close changes nothing ──────────────────────────────
    const closed = await call(closeDeal, { params: { id: dealId }, body: {} });
    expect(closed.statusCode).toBe(200);
    let listingAfter = await waitFor(async () => {
      const l = await SaleListing.findById(listing._id).lean();
      return l.pmsTenant ? l : null;
    }).catch(() => null);
    if (!listingAfter) {
      // closeDeal swallows handoff errors into the audit log — run it directly to surface why it didn't link.
      const handoffErr = await handlePmsHandoffOnDealClose({ business, deal: await SaleDeal.findById(dealId).lean() }).then(() => null, (e) => e);
      expect.soft(handoffErr?.message ?? "no error, but no tenant linked", "5. PMS handoff failed on close").toBe(null);
      listingAfter = await SaleListing.findById(listing._id).lean();
    }
    expect(listingAfter.status).toBe("sold");
    expect.soft(await Unit.countDocuments({ business, unitNumber: "A-101" }), "5. one PMS unit").toBe(1);
    expect.soft(await Tenant.countDocuments({ business }), "5. one PMS tenant").toBe(1);
    await expect(call(closeDeal, { params: { id: dealId }, body: {} })).rejects.toThrow(/already closed/);
    await handlePmsHandoffOnDealClose({ business, deal: await SaleDeal.findById(dealId).lean() }).catch(() => {}); // re-run directly
    expect.soft(await Unit.countDocuments({ business, unitNumber: "A-101" }), "5. one PMS unit").toBe(1);
    expect.soft(await Tenant.countDocuments({ business }), "5. one PMS tenant").toBe(1);
    b = await books("5. deal closed + PMS handoff");

    // ── 4b. Final owner payout: what the GL says the owner is owed ──────────────────────────────────
    const op4 = await call(createOwnerPayout, { body: { owner: String(owner._id), amount: 925_000, cashbook: String(bank._id), reference: "EFT-OWN-3" } });
    expect(op4.statusCode).toBe(201);
    b = await books("4b. owner paid in full");
    expect(b.ownerGl).toBe(0);
    expect.soft(await ownerOutstanding(), "4b. owner outstanding is 0 (buyer credit not owed to owner)").toBe(0);

    // Deferred agency commission on money collected DIRECTLY (P5) — see report: 45,000 stays on 2186 because
    // the deal once had trust money, though this tier's cash came to the company; there's no trust left to remit it from.
    const agencyLeft = await outstandingAgencyCommissions(business, [deal._id]);
    console.log("[audit] deferred agency commission still outstanding after close:", agencyLeft.map((a) => a.outstanding), "2186 GL:", await glByCode("2186"), "4430 GL:", await glByCode("4430"));
    void p5; void agent;
  });

  it("a second deal cancelled midway (tiers released, deposit forfeited) leaves the books clean", async () => {
    const { business, call, approver, makeDeal, pay, books, glByCode } = await setup();
    const { deal, listing } = await makeDeal(1_000_000, "B-202");
    const dealId = String(deal._id);

    await pay(deal, 100_000, { paymentType: "deposit" });
    const inst = await pay(deal, 300_000); // 40% → first tiers
    const commission = await SaleCommission.findOne({ business, deal: dealId }).lean();
    expect(commission.releasedAmount).toBe(15_000);
    const ownerCommission = await SaleOwnerCommission.findOne({ business, deal: dealId }).lean();
    expect(ownerCommission.releasedAmount).toBe(7_500);
    expect(ownerCommission.tierReleases[0].deferred).toBe(false); // all direct → agency income recognised now
    let b = await books("6. B 40% paid");
    expect(b.ownerGl).toBe(400_000 - 15_000 - 7_500);
    expect(await glByCode("4430")).toBe(-7_500);

    await call(updateCommissionStatus, { params: { id: String(commission._id) }, body: { status: "approved" } }, approver);
    await books("6. B commission approved");

    await expect(call(cancelDeal, { params: { id: dealId }, body: { depositAction: "forfeit" } })).rejects.toThrow(/must be voided/);
    await call(voidPayment, { params: { id: String(inst._id) } });
    await books("6. B instalment voided");

    const cancelled = await call(cancelDeal, { params: { id: dealId }, body: { depositAction: "forfeit", cancellationReason: "Buyer withdrew" } });
    expect(cancelled.statusCode).toBe(200);
    expect((await SaleListing.findById(listing._id).lean()).status).toBe("available");
    expect((await SaleCommission.findById(commission._id).lean()).status).toBe("cancelled");
    expect((await SaleOwnerCommission.findById(ownerCommission._id).lean()).status).toBe("cancelled");

    b = await books("6. B cancelled");
    expect(b.commissionGl).toBe(0);
    expect(await glByCode("4430")).toBe(0); // agency income reversed — the sale never completed
    expect(b.ownerGl).toBe(100_000); // forfeited deposit stays owed to the owner (documented policy in forfeitDepositIncome)
    expect(b.profit).toBe(0);
  });

  // FIXED Dec 2026 (was): postPropertySaleCommissionClawbackOnCancellation posts sourceTransactionType
  // "property_sale_commission_cancel_clawback" (propertySaleAccountingService.js ~1210), which is NOT in
  // FinancialLedgerEntry's sourceTransactionType enum (models/FinancialLedgerEntry.js ~102 only has
  // "property_sale_commission_clawback"). So ANY cancellation of a deal — or of a commission — whose broker
  // commission was partly paid out fails with a 422, and because cancelDeal runs the tier reversals in the
  // same Promise.all, those may already have posted before the deal is "rolled back" to active.
  it("cancelling a deal whose broker commission was partly paid out (clawback) works and leaves the books clean", async () => {
    const { business, call, approver, bank, makeDeal, pay, books, glByCode } = await setup();
    const { deal, listing } = await makeDeal(1_000_000, "C-303");
    const dealId = String(deal._id);

    const inst = await pay(deal, 400_000); // 40% → first tiers: broker 15,000, agency 7,500
    const commission = await SaleCommission.findOne({ business, deal: dealId }).lean();
    await call(updateCommissionStatus, { params: { id: String(commission._id) }, body: { status: "approved" } }, approver);
    const part = await call(updateCommissionStatus, {
      params: { id: String(commission._id) },
      body: { status: "paid", amount: 5_000, payoutDate: new Date().toISOString(), payoutMethod: "bank_transfer", payoutReference: "EFT-C-1", cashbook: String(bank._id) },
    });
    expect(part.payload).toMatchObject({ status: "approved", paidOutAmount: 5_000 });
    expect(part.payload.payouts[0].whtAmount).toBe(250);
    await books("7. C partial commission payout");
    await call(voidPayment, { params: { id: String(inst._id) } });
    await books("7. C instalment voided");

    const cancelled = await call(cancelDeal, { params: { id: dealId }, body: { cancellationReason: "Buyer withdrew" } }).catch((err) => err);
    expect.soft(cancelled.statusCode ?? cancelled.status, `7. cancelDeal with a part-paid commission: ${cancelled.message}`).toBe(200);

    const dealAfter = await SaleDeal.findById(dealId).lean();
    if (cancelled.statusCode !== 200) {
      // The 422 says "rolled back to active" — the books must then look exactly as before the attempt.
      expect(dealAfter.status).toBe("active");
      // Promise.all rejects on the first failure while the tier reversals keep running — the GL shows them posted.
      const b = await books("7. C after FAILED cancel (should be untouched)");
      expect.soft(b.commissionGl, "7. 2180 after failed cancel").toBe(10_000);
      return;
    }
    expect((await SaleListing.findById(listing._id).lean()).status).toBe("available");
    const cAfter = await SaleCommission.findById(commission._id).lean();
    expect(cAfter.status).toBe("cancelled");
    // the agent received 4,750 (5,000 less 250 WHT): that is what they owe back; the WHT is reclaimed from KRA
    expect(cAfter.clawbackReceivable).toMatchObject({ amount: 4_750, status: "outstanding" });
    const b = await books("7. C cancelled");
    expect(b.commissionGl).toBe(0);
    expect(await glByCode("1312")).toBe(4_750);
  });
});
