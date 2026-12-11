// Property Sales design fixes (Dec 2026), each with the books checked:
//  1. agency commission is deferred only while the advocate's trust can still pay it over; stuck
//     deferrals are recognised; owner payouts from trust leave the agency's share behind
//  2. WHT on an agency-commission receipt is a % of the fee before VAT
//  3. a write-off can be back-dated; its VAT part is held as relief to claim, not expensed
//  4. the dashboard's "commissions payable" is accrued less paid (agrees with 2180)
//  5. a cancelled commission's agent owes back what they received; our WHT is reclaimed from KRA
//  6. a failed PMS handover is saved on the deal and can be retried
import { describe, it, expect } from "vitest";
import mongoose from "mongoose";
import { callController } from "../../../test/callController.js";
import { createTestCompany, createTestChartOfAccounts, createTestUser, createTestProperty, allowSelfApproval } from "../../../test/factories.js";
import { getAccountByCode } from "../../../test/factories.financial.js";
import FinancialLedgerEntry from "../../../models/FinancialLedgerEntry.js";
import { getBalanceSheetReport, getTrialBalanceReport } from "../../../controllers/propertyController/financialReports.js";
import SaleOwner from "../models/SaleOwner.js";
import SaleProject from "../models/SaleProject.js";
import SaleBuyer from "../models/SaleBuyer.js";
import SaleListing from "../models/SaleListing.js";
import SaleDeal from "../models/SaleDeal.js";
import SalePayment from "../models/SalePayment.js";
import SaleSettings from "../models/SaleSettings.js";
import SaleCommission from "../models/SaleCommission.js";
import SaleOwnerCommission from "../models/SaleOwnerCommission.js";
import { createDeal, closeDeal, retryPmsHandoff } from "./dealsController.js";
import { confirmDealDeposit, writeOffOwnerCommission } from "./depositOnlyController.js";
import { getSalesOverview } from "./reportsController.js";
import { whtOnReceipt } from "../services/depositOnlyService.js";
import {
  clawbackSplitOf, postPropertySaleCommissionClawbackOnCancellation, postPropertySaleOwnerCommissionTierRelease,
  reversePropertySaleOwnerCommissionTierRelease,
} from "../services/propertySaleAccountingService.js";
import { agencyCommissionReservedByDeal, recognizeStuckAgencyCommissions } from "../services/agencyCommissionOutstanding.js";

let seq = 0;
const day = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return d; };

const makeCompany = async () => {
  const company = await createTestCompany({ modules: { propertySale: true, accounts: true } });
  await createTestChartOfAccounts(company._id);
  await allowSelfApproval(company);
  const user = await createTestUser({ company });
  const business = company._id;
  const call = (fn, opts = {}) => callController(fn, { user, ...opts });
  const gl = async (code) => {
    const rows = await FinancialLedgerEntry.find({ business, status: { $in: ["approved", "reversed"] } }).populate("accountId", "code").lean();
    return Math.round(rows.filter((r) => r.accountId?.code === code).reduce((s, r) => s + Number(r.debit || 0) - Number(r.credit || 0), 0) * 100) / 100;
  };
  const balanced = async (label) => {
    const [trial, sheet] = await Promise.all([
      call(getTrialBalanceReport, { query: {} }).then((r) => r.payload), call(getBalanceSheetReport, { query: {} }).then((r) => r.payload),
    ]);
    expect(trial.totals.balanced, `${label}: trial balance`).toBe(true);
    expect(sheet.summary.difference, `${label}: balance sheet`).toBe(0);
  };
  return { company, business, user, call, gl, balanced };
};

const deal = async (business, extra = {}) => {
  const n = ++seq;
  const owner = await SaleOwner.create({ business, ownerNumber: `OWN-${n}`, fullName: `Owner ${n}` });
  const project = await SaleProject.create({ business, projectNumber: `PRJ-${n}`, name: `Project ${n}`, owner: owner._id });
  const listing = await SaleListing.create({ business, listingNumber: `L-${n}`, title: `Unit ${n}`, askingPrice: 1_000_000, project: project._id, unitNumber: `U${n}` });
  const buyer = await SaleBuyer.create({ business, buyerNumber: `B-${n}`, fullName: `Buyer ${n}`, phone: "0700000000" });
  const d = await SaleDeal.create({ business, dealNumber: `DL-${n}`, listing: listing._id, buyer: buyer._id, agreedPrice: 1_000_000, status: "active", ...extra });
  return Object.assign(d, { ownerId: owner._id });
};

