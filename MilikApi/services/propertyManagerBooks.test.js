// A managing company's books from bill to landlord payout, through the real controllers. Rent belongs to the
// landlord and deposits to the tenant, so the company's profit is only its own fees less its own costs, and once
// everyone is paid the cash left is exactly that profit plus the deposits it still keeps.
import { describe, it, expect, afterEach } from "vitest";
import { pmsReconciliations } from "./pmsReconciliations.js";
import { callController } from "../test/callController.js";
import { routeHandler } from "../test/routeHandler.js";
import chartRouter from "../routes/chartOfAccounts.js";
import {
  createTestChartOfAccounts, createTestCompany, createTestCompanySettings, createTestLandlord, createTestProperty, createTestTenant, createTestUnit, createTestUser,
} from "../test/factories.js";
import { getAccountByCode } from "../test/factories.financial.js";
import { createLandlordAdvancement } from "../controllers/propertyController/landlordAdvancements.js";
import { createLandlordReceipt, postLandlordReceipt } from "../controllers/propertyController/landlordReceipts.js";
import { createExpenseRequisition, createVendorTakeOnBalance, updateExpenseRequisitionStatus } from "../controllers/propertyController/expenseRequisition.js";
import { createDisbursement, createPettyCashAccount, getPettyCashLedger, requestReplenishment, approveReplenishment, postReplenishment } from "../controllers/propertyController/pettyCash.js";
import { createJournalEntry, postJournalEntry } from "../controllers/propertyController/journalEntries.js";
import { runIntegrityReport } from "../controllers/propertyController/ledgerDiagnostics.js";
import { getCreditorsSummary } from "../controllers/propertyController/serviceProviders.js";
import { getAPAgingReport, getARAgingReport, getCashFlowReport, getLiabilitySubledger } from "../controllers/propertyController/financialReports.js";
import { buildAccountsDashboard } from "./accountsDashboardService.js";
import { remitVat } from "../controllers/propertyController/taxRemittance.js";
import { remitWht } from "../controllers/propertyController/whtRemittance.js";
import Property from "../models/Property.js";
import ServiceProvider from "../models/ServiceProvider.js";
import ChartOfAccount from "../models/ChartOfAccount.js";
import CompanySettings from "../models/CompanySettings.js";
import FinancialLedgerEntry from "../models/FinancialLedgerEntry.js";
import LandlordStatement from "../models/LandlordStatement.js";
import ProcessedStatement from "../models/ProcessedStatement.js";
import { getBalanceSheetReport, getFinancialRatios, getIncomeStatementReport, getMRITaxSummaryReport, getTrialBalanceReport } from "../controllers/propertyController/financialReports.js";
import { createLandlordStandingOrder, runLandlordStandingOrder } from "../controllers/propertyController/landlordStandingOrders.js";
import { payLandlord } from "../controllers/propertyController/landlordPaymentController.js";
import { chargeVoucherToLandlord, createPaymentVoucher, updatePaymentVoucherStatus } from "../controllers/propertyController/paymentVoucher.js";
import { closeStatement, reverseStatement } from "../controllers/propertyController/processedStatements.js";
import { createPayment, reversePayment } from "../controllers/propertyController/rentPayment.js";
import { approve, createDraft } from "../controllers/propertyController/statementController.js";
import { createTenantInvoice, createTenantInvoiceNote } from "../controllers/propertyController/tenantInvoices.js";
import { reallocatePayment } from "../controllers/adminController/statementAllocations.js";
import RentPayment from "../models/RentPayment.js";
import TenantInvoice from "../models/TenantInvoice.js";
import { closeDoubleCountedBalances, findMissedLandlordMoney } from "./landlordPayableService.js";
import { moveLandlordVat } from "./landlordVatService.js";
import { landlordFundsHeld, tenantDepositsHeld } from "./heldFundsService.js";

const NOW = new Date();
const day = (monthsAgo, date) => new Date(NOW.getFullYear(), NOW.getMonth() - monthsAgo, date, 10);

// Every scenario must leave Ledger Diagnostics' PMS checks at zero: tenant receivables, unallocated
// receipts and landlord payable (2110) agree with PMS's own records whatever happened in between.
let lastCompany = null;

