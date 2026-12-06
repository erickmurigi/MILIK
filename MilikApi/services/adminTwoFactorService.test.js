import { describe, it, expect } from "vitest";
import User from "../models/User.js";
import AdminSecurity from "../models/AdminSecurity.js";
import AuditLog from "../models/AuditLog.js";
import { callController } from "../test/callController.js";
import { createTestCompany } from "../test/factories.js";
import { loginUser, twoFactorSetup, twoFactorEnable, twoFactorVerify } from "../controllers/authController.js";
import {
  base32Encode, totpAt, matchTotp, requireStepUp, stepUpSessionKey, TOTP_PERIOD_S,
} from "./adminTwoFactorService.js";

const stepNow = () => Math.floor(Date.now() / 1000 / TOTP_PERIOD_S);
// each test pins its own starting step so a 30s boundary mid-test can't make it flaky
let s0 = 0;
const codeNow = (secret, offset = 0) => totpAt(secret, s0 + offset);

describe("TOTP", () => {
  it("matches the RFC 6238 reference value", () => {
    const secret = base32Encode(Buffer.from("12345678901234567890"));
    expect(secret).toBe("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
    // RFC 6238 SHA1 vector: T=59s -> 94287082 (6-digit form is the last 6)
    expect(totpAt(secret, Math.floor(59 / 30))).toBe("287082");
    expect(totpAt(secret, Math.floor(1111111109 / 30))).toBe("081804");
  });

  it("accepts one step of clock drift and refuses a replayed step", () => {
    const secret = base32Encode(Buffer.from("abcdefghijabcdefghij"));
    const now = Date.now();
    const step = Math.floor(now / 1000 / 30);
    expect(matchTotp(secret, totpAt(secret, step - 1), { now })).toBe(step - 1);
    expect(matchTotp(secret, totpAt(secret, step + 2), { now })).toBeNull();
    expect(matchTotp(secret, totpAt(secret, step), { now, lastUsedStep: step })).toBeNull();
  });
});

const seedAdmin = async () => {
  const company = await createTestCompany();
  const email = `boss.${Date.now()}${Math.random().toString(36).slice(2, 6)}@milik.test`;
  await User.create({
    surname: "Milik", otherNames: "Admin", idNumber: `ID-${email}`, phoneNumber: "+254700000001",
    email, profile: "Administrator", password: "Admin-Password-1", company: company._id, superAdminAccess: true,
  });
  return { email, password: "Admin-Password-1" };
};

const login = (body) => callController(loginUser, { body, headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0) Chrome/130" } });

describe("Milik admin sign-in with two-factor", () => {
  it("forces setup, then trusts the device, then asks for a code on a new device", async () => {
    const { email, password } = await seedAdmin();
    s0 = stepNow();

    const first = await login({ email, password });
    expect(first.payload.twoFactor).toBe("setup");
    expect(first.payload.token).toBeUndefined();

    const setup = await callController(twoFactorSetup, { body: { challengeToken: first.payload.challengeToken } });
    expect(setup.payload.qrDataUrl).toMatch(/^data:image\/png;base64,/);
    expect(setup.payload.otpauthUrl).toContain("issuer=Milik");

    const enabled = await callController(twoFactorEnable, {
      body: { challengeToken: first.payload.challengeToken, code: codeNow(setup.payload.secret), trustDevice: true },
      headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0) Chrome/130" },
    });
    expect(enabled.payload.token).toBeTruthy();
    expect(enabled.payload.recoveryCodes).toHaveLength(10);
    expect(enabled.payload.deviceToken).toBeTruthy();
    const stored = await AdminSecurity.findOne({ email }).lean();
    expect(stored.totpSecret).not.toContain(setup.payload.secret); // encrypted at rest
    expect(stored.trustedDevices[0].label).toBe("Chrome on Windows");

    // trusted browser: straight in
    const trusted = await login({ email, password, deviceToken: enabled.payload.deviceToken });
    expect(trusted.payload.token).toBeTruthy();
    expect(trusted.payload.twoFactor).toBeUndefined();

    // another browser: code needed; the code just used can't be replayed, the next one works
    const other = await login({ email, password });
    expect(other.payload.twoFactor).toBe("verify");
    await expect(callController(twoFactorVerify, { body: { challengeToken: other.payload.challengeToken, code: codeNow(setup.payload.secret) } }))
      .rejects.toMatchObject({ status: 401 });
    const ok = await callController(twoFactorVerify, { body: { challengeToken: other.payload.challengeToken, code: codeNow(setup.payload.secret, 1) } });
    expect(ok.payload.token).toBeTruthy();
    expect(ok.payload.deviceToken).toBeNull();

    // a challenge signs in once
    await expect(callController(twoFactorVerify, { body: { challengeToken: other.payload.challengeToken, code: codeNow(setup.payload.secret, 1) } }))
      .rejects.toMatchObject({ status: 401 });

    // a recovery code works exactly once
    const lost = await login({ email, password });
    const code = enabled.payload.recoveryCodes[0];
    const viaRecovery = await callController(twoFactorVerify, { body: { challengeToken: lost.payload.challengeToken, recoveryCode: code.toUpperCase() } });
    expect(viaRecovery.payload.usedRecoveryCode).toBe(true);
    const again = await login({ email, password });
    await expect(callController(twoFactorVerify, { body: { challengeToken: again.payload.challengeToken, recoveryCode: code } }))
      .rejects.toMatchObject({ status: 401 });
  });

  it("ends the sign-in step after 5 wrong codes", async () => {
    const { email, password } = await seedAdmin();
    s0 = stepNow();
    const first = await login({ email, password });
    const setup = await callController(twoFactorSetup, { body: { challengeToken: first.payload.challengeToken } });
    await callController(twoFactorEnable, { body: { challengeToken: first.payload.challengeToken, code: codeNow(setup.payload.secret) } });

    const next = await login({ email, password });
    // setup used 1 attempt on the earlier challenge; this fresh one allows 5
    for (let i = 0; i < 5; i += 1) {
      await expect(callController(twoFactorVerify, { body: { challengeToken: next.payload.challengeToken, code: "000000" } }))
        .rejects.toMatchObject({ status: 401 });
    }
    await expect(callController(twoFactorVerify, { body: { challengeToken: next.payload.challengeToken, code: codeNow(setup.payload.secret, 1) } }))
      .rejects.toThrow(/Too many wrong codes/);
  });

  it("never asks company users for a code", async () => {
    const company = await createTestCompany();
    await User.create({
      surname: "Plain", otherNames: "User", idNumber: "ID-plain", phoneNumber: "+254700000002",
      email: "plain.user@milik.test", profile: "Administrator", password: "Plain-Password-1", company: company._id, adminAccess: true,
    });
    const res = await login({ email: "plain.user@milik.test", password: "Plain-Password-1" });
    expect(res.payload.token).toBeTruthy();
    expect(res.payload.twoFactor).toBeUndefined();
  });
});

describe("setup screen asking twice", () => {
  it("hands out one secret per sign-in, so the phone and server always agree; setup isn't a code attempt", async () => {
    const { email, password } = await seedAdmin();
    s0 = stepNow();
    const provider = await createTestCompany({ isLicenceProvider: true });
    const first = await login({ email, password });
    const body = { challengeToken: first.payload.challengeToken };

    // React dev mode runs the effect twice: both requests land together
    const [a, b] = await Promise.all([callController(twoFactorSetup, { body }), callController(twoFactorSetup, { body })]);
    expect(a.payload.secret).toBe(b.payload.secret);
    const again = await callController(twoFactorSetup, { body });
    expect(again.payload.secret).toBe(a.payload.secret);

    // a wrong code is recorded under the licence provider, and doesn't burn the challenge
    await expect(callController(twoFactorEnable, { body: { ...body, code: "000000" } })).rejects.toMatchObject({ status: 401 });
    expect(await AuditLog.exists({ company: provider._id, action: "auth.2fa_failed" })).toBeTruthy();

    const ok = await callController(twoFactorEnable, { body: { ...body, code: codeNow(a.payload.secret) } });
    expect(ok.payload.token).toBeTruthy();
  });
});

describe("requireStepUp", () => {
  const run = (user) => new Promise((resolve) => requireStepUp({ user }, {}, (err) => resolve(err || null)));

  it("asks a Milik admin for a code until one is confirmed, and lets others through", async () => {
    const email = "stepup@milik.test";
    const err = await run({ email, isSystemAdmin: true });
    expect(err.status).toBe(403);
    expect(err.data.code).toBe("STEP_UP_REQUIRED");

    const session = { id: "admin1", iat: 1700000000, email, isSystemAdmin: true };
    await AdminSecurity.create({ email, stepUpUntil: new Date(Date.now() + 60_000), stepUpSession: stepUpSessionKey(session) });
    expect(await run(session)).toBeNull();
    // the same admin signed in elsewhere (another token) still has to confirm a code
    expect((await run({ ...session, iat: 1700000500 })).data.code).toBe("STEP_UP_REQUIRED");
    expect(await run({ email: "someone@co.test", adminAccess: true })).toBeNull();
  });
});
