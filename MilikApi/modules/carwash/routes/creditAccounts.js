import express from "express";
import { requireCompanyModule, requireCompanyPermission, verifyUser } from "../../../controllers/verifyToken.js";
import { ensureSystemChartOfAccounts } from "../../../services/chartOfAccountsService.js";
import { resolveActiveBusinessId } from "../services/businessScope.js";
import {
  createAccount,
  generateStatement,
  getAccount,
  getStatement,
  listAccounts,
  listStatements,
  listAccountTopups,
  lookupAccountByPlate,
  processDueBilling,
  recordAccountPayment,
  recordAccountTopup,
  sendStatementEmail,
  sendStatementSms,
  updateAccount,
  voidTopup,
  voidTopupDirect,
} from "../controllers/creditAccountsController.js";

const router = express.Router();
router.use(verifyUser, requireCompanyModule("carwash"));
// No dedicated "credit accounts" resource exists in accessMatrix.js — these are corporate/monthly
// credit-account payments and top-ups, so they ride on the same carwash-payments right that already
// covers "record"-type money movement for car wash.
const can = (action) => requireCompanyPermission("carwash-payments", action, "carwash");

router.get("/",                                   can("view"), listAccounts);
router.post("/",                                  can("record"), createAccount);
router.get("/lookup/plate/:plate",                can("view"), lookupAccountByPlate);
router.get("/:id",                                can("view"), getAccount);
router.put("/:id",                                can("record"), updateAccount);
router.post("/:id/pay",                           can("record"), recordAccountPayment);
router.post("/:id/topup",                         can("record"), recordAccountTopup);
router.get("/:id/topups",                         can("view"), listAccountTopups);
router.post("/:id/topups/:topupId/void",          can("record"), voidTopup);
router.post("/topups/:topupId/void",              can("record"), voidTopupDirect);
router.post("/:id/statements",                    can("record"), generateStatement);
router.get("/:id/statements",                     can("view"), listStatements);
router.get("/:id/statements/:statementId",        can("view"), getStatement);
router.post("/:id/statements/:statementId/sms",   can("view"), sendStatementSms);
router.post("/:id/statements/:statementId/email", can("view"), sendStatementEmail);

// Force-seed all car wash system chart of accounts for this business
router.post("/setup/seed-accounts", requireCompanyPermission("carwash-settings", "manage", "carwash"), async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    await ensureSystemChartOfAccounts(business, { force: true });
    res.json({ success: true, message: "Car Wash system accounts initialised" });
  } catch (err) { next(err); }
});

// Admin/cron route — trigger auto-billing check for due monthly accounts on this business
router.post("/admin/process-billing", requireCompanyPermission("carwash-settings", "manage", "carwash"), async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const results = await processDueBilling(business);
    res.json({ success: true, processed: results.length, data: results });
  } catch (err) { next(err); }
});

export default router;
