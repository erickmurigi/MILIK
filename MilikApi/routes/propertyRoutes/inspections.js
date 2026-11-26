import express from "express";
import { verifyUser, requireCompanyPermission } from "../../controllers/verifyToken.js";
import {
  createInspection,
  deleteInspection,
  getInspection,
  getInspections,
  getInspectionStats,
  updateInspection,
} from "../../controllers/propertyController/inspection.js";

const router = express.Router();
const can = (action) => requireCompanyPermission("inspections", action, "propertyManagement");
const inspectionUpdateAction = (req) =>
  ["completed", "cancelled"].includes(String(req.body?.status || "").toLowerCase()) ? "close" : "update";

router.post("/", verifyUser, can("create"), createInspection);
router.get("/", verifyUser, can("view"), getInspections);
router.get("/get/stats", verifyUser, can("view"), getInspectionStats);
router.get("/:id", verifyUser, can("view"), getInspection);
router.put("/:id", verifyUser, can(inspectionUpdateAction), updateInspection);
router.delete("/:id", verifyUser, can("delete"), deleteInspection);

export default router;
