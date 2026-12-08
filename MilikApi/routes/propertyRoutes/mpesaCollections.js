import express from "express";
import { verifyUser, requireCompanyPermission } from "../../controllers/verifyToken.js";
import {
  assignTenantToCollection,
  deleteMpesaCollection,
  ignoreCollection,
  importMpesaBatch,
  listMpesaCollections,
  registerPmsPaybillUrls,
  unignoreCollection,
} from "../../controllers/propertyController/mpesaCollections.js";
import MpesaCollection from "../../models/MpesaCollection.js";
import { scopeRecordParam, scopeWrites, requireUnrestrictedPropertyScope as unrestricted } from "../../utils/propertyScope.js";

const router = express.Router();
const can = (action) => requireCompanyPermission("mpesaCollections", action, "propertyManagement");

// Property-level access: a limited user only reaches payments matched to their tenants (unmatched
// payments are a company-wide queue), and may only assign to tenants on their properties.
router.param("id", scopeRecordParam(MpesaCollection, "Payment"));
router.use(scopeWrites);

router.get("/", verifyUser, can("view"), listMpesaCollections);
router.post("/register-urls", verifyUser, can("create"), unrestricted, registerPmsPaybillUrls);
router.post("/import-batch", verifyUser, can("create"), unrestricted, importMpesaBatch);
router.post("/:id/assign-tenant", verifyUser, can("create"), assignTenantToCollection);
router.post("/:id/ignore",    verifyUser, can("create"), ignoreCollection);
router.post("/:id/unignore",  verifyUser, can("create"), unignoreCollection);
router.delete("/:id", verifyUser, can("delete"), deleteMpesaCollection);

export default router;
