import express from "express";
import { verifyUser } from "../../controllers/verifyToken.js";
import {
  listEquityPaymentLinks,
  createEquityPaymentLink,
  cancelEquityPaymentLink,
  deleteEquityPaymentLink,
} from "../../controllers/propertyController/equityPaymentLinks.js";

const router = express.Router();

router.get("/",             verifyUser, listEquityPaymentLinks);
router.post("/",            verifyUser, createEquityPaymentLink);
router.post("/:id/cancel",  verifyUser, cancelEquityPaymentLink);
router.delete("/:id",       verifyUser, deleteEquityPaymentLink);

export default router;
