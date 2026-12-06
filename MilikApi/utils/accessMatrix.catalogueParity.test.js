// The user/role permission editor (MilikClient/src/utils/accessMatrix.js ACCESS_SECTIONS) and the server's
// DEFINITIONS must agree: sanitizePermissionMap strips anything the server doesn't declare on every save,
// and a resource missing from the client can never be granted at all.
import { describe, it, expect } from "vitest";
import { ACCESS_MATRIX, sanitizePermissionMap } from "./accessMatrix.js";
import { hasCompanyActionPermission } from "./permissionControl.js";
import { ACCESS_SECTIONS } from "../../MilikClient/src/utils/accessMatrix.js";

const server = Object.fromEntries(ACCESS_MATRIX.map((d) => [d.resource, d]));
const clientPerms = ACCESS_SECTIONS.flatMap((s) => s.permissions);

describe("permission catalogue parity", () => {
  it("every client checkbox is declared on the server with the same module", () => {
    const problems = clientPerms
      .filter(({ resource, action, moduleKey }) =>
        !server[resource]?.actions.includes(action) || (server[resource].moduleKey || null) !== (moduleKey || null))
      .map(({ resource, action }) => `${resource}.${action}`);
    expect(problems).toEqual([]);
  });

  it("every Contract Management resource the server declares can be granted in the UI", () => {
    const missing = ACCESS_MATRIX
      .filter((d) => d.moduleKey === "clients")
      .flatMap((d) => d.actions.map((a) => `${d.resource}.${a}`))
      .filter((key) => !clientPerms.some((p) => `${p.resource}.${p.action}` === key));
    expect(missing).toEqual([]);
  });

  it("costCentres and sale-settings are grantable", () => {
    for (const key of ["costCentres.create", "costCentres.delete", "sale-settings.update"]) {
      expect(clientPerms.some((p) => `${p.resource}.${p.action}` === key)).toBe(true);
    }
  });
});

describe("Contract Management grants survive a save and are enforced", () => {
  const companyId = "507f1f77bcf86cd799439011";
  const company = { _id: companyId, modules: { clients: true } };

  it("keeps clientInvoices / clientReceipts grants through sanitizePermissionMap", () => {
    const saved = sanitizePermissionMap({
      clientInvoices: { view: true, post: true, delete: false },
      clientReceipts: { import: true },
      costCentres: { create: true },
      "sale-settings": { update: false },
    });
    expect(saved).toEqual({
      clientInvoices: { view: true, post: true, delete: false },
      clientReceipts: { import: true },
      costCentres: { create: true },
      "sale-settings": { update: false },
    });
  });

  it("View only + explicit clientInvoices.post grant can post, but not delete", () => {
    const user = {
      _id: "u1", company: companyId, adminAccess: false,
      moduleAccess: { clients: "View only" },
      permissions: sanitizePermissionMap({ clientInvoices: { post: true } }),
    };
    const can = (resource, action) => hasCompanyActionPermission({ user, company, moduleKey: "clients", resource, action });
    expect(can("clientInvoices", "post")).toBe(true);
    expect(can("clientInvoices", "view")).toBe(true);
    expect(can("clientInvoices", "delete")).toBe(false);
  });
});
