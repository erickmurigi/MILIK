// Property-level access in Property Management.
//
// A company can limit a user to selected properties (User.companyAssignments[].properties — an empty
// list means every property). The list is deliberately NOT in the JWT (tokens stay small); it is read
// per request from the user record through a short in-process cache keyed by user + company. A rights
// change bumps User.permissionsChangedAt (routes/user.js), which both revokes the old token and makes
// the cached entry stale here; every User write also announces itself on USER_SECURITY_CACHE_TOPIC,
// which drops that user's entries on every worker.
//
// The Field Officer zone scope (utils/fieldOfficerScope.js) predates this and is folded in: the
// effective scope is the intersection of both.
//
// getPropertyScope(req) → null (no restriction) or an array of property ObjectIds (possibly empty).
// Company admins (adminAccess) and Milik system admins are never restricted by the assignment list.
//
// Out-of-scope single records answer 404, exactly like a record from another company, so a scoped
// user cannot learn that a record exists.
import mongoose from "mongoose";
import User, { USER_SECURITY_CACHE_TOPIC } from "../models/User.js";
import Unit from "../models/Unit.js";
import Property from "../models/Property.js";
import Tenant from "../models/Tenant.js";
import Lease from "../models/Lease.js";
import TenantInvoice from "../models/TenantInvoice.js";
import { onInvalidate } from "./cacheBus.js";
import { createError } from "./error.js";
import { isSystemAdminUser } from "./permissionControl.js";
import { resolveBusinessId } from "./requestContext.js";
import { getFieldOfficerPropertyIds } from "./fieldOfficerScope.js";
import { getCachedPermissionsChangedAt } from "../controllers/verifyToken.js";

const { ObjectId } = mongoose.Types;
const isObjectIdLike = (value) => {
  const raw = value?._id ?? value;
  return raw != null && ObjectId.isValid(String(raw)) && /^[a-f0-9]{24}$/i.test(String(raw));
};
const toObjectId = (value) => new ObjectId(String(value?._id ?? value));
const idString = (value) => String(value?._id ?? value ?? "");

export const PROPERTY_SCOPE_MESSAGE = "Your access is limited to selected properties.";

// ── assignment cache ─────────────────────────────────────────────────────────────────────────────
const _assignedCache = new Map(); // `${userId}:${companyId}` → { ids: string[]|null, stamp, cachedAt }
const ASSIGNED_TTL_MS = 60_000;
const ASSIGNED_MAX = 2000;

onInvalidate(USER_SECURITY_CACHE_TOPIC, (userId) => {
  if (userId == null) { _assignedCache.clear(); return; }
  const prefix = `${userId}:`;
  for (const key of _assignedCache.keys()) if (key.startsWith(prefix)) _assignedCache.delete(key);
});

/** Test/maintenance hook: forget every cached assignment. */
export const clearPropertyScopeCache = () => _assignedCache.clear();

const stampOf = (date) => (date ? new Date(date).getTime() : 0);

/**
 * The property ids a user is assigned to in one company, as strings, or null for "all properties".
 * Reads the user record at most once a minute per user + company, and immediately again whenever the
 * user's permissionsChangedAt moves.
 */
export const getAssignedPropertyIds = async (userId, companyId) => {
  if (!isObjectIdLike(userId) || !companyId) return null;
  const key = `${userId}:${companyId}`;
  const hit = _assignedCache.get(key);
  if (hit && Date.now() - hit.cachedAt < ASSIGNED_TTL_MS) {
    let currentStamp = hit.stamp;
    try { currentStamp = stampOf(await getCachedPermissionsChangedAt(String(userId))); } catch { /* keep hit */ }
    if (currentStamp === hit.stamp) return hit.ids;
  }

  const doc = await User.findById(userId)
    .select("adminAccess superAdminAccess isSystemAdmin permissionsChangedAt companyAssignments.company companyAssignments.properties")
    .lean();
  let ids = null;
  if (doc && !doc.adminAccess && !isSystemAdminUser(doc)) {
    const assignment = (doc.companyAssignments || []).find((item) => idString(item?.company) === String(companyId));
    const list = Array.isArray(assignment?.properties) ? assignment.properties.filter(isObjectIdLike).map(idString) : [];
    ids = list.length ? [...new Set(list)] : null;
  }
  if (_assignedCache.size >= ASSIGNED_MAX) _assignedCache.delete(_assignedCache.keys().next().value);
  _assignedCache.set(key, { ids, stamp: stampOf(doc?.permissionsChangedAt), cachedAt: Date.now() });
  return ids;
};

