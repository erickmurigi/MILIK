import express from "express";
import { verifyUser, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import {
  arAging,
  dashboard,
  billingForecast,
  revenue,
  contractRegister,
  renewals,
  salesVat,
  whtCertificates,
} from "../controllers/reportsController.js";

const router = express.Router();

router.use(verifyUser);
const can = requireCompanyPermission("clientReports", "view", "clients");

router.get("/ar-aging",           can, arAging);
router.get("/dashboard",          can, dashboard);
router.get("/billing-forecast",   can, billingForecast);
router.get("/revenue",            can, revenue);
router.get("/contract-register",  can, contractRegister);
router.get("/renewals",           can, renewals);
router.get("/sales-vat",          can, salesVat);
router.get("/wht-certificates",   can, whtCertificates);

export default router;
