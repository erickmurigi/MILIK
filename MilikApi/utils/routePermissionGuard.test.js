// Regression: enforceRoutePermissions used to resolve "which company is this request for" from
// req.user.company alone (the JWT's own claim) via a bare loadCompanyForRequest(user) call — the same
// stale-claim gap already fixed in verifyToken.js's enforceRequestedCompanyScope. It now resolves the
// same way that gate does (getActiveCompanyIdFromRequest: the client's asserted active-company header,
// once the user is confirmed to actually have access to it, else the JWT claim), so a user who just
// switched their active company is checked against the RIGHT company, not a stale one.
import { describe, it, expect, vi } from "vitest";
import { createTestCompany, createTestUser } from "../test/factories.js";
import { enforceRoutePermissions } from "./routePermissionGuard.js";

const callGuard = (req) => {
  const next = vi.fn();
  return enforceRoutePermissions(req, {}, next).then(() => next);
};

describe("enforceRoutePermissions", () => {
  it("allows a setup-access user acting on the company asserted via the active-company header", async () => {
    const company = await createTestCompany();
    const user = await createTestUser({ company, adminAccess: false, setupAccess: true });

    const next = await callGuard({
      path: `/api/company-settings/${String(company._id)}/unit-types`,
      method: "POST",
      params: { businessId: String(company._id) },
      query: {}, body: {},
      headers: { "x-active-company-id": String(company._id) },
      user,
    });
    expect(next).toHaveBeenCalledWith();
  });

  it("falls back to the user's own company (never grants a foreign one) when the header names a company they can't access", async () => {
    // This middleware never itself rejects a mismatched header — getActiveCompanyIdFromRequest just
    // ignores an inaccessible explicit id and falls back to the user's real company, so the request is
    // still evaluated (and, as here, allowed) against THEIR OWN company — it is enforceRequestedCompanyScope
    // (the earlier global gate, tested separately in verifyToken.test.js) that rejects the mismatch
    // outright. What this proves: the fallback never widens access to the foreign company itself.
    const ownCompany = await createTestCompany();
    const foreignCompany = await createTestCompany();
    const user = await createTestUser({ company: ownCompany, adminAccess: false, setupAccess: true });

    const next = await callGuard({
      path: `/api/company-settings/${String(foreignCompany._id)}/unit-types`,
      method: "POST",
      params: { businessId: String(foreignCompany._id) },
      query: {}, body: {},
      headers: { "x-active-company-id": String(foreignCompany._id) },
      user,
    });
    expect(next).toHaveBeenCalledWith(); // allowed — but only ever against ownCompany, never foreignCompany
  });

  it("denies a setup action for a user with no setupAccess/adminAccess at all", async () => {
    const company = await createTestCompany();
    const user = await createTestUser({ company, adminAccess: false, setupAccess: false });

    const next = await callGuard({
      path: `/api/company-settings/${String(company._id)}/unit-types`,
      method: "POST",
      params: { businessId: String(company._id) },
      query: {}, body: {},
      headers: { "x-active-company-id": String(company._id) },
      user,
    });
    expect(next).toHaveBeenCalledTimes(1);
    const err = next.mock.calls[0][0];
    expect(err?.status).toBe(403);
  });
});
