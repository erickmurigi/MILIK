// Everything the Financial Accounts dashboard shows, in one call. Each figure uses the same rules as the
// report or list it opens, so the two always agree:
//   - cash in / out and cash balances: the Cash Flow report's accounts and ledger rule
//     (approved, reversal pairs excluded, transfers between cash accounts netted out);
//   - income, expenses, profit: the Income Statement's accounts and ledger rule;
//   - money owed by and to the company: the balances kept by the module each belongs to;
//   - date boundaries: the reports' (server-local calendar days).
import mongoose from "mongoose";
import AccountingPeriod from "../models/AccountingPeriod.js";
import BankReconciliation from "../models/BankReconciliation.js";
import ChartOfAccount from "../models/ChartOfAccount.js";
import Company from "../models/Company.js";
import ExpenseRequisition from "../models/ExpenseRequisition.js";
import FinancialLedgerEntry from "../models/FinancialLedgerEntry.js";
import GLHealthRun from "../models/GLHealthRun.js";
import JournalEntry from "../models/JournalEntry.js";
import PaymentVoucher from "../models/PaymentVoucher.js";
import PettyCashReplenishment from "../models/PettyCashReplenishment.js";
import ProcessedStatement from "../models/ProcessedStatement.js";
import RentPayment from "../models/RentPayment.js";
import CarWashJob from "../modules/carwash/models/CarWashJob.js";
import CarWashPayment from "../modules/carwash/models/CarWashPayment.js";
import ClientInvoice, { CLIENT_INVOICE_OPEN_STATUSES } from "../modules/clients/models/ClientInvoice.js";
import { clientInvoiceOutstandingExpr } from "../modules/clients/services/clientInvoiceBalanceService.js";
import SaleDeal from "../modules/propertySale/models/SaleDeal.js";
import SalePayment from "../modules/propertySale/models/SalePayment.js";
import SalePaymentSchedule from "../modules/propertySale/models/SalePaymentSchedule.js";
import SaleSettings from "../modules/propertySale/models/SaleSettings.js";
import { isSelfManagingLandlordCompany } from "../utils/companyModules.js";
import { fiscalStartMonthIndex } from "../utils/fiscalPeriods.js";
import { round2 } from "../utils/math.js";
import { landlordFundsHeld, tenantDepositsHeld } from "./heldFundsService.js";
import { creditExpr, debitExpr, REPORT_LEDGER_STATUSES } from "./ledgerExpressions.js";
import { getProfitRules } from "./moneyOwnership.js";
import { getTenantArrears, OUTSTANDING_STATEMENT_MATCH, UNPOSTED_RECEIPT_MATCH } from "./pmsDashboardService.js";

// A reversal counts on the day it is made, so a past month always matches its Balance Sheet
const CASH_LEDGER_MATCH = { status: { $in: REPORT_LEDGER_STATUSES } };
const CHART_MONTHS = 12;
const TOP_ACCOUNTS = 6;
const DAY_MS = 86_400_000;

const sum = (rows, pick) => round2(rows.reduce((total, row) => total + Number(pick(row) || 0), 0));
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const money = (n) => `${n < 0 ? "-" : ""}Ksh ${Math.round(Math.abs(n)).toLocaleString("en-KE")}`;
const dateText = (d) => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Africa/Nairobi" });
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

// The accounts the Cash Flow report treats as cash: posting asset accounts named or grouped as cash,
// bank or petty cash. Control accounts (POS receipts, sale receipts) are not cash until banked.
export const findCashAccounts = (businessId) =>
  ChartOfAccount.find({
    business: businessId,
    type: "asset",
    isHeader: { $ne: true },
    isPosting: { $ne: false },
    $or: [
      { subGroup: { $regex: /cash|bank|petty/i } },
      { name: { $regex: /cash|bank|petty/i } },
      { group: { $regex: /cash|bank/i } },
    ],
  }).sort({ code: 1 }).lean();

// ── Dates ────────────────────────────────────────────────────────────────────────────────────────

