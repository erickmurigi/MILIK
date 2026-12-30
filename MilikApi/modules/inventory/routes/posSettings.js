import express from "express";
import { verifyUser, requireCompanyModule, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import { getPOSSettings, updatePOSSettings } from "../controllers/posSettingsController.js";
import { getSettings as getEtimsSettings, updateSettings as updateEtimsSettings, testConnection as testEtimsConnection } from "../../clients/controllers/etimsController.js";
import { orTill } from "./tillAccess.js";

const router = express.Router();
router.use(verifyUser, requireCompanyModule("inventory"));
// POS-wide settings have no dedicated resource — closest fit is inv-tills, the till/POS
// configuration checkbox ("Create & manage tills").
const can = (action) => requireCompanyPermission("inv-tills", action, "inventory");

router.get("/",  orTill(can("view")), getPOSSettings);
router.put("/",  can("manage"), updatePOSSettings);

// The company's one KRA eTIMS device, also reachable from Inventory so a shop without
// Contract Management can connect its till. Same record and handlers as /api/clients/etims.
router.get("/etims",                  can("view"), getEtimsSettings);
router.put("/etims",                  can("manage"), updateEtimsSettings);
router.post("/etims/test-connection", can("manage"), testEtimsConnection);

export default router;
