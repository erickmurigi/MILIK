import express from "express";
import { verifyUser, requireCompanyModule, GL_ACCESS_MODULES } from "../../controllers/verifyToken.js";
import {
  getPropertyLedgerTrialBalance,
  getPropertyLedgerIncomeStatement,
  getPropertyLedgerBalanceSheet,
  getPropertyLedgerJournalEntries,
} from "../../controllers/propertyController/propertyLedger.js";
import { scopeRecordParam } from "../../utils/propertyScope.js";

const router = express.Router();

// Property-level access: a property's own ledger is a 404 outside the caller's scope.
router.param("propertyId", scopeRecordParam(null, "Property", { mode: "self" }));

router.get("/:propertyId/trial-balance",    verifyUser, requireCompanyModule(GL_ACCESS_MODULES), getPropertyLedgerTrialBalance);
router.get("/:propertyId/income-statement", verifyUser, requireCompanyModule(GL_ACCESS_MODULES), getPropertyLedgerIncomeStatement);
router.get("/:propertyId/balance-sheet",    verifyUser, requireCompanyModule(GL_ACCESS_MODULES), getPropertyLedgerBalanceSheet);
router.get("/:propertyId/journals",         verifyUser, requireCompanyModule(GL_ACCESS_MODULES), getPropertyLedgerJournalEntries);

export default router;