export const monthRanges = (months, now = new Date()) =>
  Array.from({ length: months }, (_, i) => {
    const start = new Date(now.getFullYear(), now.getMonth() - (months - 1 - i), 1);
    return {
      key: ymd(start).slice(0, 7),
      label: start.toLocaleDateString("en-GB", { month: "short" }),
      startDate: start,
      endDate: new Date(start.getFullYear(), start.getMonth() + 1, 0, 23, 59, 59, 999),
    };
  });

// Each period and the one it is compared with. A period still running is compared with the same days
// before it: 1-3 December against 1-3 November, not against the whole of November.
const buildPeriods = (now, fiscalStartMonth) => {
  const [y, m, d] = [now.getFullYear(), now.getMonth(), now.getDate()];
  const endOf = (year, month, day) => new Date(year, month, Math.min(day, new Date(year, month + 1, 0).getDate()), 23, 59, 59, 999);
  const fiscalYear = m >= fiscalStartMonth ? y : y - 1;
  return [
    { key: "year", start: new Date(fiscalYear, fiscalStartMonth, 1), end: endOf(y, m, d), prevStart: new Date(fiscalYear - 1, fiscalStartMonth, 1), prevEnd: endOf(y - 1, m, d), versus: "same time last year" },
    { key: "month", start: new Date(y, m, 1), end: endOf(y, m, d), prevStart: new Date(y, m - 1, 1), prevEnd: endOf(m ? y : y - 1, (m + 11) % 12, d), versus: "same days last month" },
    { key: "lastMonth", start: new Date(y, m - 1, 1), end: new Date(y, m, 0, 23, 59, 59, 999), prevStart: new Date(y, m - 2, 1), prevEnd: new Date(y, m - 1, 0, 23, 59, 59, 999), versus: "the month before" },
  ];
};

const monthKeyExpr = (ranges) => ({
  $switch: {
    branches: ranges.map((r) => ({ case: { $and: [{ $gte: ["$transactionDate", r.startDate] }, { $lte: ["$transactionDate", r.endDate] }] }, then: r.key })),
    default: null,
  },
});

// ── Cash ─────────────────────────────────────────────────────────────────────────────────────────

// A posting whose cash legs net to zero (a transfer from the bank to petty cash) is not cash in or out.
const cashByMonth = async (business, cashIds, ranges) => {
  if (!cashIds.length) return new Map();
  const rows = await FinancialLedgerEntry.aggregate([
    {
      $match: {
        business, accountId: { $in: cashIds }, ...CASH_LEDGER_MATCH,
        transactionDate: { $gte: ranges[0].startDate, $lte: ranges[ranges.length - 1].endDate },
      },
    },
    // One posting = one journal group; older postings without a group are tied by their source document.
    {
      $group: {
        _id: { ym: monthKeyExpr(ranges), g: { $ifNull: ["$journalGroupId", { t: "$sourceTransactionType", id: "$sourceTransactionId" }] } },
        debit: { $sum: debitExpr },
        credit: { $sum: creditExpr },
      },
    },
    { $match: { $expr: { $gte: [{ $abs: { $subtract: ["$debit", "$credit"] } }, 0.01] } } },
    { $group: { _id: "$_id.ym", cashIn: { $sum: "$debit" }, cashOut: { $sum: "$credit" } } },
  ]).allowDiskUse(true);
  return new Map(rows.map((r) => [r._id, r]));
};

const cashBalances = async (business, cashAccounts) => {
  if (!cashAccounts.length) return [];
  const ids = cashAccounts.map((a) => a._id);
  const [rows, reconciled] = await Promise.all([
    FinancialLedgerEntry.aggregate([
      { $match: { business, accountId: { $in: ids }, ...CASH_LEDGER_MATCH } },
      { $group: { _id: "$accountId", debit: { $sum: debitExpr }, credit: { $sum: creditExpr } } },
    ]).allowDiskUse(true),
    BankReconciliation.aggregate([
      { $match: { business, account: { $in: ids }, status: "reconciled" } },
      { $group: { _id: "$account", to: { $max: "$periodEnd" } } },
    ]),
  ]);
  const byId = new Map(rows.map((r) => [String(r._id), r]));
  const reconciledTo = new Map(reconciled.map((r) => [String(r._id), r.to]));
  return cashAccounts
    .filter((a) => a.isActive !== false || byId.has(String(a._id)))
    .map((a) => {
      const r = byId.get(String(a._id));
      return { _id: a._id, code: a.code, name: a.name, balance: round2((r?.debit || 0) - (r?.credit || 0)), reconciledTo: reconciledTo.get(String(a._id)) || null };
    });
};

