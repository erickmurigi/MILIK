// Delete company = permanent full wipe: typed name required, every company-scoped model emptied
// (modules, setup and settings included), multi-company users kept and re-homed, single-company
// users deleted, and the delete audited under the licence provider.
import { beforeAll, describe, it, expect } from "vitest";
import mongoose from "mongoose";
import { Writable } from "stream";
import zlib from "zlib";
import { callController } from "../test/callController.js";
import { createTestCompany, createTestUser, createTestChartOfAccounts, createTestCompanySettings } from "../test/factories.js";
import { deleteCompany, getCompany, updateCompany } from "./company.js";
import { loadAllModels, streamCompanyExport } from "../services/companyDataResetService.js";
import Company from "../models/Company.js";
import User from "../models/User.js";
import AuditLog from "../models/AuditLog.js";
import ChartOfAccount from "../models/ChartOfAccount.js";
import CompanySettings from "../models/CompanySettings.js";
import AdminSecurity from "../models/AdminSecurity.js";
import { stepUpSessionKey } from "../services/adminTwoFactorService.js";

const MODULE_MODELS = ["CarWashJob", "CarWashCustomer", "HREmployee", "HRPayslip", "SaleLead", "SaleDeal", "Tenant", "SequenceCounter", "ClientEtimsSettings"];

// raw insert: only the scope field matters to the delete, not each schema's required fields
const seed = (name, companyId, extra = {}) => {
  const M = mongoose.model(name);
  const field = M.schema.path("business") ? "business" : "company";
  return M.collection.insertOne({ [field]: companyId, ...extra });
};
const countFor = (name, companyId) => {
  const M = mongoose.model(name);
  const field = M.schema.path("business") ? "business" : "company";
  return M.collection.countDocuments({ [field]: companyId });
};

const setup = async () => {
  const provider = await createTestCompany({ isLicenceProvider: true });
  const target = await createTestCompany();
  const other = await createTestCompany();
  const admin = { ...(await createTestUser({ company: provider, isSystemAdmin: true, superAdminAccess: true })), email: "ops@milik.test" };
  await createTestChartOfAccounts(target._id);
  await createTestChartOfAccounts(other._id);
  await createTestCompanySettings({ company: target._id });
  for (const name of MODULE_MODELS) {
    await seed(name, target._id);
    await seed(name, other._id);
  }
  return { provider, target, other, admin };
};

const del = (company, user, confirmName) => callController(deleteCompany, { params: { id: String(company._id) }, user, body: { confirmName } });

describe("delete company", { timeout: 120000 }, () => {
  beforeAll(() => loadAllModels(), 300000);

  it("refuses without the typed company name, and never deletes the licence provider", async () => {
    const { provider, target, admin } = await setup();
    await expect(del(target, admin, "")).rejects.toMatchObject({ status: 400 });
    await expect(del(target, admin, "Some Other Name")).rejects.toMatchObject({ status: 400 });
    await expect(del(provider, admin, provider.companyName)).rejects.toMatchObject({ status: 400 });
    expect(await Company.exists({ _id: target._id })).toBeTruthy();
    expect(await countFor("CarWashJob", target._id)).toBe(1);
  });

  it("deletes every record of the company across modules, re-homes shared users and deletes its own", async () => {
    const { provider, target, other, admin } = await setup();
    const solo = await createTestUser({ company: target });
    const shared = await createTestUser({ company: target, accessibleCompanies: [target._id, other._id] });
    const milikStaff = await createTestUser({ company: target, superAdminAccess: true });
    const otherUser = await createTestUser({ company: other });

    // case-insensitive, trimmed match
    const res = await del(target, admin, `  ${target.companyName.toUpperCase()} `);
    expect(res.statusCode).toBe(200);
    expect(res.payload.deleted).toBe(true);

    expect(await Company.exists({ _id: target._id })).toBeNull();
    for (const name of MODULE_MODELS) {
      expect(await countFor(name, target._id), name).toBe(0);
      expect(await countFor(name, other._id), `${name} (other company)`).toBe(1);
    }
    expect(await ChartOfAccount.countDocuments({ business: target._id })).toBe(0);
    expect(await ChartOfAccount.countDocuments({ business: other._id })).toBeGreaterThan(0);
    expect(await CompanySettings.countDocuments({ company: target._id })).toBe(0);
    expect(res.payload.counts.CarWashJob).toBe(1);
    expect(res.payload.counts.ChartOfAccount).toBeGreaterThan(0);

    expect(await User.exists({ _id: solo._id })).toBeNull();
    const kept = await User.findById(shared._id).lean();
    expect(String(kept.company)).toBe(String(other._id));
    expect(String(kept.primaryCompany)).toBe(String(other._id));
    expect(kept.accessibleCompanies.map(String)).toEqual([String(other._id)]);
    expect(kept.companyAssignments.map((a) => String(a.company))).not.toContain(String(target._id));
    const staff = await User.findById(milikStaff._id).lean();
    expect(String(staff.company)).toBe(String(provider._id));
    expect(await User.exists({ _id: otherUser._id })).toBeTruthy();
    // nobody points at the deleted company any more
    expect(await User.countDocuments({ $or: [{ company: target._id }, { primaryCompany: target._id }, { accessibleCompanies: target._id }, { "companyAssignments.company": target._id }] })).toBe(0);

    const log = await AuditLog.findOne({ company: provider._id, action: "company.deleted" }).lean();
    expect(log.severity).toBe("critical");
    expect(log.metadata.companyName).toBe(target.companyName);
    expect(log.metadata.counts.HREmployee).toBe(1);
  });
});

