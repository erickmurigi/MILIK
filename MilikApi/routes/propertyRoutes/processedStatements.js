// routes/propertyRoutes/processedStatements.js
import express from "express";
import { verifyToken, verifyAdmin, requireCompanyPermission } from "../../controllers/verifyToken.js";
import {
  closeStatement,
  getStatementsByBusiness,
  getStatementById,
  updateStatement,
  deleteStatement,
  reverseStatement,
  adminForceReverseStatement,
  adminCleanupOrphanedGLEntries,
  getStatementStats,
  getManagementFeeInvoicePdf,
} from "../../controllers/propertyController/processedStatements.js";
import ProcessedStatement from "../../models/ProcessedStatement.js";
import { scopeRecordParam, scopeWrites } from "../../utils/propertyScope.js";

const router = express.Router();
const can = (action) => requireCompanyPermission("processedStatements", action, "accounts");

// Protect all routes with auth
router.use(verifyToken);

// Property-level access: processed statements of properties outside the caller's scope are a 404.
router.param("statementId", scopeRecordParam(ProcessedStatement, "Statement"));
router.use(scopeWrites);

// Create/close a new statement — requires admin access (irreversible financial action)
router.post("/", verifyAdmin, closeStatement);

// Get all statements for a business
router.get("/business/:businessId", can("view"), getStatementsByBusiness);

// Get statements stats
router.get("/stats/:businessId", can("view"), getStatementStats);

// Get single statement
router.get("/detail/:statementId", can("view"), getStatementById);

// Update statement
router.put("/:statementId", can("update"), updateStatement);

// Reverse statement — requires admin access
router.post("/:statementId/reverse", verifyAdmin, reverseStatement);

// Admin force-reverse: bypasses hasLaterProcessedStatements for data-correction scenarios
router.post("/:statementId/admin-reverse", verifyAdmin, adminForceReverseStatement);

// Admin: delete orphaned GL entries whose source ProcessedStatement no longer exists
router.post("/admin-cleanup-orphaned-gl/:businessId", verifyAdmin, adminCleanupOrphanedGLEntries);

// Management fee invoice PDF
router.get("/:statementId/management-fee-invoice-pdf", can("export"), getManagementFeeInvoicePdf);

// Delete statement — requires admin access
router.delete("/:statementId", verifyAdmin, deleteStatement);

export default router;
