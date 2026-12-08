import express from "express";
import { verifyUser, requireCompanyPermission } from "../../controllers/verifyToken.js";
import {
  listKcbCollections,
  assignTenantToKcbCollection,
  ignoreKcbCollection,
  unignoreKcbCollection,
  deleteKcbCollection,
} from "../../controllers/propertyController/kcbCollections.js";
import KcbCollection from "../../models/KcbCollection.js";
import { scopeRecordParam, scopeWrites } from "../../utils/propertyScope.js";

const router = express.Router();

// Property-level access: only payments matched to tenants on the caller's properties.
router.param("id", scopeRecordParam(KcbCollection, "Payment"));
router.use(scopeWrites);
const can = (action) => requireCompanyPermission("kcbCollections", action, "propertyManagement");

router.get("/",                       verifyUser, can("view"), listKcbCollections);
router.post("/:id/assign-tenant",     verifyUser, can("create"), assignTenantToKcbCollection);
router.post("/:id/ignore",            verifyUser, can("create"), ignoreKcbCollection);
router.post("/:id/unignore",          verifyUser, can("create"), unignoreKcbCollection);
router.delete("/:id",                 verifyUser, can("delete"), deleteKcbCollection);

export default router;