const computeScope = async (req, companyId) => {
  const user = req.user || {};
  const userId = user.id || user._id;
  const restrictable = !isSystemAdminUser(user) && !user.adminAccess;
  const [assigned, fieldOfficer] = await Promise.all([
    restrictable ? getAssignedPropertyIds(userId, companyId) : null,
    getFieldOfficerPropertyIds(req),
  ]);
  if (assigned === null && fieldOfficer === null) return null;
  if (assigned === null) return fieldOfficer.map(toObjectId);
  if (fieldOfficer === null) return assigned.map(toObjectId);
  const allowed = new Set(fieldOfficer.map(idString));
  return assigned.filter((id) => allowed.has(id)).map(toObjectId);
};

/**
 * null when the caller may see every property of the active company, otherwise the array of property
 * ObjectIds they may see. Memoised on the request, so calling it from several places is free.
 */
export const getPropertyScope = async (req) => {
  if (!req?.user) return null;
  const companyId = String(resolveBusinessId(req) || "");
  const memo = req._propertyScopeMemo;
  if (memo && memo.companyId === companyId) return memo.promise;
  const promise = computeScope(req, companyId);
  req._propertyScopeMemo = { companyId, promise, units: null, tenants: null };
  return promise;
};

// ── small pure helpers ───────────────────────────────────────────────────────────────────────────
export const isPropertyInScope = (scope, propertyId) =>
  scope === null || (propertyId != null && scope.some((id) => String(id) === idString(propertyId)));

/** `{}` for an unrestricted caller, otherwise `{ [field]: { $in: scope } }`. */
export const propertyScopeMatch = (scope, field = "property") => (scope === null ? {} : { [field]: { $in: scope } });

/**
 * Narrow a filter value the client asked for (e.g. ?property=X) to the scope. Returns the value to put
 * in the query: the requested id when it is in scope, an impossible match when it is not, and
 * `{ $in: scope }` when nothing was requested. Returns undefined for an unrestricted caller with no
 * request, so callers can skip the key entirely.
 */
export const narrowToScope = (scope, requested) => {
  if (requested) {
    if (scope === null || isPropertyInScope(scope, requested)) return requested;
    return { $in: [] };
  }
  return scope === null ? undefined : { $in: scope };
};

/**
 * Intersect an existing id filter value (undefined, an id, or `{ $in: [...] }`) with an allowed id list.
 * `allowedIds === null` (unrestricted) returns the current value untouched.
 */
export const narrowIdFilter = (allowedIds, current) => {
  if (allowedIds === null) return current;
  const allowed = new Set(allowedIds.map(String));
  if (current === undefined || current === null || current === "") return { $in: allowedIds };
  if (typeof current === "object" && Array.isArray(current.$in)) {
    return { $in: current.$in.filter((id) => allowed.has(String(id))) };
  }
  return allowed.has(String(current)) ? current : { $in: [] };
};

/** Narrow `filter[field]` (a unit reference) to the caller's units, in place. */
export const applyUnitScope = async (req, filter, field = "unit") => {
  const ids = await getScopedUnitIds(req);
  if (ids !== null) filter[field] = narrowIdFilter(ids, filter[field]);
  return filter;
};

/** Narrow `filter[field]` (a tenant reference) to the caller's tenants, in place. */
export const applyTenantScope = async (req, filter, field = "tenant") => {
  const ids = await getScopedTenantIds(req);
  if (ids !== null) filter[field] = narrowIdFilter(ids, filter[field]);
  return filter;
};

/** Narrow `filter[field]` (a property reference) to the caller's properties, in place. */
export const applyPropertyScope = async (req, filter, field = "property") => {
  const scope = await getPropertyScope(req);
  if (scope !== null) filter[field] = narrowIdFilter(scope, filter[field]);
  return filter;
};

