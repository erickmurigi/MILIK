// Closing a till with a cash difference: within the allowed gap it just closes; beyond it the cashier counts
// again, gives a reason and a manager approves; a manager then writes the shortage off or charges it to the
// cashier, who pays it back in cash or from salary (cleared when payroll is approved, undone on reversal).
// Runs on the in-memory replica set.
import { describe, it, expect } from "vitest";
import mongoose from "mongoose";
import { callController } from "../../test/callController.js";
import { createTestCompany, createTestUser, createTestChartOfAccounts } from "../../test/factories.js";
import User from "../../models/User.js";
import ChartOfAccount from "../../models/ChartOfAccount.js";
import InvLocation from "./models/InvLocation.js";
import InvTill from "./models/InvTill.js";
import InvPosPin from "./models/InvPosPin.js";
import InvPOSSettings from "./models/InvPOSSettings.js";
import POSApprovalUse from "./models/POSApprovalUse.js";
import POSSession from "./models/POSSession.js";
import POSShortageCharge from "./models/POSShortageCharge.js";
import POSShortageRecovery from "./models/POSShortageRecovery.js";
import HREmployee from "../hr/models/HREmployee.js";
import HRPayrollPeriod from "../hr/models/HRPayrollPeriod.js";
import HRPayslip from "../hr/models/HRPayslip.js";
import { openSession, closeSession } from "./controllers/posSessionController.js";
import { setUserPin, verifyPin } from "./controllers/posPinsController.js";
import {
  listCashDifferences, cashDifferencesByCashier, writeOffShortage, chargeShortage, listShortageCharges,
  repayShortage, voidShortageRepayment, cancelShortageCharge,
} from "./controllers/tillShortagesController.js";
import { accountBookBalance } from "./services/inventoryAccountingService.js";
import {
  payrollChargesByEmployee, addShortageDeductions, postPayrollShortageRecoveries, reversePayrollShortageRecoveries,
} from "./services/tillShortages.js";
import { permissionSubject } from "./services/posPins.js";

let seq = 0;

const setup = async () => {
  await Promise.all([InvPosPin.init(), POSApprovalUse.init(), POSShortageCharge.init(), POSShortageRecovery.init()]);
  const company = await createTestCompany({ modules: { inventory: true, hr: true } });
  await createTestChartOfAccounts(company._id);
  const business = company._id;
  const manager = await createTestUser({ company });
  const cashierReq = await createTestUser({
    company, adminAccess: false, surname: "Jane", otherNames: "Cashier", moduleAccess: { inventory: "View only" },
    permissions: { "pos-terminal": { view: true, sell: true }, "pos-sessions": { view: true, open: true, close: true } },
  });
  const cashier = permissionSubject(await User.findById(cashierReq._id).lean());
  const asManager = (fn, opts = {}) => callController(fn, { user: manager, headers: {}, ...opts });
  const asCashier = (fn, opts = {}) => callController(fn, { user: cashier, headers: {}, ...opts });
  const shop = await InvLocation.create({ business, name: "Shop", code: `TSHOP-${++seq}`, type: "retail" });
  const till = await InvTill.create({ business, location: shop._id, name: `TTill ${seq}` });
  await asManager(setUserPin, { params: { userId: String(manager._id) }, body: { pin: "8305" } });
  const approve = async () => (await asCashier(verifyPin, { body: { pin: "8305", purpose: "approve", action: "cashDiff" } })).payload.data.token;
  // a shift opened with KES 1,000 and no sales: the till expects 1,000 back
  const shift = async () => (await asCashier(openSession, { body: { till: String(till._id), openingFloat: 1000 } })).payload.data;
  const close = (s, body) => asCashier(closeSession, { params: { id: String(s._id) }, body });
  return { business, manager, cashierId: cashierReq._id, asManager, asCashier, approve, shift, close };
};

// a shift closed 300 short, through the full count-again → reason → manager path
const closeShort = async (t, count = 700) => {
  const s = await t.shift();
  await expect(t.close(s, { closingFloat: count })).rejects.toMatchObject({ status: 409, data: { code: "CASH_COUNT_OFF" } });
  await expect(t.close(s, { closingFloat: count, recount: true })).rejects.toMatchObject({ data: { code: "CASH_DIFF_REASON", direction: "short" } });
  await expect(t.close(s, { closingFloat: count, recount: true, varianceReason: "missing_cash" }))
    .rejects.toMatchObject({ status: 403, data: { code: "APPROVAL_REQUIRED", approvalAction: "cashDiff" } });
  await t.close(s, { closingFloat: count, recount: true, varianceReason: "missing_cash", varianceNote: "Drawer left open", approvalTokens: { cashDiff: await t.approve() } });
  return POSSession.findById(s._id).lean();
};

