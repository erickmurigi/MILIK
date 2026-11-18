import express from "express";
import { verifyUser, requireCompanyModule, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import { attachAgentScope } from "../middleware/agentScope.js";
import { createInvoice, getInvoice, listInvoices } from "../controllers/invoicesController.js";

const router = express.Router();

router.use(verifyUser, requireCompanyModule("propertySale"), attachAgentScope);

router.get("/", requireCompanyPermission("sale-invoices", "view", "propertySale"), listInvoices);
router.get("/:id", requireCompanyPermission("sale-invoices", "view", "propertySale"), getInvoice);
router.post("/", requireCompanyPermission("sale-invoices", "create", "propertySale"), createInvoice);

export default router;
