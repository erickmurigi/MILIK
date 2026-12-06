import User from "../models/User.js";
import Company from "../models/Company.js";
import { createError } from "../utils/error.js";
import { normalizeCompanyModules, normalizeCompanyOperatingMode, serializeCompanyForClient } from "../utils/companyModules.js";
import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import { timingSafeEqual } from "crypto";
import { buildTemporaryPassword, normalizeBoolean } from "../utils/onboardingAccess.js";
import { sendUserOnboardingEmail } from "../utils/onboardingMailer.js";
import { attachAuthCookie, clearAuthCookie, extractAuthCookieToken } from "../utils/authCookie.js";
import { logAuditEvent } from "../utils/auditLogger.js";
import { addToBlacklist, isBlacklistedAsync } from "../utils/tokenBlacklist.js";
import QRCode from "qrcode";
import {
  isTwoFactorEnforced, getAdminSecurity, isEnrolled, findTrustedDevice, touchTrustedDevice, trustDevice,
  startLoginChallenge, readLoginChallenge, closeLoginChallenge, beginEnrolment, confirmEnrolment,
  consumeSecondFactor, describeDevice, TRUST_DAYS,
} from "../services/adminTwoFactorService.js";
import { assertSeatAvailable, getLicenceProvider } from "../services/licenceService.js";

// Constant-time string comparison to prevent timing attacks on credential checks.
const timingSafeStringEqual = (a, b) => {
  if (typeof a !== "string" || typeof b !== "string") return false;
  try {
    const bufA = Buffer.from(a);
    const bufB = Buffer.from(b);
    if (bufA.length !== bufB.length) {
      // Still consume time proportional to b's length to avoid length-based leaks
      timingSafeEqual(bufB, bufB);
      return false;
    }
    return timingSafeEqual(bufA, bufB);
  } catch {
    return false;
  }
};

const getJWTSecret = () => {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error("JWT_SECRET environment variable is required");
  }
  return secret;
};

const JWT_ISSUER = "milik-api";
const JWT_AUDIENCE = "milik-client";
const JWT_OPTIONS        = { expiresIn: "7d",  issuer: JWT_ISSUER, audience: JWT_AUDIENCE };

// /auth/refresh only rotates the token once it's within this window of its own
// expiry, instead of on every single call. There is only one token type here
// (no separate long-lived refresh token) — "refresh" re-mints the same 7-day JWT
// and immediately blacklists the one it replaces. Rotating on every page mount
// (the client called this unconditionally on every load) meant every browser
// refresh invalidated the token for every OTHER open tab and any in-flight
// request still carrying it, surfacing as a spurious logout on an actively-used
// tab. Gating rotation to "actually close to expiring" makes that race rare
// instead of guaranteed, without weakening revocation once it does rotate.
const REFRESH_ROTATION_WINDOW_MS = 2 * 24 * 60 * 60 * 1000; // rotate only when <2d of the 7d life remain

// Pre-computed dummy hash — used to pad response timing when a login email is not found,
// preventing user enumeration via timing attacks.
const DUMMY_HASH = "$2b$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy";

const getAdminCredentials = () => ({
  email: process.env.MILIK_ADMIN_EMAIL?.toLowerCase(),
  password: process.env.MILIK_ADMIN_PASSWORD,
  name: process.env.MILIK_ADMIN_NAME || "Milik Admin",
});

const companySummarySelect =
  "companyName companyCode baseCurrency logo unitTypes country town email phoneNo slogan companyMode modules fiscalStartMonth fiscalStartYear operationPeriodType isActive accountStatus locked licence.status licence.suspendsOn licence.overdueAmount";


const isSystemAdminUser = (user = {}) =>
  Boolean(user?.isSystemAdmin || user?.superAdminAccess);

const buildSystemAdminUserPayload = (activeCompany = null) => {
  const adminCreds = getAdminCredentials();
  return {
    _id: "milik-admin",
    email: adminCreds.email,
    surname: adminCreds.name,
    otherNames: "",
    profile: "Administrator",
    superAdminAccess: true,
    adminAccess: true,
    isSystemAdmin: true,
    company: activeCompany || null,
    isActive: true,
    mustChangePassword: false,
  };
};

// Keep every explicit boolean — both `true` grants AND `false` denials — and drop only keys that
// were never actually set. hasCompanyActionPermission (permissionControl.js) treats an explicit
// `false` as a deliberate override that wins even under "Full access" (e.g. "Full access to
// Accounts, but never allow deleting journal entries"); a genuinely untouched action has no key at
// all and falls through to the module-tier default. This used to strip anything but `true`, which
// silently discarded every explicit denial the moment a user's token was issued — req.user on every
// subsequent request is this decoded JWT, not a fresh DB read (see verifyToken.js), so that denial
// was never actually enforced for anyone, only in hand-built test fixtures that bypass this path.
const compactPermissions = (perms) => {
  if (!perms || typeof perms !== "object") return {};
  const out = {};
  for (const [resource, actions] of Object.entries(perms)) {
    if (actions && typeof actions === "object") {
      const explicit = Object.fromEntries(Object.entries(actions).filter(([, v]) => typeof v === "boolean"));
      if (Object.keys(explicit).length) out[resource] = explicit;
    } else if (typeof actions === "boolean") {
      out[resource] = actions;
    }
  }
  return out;
};

