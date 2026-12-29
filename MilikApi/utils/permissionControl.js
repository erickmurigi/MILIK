import { getUserModuleAccessLevel, hasModuleAccess } from "./companyModules.js";
import { LEGACY_PERMISSION_ALIASES } from "./accessMatrix.js";

const ACTION_ALIASES = {
  read: "view",
  list: "view",
  get: "view",
  open: "view",
  create: "create",
  add: "create",
  new: "create",
  import: "create",
  edit: "update",
  update: "update",
  modify: "update",
  status: "update",
  lock: "lock",
  unlock: "lock",
  remove: "delete",
  delete: "delete",
  void: "delete",
  confirm: "process",
  unconfirm: "reverse",
  process: "process",
  post: "process",
  bill: "process",
  preview: "view",
  approve: "approve",
  send: "send",
  revise: "update",
  validate: "view",
  reverse: "reverse",
  cancelreversal: "reverse",
  pay: "process",
  receipt: "process",
  export: "export",
  pdf: "export",
  print: "export",
  report: "view",
  reclassify: "update",
};

const normalizeKey = (value = "") => String(value || "").replace(/[^a-zA-Z0-9]/g, "").toLowerCase();

export const isSystemAdminUser = (user = {}) => Boolean(user?.isSystemAdmin || user?.superAdminAccess);

export const hasCompanySetupAccess = (user = {}) => Boolean(
  isSystemAdminUser(user) ||
  user?.adminAccess ||
  user?.setupAccess ||
  user?.companySetupAccess
);

export const normalizeAction = (action = "view") => ACTION_ALIASES[normalizeKey(action)] || normalizeKey(action) || "view";

export const getCompanyAssignment = (user = {}, companyId) => {
  const target = String(companyId || user?.company?._id || user?.company || "");
  if (!target) return null;
  const assignments = Array.isArray(user?.companyAssignments) ? user.companyAssignments : [];
  return assignments.find((item) => String(item?.company?._id || item?.company || "") === target) || null;
};

export const getAccessibleCompanyIds = (user = {}) => {
  const ids = new Set();
  const push = (value) => {
    const resolved = value?._id || value;
    if (resolved) ids.add(String(resolved));
  };
  push(user?.company);
  push(user?.primaryCompany);
  for (const item of Array.isArray(user?.accessibleCompanies) ? user.accessibleCompanies : []) push(item);
  for (const item of Array.isArray(user?.companyAssignments) ? user.companyAssignments : []) push(item?.company);
  return [...ids];
};

export const getScopedModuleAccess = (user = {}, moduleKey, companyId = null) => {
  const assignment = getCompanyAssignment(user, companyId);
  const registryMap = {
    propertyManagement: "propertyMgmt",
    accounts: "accounts",
    inventory: "inventory",
    procurement: "procurement",
    hr: "humanResource",
    facilityManagement: "facilityManagement",
    hotelManagement: "hotelManagement",
    propertySale: "propertySale",
    telcoDealership: "telcoDealership",
    dms: "dms",
    academics: "academics",
    projectManagement: "projectManagement",
    assetValuation: "assetValuation",
    pos: "inventory",
  };
  const key = registryMap[moduleKey] || moduleKey;
  const scoped = assignment?.moduleAccess?.[key];
  if (typeof scoped === "string" && scoped.trim()) return scoped;
  return getUserModuleAccessLevel(user, moduleKey);
};

const legacyPermissionMatch = (permissions = {}, resource, action) => {
  const legacyKeys = LEGACY_PERMISSION_ALIASES?.[resource]?.[action] || [];
  for (const key of legacyKeys) {
    if (Object.prototype.hasOwnProperty.call(permissions, key)) return permissions[key];
  }
  return undefined;
};

const getPermissionValue = (permissions = {}, resource, action, rawAction = action) => {
  if (!permissions || typeof permissions !== "object") return undefined;
  const variants = [
    `${resource}.${action}`,
    `${resource}:${action}`,
    `${resource}_${action}`,
    `${action}_${resource}`,
    `${action}:${resource}`,
    `${action}.${resource}`,
    `${resource}${action}`,
  ];
  for (const key of variants) {
    if (Object.prototype.hasOwnProperty.call(permissions, key)) return permissions[key];
  }
  if (permissions?.[resource] && typeof permissions[resource] === "object") {
    const nested = permissions[resource];
    // sanitizePermissionMap stores nested keys with the exact casing from accessMatrix's action
    // name (e.g. "approveHighValue"), but `action` here has already been through normalizeAction,
    // which lowercases/strips it — so the normalized form never matches a camelCase nested key.
    // Check the original, unnormalized action first before falling back to the normalized one.
    if (rawAction && Object.prototype.hasOwnProperty.call(nested, rawAction)) return nested[rawAction];
    if (Object.prototype.hasOwnProperty.call(nested, action)) return nested[action];
  }
  return legacyPermissionMatch(permissions, resource, action);
};

