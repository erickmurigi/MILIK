import express from "express";
import { verifyUser, requireCompanyModule, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import { listMovements, cashIn, cashOut, getXRead, listMovementAccounts } from "../controllers/tillMovementsController.js";
import { requirePosRight } from "../services/posPins.js";

const router = express.Router();
router.use(verifyUser, requireCompanyModule("inventory"));
// Cash movements happen mid-shift, inside an already-open POS session — pos-sessions is the
// closest declared resource (view/open/close only); "open" is used as the "can operate this
// session" right since cash-in/cash-out aren't separately declared actions.
const can = (action) => requireCompanyPermission("pos-sessions", action, "inventory");

router.get("/",                      can("view"), listMovements);
router.get("/accounts",              can("open"), listMovementAccounts);
router.post("/sessions/:id/cash-in", can("open"), cashIn);
// Cash out has its own right (pos-sessions.cashout, follows "open" until set); without it a manager PIN
// approval (approvalToken, action "cashout") lets it through — the approver is on req.posApprovals.cashout.
router.post("/sessions/:id/cash-out", requirePosRight("pos-sessions", "cashout", "cashout"), cashOut);
router.get("/sessions/:id/x-read",   can("view"), getXRead);

export default router;
