import express from "express";
import { verifyUser, requireCompanyModule, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import {
  cancelDeal, closeDeal, retryPmsHandoff, createDeal, createDealFromOffer, deleteDeal, getDeal,
  listDeals, updateDeal, updateLegalStatus, sendDealSms, sendDealEmail,
  uploadDealDocument, deleteDealDocument,
} from "../controllers/dealsController.js";
import { confirmDealDeposit, voidDealDepositConfirmation } from "../controllers/depositOnlyController.js";
import { dealDocumentUpload } from "../middleware/dealDocumentUpload.js";
import { attachAgentScope, blockScopedAgent } from "../middleware/agentScope.js";
import { importTakeOnSales } from "../controllers/takeOnController.js";
import { attachAdvocateScope } from "../middleware/advocateScope.js";

const router = express.Router();

router.use(verifyUser, requireCompanyModule("propertySale"), attachAgentScope, attachAdvocateScope);
router.get("/", requireCompanyPermission("sale-deals", "view", "propertySale"), listDeals);
router.get("/:id", requireCompanyPermission("sale-deals", "view", "propertySale"), getDeal);
router.post("/", requireCompanyPermission("sale-deals", "create", "propertySale"), createDeal);
// Take-on of sales made before the company used Milik (a manager's job: buyers, units and balances at once)
router.post("/take-on", requireCompanyPermission("sale-deals", "create", "propertySale"),
  blockScopedAgent("Sales agents can't bring in existing sales — ask a sales manager"), importTakeOnSales);
router.post("/from-offer/:offerId", requireCompanyPermission("sale-deals", "create", "propertySale"), createDealFromOffer);
router.put("/:id", requireCompanyPermission("sale-deals", "update", "propertySale"), updateDeal);
// Confirming "Signed/Executed — Lawyer Confirmed" needs the more sensitive "process" permission (same
// tier as closing/cancelling a deal) — every other legal-status transition only needs ordinary
// "update". The action resolves per-request from the body, same pattern requireCompanyPermission
// already supports for expense requisitions' single submit/approve/reject/cancel route.
router.patch(
  "/:id/legal-status",
  requireCompanyPermission("sale-deals", (req) => (req.body?.status === "signed_confirmed" ? "process" : "update"), "propertySale"),
  updateLegalStatus
);
router.patch("/:id/close", requireCompanyPermission("sale-deals", "process", "propertySale"), closeDeal);
router.post("/:id/pms-handoff", requireCompanyPermission("sale-deals", "process", "propertySale"), retryPmsHandoff);
router.patch("/:id/cancel", requireCompanyPermission("sale-deals", "process", "propertySale"), cancelDeal);
router.delete("/:id", requireCompanyPermission("sale-deals", "delete", "propertySale"), deleteDeal);
// Deposit-only deals: the buyer pays the programme; the company confirms the deposit (no cash posting)
router.post("/:id/deposit-confirmations", requireCompanyPermission("sale-deals", "update", "propertySale"), confirmDealDeposit);
router.post("/:id/deposit-confirmations/:confirmationId/void", requireCompanyPermission("sale-deals", "process", "propertySale"), voidDealDepositConfirmation);
router.post("/:id/sms",   requireCompanyPermission("sale-deals", "view", "propertySale"), sendDealSms);
router.post("/:id/email", requireCompanyPermission("sale-deals", "view", "propertySale"), sendDealEmail);
router.post("/:id/documents", requireCompanyPermission("sale-deals", "update", "propertySale"), dealDocumentUpload, uploadDealDocument);
router.delete("/:id/documents/:docId", requireCompanyPermission("sale-deals", "update", "propertySale"), deleteDealDocument);

export default router;
