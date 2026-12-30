import express from "express";
import { verifyUser, requireCompanyModule, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import { orTill } from "./tillAccess.js";
import {
  listTills, getTill, createTill, updateTill, deleteTill,
} from "../controllers/tillsController.js";

const router = express.Router();
router.use(verifyUser, requireCompanyModule("inventory"));
const can = (action) => requireCompanyPermission("inv-tills", action, "inventory");
// Only view/manage are real, separately-grantable rights — create/update/delete fold into
// the single "Create & manage tills" checkbox.

router.get("/",        orTill(can("view")), listTills);
router.get("/:id",     can("view"), getTill);
router.post("/",       can("manage"), createTill);
router.put("/:id",     can("manage"), updateTill);
router.delete("/:id",  can("manage"), deleteTill);

export default router;
