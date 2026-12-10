import { createError } from "../../../utils/error.js";
import { logAuditEvent, diffFields } from "../../../utils/auditLogger.js";
import { enforceDifferentApprover } from "../../../utils/approvalControls.js";
import SaleOffer from "../models/SaleOffer.js";
import SaleListing from "../models/SaleListing.js";
import SaleDeal from "../models/SaleDeal.js";
import SaleBuyer from "../models/SaleBuyer.js";
import SaleAgent from "../models/SaleAgent.js";
import SaleSettings from "../models/SaleSettings.js";
import { currentUserId, escapeRegex, generateSequentialNumber, resolveActiveBusinessId } from "../services/businessScope.js";
import { agentFilter, canAccessBuyer } from "../middleware/agentScope.js";
import { ownListingIds } from "../middleware/advocateScope.js";
import { andInto } from "../services/saleSearch.js";
import { applyAdditionalCharges } from "../services/chargeTypes.js";
import { effectiveListingPrice } from "./listingsController.js";

const populateOffer = (query) =>
  query
    .populate("listing", "title listingNumber unitNumber propertyType askingPrice approvedPrice location status size grossArea monthlyServiceCharge")
    .populate("buyer", "fullName buyerNumber phone email")
    .populate("agent", "fullName agentNumber phone");

const sanitizeOfferBody = (body) => {
  const out = { ...body };
  if ("agent" in out)              out.agent              = out.agent || null;
  if ("offerAmount" in out)        out.offerAmount        = out.offerAmount        !== "" && out.offerAmount        != null ? Number(out.offerAmount)        : 0;
  if ("counterOfferAmount" in out) out.counterOfferAmount = out.counterOfferAmount !== "" && out.counterOfferAmount != null ? Number(out.counterOfferAmount) : null;
  if ("offerDate" in out)          out.offerDate          = out.offerDate   || null;
  if ("validityDate" in out)       out.validityDate       = out.validityDate || null;
  // additionalCharges needs an async lookup against SaleSettings — handled separately by callers via
  // applyAdditionalCharges, not here, so this function can stay sync like every other field above.
  delete out.additionalCharges;
  // Reservation release is only ever changed through releaseReservation's own approval-gated
  // endpoint, never a plain field update.
  delete out.reservationReleaseStatus;
  delete out.reservationReleasedBy;
  delete out.reservationReleasedAt;
  // Discount approval is only ever set through approveOfferDiscount's own gated endpoint.
  delete out.discountApprovedBy;
  delete out.discountApprovedAt;
  delete out.discountApprovedReason;
  // reservationDate is only ever auto-stamped on the pending/negotiating -> accepted transition
  // (see updateOfferStatus) — never a plain field update.
  delete out.reservationDate;
  if ("reservationAmount" in out) out.reservationAmount = out.reservationAmount !== "" && out.reservationAmount != null ? Number(out.reservationAmount) : 0;
  if ("reservationExpiryDate" in out) out.reservationExpiryDate = out.reservationExpiryDate || null;
  if ("specialConditions" in out) out.specialConditions = String(out.specialConditions ?? "").trim();
  return out;
};

export const listOffers = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const { search = "", status = "", listingId = "", buyerId = "" } = req.query;
    const page = Math.max(Number(req.query.page || 1), 1);
    const limit = Math.min(Math.max(Number(req.query.limit || 50), 1), 200);
    const filter = { business, ...agentFilter(req) };
    // "pending,negotiating" = open offers (what the dashboard counts)
    if (status) filter.status = status.includes(",") ? { $in: status.split(",").map((x) => x.trim()).filter(Boolean) } : status;
    if (listingId) filter.listing = listingId;
    if (buyerId) filter.buyer = buyerId;
    if (search.trim()) {
      const rx = new RegExp(escapeRegex(search.trim()), "i");
      filter.$or = [{ offerNumber: rx }];
    }
    // advocate-scoped user (mandatory, ungated) can only see offers on listings they're the default for —
    // offers predate deal creation, so there's no deal-level override to honor yet
    if (req.saleAdvocateId) andInto(filter, { listing: { $in: await ownListingIds(req, business) } });
    const [offers, total] = await Promise.all([
      populateOffer(SaleOffer.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit)).lean(),
      SaleOffer.countDocuments(filter),
    ]);
    res.status(200).json({ data: offers, total, page, pages: Math.ceil(total / limit) });
  } catch (err) {
    next(err);
  }
};

