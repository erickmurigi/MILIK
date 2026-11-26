import express from "express";
import { verifyUser, requireCompanyModule, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import {
  listSales, getSale, createSale, voidSale, salesSummary,
} from "../controllers/posSalesController.js";

const router = express.Router();
router.use(verifyUser, requireCompanyModule("inventory"));
const canView = requireCompanyPermission("pos-sales", "view", "inventory");
// Sale recording/voiding is actually the pos-terminal resource ("Record sales at POS" /
// "Void POS sales") even though it's served from this sales-history route file.
const canSell = requireCompanyPermission("pos-terminal", "sell", "inventory");
const canVoid = requireCompanyPermission("pos-terminal", "void", "inventory");

router.get("/",           canView, listSales);
router.get("/summary",    canView, salesSummary);
router.get("/:id",        canView, getSale);
router.post("/",          canSell, createSale);
router.post("/:id/void",  canVoid, voidSale);

export default router;
