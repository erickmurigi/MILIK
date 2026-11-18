import express from "express";
import { verifyUser, requireCompanyModule, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import { attachAdvocateScope } from "../middleware/advocateScope.js";
import { attachAgentScope } from "../middleware/agentScope.js";
import { approveStatement, createDraftStatement, deleteDraftStatement, getStatement, listStatements, reverseStatementApproval } from "../controllers/buyerStatementsController.js";

const router = express.Router();

router.use(verifyUser, requireCompanyModule("propertySale"), attachAgentScope, attachAdvocateScope);
router.get("/", requireCompanyPermission("sale-buyer-statements", "view", "propertySale"), listStatements);
router.get("/:id", requireCompanyPermission("sale-buyer-statements", "view", "propertySale"), getStatement);
router.post("/draft", requireCompanyPermission("sale-buyer-statements", "create", "propertySale"), createDraftStatement);
router.post("/:id/approve", requireCompanyPermission("sale-buyer-statements", "approve", "propertySale"), approveStatement);
router.post("/:id/reverse", requireCompanyPermission("sale-buyer-statements", "approve", "propertySale"), reverseStatementApproval);
router.delete("/:id", requireCompanyPermission("sale-buyer-statements", "create", "propertySale"), deleteDraftStatement);

export default router;
