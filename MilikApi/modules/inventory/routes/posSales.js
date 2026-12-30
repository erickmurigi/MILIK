import express from "express";
import { verifyUser, requireCompanyModule, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import {
  listSales, getSale, createSale, voidSale, salesSummary,
} from "../controllers/posSalesController.js";
import { requirePosRight } from "../services/posPins.js";
import { smsReceipt } from "../controllers/posReceiptSmsController.js";
import { getSaleEtims, resendSaleEtims } from "../controllers/posEtimsController.js";
import { serialsInStockAt } from "../controllers/serialsController.js";

const router = express.Router();
router.use(verifyUser, requireCompanyModule("inventory"));
const canView = requireCompanyPermission("pos-sales", "view", "inventory");
// Sale recording/voiding is actually the pos-terminal resource ("Record sales at POS" /
// "Void POS sales") even though it's served from this sales-history route file.
// Judged by the PIN cashier's rights when a cashierToken comes with the request (services/posPins.js);
// a void the cashier can't do goes through with a manager's single-use approvalToken.
const canSell = requirePosRight("pos-terminal", "sell");
const canVoid = requirePosRight("pos-terminal", "void", "void");
// KRA eTIMS details for a receipt: Sales History viewers and the cashier who just sold both print it.
const canViewOrSell = (req, res, next) => canView(req, res, (err) => (err ? canSell(req, res, next) : next()));

router.get("/",           canView, listSales);
router.get("/summary",    canView, salesSummary);
// serial-tracked products: the units on the shelf at the till's branch, for the cashier to pick
router.get("/serials",    canViewOrSell, serialsInStockAt);
router.get("/:id",        canView, getSale);
router.post("/",          canSell, createSale);
router.post("/:id/sms",   canSell, smsReceipt);
router.post("/:id/void",  canVoid, voidSale);
router.get("/:id/etims",  canViewOrSell, getSaleEtims);
router.post("/:id/etims/resend", canView, resendSaleEtims);

export default router;
