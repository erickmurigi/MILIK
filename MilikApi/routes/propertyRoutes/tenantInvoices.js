import express from "express";
import { requireCompanyPermission, verifyUser } from "../../controllers/verifyToken.js";
import { resolveBusinessId } from "../../utils/requestContext.js";
import {
  createTenantInvoice,
  createTenantInvoicesBatch,
  deleteTenantInvoice,
  deleteTenantInvoicesBatch,
  createTenantInvoiceNote,
  reverseTenantInvoiceNote,
  getTenantInvoiceNotes,
  getCreditableTenantInvoices,
  getTenantInvoiceNoteChargeTypes,
  getTenantInvoicesList,
  getTenantInvoiceById,
  getTakeOnBalances,
  updateTakeOnBalance,
  bulkImportInvoiceNotes,
  bulkImportTakeOnBalances,
  getTenantOpeningInvoices,
  postTenantOpeningInvoices,
} from "../../controllers/propertyController/tenantInvoices.js";
import TenantInvoice from "../../models/TenantInvoice.js";
import { generateInvoicePdf } from "../../services/invoicePdfService.js";
import { generateNotePdf } from "../../services/notePdfService.js";
import TenantInvoiceNote from "../../models/TenantInvoiceNote.js";
import {
  scopeRecordParam,
  scopeWrites,
  enforceBodyIdsScope,
  requireUnrestrictedPropertyScope as unrestricted,
} from "../../utils/propertyScope.js";

const router = express.Router();

// Property-level access: an invoice or note on a property outside the caller's scope is a 404 (PDFs
// included); writes may only reference in-scope properties/units/tenants.
router.param("id", scopeRecordParam(
  (req) => (String(req.path || "").startsWith("/notes/") ? TenantInvoiceNote : TenantInvoice),
  "Invoice",
));
router.use(scopeWrites);

const can = (action) => requireCompanyPermission("tenantInvoices", action, "propertyManagement");
const canViewTakeOnBalances = requireCompanyPermission("takeOnBalances", "view", "propertyManagement");
const canUpdateTakeOnBalance = requireCompanyPermission("takeOnBalances", "update", "propertyManagement");
const canCreateTakeOnBalance = requireCompanyPermission("takeOnBalances", "create", "propertyManagement");

// Static / collection routes — must come before any /:id patterns
router.get("/", verifyUser, can("view"), getTenantInvoicesList);
router.get("/note-charge-types", verifyUser, can("view"), getTenantInvoiceNoteChargeTypes);
router.get("/notes", verifyUser, can("view"), getTenantInvoiceNotes);
router.get("/creditable", verifyUser, can("view"), getCreditableTenantInvoices);
router.get("/take-on-balances", verifyUser, canViewTakeOnBalances, getTakeOnBalances);

router.post("/", verifyUser, can("create"), createTenantInvoice);
router.post("/batch", verifyUser, can("create"), createTenantInvoicesBatch);
// a new tenant's opening invoices (first rent, utilities, deposits), built on the server from the saved tenant
router.get("/opening/:tenantId", verifyUser, can("view"), getTenantOpeningInvoices);
router.post("/opening/:tenantId", verifyUser, can("create"), postTenantOpeningInvoices);
router.post("/batch-delete", verifyUser, can("delete"), enforceBodyIdsScope(TenantInvoice, ["ids"], "Invoice"), deleteTenantInvoicesBatch);
router.post("/notes", verifyUser, can("create"), createTenantInvoiceNote);
router.post("/notes/bulk-import", verifyUser, can("create"), unrestricted, bulkImportInvoiceNotes);
router.get("/notes/:id/pdf", verifyUser, can("view"), async (req, res, next) => {
  try {
    const businessId = resolveBusinessId(req);
    const pdfBuffer = await generateNotePdf(req.params.id, businessId);
    const disposition = req.query?.preview === "true" ? "inline" : "attachment";
    res.setHeader("Content-Type", "application/pdf");
    // the browser keeps a copy and re-checks; unchanged bytes come back as a 304 (Express strong ETag)
    res.setHeader("Cache-Control", "private, no-cache");
    res.setHeader("Content-Disposition", `${disposition}; filename="Note-${req.params.id}.pdf"`);
    res.setHeader("Content-Length", pdfBuffer.length);
    res.send(pdfBuffer);
  } catch (err) {
    next(err);
  }
});
router.post("/take-on/bulk-import", verifyUser, canCreateTakeOnBalance, unrestricted, bulkImportTakeOnBalances);
router.post("/notes/:id/reverse", verifyUser, can("reverse"), reverseTenantInvoiceNote);

// Parameterised routes
router.get("/:id", verifyUser, can("view"), getTenantInvoiceById);
router.get("/:id/pdf", verifyUser, can("view"), async (req, res, next) => {
  try {
    const businessId = resolveBusinessId(req);
    const pdfBuffer = await generateInvoicePdf(req.params.id, businessId);
    const disposition = req.query?.preview === "true" ? "inline" : "attachment";
    res.setHeader("Content-Type", "application/pdf");
    // the browser keeps a copy and re-checks; unchanged bytes come back as a 304 (Express strong ETag)
    res.setHeader("Cache-Control", "private, no-cache");
    res.setHeader("Content-Disposition", `${disposition}; filename="Invoice-${req.params.id}.pdf"`);
    res.setHeader("Content-Length", pdfBuffer.length);
    res.send(pdfBuffer);
  } catch (err) {
    next(err);
  }
});
router.put("/:id/take-on-balance", verifyUser, canUpdateTakeOnBalance, updateTakeOnBalance);
router.delete("/:id", verifyUser, can("delete"), deleteTenantInvoice);
router.delete("/notes/:id", verifyUser, can("reverse"), reverseTenantInvoiceNote);

export default router;
