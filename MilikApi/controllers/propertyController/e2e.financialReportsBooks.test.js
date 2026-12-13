// End-to-end audit of the Financial Accounting REPORTING side and PERIOD CONTROL, over a realistic year (and the year
// before it) of mixed activity: multi-line journals tagged with cost centres, payment vouchers, a PMS rent invoice and
// receipt, Property Sales payments, a fixed-asset purchase, a long-term loan, reversals, voids and a soft-deleted account.
//
// Cross-report checks use expect.soft so one disagreement does not hide the next. Every disagreement this audit found
// is pinned in "known reporting bugs" below as an it.fails test with a hard expectation of the CORRECT behaviour: when
// a bug is fixed that test starts failing ("expected to fail") and should be turned into a normal it().
// Everything runs in the in-memory replica set only.
import { describe, it, expect } from "vitest";
import { EventEmitter } from "node:events";
import { callController } from "../../test/callController.js";
import { routeHandler } from "../../test/routeHandler.js";
import {
  allowSelfApproval, createTestChartOfAccounts, createTestCompany, createTestCompanySettings, createTestLandlord, createTestProperty,
  createTestTenant, createTestUnit, createTestUser,
} from "../../test/factories.js";
import { getAccountByCode } from "../../test/factories.financial.js";
import chartRouter from "../../routes/chartOfAccounts.js";
import ChartOfAccount from "../../models/ChartOfAccount.js";
import CostCentre from "../../models/CostCentre.js";
import FinancialLedgerEntry from "../../models/FinancialLedgerEntry.js";
import JournalEntry from "../../models/JournalEntry.js";
import PaymentVoucher from "../../models/PaymentVoucher.js";
import RentPayment from "../../models/RentPayment.js";
import SaleAgent from "../../modules/propertySale/models/SaleAgent.js";
import SaleBuyer from "../../modules/propertySale/models/SaleBuyer.js";
import SaleListing from "../../modules/propertySale/models/SaleListing.js";
import SaleOwner from "../../modules/propertySale/models/SaleOwner.js";
import SalePayment from "../../modules/propertySale/models/SalePayment.js";
import SaleProject from "../../modules/propertySale/models/SaleProject.js";
import { createDeal } from "../../modules/propertySale/controllers/dealsController.js";
import {
  createPayment as createSalePayment, updatePayment as updateSalePayment, voidPayment as voidSalePayment,
} from "../../modules/propertySale/controllers/paymentsController.js";
import { createJournalEntry, postJournalEntry, reverseJournalEntry, updateJournalEntry } from "./journalEntries.js";
import { createPaymentVoucher, updatePaymentVoucherStatus } from "./paymentVoucher.js";
import { createPayment as createReceipt, reversePayment as reverseReceipt } from "./rentPayment.js";
import { createTenantInvoice } from "./tenantInvoices.js";
import {
  getAPAgingReport, getBalanceSheetReport, getCashFlowReport, getFinancialRatios, getIncomeStatementReport, getTrialBalanceReport,
} from "./financialReports.js";
import { getTagSummaryReport } from "./tagReports.js";
import { createBudget, getBudget } from "./budgets.js";
import { runIntegrityReport } from "./ledgerDiagnostics.js";
import {
  closeAccountingPeriod, generateAccountingYear, getAccountingPeriods, lockAccountingPeriod, reopenAccountingPeriod,
} from "./accountingPeriods.js";
import { findCashAccounts } from "../../services/accountsDashboardService.js";
import { cacheReport, invalidateReportsOnWrite } from "../../utils/reportCache.js";

