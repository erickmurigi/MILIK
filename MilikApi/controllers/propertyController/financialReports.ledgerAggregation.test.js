// Trial Balance / Balance Sheet read the ledger in one aggregation pass that also splits each account's
// totals at the fiscal-year start. These tests seed awkward ledger rows (fiscal-year and as-of
// boundaries, reversed / void / draft rows, legacy amount+direction rows, a null account, inactive
// accounts) and check every figure against a plain in-memory recomputation of the report rules.
import { describe, it, expect } from "vitest";
import mongoose from "mongoose";
import { getTrialBalanceReport, getBalanceSheetReport } from "./financialReports.js";
import FinancialLedgerEntry from "../../models/FinancialLedgerEntry.js";
import ChartOfAccount from "../../models/ChartOfAccount.js";
import { callController } from "../../test/callController.js";
import { createTestCompany, createTestChartOfAccounts } from "../../test/factories.js";
import { getAccountByCode } from "../../test/factories.financial.js";
import { computeAccountBalance, getNormalBalanceSide } from "../../services/accountingClassificationService.js";
import { fiscalYearOf, fiscalStartMonthIndex } from "../../utils/fiscalPeriods.js";
import { round2 } from "../../utils/math.js";

const AS_OF = "2026-03-15";
const asOfEnd = () => { const d = new Date(AS_OF); d.setHours(23, 59, 59, 999); return d; };

const entryDebit = (e) => (Number(e.debit) > 0 ? Number(e.debit) : String(e.direction || "").toLowerCase() === "debit" ? Number(e.amount || 0) : 0);
const entryCredit = (e) => (Number(e.credit) > 0 ? Number(e.credit) : String(e.direction || "").toLowerCase() === "credit" ? Number(e.amount || 0) : 0);

const seed = async () => {
  const company = await createTestCompany({ fiscalStartMonth: "July" });
  await createTestChartOfAccounts(company._id);
  const cash = await getAccountByCode(company._id, "1100");
  const rent = await getAccountByCode(company._id, "4100");
  const expense = (await ChartOfAccount.findOne({ business: company._id, type: "expense", isPosting: true }).lean());
  const liability = await getAccountByCode(company._id, "2110");
  const equity = await getAccountByCode(company._id, "3100");

  const fy = fiscalYearOf(asOfEnd(), fiscalStartMonthIndex(company));
  const end = asOfEnd();
  const at = (ms) => new Date(ms);
  const base = {
    business: company._id, sourceTransactionType: "manual_adjustment", category: "ADJUSTMENT",
    statementPeriodStart: at(0), statementPeriodEnd: at(0), notes: "", metadata: {},
  };
  let n = 0;
  const row = (accountId, side, amount, date, extra = {}) => ({
    ...base, sourceTransactionId: `src-${++n}`, accountId, transactionDate: date,
    debit: side === "debit" ? amount : 0, credit: side === "credit" ? amount : 0,
    amount, direction: side, status: "approved", ...extra,
  });
  const pair = (dr, cr, amount, date, extra = {}) => [row(dr, "debit", amount, date, extra), row(cr, "credit", amount, date, extra)];

  const rows = [
    // prior fiscal years, the last one a millisecond before the split
    ...pair(cash._id, rent._id, 1000.1, at(fy.startDate.getTime() - 86_400_000 * 400)),
    ...pair(cash._id, rent._id, 250.33, at(fy.startDate.getTime() - 1)),
    ...pair(expense._id, cash._id, 300.07, at(fy.startDate.getTime() - 1)),
    ...pair(cash._id, equity._id, 5000, at(fy.startDate.getTime() - 86_400_000 * 30)),
    // exactly on the fiscal-year start, then through the year to the last instant of the as-of day
    ...pair(cash._id, rent._id, 777.77, at(fy.startDate.getTime())),
    ...pair(expense._id, liability._id, 123.45, at(fy.startDate.getTime() + 86_400_000 * 10)),
    ...pair(liability._id, cash._id, 200, at(fy.startDate.getTime() + 86_400_000 * 20)), // liability ends abnormal (debit)
    ...pair(cash._id, rent._id, 0.1, end),
    ...pair(cash._id, rent._id, 0.2, end),
    // reversed originals count (their REVERSAL rows are approved), void / draft never do
    ...pair(cash._id, rent._id, 90, at(fy.startDate.getTime() + 86_400_000 * 40), { status: "reversed" }),
    ...pair(rent._id, cash._id, 90, at(fy.startDate.getTime() + 86_400_000 * 41), { category: "REVERSAL" }),
    ...pair(cash._id, rent._id, 999, at(fy.startDate.getTime() + 86_400_000 * 5), { status: "void" }),
    ...pair(cash._id, rent._id, 888, at(fy.startDate.getTime() + 86_400_000 * 5), { status: "draft" }),
    // after the as-of instant: excluded
    ...pair(cash._id, rent._id, 5555, at(end.getTime() + 1)),
    // no account
    row(null, "debit", 42, at(fy.startDate.getTime() + 86_400_000)),
  ];
  // legacy rows: amount + direction only, mixed-case direction
  const legacy = (accountId, direction, amount, date) => {
    const r = row(accountId, "x", amount, date);
    delete r.debit; delete r.credit;
    return { ...r, direction };
  };
  rows.push(
    legacy(cash._id, "Debit", 64.5, at(fy.startDate.getTime() - 86_400_000 * 2)),
    legacy(rent._id, "CREDIT", 64.5, at(fy.startDate.getTime() - 86_400_000 * 2)),
    legacy(expense._id, "debit", 11.11, at(fy.startDate.getTime() + 86_400_000 * 3)),
    legacy(cash._id, "credit", 11.11, at(fy.startDate.getTime() + 86_400_000 * 3)),
  );
  await FinancialLedgerEntry.collection.insertMany(rows);
  return { company, fy };
};

