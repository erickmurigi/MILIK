import express from "express";
import { verifyUser, requireCompanyModule, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import { orTill } from "./tillAccess.js";
import {
  listCategories, createCategory, updateCategory, deleteCategory,
} from "../controllers/categoriesController.js";

const router = express.Router();
router.use(verifyUser, requireCompanyModule("inventory"));
const can = (action) => requireCompanyPermission("inv-categories", action, "inventory");
// Only view/manage are real, separately-grantable rights — create/update/delete are all part of
// the single "Create & manage product categories" checkbox.

router.get("/",      orTill(can("view")), listCategories);
router.post("/",     can("manage"), createCategory);
router.put("/:id",   can("manage"), updateCategory);
router.delete("/:id", can("manage"), deleteCategory);

export default router;
