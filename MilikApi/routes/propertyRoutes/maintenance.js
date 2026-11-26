// routes/maintenance.js
import express from "express"
import { 
  createMaintenance, 
  getMaintenance, 
  getMaintenances, 
  updateMaintenance, 
  deleteMaintenance,
  updateMaintenanceStatus,
  getMaintenanceStats 
} from "../../controllers/propertyController/maintenance.js"
import { verifyUser, requireCompanyPermission } from "../../controllers/verifyToken.js"

const router = express.Router()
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

// Delete maintenance
router.delete("/:id", verifyUser, can("delete"), deleteMaintenance)

export default router