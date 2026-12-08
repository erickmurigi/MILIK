// routes/landlord.js
import express from "express"
import {
  createLandlord,
  getLandlord,
  getLandlords,
  updateLandlord,
  deleteLandlord,
  getLandlordStats,
  bulkImportLandlords,
  sendPortalInvite
} from "../../controllers/propertyController/landlord.js"
import { verifyUser, requireCompanyPermission } from "../../controllers/verifyToken.js"
import {
  scopeRecordParam,
  landlordInScope,
  requireUnrestrictedPropertyScope as unrestricted,
} from "../../utils/propertyScope.js"

const router = express.Router()

// Property-level access: a landlord is visible only when they own at least one of the caller's properties.
router.param("id", scopeRecordParam(null, "Landlord", { resolve: landlordInScope }))

const canView   = requireCompanyPermission("landlords", "view",   "propertyManagement");
const canCreate = requireCompanyPermission("landlords", "create", "propertyManagement");
const canUpdate = requireCompanyPermission("landlords", "update", "propertyManagement");
const canDelete = requireCompanyPermission("landlords", "delete", "propertyManagement");

// Create landlord
// (a user limited to selected properties can't: the new landlord would own none of their properties)
router.post("/", verifyUser, canCreate, unrestricted, createLandlord)

// Bulk import landlords
router.post("/bulk-import", verifyUser, canCreate, unrestricted, bulkImportLandlords)

// Get all landlords
router.get("/", verifyUser, canView, getLandlords)

// Get single landlord
router.get("/:id", verifyUser, canView, getLandlord)

// Update landlord
router.put("/:id", verifyUser, canUpdate, updateLandlord)

// Delete landlord
// (company-wide: a landlord may also own properties outside a limited user's scope)
router.delete("/:id", verifyUser, canDelete, unrestricted, deleteLandlord)

// Get landlord stats
router.get("/stats/:id", verifyUser, canView, getLandlordStats)

// Invite / reset portal access (regenerates + emails a temporary password)
router.post("/:id/portal-invite", verifyUser, canUpdate, sendPortalInvite)

export default router