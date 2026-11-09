import express from "express";
import { verifyUser } from "../../controllers/verifyToken.js";
import {
  listKcbCollections,
  assignTenantToKcbCollection,
  ignoreKcbCollection,
  unignoreKcbCollection,
  deleteKcbCollection,
} from "../../controllers/propertyController/kcbCollections.js";

const router = express.Router();

router.get("/",                       verifyUser, listKcbCollections);
router.post("/:id/assign-tenant",     verifyUser, assignTenantToKcbCollection);
router.post("/:id/ignore",            verifyUser, ignoreKcbCollection);
router.post("/:id/unignore",          verifyUser, unignoreKcbCollection);
router.delete("/:id",                 verifyUser, deleteKcbCollection);

export default router;
