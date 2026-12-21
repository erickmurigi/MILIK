import SaleOffer from "../models/SaleOffer.js";
import SaleDeal from "../models/SaleDeal.js";
import SaleSettings from "../models/SaleSettings.js";
import { logAuditEvent } from "../../../utils/auditLogger.js";
import { freeListingAfterOfferEnds } from "./offerListing.js";

const DAY_MS = 86_400_000;
const NAIROBI_OFFSET_MS = 3 * 3_600_000;
const SYSTEM_ACTOR = { name: "Milik (automatic)", email: "" };

// Start of "today" in Nairobi, as a UTC instant. An expiry date of 31 Jan (stored 31 Jan 00:00 UTC) is
// still good all of 31 Jan and lapses from 1 Feb.
export const startOfTodayNairobi = (now = new Date()) =>
  new Date(Math.floor((now.getTime() + NAIROBI_OFFSET_MS) / DAY_MS) * DAY_MS - NAIROBI_OFFSET_MS);

const fmt = (d) => new Date(d).toISOString().slice(0, 10);

/**
 * Expires one company's lapsed offers:
 *  - accepted offers whose reservation expiry date has passed (no live sale, no cancellation waiting)
 *  - pending / negotiating offers whose valid-until date has passed
 * The offer becomes "expired" and the unit is freed. A held reservation fee stays "held", so a manager
 * still decides whether it is refunded or kept. Each offer moves with a compare-and-set on its status,
 * so a manager acting at the same moment always wins.
 */
export const expireOffersForBusiness = async (business, now = new Date()) => {
  const cutoff = startOfTodayNairobi(now);
  const [reservations, openOffers] = await Promise.all([
    SaleOffer.find({
      business, status: "accepted",
      reservationExpiryDate: { $ne: null, $lt: cutoff },
      "cancellationRequest.decision": { $ne: "pending" },
    }).select("_id offerNumber listing status reservationExpiryDate reservationAmount reservationReleaseStatus").lean(),
    SaleOffer.find({
      business, status: { $in: ["pending", "negotiating"] },
      validityDate: { $ne: null, $lt: cutoff },
    }).select("_id offerNumber listing status validityDate").lean(),
  ]);
  if (!reservations.length && !openOffers.length) return { business: String(business), reservations: 0, offers: 0 };

  // A reservation that already became a sale is never expired (the sale governs the unit now).
  const withSale = reservations.length
    ? new Set((await SaleDeal.distinct("offer", {
      business, offer: { $in: reservations.map((o) => o._id) }, status: { $ne: "cancelled" },
    })).map(String))
    : new Set();

  let expiredReservations = 0;
  let expiredOffers = 0;
  const expireOne = async (offer, isReservation) => {
    // Re-checked per offer: a sale made from this offer since the batch query above keeps it alive
    if (isReservation && await SaleDeal.exists({ business, offer: offer._id, status: { $ne: "cancelled" } })) return;
    const moved = await SaleOffer.updateOne(
      { _id: offer._id, business, status: offer.status, ...(isReservation ? { "cancellationRequest.decision": { $ne: "pending" } } : {}) },
      { $set: { status: "expired", expiredAutomaticallyAt: now } },
    );
    if (!moved.modifiedCount) return;
    await freeListingAfterOfferEnds(business, offer);
    const feeHeld = isReservation && offer.reservationAmount > 0 && offer.reservationReleaseStatus === "held";
    await logAuditEvent({
      company: business, actor: SYSTEM_ACTOR,
      action: isReservation ? "propertySale.offers.reservation_expired" : "propertySale.offers.expired",
      category: "propertySale", severity: isReservation ? "important" : "info",
      targetType: "SaleOffer", targetId: offer._id, targetName: offer.offerNumber,
      message: isReservation
        ? `Reservation ${offer.offerNumber} expired on ${fmt(offer.reservationExpiryDate)}; unit released${feeHeld ? ". Reservation fee still held: decide refund or keep" : ""}`
        : `Offer ${offer.offerNumber} expired (valid until ${fmt(offer.validityDate)})`,
      changes: [{ field: "status", from: offer.status, to: "expired" }],
    });
    if (isReservation) expiredReservations += 1; else expiredOffers += 1;
  };

  for (const offer of reservations) {
    if (!withSale.has(String(offer._id))) await expireOne(offer, true);
  }
  for (const offer of openOffers) await expireOne(offer, false);
  return { business: String(business), reservations: expiredReservations, offers: expiredOffers };
};

// Every company that switched automatic expiry on. One company's failure never stops the others.
export const processAllOfferExpiries = async (now = new Date()) => {
  const businesses = await SaleSettings.distinct("business", { autoExpireOffers: true });
  const results = [];
  for (const business of businesses) {
    try {
      results.push(await expireOffersForBusiness(business, now));
    } catch (err) {
      console.error(`[PS OfferExpiry] ${business}:`, err?.message || err);
      results.push({ business: String(business), error: err?.message || String(err) });
    }
  }
  return results;
};

// Default reservation expiry for a newly accepted offer: today + the company's reservation days (null if 0).
export const defaultReservationExpiry = async (business, now = new Date()) => {
  const settings = await SaleSettings.findOne({ business }).select("reservationDays").lean();
  const days = Number(settings?.reservationDays || 0);
  if (!days) return null;
  return new Date(startOfTodayNairobi(now).getTime() + NAIROBI_OFFSET_MS + days * DAY_MS);
};