export const getOffer = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const filter = { _id: req.params.id, business, ...agentFilter(req) };
    if (req.saleAdvocateId) andInto(filter, { listing: { $in: await ownListingIds(req, business) } });
    const offer = await populateOffer(SaleOffer.findOne(filter)).lean();
    if (!offer) return next(createError(404, "Offer not found"));
    res.status(200).json(offer);
  } catch (err) {
    next(err);
  }
};

export const createOffer = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const body = sanitizeOfferBody(req.body);
    // Scoped agents always create offers for themselves
    if (req.saleAgentId) body.agent = req.saleAgentId;

    const chargesError = await applyAdditionalCharges(body, req.body?.additionalCharges, business);
    if (chargesError) return next(createError(400, chargesError));

    const [listing, buyer, agent] = await Promise.all([
      SaleListing.findOne({ _id: body.listing, business }).lean(),
      SaleBuyer.findOne({ _id: body.buyer, business }).lean(),
      body.agent ? SaleAgent.findOne({ _id: body.agent, business, status: "active" }).lean() : Promise.resolve(null),
    ]);
    if (!listing) return next(createError(400, "Listing not found"));
    if (!["available", "reserved"].includes(listing.status)) {
      return next(createError(400, `Cannot create an offer on a listing that is ${listing.status}`));
    }
    if (!buyer) return next(createError(400, "Buyer not found"));
    // A sales agent can only make offers for their own customers (else they could read another agent's
    // buyer back through the offer). Same message as a missing buyer, so ids can't be probed.
    if (!(await canAccessBuyer(req, business, buyer._id))) return next(createError(400, "Buyer not found"));
    if (body.agent && !agent) return next(createError(400, "Agent not found or inactive"));

    const offerNumber = await generateSequentialNumber(SaleOffer, business, "OFR");
    const offer = await SaleOffer.create({
      ...body,
      business,
      offerNumber,
      createdBy: userId,
      updatedBy: userId,
    });

    if (listing.status === "available") {
      await SaleListing.findByIdAndUpdate(listing._id, { status: "reserved" });
    }

    const populated = await populateOffer(SaleOffer.findById(offer._id)).lean();
    res.status(201).json(populated);
  } catch (err) {
    next(err);
  }
};

export const updateOffer = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const { business: _b, offerNumber: _n, createdBy: _c, listing: _l, buyer: _by, status: _s, ...rawUpdates } = req.body;
    const updates = sanitizeOfferBody(rawUpdates);
    // A scoped agent cannot hand their offer to someone else
    if (req.saleAgentId) delete updates.agent;

    const chargesError = await applyAdditionalCharges(updates, rawUpdates.additionalCharges, business);
    if (chargesError) return next(createError(400, chargesError));

    const updateOfferFilter = { _id: req.params.id, business, ...agentFilter(req) };
    if (req.saleAdvocateId) andInto(updateOfferFilter, { listing: { $in: await ownListingIds(req, business) } });
    const offer = await populateOffer(
      SaleOffer.findOneAndUpdate(
        updateOfferFilter,
        { ...updates, updatedBy: userId },
        { new: true, runValidators: true }
      )
    ).lean();
    if (!offer) return next(createError(404, "Offer not found"));
    res.status(200).json(offer);
  } catch (err) {
    next(err);
  }
};

// Offer state machine: terminal statuses are rejected, expired, withdrawn (no transitions out)
const OFFER_TRANSITIONS = {
  pending:     ["negotiating", "accepted", "rejected", "expired", "withdrawn"],
  negotiating: ["accepted", "rejected", "expired", "withdrawn"],
  accepted:    ["withdrawn"],  // back-out only; deal cancellation handles the normal reversal
  rejected:    [],
  expired:     [],
  withdrawn:   [],
};

