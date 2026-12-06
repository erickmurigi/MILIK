// System Administration → Security: the signed-in Milik admin's own two-factor settings.
import express from "express";
import crypto from "crypto";
import rateLimit from "express-rate-limit";
import { verifyUser } from "../controllers/verifyToken.js";
import { auditAdminSecurity } from "../controllers/authController.js";
import { isSystemAdminUser } from "../utils/permissionControl.js";
import { createError } from "../utils/error.js";
import AdminSecurity from "../models/AdminSecurity.js";
import {
  isTwoFactorEnforced, getAdminSecurity, isEnrolled, consumeSecondFactor, grantStepUp, hasActiveStepUp, requireStepUp,
  regenerateRecoveryCodes, resetTwoFactor, STEP_UP_MINUTES,
} from "../services/adminTwoFactorService.js";

const router = express.Router();

const requireMilikAdmin = (req, _res, next) =>
  isSystemAdminUser(req.user) ? next() : next(createError(403, "Only Milik admins have two-factor settings"));

// a wrong-code guard for step-up: 10 tries per 15 minutes per IP
const stepUpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  message: { message: "Too many wrong codes. Try again in 15 minutes." },
});

router.use(verifyUser, requireMilikAdmin);

router.get("/", async (req, res, next) => {
  try {
    const doc = await getAdminSecurity(req.user.email);
    const currentHash = req.headers["x-milik-device"]
      ? crypto.createHash("sha256").update(String(req.headers["x-milik-device"])).digest("hex")
      : "";
    const now = Date.now();
    res.json({
      enforced: isTwoFactorEnforced(),
      enabled: isEnrolled(doc),
      enabledAt: doc?.enabledAt || null,
      email: req.user.email,
      recoveryCodesLeft: (doc?.recoveryCodes || []).filter((c) => !c.usedAt).length,
      stepUpUntil: hasActiveStepUp(doc, req.user, now) ? doc.stepUpUntil : null,
      devices: (doc?.trustedDevices || [])
        .filter((d) => new Date(d.expiresAt).getTime() > now)
        .sort((a, b) => new Date(b.lastUsedAt) - new Date(a.lastUsedAt))
        .map((d) => ({
          _id: d._id, label: d.label, ip: d.ip, createdAt: d.createdAt, lastUsedAt: d.lastUsedAt, expiresAt: d.expiresAt,
          current: Boolean(currentHash) && d.tokenHash === currentHash,
        })),
    });
  } catch (err) {
    next(err);
  }
});

/** Confirms a code; dangerous actions are then allowed for STEP_UP_MINUTES. */
router.post("/step-up", stepUpLimiter, async (req, res, next) => {
  try {
    const doc = await getAdminSecurity(req.user.email);
    if (!isEnrolled(doc)) {
      return next(createError(400, "Two-factor isn't set up for this account yet. Sign out and sign in again to set it up."));
    }
    const used = await consumeSecondFactor(doc, { code: req.body?.code, recoveryCode: req.body?.recoveryCode });
    if (!used) {
      await auditAdminSecurity(req, doc.email, "auth.2fa_failed", `Wrong code confirming an admin action (${doc.email})`, "important");
      return next(createError(401, "That code didn't match. Try the newest code in your app."));
    }
    const until = await grantStepUp(doc, req.user);
    if (used === "recovery") {
      await auditAdminSecurity(req, doc.email, "auth.2fa_recovery_used", `${doc.email} confirmed an admin action with a recovery code`, "critical");
    }
    res.json({ success: true, stepUpUntil: until, minutes: STEP_UP_MINUTES });
  } catch (err) {
    next(err);
  }
});

router.post("/recovery-codes", requireStepUp, async (req, res, next) => {
  try {
    const doc = await getAdminSecurity(req.user.email);
    if (!isEnrolled(doc)) return next(createError(400, "Two-factor isn't set up for this account yet."));
    const codes = await regenerateRecoveryCodes(req.user.email);
    await auditAdminSecurity(req, doc.email, "auth.2fa_recovery_regenerated", `New recovery codes made for ${doc.email} (old ones no longer work)`);
    res.json({ success: true, recoveryCodes: codes });
  } catch (err) {
    next(err);
  }
});

router.delete("/devices/:deviceId", async (req, res, next) => {
  try {
    if (!/^[a-f0-9]{24}$/i.test(String(req.params.deviceId))) return next(createError(400, "Unknown device."));
    const result = await AdminSecurity.updateOne(
      { email: String(req.user.email || "").toLowerCase() },
      { $pull: { trustedDevices: { _id: req.params.deviceId } } }
    );
    if (!result.modifiedCount) return next(createError(404, "Device not found"));
    await auditAdminSecurity(req, req.user.email, "auth.2fa_device_removed", `Removed a trusted device for ${req.user.email}`);
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

/** New phone: forget the authenticator; the next sign-in sets it up again. */
router.post("/reset", requireStepUp, async (req, res, next) => {
  try {
    await resetTwoFactor(req.user.email);
    await auditAdminSecurity(req, req.user.email, "auth.2fa_reset", `Two-factor reset for ${req.user.email} — set up again at next sign-in`, "critical");
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

export default router;
