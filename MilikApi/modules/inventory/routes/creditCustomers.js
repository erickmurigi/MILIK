import express from "express";
import { verifyUser, requireCompanyModule, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import {
  listCreditCustomers, getCreditCustomer, getCreditStatement, listCreditPayments, createCreditPayment, voidCreditPayment,
} from "../controllers/creditCustomersController.js";
import { listCashbookAccounts } from "../controllers/supplierPaymentsController.js";

const router = express.Router();
router.use(verifyUser, requireCompanyModule("inventory"));
const can = (action) => requireCompanyPermission("pos-credit", action, "inventory");

router.get("/",                    can("view"), listCreditCustomers);
router.get("/customer",            can("view"), getCreditCustomer);
router.get("/statement",           can("view"), getCreditStatement);
router.get("/payments",            can("view"), listCreditPayments);
router.get("/cashbook-accounts",   can("receive"), listCashbookAccounts);
router.post("/payments",           can("receive"), createCreditPayment);
router.post("/payments/:id/void",  can("void"), voidCreditPayment);

export default router;
