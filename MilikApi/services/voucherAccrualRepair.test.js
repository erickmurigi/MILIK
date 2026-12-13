// Multi-line voucher fix (11 Dec 2026): each accrual leg posts its own group's share, and the repair puts
// back legs the old bug left at the voucher total. Previews change nothing; apply balances the journal and
// leaves payment legs and already-balanced vouchers alone.
import { describe, it, expect } from "vitest";
import { callController } from "../test/callController.js";
import { createTestChartOfAccounts, createTestCompany, createTestCompanySettings, createTestUser } from "../test/factories.js";
import { getAccountByCode } from "../test/factories.financial.js";
import { resolveConfiguredAccountingDefaultAccount } from "./companyAccountingDefaultsService.js";
import { createPaymentVoucher, updatePaymentVoucherStatus } from "../controllers/propertyController/paymentVoucher.js";
import FinancialLedgerEntry from "../models/FinancialLedgerEntry.js";
import ServiceProvider from "../models/ServiceProvider.js";
import { repairUnbalancedVoucherAccruals } from "./voucherAccrualRepair.js";

const id = (x) => String(x?._id ?? x);
const r2 = (n) => Math.round(Number(n || 0) * 100) / 100;

describe("multi-line voucher accrual repair", () => {
  it("posts balanced, and repairs legs the old bug inflated", { timeout: 120000 }, async () => {
    const company = await createTestCompany();
    await createTestCompanySettings({ company });
    await createTestChartOfAccounts(company._id);
    const maker = await createTestUser({ company });
    const checker = await createTestUser({ company });
    const biz = company._id;
    const [bank, office, repairs, wht] = await Promise.all(["1110", "5200", "5101", "2141"].map((c) => getAccountByCode(biz, c)));
    const ap = await resolveConfiguredAccountingDefaultAccount({ businessId: biz, field: "accountsPayableAccount" });
    const sp = await ServiceProvider.create({ business: biz, providerCode: "SP1", name: "Contractor", subjectToWht: true, whtRate: 5 });
    const today = new Date(Date.now() - 60000);

    const call = async (fn, user, body = {}, params = {}) => (await callController(fn, { user, body, params })).payload;
    const make = (lines) => call(createPaymentVoucher, maker, {
      category: "company_operational", dueDate: today, liabilityAccount: id(ap), settlementAccount: id(bank), paymentMethod: "bank_transfer",
      status: "draft", serviceProvider: id(sp._id), whtAccountId: id(wht._id), lines,
    });
    const setStatus = (v, status) => call(updatePaymentVoucherStatus, checker, { status, paidDate: today }, { id: id(v._id) });
    const balance = async (v) => {
      const legs = await FinancialLedgerEntry.find({ business: biz, sourceTransactionId: id(v._id), journalGroupId: v.journalGroupId }).lean();
      const side = (d) => r2(legs.filter((l) => l.direction === d).reduce((s, l) => s + l.amount, 0));
      return { dr: side("debit"), cr: side("credit"), legs };
    };

    const split = await make([
      { description: "Partitions", expenseAccount: id(office._id), amount: 20000, whtRate: 5 },
      { description: "Plumbing", expenseAccount: id(repairs._id), amount: 8000, whtRate: 0 },
    ]);
    await setStatus(split, "approved");
    await setStatus(split, "paid");
    const single = await make([{ description: "Stationery", expenseAccount: id(office._id), amount: 1500 }, { description: "Ink", expenseAccount: id(office._id), amount: 500 }]);
    await setStatus(single, "approved");

    const { PaymentVoucher } = await import("../models/PaymentVoucher.js").then((m) => ({ PaymentVoucher: m.default }));
    const splitV = await PaymentVoucher.findById(split._id).lean();
    const singleV = await PaymentVoucher.findById(single._id).lean();

    // the fix: balanced from the start, each account carries its own lines
    const fresh = await balance(splitV);
    expect(fresh.dr).toBe(fresh.cr);
    const onAcc = (legs, acc) => r2(legs.filter((l) => id(l.accountId) === id(acc._id) && l.direction === "debit").reduce((s, l) => s + l.amount, 0));
    expect([onAcc(fresh.legs, office), onAcc(fresh.legs, repairs)]).toEqual([20000, 8000]);
    const payLegs = fresh.legs.filter((l) => ["liability_settlement", "cashbook_outflow", "wht_payable"].includes(l.metadata?.postingRole));
    expect(payLegs.length).toBeGreaterThan(0);
    const payBefore = payLegs.map((l) => [id(l._id), l.amount]);

    // simulate the old bug: every accrual leg carries the voucher total
    const accrualLegs = fresh.legs.filter((l) => !payLegs.includes(l));
    for (const l of accrualLegs) {
      await FinancialLedgerEntry.collection.updateOne({ _id: l._id }, { $set: { amount: 28000, debit: l.direction === "debit" ? 28000 : 0, credit: l.direction === "credit" ? 28000 : 0 } });
    }
    const broken = await balance(splitV);
    expect(broken.dr).not.toBe(broken.cr);

    // preview: reports, changes nothing
    const preview = await repairUnbalancedVoucherAccruals({ business: biz });
    expect(preview).toHaveLength(1);
    expect(preview[0].voucherNo).toBe(splitV.voucherNo);
    expect(preview[0].action).toMatch(/^would fix/);
    expect((await balance(splitV)).dr).toBe(broken.dr);

    // apply: legs back to their shares, payment legs and the balanced voucher untouched
    const applied = await repairUnbalancedVoucherAccruals({ business: biz, apply: true });
    expect(applied[0].action).toMatch(/^fixed/);
    const repaired = await balance(splitV);
    expect(repaired.dr).toBe(repaired.cr);
    expect([onAcc(repaired.legs, office), onAcc(repaired.legs, repairs)]).toEqual([20000, 8000]);
    for (const [legId, amount] of payBefore) {
      expect(repaired.legs.find((l) => id(l._id) === legId).amount).toBe(amount);
    }
    const singleBal = await balance(singleV);
    expect([singleBal.dr, singleBal.cr]).toEqual([2000, 2000]);

    // running again finds nothing
    expect(await repairUnbalancedVoucherAccruals({ business: biz, apply: true })).toEqual([]);
  });
});