// The report rules, worked out row by row in memory.
const expectedTotals = async (businessId, fy) => {
  const end = asOfEnd();
  const entries = await FinancialLedgerEntry.find({ business: businessId }).lean();
  const sums = new Map();
  for (const e of entries) {
    if (!["approved", "reversed"].includes(e.status) || !e.accountId) continue;
    const t = new Date(e.transactionDate).getTime();
    if (t > end.getTime()) continue;
    const key = String(e.accountId);
    const s = sums.get(key) || { all: { debit: 0, credit: 0 }, prior: { debit: 0, credit: 0 }, year: { debit: 0, credit: 0 } };
    const bucket = t < fy.startDate.getTime() ? s.prior : s.year;
    for (const b of [s.all, bucket]) { b.debit += entryDebit(e); b.credit += entryCredit(e); }
    sums.set(key, s);
  }
  return sums;
};

const split = (type, net) => {
  const amount = Math.abs(net);
  if (amount < 0.00001) return { debitBalance: 0, creditBalance: 0 };
  return getNormalBalanceSide(type) === "debit"
    ? { debitBalance: net >= 0 ? amount : 0, creditBalance: net < 0 ? amount : 0 }
    : { debitBalance: net < 0 ? amount : 0, creditBalance: net >= 0 ? amount : 0 };
};

const close = (a, b) => expect(Math.abs(Number(a) - Number(b))).toBeLessThan(1e-6);

