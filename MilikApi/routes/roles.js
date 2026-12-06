import express from "express";
import Role from "../models/Role.js";
import Company from "../models/Company.js";
import { verifyUser, verifySetupAccess } from "../controllers/verifyToken.js";
import { resolveBusinessIdOrThrow } from "../utils/requestContext.js";
import { sanitizePermissionMap } from "../utils/accessMatrix.js";
import { sanitizeModuleAccess, enabledModuleAccessDefaults } from "./user.js";
import { logAuditEvent } from "../utils/auditLogger.js";
import { hasCompanyActionPermission, getAccessibleCompanyIds, getScopedPermissions } from "../utils/permissionControl.js";

const router = express.Router();

const currentUserId = (req) => String(req?.user?._id || req?.user?.id || "");

// Every role's full permission map is readable here, so only people who manage access may list them:
// system admins, company admin/setup users (Company Settings > Roles), and holders of users.create /
// users.update (the role picker in Add/Edit User) or an explicit users.view grant. users.view counts
// only when explicitly granted — unscoped resources default "view" to allowed, which is too loose here.
export const canReadRoles = (user, business) => {
  const can = (resource, action) => hasCompanyActionPermission({ user, company: business, resource, action });
  if (can("companySettings", "view") || can("users", "create") || can("users", "update")) return true;
  return getAccessibleCompanyIds(user).includes(String(business))
    && sanitizePermissionMap(getScopedPermissions(user, business)).users?.view === true;
};

// GET /api/roles
router.get("/", verifyUser, async (req, res, next) => {
  try {
    const business = resolveBusinessIdOrThrow(req, "roles");
    if (!canReadRoles(req.user, business)) return res.status(403).json({ message: "You don't have permission to view roles" });
    const { includeInactive } = req.query;
    const query = { business };
    if (!includeInactive) query.isActive = true;
    const roles = await Role.find(query).sort({ name: 1 }).lean();
    res.json(roles);
  } catch (err) { next(err); }
});

// POST /api/roles — setup/admin only, same gate as managing users themselves
router.post("/", verifySetupAccess, async (req, res, next) => {
  try {
    const business = resolveBusinessIdOrThrow(req, "roles");
    const { name } = req.body || {};
    if (!String(name || "").trim()) return res.status(400).json({ message: "Role name is required" });

    const existing = await Role.findOne({ business, name: name.trim() }).lean();
    if (existing) return res.status(400).json({ message: `A role named "${name}" already exists` });

    const company = await Company.findById(business).lean();
    const role = new Role({
      business,
      name: name.trim(),
      description: String(req.body?.description || "").trim(),
      moduleAccess: sanitizeModuleAccess(company || {}, req.body?.moduleAccess || {}),
      permissions: sanitizePermissionMap(req.body?.permissions || {}),
      isActive: req.body?.isActive !== false,
      createdBy: currentUserId(req),
    });
    await role.save();

    await logAuditEvent({
      req, company: business, action: "roles.create", category: "users", severity: "important",
      targetType: "Role", targetId: role._id, targetName: role.name, message: `Created role "${role.name}"`,
    });

    res.status(201).json(role);
  } catch (err) { next(err); }
});

// PUT /api/roles/:id — setup/admin only
router.put("/:id", verifySetupAccess, async (req, res, next) => {
  try {
    const business = resolveBusinessIdOrThrow(req, "roles");
    const role = await Role.findOne({ _id: req.params.id, business });
    if (!role) return res.status(404).json({ message: "Role not found" });

    if (req.body?.name !== undefined) {
      const name = String(req.body.name).trim();
      if (!name) return res.status(400).json({ message: "Role name is required" });
      if (name !== role.name) {
        const clash = await Role.findOne({ business, name, _id: { $ne: role._id } }).lean();
        if (clash) return res.status(400).json({ message: `A role named "${name}" already exists` });
      }
      role.name = name;
    }
    if (req.body?.description !== undefined) role.description = String(req.body.description).trim();
    if (req.body?.moduleAccess !== undefined) {
      const company = await Company.findById(business).lean();
      role.moduleAccess = sanitizeModuleAccess(company || {}, req.body.moduleAccess || {});
    }
    if (req.body?.permissions !== undefined) role.permissions = sanitizePermissionMap(req.body.permissions || {});
    if (req.body?.isActive !== undefined) role.isActive = Boolean(req.body.isActive);
    role.updatedBy = currentUserId(req);
    await role.save();

    await logAuditEvent({
      req, company: business, action: "roles.update", category: "users", severity: "important",
      targetType: "Role", targetId: role._id, targetName: role.name, message: `Updated role "${role.name}"`,
    });

    res.json(role);
  } catch (err) { next(err); }
});

// DELETE /api/roles/:id — setup/admin only. Hard delete: a role is just a saved preset, never
// referenced by a user record after being applied (copy-on-apply, not a live link), so nothing
// else needs it kept around for history the way an audit-relevant record would.
router.delete("/:id", verifySetupAccess, async (req, res, next) => {
  try {
    const business = resolveBusinessIdOrThrow(req, "roles");
    const role = await Role.findOne({ _id: req.params.id, business });
    if (!role) return res.status(404).json({ message: "Role not found" });
    await role.deleteOne();

    await logAuditEvent({
      req, company: business, action: "roles.delete", category: "users", severity: "important",
      targetType: "Role", targetId: role._id, targetName: role.name, message: `Deleted role "${role.name}"`,
    });

    res.json({ message: "Role deleted" });
  } catch (err) { next(err); }
});

export default router;