// ── Profit ───────────────────────────────────────────────────────────────────────────────────────

const profitFigures = async (business, company, periods, ranges) => {
  const [rules, accounts] = await Promise.all([
    getProfitRules(business, company),
    ChartOfAccount.find(
      { business, type: { $in: ["income", "expense"] }, isPosting: { $ne: false }, isHeader: { $ne: true } },
      { code: 1, name: 1, type: 1, subGroup: 1 },
    ).lean(),
  ]);

  const within = (start, end) => ({
    $sum: { $cond: [{ $and: [{ $gte: ["$transactionDate", start] }, { $lte: ["$transactionDate", end] }] }, "$net", 0] },
  });
  const totals = {};
  periods.forEach((p) => {
    totals[p.key] = within(p.start, p.end);
    totals[`${p.key}Prev`] = within(p.prevStart, p.prevEnd);
  });
  ranges.forEach((r) => { totals[`m${r.key}`] = within(r.startDate, r.endDate); });

  const from = new Date(Math.min(ranges[0].startDate, ...periods.map((p) => p.prevStart)));
  const rows = accounts.length
    ? await FinancialLedgerEntry.aggregate([
        {
          $match: {
            business, accountId: { $in: accounts.map((a) => a._id) }, status: { $in: REPORT_LEDGER_STATUSES },
            transactionDate: { $gte: from, $lte: ranges[ranges.length - 1].endDate },
          },
        },
        { $project: { accountId: 1, transactionDate: 1, owner: rules.owner, net: { $subtract: [creditExpr, debitExpr] } } },
        { $group: { _id: { account: "$accountId", owner: "$owner" }, ...totals } },
      ]).allowDiskUse(true)
    : [];

  const accountById = new Map(accounts.map((a) => [String(a._id), a]));
  const rowOf = new Map();
  for (const { _id, ...amountsByKey } of rows) {
    const id = String(_id.account);
    if (!rules.isOwn(accountById.get(id), _id.owner)) continue; // landlords' money
    const total = rowOf.get(id) || {};
    Object.entries(amountsByKey).forEach(([key, value]) => { total[key] = (total[key] || 0) + value; });
    rowOf.set(id, total);
  }
  const amounts = (type, key) =>
    accounts
      .filter((a) => a.type === type && rowOf.has(String(a._id)))
      .map((a) => ({ _id: a._id, code: a.code, name: a.name, amount: round2((type === "income" ? 1 : -1) * rowOf.get(String(a._id))[key]) }))
      .filter((a) => a.amount !== 0);
  const profitFor = (key) => {
    const income = sum(amounts("income", key), (a) => a.amount);
    const expenses = sum(amounts("expense", key), (a) => a.amount);
    return { income, expenses, net: round2(income - expenses) };
  };
  // The largest accounts, with the rest added up so the list always equals the total
  const largest = (type, key) => {
    const list = amounts(type, key).sort((a, b) => b.amount - a.amount);
    if (list.length <= TOP_ACCOUNTS) return list;
    const rest = list.slice(TOP_ACCOUNTS - 1);
    return [...list.slice(0, TOP_ACCOUNTS - 1), { _id: null, code: "", name: `${rest.length} other accounts`, amount: sum(rest, (a) => a.amount) }];
  };

  return {
    months: new Map(ranges.map((r) => [r.key, profitFor(`m${r.key}`)])),
    periods: Object.fromEntries(periods.map((p) => {
      const previous = profitFor(`${p.key}Prev`);
      return [p.key, {
        startDate: ymd(p.start),
        endDate: ymd(p.end),
        versus: p.versus,
        ...profitFor(p.key),
        previousNet: previous.income || previous.expenses ? previous.net : null, // null = nothing to compare with
        topIncome: largest("income", p.key),
        topExpenses: largest("expense", p.key),
      }];
    })),
  };
};

