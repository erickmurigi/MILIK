import express from "express";
import { verifyUser, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import { validateParamId } from "../middleware/validateObjectId.js";
import {
  listReceipts,
  getReceipt,
  emailReceipt,
  getAllocationSuggestions,
  createReceipt,
  applyCredit,
  reverseAllocation,
  reverseReceipt,
  updateChequeStatus,
  refundCredit,
  listRefunds,
  reverseRefund,
  listWhtCertificates,
  updateWhtCertificate,
  listUnmatchedMpesa,
  matchMpesaCollection,
} from "../controllers/receiptsController.js";

const router = express.Router();

router.use(verifyUser);
const can = (action) => requireCompanyPermission("clientReceipts", action, "clients");

// Static paths first — "/:id" would otherwise swallow them.
router.get("/allocation-suggestions",                 can("view"), getAllocationSuggestions);
router.post("/apply-credit",                          can("create"), applyCredit);
router.get("/refunds",                                can("view"), listRefunds);
router.post("/refunds/:refundId/reverse",             validateParamId("refundId"), can("reverse"), reverseRefund);
router.get("/wht-certificates",                       can("view"), listWhtCertificates);
router.patch("/wht-certificates/:certId",             validateParamId("certId"), can("manage"), updateWhtCertificate);
router.get("/mpesa/unmatched",                        can("view"), listUnmatchedMpesa);
router.post("/mpesa/:collectionId/match",             validateParamId("collectionId"), can("import"), matchMpesaCollection);

router.get("/",                                       can("view"), listReceipts);
router.post("/",                                      can("create"), createReceipt);
router.get("/:id",                                    validateParamId(), can("view"), getReceipt);
router.post("/:id/apply",                             validateParamId(), can("create"), applyCredit);
router.post("/:id/allocations/:allocationId/reverse", validateParamId(), validateParamId("allocationId"), can("reverse"), reverseAllocation);
router.post("/:id/refund",                            validateParamId(), can("reverse"), refundCredit);
router.post("/:id/cheque-status",                     validateParamId(), can("manage"), updateChequeStatus);
router.post("/:id/send-email",                        validateParamId(), can("view"), emailReceipt);
router.post("/:id/reverse",                           validateParamId(), can("reverse"), reverseReceipt);

export default router;
