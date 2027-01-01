import express from "express";
import { verifyUser, requireCompanyModule, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import {
  listStockMovements, getProductBalance, createManualEntry, stockValuation, getLowStock,
} from "../controllers/stockMovementsController.js";
import { listBatches, expiringBatches } from "../controllers/batchesController.js";
import { listSerials, serialHistory, serialsInStockAt, checkIncomingSerials, setSecondImei } from "../controllers/serialsController.js";

const router = express.Router();
router.use(verifyUser, requireCompanyModule("inventory"));
const can = (action) => requireCompanyPermission("inv-stock", action, "inventory");
// Manual entry covers adjustment/writeoff/opening/return in one endpoint — only "writeoff" needs
// the stronger, separately-grantable right; everything else is a plain stock adjustment.
const manualEntryAction = (req) => (String(req.body?.type || "").toLowerCase() === "writeoff" ? "writeoff" : "adjust");

router.get("/low-stock",  can("view"), getLowStock);
router.get("/",           can("view"), listStockMovements);
router.get("/balance",    can("view"), getProductBalance);
router.get("/valuation",  can("view"), stockValuation);
router.get("/batches",    can("view"), listBatches);
router.get("/expiring",   can("view"), expiringBatches);
router.get("/serials",    can("view"), listSerials);
router.get("/serials/history",  can("view"), serialHistory);
router.get("/serials/in-stock", can("view"), serialsInStockAt);
// checking units as they're scanned in: whoever can receive a delivery, adjust stock or count it
const anyOf = (...guards) => (req, res, next) => {
  let i = 0;
  const tryNext = (err) => (!err ? next() : ++i >= guards.length ? next(err) : guards[i](req, res, tryNext));
  guards[0](req, res, tryNext);
};
router.post("/serials/check", anyOf(
  can("adjust"),
  requireCompanyPermission("inv-purchase-orders", "receive", "inventory"),
  requireCompanyPermission("inv-stock-takes", "create", "inventory"),
), checkIncomingSerials);
router.patch("/serials/second", can("adjust"), setSecondImei);
router.post("/",          can(manualEntryAction), createManualEntry);

export default router;
