// The guard is mounted as app.use("/api", ...), where Express strips "/api" from req.path (it lives in
// req.baseUrl). It used to match on req.path alone, so it silently skipped every request. These tests
// build requests exactly as Express hands them over at that mount point.
import { describe, it, expect, vi } from "vitest";
import { createTestCompany, createTestUser } from "../test/factories.js";
import { enforceRoutePermissions } from "./routePermissionGuard.js";
import User from "../models/User.js";

const run = async ({ user, method, path, company }) => {
  const next = vi.fn();
  await enforceRoutePermissions(
    { baseUrl: "/api", path, method, params: {}, query: {}, body: {}, headers: { "x-active-company-id": String(company._id) }, user },
    {},
    next,
  );
  const arg = next.mock.calls[0]?.[0];
  return arg ? { denied: true, status: arg.status, message: arg.message } : { denied: false };
};

const viewOnlyClerk = async (company, permissions = {}) => {
  const user = await createTestUser({ company, adminAccess: false });
  const moduleAccess = { propertyMgmt: "View only", propertyManagement: "View only", accounts: "View only" };
  await User.updateOne({ _id: user._id }, { $set: { moduleAccess, permissions } });
  user.moduleAccess = moduleAccess;
  user.permissions = permissions;
  user.id = String(user._id);
  return user;
};

describe("route guard at the /api mount", () => {
  // /api/rent-payments and /api/payment-vouchers are selfChecked now (their routes check the exact right
  // the editor grants), so the guard is exercised here on chart-of-accounts, which it still judges.
  it("now actually enforces writes: a View-only clerk cannot delete or edit a ledger account", async () => {
    const company = await createTestCompany();
    const clerk = await viewOnlyClerk(company);
    const del = await run({ user: clerk, company, method: "DELETE", path: "/chart-of-accounts/64b000000000000000000001" });
    const upd = await run({ user: clerk, company, method: "PUT", path: "/chart-of-accounts/64b000000000000000000001" });
    expect(del).toMatchObject({ denied: true, status: 403, message: expect.stringMatching(/chartOfAccounts\.delete/) });
    expect(upd).toMatchObject({ denied: true, message: expect.stringMatching(/chartOfAccounts\.update/) });
  });

  it("allows the write once the specific right is ticked, and an admin always", async () => {
    const company = await createTestCompany();
    const clerk = await viewOnlyClerk(company, { chartOfAccounts: { delete: true } });
    const admin = await createTestUser({ company });
    expect(await run({ user: clerk, company, method: "DELETE", path: "/chart-of-accounts/64b000000000000000000001" })).toEqual({ denied: false });
    expect(await run({ user: admin, company, method: "DELETE", path: "/chart-of-accounts/64b000000000000000000001" })).toEqual({ denied: false });
  });

  it("leaves reads alone for now", async () => {
    const company = await createTestCompany();
    const clerk = await viewOnlyClerk(company);
    expect(await run({ user: clerk, company, method: "GET", path: "/rent-payments" })).toEqual({ denied: false });
  });

  it("leaves selfChecked prefixes to the route's own check (receipts, payment vouchers)", async () => {
    const company = await createTestCompany();
    const clerk = await viewOnlyClerk(company);
    expect(await run({ user: clerk, company, method: "DELETE", path: "/rent-payments/64b000000000000000000001" })).toEqual({ denied: false });
    expect(await run({ user: clerk, company, method: "DELETE", path: "/payment-vouchers/64b000000000000000000001" })).toEqual({ denied: false });
  });

  it("lets anyone save their own profile but nobody else's", async () => {
    const company = await createTestCompany();
    const clerk = await viewOnlyClerk(company);
    const other = await createTestUser({ company });
    expect(await run({ user: clerk, company, method: "PUT", path: `/users/${clerk.id}` })).toEqual({ denied: false });
    expect(await run({ user: clerk, company, method: "PUT", path: `/users/${String(other._id)}` })).toMatchObject({ denied: true, message: expect.stringMatching(/users\.update/) });
    expect(await run({ user: clerk, company, method: "DELETE", path: `/users/${String(other._id)}` })).toMatchObject({ denied: true });
  });
});
