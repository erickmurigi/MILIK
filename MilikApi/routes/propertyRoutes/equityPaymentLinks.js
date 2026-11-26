import express from "express";
import { verifyUser, requireCompanyPermission } from "../../controllers/verifyToken.js";
import {
  listEquityPaymentLinks,
  createEquityPaymentLink,
  cancelEquityPaymentLink,
  deleteEquityPaymentLink,
} from "../../controllers/propertyController/equityPaymentLinks.js";

const router = express.Router();
const can = (action) => requireCompanyPermission("equityPaymentLinks", action, "propertyManagement");

router.get("/",             verifyUser, can("view"), listEquityPaymentLinks);
router.post("/",            verifyUser, can("create"), createEquityPaymentLink);
router.post("/:id/cancel",  verifyUser, can("delete"), cancelEquityPaymentLink);
router.delete("/:id",       verifyUser, can("delete"), deleteEquityPaymentLink);

export default router;
