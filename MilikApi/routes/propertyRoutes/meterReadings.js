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
  unscheduleMeterReading,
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
// The grantable rights for this resource are view, create and billEarly (see accessMatrix.js).
// Editing/deleting/voiding/billing/unscheduling a reading is part of the same "record readings"
// (create) capability. billEarly — billing a reading before its billing period starts
// (body billNow: true on /:id/bill and /batch-bill) — is checked inside the controller, because
// the same routes only schedule such a reading when billNow isn't asked for.

router.get("/", verifyUser, can("view"), getMeterReadings);
router.post("/", verifyUser, can("create"), createMeterReading);
router.post("/batch", verifyUser, can("create"), createMeterReadingsBatch);
router.post("/batch-bill", verifyUser, can("create"), billMeterReadingsBatch);
router.post("/batch-delete", verifyUser, can("create"), deleteMeterReadingsBatch);
router.put("/:id", verifyUser, can("create"), updateMeterReading);
router.delete("/:id", verifyUser, can("create"), deleteMeterReading);
router.patch("/:id/void", verifyUser, can("create"), voidMeterReading);
router.post("/:id/bill", verifyUser, can("create"), billMeterReading);
router.post("/:id/unschedule", verifyUser, can("create"), unscheduleMeterReading);

export default router;
