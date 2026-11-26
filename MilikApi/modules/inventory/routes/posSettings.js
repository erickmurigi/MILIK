import express from "express";
import { verifyUser, requireCompanyModule, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import { getPOSSettings, updatePOSSettings } from "../controllers/posSettingsController.js";

const router = express.Router();
router.use(verifyUser, requireCompanyModule("inventory"));
// POS-wide settings have no dedicated resource — closest fit is inv-tills, the till/POS
// configuration checkbox ("Create & manage tills").
const can = (action) => requireCompanyPermission("inv-tills", action, "inventory");

router.get("/",  can("view"), getPOSSettings);
router.put("/",  can("manage"), updatePOSSettings);

export default router;
