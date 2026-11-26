import express from "express";
import { verifyUser, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import { validateParamId } from "../middleware/validateObjectId.js";
import {
  getSettings,
  updateSettings,
  previewDunning,
  runDunningNow,
  listDunningLog,
  listDisputes,
  getInvoiceFlag,
  setInvoiceDispute,
  listPromises,
  createPromise,
  updatePromise,
  creditCheck,
  setCreditHold,
  previewLateInterest,
} from "../controllers/collectionsController.js";

const router = express.Router();

router.use(verifyUser);
const can = (action) => requireCompanyPermission("clientCollections", action, "clients");

router.get("/settings",                         can("view"), getSettings);
router.put("/settings",                         can("manage"), updateSettings);
router.get("/dunning/preview",                  can("view"), previewDunning);
router.post("/dunning/run",                     can("manage"), runDunningNow);
router.get("/dunning/log",                      can("view"), listDunningLog);
router.get("/disputes",                         can("view"), listDisputes);
router.get("/invoices/:invoiceId/flag",         validateParamId("invoiceId"), can("view"), getInvoiceFlag);
router.post("/invoices/:invoiceId/dispute",     validateParamId("invoiceId"), can("manage"), setInvoiceDispute);
router.get("/promises",                         can("view"), listPromises);
router.post("/promises",                        can("manage"), createPromise);
router.patch("/promises/:id",                   validateParamId(), can("manage"), updatePromise);
router.get("/credit-check/:clientId",           validateParamId("clientId"), can("view"), creditCheck);
router.patch("/credit-hold/:clientId",          validateParamId("clientId"), can("manage"), setCreditHold);
router.get("/late-interest/preview",            can("view"), previewLateInterest);

export default router;
