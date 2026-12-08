// End-to-end decision rules for user rights, run over EVERY resource/action the user editor can grant,
// for every module — and the client's hasCompanyPermission (MilikClient/src/utils/permissions.js, which
// decides what pages/buttons show) must give the same answer as the server's hasCompanyActionPermission
// for the same inputs, or users see buttons the server refuses (or miss ones they're allowed).
import { describe, it, expect } from "vitest";
import { ACCESS_MATRIX } from "./accessMatrix.js";
import { hasCompanyActionPermission, normalizeAction } from "./permissionControl.js";
import { hasCompanyPermission } from "../../MilikClient/src/utils/permissions.js";

const COMPANY_ID = "507f1f77bcf86cd799439011";
// moduleAccess keys as stored on a user/assignment (MODULE_REGISTRY userAccessKey)
const ACCESS_KEY = {
  propertyManagement: "propertyMgmt", accounts: "accounts", hr: "humanResource", inventory: "inventory",
  propertySale: "propertySale", carwash: "carwash", clients: "clients", legal: "legal",
};
const ALL_MODULES_ON = Object.fromEntries(Object.keys(ACCESS_KEY).map((key) => [key, true]));

const makeUser = ({ moduleKey, level, permissions = {}, adminAccess = false, where = "assignment" }) => {
  const moduleAccess = moduleKey && level ? { [ACCESS_KEY[moduleKey]]: level } : {};
  const base = { _id: "u1", id: "u1", company: COMPANY_ID, adminAccess, isSystemAdmin: false, superAdminAccess: false };
  if (where === "user") return { ...base, moduleAccess, permissions, companyAssignments: [] };
  return { ...base, moduleAccess: {}, permissions: {}, companyAssignments: [{ company: COMPANY_ID, moduleAccess, permissions }] };
};

const decide = (user, company, moduleKey, resource, action) => ({
  server: hasCompanyActionPermission({ user, company, moduleKey, resource, action }),
  client: hasCompanyPermission(user, company, resource, action, moduleKey),
});

const PAIRS = ACCESS_MATRIX.flatMap((d) => d.actions.map((action) => ({ resource: d.resource, action, moduleKey: d.moduleKey })));
const MODULE_PAIRS = PAIRS.filter((p) => p.moduleKey);
const isRead = (action) => ["view", "export"].includes(normalizeAction(action));
const grant = (resource, action, value) => ({ [resource]: { [action]: value } });

// Collects every mismatch so one failure lists them all, instead of stopping at the first.
const check = (pairs, scenario) => {
  const problems = [];
  for (const p of pairs) {
    const { user, company, expected } = scenario(p);
    const { server, client } = decide(user, company, p.moduleKey, p.resource, p.action);
    if (server !== expected) problems.push(`server ${p.resource}.${p.action}: ${server}, expected ${expected}`);
    if (client !== server) problems.push(`client≠server ${p.resource}.${p.action}: client ${client}, server ${server}`);
  }
  return problems;
};

const companyOn = { _id: COMPANY_ID, modules: ALL_MODULES_ON };

describe.each(["assignment", "user"])("decision rules — rights stored on the %s", (where) => {
  it("View only, nothing ticked: can view/export, cannot create/update/delete/anything else", () => {
    expect(check(MODULE_PAIRS, (p) => ({
      user: makeUser({ moduleKey: p.moduleKey, level: "View only", where }), company: companyOn, expected: isRead(p.action),
    }))).toEqual([]);
  });

  it("Full access, nothing ticked: everything", () => {
    expect(check(MODULE_PAIRS, (p) => ({
      user: makeUser({ moduleKey: p.moduleKey, level: "Full access", where }), company: companyOn, expected: true,
    }))).toEqual([]);
  });

  it("Full access + that right explicitly unticked: denied (explicit no beats the module level)", () => {
    expect(check(MODULE_PAIRS, (p) => ({
      user: makeUser({ moduleKey: p.moduleKey, level: "Full access", permissions: grant(p.resource, p.action, false), where }),
      company: companyOn, expected: false,
    }))).toEqual([]);
  });

  it("View only + that right explicitly ticked: allowed", () => {
    expect(check(MODULE_PAIRS, (p) => ({
      user: makeUser({ moduleKey: p.moduleKey, level: "View only", permissions: grant(p.resource, p.action, true), where }),
      company: companyOn, expected: true,
    }))).toEqual([]);
  });

  it("Not allowed + that right explicitly ticked: still denied", () => {
    expect(check(MODULE_PAIRS, (p) => ({
      user: makeUser({ moduleKey: p.moduleKey, level: "Not allowed", permissions: grant(p.resource, p.action, true), where }),
      company: companyOn, expected: false,
    }))).toEqual([]);
  });

  it("Company admin: allowed even with the module 'Not allowed' and the right unticked", () => {
    expect(check(MODULE_PAIRS, (p) => ({
      user: makeUser({ moduleKey: p.moduleKey, level: "Not allowed", permissions: grant(p.resource, p.action, false), adminAccess: true, where }),
      company: companyOn, expected: true,
    }))).toEqual([]);
  });

  it("module switched off for the company: denied — for a company admin and an explicit grant too", () => {
    expect(check(MODULE_PAIRS, (p) => ({
      user: makeUser({ moduleKey: p.moduleKey, level: "Full access", permissions: grant(p.resource, p.action, true), adminAccess: true, where }),
      // Legal can't be on without Contract Management (it switches clients on), so switching clients off means no Legal either.
      company: { _id: COMPANY_ID, modules: { ...ALL_MODULES_ON, [p.moduleKey]: false, ...(p.moduleKey === 'clients' ? { legal: false } : {}) } },
      expected: false,
    }))).toEqual([]);
  });
});