const createAuthToken = (user, { extraClaims = {}, options = JWT_OPTIONS } = {}) => {
  const toId = (value) => (value?._id || value ? String(value?._id || value) : null);
  const accessibleCompanies = Array.isArray(user?.accessibleCompanies)
    ? user.accessibleCompanies.map((item) => toId(item)).filter(Boolean)
    : [];
  const companyAssignments = Array.isArray(user?.companyAssignments)
    ? user.companyAssignments
        .filter((item) => item?.company)
        .map((item) => ({
          company: toId(item.company),
          moduleAccess: item?.moduleAccess && typeof item.moduleAccess === "object" ? item.moduleAccess : {},
          permissions: compactPermissions(item?.permissions),
          rights: Array.isArray(item?.rights) ? item.rights : [],
          carwashBranch: toId(item?.carwashBranch) || null,
        }))
    : [];

  return jwt.sign(
    {
      id: user._id,
      email: user.email,
      company: toId(user.company),
      primaryCompany: toId(user.primaryCompany) || toId(user.company),
      accessibleCompanies,
      companyAssignments,
      profile: user.profile,
      superAdminAccess: !!user.superAdminAccess,
      adminAccess: !!user.adminAccess,
      setupAccess: !!user.setupAccess,
      companySetupAccess: !!user.companySetupAccess,
      moduleAccess: user?.moduleAccess || {},
      permissions: compactPermissions(user?.permissions),
      isSystemAdmin: !!user.isSystemAdmin,
      mustChangePassword: !!user.mustChangePassword,
      ...extraClaims,
    },
    getJWTSecret(),
    options
  );
};

const normalizeCompanyPayload = async (companyId) => {
  if (!companyId) return null;
  const company = await Company.findById(companyId)
    .select(companySummarySelect)
    .lean();
  return company ? serializeCompanyForClient(company) : null;
};

const sanitizeAssignments = (assignments = [], fallbackModuleAccess = {}, fallbackPermissions = {}) => {
  const seen = new Set();
  return (Array.isArray(assignments) ? assignments : [])
    .filter((item) => item?.company)
    .map((item) => ({
      company: String(item.company),
      moduleAccess: item?.moduleAccess && typeof item.moduleAccess === 'object' ? item.moduleAccess : { ...fallbackModuleAccess },
      permissions: item?.permissions && typeof item.permissions === 'object' ? item.permissions : { ...fallbackPermissions },
      rights: Array.isArray(item?.rights) ? item.rights.map(String) : [],
    }))
    .filter((item) => {
      if (seen.has(item.company)) return false;
      seen.add(item.company);
      return true;
    });
};

const buildAccessibleCompanyIds = (payload = {}) => {
  const primary = String(payload.primaryCompany || payload.company || '');
  const explicit = Array.isArray(payload.accessibleCompanies) ? payload.accessibleCompanies.map(String) : [];
  const fromAssignments = Array.isArray(payload.companyAssignments)
    ? payload.companyAssignments.map((item) => String(item?.company || '')).filter(Boolean)
    : [];
  return [...new Set([primary, ...explicit, ...fromAssignments].filter(Boolean))];
};

const sanitizeUserForResponse = (userPayload) => {
  const safeUser = userPayload && typeof userPayload === "object"
    ? JSON.parse(JSON.stringify(userPayload))
    : userPayload;

  if (safeUser && typeof safeUser === "object") {
    delete safeUser.password;
    delete safeUser.resetPasswordToken;
    delete safeUser.resetPasswordExpire;
  }

  return safeUser;
};

const companyReferenceSelect = "companyName companyCode country town companyMode modules isActive accountStatus locked logo unitTypes licence.status licence.suspendsOn licence.overdueAmount";

const sanitizeCompanyLogoForList = (logo) => {
  if (typeof logo !== "string") return "";
  const trimmed = logo.trim();
  if (!trimmed) return "";
  return trimmed;
};

const serializeCompanyReferenceForClient = (company = {}) => {
  if (!company) return null;

  const modules = normalizeCompanyModules(company.modules || {});

  return {
    _id: company._id,
    companyName: company.companyName || "",
    companyCode: company.companyCode || "",
    country: company.country || "",
    town: company.town || "",
    companyMode: normalizeCompanyOperatingMode(company.companyMode || company.operatingMode || company.mode),
    logo: sanitizeCompanyLogoForList(company.logo),
    unitTypes: Array.isArray(company.unitTypes) ? company.unitTypes : [],
    isActive: Boolean(company.isActive),
    accountStatus: company.accountStatus || "",
    locked: Boolean(company.locked),
    // only what the in-app subscription banner needs — never the billing links
    licence: company.licence?.status
      ? { status: company.licence.status, suspendsOn: company.licence.suspendsOn || null, overdueAmount: company.licence.overdueAmount || 0 }
      : undefined,
    modules,
    enabledModules: Object.keys(modules).filter((key) => modules[key]),
  };
};

