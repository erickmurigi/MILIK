// controllers/propertyController/dashboard.js

import express from "express";
import { verifyUser, attachResolvedCompany } from "../verifyToken.js";
import { hasCompanyActionPermission } from "../../utils/permissionControl.js";
import { resolveBusinessIdOrThrow } from "../../utils/requestContext.js";
import { getFieldOfficerPropertyIds } from "../../utils/fieldOfficerScope.js";
import { createSharedResultCache } from "../../utils/sharedResultCache.js";
import { buildPmsDashboard } from "../../services/pmsDashboardService.js";

const router = express.Router();

const sharedSummary = createSharedResultCache();

const MONEY_FIELDS = [
  "billedByMonth", "paidByMonth", "collectedByMonth", "arrearsRecoveredByMonth", "depositsByMonth",
  "expensesByMonth", "collectedThisMonth", "outstandingArrears", "totalLandlordPayable",
];
const PMS = "propertyManagement";
// [permission resource, module, fields it unlocks]
const COUNT_FIELDS = [
  ["tenantInvoices", PMS, ["overdueInvoiceCount"]],
  ["receipts", PMS, ["unpostedReceiptCount"]],
  ["tenants", PMS, ["leasesExpiringSoonCount"]],
  ["maintenances", PMS, ["pendingMaintenance"]],
  ["paymentVouchers", "accounts", ["draftVoucherCount"]],
  ["processedStatements", "accounts", ["pendingStatementCount", "totalLandlordPayable"]],
];
const ACTIVITY_RESOURCE = { receipt: "receipts", moveIn: "tenants", moveOut: "tenants", maintenance: "maintenances" };

/** A copy of the summary holding only what this user may see; hidden figures are left out, not zeroed. */
const visibleTo = (data, can) => {
  const out = { ...data };
  if (!can("financialReports", "accounts") && !can("financialReports", PMS)) {
    MONEY_FIELDS.forEach((field) => delete out[field]);
    out.properties = data.properties.map(({ billedByMonth: _billed, paidByMonth: _paid, ...rest }) => rest);
  }
  COUNT_FIELDS.forEach(([resource, moduleKey, fields]) => {
    if (!can(resource, moduleKey)) fields.forEach((field) => delete out[field]);
  });
  out.activity = data.activity.filter((item) => can(ACTIVITY_RESOURCE[item.type], PMS));
  return out;
};

router.get("/summary", verifyUser, async (req, res, next) => {
  try {
    const businessId = resolveBusinessIdOrThrow(req, "the dashboard");
    const [company, propertyIds] = await Promise.all([attachResolvedCompany(req), getFieldOfficerPropertyIds(req)]);
    const year = Number.parseInt(req.query?.year, 10) || null;

    const cacheKey = [businessId, year || "", propertyIds ? propertyIds.map(String).sort().join() : "all"].join(":");
    const data = await sharedSummary(cacheKey, () => buildPmsDashboard({ businessId, year, propertyIds }), { refresh: req.query?.refresh === "1" });

    const can = (resource, moduleKey) =>
      hasCompanyActionPermission({ user: req.user, company, moduleKey, resource, action: "view" });
    return res.json(visibleTo(data, can));
  } catch (err) {
    return next(err);
  }
});

export default router;
