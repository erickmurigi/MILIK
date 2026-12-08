import { describe, it, expect, vi, beforeEach } from "vitest";
import mongoose from "mongoose";
import { callController } from "../test/callController.js";
import { routeHandler } from "../test/routeHandler.js";
import {
  createTestCompany,
  createTestLandlord,
  createTestProperty,
  createTestUnit,
  createTestTenant,
  createTestUser,
} from "../test/factories.js";
import User from "../models/User.js";
import TenantInvoice from "../models/TenantInvoice.js";
import RentPayment from "../models/RentPayment.js";
import {
  getPropertyScope,
  getAssignedPropertyIds,
  clearPropertyScopeCache,
  enforceBodyScope,
  filterRecordIdsInScope,
} from "./propertyScope.js";
import { getProperties } from "../controllers/propertyController/property.js";
import { getUnits } from "../controllers/propertyController/units.js";
import { getTenants } from "../controllers/propertyController/tenants.js";
import { getTenantInvoicesList } from "../controllers/propertyController/tenantInvoices.js";
import { getPayments, getPaymentSummary } from "../controllers/propertyController/rentPayment.js";
import { getLandlords } from "../controllers/propertyController/landlord.js";
import unitsRouter from "../routes/propertyRoutes/units.js";
import tenantsRouter from "../routes/propertyRoutes/tenants.js";
import propertiesRouter from "../routes/propertyRoutes/properties.js";

vi.mock("../utils/onboardingMailer.js", () => ({ sendUserOnboardingEmail: vi.fn(async () => ({ sent: false })) }));
const { default: usersRouter } = await import("../routes/user.js");
const createUser = routeHandler(usersRouter, "post", "/");
const updateUser = routeHandler(usersRouter, "put", "/:id");

const { ObjectId } = mongoose.Types;

// Runs the router.param callback a router registered for `name` (Express 4 keeps them on router.params).
const runParam = (router, name, req, id) => new Promise((resolve) => {
  const [fn] = router.params[name];
  fn(req, {}, (err) => resolve(err || null), id);
});
const runMiddleware = (fn, req) => new Promise((resolve) => {
  fn(req, {}, (err) => resolve(err || null));
});

const insertInvoice = (company, { property, unit, tenant, landlord }, extra = {}) => TenantInvoice.collection.insertOne({
  business: company._id, property: property._id, unit: unit._id, tenant: tenant._id, landlord: landlord._id,
  invoiceNumber: `INV-${new ObjectId()}`, category: "RENT_CHARGE", amount: 1000, status: "pending",
  invoiceDate: new Date(), bookingDate: new Date(), createdAt: new Date(), ...extra,
});
const insertReceipt = (company, { unit, tenant }, extra = {}) => RentPayment.collection.insertOne({
  business: company._id, unit: unit._id, tenant: tenant._id, amount: 500, paymentDate: new Date(),
  ledgerType: "receipts", isConfirmed: true, isCancelled: false, isReversed: false, reversalOf: null,
  paymentType: "rent", receiptNumber: `RCT-${new ObjectId()}`, allocationSummary: { rent: 500 },
  month: new Date().getMonth() + 1, year: new Date().getFullYear(), createdAt: new Date(), ...extra,
});

// Two properties (Kasarani in scope, Ngong out of scope), each with a landlord, unit, tenant, invoice, receipt.
const setup = async () => {
  const company = await createTestCompany();
  const build = async () => {
    const { landlord } = await createTestLandlord({ company });
    const { property } = await createTestProperty({ company, landlord });
    const { unit } = await createTestUnit({ property, company });
    const { tenant } = await createTestTenant({ unit, property, company, tenantCode: `T-${new ObjectId()}` });
    const links = { property, unit, tenant, landlord };
    await insertInvoice(company, links);
    await insertReceipt(company, links);
    return links;
  };
  const inScope = await build();
  const outScope = await build();

  const assignment = (properties) => ({
    company: company._id,
    moduleAccess: { propertyMgmt: "Full access" },
    permissions: {},
    properties,
  });
  const scoped = await createTestUser({ company, adminAccess: false, profile: "Agent", companyAssignments: [assignment([inScope.property._id])] });
  const unscoped = await createTestUser({ company, adminAccess: false, profile: "Agent", companyAssignments: [assignment([])] });
  const admin = await createTestUser({ company, adminAccess: true, companyAssignments: [assignment([inScope.property._id])] });
  return { company, inScope, outScope, scoped, unscoped, admin };
};

