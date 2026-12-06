// Two-factor authentication for Milik admins: authenticator-app codes (RFC 6238 TOTP, the
// standard Google/Microsoft Authenticator use), one-time recovery codes, 30-day trusted
// devices, and a 10-minute "step-up" re-confirmation before dangerous actions.
//
// Company users are never asked for a code. MILIK_ADMIN_2FA=off on the server switches the
// whole thing off — the break-glass for an admin who has lost both phone and recovery codes.
import crypto from "crypto";
import jwt from "jsonwebtoken";
import AdminSecurity from "../models/AdminSecurity.js";
import { encryptStoredSecret, decryptStoredSecret } from "../utils/smtpMailer.js";
import { isSystemAdminUser } from "../utils/permissionControl.js";
import { createError } from "../utils/error.js";

export const TOTP_PERIOD_S = 30;
const TOTP_DIGITS = 6;
const TOTP_WINDOW = 1; // accept the previous/next 30s step for phone clock drift
export const TRUST_DAYS = 30;
export const STEP_UP_MINUTES = 10;
const CHALLENGE_MINUTES = 10;
const MAX_CHALLENGE_ATTEMPTS = 5;
const RECOVERY_CODE_COUNT = 10;
const ISSUER = "Milik";
const DAY_MS = 24 * 60 * 60 * 1000;

export const isTwoFactorEnforced = () => String(process.env.MILIK_ADMIN_2FA || "").trim().toLowerCase() !== "off";

const sha256 = (value) => crypto.createHash("sha256").update(String(value)).digest("hex");
const normalizeEmail = (email) => String(email || "").trim().toLowerCase();
const jwtSecret = () => {
  if (!process.env.JWT_SECRET) throw new Error("JWT_SECRET environment variable is required");
  return process.env.JWT_SECRET;
};

// ── base32 (RFC 4648) — authenticator apps take the secret in this form ──
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export const base32Encode = (buf) => {
  let bits = 0, value = 0, out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
};
export const base32Decode = (str) => {
  const clean = String(str || "").toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0, value = 0;
  const out = [];
  for (const ch of clean) {
    value = (value << 5) | B32.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
};

// ── TOTP ──
export const totpAt = (secretB32, step) => {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const hmac = crypto.createHmac("sha1", base32Decode(secretB32)).update(counter).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary = ((hmac[offset] & 0x7f) << 24) | (hmac[offset + 1] << 16) | (hmac[offset + 2] << 8) | hmac[offset + 3];
  return String(binary % 10 ** TOTP_DIGITS).padStart(TOTP_DIGITS, "0");
};

const currentStep = (now = Date.now()) => Math.floor(now / 1000 / TOTP_PERIOD_S);

/** The matched time step, or null. A step at or before lastUsedStep is a replay and fails. */
export const matchTotp = (secretB32, code, { now = Date.now(), lastUsedStep = 0 } = {}) => {
  const clean = String(code || "").replace(/\D/g, "");
  if (clean.length !== TOTP_DIGITS || !secretB32) return null;
  const step = currentStep(now);
  for (let s = step - TOTP_WINDOW; s <= step + TOTP_WINDOW; s += 1) {
    if (s <= lastUsedStep) continue;
    const expected = totpAt(secretB32, s);
    if (crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(clean))) return s;
  }
  return null;
};

export const generateSecret = () => base32Encode(crypto.randomBytes(20));

export const buildOtpAuthUrl = (email, secretB32) =>
  `otpauth://totp/${encodeURIComponent(`${ISSUER}:${email}`)}?secret=${secretB32}&issuer=${ISSUER}&algorithm=SHA1&digits=${TOTP_DIGITS}&period=${TOTP_PERIOD_S}`;

// ── recovery codes: shown once, stored hashed ──
const normalizeRecoveryCode = (code) => String(code || "").toLowerCase().replace(/[^a-z0-9]/g, "");
export const generateRecoveryCodes = () => {
  const codes = Array.from({ length: RECOVERY_CODE_COUNT }, () => {
    const raw = base32Encode(crypto.randomBytes(5)).toLowerCase().slice(0, 8);
    return `${raw.slice(0, 4)}-${raw.slice(4)}`;
  });
  return { codes, stored: codes.map((c) => ({ hash: sha256(normalizeRecoveryCode(c)), usedAt: null })) };
};

// ── the record ──
export const getAdminSecurity = (email) => AdminSecurity.findOne({ email: normalizeEmail(email) });

const ensureAdminSecurity = async (email) =>
  AdminSecurity.findOneAndUpdate(
    { email: normalizeEmail(email) },
    { $setOnInsert: { email: normalizeEmail(email) } },
    { new: true, upsert: true }
  );

export const isEnrolled = (doc) => Boolean(doc?.totpSecret);

