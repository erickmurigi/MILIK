import dashboardRouter from "./dashboard.js";
import { getTenantInvoicesList, recomputeTenantFinancialState } from "./tenantInvoices.js";
import { getPayments } from "./rentPayment.js";
import { callController } from "../../test/callController.js";
import { routeHandler } from "../../test/routeHandler.js";
import { createTestTenant, createTestUnit, createTestUser } from "../../test/factories.js";
import { createTestTenantInvoice } from "../../test/factories.payments.js";
import RentPayment from "../../models/RentPayment.js";
import TenantInvoiceNote from "../../models/TenantInvoiceNote.js";
import Maintenance from "../../models/Maintenance.js";
import Zone from "../../models/Zone.js";

const summary = routeHandler(dashboardRouter, "get", "/summary");
const load = (user, query = {}) => callController(summary, { user, query: { refresh: "1", ...query } }).then((r) => r.payload);

const YEAR = new Date().getFullYear() - 1; // a finished year, so every month is in the past
const on = (month, day = 10, year = YEAR) => new Date(Date.UTC(year, month, day, 9));

const setup = async () => {
  const ctx = await createTestTenant({});
  const user = await createTestUser({ company: ctx.company });
  const invoice = (o) => createTestTenantInvoice({ ...ctx, createdBy: user, ...o }).then((r) => r.invoice || r);
  let n = 0;
  const receipt = (o) => RentPayment.create({
    business: ctx.company._id, tenant: ctx.tenant._id, unit: ctx.unit._id, amount: 1000, paymentType: "rent",
    paymentDate: on(5), referenceNumber: `R${++n}`, receiptNumber: `RCT${n}`, isConfirmed: true, postingStatus: "posted",
    paymentMethod: "cash", month: 6, year: YEAR, ...o,
  });
  return { ...ctx, user, invoice, receipt };
};

