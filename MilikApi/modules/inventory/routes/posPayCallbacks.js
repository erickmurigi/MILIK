import express from "express";
import { safaricomIPWhitelist } from "../../../utils/ipWhiteList.js";
import { handlePosStkCallback } from "../controllers/posMpesaController.js";

// No login — Safaricom calls this directly, so only Safaricom's addresses get in.
// Mounted at /api/pos/pay: Safaricom refuses callback URLs containing the word "mpesa".
const router = express.Router();
router.post("/stk-callback/:businessId", safaricomIPWhitelist, handlePosStkCallback);

export default router;
