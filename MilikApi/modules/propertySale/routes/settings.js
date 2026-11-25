import express from "express";
import { verifyUser, requireCompanyModule } from "../../../controllers/verifyToken.js";
import { attachAgentScope, blockScopedAgent } from "../middleware/agentScope.js";
import {
  getSettings,
  addPipelineStage, updatePipelineStage, archivePipelineStage,
  addLeadSource,    updateLeadSource,    archiveLeadSource,
  addCustomerType,  updateCustomerType,  archiveCustomerType,
  addPropertyType,  updatePropertyType,  archivePropertyType,
  addChargeType,    updateChargeType,    archiveChargeType,
  updateCommissionDefaults,
  updateOwnerCommissionDefaults,
  updateCommissionReleaseSchedule,
  updateCommissionReceiptDefaults,
  updateOfferLetterTemplate,
  updateSaleAgreementTemplate,
  updateSalesTargets,
  updateAutoOverdueReminders,
  updateAgentVisibility,
  updatePaymentConfirmation,
  updateUseProjects,
  updateUseOwners,
  updateUseAdvocates,
  updatePmsHandoff,
  updateAdvocateDefaults,
  loadDefaults,
  addCommTemplate, updateCommTemplate, deleteCommTemplate,
  listAccountingDefaultTemplates, updatePSAccountingDefaults,
} from "../controllers/settingsController.js";

const router = express.Router();
// Setup is company-wide configuration (pipeline stages, commission defaults, templates, agent
// visibility itself, etc.) — a sales agent kept to their own records has no business reading or
// writing any of it, so every route here is fully blocked for them, not just filtered.
router.use(verifyUser, requireCompanyModule("propertySale"), attachAgentScope, blockScopedAgent("Sales agents can't access Setup — ask a sales manager"));

router.get("/", getSettings);

router.post("/pipeline-stages",           addPipelineStage);
router.put("/pipeline-stages/:itemId",    updatePipelineStage);
router.delete("/pipeline-stages/:itemId", archivePipelineStage);

router.post("/lead-sources",              addLeadSource);
router.put("/lead-sources/:itemId",       updateLeadSource);
router.delete("/lead-sources/:itemId",    archiveLeadSource);

router.post("/customer-types",            addCustomerType);
router.put("/customer-types/:itemId",     updateCustomerType);
router.delete("/customer-types/:itemId",  archiveCustomerType);

router.post("/property-types",            addPropertyType);
router.put("/property-types/:itemId",     updatePropertyType);
router.delete("/property-types/:itemId",  archivePropertyType);

router.post("/charge-types",              addChargeType);
router.put("/charge-types/:itemId",       updateChargeType);
router.delete("/charge-types/:itemId",    archiveChargeType);

router.put("/commission-defaults",        updateCommissionDefaults);
router.put("/owner-commission-defaults",  updateOwnerCommissionDefaults);
router.put("/commission-release-schedule", updateCommissionReleaseSchedule);
router.put("/commission-receipt-defaults", updateCommissionReceiptDefaults);
router.put("/offer-letter-template",      updateOfferLetterTemplate);
router.put("/sale-agreement-template",    updateSaleAgreementTemplate);
router.put("/sales-targets",              updateSalesTargets);
router.put("/auto-overdue-reminders",     updateAutoOverdueReminders);
router.put("/agent-visibility",           updateAgentVisibility);
router.put("/payment-confirmation",       updatePaymentConfirmation);
router.put("/use-projects",               updateUseProjects);
router.put("/use-owners",                 updateUseOwners);
router.put("/use-advocates",              updateUseAdvocates);
router.put("/pms-handoff",                updatePmsHandoff);
router.put("/advocate-defaults",          updateAdvocateDefaults);

router.get("/accounting-defaults/templates", listAccountingDefaultTemplates);
router.put("/accounting-defaults",           updatePSAccountingDefaults);

router.post("/load-defaults/:collection", loadDefaults);

router.post("/comm-templates",           addCommTemplate);
router.put("/comm-templates/:itemId",    updateCommTemplate);
router.delete("/comm-templates/:itemId", deleteCommTemplate);

export default router;
