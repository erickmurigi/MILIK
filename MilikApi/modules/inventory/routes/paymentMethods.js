import express from "express";
import { verifyUser, requireCompanyModule, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import { listPaymentMethods, listTakingsAccounts, createPaymentMethod, updatePaymentMethod, deletePaymentMethod } from "../controllers/paymentMethodsController.js";
import { orTill } from "./tillAccess.js";

const router = express.Router();
router.use(verifyUser, requireCompanyModule("inventory"));
// Payment-method configuration has no dedicated resource — closest fit is inv-tills, the till/POS
// configuration checkbox ("Create & manage tills").
const can = (action) => requireCompanyPermission("inv-tills", action, "inventory");

router.get("/",       orTill(can("view")), listPaymentMethods);
router.get("/accounts", can("view"), listTakingsAccounts);
router.post("/",      can("manage"), createPaymentMethod);
router.put("/:id",    can("manage"), updatePaymentMethod);
router.delete("/:id", can("manage"), deletePaymentMethod);

export default router;