/**
 * Checks a 6-digit code or a recovery code against an enrolled record and consumes it
 * (moves the replay guard / marks the recovery code used). Returns "totp", "recovery" or null.
 */
export const consumeSecondFactor = async (doc, { code, recoveryCode }, now = Date.now()) => {
  if (!isEnrolled(doc)) return null;
  if (code) {
    const step = matchTotp(decryptStoredSecret(doc.totpSecret), code, { now, lastUsedStep: doc.lastUsedStep || 0 });
    if (step == null) return null;
    // conditional write: two requests racing with the same code can't both win
    const res = await AdminSecurity.updateOne({ _id: doc._id, lastUsedStep: { $lt: step } }, { $set: { lastUsedStep: step } });
    return res.modifiedCount ? "totp" : null;
  }
  if (recoveryCode) {
    const hash = sha256(normalizeRecoveryCode(recoveryCode));
    const res = await AdminSecurity.updateOne(
      { _id: doc._id, recoveryCodes: { $elemMatch: { hash, usedAt: null } } },
      { $set: { "recoveryCodes.$.usedAt": new Date(now) } }
    );
    return res.modifiedCount ? "recovery" : null;
  }
  return null;
};

// ── trusted devices ──
export const findTrustedDevice = (doc, deviceToken, now = Date.now()) => {
  if (!deviceToken || !doc?.trustedDevices?.length) return null;
  const hash = sha256(deviceToken);
  return doc.trustedDevices.find((d) => d.tokenHash === hash && new Date(d.expiresAt).getTime() > now) || null;
};

export const touchTrustedDevice = (doc, device, ip) =>
  AdminSecurity.updateOne(
    { _id: doc._id, "trustedDevices._id": device._id },
    { $set: { "trustedDevices.$.lastUsedAt": new Date(), "trustedDevices.$.ip": ip || device.ip || "" } }
  );

/** Remembers this browser for TRUST_DAYS. Returns the raw token (only the hash is stored). */
export const trustDevice = async (doc, { label, ip }, now = Date.now()) => {
  const token = crypto.randomBytes(32).toString("base64url");
  // expired devices are dropped on every new trust (separate write: one update can't $pull and $push the same array)
  await AdminSecurity.updateOne({ _id: doc._id }, { $pull: { trustedDevices: { expiresAt: { $lte: new Date(now) } } } });
  await AdminSecurity.updateOne(
    { _id: doc._id },
    {
      $push: {
        trustedDevices: {
          $each: [{ tokenHash: sha256(token), label: String(label || "").slice(0, 160), ip: ip || "", lastUsedAt: new Date(now), expiresAt: new Date(now + TRUST_DAYS * DAY_MS) }],
          $slice: -20, // keep the newest 20
        },
      },
    }
  );
  return token;
};

// ── login challenge: password was right, second factor still owed ──
/** subject = { kind: "env" } for the environment admin, { kind: "user", userId } for a User. */
export const startLoginChallenge = async (email, subject) => {
  const doc = await ensureAdminSecurity(email);
  const jti = crypto.randomBytes(12).toString("hex");
  await AdminSecurity.updateOne({ _id: doc._id }, { $set: { challenge: { jti, attempts: 0 } } });
  const token = jwt.sign({ purpose: "admin_2fa", email: doc.email, subject, jti }, jwtSecret(), { expiresIn: `${CHALLENGE_MINUTES}m` });
  return { token, mode: isEnrolled(doc) ? "verify" : "setup" };
};

/**
 * Validates the challenge; throws a 401 when it is no longer usable. Each code check counts as an
 * attempt (countAttempt); just fetching the QR code does not.
 */
export const readLoginChallenge = async (challengeToken, { countAttempt = true } = {}) => {
  let claims;
  try {
    claims = jwt.verify(String(challengeToken || ""), jwtSecret());
  } catch {
    throw createError(401, "Your sign-in step has expired. Sign in again.");
  }
  if (claims?.purpose !== "admin_2fa") throw createError(401, "Your sign-in step has expired. Sign in again.");
  const doc = await AdminSecurity.findOneAndUpdate(
    { email: claims.email, "challenge.jti": claims.jti, "challenge.attempts": { $lt: MAX_CHALLENGE_ATTEMPTS } },
    countAttempt ? { $inc: { "challenge.attempts": 1 } } : { $set: { updatedAt: new Date() } },
    { new: true }
  );
  if (!doc) throw createError(401, "Too many wrong codes, or this sign-in step was already used. Sign in again.");
  return { doc, claims };
};

/** One challenge signs in once. */
export const closeLoginChallenge = (doc) => AdminSecurity.updateOne({ _id: doc._id }, { $set: { challenge: { jti: "", attempts: 0 } } });

