import express from "express";
import { verifyUser, requireCompanyPermission } from "../../controllers/verifyToken.js";
import {
  getMeterReadings,
  createMeterReading,
  createMeterReadingsBatch,
  updateMeterReading,
  deleteMeterReading,
  deleteMeterReadingsBatch,
  voidMeterReading,
  billMeterReading,
  billMeterReadingsBatch,
} from "../../controllers/propertyController/meterReadings.js";
import MeterReading from "../../models/MeterReading.js";
import { scopeRecordParam, scopeWrites, enforceBodyIdsScope } from "../../utils/propertyScope.js";

const router = express.Router();

// Property-level access: readings on properties outside the caller's scope are a 404; writes and
// batch actions may only touch in-scope readings/units/tenants.
router.param("id", scopeRecordParam(MeterReading, "Meter reading"));
router.use(scopeWrites);
router.use(enforceBodyIdsScope(MeterReading, ["readingIds"], "Meter reading"));
const can = (action) => requireCompanyPermission("meterReadings", action, "propertyManagement");
// Only view/create are real, separately-grantable rights for this resource (see accessMatrix.js) —
// editing/deleting/voiding/billing a reading is treated as part of the same "record readings"
// capability, not a finer grant nobody could ever actually be given.

router.get("/", verifyUser, can("view"), getMeterReadings);
router.post("/", verifyUser, can("create"), createMeterReading);
router.post("/batch", verifyUser, can("create"), createMeterReadingsBatch);
router.post("/batch-bill", verifyUser, can("create"), billMeterReadingsBatch);
router.post("/batch-delete", verifyUser, can("create"), deleteMeterReadingsBatch);
router.put("/:id", verifyUser, can("create"), updateMeterReading);
router.delete("/:id", verifyUser, can("create"), deleteMeterReading);
router.patch("/:id/void", verifyUser, can("create"), voidMeterReading);
router.post("/:id/bill", verifyUser, can("create"), billMeterReading);

export default router;
