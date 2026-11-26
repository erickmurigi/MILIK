import express from "express";
import { verifyUser, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import { validateParamId } from "../middleware/validateObjectId.js";
import {
  portalSummary,
  portalInvoices,
  portalStatement,
  portalReceipts,
  portalContracts,
} from "../controllers/portalController.js";

// Staff-authenticated for now. A client-portal router would swap verifyUser
// for a portal-token middleware that sets req.clientPortal = { business,
// client } and mount the same handlers without the :clientId segment.
const router = express.Router();

router.use(verifyUser);

router.get("/:clientId/summary",    validateParamId("clientId"), requireCompanyPermission("clientRecords", "view", "clients"), portalSummary);
router.get("/:clientId/invoices",   validateParamId("clientId"), requireCompanyPermission("clientInvoices", "view", "clients"), portalInvoices);
router.get("/:clientId/statement",  validateParamId("clientId"), requireCompanyPermission("clientInvoices", "view", "clients"), portalStatement);
router.get("/:clientId/receipts",   validateParamId("clientId"), requireCompanyPermission("clientReceipts", "view", "clients"), portalReceipts);
router.get("/:clientId/contracts",  validateParamId("clientId"), requireCompanyPermission("clientContracts", "view", "clients"), portalContracts);

export default router;
