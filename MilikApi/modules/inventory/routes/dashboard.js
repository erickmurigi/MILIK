import express from "express";
import { verifyUser, requireCompanyModule, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import { getDashboard } from "../controllers/dashboardController.js";

const router = express.Router();
router.use(verifyUser, requireCompanyModule("inventory"));
router.get("/", requireCompanyPermission("inv-dashboard", "view", "inventory"), getDashboard);

export default router;
