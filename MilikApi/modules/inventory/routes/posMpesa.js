import express from "express";
import { verifyUser, requireCompanyModule } from "../../../controllers/verifyToken.js";
import { requirePosRight } from "../services/posPins.js";
import { requestMpesaPrompt, getMpesaPrompt, listUnclaimedMpesa } from "../controllers/posMpesaController.js";

// M-Pesa prompt at the till: whoever may sell at the till (the PIN cashier when one is signed in).
const router = express.Router();
router.use(verifyUser, requireCompanyModule("inventory"));
const canSell = requirePosRight("pos-terminal", "sell");

router.post("/",          canSell, requestMpesaPrompt);
router.get("/unclaimed",  canSell, listUnclaimedMpesa);
router.get("/:id",        canSell, getMpesaPrompt);

export default router;
