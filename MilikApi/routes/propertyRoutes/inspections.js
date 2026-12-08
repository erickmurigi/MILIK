import express from "express";
import { verifyUser, requireCompanyPermission } from "../../controllers/verifyToken.js";
import {
  createInspection,
  deleteInspection,
  getInspection,
  getInspections,
  getInspectionStats,
  updateInspection,
  uploadInspectionImages,
  deleteInspectionImage,
} from "../../controllers/propertyController/inspection.js";
import { imagesUpload } from "../../utils/cloudinaryUpload.js";
import Inspection from "../../models/Inspection.js";
import { scopeRecordParam, scopeWrites } from "../../utils/propertyScope.js";

const router = express.Router();

// Property-level access: inspections on properties outside the caller's scope are a 404.
router.param("id", scopeRecordParam(Inspection, "Inspection"));
router.use(scopeWrites);
const can = (action) => requireCompanyPermission("inspections", action, "propertyManagement");
const inspectionUpdateAction = (req) =>
  ["completed", "cancelled"].includes(String(req.body?.status || "").toLowerCase()) ? "close" : "update";

router.post("/", verifyUser, can("create"), createInspection);
router.get("/", verifyUser, can("view"), getInspections);
router.get("/get/stats", verifyUser, can("view"), getInspectionStats);
router.get("/:id", verifyUser, can("view"), getInspection);
router.put("/:id", verifyUser, can(inspectionUpdateAction), updateInspection);

// Photos (move-in/move-out/damage evidence)
router.post("/:id/images", verifyUser, can("update"), imagesUpload.array("images", 10), uploadInspectionImages);
router.delete("/:id/images", verifyUser, can("update"), deleteInspectionImage);

router.delete("/:id", verifyUser, can("delete"), deleteInspection);

export default router;
