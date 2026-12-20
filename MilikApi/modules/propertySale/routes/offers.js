import express from "express";
import { verifyUser, requireCompanyModule, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import { attachAgentScope } from "../middleware/agentScope.js";
import { attachAdvocateScope } from "../middleware/advocateScope.js";
import { approveOfferDiscount, createOffer, decideReservationCancellation, deleteOffer, getOffer, listOffers, releaseReservation, requestReservationCancellation, updateOffer, updateOfferReservation, updateOfferStatus } from "../controllers/offersController.js";

const router = express.Router();

router.use(verifyUser, requireCompanyModule("propertySale"), attachAgentScope, attachAdvocateScope);
router.get("/", requireCompanyPermission("sale-offers", "view", "propertySale"), listOffers);
router.get("/:id", requireCompanyPermission("sale-offers", "view", "propertySale"), getOffer);
router.post("/", requireCompanyPermission("sale-offers", "create", "propertySale"), createOffer);
router.put("/:id", requireCompanyPermission("sale-offers", "update", "propertySale"), updateOffer);
router.patch("/:id/status", requireCompanyPermission("sale-offers", "update", "propertySale"), updateOfferStatus);
// Same permission level as updateOfferStatus (accept/reject/withdraw already just require "update" —
// releasing a reservation is no more sensitive than those transitions already are).
router.patch("/:id/reservation", requireCompanyPermission("sale-offers", "update", "propertySale"), releaseReservation);
// Editing reservation amount/expiry/payment status/special conditions on an already-accepted offer —
// separate path from the release/forfeit action above, which only ever flips reservationReleaseStatus.
router.patch("/:id/reservation-details", requireCompanyPermission("sale-offers", "update", "propertySale"), updateOfferReservation);
router.patch("/:id/approve-discount", requireCompanyPermission("sale-offers", "approve", "propertySale"), approveOfferDiscount);
router.post("/:id/cancellation-request", requireCompanyPermission("sale-offers", "update", "propertySale"), requestReservationCancellation);
router.post("/:id/cancellation-decision", requireCompanyPermission("sale-offers", "approve", "propertySale"), decideReservationCancellation);
router.delete("/:id", requireCompanyPermission("sale-offers", "update", "propertySale"), deleteOffer);

export default router;