// ── Balances kept on control accounts ────────────────────────────────────────────────────────────

const SALE = /^property_sale/;
// Property Sales shares some account codes with other modules, so its postings are told apart by source.
const CONTROL = {
  vat: ["2140", "2190"],
  wht: ["2141"],
  paye: ["2170"],
  payrollLevies: ["2171", "2172", "2173", "2174"],
  salaries: ["2175"],
  carwashStaff: ["2160"],
  agents: ["2180"],
  customerAdvances: ["2136", "2161", "2162"],
  saleOwners: ["2185"],
  saleCommissionInTrust: ["2186"],
  // Property Sales' own buyer accounts (2151/2163/2166 since Dec 2026) plus the old shared codes, where
  // only the Property Sales entries count (SALE_ONLY) until fixPropertySaleAccountCodes.js moves them
  saleBuyers: ["2151", "2163", "2166", "2181", "2150", "2160", "2165"],
  saleTrust: ["1314"],
  agencyCommission: ["1315"],
};
const SALE_ONLY = new Set(["saleBuyers"]);
const NOT_SALE = new Set(["carwashStaff"]);

/** Credit balance of each group above, and how much of it was added this month and last month. */
const controlBalances = async (business, ranges) => {
  const [accounts, saleSettings] = await Promise.all([
    ChartOfAccount.find({
      business,
      $or: [{ code: { $in: Object.values(CONTROL).flat() } }, { code: /^2000-SUP/ }],
    }).select("code").lean(),
    SaleSettings.findOne({ business }).select("accountingDefaults").lean(),
  ]);
  const idByCode = new Map(accounts.map((a) => [a.code, String(a._id)]));
  // A company can point any Property Sales code at an account of its own
  const saleOverrides = new Map(Object.entries(saleSettings?.accountingDefaults || {}).filter(([, id]) => id).map(([code, id]) => [code, String(id)]));
  const supplierIds = accounts.filter((a) => a.code.startsWith("2000-SUP")).map((a) => String(a._id));
  const ids = [...new Set([...idByCode.values(), ...saleOverrides.values()])].map((id) => new mongoose.Types.ObjectId(id));
  const [last, current] = ranges.slice(-2);

  const creditedIn = (r) => ({
    $sum: { $cond: [{ $and: [{ $gte: ["$transactionDate", r.startDate] }, { $lte: ["$transactionDate", r.endDate] }] }, creditExpr, 0] },
  });
  const rows = ids.length
    ? await FinancialLedgerEntry.aggregate([
        { $match: { business, accountId: { $in: ids }, status: { $in: REPORT_LEDGER_STATUSES } } },
        {
          $group: {
            _id: { account: "$accountId", sale: { $regexMatch: { input: { $ifNull: ["$sourceTransactionType", ""] }, regex: SALE } } },
            balance: { $sum: { $subtract: [creditExpr, debitExpr] } },
            thisMonth: creditedIn(current),
            lastMonth: creditedIn(last),
          },
        },
      ]).allowDiskUse(true)
    : [];

  const total = (matching) => ({
    balance: sum(matching, (r) => r.balance),
    thisMonth: sum(matching, (r) => r.thisMonth),
    lastMonth: sum(matching, (r) => r.lastMonth),
  });
  const result = { stockSuppliers: total(rows.filter((r) => supplierIds.includes(String(r._id.account)))) };
  for (const [key, codes] of Object.entries(CONTROL)) {
    const isSaleGroup = /^sale|^agency/.test(key);
    const accountIds = new Set(codes.map((code) => (isSaleGroup && saleOverrides.get(code)) || idByCode.get(code)).filter(Boolean));
    result[key] = total(rows.filter((r) =>
      accountIds.has(String(r._id.account)) && (!SALE_ONLY.has(key) || r._id.sale) && (!NOT_SALE.has(key) || !r._id.sale)));
  }
  return result;
};

