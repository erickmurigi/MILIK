import express from "express";
import { verifyUser, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import { validateParamId } from "../middleware/validateObjectId.js";
import {
  previewBillingRun,
  executeBillingRun,
  listBillingRuns,
  getBillingRun,
  getBillingSettings,
  updateBillingSettings,
} from "../controllers/billingController.js";
import { sendBillingRunInvoices } from "../controllers/invoicesController.js";

const router = express.Router();
router.use(verifyUser);

const can = (action) => requireCompanyPermission("clientBilling", action, "clients");

router.get("/preview",    can("view"), previewBillingRun);
router.post("/run",       can("process"), executeBillingRun);
router.get("/runs",       can("view"), listBillingRuns);
router.get("/runs/:id",   validateParamId(), can("view"), getBillingRun);
// Emailing invoices needs the invoice "send" right, same as the Send button on one invoice.
router.post("/runs/:id/send", validateParamId(), requireCompanyPermission("clientInvoices", "send", "clients"), sendBillingRunInvoices);
router.get("/settings",   can("view"), getBillingSettings);
router.put("/settings",   requireCompanyPermission("companySettings", "update"), updateBillingSettings);

export default router;
