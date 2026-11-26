import express from "express";
import { verifyUser, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import { validateParamId } from "../middleware/validateObjectId.js";
import {
  getSettings,
  updateSettings,
  testConnection,
  submitInvoiceToEtims,
  submitCreditNoteToEtims,
  listSubmissions,
} from "../controllers/etimsController.js";

const router = express.Router();

router.use(verifyUser);
const can = (action) => requireCompanyPermission("clientEtims", action, "clients");

router.get("/settings",                  can("view"), getSettings);
router.put("/settings",                  can("manage"), updateSettings);
router.post("/test-connection",          can("manage"), testConnection);
router.get("/submissions",               can("view"), listSubmissions);
router.post("/invoices/:id/submit",      validateParamId(), can("process"), submitInvoiceToEtims);
router.post("/credit-notes/:id/submit",  validateParamId(), can("process"), submitCreditNoteToEtims);

export default router;