// A listing can carry only one live "accepted" claim at a time. The claim is an atomic
// compare-and-set on SaleListing.acceptedOffer (status available|reserved + acceptedOffer null), so two
// concurrent accepts can never both win. Accepting parks the listing as "reserved" (NOT under_contract):
// createDealFromOffer / createDeal reject under_contract listings and are the ones that move it there.
const isAcceptedClaimLive = async (business, offerId) => {
  const accepted = await SaleOffer.exists({ _id: offerId, business, status: "accepted" });
  if (!accepted) return false;
  const deals = await SaleDeal.find({ business, offer: offerId }).select("status").lean();
  // accepted with no deal yet, or with a non-cancelled deal => still live
  return deals.length === 0 || deals.some((d) => d.status !== "cancelled");
};

const claimListingForOffer = async (business, listingId, offerId) => {
  const claim = () =>
    SaleListing.findOneAndUpdate(
      { _id: listingId, business, status: { $in: ["available", "reserved"] }, acceptedOffer: null },
      { $set: { status: "reserved", acceptedOffer: offerId } },
      { new: false }
    ).select("status").lean();

  let previous = await claim();
  if (previous) return { previousStatus: previous.status };

  const current = await SaleListing.findOne({ _id: listingId, business }).select("status acceptedOffer").lean();
  if (!current) return { error: createError(400, "Listing not found") };
  if (!["available", "reserved"].includes(current.status)) {
    return { error: createError(409, `Cannot accept this offer — the listing is already ${current.status.replace("_", " ")}`) };
  }
  if (current.acceptedOffer) {
    if (await isAcceptedClaimLive(business, current.acceptedOffer)) {
      return { error: createError(409, "Another offer has already been accepted for this listing") };
    }
    // Stale pointer (offer withdrawn/rejected or its deal was cancelled) — clear it and retry once
    await SaleListing.updateOne({ _id: listingId, business, acceptedOffer: current.acceptedOffer }, { $set: { acceptedOffer: null } });
    previous = await claim();
    if (previous) return { previousStatus: previous.status };
  }
  return { error: createError(409, "The listing was changed by another request — please refresh and try again") };
};

const releaseListingClaim = (business, listingId, offerId, previousStatus) =>
  SaleListing.updateOne(
    { _id: listingId, business, acceptedOffer: offerId, status: "reserved" },
    { $set: { acceptedOffer: null, status: previousStatus } }
  );

