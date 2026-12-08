// routes/unit.js
import express from "express"
import {
  createUnit,
  getUnit,
  getUnits,
  updateUnit,
  deleteUnit,
  updateUnitStatus,
  getAvailableUnits,
  bulkImportUnits,
  bulkSetUnitRentTaxSettings,
  getUnitUtilities,
  addUtilityToUnit,
  removeUtilityFromUnit,
  uploadUnitImages,
  deleteUnitImage
} from "../../controllers/propertyController/units.js"
import { verifyUser, requireCompanyPermission } from "../../controllers/verifyToken.js"
import { imagesUpload } from "../../utils/cloudinaryUpload.js"
import Unit from "../../models/Unit.js"
import { scopeRecordParam, scopeWrites, requireUnrestrictedPropertyScope as unrestricted } from "../../utils/propertyScope.js"

const router = express.Router()
const can = (action) => requireCompanyPermission("units", action, "propertyManagement")

// Property-level access: out-of-scope units/properties are 404; writes may only reference in-scope ones.
router.param("id", scopeRecordParam(Unit, "Unit"))
router.param("unitId", scopeRecordParam(Unit, "Unit"))
router.param("propertyId", scopeRecordParam(null, "Property", { mode: "self" }))
router.use(scopeWrites)

// Create unit
router.post("/", verifyUser, can("create"), createUnit)

// Bulk import units (rows name properties by code, so it stays a company-wide action)
router.post("/bulk-import", verifyUser, can("create"), unrestricted, bulkImportUnits)

// Bulk-set rent tax settings on every unit under a property
router.put("/by-property/:propertyId/rent-tax-settings", verifyUser, can("update"), bulkSetUnitRentTaxSettings)

// Get all units
router.get("/", verifyUser, can("view"), getUnits)

// Get single unit
router.get("/:id", verifyUser, can("view"), getUnit)

// Update unit
router.put("/:id", verifyUser, can("update"), updateUnit)

// Delete unit
router.delete("/:id", verifyUser, can("delete"), deleteUnit)

// Update unit status
router.put("/status/:id", verifyUser, can("update"), updateUnitStatus)

// Get available units
router.get("/find/available", verifyUser, can("view"), getAvailableUnits)


router.get('/:id/utilities', verifyUser, can("view"), getUnitUtilities);
router.post('/:id/utilities', verifyUser, can("update"), addUtilityToUnit);
router.delete('/:unitId/utilities/:utilityId', verifyUser, can("update"), removeUtilityFromUnit);

// Listing photos
router.post('/:id/images', verifyUser, can("update"), imagesUpload.array('images', 12), uploadUnitImages);
router.delete('/:id/images', verifyUser, can("update"), deleteUnitImage);

export default router