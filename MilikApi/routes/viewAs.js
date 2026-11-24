// Support "view as user" — Milik admins only. See startViewAs in controllers/authController.js.
import express from "express";
import { verifyUser } from "../controllers/verifyToken.js";
import { startViewAs, endViewAs } from "../controllers/authController.js";
import { isSystemAdminUser } from "../utils/permissionControl.js";
import { createError } from "../utils/error.js";
import { requireStepUp } from "../services/adminTwoFactorService.js";

const router = express.Router();

const requireMilikAdmin = (req, _res, next) =>
  isSystemAdminUser(req.user) ? next() : next(createError(403, "Only Milik admins can view as a user"));

router.post("/start", verifyUser, requireMilikAdmin, requireStepUp, startViewAs);
router.post("/end", verifyUser, endViewAs);

export default router;