export const updateOfferStatus = async (req, res, next) => {
  let claim = null;
  let existingOffer = null;
  let business = null;
  try {
    business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const { status, counterOfferAmount, negotiationNotes, reservationAmount, reservationExpiryDate, reservationPaymentStatus, specialConditions } = req.body;

    const statusAdvocateScope = req.saleAdvocateId ? { listing: { $in: await ownListingIds(req, business) } } : null;
    const existingFilter = { _id: req.params.id, business, ...agentFilter(req) };
    if (statusAdvocateScope) andInto(existingFilter, statusAdvocateScope);
    existingOffer = await SaleOffer.findOne(existingFilter).lean();
    if (!existingOffer) return next(createError(404, "Offer not found"));

    const allowed = OFFER_TRANSITIONS[existingOffer.status] ?? [];
    if (!allowed.includes(status)) {
      return next(createError(400, `Cannot transition offer from "${existingOffer.status}" to "${status}"`));
    }

    const update = { status, updatedBy: userId };
    if (counterOfferAmount !== undefined && counterOfferAmount !== "") {
      if (counterOfferAmount === null) {
        update.counterOfferAmount = null;
      } else {
        const amount = typeof counterOfferAmount === "number" || typeof counterOfferAmount === "string" ? Number(counterOfferAmount) : NaN;
        if (!Number.isFinite(amount) || amount < 0) {
          return next(createError(400, "Counter offer amount must be a valid non-negative number"));
        }
        update.counterOfferAmount = amount;
      }
    }
    if (negotiationNotes !== undefined) update.negotiationNotes = negotiationNotes;
    // Only meaningful alongside an "accepted" transition, but not restricted to it — e.g. correcting
    // a reservation amount shortly after acceptance, before a deal exists.
    if (reservationAmount !== undefined && reservationAmount !== "") update.reservationAmount = Number(reservationAmount) || 0;
    if (reservationExpiryDate !== undefined) update.reservationExpiryDate = reservationExpiryDate || null;
    if (reservationPaymentStatus !== undefined) {
      if (!["pending", "paid"].includes(reservationPaymentStatus)) {
        return next(createError(400, 'reservationPaymentStatus must be "pending" or "paid"'));
      }
      update.reservationPaymentStatus = reservationPaymentStatus;
    }
    if (specialConditions !== undefined) update.specialConditions = String(specialConditions ?? "").trim();
    // The reservation begins the moment this offer is first accepted — stamped once, never moved
    // by a later correction (e.g. a reservationAmount edit after the fact, or re-accepting after
    // a withdrawn back-out) unless it was never set in the first place.
    if (status === "accepted" && !existingOffer.reservationDate) update.reservationDate = new Date();

    // Backing out of an accepted offer is blocked once a live deal exists — the deal must be cancelled first.
    if (existingOffer.status === "accepted" && status === "withdrawn") {
      const liveDeal = await SaleDeal.exists({ business, offer: existingOffer._id, status: { $ne: "cancelled" } });
      if (liveDeal) {
        return next(createError(400, "This offer has a deal linked to it — cancel the deal first before withdrawing the offer"));
      }
    }

    // Accepting: gate on the discount, then atomically claim the listing so only one offer per
    // listing can be accepted. Evaluated against whichever amount will actually bind once this
    // same request's own counterOfferAmount (if any) is applied, not just the pre-request value.
    if (status === "accepted") {
      const effectiveAmount = (update.counterOfferAmount !== undefined ? update.counterOfferAmount : existingOffer.counterOfferAmount) ?? existingOffer.offerAmount;
      const listingForPrice = await SaleListing.findOne({ _id: existingOffer.listing, business }).select("askingPrice approvedPrice").lean();
      const floorPrice = effectiveListingPrice(listingForPrice);
      const discountPct = floorPrice > 0 ? Math.max(0, ((floorPrice - effectiveAmount) / floorPrice) * 100) : 0;
      if (discountPct > 0.005 && !existingOffer.discountApprovedAt) {
        const settings = await SaleSettings.findOne({ business }).select("maxUnapprovedDiscountPercent").lean();
        const threshold = settings?.maxUnapprovedDiscountPercent ?? 0;
        if (discountPct > threshold) {
          return next(createError(400, `This offer is Ksh ${Math.round(floorPrice - effectiveAmount).toLocaleString()} (${discountPct.toFixed(1)}%) below the approved selling price — it needs management approval before it can be accepted`));
        }
      }
    }

    // Accepting: atomically claim the listing so only one offer per listing can be accepted.
    if (status === "accepted") {
      const result = await claimListingForOffer(business, existingOffer.listing, existingOffer._id);
      if (result.error) return next(result.error);
      claim = result;
    }

    // Compare-and-set on the current status so a concurrent transition can't be silently overwritten
    const casFilter = { _id: req.params.id, business, ...agentFilter(req), status: existingOffer.status };
    if (statusAdvocateScope) andInto(casFilter, statusAdvocateScope);
    const offer = await SaleOffer.findOneAndUpdate(
      casFilter,
      update,
      { new: true }
    ).populate("listing buyer agent").lean();

    if (!offer) {
      if (claim) await releaseListingClaim(business, existingOffer.listing, existingOffer._id, claim.previousStatus);
      claim = null;
      return next(createError(409, "Offer was changed by another request — please refresh and try again"));
    }

    if (claim) {
      try {
        // The accepted offer wins: every other open offer on this listing is rejected.
        await SaleOffer.updateMany(
          { business, listing: existingOffer.listing, _id: { $ne: offer._id }, status: { $in: ["pending", "negotiating"] } },
          { $set: { status: "rejected", updatedBy: userId } }
        );
      } catch (err) {
        await SaleOffer.updateOne({ _id: offer._id, business }, { $set: { status: existingOffer.status } });
        await releaseListingClaim(business, existingOffer.listing, existingOffer._id, claim.previousStatus);
        claim = null;
        throw err;
      }
    }

    if (["rejected", "expired", "withdrawn"].includes(status)) {
      // Release this offer's claim on the listing if it held one
      if (existingOffer.status === "accepted") {
        await SaleListing.updateOne(
          { _id: existingOffer.listing, business, acceptedOffer: existingOffer._id },
          { $set: { acceptedOffer: null } }
        );
      }
      const otherActive = await SaleOffer.exists({
        business,
        listing: existingOffer.listing,
        _id: { $ne: offer._id },
        status: { $in: ["pending", "negotiating", "accepted"] },
      });
      if (!otherActive) {
        // Only reopen a listing that is merely reserved — never one that is under contract / sold
        await SaleListing.findOneAndUpdate(
          { _id: existingOffer.listing, business, status: "reserved" },
          { status: "available" }
        );
      }
    }

    res.status(200).json(offer);
  } catch (err) {
    if (claim) {
      // Unexpected failure after the listing was claimed — hand the claim back
      try { await releaseListingClaim(business, existingOffer.listing, existingOffer._id, claim.previousStatus); } catch { /* best effort */ }
    }
    next(err);
  }
};

