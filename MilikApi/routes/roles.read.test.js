// GET /api/roles returns every role's full permission map, so it is limited to people who manage access.
import { describe, it, expect } from "vitest";
import { callController } from "../test/callController.js";
import { createTestCompany, createTestUser } from "../test/factories.js";
import Role from "../models/Role.js";
import rolesRouter from "./roles.js";

// Runs the GET / route's own stack after verifyUser (auth is not under test here).
const listRoles = (req, res, next) => {
  const layer = rolesRouter.stack.find((l) => l.route?.path === "/" && l.route.methods.get);
  const handlers = layer.route.stack.slice(1).map((l) => l.handle);
  const step = (i, err) => (err || i >= handlers.length ? next(err) : handlers[i](req, res, (e) => step(i + 1, e)));
  return step(0);
};

const plainUser = async (company, permissions = {}) => ({
  ...(await createTestUser({ company, adminAccess: false })),
  permissions,
});

const seed = async () => {
  const company = await createTestCompany();
  await Role.create({ business: company._id, name: "Cashier", permissions: { receipts: { create: true } } });
  return company;
};

describe("GET /api/roles", () => {
  it("rejects a plain user without user-management rights", async () => {
    const company = await seed();
    const res = await callController(listRoles, { user: await plainUser(company) });
    expect(res.statusCode).toBe(403);
  });

  it("rejects a user whose users.view is explicitly false", async () => {
    const company = await seed();
    const res = await callController(listRoles, { user: await plainUser(company, { users: { view: false } }) });
    expect(res.statusCode).toBe(403);
  });

  it("lets a users.update holder list roles (role picker in Add/Edit User)", async () => {
    const company = await seed();
    const res = await callController(listRoles, { user: await plainUser(company, { users: { update: true } }) });
    expect(res.statusCode).toBe(200);
    expect(res.payload.map((r) => r.name)).toEqual(["Cashier"]);
  });

  it("lets an explicit users.view holder, a company admin and a setupAccess user list roles", async () => {
    const company = await seed();
    for (const user of [
      await plainUser(company, { users: { view: true } }),
      await createTestUser({ company }),
      { ...(await plainUser(company)), setupAccess: true },
    ]) {
      expect((await callController(listRoles, { user })).statusCode).toBe(200);
    }
  });

  it("rejects listing another company's roles", async () => {
    const mine = await seed();
    const other = await seed();
    const res = await callController(listRoles, { user: await plainUser(mine, { users: { update: true } }), query: { company: String(other._id) } });
    expect(res.statusCode === 403 || res.payload?.every?.((r) => String(r.business) === String(mine._id))).toBe(true);
  });
});
