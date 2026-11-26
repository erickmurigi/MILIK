import express from "express";
import { verifyUser, requireCompanyModule, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import ChartOfAccount from "../../../models/ChartOfAccount.js";
import { resolveActiveBusinessId } from "../services/inventoryScope.js";
import {
  listSupplierPayments, createSupplierPayment, voidSupplierPayment,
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
router.get("/cashbook-accounts", can("view"), async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const accounts = await ChartOfAccount.find({
      business,
      type:      "asset",
      subGroup:  { $regex: /^(cashbooks|bank accounts)$/i },
      isPosting: true,
      isHeader:  false,
      $or: [{ isActive: true }, { isActive: { $exists: false } }],
    })
      .select("_id code name type isPosting isHeader")
      .sort({ code: 1 })
      .lean();
    res.json(accounts);
  } catch (err) {
    next(err);
  }
});

router.get("/",           can("view"), listSupplierPayments);
router.post("/",          can("manage"), createSupplierPayment);
router.post("/:id/void",  can("manage"), voidSupplierPayment);

export default router;
