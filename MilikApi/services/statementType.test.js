// Provisional vs final follows what was done to a statement (Dec 2026): a draft is a provisional
// preview whatever the old dropdown said; approving makes it final; processing is always final;
// older statements processed under the dropdown's "provisional" default read as final. Plus the
// pre-approval warnings: each fires on what it should, and nothing fires on a clean property.
import { it, expect } from "vitest";
import { callController } from "../test/callController.js";
import {
  createTestCompany, createTestCompanySettings, createTestChartOfAccounts, createTestUser,
  createTestLandlord, createTestProperty, createTestUnit, createTestTenant,
} from "../test/factories.js";
import { createTestProcessedStatement } from "../test/factories.landlord.js";
import { approve, createDraft, getCloseChecks } from "../controllers/propertyController/statementController.js";
import { closeStatement } from "../controllers/propertyController/processedStatements.js";
import { createTenantInvoice } from "../controllers/propertyController/tenantInvoices.js";
import LandlordStatement from "../models/LandlordStatement.js";
import ProcessedStatement from "../models/ProcessedStatement.js";
import PaymentVoucher from "../models/PaymentVoucher.js";
import MeterReading from "../models/MeterReading.js";
import RentPayment from "../models/RentPayment.js";
import { statementTypeOf, statementTypeTitle } from "./statementType.js";
import { buildStatementPdfCacheKey } from "./statementPdfService.js";

const NOW = new Date();
const day = (monthsAgo, date) => new Date(NOW.getFullYear(), NOW.getMonth() - monthsAgo, date, 10);

const setup = async () => {
  const company = await createTestCompany({ companyMode: "property_manager" });
  await createTestCompanySettings({ company });
  await createTestChartOfAccounts(company._id);
  const user = { ...(await createTestUser({ company })), isSystemAdmin: true };
  const { landlord } = await createTestLandlord({ company });
  const { property } = await createTestProperty({ company, landlord, commissionPercentage: 10, commissionPaymentMode: "percentage", dateAcquired: day(6, 1) });
  const { unit } = await createTestUnit({ property, company, rent: 10000 });
  const { tenant } = await createTestTenant({ unit, property, company, rent: 10000, moveInDate: day(2, 1) });
  const scope = { property: String(property._id), landlord: String(landlord._id) };
  const call = async (fn, body, extra = {}) => {
    const { statusCode, payload } = await callController(fn, { user, body: { business: String(company._id), ...body }, ...extra });
    expect(statusCode, payload?.message).toBeLessThan(300);
    return payload;
  };
  const draft = async (body = {}) => String((await call(createDraft, {
    propertyId: scope.property, landlordId: scope.landlord,
    periodStart: new Date(NOW.getFullYear(), NOW.getMonth() - 1, 1), periodEnd: new Date(NOW.getFullYear(), NOW.getMonth(), 0, 23, 59, 59), ...body,
  })).data.statement._id);
  return { company, user, landlord, property, unit, tenant, scope, call, draft };
};

it("a draft is provisional whatever was picked; approving makes it final; processing is always final", async () => {
  const c = await setup();
  await c.call(createTenantInvoice, { ...c.scope, tenant: String(c.tenant._id), unit: String(c.unit._id), category: "RENT_CHARGE", amount: 10000, invoiceDate: day(1, 1), dueDate: day(1, 5), description: "rent" });

  const id = await c.draft({ statementType: "final" }); // the old dropdown said final
  const draftDoc = await LandlordStatement.findById(id).lean();
  expect(statementTypeOf(draftDoc)).toBe("provisional");
  expect(statementTypeTitle(draftDoc)).toBe("Provisional Statement");

  await c.call(approve, {}, { params: { statementId: id } });
  const approved = await LandlordStatement.findById(id).lean();
  expect(approved.metadata.statementType).toBe("final");
  expect(approved.metadata.workspace.statementType).toBe("final");
  expect(approved.metadata.workspace.rows?.length).toBeGreaterThan(0); // the workspace survived the stamp
  expect(statementTypeTitle(approved)).toBe("Final Statement");

  const processed = (await c.call(closeStatement, { statementId: id, statementType: "provisional" })).statement; // even if asked otherwise
  expect((await ProcessedStatement.findById(processed._id).lean()).statementType).toBe("final");
}, 120000);

