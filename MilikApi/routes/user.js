import express from 'express';
import { assertSeatAvailable } from '../services/licenceService.js';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import User from '../models/User.js';
import Company from '../models/Company.js';
import Property from '../models/Property.js';
import { getAssignedPropertyIds } from '../utils/propertyScope.js';
import { verifyUser } from '../controllers/verifyToken.js';
import { normalizeCompanyModules, serializeCompanyForClient } from '../utils/companyModules.js';
import { buildTemporaryPassword, normalizeBoolean } from '../utils/onboardingAccess.js';
import { sendUserOnboardingEmail } from '../utils/onboardingMailer.js';
import { ACCESS_MATRIX, sanitizePermissionMap } from '../utils/accessMatrix.js';
import { logAuditEvent } from '../utils/auditLogger.js';
import { changedCompanyIds, describeAccessChanges } from '../utils/accessDiff.js';
import { escapeRegex } from '../utils/escapeRegex.js';
import { getCompanyAssignment, getScopedPermissions, hasCompanyActionPermission } from '../utils/permissionControl.js';
import { requireStepUp } from '../services/adminTwoFactorService.js';

// Fields that decide what a user can reach. Only someone with the users.update right may change them;
// a user editing their own profile keeps their access exactly as an administrator set it.
const ACCESS_FIELDS = ['profile', 'primaryCompany', 'accessibleCompanies', 'companyAssignments', 'moduleAccess', 'permissions', 'rights', 'setupAccess', 'companySetupAccess'];

const router = express.Router();

const COMPANY_SELECT = 'companyName companyCode baseCurrency logo country town email phoneNo slogan companyMode modules fiscalStartMonth fiscalStartYear operationPeriodType isActive accountStatus';
const isSystemAdmin = (user = {}) => Boolean(user?.isSystemAdmin || user?.superAdminAccess);
const SYSTEM_ACCESS_FIELDS = ['superAdminAccess', 'isSystemAdmin', 'isSystemAuditUser', 'adminAccess'];
const userId = (user = {}) => String(user?._id || user?.id || '');
const hasSystemAccessPayload = (payload = {}) => SYSTEM_ACCESS_FIELDS.some((field) => payload[field] === true);
const hasRequiredUserFields = (body = {}) => ['surname', 'otherNames', 'idNumber', 'email', 'phoneNumber', 'profile'].every((field) => String(body[field] || '').trim());

const userAccessibleCompanyIds = (user = {}) => {
  if (isSystemAdmin(user)) return [];
  return [...new Set([
    user?.company?._id || user?.company,
    user?.primaryCompany?._id || user?.primaryCompany,
    ...(Array.isArray(user?.accessibleCompanies) ? user.accessibleCompanies.map((item) => item?._id || item) : []),
    ...(Array.isArray(user?.companyAssignments) ? user.companyAssignments.map((item) => item?.company?._id || item?.company) : []),
  ].filter(Boolean).map(String))];
};

const canAccessCompany = (user = {}, companyId) => {
  if (!companyId) return false;
  if (isSystemAdmin(user)) return true;
  return userAccessibleCompanyIds(user).includes(String(companyId));
};

const buildCompanyIds = (payload = {}) => {
  const primary = String(payload.primaryCompany || payload.company || '');
  const accessible = Array.isArray(payload.accessibleCompanies) ? payload.accessibleCompanies.map(String) : [];
  const fromAssignments = Array.isArray(payload.companyAssignments) ? payload.companyAssignments.map((a) => String(a?.company || '')).filter(Boolean) : [];
  return [...new Set([primary, ...accessible, ...fromAssignments].filter(Boolean))];
};

export const enabledModuleAccessDefaults = (company = {}) => {
  const modules = normalizeCompanyModules(company?.modules || {});
  const keyMap = {
    propertyManagement: 'propertyMgmt',
    propertySale: 'propertySale',
    facilityManagement: 'facilityManagement',
    hotelManagement: 'hotelManagement',
    accounts: 'accounts',
    revenueRecognition: 'revenueRecognition',
    telcoDealership: 'telcoDealership',
    inventory: 'inventory',
    procurement: 'procurement',
    hr: 'humanResource',
    incidentManagement: 'incidentManagement',
    sacco: 'sacco',
    projectManagement: 'projectManagement',
    assetValuation: 'assetValuation',
    crm: 'crm',
    dms: 'dms',
    academics: 'academics',
    pos: 'inventory',
  };

  return Object.entries(modules).reduce((acc, [moduleKey, enabled]) => {
    if (!enabled) return acc;
    const accessKey = keyMap[moduleKey] || moduleKey;
    if (accessKey === 'retailOutlet') return acc;
    acc[accessKey] = 'View only';
    return acc;
  }, {});
};

export const sanitizeModuleAccess = (company = {}, rawAccess = {}) => {
  const defaults = enabledModuleAccessDefaults(company);
  const allowedValues = new Set(['Not allowed', 'View only', 'Full access']);
  const next = { ...defaults };

  Object.keys(defaults).forEach((key) => {
    const candidate = rawAccess?.[key];
    if (allowedValues.has(candidate)) {
      next[key] = candidate;
    }
  });

  if (rawAccess?.hidePayDetails !== undefined) {
    next.hidePayDetails = Boolean(rawAccess.hidePayDetails);
  }

  return next;
};

const sanitizePropertyIds = (value) => [...new Set((Array.isArray(value) ? value : [])
  .map((item) => String(item?._id || item || ''))
  .filter((id) => /^[a-f0-9]{24}$/i.test(id)))];

// Every selected property must belong to the company of its assignment (one query for all of them).
const assertAssignmentProperties = async (assignments = []) => {
  const wanted = assignments.flatMap((a) => (a.properties || []).map((id) => ({ id, company: String(a.company) })));
  if (!wanted.length) return;
  const found = await Property.find({ _id: { $in: wanted.map((w) => w.id) } }).select('business').lean();
  const companyOf = new Map(found.map((p) => [String(p._id), String(p.business)]));
  const bad = wanted.find((w) => companyOf.get(w.id) !== w.company);
  if (bad) {
    const err = new Error('One or more selected properties do not belong to that company');
    err.status = 400;
    throw err;
  }
};

// An assignment sent without `properties` keeps whatever the user already had for that company.
const keepExistingProperties = (assignments = [], existingAssignments = []) => {
  const existing = new Map((existingAssignments || []).map((a) => [String(a?.company?._id || a?.company || ''), a]));
  return assignments.map((a) => (a.properties !== undefined ? a : {
    ...a,
    properties: sanitizePropertyIds(existing.get(String(a.company))?.properties),
  }));
};

