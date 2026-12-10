import express from "express";
import {
  createDraft,
  approve,
  getStatement,
  listStatementsForLandlord,
  createStatementRevision,
  markAsSent,
  deleteDraft,
  validateAudit,
  generatePdf,
  generateExcel,
  getStatementSummary,
  adminMarkRevised,
  updateStatementNotes,
  getCloseChecks,
} from "../../controllers/propertyController/statementController.js";
import { verifyToken, verifyCompanyScope, verifyAdmin, requireCompanyPermission } from "../../controllers/verifyToken.js";
import LandlordStatement from "../../models/LandlordStatement.js";
import { scopeRecordParam, scopeWrites } from "../../utils/propertyScope.js";

const router = express.Router();
const can = (action) => requireCompanyPermission("statements", action, "propertyManagement");

// All routes require authentication and company verification
router.use(verifyToken);
router.use(verifyCompanyScope);

// Property-level access: statements of properties outside the caller's scope are a 404 (PDF/Excel
// included), and a draft can only be created for an in-scope property.
router.param("statementId", scopeRecordParam(LandlordStatement, "Statement"));
router.use(scopeWrites);

/**
 * POST /api/statements/draft
 * Create a new draft statement or return existing draft for period
 */
router.post("/draft", can("create"), createDraft);

/**
 * POST /api/statements/:statementId/approve
 * Approve a draft statement (freezes as immutable)
 */
router.post("/:statementId/approve", can("approve"), approve);

/**
 * GET /api/statements/:statementId
 * Get a statement by ID with frozen lines
 * Query params: includeLines (default: true), populateRefs (default: false)
 */
router.get("/:statementId", can("view"), getStatement);

/**
 * GET /api/statements
 * List statements for a landlord with filtering
 * Query params: landlordId (required), propertyId, periodStart, periodEnd, status, page, limit
 */
router.get("/", can("view"), listStatementsForLandlord);

/**
 * GET /api/statements/:statementId/pdf
 * Generate and download PDF from immutable statement snapshot
 */
router.get("/:statementId/pdf", can("export"), generatePdf);
// same statement as an Excel workbook (live draft or a processed statement's source)
router.get("/:statementId/excel", can("export"), generateExcel);

/**
 * POST /api/statements/:statementId/revise
 * Create a revision of an approved/sent statement
 */
router.post("/:statementId/revise", can("update"), createStatementRevision);

/**
 * POST /api/statements/:statementId/send
 * Mark an approved statement as sent
 */
router.post("/:statementId/send", can("send"), markAsSent);

/**
 * DELETE /api/statements/:statementId
 * Delete a draft statement (only drafts can be deleted)
 */
router.delete("/:statementId", can("delete"), deleteDraft);

/**
 * GET /api/statements/:statementId/validate
 * Validate statement audit integrity (header counts vs actual lines)
 */
router.get("/:statementId/validate", can("view"), validateAudit);

// GET /api/statements/:statementId/close-checks — warnings before approving (never blocks)
router.get("/:statementId/close-checks", can("view"), getCloseChecks);

/**
 * PATCH /api/statements/:statementId/notes
 * Update the notes field on a non-terminal statement
 */
router.patch("/:statementId/notes", can("update"), updateStatementNotes);

/**
 * POST /api/statements/:statementId/admin-mark-revised
 * Admin backdoor: force-mark an approved statement as revised to unblock duplicate-period errors
 */
router.post("/:statementId/admin-mark-revised", verifyAdmin, adminMarkRevised);

/**
 * GET /api/statements/summary
 * Get summary statistics for a landlord's statements
 * Query params: landlordId (required), propertyId, year
 */
router.get("/summary/stats", can("view"), getStatementSummary);

export default router;