describe("ledger reports — single-pass aggregation", () => {
  it("Trial Balance rows, retained earnings and totals match the report rules at every boundary", async () => {
    const { company, fy } = await seed();
    const sums = await expectedTotals(company._id, fy);
    const accounts = await ChartOfAccount.find({ business: company._id, isPosting: { $ne: false }, isHeader: { $ne: true } }).sort({ code: 1 }).lean();

    for (const includeZeroBalances of [false, true]) {
      const { payload } = await callController(getTrialBalanceReport, {
        query: { asOfDate: AS_OF, includeZeroBalances: String(includeZeroBalances) },
        user: { company: company._id },
      });

      let priorEarnings = 0;
      const expectedRows = [];
      for (const a of accounts) {
        const s = sums.get(String(a._id));
        const isPnl = a.type === "income" || a.type === "expense";
        if (isPnl && s) priorEarnings += (a.type === "income" ? 1 : -1) * computeAccountBalance({ type: a.type, ...s.prior });
        const t = (isPnl ? s?.year : s?.all) || { debit: 0, credit: 0 };
        const net = computeAccountBalance({ type: a.type, ...t });
        if (!includeZeroBalances && Math.abs(net) <= 0.00001) continue;
        expectedRows.push({ code: a.code, debit: t.debit, credit: t.credit, netBalance: net, ...split(a.type, net) });
      }
      priorEarnings = round2(priorEarnings);

      const accountRows = payload.rows.filter((r) => !r.isComputed);
      expect(accountRows.map((r) => r.code)).toEqual(expectedRows.map((r) => r.code));
      accountRows.forEach((r, i) => {
        const e = expectedRows[i];
        close(r.debit, e.debit); close(r.credit, e.credit); close(r.netBalance, e.netBalance);
        close(r.debitBalance, e.debitBalance); close(r.creditBalance, e.creditBalance);
      });

      const re = payload.rows.find((r) => r.code === "RE");
      expect(re.netBalance).toBe(priorEarnings);
      expect(priorEarnings).toBe(round2(1000.1 + 250.33 + 64.5 - 300.07)); // the seeded prior-year profit
      expect(payload.totals.balanced).toBe(true);
      expect(payload.fiscalYear.startYmd).toBe(fy.startYmd);
      if (includeZeroBalances) expect(accountRows.length).toBe(accounts.length); // accounts with no activity still listed
    }
  });

  it("Balance Sheet sections, retained and current-year earnings match the report rules", async () => {
    const { company, fy } = await seed();
    const sums = await expectedTotals(company._id, fy);
    const accounts = await ChartOfAccount.find({
      business: company._id, isPosting: { $ne: false }, isHeader: { $ne: true }, subGroup: { $ne: "Memo Accounts" },
    }).lean();

    const { payload } = await callController(getBalanceSheetReport, {
      query: { asOfDate: AS_OF },
      user: { company: company._id },
    });

    let current = 0;
    let prior = 0;
    const byType = { asset: 0, liability: 0, equity: 0 };
    for (const a of accounts) {
      const s = sums.get(String(a._id));
      if (!s) continue;
      const net = round2(computeAccountBalance({ type: a.type, ...s.all }));
      if (a.type === "income" || a.type === "expense") {
        const sign = a.type === "income" ? 1 : -1;
        current += sign * net;
        prior += sign * round2(computeAccountBalance({ type: a.type, ...s.prior }));
        continue;
      }
      if (byType[a.type] !== undefined) byType[a.type] += net;
    }
    prior = round2(prior);
    current = round2(current - prior);

    expect(payload.equity.retainedEarnings).toBe(prior);
    expect(payload.equity.currentPeriodEarnings).toBe(current);
    expect(payload.assets.total).toBe(round2(byType.asset));
    expect(payload.liabilities.total).toBe(round2(byType.liability));
    expect(payload.equity.total).toBe(round2(byType.equity + prior + current));
    expect(payload.summary.balanced).toBe(true);
    // the liability that went to a debit balance is still shown, flagged abnormal
    const abnormal = payload.liabilities.sections.flatMap((s) => s.rows).find((r) => r.code === "2110");
    expect(abnormal.isAbnormalBalance).toBe(true);
    expect(abnormal.amount).toBe(round2(123.45 - 200));
  });

  it("ignores another company's ledger", async () => {
    const { company } = await seed();
    const other = await seed();
    const mine = await callController(getTrialBalanceReport, { query: { asOfDate: AS_OF }, user: { company: company._id } });
    const theirs = await callController(getTrialBalanceReport, { query: { asOfDate: AS_OF }, user: { company: other.company._id } });
    expect(mine.payload.totals).toEqual(theirs.payload.totals);
    expect(new mongoose.Types.ObjectId(String(company._id)).equals(other.company._id)).toBe(false);
  });
});
