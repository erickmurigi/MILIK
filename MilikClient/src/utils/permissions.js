import { LEGACY_PERMISSION_ALIASES } from './accessMatrix';

// Kept in lockstep with MilikApi/utils/permissionControl.js's ACTION_ALIASES —
// both sides must normalize the same raw action word to the same canonical
// action, or a permission granted on one side can silently fail on the other.
const ACTION_ALIASES = {
  read: 'view',
  list: 'view',
  get: 'view',
  open: 'view',
  create: 'create',
  add: 'create',
  new: 'create',
  import: 'create',
  edit: 'update',
  update: 'update',
  modify: 'update',
  status: 'update',
  lock: 'lock',
  unlock: 'lock',
  remove: 'delete',
  delete: 'delete',
  void: 'delete',
  confirm: 'process',
  unconfirm: 'reverse',
  process: 'process',
  post: 'process',
  bill: 'process',
  preview: 'view',
  approve: 'approve',
  send: 'send',
  revise: 'update',
  validate: 'view',
  reverse: 'reverse',
  cancelreversal: 'reverse',
  pay: 'process',
  receipt: 'process',
  export: 'export',
  pdf: 'export',
  print: 'export',
  report: 'view',
  reclassify: 'update',
};

// Same normalization as the server's normalizeKey: strip non-alphanumerics, lowercase.
const normalizeKey = (value = '') => String(value || '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase();

export const normalizeAction = (action = 'view') => ACTION_ALIASES[normalizeKey(action)] || normalizeKey(action) || 'view';

const resolveCompanyId = (company) => String(company?._id || company || '');

const getAssignment = (user = {}, currentCompany = null) => {
  const companyId = resolveCompanyId(currentCompany || user?.company);
  if (!companyId) return null;
  return (Array.isArray(user?.companyAssignments) ? user.companyAssignments : []).find(
    (item) => resolveCompanyId(item?.company) === companyId
  ) || null;
};

// rawAction: the action as the page names it ("post", "import"). Saved permission maps keep that
// exact name, but normalizeAction maps it to an alias ("process", "create") — check the raw name
// first, as the server does (permissionControl.js getPermissionValue).
const getPermissionValue = (permissions = {}, resource, action, rawAction = action) => {
  if (!permissions || typeof permissions !== 'object') return undefined;
  const keys = [
    `${resource}.${action}`,
    `${resource}:${action}`,
    `${resource}_${action}`,
    `${action}_${resource}`,
    `${action}:${resource}`,
    `${action}.${resource}`,
    `${resource}${action}`,
  ];
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(permissions, key)) return permissions[key];
  }
  if (permissions?.[resource] && typeof permissions[resource] === 'object') {
    const nested = permissions[resource];
    if (rawAction && Object.prototype.hasOwnProperty.call(nested, rawAction)) return nested[rawAction];
    if (Object.prototype.hasOwnProperty.call(nested, action)) return nested[action];
  }
  const legacyKeys = LEGACY_PERMISSION_ALIASES?.[resource]?.[action] || [];
  for (const key of legacyKeys) {
    if (Object.prototype.hasOwnProperty.call(permissions, key)) return permissions[key];
  }
  return undefined;
};

const MODULE_ACCESS_MAP = {
  propertyManagement: 'propertyMgmt',
  accounts: 'accounts',
  hr: 'humanResource',
  inventory: 'inventory',
  procurement: 'procurement',
  propertySale: 'propertySale',
  facilityManagement: 'facilityManagement',
  hotelManagement: 'hotelManagement',
  telcoDealership: 'telcoDealership',
  dms: 'dms',
  academics: 'academics',
  projectManagement: 'projectManagement',
  assetValuation: 'assetValuation',
  pos: 'inventory',
  carwash: 'carwash',
};

const ACCESS_VALUES = ['not allowed', 'view only', 'full access'];

// Per module key, like the server's getUserModuleAccessLevel: the company assignment's value when it is a
// real level, else the user-level one — not "the whole assignment map or the whole user map".
const resolveModuleLevel = (user, assignment, moduleKey) => {
  const key = MODULE_ACCESS_MAP[moduleKey] || moduleKey;
  const scoped = String(assignment?.moduleAccess?.[key] || '').trim().toLowerCase();
  if (ACCESS_VALUES.includes(scoped)) return scoped;
  const own = String(user?.moduleAccess?.[key] || '').trim().toLowerCase();
  return ACCESS_VALUES.includes(own) ? own : '';
};

// Mirrors the server's hasModuleAccess floor (checked before any explicit grant): a module switched off
// for the company, or set to "Not allowed" for this user (company admins excepted), denies everything in
// it. Only judged when the company object actually carries its module map (a bare id can't tell).
const moduleFloorAllows = (user, assignment, currentCompany, moduleKey) => {
  const modules = currentCompany && typeof currentCompany === 'object' ? currentCompany.modules : null;
  if (modules && typeof modules === 'object' && Object.prototype.hasOwnProperty.call(modules, moduleKey)) {
    const isOn = (value) => (value && typeof value === 'object' ? value.enabled !== false : value !== false && value !== 'false');
    // Milik Legal keeps Contract Management on (server normalizeCompanyModules does the same).
    const legalOn = modules.legal !== undefined && isOn(modules.legal);
    const enabled = isOn(modules[moduleKey]) || (moduleKey === 'clients' && legalOn);
    if (!enabled) return false;
  }
  if (user?.adminAccess) return true;
  return resolveModuleLevel(user, assignment, moduleKey) !== 'not allowed';
};

