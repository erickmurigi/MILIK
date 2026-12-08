import express from "express";
import { verifyUser, requireCompanyPermission } from "../../controllers/verifyToken.js";
import {
  listCoopCollections,
  assignTenantToCoopCollection,
  ignoreCoopCollection,
  unignoreCoopCollection,
  deleteCoopCollection,
} from "../../controllers/propertyController/coopB2BCollections.js";
import CoopCollection from "../../models/CoopCollection.js";
import { scopeRecordParam, scopeWrites } from "../../utils/propertyScope.js";

const router = express.Router();

// Property-level access: only payments matched to tenants on the caller's properties.
router.param("id", scopeRecordParam(CoopCollection, "Payment"));
router.use(scopeWrites);
const can = (action) => requireCompanyPermission("coopCollections", action, "propertyManagement");

router.get("/",                       verifyUser, can("view"), listCoopCollections);
router.post("/:id/assign-tenant",     verifyUser, can("create"), assignTenantToCoopCollection);
router.post("/:id/ignore",            verifyUser, can("create"), ignoreCoopCollection);
router.post("/:id/unignore",          verifyUser, can("create"), unignoreCoopCollection);
router.delete("/:id",                 verifyUser, can("delete"), deleteCoopCollection);

export default router;
