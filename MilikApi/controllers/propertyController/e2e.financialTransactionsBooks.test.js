// End-to-end audit of the Financial Accounting module, through the real controllers: payment vouchers (single and
// multi-line, WHT, maker-checker, references, reversal), WHT remittance, journals, petty cash, expense requisitions,
// fixed assets and bank reconciliation. After every step the books are checked: Trial Balance balanced, Balance
// Sheet difference 0, equity = capital + profit, ratios agree, GL integrity report clean, and the key control
// accounts equal what the test expects. Sub-ledgers (creditors / AP aging, WHT, petty cash, bank) are compared with
// their GL control accounts at the end. Soft assertions labelled "BUG" mark findings; they do not stop later steps.
import { describe, it, expect } from "vitest";
import { callController } from "../../test/callController.js";
import { createTestChartOfAccounts, createTestCompany, createTestCompanySettings, createTestProperty, createTestUser } from "../../test/factories.js";
import { getAccountByCode } from "../../test/factories.financial.js";
import { resolveConfiguredAccountingDefaultAccount } from "../../services/companyAccountingDefaultsService.js";
import { debitExpr, creditExpr } from "../../services/ledgerExpressions.js";
import { createPaymentVoucher, deletePaymentVoucher, updatePaymentVoucherStatus } from "./paymentVoucher.js";
import { createJournalEntry, postJournalEntry, reverseJournalEntry } from "./journalEntries.js";
import { createPettyCashAccount, createDisbursement, voidDisbursement, requestReplenishment, approveReplenishment, postReplenishment, getPettyCashAccount } from "./pettyCash.js";
import { createExpenseRequisition, updateExpenseRequisitionStatus } from "./expenseRequisition.js";
import { getCreditorsSummary } from "./serviceProviders.js";
import { getWhtReturnSummary, remitWht, voidWhtRemittance } from "./whtRemittance.js";
import { createFixedAsset, runDepreciation, disposeFixedAsset, getFixedAsset } from "./fixedAssets.js";
import {
  createReconciliation, updateReconciliation, finalizeReconciliation, importStatementLines, createTransactionFromStatementLine, getReconciliation, matchStatementLine,
} from "./bankReconciliation.js";
import {
  getTrialBalanceReport, getBalanceSheetReport, getIncomeStatementReport, getFinancialRatios, getAPAgingReport, getLiabilitySubledger,
} from "./financialReports.js";
import { runIntegrityReport } from "./ledgerDiagnostics.js";
import ChartOfAccount from "../../models/ChartOfAccount.js";
import FinancialLedgerEntry from "../../models/FinancialLedgerEntry.js";
import PaymentVoucher from "../../models/PaymentVoucher.js";
import ServiceProvider from "../../models/ServiceProvider.js";
import AccountingPeriod from "../../models/AccountingPeriod.js";
import "../../models/FixedAsset.js";

const NOW = new Date();
const Y = NOW.getFullYear();
const M = NOW.getMonth();
const at = (monthsAgo, d) => new Date(Y, M - monthsAgo, d, 10);
const today = new Date(NOW.getTime() - 60 * 1000);
const r2 = (n) => Math.round(Number(n || 0) * 100) / 100 + 0;
const neg = (n) => r2(-n);
const id = (x) => String(x?._id ?? x);

