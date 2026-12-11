// "Approve & close" (Dec 2026): the confirmation regenerates the statement exactly as closing will.
// Nothing recorded since the draft → no changes reported (no false alarms). A receipt recorded after
// the draft → the change is shown, and closing with the stale figures posts nothing (409) until the
// new ones are confirmed. Users who can't close, and statements already closed, are told why.
import { it, expect } from "vitest";
import { callController } from "../test/callController.js";
import {
  createTestCompany, createTestCompanySettings, createTestChartOfAccounts, createTestUser,
  createTestLandlord, createTestProperty, createTestUnit, createTestTenant,
} from "../test/factories.js";
import { approve, createDraft, getCloseChecks } from "../controllers/propertyController/statementController.js";
import { closeStatement } from "../controllers/propertyController/processedStatements.js";
import { createTenantInvoice } from "../controllers/propertyController/tenantInvoices.js";
import { createPayment } from "../controllers/propertyController/rentPayment.js";
import ProcessedStatement from "../models/ProcessedStatement.js";
import FinancialLedgerEntry from "../models/FinancialLedgerEntry.js";

const NOW = new Date();
const day = (monthsAgo, date) => new Date(NOW.getFullYear(), NOW.getMonth() - monthsAgo, date, 10);
const periodStart = new Date(NOW.getFullYear(), NOW.getMonth() - 1, 1).toISOString();
const periodEnd = new Date(NOW.getFullYear(), NOW.getMonth(), 0, 23, 59, 59).toISOString();

const setup = async () => {
  const company = await createTestCompany({ companyMode: "property_manager" });
  await createTestCompanySettings({ company });
  await createTestChartOfAccounts(company._id);
  const base = await createTestUser({ company });
  const user = { ...base, isSystemAdmin: true };
  const { landlord } = await createTestLandlord({ company });
  const { property } = await createTestProperty({ company, landlord, commissionPercentage: 10, commissionPaymentMode: "percentage", dateAcquired: day(6, 1) });
  const { unit } = await createTestUnit({ property, company, rent: 10000 });
  const { tenant } = await createTestTenant({ unit, property, company, rent: 10000, moveInDate: day(2, 1) });
  const scope = { property: String(property._id), landlord: String(landlord._id) };
  const who = { tenant: String(tenant._id), unit: String(unit._id) };
  let reference = 0;
  const raw = (fn, body, extra = {}, as = user) => callController(fn, { user: as, body: { business: String(company._id), ...body }, ...extra });
  const call = async (fn, body, extra = {}) => {
    const { statusCode, payload } = await raw(fn, body, extra);
    expect(statusCode, payload?.message).toBeLessThan(300);
    return payload;
  };
  const receive = (amount, date) => call(createPayment, {
    ...who, amount, paymentDate: date, bookingDate: date, bankingDate: date, recordDate: date, month: date.getMonth() + 1, year: date.getFullYear(),
    paymentMethod: "mobile_money", cashbook: "Cash on Hand", referenceNumber: `R${(reference += 1)}`, isConfirmed: true,
  });
  await call(createTenantInvoice, { ...scope, ...who, category: "RENT_CHARGE", amount: 10000, invoiceDate: day(1, 1), dueDate: day(1, 5), description: "rent" });
  await receive(6000, day(1, 6));
  const draft = async () => String((await call(createDraft, { propertyId: scope.property, landlordId: scope.landlord, periodStart, periodEnd })).data.statement._id);
  const readiness = async (statementId, as = user) =>
    (await callController(getCloseChecks, { user: as, params: { statementId }, query: { periodStart, periodEnd } })).payload.data.readiness;
  return { company, user, base, call, raw, receive, draft, readiness };
};

it("nothing changed since the draft: no changes reported, and closing with the reviewed figures posts", async () => {
  const c = await setup();
  const id = await c.draft();
  const ready = await c.readiness(id);
  expect(ready.canClose).toBe(true);
  expect(ready.blockers).toEqual([]);
  expect(ready.figures.changes).toEqual([]);
  expect(ready.figures.now).toEqual(ready.figures.draft);
  expect(ready.figures.now.collected).toBe(6000);

  await c.call(approve, {}, { params: { statementId: id } });
  const closed = await c.call(closeStatement, { statementId: id, periodStart, periodEnd, expectedFigures: ready.figures.now });
  expect(closed.statement.sourceStatement ? String(closed.statement.sourceStatement._id || closed.statement.sourceStatement) : null).toBe(id);

  const after = await c.readiness(id);
  expect(after.canClose).toBe(false);
  expect(after.blockers.join(" ")).toMatch(/already been closed/);
}, 120000);

it("a receipt recorded after the draft: shown as a change, and stale figures post nothing until confirmed", async () => {
  const c = await setup();
  const id = await c.draft();
  const reviewed = (await c.readiness(id)).figures.now;
  await c.receive(4000, day(1, 20)); // recorded after the draft was generated, inside the period

  const ready = await c.readiness(id);
  expect(ready.figures.changes.find((x) => x.key === "collected")).toMatchObject({ before: 6000, after: 10000 });

  await c.call(approve, {}, { params: { statementId: id } });
  const stale = await c.raw(closeStatement, { statementId: id, periodStart, periodEnd, expectedFigures: reviewed });
  expect(stale.statusCode).toBe(409);
  expect(stale.payload).toMatchObject({ code: "FIGURES_CHANGED", figures: { collected: 10000 } });
  expect(await ProcessedStatement.countDocuments({ sourceStatement: id })).toBe(0);
  expect(await FinancialLedgerEntry.countDocuments({ business: c.company._id, sourceTransactionType: "processed_statement" })).toBe(0);

  const closed = await c.call(closeStatement, { statementId: id, periodStart, periodEnd, expectedFigures: stale.payload.figures });
  expect(closed.statement).toBeTruthy();
  expect(await ProcessedStatement.countDocuments({ sourceStatement: id, status: { $ne: "reversed" } })).toBe(1);
}, 120000);

it("without admin access it can only be approved, and the figures aren't regenerated", async () => {
  const c = await setup();
  const id = await c.draft();
  const ready = await c.readiness(id, { ...c.base, isSystemAdmin: false, superAdminAccess: false, adminAccess: false });
  expect(ready.canClose).toBe(false);
  expect(ready.blockers.join(" ")).toMatch(/admin access/);
  expect(ready.figures).toBeUndefined();
}, 120000);