export const getScopedPermissions = (user = {}, companyId = null) => {
  const assignment = getCompanyAssignment(user, companyId);
  if (assignment?.permissions && typeof assignment.permissions === "object") return assignment.permissions;
  if (user?.permissions && typeof user.permissions === "object") return user.permissions;
  return {};
};

const hasSetupCapability = (user = {}, action = "view") => {
  if (user?.adminAccess) return true;
  if (action === "view") return Boolean(user?.setupAccess || user?.companySetupAccess);
  return Boolean(user?.companySetupAccess || user?.setupAccess);
};

const posSessionsOpenTicked = (permissions = {}) =>
  permissions?.["pos-sessions"]?.open === true || permissions?.["pos-sessions.open"] === true;

export const hasCompanyActionPermission = ({ user = {}, company = {}, moduleKey = null, resource = "", action = "view" }) => {
  const normalizedAction = normalizeAction(action);
  const resourceKey = String(resource || "").trim();
  const companyId = String(company?._id || company || user?.company?._id || user?.company || "");

  if (isSystemAdminUser(user)) return true;
  if (!companyId) return false;
  if (!getAccessibleCompanyIds(user).includes(companyId)) return false;

  if (resourceKey === "companySettings") {
    return hasSetupCapability(user, normalizedAction);
  }

  // Module must at least be enabled/reachable for this company — a hard floor no explicit grant can
  // bypass (a disabled module, or one the admin set to "Not allowed", has no working routes/data for it
  // regardless of any one-off permission someone was given). Checked at requireWrite:false deliberately:
  // whether a specific WRITE action is allowed is decided below, by the explicit grant / access-level
  // logic — not here, otherwise a role meant to be "View only + one explicit create grant" (e.g. the
  // Advocate role, explicitly allowed to create their own payments/remittances) could never act on that
  // grant, since this check used to run before the explicit grant was ever consulted.
  if (
    moduleKey &&
    !hasModuleAccess(user, company || { _id: companyId, modules: user?.company?.modules || {} }, moduleKey, { requireWrite: false })
  ) {
    return false;
  }

  const permissions = getScopedPermissions(user, companyId);
  const explicit = getPermissionValue(permissions, resourceKey, normalizedAction, String(action || ""));
  if (explicit === true) return true;

  if (user?.adminAccess) return true;

  // An explicit denial always wins over a coarse module-level grant — otherwise flipping someone to
  // "Full access" silently erases any permission an admin deliberately turned off for them, which is
  // exactly backwards: the whole point of an explicit false is to narrow a broad role.
  if (explicit === false) return false;

  // Locking a user (PATCH /api/users/:id/toggle-lock → users.lock) with nothing explicitly set for it
  // follows users.update, so everyone who already managed users keeps locking them; unticking
  // "Lock or unlock users" (explicit false, handled just above) still denies it specifically.
  if (resourceKey === "users" && normalizedAction === "lock") {
    return hasCompanyActionPermission({ user, company, moduleKey, resource: "users", action: "update" });
  }

  // Approving Car Wash expenses used to fall under "update". Until an admin sets the new
  // "Approve Car Wash expenses" right, it follows update, so nobody loses it overnight.
  if (resourceKey === "carwash-expenses" && normalizedAction === "approve") {
    return hasCompanyActionPermission({ user, company, moduleKey, resource: "carwash-expenses", action: "update" });
  }

  // Approving and paying sale commissions used to both fall under "process". Until an admin sets the new
  // rights, each follows process, so nobody loses them overnight; unticking one (explicit false) splits them.
  if (resourceKey === "sale-commissions" && (normalizedAction === "approve" || normalizedAction === "payout")) {
    return hasCompanyActionPermission({ user, company, moduleKey, resource: "sale-commissions", action: "process" });
  }
  // Taking cash out of a till (pos-sessions.cashout) used to follow "open a session". Until an admin sets
  // the new right, whoever was explicitly given "open" keeps it; unticking it sends cash-outs to a manager
  // PIN. (Only the explicit tick counts: "open" alone normalises to "view".)
  if (resourceKey === "pos-sessions" && normalizedAction === "cashout" && posSessionsOpenTicked(permissions)) return true;
  // Voiding a sale invoice (sale-invoices.delete) is new: until set, whoever raises invoices can void them.
  if (resourceKey === "sale-invoices" && normalizedAction === "delete") {
    return hasCompanyActionPermission({ user, company, moduleKey, resource: "sale-invoices", action: "create" });
  }

  const scopedLevel = moduleKey ? String(getScopedModuleAccess(user, moduleKey, companyId) || "") : "";
  const lower = scopedLevel.toLowerCase();

  // Full access at module level grants anything still unset
  if (moduleKey && lower === "full access") return true;

  if (!moduleKey) {
    return normalizedAction === "view" || normalizedAction === "export";
  }

  if (normalizedAction === "view" || normalizedAction === "export") {
    return lower === "view only" || lower === "full access";
  }

  if (["create", "update", "delete", "process", "approve", "reverse", "send", "lock"].includes(normalizedAction)) {
    return lower === "full access";
  }

  return Boolean(lower === "full access");
};
