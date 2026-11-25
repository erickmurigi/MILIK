import express from "express";
import { verifyUser, requireCompanyModule, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import { attachAdvocateScope } from "../middleware/advocateScope.js";
import { attachAgentScope, blockScopedAgent } from "../middleware/agentScope.js";
import { createOwner, deleteOwner, getOwner, listOwners, updateOwner } from "../controllers/ownersController.js";
import { bulkImportOwners } from "../controllers/bulkImportController.js";

const router = express.Router();

// Owners aren't "owned" by a sales agent the way deals/buyers are, so there's no own-records
// filter to apply — a sales agent kept to their own records is fully blocked here instead.
router.use(verifyUser, requireCompanyModule("propertySale"), attachAdvocateScope, attachAgentScope, blockScopedAgent("Sales agents can't access Owners — ask a sales manager"));
router.get("/", requireCompanyPermission("sale-owners", "view", "propertySale"), listOwners);
router.get("/:id", requireCompanyPermission("sale-owners", "view", "propertySale"), getOwner);
router.post("/", requireCompanyPermission("sale-owners", "create", "propertySale"), createOwner);
router.post("/bulk", requireCompanyPermission("sale-owners", "create", "propertySale"), bulkImportOwners);
router.put("/:id", requireCompanyPermission("sale-owners", "update", "propertySale"), updateOwner);
router.delete("/:id", requireCompanyPermission("sale-owners", "update", "propertySale"), deleteOwner);

export default router;