const attachCompanyCollections = async (userDoc) => {
  const plain = userDoc?.toObject ? userDoc.toObject() : { ...(userDoc || {}) };

  const activeCompanyId = String(plain.company?._id || plain.company || "");
  const primaryCompanyId = String(plain.primaryCompany?._id || plain.primaryCompany || activeCompanyId || "");
  const accessibleCompanyIds = Array.isArray(plain.accessibleCompanies)
    ? plain.accessibleCompanies.map((item) => String(item?._id || item || "")).filter(Boolean)
    : [];
  const assignmentCompanyIds = Array.isArray(plain.companyAssignments)
    ? plain.companyAssignments.map((item) => String(item?.company?._id || item?.company || "")).filter(Boolean)
    : [];

  const companyIds = [...new Set([activeCompanyId, primaryCompanyId, ...accessibleCompanyIds, ...assignmentCompanyIds].filter(Boolean))];

  if (!companyIds.length) {
    plain.company = null;
    plain.primaryCompany = null;
    plain.accessibleCompanies = [];
    plain.companyAssignments = Array.isArray(plain.companyAssignments) ? plain.companyAssignments : [];
    return plain;
  }

  const companies = await Company.find({ _id: { $in: companyIds } })
    .select(companySummarySelect)
    .lean();

  const fullById = new Map(companies.map((item) => [String(item._id), serializeCompanyForClient(item, plain)]));
  const refById = new Map(companies.map((item) => [String(item._id), serializeCompanyReferenceForClient(item)]));

  plain.company = fullById.get(activeCompanyId) || null;
  plain.primaryCompany = fullById.get(primaryCompanyId) || plain.company || null;
  plain.accessibleCompanies = accessibleCompanyIds
    .map((companyId) => refById.get(String(companyId)))
    .filter(Boolean);
  plain.companyAssignments = (Array.isArray(plain.companyAssignments) ? plain.companyAssignments : []).map((assignment) => ({
    ...assignment,
    company: refById.get(String(assignment?.company?._id || assignment?.company || "")) || null,
  }));

  return plain;
};

const userCanAccessCompany = (userDoc, companyId) => {
  if (!companyId) return false;
  if (userDoc?.isSystemAdmin || userDoc?.superAdminAccess) return true;
  const ids = new Set([
    userDoc?.company?._id || userDoc?.company,
    userDoc?.primaryCompany?._id || userDoc?.primaryCompany,
    ...(Array.isArray(userDoc?.accessibleCompanies) ? userDoc.accessibleCompanies.map((item) => item?._id || item) : []),
    ...(Array.isArray(userDoc?.companyAssignments) ? userDoc.companyAssignments.map((item) => item?.company?._id || item?.company) : []),
  ].filter(Boolean).map(String));
  return ids.has(String(companyId));
};

export const registerUser = async (req, res, next) => {
  try {
    const { email, password, surname, otherNames, phoneNumber, company, profile, idNumber } = req.body;

    // Legacy create-user route (the app uses POST /api/users, which checks seats and caps access).
    // Kept for Milik admins only, so company admins can't use it to skip those checks.
    if (!isSystemAdminUser(req.user)) {
      return next(createError(403, 'Create users from System Admin or Company Users'));
    }

    const accessibleCompanyIds = buildAccessibleCompanyIds(req.body);
    const primaryCompany = String(req.body.primaryCompany || company || accessibleCompanyIds[0] || '');

    if (!primaryCompany) {
      return next(createError(400, 'At least one company is required'));
    }

    if (!req.user?.superAdminAccess) {
      const currentCompanyId = String(req.user?.company || '');
      const onlyOwnCompany = accessibleCompanyIds.every((item) => String(item) === currentCompanyId);
      if (!onlyOwnCompany || currentCompanyId !== primaryCompany) {
        return next(createError(403, 'Company admins can only create users in their own company'));
      }
    }

    if (!email || !surname || !otherNames || !phoneNumber || !idNumber) {
      return next(createError(400, 'All required fields must be provided'));
    }

    const companyIdsToCheck = [...new Set([primaryCompany, ...accessibleCompanyIds])];
    const existingCompanies = await Company.find({ _id: { $in: companyIdsToCheck } }).select('_id companyName');
    if (existingCompanies.length !== companyIdsToCheck.length) {
      return next(createError(404, 'One or more selected companies were not found'));
    }

    const normalizedEmail = email.toLowerCase();
    const existingUser = await User.findOne({
      email: normalizedEmail,
      $or: [
        { company: { $in: companyIdsToCheck } },
        { primaryCompany: { $in: companyIdsToCheck } },
        { accessibleCompanies: { $in: companyIdsToCheck } },
      ],
    });
    if (existingUser) {
      return next(createError(400, 'Email already registered in one of the selected companies'));
    }

    await assertSeatAvailable(primaryCompany);
    const companyAssignments = sanitizeAssignments(req.body.companyAssignments, req.body.moduleAccess || {}, req.body.permissions || {});
    const autoGeneratePassword = normalizeBoolean(req.body.autoGeneratePassword, !password);
    const resolvedPassword = autoGeneratePassword ? buildTemporaryPassword(normalizedEmail) : String(password || '').trim();

    if (!resolvedPassword) {
      return next(createError(400, 'Password is required'));
    }

    const mustChangePassword = normalizeBoolean(req.body.mustChangePassword, autoGeneratePassword);
    const shouldSendOnboardingEmail = normalizeBoolean(req.body.sendOnboardingEmail, autoGeneratePassword);

    const newUser = new User({
      email: normalizedEmail,
      password: resolvedPassword,
      surname: String(surname || '').trim(),
      otherNames: String(otherNames || '').trim(),
      phoneNumber: String(phoneNumber || '').trim(),
      idNumber: idNumber ? String(idNumber).trim() : undefined,
      company: primaryCompany,
      primaryCompany,
      accessibleCompanies: companyIdsToCheck,
      companyAssignments,
      profile: profile || 'Agent',
      // Allow module/permission config from request but not privilege-escalation fields
      moduleAccess: req.body.moduleAccess && typeof req.body.moduleAccess === 'object' ? req.body.moduleAccess : {},
      permissions: req.body.permissions && typeof req.body.permissions === 'object' ? req.body.permissions : {},
      rights: Array.isArray(req.body.rights) ? req.body.rights.map(String) : [],
      // adminAccess only grantable by superAdmin; setupAccess by any admin
      adminAccess: req.user?.superAdminAccess ? normalizeBoolean(req.body.adminAccess, false) : false,
      setupAccess: (req.user?.superAdminAccess || req.user?.adminAccess) ? normalizeBoolean(req.body.setupAccess, false) : false,
      companySetupAccess: (req.user?.superAdminAccess || req.user?.adminAccess) ? normalizeBoolean(req.body.companySetupAccess, false) : false,
      isActive: true,
      locked: false,
      mustChangePassword,
      passwordProvisioningMethod: autoGeneratePassword ? 'emailed_temp_password' : 'manual',
      lastPasswordChangeAt: autoGeneratePassword ? null : new Date(),
    });

    const savedUser = await newUser.save();
    const companyDoc = existingCompanies.find((item) => String(item._id) === String(primaryCompany)) || null;

    let onboardingEmail = { attempted: false, sent: false, skipped: true, error: null };
    if (shouldSendOnboardingEmail) {
      try {
        onboardingEmail = await sendUserOnboardingEmail({
          user: { email: normalizedEmail, surname, otherNames },
          company: companyDoc,
          temporaryPassword: resolvedPassword,
        });
        if (onboardingEmail?.sent) {
          await User.findByIdAndUpdate(savedUser._id, { $set: { onboardingEmailSentAt: new Date() } });
          savedUser.onboardingEmailSentAt = new Date();
        }
      } catch (mailError) {
        onboardingEmail = {
          attempted: true,
          sent: false,
          skipped: false,
          error: mailError?.message || 'Failed to send onboarding email',
        };
      }
    }

    const enrichedUser = sanitizeUserForResponse(await attachCompanyCollections(savedUser));

    const emailDelivered = onboardingEmail?.sent === true;
    res.status(201).json({
      success: true,
      user: enrichedUser,
      onboardingEmail,
      generatedAccess: autoGeneratePassword
        ? {
            email: normalizedEmail,
            ...(emailDelivered ? {} : { temporaryPassword: resolvedPassword }),
          }
        : null,
      message: 'User registered successfully',
    });
  } catch (err) {
    if (err.code === 11000) {
      return next(createError(400, 'Email already exists'));
    }
    if (err.name === 'ValidationError') {
      const firstMessage = Object.values(err.errors)[0]?.message || 'Validation failed';
      return next(createError(400, firstMessage));
    }
    console.error('Register error:', err);
    next(err);
  }
};

