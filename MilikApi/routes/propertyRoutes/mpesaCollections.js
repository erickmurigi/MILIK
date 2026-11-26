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

const router = express.Router();
const can = (action) => requireCompanyPermission("mpesaCollections", action, "propertyManagement");

router.get("/", verifyUser, can("view"), listMpesaCollections);
router.post("/register-urls", verifyUser, can("create"), registerPmsPaybillUrls);
router.post("/import-batch", verifyUser, can("create"), importMpesaBatch);
router.post("/:id/assign-tenant", verifyUser, can("create"), assignTenantToCollection);
router.post("/:id/ignore",    verifyUser, can("create"), ignoreCollection);
router.post("/:id/unignore",  verifyUser, can("create"), unignoreCollection);
router.delete("/:id", verifyUser, can("delete"), deleteMpesaCollection);

export default router;
