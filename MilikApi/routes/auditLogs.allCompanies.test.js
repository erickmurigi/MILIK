// System Administration's audit log reads every company's recorded activity (companyId=all) —
// Milik admins only; a company admin still sees only their own company.
import { describe, it, expect } from "vitest";
import { callController } from "../test/callController.js";
import { routeHandler } from "../test/routeHandler.js";
import { createTestCompany, createTestUser } from "../test/factories.js";
import AuditLog from "../models/AuditLog.js";
import auditRouter from "./auditLogs.js";

const listLogs = routeHandler(auditRouter, "get", "/");

const seed = async () => {
  const a = await createTestCompany();
  const b = await createTestCompany();
  await AuditLog.create([
    { company: a._id, action: "receipts.reverse", category: "finance", severity: "critical", message: "Reversed receipt RCT-1", targetName: "RCT-1" },
    { company: b._id, action: "tenants.create", category: "property", severity: "info", message: "Created tenant Jane", targetName: "Jane" },
  ]);
  return { a, b };
};

describe("GET /api/audit-logs?companyId=all", () => {
  it("returns every company's events to a Milik admin, and filters by text", async () => {
    const { a } = await seed();
    const milikAdmin = await createTestUser({ company: a, isSystemAdmin: true });

    const all = await callController(listLogs, { user: milikAdmin, query: { companyId: "all" } });
    expect(all.payload.logs.map((l) => l.message).sort()).toEqual(["Created tenant Jane", "Reversed receipt RCT-1"]);

    const searched = await callController(listLogs, { user: milikAdmin, query: { companyId: "all", q: "rct-1" } });
    expect(searched.payload.logs.map((l) => l.message)).toEqual(["Reversed receipt RCT-1"]);
  });

  it("refuses companyId=all for a company admin", async () => {
    const { a } = await seed();
    const companyAdmin = await createTestUser({ company: a });
    const res = await callController(listLogs, { user: companyAdmin, query: { companyId: "all" } });
    expect(res.statusCode).toBe(403);
  });
});