export const loginUser = async (req, res, next) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return next(createError(400, "Email and password are required"));
    }

    const normalizedEmail = String(email).toLowerCase().trim();
    const adminCreds = getAdminCredentials();

    const isAdminEmail = adminCreds.email && normalizedEmail === adminCreds.email;
    const adminPasswordHash = process.env.MILIK_ADMIN_PASSWORD_HASH;
    const adminPasswordPlain = process.env.MILIK_ADMIN_PASSWORD;
    const adminPasswordMatches = isAdminEmail && (adminPasswordHash
      ? await bcrypt.compare(password, adminPasswordHash)
      : adminPasswordPlain && timingSafeStringEqual(password, adminPasswordPlain));

    if (isAdminEmail && (adminPasswordHash || adminPasswordPlain) && adminPasswordMatches) {
      const gate = await gateAdminSecondFactor(req, adminCreds.email, { kind: "env" });
      if (gate) return res.status(200).json(gate);
      await auditAdminSecurity(req, adminCreds.email, "auth.login", `Milik admin ${adminCreds.email} signed in${isTwoFactorEnforced() ? " (trusted device)" : ""}`);
      return res.status(200).json(buildEnvAdminLogin(res));
    }

    const user = await User.findOne({ email: normalizedEmail });

    if (!user || user.isSystemAuditUser) {
      // Pad response time to prevent user enumeration via timing attacks
      await bcrypt.compare(password, DUMMY_HASH);
      return next(createError(401, "Invalid email or password"));
    }
    if (!user.isActive) {
      return next(createError(403, "User account is inactive"));
    }
    if (user.locked) {
      return next(createError(403, "User account is locked"));
    }
    // Set by an admin unchecking "User control" on the user's access form — a deliberate,
    // reversible sign-in block distinct from locked/inactive. Was defined on the model and sent
    // by the form but never actually checked here; this closes that gap.
    if (user.userControl === false) {
      return next(createError(403, "User account access has been disabled"));
    }

    const isPasswordCorrect = await user.comparePassword(password);
    if (!isPasswordCorrect) {
      return next(createError(401, "Invalid email or password"));
    }

    if (user.company) {
      const userCompany = await Company.findById(user.company).select('locked licence.lockedByLicence').lean();
      if (userCompany?.locked && !isSystemAdminUser(user)) {
        return next(createError(403, userCompany.licence?.lockedByLicence
          ? "This company's Milik subscription is suspended for non-payment. Contact Milik to restore access."
          : "This company account has been locked. Contact Milik/System Admin."));
      }
    }

    if (isSystemAdminUser(user)) {
      const gate = await gateAdminSecondFactor(req, user.email, { kind: "user", userId: String(user._id) });
      if (gate) return res.status(200).json(gate);
    }

    res.status(200).json(await buildUserLogin(req, res, user));
  } catch (err) {
    console.error("Login error:", err);
    next(createError(500, "Failed to complete login"));
  }
};