const setup = async (depositHolder = "Management Company") => {
  const company = await createTestCompany({ companyMode: "property_manager" });
  await createTestCompanySettings({ company });
  await createTestChartOfAccounts(company._id);
  const user = { ...(await createTestUser({ company })), isSystemAdmin: true };
  const { landlord } = await createTestLandlord({ company });
  const { property } = await createTestProperty({
    company, landlord, commissionPercentage: 10, commissionPaymentMode: "percentage", commissionRecognitionBasis: "received", dateAcquired: day(6, 1),
  });
  const { unit } = await createTestUnit({ property, company, rent: 10000 });
  const { tenant } = await createTestTenant({ unit, property, company, rent: 10000, depositHeldBy: depositHolder, moveInDate: day(2, 1) });
  const scope = { property: String(property._id), landlord: String(landlord._id) };
  const who = { tenant: String(tenant._id), unit: String(unit._id) };
  let reference = 0;

  const call = async (fn, body, extra = {}) => {
    const { statusCode, payload } = await callController(fn, { user, body: { business: String(company._id), ...body }, ...extra });
    expect(statusCode, payload?.message).toBeLessThan(300);
    return payload;
  };
  const bill = (category, amount, monthsAgo, metadata = {}) =>
    call(createTenantInvoice, { ...scope, ...who, category, amount, invoiceDate: day(monthsAgo, 1), dueDate: day(monthsAgo, 5), description: category, metadata });
  const receive = (amount, monthsAgo, extra = {}) => {
    const on = day(monthsAgo, 6);
    return call(createPayment, {
      ...who, amount, paymentDate: on, bookingDate: on, bankingDate: on, recordDate: on, month: on.getMonth() + 1, year: on.getFullYear(),
      paymentMethod: "mobile_money", cashbook: "Cash on Hand", referenceNumber: `R${(reference += 1)}`, isConfirmed: true, ...extra,
    });
  };
  const approveStatement = async (monthsAgo) => {
    const draft = await call(createDraft, {
      propertyId: scope.property, landlordId: scope.landlord,
      periodStart: new Date(NOW.getFullYear(), NOW.getMonth() - monthsAgo, 1), periodEnd: new Date(NOW.getFullYear(), NOW.getMonth() - monthsAgo + 1, 0, 23, 59, 59),
    });
    const statementId = String(draft.data.statement._id);
    await call(approve, {}, { params: { statementId } });
    return statementId;
  };
  const processStatement = async (statementId) => (await call(closeStatement, { statementId })).statement;
  const statement = async (monthsAgo) => processStatement(await approveStatement(monthsAgo));
  const due = async (s) => (await ProcessedStatement.findById(s._id).lean()).balanceDue;
  const pay = async (s, amount) =>
    call(payLandlord, { statementId: String(s._id), amount: amount ?? (await due(s)), paymentMethod: "cash", cashbook: "Cash on Hand", referenceNumber: `P${(reference += 1)}` });

  const report = async (fn, query = {}) => (await callController(fn, { user, query: { business: String(company._id), ...query } })).payload;
  /** Profit (checked against the Balance Sheet and ratios), cash, and what Landlord Payable says is owed. */
  const books = async () => {
    const [income, sheet, trial, ratios] = await Promise.all([
      report(getIncomeStatementReport, { startDate: day(11, 1), endDate: NOW }), report(getBalanceSheetReport), report(getTrialBalanceReport), report(getFinancialRatios),
    ]);
    const profit = income.summary.netProfit;
    expect(trial.totals.balanced).toBe(true);
    expect(sheet.summary.difference).toBe(0);
    expect(sheet.summary.totalEquity).toBe(profit);
    expect(ratios.components).toMatchObject({ netIncome: profit, totalEquity: profit });
    const balance = (code) => { const row = trial.rows.find((r) => r.code === code); return row ? row.netBalance : 0; };
    return { profit, cash: balance("1100"), owed: balance("2110"), assets: sheet.summary.totalAssets };
  };
  lastCompany = company;
  return { company, user, scope, tenant, call, bill, receive, approveStatement, processStatement, statement, due, pay, report, books };
};