const NOW = new Date();
const Y = NOW.getFullYear();
const PY = Y - 1;
// Local (server) time. The test machine runs on Africa/Nairobi (UTC+3), the zone Milik's periods are defined in.
const at = (year, month, day, hour = 10, minute = 0) => new Date(year, month - 1, day, hour, minute);
const ymd = (year, month, day) => `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
const r2 = (n) => Math.round(Number(n || 0) * 100) / 100 + 0;
const sum = (xs, f = (x) => x) => r2(xs.reduce((s, x) => s + Number(f(x) || 0), 0));
const TODAY = ymd(Y, NOW.getMonth() + 1, NOW.getDate());

const listAccounts = routeHandler(chartRouter, "get", "/");
const accountActivity = routeHandler(chartRouter, "get", "/:id/activity");
const deleteAccount = routeHandler(chartRouter, "delete", "/:id");

// ─── Company + helpers ────────────────────────────────────────────────────────────────────────────
const setup = async () => {
  const company = await createTestCompany({
    companyMode: "property_manager", fiscalStartMonth: "January",
    modules: { propertyManagement: true, propertySale: true, accounts: true },
  });
  await createTestCompanySettings({ company });
  await allowSelfApproval(company);
  await createTestChartOfAccounts(company._id);
  const user = { ...(await createTestUser({ company })), isSystemAdmin: true };
  const business = String(company._id);

  const acc = async (code) => getAccountByCode(company._id, code);
  const groupOf = { asset: "assets", liability: "liabilities", expense: "expenses", income: "income", equity: "equity" };
  const mk = (code, name, type, subGroup) => ChartOfAccount.create({ business: company._id, code, name, type, group: groupOf[type], subGroup, isPosting: true });
  const a = {
    cash: await acc("1100"), bank: await acc("1110"), capital: await acc("3100"), fee: await acc("4200"), commission: await acc("4210"),
    exp: await acc("5200"), charges: await acc("5201"), accrued: await acc("2120"), rent: await acc("4100"),
    vehicle: await mk("1500", "Motor Vehicles", "asset", "Fixed Assets"),
    loan: await mk("2500", "Bank Loan", "liability", "Long-term Liabilities"),
    travel: await mk("5998", "Old Travel Expense", "expense", "Operating Expenses"),
  };
  const ccA = await CostCentre.create({ business: company._id, name: "Lettings" });
  const ccB = await CostCentre.create({ business: company._id, name: "Admin" });

  const call = async (fn, opts = {}) => {
    const { statusCode, payload } = await callController(fn, { user, ...opts });
    expect(statusCode, payload?.message).toBeLessThan(300);
    return payload;
  };
  const report = async (fn, query = {}) => (await callController(fn, { user, query: { business, ...query } })).payload;
  const activity = async (account, query = {}) =>
    (await callController(accountActivity, { user, params: { id: String(account._id || account) }, query: { business, limit: 5000, ...query } })).payload.data;

  // A posted multi-line journal. lines: [[account, debit, credit, costCentre?], ...]
  const journal = async (date, lines, narration = "journal") => {
    const j = await call(createJournalEntry, {
      body: {
        date, narration,
        lines: lines.map(([account, debit, credit, cc]) => ({
          account: String(account._id), debit, credit, ...(cc ? { dimensions: { costCentre: String(cc._id) } } : {}),
        })),
      },
    });
    await call(postJournalEntry, { params: { id: String(j._id) } });
    return j;
  };
  let ref = 0;
  const voucher = (amount, extra = {}) => call(createPaymentVoucher, {
    body: {
      category: "company_operational", debitAccount: String(a.exp._id), liabilityAccount: String(a.accrued._id), settlementAccount: String(a.cash._id),
      amount, reference: `V-${++ref}`, narration: "voucher", status: "paid", ...extra,
    },
  });

  return { company, business, user, a, ccA, ccB, call, report, activity, journal, voucher, nextRef: () => `R-${++ref}` };
};

// PMS: one property, unit and tenant whose rent is billed and received (rent is the landlord's money).
const setupPms = async (c, moveIn) => {
  const { landlord } = await createTestLandlord({ company: c.company });
  const { property } = await createTestProperty({
    company: c.company, landlord, commissionPercentage: 10, commissionPaymentMode: "percentage", commissionRecognitionBasis: "received", dateAcquired: moveIn,
  });
  const { unit } = await createTestUnit({ property, company: c.company, rent: 10000 });
  const { tenant } = await createTestTenant({ unit, property, company: c.company, rent: 10000, depositHeldBy: "Management Company", moveInDate: moveIn });
  const who = { tenant: String(tenant._id), unit: String(unit._id), property: String(property._id), landlord: String(landlord._id) };
  const bill = (amount, on) => c.call(createTenantInvoice, {
    body: { business: c.business, ...who, category: "RENT_CHARGE", amount, invoiceDate: on, dueDate: on, description: "Rent" },
  });
  const receiveRaw = (amount, on) => callController(createReceipt, {
    user: c.user,
    body: {
      business: c.business, tenant: who.tenant, unit: who.unit, amount, paymentDate: on, bookingDate: on, bankingDate: on, recordDate: on,
      month: on.getMonth() + 1, year: on.getFullYear(), paymentMethod: "mobile_money", cashbook: "Cash on Hand", referenceNumber: c.nextRef(), isConfirmed: true,
    },
  });
  const receive = async (amount, on) => {
    const { statusCode, payload } = await receiveRaw(amount, on);
    expect(statusCode, payload?.message).toBeLessThan(300);
    return payload;
  };
  return { property, who, bill, receive, receiveRaw };
};

// Property Sales: one active deal whose payments land in Cash on Hand.
const setupSale = async (c) => {
  const owner = await SaleOwner.create({ business: c.company._id, ownerNumber: "OWN-1", fullName: "Developer Ltd", phone: "0722000222" });
  const project = await SaleProject.create({ business: c.company._id, projectNumber: "PRJ-1", name: "Green Estate", owner: owner._id });
  const agent = await SaleAgent.create({ business: c.company._id, agentNumber: "AG-1", fullName: "Jane Agent", phone: "0711000111", commissionRate: 3, commissionType: "percentage" });
  const listing = await SaleListing.create({ business: c.company._id, listingNumber: "L-1", title: "Plot 1", askingPrice: 1_000_000, project: project._id, unitNumber: "1", propertyType: "Apartment" });
  const buyer = await SaleBuyer.create({ business: c.company._id, buyerNumber: "B-1", fullName: "Buyer One", phone: "0700000001", email: "b1@example.com" });
  const deal = await c.call(createDeal, { body: { listing: String(listing._id), buyer: String(buyer._id), agent: String(agent._id), agreedPrice: 1_000_000, paymentPlan: "installment" } });
  const pay = (amount, paymentDate) => c.call(createSalePayment, {
    body: { deal: String(deal._id), amount, paymentType: "installment", cashbook: String(c.a.cash._id), reference: c.nextRef(), paymentDate },
  });
  return { project, deal, pay };
};

// ─── The year ─────────────────────────────────────────────────────────────────────────────────────
// Prior year (PY) profit = 80,000 + 10,000 − 20,000 = 70,000, all from company journals.
const buildYear = async (c) => {
  const { a, ccA, ccB, journal, voucher, call } = c;
  const j = {};
  j.capital = await journal(at(PY, 1, 1, 0, 0), [[a.bank, 500000, 0], [a.capital, 0, 500000]], "Capital injected at the first minute of the prior year");
  j.pyExpense = await journal(at(PY, 3, 15), [[a.exp, 20000, 0, ccA], [a.cash, 0, 20000]]);
  j.pyIncomeMidYear = await journal(at(PY, 6, 30, 23, 59), [[a.cash, 80000, 0], [a.fee, 0, 80000, ccB]]);
  j.pyLastMinute = await journal(at(PY, 12, 31, 23, 59), [[a.cash, 10000, 0], [a.fee, 0, 10000]], "Last minute of the prior year");

  j.yFirstMinute = await journal(at(Y, 1, 1, 0, 0), [[a.exp, 3000, 0], [a.cash, 0, 3000]], "First minute of the year");
  j.vehicle = await journal(at(Y, 2, 10), [[a.vehicle, 100000, 0], [a.bank, 0, 100000]]);
  j.travel = await journal(at(Y, 2, 20), [[a.travel, 4000, 0], [a.cash, 0, 4000]]);
  j.loan = await journal(at(Y, 3, 5), [[a.bank, 200000, 0], [a.loan, 0, 200000]]);
  j.aprilLastMinute = await journal(at(Y, 4, 30, 23, 59), [[a.cash, 45000, 0], [a.fee, 0, 45000, ccA]], "23:59 on 30 April");
  j.mayFirstMinute = await journal(at(Y, 5, 1, 0, 0), [[a.charges, 7500, 0, ccB], [a.cash, 0, 7500]], "00:00 on 1 May");
  j.toReverse = await journal(at(Y, 6, 15), [[a.cash, 9999, 0], [a.commission, 0, 9999, ccA]], "Posted in error");
  await call(reverseJournalEntry, { params: { id: String(j.toReverse._id) }, body: { reason: "Posted in error" } });

  const v1 = await voucher(12000, { dueDate: at(Y, 7, 10), paidDate: at(Y, 7, 10) });
  const v2 = await voucher(5000, { dueDate: at(Y, 8, 10), paidDate: at(Y, 8, 10) });
  await call(updatePaymentVoucherStatus, { params: { id: String(v2._id) }, body: { status: "reversed", reason: "Duplicate" } });
  const v3 = await voucher(8000, { status: "approved", dueDate: NOW, paidDate: undefined }); // accrued today, unpaid: Dr 5200 / Cr 2120

  const pms = await setupPms(c, at(Y, 8, 1));
  await pms.bill(10000, at(Y, 9, 1));
  await pms.receive(10000, at(Y, 9, 6));

  const sale = await setupSale(c);
  await sale.pay(50000, at(Y, 10, 15));
  const voided = await sale.pay(20000, at(Y, 10, 20));
  await call(voidSalePayment, { params: { id: String(voided._id) }, body: {} });

  // A cost account with history is emptied into 5200 and deleted from the chart: it is soft-deleted (inactive) and its
  // February history must stay in every report. (The chart refuses to delete any account with a non-zero LIFETIME
  // balance, so a P&L account has to be emptied by a journal first.)
  j.travelOut = await journal(at(Y, 3, 31), [[a.exp, 4000, 0], [a.travel, 0, 4000]], "Close Old Travel into Management Expense");
  const del = await call(deleteAccount, { params: { id: String(a.travel._id) }, query: { business: c.business } });
  return { j, v1, v2, v3, pms, sale, del };
};

const tbMap = (tb) => new Map(tb.rows.map((r) => [r.code, r.netBalance]));
const cashCodes = async (c) => (await findCashAccounts(c.company._id)).map((x) => x.code);
const cashFromTb = async (c, tb) => { const m = tbMap(tb); return sum(await cashCodes(c), (code) => m.get(code) || 0); };
const isRow = (is, code) => [...is.income.sections, ...is.expenses.sections].flatMap((s) => s.rows).find((r) => r.code === code)?.amount || 0;

describe("financial reports agree with each other over a year of mixed activity", { timeout: 300000 }, () => {
  it("trial balance, balance sheet, income statement, cash flow, ratios, ledger activity and chart balances agree", async () => {
    const c = await setup();
    const { a } = c;
    const y = await buildYear(c);
    expect(y.del.softDeleted, "an account with history is soft-deleted, not removed").toBe(true);

    const [tb, bs, isY, isPY, cf, ratios] = await Promise.all([
      c.report(getTrialBalanceReport, { asOfDate: TODAY }),
      c.report(getBalanceSheetReport, { asOfDate: TODAY }),
      c.report(getIncomeStatementReport, { startDate: ymd(Y, 1, 1), endDate: TODAY }),
      c.report(getIncomeStatementReport, { startDate: ymd(PY, 1, 1), endDate: ymd(PY, 12, 31) }),
      c.report(getCashFlowReport, { startDate: ymd(Y, 1, 1), endDate: TODAY }),
      c.report(getFinancialRatios, { asOfDate: TODAY }),
    ]);
    const m = tbMap(tb);

    // 1. The books balance
    expect.soft(tb.totals.balanced, `TB difference ${tb.totals.difference}`).toBe(true);
    expect.soft(bs.summary.difference, "BS assets − (liabilities + equity)").toBe(0);

    // 2. Equity = capital + retained earnings (prior years) + current-year earnings
    expect.soft(isPY.summary.netProfit, "prior-year profit").toBe(70000);
    expect.soft(bs.equity.retainedEarnings, "BS retained earnings = prior-year Income Statement profit").toBe(isPY.summary.netProfit);
    expect.soft(bs.equity.currentPeriodEarnings, "BS current-year earnings = this year's Income Statement profit").toBe(isY.summary.netProfit);
    expect.soft(bs.summary.totalEquity, "BS equity = 500,000 capital + RE + CYE").toBe(r2(500000 + isPY.summary.netProfit + isY.summary.netProfit));
    expect.soft(m.get("RE"), "TB retained-earnings line = prior-year profit").toBe(70000);

    // 3. Income statement vs the trial balance, account by account (company-owned accounts: rent is the landlord's)
    for (const code of ["4200", "5200", "5201", "5998", "4210"]) {
      expect.soft(isRow(isY, code), `IS row ${code} = TB current-year balance`).toBe(m.get(code) || 0);
    }
    expect.soft(isRow(isY, "4200"), "fee income this year = 45,000 (30 Apr 23:59)").toBe(45000);
    expect.soft(isRow(isY, "5201"), "1 May 00:00 charge counted this year").toBe(7500);
    const isFeb = await c.report(getIncomeStatementReport, { startDate: ymd(Y, 2, 1), endDate: ymd(Y, 2, 28) });
    expect.soft(isRow(isFeb, "5998"), "soft-deleted account's February cost still on the February IS").toBe(4000);
    expect.soft(tbMap(await c.report(getTrialBalanceReport, { asOfDate: ymd(Y, 2, 28) })).get("5998"), "soft-deleted account on the February TB").toBe(4000);
    const travelAct = await c.activity(a.travel, { startDate: ymd(Y, 1, 1), endDate: TODAY });
    expect.soft(travelAct.entries.length, "soft-deleted account's ledger activity still readable").toBe(2);
    expect.soft(isRow(isY, "4210"), "reversed commission journal nets to zero").toBe(0);
    expect.soft(isRow(isY, "5200"), "5200 = 3,000 + 4,000 reclass + 12,000 voucher + 8,000 accrual (reversed 5,000 voucher excluded)").toBe(27000);
    const ownIncome = sum(tb.rows.filter((r) => r.type === "income" && r.code !== "4100"), (r) => r.netBalance);
    const expenses = sum(tb.rows.filter((r) => r.type === "expense"), (r) => r.netBalance);
    expect.soft(isY.summary.netProfit, "IS profit = TB own income − expenses").toBe(r2(ownIncome - expenses));

    // 4. Cash flow
    const cashNow = await cashFromTb(c, tb);
    const tbOpen = await c.report(getTrialBalanceReport, { asOfDate: ymd(PY, 12, 31) });
    const cashOpen = await cashFromTb(c, tbOpen);
    expect.soft(cashOpen, "cash at 31 Dec PY includes the 23:59 entry").toBe(570000);
    expect.soft(cf.summary.openingCash, "CF opening = TB cash at prior year end").toBe(cashOpen);
    expect.soft(cf.summary.closingCash, "CF closing = TB cash today").toBe(cashNow);
    expect.soft(r2(cf.summary.openingCash + cf.summary.netChange), "opening + net change = closing").toBe(cf.summary.closingCash);
    expect.soft(cf.summary.netCashFromInvesting, "vehicle purchase is investing").toBe(-100000);
    expect.soft(cf.summary.netCashFromFinancing, "bank loan is financing").toBe(200000);
    expect.soft(m.get("1110"), "bank: 500,000 − 100,000 + 200,000").toBe(600000);
    expect.soft(m.get("1100"), "cash: 70,000 PY − 3,000 − 4,000 + 45,000 − 7,500 − 12,000 + 10,000 rent + 50,000 sale").toBe(148500);

    // 5. Ratios' components agree with the statements
    expect.soft(ratios.components.totalEquity, "ratios equity = BS equity").toBe(bs.summary.totalEquity);
    expect.soft(r2(ratios.components.currentAssets + ratios.components.nonCurrentAssets), "ratios assets = BS assets").toBe(bs.summary.totalAssets);
    expect.soft(r2(ratios.components.currentLiabilities + ratios.components.nonCurrentLiabilities), "ratios liabilities = BS liabilities").toBe(bs.summary.totalLiabilities);
    expect.soft(ratios.components.nonCurrentAssets, "non-current assets = the vehicle").toBe(100000);
    // (ratios.components.netIncome is all-time profit, not this year's: see "known reporting bugs")

    // 6. Ledger Activity = TB for every account. Balance-sheet accounts: the closing balance. P&L accounts: Ledger
    // Activity runs a lifetime balance (opening = everything before the start date), the TB shows this fiscal year, so
    // the comparable figure is the movement from 1 Jan.
    for (const row of tb.rows.filter((r) => !r.isComputed)) {
      const pnl = row.type === "income" || row.type === "expense";
      const data = await c.activity(row._id, { ...(pnl ? { startDate: ymd(Y, 1, 1) } : {}), endDate: TODAY });
      expect.soft(pnl ? r2(data.closingBalance - data.openingBalance) : data.closingBalance, `activity ${row.code} = TB`).toBe(row.netBalance);
      if (data.entries.length) expect.soft(data.entries[0].runningBalance, `newest running balance ${row.code} = closing`).toBe(data.closingBalance);
      if (data.entries.length) {
        const oldest = data.entries[data.entries.length - 1];
        const debitNormal = ["asset", "expense"].includes(row.type);
        const move = debitNormal ? oldest.debit - oldest.credit : oldest.credit - oldest.debit;
        expect.soft(r2(oldest.runningBalance - move), `oldest running balance ${row.code} steps back to the opening`).toBe(data.openingBalance);
      }
    }
    // pages: page 2's first running balance continues page 1's last
    const p1 = await c.activity(a.cash, { limit: 3, page: 1 });
    const p2 = await c.activity(a.cash, { limit: 3, page: 2 });
    const last1 = p1.entries[p1.entries.length - 1];
    expect.soft(p2.entries[0].runningBalance, "page 2 running balance continues page 1").toBe(r2(last1.runningBalance - (last1.debit - last1.credit)));

    // 7. Chart of Accounts balances (aggregation service) = TB for balance-sheet accounts
    const chart = (await callController(listAccounts, { user: c.user, query: { business: c.business } })).payload;
    for (const row of tb.rows.filter((r) => !r.isComputed && !["income", "expense"].includes(r.type))) {
      expect.soft(r2(chart.find((x) => x.code === row.code)?.balance), `chart balance ${row.code} = TB`).toBe(row.netBalance);
    }
    expect.soft(chart.some((x) => x.code === "5998"), "soft-deleted account with history still listed").toBe(true);
    expect.soft(chart.find((x) => x.code === "5998")?.isActive, "listed as inactive").toBe(false);

    // 8. Ledger Diagnostics: the GL is whole
    const integrity = (await callController(runIntegrityReport, { user: c.user, query: { business: c.business } })).payload;
    expect.soft(integrity.detail.glBalance.balanced, "integrity: GL balanced").toBe(true);
    expect.soft(integrity.detail.unbalancedGroups.length, "integrity: no unbalanced journal groups").toBe(0);

    // 9. AP aging vs the payable: the 8,000 accrued voucher is the only thing owed
    const ap = await c.report(getAPAgingReport);
    expect.soft(ap.totals.total, "AP aging total = Accrued Expenses (2120) on the TB").toBe(m.get("2120"));
  });

  it("date boundaries: month/year edges, as-at dates, back-dating, and prior-year profit rolling into retained earnings", async () => {
    const c = await setup();
    const { a } = c;
    await buildYear(c);

    // Year edge: 31 Dec PY 23:59 is in PY; 1 Jan Y 00:00 is in Y
    const bsPY = await c.report(getBalanceSheetReport, { asOfDate: ymd(PY, 12, 31) });
    expect.soft(bsPY.equity.currentPeriodEarnings, "PY earnings at 31 Dec PY include the 23:59 income").toBe(70000);
    expect.soft(bsPY.equity.retainedEarnings, "nothing before PY").toBe(0);
    expect.soft(bsPY.summary.difference).toBe(0);
    const bsJan1 = await c.report(getBalanceSheetReport, { asOfDate: ymd(Y, 1, 1) });
    expect.soft(bsJan1.equity.retainedEarnings, "on 1 Jan Y, PY profit has rolled into retained earnings").toBe(70000);
    expect.soft(bsJan1.equity.currentPeriodEarnings, "1 Jan 00:00 expense is in the new year").toBe(-3000);
    const tbJan1 = await c.report(getTrialBalanceReport, { asOfDate: ymd(Y, 1, 1) });
    expect.soft(tbMap(tbJan1).get("4200") || 0, "TB on 1 Jan Y shows no current-year fee income").toBe(0);
    expect.soft(tbMap(tbJan1).get("RE"), "TB RE line on 1 Jan Y").toBe(70000);
    expect.soft(tbJan1.totals.balanced).toBe(true);

    // Month edge: 30 Apr 23:59 belongs to April, 1 May 00:00 to May
    const tbApr = tbMap(await c.report(getTrialBalanceReport, { asOfDate: ymd(Y, 4, 30) }));
    expect.soft(tbApr.get("4200"), "30 Apr 23:59 income in April").toBe(45000);
    expect.soft(tbApr.get("5201") || 0, "1 May 00:00 charge not in April").toBe(0);
    const isMay = await c.report(getIncomeStatementReport, { startDate: ymd(Y, 5, 1), endDate: ymd(Y, 5, 31) });
    expect.soft(isRow(isMay, "5201"), "May IS includes 1 May 00:00").toBe(7500);
    expect.soft(isRow(isMay, "4200"), "May IS excludes 30 Apr 23:59").toBe(0);
    const cfMay = await c.report(getCashFlowReport, { startDate: ymd(Y, 5, 1), endDate: ymd(Y, 5, 31) });
    expect.soft(cfMay.summary.netChange, "May cash movement = −7,500").toBe(-7500);

    // As at a past date: later entries are excluded everywhere
    const mar31 = ymd(Y, 3, 31);
    const [tbMar, bsMar, cfQ1, ratiosMar] = await Promise.all([
      c.report(getTrialBalanceReport, { asOfDate: mar31 }), c.report(getBalanceSheetReport, { asOfDate: mar31 }),
      c.report(getCashFlowReport, { startDate: ymd(Y, 1, 1), endDate: mar31 }), c.report(getFinancialRatios, { asOfDate: mar31 }),
    ]);
    const cashMar = await cashFromTb(c, tbMar);
    expect.soft(cashMar, "cash at 31 Mar: 570,000 − 3,000 − 100,000 − 4,000 + 200,000").toBe(663000);
    expect.soft(cfQ1.summary.closingCash, "Q1 cash flow closing = TB cash at 31 Mar").toBe(cashMar);
    expect.soft(bsMar.summary.totalEquity, "equity at 31 Mar = 500,000 + 70,000 − 7,000").toBe(563000);
    expect.soft(ratiosMar.components.totalEquity, "ratios as at 31 Mar = BS").toBe(bsMar.summary.totalEquity);
    expect.soft(bsMar.summary.difference).toBe(0);

    // Back-dated entry posted today into February: changes the February balance sheet, not only today's
    const before = await c.report(getBalanceSheetReport, { asOfDate: ymd(Y, 2, 28) });
    await c.journal(at(Y, 2, 15), [[a.exp, 1234, 0], [a.cash, 0, 1234]], "back-dated");
    const after = await c.report(getBalanceSheetReport, { asOfDate: ymd(Y, 2, 28) });
    expect.soft(r2(before.summary.totalAssets - after.summary.totalAssets), "back-dated expense lowers Feb assets").toBe(1234);
    expect.soft(r2(before.equity.currentPeriodEarnings - after.equity.currentPeriodEarnings)).toBe(1234);
    expect.soft(after.summary.difference).toBe(0);

    // Ledger Activity as at a past date, before a reversal made later (today), must show what the TB showed then.
    const tbJun = tbMap(await c.report(getTrialBalanceReport, { asOfDate: ymd(Y, 6, 30) }));
    expect.soft(tbJun.get("4210"), "TB at 30 Jun still shows the commission reversed later").toBe(9999);
    const actJunAll = await c.activity(a.commission, { startDate: ymd(Y, 1, 1), endDate: ymd(Y, 6, 30), includeReversed: "true" });
    expect.soft(actJunAll.closingBalance, "activity with includeReversed matches the TB at 30 Jun").toBe(9999);
    // (the DEFAULT Ledger Activity view does not: see "known reporting bugs")
  });

  it("budgets use the same figures as the income statement (period start and monthly buckets)", async () => {
    const c = await setup();
    const { a } = c;
    await buildYear(c);
    const budget = await c.call(createBudget, {
      body: {
        name: `FY ${Y}`, periodStart: ymd(Y, 1, 1), periodEnd: ymd(Y, 12, 31),
        lines: [
          { account: String(a.exp._id), budgetedAmount: 30000 },
          { account: String(a.fee._id), budgetedAmount: 60000 },
          { account: String(a.charges._id), monthlyAmounts: [{ month: `${Y}-04`, amount: 1000 }, { month: `${Y}-05`, amount: 8000 }] },
          { account: String(a.rent._id), budgetedAmount: 100000 },
        ],
      },
    });
    const b = await c.call(getBudget, { params: { id: String(budget._id) }, query: { business: c.business } });
    const is = await c.report(getIncomeStatementReport, { startDate: ymd(Y, 1, 1), endDate: ymd(Y, 12, 31) });
    const line = (acct) => b.lines.find((l) => String(l.account) === String(acct._id));
    expect.soft(line(a.fee).actual, "budget actual 4200 = IS").toBe(isRow(is, "4200"));
    expect.soft(line(a.charges).actual, "budget actual 5201 = IS").toBe(isRow(is, "5201"));
    expect.soft(r2(line(a.charges).monthly.reduce((t, x) => t + x.actual, 0)), "monthly actuals add up to the line's actual").toBe(line(a.charges).actual);
    // 5200's 1 Jan 00:00 entry, the May bucket and rent (landlord money): see "known reporting bugs"
  });

  it("tags and cost centres add up to the untagged totals and agree with the income statement", async () => {
    const c = await setup();
    const { a, ccA, ccB } = c;
    const y = await buildYear(c);
    const range = { startDate: ymd(Y, 1, 1), endDate: ymd(Y, 12, 31) };
    const [byCc, is, isA, isB] = await Promise.all([
      c.report(getTagSummaryReport, { by: "costCentre", ...range }),
      c.report(getIncomeStatementReport, range),
      c.report(getIncomeStatementReport, { ...range, costCentreId: String(ccA._id) }),
      c.report(getIncomeStatementReport, { ...range, costCentreId: String(ccB._id) }),
    ]);
    const row = (cc) => byCc.rows.find((r) => r.key === String(cc._id)) || { income: 0, expenses: 0 };
    expect.soft(row(ccA), "Lettings: 45,000 fee, reversed 9,999 commission nets out").toMatchObject({ income: 45000, expenses: 0 });
    expect.soft(row(ccB), "Admin: 7,500 bank charges").toMatchObject({ income: 0, expenses: 7500 });
    expect.soft(isA.summary.totalIncome, "IS filtered to Lettings = tag row").toBe(row(ccA).income);
    expect.soft(isB.summary.totalExpenses, "IS filtered to Admin = tag row").toBe(row(ccB).expenses);
    // Untagged = everything else, read from the ledger itself; tagged + untagged = the whole income statement
    const untagged = await FinancialLedgerEntry.aggregate([
      { $match: {
        business: c.company._id, status: { $in: ["approved", "reversed"] }, transactionDate: { $gte: at(Y, 1, 1, 0, 0), $lte: at(Y, 12, 31, 23, 59) },
        "dimensions.costCentre": null, accountId: { $in: [a.fee._id, a.commission._id, a.exp._id, a.charges._id, a.travel._id] },
      } },
      { $group: { _id: "$accountId", d: { $sum: "$debit" }, cr: { $sum: "$credit" } } },
    ]);
    const net = (acct) => { const g = untagged.find((u) => String(u._id) === String(acct._id)); return g ? r2(g.d - g.cr) : 0; };
    expect.soft(r2(byCc.totals.income - net(a.fee) - net(a.commission)), "tagged + untagged income = IS (4200 + 4210)").toBe(r2(isRow(is, "4200") + isRow(is, "4210")));
    expect.soft(r2(byCc.totals.expenses + net(a.exp) + net(a.charges) + net(a.travel)), "tagged + untagged expenses = IS expenses").toBe(is.summary.totalExpenses);

    // By property: the PMS property's rent is the landlord's money, which the IS for that property leaves out.
    const byProperty = await c.report(getTagSummaryReport, { by: "property", ...range });
    const isProp = await c.report(getIncomeStatementReport, { ...range, propertyId: String(y.pms.property._id) });
    const propRow = byProperty.rows.find((r) => r.key === String(y.pms.property._id)) || { income: 0 };
    expect.soft(isProp.summary.totalIncome, "IS for the property leaves the landlord's rent out").toBe(0);
    expect.soft(propRow.income, "Profit by tag (property) counts it (see known reporting bugs)").toBe(10000);
  });
});


// ─── Known reporting bugs ─────────────────────────────────────────────────────────────────────────
// Each test asserts the CORRECT behaviour and is marked it.fails because the code does not do it yet.
describe("known reporting bugs (it.fails until fixed)", { timeout: 120000 }, () => {
  it("FIXED — ratios: netIncome, ROA and net margin use all-time profit instead of the fiscal year's (financialReports.js getFinancialRatios)", async () => {
    const c = await setup();
    const { a } = c;
    await c.journal(at(PY, 6, 1), [[a.cash, 70000, 0], [a.fee, 0, 70000]]);
    await c.journal(at(Y, 2, 1), [[a.cash, 40000, 0], [a.fee, 0, 40000]]);
    const ratios = await c.report(getFinancialRatios, { asOfDate: TODAY });
    const is = await c.report(getIncomeStatementReport, { startDate: ymd(Y, 1, 1), endDate: TODAY });
    expect(is.summary.netProfit).toBe(40000);
    expect(ratios.components.netIncome).toBe(40000); // actual 110,000
  });

  it("FIXED — Ledger Activity (default view) as at a past date drops an entry that was only reversed later (routes/chartOfAccounts.js buildLedgerActivityMatch)", async () => {
    const c = await setup();
    const { a } = c;
    const j = await c.journal(at(Y, 6, 15), [[a.cash, 9999, 0], [a.commission, 0, 9999]]);
    await c.call(reverseJournalEntry, { params: { id: String(j._id) }, body: { reason: "error" } }); // reversal dated today
    const tbJun = tbMap(await c.report(getTrialBalanceReport, { asOfDate: ymd(Y, 6, 30) }));
    const act = await c.activity(a.cash, { endDate: ymd(Y, 6, 30) });
    expect(tbJun.get("1100")).toBe(9999);
    expect(act.closingBalance).toBe(9999); // actual 0
  });

  it("FIXED — budget actuals miss an entry at 00:00 local on the first day (budgets.js stores periodStart as UTC midnight = 03:00 EAT)", async () => {
    const c = await setup();
    const { a } = c;
    await c.journal(at(Y, 1, 1, 0, 0), [[a.exp, 3000, 0], [a.cash, 0, 3000]]);
    await c.journal(at(Y, 1, 2), [[a.exp, 1000, 0], [a.cash, 0, 1000]]);
    const budget = await c.call(createBudget, { body: { name: "FY", periodStart: ymd(Y, 1, 1), periodEnd: ymd(Y, 12, 31), lines: [{ account: String(a.exp._id), budgetedAmount: 9000 }] } });
    const b = await c.call(getBudget, { params: { id: String(budget._id) }, query: { business: c.business } });
    const is = await c.report(getIncomeStatementReport, { startDate: ymd(Y, 1, 1), endDate: ymd(Y, 12, 31) });
    expect(isRow(is, "5200")).toBe(4000);
    expect(b.lines[0].actual).toBe(4000); // actual 1,000
  });

  it("FIXED — budget monthly actuals bucket by UTC month (budgets.js computeMonthlyActuals $dateToString has no timezone)", async () => {
    const c = await setup();
    const { a } = c;
    await c.journal(at(Y, 5, 1, 0, 0), [[a.charges, 7500, 0], [a.cash, 0, 7500]]);
    const budget = await c.call(createBudget, { body: { name: "FY", periodStart: ymd(Y, 1, 1), periodEnd: ymd(Y, 12, 31), lines: [{ account: String(a.charges._id), monthlyAmounts: [{ month: `${Y}-04`, amount: 1 }, { month: `${Y}-05`, amount: 8000 }] }] } });
    const b = await c.call(getBudget, { params: { id: String(budget._id) }, query: { business: c.business } });
    const month = (m) => b.lines[0].monthly.find((x) => x.month === m).actual;
    expect({ april: month(`${Y}-04`), may: month(`${Y}-05`) }).toEqual({ april: 0, may: 7500 }); // actual { 7500, 0 }
  });

  it("FIXED — a sale-payment edit rejected by a closed period still saves the new date on the payment (paymentsController.js updatePayment)", async () => {
    const c = await setup();
    const sale = await setupSale(c);
    await c.call(generateAccountingYear, { body: { business: c.business, fiscalYearStart: ymd(PY, 1, 1) } });
    const jan = (await c.report(getAccountingPeriods)).periods.find((x) => x.name === `Jan ${PY}`);
    await c.call(closeAccountingPeriod, { params: { id: String(jan._id) }, query: { business: c.business } });
    const payment = await sale.pay(15000, at(PY, 8, 10));
    const res = await callController(updateSalePayment, { user: c.user, params: { id: String(payment._id) }, body: { paymentDate: at(PY, 1, 15) } }).catch((e) => e);
    expect(String(res?.message)).toMatch(/closed period/i); // rejected, GL restored to 10 Aug...
    const after = await SalePayment.findById(payment._id).lean();
    expect(new Date(after.paymentDate).toISOString()).toBe(at(PY, 8, 10).toISOString()); // ...but the payment now says 15 Jan
  });

  // Design questions rather than arithmetic errors: both reports count the landlord's rent that the IS leaves out.
  it.fails("budget actual on Rent Income (landlord money) differs from the income statement (budgets.js ignores owner rules)", async () => {
    const c = await setup();
    const pms = await setupPms(c, at(Y, 1, 1));
    await pms.bill(10000, at(Y, 2, 1));
    const budget = await c.call(createBudget, { body: { name: "FY", periodStart: ymd(Y, 1, 1), periodEnd: ymd(Y, 12, 31), lines: [{ account: String(c.a.rent._id), budgetedAmount: 1 }] } });
    const b = await c.call(getBudget, { params: { id: String(budget._id) }, query: { business: c.business } });
    const is = await c.report(getIncomeStatementReport, { startDate: ymd(Y, 1, 1), endDate: ymd(Y, 12, 31) });
    expect(b.lines[0].actual).toBe(isRow(is, "4100")); // budget 10,000 vs IS 0
  });

  it.fails("AP aging 'as of' a past date still lists a voucher approved after it (financialReports.js getAPAgingReport ignores asOf for vouchers)", async () => {
    const c = await setup();
    await c.voucher(8000, { status: "approved", dueDate: NOW, paidDate: undefined });
    const ap = await c.report(getAPAgingReport, { asOf: ymd(PY, 12, 31) });
    expect(ap.totals.total).toBe(0); // actual 8,000
  });

  // TZ-dependent: only a bug if the production Node process does not run on Africa/Nairobi time.
  it.fails("on a UTC server, report date edges drift from the EAT accounting periods (financialReports.js normalizeDate uses server-local setHours)", async () => {
    const c = await setup();
    const { a } = c;
    await c.journal(at(Y, 4, 30, 23, 59), [[a.cash, 45000, 0], [a.fee, 0, 45000]], "23:59 on 30 April EAT");
    await c.journal(at(Y, 5, 1, 0, 30), [[a.charges, 7500, 0], [a.cash, 0, 7500]], "00:30 on 1 May EAT");
    const previous = process.env.TZ;
    let tbApr;
    let isMay;
    try {
      process.env.TZ = "UTC"; // a server/container that does not run on Nairobi time
      tbApr = tbMap(await c.report(getTrialBalanceReport, { asOfDate: ymd(Y, 4, 30) }));
      isMay = await c.report(getIncomeStatementReport, { startDate: ymd(Y, 5, 1), endDate: ymd(Y, 5, 31) });
    } finally {
      process.env.TZ = previous ?? "Africa/Nairobi";
    }
    expect({ aprilTb: tbApr.get("5201") || 0, mayIs: isRow(isMay, "5201") }).toEqual({ aprilTb: 0, mayIs: 7500 }); // actual: { 7500, 0 }
  });

});

describe("period control", { timeout: 300000 }, () => {
  it("closed and locked periods reject postings and edits; reversals of closed-period entries land in the open period", async () => {
    const c = await setup();
    const { a, call } = c;
    const pms = await setupPms(c, at(PY, 1, 1));
    const sale = await setupSale(c);

    // Activity before anything closes
    const jFeb = await c.journal(at(PY, 2, 15), [[a.exp, 1000, 0], [a.cash, 0, 1000]], "Feb PY");
    const vMar = await c.voucher(2000, { dueDate: at(PY, 3, 10), paidDate: at(PY, 3, 10) });
    await pms.bill(10000, at(PY, 4, 1));
    const rApr = await pms.receive(3000, at(PY, 4, 6));
    const sMay = await sale.pay(40000, at(PY, 5, 20));

    await call(generateAccountingYear, { body: { business: c.business, fiscalYearStart: ymd(PY, 1, 1) } });
    const periods = (await c.report(getAccountingPeriods)).periods;
    const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul"];
    const p = (month) => periods.find((x) => x.name === `${MON[month - 1]} ${PY}`);
    const q = { query: { business: c.business } };
    for (let m = 1; m <= 6; m += 1) await call(closeAccountingPeriod, { params: { id: String(p(m)._id) }, ...q });
    for (let m = 1; m <= 3; m += 1) await call(lockAccountingPeriod, { params: { id: String(p(m)._id) }, ...q });

    const snapshot = async () => {
      const tb = await c.report(getTrialBalanceReport, { asOfDate: ymd(PY, 5, 31) });
      return tb.rows.map((r) => `${r.code}:${r.netBalance}`).sort().join(",");
    };
    const closedBooks = await snapshot();
    const outcome = (promise) => promise.then((r) => (r?.statusCode >= 400 ? `HTTP ${r.statusCode} ${r.payload?.message}` : "posted"), (e) => String(e?.message));
    const reject = async (promise, re, label) => expect.soft(await outcome(promise), label).toMatch(re);
    const draft = (date, amount) => call(createJournalEntry, { body: { date, lines: [{ account: String(a.exp._id), debit: amount }, { account: String(a.cash._id), credit: amount }] } });

    // Journals
    const dLocked = await draft(at(PY, 2, 20), 50);
    await reject(callController(postJournalEntry, { user: c.user, params: { id: String(dLocked._id) } }), /locked period/i, "journal into a locked month");
    const dClosed = await draft(at(PY, 5, 10), 60);
    await reject(callController(postJournalEntry, { user: c.user, params: { id: String(dClosed._id) } }), /closed period/i, "journal into a closed month");
    expect.soft((await JournalEntry.findById(dClosed._id).lean()).status, "rejected journal stays a draft").toBe("draft");
    // A draft in an open month edited into a closed month can't then be posted
    const dMoved = await draft(at(PY, 7, 12), 70);
    await callController(updateJournalEntry, { user: c.user, params: { id: String(dMoved._id) }, body: { date: at(PY, 5, 12) } }).catch(() => null);
    await reject(callController(postJournalEntry, { user: c.user, params: { id: String(dMoved._id) } }), /period/i, "draft edited into a closed month");
    await c.journal(at(PY, 7, 10), [[a.exp, 80, 0], [a.cash, 0, 80]], "Jul PY, open"); // open month works

    // Vouchers
    await reject(callController(createPaymentVoucher, { user: c.user, body: {
      category: "company_operational", debitAccount: String(a.exp._id), liabilityAccount: String(a.accrued._id), settlementAccount: String(a.cash._id),
      amount: 900, reference: "V-CLOSED", status: "paid", dueDate: at(PY, 4, 10), paidDate: at(PY, 4, 10),
    } }), /closed period/i, "voucher paid into a closed month");
    const leftover = await PaymentVoucher.find({ business: c.company._id, reference: "V-CLOSED", status: { $in: ["paid", "approved"] } }).lean();
    expect.soft(leftover.length, "no paid/approved voucher left behind by the rejected posting").toBe(0);
    const vJul = await c.voucher(300, { status: "approved", dueDate: at(PY, 7, 1), paidDate: undefined });
    await reject(callController(updatePaymentVoucherStatus, { user: c.user, params: { id: String(vJul._id) }, body: { status: "paid", paidDate: at(PY, 4, 20) } }),
      /closed period/i, "marking a voucher paid on a closed-month date");

    // Receipts
    await reject(pms.receiveRaw(500, at(PY, 5, 6)), /closed period/i, "receipt dated in a closed month");
    const ghost = await RentPayment.find({ business: c.company._id, amount: 500, isConfirmed: true, postingStatus: "posted", isCancelled: { $ne: true } }).lean();
    expect.soft(ghost.length, "rejected receipt is not left confirmed and posted").toBe(0);

    // Property Sales: a payment back-dated into a closed month, and a payment's date moved into one
    await reject(callController(createSalePayment, { user: c.user, body: {
      deal: String(sale.deal._id), amount: 1000, paymentType: "installment", cashbook: String(a.cash._id), reference: "SP-CLOSED", paymentDate: at(PY, 4, 25),
    } }), /closed period/i, "sale payment dated in a closed month");
    expect.soft(await SalePayment.countDocuments({ business: c.company._id, reference: "SP-CLOSED" }), "rejected sale payment rolled back").toBe(0);
    const sAug = await sale.pay(15000, at(PY, 8, 10));
    await reject(callController(updateSalePayment, { user: c.user, params: { id: String(sAug._id) }, body: { paymentDate: at(PY, 4, 15) } }),
      /period/i, "moving a sale payment into a closed month");
    // (the rejected edit still saves the new date on the payment: see "known reporting bugs")

    expect.soft(await snapshot(), "closed months' TB unchanged by the rejected attempts").toBe(closedBooks);

    // Reversals / voids of entries that sit in closed months: allowed, and dated today
    await call(reverseJournalEntry, { params: { id: String(jFeb._id) }, body: { reason: "Reverse a locked-period journal" } });
    await call(updatePaymentVoucherStatus, { params: { id: String(vMar._id) }, body: { status: "reversed", reason: "Reverse a locked-period voucher" } });
    const receiptId = rApr?._id || rApr?.data?._id || rApr?.payment?._id;
    await call(reverseReceipt, { params: { id: String(receiptId) }, body: { reason: "Reverse a closed-period receipt" } });
    await call(voidSalePayment, { params: { id: String(sMay._id) }, body: {} });
    const reversals = await FinancialLedgerEntry.find({ business: c.company._id, reversalOf: { $ne: null } }).lean();
    expect.soft(reversals.length, "reversal legs were posted").toBeGreaterThanOrEqual(8);
    const startToday = new Date(NOW); startToday.setHours(0, 0, 0, 0);
    expect.soft(reversals.filter((r) => new Date(r.transactionDate) < startToday).map((r) => `${r.sourceTransactionType} ${new Date(r.transactionDate).toISOString()}`),
      "every reversal of a closed-period entry is dated in the open period (today)").toEqual([]);
    expect.soft(await snapshot(), "closed months' TB unchanged by the reversals").toBe(closedBooks);

    // Reopening: newest closed first; locked is final
    await reject(callController(reopenAccountingPeriod, { user: c.user, params: { id: String(p(3)._id) }, ...q, body: { reason: "Need to fix March" } }), /locked/i, "reopen a locked month");
    await reject(callController(reopenAccountingPeriod, { user: c.user, params: { id: String(p(4)._id) }, ...q, body: { reason: "Need to fix April" } }), /first/i, "reopen out of order");
    await call(reopenAccountingPeriod, { params: { id: String(p(6)._id) }, ...q, body: { reason: "Late June bill" } });
    await c.journal(at(PY, 6, 10), [[a.exp, 90, 0], [a.cash, 0, 90]], "Jun PY after reopening");
    await reject(callController(postJournalEntry, { user: c.user, params: { id: String(dClosed._id) } }), /closed period/i, "May still closed");

    const [tb, bs] = await Promise.all([c.report(getTrialBalanceReport), c.report(getBalanceSheetReport)]);
    expect.soft(tb.totals.balanced).toBe(true);
    expect.soft(bs.summary.difference).toBe(0);
    const integrity = (await callController(runIntegrityReport, { user: c.user, query: { business: c.business } })).payload;
    expect.soft(integrity.detail.glBalance.balanced, "integrity: GL balanced").toBe(true);
  });
});

describe("report cache", { timeout: 120000 }, () => {
  // Drives utils/reportCache.js the way server.js mounts it: invalidateReportsOnWrite on every request, cacheReport
  // in front of /api/financial-reports.
  const getViaCache = (c, handler, url, query = {}) => new Promise((resolve, reject) => {
    const headers = {};
    const req = { method: "GET", user: c.user, userCompany: c.business, query: { business: c.business, ...query }, params: {}, body: {}, headers: {}, originalUrl: url, get: () => undefined };
    const res = {
      statusCode: 200,
      set(k, v) { headers[k] = v; return this; },
      status(code) { this.statusCode = code; return this; },
      json(body) { resolve({ body, hit: headers["X-Report-Cache"] === "hit" }); return this; },
    };
    cacheReport(req, res, () => Promise.resolve(handler(req, res, reject)).catch(reject));
  });
  const write = async (c, url, fn) => {
    const res = Object.assign(new EventEmitter(), { statusCode: 200 });
    const req = { method: "POST", originalUrl: url, url, user: c.user, userCompany: c.business, query: {}, body: {}, get: () => undefined };
    await new Promise((resolve) => invalidateReportsOnWrite(req, res, resolve));
    await fn();
    res.emit("finish");
  };

  it("serves fresh totals after a posting instead of the cached report", async () => {
    const c = await setup();
    const { a } = c;
    await c.journal(at(Y, 1, 5), [[a.cash, 1000, 0], [a.fee, 0, 1000]]);
    const url = `/api/financial-reports/trial-balance?business=${c.business}`;
    const first = await getViaCache(c, getTrialBalanceReport, url);
    const second = await getViaCache(c, getTrialBalanceReport, url);
    expect(second.hit, "second read is served from cache").toBe(true);
    expect(tbMap(second.body).get("1100")).toBe(1000);

    await write(c, "/api/journals", () => c.journal(at(Y, 1, 6), [[a.cash, 500, 0], [a.fee, 0, 500]]));
    const third = await getViaCache(c, getTrialBalanceReport, url);
    expect.soft(third.hit, "cache dropped after the write").toBe(false);
    expect.soft(tbMap(third.body).get("1100"), "fresh cash total").toBe(1500);

    // Another report for the same company is dropped too
    const isUrl = `/api/financial-reports/income-statement?business=${c.business}&startDate=${ymd(Y, 1, 1)}`;
    await getViaCache(c, getIncomeStatementReport, isUrl, { startDate: ymd(Y, 1, 1) });
    expect((await getViaCache(c, getIncomeStatementReport, isUrl, { startDate: ymd(Y, 1, 1) })).hit).toBe(true);
    await write(c, "/api/payment-vouchers", () => c.voucher(200, { dueDate: at(Y, 1, 7), paidDate: at(Y, 1, 7) }));
    const is = await getViaCache(c, getIncomeStatementReport, isUrl, { startDate: ymd(Y, 1, 1) });
    expect.soft(is.hit).toBe(false);
    expect.soft(is.body.summary.netProfit, "fresh profit after the voucher").toBe(1300);
    expect(tbMap(first.body).get("1100"), "a body already served is never mutated").toBe(1000);
  });
});