describe("rights not tied to a module (users, dashboard, SMS, email…)", () => {
  const pairs = PAIRS.filter((p) => !p.moduleKey && p.resource !== "companySettings");

  it("nothing ticked: view/export only", () => {
    expect(check(pairs, (p) => ({ user: makeUser({}), company: companyOn, expected: isRead(p.action) }))).toEqual([]);
  });
  it("ticked: allowed; unticked: denied; company admin: allowed", () => {
    expect(check(pairs, (p) => ({ user: makeUser({ permissions: grant(p.resource, p.action, true) }), company: companyOn, expected: true }))).toEqual([]);
    expect(check(pairs, (p) => ({ user: makeUser({ permissions: grant(p.resource, p.action, false) }), company: companyOn, expected: false }))).toEqual([]);
    expect(check(pairs, (p) => ({ user: makeUser({ adminAccess: true, permissions: grant(p.resource, p.action, false) }), company: companyOn, expected: true }))).toEqual([]);
  });
  it("company settings follow the setup flags, on both sides", () => {
    const user = { ...makeUser({}), setupAccess: true };
    for (const action of ["view", "update"]) {
      expect(decide(user, companyOn, null, "companySettings", action)).toEqual({ server: true, client: true });
      expect(decide(makeUser({}), companyOn, null, "companySettings", action)).toEqual({ server: false, client: false });
    }
  });
});

describe("locking users (users.lock follows users.update unless set itself)", () => {
  const lock = (permissions) => decide(makeUser({ permissions }), companyOn, null, "users", "lock");
  it("lock ticked → allowed", () => expect(lock({ users: { lock: true } })).toEqual({ server: true, client: true }));
  it("update ticked, lock never set → allowed", () => expect(lock({ users: { update: true } })).toEqual({ server: true, client: true }));
  it("update ticked, lock unticked → denied", () => expect(lock({ users: { update: true, lock: false } })).toEqual({ server: false, client: false }));
  it("neither → denied; company admin → allowed even with lock unticked", () => {
    expect(lock({})).toEqual({ server: false, client: false });
    const admin = makeUser({ adminAccess: true, permissions: { users: { lock: false } } });
    expect(decide(admin, companyOn, null, "users", "lock")).toEqual({ server: true, client: true });
  });
});

describe("client/server parity on edge inputs", () => {
  it("raw camelCase actions and alias words resolve the same way", () => {
    const user = makeUser({ moduleKey: "accounts", level: "View only", permissions: { expenses: { approveHighValue: true }, journals: { process: true } } });
    for (const [resource, action] of [["expenses", "approveHighValue"], ["journals", "post"], ["journals", "process"], ["journals", "cancel-reversal"]]) {
      const { server, client } = decide(user, companyOn, "accounts", resource, action);
      expect(client).toBe(server);
    }
  });

  it("a legacy flat key still counts when the nested map exists but lacks the action", () => {
    const user = makeUser({ moduleKey: "propertyManagement", level: "View only", permissions: { receipts: { view: true }, reverse_receipt: true } });
    expect(decide(user, companyOn, "propertyManagement", "receipts", "reverse")).toEqual({ server: true, client: true });
  });

  it("module level on the user record is used when the assignment doesn't set that module", () => {
    const user = { ...makeUser({ moduleKey: "accounts", level: "Full access" }), moduleAccess: { propertyMgmt: "Full access" } };
    expect(decide(user, companyOn, "propertyManagement", "tenants", "create")).toEqual({ server: true, client: true });
  });

  it("system admin passes everything on both sides", () => {
    const user = { ...makeUser({ moduleKey: "hr", level: "Not allowed" }), isSystemAdmin: true };
    expect(decide(user, companyOn, "hr", "hrPayroll", "run")).toEqual({ server: true, client: true });
  });
});
