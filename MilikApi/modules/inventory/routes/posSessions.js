import express from "express";
import { verifyUser, requireCompanyModule, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import {
  listSessions, getSession, getActiveSession, openSession, closeSession,
} from "../controllers/posSessionController.js";
import { cashIn, cashOut, getXRead } from "../controllers/tillMovementsController.js";

const router = express.Router();
router.use(verifyUser, requireCompanyModule("inventory"));
const can = (action) => requireCompanyPermission("pos-sessions", action, "inventory");
// Cash-in/cash-out/x-read happen mid-session; "open" is the closest declared action for
// "can operate this open session" (see also tillMovements.js, which duplicates these two routes).

router.get("/",              can("view"), listSessions);
router.get("/active",        can("view"), getActiveSession);
router.get("/:id",           can("view"), getSession);
router.post("/",             can("open"), openSession);
router.post("/:id/close",    can("close"), closeSession);
router.post("/:id/cash-in",  can("open"), cashIn);
router.post("/:id/cash-out", can("open"), cashOut);
router.get("/:id/x-read",    can("view"), getXRead);

export default router;
