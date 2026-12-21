import express from "express";
import { verifyUser, requireCompanyModule, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import { attachAdvocateScope } from "../middleware/advocateScope.js";
import { attachAgentScope, blockScopedAgent } from "../middleware/agentScope.js";
import { getAdvocateTrustBalance, getAdvocateTrustPosition } from "../controllers/advocateTrustController.js";

const router = express.Router();

// A sales agent kept to their own records has no reason to see advocate trust balances — full block.
router.use(verifyUser, requireCompanyModule("propertySale"), attachAdvocateScope, attachAgentScope, blockScopedAgent("Sales agents can't access remittances — ask a sales manager"));

// Advocate-linked users can view their own trust balance under a narrower permission
// ("sale-advocate-remittances") than the staff-facing "sale-advocates" permission used to manage the
// Advocates directory.
const viewPermission = (req, res, next) => requireCompanyPermission(req.saleAdvocateId ? "sale-advocate-remittances" : "sale-advocates", "view", "propertySale")(req, res, next);

router.get("/balance/:advocateId", viewPermission, getAdvocateTrustBalance);
router.get("/position/:advocateId", viewPermission, getAdvocateTrustPosition);

export default router;
