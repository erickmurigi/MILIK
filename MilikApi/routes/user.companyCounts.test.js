import { describe, it, expect } from "vitest";
import { callController } from "../test/callController.js";
import { routeHandler } from "../test/routeHandler.js";
import { createTestCompany, createTestUser } from "../test/factories.js";
import User from "../models/User.js";
import usersRouter from "./user.js";

const counts = routeHandler(usersRouter, "get", "/company-counts");

describe("GET /api/users/company-counts", () => {
  it("counts each user once per company they can open, and is Milik-admin only", async () => {
    const [a, b] = await Promise.all([createTestCompany(), createTestCompany()]);
    const admin = await createTestUser({ company: a, isSystemAdmin: true, superAdminAccess: true });
    const onlyA = await createTestUser({ company: a });
    const both = await createTestUser({ company: a });
    await User.updateOne({ _id: both._id }, { $set: { accessibleCompanies: [a._id, b._id], companyAssignments: [{ company: a._id }, { company: b._id }] } });
    await User.collection.insertOne({ surname: "Audit", otherNames: "Bot", email: "audit@x.co", company: a._id, isSystemAuditUser: true });

    const res = await callController(counts, { user: admin });
    expect(res.statusCode).toBe(200);
    expect(res.payload.counts[String(a._id)]).toBe(3); // admin + onlyA + both; never the audit user
    expect(res.payload.counts[String(b._id)]).toBe(1);
    expect(res.payload.total).toBe(3);

    const denied = await callController(counts, { user: onlyA });
    expect(denied.statusCode).toBe(403);
  });
});