// Returns for a month are due the month after, on `dueDay`.
const taxRow = (label, figures, dueDay, now, to) => {
  const amount = Math.max(0, figures.balance);
  const fromEarlier = Math.max(0, round2(amount - figures.thisMonth)); // what the last return should have cleared
  const older = Math.max(0, round2(fromEarlier - figures.lastMonth));
  const overdue = now.getDate() > dueDay ? fromEarlier : older;
  const due = now.getDate() > dueDay || !fromEarlier ? new Date(now.getFullYear(), now.getMonth() + 1, dueDay) : new Date(now.getFullYear(), now.getMonth(), dueDay);
  return { label, amount: round2(amount), overdue, dueDate: overdue >= amount ? null : due, to };
};

// ── Owed to the company / owed by it ─────────────────────────────────────────────────────────────

const clientsOwe = async (business, now) => {
  const owed = { $max: [0, clientInvoiceOutstandingExpr()] };
  const [row] = await ClientInvoice.aggregate([
    { $match: { business, status: { $in: CLIENT_INVOICE_OPEN_STATUSES } } },
    {
      $group: {
        _id: null,
        total: { $sum: owed },
        overdue: { $sum: { $cond: [{ $and: [{ $gt: ["$dueDate", null] }, { $lt: ["$dueDate", now] }] }, owed, 0] } },
      },
    },
  ]);
  return { total: round2(row?.total), overdue: round2(row?.overdue) };
};

// Same deals and balances as the Property Sales Receivables report
const buyersOwe = async (business, now) => {
  const deals = await SaleDeal.find({ business, status: { $in: ["active", "closed"] }, collectionMode: { $ne: "deposit_only" } }).select("agreedPrice").lean();
  if (!deals.length) return { total: 0, overdue: 0 };
  const paid = await SalePayment.aggregate([
    { $match: { business, deal: { $in: deals.map((d) => d._id) }, status: "paid" } },
    { $group: { _id: "$deal", amount: { $sum: "$amount" } } },
  ]);
  const paidOf = new Map(paid.map((p) => [String(p._id), p.amount]));
  const open = deals.map((d) => ({ _id: d._id, owed: round2(d.agreedPrice - (paidOf.get(String(d._id)) || 0)) })).filter((d) => d.owed > 0);
  const [late] = await SalePaymentSchedule.aggregate([
    { $match: { business, deal: { $in: open.map((d) => d._id) }, status: { $in: ["upcoming", "overdue"] }, dueDate: { $lte: new Date(now.getTime() - DAY_MS) } } },
    { $group: { _id: null, amount: { $sum: "$expectedAmount" } } },
  ]);
  return { total: sum(open, (d) => d.owed), overdue: round2(late?.amount) };
};

// Jobs washed on account or to be paid later
const carWashCustomersOwe = async (business) => {
  const jobs = await CarWashJob.find({
    business, paymentStatus: { $in: ["unpaid", "partial"] }, status: { $ne: "cancelled" },
    $or: [{ creditAccount: { $ne: null } }, { payLater: true }],
  }).select("price discountAmount").lean();
  if (!jobs.length) return { total: 0, overdue: 0 };
  const paid = await CarWashPayment.aggregate([
    { $match: { business, job: { $in: jobs.map((j) => j._id) } } },
    { $group: { _id: "$job", amount: { $sum: "$amount" } } },
  ]);
  const paidOf = new Map(paid.map((p) => [String(p._id), p.amount]));
  return { total: sum(jobs, (j) => Math.max(0, j.price - (j.discountAmount || 0) - (paidOf.get(String(j._id)) || 0))), overdue: 0 };
};

// Same balances as the Service Providers page
const suppliersOwed = async (business) => {
  const rows = await FinancialLedgerEntry.aggregate([
    {
      $match: {
        business, serviceProvider: { $ne: null }, status: "approved",
        "metadata.postingRole": { $in: ["liability_accrual", "ap_invoice_liability", "liability_settlement"] },
      },
    },
    {
      $group: {
        _id: "$serviceProvider",
        owed: { $sum: { $cond: [{ $eq: ["$metadata.postingRole", "liability_settlement"] }, { $multiply: ["$debit", -1] }, "$credit"] } },
      },
    },
    { $match: { owed: { $gt: 0 } } },
    { $group: { _id: null, owed: { $sum: "$owed" } } },
  ]);
  return round2(rows[0]?.owed);
};

