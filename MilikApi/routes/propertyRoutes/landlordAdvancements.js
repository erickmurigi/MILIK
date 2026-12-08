import express from "express";
import { requireCompanyPermission, verifyUser } from "../../controllers/verifyToken.js";
import {
  cancelLandlordAdvancementRecovery,
  createLandlordAdvancement,
  deleteLandlordAdvancement,
  getLandlordAdvancement,
  getLandlordAdvancements,
  processLandlordAdvancementRecovery,
  updateLandlordAdvancement,
  updateLandlordAdvancementStatus,
} from "../../controllers/propertyController/landlordAdvancements.js";
import LandlordAdvancement from "../../models/LandlordAdvancement.js";
import { scopeRecordParam, scopeWrites } from "../../utils/propertyScope.js";

const router = express.Router();

// Property-level access: records of properties outside the caller's scope are a 404.
router.param("id", scopeRecordParam(LandlordAdvancement, "Landlord advancement"));
router.use(scopeWrites);

const can = (action) => requireCompanyPermission("landlordAdvancements", action, "accounts");

router.get("/", verifyUser, can("view"), getLandlordAdvancements);
router.get("/:id", verifyUser, can("view"), getLandlordAdvancement);
router.post("/", verifyUser, can("create"), createLandlordAdvancement);
router.put("/:id", verifyUser, can("update"), updateLandlordAdvancement);
router.put("/:id/status", verifyUser, can("update"), updateLandlordAdvancementStatus);
router.post("/:id/recover", verifyUser, can("process"), processLandlordAdvancementRecovery);
router.post("/:id/recoveries/:recoveryId/cancel", verifyUser, can("reverse"), cancelLandlordAdvancementRecovery);
router.delete("/:id", verifyUser, can("delete"), deleteLandlordAdvancement);

export default router;