describe("deleting a licensed company", { timeout: 120000 }, () => {
  beforeAll(() => loadAllModels(), 300000);

  it("ends its licence contract so it stops billing, keeping the client and past invoices", async () => {
    const { provider, target, admin } = await setup();
    const contract = await mongoose.model("ClientContract").collection.insertOne({
      business: provider._id, client: new mongoose.Types.ObjectId(), contractNumber: "LIC-9", status: "draft", startDate: new Date(), lines: [],
    });
    await Company.updateOne({ _id: target._id }, { $set: { "licence.plan": "subscription", "licence.contract": contract.insertedId } });

    const res = await del(target, admin, target.companyName);
    expect(res.statusCode).toBe(200);
    const ended = await mongoose.model("ClientContract").findById(contract.insertedId).lean();
    expect(ended.status).toBe("terminated");
    expect(ended.terminationReason).toMatch(/was deleted/);
    expect(ended.business.toString()).toBe(String(provider._id)); // still in Milik's books
  });
});

describe("company admin hardening", () => {
  it("asks a Milik admin for the authenticator before changing modules, but not a company admin", async () => {
    const company = await createTestCompany();
    const admin = { ...(await createTestUser({ company, isSystemAdmin: true, superAdminAccess: true })), email: "stepup@milik.test", iat: 1700000000 };
    const body = { modules: { carwash: true } };
    const call = (user) => callController(updateCompany, { params: { id: String(company._id) }, user, body });

    await expect(call(admin)).rejects.toMatchObject({ status: 403, data: { code: "STEP_UP_REQUIRED" } });
    await AdminSecurity.create({ email: admin.email, stepUpUntil: new Date(Date.now() + 60_000), stepUpSession: stepUpSessionKey(admin) });
    expect((await call(admin)).statusCode).toBe(200);

    // an unchanged modules resend (every form save) doesn't ask
    const companyAdmin = await createTestUser({ company, adminAccess: true });
    const res = await callController(updateCompany, { params: { id: String(company._id) }, user: companyAdmin, body: { town: "Nakuru", modules: { ...((await Company.findById(company._id).lean()).modules) } } });
    expect(res.statusCode).toBe(200);
  });

  it("gives company users only the licence banner fields", async () => {
    const company = await createTestCompany({ licence: { status: "active", plan: "subscription", maxUsers: 5 } });
    const user = await createTestUser({ company });
    const { payload } = await callController(getCompany, { params: { id: String(company._id) }, user });
    expect(payload.company.licence).toEqual({ status: "active", suspendsOn: null, overdueAmount: 0 });
  });

  it("leaves credentials out of the backup file", async () => {
    await loadAllModels();
    const company = await createTestCompany();
    await seed("ClientEtimsSettings", company._id, { cmcKeyEncrypted: "enc:secret", deviceSerial: "KRA123" });
    const chunks = [];
    const res = new Writable({ write(chunk, _enc, cb) { chunks.push(chunk); cb(); } });
    res.setHeader = () => {};
    await streamCompanyExport({ companyId: company._id, scope: "all", user: { id: "milik-admin", isSystemAdmin: true }, res });
    const backup = JSON.parse(zlib.gunzipSync(Buffer.concat(chunks)).toString("utf8"));
    const [settings] = backup.collections.ClientEtimsSettings;
    expect(settings.cmcKeyEncrypted).toBeUndefined();
    expect(settings.deviceSerial).toBe("KRA123");
  }, 300000);
});
