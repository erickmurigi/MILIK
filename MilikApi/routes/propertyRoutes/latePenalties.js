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
import { requireUnrestrictedPropertyScope } from "../../utils/propertyScope.js";

const router = express.Router();

// Property-level access: late-penalty runs and their batches span every property of the company, so
// they stay with users who see all properties. A limited user still sees the resulting penalty
// invoices of their own properties in the invoice lists. Rule/account lookups stay readable.
router.use((req, res, next) => (
  req.method === "GET" && (req.path === "/rules" || req.path === "/posting-accounts")
    ? next()
    : requireUnrestrictedPropertyScope(req, res, next)
));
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
