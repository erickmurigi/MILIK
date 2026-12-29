import express from "express";
import { verifyUser, requireCompanyModule, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import {
  listStockTakes, getStockTake, createStockTake, saveStockTakeCounts, postStockTake, cancelStockTake,
} from "../controllers/stockTakesController.js";

const router = express.Router();
router.use(verifyUser, requireCompanyModule("inventory"));
const can = (action) => requireCompanyPermission("inv-stock-takes", action, "inventory");
// Starting, counting and cancelling a take share the "create" right; posting moves stock and the
// books, so it is its own right.

router.get("/",              can("view"), listStockTakes);
router.get("/:id",           can("view"), getStockTake);
router.post("/",             can("create"), createStockTake);
router.patch("/:id/counts",  can("create"), saveStockTakeCounts);
router.post("/:id/post",     can("post"), postStockTake);
router.post("/:id/cancel",   can("create"), cancelStockTake);

export default router;
