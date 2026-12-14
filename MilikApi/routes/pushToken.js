import express from "express";
import { registerPushToken, unregisterPushToken, testPush } from "../controllers/pushTokenController.js";
import { verifyUser } from "../controllers/verifyToken.js";

const router = express.Router();

router.post("/register", verifyUser, registerPushToken);
router.post("/unregister", verifyUser, unregisterPushToken);
router.post("/test", verifyUser, testPush);

export default router;
