import express from "express";
import {
  createPaymentVoucher,
  getPaymentVoucher,
  getPaymentVouchers,
  updatePaymentVoucher,
  updatePaymentVoucherStatus,
  deletePaymentVoucher,
  chargeVoucherToLandlord,
  getPayeeBankPreview,
} from "../../controllers/propertyController/paymentVoucher.js";
import { downloadPaymentVoucherPdf } from "../../controllers/propertyController/paymentVoucherPdf.js";
import { requireCompanyPermission, verifyUser } from "../../controllers/verifyToken.js";

const router = express.Router();

// The same permissions the Payment Vouchers page checks in the browser, enforced here too so the API (and the mobile app)
// can't do what the person isn't allowed to do on screen. accessMatrix.js only declares 4 actions for
// this resource (view/process/approve/reverse) — there is no separate create/update/delete grant, so
// "process" ("Create / post payment vouchers") is the one checkbox covering create, edit and delete.
const can = (action) => requireCompanyPermission("paymentVouchers", action, "accounts");
const canView = can("view");
const canManage = can("process");
const canProcess = canManage;
const canApprove = can("approve");
const canReverse = can("reverse");

// reversing needs "reverse", approving needs its own "approve" grant, everything else
// (draft edits, posting, paying) falls under the general "process" grant
const canChangeStatus = (req, res, next) => {
  const status = req.body?.status;
  const check = status === "reversed" ? canReverse : status === "approved" ? canApprove : canProcess;
  return check(req, res, next);
};

// Saving straight as approved or paid is an approval, so it also needs the "approve" grant.
const canCreate = (req, res, next) => canManage(req, res, (err) => {
  if (err) return next(err);
  return ["approved", "paid"].includes(req.body?.status) ? canApprove(req, res, next) : next();
});

router.post("/", verifyUser, canCreate, createPaymentVoucher);
router.get("/", verifyUser, canView, getPaymentVouchers);
// Payee bank for a chosen provider or property (landlord). Read-only; same rules as saving a voucher.
router.get("/payee-bank", verifyUser, canView, getPayeeBankPreview);
router.get("/:id/pdf", verifyUser, canView, downloadPaymentVoucherPdf);
router.get("/:id", verifyUser, canView, getPaymentVoucher);
router.put("/:id", verifyUser, canManage, updatePaymentVoucher);
router.put("/:id/status", verifyUser, canChangeStatus, updatePaymentVoucherStatus);
router.post("/:id/charge-landlord", verifyUser, canApprove, chargeVoucherToLandlord);
router.delete("/:id", verifyUser, canManage, deletePaymentVoucher);

export default router;