describe("PMS dashboard summary", { timeout: 90000 }, () => {
  it("measures collection against the month's own bills and keeps deposits and arrears apart", async () => {
    const { user, invoice, receipt } = await setup();
    const may = await invoice({ amount: 10000, invoiceDate: on(4), outstanding: 6000, status: "partially_paid" });
    const june = await invoice({ amount: 10000, invoiceDate: on(5), outstanding: 2500, status: "partially_paid" });
    const deposit = await invoice({ amount: 5000, invoiceDate: on(5), category: "DEPOSIT_CHARGE", outstanding: 0, status: "paid" });
    await invoice({ amount: 90000, invoiceDate: on(5), metadata: { isTakeOnBalance: true }, outstanding: 90000 });
    await receipt({
      amount: 16500,
      allocations: [
        { invoice: may._id, category: "RENT_CHARGE", priorityGroup: "rent", appliedAmount: 4000, invoiceDate: may.invoiceDate },
        { invoice: june._id, category: "RENT_CHARGE", priorityGroup: "rent", appliedAmount: 7500, invoiceDate: june.invoiceDate },
        { invoice: deposit._id, category: "DEPOSIT_CHARGE", priorityGroup: "deposit", appliedAmount: 5000, invoiceDate: deposit.invoiceDate },
      ],
    });
    await receipt({ amount: 3000, paymentType: "deposit" });
    await receipt({ amount: 700, paymentMethod: "deposit_applied" });
    await receipt({ amount: 800, metadata: { isTakeOnBalance: true } });
    await receipt({ amount: 900, postingStatus: "failed" });

    const d = await load(user, { year: YEAR });
    expect(d.billedByMonth[5]).toBe(10000);
    expect(d.paidByMonth[5]).toBe(7500);
    expect(d.collectedByMonth[5]).toBe(11500);
    expect(d.arrearsRecoveredByMonth[5]).toBe(4000);
    expect(d.depositsByMonth[5]).toBe(8000);
    expect(d.paidByMonth[4]).toBe(4000);
    expect(d.outstandingArrears).toBe(98500);
    expect(d.properties[0].billedByMonth[5]).toBe(10000);
  });

  it("applies credit notes, counts debit notes and reads old invoices' balances from receipts", async () => {
    const { user, invoice, receipt, company, property, landlord, tenant, unit } = await setup();
    const credited = await invoice({ amount: 10000, invoiceDate: on(2), outstanding: 8000 });
    const old = await invoice({ amount: 6000, invoiceDate: on(2), status: "partially_paid" });
    await receipt({ amount: 1500, allocations: [{ invoice: old._id, category: "RENT_CHARGE", appliedAmount: 1500, invoiceDate: old.invoiceDate }] });
    const note = (o) => TenantInvoiceNote.create({
      business: company._id, property: property._id, landlord: landlord._id, tenant: tenant._id, unit: unit._id,
      category: "RENT_CHARGE", noteDate: on(7), createdBy: user._id, chartAccount: credited.chartAccount, ...o,
    });
    await note({ noteNumber: "CN1", noteType: "CREDIT_NOTE", amount: 2000, sourceInvoice: credited._id });
    await note({ noteNumber: "DN1", noteType: "DEBIT_NOTE", amount: 500, outstanding: 500 });

    const d = await load(user, { year: YEAR });
    expect(d.billedByMonth[2]).toBe(14000);
    expect(d.paidByMonth[2]).toBe(1500);
    expect(d.billedByMonth[7]).toBe(500);
    expect(d.outstandingArrears).toBe(8000 + 4500 + 500);
  });

  it("agrees with the tenant balance engine, whether or not balances are stored yet", async () => {
    const { user, invoice, receipt, company, property, landlord, tenant, unit } = await setup();
    const bills = [];
    for (let m = 0; m < 6; m += 1) {
      bills.push(await invoice({ amount: 10000 + m, invoiceDate: on(m) }));
      bills.push(await invoice({ amount: 1300 + m, invoiceDate: on(m), category: "UTILITY_CHARGE" }));
    }
    const pay = (bill, appliedAmount, month) => receipt({
      amount: appliedAmount, paymentDate: on(month),
      allocations: [{ invoice: bill._id, category: bill.category, priorityGroup: "rent", appliedAmount, invoiceDate: bill.invoiceDate }],
    });
    await pay(bills[0], 10000, 0); // full
    await pay(bills[2], 4000, 1); // partial
    await pay(bills[4], 2500, 4); // late and partial
    const note = (o) => TenantInvoiceNote.create({
      business: company._id, property: property._id, landlord: landlord._id, tenant: tenant._id, unit: unit._id,
      category: "RENT_CHARGE", createdBy: user._id, chartAccount: bills[0].chartAccount, ...o,
    });
    await note({ noteNumber: "CN9", noteType: "CREDIT_NOTE", amount: 1200, sourceInvoice: bills[6]._id, noteDate: on(5) });
    const line = { category: "RENT_CHARGE", chartAccount: bills[0].chartAccount };
    const debit = await note({ noteNumber: "DN9", noteType: "DEBIT_NOTE", amount: 900, noteDate: on(5), lines: [{ ...line, amount: 600 }, { ...line, amount: 300 }] });
    await pay({ _id: debit.lines[0]._id, category: "RENT_CHARGE", invoiceDate: on(5) }, 250, 5);

    const before = await load(user, { year: YEAR }); // nothing stored yet: worked out from the receipts
    const { invoiceSnapshots } = await recomputeTenantFinancialState({ businessId: company._id, tenantId: tenant._id });
    const after = await load(user, { year: YEAR });

    const billed = Array(12).fill(0);
    const paid = Array(12).fill(0);
    let owed = 0;
    invoiceSnapshots.forEach((s) => {
      const m = new Date(s.invoiceDate).getUTCMonth();
      billed[m] += s.amount;
      paid[m] += s.amount - s.outstanding;
      owed += s.outstanding;
    });
    expect(after.billedByMonth).toEqual(billed);
    expect(after.paidByMonth).toEqual(paid);
    expect(after.outstandingArrears).toBe(owed);
    expect(before.billedByMonth).toEqual(billed);
    expect(before.paidByMonth).toEqual(paid);
    expect(before.outstandingArrears).toBe(owed);
  });

  it("keeps an advance bill for next year out of this year", async () => {
    const { user, invoice } = await setup();
    await invoice({ amount: 4000, invoiceDate: on(0, 10, YEAR + 1) });
    expect((await load(user, { year: YEAR })).billedByMonth[0]).toBe(0);
    expect((await load(user, { year: YEAR + 1 })).billedByMonth[0]).toBe(4000);
  });

  it("counts units the way the availability page does", async () => {
    const { user, company, property, unit } = await setup();
    const add = (status) => createTestUnit({ company, property, status, isVacant: !["occupied", "owner_occupied"].includes(status) }).then((r) => r.unit);
    await add("vacant"); await add("reserved"); await add("archived"); await add("owner_occupied");
    const broken = await add("vacant");
    const repair = (u) => Maintenance.create({ business: company._id, unit: u._id, title: "Leak", description: "x" });
    await repair(broken);
    await repair(unit); // the tenant's own unit stays occupied while it is being repaired

    const d = await load(user);
    expect(d).toMatchObject({ totalUnits: 5, occupiedUnits: 1, vacantUnits: 1, occupancyRate: 25, pendingMaintenance: 2 });
  });

  it("the overdue and unposted counts equal the lists they open", async () => {
    const { user, company, invoice, receipt } = await setup();
    const days = (n) => new Date(Date.now() + n * 86400000);
    const today = new Date(`${new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 10)}T00:00:00Z`);
    await invoice({ invoiceDate: days(-40), dueDate: days(-3) });
    await invoice({ invoiceDate: days(-40), dueDate: today });
    await invoice({ invoiceDate: days(-40), dueDate: days(-3), status: "paid" });
    await receipt({});
    await receipt({ isConfirmed: false, postingStatus: "unposted" });
    await receipt({ postingStatus: "failed" });
    await receipt({ isConfirmed: false, postingStatus: "unposted", isReversed: true });

    const d = await load(user);
    const business = String(company._id);
    const overdue = await callController(getTenantInvoicesList, { user, query: { business, status: "Overdue", page: "1" } });
    const unposted = await callController(getPayments, { user, query: { business, status: "unposted", page: "1" } });
    expect(d.overdueInvoiceCount).toBe(1);
    expect(overdue.payload.pagination.totalItems).toBe(1);
    expect(d.unpostedReceiptCount).toBe(2);
    expect(unposted.payload.pagination.totalItems).toBe(2);
  });

  it("limits a Field Officer to their zone and hides money from users without finance access", async () => {
    const { user, company, invoice, property } = await setup();
    await invoice({ amount: 4000, invoiceDate: on(3) });
    const other = await createTestUnit({ company });
    const officer = { ...(await createTestUser({ company, profile: "Field Officer" })), profile: "Field Officer" };
    other.property.zoneRegion = "West";
    await other.property.save();
    await Zone.create({ company: company._id, name: "West", code: "W", fieldOfficers: [officer._id], isActive: true });

    const scoped = await load(officer, { year: YEAR });
    expect(scoped.properties.map((p) => p.id)).toEqual([String(other.property._id)]);
    expect(scoped.billedByMonth[3]).toBe(0);
    expect((await load(user, { year: YEAR })).billedByMonth[3]).toBe(4000);

    const limited = {
      ...user, adminAccess: false,
      companyAssignments: [{ company: String(company._id), permissions: { financialReports: { view: false }, receipts: { view: false } } }],
      permissions: { financialReports: { view: false }, receipts: { view: false } },
    };
    const d = await load(limited, { year: YEAR });
    expect(d.totalProperties).toBe(2);
    expect(d).not.toHaveProperty("outstandingArrears");
    expect(d).not.toHaveProperty("unpostedReceiptCount");
    expect(d.properties.find((p) => p.id === String(property._id))).not.toHaveProperty("billedByMonth");
  });
});
