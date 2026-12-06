import { describe, it, expect, vi } from "vitest";
import { callController } from "../test/callController.js";
import { routeHandler } from "../test/routeHandler.js";
import { createTestCompany, createTestUser } from "../test/factories.js";
import User from "../models/User.js";
import Company from "../models/Company.js";

vi.mock("../utils/onboardingMailer.js", () => ({ sendUserOnboardingEmail: vi.fn(async () => ({ sent: false })) }));
const { default: usersRouter } = await import("./user.js");
const { assertSeatAvailable } = await import("../services/licenceService.js");

const list = routeHandler(usersRouter, "get", "/");
const lookup = routeHandler(usersRouter, "get", "/lookup");
const getOne = routeHandler(usersRouter, "get", "/:id");
const create = routeHandler(usersRouter, "post", "/");
const update = routeHandler(usersRouter, "put", "/:id");

// A non-admin "user manager": Property Management view-only, plus explicit users.create/update.
const managerAssignment = (companyId) => ({
  company: String(companyId),
  moduleAccess: { propertyMgmt: "View only" },
  permissions: { users: { create: true, update: true }, tenants: { delete: false } },
});

const setup = async () => {
  const company = await createTestCompany();
  await Company.updateOne({ _id: company._id }, { $set: { "modules.propertyManagement": true } });
  const assignment = managerAssignment(company._id);
  const managerDoc = await createTestUser({ company, adminAccess: false, profile: "Agent", companyAssignments: [assignment] });
  const manager = { ...managerDoc, companyAssignments: [assignment] };
  return { company, manager };
};

const baseUserBody = (companyId, extra = {}) => ({
  surname: "New", otherNames: "Person", idNumber: `ID-${Math.random()}`, email: `new.${Math.random()}@milik.test`,
  phoneNumber: "+254711111111", profile: "Agent", password: "Password-123", autoGeneratePassword: false,
  primaryCompany: String(companyId), accessibleCompanies: [String(companyId)], ...extra,
});

describe("user managers who aren't company admins", () => {
  it("can't grant themselves more access by editing their own account", async () => {
    const { company, manager } = await setup();
    const res = await callController(update, {
      user: manager,
      params: { id: manager._id },
      body: {
        surname: "Test", otherNames: "User", email: manager.email, phoneNumber: "+254700000000", profile: "Agent",
        companyAssignments: [{ company: String(company._id), moduleAccess: { propertyMgmt: "Full access" }, permissions: { tenants: { delete: true } } }],
        setupAccess: true,
      },
    });
    expect(res.statusCode).toBe(200);
    const saved = await User.findById(manager._id).lean();
    expect(saved.companyAssignments[0].moduleAccess.propertyMgmt).toBe("View only");
    expect(saved.setupAccess).toBe(false);
  });

  it("can't give a new user more than they hold themselves", async () => {
    const { company, manager } = await setup();
    const res = await callController(create, {
      user: manager,
      body: baseUserBody(company._id, {
        companyAssignments: [{ company: String(company._id), moduleAccess: { propertyMgmt: "Full access" }, permissions: { tenants: { delete: true }, units: { view: true } } }],
      }),
    });
    expect(res.statusCode).toBe(201);
    const saved = await User.findOne({ email: res.payload.user.email }).lean();
    const [assignment] = saved.companyAssignments;
    expect(assignment.moduleAccess.propertyMgmt).toBe("View only"); // capped to the creator's level
    expect(assignment.permissions.tenants.delete).toBe(false); // the creator is explicitly denied it
    expect(assignment.permissions.units.view).toBe(true); // what the creator has passes through
  });

  it("can't edit an admin account or set another user's password", async () => {
    const { company, manager } = await setup();
    const admin = await createTestUser({ company, adminAccess: true });
    const plain = await createTestUser({ company, adminAccess: false });
    const body = { surname: "X", otherNames: "Y", email: admin.email, phoneNumber: "+254700000001", profile: "Agent" };

    expect((await callController(update, { user: manager, params: { id: admin._id }, body })).statusCode).toBe(403);
    const pw = await callController(update, { user: manager, params: { id: plain._id }, body: { ...body, email: plain.email, password: "Hijack-123456" } });
    expect(pw.statusCode).toBe(403);
  });

  it("company admins still manage access freely, and can deactivate a user", async () => {
    const { company } = await setup();
    const adminDoc = await createTestUser({ company, adminAccess: true });
    const target = await createTestUser({ company, adminAccess: false });
    const res = await callController(update, {
      user: adminDoc,
      params: { id: target._id },
      body: {
        surname: "T", otherNames: "U", email: target.email, phoneNumber: "+254700000002", profile: "Agent", isActive: false,
        companyAssignments: [{ company: String(company._id), moduleAccess: { propertyMgmt: "Full access" } }],
      },
    });
    expect(res.statusCode).toBe(200);
    const saved = await User.findById(target._id).lean();
    expect(saved.isActive).toBe(false);
    expect(saved.permissionsChangedAt).toBeTruthy(); // their open sessions end
    expect(saved.companyAssignments[0].moduleAccess.propertyMgmt).toBe("Full access");
  });
});