beforeEach(() => clearPropertyScopeCache());

describe("getPropertyScope", () => {
  it("returns the assigned properties for a limited user, null for empty lists and admins", async () => {
    const { inScope, scoped, unscoped, admin } = await setup();
    const scope = await getPropertyScope({ user: scoped, headers: {}, query: {}, body: {} });
    expect(scope.map(String)).toEqual([String(inScope.property._id)]);
    expect(await getPropertyScope({ user: unscoped, headers: {}, query: {}, body: {} })).toBeNull();
    expect(await getPropertyScope({ user: admin, headers: {}, query: {}, body: {} })).toBeNull();
  });

  it("is re-read once the user's rights change (cache invalidated)", async () => {
    const { company, inScope, outScope, scoped } = await setup();
    expect(await getAssignedPropertyIds(scoped.id, String(company._id))).toEqual([String(inScope.property._id)]);
    // the same write routes/user.js does: new list + permissionsChangedAt bump
    await User.findByIdAndUpdate(scoped.id, {
      $set: { "companyAssignments.0.properties": [outScope.property._id], permissionsChangedAt: new Date() },
    });
    expect(await getAssignedPropertyIds(scoped.id, String(company._id))).toEqual([String(outScope.property._id)]);
  });
});

describe("lists and counts for a limited user", () => {
  it("properties, units, tenants, invoices and receipts only show in-scope records", async () => {
    const { inScope, scoped } = await setup();
    const req = { user: scoped, query: {} };

    const props = await callController(getProperties, req);
    expect(props.payload.data.map((p) => String(p._id))).toEqual([String(inScope.property._id)]);
    expect(props.payload.pagination.total).toBe(1);

    const units = await callController(getUnits, { user: scoped, query: {} });
    const unitIds = (units.payload.data || units.payload.units || units.payload).map((u) => String(u._id));
    expect(unitIds).toEqual([String(inScope.unit._id)]);

    const tenants = await callController(getTenants, { user: scoped, query: {} });
    const tenantRows = tenants.payload.data || tenants.payload.tenants || tenants.payload;
    expect(tenantRows.map((t) => String(t._id))).toEqual([String(inScope.tenant._id)]);

    const invoices = await callController(getTenantInvoicesList, { user: scoped, query: { paginate: "true" } });
    const invoiceRows = invoices.payload.items || invoices.payload.data || invoices.payload;
    expect(invoiceRows.map((i) => String(i.property?._id || i.property))).toEqual([String(inScope.property._id)]);

    const receipts = await callController(getPayments, { user: scoped, query: { page: "1", limit: "50" } });
    const receiptRows = receipts.payload.data || receipts.payload.items || receipts.payload;
    expect(receiptRows.map((r) => String(r.unit?._id || r.unit))).toEqual([String(inScope.unit._id)]);

    const summary = await callController(getPaymentSummary, { user: scoped, query: {} });
    expect(summary.payload.totalPayments).toBe(1);

    const landlords = await callController(getLandlords, { user: scoped, query: {} });
    expect(landlords.payload.data.map((l) => String(l._id))).toEqual([String(inScope.landlord._id)]);
    expect(landlords.payload.total).toBe(1);
  });

  it("a requested out-of-scope property filter returns nothing", async () => {
    const { outScope, scoped } = await setup();
    const tenants = await callController(getTenants, { user: scoped, query: { property: String(outScope.property._id) } });
    const rows = tenants.payload.data || tenants.payload.tenants || tenants.payload;
    expect(rows).toHaveLength(0);
  });

  it("an empty property list and company admins still see everything", async () => {
    const { unscoped, admin } = await setup();
    for (const user of [unscoped, admin]) {
      const props = await callController(getProperties, { user, query: {} });
      expect(props.payload.pagination.total).toBe(2);
      const summary = await callController(getPaymentSummary, { user, query: {} });
      expect(summary.payload.totalPayments).toBe(2);
    }
  });
});

