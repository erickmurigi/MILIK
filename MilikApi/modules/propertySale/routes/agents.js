import express from "express";
import { verifyUser, requireCompanyModule, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import { createAgent, deleteAgent, getAgent, getMyAgentScope, listAgents, transferAgentBook, updateAgent } from "../controllers/agentsController.js";
import { bulkImportAgents } from "../controllers/bulkImportController.js";
import { attachAgentScope, blockScopedAgent } from "../middleware/agentScope.js";

const router = express.Router();
// Agent scope is attached so an own-records-only sales agent sees only other agents' public details and can
// never change agent records (also enforced in agentsController for the single-record endpoints).
const noScopedAgent = blockScopedAgent("Sales agents can't change agent records — ask a sales manager");

router.use(verifyUser, requireCompanyModule("propertySale"), attachAgentScope);
router.get("/", requireCompanyPermission("sale-agents", "view", "propertySale"), listAgents);
// Any Property Sales user may ask about their own scope (module access is checked above)
router.get("/me", getMyAgentScope);
router.get("/:id", requireCompanyPermission("sale-agents", "view", "propertySale"), getAgent);
router.post("/", requireCompanyPermission("sale-agents", "create", "propertySale"), createAgent);
router.post("/bulk", requireCompanyPermission("sale-agents", "create", "propertySale"), noScopedAgent, bulkImportAgents);
router.put("/:id", requireCompanyPermission("sale-agents", "update", "propertySale"), updateAgent);
router.post("/:id/transfer", requireCompanyPermission("sale-agents", "update", "propertySale"), noScopedAgent, transferAgentBook);
router.delete("/:id", requireCompanyPermission("sale-agents", "update", "propertySale"), deleteAgent);

export default router;
