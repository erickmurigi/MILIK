import express from "express";
import { listLandlordPayments, payLandlord, recordRecoveryFromLandlord,
  reverseRecoveryFromLandlord, postCommission } from "../../controllers/propertyController/landlordPaymentController.js";
import { requireCompanyPermission, verifyUser } from "../../controllers/verifyToken.js";
import ProcessedStatement from "../../models/ProcessedStatement.js";
import { scopeWrites, enforceBodyIdsScope } from "../../utils/propertyScope.js";

const router = express.Router();

// Property-level access: paying/recovering/commission against a statement of a property outside the
// caller's scope is a 404.
router.use(scopeWrites);
router.use(enforceBodyIdsScope(ProcessedStatement, ["statementId"], "Statement"));

const canProcessCommission = requireCompanyPermission("commissions", "process", "propertyManagement");
const canViewPayments = requireCompanyPermission("landlordPayments", "view", "accounts");
const canProcessPayments = requireCompanyPermission("landlordPayments", "process", "accounts");

router.get("/", verifyUser, canViewPayments, listLandlordPayments);
router.post("/pay", verifyUser, canProcessPayments, payLandlord);
router.post("/record-recovery", verifyUser, canProcessPayments, recordRecoveryFromLandlord);
router.post("/reverse-recovery", verifyUser, canProcessPayments, reverseRecoveryFromLandlord);
router.post("/post-commission", verifyUser, canProcessCommission, postCommission);

export default router;
