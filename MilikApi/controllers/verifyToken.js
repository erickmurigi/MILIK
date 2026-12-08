import jwt from "jsonwebtoken";
import Company from "../models/Company.js";
import User, { USER_SECURITY_CACHE_TOPIC } from "../models/User.js";
import { createError } from "../utils/error.js";
import { hasModuleAccess, serializeCompanyForClient } from "../utils/companyModules.js";
import { getAccessibleCompanyIds, hasCompanyActionPermission, isSystemAdminUser } from "../utils/permissionControl.js";
import { extractAuthCookieToken } from "../utils/authCookie.js";
import { isBlacklisted, isBlacklistedAsync } from "../utils/tokenBlacklist.js";
import { invalidate, onInvalidate } from "../utils/cacheBus.js";
import { COMPANY_CACHE_TOPIC } from "../models/Company.js";

// In-process cache: companyId → { company, cachedAt }
// Avoids a MongoDB round-trip on every authenticated request.
// 60-second TTL; max 500 entries (companies change rarely).
const _companyCache = new Map();
const COMPANY_CACHE_TTL_MS = 60_000;
const COMPANY_CACHE_MAX    = 500;

const getCachedCompany = async (companyId) => {
  const hit = _companyCache.get(companyId);
  if (hit && Date.now() - hit.cachedAt < COMPANY_CACHE_TTL_MS) return hit.company;
  const company = await Company.findById(companyId).lean();
  if (company) {
    if (_companyCache.size >= COMPANY_CACHE_MAX) {
      _companyCache.delete(_companyCache.keys().next().value);
    }
    _companyCache.set(companyId, { company, cachedAt: Date.now() });
  } else {
    _companyCache.delete(companyId);
  }
  return company;
};

// The Company model announces every write on this topic (see models/Company.js),
// so all PM2 workers drop their copy at once instead of serving it for up to 60s.
onInvalidate(COMPANY_CACHE_TOPIC, (companyId) => {
  if (companyId == null) _companyCache.clear();
  else _companyCache.delete(String(companyId));
});

export const invalidateCompanyCache = (companyId) => {
  if (companyId) invalidate(COMPANY_CACHE_TOPIC, String(companyId));
};

// In-process cache: userId → { changedAt, cachedAt }. Same shape/TTL/eviction as the company
// cache above, for the same reason — this is checked on every authenticated request, so it must
// stay a cheap in-memory lookup, not a DB round-trip, while still reacting within ~60s worst case
// (and instantly on the worker that actually made the change, via the bus below) to an admin
// changing this specific user's rights.
const _userStampCache = new Map();
const USER_STAMP_CACHE_TTL_MS = 60_000;
const USER_STAMP_CACHE_MAX    = 2000;

// Exported for utils/propertyScope.js, whose cached property list is only trusted while this stamp holds.
export const getCachedPermissionsChangedAt = async (userId) => {
  const hit = _userStampCache.get(userId);
  if (hit && Date.now() - hit.cachedAt < USER_STAMP_CACHE_TTL_MS) return hit.changedAt;
  const doc = await User.findById(userId).select("permissionsChangedAt").lean();
  const changedAt = doc?.permissionsChangedAt ? new Date(doc.permissionsChangedAt) : null;
  if (_userStampCache.size >= USER_STAMP_CACHE_MAX) {
    _userStampCache.delete(_userStampCache.keys().next().value);
  }
  _userStampCache.set(userId, { changedAt, cachedAt: Date.now() });
  return changedAt;
};

onInvalidate(USER_SECURITY_CACHE_TOPIC, (userId) => {
  if (userId == null) _userStampCache.clear();
  else _userStampCache.delete(String(userId));
});

const getJWTSecret = () => {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error("JWT_SECRET environment variable is required");
  }
  return secret;
};

const JWT_VERIFY_OPTIONS = { issuer: "milik-api", audience: "milik-client", algorithms: ["HS256"] };

export const normalizeCompanyId = (company) => {
  if (!company) return null;
  if (typeof company === "string") return company;
  if (company?._id) return String(company._id);
  return String(company);
};