// Validate and cap the property lists of freshly sanitized assignments (create and edit share this).
const finalizeAssignmentProperties = async (assignments = [], caller = {}, existingAssignments = []) => {
  const filled = keepExistingProperties(assignments, existingAssignments);
  await assertAssignmentProperties(filled);
  return capPropertiesToCaller(filled, caller);
};

// A user manager who is limited to some properties can only hand out those (or fewer). Company admins
// and Milik admins are unrestricted, so this only bites for a scoped non-admin manager.
const capPropertiesToCaller = async (assignments = [], caller = {}) => {
  if (isAccessManager(caller)) return assignments;
  const callerId = userId(caller);
  return Promise.all(assignments.map(async (assignment) => {
    const allowed = await getAssignedPropertyIds(callerId, String(assignment.company));
    if (allowed === null) return assignment;
    const allowedSet = new Set(allowed);
    const requested = (assignment.properties || []).filter((id) => allowedSet.has(id));
    return { ...assignment, properties: requested.length ? requested : [...allowed] };
  }));
};

const sanitizeAssignments = (assignments = [], companyDocs = [], fallbackModuleAccess = {}, fallbackPermissions = {}) => {
  const companyMap = new Map(companyDocs.map((company) => [String(company._id), company]));
  const seen = new Set();

  return (Array.isArray(assignments) ? assignments : [])
    .filter((item) => item?.company && companyMap.has(String(item.company)))
    .map((item) => {
      const companyId = String(item.company);
      const company = companyMap.get(companyId);
      const carwashBranch = item?.carwashBranch
        ? (mongoose.Types.ObjectId.isValid(String(item.carwashBranch)) ? String(item.carwashBranch) : null)
        : null;
      return {
        company: companyId,
        moduleAccess: sanitizeModuleAccess(company, item?.moduleAccess && typeof item.moduleAccess === 'object' ? item.moduleAccess : fallbackModuleAccess),
        permissions: sanitizePermissionMap(item?.permissions && typeof item.permissions === 'object' ? item.permissions : fallbackPermissions),
        rights: Array.isArray(item?.rights) ? item.rights.map(String) : [],
        carwashBranch: carwashBranch || null,
        // Property Management property access (empty = all). Ownership is checked by assertAssignmentProperties.
        // Left undefined when the client didn't send it, so an edit from a screen that doesn't show
        // property access never silently widens a limited user (see keepExistingProperties).
        properties: item?.properties === undefined ? undefined : sanitizePropertyIds(item.properties),
      };
    })
    .filter((item) => {
      if (seen.has(item.company)) return false;
      seen.add(item.company);
      return true;
    });
};

const serializeUser = async (userDoc) => {
  const plain = userDoc?.toObject ? userDoc.toObject() : { ...(userDoc || {}) };
  const ids = [...new Set([
    plain.company?._id || plain.company,
    plain.primaryCompany?._id || plain.primaryCompany,
    ...(Array.isArray(plain.accessibleCompanies) ? plain.accessibleCompanies.map((item) => item?._id || item) : []),
    ...(Array.isArray(plain.companyAssignments) ? plain.companyAssignments.map((item) => item?.company?._id || item?.company) : []),
  ].filter(Boolean).map(String))];

  const companies = await Company.find({ _id: { $in: ids } }).select(COMPANY_SELECT).lean();
  const map = new Map(companies.map((item) => [String(item._id), serializeCompanyForClient(item, plain)]));

  plain.company = map.get(String(plain.company?._id || plain.company || '')) || null;
  plain.primaryCompany = map.get(String(plain.primaryCompany?._id || plain.primaryCompany || '')) || plain.company;
  plain.accessibleCompanies = (Array.isArray(plain.accessibleCompanies) ? plain.accessibleCompanies : []).map((item) => map.get(String(item?._id || item || ''))).filter(Boolean);
  plain.companyAssignments = (Array.isArray(plain.companyAssignments) ? plain.companyAssignments : []).map((item) => ({
    ...item,
    company: map.get(String(item?.company?._id || item?.company || '')) || null,
    permissions: sanitizePermissionMap(item?.permissions || {}),
  }));

  delete plain.password;
  delete plain.resetPasswordToken;
  delete plain.resetPasswordExpire;
  return plain;
};

const buildAccessSummary = (user = {}) => {
  const assignments = Array.isArray(user?.companyAssignments) ? user.companyAssignments : [];
  const enabledModules = new Set();
  const grantedPermissions = [];

  assignments.forEach((assignment) => {
    Object.entries(assignment?.moduleAccess || {}).forEach(([key, value]) => {
      if (value === 'View only' || value === 'Full access') enabledModules.add(key);
    });
    const permissions = sanitizePermissionMap(assignment?.permissions || {});
    Object.entries(permissions).forEach(([resource, actions]) => {
      Object.entries(actions || {}).forEach(([action, allowed]) => {
        if (allowed) grantedPermissions.push(`${resource}.${action}`);
      });
    });
  });

  // companyId → number of properties, only for companies where the user is limited to some properties
  // (admins are never limited, so they never appear here).
  const propertyLimits = {};
  if (!user?.adminAccess && !isSystemAdmin(user)) {
    assignments.forEach((assignment) => {
      const count = Array.isArray(assignment?.properties) ? assignment.properties.length : 0;
      if (count) propertyLimits[String(assignment?.company?._id || assignment?.company || '')] = count;
    });
  }

  return {
    assignedCompanies: buildCompanyIds(user).length,
    enabledModules: [...enabledModules],
    permissionCount: grantedPermissions.length,
    propertyLimits,
  };
};

const ensureSharedCompanyAccess = async (requestUser, targetUser) => {
  if (isSystemAdmin(requestUser)) return true;
  const authUser = await User.findById(requestUser.id).select('company primaryCompany accessibleCompanies companyAssignments');
  return buildCompanyIds(targetUser.toObject ? targetUser.toObject() : targetUser).some((id) => canAccessCompany(authUser, id));
};

// Delete / lock / reset-password act on the whole account, so (like edit) a company admin may only
// do them to users who belong to their company alone — never to someone who also works elsewhere.
const ensureOwnsUserOutright = async (requestUser, targetUser) => {
  if (isSystemAdmin(requestUser)) return true;
  const authUser = await User.findById(userId(requestUser)).select('company').lean();
  const ownCompanyId = String(authUser?.company || '');
  const targetCompanyIds = buildCompanyIds(targetUser.toObject ? targetUser.toObject() : targetUser);
  return Boolean(ownCompanyId) && targetCompanyIds.length > 0 && targetCompanyIds.every((id) => id === ownCompanyId);
};
const OTHER_COMPANY_MESSAGE = 'This user also works in another company. Only Milik Admin can change their account.';