// ── derived id sets (memoised per request) ──────────────────────────────────────────────────────
/** Unit ids on the caller's properties, or null when unrestricted. */
export const getScopedUnitIds = async (req) => {
  const scope = await getPropertyScope(req);
  if (scope === null) return null;
  const memo = req._propertyScopeMemo;
  if (!memo.units) memo.units = Unit.distinct("_id", { property: { $in: scope } });
  return memo.units;
};

/** Tenant ids living in units on the caller's properties, or null when unrestricted. */
export const getScopedTenantIds = async (req) => {
  const unitIds = await getScopedUnitIds(req);
  if (unitIds === null) return null;
  const memo = req._propertyScopeMemo;
  if (!memo.tenants) memo.tenants = unitIds.length ? Tenant.distinct("_id", { unit: { $in: unitIds } }) : Promise.resolve([]);
  return memo.tenants;
};

/** Landlords owning at least one of the caller's properties, or null when unrestricted. */
export const getScopedLandlordIds = async (req) => {
  const scope = await getPropertyScope(req);
  if (scope === null) return null;
  const memo = req._propertyScopeMemo;
  if (!memo.landlords) {
    memo.landlords = scope.length
      ? Property.distinct("landlords.landlordId", { _id: { $in: scope } }).then((ids) => ids.filter(Boolean))
      : Promise.resolve([]);
  }
  return memo.landlords;
};

/** router.param resolver for landlord ids: visible only when they own an in-scope property. */
export const landlordInScope = async (req, id) => {
  const ids = await getScopedLandlordIds(req);
  return ids === null || ids.some((l) => String(l) === String(id));
};

/** `{}` or `{ [field]: { $in: unitIds } }` for records linked to a unit. */
export const unitScopeMatch = async (req, field = "unit") => {
  const ids = await getScopedUnitIds(req);
  return ids === null ? {} : { [field]: { $in: ids } };
};

/** `{}` or `{ [field]: { $in: tenantIds } }` for records linked to a tenant. */
export const tenantScopeMatch = async (req, field = "tenant") => {
  const ids = await getScopedTenantIds(req);
  return ids === null ? {} : { [field]: { $in: ids } };
};

// ── record → property resolution ────────────────────────────────────────────────────────────────
/**
 * The property id of each record, from whichever link it carries (property, else unit, else tenant,
 * else lease). Batched: at most one query each for leases, tenants and units however many records.
 * Returns an array aligned with `docs` (null where nothing links the record to a property).
 */
export const resolveDocsPropertyIds = async (docs = []) => {
  const out = docs.map((doc) => (doc?.property && isObjectIdLike(doc.property) ? idString(doc.property) : null));
  const leaseIds = new Set();
  const tenantIds = new Set();
  const unitIds = new Set();
  docs.forEach((doc, i) => {
    if (out[i] || !doc) return;
    if (doc.unit && isObjectIdLike(doc.unit)) unitIds.add(idString(doc.unit));
    else if (doc.tenant && isObjectIdLike(doc.tenant)) tenantIds.add(idString(doc.tenant));
    else if (doc.lease && isObjectIdLike(doc.lease)) leaseIds.add(idString(doc.lease));
  });

  const leaseUnit = new Map();
  if (leaseIds.size) {
    const leases = await Lease.find({ _id: { $in: [...leaseIds] } }).select("unit").lean();
    leases.forEach((l) => { if (l.unit) { leaseUnit.set(String(l._id), String(l.unit)); unitIds.add(String(l.unit)); } });
  }
  const tenantUnit = new Map();
  if (tenantIds.size) {
    const tenants = await Tenant.find({ _id: { $in: [...tenantIds] } }).select("unit").lean();
    tenants.forEach((t) => { if (t.unit) { tenantUnit.set(String(t._id), String(t.unit)); unitIds.add(String(t.unit)); } });
  }
  const unitProperty = new Map();
  if (unitIds.size) {
    const units = await Unit.find({ _id: { $in: [...unitIds] } }).select("property").lean();
    units.forEach((u) => unitProperty.set(String(u._id), u.property ? String(u.property) : null));
  }

  docs.forEach((doc, i) => {
    if (out[i] || !doc) return;
    let unitId = null;
    if (doc.unit && isObjectIdLike(doc.unit)) unitId = idString(doc.unit);
    else if (doc.tenant && isObjectIdLike(doc.tenant)) unitId = tenantUnit.get(idString(doc.tenant)) || null;
    else if (doc.lease && isObjectIdLike(doc.lease)) unitId = leaseUnit.get(idString(doc.lease)) || null;
    out[i] = unitId ? unitProperty.get(unitId) || null : null;
  });
  return out;
};

