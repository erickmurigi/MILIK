// Regression coverage for the sparse-permission-map fix: sanitizePermissionMap must never synthesize
// a `false` for an action nobody explicitly set — doing so made hasCompanyActionPermission's
// module-access-tier fallback (permissionControl.js) unreachable, so "Full access" granted nothing
// beyond whatever was separately, explicitly checked true. See scripts/migrateSparsePermissionMaps.js
// for the one-time cleanup this required for data saved under the old (dense) behavior.
import { describe, it, expect } from "vitest";
import { sanitizePermissionMap, buildEmptyPermissionMap } from "./accessMatrix.js";
import { hasCompanyActionPermission } from "./permissionControl.js";

describe("sanitizePermissionMap", () => {
  it("returns a genuinely empty map for no input", () => {
    expect(sanitizePermissionMap({})).toEqual({});
  });

  it("buildEmptyPermissionMap is also genuinely empty", () => {
    expect(buildEmptyPermissionMap()).toEqual({});
  });

  it("preserves exactly one explicit true grant, nothing else", () => {
    expect(sanitizePermissionMap({ journals: { delete: true } })).toEqual({ journals: { delete: true } });
  });

  it("preserves an explicit false denial as a real stored key (not stripped)", () => {
    expect(sanitizePermissionMap({ journals: { delete: false } })).toEqual({ journals: { delete: false } });
  });

  it("drops unrecognized resources and actions instead of passing them through", () => {
    expect(sanitizePermissionMap({ notARealResource: { view: true }, journals: { notARealAction: true } })).toEqual({});
  });

  it("preserves camelCase action casing (approveHighValue) under the new sparse logic", () => {
    expect(sanitizePermissionMap({ expenses: { approveHighValue: true } })).toEqual({ expenses: { approveHighValue: true } });
  });
});

describe("end-to-end: sparse permissions + moduleAccess tier (the actual bug)", () => {
  const companyId = "507f1f77bcf86cd799439011";
  const company = { _id: companyId, modules: { accounts: true, propertySale: true } };
  const makeUser = (moduleAccess, rawPermissions = {}) => ({
    company: companyId,
    primaryCompany: companyId,
    accessibleCompanies: [companyId],
    companyAssignments: [{ company: companyId, moduleAccess, permissions: sanitizePermissionMap(rawPermissions) }],
  });

  it("Full access with nothing ever touched now grants everything (the bug this fix closes)", () => {
    const user = makeUser({ accounts: "Full access" });
    expect(hasCompanyActionPermission({ user, company, moduleKey: "accounts", resource: "journals", action: "view" })).toBe(true);
    expect(hasCompanyActionPermission({ user, company, moduleKey: "accounts", resource: "journals", action: "delete" })).toBe(true);
  });

  it("View only with nothing ever touched grants view/export but not create", () => {
    const user = makeUser({ propertySale: "View only" });
    expect(hasCompanyActionPermission({ user, company, moduleKey: "propertySale", resource: "sale-deals", action: "view" })).toBe(true);
    expect(hasCompanyActionPermission({ user, company, moduleKey: "propertySale", resource: "sale-deals", action: "create" })).toBe(false);
  });

  it("an explicit false still wins over Full access through the real save pipeline", () => {
    const user = makeUser({ accounts: "Full access" }, { journals: { delete: false } });
    expect(hasCompanyActionPermission({ user, company, moduleKey: "accounts", resource: "journals", action: "delete" })).toBe(false);
    // everything else in that module, never touched, is still granted
    expect(hasCompanyActionPermission({ user, company, moduleKey: "accounts", resource: "journals", action: "view" })).toBe(true);
  });

  it("an explicit true still works under View only through the real save pipeline", () => {
    const user = makeUser({ propertySale: "View only" }, { "sale-deals": { create: true } });
    expect(hasCompanyActionPermission({ user, company, moduleKey: "propertySale", resource: "sale-deals", action: "create" })).toBe(true);
  });

  it("Not allowed still denies everything regardless of any stored grant", () => {
    const user = makeUser({ propertySale: "Not allowed" }, { "sale-deals": { view: true } });
    expect(hasCompanyActionPermission({ user, company, moduleKey: "propertySale", resource: "sale-deals", action: "view" })).toBe(false);
  });
});
