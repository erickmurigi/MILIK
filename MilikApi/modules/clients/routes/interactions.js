import express from "express";
import { verifyUser, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import { validateParamId } from "../middleware/validateObjectId.js";
import {
  listInteractions,
  createInteraction,
  deleteInteraction,
} from "../controllers/interactionsController.js";

const router = express.Router();

router.use(verifyUser);
const can = (action) => requireCompanyPermission("clientInteractions", action, "clients");

router.get("/",                            can("view"), listInteractions);
router.post("/",                           can("create"), createInteraction);
router.delete("/:id", validateParamId(),   can("delete"), deleteInteraction);

export default router;