describe("Financial Accounting end to end — every transaction keeps the books right", () => {
  it("vouchers, WHT, journals, petty cash, requisitions, fixed assets and bank reconciliation", { timeout: 600000 }, async () => {
    // ── Setup: one company, a preparer and a different approver (maker-checker is ON by default) ──
    const company = await createTestCompany();
    await createTestCompanySettings({ company });
    await createTestChartOfAccounts(company._id);
    const maker = await createTestUser({ company });
    const checker = await createTestUser({ company });
    const { property } = await createTestProperty({ company });
    const biz = company._id;

    const code = (c) => getAccountByCode(biz, c);
    const [bank, capital, office, repairs, maint, bankCharges, legal, wht] = await Promise.all(
      ["1110", "3100", "5200", "5101", "5100", "5201", "5202", "2141"].map(code)
    );
    const ap = await resolveConfiguredAccountingDefaultAccount({ businessId: biz, field: "accountsPayableAccount" });
    const mk = (c, name, type, extra = {}) => ChartOfAccount.create({ business: biz, code: c, name, type, group: `${type}s`, isPosting: true, ...extra });
    const petty = await mk("1120", "Petty Cash", "asset", { subGroup: "Cashbooks" });
    const equipment = await mk("1500", "Office Equipment", "asset", { subGroup: "Fixed Assets" });
    const accDep = await mk("1510", "Accumulated Depreciation", "asset", { subGroup: "Fixed Assets" });
    const depExp = await mk("5700", "Depreciation Expense", "expense", { subGroup: "Operating Expenses" });
    const header = await mk("5900", "Admin Expenses (header)", "expense", { isHeader: true, isPosting: false });
    const inactive = await mk("5901", "Old Expense", "expense", { isActive: false });
    const otherIncome = await mk("4900", "Interest Income", "income", { subGroup: "Other Income" });

    const [sp1, sp2, sp3] = await Promise.all([
      ServiceProvider.create({ business: biz, providerCode: "SP1", name: "Contractor One", subjectToWht: true, whtRate: 5 }),
      ServiceProvider.create({ business: biz, providerCode: "SP2", name: "Law Firm", subjectToWht: true, whtRate: 5 }),
      ServiceProvider.create({ business: biz, providerCode: "SP3", name: "Plumber" }),
    ]);

    const call = async (fn, { as = maker, body = {}, params = {}, query = {} } = {}) =>
      (await callController(fn, { user: as, body, params, query })).payload;
    const fail = (fn, opts) => call(fn, opts).then((payload) => ({ status: 200, payload }), (e) => e);
    const report = (fn, query = {}) => call(fn, { query: { business: id(biz), ...query } });

    const gl = async (account) => {
      const [row] = await FinancialLedgerEntry.aggregate([
        { $match: { business: biz, accountId: account._id, status: { $in: ["approved", "reversed"] } } },
        { $group: { _id: null, d: { $sum: debitExpr }, c: { $sum: creditExpr } } },
      ]);
      return r2((row?.d || 0) - (row?.c || 0)); // debit-positive
    };

    // What the books should say. GL figures are debit minus credit (liabilities negative).
    const exp = { bank: 0, ap: 0, wht: 0, petty: 0, equipment: 0, accDep: 0, capital: 0, profit: 0 };
    const findings = [];

    const books = async (label) => {
      const [trial, sheet, income, ratios, firstScan] = await Promise.all([
        report(getTrialBalanceReport),
        report(getBalanceSheetReport),
        report(getIncomeStatementReport, { startDate: at(8, 1), endDate: new Date(Y, M, NOW.getDate(), 23, 59, 59) }),
        report(getFinancialRatios),
        report(runIntegrityReport),
      ]);
      let integrity = firstScan;
      if (integrity.detail.storedBalanceMismatches.length) {
        // remitWht / voidWhtRemittance refresh stored account balances without awaiting it: give it a moment
        await new Promise((resolve) => setTimeout(resolve, 500));
        integrity = await report(runIntegrityReport);
        findings.push(`${label}: stored balances lagged the ledger for ${firstScan.detail.storedBalanceMismatches.map((m) => m.code).join(", ")} (${integrity.detail.storedBalanceMismatches.length ? "still stale after 500ms" : "caught up after 500ms"})`);
      }
      const profit = r2(income.summary.netProfit);
      expect.soft(trial.totals.balanced, `${label}: trial balance balanced`).toBe(true);
      expect.soft(sheet.summary.difference, `${label}: balance sheet difference`).toBe(0);
      expect.soft(r2(sheet.summary.totalEquity), `${label}: equity = capital + profit`).toBe(r2(exp.capital + profit));
      expect.soft(profit, `${label}: net profit`).toBe(r2(exp.profit));
      if (at(8, 1).getFullYear() === Y) expect.soft(r2(ratios.components.netIncome), `${label}: ratios net income`).toBe(profit);
      expect.soft(integrity.detail.glBalance.balanced, `${label}: GL balanced`).toBe(true);
      expect.soft(integrity.detail.unbalancedGroups, `${label}: unbalanced journal groups`).toEqual([]);
      expect.soft(integrity.issues, `${label}: GL health issues`).toEqual([]);
      const actual = {
        bank: await gl(bank), ap: await gl(ap), wht: await gl(wht), petty: await gl(petty),
        equipment: await gl(equipment), accDep: await gl(accDep), capital: await gl(capital), profit,
      };
      expect.soft(actual, `${label}: control accounts`).toEqual({ ...exp, capital: neg(exp.capital) });
      return { trial, sheet, income, integrity, actual };
    };

    const journal = async (lines, date = today, as = maker) => {
      const draft = await call(createJournalEntry, { as, body: { journalType: "general_manual_journal", date, narration: "e2e", lines } });
      return call(postJournalEntry, { as, params: { id: id(draft._id) } });
    };
    const voucher = (body, as = maker) => call(createPaymentVoucher, {
      as,
      body: {
        category: "company_operational", dueDate: today, liabilityAccount: id(ap), settlementAccount: id(bank), paymentMethod: "bank_transfer", status: "draft", ...body,
      },
    });
    const setStatus = (v, status, as = checker, extra = {}) => call(updatePaymentVoucherStatus, { as, params: { id: id(v._id) }, body: { status, ...extra } });
    const creditor = async (sp) => (await report(getCreditorsSummary)).find((row) => id(row._id) === id(sp._id))?.outstanding ?? 0;

    // ── 0. Owner's capital (back-dated journal) and equipment bought for cash ──
    await journal([{ account: id(bank._id), debit: 500000 }, { account: id(capital._id), credit: 500000 }], at(5, 2));
    Object.assign(exp, { bank: 500000, capital: 500000 });
    await journal([{ account: id(equipment._id), debit: 120000 }, { account: id(bank._id), credit: 120000 }], at(4, 1));
    Object.assign(exp, { bank: 380000, equipment: 120000 });
    await books("0 capital + equipment");

    // ── 1. Payment vouchers ──
    // 1a. single line, draft → approve (different person) → pay
    const v1 = await voucher({ amount: 10000, debitAccount: id(office._id), payeeName: "Office Mart", reference: "INV-100", narration: "Stationery" });
    expect(v1.status).toBe("draft");
    expect((await fail(updatePaymentVoucherStatus, { as: maker, params: { id: id(v1._id) }, body: { status: "approved" } })).status, "preparer cannot approve").toBe(403);
    expect((await fail(updatePaymentVoucherStatus, { as: maker, params: { id: id(v1._id) }, body: { status: "paid" } })).status, "preparer cannot pay a draft").toBe(403);
    await setStatus(v1, "approved");
    Object.assign(exp, { ap: -10000, profit: -10000 });
    await books("1a V1 approved");
    await setStatus(v1, "paid", checker, { paidDate: today });
    Object.assign(exp, { ap: 0, bank: 370000 });
    await books("1a V1 paid");

    // 1b. input guards
    const before = await PaymentVoucher.countDocuments({ business: biz });
    expect((await fail(createPaymentVoucher, { as: maker, body: { category: "company_operational", amount: 500, dueDate: today, debitAccount: id(office._id), liabilityAccount: id(ap), reference: " inv-100 " } })).status, "duplicate reference").toBe(409);
    expect((await fail(createPaymentVoucher, { as: maker, body: { category: "company_operational", amount: 500, dueDate: today, debitAccount: id(office._id), liabilityAccount: id(ap), status: "approved" } })).status, "preparer saving straight as approved").toBe(403);
    expect((await fail(createPaymentVoucher, { as: maker, body: { category: "company_operational", amount: 500, whtAmount: 500, dueDate: today, debitAccount: id(office._id), liabilityAccount: id(ap) } })).status, "WHT >= amount").toBe(400);
    expect((await fail(createPaymentVoucher, { as: maker, body: { category: "company_operational", dueDate: today, liabilityAccount: id(ap), lines: [{ expenseAccount: id(office._id), amount: -5 }] } })).status, "negative line").toBe(400);
    expect((await fail(createPaymentVoucher, { as: maker, body: { category: "company_operational", dueDate: today, liabilityAccount: id(ap), lines: [{ expenseAccount: id(office._id), amount: 100, whtRate: 150 }] } })).status, "WHT rate > 100").toBe(400);
    expect((await fail(createPaymentVoucher, { as: maker, body: { category: "company_operational", dueDate: today, liabilityAccount: id(ap), lines: [{ expenseAccount: id(header._id), amount: 100 }] } })).status, "line to a header account").toBe(400);
    expect((await fail(createPaymentVoucher, { as: maker, body: { category: "company_operational", dueDate: today, liabilityAccount: id(ap), lines: [{ expenseAccount: id(inactive._id), amount: 100 }] } })).status, "line to an inactive account").toBe(400);
    expect(await PaymentVoucher.countDocuments({ business: biz }), "nothing saved by rejected vouchers").toBe(before);
    // header amount that disagrees with its lines: the lines win (silently) — recorded, then removed
    const mismatch = await fail(createPaymentVoucher, { as: maker, body: { category: "company_operational", amount: 9999, dueDate: today, liabilityAccount: id(ap), lines: [{ expenseAccount: id(office._id), amount: 3000 }, { expenseAccount: id(office._id), amount: 2000 }] } });
    if (mismatch.status === 200) {
      findings.push(`header amount 9999 with lines totalling 5000 is accepted and saved as ${mismatch.payload.amount} (no rejection)`);
      expect.soft(mismatch.payload.amount, "lines define the voucher total").toBe(5000);
      await call(deletePaymentVoucher, { as: maker, params: { id: id(mismatch.payload._id) } });
    }

    // 1c. multi-line voucher to a service provider, expense items → two ledger accounts, per-line WHT
    const v3 = await voucher({
      serviceProvider: id(sp1._id), whtAccountId: id(wht._id), narration: "Fit-out",
      lines: [
        { description: "Partitions", expenseAccount: id(office._id), amount: 20000, whtRate: 5 },
        { description: "Plumbing", expenseAccount: id(repairs._id), amount: 8000, whtRate: 0 },
        { description: "Painting", expenseAccount: id(office._id), amount: 2000, whtRate: 5 },
      ],
    });
    expect(v3).toMatchObject({ amount: 30000, whtAmount: 1100, whtNetAmount: 28900 });
    await setStatus(v3, "approved");
    Object.assign(exp, { ap: -30000, profit: -40000 });
    const accrual = await FinancialLedgerEntry.find({ business: biz, sourceTransactionId: id(v3._id), status: "approved" }).lean();
    const debitOn = (acc) => r2(accrual.filter((e) => id(e.accountId) === id(acc._id)).reduce((s, e) => s + Number(e.debit || 0), 0));
    expect.soft([debitOn(office), debitOn(repairs)], "BUG: multi-line voucher posts the WHOLE voucher amount on every debit group").toEqual([22000, 8000]);
    expect.soft(await creditor(sp1), "SP1 owed after approval").toBe(30000);
    await books("1c V3 approved (BUG: unbalanced accrual)");
    await setStatus(v3, "paid");
    Object.assign(exp, { ap: 0, bank: 341100, wht: -1100 });
    expect.soft(await creditor(sp1), "SP1 settled").toBe(0);
    await books("1c V3 paid (BUG carried)");
    // Reversing it takes the bad accrual out again, so later steps are checked on clean books
    await setStatus(v3, "reversed", checker, { reason: "posted unbalanced" });
    Object.assign(exp, { bank: 370000, wht: 0, profit: -10000 });
    await books("1c V3 reversed");
    // The same voucher with every line on ONE expense account (one debit group) posts correctly
    const v3b = await voucher({
      serviceProvider: id(sp1._id), whtAccountId: id(wht._id), narration: "Fit-out (one account)",
      lines: [
        { description: "Partitions", expenseAccount: id(office._id), amount: 20000, whtRate: 5 },
        { description: "Plumbing", expenseAccount: id(office._id), amount: 8000, whtRate: 0 },
        { description: "Painting", expenseAccount: id(office._id), amount: 2000, whtRate: 5 },
      ],
    });
    await setStatus(v3b, "approved");
    Object.assign(exp, { ap: -30000, profit: -40000 });
    expect.soft(await creditor(sp1), "SP1 owed after approval").toBe(30000);
    await books("1c V3b approved");
    await setStatus(v3b, "paid");
    Object.assign(exp, { ap: 0, bank: 341100, wht: -1100 });
    expect.soft(await creditor(sp1), "SP1 settled").toBe(0);
    await books("1c V3b paid");

    // 1d. single-line provider voucher with WHT
    const v4 = await voucher({ amount: 50000, whtAmount: 2500, whtAccountId: id(wht._id), debitAccount: id(legal._id), serviceProvider: id(sp2._id), narration: "Legal fees" });
    await setStatus(v4, "approved");
    await setStatus(v4, "paid");
    Object.assign(exp, { bank: 293600, wht: -3600, profit: -90000 });
    await books("1d V4 paid");

    // 1e. reversals: a paid voucher, an approved-only voucher and a paid WHT voucher
    const v2 = await voucher({ amount: 4000, debitAccount: id(office._id), payeeName: "Cafe", reference: "INV-200" });
    await setStatus(v2, "approved");
    await setStatus(v2, "paid");
    Object.assign(exp, { bank: 289600, profit: -94000 });
    await books("1e V2 paid");
    await setStatus(v2, "reversed", checker, { reason: "Paid twice" });
    Object.assign(exp, { bank: 293600, profit: -90000 });
    expect((await fail(updatePaymentVoucherStatus, { as: checker, params: { id: id(v2._id) }, body: { status: "reversed" } })).status, "second reversal refused").toBe(400);
    await books("1e V2 reversed");

    const v5 = await voucher({ amount: 6000, debitAccount: id(office._id), serviceProvider: id(sp1._id) });
    await setStatus(v5, "approved");
    Object.assign(exp, { ap: -6000, profit: -96000 });
    expect.soft(await creditor(sp1), "SP1 owed V5").toBe(6000);
    await setStatus(v5, "reversed", checker, { reason: "Cancelled order" });
    Object.assign(exp, { ap: 0, profit: -90000 });
    expect.soft(await creditor(sp1), "SP1 back to 0 after reversing an approved voucher").toBe(0);
    await books("1e V5 approved+reversed");

    const v6 = await voucher({ amount: 10000, whtAmount: 500, whtAccountId: id(wht._id), debitAccount: id(legal._id), serviceProvider: id(sp2._id) });
    await setStatus(v6, "approved");
    await setStatus(v6, "paid");
    Object.assign(exp, { bank: 284100, wht: -4100, profit: -100000 });
    await setStatus(v6, "reversed", checker, { reason: "Wrong vendor" });
    Object.assign(exp, { bank: 293600, wht: -3600, profit: -90000 });
    await books("1e V6 paid+reversed");

    // 1f. WHT payable vs what was withheld, then remitted
    const month = { year: Y, month: M + 1 };
    let whtSummary = await report(getWhtReturnSummary, month);
    expect.soft(whtSummary.balanceDue, "WHT return balance due").toBe(3600);
    expect.soft([whtSummary.totalCollected, whtSummary.totalRemitted], "BUG: WHT return counts a reversed voucher's WHT as collected AND remitted").toEqual([3600, 0]);
    expect.soft((await report(getLiabilitySubledger, { tab: "wht" })).total, "WHT sub-ledger = GL 2141").toBe(3600);
    await call(remitWht, { body: { ...month, business: id(biz), amountRemitted: 3600, paymentDate: today, paymentReference: "KRA-WHT-1", cashbookAccountId: id(bank._id) } });
    Object.assign(exp, { bank: 290000, wht: 0 });
    await books("1f WHT remitted");
    const over = await fail(remitWht, { body: { ...month, business: id(biz), amountRemitted: 1000, paymentDate: today, paymentReference: "KRA-WHT-2", cashbookAccountId: id(bank._id) } });
    expect.soft(over.status, "BUG: remitting more WHT than is payable (nothing left due) is accepted").not.toBe(200);
    if (over.status === 200) {
      findings.push(`remitWht accepted 1000 with 0 WHT due; GL 2141 went to ${await gl(wht)} (debit)`);
      await call(voidWhtRemittance, { params: { id: id(over.payload._id) }, body: { reason: "over-remitted" } });
    }
    whtSummary = await report(getWhtReturnSummary, month);
    expect.soft(whtSummary.balanceDue, "WHT due after remittance").toBe(0);
    expect.soft((await report(getLiabilitySubledger, { tab: "wht" })).total, "WHT sub-ledger after remittance").toBe(0);
    await books("1f after over-remit attempt");

    // ── 2. Journals ──
    const j1 = await journal([
      { account: id(maint._id), debit: 1500 }, { account: id(bankCharges._id), debit: 500 }, { account: id(bank._id), credit: 2000 },
    ]);
    expect(j1.status).toBe("posted");
    Object.assign(exp, { bank: 288000, profit: -92000 });
    await books("2 J1 posted");
    const j = (lines, extra = {}) => fail(createJournalEntry, { as: maker, body: { journalType: "general_manual_journal", date: today, lines, ...extra } });
    expect((await j([{ account: id(maint._id), debit: 100 }, { account: id(bank._id), credit: 99.99 }])).status, "unbalanced journal").toBe(400);
    expect((await j([{ account: id(header._id), debit: 100 }, { account: id(bank._id), credit: 100 }])).status, "header account").toBe(400);
    expect((await j([{ account: id(inactive._id), debit: 100 }, { account: id(bank._id), credit: 100 }])).status, "inactive account").toBe(400);
    await call(reverseJournalEntry, { params: { id: id(j1._id) }, body: { reason: "wrong month" } });
    Object.assign(exp, { bank: 290000, profit: -90000 });
    expect((await fail(reverseJournalEntry, { as: maker, params: { id: id(j1._id) }, body: { reason: "again" } })).status, "journal reversed twice").toBe(400);
    await books("2 J1 reversed");
    await AccountingPeriod.create({ business: biz, name: "Locked", status: "locked", startDate: new Date(Y, M - 7, 1), endDate: new Date(Y, M - 6, 0, 23, 59, 59) });
    const lockedDraft = await call(createJournalEntry, { body: { date: at(7, 10), lines: [{ account: id(maint._id), debit: 100 }, { account: id(bank._id), credit: 100 }] } });
    expect((await fail(postJournalEntry, { as: maker, params: { id: id(lockedDraft._id) } })).status, "posting into a locked period").toBeGreaterThanOrEqual(400);
    await books("2 locked period refused");

    // ── 3. Petty cash: float top-up, spend, void, replenish ──
    const box = (await call(createPettyCashAccount, { body: { name: "Office box", floatAmount: 20000, glAccountId: id(petty._id) } })).data;
    const topUp = async (amount) => {
      const rep = (await call(requestReplenishment, { body: { pettyCashAccountId: id(box._id), amount, bankAccountId: id(bank._id), requestDate: today } })).data;
      expect((await fail(approveReplenishment, { as: maker, params: { id: id(rep._id) } })).status, "requester cannot approve own top-up").toBe(403);
      await call(approveReplenishment, { as: checker, params: { id: id(rep._id) } });
      return call(postReplenishment, { as: checker, params: { id: id(rep._id) } });
    };
    await topUp(20000);
    Object.assign(exp, { bank: 270000, petty: 20000 });
    await books("3 float topped up");
    const spend = (amount, account, description) => call(createDisbursement, { body: { pettyCashAccountId: id(box._id), date: today, amount, description, category: "maintenance", expenseAccountId: id(account._id) } });
    await spend(3000, office, "Toner");
    const d2 = (await spend(1200, maint, "Bulbs")).data;
    Object.assign(exp, { petty: 15800, profit: -94200 });
    expect((await fail(createDisbursement, { as: maker, body: { pettyCashAccountId: id(box._id), date: today, amount: 999999, description: "x", category: "maintenance", expenseAccountId: id(office._id) } })).status, "spending more than the box holds").toBe(400);
    await books("3 spent");
    await call(voidDisbursement, { params: { id: id(d2._id) }, body: { voidReason: "duplicate" } });
    Object.assign(exp, { petty: 17000, profit: -93000 });
    await books("3 void");
    await topUp(3000);
    Object.assign(exp, { petty: 20000, bank: 267000 });
    expect.soft((await call(getPettyCashAccount, { params: { id: id(box._id) } })).data.currentBalance, "petty cash box = its GL account").toBe(20000);
    await books("3 replenished");

    // ── 3b. Expense requisition → approval (accrues AP) → payment voucher (as the screen pre-fills it) ──
    const req1 = await call(createExpenseRequisition, { body: { title: "Burst pipe", property: id(property._id), amount: 12000, expenseAccount: id(repairs._id), serviceProvider: id(sp3._id), category: "repair", status: "submitted" } });
    expect((await fail(updateExpenseRequisitionStatus, { as: maker, params: { id: id(req1._id) }, body: { status: "approved" } })).status, "requester cannot approve own requisition").toBe(403);
    await call(updateExpenseRequisitionStatus, { as: checker, params: { id: id(req1._id) }, body: { status: "approved" } });
    Object.assign(exp, { ap: -12000 }); // a requisition on a property is the landlord's cost, never the company's profit
    expect.soft(await creditor(sp3), "SP3 owed after requisition approval").toBe(12000);
    await books("3b requisition approved");
    // ExpenseRequisition.jsx buildVoucherPrefill sends no serviceProvider
    expect((await fail(createPaymentVoucher, { as: maker, body: { category: "company_operational", amount: 11000, dueDate: today, debitAccount: id(repairs._id), liabilityAccount: id(ap), settlementAccount: id(bank._id), sourceRequisition: id(req1._id), status: "paid", paidDate: today } })).status, "voucher must match its requisition").toBe(400);
    const v7 = await voucher({ category: "landlord_maintenance", property: id(property._id), amount: 12000, sourceRequisition: id(req1._id), reference: req1.requisitionNo, narration: "Burst pipe" });
    await setStatus(v7, "approved", maker); // exempt: the requisition was the approval
    await setStatus(v7, "paid", maker);
    Object.assign(exp, { ap: 0, bank: 255000 });
    await books("3b requisition voucher paid");
    expect.soft(await creditor(sp3), "BUG: vendor still shows as owed after its requisition's voucher was paid (voucher did not inherit the requisition's service provider)").toBe(0);

    // ── 5. Fixed assets: register, catch-up depreciation, disposal at a gain ──
    const asset = await call(createFixedAsset, {
      body: {
        name: "Server", purchaseDate: at(4, 1), purchaseCost: 120000, residualValue: 0, depreciationMethod: "straight_line", usefulLifeYears: 5,
        assetAccount: id(equipment._id), depreciationExpenseAccount: id(depExp._id), accumulatedDepreciationAccount: id(accDep._id),
      },
    });
    const run = await call(runDepreciation, { body: { asOf: new Date(Y, M, 0, 12) } });
    expect.soft(run.results[0]).toMatchObject({ depreciation: 8000, monthsCharged: 4 });
    expect.soft((await call(runDepreciation, { body: { asOf: new Date(Y, M, 0, 12) } })).results[0].skipped, "re-run charges nothing").toBe(true);
    Object.assign(exp, { accDep: -8000, profit: -101000 });
    const reg = await call(getFixedAsset, { params: { id: id(asset._id) } });
    expect.soft([reg.purchaseCost, reg.accumulatedDepreciation], "asset register = GL").toEqual([await gl(equipment), neg(await gl(accDep))]);
    await books("5 depreciated");
    const disposal = await call(disposeFixedAsset, { params: { id: id(asset._id) }, body: { disposalDate: today, disposalProceeds: 115000, proceedsAccount: id(bank._id) } });
    expect.soft(disposal.gainLoss, "gain on disposal").toBe(3000);
    Object.assign(exp, { accDep: 0, equipment: 0, bank: 370000, profit: -98000 });
    await books("5 disposed");

    // ── 4. Bank reconciliation for this month ──
    const periodStart = new Date(Y, M, 1);
    const periodEnd = new Date(Y, M + 1, 0, 23, 59, 59, 999);
    const opening = 380000; // capital less equipment, both before this month
    const statement = [
      { amount: 10000, direction: "credit", description: "V1" }, { amount: 28900, direction: "credit", description: "V3" },
      { amount: 47500, direction: "credit", description: "V4" }, { amount: 3600, direction: "credit", description: "KRA WHT" },
      { amount: 20000, direction: "credit", description: "Petty float" }, { amount: 3000, direction: "credit", description: "Petty top-up" },
      { amount: 115000, direction: "debit", description: "Server sale" },
      { amount: 350, direction: "credit", description: "Ledger fee" }, { amount: 120, direction: "debit", description: "Interest" },
    ].map((l) => ({ ...l, date: today }));
    const closing = r2(statement.reduce((s, l) => s + (l.direction === "debit" ? l.amount : -l.amount), opening)); // 381,770
    const rec = await call(createReconciliation, { body: { account: id(bank._id), periodStart, periodEnd, statementOpeningBalance: opening, statementClosingBalance: closing } });
    const imported = await call(importStatementLines, { params: { id: id(rec._id) }, body: { lines: statement } });
    // 28,900 is ambiguous: V3's reversed payment is still offered as a candidate next to V3b's real one
    expect.soft(imported.autoMatched, "statement lines auto-matched to receipts/vouchers").toBe(6);
    const v3bLine = imported.lines.find((l) => l.amount === 28900);
    if (v3bLine?.status === "unmatched") {
      findings.push(`statement line 28,900 offered ${v3bLine.suggestions.length} candidates incl. the reversed V3 payment, so it was not auto-matched`);
      const v3bCash = await FinancialLedgerEntry.findOne({ business: biz, sourceTransactionId: id(v3b._id), accountId: bank._id, status: "approved", reversalOf: null }).lean();
      await call(matchStatementLine, { params: { id: id(rec._id), lineId: id(v3bLine._id) }, body: { entryId: id(v3bCash._id) } });
    }
    const unmatched = imported.lines.filter((l) => l.status === "unmatched" && l.amount !== 28900);
    expect.soft(unmatched.map((l) => l.amount).sort(), "bank-only items left unmatched").toEqual([120, 350]);
    for (const line of unmatched) {
      await call(createTransactionFromStatementLine, { params: { id: id(rec._id), lineId: id(line._id) }, body: { offsetAccount: id(line.amount === 350 ? bankCharges._id : otherIncome._id) } });
    }
    Object.assign(exp, { bank: 369770, profit: -98230 });
    await call(updateReconciliation, { params: { id: id(rec._id) }, body: { statementClosingBalance: closing + 1 } });
    expect((await fail(finalizeReconciliation, { as: maker, params: { id: id(rec._id) } })).status, "wrong statement balance cannot be finalised").toBe(400);
    await call(updateReconciliation, { params: { id: id(rec._id) }, body: { statementClosingBalance: closing } });
    expect((await call(finalizeReconciliation, { params: { id: id(rec._id) } })).status).toBe("reconciled");
    const recView = await call(getReconciliation, { params: { id: id(rec._id) } });
    const outstanding = r2(recView.entries.filter((e) => !e.cleared).reduce((s, e) => s + Number(e.debit || 0) - Number(e.credit || 0), 0));
    expect.soft(outstanding, "uncleared items = the unpresented requisition cheque").toBe(-12000);
    expect.soft(r2(closing + outstanding), "reconciled statement balance + outstanding = cashbook GL").toBe(await gl(bank));
    await books("4 bank reconciled");
    // a reconciliation is never tied to the book balance: opening 0 / closing 0 with nothing cleared finalises fine
    const loose = await call(createReconciliation, { body: { account: id(bank._id), periodStart, periodEnd, statementOpeningBalance: 0, statementClosingBalance: 0 } });
    const looseResult = await fail(finalizeReconciliation, { as: maker, params: { id: id(loose._id) } });
    if (looseResult.status === 200) findings.push(`bank reconciliation with statement opening 0 / closing 0 finalised while the cashbook GL held ${await gl(bank)} (opening never checked against the GL or the previous reconciliation)`);

    // ── 6. Sub-ledgers vs control accounts ──
    // a draft voucher is not a liability yet
    await voucher({ amount: 7000, debitAccount: id(office._id), payeeName: "Draft supplier" });
    const providers = await report(getCreditorsSummary);
    const creditorsTotal = r2(providers.reduce((s, p) => s + Number(p.outstanding || 0), 0));
    const approvedPayeeVouchers = r2((await PaymentVoucher.find({ business: biz, status: "approved", serviceProvider: null }).lean()).reduce((s, v) => s + v.amount, 0));
    expect.soft(r2(creditorsTotal + approvedPayeeVouchers), "BUG: creditors sub-ledger = AP control").toBe(neg(await gl(ap)));
    const aging = await report(getAPAgingReport);
    findings.push(`AP control GL ${neg(await gl(ap))}; creditors outstanding ${creditorsTotal} (${providers.filter((p) => p.outstanding).map((p) => `${p.name} ${p.outstanding}`).join(", ")}); AP aging total ${aging.totals.total} from rows ${aging.rows.map((r) => `${r.vendorName || r.reference}:${r.amount ?? r.outstanding}:${r.status}`).join(", ")}`);
    expect.soft(aging.totals.total, "BUG: AP aging total = AP control (draft vouchers and the stuck vendor balance inflate it)").toBe(neg(await gl(ap)));
    expect.soft((await report(getLiabilitySubledger, { tab: "wht" })).total, "WHT sub-ledger = GL").toBe(neg(await gl(wht)));
    expect.soft((await call(getPettyCashAccount, { params: { id: id(box._id) } })).data.currentBalance, "petty cash = GL").toBe(await gl(petty));
    const final = await books("6 final");
    expect.soft(final.integrity.detail.reconciliations.every((r) => Math.abs(r.difference) < 0.01), "GL health sub-ledger reconciliations").toBe(true);

    if (findings.length) console.log(`\n[e2e financial] observations:\n - ${findings.join("\n - ")}\n`);
  });
});
