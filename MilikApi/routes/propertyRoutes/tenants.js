// routes/tenant.js
import express from "express"
import mongoose from "mongoose"
import {
  createTenant,
  getTenant,
  getTenants,
  updateTenant,
  deleteTenant,
  batchDeleteTenants,
  updateTenantStatus,
  getTenantPayments,
  getTenantBalance,
  getTenantTotalDue,
  getTenantStatementBundle,
  migrateTenantCodes,
  bulkImportTenants,
  transferTenantUnit,
  rollbackTenantTransfer,
  backfillMissingLeases,
  chargeTenantUtilitiesNow,
} from "../../controllers/propertyController/tenants.js"
import {
  getDepositSettlement,
  recordLandlordDirectRefund,
  reverseLandlordDirectRefund,
} from "../../controllers/propertyController/depositSettlement.js"
import { requireCompanyPermission, verifyUser } from "../../controllers/verifyToken.js"
import Tenant from "../../models/Tenant.js"
import {
  scopeRecordParam,
  scopeWrites,
  enforceBodyIdsScope,
  requireUnrestrictedPropertyScope as unrestricted,
} from "../../utils/propertyScope.js"

const router = express.Router()

// Property-level access: a tenant (via their unit) outside the caller's properties is a 404, and
// writes may only reference in-scope units/tenants.
router.param("id", scopeRecordParam(Tenant, "Tenant"))
router.use(scopeWrites)

const can = (action) => requireCompanyPermission("tenants", action, "propertyManagement");
const canRefundDeposit = requireCompanyPermission("deposits", "refund", "propertyManagement");
const canViewDeposit = requireCompanyPermission("deposits", "view", "propertyManagement");
// A single PUT handles every status transition; only "terminated"/"moved_out" needs the
// stronger, separately-grantable "Terminate tenants" right — any other status change (e.g.
// reactivating) only needs the ordinary tenants.update right.
const tenantStatusAction = (req) => {
  const status = String(req.body?.status || "").toLowerCase();
  return status === "terminated" || status === "moved_out" ? "terminate" : "update";
};

// Create tenant
router.post("/", verifyUser, can("create"), createTenant)

// Bulk import tenants from Excel
router.post("/bulk-import", verifyUser, can("create"), unrestricted, bulkImportTenants)

// Charge one or more tenants a utility ONCE, right now (the "one-time" counterpart to a
// recurring utility row saved via PUT /:id)
router.post("/utilities/charge-now", verifyUser, can("update"), chargeTenantUtilitiesNow)

// Batch delete tenants
router.post("/batch-delete", verifyUser, can("delete"), enforceBodyIdsScope(Tenant, ["ids"], "Tenant"), batchDeleteTenants)

// Get all tenants
router.get("/", verifyUser, can("view"), getTenants)

// Get tenant statement bundle (tenant + leases + receipts + invoices + notes in one round trip)
router.get("/:id/statement-bundle", verifyUser, can("view"), getTenantStatementBundle)

// Move-out deposit settlement: position + history, and landlord-direct refund memos
router.get("/:id/deposit-settlement", verifyUser, canViewDeposit, getDepositSettlement)
router.post("/:id/deposit-settlement/landlord-refunds", verifyUser, canRefundDeposit, recordLandlordDirectRefund)
router.post("/:id/deposit-settlement/landlord-refunds/:entryId/reverse", verifyUser, canRefundDeposit, reverseLandlordDirectRefund)

// Get single tenant
router.get("/:id", verifyUser, can("view"), getTenant)

// Update tenant
router.put("/:id", verifyUser, can("update"), updateTenant)

// Transfer tenant primary unit
router.post("/:id/transfer-unit", verifyUser, can("update"), transferTenantUnit)

// Undo the tenant's most recent unit transfer
router.post("/:id/rollback-transfer", verifyUser, can("update"), rollbackTenantTransfer)

// Delete tenant
router.delete("/:id", verifyUser, can("delete"), deleteTenant)

// Update tenant status
router.put("/status/:id", verifyUser, can(tenantStatusAction), updateTenantStatus)

// Get tenant payments
router.get("/payments/:id", verifyUser, can("view"), getTenantPayments)

// Get tenant balance
router.get("/balance/:id", verifyUser, can("view"), getTenantBalance)

// Migration: Assign codes to existing tenants without codes
router.post("/migrate-codes", verifyUser, can("update"), unrestricted, migrateTenantCodes)

// Backfill: Create lease agreements for active tenants that don't have one
router.post("/backfill-leases", verifyUser, can("update"), unrestricted, backfillMissingLeases)

router.get('/:id/total-due', verifyUser, can("view"), async (req, res, next) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
    return res.status(400).json({ message: "Invalid tenant ID" });
  }
  try {
    const totalDue = await getTenantTotalDue(req.params.id);
    res.status(200).json(totalDue);
  } catch (err) {
    next(err);
  }
});
export default router