// Milik admins and company admins manage access freely. Anyone else holding users.create/update may
// only hand out what they hold themselves, and may not touch admin-level accounts.
const isAccessManager = (user = {}) => isSystemAdmin(user) || Boolean(user?.adminAccess);
const isPrivilegedUser = (user = {}) => Boolean(user?.adminAccess || user?.setupAccess || user?.companySetupAccess || isSystemAdmin(user));
const PRIVILEGED_TARGET_MESSAGE = 'Only a company admin can change an admin or setup account.';
const ACCESS_RANK = { 'Not allowed': 0, 'View only': 1, 'Full access': 2 };
const RANK_ACCESS = ['Not allowed', 'View only', 'Full access'];

const capAssignmentsToCaller = (assignments = [], caller = {}, companyDocs = []) => {
  if (isAccessManager(caller)) return assignments;
  const companyById = new Map(companyDocs.map((c) => [String(c._id), c]));
  return assignments.map((assignment) => {
    const company = companyById.get(String(assignment.company)) || { _id: assignment.company };
    const callerModules = getCompanyAssignment(caller, assignment.company)?.moduleAccess || caller.moduleAccess || {};
    const moduleAccess = { ...assignment.moduleAccess };
    Object.entries(moduleAccess).forEach(([key, level]) => {
      if (!(level in ACCESS_RANK)) return;
      const callerRank = ACCESS_RANK[callerModules[key]] ?? 0;
      if (ACCESS_RANK[level] > callerRank) moduleAccess[key] = RANK_ACCESS[callerRank];
    });
    // Deny whatever the account would get (a ticked box, or its module level) that the caller can't do
    // themselves. Only those keys are written, so the permission map — and the login token — stay small.
    const permissions = { ...assignment.permissions };
    const target = { company: assignment.company, companyAssignments: [{ company: assignment.company, moduleAccess, permissions }] };
    for (const { resource, moduleKey, actions } of ACCESS_MATRIX) {
      for (const action of actions) {
        if (!hasCompanyActionPermission({ user: target, company, moduleKey, resource, action })) continue;
        if (hasCompanyActionPermission({ user: caller, company, moduleKey, resource, action })) continue;
        permissions[resource] = { ...(permissions[resource] || {}), [action]: false };
      }
    }
    return { ...assignment, moduleAccess, permissions };
  });
};

// Full user records (emails, phones, permission maps) need user-management rights. users.view has no
// module, so hasCompanyActionPermission would default it to allowed — require an explicit grant.
const canReadUserList = (user = {}, companyId) => isAccessManager(user)
  || getScopedPermissions(user, companyId)?.users?.view === true
  || ['create', 'update'].some((action) => hasCompanyActionPermission({ user, company: companyId, resource: 'users', action }));

// The audit trail of an access change: exactly which rights were given or taken away (before → after),
// with company names, so an investigation never has to guess what "Updated user X" changed.
const accessChangeAudit = async (before, after) => {
  const { changes } = describeAccessChanges(before, after);
  if (!changes.length) return { changes, summary: '' };
  const ids = changedCompanyIds(changes);
  const names = ids.length
    ? new Map((await Company.find({ _id: { $in: ids } }).select('companyName').lean()).map((c) => [String(c._id), c.companyName]))
    : new Map();
  const { summary } = describeAccessChanges(before, after, names);
  return { changes: changes.map((c) => (c.company ? { ...c, companyName: names.get(c.company) || null } : c)), summary };
};

