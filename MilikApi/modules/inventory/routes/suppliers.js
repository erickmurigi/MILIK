import express from "express";
import { verifyUser, requireCompanyModule, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import InvSupplier from "../models/InvSupplier.js";
import { resolveActiveBusinessId } from "../services/inventoryScope.js";
import { resolveSupplierApAccount } from "../services/inventoryAccountingService.js";
import {
  listSuppliers, getSupplier, createSupplier, updateSupplier, deleteSupplier, getSupplierStatement,
} from "../controllers/suppliersController.js";

const router = express.Router();
router.use(verifyUser, requireCompanyModule("inventory"));
const can = (action) => requireCompanyPermission("inv-suppliers", action, "inventory");
// Only view/manage are real, separately-grantable rights — create/update/delete are all part of
// the single "Create & manage suppliers" checkbox.

// Backfill AP sub-accounts for existing suppliers that have none yet
router.post("/backfill-ap-accounts", can("manage"), async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const suppliers = await InvSupplier.find({ business, apAccountId: { $in: [null, undefined] } }).lean();
    let created = 0;
    for (const s of suppliers) {
      await resolveSupplierApAccount(String(business), String(s._id)).catch(() => {});
      created++;
    }
    res.json({ success: true, message: `AP accounts ensured for ${created} supplier(s)` });
  } catch (err) {
    next(err);
  }
});

router.get("/",       can("view"), listSuppliers);
router.get("/:id/statement", can("view"), getSupplierStatement);
router.get("/:id",    can("view"), getSupplier);
router.post("/",      can("manage"), createSupplier);
router.put("/:id",    can("manage"), updateSupplier);
router.delete("/:id", can("manage"), deleteSupplier);

export default router;
