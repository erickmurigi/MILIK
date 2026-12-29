import express from "express";
import { verifyUser, requireCompanyModule, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import {
  listPins, getMyPin, setMyPin, removeMyPin, setUserPin, removeUserPin, verifyPin, setUserBranches,
} from "../controllers/posPinsController.js";

// Mounted at /api/pos/pins. POST /verify is also rate limited per company + IP in server.js.
const router = express.Router();
router.use(verifyUser, requireCompanyModule("inventory"));
const canManage = requireCompanyPermission("pos-pins", "manage", "inventory");
// anyone who can open the till may type a PIN at it; the PIN owner's own rights decide the rest
const canUseTill = requireCompanyPermission("pos-terminal", "view", "inventory");

router.post("/verify",   canUseTill, verifyPin);
router.get("/me",        getMyPin);
router.put("/me",        setMyPin);
router.delete("/me",     removeMyPin);
router.get("/",          canManage, listPins);
router.put("/:userId/branches", canManage, setUserBranches);
router.put("/:userId",   canManage, setUserPin);
router.delete("/:userId", canManage, removeUserPin);

export default router;