export const canAccessCompanyId = (user, companyId) => {
  if (!companyId) return false;
  if (isSystemAdminUser(user)) return true;
  return getAccessibleCompanyIds(user).includes(String(companyId));
};

const COMPANY_SCOPE_KEYS = new Set([
  "business",
  "businessId",
  "company",
  "companyId",
  "primaryCompany",
  "accessibleCompanies",
  "companyAssignments",
]);

const collectCompanyIdsFromValue = (value, collector) => {
  if (!value) return;

  if (Array.isArray(value)) {
    value.forEach((item) => collectCompanyIdsFromValue(item, collector));
    return;
  }

  if (typeof value === "object") {
    if (value?._id) collector.add(String(value._id));
    if (value?.company) collectCompanyIdsFromValue(value.company, collector);

    Object.entries(value).forEach(([key, nestedValue]) => {
      if (COMPANY_SCOPE_KEYS.has(key)) {
        collectCompanyIdsFromValue(nestedValue, collector);
      }
    });
    return;
  }

  if (typeof value === "string" || typeof value === "number") {
    const normalized = String(value).trim();
    if (normalized) collector.add(normalized);
  }
};

const getRequestedCompanyIds = (req) => {
  const requested = new Set();
  [req.params, req.query, req.body].forEach((source) => collectCompanyIdsFromValue(source, requested));
  return [...requested].filter(Boolean);
};

export const getActiveCompanyIdFromRequest = (req) => {
  const explicit =
    req.headers?.["x-active-company-id"] ||
    req.headers?.["x-company-id"] ||
    req.body?.business ||
    req.body?.businessId ||
    req.body?.company ||
    req.body?.companyId ||
    req.query?.business ||
    req.query?.businessId ||
    req.query?.company ||
    req.query?.companyId ||
    null;

  const explicitId = normalizeCompanyId(explicit);
  if (explicitId && canAccessCompanyId(req.user, explicitId)) return explicitId;

  return normalizeCompanyId(req.user?.company);
};

export const attachResolvedCompany = async (req) => {
  if (req.companyContext) return req.companyContext;

  const companyId = getActiveCompanyIdFromRequest(req);
  if (!companyId) {
    req.companyContext = null;
    return null;
  }

  const company = await getCachedCompany(companyId);
  req.companyContext = company ? serializeCompanyForClient(company, req.user) : null;
  req.userCompany = companyId;
  return req.companyContext;
};

const extractBearerToken = (req) => {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith("Bearer ")) {
    return authHeader.split(" ")[1];
  }

  return extractAuthCookieToken(req.cookies);
};

export const tryAttachUserFromToken = async (req, _res, next) => {
  if (req.user) return next();
  const token = extractBearerToken(req);
  if (!token) return next();

  try {
    const decoded = jwt.verify(token, getJWTSecret(), JWT_VERIFY_OPTIONS);
    const revoked = await isBlacklistedAsync(token);
    // Cache result on req so verifyToken doesn't repeat the DB check for the same token.
    req._checkedToken = token;
    req._tokenRevoked = revoked;
    if (!revoked) req.user = decoded;
  } catch (_error) {
    // leave req.user unset; verifyUser will handle hard auth failures later
  }
  next();
};

