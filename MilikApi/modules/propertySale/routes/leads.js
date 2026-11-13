import express from "express";
import { verifyUser, requireCompanyModule, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import { listLeads, getPipeline, getLead, createLead, updateLead, deleteLead, convertLead, convertLeadToOffer, sendLeadSms, sendLeadEmail } from "../controllers/leadsController.js";
import { bulkImportLeads } from "../controllers/bulkImportController.js";
import { attachAgentScope } from "../middleware/agentScope.js";

const router = express.Router();

router.use(verifyUser, requireCompanyModule("propertySale"), attachAgentScope);

router.get("/pipeline", requireCompanyPermission("sale-crm-leads", "view",   "propertySale"), getPipeline);
router.get("/",         requireCompanyPermission("sale-crm-leads", "view",   "propertySale"), listLeads);
router.get("/:id",      requireCompanyPermission("sale-crm-leads", "view",   "propertySale"), getLead);
router.post("/",        requireCompanyPermission("sale-crm-leads", "create", "propertySale"), createLead);
router.post("/bulk",    requireCompanyPermission("sale-crm-leads", "create", "propertySale"), bulkImportLeads);
router.put("/:id",      requireCompanyPermission("sale-crm-leads", "update", "propertySale"), updateLead);
router.delete("/:id",   requireCompanyPermission("sale-crm-leads", "update", "propertySale"), deleteLead);
router.patch("/:id/convert",          requireCompanyPermission("sale-crm-leads", "update", "propertySale"), convertLead);
router.post("/:id/convert-to-offer",  requireCompanyPermission("sale-crm-leads", "update", "propertySale"), convertLeadToOffer);
router.post("/:id/sms",               requireCompanyPermission("sale-crm-leads", "update", "propertySale"), sendLeadSms);
router.post("/:id/email",             requireCompanyPermission("sale-crm-leads", "update", "propertySale"), sendLeadEmail);

export default router;