/** True when every record is linked to an in-scope property. Unlinked records count as out of scope. */
export const docsInScope = async (scope, docs = []) => {
  if (scope === null) return true;
  if (!docs.length) return true;
  const propertyIds = await resolveDocsPropertyIds(docs);
  return propertyIds.every((id) => id && isPropertyInScope(scope, id));
};

/**
 * Keep only the ids of records (of `Model`) that sit on the caller's properties. Batched (one query
 * for the records plus the link lookups). Returns the input untouched for an unrestricted caller.
 * `Model === "landlord"` filters landlord ids by ownership of an in-scope property instead.
 */
export const filterRecordIdsInScope = async (req, Model, ids = []) => {
  const scope = await getPropertyScope(req);
  if (scope === null || !ids.length) return ids;
  const valid = ids.filter(isObjectIdLike).map(idString);
  if (Model === "landlord") {
    const allowed = new Set((await getScopedLandlordIds(req)).map(String));
    return valid.filter((id) => allowed.has(id));
  }
  const docs = await Model.find({ _id: { $in: valid } }).select("property unit tenant lease").lean();
  const propertyIds = await resolveDocsPropertyIds(docs);
  const allowed = new Set(docs.filter((_, i) => propertyIds[i] && isPropertyInScope(scope, propertyIds[i])).map((d) => String(d._id)));
  return valid.filter((id) => allowed.has(id));
};

const notFound = (label) => createError(404, `${label} not found`);

/** Throws 404 unless the record (anything with property/unit/tenant/lease) is on an in-scope property. */
export const assertRecordInScope = async (req, doc, label = "Record") => {
  const scope = await getPropertyScope(req);
  if (scope === null || !doc) return;
  if (!(await docsInScope(scope, [doc]))) throw notFound(label);
};

export const assertPropertyInScope = async (req, propertyId, label = "Property") => {
  const scope = await getPropertyScope(req);
  if (scope !== null && !isPropertyInScope(scope, propertyId)) throw notFound(label);
};

export const assertUnitInScope = async (req, unitId, label = "Unit") =>
  assertRecordInScope(req, unitId ? { unit: unitId } : null, label);

export const assertTenantInScope = async (req, tenantId, label = "Tenant") =>
  assertRecordInScope(req, tenantId ? { tenant: tenantId } : null, label);

/** Throws 403 for a scoped user — for company-wide actions (create a property, run a company-wide batch). */
export const assertUnrestricted = async (req) => {
  const scope = await getPropertyScope(req);
  if (scope !== null) throw createError(403, PROPERTY_SCOPE_MESSAGE);
};

// ── Express glue ─────────────────────────────────────────────────────────────────────────────────
/**
 * router.param callback: before any handler of a route with this param runs, a scoped caller asking for
 * a record on a property outside their scope gets 404. Unrestricted callers pay one memoised lookup.
 *
 *   router.param("id", scopeRecordParam(Unit, "Unit"));
 *
 * `model` may be a function (req) → Model for routers whose :id means different things by path.
 * `mode: "self"` treats the record id itself as the property id (the properties router).
 */
export const scopeRecordParam = (model, label = "Record", { mode = "linked", resolve = null } = {}) =>
  async (req, _res, next, id) => {
    try {
      const scope = await getPropertyScope(req);
      if (scope === null || !isObjectIdLike(id)) return next();
      if (mode === "self") return next(isPropertyInScope(scope, id) ? undefined : notFound(label));
      if (resolve) return next((await resolve(req, id, scope)) ? undefined : notFound(label));
      const Model = typeof model === "function" && !model.modelName ? model(req) : model;
      if (!Model) return next();
      const doc = await Model.findById(id).select("property unit tenant lease").lean();
      if (!doc) return next(); // the handler answers its own 404
      return next((await docsInScope(scope, [doc])) ? undefined : notFound(label));
    } catch (error) {
      return next(error);
    }
  };