// ── the signed-in response, shared by password login and the 2FA step ──
const buildEnvAdminLogin = (res) => {
  const adminCreds = getAdminCredentials();
  const token = jwt.sign(
    {
      id: "milik-admin",
      email: adminCreds.email,
      profile: "Administrator",
      superAdminAccess: true,
      adminAccess: true,
      isSystemAdmin: true,
      company: null,
    },
    getJWTSecret(),
    JWT_OPTIONS
  );
  attachAuthCookie(res, token);
  return { success: true, token, user: buildSystemAdminUserPayload(), company: null, message: "Login successful" };
};

const buildUserLogin = async (req, res, user) => {
  await User.updateOne({ _id: user._id }, { $set: { lastLogin: new Date() } });

  const token = createAuthToken(user);
  const userDetails = sanitizeUserForResponse(await attachCompanyCollections(user));
  const serializedCompany = userDetails.company || null;

  await logAuditEvent({
    req,
    company: user.company,
    actor: user,
    action: "auth.login",
    category: "auth",
    severity: "important",
    targetType: "User",
    targetId: user._id,
    targetName: `${user.surname || ""} ${user.otherNames || ""}`.trim() || user.email,
    message: `${`${user.surname || ""} ${user.otherNames || ""}`.trim() || user.email} signed in`,
  });

  attachAuthCookie(res, token);
  return { success: true, token, user: userDetails, company: serializedCompany, message: "Login successful" };
};

// ── two-factor for Milik admins ──
const requestIp = (req) => String(req.ip || req.headers?.["x-forwarded-for"] || "").split(",")[0].trim();
const normalizeEmailValue = (v) => String(v || "").trim().toLowerCase();

// Admin 2FA events are Milik's own activity, so they are recorded under the licence provider
// (MILIK SOFTWARE LIMITED) — the environment admin has no company of its own.
export const auditAdminSecurity = async (req, email, action, message, severity = "important") => {
  try {
    const provider = await getLicenceProvider();
    // Audit logs belong to a company; with no licence provider company there's nowhere to file it,
    // so at least leave it in the server log rather than dropping it silently.
    if (!provider) {
      console.warn(`[admin-security] ${action}: ${message}`);
      return;
    }
    await logAuditEvent({
      req,
      company: provider._id,
      actor: { email, surname: email },
      action,
      category: "auth",
      severity,
      targetType: "User",
      targetName: email,
      message,
    });
  } catch {
    // auditing never blocks a sign-in
  }
};

/**
 * Password was right. Returns null when the admin may sign in straight away (2FA switched off,
 * or this browser is trusted); otherwise the challenge the client must answer with a code
 * (mode "verify") or by setting up the authenticator first (mode "setup").
 */
const gateAdminSecondFactor = async (req, email, subject) => {
  if (!isTwoFactorEnforced()) return null;
  const doc = await getAdminSecurity(email);
  const device = isEnrolled(doc) ? findTrustedDevice(doc, req.body?.deviceToken) : null;
  if (device) {
    await touchTrustedDevice(doc, device, requestIp(req));
    return null;
  }
  const { token, mode } = await startLoginChallenge(email, subject);
  return {
    success: true,
    twoFactor: mode,
    challengeToken: token,
    message: mode === "setup" ? "Set up two-factor authentication to continue" : "Enter the code from your authenticator app",
  };
};

const completeChallengeLogin = async (req, res, doc, claims, extra = {}) => {
  await closeLoginChallenge(doc);
  let body;
  if (claims.subject?.kind === "user") {
    const user = await User.findById(claims.subject.userId);
    if (!user || !user.isActive || user.locked || user.userControl === false || !isSystemAdminUser(user)) throw createError(401, "This account can no longer sign in.");
    body = await buildUserLogin(req, res, user);
  } else {
    if (normalizeEmailValue(claims.email) !== getAdminCredentials().email) throw createError(401, "This account can no longer sign in.");
    body = buildEnvAdminLogin(res);
    await auditAdminSecurity(req, claims.email, "auth.login", `Milik admin ${claims.email} signed in with an authenticator code`);
  }
  let deviceToken = null;
  if (req.body?.trustDevice) {
    deviceToken = await trustDevice(doc, { label: describeDevice(req.headers?.["user-agent"]), ip: requestIp(req) });
  }
  return { ...body, ...extra, deviceToken, trustDays: deviceToken ? TRUST_DAYS : 0 };
};

/** Setup step 1: a fresh secret and its QR code (only for an admin not yet enrolled). */
export const twoFactorSetup = async (req, res, next) => {
  try {
    const { doc, claims } = await readLoginChallenge(req.body?.challengeToken, { countAttempt: false });
    if (isEnrolled(doc)) return next(createError(400, "Two-factor authentication is already set up. Enter your code."));
    const { secret, otpauthUrl } = await beginEnrolment(doc, claims.jti);
    const qrDataUrl = await QRCode.toDataURL(otpauthUrl, { margin: 1, width: 220 });
    res.json({ success: true, secret, otpauthUrl, qrDataUrl, email: doc.email });
  } catch (err) {
    next(err);
  }
};