describe("reading users", () => {
  it("plain users get names from /lookup but not the full list or someone else's record", async () => {
    const company = await createTestCompany();
    const plainDoc = await createTestUser({ company, adminAccess: false });
    const other = await createTestUser({ company, adminAccess: false });
    const plain = { ...plainDoc, companyAssignments: [{ company: String(company._id), permissions: {} }] };

    expect((await callController(list, { user: plain, query: { companyId: String(company._id) } })).statusCode).toBe(403);
    expect((await callController(getOne, { user: plain, params: { id: other._id } })).statusCode).toBe(403);
    expect((await callController(getOne, { user: plain, params: { id: plain._id } })).statusCode).toBe(200);

    const names = await callController(lookup, { user: plain, query: { companyId: String(company._id) } });
    expect(names.statusCode).toBe(200);
    expect(names.payload.users.length).toBeGreaterThanOrEqual(2);
    expect(names.payload.users[0]).not.toHaveProperty("companyAssignments");
    expect(names.payload.users[0]).not.toHaveProperty("phoneNumber");

    const elsewhere = await createTestCompany();
    expect((await callController(lookup, { user: plain, query: { companyId: String(elsewhere._id) } })).statusCode).toBe(403);
  });

  it("the full list returns status counts across every user, not just the page", async () => {
    const company = await createTestCompany();
    const admin = await createTestUser({ company, adminAccess: true });
    await createTestUser({ company, adminAccess: false, locked: true });
    await createTestUser({ company, adminAccess: false, isActive: false });
    const res = await callController(list, { user: admin, query: { companyId: String(company._id), limit: 1 } });
    expect(res.statusCode).toBe(200);
    expect(res.payload.users).toHaveLength(1);
    expect(res.payload.statusCounts).toMatchObject({ all: 3, locked: 1, inactive: 1, active: 1 });
  });
});

describe("licensed seats", () => {
  it("count each user once, in their home company, and ignore Milik's system accounts", async () => {
    const [a, b] = await Promise.all([createTestCompany(), createTestCompany()]);
    await Company.updateOne({ _id: a._id }, { $set: { "licence.maxUsers": 2 } });
    await createTestUser({ company: a, primaryCompany: a._id });
    // switched to working in B, but A is still their home company: still A's seat
    await createTestUser({ company: b, primaryCompany: a._id });
    await createTestUser({ company: a, primaryCompany: a._id, isSystemAuditUser: true, isActive: true });

    await expect(assertSeatAvailable(a._id)).rejects.toMatchObject({ status: 409 });
    await expect(assertSeatAvailable(b._id)).resolves.toBeUndefined();
  });
});
