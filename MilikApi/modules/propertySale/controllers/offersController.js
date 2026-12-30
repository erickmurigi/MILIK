import { createError } from "../../../utils/error.js";
import { auditSale, auditMoney } from "../services/saleAudit.js";
import { logAuditEvent, diffFields } from "../../../utils/auditLogger.js";
import { enforceDifferentApprover } from "../../../utils/approvalControls.js";
import SaleOffer from "../models/SaleOffer.js";
import SaleListing from "../models/SaleListing.js";
import SaleDeal from "../models/SaleDeal.js";
import SaleBuyer from "../models/SaleBuyer.js";
import SaleAgent from "../models/SaleAgent.js";
import { currentUserId, escapeRegex, generateSequentialNumber, resolveActiveBusinessId } from "../services/businessScope.js";
import { agentFilter, canAccessBuyer } from "../middleware/agentScope.js";
import { ownListingIds } from "../middleware/advocateScope.js";
import { andInto, searchWords, wordsSearchFilter } from "../services/saleSearch.js";
import { applyAdditionalCharges } from "../services/chargeTypes.js";
import { discountProblem } from "../services/discountGate.js";
import { freeListingAfterOfferEnds } from "../services/offerListing.js";
import { defaultReservationExpiry } from "../services/offerExpiryService.js";
import { attachResolvedCompany } from "../../../controllers/verifyToken.js";
import { hasCompanyActionPermission, isSystemAdminUser } from "../../../utils/permissionControl.js";
import { withSaleDateRange } from "../services/saleDateRange.js";

// sale-offers.approve is the manager right (discount approval, reservation cancellation).
const canApproveOffers = async (req) => {
  if (isSystemAdminUser(req.user)) return true;
  const company = await attachResolvedCompany(req);
  return hasCompanyActionPermission({ user: req.user, company, moduleKey: "propertySale", resource: "sale-offers", action: "approve" });
};

