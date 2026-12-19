import express from "express";
import {
  getCompanySettings,
  invalidateSettingsCache,
  addUtilityType,
  updateUtilityType,
  deleteUtilityType,
  getUnitTypes,
  addUnitType,
  updateUnitType,
  deleteUnitType,
  getMaintenanceCategories,
  addMaintenanceCategory,
  updateMaintenanceCategory,
  deleteMaintenanceCategory,
  addBillingPeriod,
  updateBillingPeriod,
  deleteBillingPeriod,
  getExpenseCategories,
  addExpenseCategory,
  updateExpenseCategory,
  deleteExpenseCategory,
  addExpenseItem,
  updateExpenseItem,
  deleteExpenseItem,
  addDepositType,
  updateDepositType,
  deleteDepositType,
  addChargeType,
  updateChargeType,
  deleteChargeType,
  updateAccountingDefaults,
  updateHrAccountingDefaults,
  updateInventoryAccountingDefaults,
  updateTaxConfiguration,
  updateAutoInvoicing,
  updateAutoReceiptSms,
  updateIncomeRules,
  updateExpenseApprovalSettings,
  updateTerminology,
  updatePmsBillingPrefixes,
  updateInvoiceDueDateSettings,
  updateReceiptAllocationPriority,
  previewDepositHolderDefault,
  updateDepositHolderDefault,
} from "../controllers/propertyController/companySettings.js";
import { processAutoRentInvoices } from "../services/autoRentInvoicingService.js";
import { verifyUser, verifySetupAccess, canAccessCompanyId } from "../controllers/verifyToken.js";

const router = express.Router();

// Invalidate the in-memory cache after any successful mutation. `req.params.businessId` must be read
// INSIDE the "finish" callback, not at middleware-entry time — this `router.use` has no path pattern
// of its own, so it runs before Express matches the specific `/:businessId/...` route and populates
// that param; reading it eagerly here always captured `undefined`, so every add/update/delete that
// relied solely on this generic hook (unit types, utility types, deposits, periods, maintenance
// categories, expense categories/items — everything except the handful of functions that already
// called invalidateSettingsCache() themselves) left the 5-minute settingsCache stale after a write.
router.use((req, res, next) => {
  if (req.method !== "GET") {
    res.on("finish", () => {
      const businessId = req.params.businessId;
      if (res.statusCode < 400 && businessId) invalidateSettingsCache(businessId);
    });
  }
  next();
});

// Get company settings
router.get("/:businessId", verifyUser, getCompanySettings);

// Utility Types
router.post("/:businessId/utilities", verifySetupAccess, addUtilityType);
router.put("/:businessId/utilities/:utilityId", verifySetupAccess, updateUtilityType);
router.delete("/:businessId/utilities/:utilityId", verifySetupAccess, deleteUtilityType);

// Unit Types
router.get("/:businessId/unit-types", verifyUser, getUnitTypes);
router.post("/:businessId/unit-types", verifySetupAccess, addUnitType);
router.put("/:businessId/unit-types/:itemId", verifySetupAccess, updateUnitType);
router.delete("/:businessId/unit-types/:itemId", verifySetupAccess, deleteUnitType);

// Maintenance Categories
router.get("/:businessId/maintenance-categories", verifyUser, getMaintenanceCategories);
router.post("/:businessId/maintenance-categories", verifySetupAccess, addMaintenanceCategory);
router.put("/:businessId/maintenance-categories/:itemId", verifySetupAccess, updateMaintenanceCategory);
router.delete("/:businessId/maintenance-categories/:itemId", verifySetupAccess, deleteMaintenanceCategory);

// Billing Periods — setup/admin only
router.post("/:businessId/periods", verifySetupAccess, addBillingPeriod);
router.put("/:businessId/periods/:periodId", verifySetupAccess, updateBillingPeriod);
router.delete("/:businessId/periods/:periodId", verifySetupAccess, deleteBillingPeriod);

// Tax Configuration — setup/admin only
router.put("/:businessId/tax-configuration", verifySetupAccess, updateTaxConfiguration);

