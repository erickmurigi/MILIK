// Regression test: canViewCompanyAudit's hasAdminRole check used to OR in `user?.userControl`
// alongside the real admin-role flags (adminAccess/setupAccess/companySetupAccess). userControl
// just means "allowed to sign in at all" and defaults true for every normal user, so this made
// ANY active user assigned to a company able to read that company's full audit log — price
// changes, payment reversals, lock/unlock events — not just admins.
import { describe, it, expect } from "vitest";
import { callController } from "../test/callController.js";
import { routeHandler } from "../test/routeHandler.js";
import { createTestCompany, createTestUser } from "../test/factories.js";
import AuditLog from "../models/AuditLog.js";
import auditRouter from "./auditLogs.js";

const listLogs = routeHandler(auditRouter, "get", "/");

describe("GET /api/audit-logs?companyId=<own company>", () => {
  it("refuses a plain user with no admin role, even though userControl defaults true", async () => {
    const company = await createTestCompany();
    await AuditLog.create({ company: company._id, action: "receipts.reverse", category: "finance", severity: "critical", message: "Reversed receipt RCT-1" });
    const plainUser = await createTestUser({ company, adminAccess: false, setupAccess: false, companySetupAccess: false });

    const res = await callController(listLogs, { user: plainUser, query: { companyId: String(company._id) } });
    expect(res.statusCode).toBe(403);
  });

  it("still allows a user with a real admin-role flag", async () => {
    const company = await createTestCompany();
    await AuditLog.create({ company: company._id, action: "receipts.reverse", category: "finance", severity: "critical", message: "Reversed receipt RCT-1" });
    const admin = await createTestUser({ company, adminAccess: true });

    const res = await callController(listLogs, { user: admin, query: { companyId: String(company._id) } });
    expect(res.statusCode).toBe(200);
    expect(res.payload.logs).toHaveLength(1);
  });
});