export const verifyToken = (req, res, next) => {
  const token = extractBearerToken(req);

  if (!token) {
    return next(createError(401, "You are not authenticated!"));
  }

  jwt.verify(token, getJWTSecret(), JWT_VERIFY_OPTIONS, async (err, user) => {
    if (err) return next(createError(403, "Token is not valid!"));
    try {
      // Reuse the result from tryAttachUserFromToken if it already checked this exact token.
      const revoked = (req._checkedToken === token && req._tokenRevoked !== undefined)
        ? req._tokenRevoked
        : await isBlacklistedAsync(token);
      if (revoked) return next(createError(401, "Session has been revoked. Please log in again."));
    } catch (_e) {
      return next(createError(500, "Authentication check failed"));
    }
    req.user = user;
    // A locked company (by a Milik admin, or a suspended licence) is shut out at once — not only at the
    // next login. Milik admins are never locked out, so they can always fix it.
    // Checked for the company the request acts on too: someone with access to several companies can
    // point a request at another one (x-company-id / ?business=), which must not get round its lock.
    if (user?.company && !isSystemAdminUser(user)) {
      try {
        const ids = [...new Set([String(user.company), String(getActiveCompanyIdFromRequest(req) || "")].filter(Boolean))];
        const companies = await Promise.all(ids.map((id) => getCachedCompany(id)));
        const home = companies.find((company) => company?.locked);
        if (home) {
          const lockedErr = createError(403, home.licence?.lockedByLicence
            ? "This company's Milik subscription is suspended for non-payment. Contact Milik to restore access."
            : "This company account has been locked. Contact Milik/System Admin.");
          lockedErr.data = { code: "COMPANY_LOCKED" };
          return next(lockedErr);
        }
      } catch (_e) {
        // company lookup failure must not lock anyone out
      }
    }
    // A user's rights can change while their token is still well within its 7-day life (routes/
    // user.js's PUT /:id bumps permissionsChangedAt the moment an admin touches their company
    // assignments/module access/permissions/scope). Without this, that change would otherwise only
    // reach an already-signed-in session once /auth/refresh happens to rotate the token near expiry
    // — up to several days later. Rejecting here as a revoked session matches the exact message
    // both clients' axios interceptors already redirect to login on, so no client change is needed.
    // Milik admins stored as users are checked too (losing admin, a lock or a reset must end their open
    // sessions); only the environment-configured admin, which has no user record, is exempt.
    if (user?.id && /^[a-f0-9]{24}$/i.test(String(user.id))) {
      try {
        const changedAt = await getCachedPermissionsChangedAt(String(user.id));
        if (changedAt && Number(user.iat) * 1000 < changedAt.getTime()) {
          return next(createError(401, "Session has been revoked. Please log in again."));
        }
      } catch (_e) {
        // stamp lookup failure must not lock anyone out
      }
    }
    next();
  });
};

export const verifyUser = (req, res, next) => {
  verifyToken(req, res, next);
};

export const verifyAdmin = (req, res, next) => {
  verifyToken(req, res, (err) => {
    if (err) return next(err);

    if (!req.user?.adminAccess && !isSystemAdminUser(req.user)) {
      return next(createError(403, "Admin access required"));
    }

    next();
  });
};

// Requires setup or admin access — for company configuration endpoints
export const verifySetupAccess = (req, res, next) => {
  verifyToken(req, res, (err) => {
    if (err) return next(err);

    if (!req.user?.setupAccess && !req.user?.adminAccess && !isSystemAdminUser(req.user)) {
      return next(createError(403, "Setup or admin access required"));
    }

    next();
  });
};

export const verifySuperAdmin = (req, res, next) => {
  verifyToken(req, res, (err) => {
    if (err) return next(err);

    if (!isSystemAdminUser(req.user)) {
      return next(createError(403, "Super Admin access required"));
    }

    next();
  });
};

export const verifyCompanyScope = (req, res, next) => {
  verifyToken(req, res, (err) => {
    if (err) return next(err);

    if (isSystemAdminUser(req.user)) {
      return next();
    }

    if (!req.user?.company) {
      return next(createError(403, "No company associated with user"));
    }

    req.userCompany = normalizeCompanyId(req.user.company);
    next();
  });
};

// Modules that grant access to the shared accounting layer (Chart of Accounts + Journal Entries).
// Any company with at least one of these modules enabled can read GL data.
// Only the "accounts" module grants write/admin access to the COA.
export const GL_ACCESS_MODULES = ["accounts", "propertyManagement", "hr", "carwash"];

