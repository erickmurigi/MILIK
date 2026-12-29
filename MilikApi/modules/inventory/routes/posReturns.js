import express from "express";
import { verifyUser, requireCompanyModule, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import { createReturn, listReturns, getReturn } from "../controllers/posReturnsController.js";
import { requirePosRight } from "../services/posPins.js";

const router = express.Router();
router.use(verifyUser, requireCompanyModule("inventory"));
const canView = requireCompanyPermission("pos-sales", "view", "inventory");
// the PIN cashier's rights when one is signed in; without the refund right, a manager PIN approval
const canRefund = requirePosRight("pos-terminal", "refund", "refund");

router.get("/",     canView, listReturns);
router.get("/:id",  canView, getReturn);
router.post("/",    canRefund, createReturn);

export default router;
