import express from "express";
import { verifyUser, requireCompanyModule, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import { attachAgentScope, blockScopedAgent } from "../middleware/agentScope.js";
import {
  allocateReceipt, createReceipt, getCommissionReceipt, listCommissionReceipts, listOpenCommissions, voidReceipt,
} from "../controllers/depositOnlyController.js";

// Agency commission paid by owners (programmes / developers) for deposit-only deals.
// Same finance audience as the commissions pages, so the same permission.
const router = express.Router();

// A sales agent kept to their own records has no reason to see owner-paid commission receipts — full block.
router.use(verifyUser, requireCompanyModule("propertySale"), attachAgentScope, blockScopedAgent("Sales agents can't access commission receipts — ask a sales manager"));
router.get("/", requireCompanyPermission("sale-commissions", "view", "propertySale"), listCommissionReceipts);
router.get("/open-commissions", requireCompanyPermission("sale-commissions", "view", "propertySale"), listOpenCommissions); // before /:id
router.get("/:id", requireCompanyPermission("sale-commissions", "view", "propertySale"), getCommissionReceipt);
router.post("/", requireCompanyPermission("sale-commissions", "process", "propertySale"), createReceipt);
router.post("/:id/allocate", requireCompanyPermission("sale-commissions", "process", "propertySale"), allocateReceipt);
router.post("/:id/void", requireCompanyPermission("sale-commissions", "process", "propertySale"), voidReceipt);

export default router;
