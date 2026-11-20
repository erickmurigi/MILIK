import express from "express";
import { verifyUser, requireCompanyModule, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import { attachAgentScope } from "../middleware/agentScope.js";
import { attachAdvocateScope } from "../middleware/advocateScope.js";
import { confirmPayment, createPayment, deletePayment, deletePaymentEvidence, getPayment, listPayments, updatePayment, uploadPaymentEvidence, voidPayment } from "../controllers/paymentsController.js";
import { dealDocumentUpload } from "../middleware/dealDocumentUpload.js";

const router = express.Router();

router.use(verifyUser, requireCompanyModule("propertySale"), attachAgentScope, attachAdvocateScope);

// Advocate-linked users record payments under a narrower permission ("sale-advocate-payments") than the
// regular sale-payments permission — they never get edit/void/delete, only view + create on their own
// scoped deals (enforced by attachAdvocateScope + dealScope in the controller, not by this permission check).
const viewPermission   = (req, res, next) => requireCompanyPermission(req.saleAdvocateId ? "sale-advocate-payments" : "sale-payments", "view", "propertySale")(req, res, next);
const createPermission = (req, res, next) => requireCompanyPermission(req.saleAdvocateId ? "sale-advocate-payments" : "sale-payments", "create", "propertySale")(req, res, next);

router.get("/", viewPermission, listPayments);
router.get("/:id", viewPermission, getPayment);
router.post("/", createPermission, createPayment);
router.put("/:id", requireCompanyPermission("sale-payments", "update", "propertySale"), updatePayment);
router.patch("/:id/void", requireCompanyPermission("sale-payments", "update", "propertySale"), voidPayment);
// Separate from "create" (and from "update") — a sales executive who can record a payment must not
// also be the one who confirms it's posted to the books (test 6.7's "approving/paying separate
// permissions" pattern, applied here to recording vs confirming).
router.patch("/:id/confirm", requireCompanyPermission("sale-payments", "process", "propertySale"), confirmPayment);
router.delete("/:id", requireCompanyPermission("sale-payments", "update", "propertySale"), deletePayment);
router.post("/:id/evidence", requireCompanyPermission("sale-payments", "update", "propertySale"), dealDocumentUpload, uploadPaymentEvidence);
router.delete("/:id/evidence/:docId", requireCompanyPermission("sale-payments", "update", "propertySale"), deletePaymentEvidence);

export default router;
