import SaleOffer from "../models/SaleOffer.js";
import SaleListing from "../models/SaleListing.js";

// Only an accepted offer reserves a unit. Pending or negotiating offers leave it Available, so the
// sales board never looks fuller than it is.
export const RESERVING_OFFER_STATUSES = ["accepted"];

// After an offer stops being live (rejected, expired, withdrawn, deleted): drop its claim on the unit,
// and reopen the unit if no other accepted offer holds it. Never touches a unit that is under contract or sold.
export const freeListingAfterOfferEnds = async (business, offer) => {
  if (offer.status === "accepted") {
    await SaleListing.updateOne({ _id: offer.listing, business, acceptedOffer: offer._id }, { $set: { acceptedOffer: null } });
  }
  const otherHolding = await SaleOffer.exists({
    business, listing: offer.listing, _id: { $ne: offer._id }, status: { $in: RESERVING_OFFER_STATUSES },
  });
  if (!otherHolding) {
    await SaleListing.findOneAndUpdate({ _id: offer.listing, business, status: "reserved" }, { status: "available" });
  }
};
