// routes/property.js
import express from "express"
import { validateRequest } from "../../utils/validateRequest.js"
import { createPropertySchema, updatePropertySchema } from "../../utils/validationSchemas.js"
import {
  createProperty,
  getProperty,
  getProperties,
  updateProperty,
  deleteProperty,
  getPropertyUnits,
  getPropertyTenants,
  getPropertyCollectionSummary,
  bulkImportProperties,
  backfillPropertyAccounts,
  uploadPropertyImages,
  deletePropertyImage,
} from "../../controllers/propertyController/property.js"
import { verifyUser, requireCompanyPermission } from "../../controllers/verifyToken.js"
import { imagesUpload } from "../../utils/cloudinaryUpload.js"
import { scopeRecordParam, requireUnrestrictedPropertyScope as unrestricted } from "../../utils/propertyScope.js"

const router = express.Router()
const can = (action) => requireCompanyPermission("properties", action, "propertyManagement")

// Property-level access: every :id here is a property id; one outside the caller's scope is a 404.
router.param("id", scopeRecordParam(null, "Property", { mode: "self" }))

// Create property (users limited to selected properties can't add new ones: it would fall outside their scope)
router.post("/", verifyUser, can("create"), unrestricted, validateRequest(createPropertySchema), createProperty)

// Bulk import properties
router.post("/bulk-import", verifyUser, can("create"), unrestricted, bulkImportProperties)

// Backfill GL sub-accounts for all existing In-GL properties (idempotent migration)
router.post("/backfill-accounts", verifyUser, can("update"), unrestricted, backfillPropertyAccounts)

// Get all properties
router.get("/", verifyUser, can("view"), getProperties)

// Get single property
router.get("/:id", verifyUser, can("view"), getProperty)

// Update property
router.put("/:id", verifyUser, can("update"), validateRequest(updatePropertySchema), updateProperty)

// Delete property
router.delete("/:id", verifyUser, can("delete"), deleteProperty)

// Get property units
router.get("/units/:id", verifyUser, can("view"), getPropertyUnits)

// Get property tenants
router.get("/tenants/:id", verifyUser, can("view"), getPropertyTenants)

// Get property's this-month invoiced/collected + total arrears (mobile Tenants list)
router.get("/collection-summary/:id", verifyUser, can("view"), getPropertyCollectionSummary)

// Listing photos
router.post("/:id/images", verifyUser, can("update"), imagesUpload.array("images", 15), uploadPropertyImages)
router.delete("/:id/images", verifyUser, can("update"), deletePropertyImage)

export default router