it("older statements processed with the old 'provisional' default read as final; a revision says so", async () => {
  const c = await setup();
  const { statement: old } = await createTestProcessedStatement({ property: c.property, landlord: c.landlord, company: c.company, statementType: "provisional" });
  expect(statementTypeOf(old.toObject ? old.toObject() : old)).toBe("final");
  expect(statementTypeTitle({ status: "approved", supersedesStatementId: old._id })).toBe("Final Statement — Revised");
  expect(statementTypeTitle({ status: "revised" })).toBe("Final Statement");
  // PDFs rendered before this change are redrawn: the layout version is part of the cache key
  expect(buildStatementPdfCacheKey({ _id: "x", status: "approved" })).toMatch(/::v\d+$/);
}, 60000);

it("pre-approval warnings: draft landlord voucher, unbilled meter reading, unapplied tenant money", async () => {
  const c = await setup();
  const id = await c.draft();
  const checks = async () => (await callController(getCloseChecks, { user: c.user, params: { statementId: id } })).payload.data;

  const clean = await checks();
  expect(clean.warnings).toEqual([]);
  expect(new Date(clean.cutoffAt).getTime()).toBe(new Date((await LandlordStatement.findById(id).lean()).periodEnd).getTime());

  const business = c.company._id;
  await PaymentVoucher.create({ business, voucherNo: "PV-1", category: "landlord_maintenance", amount: 4000, dueDate: day(1, 10), property: c.property._id, landlord: c.landlord._id, status: "draft", narration: "Plumbing" });
  await PaymentVoucher.create({ business, voucherNo: "PV-2", category: "company_operational", amount: 900, dueDate: day(1, 10), property: c.property._id, status: "draft" }); // not the landlord's
  await PaymentVoucher.create({ business, voucherNo: "PV-3", category: "landlord_other", amount: 700, dueDate: day(1, 10), property: c.property._id, status: "approved" }); // already deducted
  // drafted during the period (vouchers are only deducted if created/approved/paid in it)
  await PaymentVoucher.collection.updateMany({ business }, { $set: { createdAt: day(1, 12) } });
  await MeterReading.create({ business, property: c.property._id, unit: c.unit._id, utilityType: "Water", billingPeriod: "2026-11", readingDate: day(1, 28), previousReading: 10, currentReading: 20, unitsConsumed: 10, rate: 150, amount: 1500, status: "draft" });
  // an open 10,000 rent bill, and 3,000 of the tenant's money held unapplied
  await c.call(createTenantInvoice, { ...c.scope, tenant: String(c.tenant._id), unit: String(c.unit._id), category: "RENT_CHARGE", amount: 10000, invoiceDate: day(1, 3), dueDate: day(1, 5), description: "rent" });
  await RentPayment.create({
    business, tenant: c.tenant._id, unit: c.unit._id, amount: 3000, paymentType: "rent", paymentDate: day(1, 2), referenceNumber: "UNAP1", receiptNumber: "UNAP1",
    paymentMethod: "mobile_money", month: day(1, 2).getMonth() + 1, year: day(1, 2).getFullYear(), isConfirmed: true,
    allocations: [], allocationSummary: { rent: 0, deposit: 0, utility: 0, latePenalty: 0, debitNote: 0, other: 0, unapplied: 3000 },
  });
  const { warnings } = await checks();
  const byKey = Object.fromEntries(warnings.map((w) => [w.key, w]));
  expect(byKey.draft_vouchers).toMatchObject({ amount: 4000, items: [{ ref: "PV-1", amount: 4000, note: "Plumbing" }] });
  expect(byKey.unbilled_readings).toMatchObject({ amount: 1500 });
  expect(byKey.unapplied_money).toMatchObject({ amount: 3000, items: [{ amount: 3000 }] });
  expect(warnings.every((w) => typeof w.link === "string" && w.link.startsWith("/"))).toBe(true);
}, 120000);
