import express from "express";
import { verifyUser, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import { validateParamId } from "../middleware/validateObjectId.js";
import {
  listRevenueSchedules,
  previewRecognition,
  runRecognition,
  recognizeMilestoneHandler,
  deferredBalanceReport,
  waterfallReport,
  billedVsRecognisedReport,
} from "../controllers/revenueController.js";

const router = express.Router();
router.use(verifyUser);

const can = (action) => requireCompanyPermission("clientRevenue", action, "clients");

router.get("/schedules",                         can("view"), listRevenueSchedules);
router.post("/schedules/:id/milestone",          validateParamId(), can("process"), recognizeMilestoneHandler);
router.get("/recognition/preview",               can("view"), previewRecognition);
router.post("/recognition/run",                  can("process"), runRecognition);
router.get("/reports/deferred-balance",          can("view"), deferredBalanceReport);
router.get("/reports/waterfall",                 can("view"), waterfallReport);
router.get("/reports/billed-vs-recognised",      can("view"), billedVsRecognisedReport);

export default router;
