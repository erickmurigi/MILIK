import { describe, it, expect } from "vitest";
import jwt from "jsonwebtoken";
import User from "../models/User.js";
import Company from "../models/Company.js";
import AuditLog from "../models/AuditLog.js";
import { callController } from "../test/callController.js";
import { createTestCompany } from "../test/factories.js";
import { startViewAs, endViewAs, refreshToken } from "../controllers/authController.js";
import { blockViewAsWrites } from "../utils/viewAsGuard.js";

const admin = { id: "milik-admin", email: "admin@milik.test", isSystemAdmin: true, superAdminAccess: true };

const seedUser = async (overrides = {}) => {
  const company = await createTestCompany();
  const user = await User.create({
    surname: "Wanjiru", otherNames: "Jane", idNumber: `ID-${Date.now()}${Math.random()}`, phoneNumber: "+254700000003",
    email: `jane.${Date.now()}${Math.random().toString(36).slice(2, 6)}@co.test`, profile: "Accountant", password: "Jane-Password-1",
    company: company._id, adminAccess: false, ...overrides,
  });
  return { company, user };
};

const guard = (method, url, token) =>
  new Promise((resolve) => {
    const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; resolve({ blocked: true, res: this }); return this; } };
    blockViewAsWrites({ method, originalUrl: url, headers: { authorization: `Bearer ${token}` }, cookies: {} }, res, () => resolve({ blocked: false }));
  });

describe("support view as user", () => {
  it("issues a 30-minute read-only session for that user and records it in their company's audit log", async () => {
    const { company, user } = await seedUser();
    const res = await callController(startViewAs, { user: admin, body: { userId: String(user._id), reason: "Ticket 42" } });
    const claims = jwt.decode(res.payload.token);
    expect(claims.id).toBe(String(user._id));
    expect(claims.isSystemAdmin).toBe(false);
    expect(claims.viewAs.by).toBe("admin@milik.test");
    expect(claims.exp - claims.iat).toBe(30 * 60);
    expect(res.payload.viewAs.name).toBe("Wanjiru Jane");

    const log = await AuditLog.findOne({ company: company._id, action: "support.view_as_started" }).lean();
    expect(log.message).toMatch(/admin@milik.test.*Wanjiru Jane/);
    expect(log.severity).toBe("critical");

    // read-only everywhere, except ending the session
    expect((await guard("GET", "/api/tenants", res.payload.token)).blocked).toBe(false);
    const write = await guard("POST", "/api/tenants", res.payload.token);
    expect(write.blocked).toBe(true);
    expect(write.res.body.code).toBe("VIEW_AS_READ_ONLY");
    expect((await guard("POST", "/api/auth/switch-company", res.payload.token)).blocked).toBe(true);
    expect((await guard("POST", "/api/view-as/end", res.payload.token)).blocked).toBe(false);
    // ordinary sessions untouched
    const normal = jwt.sign({ id: "x" }, process.env.JWT_SECRET);
    expect((await guard("DELETE", "/api/tenants/1", normal)).blocked).toBe(false);

    // refresh hands back the same token — never a fresh 7-day one
    const refreshed = await callController(refreshToken, { headers: { authorization: `Bearer ${res.payload.token}` } });
    expect(refreshed.payload.token).toBe(res.payload.token);

    // ending it is audited too
    await callController(endViewAs, { user: claims, headers: { authorization: `Bearer ${res.payload.token}` } });
    expect(await AuditLog.exists({ company: company._id, action: "support.view_as_ended" })).toBeTruthy();
  });

  it("refuses Milik admins, inactive users and users of a locked company", async () => {
    const a = await seedUser({ superAdminAccess: true });
    await expect(callController(startViewAs, { user: admin, body: { userId: String(a.user._id) } })).rejects.toThrow(/can't be viewed as/);

    const b = await seedUser({ isActive: false });
    await expect(callController(startViewAs, { user: admin, body: { userId: String(b.user._id) } })).rejects.toThrow(/inactive, locked, or has account access disabled/);

    const c = await seedUser();
    await Company.updateOne({ _id: c.company._id }, { $set: { locked: true } });
    await expect(callController(startViewAs, { user: admin, body: { userId: String(c.user._id) } })).rejects.toThrow(/is locked/);
  });
});