export const deleteOffer = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const deleteOfferFilter = { _id: req.params.id, business, ...agentFilter(req) };
    if (req.saleAdvocateId) andInto(deleteOfferFilter, { listing: { $in: await ownListingIds(req, business) } });
    const offer = await SaleOffer.findOne(deleteOfferFilter);
    if (!offer) return next(createError(404, "Offer not found"));
    if (offer.status === "accepted") return next(createError(400, "Cannot delete an accepted offer — cancel the deal instead"));

    const listingId = offer.listing;
    await offer.deleteOne();

    // Restore listing to available if no other active offers remain
    const otherActive = await SaleOffer.findOne({
      business,
      listing: listingId,
      status: { $in: ["pending", "negotiating", "accepted"] },
    });
    if (!otherActive) {
      await SaleListing.findOneAndUpdate(
        { _id: listingId, business, status: "reserved" },
        { status: "available" }
      );
    }

    res.status(200).json({ message: "Offer deleted" });
  } catch (err) {
    next(err);
  }
};

// A reservation (reservationAmount/reservationExpiryDate on an accepted offer) can only move
// "held" -> "released" or "held" -> "forfeited" once, through this dedicated action (same
// "sale-offers"/"update" permission as accept/reject/withdraw already use) — never a plain field
// edit via updateOffer. Does
// NOT touch the offer's own status or the listing claim; that's still governed entirely by
// updateOfferStatus, exactly as before this field existed.
export const releaseReservation = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const { outcome } = req.body; // "released" | "forfeited"
    if (!["released", "forfeited"].includes(outcome)) {
      return next(createError(400, 'outcome must be "released" or "forfeited"'));
    }
    const filter = { _id: req.params.id, business, ...agentFilter(req), reservationReleaseStatus: "held" };
    if (req.saleAdvocateId) andInto(filter, { listing: { $in: await ownListingIds(req, business) } });
    const offer = await populateOffer(
      SaleOffer.findOneAndUpdate(
        filter,
        { reservationReleaseStatus: outcome, reservationReleasedBy: userId, reservationReleasedAt: new Date(), updatedBy: userId },
        { new: true }
      )
    ).lean();
    if (!offer) return next(createError(404, "Offer not found, or its reservation was already released/forfeited"));
    res.status(200).json(offer);
  } catch (err) {
    next(err);
  }
};

