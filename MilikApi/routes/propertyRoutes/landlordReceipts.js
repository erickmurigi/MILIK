import express from "express";
import { requireCompanyPermission, verifyUser } from "../../controllers/verifyToken.js";
import {
  createLandlordReceipt,
  deleteLandlordReceipt,
  getLandlordReceipt,
  getLandlordReceipts,
  postLandlordReceipt,
  reverseLandlordReceipt,
  updateLandlordReceipt,
} from "../../controllers/propertyController/landlordReceipts.js";
import LandlordReceipt from "../../models/LandlordReceipt.js";
import { scopeRecordParam, scopeWrites } from "../../utils/propertyScope.js";

const router = express.Router();

// Property-level access: records of properties outside the caller's scope are a 404.
router.param("id", scopeRecordParam(LandlordReceipt, "Landlord receipt"));
router.use(scopeWrites);

const can = (action) => requireCompanyPermission("landlordReceipts", action, "accounts");

router.post("/", verifyUser, can("create"), createLandlordReceipt);
router.get("/", verifyUser, can("view"), getLandlordReceipts);
router.put("/post/:id", verifyUser, can("process"), postLandlordReceipt);
router.put("/reverse/:id", verifyUser, can("reverse"), reverseLandlordReceipt);
router.get("/:id", verifyUser, can("view"), getLandlordReceipt);
router.put("/:id", verifyUser, can("update"), updateLandlordReceipt);
router.delete("/:id", verifyUser, can("delete"), deleteLandlordReceipt);

export default router;
