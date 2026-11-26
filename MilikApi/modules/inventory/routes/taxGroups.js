import express from "express";
import { verifyUser, requireCompanyModule, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import { listTaxGroups, createTaxGroup, updateTaxGroup, deleteTaxGroup } from "../controllers/taxGroupsController.js";

const router = express.Router();
router.use(verifyUser, requireCompanyModule("inventory"));
// Tax configuration has no dedicated resource — closest fit is inv-categories, the other
// product-reference-data checkbox ("Create & manage product categories").
const can = (action) => requireCompanyPermission("inv-categories", action, "inventory");

router.get("/",       can("view"), listTaxGroups);
router.post("/",      can("manage"), createTaxGroup);
router.put("/:id",    can("manage"), updateTaxGroup);
router.delete("/:id", can("manage"), deleteTaxGroup);

export default router;