export const requireCompanyModule = (moduleKeyOrKeys, options = {}) => {
  // Accept a string or array. Array = OR semantics: company must have at least one.
  const moduleKeys = Array.isArray(moduleKeyOrKeys) ? moduleKeyOrKeys : [moduleKeyOrKeys];

  return async (req, res, next) => {
    try {
      if (isSystemAdminUser(req.user)) {
        return next();
      }

      if (!getActiveCompanyIdFromRequest(req)) {
        return next(createError(403, "No company associated with user"));
      }

      const company = await attachResolvedCompany(req);
      if (!company) {
        return next(createError(404, "Company not found"));
      }

      const hasAccess = moduleKeys.some((key) => hasModuleAccess(req.user, company, key, options));
      if (!hasAccess) {
        const label = moduleKeys.length === 1 ? moduleKeys[0] : `one of [${moduleKeys.join(", ")}]`;
        return next(createError(403, `${label} module is not enabled for this company or user`));
      }

      next();
    } catch (error) {
      next(error);
    }
  };
};

export const requireCompanyPermission = (resource, action = "view", moduleKey = null) => {
  return async (req, _res, next) => {
    try {
      if (isSystemAdminUser(req.user)) return next();
      // `action` may be a function of req when the permission needed depends on the request body
      // (e.g. expense requisitions: one PUT /:id/status route covers submit/approve/reject/cancel,
      // each needing a different permission) rather than being fixed per-route.
      const resolvedAction = typeof action === "function" ? action(req) : action;
      const company = await attachResolvedCompany(req);
      const allowed = hasCompanyActionPermission({
        user: req.user,
        company,
        moduleKey,
        resource,
        action: resolvedAction,
      });
      if (!allowed) {
        return next(createError(403, `Permission denied for ${resource}.${resolvedAction}`));
      }
      next();
    } catch (error) {
      next(error);
    }
  };
};

export const loadCompanyContext = async (req, res, next) => {
  try {
    await attachResolvedCompany(req);
    next();
  } catch (error) {
    next(error);
  }
};

// Portal sessions (ESS employees, landlord-portal landlords, …) carry their own token
// shape — no `company` claim, no isSystemAdmin — and are authorized entirely by their
// own route-level middleware (verifyESS / verifyLandlordPortalToken), never this
// staff-session company-scope check. Mirrors the same exemption enforceRoutePermissions
// (utils/routePermissionGuard.js) already applies for "hrEmployee". Exempted by path too,
// not just role — the portal LOGIN routes have no token of that shape yet, so a stray
// staff cookie sent along for free on a same-origin request (the browser does this
// automatically, no special config needed) must not be allowed to block them.
const PORTAL_SESSION_ROLES = new Set(["hrEmployee", "landlordPortal"]);
const PORTAL_SESSION_PATH_PREFIXES = ["/api/hr/ess", "/api/landlord-portal"];

export const enforceRequestedCompanyScope = (req, _res, next) => {
  try {
    if (
      !req.user ||
      isSystemAdminUser(req.user) ||
      PORTAL_SESSION_ROLES.has(req.user?.role) ||
      PORTAL_SESSION_PATH_PREFIXES.some((prefix) => req.path.startsWith(prefix))
    ) {
      return next();
    }

    // Same resolution attachResolvedCompany/getActiveCompanyIdFromRequest already use elsewhere
    // (the client's asserted active-company header/body/query, but ONLY once canAccessCompanyId
    // confirms this user may actually use it — otherwise it falls back to the JWT's own claim).
    // This used to read req.user.company alone: a user who legitimately switches their active
    // company (honored everywhere else via that header, the instant the switch happens) could
    // still get a false "cross-company" rejection here for as long as the JWT's own company claim
    // hadn't caught up yet — client state updates immediately, the token only on its next refresh.
    const activeCompanyId = getActiveCompanyIdFromRequest(req);
    if (!activeCompanyId) {
      return next(createError(403, "No active company selected for this request"));
    }

    const requestedCompanyIds = getRequestedCompanyIds(req);
    const invalidCompanyId = requestedCompanyIds.find(
      (companyId) => String(companyId) !== String(activeCompanyId)
    );

    if (invalidCompanyId) {
      return next(createError(403, "Cross-company requests are not allowed in the current session"));
    }

    req.userCompany = activeCompanyId;
    next();
  } catch (error) {
    next(error);
  }
};