router.get('/', verifyUser, async (req, res) => {
  try {
    const { companyId, search: rawSearch, status = 'all', moduleKey = '', profile = '' } = req.query;
    const search = escapeRegex(rawSearch);
    const safePage = Math.max(Number(req.query.page) || 1, 1);
    const maxLimit = isSystemAdmin(req.user) ? 1000 : 200;
    const safeLimit = Math.min(Math.max(Number(req.query.limit) || 100, 1), maxLimit);

    let accessibleIds = [];
    if (!isSystemAdmin(req.user)) {
      const authUser = await User.findById(req.user.id).select('company primaryCompany accessibleCompanies companyAssignments');
      accessibleIds = userAccessibleCompanyIds(authUser);
    }

    const requestedCompanyIds = companyId ? [String(companyId)] : accessibleIds;

    if (!isSystemAdmin(req.user)) {
      if (!requestedCompanyIds.length || requestedCompanyIds.some((id) => !accessibleIds.includes(String(id)))) {
        return res.status(403).json({ message: 'You do not have access to this company' });
      }
      if (!requestedCompanyIds.every((id) => canReadUserList(req.user, id))) {
        return res.status(403).json({ message: 'Permission denied for users.view' });
      }
    }

    // ObjectIds, not strings: the status-count aggregate below doesn't cast like find() does
    const scopeIds = requestedCompanyIds.filter((id) => mongoose.Types.ObjectId.isValid(String(id))).map((id) => new mongoose.Types.ObjectId(String(id)));
    const query = requestedCompanyIds.length > 0
      ? {
          isSystemAuditUser: { $ne: true },
          $or: [
            { company: { $in: scopeIds } },
            { primaryCompany: { $in: scopeIds } },
            { accessibleCompanies: { $in: scopeIds } },
          ],
        }
      : { isSystemAuditUser: { $ne: true } };

    // Filters that always apply, independent of the status tab — kept separate from the status
    // clause so "locked" can be counted across the whole filtered set below, not just this page.
    const commonFilters = [];

    if (search) {
      commonFilters.push({
        $or: [
          { surname: { $regex: search, $options: 'i' } },
          { otherNames: { $regex: search, $options: 'i' } },
          { email: { $regex: search, $options: 'i' } },
          { phoneNumber: { $regex: search, $options: 'i' } },
        ],
      });
    }

    if (moduleKey) {
      commonFilters.push({ [`companyAssignments.moduleAccess.${moduleKey}`]: { $in: ['View only', 'Full access'] } });
    }

    if (profile) {
      const profiles = String(profile).split(',').map((p) => p.trim()).filter(Boolean);
      if (profiles.length) commonFilters.push({ profile: profiles.length > 1 ? { $in: profiles } : profiles[0] });
    }

    if (commonFilters.length) query.$and = commonFilters;

    const normalizedStatus = String(status || 'all').toLowerCase();
    const statusClause = normalizedStatus === 'active' ? { locked: { $ne: true }, isActive: { $ne: false } }
      : normalizedStatus === 'locked' ? { locked: true }
      : normalizedStatus === 'inactive' ? { isActive: false }
      : null;

    const listQuery = statusClause ? { ...query, $and: [...commonFilters, statusClause] } : query;
    const filteredQuery = commonFilters.length ? { ...query, $and: commonFilters } : query;

    // status counts across the whole filtered set (every status tab), in the same round trip
    const [users, total, statusRows] = await Promise.all([
      User.find(listQuery).sort({ createdAt: -1 }).skip((safePage - 1) * safeLimit).limit(safeLimit).lean(),
      User.countDocuments(listQuery),
      User.aggregate([
        { $match: filteredQuery },
        { $group: {
          _id: null,
          all: { $sum: 1 },
          locked: { $sum: { $cond: [{ $eq: ['$locked', true] }, 1, 0] } },
          inactive: { $sum: { $cond: [{ $and: [{ $ne: ['$locked', true] }, { $eq: ['$isActive', false] }] }, 1, 0] } },
        } },
      ]),
    ]);
    const { all = 0, locked: lockedTotal = 0, inactive = 0 } = statusRows[0] || {};
    const statusCounts = { all, active: all - lockedTotal - inactive, locked: lockedTotal, inactive };

    // Collect all company IDs referenced across all users in one pass — batch to avoid N+1
    const flatIds = users.flatMap((u) => {
      const ids = [u.company?._id || u.company, u.primaryCompany?._id || u.primaryCompany];
      if (Array.isArray(u.accessibleCompanies)) u.accessibleCompanies.forEach((c) => ids.push(c?._id || c));
      if (Array.isArray(u.companyAssignments)) u.companyAssignments.forEach((a) => ids.push(a?.company?._id || a?.company));
      return ids.filter(Boolean).map(String);
    });
    const allCompanyIds = Array.from(new Set(flatIds));

    const companyDocs = allCompanyIds.length
      ? await Company.find({ _id: { $in: allCompanyIds } }).select(COMPANY_SELECT).lean()
      : [];
    const companyById = new Map(companyDocs.map((c) => [String(c._id), c]));

    const serializedUsers = users.map((plain) => {
      const resolveCompany = (ref) => {
        const id = String(ref?._id || ref || '');
        const doc = companyById.get(id);
        return doc ? serializeCompanyForClient(doc, plain) : null;
      };
      const result = { ...plain };
      result.company = resolveCompany(plain.company);
      result.primaryCompany = resolveCompany(plain.primaryCompany) || result.company;
      result.accessibleCompanies = (Array.isArray(plain.accessibleCompanies) ? plain.accessibleCompanies : []).map(resolveCompany).filter(Boolean);
      result.companyAssignments = (Array.isArray(plain.companyAssignments) ? plain.companyAssignments : []).map((a) => ({
        ...a,
        company: resolveCompany(a?.company),
        permissions: sanitizePermissionMap(a?.permissions || {}),
      }));
      delete result.password;
      delete result.resetPasswordToken;
      delete result.resetPasswordExpire;
      return { ...result, accessSummary: buildAccessSummary(result) };
    });

    res.json({ users: serializedUsers, totalPages: Math.ceil(total / safeLimit), currentPage: safePage, total, lockedTotal, statusCounts });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// System Admin: how many users each company has (a user counts once for every company they can open),
// counted in the database instead of downloading every user to count them in the browser.
router.get('/company-counts', verifyUser, async (req, res) => {
  try {
    if (!isSystemAdmin(req.user)) return res.status(403).json({ message: 'Only Milik admins can see user counts' });
    const [rows, total] = await Promise.all([
      User.aggregate([
        { $match: { isSystemAuditUser: { $ne: true } } },
        {
          $project: {
            ids: {
              $setUnion: [
                { $filter: { input: ['$company', '$primaryCompany'], cond: { $ne: ['$$this', null] } } },
                { $ifNull: ['$accessibleCompanies', []] },
                { $ifNull: ['$companyAssignments.company', []] },
              ],
            },
          },
        },
        { $unwind: '$ids' },
        { $group: { _id: '$ids', n: { $sum: 1 } } },
      ]),
      User.countDocuments({ isSystemAuditUser: { $ne: true } }),
    ]);
    res.json({ counts: Object.fromEntries(rows.map((r) => [String(r._id), r.n])), total });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// Names only, for "pick a person" fields (sales agents, account managers, portal links). Any user of
// the company may read it — no emails/phones beyond the login email, no permission maps.
router.get('/lookup', verifyUser, async (req, res) => {
  try {
    const companyId = String(req.query.companyId || req.user?.company || '');
    if (!mongoose.Types.ObjectId.isValid(companyId)) return res.status(400).json({ message: 'companyId is required' });
    if (!isSystemAdmin(req.user)) {
      const authUser = await User.findById(userId(req.user)).select('company primaryCompany accessibleCompanies companyAssignments').lean();
      if (!userAccessibleCompanyIds(authUser).includes(companyId)) return res.status(403).json({ message: 'You do not have access to this company' });
    }
    const users = await User.find({
      isSystemAuditUser: { $ne: true },
      $or: [{ company: companyId }, { primaryCompany: companyId }, { accessibleCompanies: companyId }],
    })
      .select('surname otherNames email profile locked isActive lastLogin')
      .sort({ surname: 1, otherNames: 1 })
      .limit(1000)
      .lean();
    res.json({ users });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// ─── Access report: who can do what in one company ───────────────────────────────────────────────
// Every user of the company and every right they effectively have — decided by the same function the
// server enforces with (hasCompanyActionPermission), so the report can never disagree with reality.
// "Sensitive" marks rights an auditor asks about: anything that deletes, reverses, approves, pays out
// or closes, plus managing users and company settings.
const SENSITIVE_ACTIONS = new Set([
  'delete', 'reverse', 'approve', 'approveHighValue', 'refund', 'process', 'close', 'lock', 'repair', 'reopen',
  'writeoff', 'writeOff', 'void', 'override', 'payout', 'transfer', 'pay', 'run', 'dispose', 'terminate', 'post',
]);
const isSensitiveRight = (resource, action) => SENSITIVE_ACTIONS.has(action)
  || (['users', 'companySettings', 'companies'].includes(resource) && action !== 'view');

router.get('/access-report', verifyUser, async (req, res) => {
  try {
    const companyId = String(req.query.companyId || req.user?.company || '');
    if (!mongoose.Types.ObjectId.isValid(companyId)) return res.status(400).json({ message: 'Choose a company' });
    if (!isSystemAdmin(req.user)) {
      const authUser = await User.findById(req.user.id).select('company primaryCompany accessibleCompanies companyAssignments');
      if (!userAccessibleCompanyIds(authUser).includes(companyId)) {
        return res.status(403).json({ message: 'You do not have access to this company' });
      }
      if (!canReadUserList(req.user, companyId)) return res.status(403).json({ message: 'Permission denied for users.view' });
    }

    const company = await Company.findById(companyId).select('companyName modules').lean();
    if (!company) return res.status(404).json({ message: 'Company not found' });
    const enabledModules = normalizeCompanyModules(company.modules);
    const rights = ACCESS_MATRIX
      .filter((d) => !d.moduleKey || enabledModules[d.moduleKey])
      .flatMap((d) => d.actions.map((action) => ({
        key: `${d.resource}.${action}`, resource: d.resource, action, moduleKey: d.moduleKey || null, sensitive: isSensitiveRight(d.resource, action),
      })));

    const scopeId = new mongoose.Types.ObjectId(companyId);
    // Milik's own staff (system admins / audit users) are not the company's users and are left out.
    const users = await User.find({
      isSystemAdmin: { $ne: true },
      superAdminAccess: { $ne: true },
      isSystemAuditUser: { $ne: true },
      $or: [{ company: scopeId }, { primaryCompany: scopeId }, { accessibleCompanies: scopeId }, { 'companyAssignments.company': scopeId }],
    })
      .select('surname otherNames email profile adminAccess setupAccess companySetupAccess isActive locked lastLogin company primaryCompany accessibleCompanies companyAssignments moduleAccess permissions rights')
      .sort({ surname: 1, otherNames: 1 })
      .lean();

    const companyForCheck = { _id: companyId, modules: company.modules || {} };
    const rows = users.map((u) => {
      const assignment = getCompanyAssignment(u, companyId);
      const allowed = [];
      rights.forEach((r, index) => {
        if (hasCompanyActionPermission({ user: u, company: companyForCheck, moduleKey: r.moduleKey, resource: r.resource, action: r.action })) allowed.push(index);
      });
      return {
        _id: u._id,
        name: `${u.surname || ''} ${u.otherNames || ''}`.trim() || u.email,
        email: u.email,
        profile: u.profile || '',
        isActive: u.isActive !== false,
        locked: Boolean(u.locked),
        adminAccess: Boolean(u.adminAccess),
        lastLogin: u.lastLogin || null,
        moduleAccess: assignment?.moduleAccess || u.moduleAccess || {},
        propertyCount: Array.isArray(assignment?.properties) ? assignment.properties.length : 0,
        allowed, // indexes into `rights`
      };
    });

    res.json({ company: { _id: company._id, companyName: company.companyName }, rights, users: rows, generatedAt: new Date() });
  } catch (error) {
    res.status(500).json({ message: error.message || 'Failed to build the access report' });
  }
});

router.get('/:id', verifyUser, async (req, res) => {
  try {
    const user = await User.findById(req.params.id);
    if (!user || user.isSystemAuditUser) return res.status(404).json({ message: 'User not found' });

    const shared = await ensureSharedCompanyAccess(req.user, user);
    if (!shared) return res.status(403).json({ message: 'You do not have access to this user' });
    const isSelf = String(user._id) === userId(req.user);
    if (!isSelf && !isSystemAdmin(req.user) && !buildCompanyIds(user.toObject()).some((id) => canReadUserList(req.user, id))) {
      return res.status(403).json({ message: 'Permission denied for users.view' });
    }

    const serialized = await serializeUser(user);
    res.json({ ...serialized, accessSummary: buildAccessSummary(serialized) });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.post('/', verifyUser, requireStepUp, async (req, res) => {
  try {
    const normalizedEmail = String(req.body.email || '').toLowerCase().trim();
    if (!hasRequiredUserFields(req.body)) {
      return res.status(400).json({ message: 'Surname, other names, email, phone number and profile are required' });
    }
    if (!isSystemAdmin(req.user) && hasSystemAccessPayload(req.body)) {
      return res.status(403).json({ message: 'Only Milik Admin can grant system admin access' });
    }
    const companyIds = buildCompanyIds(req.body);
    const primaryCompany = String(req.body.primaryCompany || req.body.company || companyIds[0] || '');

    if (!primaryCompany) {
      return res.status(400).json({ message: 'At least one company is required' });
    }

    let authUser = req.user;
    if (!isSystemAdmin(req.user)) {
      authUser = await User.findById(req.user.id).select('company primaryCompany accessibleCompanies companyAssignments');
      const currentCompanyId = String(authUser?.company || '');
      const onlyOwnCompany = companyIds.every((id) => id === currentCompanyId);
      if (!onlyOwnCompany || primaryCompany !== currentCompanyId) {
        return res.status(403).json({ message: 'Only Milik Admin can assign users to multiple companies' });
      }
    }

    const companies = await Company.find({ _id: { $in: companyIds } }).select('_id companyName modules');
    if (companies.length !== companyIds.length) {
      return res.status(400).json({ message: 'One or more selected companies were not found' });
    }

    const existingUser = await User.findOne({
      email: normalizedEmail,
      $or: [
        { company: { $in: companyIds } },
        { primaryCompany: { $in: companyIds } },
        { accessibleCompanies: { $in: companyIds } },
      ],
    });
    if (existingUser) return res.status(400).json({ message: 'Email already registered in one of the selected companies' });

    // licensed user seats (Company.licence.maxUsers, 0 = unlimited)
    try {
      await assertSeatAvailable(primaryCompany);
    } catch (seatErr) {
      return res.status(seatErr.status || 409).json({ message: seatErr.message });
    }

    const autoGeneratePassword = normalizeBoolean(req.body.autoGeneratePassword, !req.body.password);
    const resolvedPassword = autoGeneratePassword ? buildTemporaryPassword(normalizedEmail) : String(req.body.password || '').trim();

    if (!resolvedPassword) {
      return res.status(400).json({ message: 'Password is required' });
    }

    const mustChangePassword = normalizeBoolean(req.body.mustChangePassword, autoGeneratePassword);
    const shouldSendOnboardingEmail = normalizeBoolean(req.body.sendOnboardingEmail, autoGeneratePassword);
    const companyAssignments = await finalizeAssignmentProperties(capAssignmentsToCaller(
      sanitizeAssignments(req.body.companyAssignments, companies, req.body.moduleAccess || {}, req.body.permissions || {}),
      req.user,
      companies
    ), req.user);

    // Explicit whitelist — never spread req.body directly to prevent mass assignment
    // of internal fields (locked, isActive, lastLogin, isSystemAuditUser, etc.)
    const body = req.body || {};
    const payload = {
      // Profile fields
      surname:       String(body.surname || '').trim(),
      otherNames:    String(body.otherNames || '').trim(),
      idNumber:      body.idNumber !== undefined ? String(body.idNumber).trim() : undefined,
      gender:        body.gender !== undefined ? String(body.gender).trim() : undefined,
      postalAddress: body.postalAddress !== undefined ? String(body.postalAddress).trim() : undefined,
      phoneNumber:   String(body.phoneNumber || '').trim(),
      profile:       body.profile || 'Agent',
      // Resolved / overridden fields
      email:         normalizedEmail,
      password:      resolvedPassword,
      company:       primaryCompany,
      primaryCompany,
      accessibleCompanies: companyIds,
      companyAssignments,
      mustChangePassword,
      passwordProvisioningMethod: autoGeneratePassword ? 'emailed_temp_password' : 'manual',
      lastPasswordChangeAt: autoGeneratePassword ? null : new Date(),
      isActive: true,
      locked:   false,
      userControl: normalizeBoolean(body.userControl, true),
      // Privilege flags — each guarded by caller role (system-access check already ran above)
      adminAccess:        isSystemAdmin(req.user)
                            ? normalizeBoolean(body.adminAccess, false)
                            : false,
      setupAccess:        (isSystemAdmin(req.user) || req.user?.adminAccess)
                            ? normalizeBoolean(body.setupAccess, false)
                            : false,
      companySetupAccess: (isSystemAdmin(req.user) || req.user?.adminAccess)
                            ? normalizeBoolean(body.companySetupAccess, false)
                            : false,
    };
    // Strip undefined keys so Mongoose doesn't unset existing defaults
    Object.keys(payload).forEach((key) => payload[key] === undefined && delete payload[key]);

    const user = new User(payload);
    await user.save();
    const granted = await accessChangeAudit({}, user);
    await logAuditEvent({
      req,
      company: primaryCompany,
      action: 'users.create',
      category: 'users',
      severity: 'critical',
      targetType: 'User',
      targetId: user._id,
      targetName: `${user.surname || ''} ${user.otherNames || ''}`.trim() || user.email,
      message: `Created user ${`${user.surname || ''} ${user.otherNames || ''}`.trim() || user.email}`,
      metadata: { email: user.email, profile: user.profile, companyCount: companyIds.length, accessChanges: granted.changes },
    });

    let onboardingEmail = { attempted: false, sent: false, skipped: true, error: null };
    if (shouldSendOnboardingEmail) {
      const companyDoc = companies.find((item) => String(item._id) === String(primaryCompany)) || null;
      // Cap at 12s so a slow SMTP server never stalls the user-creation response
      const emailTimeout = new Promise((_, reject) =>
        setTimeout(() => reject(new Error('Onboarding email timed out')), 12_000)
      );
      try {
        onboardingEmail = await Promise.race([
          sendUserOnboardingEmail({
            user: { email: normalizedEmail, surname: user.surname, otherNames: user.otherNames },
            company: companyDoc,
            temporaryPassword: resolvedPassword,
          }),
          emailTimeout,
        ]);
        if (onboardingEmail?.sent) {
          User.findByIdAndUpdate(user._id, { $set: { onboardingEmailSentAt: new Date() } }).catch(() => {});
          user.onboardingEmailSentAt = new Date();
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

    const serialized = await serializeUser(user);
    const emailDelivered = onboardingEmail?.sent === true;
    res.status(201).json({
      success: true,
      user: { ...serialized, accessSummary: buildAccessSummary(serialized) },
      onboardingEmail,
      generatedAccess: autoGeneratePassword
        ? {
            email: normalizedEmail,
            ...(emailDelivered ? {} : { temporaryPassword: resolvedPassword }),
          }
        : null,
    });
  } catch (error) {
    if (error.code === 11000) return res.status(400).json({ message: 'Duplicate field value (email might already exist)' });
    if (error.name === 'ValidationError') {
      const firstMessage = Object.values(error.errors)[0]?.message || error.message;
      return res.status(400).json({ message: firstMessage });
    }
    res.status(400).json({ message: error.message });
  }
});

router.put('/:id', verifyUser, requireStepUp, async (req, res) => {
  try {
    const existingUser = await User.findById(req.params.id);
    if (!existingUser) return res.status(404).json({ message: 'User not found' });

    const shared = await ensureSharedCompanyAccess(req.user, existingUser);
    if (!shared) return res.status(403).json({ message: 'You do not have access to this user' });

    let authUser = req.user;
    if (!isSystemAdmin(req.user)) {
      authUser = await User.findById(req.user.id).select('company primaryCompany accessibleCompanies companyAssignments');
    }

    // Block edits on system admin accounts by non-system-admins
    if (!isSystemAdmin(req.user) && isSystemAdmin(existingUser)) {
      return res.status(403).json({ message: 'Normal company users cannot edit Milik/System Admin accounts' });
    }

    // Whitelist the fields that are allowed to be updated — never spread req.body directly
    const body = req.body || {};
    const updatePayload = {
      surname:       body.surname,
      otherNames:    body.otherNames,
      idNumber:      body.idNumber,
      gender:        body.gender,
      postalAddress: body.postalAddress,
      phoneNumber:   body.phoneNumber,
      email:         body.email,
      profile:       body.profile,
      userControl:   normalizeBoolean(body.userControl, existingUser.userControl),
      // Privilege flags — strictly guarded by caller role
      adminAccess:        isSystemAdmin(req.user)
                            ? normalizeBoolean(body.adminAccess, existingUser.adminAccess)
                            : existingUser.adminAccess,
      setupAccess:        (isSystemAdmin(req.user) || req.user?.adminAccess)
                            ? normalizeBoolean(body.setupAccess, existingUser.setupAccess)
                            : existingUser.setupAccess,
      companySetupAccess: (isSystemAdmin(req.user) || req.user?.adminAccess)
                            ? normalizeBoolean(body.companySetupAccess, existingUser.companySetupAccess)
                            : existingUser.companySetupAccess,
      // superAdminAccess / isSystemAdmin / isSystemAuditUser are never touched here
      // Company assignment fields (resolved below)
      primaryCompany:      body.primaryCompany,
      accessibleCompanies: body.accessibleCompanies,
      companyAssignments:  body.companyAssignments,
      moduleAccess:        body.moduleAccess,
      // Sanitized the same way createUser and sanitizeAssignments's per-company permissions already
      // are — writing this raw would let a sparse/dense-shape mismatch from the client silently
      // reintroduce the "Full access ignores unticked permissions" bug for whichever company falls
      // back to this top-level field (getScopedPermissions in permissionControl.js).
      permissions:         body.permissions !== undefined ? sanitizePermissionMap(body.permissions) : undefined,
      rights:              body.rights,
    };

    const canManageUsers = isSystemAdmin(req.user) || hasCompanyActionPermission({
      user: req.user, company: String(existingUser.company || authUser?.company || ''), resource: 'users', action: 'update',
    });
    const isSelf = String(existingUser._id) === userId(req.user);
    const manager = isAccessManager(req.user);
    if (!canManageUsers && !isSelf) {
      return res.status(403).json({ message: 'Permission denied for users.update' });
    }
    if (!manager) {
      // Editing yourself never changes your own access; a non-admin user manager can't touch admin
      // accounts, and whatever access they do give is capped to their own (capAssignmentsToCaller).
      if (isSelf) ACCESS_FIELDS.forEach((key) => delete updatePayload[key]);
      else if (isPrivilegedUser(existingUser)) return res.status(403).json({ message: PRIVILEGED_TARGET_MESSAGE });
      delete updatePayload.permissions;
      delete updatePayload.moduleAccess;
      delete updatePayload.rights;
    }

    // Setting someone else's password directly would let the editor sign in as them: only admins may,
    // and never on another admin's account (Reset password emails a temporary one instead).
    if (body.password && !isSelf && (!manager || (!isSystemAdmin(req.user) && existingUser.adminAccess))) {
      return res.status(403).json({ message: "Use Reset password to change this user's password." });
    }

    const reactivating = body.isActive !== undefined && normalizeBoolean(body.isActive, true) && existingUser.isActive === false;
    if (body.isActive !== undefined && !isSelf && canManageUsers) {
      updatePayload.isActive = normalizeBoolean(body.isActive, existingUser.isActive !== false);
    }

    // Remove undefined keys so Mongoose doesn't unset existing values
    Object.keys(updatePayload).forEach((key) => updatePayload[key] === undefined && delete updatePayload[key]);

    if (!hasRequiredUserFields({ ...existingUser.toObject(), ...updatePayload })) {
      return res.status(400).json({ message: 'Surname, other names, email, phone number and profile are required' });
    }

    let hashedPassword = null;
    if (body.password && body.password !== '') {
      if (String(body.password).length < 8) {
        return res.status(400).json({ message: 'Password must be at least 8 characters' });
      }
      const salt = await bcrypt.genSalt(10);
      hashedPassword = await bcrypt.hash(body.password, salt);
    }
    if (hashedPassword) updatePayload.password = hashedPassword;

    const companyIds = buildCompanyIds({ ...existingUser.toObject(), ...updatePayload });
    const primaryCompany = String(updatePayload.primaryCompany || existingUser.primaryCompany || existingUser.company || companyIds[0] || '');

    // A self-edit without users.update can't touch companies at all (stripped above), so there is
    // nothing to reassign — don't block a multi-company user from fixing their own phone number.
    if (!isSystemAdmin(req.user) && canManageUsers) {
      const currentCompanyId = String(authUser?.company || '');
      const onlyOwnCompany = companyIds.every((id) => id === currentCompanyId);
      if (!onlyOwnCompany || primaryCompany !== currentCompanyId) {
        return res.status(403).json({ message: 'Only Milik Admin can reassign users across companies' });
      }
    }

    const companies = await Company.find({ _id: { $in: companyIds } }).select('_id companyName modules');
    if (companies.length !== companyIds.length) {
      return res.status(400).json({ message: 'One or more selected companies were not found' });
    }

    // A seat is taken in the user's home (primary) company: moving them in, or reactivating them, needs one.
    const previousPrimary = String(existingUser.primaryCompany || existingUser.company || '');
    if ((primaryCompany !== previousPrimary || reactivating) && updatePayload.isActive !== false) {
      try {
        await assertSeatAvailable(primaryCompany, 1, { excludeUserId: primaryCompany === previousPrimary && !reactivating ? existingUser._id : null });
      } catch (seatErr) {
        return res.status(seatErr.status || 409).json({ message: seatErr.message });
      }
    }

    updatePayload.primaryCompany = primaryCompany;
    // `company` is the company they are working in right now (switchCompany moves it); only reset it
    // when it no longer points at one they can open.
    updatePayload.company = companyIds.includes(String(existingUser.company || '')) ? String(existingUser.company) : primaryCompany;
    updatePayload.accessibleCompanies = companyIds;
    const assignmentsChanged = manager || body.companyAssignments !== undefined;
    updatePayload.companyAssignments = assignmentsChanged
      ? capAssignmentsToCaller(sanitizeAssignments(
        updatePayload.companyAssignments || existingUser.companyAssignments,
        companies,
        updatePayload.moduleAccess || existingUser.moduleAccess || {},
        updatePayload.permissions || existingUser.permissions || {}
      ), req.user, companies)
      : sanitizeAssignments(existingUser.companyAssignments, companies, existingUser.moduleAccess || {}, existingUser.permissions || {});
    updatePayload.companyAssignments = assignmentsChanged
      ? await finalizeAssignmentProperties(updatePayload.companyAssignments, req.user, existingUser.companyAssignments)
      : keepExistingProperties(updatePayload.companyAssignments, existingUser.companyAssignments);

    // Revoke this user's already-issued tokens the instant their rights/company scope actually
    // change (verifyToken.js rejects any token issued before this stamp) — but only when one of
    // these fields was genuinely part of the request, so saving an unrelated field like a phone
    // number doesn't needlessly force a re-login.
    // Property access (companyAssignments[].properties) travels inside companyAssignments, so a change
    // to it bumps the stamp too — which also invalidates utils/propertyScope.js's cached list.
    const RIGHTS_FIELDS = [
      'companyAssignments', 'moduleAccess', 'permissions', 'rights',
      'adminAccess', 'setupAccess', 'companySetupAccess', 'primaryCompany', 'accessibleCompanies',
    ];
    if (RIGHTS_FIELDS.some((key) => body[key] !== undefined) || updatePayload.isActive === false) {
      updatePayload.permissionsChangedAt = new Date();
    }

    const user = await User.findByIdAndUpdate(req.params.id, { $set: updatePayload }, { new: true, runValidators: true });
    const access = await accessChangeAudit(existingUser, user);
    const displayName = `${user.surname || ''} ${user.otherNames || ''}`.trim() || user.email;
    await logAuditEvent({
      req,
      company: primaryCompany,
      action: 'users.update',
      category: 'users',
      severity: 'critical',
      targetType: 'User',
      targetId: user._id,
      targetName: displayName,
      message: access.summary ? `Changed access for ${displayName}: ${access.summary}` : `Updated user ${displayName}`,
      metadata: {
        email: user.email,
        profile: user.profile,
        passwordChanged: Boolean(req.body?.password),
        companyCount: companyIds.length,
        accessChanges: access.changes,
      },
    });
    const serialized = await serializeUser(user);
    res.json({ ...serialized, accessSummary: buildAccessSummary(serialized) });
  } catch (error) {
    if (error.code === 11000) return res.status(400).json({ message: 'Duplicate field value' });
    if (error.name === 'ValidationError') {
      const firstMessage = Object.values(error.errors)[0]?.message || error.message;
      return res.status(400).json({ message: firstMessage });
    }
    res.status(400).json({ message: error.message });
  }
});

router.delete('/:id', verifyUser, requireStepUp, async (req, res) => {
  try {
    const user = await User.findById(req.params.id);
    if (!user || user.isSystemAuditUser) return res.status(404).json({ message: 'User not found' });
    if (String(user._id) === userId(req.user)) {
      return res.status(400).json({ message: 'You cannot delete your own account.' });
    }
    if (user.superAdminAccess || user.isSystemAdmin) {
      return res.status(403).json({ message: 'System admin users cannot be deleted from here.' });
    }

    const shared = await ensureSharedCompanyAccess(req.user, user);
    if (!shared) return res.status(403).json({ message: 'You do not have access to this user' });
    if (!(await ensureOwnsUserOutright(req.user, user))) return res.status(403).json({ message: OTHER_COMPANY_MESSAGE });
    if (!isAccessManager(req.user) && isPrivilegedUser(user)) return res.status(403).json({ message: PRIVILEGED_TARGET_MESSAGE });

    await User.findByIdAndDelete(req.params.id);
    const name = `${user.surname || ''} ${user.otherNames || ''}`.trim() || user.email;
    await logAuditEvent({
      req,
      company: user.primaryCompany || user.company,
      action: 'users.delete',
      category: 'users',
      severity: 'critical',
      targetType: 'User',
      targetId: user._id,
      targetName: name,
      message: `Deleted user ${name}`,
      metadata: { email: user.email, profile: user.profile },
    });
    res.json({ message: 'User deleted successfully' });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.patch('/:id/toggle-lock', verifyUser, requireStepUp, async (req, res) => {
  try {
    const user = await User.findById(req.params.id);
    if (!user || user.isSystemAuditUser) return res.status(404).json({ message: 'User not found' });
    if (String(user._id) === userId(req.user)) {
      return res.status(400).json({ message: 'You cannot lock or unlock your own account.' });
    }
    if (user.superAdminAccess || user.isSystemAdmin) {
      return res.status(403).json({ message: 'System admin users cannot be locked from here.' });
    }

    const shared = await ensureSharedCompanyAccess(req.user, user);
    if (!shared) return res.status(403).json({ message: 'You do not have access to this user' });
    if (!(await ensureOwnsUserOutright(req.user, user))) return res.status(403).json({ message: OTHER_COMPANY_MESSAGE });
    if (!isAccessManager(req.user) && isPrivilegedUser(user)) return res.status(403).json({ message: PRIVILEGED_TARGET_MESSAGE });

    user.locked = !user.locked;
    if (user.locked) user.permissionsChangedAt = new Date(); // ends their open sessions now, not at next login
    await user.save();
    await logAuditEvent({
      req,
      company: user.primaryCompany || user.company,
      action: user.locked ? 'users.lock' : 'users.unlock',
      category: 'users',
      severity: 'critical',
      targetType: 'User',
      targetId: user._id,
      targetName: `${user.surname || ''} ${user.otherNames || ''}`.trim() || user.email,
      message: `${user.locked ? 'Locked' : 'Unlocked'} user ${`${user.surname || ''} ${user.otherNames || ''}`.trim() || user.email}`,
      metadata: { email: user.email, locked: user.locked },
    });
    res.json({ locked: user.locked });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.post('/:id/reset-password', verifyUser, requireStepUp, async (req, res) => {
  try {
    const user = await User.findById(req.params.id);
    if (!user || user.isSystemAuditUser) return res.status(404).json({ message: 'User not found' });
    if (user.superAdminAccess || user.isSystemAdmin) {
      return res.status(403).json({ message: 'System admin passwords cannot be reset from here.' });
    }

    const shared = await ensureSharedCompanyAccess(req.user, user);
    if (!shared) return res.status(403).json({ message: 'You do not have access to this user' });
    if (!(await ensureOwnsUserOutright(req.user, user))) return res.status(403).json({ message: OTHER_COMPANY_MESSAGE });
    if (!isAccessManager(req.user) && isPrivilegedUser(user)) return res.status(403).json({ message: PRIVILEGED_TARGET_MESSAGE });

    const company = await Company.findById(user.primaryCompany || user.company).select(COMPANY_SELECT).lean();
    const tempPassword = buildTemporaryPassword(user.email);
    user.password = tempPassword; // pre-save hook hashes this
    user.mustChangePassword = true;
    user.passwordProvisioningMethod = 'emailed_temp_password';
    user.onboardingEmailSentAt = new Date();
    await user.save();

    // Fire-and-forget — reset-password result is not needed before responding
    sendUserOnboardingEmail({ user, company, temporaryPassword: tempPassword }).catch(() => {});

    await logAuditEvent({
      req,
      company: user.primaryCompany || user.company,
      action: 'users.reset_password',
      category: 'users',
      severity: 'critical',
      targetType: 'User',
      targetId: user._id,
      targetName: `${user.surname || ''} ${user.otherNames || ''}`.trim() || user.email,
      message: `Reset password for user ${`${user.surname || ''} ${user.otherNames || ''}`.trim() || user.email}`,
      metadata: { email: user.email },
    });

    res.json({ message: 'Password reset and sent to ' + user.email });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

export default router;