describe("Property Sales design fixes (Dec 2026)", { timeout: 240000 }, () => {
  it("1. deferral needs trust money that can still pay it; stuck deferrals are recognised; owner payouts leave the agency's share", async () => {
    const c = await makeCompany();
    const d = await deal(c.business);
    const oc = await SaleOwnerCommission.create({
      business: c.business, deal: d._id, owner: d.ownerId, commissionNumber: `OC-${seq}`, commissionAmount: 50_000, commissionRate: 5, saleAmount: 1_000_000,
      releaseSchedule: [{ thresholdPct: 30, releasePct: 100 }], tierReleases: [{ thresholdPct: 30, releasePct: 100, amount: 50_000, accruedAt: day(5) }],
    });
    // 300,000 held in trust → the tier is deferred (Cr 2186)
    const trustPay = await SalePayment.create({ business: c.business, paymentNumber: `P-${seq}`, deal: d._id, amount: 300_000, status: "paid", collectionMethod: "advocate_trust" });
    await postPropertySaleOwnerCommissionTierRelease({ businessId: c.business, ownerCommission: oc, tierRelease: oc.tierReleases[0], userId: c.user._id });
    await oc.save();
    expect(oc.tierReleases[0].deferred).toBe(true);
    expect(await c.gl("2186")).toBe(-50_000);
    // the owner can only be paid what's left after the agency's 50,000
    expect((await agencyCommissionReservedByDeal(c.business, [d._id])).get(String(d._id))).toBe(50_000);

    // the trust money goes (refunded) — the advocate can no longer pay it over: it is stuck
    await SalePayment.updateOne({ _id: trustPay._id }, { status: "cancelled" });
    const preview = await recognizeStuckAgencyCommissions({ business: c.business });
    expect(preview).toMatchObject([{ deferredOutstanding: 50_000, heldInTrust: 0, recognised: 50_000, leftStuck: 0 }]);
    expect(await c.gl("2186")).toBe(-50_000); // preview wrote nothing
    await recognizeStuckAgencyCommissions({ business: c.business, apply: true, userId: c.user._id });
    expect(await c.gl("2186")).toBe(0);
    expect(await c.gl("4430")).toBe(-50_000);
    expect((await SaleOwnerCommission.findById(oc._id).lean()).tierReleases[0]).toMatchObject({ deferred: false });
    expect(await recognizeStuckAgencyCommissions({ business: c.business })).toEqual([]); // nothing left
    await c.balanced("recognised");

    // cancelling undoes the recognition too
    await reversePropertySaleOwnerCommissionTierRelease({ businessId: c.business, ownerCommission: oc, tierRelease: oc.tierReleases[0], userId: c.user._id });
    expect([await c.gl("2186"), await c.gl("4430"), await c.gl("2185")]).toEqual([0, 0, 0]);
    await c.balanced("reversed");

    // going forward, no trust money to pay it over → recognised straight away
    const d2 = await deal(c.business);
    const oc2 = await SaleOwnerCommission.create({
      business: c.business, deal: d2._id, owner: d2.ownerId, commissionNumber: `OC-${seq}`, commissionAmount: 20_000, commissionRate: 2, saleAmount: 1_000_000,
      releaseSchedule: [{ thresholdPct: 30, releasePct: 100 }], tierReleases: [{ thresholdPct: 30, releasePct: 100, amount: 20_000, accruedAt: day(1) }],
    });
    await SalePayment.create({ business: c.business, paymentNumber: `P2-${seq}`, deal: d2._id, amount: 5_000, status: "paid", collectionMethod: "advocate_trust" });
    await postPropertySaleOwnerCommissionTierRelease({ businessId: c.business, ownerCommission: oc2, tierRelease: oc2.tierReleases[0], userId: c.user._id });
    expect(oc2.tierReleases[0].deferred).toBe(false); // only 5,000 in trust: it can't pay 20,000 over
    await c.balanced("recognised at release");
  });

  it("2. WHT is a % of the fee before VAT", () => {
    // fee 40,000 + 16% VAT = 46,400 owed; 10% WHT on 40,000 = 4,000 → 42,400 reaches the bank
    expect(whtOnReceipt(42_400, 10, 16)).toBe(4_000);
    // no VAT: the same as before (received is 90% of the gross)
    expect(whtOnReceipt(36_000, 10, 0)).toBe(4_000);
    expect(whtOnReceipt(36_000, 0, 16)).toBe(0);
  });

  it("3. a write-off can be back-dated, and its VAT is held as relief to claim", async () => {
    const c = await makeCompany();
    const programme = await SaleOwner.create({ business: c.business, ownerNumber: `OWN-${++seq}`, fullName: "Programme", commissionTerms: { vatApplies: true, vatRate: 16, expectedPayment: "none" } });
    const project = await SaleProject.create({ business: c.business, projectNumber: `PRJ-${seq}`, name: "AHP", owner: programme._id, collectionMode: "deposit_only", defaultDepositPct: 5, agencyCommissionRate: 2, agencyCommissionType: "percentage" });
    const listing = await SaleListing.create({ business: c.business, listingNumber: `L-${seq}`, title: "Unit", askingPrice: 2_000_000, project: project._id, unitNumber: `W${seq}` });
    const buyer = await SaleBuyer.create({ business: c.business, buyerNumber: `B-${seq}`, fullName: "Buyer" });
    const d = (await c.call(createDeal, { body: { listing: String(listing._id), buyer: String(buyer._id), agreedPrice: 2_000_000 } })).payload;
    const earned = day(20).toISOString().slice(0, 10);
    await c.call(confirmDealDeposit, { params: { id: String(d._id) }, body: { amount: 100_000, date: earned } });
    const oc = await SaleOwnerCommission.findOne({ business: c.business, deal: d._id }).lean();
    expect(oc).toMatchObject({ commissionAmount: 40_000, vatAmount: 6_400, receivableAmount: 46_400 });

    await expect(c.call(writeOffOwnerCommission, { params: { id: String(oc._id) }, body: { reason: "x", date: day(-3).toISOString() } })).rejects.toThrow(/future/);
    const decided = day(2).toISOString().slice(0, 10);
    const res = await c.call(writeOffOwnerCommission, { params: { id: String(oc._id) }, body: { reason: "Won't pay", date: decided } });
    expect(res.statusCode).toBe(200);
    expect([await c.gl("5330"), await c.gl("1317"), await c.gl("1315")]).toEqual([40_000, 6_400, 0]);
    const entry = await FinancialLedgerEntry.findOne({ business: c.business, sourceTransactionType: "property_sale_commission_write_off" }).lean();
    expect(new Date(entry.transactionDate).toISOString().slice(0, 10)).toBe(decided);
    expect(new Date((await SaleOwnerCommission.findById(oc._id).lean()).writeOff.at).toISOString().slice(0, 10)).toBe(decided);
    await c.balanced("written off");
  });

  it("4. dashboard commissions payable = accrued less paid out", async () => {
    const c = await makeCompany();
    const d = await deal(c.business);
    const base = { business: c.business, deal: d._id, commissionRate: 3, commissionType: "percentage" };
    await SaleCommission.collection.insertMany([
      // staged: 30,000 released, 10,000 paid → owes 20,000
      { ...base, commissionNumber: "C1", commissionAmount: 90_000, status: "approved", paidOutAmount: 10_000, releaseSchedule: [{ thresholdPct: 30, releasePct: 33 }], tierReleases: [{ amount: 30_000 }] },
      // plain, still pending: nothing accrued yet
      { ...base, commissionNumber: "C2", commissionAmount: 50_000, status: "pending", paidOutAmount: 0, releaseSchedule: [], tierReleases: [] },
      // marked paid before payouts were tracked: owes nothing
      { ...base, commissionNumber: "C3", commissionAmount: 70_000, status: "paid", releaseSchedule: [], tierReleases: [] },
      // cancelled: ignored
      { ...base, commissionNumber: "C4", commissionAmount: 9_000, status: "cancelled", paidOutAmount: 0, releaseSchedule: [], tierReleases: [] },
    ]);
    const overview = (await c.call(getSalesOverview, { query: {} })).payload;
    expect(overview.commissions).toMatchObject({ payable: 20_000, paid: 80_000 });
  });

  it("5. the agent owes back what they received; WHT we withheld is reclaimed from KRA", async () => {
    const c = await makeCompany();
    const commission = {
      _id: new mongoose.Types.ObjectId(), commissionNumber: "C-CLAW", paidOutAmount: 5_000,
      payouts: [{ amount: 5_000, whtAmount: 250, netAmount: 4_750, source: "company_cashbook", whtHandledBy: "agent" }],
    };
    expect(clawbackSplitOf(commission)).toEqual({ total: 5_000, wht: 250, fromAgent: 4_750 });
    // WHT an advocate remitted under their own registration never touched our books
    expect(clawbackSplitOf({ ...commission, payouts: [{ ...commission.payouts[0], source: "advocate_trust", whtHandledBy: "advocate" }] }).fromAgent).toBe(5_000);

    await postPropertySaleCommissionClawbackOnCancellation({ businessId: c.business, commission, amount: 5_000, userId: c.user._id });
    const lines = await FinancialLedgerEntry.find({ business: c.business, sourceTransactionType: "property_sale_commission_cancel_clawback" }).populate("accountId", "code").lean();
    const by = Object.fromEntries(lines.map((l) => [l.accountId.code, (l.debit || 0) - (l.credit || 0)]));
    expect(by["1312"]).toBe(4_750);
    expect(by["2180"]).toBe(-5_000);
    expect(Object.values(by).reduce((s, v) => s + v, 0)).toBe(0); // the remaining 250 debits WHT payable
  });

  it("6. a failed PMS handover is saved on the deal and can be retried once fixed", async () => {
    const company = await createTestCompany({ modules: { propertySale: true } });
    const user = await createTestUser({ company });
    const business = company._id;
    await SaleSettings.create({ business, pmsHandoffEnabled: true });
    const { property } = await createTestProperty({ company });
    const project = await SaleProject.create({ business, projectNumber: `PRJ-${++seq}`, name: "Linked", pmsProperty: property._id });
    const listing = await SaleListing.create({ business, listingNumber: `L-${seq}`, title: "Unit", askingPrice: 1_000_000, project: project._id, unitNumber: `H${seq}`, propertyType: "Apartment", status: "under_contract" });
    const buyer = await SaleBuyer.create({ business, buyerNumber: `B-${seq}`, fullName: "Buyer", phone: "not-a-phone" });
    const d = await SaleDeal.create({ business, dealNumber: `DL-${seq}`, listing: listing._id, buyer: buyer._id, agreedPrice: 1_000_000, status: "active" });
    await SalePayment.create({ business, paymentNumber: `P-${seq}`, deal: d._id, amount: 1_000_000, status: "paid" });

    const closed = await callController(closeDeal, { user, params: { id: String(d._id) }, body: {} });
    expect(closed.statusCode).toBe(200);
    expect(closed.payload.pmsHandoff).toMatchObject({ status: "failed" });
    expect(closed.payload.pmsHandoff.message).toMatch(/buyer couldn't be added to PMS/);
    expect((await SaleDeal.findById(d._id).lean()).pmsHandoff.status).toBe("failed");

    await SaleBuyer.updateOne({ _id: buyer._id }, { phone: "0712345678" });
    const retried = await callController(retryPmsHandoff, { user, params: { id: String(d._id) } });
    expect(retried.statusCode).toBe(200);
    expect(retried.payload.pmsHandoff.status).toBe("linked");
    expect((await SaleDeal.findById(d._id).lean()).pmsHandoff.status).toBe("linked");
    expect((await SaleListing.findById(listing._id).lean()).pmsTenant).toBeTruthy();
    // nothing more to do: a second retry says so instead of duplicating
    await expect(callController(retryPmsHandoff, { user, params: { id: String(d._id) } })).rejects.toThrow(/Nothing to hand over/);
  });
});