// Approves the discount on a pending/negotiating offer so it can then be accepted — a separate,
// elevated-permission step, never reachable through the generic updateOffer body. Does not itself
// accept the offer; it only clears the gate updateOfferStatus checks on the accept transition.
export const approveOfferDiscount = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const { reason } = req.body;

    const filter = { _id: req.params.id, business, ...agentFilter(req) };
    if (req.saleAdvocateId) andInto(filter, { listing: { $in: await ownListingIds(req, business) } });
    const offer = await SaleOffer.findOne(filter);
    if (!offer) return next(createError(404, "Offer not found"));
    if (!["pending", "negotiating"].includes(offer.status)) {
      return next(createError(400, `Cannot approve a discount on an offer that is already ${offer.status}`));
    }
    const selfApproval = await enforceDifferentApprover({
      req,
      companyId: business,
      approverId: userId,
      preparerIds: [offer.createdBy],
      documentLabel: "offer",
      message: "You prepared this offer, so a different person must approve its discount.",
      targetType: "SaleOffer",
      targetId: offer._id,
      targetName: offer.offerNumber,
    });

    const before = { discountApprovedAt: offer.discountApprovedAt };
    offer.discountApprovedBy = userId;
    offer.discountApprovedAt = new Date();
    offer.discountApprovedReason = String(reason || "").trim();
    offer.updatedBy = userId;
    await offer.save();

    await logAuditEvent({
      req, company: business,
      action: "propertySale.offers.approve_discount",
      category: "propertySale",
      severity: "critical",
      targetType: "SaleOffer",
      targetId: offer._id,
      targetName: offer.offerNumber,
      message: `Approved discounted price on offer ${offer.offerNumber}`,
      changes: diffFields(before, { discountApprovedAt: offer.discountApprovedAt }, ["discountApprovedAt"]),
      metadata: { reason: offer.discountApprovedReason, selfApproved: selfApproval.selfApproved },
    });

    const populated = await populateOffer(SaleOffer.findById(offer._id)).lean();
    res.status(200).json(populated);
  } catch (err) {
    next(err);
  }
};

// Edits the reservation details on an already-accepted offer — reservationAmount/Expiry/PaymentStatus
// and specialConditions. Deliberately separate from updateOfferStatus: "accepted" has no transition to
// itself (OFFER_TRANSITIONS), so once an offer is accepted there was no way to later record that the
// reservation payment arrived, extend an expiry, or amend a condition — this endpoint exists purely to
// close that gap, and never changes the offer's status.
export const updateOfferReservation = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const { reservationAmount, reservationExpiryDate, reservationPaymentStatus, specialConditions } = req.body;

    const filter = { _id: req.params.id, business, ...agentFilter(req) };
    if (req.saleAdvocateId) andInto(filter, { listing: { $in: await ownListingIds(req, business) } });
    const offer = await SaleOffer.findOne(filter);
    if (!offer) return next(createError(404, "Offer not found"));
    if (offer.status !== "accepted") {
      return next(createError(400, `Reservation details can only be edited on an accepted offer (this one is ${offer.status})`));
    }

    const before = {
      reservationAmount: offer.reservationAmount, reservationExpiryDate: offer.reservationExpiryDate,
      reservationPaymentStatus: offer.reservationPaymentStatus, specialConditions: offer.specialConditions,
    };
    if (reservationAmount !== undefined) offer.reservationAmount = Number(reservationAmount) || 0;
    if (reservationExpiryDate !== undefined) offer.reservationExpiryDate = reservationExpiryDate || null;
    if (reservationPaymentStatus !== undefined) {
      if (!["pending", "paid"].includes(reservationPaymentStatus)) {
        return next(createError(400, 'reservationPaymentStatus must be "pending" or "paid"'));
      }
      offer.reservationPaymentStatus = reservationPaymentStatus;
    }
    if (specialConditions !== undefined) offer.specialConditions = String(specialConditions ?? "").trim();
    offer.updatedBy = userId;
    await offer.save();

    await logAuditEvent({
      req, company: business,
      action: "propertySale.offers.update_reservation",
      category: "propertySale",
      severity: "normal",
      targetType: "SaleOffer",
      targetId: offer._id,
      targetName: offer.offerNumber,
      message: `Updated reservation details on offer ${offer.offerNumber}`,
      changes: diffFields(before, {
        reservationAmount: offer.reservationAmount, reservationExpiryDate: offer.reservationExpiryDate,
        reservationPaymentStatus: offer.reservationPaymentStatus, specialConditions: offer.specialConditions,
      }, ["reservationAmount", "reservationExpiryDate", "reservationPaymentStatus", "specialConditions"]),
    });

    const populated = await populateOffer(SaleOffer.findById(offer._id)).lean();
    res.status(200).json(populated);
  } catch (err) {
    next(err);
  }
};