const PROPERTY_KEYS = ["property", "propertyId"];
const UNIT_KEYS = ["unit", "unitId", "newUnit", "newUnitId", "targetUnit", "toUnit"];
const TENANT_KEYS = ["tenant", "tenantId"];
const INVOICE_KEYS = ["invoice", "invoiceId", "sourceInvoice", "sourceInvoiceId"];
const PROPERTY_LIST_KEYS = ["properties", "propertyIds"];
const UNIT_LIST_KEYS = ["units", "unitIds"];
const TENANT_LIST_KEYS = ["tenants", "tenantIds"];

const collectRefs = (source, refs, depth = 0) => {
  if (!source || typeof source !== "object" || depth > 2) return;
  if (Array.isArray(source)) { source.forEach((item) => collectRefs(item, refs, depth + 1)); return; }
  const push = (bucket, value) => {
    if (Array.isArray(value)) value.forEach((v) => isObjectIdLike(v) && bucket.add(idString(v)));
    else if (isObjectIdLike(value)) bucket.add(idString(value));
  };
  PROPERTY_KEYS.forEach((k) => push(refs.properties, source[k]));
  UNIT_KEYS.forEach((k) => push(refs.units, source[k]));
  TENANT_KEYS.forEach((k) => push(refs.tenants, source[k]));
  INVOICE_KEYS.forEach((k) => push(refs.invoices, source[k]));
  PROPERTY_LIST_KEYS.forEach((k) => push(refs.properties, source[k]));
  UNIT_LIST_KEYS.forEach((k) => push(refs.units, source[k]));
  TENANT_LIST_KEYS.forEach((k) => push(refs.tenants, source[k]));
  Object.values(source).forEach((value) => {
    if (value && typeof value === "object" && !isObjectIdLike(value)) collectRefs(value, refs, depth + 1);
  });
};

/**
 * Middleware for writes: a scoped caller may only reference in-scope properties/units/tenants in the
 * body (top level and nested rows, e.g. batch items). Anything else is answered 404, as if the record
 * did not exist. Query-string references (?property=, ?unit=, ?tenant=) are checked too.
 */
export const enforceBodyScope = async (req, _res, next) => {
  try {
    const scope = await getPropertyScope(req);
    if (scope === null) return next();
    const refs = { properties: new Set(), units: new Set(), tenants: new Set(), invoices: new Set() };
    collectRefs(req.body, refs);
    collectRefs(req.query, refs);
    for (const id of refs.properties) if (!isPropertyInScope(scope, id)) return next(notFound("Property"));
    if (refs.invoices.size) {
      const invoices = await TenantInvoice.find({ _id: { $in: [...refs.invoices] } }).select("property").lean();
      if (invoices.some((inv) => !isPropertyInScope(scope, inv.property))) return next(notFound("Invoice"));
    }
    const docs = [
      ...[...refs.units].map((unit) => ({ unit })),
      ...[...refs.tenants].map((tenant) => ({ tenant })),
    ];
    if (docs.length && !(await docsInScope(scope, docs))) {
      return next(notFound(refs.tenants.size ? "Tenant or unit" : "Unit"));
    }
    return next();
  } catch (error) {
    return next(error);
  }
};

/** router.use(scopeWrites): enforceBodyScope on every non-GET request into the router. */
export const scopeWrites = (req, res, next) =>
  (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS" ? next() : enforceBodyScope(req, res, next));

/**
 * Middleware for batch endpoints that take record ids (`ids`, `invoiceIds`, …) of one model: every id
 * must be an in-scope record.
 */
export const enforceBodyIdsScope = (Model, keys = ["ids"], label = "Record") => async (req, _res, next) => {
  try {
    const scope = await getPropertyScope(req);
    if (scope === null) return next();
    const ids = keys.flatMap((k) => {
      const value = req.body?.[k];
      if (Array.isArray(value)) return value;
      return value != null ? [value] : [];
    }).filter(isObjectIdLike).map(idString);
    if (!ids.length) return next();
    const docs = await Model.find({ _id: { $in: ids } }).select("property unit tenant lease").lean();
    return next((await docsInScope(scope, docs)) ? undefined : notFound(label));
  } catch (error) {
    return next(error);
  }
};

/** Middleware: company-wide actions are closed to scoped users (403). */
export const requireUnrestrictedPropertyScope = async (req, _res, next) => {
  try {
    await assertUnrestricted(req);
    next();
  } catch (error) {
    next(error);
  }
};