const populateOffer = (query) =>
  query
    .populate("listing", "title listingNumber unitNumber propertyType askingPrice approvedPrice location status size grossArea monthlyServiceCharge")
    .populate("buyer", "fullName buyerNumber phone email idNumber kraPin")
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
    const { search = "", status = "", listingId = "", buyerId = "", dateFrom = "", dateTo = "" } = req.query;
    const page = Math.max(Number(req.query.page || 1), 1);
    const limit = Math.min(Math.max(Number(req.query.limit || 50), 1), 200);
    const filter = { business, ...agentFilter(req) };
    // "pending,negotiating" = open offers (what the dashboard counts)
    if (status) filter.status = status.includes(",") ? { $in: status.split(",").map((x) => x.trim()).filter(Boolean) } : status;
    if (listingId) filter.listing = listingId;
    if (buyerId) filter.buyer = buyerId;
    withSaleDateRange(filter, "offerDate", dateFrom, dateTo);
    // Found by its number, its buyer (name / number / phone) or its property (title / number / unit / location),
    // the same way the Deals list searches: every word typed must be found, each in any of those.
    const words = searchWords(String(search));
    if (words.length) {
      const clauses = await Promise.all(words.map(async (word) => {
        const [buyerIds, listingIds] = await Promise.all([
          SaleBuyer.distinct("_id", { business, ...wordsSearchFilter(word, ["fullName", "buyerNumber", "phone", "email"], { phoneFields: ["phone"] }) }),
          SaleListing.distinct("_id", { business, ...wordsSearchFilter(word, ["title", "listingNumber", "unitNumber", "location", "town"]) }),
        ]);
        return { $or: [{ offerNumber: new RegExp(escapeRegex(word), "i") }, { buyer: { $in: buyerIds } }, { listing: { $in: listingIds } }] };
      }));
      clauses.forEach((clause) => andInto(filter, clause));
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

    auditSale(req, business, { action: "offers.create", targetType: "SaleOffer", target: offer, label: offer.offerNumber, message: `Made offer ${offer.offerNumber} on ${listing.listingNumber} · ${auditMoney(offer.offerAmount)}` });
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
    // A price lowered below what a manager approved is no longer covered by that approval.
    const amountNow = Number(offer.counterOfferAmount ?? offer.offerAmount);
    if (offer.discountApprovedAt && offer.discountApprovedAmount != null && amountNow < Number(offer.discountApprovedAmount) - 0.005) {
      await SaleOffer.updateOne({ _id: offer._id, business }, { $set: { discountApprovedAt: null, discountApprovedBy: null, discountApprovedAmount: null } });
      Object.assign(offer, { discountApprovedAt: null, discountApprovedBy: null, discountApprovedAmount: null });
    }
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
export const isAcceptedClaimLive = async (business, offerId) => {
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
    if (existingOffer.status === "accepted" && status === "withdrawn" && !(await canApproveOffers(req))) {
      return next(createError(403, "Cancelling a reservation needs a manager's approval — use Request cancellation instead"));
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
    // No expiry given and none on the offer: use the company's default reservation length (if set).
    if (status === "accepted" && update.reservationExpiryDate === undefined && !existingOffer.reservationExpiryDate) {
      const expiry = await defaultReservationExpiry(business);
      if (expiry) update.reservationExpiryDate = expiry;
    }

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
      const problem = await discountProblem({ business, listingId: existingOffer.listing, amount: effectiveAmount, offer: existingOffer });
      if (problem) return next(createError(400, problem));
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
      await freeListingAfterOfferEnds(business, existingOffer);
    }
    if (existingOffer.status === "accepted" && status === "withdrawn") {
      logAuditEvent({
        req, company: business, action: "propertySale.offers.cancel_reservation", category: "propertySale", severity: "critical",
        targetType: "SaleOffer", targetId: offer._id, targetName: offer.offerNumber,
        message: `Reservation on offer ${offer.offerNumber} cancelled directly by a manager; unit released`,
      });
    } else if (existingOffer.status !== status) {
      auditSale(req, business, { action: "offers.status", targetType: "SaleOffer", target: offer, label: offer.offerNumber, message: `Offer ${offer.offerNumber}: ${existingOffer.status} → ${status}`, changes: [{ field: "status", from: existingOffer.status, to: status }] });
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
    auditSale(req, business, { action: "offers.delete", targetType: "SaleOffer", target: offer, label: offer.offerNumber, message: `Deleted offer ${offer.offerNumber} · ${auditMoney(offer.offerAmount)}` });

    await freeListingAfterOfferEnds(business, { listing: listingId, _id: offer._id, status: offer.status });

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
    offer.discountApprovedAmount = Number(offer.counterOfferAmount ?? offer.offerAmount);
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
      severity: "info",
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

// ─── Reservation cancellation: requested by staff, effective only on a manager's approval ─────────

const offerScopeFilter = async (req, business) => {
  const filter = { _id: req.params.id, business, ...agentFilter(req) };
  if (req.saleAdvocateId) andInto(filter, { listing: { $in: await ownListingIds(req, business) } });
  return filter;
};

export const requestReservationCancellation = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const reason = String(req.body?.reason || "").trim();
    const feeOutcome = ["released", "forfeited"].includes(req.body?.feeOutcome) ? req.body.feeOutcome : "";
    if (!reason) return next(createError(400, "Give a reason for cancelling the reservation"));

    const existing = await SaleOffer.findOne(await offerScopeFilter(req, business)).lean();
    if (!existing) return next(createError(404, "Offer not found"));
    if (existing.status !== "accepted") return next(createError(400, "Only an accepted offer holds a reservation that can be cancelled"));
    if (existing.reservationAmount > 0 && existing.reservationReleaseStatus === "held" && !feeOutcome) {
      return next(createError(400, "Say whether the reservation fee is refunded (released) or kept (forfeited)"));
    }
    if (await SaleDeal.exists({ business, offer: existing._id, status: { $ne: "cancelled" } })) {
      return next(createError(400, "This reservation already has a sale — cancel the sale instead"));
    }

    const offer = await populateOffer(SaleOffer.findOneAndUpdate(
      { _id: existing._id, business, status: "accepted", "cancellationRequest.decision": { $ne: "pending" } },
      { $set: { cancellationRequest: { requestedBy: userId, requestedAt: new Date(), reason, feeOutcome, decision: "pending", decidedBy: null, decidedAt: null, decisionNote: "" }, updatedBy: userId } },
      { new: true }
    )).lean();
    if (!offer) return next(createError(409, "A cancellation request is already waiting for approval"));

    logAuditEvent({
      req, company: business, action: "propertySale.offers.request_cancellation", category: "propertySale", severity: "important",
      targetType: "SaleOffer", targetId: offer._id, targetName: offer.offerNumber,
      message: `Cancellation of reservation ${offer.offerNumber} requested: ${reason}`, metadata: { reason, feeOutcome },
    });
    res.status(200).json(offer);
  } catch (err) {
    next(err);
  }
};

export const decideReservationCancellation = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const decision = req.body?.decision;
    const note = String(req.body?.note || "").trim();
    if (!["approved", "rejected"].includes(decision)) return next(createError(400, 'decision must be "approved" or "rejected"'));

    const existing = await SaleOffer.findOne(await offerScopeFilter(req, business)).lean();
    if (!existing) return next(createError(404, "Offer not found"));
    if (existing.cancellationRequest?.decision !== "pending") return next(createError(400, "There is no cancellation request waiting on this offer"));

    const selfApproval = await enforceDifferentApprover({
      req, companyId: business, approverId: userId, preparerIds: [existing.cancellationRequest.requestedBy],
      documentLabel: "reservation cancellation", message: "You requested this cancellation, so a different person must approve it.",
      targetType: "SaleOffer", targetId: existing._id, targetName: existing.offerNumber,
    });

    const decided = { "cancellationRequest.decision": decision, "cancellationRequest.decidedBy": userId, "cancellationRequest.decidedAt": new Date(), "cancellationRequest.decisionNote": note, updatedBy: userId };
    if (decision === "approved") {
      if (existing.status !== "accepted") return next(createError(400, `This offer is already ${existing.status}`));
      if (await SaleDeal.exists({ business, offer: existing._id, status: { $ne: "cancelled" } })) {
        return next(createError(400, "This reservation already has a sale — cancel the sale instead"));
      }
      Object.assign(decided, { status: "withdrawn" });
      const fee = existing.cancellationRequest.feeOutcome;
      if (fee && existing.reservationReleaseStatus === "held") {
        Object.assign(decided, { reservationReleaseStatus: fee, reservationReleasedBy: userId, reservationReleasedAt: new Date() });
      }
    }
    const offer = await populateOffer(SaleOffer.findOneAndUpdate(
      { _id: existing._id, business, "cancellationRequest.decision": "pending", ...(decision === "approved" ? { status: "accepted" } : {}) },
      { $set: decided },
      { new: true }
    )).lean();
    if (!offer) return next(createError(409, "This request was just decided by someone else — refresh and try again"));
    if (decision === "approved") await freeListingAfterOfferEnds(business, existing);

    logAuditEvent({
      req, company: business, action: `propertySale.offers.${decision === "approved" ? "approve" : "reject"}_cancellation`,
      category: "propertySale", severity: decision === "approved" ? "critical" : "important",
      targetType: "SaleOffer", targetId: offer._id, targetName: offer.offerNumber,
      message: decision === "approved"
        ? `Reservation ${offer.offerNumber} cancelled and the unit released${existing.cancellationRequest.feeOutcome ? `; fee ${existing.cancellationRequest.feeOutcome}` : ""}`
        : `Cancellation of reservation ${offer.offerNumber} rejected${note ? `: ${note}` : ""}`,
      metadata: { reason: existing.cancellationRequest.reason, note, selfApproved: selfApproval.selfApproved },
    });
    res.status(200).json(offer);
  } catch (err) {
    next(err);
  }
};
