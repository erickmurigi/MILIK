import express from "express";
import { registerPushToken, unregisterPushToken, testPush } from "../controllers/pushTokenController.js";
import { verifyUser } from "../controllers/verifyToken.js";

const router = express.Router();

router.post("/register", verifyUser, registerPushToken);
// No sign-in needed: a phone must be able to stop notifications after its session has expired. The
// device token is the proof, as only that phone and this server know it.
router.post("/unregister", unregisterPushToken);
router.post("/test", verifyUser, testPush);

export default router;
