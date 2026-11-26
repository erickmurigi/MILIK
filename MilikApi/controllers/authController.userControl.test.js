// Regression test: "User control" on the Add User form is explicitly labeled "unchecked blocks
// this user from signing in" (AddUsers.jsx), and the field existed on the model and was sent by
// the form, but loginUser() never actually checked it — an admin unchecking it believed the user
// was blocked, when they could still sign in normally. Fixed alongside the two other login-equivalent
// checks (startViewAs, completeChallengeLogin) that make the same "can this account sign in" decision.
import { describe, it, expect } from "vitest";
import { callController } from "../test/callController.js";
import { createTestUser } from "../test/factories.js";
import { loginUser } from "./authController.js";

const PASSWORD = "Test-Password-123";
// createTestUser()'s return value doesn't include email, so each test supplies and tracks its own.
const uniqueEmail = (tag) => `${tag}.${Date.now()}.${Math.random().toString(36).slice(2)}@milik.test`;

describe("loginUser respects userControl", () => {
  it("refuses to sign in a user with userControl: false", async () => {
    const email = uniqueEmail("blocked");
    await createTestUser({ email, userControl: false });
    await expect(
      callController(loginUser, { body: { email, password: PASSWORD } })
    ).rejects.toThrow(/access has been disabled/i);
  });

  it("still signs in a normal user (userControl defaults true)", async () => {
    const email = uniqueEmail("normal");
    await createTestUser({ email });
    const { statusCode, payload } = await callController(loginUser, {
      body: { email, password: PASSWORD },
    });
    expect(statusCode).toBe(200);
    expect(payload?.token || payload?.user).toBeTruthy();
  });
});
