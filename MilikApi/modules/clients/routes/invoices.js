import express from "express";
import { verifyUser, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import { validateParamId } from "../middleware/validateObjectId.js";
import { resolveActiveBusinessId } from "../services/businessScope.js";
import { generateClientInvoicePdf } from "../services/clientInvoicePdfService.js";
import {
  listInvoices,
  getInvoice,
  createInvoice,
  updateInvoice,
  recordPayment,
  listPayments,
  reversePayment,
  sendInvoice,
  cancelInvoice,
  postInvoice,
} from "../controllers/invoicesController.js";
import { createCreditNote, createDebitNote } from "../controllers/creditNotesController.js";

const router = express.Router();

router.use(verifyUser);

const can = (action) => requireCompanyPermission("clientInvoices", action, "clients");

router.get("/",                              can("view"), listInvoices);
router.post("/",                             can("create"), createInvoice);
router.get("/:id",    validateParamId(),     can("view"), getInvoice);
router.get("/:id/pdf", validateParamId(), can("view"), async (req, res, next) => {
  try {
    const businessId = resolveActiveBusinessId(req);
    const pdfBuffer = await generateClientInvoicePdf(req.params.id, businessId);
    const disposition = req.query?.preview === "true" ? "inline" : "attachment";
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `${disposition}; filename="Invoice-${req.params.id}.pdf"`);
    res.setHeader("Content-Length", pdfBuffer.length);
    res.send(pdfBuffer);
  } catch (err) {
    next(err);
  }
});
router.put("/:id",    validateParamId(),     can("update"), updateInvoice);
router.get("/:id/payments",                  validateParamId(), can("view"), listPayments);
router.post("/:id/payments",                 validateParamId(), can("create"), recordPayment);
router.post("/:id/payments/:paymentId/reverse", validateParamId(), validateParamId("paymentId"), can("reverse"), reversePayment);
router.post("/:id/send",       validateParamId(), can("send"), sendInvoice);
router.post("/:id/post",       validateParamId(), can("post"), postInvoice);
router.post("/:id/credit-notes", validateParamId(), requireCompanyPermission("clientCreditNotes", "create", "clients"), createCreditNote);
router.post("/:id/debit-notes",  validateParamId(), requireCompanyPermission("clientCreditNotes", "create", "clients"), createDebitNote);
router.delete("/:id",          validateParamId(), can("delete"), cancelInvoice);

export default router;