/** Setup step 2: the first code from the app confirms it; signs in and returns recovery codes once. */
export const twoFactorEnable = async (req, res, next) => {
  try {
    const { doc, claims } = await readLoginChallenge(req.body?.challengeToken);
    if (isEnrolled(doc)) return next(createError(400, "Two-factor authentication is already set up. Enter your code."));
    const recoveryCodes = await confirmEnrolment(doc, req.body?.code);
    if (!recoveryCodes) {
      await auditAdminSecurity(req, doc.email, "auth.2fa_failed", `Wrong code while setting up two-factor for ${doc.email}`, "important");
      return next(createError(401, "That code didn't match. Check the time on your phone and try the newest code."));
    }
    await auditAdminSecurity(req, doc.email, "auth.2fa_enabled", `Two-factor authentication set up for ${doc.email}`);
    res.json(await completeChallengeLogin(req, res, doc, claims, { recoveryCodes }));
  } catch (err) {
    next(err);
  }
};

/** Sign-in step 2: a 6-digit code, or a recovery code. */
export const twoFactorVerify = async (req, res, next) => {
  try {
    const { doc, claims } = await readLoginChallenge(req.body?.challengeToken);
    if (!isEnrolled(doc)) return next(createError(400, "Set up two-factor authentication first."));
    const used = await consumeSecondFactor(doc, { code: req.body?.code, recoveryCode: req.body?.recoveryCode });
    if (!used) {
      await auditAdminSecurity(req, doc.email, "auth.2fa_failed", `Wrong two-factor code for ${doc.email}`, "important");
      return next(createError(401, req.body?.recoveryCode ? "That recovery code is wrong or already used." : "That code didn't match. Try the newest code in your app."));
    }
    if (used === "recovery") {
      const fresh = await getAdminSecurity(doc.email);
      const left = (fresh?.recoveryCodes || []).filter((c) => !c.usedAt).length;
      await auditAdminSecurity(req, doc.email, "auth.2fa_recovery_used", `${doc.email} signed in with a recovery code (${left} left)`, "critical");
    }
    res.json(await completeChallengeLogin(req, res, doc, claims, { usedRecoveryCode: used === "recovery" }));
  } catch (err) {
    next(err);
  }
};

export const changePasswordFirstLogin = async (req, res, next) => {
  try {
    if (req.user?.isSystemAdmin) {
      return next(createError(400, 'System admin does not use first-time password reset'));
    }

    const { currentPassword, newPassword, confirmPassword } = req.body || {};

    if (!currentPassword || !newPassword || !confirmPassword) {
      return next(createError(400, 'Current password, new password and confirmation are required'));
    }

    if (String(newPassword).length < 8) {
      return next(createError(400, 'New password must be at least 8 characters'));
    }

    if (newPassword !== confirmPassword) {
      return next(createError(400, 'New password and confirmation do not match'));
    }

    if (currentPassword === newPassword) {
      return next(createError(400, 'New password must be different from the temporary password'));
    }

    const user = await User.findById(req.user.id);

    if (!user) {
      return next(createError(404, 'User not found'));
    }

    const isPasswordCorrect = await user.comparePassword(currentPassword);
    if (!isPasswordCorrect) {
      return next(createError(401, 'Temporary password is incorrect'));
    }

    user.password = newPassword;
    user.mustChangePassword = false;
    user.passwordProvisioningMethod = 'manual';
    user.lastPasswordChangeAt = new Date();
    await user.save();

    const token = createAuthToken(user);
    const userDetails = sanitizeUserForResponse(await attachCompanyCollections(user));
    const serializedCompany = userDetails.company || null;

    attachAuthCookie(res, token);

    return res.status(200).json({
      success: true,
      token,
      user: userDetails,
      company: serializedCompany,
      message: 'Password updated successfully',
    });
  } catch (err) {
    next(err);
  }
};

export const getCurrentUser = async (req, res, next) => {
  try {
    if (req.user?.isSystemAdmin) {
      const activeCompany = await normalizeCompanyPayload(req.user?.company);
      return res.status(200).json({
        success: true,
        user: buildSystemAdminUserPayload(activeCompany),
        company: activeCompany,
        message: "User retrieved successfully",
      });
    }

    const user = await User.findById(req.user.id)
      .select('-password -resetPasswordToken -resetPasswordExpire');

    if (!user) {
      return next(createError(404, "User not found"));
    }

    const userDetails = sanitizeUserForResponse(await attachCompanyCollections(user));
    const serializedCompany = userDetails.company || null;

    res.status(200).json({
      success: true,
      user: userDetails,
      company: serializedCompany,
      viewAs: req.user?.viewAs || null,
      message: 'User retrieved successfully',
    });
  } catch (err) {
    console.error("Get current user error:", err);
    next(err);
  }
};

export const logoutUser = async (req, res) => {
  try {
    // Revoke every token this browser holds. During "view as" the Bearer token is the support session
    // and the cookie is still the Milik admin's own — signing out must end both, not just one.
    const tokens = [...new Set([
      req.cookies ? extractAuthCookieToken(req.cookies) : null,
      req.headers?.authorization?.startsWith("Bearer ") ? req.headers.authorization.slice(7) : null,
    ].filter(Boolean))];

    for (const rawToken of tokens) {
      try {
        const decoded = jwt.decode(rawToken);
        if (decoded?.exp) await addToBlacklist(rawToken, decoded.exp * 1000);
        if (decoded?.viewAs && decoded.exp * 1000 > Date.now()) {
          await logAuditEvent({
            req,
            company: decoded.company,
            actor: { email: decoded.viewAs.by, surname: `Milik support (${decoded.viewAs.by})` },
            action: "support.view_as_ended",
            category: "auth",
            severity: "important",
            targetType: "User",
            targetId: decoded.id,
            targetName: decoded.email,
            message: `Milik support (${decoded.viewAs.by}) stopped viewing as ${decoded.email} (signed out)`,
          });
        }
      } catch (_) {
        // ignore decode errors — token is cleared regardless
      }
    }

    clearAuthCookie(res);

    res.status(200).json({
      success: true,
      message: "Logged out successfully",
    });
  } catch (err) {
    console.error("Logout error:", err);
    res.status(500).json({
      success: false,
      message: "Logout failed",
    });
  }
};

