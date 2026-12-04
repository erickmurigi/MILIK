// The Financial Accounts dashboard must say what the reports say: cash counted like the Cash Flow
// report (transfers and reversal pairs netted out, control accounts excluded), profit counted like the
// Income Statement, every pending item counted regardless of date, and other people's money never shown
// as the company's own.
import { describe, it, expect } from "vitest";
import mongoose from "mongoose";
import { buildAccountsDashboard } from "./accountsDashboardService.js";
import { getAccountsDashboard, getCashFlowReport, getIncomeStatementReport } from "../controllers/propertyController/financialReports.js";
import { postEntry } from "./ledgerPostingService.js";
import { callController } from "../test/callController.js";
import { createTestCompany, createTestChartOfAccounts } from "../test/factories.js";
import { getAccountByCode } from "../test/factories.financial.js";
import ChartOfAccount from "../models/ChartOfAccount.js";
import FinancialLedgerEntry from "../models/FinancialLedgerEntry.js";
import JournalEntry from "../models/JournalEntry.js";
import PaymentVoucher from "../models/PaymentVoucher.js";
import Company from "../models/Company.js";
import { payLandlord } from "../controllers/propertyController/landlordPaymentController.js";
import { postCommissionAccrualForProcessedStatement } from "../controllers/propertyController/processedStatements.js";
import { createTestLandlord, createTestProperty, createTestUser } from "../test/factories.js";
import { createTestInvoice, createTestProcessedStatement, createTestReceipt } from "../test/factories.landlord.js";
import { landlordFundsHeld } from "./heldFundsService.js";
import { buildPmsDashboard, getTenantArrears } from "./pmsDashboardService.js";

const NOW = new Date();
const thisMonth = (day) => new Date(NOW.getFullYear(), NOW.getMonth(), day, 10);

const pair = async (business, debitAccount, creditAccount, amount, date) => {
  const common = {
    business, allowUnscoped: true, amount, sourceTransactionType: "manual_adjustment", sourceTransactionId: `d-${Math.random()}`,
    transactionDate: date, statementPeriodStart: date, statementPeriodEnd: date, category: "ADJUSTMENT",
    journalGroupId: new mongoose.Types.ObjectId(),
  };
  const [dr, cr] = await Promise.all([
    postEntry({ ...common, accountId: debitAccount._id, direction: "debit" }),
    postEntry({ ...common, accountId: creditAccount._id, direction: "credit" }),
  ]);
  return { dr, cr, groupId: common.journalGroupId };
};

const setup = async () => {
  const company = await createTestCompany();
  await createTestChartOfAccounts(company._id);
  const [cash, bank, fees, office] = await Promise.all(
    ["1100", "1110", "4200", "5200"].map((code) => getAccountByCode(company._id, code)),
  );
  const pos = await ChartOfAccount.create({ business: company._id, code: "1310", name: "POS Receipts Control", type: "asset", group: "assets", subGroup: "Current Assets", isPosting: true });
  return { company, cash, bank, pos, fees, office };
};

