import express from "express";
import { verifyUser, requireCompanyModule, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import { listCostTypes, createCostType, updateCostType, deleteCostType } from "../controllers/costTypesController.js";

const router = express.Router();
router.use(verifyUser, requireCompanyModule("inventory"));
// Setup reference data, like units and categories: managed under "Create & manage product categories".
const can = (action) => requireCompanyPermission("inv-categories", action, "inventory");
// …but whoever receives goods needs the list for the dropdown on Receive goods
const canReceive = requireCompanyPermission("inv-purchase-orders", "receive", "inventory");
const viewOrReceive = (req, res, next) => can("view")(req, res, (err) => (err ? canReceive(req, res, next) : next()));

router.get("/",       viewOrReceive, listCostTypes);
router.post("/",      can("manage"), createCostType);
router.put("/:id",    can("manage"), updateCostType);
router.delete("/:id", can("manage"), deleteCostType);

export default router;
