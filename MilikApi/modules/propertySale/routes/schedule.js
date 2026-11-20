import express from "express";
import { verifyUser, requireCompanyModule, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import { attachAgentScope } from "../middleware/agentScope.js";
import { attachAdvocateScope } from "../middleware/advocateScope.js";
import { deleteScheduleItem, getOverdueSchedule, getScheduleSummary, linkPaymentToSchedule, listAllSchedule, listSchedule, sendReminders, setSchedule, unlinkPaymentFromSchedule, updateScheduleItem } from "../controllers/scheduleController.js";

const router = express.Router();

router.use(verifyUser, requireCompanyModule("propertySale"), attachAgentScope, attachAdvocateScope);

router.get("/all",           requireCompanyPermission("sale-deals", "view",   "propertySale"), listAllSchedule);
router.get("/summary",       requireCompanyPermission("sale-deals", "view",   "propertySale"), getScheduleSummary);
router.get("/",              requireCompanyPermission("sale-deals", "view",   "propertySale"), listSchedule);
router.get("/overdue",       requireCompanyPermission("sale-deals", "view",   "propertySale"), getOverdueSchedule);
router.post("/",             requireCompanyPermission("sale-deals", "update", "propertySale"), setSchedule);
router.patch("/:id",         requireCompanyPermission("sale-deals", "update", "propertySale"), updateScheduleItem);
router.patch("/:id/link",    requireCompanyPermission("sale-deals", "update", "propertySale"), linkPaymentToSchedule);
router.delete("/:id/link/:paymentId", requireCompanyPermission("sale-deals", "update", "propertySale"), unlinkPaymentFromSchedule);
router.delete("/:id",        requireCompanyPermission("sale-deals", "update", "propertySale"), deleteScheduleItem);
router.post("/send-reminders", requireCompanyPermission("sale-deals", "update", "propertySale"), sendReminders);

export default router;