describe("single records and writes", () => {
  it("out-of-scope unit, tenant and property ids are a 404 before the handler runs", async () => {
    const { inScope, outScope, scoped, admin } = await setup();
    const req = () => ({ user: scoped, headers: {}, query: {}, body: {} });

    expect((await runParam(unitsRouter, "id", req(), String(outScope.unit._id)))?.status).toBe(404);
    expect(await runParam(unitsRouter, "id", req(), String(inScope.unit._id))).toBeNull();
    expect((await runParam(tenantsRouter, "id", req(), String(outScope.tenant._id)))?.status).toBe(404);
    expect(await runParam(tenantsRouter, "id", req(), String(inScope.tenant._id))).toBeNull();
    expect((await runParam(propertiesRouter, "id", req(), String(outScope.property._id)))?.status).toBe(404);
    // admins are never limited
    expect(await runParam(unitsRouter, "id", { user: admin, headers: {}, query: {}, body: {} }, String(outScope.unit._id))).toBeNull();
  });

  it("creating on an out-of-scope property/unit/tenant is rejected", async () => {
    const { inScope, outScope, scoped } = await setup();
    const call = (body) => runMiddleware(enforceBodyScope, { user: scoped, headers: {}, query: {}, body, method: "POST" });

    expect((await call({ property: String(outScope.property._id), unitNumber: "X1" }))?.status).toBe(404);
    expect((await call({ unit: String(outScope.unit._id) }))?.status).toBe(404);
    expect((await call({ items: [{ tenant: String(inScope.tenant._id) }, { tenant: String(outScope.tenant._id) }] }))?.status).toBe(404);
    expect(await call({ property: String(inScope.property._id), unit: String(inScope.unit._id) })).toBeNull();
  });

  it("bulk messages only go to in-scope tenants", async () => {
    const { inScope, outScope, scoped } = await setup();
    const { default: Tenant } = await import("../models/Tenant.js");
    const ids = await filterRecordIdsInScope({ user: scoped, headers: {}, query: {}, body: {} }, Tenant, [
      String(inScope.tenant._id), String(outScope.tenant._id),
    ]);
    expect(ids).toEqual([String(inScope.tenant._id)]);
  });

  it("company-wide actions (new property) are closed to limited users", async () => {
    const { scoped } = await setup();
    const layer = propertiesRouter.stack.find((l) => l.route?.path === "/" && l.route.methods.post);
    const guard = layer.route.stack.find((s) => s.name === "requireUnrestrictedPropertyScope");
    const err = await runMiddleware(guard.handle, { user: scoped, headers: {}, query: {}, body: {} });
    expect(err?.status).toBe(403);
  });
});

describe("saving property access on a user", () => {
  const baseBody = (companyId, extra = {}) => ({
    surname: "New", otherNames: "Person", idNumber: `ID-${Math.random()}`, email: `new.${Math.random()}@milik.test`,
    phoneNumber: "+254711111111", profile: "Agent", password: "Password-123", autoGeneratePassword: false,
    primaryCompany: String(companyId), accessibleCompanies: [String(companyId)], ...extra,
  });

  it("stores selected properties, rejects another company's, and keeps the list when an edit omits it", async () => {
    const { company, inScope, admin } = await setup();
    const other = await createTestCompany();
    const { property: foreign } = await createTestProperty({ company: other });
    const sysAdmin = { ...admin, isSystemAdmin: true };

    const bad = await callController(createUser, {
      user: sysAdmin,
      body: baseBody(company._id, { companyAssignments: [{ company: String(company._id), moduleAccess: { propertyMgmt: "View only" }, properties: [String(foreign._id)] }] }),
    });
    expect(bad.statusCode).toBe(400);

    const ok = await callController(createUser, {
      user: sysAdmin,
      body: baseBody(company._id, { companyAssignments: [{ company: String(company._id), moduleAccess: { propertyMgmt: "View only" }, properties: [String(inScope.property._id)] }] }),
    });
    expect(ok.statusCode).toBe(201);
    expect(ok.payload.user.companyAssignments[0].properties.map(String)).toEqual([String(inScope.property._id)]);
    expect(ok.payload.user.accessSummary.propertyLimits[String(company._id)]).toBe(1);

    const saved = await User.findOne({ email: ok.payload.user.email }).lean();
    const edit = await callController(updateUser, {
      user: sysAdmin,
      params: { id: String(saved._id) },
      body: {
        surname: "New", otherNames: "Person", email: saved.email, phoneNumber: "+254711111111", profile: "Agent",
        companyAssignments: [{ company: String(company._id), moduleAccess: { propertyMgmt: "Full access" } }],
      },
    });
    expect(edit.statusCode).toBe(200);
    const after = await User.findById(saved._id).lean();
    expect(after.companyAssignments[0].properties.map(String)).toEqual([String(inScope.property._id)]);
    expect(after.permissionsChangedAt).toBeTruthy();
  });
});
