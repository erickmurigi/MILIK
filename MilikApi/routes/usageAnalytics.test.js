import { describe, it, expect, beforeEach } from "vitest";
import mongoose from "mongoose";
import User from "../models/User.js";
import Company from "../models/Company.js";
import UsageDaily from "../models/UsageDaily.js";
import { callController } from "../test/callController.js";
import { routeHandler } from "../test/routeHandler.js";
import { createTestCompany } from "../test/factories.js";
import { trackUsage, flushUsage, resetUsageBuffer, moduleForPath, nairobiDay } from "../utils/usageTracker.js";
import analyticsRouter, { healthScore } from "./usageAnalytics.js";

const overview = routeHandler(analyticsRouter, "get", "/");
const detail = routeHandler(analyticsRouter, "get", "/companies/:companyId");
const admin = { id: "milik-admin", email: "admin@milik.test", isSystemAdmin: true };
const DAY = 86400000;

// fires trackUsage the way Express would: middleware, route sets req.user, response finishes
const hit = (user, method, url, status = 200, headers = {}) => {
  const listeners = {};
  const req = { method, originalUrl: url, headers, user: null };
  const res = { statusCode: status, once: (ev, fn) => { listeners[ev] = fn; } };
  trackUsage(req, res, () => {});
  req.user = user;
  listeners.finish?.();
};

const seedUser = async (company, extra = {}) => User.create({
  surname: "User", otherNames: `${Math.random().toString(36).slice(2, 7)}`, idNumber: `ID-${Math.random()}`, phoneNumber: "+254700000009",
  email: `u.${Date.now()}${Math.random().toString(36).slice(2, 6)}@co.test`, profile: "Accountant", password: "Pass-word-123", company: company._id, ...extra,
});

describe("usage tracking", () => {
  beforeEach(() => resetUsageBuffer());

  it("maps paths to modules", () => {
    expect(moduleForPath("/api/tenants/123")).toBe("propertyManagement");
    expect(moduleForPath("/api/sale/deals?x=1")).toBe("propertySale");
    expect(moduleForPath("/api/journals")).toBe("accounts");
    expect(moduleForPath("/api/carwash/jobs")).toBe("carwash");
    expect(moduleForPath("/api/companies")).toBe("general");
  });

  it("counts successful user requests per day and module; ignores admins, view-as, failures and signed-out calls", async () => {
    const company = await createTestCompany();
    const other = await createTestCompany();
    const u = await seedUser(company, { accessibleCompanies: [company._id, other._id] });
    const claims = { id: String(u._id), company: String(company._id), accessibleCompanies: [String(company._id), String(other._id)] };

    hit(claims, "GET", "/api/tenants");
    hit(claims, "POST", "/api/rent-payments");
    hit(claims, "GET", "/api/journals");
    hit(claims, "GET", "/api/tenants", 500); // failed
    hit(null, "GET", "/api/tenants"); // signed out
    hit({ ...claims, isSystemAdmin: true }, "GET", "/api/tenants");
    hit({ ...claims, viewAs: { by: "admin" } }, "GET", "/api/tenants");
    hit(claims, "GET", "/api/sale/deals", 200, { "x-company-id": String(other._id) }); // worked in another company
    hit(claims, "GET", "/api/sale/deals", 200, { "x-company-id": new mongoose.Types.ObjectId().toString() }); // not allowed → home
    await flushUsage();

    const home = await UsageDaily.findOne({ company: company._id, user: u._id }).lean();
    expect(home.day).toBe(nairobiDay());
    expect(home.requests).toBe(4);
    expect(home.actions).toBe(1);
    expect(home.modules).toMatchObject({ propertyManagement: 2, accounts: 1, propertySale: 1 });
    const away = await UsageDaily.findOne({ company: other._id, user: u._id }).lean();
    expect(away.requests).toBe(1);

    // a second flush adds to the same row
    hit(claims, "GET", "/api/tenants");
    await flushUsage();
    expect((await UsageDaily.findOne({ company: company._id, user: u._id }).lean()).requests).toBe(5);
  });
});

describe("health score", () => {
  it("rewards habit, seats, adoption and work", () => {
    expect(healthScore({ activeDays30: 21, activeUsers30: 5, totalUsers: 5, modulesUsed: 2, modulesEnabled: 2, work30: 1000 })).toBe(100);
    expect(healthScore({ activeDays30: 0, activeUsers30: 0, totalUsers: 5, modulesUsed: 0, modulesEnabled: 2, work30: 0 })).toBe(0);
    const half = healthScore({ activeDays30: 10, activeUsers30: 2, totalUsers: 4, modulesUsed: 1, modulesEnabled: 2, work30: 30 });
    expect(half).toBeGreaterThan(30);
    expect(half).toBeLessThan(70);
  });
});

describe("GET /api/usage-analytics", () => {
  it("scores companies and flags a paying company that went quiet, unused modules, and the user list", async () => {
    const busy = await createTestCompany({ companyName: "Busy Homes" });
    const quiet = await createTestCompany({ companyName: "Quiet Realty" });
    await Company.updateMany({ _id: { $in: [busy._id, quiet._id] } }, {
      $set: { "licence.plan": "subscription", "modules.propertyManagement": true, "modules.accounts": true, isActive: true, accountStatus: "Active" },
    });
    const a = await seedUser(busy);
    const q = await seedUser(quiet);
    const now = Date.now();
    const rows = [];
    for (let i = 0; i < 20; i += 1) {
      rows.push({ company: busy._id, user: a._id, day: nairobiDay(now - i * DAY), requests: 50, actions: 5, modules: { propertyManagement: 50 }, lastAt: new Date(now - i * DAY), expireAt: new Date(now + 400 * DAY) });
    }
    // quiet: active a month and a half ago, nothing since
    rows.push({ company: quiet._id, user: q._id, day: nairobiDay(now - 45 * DAY), requests: 200, actions: 20, modules: { propertyManagement: 200 }, lastAt: new Date(now - 45 * DAY), expireAt: new Date(now + 400 * DAY) });
    await UsageDaily.insertMany(rows);

    const { payload } = await callController(overview, { user: admin, query: { refresh: "1" } });
    const b = payload.companies.find((c) => c.companyName === "Busy Homes");
    const qq = payload.companies.find((c) => c.companyName === "Quiet Realty");
    expect(b.activeDays30).toBe(20);
    expect(b.activeUsers30).toBe(1);
    expect(b.flags).toContain("unused_modules");
    expect(b.unusedModules).toEqual(["accounts"]);
    expect(b.flags).not.toContain("at_risk");
    expect(qq.flags).toContain("at_risk");
    expect(qq.idleDays).toBeGreaterThanOrEqual(44);
    expect(b.score).toBeGreaterThan(qq.score);
    expect(payload.summary.atRisk).toBeGreaterThanOrEqual(1);

    const d = await callController(detail, { user: admin, params: { companyId: String(busy._id) } });
    expect(d.payload.daily).toHaveLength(20);
    expect(d.payload.users[0]).toMatchObject({ email: a.email, activeDays30: 20, topModule: "propertyManagement" });
  });
});