// Accounting Defaults — setup/admin only
router.put("/:businessId/accounting-defaults", verifySetupAccess, updateAccountingDefaults);

// HR Accounting Defaults — setup/admin only
router.put("/:businessId/hr-accounting-defaults", verifySetupAccess, updateHrAccountingDefaults);

// Inventory Accounting Defaults — setup/admin only
router.put("/:businessId/inventory-accounting-defaults", verifySetupAccess, updateInventoryAccountingDefaults);

// Expense Categories — setup/admin only
router.get("/:businessId/expense-categories", verifyUser, getExpenseCategories);
router.post("/:businessId/expense-categories", verifySetupAccess, addExpenseCategory);
router.put("/:businessId/expense-categories/:itemId", verifySetupAccess, updateExpenseCategory);
router.delete("/:businessId/expense-categories/:itemId", verifySetupAccess, deleteExpenseCategory);

// Expense Items — setup/admin only
router.post("/:businessId/expenses", verifySetupAccess, addExpenseItem);
router.put("/:businessId/expenses/:expenseId", verifySetupAccess, updateExpenseItem);
router.delete("/:businessId/expenses/:expenseId", verifySetupAccess, deleteExpenseItem);

// Deposit Types — setup/admin only
router.post("/:businessId/deposits", verifySetupAccess, addDepositType);
router.put("/:businessId/deposits/:depositTypeId", verifySetupAccess, updateDepositType);
router.delete("/:businessId/deposits/:depositTypeId", verifySetupAccess, deleteDepositType);

// Charge Types (service charge, parking, insurance...) — setup/admin only
router.post("/:businessId/charge-types", verifySetupAccess, addChargeType);
router.put("/:businessId/charge-types/:chargeTypeId", verifySetupAccess, updateChargeType);
router.delete("/:businessId/charge-types/:chargeTypeId", verifySetupAccess, deleteChargeType);

// Income Rules — setup/admin only
router.put("/:businessId/income-rules", verifySetupAccess, updateIncomeRules);

// Expense Approval Settings (high-value approval tier threshold) — setup/admin only
router.put("/:businessId/expense-approval-settings", verifySetupAccess, updateExpenseApprovalSettings);

// Terminology — setup/admin only
router.patch("/:businessId/terminology", verifySetupAccess, updateTerminology);

// PMS Document Numbering Prefixes — setup/admin only
router.put("/:businessId/pms-billing-prefixes", verifySetupAccess, updatePmsBillingPrefixes);
router.put("/:businessId/invoice-due-date-settings", verifySetupAccess, updateInvoiceDueDateSettings);
router.put("/:businessId/receipt-allocation-priority", verifySetupAccess, updateReceiptAllocationPriority);
router.get("/:businessId/deposit-holder/preview", verifySetupAccess, previewDepositHolderDefault);
router.put("/:businessId/deposit-holder", verifySetupAccess, updateDepositHolderDefault);

// Auto Invoicing — setup/admin only
router.put("/:businessId/auto-invoicing", verifySetupAccess, updateAutoInvoicing);
router.put("/:businessId/auto-receipt-sms", verifySetupAccess, updateAutoReceiptSms);
router.post("/:businessId/auto-invoicing/trigger", verifySetupAccess, async (req, res) => {
  try {
    const businessId = req.params.businessId;
    if (!canAccessCompanyId(req.user, businessId)) {
      return res.status(403).json({ message: "Not authorized to access this company." });
    }
    let today = new Date();
    if (req.body?.date) {
      today = new Date(req.body.date);
      if (isNaN(today.getTime())) {
        return res.status(400).json({ message: "Invalid date supplied. Use an ISO 8601 date string (e.g. 2026-08-31)." });
      }
    }
    const results = await processAutoRentInvoices(businessId, today, { forceRun: true, triggeredBy: "manual" });
    const summary = results[0] || { created: 0, skipped: 0, errors: [] };
    res.status(200).json({
      message: `Auto invoicing run complete: created ${summary.created}, skipped ${summary.skipped}`,
      ...summary,
    });
  } catch (err) {
    res.status(500).json({ message: err?.message || "Auto invoicing trigger failed" });
  }
});

export default router;
