import { describe, it, expect, vi } from "vitest";
import { callController } from "../test/callController.js";
import { routeHandler } from "../test/routeHandler.js";
import { createTestCompany, createTestUser } from "../test/factories.js";
import Company from "../models/Company.js";
import AuditLog from "../models/AuditLog.js";
import { describeAccessChanges } from "../utils/accessDiff.js";

vi.mock("../utils/onboardingMailer.js", () => ({ sendUserOnboardingEmail: vi.fn(async () => ({ sent: false })) }));
const { default: usersRouter } = await import("./user.js");

const update = routeHandler(usersRouter, "put", "/:id");
const report = routeHandler(usersRouter, "get", "/access-report");

const setup = async () => {
  const company = await createTestCompany();
  await Company.updateOne({ _id: company._id }, { $set: { "modules.propertyManagement": true } });
  const admin = await createTestUser({ company, adminAccess: true });
  const clerkAssignment = {
    company: String(company._id),
    moduleAccess: { propertyMgmt: "View only" },
    permissions: { receipts: { reverse: true }, tenants: { delete: false } },
  };
  const clerk = await createTestUser({ company, adminAccess: false, profile: "Agent", companyAssignments: [clerkAssignment] });
  return { company, admin, clerk: { ...clerk, companyAssignments: [clerkAssignment] }, clerkAssignment };
};

describe("describeAccessChanges", () => {
  it("lists rights given and taken away, per company, and account flags", () => {
    const before = { adminAccess: false, companyAssignments: [{ company: "c1", moduleAccess: { propertyMgmt: "View only" }, permissions: { receipts: { reverse: true } } }] };
    const after = { adminAccess: true, companyAssignments: [{ company: "c1", moduleAccess: { propertyMgmt: "Full access" }, permissions: { receipts: { reverse: false }, tenants: { delete: true } } }] };
    const { changes, summary } = describeAccessChanges(before, after);
    expect(changes).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "flag", item: "Company admin", from: "no", to: "yes" }),
      expect.objectContaining({ kind: "module", item: "Property mgmt", from: "View only", to: "Full access" }),
      expect.objectContaining({ kind: "right", item: "Receipts: reverse", from: "allowed", to: "denied" }),
      expect.objectContaining({ kind: "right", item: "Tenants: delete", from: "not set", to: "allowed" }),
    ]));
    expect(summary).toMatch(/removed Receipts: reverse/);
    expect(summary).toMatch(/gave Tenants: delete/);
  });

  it("reports nothing when access did not change", () => {
    const user = { companyAssignments: [{ company: "c1", moduleAccess: { a: "View only" }, permissions: { x: { view: true } } }] };
    expect(describeAccessChanges(user, structuredClone(user)).changes).toEqual([]);
  });
});

describe("changing a user's access is audited before → after", () => {
  it("records exactly which rights changed", async () => {
    const { company, admin, clerk, clerkAssignment } = await setup();
    const res = await callController(update, {
      user: admin,
      params: { id: clerk._id },
      body: {
        surname: "Test", otherNames: "User", email: clerk.email, phoneNumber: "+254700000000", profile: "Agent",
        companyAssignments: [{ ...clerkAssignment, permissions: { receipts: { reverse: false }, tenants: { delete: false } } }],
      },
    });
    expect(res.statusCode).toBe(200);
    const log = await AuditLog.findOne({ action: "users.update", targetId: clerk._id }).lean();
    expect(log.message).toMatch(/removed Receipts: reverse/);
    expect(log.metadata.accessChanges).toEqual(expect.arrayContaining([
      expect.objectContaining({ company: String(company._id), item: "Receipts: reverse", from: "allowed", to: "denied", companyName: company.companyName }),
    ]));
    expect(log.metadata.accessChanges.some((c) => c.item === "Tenants: delete")).toBe(false); // unchanged rights aren't listed
  });
});

describe("access report", () => {
  it("shows each user's effective rights, as the server decides them", async () => {
    const { company, admin, clerk } = await setup();
    const res = await callController(report, { user: admin, query: { companyId: String(company._id) } });
    expect(res.statusCode).toBe(200);
    const { rights, users } = res.payload;
    const idx = (key) => rights.findIndex((r) => r.key === key);
    const row = (id) => users.find((u) => String(u._id) === String(id));
    expect(rights[idx("receipts.reverse")].sensitive).toBe(true);
    expect(rights[idx("tenants.view")].sensitive).toBe(false);
    expect(row(clerk._id).allowed).toContain(idx("receipts.reverse")); // explicit grant
    expect(row(clerk._id).allowed).toContain(idx("tenants.view")); // view-only module level
    expect(row(clerk._id).allowed).not.toContain(idx("tenants.delete")); // explicitly denied
    expect(row(admin._id).allowed).toContain(idx("tenants.delete")); // company admin
    expect(rights.some((r) => r.moduleKey === "carwash")).toBe(false); // module not enabled
  });

  it("is refused to users who may not see the user list", async () => {
    const { company, clerk } = await setup();
    const res = await callController(report, { user: clerk, query: { companyId: String(company._id) } });
    expect(res.statusCode).toBe(403);
  });

  it("is refused for a company the caller does not belong to", async () => {
    const { admin } = await setup();
    const other = await createTestCompany();
    const res = await callController(report, { user: admin, query: { companyId: String(other._id) } });
    expect(res.statusCode).toBe(403);
  });
});
