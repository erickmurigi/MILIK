import express from "express";
import { verifyUser, requireCompanyModule, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import {
  listCashDifferences, cashDifferencesByCashier, writeOffShortage, chargeShortage, shortageStaffOptions,
  listShortageCharges, getShortageCharge, updateShortageCharge, repayShortage, voidShortageRepayment, cancelShortageCharge,
} from "../controllers/tillShortagesController.js";
import { listCashbookAccounts } from "../controllers/supplierPaymentsController.js";

const router = express.Router();
router.use(verifyUser, requireCompanyModule("inventory"));
const can = (action) => requireCompanyPermission("pos-shortages", action, "inventory");

router.get("/",                         can("view"), listCashDifferences);
router.get("/by-cashier",               can("view"), cashDifferencesByCashier);
router.get("/staff",                    can("decide"), shortageStaffOptions);
router.get("/cashbook-accounts",        can("collect"), listCashbookAccounts);
router.get("/charges",                  can("view"), listShortageCharges);
router.get("/charges/:id",              can("view"), getShortageCharge);
router.patch("/charges/:id",            can("decide"), updateShortageCharge);
router.post("/charges/:id/repay",       can("collect"), repayShortage);
router.post("/charges/:id/cancel",      can("collect"), cancelShortageCharge);
router.post("/repayments/:id/void",     can("collect"), voidShortageRepayment);
router.post("/:id/write-off",           can("decide"), writeOffShortage);
router.post("/:id/charge",              can("decide"), chargeShortage);

export default router;
