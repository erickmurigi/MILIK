// Mobile twin of MilikClient/src/utils/permissions.js (hasCompanyPermission). The server is the real
// gate; this only decides whether to show an action as available, so buttons don't fail on tap.
// Kept to the same decision order as the server: system admin → module floor → explicit grant →
// company admin → explicit "no" → follow-on rules → module access level.

const ACTION_ALIASES: Record<string, string> = {
  read: 'view', list: 'view', get: 'view', open: 'view',
  create: 'create', add: 'create', new: 'create', import: 'create',
  edit: 'update', update: 'update', modify: 'update', status: 'update', revise: 'update', reclassify: 'update',
  lock: 'lock', unlock: 'lock',
  remove: 'delete', delete: 'delete', void: 'delete',
  confirm: 'process', process: 'process', post: 'process', bill: 'process', pay: 'process', receipt: 'process',
  unconfirm: 'reverse', reverse: 'reverse', cancelreversal: 'reverse',
  approve: 'approve', send: 'send',
  preview: 'view', validate: 'view', report: 'view',
  export: 'export', pdf: 'export', print: 'export',
};

const MODULE_ACCESS_MAP: Record<string, string> = {
  propertyManagement: 'propertyMgmt', accounts: 'accounts', hr: 'humanResource', inventory: 'inventory',
  propertySale: 'propertySale', pos: 'inventory', carwash: 'carwash',
};

const ACCESS_VALUES = ['not allowed', 'view only', 'full access'];

const normalizeKey = (v = '') => String(v || '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
const normalizeAction = (a = 'view') => ACTION_ALIASES[normalizeKey(a)] || normalizeKey(a) || 'view';
const idOf = (v: any) => String(v?._id || v || '');

type AnyRec = Record<string, any> | null | undefined;

const getAssignment = (user: AnyRec, company: AnyRec) => {
  const companyId = idOf(company || user?.company);
  if (!companyId) return null;
  const list: any[] = Array.isArray(user?.companyAssignments) ? user!.companyAssignments : [];
  return list.find((a) => idOf(a?.company) === companyId) || null;
};

const getPermissionValue = (permissions: AnyRec, resource: string, action: string, rawAction: string) => {
  if (!permissions || typeof permissions !== 'object') return undefined;
  for (const key of [`${resource}.${action}`, `${resource}:${action}`, `${resource}_${action}`, `${action}_${resource}`, `${action}:${resource}`, `${action}.${resource}`, `${resource}${action}`]) {
    if (Object.prototype.hasOwnProperty.call(permissions, key)) return permissions[key];
  }
  const nested = permissions[resource];
  if (nested && typeof nested === 'object') {
    if (rawAction && Object.prototype.hasOwnProperty.call(nested, rawAction)) return nested[rawAction];
    if (Object.prototype.hasOwnProperty.call(nested, action)) return nested[action];
  }
  return undefined;
};

const moduleLevel = (user: AnyRec, assignment: AnyRec, moduleKey: string) => {
  const key = MODULE_ACCESS_MAP[moduleKey] || moduleKey;
  const scoped = String(assignment?.moduleAccess?.[key] || '').trim().toLowerCase();
  if (ACCESS_VALUES.includes(scoped)) return scoped;
  const own = String(user?.moduleAccess?.[key] || '').trim().toLowerCase();
  return ACCESS_VALUES.includes(own) ? own : '';
};

const moduleFloorAllows = (user: AnyRec, assignment: AnyRec, company: AnyRec, moduleKey: string) => {
  const modules = company && typeof company === 'object' ? company.modules : null;
  if (modules && typeof modules === 'object' && Object.prototype.hasOwnProperty.call(modules, moduleKey)) {
    const v = modules[moduleKey];
    const on = v && typeof v === 'object' ? v.enabled !== false : v !== false && v !== 'false';
    if (!on) return false;
  }
  if (user?.adminAccess) return true;
  return moduleLevel(user, assignment, moduleKey) !== 'not allowed';
};

export function hasCompanyPermission(user: AnyRec, company: AnyRec, resource: string, action = 'view', moduleKey?: string): boolean {
  if (!user) return false;
  if (user.isSystemAdmin || user.superAdminAccess) return true;
  const act = normalizeAction(action);
  const assignment = getAssignment(user, company);
  if (moduleKey && !moduleFloorAllows(user, assignment, company, moduleKey)) return false;

  const permissions = assignment?.permissions || user.permissions || {};
  const explicit = getPermissionValue(permissions, resource, act, String(action || ''));
  if (explicit === true) return true;
  if (user.adminAccess) return true;
  if (explicit === false) return false;

  // follow-on rules, same as the server
  if (resource === 'users' && act === 'lock') return hasCompanyPermission(user, company, 'users', 'update', moduleKey);
  if (resource === 'carwash-expenses' && act === 'approve') return hasCompanyPermission(user, company, 'carwash-expenses', 'update', moduleKey);

  if (!moduleKey) return act === 'view' || act === 'export';
  const level = moduleLevel(user, assignment, moduleKey);
  if (act === 'view' || act === 'export') return level === 'view only' || level === 'full access';
  return level === 'full access';
}