export const getAccessibleCompanies = async (req, res, next) => {
  try {
    const notArchivedFilter = {
      archived: { $ne: true },
      accountStatus: { $ne: 'Archived' },
    };

    if (req.user?.isSystemAdmin || req.user?.superAdminAccess) {
      const companies = await Company.find(notArchivedFilter)
        .select(companyReferenceSelect)
        .sort({ companyName: 1 })
        .limit(1000)
        .lean();

      return res.status(200).json({
        success: true,
        companies: companies.map((company) => serializeCompanyReferenceForClient(company)),
      });
    }

    const companyIds = Array.from(
      new Set(
        [
          req.user?.company?._id || req.user?.company,
          req.user?.primaryCompany?._id || req.user?.primaryCompany,
          ...(Array.isArray(req.user?.accessibleCompanies)
            ? req.user.accessibleCompanies.map((company) => company?._id || company)
            : []),
          ...(Array.isArray(req.user?.companyAssignments)
            ? req.user.companyAssignments.map((assignment) => assignment?.company?._id || assignment?.company)
            : []),
        ]
          .filter(Boolean)
          .map((item) => String(item))
      )
    );

    if (!companyIds.length) {
      return res.status(200).json({ success: true, companies: [] });
    }

    const companies = await Company.find({
      _id: { $in: companyIds },
      ...notArchivedFilter,
    })
      .select(companyReferenceSelect)
      .sort({ companyName: 1 })
      .lean();

    return res.status(200).json({
      success: true,
      companies: companies.map((company) => serializeCompanyReferenceForClient(company)),
    });
  } catch (err) {
    next(err);
  }
};

export const refreshToken = async (req, res) => {
  const EXPIRED_MSG = "Session expired. Please log in again.";
  let token;
  try {
    token =
      req.headers.authorization?.startsWith("Bearer ")
        ? req.headers.authorization.slice(7)
        : extractAuthCookieToken(req.cookies);

    if (!token) {
      return res.status(401).json({ success: false, message: EXPIRED_MSG });
    }

    let decoded;
    try {
      decoded = jwt.verify(token, getJWTSecret(), {
        issuer: JWT_ISSUER,
        audience: JWT_AUDIENCE,
        algorithms: ["HS256"],
      });
    } catch (_err) {
      return res.status(401).json({ success: false, message: EXPIRED_MSG });
    }

    const revoked = await isBlacklistedAsync(token);
    if (revoked) {
      return res.status(401).json({ success: false, message: EXPIRED_MSG });
    }

    // a support view-as session is short and fixed: hand back the same token, never a new 7-day one
    if (decoded.viewAs) {
      return res.status(200).json({ success: true, token, user: decoded });
    }

    const msRemaining = Number(decoded.exp) * 1000 - Date.now();
    if (msRemaining > REFRESH_ROTATION_WINDOW_MS) {
      // Still well within its life — re-assert the cookie (keeps it sliding/fresh)
      // but hand back the SAME token rather than rotating. Rotating here would
      // blacklist a token every other open tab (and any request already in
      // flight with it) may still be using, logging them out for no reason.
      attachAuthCookie(res, token);
      return res.status(200).json({ success: true, token, user: decoded });
    }

    // Re-fetch the live user rather than just re-signing the decoded payload's own stale
    // companyAssignments — otherwise a permission/role/module-access change an admin makes never
    // reaches an already signed-in session (web or mobile) until an explicit logout, since this
    // silent refresh (mobile's refreshAuthToken runs it proactively on every launch/foreground) was
    // the only thing standing between a 7-day-old token and "permissions never actually update".
    // The literal "milik-admin" env-based super admin has no real user document to re-fetch, so it
    // keeps re-signing its own decoded payload exactly as before.
    const liveUser = /^[0-9a-fA-F]{24}$/.test(String(decoded.id || ""))
      ? await User.findById(decoded.id).lean()
      : null;
    // createAuthToken expects user._id; the decoded payload carries id.
    const newToken = createAuthToken(liveUser || { ...decoded, _id: decoded.id });

    attachAuthCookie(res, newToken);
    await addToBlacklist(token, decoded.exp * 1000);

    return res.status(200).json({ success: true, token: newToken, user: decoded });
  } catch (err) {
    console.error("Token refresh error:", err);
    return res.status(401).json({ success: false, message: EXPIRED_MSG });
  }
};