const checkModuleAccess = (moduleAccess = {}, moduleKey, normalizedAction) => {
  const accessText = String(moduleAccess?.[MODULE_ACCESS_MAP[moduleKey] || moduleKey] || '').toLowerCase();
  if (normalizedAction === 'view' || normalizedAction === 'export') {
    return accessText === 'view only' || accessText === 'full access';
  }
  return accessText === 'full access';
};

export const hasCompanyPermission = (
  user = {},
  currentCompany = null,
  resource = '',
  action = 'view',
  moduleKey = null
) => {
  if (user?.isSystemAdmin || user?.superAdminAccess) return true;

  const normalizedAction = normalizeAction(action);

  if (resource === 'companySettings') {
    if (user?.adminAccess) return true;
    if (normalizedAction === 'view') {
      return Boolean(user?.setupAccess || user?.companySetupAccess);
    }
    return Boolean(user?.companySetupAccess || user?.setupAccess);
  }

  const assignment = getAssignment(user, currentCompany);
  if (moduleKey && !Array.isArray(moduleKey) && !moduleFloorAllows(user, assignment, currentCompany, moduleKey)) return false;
  const permissions = assignment?.permissions || user?.permissions || {};
  const explicit = getPermissionValue(permissions, resource, normalizedAction, String(action || ''));
  if (explicit === true) return true;

  if (user?.adminAccess) return true;

  // An explicit "no" wins over a module-level grant, exactly as the server decides — otherwise the page
  // shows a button the server then refuses.
  if (explicit === false) return false;

  // users.lock with nothing explicitly set follows users.update — same as the server.
  if (resource === 'users' && normalizedAction === 'lock') {
    return hasCompanyPermission(user, currentCompany, 'users', 'update', moduleKey);
  }
  // carwash-expenses.approve with nothing explicitly set follows update — same as the server.
  if (resource === 'carwash-expenses' && normalizedAction === 'approve') {
    return hasCompanyPermission(user, currentCompany, 'carwash-expenses', 'update', moduleKey);
  }
  // sale-commissions.approve / .payout with nothing explicitly set follow process — same as the server.
  if (resource === 'sale-commissions' && (normalizedAction === 'approve' || normalizedAction === 'payout')) {
    return hasCompanyPermission(user, currentCompany, 'sale-commissions', 'process', moduleKey);
  }
  // pos-sessions.cashout with nothing set follows an explicit "open a session" tick — same as the server.
  if (resource === 'pos-sessions' && normalizedAction === 'cashout'
    && (permissions?.['pos-sessions']?.open === true || permissions?.['pos-sessions.open'] === true)) return true;
  if (resource === 'sale-invoices' && normalizedAction === 'delete') {
    return hasCompanyPermission(user, currentCompany, 'sale-invoices', 'create', moduleKey);
  }

  const moduleAccess = assignment?.moduleAccess || user?.moduleAccess || {};

  if (moduleKey && !Array.isArray(moduleKey)) {
    const level = resolveModuleLevel(user, assignment, moduleKey);
    if (normalizedAction === 'view' || normalizedAction === 'export') return level === 'view only' || level === 'full access';
    return level === 'full access';
  }

  // Accept moduleKey as string or string[].
  // String[]: user must have access through at least one of the listed modules (OR semantics).
  if (!moduleKey) {
    return normalizedAction === 'view' || normalizedAction === 'export';
  }

  if (Array.isArray(moduleKey)) {
    return moduleKey.some((key) => checkModuleAccess(moduleAccess, key, normalizedAction));
  }

  return checkModuleAccess(moduleAccess, moduleKey, normalizedAction);
};

// Checks ONLY whether the user has module-level access (View Only or Full Access).
// Used by routes that have no granular resource but still need to honor moduleAccess = 'none'.
export const checkUserModuleAccess = (user, company, moduleKey) => {
  if (!moduleKey) return true;
  if (user?.isSystemAdmin || user?.superAdminAccess || user?.adminAccess) return true;
  const assignment = getAssignment(user, company);
  const moduleAccess = assignment?.moduleAccess || user?.moduleAccess || {};
  const key = MODULE_ACCESS_MAP[moduleKey] || moduleKey;
  const accessText = String(moduleAccess?.[key] || '').toLowerCase();
  return accessText === 'view only' || accessText === 'full access';
};

export const guardButtonProps = (
  allowed,
  titleWhenDenied = 'You do not have permission for this action'
) =>
  allowed
    ? {}
    : {
        disabled: true,
        title: titleWhenDenied,
        classNameSuffix: ' opacity-50 cursor-not-allowed',
      };
