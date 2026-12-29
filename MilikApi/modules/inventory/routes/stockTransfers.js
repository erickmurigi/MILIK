import express from "express";
import { verifyUser, requireCompanyModule, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import {
  listTransfers, getTransfer, createTransfer, updateTransfer,
  dispatchTransfer, receiveTransfer, cancelTransfer,
} from "../controllers/stockTransfersController.js";
import { downloadTransferPdf } from "../controllers/pdfController.js";

const router = express.Router();
router.use(verifyUser, requireCompanyModule("inventory"));
const can = (action) => requireCompanyPermission("inv-transfers", action, "inventory");
// No separate "update"/"cancel" right is declared — editing or cancelling a transfer is treated as
// part of the same "create" capability that drafted it; dispatch/receive remain their own rights.

router.get("/",                       can("view"), listTransfers);
router.get("/:id/pdf",                can("view"), downloadTransferPdf);
router.get("/:id",                    can("view"), getTransfer);
router.post("/",                      can("create"), createTransfer);
router.put("/:id",                    can("create"), updateTransfer);
router.post("/:id/dispatch",          can("dispatch"), dispatchTransfer);
router.post("/:id/receive",           can("receive"), receiveTransfer);
router.post("/:id/cancel",            can("create"), cancelTransfer);

export default router;
