import express from "express";
import { verifyUser, requireCompanyPermission } from "../../controllers/verifyToken.js";
import {
  listKcbCollections,
  assignTenantToKcbCollection,
  ignoreKcbCollection,
  unignoreKcbCollection,
  deleteKcbCollection,
} from "../../controllers/propertyController/kcbCollections.js";

const router = express.Router();
const can = (action) => requireCompanyPermission("kcbCollections", action, "propertyManagement");

router.get("/",                       verifyUser, can("view"), listKcbCollections);
router.post("/:id/assign-tenant",     verifyUser, can("create"), assignTenantToKcbCollection);
router.post("/:id/ignore",            verifyUser, can("create"), ignoreKcbCollection);
router.post("/:id/unignore",          verifyUser, can("create"), unignoreKcbCollection);
router.delete("/:id",                 verifyUser, can("delete"), deleteKcbCollection);

export default router;
