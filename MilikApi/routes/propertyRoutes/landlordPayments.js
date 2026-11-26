import express from "express";
import { listLandlordPayments, payLandlord, recordRecoveryFromLandlord, postCommission } from "../../controllers/propertyController/landlordPaymentController.js";
import { requireCompanyPermission, verifyUser } from "../../controllers/verifyToken.js";

const router = express.Router();

const canProcessCommission = requireCompanyPermission("commissions", "process", "propertyManagement");
const canViewPayments = requireCompanyPermission("landlordPayments", "view", "accounts");
const canProcessPayments = requireCompanyPermission("landlordPayments", "process", "accounts");

router.get("/", verifyUser, canViewPayments, listLandlordPayments);
router.post("/pay", verifyUser, canProcessPayments, payLandlord);
router.post("/record-recovery", verifyUser, canProcessPayments, recordRecoveryFromLandlord);
router.post("/post-commission", verifyUser, canProcessCommission, postCommission);

export default router;