export const switchCompany = async (req, res, next) => {
  try {
    const { companyId } = req.body;
    if (!companyId) {
      return next(createError(400, "companyId is required"));
    }

    const targetCompany = await normalizeCompanyPayload(companyId);
    if (!targetCompany) {
      return next(createError(404, "Company not found"));
    }

    // `isActive` is a billing/reporting classification, not a reliable "disable this company" switch —
    // a company can legitimately be isActive:false while still fully operational (see the Monthly
    // Revenue audit this flag caused), and neither loginUser nor the CompanySwitcher UI gates on it
    // (both key off `locked` only). Gating here too made switching into such a company 403 with a
    // confusing error even though the UI showed it as selectable. `archived` stays a real gate.
    if (String(targetCompany.accountStatus || "").toLowerCase() === "archived" && !isSystemAdminUser(req.user)) {
      return next(createError(403, "This company has been archived and cannot be selected. Contact Milik/System Admin."));
    }

    if (targetCompany.locked && !isSystemAdminUser(req.user)) {
      return next(createError(403, "This company account has been locked. Contact Milik/System Admin."));
    }

    if (req.user?.isSystemAdmin || req.user?.superAdminAccess) {
      const adminUser = buildSystemAdminUserPayload(targetCompany);

      const token = jwt.sign(
        {
          id: "milik-admin",
          email: adminUser.email,
          profile: adminUser.profile,
          superAdminAccess: true,
          adminAccess: true,
          isSystemAdmin: true,
          company: targetCompany._id,
        },
        getJWTSecret(),
        JWT_OPTIONS
      );

      attachAuthCookie(res, token);

      return res.status(200).json({
        success: true,
        token,
        user: adminUser,
        company: targetCompany,
        message: "Company switched successfully",
      });
    }

    const user = await User.findById(req.user.id);

    if (!user) {
      return next(createError(404, "User not found"));
    }

    if (!userCanAccessCompany(user, companyId)) {
      return next(createError(403, "You do not have access to this company"));
    }

    await User.updateOne({ _id: user._id }, { $set: { company: companyId } });

    const nextUserPayload = { ...user.toObject(), company: targetCompany._id };
    const token = createAuthToken(nextUserPayload);
    const userDetails = sanitizeUserForResponse(await attachCompanyCollections(nextUserPayload));
    userDetails.company = targetCompany;

    attachAuthCookie(res, token);

    return res.status(200).json({
      success: true,
      token,
      user: userDetails,
      company: targetCompany,
      message: "Company switched successfully",
    });
  } catch (err) {
    next(err);
  }
};

export const createSuperAdmin = async (req, res, next) => {
  return next(
    createError(
      410,
      "Super admin creation is disabled. Use embedded Milik admin credentials to login."
    )
  );
};

// ── Support "view as user" (Milik admins) ──
// A Milik admin sees Milik exactly as one user does: that user's companies, modules and rights.
// Read-only (utils/viewAsGuard.js blocks every change), 30 minutes, never renewed, and recorded in the
// user's own company audit log at start and end. Starting it needs an authenticator code (requireStepUp).
export const VIEW_AS_MINUTES = 30;

export const startViewAs = async (req, res, next) => {
  try {
    if (req.user?.viewAs) return next(createError(400, "End the current view-as session first."));
    const user = await User.findById(req.body?.userId);
    if (!user) return next(createError(404, "User not found"));
    if (isSystemAdminUser(user)) return next(createError(400, "Milik admins can't be viewed as."));
    if (!user.isActive || user.locked || user.userControl === false) return next(createError(400, "This user is inactive, locked, or has account access disabled, so they can't sign in either."));
    if (!user.company) return next(createError(400, "This user has no company."));
    const home = await Company.findById(user.company).select("companyName locked").lean();
    if (!home) return next(createError(400, "This user's company no longer exists."));
    if (home.locked) return next(createError(400, `${home.companyName} is locked, so its users can't sign in. Unlock it first to view as this user.`));

    const by = String(req.user?.email || "milik-admin");
    const startedAt = Date.now();
    const token = createAuthToken(user, {
      extraClaims: { viewAs: { by, startedAt } },
      options: { ...JWT_OPTIONS, expiresIn: `${VIEW_AS_MINUTES}m` },
    });
    const userDetails = sanitizeUserForResponse(await attachCompanyCollections(user));
    const name = `${user.surname || ""} ${user.otherNames || ""}`.trim() || user.email;
    const viewAsReason = String(req.body?.reason || "").replace(/\s+/g, " ").trim().slice(0, 300);

    await logAuditEvent({
      req,
      company: user.company,
      actor: { email: by, surname: `Milik support (${by})` },
      action: "support.view_as_started",
      category: "auth",
      severity: "critical",
      targetType: "User",
      targetId: user._id,
      targetName: name,
      message: `Milik support (${by}) started viewing Milik as ${name} — read-only, ${VIEW_AS_MINUTES} minutes${viewAsReason ? `. Reason: ${viewAsReason}` : ""}`,
      metadata: { reason: viewAsReason },
    });

    // no auth cookie: the admin's own cookie session stays as it was, ready for when this ends
    res.status(200).json({
      success: true,
      token,
      user: userDetails,
      company: userDetails.company || null,
      viewAs: { by, startedAt, expiresAt: startedAt + VIEW_AS_MINUTES * 60 * 1000, name, email: user.email },
    });
  } catch (err) {
    next(err);
  }
};

export const endViewAs = async (req, res, next) => {
  try {
    const viewAs = req.user?.viewAs;
    if (!viewAs) return next(createError(400, "This is not a view-as session."));
    const rawToken = req.headers?.authorization?.startsWith("Bearer ") ? req.headers.authorization.slice(7) : null;
    if (rawToken && req.user.exp) await addToBlacklist(rawToken, req.user.exp * 1000);
    const minutes = Math.max(1, Math.round((Date.now() - Number(viewAs.startedAt || Date.now())) / 60000));
    await logAuditEvent({
      req,
      company: req.user.company,
      actor: { email: viewAs.by, surname: `Milik support (${viewAs.by})` },
      action: "support.view_as_ended",
      category: "auth",
      severity: "important",
      targetType: "User",
      targetId: req.user.id,
      targetName: req.user.email,
      message: `Milik support (${viewAs.by}) stopped viewing as ${req.user.email} after ${minutes} min`,
    });
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
};
