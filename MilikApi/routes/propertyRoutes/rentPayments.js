// routes/rentPayment.js
import express from "express"
import {
  batchCreatePayments,
  createPayment,
  getPayment,
  getPayments,
  getPaymentAllocationOptions,
  updatePayment,
  updatePaymentAllocations,
  deletePayment,
  confirmPayment,
  unconfirmPayment,
  reversePayment,
  cancelReversal,
  getPaymentSummary
} from "../../controllers/propertyController/rentPayment.js"
import { verifyUser, requireCompanyPermission } from "../../controllers/verifyToken.js"
import { resolveBusinessId } from "../../utils/requestContext.js"
import { generateReceiptPdf } from "../../services/receiptPdfService.js"
import RentPayment from "../../models/RentPayment.js"
import { scopeRecordParam, scopeWrites } from "../../utils/propertyScope.js"

const router = express.Router()

// Property-level access: a receipt on a unit outside the caller's properties is a 404 (PDF included);
// writes may only reference in-scope units/tenants/invoices.
router.param("id", scopeRecordParam(RentPayment, "Receipt"))
router.use(scopeWrites)
const can = (action) => requireCompanyPermission("receipts", action, "propertyManagement")

// Batch create receipts (must be before /:id routes)
router.post("/batch", verifyUser, can("create"), batchCreatePayments)

// Create payment
router.post("/", verifyUser, can("create"), createPayment)

// Get all payments
router.get("/", verifyUser, can("view"), getPayments)

// Get payment summary
router.get("/get/summary", verifyUser, can("view"), getPaymentSummary)

// Download/preview receipt PDF
router.get("/:id/pdf", verifyUser, can("view"), async (req, res, next) => {
  try {
    const businessId = resolveBusinessId(req);
    const pdfBuffer = await generateReceiptPdf(req.params.id, businessId);
    const disposition = req.query?.preview === "true" ? "inline" : "attachment";
    res.setHeader("Content-Type", "application/pdf");
    // the browser keeps a copy and re-checks; unchanged bytes come back as a 304 (Express strong ETag)
    res.setHeader("Cache-Control", "private, no-cache");
    res.setHeader("Content-Disposition", `${disposition}; filename="Receipt-${req.params.id}.pdf"`);
    res.setHeader("Content-Length", pdfBuffer.length);
    res.send(pdfBuffer);
  } catch (err) {
    next(err);
  }
})

// Get single payment
router.get("/:id", verifyUser, can("view"), getPayment)

// Receipt allocation workspace
router.get("/:id/allocation-options", verifyUser, can("view"), getPaymentAllocationOptions)

// Update receipt allocations without rewriting posted ledger entries — admin-grade, money-moving
// action, gated on its own right rather than just whoever can record/view a receipt.
router.put("/:id/allocations", verifyUser, can("reallocate"), updatePaymentAllocations)

// Update payment — no separate grantable right for this (see accessMatrix.js); treated as part of
// the same "record receipts" capability as create.
router.put("/:id", verifyUser, can("create"), updatePayment)

// Delete payment — was missing a permission check entirely (only verifyUser), so any user with
// access to the company could delete any receipt, including reversed ones, regardless of their
// "Delete receipt records" grant. Gated the same way landlordReceipts.js already gates its delete route.
router.delete("/:id", verifyUser, can("delete"), deletePayment)

// Confirm payment — same "record receipts" capability as create.
router.put("/confirm/:id", verifyUser, can("create"), confirmPayment)

// Unconfirm payment - allows unconfirming to enable deletion
router.put("/unconfirm/:id", verifyUser, can("create"), unconfirmPayment)

// Cancel a reversal and restore original receipt (must be before /reverse/:id to avoid param collision) —
// same right as reversing: restoring an original receipt is the inverse of reversing one.
router.put("/reverse/cancel/:id", verifyUser, can("reverse"), cancelReversal)

// Reverse payment/receipt (audit-safe alternative to delete) — was also missing a permission check.
router.put("/reverse/:id", verifyUser, can("reverse"), reversePayment)

export default router