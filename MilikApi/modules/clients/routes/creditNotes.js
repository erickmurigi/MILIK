import express from "express";
import { verifyUser, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import { validateParamId } from "../middleware/validateObjectId.js";
import { listNotes, getNote, reverseNote, getNotePdf, raiseLateInterest } from "../controllers/creditNotesController.js";

// Credit/debit notes are created from the invoice (POST /api/clients/invoices/:id/credit-notes |
// /debit-notes); this router lists, reads, prints and reverses them.
const router = express.Router();
router.use(verifyUser);

const can = (action) => requireCompanyPermission("clientCreditNotes", action, "clients");

router.get("/",                              can("view"), listNotes);
router.post("/late-interest", can("create"), raiseLateInterest);
router.get("/:id",         validateParamId(), can("view"), getNote);
router.get("/:id/pdf",     validateParamId(), can("view"), getNotePdf);
router.post("/:id/reverse", validateParamId(), requireCompanyPermission("clientCreditNotes", "reverse", "clients"), reverseNote);

export default router;
