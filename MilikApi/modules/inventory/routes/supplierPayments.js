import express from "express";
import { verifyUser, requireCompanyModule, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import {
  listSupplierPayments, createSupplierPayment, voidSupplierPayment, listCashbookAccounts,
} from "../controllers/supplierPaymentsController.js";

const router = express.Router();
router.use(verifyUser, requireCompanyModule("inventory"));
// NOTE: there is no dedicated resource for supplier *payments* in accessMatrix.js — only
// inv-suppliers (view/manage), labeled "Create & manage suppliers" (supplier records, not cash
// disbursements). Using it here is an imperfect stand-in: it means anyone who can edit a supplier
// record can also pay/void supplier payments. This module would benefit from its own
// inv-supplier-payments resource+checkbox in a future pass — flagging rather than guessing further.
const can = (action) => requireCompanyPermission("inv-suppliers", action, "inventory");

// Posting asset accounts available as cashbook/bank accounts for supplier payments
router.get("/cashbook-accounts", can("view"), listCashbookAccounts);

router.get("/",           can("view"), listSupplierPayments);
router.post("/",          can("manage"), createSupplierPayment);
router.post("/:id/void",  can("manage"), voidSupplierPayment);

export default router;