describe("accounts dashboard", { timeout: 120000 }, () => {
  it("counts cash like the Cash Flow report and profit like the Income Statement", async () => {
    const { company, cash, bank, pos, fees, office } = await setup();
    const day = thisMonth(Math.min(NOW.getDate(), 2));

    await pair(company._id, cash, fees, 5000, day);   // receipt: cash in 5,000, income 5,000
    await pair(company._id, office, bank, 1200, day); // payment: cash out 1,200, expense 1,200
    await pair(company._id, bank, cash, 3000, day);   // transfer between cash accounts: neither in nor out
    await pair(company._id, pos, fees, 700, day);     // POS control account is not cash

    // A receipt reversed later the same month: the two share a journal group, so cash nets to nothing,
    // the Income Statement nets it to zero.
    const reversed = await pair(company._id, cash, fees, 900, day);
    await FinancialLedgerEntry.collection.updateMany({ journalGroupId: reversed.groupId }, { $set: { status: "reversed" } });
    const rev = { ...{ business: company._id, sourceTransactionType: "manual_adjustment", sourceTransactionId: "rev", category: "REVERSAL", status: "approved", transactionDate: day, createdAt: new Date(), journalGroupId: reversed.groupId } };
    await FinancialLedgerEntry.collection.insertMany([
      { ...rev, accountId: cash._id, debit: 0, credit: 900, amount: 900, direction: "credit" },
      { ...rev, accountId: fees._id, debit: 900, credit: 0, amount: 900, direction: "debit" },
    ]);

    // an older petty cash top-up written without a journal group: still a transfer, not cash in/out
    const legacy = { business: company._id, sourceTransactionType: "petty_cash_replenishment", sourceTransactionId: "rep-1", category: "PETTY_CASH_REPLENISHMENT", status: "approved", transactionDate: day, createdAt: new Date(), amount: 250 };
    await FinancialLedgerEntry.collection.insertMany([
      { ...legacy, accountId: bank._id, debit: 250, credit: 0, direction: "debit" },
      { ...legacy, accountId: cash._id, debit: 0, credit: 250, direction: "credit" },
    ]);

    const d = await buildAccountsDashboard(company._id, { now: NOW });
    const ymd = (x) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
    const flow = (await callController(getCashFlowReport, {
      user: { company: company._id, id: "milik-admin", isSystemAdmin: true },
      query: { startDate: ymd(new Date(NOW.getFullYear(), NOW.getMonth(), 1)), endDate: ymd(NOW) },
    })).payload;
    const sections = [flow.operating, flow.investing, flow.financing];
    expect(sections.reduce((t, x) => t + x.totalInflows, 0)).toBe(d.months.at(-1).cashIn);
    expect(sections.reduce((t, x) => t + x.totalOutflows, 0)).toBe(d.months.at(-1).cashOut);
    const current = d.months.at(-1);
    expect(current).toMatchObject({ cashIn: 5000, cashOut: 1200, income: 5700, expenses: 1200, net: 4500 });
    expect(d.months).toHaveLength(12);

    // each period opens the Income Statement on its own dates and must show the same totals there
    for (const p of Object.values(d.periods)) {
      const { summary } = (await callController(getIncomeStatementReport, {
        user: { company: company._id, id: "milik-admin", isSystemAdmin: true }, query: { startDate: p.startDate, endDate: p.endDate },
      })).payload;
      expect(summary).toMatchObject({ totalIncome: p.income, totalExpenses: p.expenses, netProfit: p.net });
    }
    expect(d.periods.month.topIncome).toEqual([expect.objectContaining({ code: "4200", amount: 5700 })]);
    expect(d.periods.month.previousNet).toBe(null);
    expect(d.cash.accounts.map((a) => a.code)).not.toContain("1310");
    const byCode = Object.fromEntries(d.cash.accounts.map((a) => [a.code, a.balance]));
    expect(byCode["1100"]).toBe(1750);  // 5000 in, 3000 + 250 moved to the bank
    expect(byCode["1110"]).toBe(2050);  // 3250 in, 1200 paid out
    expect(d.cash.total).toBe(3800);
    expect(d.cash).toMatchObject({ held: [], own: 3800 });
    expect(d.todo.filter((t) => t.tone === "bad")).toEqual([]);
  });

  it("flags an overdrawn cash account and counts every pending journal and voucher", async () => {
    const { company, cash, office } = await setup();
    await pair(company._id, office, cash, 400, thisMonth(1));

    const old = new Date(NOW.getFullYear() - 1, 0, 15);
    await JournalEntry.collection.insertMany([
      { business: company._id, journalNo: "JV-1", status: "draft", date: old, amount: 10, approvalStatus: "not_required" },
      { business: company._id, journalNo: "JV-2", status: "draft", date: thisMonth(1), amount: 20, approvalStatus: "pending_review" },
      { business: company._id, journalNo: "JV-3", status: "posted", date: thisMonth(1), amount: 30 },
    ]);
    await PaymentVoucher.collection.insertMany([
      { business: company._id, voucherNo: "PV-1", status: "approved", amount: 1000, dueDate: old, createdAt: new Date() },
      { business: company._id, voucherNo: "PV-2", status: "draft", amount: 250, dueDate: new Date(NOW.getTime() + 864e5), createdAt: new Date() },
      { business: company._id, voucherNo: "PV-3", status: "paid", amount: 99, dueDate: old, createdAt: new Date() },
    ]);

    const res = await callController(getAccountsDashboard, { user: { company: company._id, id: "milik-admin", isSystemAdmin: true } });
    expect(res.statusCode).toBe(200);
    const d = res.payload;
    const texts = d.todo.map((t) => t.text);
    expect(texts[0]).toBe("Cash on Hand is below zero: -Ksh 400");
    expect(texts).toEqual(expect.arrayContaining([
      "1 approved voucher past due: Ksh 1,000", "1 voucher to approve: Ksh 250", "2 draft journals to post",
    ]));
    expect(d.toPay.rows).toEqual([expect.objectContaining({ label: "Suppliers & vouchers", amount: 1250, overdue: 1000 })]);
  });

  it("shows figures only to people allowed to see financial reports", async () => {
    const { company } = await setup();
    await Company.updateOne({ _id: company._id }, { $set: { "modules.accounts": true } });
    const user = {
      id: String(new mongoose.Types.ObjectId()), company: company._id,
      companyAssignments: [{ company: company._id, moduleAccess: { accounts: "Full access" }, permissions: { financialReports: { view: false } } }],
    };
    const { payload } = await callController(getAccountsDashboard, { user });
    expect(payload.restricted).toBe(true);
    expect(payload.cash).toBeUndefined();
    expect(payload.todo.every((t) => t.resource !== "financialReports")).toBe(true);
  });

  it("counts rent as the landlord's from the day it is received until it is paid out", async () => {
    const bundle = await createTestInvoice({ amount: 10000 });
    const { company, landlord, property } = bundle;
    const user = await createTestUser({ company });
    const held = () => landlordFundsHeld(company._id);
    expect(await held()).toBe(0); // billed, nothing received yet

    await createTestReceipt({ invoiceBundle: bundle, amount: 10000, postingStatus: "posted" });
    expect(await held()).toBe(10000);

    const { statement } = await createTestProcessedStatement({
      company, landlord, property, netAmountDue: 9000, commissionAmount: 1000, commissionGrossAmount: 1000,
    });
    await postCommissionAccrualForProcessedStatement({ processedStatement: statement, approvedStatement: { _id: statement._id }, userId: user._id || user.id });
    expect(await held()).toBe(9000); // the fee is now the company's

    await callController(payLandlord, { user, body: { statementId: String(statement._id), amount: 6000, paymentMethod: "bank_transfer", referenceNumber: "P-1" } });
    expect(await held()).toBe(3000);

    // paying a second landlord before their rent comes in must not reduce what the first is owed
    const other = await createTestProperty({ company, landlord: (await createTestLandlord({ company })).landlord });
    const { statement: early } = await createTestProcessedStatement({ company, landlord: other.landlord, property: other.property, netAmountDue: 2000 });
    await callController(payLandlord, { user, body: { statementId: String(early._id), amount: 2000, paymentMethod: "bank_transfer", referenceNumber: "P-2" } });
    expect(await held()).toBe(3000);
  });

  it("shows the same tenant arrears as the PMS dashboard", async () => {
    const bundle = await createTestInvoice({ amount: 8000 });
    await createTestReceipt({ invoiceBundle: bundle, amount: 3000, postingStatus: "posted" });
    const [arrears, pms] = await Promise.all([getTenantArrears(bundle.company._id), buildPmsDashboard({ businessId: bundle.company._id })]);
    expect(arrears.total).toBe(5000);
    expect(arrears.total).toBe(pms.outstandingArrears);
  });

  it("keeps buyer deposits apart from landlord money on the account they share, and dates taxes", async () => {
    const { company, bank } = await setup();
    const now = new Date(NOW.getFullYear(), NOW.getMonth(), 15, 12);
    const lastMonth = new Date(NOW.getFullYear(), NOW.getMonth() - 1, 10);
    const twoMonthsAgo = new Date(NOW.getFullYear(), NOW.getMonth() - 2, 10);
    const [shared, vat] = await Promise.all(["2150", "2140"].map((code) => getAccountByCode(company._id, code)));
    const receive = (account, amount, sourceTransactionType, date) => {
      const row = { business: company._id, sourceTransactionType, sourceTransactionId: `x${amount}`, category: "ADJUSTMENT", status: "approved", transactionDate: date, createdAt: date, amount, journalGroupId: new mongoose.Types.ObjectId() };
      return FinancialLedgerEntry.collection.insertMany([
        { ...row, accountId: bank._id, debit: amount, credit: 0, direction: "debit" },
        { ...row, accountId: account._id, debit: 0, credit: amount, direction: "credit" },
      ]);
    };
    await receive(shared, 700, "property_sale_payment", lastMonth);
    await receive(shared, 300, "landlord_receipt", lastMonth);
    await receive(vat, 160, "invoice", lastMonth);
    await receive(vat, 40, "invoice", twoMonthsAgo);
    await Company.updateOne({ _id: company._id }, { $set: { "modules.propertyManagement": true, "modules.propertySale": true } });

    const d = await buildAccountsDashboard(company._id, { now });
    expect(Object.fromEntries(d.cash.held.map((h) => [h.key, h.amount]))).toEqual({ landlords: 300, sales: 700, taxes: 200 });
    expect(d.cash).toMatchObject({ total: 1200, own: 0 });
    const row = d.toPay.rows.find((r) => r.label === "VAT");
    expect(row).toMatchObject({ amount: 200, overdue: 40 }); // last month's is due on the 20th
    expect([row.dueDate.getMonth(), row.dueDate.getDate()]).toEqual([now.getMonth(), 20]);
  });
});
