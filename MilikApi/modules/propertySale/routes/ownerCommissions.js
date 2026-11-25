import express from "express";
import { verifyUser, requireCompanyModule, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import { attachAdvocateScope } from "../middleware/advocateScope.js";
import { attachAgentScope, blockScopedAgent } from "../middleware/agentScope.js";
import { getOwnerCommission, listOwnerCommissions, recalculateOwnerCommissionRate, updateOwnerCommissionReleaseScheduleOverride } from "../controllers/ownerCommissionsController.js";
import { writeOffOwnerCommission } from "../controllers/depositOnlyController.js";

const router = express.Router();

// A sales agent kept to their own records has no reason to see owner-side commissions — full block.
router.use(verifyUser, requireCompanyModule("propertySale"), attachAdvocateScope, attachAgentScope, blockScopedAgent("Sales agents can't access remittances — ask a sales manager"));
// Shares the broker commissions permission — same finance audience, same underlying workflow.
router.get("/", requireCompanyPermission("sale-commissions", "view", "propertySale"), listOwnerCommissions);
router.get("/:id", requireCompanyPermission("sale-commissions", "view", "propertySale"), getOwnerCommission);
router.patch("/:id/recalculate", requireCompanyPermission("sale-commissions", "process", "propertySale"), recalculateOwnerCommissionRate);
router.patch("/:id/release-schedule", requireCompanyPermission("sale-commissions", "process", "propertySale"), updateOwnerCommissionReleaseScheduleOverride);
router.post("/:id/write-off", requireCompanyPermission("sale-commissions", "process", "propertySale"), writeOffOwnerCommission);

export default router;
