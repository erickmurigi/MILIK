import express from "express";
import { verifyUser, requireCompanyModule, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import { listUnits, createUnit, updateUnit, deleteUnit } from "../controllers/unitsController.js";

const router = express.Router();
router.use(verifyUser, requireCompanyModule("inventory"));
// Units of measure (kg, pcs, etc.) have no dedicated resource in accessMatrix.js — closest fit is
// inv-categories, the other product-reference-data checkbox ("Create & manage product categories").
const can = (action) => requireCompanyPermission("inv-categories", action, "inventory");

router.get("/",       can("view"), listUnits);
router.post("/",      can("manage"), createUnit);
router.put("/:id",    can("manage"), updateUnit);
router.delete("/:id", can("manage"), deleteUnit);

export default router;
