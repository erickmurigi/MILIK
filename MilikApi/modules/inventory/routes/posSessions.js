import express from "express";
import { verifyUser, requireCompanyModule, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import {
  listSessions, getSession, getActiveSession, openSession, closeSession,
} from "../controllers/posSessionController.js";
import { cashIn, cashOut, getXRead, listMovementAccounts } from "../controllers/tillMovementsController.js";
import { requirePosRight } from "../services/posPins.js";

const router = express.Router();
router.use(verifyUser, requireCompanyModule("inventory"));
const can = (action) => requireCompanyPermission("pos-sessions", action, "inventory");
// Cash-in/cash-out/x-read happen mid-session; "open" is the closest declared action for
// "can operate this open session" (see also tillMovements.js, which duplicates these two routes).

router.get("/",              can("view"), listSessions);
router.get("/active",        can("view"), getActiveSession);
router.get("/movement-accounts", can("open"), listMovementAccounts);
router.get("/:id",           can("view"), getSession);
router.post("/",             can("open"), openSession);
// the person at the till (PIN cashier when signed in) needs the right, not just the device account
router.post("/:id/close",    requirePosRight("pos-sessions", "close"), closeSession);
router.post("/:id/cash-in",  can("open"), cashIn);
// same guard as tillMovements.js: own right (pos-sessions.cashout), or a manager PIN approval
router.post("/:id/cash-out", requirePosRight("pos-sessions", "cashout", "cashout"), cashOut);
router.get("/:id/x-read",    can("view"), getXRead);

export default router;