const vouchers = async (business, match) => {
  const [row] = await PaymentVoucher.aggregate([
    { $match: { business, ...match } },
    { $group: { _id: null, count: { $sum: 1 }, amount: { $sum: { $ifNull: ["$amount", 0] } } } },
  ]);
  return { count: row?.count || 0, amount: round2(row?.amount) };
};

// Total debits against total credits across the whole ledger
const ledgerDifference = async (business) => {
  const [row] = await FinancialLedgerEntry.aggregate([
    { $match: { business, status: { $in: REPORT_LEDGER_STATUSES } } },
    { $group: { _id: null, difference: { $sum: { $subtract: [debitExpr, creditExpr] } } } },
  ]);
  return round2(row?.difference);
};

// ── To do ────────────────────────────────────────────────────────────────────────────────────────

const URGENCY = { bad: 0, warn: 1, info: 2 };

const buildTodo = ({ now, cash, heldTotal, difference, taxes, voucher, journals, requisitions, replenishments, receipts, period, openPast, health }) => {
  const items = [];
  const add = (tone, resource, text, to, extra = {}) => items.push({ tone, resource, text, to, ...extra });
  const voucherList = (status) => ({ listFilters: { status } });

  if (Math.abs(difference) >= 0.01) add("bad", "financialReports", `The books don't balance: debits and credits differ by ${money(Math.abs(difference))}`, "/accounts/gl-integrity");
  cash.accounts.filter((a) => a.balance < -0.005).forEach((a) =>
    add("bad", "chartOfAccounts", `${a.name} is below zero: ${money(a.balance)}`, `/accounts/chart-of-accounts/${a._id}/activity`, { hint: "Look for a payment posted to the wrong account" }));
  if (heldTotal > cash.total + 0.5) {
    add("bad", "financialReports", `Cash is ${money(heldTotal - cash.total)} less than what you hold for others`, "/accounts/cash-flow", { hint: "Money has been spent or is not recorded yet" });
  }
  taxes.filter((t) => t.overdue > 0).forEach((t) => add("bad", "financialReports", `${t.label} overdue: ${money(t.overdue)}`, t.to));
  if (voucher.overdue.count) add("bad", "paymentVouchers", `${count(voucher.overdue.count, "approved voucher")} past due: ${money(voucher.overdue.amount)}`, "/accounts/payment-vouchers", voucherList("approved"));

  if (!period) add("warn", "financialReports", "No accounting period covers today", "/accounts/accounting-periods");
  else if (period.status !== "open") add("warn", "financialReports", `Today's period (${period.name}) is ${period.status}`, "/accounts/accounting-periods", { hint: "Entries dated today will be refused" });
  if (receipts) add("warn", "receipts", `${count(receipts, "receipt")} not posted`, "/receipts", voucherList("unposted"));
  if (health && health.overallStatus !== "clean") add("warn", "financialReports", `${count(health.issueCount, "issue")} in the last books check (${dateText(health.runAt)})`, "/accounts/gl-integrity", { hint: "Run it again to see if they are fixed" });

  const onTime = { count: voucher.approved.count - voucher.overdue.count, amount: round2(voucher.approved.amount - voucher.overdue.amount) };
  if (onTime.count) add("info", "paymentVouchers", `${count(onTime.count, "voucher")} to pay: ${money(onTime.amount)}`, "/accounts/payment-vouchers", voucherList("approved"));
  if (voucher.draft.count) add("info", "paymentVouchers", `${count(voucher.draft.count, "voucher")} to approve: ${money(voucher.draft.amount)}`, "/accounts/payment-vouchers", voucherList("draft"));
  if (requisitions) add("info", "expenses", `${count(requisitions, "expense request")} to approve`, "/accounts/expenses", voucherList("submitted"));
  if (replenishments) add("info", "pettyCash", `${count(replenishments, "petty cash top-up")} waiting`, "/accounts/petty-cash");
  if (journals) add("info", "journals", `${count(journals, "draft journal")} to post`, "/accounts/journals");
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const unreconciled = cash.accounts.filter((a) => a.reconciledTo && new Date(a.reconciledTo) < new Date(monthStart.getTime() - 1.5 * DAY_MS));
  if (unreconciled.length) add("info", "bankReconciliation", `${count(unreconciled.length, "account")} not reconciled for last month`, "/accounts/bank-reconciliation", { hint: unreconciled.map((a) => a.name).join(", ") });
  if (openPast.length) add("info", "financialReports", `${count(openPast.length, "past period")} still open`, "/accounts/accounting-periods", { hint: `Close ${openPast[0].name} first` });
  if (!health) add("info", "financialReports", "The books check has never been run", "/accounts/gl-integrity");

  return items.sort((a, b) => URGENCY[a.tone] - URGENCY[b.tone]);
};

