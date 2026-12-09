// routes/lease.js
import express from "express"
import {
  createLease,
  getLease,
  getLeases,
  updateLease,
  updateLeaseReviews,
  applyLeaseReviewNow,
  deleteLease,
  signLease,
  getExpiringLeases,
  renewLease,
  generateLeaseDocument,
  getLeaseReviewArrears,
  billLeaseReviewArrears,
  updateLeaseTurnoverSettings,
  addLeaseTurnoverReport,
} from "../../controllers/propertyController/lease.js"
import { verifyUser, requireCompanyPermission } from "../../controllers/verifyToken.js"
import Lease from "../../models/Lease.js"
import { scopeRecordParam, scopeWrites } from "../../utils/propertyScope.js"

const router = express.Router()

// Property-level access: a lease on a unit outside the caller's properties is a 404.
router.param("id", scopeRecordParam(Lease, "Lease"))
router.use(scopeWrites)
const can = (action) => requireCompanyPermission("leases", action, "propertyManagement")
// PUT /:id is a generic status-aware update; a transition to "terminated" needs the stronger,
// separately-grantable "Terminate leases" right — any other field edit only needs "update".
const leaseUpdateAction = (req) => (String(req.body?.status || "").toLowerCase() === "terminated" ? "terminate" : "update")

// Create lease
router.post("/", verifyUser, can("create"), createLease)

// Get all leases
router.get("/", verifyUser, can("view"), getLeases)

// Get expiring leases
router.get("/find/expiring", verifyUser, can("view"), getExpiringLeases)

// Get single lease
router.get("/:id", verifyUser, can("view"), getLease)

// Sign lease (must be before /:id to avoid being intercepted)
router.put("/sign/:id", verifyUser, can("update"), signLease)

// Renew lease (must be before /:id to avoid being intercepted)
router.put("/renew/:id", verifyUser, can("update"), renewLease)

// Update rent reviews / escalations only (lightweight — no full lease validation)
router.patch("/:id/reviews", verifyUser, can("update"), updateLeaseReviews)

// Apply one due scheduled review/escalation right now instead of waiting for the nightly cron
router.patch("/:id/reviews/:reviewId/apply", verifyUser, can("update"), applyLeaseReviewNow)

// Backdated review: preview / bill the difference for periods already billed at the old rent.
// Billing raises an invoice or credit notes, so it needs the invoices "create" right as well.
router.get("/:id/reviews/:reviewId/arrears", verifyUser, can("view"), getLeaseReviewArrears)
// Turnover (percentage) rent: settings, and a month's reported sales (bills the turnover rent)
router.put("/:id/turnover", verifyUser, can("update"), updateLeaseTurnoverSettings)
router.post("/:id/turnover/reports", verifyUser, can("update"), requireCompanyPermission("tenantInvoices", "create", "propertyManagement"), addLeaseTurnoverReport)
router.post("/:id/reviews/:reviewId/arrears", verifyUser, can("update"), requireCompanyPermission("tenantInvoices", "create", "propertyManagement"), billLeaseReviewArrears)

// Update lease
router.put("/:id", verifyUser, can(leaseUpdateAction), updateLease)

// Delete lease
router.delete("/:id", verifyUser, can("delete"), deleteLease)

// Generate PDF document
router.post("/:id/generate-document", verifyUser, can("view"), generateLeaseDocument)

export default router