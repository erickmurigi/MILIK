import { describe, it, expect, vi } from "vitest";
import { callController } from "../test/callController.js";
import { routeHandler } from "../test/routeHandler.js";
import { createTestCompany, createTestUser } from "../test/factories.js";
import User from "../models/User.js";

vi.mock("../utils/onboardingMailer.js", () => ({ sendUserOnboardingEmail: vi.fn(async () => {}) }));
const { default: usersRouter } = await import("./user.js");

const del = routeHandler(usersRouter, "delete", "/:id");
const lock = routeHandler(usersRouter, "patch", "/:id/toggle-lock");
const reset = routeHandler(usersRouter, "post", "/:id/reset-password");

describe("company admins and users who also work elsewhere", () => {
  it("can delete/lock/reset their own company's users, but not a user who also belongs to another company", async () => {
    const [a, b] = await Promise.all([createTestCompany(), createTestCompany()]);
    const adminA = await createTestUser({ company: a, adminAccess: true });
    const caller = { ...adminA.toObject?.() ?? adminA, id: String(adminA._id) };
    const local = await createTestUser({ company: a });
    const consultant = await createTestUser({ company: a });
    await User.updateOne({ _id: consultant._id }, { $set: { accessibleCompanies: [a._id, b._id], companyAssignments: [{ company: a._id }, { company: b._id }] } });

    for (const route of [lock, reset, del]) {
      const refused = await callController(route, { user: caller, params: { id: String(consultant._id) } });
      expect(refused.statusCode).toBe(403);
    }
    expect(await User.exists({ _id: consultant._id })).toBeTruthy();
    expect((await User.findById(consultant._id).lean()).locked).not.toBe(true);

    const locked = await callController(lock, { user: caller, params: { id: String(local._id) } });
    expect(locked.statusCode).toBe(200);
    const deleted = await callController(del, { user: caller, params: { id: String(local._id) } });
    expect(deleted.statusCode).toBe(200);
  });
});
