// The global write guard steps aside for prefixes marked selfChecked — that is only safe while every write
// route mounted there really runs its own permission check. This test reads server.js + the route files
// and fails the moment a new unchecked write route is added under a selfChecked prefix. It also checks that
// every resource/action a route checks can actually be granted in the user editor (both catalogues), and
// that the role presets stay in step with the catalogue.
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { describe, it, expect, vi } from "vitest";
import { RULES, CONTAINS_RULES, enforceRoutePermissions } from "./routePermissionGuard.js";
import { ACCESS_MATRIX } from "./accessMatrix.js";
import { normalizeAction } from "./permissionControl.js";
import { ACCESS_SECTIONS } from "../../MilikClient/src/utils/accessMatrix.js";
import { MODULE_ROLE_PRESETS } from "../../MilikClient/src/utils/moduleRolePresets.js";
import { createTestCompany, createTestUser } from "../test/factories.js";

const API = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const serverSrc = fs.readFileSync(path.join(API, "server.js"), "utf8");
const imports = Object.fromEntries([...serverSrc.matchAll(/import\s+(\w+)\s+from\s+"(\.[^"]+)"/g)].map((m) => [m[1], m[2]]));
const mounts = [...serverSrc.matchAll(/app\.use\(\s*"(\/api[^"]*)",([^)]*)\)/g)]
  .map((m) => ({ prefix: m[1], file: imports[m[2].split(",").map((x) => x.trim()).filter(Boolean).pop()] }))
  .filter((m) => m.file)
  .map((m) => ({ ...m, file: path.resolve(API, m.file) }));

// Index of the ")" closing the "(" at openIdx — skips strings and line comments.
const findClose = (src, openIdx) => {
  let depth = 0;
  let quote = null;
  for (let i = openIdx; i < src.length; i++) {
    const c = src[i];
    if (quote) { if (c === "\\") i++; else if (c === quote) quote = null; continue; }
    if (c === '"' || c === "'" || c === "`") { quote = c; continue; }
    if (c === "/" && src[i + 1] === "/") { i = src.indexOf("\n", i); continue; }
    if (c === "(") depth++;
    if (c === ")" && --depth === 0) return i;
  }
  return -1;
};

const parseRouteFile = (file) => {
  const src = fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
  // top-level `const name = …` statements: the line plus any indented / closing continuation lines
  const lines = src.split("\n");
  const topLevelConsts = [];
  lines.forEach((line, i) => {
    const m = /^const\s+(\w+)\s*=/.exec(line);
    if (!m) return;
    let text = line;
    for (let j = i + 1; j < lines.length && /^(\s|[)\]}])/.test(lines[j]) && lines[j].trim(); j++) text += `\n${lines[j]}`;
    topLevelConsts.push({ name: m[1], text });
  });
  // identifiers defined in this file that perform (or wrap) a permission check
  const checkers = new Set(["verifyAdmin", "verifySuperAdmin", "requireCompanyPermission"]);
  for (let pass = 0; pass < 3; pass++) {
    for (const { name, text } of topLevelConsts) {
      if ([...checkers].some((c) => new RegExp(`\\b${c}\\b`).test(text))) checkers.add(name);
    }
  }
  const routes = [];
  for (const m of src.matchAll(/router\.(get|post|put|patch|delete)\(\s*(["'`])([^"'`]+)\2/g)) {
    const open = src.indexOf("(", m.index);
    const body = src.slice(open, findClose(src, open));
    const checked = [...checkers].some((c) => new RegExp(`\\b${c}\\b`).test(body));
    routes.push({ method: m[1].toUpperCase(), path: m[3], checked });
  }
  return { src, routes };
};

describe("selfChecked guard rules", () => {
  const selfChecked = [...RULES, ...CONTAINS_RULES].filter((r) => r.selfChecked && r.prefix);

  it("every write route under a selfChecked prefix runs its own permission check", () => {
    const unchecked = [];
    for (const rule of selfChecked) {
      const owners = mounts.filter((m) => m.prefix === rule.prefix || m.prefix.startsWith(`${rule.prefix}/`) || rule.prefix.startsWith(`${m.prefix}/`));
      expect(owners.length, `no router mounted for ${rule.prefix}`).toBeGreaterThan(0);
      for (const { prefix, file } of owners) {
        const { src, routes } = parseRouteFile(file);
        // a sub-router or router.route() chain would hide routes from this scan
        expect(/router\.route\(|router\.use\(\s*["'`]/.test(src), `${file} uses router.route/sub-routers`).toBe(false);
        for (const r of routes) {
          if (r.method === "GET") continue;
          const full = `${prefix}${r.path === "/" ? "" : r.path}`;
          if (!full.startsWith(rule.prefix)) continue;
          if (!r.checked) unchecked.push(`${r.method} ${full}`);
        }
      }
    }
    expect(unchecked).toEqual([]);
  });

  it("the take-on-balance rule only covers the tenant take-on", () => {
    const rule = CONTAINS_RULES.find((r) => r.contains === "/take-on-balance");
    expect(rule.within).toBe("/api/tenant-invoices/");
  });
});

describe("every permission a route checks can be granted in the user editor", () => {
  const server = new Map(ACCESS_MATRIX.map((d) => [d.resource, d]));
  const client = new Set(ACCESS_SECTIONS.flatMap((s) => s.permissions.map((p) => `${p.resource}.${p.action}|${p.moduleKey || null}`)));
  const declared = (resource, action, moduleKey) => {
    const ok = (a) => server.get(resource)?.actions.includes(a)
      && (server.get(resource).moduleKey || null) === (moduleKey || null)
      && client.has(`${resource}.${a}|${moduleKey || null}`);
    return ok(action) || ok(normalizeAction(action));
  };

  it("literal requireCompanyPermission calls and can(\"x\") helpers", () => {
    const missing = new Set();
    for (const { file } of mounts) {
      const src = fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
      const helpers = {};
      for (const m of src.matchAll(/const\s+(\w+)\s*=\s*\(\s*\w+[^)]*\)\s*=>\s*requireCompanyPermission\(\s*["']([^"']+)["']\s*,\s*\w+\s*,\s*(?:["']([^"']*)["']|null)\s*\)/g)) {
        helpers[m[1]] = { resource: m[2], moduleKey: m[3] || null };
      }
      const checks = [];
      for (const [name, h] of Object.entries(helpers)) {
        for (const c of src.matchAll(new RegExp(`\\b${name}\\(\\s*["']([^"']+)["']\\s*\\)`, "g"))) checks.push({ ...h, action: c[1] });
      }
      for (const c of src.matchAll(/requireCompanyPermission\(\s*["']([^"']+)["']\s*,\s*["']([^"']+)["']\s*(?:,\s*(?:["']([^"']*)["']|null))?\s*\)/g)) {
        checks.push({ resource: c[1], action: c[2], moduleKey: c[3] || null });
      }
      for (const { resource, action, moduleKey } of checks) {
        // company settings are judged by the setup flags, not a tick box
        if (resource === "companySettings") continue;
        if (!declared(resource, action, moduleKey)) missing.add(`${resource}.${action} (${moduleKey}) in ${path.relative(API, file)}`);
      }
    }
    expect([...missing].sort()).toEqual([]);
  });
});

describe("role presets", () => {
  const catalogue = ACCESS_SECTIONS.flatMap((s) => s.permissions);
  it("cover the whole module catalogue, and every role grant exists in it", () => {
    const problems = [];
    for (const [moduleKey, preset] of Object.entries(MODULE_ROLE_PRESETS)) {
      const expected = catalogue.filter((p) => p.moduleKey === moduleKey).map((p) => `${p.resource}.${p.action}`).sort();
      expect(preset.allPermissions.map((p) => `${p.resource}.${p.action}`).sort()).toEqual(expected);
      for (const [roleKey, role] of Object.entries(preset.roles)) {
        for (const g of role.grants) if (!expected.includes(`${g.resource}.${g.action}`)) problems.push(`${moduleKey}.${roleKey}: ${g.resource}.${g.action}`);
      }
    }
    expect(problems).toEqual([]);
  });
  it("the Sales Accountant confirms payments and raises invoices", () => {
    const grants = MODULE_ROLE_PRESETS.propertySale.roles.salesAccountant.grants.map((g) => `${g.resource}.${g.action}`);
    expect(grants).toEqual(expect.arrayContaining(["sale-payments.process", "sale-invoices.view", "sale-invoices.create"]));
  });
});

describe("guard behaviour", () => {
  const run = async ({ user, method, path: p, company }) => {
    const next = vi.fn();
    await enforceRoutePermissions(
      { baseUrl: "/api", path: p, method, params: {}, query: {}, body: {}, headers: { "x-active-company-id": String(company._id) }, user },
      {},
      next,
    );
    const arg = next.mock.calls[0]?.[0];
    return arg ? { denied: true, message: arg.message } : { denied: false };
  };
  const clerk = async (company, permissions = {}) => {
    const user = await createTestUser({ company, adminAccess: false });
    user.moduleAccess = { propertyMgmt: "View only", accounts: "View only", humanResource: "View only" };
    user.permissions = permissions;
    user.id = String(user._id);
    return user;
  };

  it("defers to the route's own check on selfChecked prefixes (unit photo upload needs units.update, not units.create)", async () => {
    const company = await createTestCompany();
    const user = await clerk(company, { units: { update: true } });
    expect(await run({ user, company, method: "POST", path: "/units/64b000000000000000000001/images" })).toEqual({ denied: false });
    expect(await run({ user, company, method: "POST", path: "/hr/departments" })).toEqual({ denied: false });
  });

  it("vendor take-on is no longer judged as the tenant takeOnBalances right", async () => {
    const company = await createTestCompany();
    const user = await clerk(company, { vendorTakeOnBalances: { create: true } });
    expect(await run({ user, company, method: "POST", path: "/expense-requisitions/take-on-balance" })).toEqual({ denied: false });
  });

  it("every ledger write needs ledger.repair (the right the editor grants)", async () => {
    const company = await createTestCompany();
    const without = await clerk(company);
    const withRepair = await clerk(company, { ledger: { repair: true } });
    const p = "/ledger/repair/reverse-correction/abc";
    expect(await run({ user: without, company, method: "POST", path: p })).toMatchObject({ denied: true, message: expect.stringMatching(/ledger\.repair/) });
    expect(await run({ user: withRepair, company, method: "POST", path: p })).toEqual({ denied: false });
  });

  it("a View-only user can mark notifications read, but still not delete them", async () => {
    const company = await createTestCompany();
    const user = await clerk(company);
    expect(await run({ user, company, method: "PUT", path: "/notifications/read-all" })).toEqual({ denied: false });
    expect(await run({ user, company, method: "DELETE", path: "/notifications/64b000000000000000000001" })).toMatchObject({ denied: true });
  });

  it("toggle-lock: lock ticked, or update ticked with lock unset → allowed; update ticked + lock unticked → denied", async () => {
    const company = await createTestCompany();
    const target = await createTestUser({ company });
    const p = `/users/${String(target._id)}/toggle-lock`;
    expect(await run({ user: await clerk(company, { users: { lock: true } }), company, method: "PATCH", path: p })).toEqual({ denied: false });
    expect(await run({ user: await clerk(company, { users: { update: true } }), company, method: "PATCH", path: p })).toEqual({ denied: false });
    expect(await run({ user: await clerk(company, { users: { update: true, lock: false } }), company, method: "PATCH", path: p }))
      .toMatchObject({ denied: true, message: expect.stringMatching(/users\.lock/) });
  });

  it("still enforces non-selfChecked prefixes (users)", async () => {
    const company = await createTestCompany();
    const user = await clerk(company);
    const other = await createTestUser({ company });
    expect(await run({ user, company, method: "DELETE", path: `/users/${String(other._id)}` })).toMatchObject({ denied: true, message: expect.stringMatching(/users\.delete/) });
  });
});