// ── enrolment ──
// The same sign-in challenge always gets the same secret: the setup screen may ask twice (React
// runs effects twice in development, a reload, a double click) and two different secrets would
// leave the phone and the server disagreeing, so every code fails.
export const beginEnrolment = async (doc, challengeJti) => {
  if (doc.pendingSecret && challengeJti && doc.pendingFor === challengeJti) {
    const secret = decryptStoredSecret(doc.pendingSecret);
    return { secret, otpauthUrl: buildOtpAuthUrl(doc.email, secret) };
  }
  const secret = generateSecret();
  // only claim the slot if nobody stored a secret for this challenge in the meantime
  const res = await AdminSecurity.updateOne(
    { _id: doc._id, pendingFor: { $ne: challengeJti || "__none__" } },
    { $set: { pendingSecret: encryptStoredSecret(secret), pendingFor: challengeJti || "" } }
  );
  if (!res.modifiedCount && challengeJti) {
    const fresh = await AdminSecurity.findById(doc._id).select("pendingSecret email").lean();
    const stored = decryptStoredSecret(fresh.pendingSecret);
    return { secret: stored, otpauthUrl: buildOtpAuthUrl(fresh.email, stored) };
  }
  return { secret, otpauthUrl: buildOtpAuthUrl(doc.email, secret) };
};

/** Confirms the first code from the app; returns the recovery codes (shown once) or null. */
export const confirmEnrolment = async (doc, code, now = Date.now()) => {
  const secret = doc.pendingSecret ? decryptStoredSecret(doc.pendingSecret) : "";
  const step = matchTotp(secret, code, { now });
  if (step == null) return null;
  const { codes, stored } = generateRecoveryCodes();
  await AdminSecurity.updateOne(
    { _id: doc._id },
    { $set: { totpSecret: encryptStoredSecret(secret), pendingSecret: "", pendingFor: "", enabledAt: new Date(now), lastUsedStep: step, recoveryCodes: stored } }
  );
  return codes;
};

export const regenerateRecoveryCodes = async (email) => {
  const { codes, stored } = generateRecoveryCodes();
  await AdminSecurity.updateOne({ email: normalizeEmail(email) }, { $set: { recoveryCodes: stored } });
  return codes;
};

/** New phone: forget the authenticator, devices and codes; the next sign-in sets it up again. */
export const resetTwoFactor = (email) =>
  AdminSecurity.updateOne(
    { email: normalizeEmail(email) },
    { $set: { totpSecret: "", pendingSecret: "", pendingFor: "", enabledAt: null, lastUsedStep: 0, recoveryCodes: [], trustedDevices: [], stepUpUntil: null, stepUpSession: "" } }
  );

// ── step-up for dangerous actions ──
// Step-up belongs to the signed-in session that confirmed the code (one login = one token `iat`),
// not to the whole account: another browser or a stolen token signed in as the same admin gets nothing.
export const stepUpSessionKey = (user = {}) => `${user?.id || user?._id || ""}:${user?.iat || ""}`;

export const hasActiveStepUp = (doc, user, now = Date.now()) => Boolean(
  doc?.stepUpUntil && new Date(doc.stepUpUntil).getTime() > now && doc.stepUpSession === stepUpSessionKey(user)
);

export const grantStepUp = (doc, user, now = Date.now()) => {
  const until = new Date(now + STEP_UP_MINUTES * 60 * 1000);
  return AdminSecurity.updateOne({ _id: doc._id }, { $set: { stepUpUntil: until, stepUpSession: stepUpSessionKey(user) } }).then(() => until);
};

/**
 * Route guard for dangerous Milik-admin actions. A Milik admin must have confirmed an
 * authenticator code in the last STEP_UP_MINUTES; the client answers the 403 by asking for
 * the code and retrying. Anyone who isn't a Milik admin passes (their own rights apply).
 */
export const requireStepUp = async (req, _res, next) => {
  try {
    if (!isTwoFactorEnforced() || !isSystemAdminUser(req.user)) return next();
    const doc = await AdminSecurity.findOne({ email: normalizeEmail(req.user.email) }).select("stepUpUntil stepUpSession totpSecret").lean();
    if (hasActiveStepUp(doc, req.user)) return next();
    const err = createError(403, "Confirm this action with your authenticator code.");
    err.data = { code: "STEP_UP_REQUIRED", enrolled: Boolean(doc?.totpSecret) };
    return next(err);
  } catch (err) {
    return next(err);
  }
};

export const describeDevice = (userAgent = "") => {
  const ua = String(userAgent);
  const browser = /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "Browser";
  const os = /Windows/.test(ua) ? "Windows" : /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iOS" : /Mac OS X/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "";
  return os ? `${browser} on ${os}` : browser;
};
