// routes/maintenance.js
import express from "express"
import {
  createMaintenance,
  getMaintenance,
  getMaintenances,
  updateMaintenance,
  deleteMaintenance,
  updateMaintenanceStatus,
  getMaintenanceStats,
  uploadMaintenanceImages,
  deleteMaintenanceImage,
  rechargeMaintenanceToTenant,
} from "../../controllers/propertyController/maintenance.js"
import { verifyUser, requireCompanyPermission } from "../../controllers/verifyToken.js"
import { imagesUpload } from "../../utils/cloudinaryUpload.js"
import Maintenance from "../../models/Maintenance.js"
import { scopeRecordParam, scopeWrites } from "../../utils/propertyScope.js"

const router = express.Router()

// Property-level access: requests on units outside the caller's properties are a 404.
router.param("id", scopeRecordParam(Maintenance, "Maintenance request"))
router.use(scopeWrites)
const can = (action) => requireCompanyPermission("maintenances", action, "propertyManagement")
const maintenanceStatusAction = (req) =>
  ["completed", "cancelled"].includes(String(req.body?.status || "").toLowerCase()) ? "close" : "update"

// Create maintenance
router.post("/", verifyUser, can("create"), createMaintenance)

// Get all maintenances
router.get("/", verifyUser, can("view"), getMaintenances)

// Get maintenance stats
router.get("/get/stats", verifyUser, can("view"), getMaintenanceStats)

// Get single maintenance
router.get("/:id", verifyUser, can("view"), getMaintenance)

// Update maintenance status (must be before /:id to avoid route collision)
router.put("/status/:id", verifyUser, can(maintenanceStatusAction), updateMaintenanceStatus)

// Update maintenance
router.put("/:id", verifyUser, can("update"), updateMaintenance)

// Photos (job-site evidence)
router.post("/:id/images", verifyUser, can("update"), imagesUpload.array("images", 10), uploadMaintenanceImages)
router.delete("/:id/images", verifyUser, can("update"), deleteMaintenanceImage)

// Bill the repair back to the tenant (raises an invoice, so it needs the invoices "create" right too)
router.post("/:id/recharge", verifyUser, can("update"), requireCompanyPermission("tenantInvoices", "create", "propertyManagement"), rechargeMaintenanceToTenant)

// Delete maintenance
router.delete("/:id", verifyUser, can("delete"), deleteMaintenance)

export default router