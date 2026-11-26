import express from "express";
import { verifyUser, requireCompanyModule, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import { listMovements, cashIn, cashOut, getXRead } from "../controllers/tillMovementsController.js";

const router = express.Router();
router.use(verifyUser, requireCompanyModule("inventory"));
// Cash movements happen mid-shift, inside an already-open POS session — pos-sessions is the
// closest declared resource (view/open/close only); "open" is used as the "can operate this
// session" right since cash-in/cash-out aren't separately declared actions.
const can = (action) => requireCompanyPermission("pos-sessions", action, "inventory");

router.get("/",                      can("view"), listMovements);
router.post("/sessions/:id/cash-in", can("open"), cashIn);
router.post("/sessions/:id/cash-out",can("open"), cashOut);
router.get("/sessions/:id/x-read",   can("view"), getXRead);

export default router;
