import { createError } from "../../../utils/error.js";
import SaleListing from "../models/SaleListing.js";
import SaleOffer from "../models/SaleOffer.js";
import SaleSettings from "../models/SaleSettings.js";

// One rule for every place a selling price is set (offer accept, new deal, deal edit): a price below
// the unit's approved selling price by more than the company's free-discount allowance needs a
// manager's approval on the offer first. An approval covers the price it was given at and anything
// higher; a later, lower price needs a fresh approval.

const listingFloor = (listing) =>
  listing?.approvedPrice != null ? Number(listing.approvedPrice) : Number(listing?.askingPrice || 0);

export const approvalCoversAmount = (offer, amount) =>
  Boolean(offer?.discountApprovedAt) &&
  (offer.discountApprovedAmount == null || Number(amount) >= Number(offer.discountApprovedAmount) - 0.005);

export const discountProblem = async ({ business, listingId, amount, offer = null }) => {
  const listing = await SaleListing.findOne({ _id: listingId, business }).select("askingPrice approvedPrice").lean();
  const floor = listingFloor(listing);
  const price = Number(amount);
  if (!(floor > 0) || !Number.isFinite(price)) return null;
  const discountPct = Math.max(0, ((floor - price) / floor) * 100);
  if (discountPct <= 0.005) return null;
  const settings = await SaleSettings.findOne({ business }).select("maxUnapprovedDiscountPercent").lean();
  if (discountPct <= (settings?.maxUnapprovedDiscountPercent ?? 0)) return null;
  if (approvalCoversAmount(offer, price)) return null;
  return `This price is Ksh ${Math.round(floor - price).toLocaleString()} (${discountPct.toFixed(1)}%) below the approved selling price — `
    + (offer?.discountApprovedAt
      ? `the discount approved on the offer was for Ksh ${Math.round(Number(offer.discountApprovedAmount)).toLocaleString()}, so this lower price needs a new approval`
      : "it needs management approval on the offer first");
};

export const assertDiscountApproved = async ({ business, listingId, amount, offerId = null, offer = null }) => {
  const source = offer?.discountApprovedAt !== undefined || !offerId
    ? offer
    : await SaleOffer.findOne({ _id: offerId, business }).select("discountApprovedAt discountApprovedAmount").lean();
  const problem = await discountProblem({ business, listingId, amount, offer: source });
  if (problem) throw createError(400, problem);
};
