import express from "express";
import { verifyUser, requireCompanyModule, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import {
  listPurchaseOrders, getPurchaseOrder, createPurchaseOrder, updatePurchaseOrder,
  receiveGoods, cancelPurchaseOrder, cancelReceipt, cancelAllReceiving,
  repairReceiptGL, addReceiptExtraCosts, removeReceiptExtraCost,
} from "../controllers/purchaseOrdersController.js";
import { downloadPurchaseOrderPdf } from "../controllers/pdfController.js";

const router = express.Router();
router.use(verifyUser, requireCompanyModule("inventory"));
const can = (action) => requireCompanyPermission("inv-purchase-orders", action, "inventory");
// No separate "update" right is declared for this resource — editing a PO is treated as part of
// the same "create" capability. Receipt cancellation and the GL repair tool are folded into
// "cancel" (the closest existing undo/correction right) rather than left unguarded.

router.get("/",                                        can("view"), listPurchaseOrders);
router.get("/:id/pdf",                                 can("view"), downloadPurchaseOrderPdf);
router.get("/:id",                                     can("view"), getPurchaseOrder);
router.post("/",                                       can("create"), createPurchaseOrder);
router.put("/:id",                                     can("create"), updatePurchaseOrder);
router.post("/:id/receive-goods",                      can("receive"), receiveGoods);
router.post("/:id/cancel",                             can("cancel"), cancelPurchaseOrder);
router.post("/:id/receipts/:receiptId/cancel",         can("cancel"), cancelReceipt);
router.post("/:id/cancel-all-receiving",               can("cancel"), cancelAllReceiving);
// extra costs (transport, clearing, duty) on a delivery: adding is part of receiving, removing is a correction
router.post("/:id/receipts/:receiptId/extra-costs",    can("receive"), addReceiptExtraCosts);
router.post("/:id/receipts/:receiptId/extra-costs/:costId/remove", can("cancel"), removeReceiptExtraCost);
router.post("/repair-gl",                              can("cancel"), repairReceiptGL);

export default router;
