import express from "express";
import { verifyUser, requireCompanyModule, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import { attachAdvocateScope } from "../middleware/advocateScope.js";
import { attachAgentScope, blockScopedAgent } from "../middleware/agentScope.js";
import {
  createAdvocate, deleteAdvocate, getAdvocate, linkAdvocateUser, listAdvocates,
  reconcileTrust, unlinkAdvocateUser, updateAdvocate,
} from "../controllers/advocatesController.js";

const router = express.Router();

// Advocates aren't "owned" by a sales agent the way deals/buyers are, so there's no own-records
// filter to apply — a sales agent kept to their own records is fully blocked here instead.
router.use(verifyUser, requireCompanyModule("propertySale"), attachAdvocateScope, attachAgentScope, blockScopedAgent("Sales agents can't access Advocates — ask a sales manager"));
router.get("/", requireCompanyPermission("sale-advocates", "view", "propertySale"), listAdvocates);
router.get("/:id", requireCompanyPermission("sale-advocates", "view", "propertySale"), getAdvocate);
router.post("/", requireCompanyPermission("sale-advocates", "create", "propertySale"), createAdvocate);
router.put("/:id", requireCompanyPermission("sale-advocates", "update", "propertySale"), updateAdvocate);
router.post("/:id/users", requireCompanyPermission("sale-advocates", "update", "propertySale"), linkAdvocateUser);
router.delete("/:id/users/:userId", requireCompanyPermission("sale-advocates", "update", "propertySale"), unlinkAdvocateUser);
router.post("/:id/reconcile-trust", requireCompanyPermission("sale-advocates", "manage", "propertySale"), reconcileTrust);
router.delete("/:id", requireCompanyPermission("sale-advocates", "update", "propertySale"), deleteAdvocate);

export default router;