describe("Till cash differences", () => {
  it("within the allowed gap: closes at once and the company takes the loss", async () => {
    const t = await setup();
    const s = await t.shift();
    await t.close(s, { closingFloat: 950 });
    const closed = await POSSession.findById(s._id).lean();
    expect(closed).toMatchObject({ status: "closed", cashVariance: -50, cashDiffAllowed: 100, varianceDecision: "written_off", hasCashDiff: true });
    expect(await accountBookBalance(t.business, "5020")).toBe(50);
  });

  it("beyond it: count again, a reason, a manager — and every count is kept", async () => {
    const t = await setup();
    // a recount claimed without a first count is just a first count
    const s0 = await t.shift();
    await expect(t.close(s0, { closingFloat: 700, recount: true })).rejects.toMatchObject({ data: { code: "CASH_COUNT_OFF" } });
    await expect(t.close(s0, { closingFloat: 700, recount: true })).rejects.toMatchObject({ data: { code: "CASH_DIFF_REASON" } });
    await expect(t.close(s0, { closingFloat: 700, recount: true, varianceReason: "other" })).rejects.toThrow(/Say what happened/);

    await expect(t.close(s0, { closingFloat: 700, recount: true, varianceReason: "missing_cash" })).rejects.toMatchObject({ data: { approvalAction: "cashDiff" } });
    await t.close(s0, { closingFloat: 700, recount: true, varianceReason: "missing_cash", varianceNote: "Drawer left open", approvalTokens: { cashDiff: await t.approve() } });
    const closed = await POSSession.findById(s0._id).lean();
    expect(closed).toMatchObject({ status: "closed", cashVariance: -300, varianceReason: "missing_cash", varianceNote: "Drawer left open", varianceDecision: "pending" });
    expect(String(closed.varianceApprovedBy)).toBe(String(t.manager._id));
    expect(closed.countAttempts.map((c) => c.total)).toEqual([700, 700]);
    expect(await POSApprovalUse.countDocuments({ business: t.business, action: "cashDiff" })).toBe(1);

    // a manager closing their own shift approves it themselves
    const s = (await t.asManager(openSession, { body: { till: String((await InvTill.findOne({ business: t.business }))._id), openingFloat: 0 } })).payload.data;
    {
      await expect(t.asManager(closeSession, { params: { id: String(s._id) }, body: { closingFloat: 500 } })).rejects.toMatchObject({ data: { code: "CASH_COUNT_OFF" } });
      await expect(t.asManager(closeSession, { params: { id: String(s._id) }, body: { closingFloat: 500, recount: true } })).rejects.toMatchObject({ data: { direction: "over" } });
      await expect(t.asManager(closeSession, { params: { id: String(s._id) }, body: { closingFloat: 500, recount: true, varianceReason: "missing_cash" } })).rejects.toThrow(/Choose why/);
      await t.asManager(closeSession, { params: { id: String(s._id) }, body: { closingFloat: 500, recount: true, varianceReason: "unrecorded_movement" } });
      expect(await POSSession.findById(s._id).lean()).toMatchObject({ cashVariance: 500, varianceDecision: "" });
    }

    const list = (await t.asManager(listCashDifferences, { query: { kind: "short" } })).payload;
    expect(list.summary).toMatchObject({ shortTotal: 300, pendingCount: 1, pendingTotal: 300 });
    const [mine] = (await t.asManager(cashDifferencesByCashier, { query: {} })).payload.data.filter((r) => r.userId === String(t.cashierId));
    expect(mine).toMatchObject({ shortCount: 1, shortTotal: 300, beyondCount: 1 });
  });

  it("charge to the cashier, paid back in cash; void and cancel put it back", async () => {
    const t = await setup();
    const s = await closeShort(t);
    expect(await accountBookBalance(t.business, "5020")).toBe(300);
    await expect(t.asManager(chargeShortage, { params: { id: String(s._id) }, body: { amount: 400, note: "x" } })).rejects.toThrow(/no more than/);
    await expect(t.asManager(chargeShortage, { params: { id: String(s._id) }, body: { amount: 300 } })).rejects.toThrow(/Note how/);
    const charge = (await t.asManager(chargeShortage, { params: { id: String(s._id) }, body: { amount: 300, note: "Jane agreed in writing" } })).payload.data;
    expect(charge).toMatchObject({ staffName: "Jane Cashier", recoverBy: "cash", status: "open" });
    expect(await accountBookBalance(t.business, "1285")).toBe(300);
    expect(await accountBookBalance(t.business, "5020")).toBe(0);
    await expect(t.asManager(writeOffShortage, { params: { id: String(s._id) }, body: {} })).rejects.toThrow(/cancel the charge/);

    const cash = await ChartOfAccount.findOne({ business: t.business, code: "1100" }).lean();
    const rep = (await t.asManager(repayShortage, { params: { id: String(charge._id) }, body: { amount: 100, cashbookAccountId: String(cash._id), date: new Date().toISOString() } })).payload.data;
    await expect(t.asManager(repayShortage, { params: { id: String(charge._id) }, body: { amount: 250, cashbookAccountId: String(cash._id), date: new Date().toISOString() } })).rejects.toThrow(/still owed/);
    expect(await accountBookBalance(t.business, "1285")).toBe(200);
    expect((await t.asManager(listShortageCharges, { query: {} })).payload.summary).toMatchObject({ owed: 200, open: 1 });
    await expect(t.asManager(cancelShortageCharge, { params: { id: String(charge._id) }, body: { reason: "x" } })).rejects.toThrow(/void those/);

    await t.asManager(voidShortageRepayment, { params: { id: String(rep._id) }, body: { reason: "Wrong person" } });
    expect(await accountBookBalance(t.business, "1285")).toBe(300);
    await t.asManager(cancelShortageCharge, { params: { id: String(charge._id) }, body: { reason: "Found it was a till fault" } });
    expect(await accountBookBalance(t.business, "1285")).toBe(0);
    expect(await accountBookBalance(t.business, "5020")).toBe(300);
    expect((await POSSession.findById(s._id).lean()).varianceDecision).toBe("written_off");
  });

  it("from salary: on the payroll run as a deduction, cleared on approval, owed again on reversal", async () => {
    const t = await setup();
    const s = await closeShort(t);
    const emp = await HREmployee.create({ company: t.business, surname: "Jane", otherNames: "Cashier", phoneNumber: "0711000000", employmentType: "Permanent", dateJoined: new Date("2025-01-01"), basicSalary: 20000 });
    await expect(t.asManager(chargeShortage, { params: { id: String(s._id) }, body: { amount: 299.5, note: "Agreed", recoverBy: "payroll", employee: String(emp._id) } })).rejects.toThrow(/whole shillings/);
    const charge = (await t.asManager(chargeShortage, { params: { id: String(s._id) }, body: { amount: 300, note: "Agreed", recoverBy: "payroll", employee: String(emp._id), installment: 200 } })).payload.data;

    // the run takes 200 (the amount per pay run); a second draft run at the same time takes the other 100 only
    const p1 = await HRPayrollPeriod.create({ company: t.business, month: 1, year: 2027, label: "January 2027" });
    const slip1 = addShortageDeductions({ company: t.business, payrollPeriod: p1._id, employee: emp._id, netSalary: 18000, totalDeductions: 2000, otherDeductions: [] },
      (await payrollChargesByEmployee(t.business, { periodId: p1._id })).get(String(emp._id)));
    expect(slip1).toMatchObject({ netSalary: 17800, totalDeductions: 2200, otherDeductions: [{ name: `Till shortage ${charge.chargeNumber}`, amount: 200 }] });
    const doc1 = await HRPayslip.create({ ...slip1, status: "Draft" });
    const p2 = await HRPayrollPeriod.create({ company: t.business, month: 2, year: 2027, label: "February 2027" });
    const slip2 = addShortageDeductions({ company: t.business, payrollPeriod: p2._id, employee: emp._id, netSalary: 18000, totalDeductions: 0, otherDeductions: [] },
      (await payrollChargesByEmployee(t.business, { periodId: p2._id })).get(String(emp._id)));
    expect(slip2.tillShortages).toEqual([{ charge: charge._id, chargeNumber: charge.chargeNumber, amount: 100 }]);
    // while it's on a draft run, nobody changes it by hand
    await expect(t.asManager(cancelShortageCharge, { params: { id: String(charge._id) }, body: { reason: "x" } })).rejects.toThrow(/draft payroll/);

    // approved: Dr 2174 / Cr 1285; resync runs it again without doubling
    await HRPayslip.updateOne({ _id: doc1._id }, { $set: { status: "Approved" } });
    const deductions = await ChartOfAccount.findOne({ business: t.business, code: "2174" }).lean();
    const args = { period: p1, companyId: t.business, userId: t.manager._id, deductionsAccount: deductions };
    expect(await postPayrollShortageRecoveries(args)).toMatchObject({ recovered: 200, problems: [] });
    expect(await postPayrollShortageRecoveries(args)).toMatchObject({ recovered: 0 });
    expect(await accountBookBalance(t.business, "1285")).toBe(100);
    expect(await accountBookBalance(t.business, "2174")).toBe(200); // the payroll journal's credit lands here and cancels it
    expect(await POSShortageCharge.findById(charge._id).lean()).toMatchObject({ recovered: 200, status: "open" });

    // reversed: owed again
    await reversePayrollShortageRecoveries({ period: p1, companyId: t.business, userId: t.manager._id });
    expect(await accountBookBalance(t.business, "1285")).toBe(300);
    expect(await accountBookBalance(t.business, "2174")).toBe(0);
    expect(await POSShortageCharge.findById(charge._id).lean()).toMatchObject({ recovered: 0, status: "open" });
    expect(await POSShortageRecovery.countDocuments({ charge: charge._id, status: "confirmed" })).toBe(0);
    expect(mongoose.isValidObjectId(String(charge._id))).toBe(true);
  });
});