describe("a property manager's books", { timeout: 180000 }, () => {
  afterEach(async (ctx) => {
    if (!lastCompany || ctx.task.result?.state === "fail") return;
    const recs = await pmsReconciliations(lastCompany._id);
    if (process.env.REC_LOG) (await import("node:fs")).appendFileSync(process.env.REC_LOG, `${ctx.task.name}: ${recs.map((r) => `${r.key}=${r.gl}/${r.subledger}`).join(" ")}\n`);
    expect(recs.map((r) => ({ key: r.key, difference: r.difference }))).toEqual(recs.map((r) => ({ key: r.key, difference: 0 })));
    lastCompany = null;
  });
  it("pays the landlord exactly what is owed, once, when last month's balance is carried forward", async () => {
    const c = await setup();
    await c.bill("RENT_CHARGE", 10000, 2);
    await c.bill("UTILITY_CHARGE", 500, 2, { utilityType: "water" });
    await c.bill("DEPOSIT_CHARGE", 10000, 2);
    await c.bill("OTHER_CHARGE", 1000, 2, { billItemKey: "lease_fee" });
    await c.receive(21500, 2);
    expect(await c.books()).toMatchObject({ profit: 1000, cash: 21500 }); // the lease fee; rent is not profit
    // one receipt for rent, water, a deposit and a fee: only rent and water are rental income
    expect((await c.report(getMRITaxSummaryReport, { startDate: day(2, 1), endDate: NOW })).summary.grossRent).toBe(10500);

    const first = await c.statement(2);
    expect(await c.books()).toMatchObject({ profit: 2000, owed: 9500 });
    await c.pay(first, 5000);

    await c.bill("RENT_CHARGE", 10000, 1);
    await c.receive(10000, 1);
    const second = await c.statement(1);
    expect(second.netAmountDue).toBe(13500); // 4,500 left from last month + 10,000 - 1,000 fee
    expect(await c.due(first)).toBe(0);
    expect((await c.books()).owed).toBe(13500);
    await expect(c.pay(first, 4500)).rejects.toThrow(/next/i);

    await c.pay(second);
    await expect(c.pay(second, 1)).rejects.toThrow(/Nothing is left/);
    expect(await c.books()).toMatchObject({ profit: 3000, owed: 0, cash: 13000, assets: 13000 });
    expect(await tenantDepositsHeld(c.company._id)).toBe(10000);
    expect(await landlordFundsHeld(c.company._id)).toBe(0);
  });

  it("passes a landlord-held deposit on once", async () => {
    const c = await setup("Landlord");
    await c.bill("RENT_CHARGE", 10000, 2);
    await c.bill("DEPOSIT_CHARGE", 10000, 2);
    await c.receive(20000, 2);
    const s = await c.statement(2);
    expect(s.netAmountDue).toBe(19000);
    expect((await c.books()).owed).toBe(19000);
    await c.pay(s);
    expect(await c.books()).toMatchObject({ profit: 1000, owed: 0, cash: 1000 });
  });

  it("keeps landlords' costs out of profit whichever account they are on, and survives a reversal", async () => {
    const c = await setup();
    const cash = await getAccountByCode(c.company._id, "1100");
    const general = await ChartOfAccount.create({
      business: c.company._id, code: "5999", name: "General Costs", type: "expense", group: "expenses", subGroup: "Operating Expenses", isPosting: true,
    });
    await c.bill("RENT_CHARGE", 10000, 2);
    await c.bill("LATE_PENALTY_CHARGE", 300, 2);
    await c.receive(4000, 2, { paidDirectToLandlord: true, cashbook: "" });
    await c.receive(7300, 2); // 6,000 rent, the penalty, and 1,000 ahead

    const voucher = (category, amount, extra) => c.call(createPaymentVoucher, {
      category, amount, status: "paid", dueDate: day(2, 10), paidDate: day(2, 10), settlementAccount: String(cash._id), paymentMethod: "cash",
      property: c.scope.property, reference: category, ...extra,
    });
    await voucher("manager_property", 800, { debitAccount: String(general._id) });
    await voucher("landlord_maintenance", 200);
    await voucher("company_operational", 150, { property: null, debitAccount: String((await getAccountByCode(c.company._id, "5101"))._id) });
    const order = await c.call(createLandlordStandingOrder, { ...c.scope, title: "Loan", amount: 500, frequency: "monthly", startDate: day(2, 1), dayOfMonth: 12, paymentMethod: "cash", status: "active" });
    const on = day(2, 1);
    await c.call(runLandlordStandingOrder, { periodKey: `${on.getFullYear()}-${String(on.getMonth() + 1).padStart(2, "0")}` }, { params: { id: String((order.data || order)._id) } });

    const first = await c.statement(2);
    expect(first.netAmountDue).toBe(3500); // 6,000 - 1,000 fee - 1,000 repairs - 500 loan
    expect(await c.books()).toMatchObject({ profit: 1150, owed: 3500 }); // fee + penalty - the company's own 150

    await c.bill("RENT_CHARGE", 10000, 1);
    await c.receive(9000, 1);
    const second = await c.statement(1);
    expect(second.netAmountDue).toBe(12500);
    await c.call(reverseStatement, {}, { params: { statementId: String(second._id) } });
    expect(await c.due(first)).toBe(3500); // payable on its own again
    expect((await c.books()).owed).toBe(3500);

    // Approved while 3,500 was still owed, then paid before processing: it must not be owed a second time
    const revised = await c.approveStatement(1);
    await c.pay(first);
    const third = await c.processStatement(revised);
    expect(third.netAmountDue).toBe(9000);
    await c.pay(third);
    expect(await c.books()).toMatchObject({ profit: 2150, owed: 0, cash: 2150, assets: 2150 });
  });

  it("gives the landlord the VAT on rent, and owes KRA only the VAT on its own fees", async () => {
    const c = await setup();
    await CompanySettings.updateOne({ company: c.company._id }, {
      $set: {
        taxSettings: {
          enabled: true, defaultTaxMode: "exclusive", defaultTaxCodeKey: "vat_standard", defaultVatRate: 16, outputVatAccountCode: "2140",
          invoiceTaxableByDefault: true, invoiceTaxabilityByCategory: { rent: true },
        },
      },
    });
    const invoice = await c.bill("RENT_CHARGE", 10000, 2);
    const vatOwed = async () => (await c.report(getTrialBalanceReport)).rows.find((r) => r.code === "2140")?.netBalance || 0;
    expect(await vatOwed()).toBe(0);

    // As invoices used to be recorded: the VAT as the company's own debt
    const [vat, rent] = await Promise.all(["2140", "4100"].map((code) => getAccountByCode(c.company._id, code)));
    await FinancialLedgerEntry.collection.updateOne({ business: c.company._id, "metadata.postingRole": "landlord_vat" }, { $set: { accountId: vat._id } });
    expect(await vatOwed()).toBe(1600);
    const business = c.company._id;
    expect(await moveLandlordVat({ business, userId: c.user._id })).toMatchObject({ amount: 1600, invoices: 1, alreadyPaid: 0 });
    expect(await moveLandlordVat({ business, userId: c.user._id, apply: true })).toMatchObject({ amount: 1600, failed: [] });
    expect(await vatOwed()).toBe(0);
    expect((await moveLandlordVat({ business, userId: c.user._id })).amount).toBe(0);
    expect((await c.report(getTrialBalanceReport)).rows.find((r) => r.code === rent.code).netBalance).toBe(11600);

    await c.receive(11600, 2);
    const s = await c.statement(2);
    expect(invoice.taxSnapshot.taxAmount).toBe(1600);
    expect(s.netAmountDue).toBe(10600); // 11,600 - 1,000 fee
    await c.pay(s);
    expect(await c.books()).toMatchObject({ profit: 1000, owed: 0, cash: 1000 });
  });

  it("posts every kind of transaction correctly and shows the same figures on every accounting page", async () => {
    const c = await setup();
    const id = String;
    const company = c.company._id;
    const at = (monthsAgo, date) => ({ dueDate: day(monthsAgo, date), paidDate: day(monthsAgo, date) });
    const [bank, capital, repairs, office, wht] = await Promise.all(["1110", "3100", "5101", "5200", "2141"].map((code) => getAccountByCode(company, code)));
    const create = (code, name, type, subGroup) => ChartOfAccount.create({ business: company, code, name, type, group: `${type}s`, subGroup, isPosting: true });
    const pettyCash = await create("1120", "Petty Cash", "asset", "Cashbooks");
    const post = async (body) => c.call(postJournalEntry, {}, { params: { id: id((await c.call(createJournalEntry, { date: day(2, 2), narration: "x", ...body }))._id) } });
    const voucher = (category, amount, extra) => c.call(createPaymentVoucher, {
      category, amount, status: "paid", ...at(2, 10), settlementAccount: id(bank._id), paymentMethod: "bank_transfer", reference: `${category}${amount}`, ...extra,
    });
    await Property.updateOne({ _id: c.scope.property }, { $set: { commissionTaxSettings: { enabled: true, taxCodeKey: "vat_standard", taxMode: "exclusive", rateOverride: 16 } } });
    await CompanySettings.updateOne({ company }, { $set: { taxSettings: { enabled: true, defaultVatRate: 16, outputVatAccountCode: "2140", invoiceTaxableByDefault: false } } });

    // Owner's capital, then money moved to petty cash: 250 for a landlord's property, 60 for the office
    await post({ lines: [{ account: id(bank._id), debit: 50000 }, { account: id(capital._id), credit: 50000 }] });
    const box = (await c.call(createPettyCashAccount, { name: "Box", floatAmount: 3000, glAccountId: id(pettyCash._id) })).data;
    const topUp = (await c.call(requestReplenishment, { pettyCashAccountId: id(box._id), amount: 3000, bankAccountId: id(bank._id) })).data;
    await c.call(approveReplenishment, {}, { params: { id: id(topUp._id) } });
    await c.call(postReplenishment, {}, { params: { id: id(topUp._id) } });
    await c.call(createDisbursement, { pettyCashAccountId: id(box._id), amount: 250, description: "Bulbs", category: "maintenance", date: day(2, 3), expenseAccountId: id(repairs._id), propertyId: c.scope.property });
    await c.call(createDisbursement, { pettyCashAccountId: id(box._id), amount: 60, description: "Office lock", category: "maintenance", date: day(2, 3), expenseAccountId: id(repairs._id) });

    // A supplier owed 700 from before, a repair approved and paid through a requisition, and tax withheld on a fee
    const vendor = await ServiceProvider.create({ business: company, providerCode: "SP1", name: "Plumber" });
    await c.call(createVendorTakeOnBalance, { serviceProvider: id(vendor._id), amount: 700, expenseAccount: id(office._id), effectiveDate: day(2, 1) });
    const requisition = await c.call(createExpenseRequisition, { title: "Pipes", amount: 900, ...c.scope, serviceProvider: id(vendor._id), expenseAccount: id(repairs._id), category: "repair", requestDate: day(2, 4) });
    for (const status of ["submitted", "approved"]) await c.call(updateExpenseRequisitionStatus, { status }, { params: { id: id(requisition._id) } });
    const pipes = { ...c.scope, sourceRequisition: id(requisition._id), serviceProvider: id(vendor._id), debitAccount: id(repairs._id) };
    await expect(voucher("manager_property", 800, pipes)).rejects.toThrow(/match its approved requisition/);
    await voucher("manager_property", 900, pipes);
    await voucher("company_operational", 1000, { debitAccount: id(office._id), whtAmount: 50, whtAccountId: id(wht._id) });
    await c.call(remitWht, { year: day(2, 1).getFullYear(), month: day(2, 1).getMonth() + 1, amountRemitted: 30, paymentDate: day(1, 5), cashbookAccountId: id(bank._id), paymentReference: "KRA1" });

    // Rent and a deposit, an advance the landlord repays, the repair repaid in cash, and an agreed goodwill credit
    await c.bill("RENT_CHARGE", 10000, 2);
    await c.bill("DEPOSIT_CHARGE", 5000, 2);
    await c.receive(15000, 2);
    const advance = (await c.call(createLandlordAdvancement, {
      ...c.scope, title: "Advance", amount: 2000, advanceType: "future_recoverable", frequency: "monthly", disbursementDate: day(2, 5), startDate: day(2, 1),
      recoveryStartDate: day(2, 1), endDate: day(1, 28), recoveryEndDate: day(1, 28), paymentMethod: "bank_transfer", cashbook: id(bank._id), status: "disbursed",
    }));
    for (const [category, amount] of [["advance_settlement", 2000], ["expense_reimbursement", 900]]) {
      const receipt = (await c.call(createLandlordReceipt, {
        ...c.scope, category, amount, receiptDate: day(2, 12), paymentMethod: "bank_transfer", cashbook: id(bank._id), referenceNumber: category,
        linkedDocumentId: category === "advance_settlement" ? id((advance.data || advance)._id) : "",
      })).data;
      await c.call(postLandlordReceipt, {}, { params: { id: id(receipt._id) } });
    }
    const payable = await getAccountByCode(company, "2110");
    await post({ journalType: "landlord_credit_adjustment", ...c.scope, debitAccount: id(office._id), creditAccount: id(payable._id), amount: 100, includeInLandlordStatement: true });

    const s = await c.statement(2);
    expect(s.netAmountDue).toBe(8690); // 10,000 - 1,160 fee with VAT - 900 repair + 900 repaid - 250 petty cash + 100 goodwill
    await c.pay(s);
    await c.call(remitVat, { year: day(2, 1).getFullYear(), month: day(2, 1).getMonth() + 1, amountRemitted: 100, paymentDate: day(1, 5), cashbookAccountId: id(bank._id), paymentReference: "KRA2" });
    await c.bill("RENT_CHARGE", 4000, 0); // not due yet, and unpaid

    // The same figures everywhere
    const [trial, sheet, income, flow, aging, owedToSuppliers, integrity, dashboard, accounts, creditors] = await Promise.all([
      c.report(getTrialBalanceReport), c.report(getBalanceSheetReport), c.report(getIncomeStatementReport, { startDate: day(11, 1), endDate: NOW }),
      c.report(getCashFlowReport, { startDate: day(11, 1), endDate: NOW }), c.report(getARAgingReport), c.report(getAPAgingReport), c.report(runIntegrityReport),
      buildAccountsDashboard(company), ChartOfAccount.find({ business: company }).lean(), callController(getCreditorsSummary, { user: c.user }),
    ]);
    const balance = Object.fromEntries(trial.rows.map((r) => [r.code, r.netBalance]));
    expect(income.summary).toMatchObject({ totalIncome: 1000, totalExpenses: 1160, netProfit: -160 }); // fee; petty cash 60 + office 1,000 + goodwill 100
    expect(sheet.summary).toMatchObject({ difference: 0, totalEquity: 50000 - 700 - 160 });
    expect(balance).toMatchObject({ 1120: 2690, 1200: 4000, 2100: 5000, 2120: 700, 2140: 60, 2141: 20, 3100: 50000, 3200: -700 });
    expect(balance["1210"]).toBeUndefined();
    expect(balance["2110"]).toBeUndefined();
    const cash = balance["1100"] + balance["1110"] + balance["1120"];
    expect(cash).toBe(5000 + 700 + 60 + 20 + 50000 - 700 - 160); // deposit, debts, and the owner's money
    expect(flow.summary.closingCash).toBe(cash);
    expect(dashboard.cash).toMatchObject({ total: cash, heldTotal: 5080 });
    expect(dashboard.periods.year.net).toBe(-160);
    expect(aging.totals.total).toBe(balance["1200"]);
    expect(owedToSuppliers.totals.total).toBe(balance["2120"]);
    expect(creditors.payload[0].outstanding).toBe(balance["2120"]);
    for (const row of trial.rows.filter((r) => r.type === "liability" && !r.isComputed)) {
      const tab = { 2100: "deposits", 2110: "landlord", 2130: "unallocated", 2140: "tax", 2141: "wht" }[row.code] || row.code;
      expect((await c.report(getLiabilitySubledger, { tab })).total, row.name).toBe(row.netBalance);
    }
    for (const a of accounts.filter((x) => x.balance || balance[x.code])) expect(a.balance, a.name).toBe(balance[a.code]);
    expect(integrity.issues).toEqual([]);
  });

  it("keeps past months unchanged and everything in step when a receipt is reversed, a bill credited and a deposit refunded", async () => {
    const c = await setup();
    const bill = await c.bill("RENT_CHARGE", 10000, 1);
    await c.bill("DEPOSIT_CHARGE", 5000, 1);
    const wrong = await c.receive(10000, 1);
    const monthEnd = new Date(NOW.getFullYear(), NOW.getMonth(), 0);
    const ymd = `${monthEnd.getFullYear()}-${String(monthEnd.getMonth() + 1).padStart(2, "0")}-${String(monthEnd.getDate()).padStart(2, "0")}`;
    const lastMonthCash = async () => [
      (await c.report(getCashFlowReport, { startDate: `${ymd.slice(0, 8)}01`, endDate: ymd })).summary.closingCash,
      (await c.report(getTrialBalanceReport, { asOfDate: ymd })).rows.find((r) => r.code === "1100").netBalance,
    ];
    expect(await lastMonthCash()).toEqual([10000, 10000]);
    await c.call(reversePayment, { reason: "bounced" }, { params: { id: String(wrong._id) } });
    expect(await lastMonthCash()).toEqual([10000, 10000]); // the reversal belongs to today
    expect((await c.books()).cash).toBe(0);

    await c.call(createTenantInvoiceNote, { noteType: "CREDIT_NOTE", sourceInvoiceId: String(bill._id), amount: 1000, noteDate: day(1, 8), description: "Repairs goodwill" });
    const aging = async () => (await c.report(getARAgingReport)).totals.total;
    const receivable = async () => (await c.report(getTrialBalanceReport)).rows.find((r) => r.code === "1200")?.netBalance || 0;
    expect(await aging()).toBe(14000);
    expect(await receivable()).toBe(14000);

    await c.receive(15000, 1); // 1,000 more than owed
    expect([await aging(), await receivable()]).toEqual([0, 0]);
    const bank = await getAccountByCode(c.company._id, "1100");
    await c.call(createPaymentVoucher, { category: "deposit_refund", tenant: String(c.tenant._id), amount: 5000, status: "paid", dueDate: NOW, paidDate: NOW, settlementAccount: String(bank._id), paymentMethod: "cash", waiveUnbilledRent: true });
    const s = await c.statement(1);
    expect(s.netAmountDue).toBe(8100); // 9,000 rent less the fee
    await c.pay(s);
    expect(await c.books()).toMatchObject({ profit: 900, owed: 0, cash: 1900 }); // the fee, and 1,000 the tenant paid ahead
    expect((await c.report(runIntegrityReport)).issues).toEqual([]);
  });

  it("charges landlords' costs on the next statement when the month is settled, each to their own property, and refunds cancelled ones", async () => {
    const c = await setup();
    const id = String;
    const [cash, repairs] = await Promise.all(["1100", "5101"].map((code) => getAccountByCode(c.company._id, code)));
    const { landlord: otherLandlord } = await createTestLandlord({ company: c.company });
    const { property: other } = await createTestProperty({ company: c.company, landlord: otherLandlord, dateAcquired: day(6, 1) });
    await c.bill("RENT_CHARGE", 10000, 2);
    await c.receive(10000, 2);
    await c.pay(await c.statement(2));

    const late = await c.call(createPaymentVoucher, {
      category: "manager_property", property: c.scope.property, status: "paid", dueDate: day(2, 10), paidDate: day(2, 10), settlementAccount: id(cash._id), paymentMethod: "cash", reference: "LATE",
      lines: [{ description: "Gate", amount: 600, expenseAccount: id(repairs._id) }, { description: "Gate", amount: 400, expenseAccount: id(repairs._id), property: id(other._id) }],
    });
    await c.bill("RENT_CHARGE", 10000, 1);
    await c.receive(10000, 1);
    const second = await c.statement(1);
    expect(second.netAmountDue).toBe(8400); // only this property's 600
    await c.pay(second);

    await c.call(updatePaymentVoucherStatus, { status: "reversed", reason: "Not done" }, { params: { id: id(late._id) } });
    await c.bill("RENT_CHARGE", 10000, 0);
    await c.call(createPayment, {
      tenant: id(c.tenant._id), unit: id(c.tenant.unit), amount: 10000, paymentDate: NOW, month: NOW.getMonth() + 1, year: NOW.getFullYear(), paymentMethod: "cash",
      cashbook: "Cash on Hand", referenceNumber: "NOW", isConfirmed: true,
    });
    const third = await c.statement(0);
    expect(third.netAmountDue).toBe(9600); // 9,000 and the 600 back
    await c.pay(third);
    expect(await c.books()).toMatchObject({ profit: 3000, owed: 0, cash: 3000 });
  });

  it("settles late, bounced and delayed payments with the landlord, and never pays twice", async () => {
    const bounced = await setup();
    await bounced.bill("RENT_CHARGE", 10000, 2);
    const receipt = await bounced.receive(10000, 2);
    const first = await bounced.statement(2);
    const clicks = await Promise.allSettled([bounced.pay(first, 9000), bounced.pay(first, 9000)]);
    expect(clicks.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    await bounced.call(reversePayment, { reason: "bounced" }, { params: { id: String(receipt._id) } });
    await bounced.bill("RENT_CHARGE", 10000, 1);
    const owesBack = await bounced.statement(1);
    expect(owesBack.amountPayableByLandlordToManager).toBe(9000); // the rent back, less the fee charged on it
    expect(await bounced.books()).toMatchObject({ profit: 0, owed: 0, cash: -9000 });

    const late = await setup();
    await CompanySettings.updateOne({ company: late.company._id }, { $set: { "incomeRules.latePenaltyBeneficiary": "landlord" } });
    await late.bill("RENT_CHARGE", 10000, 2);
    await late.bill("LATE_PENALTY_CHARGE", 500, 2);
    await late.receive(4000, 2);
    await late.pay(await late.statement(2));
    await late.receive(6500, 2, { paymentDate: day(2, 20), bookingDate: undefined, bankingDate: day(2, 20) }); // recorded after October was processed
    expect(await findMissedLandlordMoney(late.company._id)).toEqual([expect.objectContaining({ automatic: 5400, older: 0 })]); // 6,000 less the fee
    await late.bill("RENT_CHARGE", 10000, 1);
    const next = await late.approveStatement(1);
    await late.receive(10000, 1);
    const refreshed = await late.processStatement(next); // paid after approval: not missed, and on the landlord's copy too
    expect(refreshed.netAmountDue).toBe(14900); // 16,000 rent less the fee, and the penalty
    expect((await LandlordStatement.findById(next).lean()).metadata.workspace.summary.netStatement).toBe(14900);
    expect(await findMissedLandlordMoney(late.company._id)).toEqual([]);
    await late.pay(refreshed);
    expect(await late.books()).toMatchObject({ profit: 2000, owed: 0, cash: 2000 });
  });

  it("moves a property cost saved as the company's own to the landlord", async () => {
    const c = await setup();
    const [cash, repairs] = await Promise.all(["1100", "5200"].map((code) => getAccountByCode(c.company._id, code)));
    await c.bill("RENT_CHARGE", 10000, 2);
    await c.receive(10000, 2);
    const wrong = await c.call(createPaymentVoucher, {
      category: "company_operational", amount: 800, status: "paid", dueDate: day(2, 9), paidDate: day(2, 9), settlementAccount: String(cash._id), paymentMethod: "cash", reference: "W", debitAccount: String(repairs._id),
    });
    expect((await c.books()).profit).toBe(-800);
    await expect(c.call(chargeVoucherToLandlord, {}, { params: { id: String(wrong._id) } })).rejects.toThrow(/Choose the property/);
    const moved = await c.call(chargeVoucherToLandlord, { property: c.scope.property }, { params: { id: String(wrong._id) } });
    expect(moved.category).toBe("manager_property");
    expect((await c.books()).profit).toBe(0);
    const wages = await c.call(createPaymentVoucher, {
      category: "company_operational", amount: 300, status: "paid", dueDate: day(2, 9), paidDate: day(2, 9), settlementAccount: String(cash._id), paymentMethod: "cash", reference: "OWN", debitAccount: String(repairs._id),
    });
    const ledger = (await callController(routeHandler(chartRouter, "get", "/:id/activity"), { user: c.user, params: { id: String(repairs._id) }, query: { business: String(c.company._id) } })).payload.data;
    expect(ledger).toMatchObject({ closingBalance: 1100, companyTotal: 300 }); // matches the Income Statement
    expect(Object.fromEntries(ledger.entries.map((e) => [e.documentNumber, e.isLandlordMoney]))).toEqual({ [wrong.voucherNo]: true, [wages.voucherNo]: false });
    const s = await c.statement(2);
    expect(s.netAmountDue).toBe(8200);
    await c.pay(s);
    expect(await c.books()).toMatchObject({ profit: 700, owed: 0, cash: 700 });
  });

  it("puts the landlord right when a payment they were already paid for is moved to another bill", async () => {
    const now = { paymentDate: NOW, bookingDate: NOW, bankingDate: NOW, recordDate: NOW };
    const paidOctober = async (charge) => {
      const c = await setup();
      await c.bill("RENT_CHARGE", 10000, 2);
      const receipt = await c.receive(10000, 2);
      await c.pay(await c.statement(2));
      await c.bill(charge, 10000, charge === "RENT_CHARGE" ? 1 : 2);
      const bill = await TenantInvoice.findOne({ business: c.company._id, category: charge }).sort({ createdAt: -1 }).lean();
      if (charge !== "RENT_CHARGE") await c.bill("RENT_CHARGE", 10000, 1);
      await c.call(reallocatePayment, { paymentId: String(receipt._id), allocations: [{ invoiceId: String(bill._id), amount: 10000 }], reason: "Wrong bill" }, { headers: { "x-active-company-id": String(c.company._id) } });
      return c;
    };

    // Moved to the company's own fee: the landlord gives the rent back
    const fee = await paidOctober("OTHER_CHARGE");
    const owesBack = await fee.statement(1);
    expect(owesBack.amountPayableByLandlordToManager).toBe(9000);
    await fee.call(reverseStatement, { reason: "Again" }, { params: { statementId: String(owesBack._id) } });
    expect((await fee.statement(1)).amountPayableByLandlordToManager).toBe(9000); // the same after a redo
    expect(await fee.books()).toMatchObject({ profit: 10000, owed: 0 });
    await fee.bill("RENT_CHARGE", 10000, 0);
    await fee.receive(30000, 0, now);
    await fee.pay(await fee.statement(0));
    expect(await fee.books()).toMatchObject({ profit: 13000, owed: 0, cash: 13000 }); // the fee, and commission on three rents

    // Moved to the next month's rent: not paid to the landlord a second time
    const next = await paidOctober("RENT_CHARGE");
    expect((await next.statement(1)).netAmountDue).toBe(0);
    expect(await next.books()).toMatchObject({ profit: 1000, owed: 0, cash: 1000 });

    // Paid in advance, but billed only after that month's statement was processed
    const late = await setup();
    await late.bill("RENT_CHARGE", 10000, 3);
    await late.receive(20000, 3);
    await late.pay(await late.statement(3));
    await late.bill("UTILITY_CHARGE", 500, 2);
    await late.statement(2);
    await late.bill("RENT_CHARGE", 10000, 2);
    await late.bill("UTILITY_CHARGE", 500, 1);
    await late.pay(await late.statement(1), 9000);
    expect(await findMissedLandlordMoney(late.company._id)).toEqual([]);
    await RentPayment.updateMany({ business: late.company._id }, { $unset: { landlordMoves: 1 } }); // as older data would look
    expect(await findMissedLandlordMoney(late.company._id)).toEqual([expect.objectContaining({ automatic: 0, older: 9000 })]);
    expect(await late.books()).toMatchObject({ profit: 2000, owed: 0, cash: 2000 });
  });

  it("counts everything paid from a petty cash box, not only petty cash vouchers", async () => {
    const c = await setup();
    const [bank, office] = await Promise.all(["1110", "5200"].map((code) => getAccountByCode(c.company._id, code)));
    const cash = await ChartOfAccount.create({ business: c.company._id, code: "1120", name: "Petty Cash", type: "asset", group: "assets", subGroup: "Cashbooks", isPosting: true });
    const box = (await c.call(createPettyCashAccount, { name: "Box", floatAmount: 3000, glAccountId: String(cash._id) })).data;
    const topUp = (await c.call(requestReplenishment, { pettyCashAccountId: String(box._id), amount: 3000, bankAccountId: String(bank._id) })).data;
    await c.call(postReplenishment, {}, { params: { id: String(topUp._id) } });
    const voucher = await c.call(createPaymentVoucher, {
      category: "company_operational", amount: 800, status: "paid", dueDate: NOW, paidDate: NOW, settlementAccount: String(cash._id), paymentMethod: "cash", debitAccount: String(office._id), reference: "PC1",
    });
    const register = async () => c.call(getPettyCashLedger, {}, { params: { id: String(box._id) } });
    const before = await register();
    expect(before.account.currentBalance).toBe(2200);
    expect(before.data.find((row) => row.kind === "other")).toMatchObject({ ref: voucher.voucherNo, amountOut: 800, balanceAfter: 2200 });
    await c.call(updatePaymentVoucherStatus, { status: "reversed", reason: "x" }, { params: { id: String(voucher._id) } });
    expect((await register()).account.currentBalance).toBe(3000);
  });

  it("closes balances that older statements left payable twice", async () => {
    const c = await setup();
    await c.bill("RENT_CHARGE", 10000, 2);
    await c.receive(10000, 2);
    const first = await c.statement(2);
    await c.bill("RENT_CHARGE", 10000, 1);
    await c.receive(10000, 1);
    await c.statement(1);
    await ProcessedStatement.updateOne({ _id: first._id }, { $set: { carriedForward: 0, carriedTo: null, balanceDue: 9000, status: "unpaid" } }); // as it used to be left

    const business = c.company._id;
    expect((await closeDoubleCountedBalances({ business })).closed).toEqual([expect.objectContaining({ amount: 9000 })]);
    expect(await c.due(first)).toBe(9000); // a preview changes nothing
    await closeDoubleCountedBalances({ business, apply: true });
    expect(await c.due(first)).toBe(0);
    expect(await closeDoubleCountedBalances({ business })).toEqual({ closed: [], check: [] });
  });
});
