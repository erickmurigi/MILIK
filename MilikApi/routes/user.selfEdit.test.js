// A user without the users.update right may save their own personal details, but never their access:
// before Nov 2026 anyone could PUT /api/users/<own id> with moduleAccess/permissions and grant themselves
// Full access, because the app-level permission guard never ran.
import { describe, it, expect } from "vitest";
import { callController } from "../test/callController.js";
import { routeHandler } from "../test/routeHandler.js";
import { createTestCompany, createTestUser } from "../test/factories.js";
import User from "../models/User.js";
import usersRouter from "./user.js";

const updateUser = routeHandler(usersRouter, "put", "/:id");

const clerkOf = async (company) => {
  const user = await createTestUser({ company, adminAccess: false });
  await User.updateOne({ _id: user._id }, { $set: { moduleAccess: { propertyMgmt: "View only" }, permissions: { receipts: { view: true } } } });
  const fresh = await User.findById(user._id).lean();
  return { ...fresh, id: String(fresh._id) };
};

describe("PUT /api/users/:id self-edit", () => {
  it("saves personal details but ignores access fields for a user without users.update", async () => {
    const company = await createTestCompany();
    const clerk = await clerkOf(company);

    const res = await callController(updateUser, {
      user: clerk,
      params: { id: clerk.id },
      body: {
        phoneNumber: "0711222333",
        moduleAccess: { propertyMgmt: "Full access", accounts: "Full access" },
        permissions: { receipts: { delete: true, reverse: true }, users: { update: true } },
        rights: ["everything"],
      },
    });
    expect(res.statusCode).toBe(200);

    const after = await User.findById(clerk._id).lean();
    expect(after.phoneNumber).toBe("0711222333");
    expect(after.moduleAccess.propertyMgmt).toBe("View only");
    expect(after.permissions?.receipts?.delete).not.toBe(true);
    expect(after.permissions?.users?.update).not.toBe(true);
  });

  it("refuses to edit someone else without users.update", async () => {
    const company = await createTestCompany();
    const clerk = await clerkOf(company);
    const colleague = await createTestUser({ company, adminAccess: false });
    const res = await callController(updateUser, { user: clerk, params: { id: String(colleague._id) }, body: { password: "hijacked-123" } });
    expect(res.statusCode).toBe(403);
  });

  it("still lets an admin change another user's access", async () => {
    const company = await createTestCompany();
    const admin = await createTestUser({ company });
    const clerk = await clerkOf(company);
    const res = await callController(updateUser, {
      user: { ...admin.toObject?.() ?? admin, id: String(admin._id) },
      params: { id: clerk.id },
      body: { moduleAccess: { propertyMgmt: "Full access" } },
    });
    expect(res.statusCode).toBe(200);
    expect((await User.findById(clerk._id).lean()).moduleAccess.propertyMgmt).toBe("Full access");
  });
});
