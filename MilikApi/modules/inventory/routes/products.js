import express from "express";
import { verifyUser, requireCompanyModule, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import {
  listProducts, getProduct, createProduct, updateProduct, deleteProduct,
  lookupProduct, bulkImportProducts,
} from "../controllers/productsController.js";

const router = express.Router();
router.use(verifyUser, requireCompanyModule("inventory"));
const can = (action) => requireCompanyPermission("inv-products", action, "inventory");

router.get("/lookup",      can("view"), lookupProduct);       // before /:id
router.post("/bulk-import", can("create"), bulkImportProducts); // before /:id
router.get("/",            can("view"), listProducts);
router.get("/:id",         can("view"), getProduct);
router.post("/",           can("create"), createProduct);
router.put("/:id",         can("update"), updateProduct);
router.delete("/:id",      can("delete"), deleteProduct);

export default router;
