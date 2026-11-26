import express from "express";
import { verifyUser, requireCompanyPermission } from "../../controllers/verifyToken.js";
import {
  getLatePenaltyRules,
  getLatePenaltyPostingAccounts,
  createLatePenaltyRule,
  updateLatePenaltyRule,
  previewLatePenalties,
  processLatePenalties,
  getLatePenaltyBatches,
  getLatePenaltyBatch,
  deleteLatePenaltyBatch,
  reverseLatePenalty,
  deleteLatePenalty,
  deleteLatePenaltiesBatch,
} from "../../controllers/propertyController/latePenalties.js";

const router = express.Router();
const can = (action) => requireCompanyPermission("latePenalties", action, "propertyManagement");
// Only view/process are real, separately-grantable rights for this resource (see accessMatrix.js) —
// rule setup, reversal and deletion are treated as part of the same "apply late penalties"
// capability, not finer grants nobody could ever actually be given.

router.get("/rules", verifyUser, can("view"), getLatePenaltyRules);
router.get("/posting-accounts", verifyUser, can("view"), getLatePenaltyPostingAccounts);
router.post("/rules", verifyUser, can("process"), createLatePenaltyRule);
router.put("/rules/:id", verifyUser, can("process"), updateLatePenaltyRule);
router.post("/preview", verifyUser, can("view"), previewLatePenalties);
router.post("/process", verifyUser, can("process"), processLatePenalties);
router.get("/batches", verifyUser, can("view"), getLatePenaltyBatches);
router.get("/batches/:id", verifyUser, can("view"), getLatePenaltyBatch);
router.delete("/batches/:id", verifyUser, can("process"), deleteLatePenaltyBatch);
router.post("/reverse", verifyUser, can("process"), reverseLatePenalty);
router.post("/delete-batch", verifyUser, can("process"), deleteLatePenaltiesBatch);
router.delete("/:id", verifyUser, can("process"), deleteLatePenalty);
export default router;