// ── Everything together ──────────────────────────────────────────────────────────────────────────

export const buildAccountsDashboard = async (businessId, { now = new Date() } = {}) => {
  const business = new mongoose.Types.ObjectId(String(businessId));
  const ranges = monthRanges(CHART_MONTHS, now);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const monthStart = ranges[ranges.length - 1].startDate;

  const [company, cashAccounts] = await Promise.all([
    Company.findById(business, { modules: 1, companyMode: 1, fiscalStartMonth: 1 }).lean(),
    findCashAccounts(business),
  ]);
  const uses = (module) => Boolean(company?.modules?.[module]);
  const pms = uses("propertyManagement");
  const managesForLandlords = pms && !isSelfManagingLandlordCompany(company);
  const when = (condition, run, otherwise) => (condition ? run() : otherwise);
  const nothing = { total: 0, overdue: 0 };

  const [
    cashMonths, profit, accounts, control, difference,
    landlordFunds, deposits, tenantsOwe, clientsDue, buyersDue, carWashDue,
    [landlordsOwed], vendors, otherVouchers, draft, approved, overdue,
    journals, requisitions, replenishments, receipts, period, openPast, health,
  ] = await Promise.all([
    cashByMonth(business, cashAccounts.map((a) => a._id), ranges),
    profitFigures(business, company, buildPeriods(now, fiscalStartMonthIndex(company)), ranges),
    cashBalances(business, cashAccounts),
    controlBalances(business, ranges),
    ledgerDifference(business),
    when(managesForLandlords, () => landlordFundsHeld(business), 0),
    when(pms, () => tenantDepositsHeld(business), 0),
    when(pms, () => getTenantArrears(business), nothing),
    when(uses("clients"), () => clientsOwe(business, now), nothing),
    when(uses("propertySale"), () => buyersOwe(business, now), nothing),
    when(uses("carwash"), () => carWashCustomersOwe(business), nothing),
    when(managesForLandlords, () => ProcessedStatement.aggregate([
      { $match: { business, ...OUTSTANDING_STATEMENT_MATCH } },
      { $group: { _id: null, total: { $sum: { $max: [0, { $ifNull: ["$balanceDue", 0] }] } } } },
    ]), []),
    suppliersOwed(business),
    vouchers(business, { status: { $in: ["draft", "approved"] }, serviceProvider: null }),
    vouchers(business, { status: "draft" }),
    vouchers(business, { status: "approved" }),
    vouchers(business, { status: "approved", dueDate: { $lt: today } }),
    JournalEntry.countDocuments({ business, status: "draft" }),
    ExpenseRequisition.countDocuments({ business, status: "submitted" }),
    PettyCashReplenishment.countDocuments({ business, status: "pending" }),
    when(pms, () => RentPayment.countDocuments({ business, ledgerType: "receipts", reversalOf: null, ...UNPOSTED_RECEIPT_MATCH }), 0),
    AccountingPeriod.findOne({ business, startDate: { $lte: now }, endDate: { $gte: now } }).select("name status").lean(),
    AccountingPeriod.find({ business, status: "open", endDate: { $lt: monthStart } }).sort({ startDate: 1 }).select("name").lean(),
    GLHealthRun.findOne({ business }).sort({ runAt: -1 }).select("runAt overallStatus issueCount").lean(),
  ]);

  const cash = { accounts, total: sum(accounts, (a) => a.balance) };
  const positive = (n) => Math.max(0, round2(n));
  const nonZero = (rows, field) => rows.filter((r) => r[field] > 0.005);

  const taxes = nonZero([
    taxRow("VAT", control.vat, 20, now, "/accounts/vat-remittance"),
    taxRow("Withholding tax", control.wht, 20, now, "/accounts/wht-remittance"),
    taxRow("PAYE", control.paye, 9, now, "/hr/reports/remittance"),
    taxRow("SHIF, NSSF & housing levy", control.payrollLevies, 9, now, "/hr/reports/remittance"),
  ], "amount");

  // Buyers' money an advocate still keeps is not in the company's accounts
  const ownersHeld = positive(control.saleOwners.balance + control.saleCommissionInTrust.balance + control.saleTrust.balance);
  const held = nonZero([
    { key: "landlords", label: "Landlords", amount: landlordFunds, hint: "Rent received, less fees, costs and payments made. Includes your fee on rent not yet on a statement." },
    { key: "deposits", label: "Tenant deposits", amount: deposits, hint: "Deposits you are keeping, after refunds" },
    { key: "sales", label: "Property owners & buyers", amount: positive(ownersHeld + control.saleBuyers.balance), hint: "Sale money to pass on, and buyers' deposits" },
    { key: "customers", label: "Customer & staff savings", amount: positive(control.customerAdvances.balance), hint: "Advance payments and staff savings" },
    { key: "taxes", label: "Taxes to pay", amount: sum(taxes, (t) => t.amount), hint: "VAT, withholding and payroll taxes not yet paid" },
  ], "amount");
  const heldTotal = sum(held, (h) => h.amount);

  const toCollect = nonZero([
    { label: "Tenants", ...tenantsOwe, to: "/invoices/rental", listFilters: { status: "Overdue" } },
    { label: "Clients", ...clientsDue, to: "/clients/invoices" },
    { label: "Property buyers", ...buyersDue, to: "/sale/reports" },
    { label: "Agency commission", total: positive(-control.agencyCommission.balance), overdue: 0, to: "/sale/reports/commission-receivable" },
    { label: "Car wash customers", ...carWashDue, to: "/carwash/accounts" },
  ], "total");

  const toPay = nonZero([
    { label: "Landlords", amount: round2(landlordsOwed?.total), to: "/landlord/processed-statements", listFilters: { tab: "outstanding" }, hint: "From processed statements" },
    { label: "Suppliers & vouchers", amount: round2(vendors + otherVouchers.amount), overdue: overdue.amount, to: "/accounts/payment-aged-analysis" },
    { label: "Stock suppliers", amount: positive(control.stockSuppliers.balance), to: "/inventory/suppliers" },
    { label: "Salaries & staff commission", amount: positive(control.salaries.balance + control.carwashStaff.balance), to: "/accounts/liability-subledger" },
    { label: "Sales agents", amount: positive(control.agents.balance), to: "/sale/commission-payouts" },
    { label: "Property owners", amount: positive(control.saleOwners.balance + control.saleTrust.balance), to: "/sale/owner-payouts" },
    ...taxes,
  ], "amount");

  const total = (rows, field) => ({ total: sum(rows, (r) => r[field]), overdue: sum(rows, (r) => r.overdue), rows });

  return {
    asOf: now,
    months: ranges.map((r) => {
      const moved = cashMonths.get(r.key);
      return { key: r.key, month: r.label, startDate: ymd(r.startDate), endDate: ymd(r.endDate), cashIn: round2(moved?.cashIn), cashOut: round2(moved?.cashOut), ...profit.months.get(r.key) };
    }),
    periods: profit.periods,
    cash: { ...cash, held, heldTotal, own: round2(cash.total - heldTotal) },
    toCollect: total(toCollect, "total"),
    toPay: total(toPay, "amount"),
    todo: buildTodo({
      now, cash, heldTotal, difference, taxes, voucher: { draft, approved, overdue },
      journals, requisitions, replenishments, receipts, period, openPast, health,
    }),
  };
};
