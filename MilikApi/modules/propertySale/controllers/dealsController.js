import mongoose from "mongoose";
import { auditSale, auditMoney } from "../services/saleAudit.js";
import { createError } from "../../../utils/error.js";
import SaleDeal from "../models/SaleDeal.js";
import { expectedCollectionMethod } from "../services/projectMode.js";
import SaleListing from "../models/SaleListing.js";
import SaleBuyer from "../models/SaleBuyer.js";
import SaleAgent from "../models/SaleAgent.js";
import SaleAdvocate from "../models/SaleAdvocate.js";
import SaleOffer from "../models/SaleOffer.js";
import SalePayment from "../models/SalePayment.js";
import SalePaymentSchedule from "../models/SalePaymentSchedule.js";
import SaleCommission from "../models/SaleCommission.js";
import SaleOwnerCommission from "../models/SaleOwnerCommission.js";
import SaleProject from "../models/SaleProject.js";
import SaleOwner from "../models/SaleOwner.js";
import { confirmedDepositTotal, depositAmountFor, depositOnlyCommissionFigures } from "../services/depositOnlyService.js";
import { agentWhtRate, companyWhtRate } from "../services/commissionWht.js";
import { currentUserId, escapeRegex, generateSequentialNumber, resolveActiveBusinessId } from "../services/businessScope.js";
import {
  postPropertySaleCommissionAccrual,
  reversePropertySaleCommissionAccrual,
  reversePropertySaleCommissionTierRelease,
  postPropertySaleCommissionTierRelease,
  reversePropertySaleOwnerCommissionTierRelease,
  postPropertySaleOwnerCommissionTierRelease,
  postPropertySaleCommissionClawbackOnCancellation,
  clawbackSplitOf,
  transferDepositToRevenue,
  forfeitDepositIncome,
  postStampDutyEntry,
} from "../services/propertySaleAccountingService.js";
import { sumPaidForDeal, sumPaidByChargeType, PURCHASE_PRICE_PAID_EXPR, UNAPPLIED_PAID_EXPR } from "../services/dealProgress.js";
import { applyAdditionalCharges } from "../services/chargeTypes.js";
import SaleSettings from "../models/SaleSettings.js";
import { calcWithholding } from "../../../utils/withholdingTax.js";
import ChartOfAccount from "../../../models/ChartOfAccount.js";
import Company from "../../../models/Company.js";
import { sendPushToUsers } from "../../../utils/pushNotify.js";
import { sendAdHocSms, sendAdHocEmail } from "../../../services/communicationService.js";
import { deleteDocumentFile } from "../middleware/dealDocumentUpload.js";
import { agentFilter, canAccessBuyer } from "../middleware/agentScope.js";
import { advocateProjectFilter } from "../middleware/advocateScope.js";
import { andInto, searchWords, wordsSearchFilter } from "../services/saleSearch.js";
import { handlePmsHandoffOnDealClose } from "../services/pmsHandoffService.js";
import { round2 } from "../../../utils/math.js";
import { tiersProblem } from "./settingsController.js";
import { logAuditEvent } from "../../../utils/auditLogger.js";
import { assertDiscountApproved } from "../services/discountGate.js";
import { isAcceptedClaimLive } from "./offersController.js";

const fillPlaceholders = (text, vars) =>
  String(text || "").replace(/\{([a-zA-Z0-9_]+)\}/g, (_, k) => vars[k] ?? `{${k}}`);

// Rate used when the deal doesn't set one: the company's default from Property Sale settings, else the statutory 5%
export const defaultWhtRate = companyWhtRate;

// A listing's project terms: the owner (null for standalone listings or projects with no owner — every caller
// treats that as "legacy/self-sold deal", zero behavior change), how buyers pay (collectionMode), and the
// project's own agency commission rate, if it has one.
const PROJECT_TERMS = "owner collectionMode defaultDepositPct agencyCommissionRate agencyCommissionType agencyCommissionBasis name";
const resolveListingProject = async (business, listing) => {
  if (!listing?.project) return null;
  return SaleProject.findOne({ business, _id: listing.project }).select(PROJECT_TERMS).lean();
};

// Display totals: a deposit-only deal's "paid" is the deposit confirmed so far and its "balance" the deposit
// still to confirm — the rest of the price is paid to the programme and is never owed to the company.
const dealTotals = (deal, totalPaid) =>
  deal.collectionMode === "deposit_only"
    ? { totalPaid: confirmedDepositTotal(deal), balance: round2(Number(deal.depositAmount || 0) - confirmedDepositTotal(deal)) }
    : { totalPaid, balance: deal.agreedPrice - totalPaid };

// Snapshot of the staged-release config at deal-creation time, so a later settings edit never retroactively
// changes a deal already in progress. releaseMode disabled (the default) -> both tier lists come back empty,
// meaning every caller below falls through to today's exact immediate-release behavior.
const resolveReleaseContext = async (business) => {
  const settings = await SaleSettings.findOne({ business }).select("commissionReleaseSchedule ownerCommissionDefaults").lean();
  const schedule = settings?.commissionReleaseSchedule;
  const enabled = Boolean(schedule?.enabled);
  return {
    brokerTiers: enabled ? (schedule?.brokerCommissionTiers ?? []) : [],
    ownerTiers:  enabled ? (schedule?.ownerCommissionTiers  ?? []) : [],
    ownerCommissionDefaults: settings?.ownerCommissionDefaults || { rate: 3, commissionType: "percentage" },
  };
};

// Merges a deal-level override (buyer/broker agreed different terms for this one deal) onto the
// company-default releaseContext. `null` for either side means "use the company default, no override" —
// an override is only distinguished from "no override" by the overridden flags below, since an
// explicit empty-array override (immediate release for this deal only) is a valid, deliberate choice.
const applyReleaseOverrides = (releaseContext, { brokerTiersOverride, ownerTiersOverride }) => ({
  ...releaseContext,
  brokerTiers: brokerTiersOverride ?? releaseContext.brokerTiers,
  ownerTiers:  ownerTiersOverride  ?? releaseContext.ownerTiers,
  brokerOverridden: brokerTiersOverride != null,
  ownerOverridden:  ownerTiersOverride  != null,
});

// Broker commission — only created when the deal has an agent. `ownerId`/`releaseContext` are resolved
// once by the caller (persistNewDeal) and shared with createOwnerCommissionForDeal below, since both are
// independent of whether there's an agent on the deal.
const createCommissionForDeal = async ({ business, dealId, agent, listingId, buyerId, agreedPrice, overrides, userId, ownerId, releaseContext }) => {
  const saleAmount     = Number(agreedPrice);
  // Deposit-only deal: a percentage rate applies to the deposit, not the price
  const depositOnly    = releaseContext.depositOnly === true;
  const commissionBase = depositOnly ? Number(releaseContext.depositAmount || 0) : null;
  const commissionRate = overrides.commissionRateOverride != null ? Number(overrides.commissionRateOverride) : agent.commissionRate;
  const commissionType = overrides.commissionTypeOverride ?? agent.commissionType;
  const commissionAmount = round2(
    overrides.commissionAmountOverride != null
      ? Number(overrides.commissionAmountOverride)
      : commissionType === "percentage"
        ? ((commissionBase ?? saleAmount) * commissionRate) / 100
        : commissionRate
  );
  // Store the rate actually applied so whtRate always agrees with whtAmount. A rate typed on the deal wins;
  // otherwise the agent decides (employee / exempt → 0, own rate, or the company default — commissionWht.js).
  const explicitWht = overrides.whtRate != null && overrides.whtRate !== "";
  const { whtRate, whtAmount, netAmount } = calcWithholding(
    commissionAmount,
    explicitWht ? overrides.whtRate : agentWhtRate(agent, await companyWhtRate(business))
  );
  // Deposit-only deal: the company holds none of the buyer's or owner's money, so the broker is the
  // company's own cost (no owner to charge) and is earned in full when the deposit is complete
  // (depositOnlyService), never by payment-progress tiers — those payments go to the programme.
  const commissionNumber = await generateSequentialNumber(SaleCommission, business, "COM");
  return SaleCommission.create({
    business, commissionNumber, deal: dealId, agent: agent._id,
    listing: listingId, buyer: buyerId, owner: depositOnly ? null : ownerId,
    saleAmount, commissionBase, commissionRate, commissionType, commissionAmount,
    whtRate, whtAmount, netAmount, whtOverridden: explicitWht,
    releaseSchedule: depositOnly ? [] : releaseContext.brokerTiers,
    releaseScheduleOverridden: depositOnly ? false : Boolean(releaseContext.brokerOverridden),
    status: "pending", createdBy: userId,
  });
};

// The company's own agency commission for selling on the owner's behalf — independent of whether a broker
// is involved in this deal at all. Created whenever the listing's project resolves to a non-null owner.
// Unlike the broker's commission (which needs a manual "approve" step before its accrual posts, since it's
// an external payable finance may want to review), the owner's commission is the company's own internal
// revenue recognition with no external payout risk — so when there are no staged tiers configured, it's
// recognized in full immediately rather than left to accrue with no trigger at all.
const createOwnerCommissionForDeal = async ({ business, dealId, ownerId, listingId, buyerId, agreedPrice, userId, releaseContext, project, dealDoc }) => {
  const saleAmount = Number(agreedPrice);

  // Deposit-only: a receivable from the owner, earned later when the deposit is complete (depositOnlyService)
  if (dealDoc?.collectionMode === "deposit_only") {
    const owner = await SaleOwner.findOne({ _id: ownerId, business }).select("commissionTerms").lean();
    const figures = depositOnlyCommissionFigures({
      agreedPrice: saleAmount, depositAmount: dealDoc.depositAmount, project, owner, companyDefaults: releaseContext.ownerCommissionDefaults,
    });
    if (figures.commissionAmount <= 0) return null;
    return SaleOwnerCommission.create({
      business, commissionNumber: await generateSequentialNumber(SaleOwnerCommission, business, "OWC"),
      deal: dealId, owner: ownerId, listing: listingId, buyer: buyerId,
      saleAmount, commissionRate: figures.rate, commissionType: figures.commissionType, commissionAmount: figures.commissionAmount,
      collectionMode: "deposit_only", vatRate: figures.vatRate, vatAmount: figures.vatAmount, receivableAmount: figures.receivableAmount,
      collectionStatus: "not_earned", releaseSchedule: [], status: "pending", createdBy: userId,
    });
  }

  // The project's own rate wins over the company-wide default
  const rate = project?.agencyCommissionRate ?? releaseContext.ownerCommissionDefaults.rate ?? 3;
  const commissionType = project?.agencyCommissionType || releaseContext.ownerCommissionDefaults.commissionType || "percentage";
  const commissionAmount = round2(commissionType === "percentage" ? (saleAmount * rate) / 100 : rate);
  if (commissionAmount <= 0) return null;
  const commissionNumber = await generateSequentialNumber(SaleOwnerCommission, business, "OWC");
  const ownerCommission = await SaleOwnerCommission.create({
    business, commissionNumber, deal: dealId, owner: ownerId,
    listing: listingId, buyer: buyerId,
    saleAmount, commissionRate: rate, commissionType, commissionAmount,
    releaseSchedule: releaseContext.ownerTiers,
    releaseScheduleOverridden: Boolean(releaseContext.ownerOverridden),
    status: "pending", createdBy: userId,
  });

  if (!releaseContext.ownerTiers.length) {
    const tierRelease = { thresholdPct: 0, releasePct: 100, amount: commissionAmount, accruedAt: new Date() };
    ownerCommission.tierReleases.push(tierRelease);
    const pushed = ownerCommission.tierReleases[ownerCommission.tierReleases.length - 1];
    ownerCommission.releasedAmount = commissionAmount;
    ownerCommission.status = "approved";
    await postPropertySaleOwnerCommissionTierRelease({ businessId: business, ownerCommission, tierRelease: pushed, userId });
    try {
      await ownerCommission.save();
    } catch (saveErr) {
      // pushed._id is generated client-side at push() time, before this save ever reaches the DB — if
      // it fails, the GL entry just posted above is orphaned (same risk as commissionReleaseService.js's
      // applyTierCrossings).
      await reversePropertySaleOwnerCommissionTierRelease({ businessId: business, ownerCommission, tierRelease: pushed, userId, reason: "Tier release save failed — compensating reversal" });
      throw saveErr;
    }
  }

  return ownerCommission;
};

const sanitizeDealBody = (body) => {
  const out = { ...body };
  if ("agent" in out)               out.agent               = out.agent || null;
  if ("advocate" in out)            out.advocate            = out.advocate || null;
  if ("offer" in out)               out.offer               = out.offer || null;
  if ("agreedPrice" in out)         out.agreedPrice         = out.agreedPrice         !== "" && out.agreedPrice         != null ? Number(out.agreedPrice)         : 0;
  if ("paymentPlan" in out)         out.paymentPlan         = out.paymentPlan || "installment";
  // A cash deal has no drawn-out timeline to project — clear any expected closing date it might have
  // carried over from before the payment plan was switched to "cash" on an edit.
  if (out.paymentPlan === "cash")   out.expectedClosingDate = null;
  if ("stampDutyAmount" in out)     out.stampDutyAmount     = out.stampDutyAmount     !== "" && out.stampDutyAmount     != null ? Number(out.stampDutyAmount)     : 0;
  if ("dealDate" in out)            out.dealDate            = out.dealDate            || null;
  if ("expectedClosingDate" in out) out.expectedClosingDate = out.expectedClosingDate || null;
  if ("titleTransferDate" in out)   out.titleTransferDate   = out.titleTransferDate   || null;
  if ("depositPct" in out)          out.depositPct          = out.depositPct !== "" && out.depositPct != null ? Number(out.depositPct) : null;
  if ("programmeReference" in out)  out.programmeReference  = String(out.programmeReference ?? "").trim().slice(0, 80);
  // Deposit-only bookkeeping is server-controlled: set from the project at creation and by confirmations
  delete out.collectionMode;
  delete out.depositAmount;
  delete out.depositConfirmations;
  delete out.depositCompletedAt;
  // additionalCharges needs an async DB lookup (applyAdditionalCharges, called separately by
  // createDeal/updateDeal) and legalStatus only ever changes via its own dedicated, audited action
  // (updateLegalStatus) — never a plain field edit here.
  delete out.additionalCharges;
  delete out.legalStatus;
  return out;
};

const populateDeal = (query) =>
  query
    .populate("listing", "title listingNumber propertyType askingPrice location town county size sizeUnit status grossArea monthlyServiceCharge project")
    .populate("buyer", "fullName buyerNumber phone email idNumber kraPin address")
    .populate("agent", "fullName agentNumber phone commissionRate commissionType")
    .populate("advocate", "fullName advocateNumber firm phone")
    .populate("offer", "offerNumber offerAmount");

const computeTotals = (business, dealId) => sumPaidForDeal(business, dealId);

// An advocate-linked user must never see commission rates/amounts — strip them from the populated
// agent before the response goes out (the deal document itself never stores commission figures, only
// the agent's rate/type, populated above for everyone else's benefit).
const hideCommissionFields = (deal) => {
  if (deal?.agent && typeof deal.agent === "object") {
    const { commissionRate: _cr, commissionType: _ct, ...safeAgent } = deal.agent;
    return { ...deal, agent: safeAgent };
  }
  return deal;
};

const TERMINAL_OFFER_STATUSES = ["rejected", "expired", "withdrawn"];
// Body ids must be plain ObjectId strings — rejects objects such as { $ne: null } reaching a query
const isIdString = (v) => typeof v === "string" && mongoose.isValidObjectId(v);

/**
 * Persists a new deal and its side effects with compensation (no multi-doc transaction:
 * this module's writes are spread across several helpers and models). Steps:
 *   1. validate the deal doc up front (no writes yet)
 *   2. atomically claim the listing (conditional findOneAndUpdate) — the concurrency gate
 *   3. save deal -> create commission -> mark offer accepted
 * If step 3 fails, everything already written is undone (deal + commissions deleted,
 * listing/offer status restored) and the original error is rethrown.
 */
const persistNewDeal = async ({ business, userId, dealDoc, listing, agent, offer, commissionArgs }) => {
  const project = await resolveListingProject(business, listing);
  if (project?.collectionMode === "deposit_only") {
    if (!project.owner) throw createError(400, `Project "${project.name}" is deposit-only but has no owner (who pays the commission) — set one on the project first`);
    const pct = dealDoc.depositPct != null ? Number(dealDoc.depositPct) : Number(project.defaultDepositPct ?? 5);
    if (!Number.isFinite(pct) || pct <= 0 || pct > 100) throw createError(400, "Deposit % must be more than 0 and at most 100");
    dealDoc.collectionMode = "deposit_only";
    dealDoc.depositPct = pct;
    dealDoc.depositAmount = depositAmountFor(dealDoc.agreedPrice, pct);
  } else {
    dealDoc.depositPct = null;
    dealDoc.programmeReference = "";
  }
  await dealDoc.validate();
  await assertDiscountApproved({ business, listingId: listing._id, amount: dealDoc.agreedPrice, offerId: offer?._id || null, offer: offer?.discountApprovedAt !== undefined ? offer : null });

  // A unit reserved for another buyer's accepted offer can't be sold to someone else. A stale
  // reservation pointer (that offer withdrawn, or its deal cancelled) is cleared and the claim retried.
  const claimUnit = () => SaleListing.findOneAndUpdate(
    { _id: listing._id, business, status: { $nin: ["sold", "under_contract"] }, acceptedOffer: { $in: offer ? [null, offer._id] : [null] } },
    { status: "under_contract", ...(offer ? { acceptedOffer: offer._id } : {}) }
  ).select("status").lean();
  let prevListing = await claimUnit();
  if (!prevListing) {
    const current = await SaleListing.findOne({ _id: listing._id, business }).select("status acceptedOffer").lean();
    if (current && !["sold", "under_contract"].includes(current.status) && current.acceptedOffer) {
      if (await isAcceptedClaimLive(business, current.acceptedOffer)) {
        throw createError(409, "This unit is reserved for another buyer's accepted offer — withdraw that offer or release its reservation first");
      }
      await SaleListing.updateOne({ _id: listing._id, business, acceptedOffer: current.acceptedOffer }, { $set: { acceptedOffer: null } });
      prevListing = await claimUnit();
    }
  }
  if (!prevListing) throw createError(400, "This listing is already sold or has an active deal");

  // Resolved once and shared: owner-commission creation is independent of whether this deal has an agent.
  const ownerId = project?.owner || null;
  const baseReleaseContext = await resolveReleaseContext(business);
  const { brokerTiersOverride, ownerTiersOverride, ...commissionArgsRest } = commissionArgs;
  const releaseContext = {
    ...applyReleaseOverrides(baseReleaseContext, { brokerTiersOverride, ownerTiersOverride }),
    depositOnly: dealDoc.collectionMode === "deposit_only",
    depositAmount: dealDoc.depositAmount,
  };

  let offerFlipped = false;
  try {
    await dealDoc.save();
    if (agent) await createCommissionForDeal({ ...commissionArgsRest, business, dealId: dealDoc._id, agent, userId, ownerId, releaseContext });
    if (ownerId) await createOwnerCommissionForDeal({ ...commissionArgsRest, business, dealId: dealDoc._id, ownerId, userId, releaseContext, project, dealDoc });
    if (offer && offer.status !== "accepted") {
      await SaleOffer.updateOne({ _id: offer._id, business }, { status: "accepted", updatedBy: userId });
      offerFlipped = true;
    }
  } catch (err) {
    const undo = await Promise.allSettled([
      SaleCommission.deleteMany({ business, deal: dealDoc._id }),
      SaleOwnerCommission.deleteMany({ business, deal: dealDoc._id }),
      SaleDeal.deleteOne({ _id: dealDoc._id, business }),
      SaleListing.updateOne({ _id: listing._id, business, status: "under_contract" }, { status: prevListing.status }),
      offerFlipped ? SaleOffer.updateOne({ _id: offer._id, business, status: "accepted" }, { status: offer.status }) : null,
    ]);
    undo.forEach((r) => { if (r.status === "rejected") console.error("[propertySale] deal-create compensation failed:", r.reason); });
    throw err;
  }
};

export const listDeals = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const { search = "", status = "", agentId = "", buyerId = "", listingId = "", dateFrom = "", dateTo = "" } = req.query;
    const page = Math.max(Number(req.query.page || 1), 1);
    const limit = Math.min(Math.max(Number(req.query.limit || 50), 1), 200);
    const filter = { business };
    if (status) {
      filter.status = status;
    } else if (req.query?.includeCancelled !== "true") {
      // cancelled deals are kept for the audit trail but stay out of the working list unless asked for
      filter.status = { $ne: "cancelled" };
    }
    // agent-scoped user can only see their own deals
    if (req.saleAgentId) filter.agent = req.saleAgentId;
    else if (agentId)    filter.agent = agentId;
    if (buyerId)   filter.buyer   = buyerId;
    if (listingId) filter.listing = listingId;
    // Deals on one owner's projects (e.g. picking whose trust money repaid that owner's recharged expenses)
    if (req.query.ownerId && isIdString(String(req.query.ownerId))) {
      const projectIds = await SaleProject.distinct("_id", { business, owner: req.query.ownerId });
      andInto(filter, { listing: { $in: await SaleListing.distinct("_id", { business, project: { $in: projectIds } }) } });
    }
    // advocate-scoped user (mandatory, ungated) can only see deals under their own assigned project(s)
    if (req.saleAdvocateId) andInto(filter, await advocateProjectFilter(req, business, "listing"));
    if (dateFrom || dateTo) {
      filter.dealDate = {};
      if (dateFrom) filter.dealDate.$gte = new Date(dateFrom);
      if (dateTo)   filter.dealDate.$lte = new Date(dateTo + "T23:59:59.999Z");
    }
    // A deal is found by its number, its buyer (name / number / phone) or its listing (title / number / unit / location);
    // every word typed must be found, each in any of those (so "karen wanjiru" = listing word + buyer word)
    const words = searchWords(String(search));
    if (words.length) {
      const clauses = await Promise.all(words.map(async (word) => {
        const [buyerIds, listingIds] = await Promise.all([
          SaleBuyer.distinct("_id", { business, ...wordsSearchFilter(word, ["fullName", "buyerNumber", "phone", "email"], { phoneFields: ["phone"] }) }),
          SaleListing.distinct("_id", { business, ...wordsSearchFilter(word, ["title", "listingNumber", "unitNumber", "location", "town"]) }),
        ]);
        return { $or: [{ dealNumber: new RegExp(escapeRegex(word), "i") }, { buyer: { $in: buyerIds } }, { listing: { $in: listingIds } }] };
      }));
      clauses.forEach((clause) => andInto(filter, clause));
    }
    const [deals, total] = await Promise.all([
      // documents are loaded per deal via getDeal (detail panel) — omitted from list rows
      populateDeal(SaleDeal.find(filter).select("-documents").sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit)).lean(),
      SaleDeal.countDocuments(filter),
    ]);
    const dealIds = deals.map((d) => d._id);
    // Counts only the purchase-price-allocated portion of each payment (see PURCHASE_PRICE_PAID_EXPR's
    // own comment) — must match sumPaidForDeal/computeTotals below, or a payment that also allocates to
    // an additional charge (a deposit, a fee) would inflate this list's Paid/Balance beyond what the
    // deal detail panel and every other screen already show for the exact same deal.
    const paymentTotals = dealIds.length
      ? await SalePayment.aggregate([
          { $match: { business: new mongoose.Types.ObjectId(String(business)), deal: { $in: dealIds }, status: "paid" } },
          { $group: { _id: "$deal", totalPaid: { $sum: PURCHASE_PRICE_PAID_EXPR }, unapplied: { $sum: UNAPPLIED_PAID_EXPR } } },
        ])
      : [];
    const totalsMap = Object.fromEntries(paymentTotals.map((p) => [String(p._id), p]));
    const data = deals.map((d) => {
      const totals = totalsMap[String(d._id)];
      const row = { ...d, ...dealTotals(d, totals?.totalPaid || 0), unappliedCredit: round2(totals?.unapplied || 0) };
      return req.saleAdvocateId ? hideCommissionFields(row) : row;
    });
    res.status(200).json({ data, total, page, pages: Math.ceil(total / limit) });
  } catch (err) {
    next(err);
  }
};

export const getDeal = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const advocateScope = req.saleAdvocateId ? await advocateProjectFilter(req, business, "listing") : {};
    const deal = await populateDeal(SaleDeal.findOne({ _id: req.params.id, business, ...agentFilter(req), ...advocateScope })).lean();
    if (!deal) return next(createError(404, "Deal not found"));
    const totalPaid = deal.collectionMode === "deposit_only" ? 0 : await computeTotals(business, deal._id);
    let row = { ...deal, ...dealTotals(deal, totalPaid) };
    // Per-charge-type paid breakdown (only meaningful once this deal has additional charges — every
    // deal without any looks exactly as it always has) and any "unapplied" credit a payment exceeding
    // every current obligation was allocated to (see chargeTypes.js's UNAPPLIED_CHARGE_TYPE_CODE) —
    // both read from the one aggregate, deposit-only deals excluded since they never record a payment
    // through this flow at all.
    if (deal.collectionMode !== "deposit_only") {
      const paidByChargeType = await sumPaidByChargeType(business, deal._id);
      if (deal.additionalCharges?.length) {
        row.chargesPaid = Object.fromEntries(
          deal.additionalCharges.map((c) => [c.chargeType, round2(paidByChargeType.get(c.chargeType) || 0)])
        );
      }
      row.unappliedCredit = round2(paidByChargeType.get("unapplied") || 0);
      // How this project takes buyers' money — payment forms preselect it and ask for a reason to differ
      const project = deal.listing?.project
        ? await SaleProject.findOne({ _id: deal.listing.project, business }).select("name assignedAdvocate owner collectionMode salesMode moneyCollectedBy").lean()
        : null;
      const method = expectedCollectionMethod(project);
      row.collectionRule = method ? { method, advocate: project.assignedAdvocate || null, projectName: project.name } : null;
    }
    res.status(200).json(req.saleAdvocateId ? hideCommissionFields(row) : row);
  } catch (err) {
    next(err);
  }
};

// Deal-level release-schedule override (buyer/broker agreed different terms for this one deal) —
// null means "no override, use the company default"; an explicit [] is a deliberate immediate-release
// override, so it's distinguished from "not provided" rather than treated as falsy.
// Returns { brokerTiersOverride, ownerTiersOverride } or { error }. Shared by createDeal and createDealFromOffer.
const parseTierOverrides = ({ brokerCommissionTiersOverride, ownerCommissionTiersOverride }) => {
  const parse = (tiers, label) => {
    if (tiers == null) return { tiers: null };
    const problem = tiersProblem(tiers, label);
    if (problem) return { error: problem };
    return { tiers: tiers.map((t) => ({ thresholdPct: Number(t.thresholdPct), releasePct: Number(t.releasePct) })) };
  };
  const broker = parse(brokerCommissionTiersOverride, "Broker commission tiers override");
  if (broker.error) return { error: broker.error };
  const owner = parse(ownerCommissionTiersOverride, "Owner commission tiers override");
  if (owner.error) return { error: owner.error };
  return { brokerTiersOverride: broker.tiers, ownerTiersOverride: owner.tiers };
};

export const createDeal = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);

    const { listing: listingId, buyer: buyerId, offer: offerId } = req.body;
    // Agent-scoped users can only create deals assigned to themselves
    const agentId = req.saleAgentId || req.body.agent;
    const advocateId = req.body.advocate;

    if (!isIdString(listingId)) return next(createError(400, "Listing not found"));
    if (!isIdString(buyerId))   return next(createError(400, "Buyer not found"));
    if (agentId && !isIdString(agentId)) return next(createError(400, "Agent not found"));
    if (advocateId && !isIdString(advocateId)) return next(createError(400, "Advocate not found"));
    if (offerId && !isIdString(offerId)) return next(createError(400, "Offer not found"));

    const [listing, buyer, agent, advocate, offer] = await Promise.all([
      SaleListing.findOne({ _id: listingId, business }).lean(),
      SaleBuyer.findOne({ _id: buyerId, business }).lean(),
      agentId ? SaleAgent.findOne({ _id: agentId, business }).lean() : Promise.resolve(null),
      advocateId ? SaleAdvocate.findOne({ _id: advocateId, business }).lean() : Promise.resolve(null),
      offerId ? SaleOffer.findOne({ _id: offerId, business }).select("_id listing status").lean() : Promise.resolve(null),
    ]);
    if (!listing) return next(createError(400, "Listing not found"));
    if (listing.status === "sold") return next(createError(400, "This listing is already sold"));
    if (listing.status === "under_contract") return next(createError(400, "This listing already has an active deal"));
    if (!buyer) return next(createError(400, "Buyer not found"));
    // A sales agent can only open deals for their own customers (see agentScope.canAccessBuyer)
    if (!(await canAccessBuyer(req, business, buyer._id))) return next(createError(400, "Buyer not found"));
    if (agentId && !agent) return next(createError(400, "Agent not found"));
    if (advocateId && !advocate) return next(createError(400, "Advocate not found"));
    if (offerId) {
      if (!offer) return next(createError(400, "Offer not found"));
      if (TERMINAL_OFFER_STATUSES.includes(offer.status)) return next(createError(400, `Cannot create a deal from a ${offer.status} offer`));
      if (String(offer.listing) !== String(listing._id)) return next(createError(400, "Offer does not belong to the selected listing"));
    }

    // Strip commission override fields (they belong on the commission record) and server-controlled fields
    const {
      commissionRateOverride, commissionTypeOverride, commissionAmountOverride, whtRate,
      brokerCommissionTiersOverride, ownerCommissionTiersOverride,
      status: _s, documents: _d, actualClosingDate: _a, _id: _i,
      ...rawDealBody
    } = req.body;
    const dealBody = sanitizeDealBody(rawDealBody);

    const chargesError = await applyAdditionalCharges(dealBody, rawDealBody.additionalCharges, business);
    if (chargesError) return next(createError(400, chargesError));

    const tiers = parseTierOverrides({ brokerCommissionTiersOverride, ownerCommissionTiersOverride });
    if (tiers.error) return next(createError(400, tiers.error));
    const { brokerTiersOverride, ownerTiersOverride } = tiers;

    const dealNumber = await generateSequentialNumber(SaleDeal, business, "DL");
    // Only the business-verified ids are persisted — never the raw body values
    const dealDoc = new SaleDeal({
      ...dealBody,
      business,
      dealNumber,
      listing: listing._id,
      buyer: buyer._id,
      agent: agent?._id ?? null,
      advocate: advocate?._id ?? null,
      offer: offer?._id ?? null,
      createdBy: userId,
      updatedBy: userId,
    });

    await persistNewDeal({
      business, userId, dealDoc, listing, agent, offer,
      commissionArgs: {
        listingId: listing._id, buyerId: buyer._id,
        agreedPrice: dealDoc.agreedPrice,
        overrides: { commissionRateOverride, commissionTypeOverride, commissionAmountOverride, whtRate },
        brokerTiersOverride, ownerTiersOverride,
      },
    });

    auditSale(req, business, { action: "deals.create", targetType: "SaleDeal", target: dealDoc, label: dealDoc.dealNumber, message: `Recorded sale ${dealDoc.dealNumber} on ${listing.listingNumber} · ${auditMoney(dealDoc.agreedPrice)}` });
    const populated = await populateDeal(SaleDeal.findById(dealDoc._id)).lean();
    res.status(201).json({ ...populated, ...dealTotals(populated, 0) });
  } catch (err) {
    next(err);
  }
};

export const updateDeal = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    // status must go through closeDeal / cancelDeal — strip it here to prevent bypassing validation
    const { business: _b, dealNumber: _n, createdBy: _c, listing: _l, buyer: _by, offer: _o, status: _s, documents: _d, _id: _i, ...rawUpdates } = req.body;
    const updates = sanitizeDealBody(rawUpdates);

    const chargesError = await applyAdditionalCharges(updates, rawUpdates.additionalCharges, business);
    if (chargesError) return next(createError(400, chargesError));

    // Agent-scoped users cannot reassign a deal to another agent
    if (req.saleAgentId) delete updates.agent;
    // Advocate-scoped users cannot reassign a deal to another advocate (or away from themselves)
    if (req.saleAdvocateId) delete updates.advocate;

    // Agent id comes from the body — must belong to this business
    if (updates.agent && (!isIdString(updates.agent) || !(await SaleAgent.exists({ _id: updates.agent, business })))) {
      return next(createError(400, "Agent not found"));
    }
    if (updates.advocate && (!isIdString(updates.advocate) || !(await SaleAdvocate.exists({ _id: updates.advocate, business })))) {
      return next(createError(400, "Advocate not found"));
    }

    const updateAdvocateScope = req.saleAdvocateId ? await advocateProjectFilter(req, business, "listing") : {};

    // Lowering the agreed price is a discount like any other: it needs an approval that covers it.
    if ("agreedPrice" in updates) {
      const before = await SaleDeal.findOne({ _id: req.params.id, business }).select("agreedPrice listing offer").lean();
      if (before && Number(updates.agreedPrice) < Number(before.agreedPrice) - 0.005) {
        await assertDiscountApproved({ business, listingId: before.listing, amount: updates.agreedPrice, offerId: before.offer || null });
      }
    }

    // Deposit-only: price / deposit % can change until the deposit is complete; the deposit amount and the
    // not-yet-earned commission follow. Once earned (posted), both are locked.
    let depositOnlyRecalc = null;
    if ("agreedPrice" in updates || "depositPct" in updates) {
      const current = await SaleDeal.findOne({ _id: req.params.id, business, ...agentFilter(req), ...updateAdvocateScope })
        .select("collectionMode agreedPrice depositPct depositCompletedAt depositConfirmations listing").lean();
      if (current?.collectionMode === "deposit_only") {
        const price = "agreedPrice" in updates ? round2(updates.agreedPrice) : current.agreedPrice;
        const pct = "depositPct" in updates && updates.depositPct != null ? Number(updates.depositPct) : current.depositPct;
        if (price !== round2(current.agreedPrice) || pct !== current.depositPct) {
          if (current.depositCompletedAt) return next(createError(400, "The deposit is complete and the commission earned, so the price and deposit % can no longer change"));
          if (!Number.isFinite(pct) || pct <= 0 || pct > 100) return next(createError(400, "Deposit % must be more than 0 and at most 100"));
          const depositAmount = depositAmountFor(price, pct);
          const confirmed = confirmedDepositTotal(current);
          if (depositAmount < confirmed - 0.005) return next(createError(400, `The deposit can't be less than the KES ${confirmed.toLocaleString()} already confirmed`));
          updates.depositPct = pct;
          updates.depositAmount = depositAmount;
          depositOnlyRecalc = { price, depositAmount, listing: current.listing };
        }
      } else {
        delete updates.depositPct;
      }
    }

    // agreedPrice changes must be reconciled with payments already taken and any payment schedule
    let priceChange = null;
    if ("agreedPrice" in updates) {
      const existing = await SaleDeal.findOne({ _id: req.params.id, business, ...agentFilter(req), ...updateAdvocateScope }).select("agreedPrice status").lean();
      if (!existing) return next(createError(404, "Deal not found"));
      const newPrice = round2(updates.agreedPrice);
      if (newPrice !== round2(existing.agreedPrice)) {
        if (existing.status !== "active") return next(createError(400, `Agreed price cannot be changed on a ${existing.status} deal`));
        priceChange = { old: existing.agreedPrice, new: newPrice };
        const [totalPaid, scheduleAgg] = await Promise.all([
          computeTotals(business, existing._id),
          SalePaymentSchedule.aggregate([
            { $match: { business: new mongoose.Types.ObjectId(String(business)), deal: existing._id } },
            { $group: { _id: null, total: { $sum: "$expectedAmount" }, count: { $sum: 1 } } },
          ]),
        ]);
        if (newPrice < round2(totalPaid) - 0.01) {
          return next(createError(400, `Agreed price (KES ${newPrice.toLocaleString()}) cannot be less than the KES ${round2(totalPaid).toLocaleString()} already paid on this deal`));
        }
        const sched = scheduleAgg[0];
        // same tolerance as setSchedule (KES 1)
        if (sched?.count && Math.abs(sched.total - newPrice) > 1) {
          return next(createError(400, `This deal has a payment schedule totalling KES ${round2(sched.total).toLocaleString()}. Reissue the payment schedule for the new agreed price before changing it`));
        }
      }
    }

    // additionalCharges changes must be reconciled with payments already allocated to a specific
    // charge — same reasoning as the agreedPrice guard above, just per charge type instead of once.
    if ("additionalCharges" in updates) {
      const paidByChargeType = await sumPaidByChargeType(business, req.params.id);
      const newAmountByType = new Map(updates.additionalCharges.map((c) => [c.chargeType, c.amount]));
      const labelByType = new Map(updates.additionalCharges.map((c) => [c.chargeType, c.label]));
      for (const [chargeType, paidAmount] of paidByChargeType) {
        if (chargeType === "purchase_price") continue; // covered by the agreedPrice guard above
        const newAmount = newAmountByType.get(chargeType) || 0;
        if (round2(newAmount) < round2(paidAmount) - 0.01) {
          const label = labelByType.get(chargeType) || chargeType;
          return next(createError(400, `Cannot reduce "${label}" below the KES ${round2(paidAmount).toLocaleString()} already paid toward it`));
        }
      }
    }

    const deal = await populateDeal(
      SaleDeal.findOneAndUpdate(
        { _id: req.params.id, business, ...agentFilter(req), ...updateAdvocateScope },
        { ...updates, updatedBy: userId },
        { new: true, runValidators: true }
      )
    ).lean();
    if (!deal) return next(createError(404, "Deal not found"));

    // Keep the agent's not-yet-approved commission in step with the new price. Only percentage
    // commissions that were derived from the old price follow it; flat amounts and manual overrides stay.
    // Approved/paid commissions are never touched (they may already have ledger entries).
    // (A deposit-only deal's commissions follow the deposit instead — handled with depositOnlyRecalc below.)
    if (priceChange && deal.collectionMode !== "deposit_only") {
      const pending = await SaleCommission.find({ business, deal: deal._id, status: "pending" }).lean();
      await Promise.all(pending.map((c) => {
        const patch = { saleAmount: priceChange.new };
        const derivedFromOldPrice =
          c.commissionType === "percentage" &&
          Math.abs(c.commissionAmount - round2((priceChange.old * c.commissionRate) / 100)) <= 0.01;
        if (derivedFromOldPrice) {
          const commissionAmount = round2((priceChange.new * c.commissionRate) / 100);
          const { whtAmount, netAmount } = calcWithholding(commissionAmount, c.whtRate);
          Object.assign(patch, { commissionAmount, whtAmount, netAmount });
        }
        return SaleCommission.updateOne({ _id: c._id, business, status: "pending" }, { $set: { ...patch, updatedBy: userId } });
      }));
    }

    if (depositOnlyRecalc) {
      const [pending, listingDoc, pendingBroker] = await Promise.all([
        SaleOwnerCommission.findOne({ business, deal: deal._id, collectionMode: "deposit_only", status: "pending" }),
        SaleListing.findOne({ _id: depositOnlyRecalc.listing, business }).select("project").lean(),
        SaleCommission.find({ business, deal: deal._id, status: "pending" }).lean(),
      ]);
      // Agent's not-yet-earned commission: a percentage derived from the old deposit follows the new one;
      // flat amounts and manual overrides stay.
      await Promise.all(pendingBroker.map((c) => {
        const patch = { saleAmount: depositOnlyRecalc.price, commissionBase: depositOnlyRecalc.depositAmount };
        const oldBase = c.commissionBase ?? c.saleAmount;
        const derivedFromOldBase =
          c.commissionType === "percentage" &&
          Math.abs(c.commissionAmount - round2((oldBase * c.commissionRate) / 100)) <= 0.01;
        if (derivedFromOldBase) {
          const commissionAmount = round2((depositOnlyRecalc.depositAmount * c.commissionRate) / 100);
          const { whtAmount, netAmount } = calcWithholding(commissionAmount, c.whtRate);
          Object.assign(patch, { commissionAmount, whtAmount, netAmount });
        }
        return SaleCommission.updateOne({ _id: c._id, business, status: "pending" }, { $set: { ...patch, updatedBy: userId } });
      }));
      if (pending) {
        const [project, owner, releaseContext] = await Promise.all([
          resolveListingProject(business, listingDoc),
          SaleOwner.findOne({ _id: pending.owner, business }).select("commissionTerms").lean(),
          resolveReleaseContext(business),
        ]);
        const figures = depositOnlyCommissionFigures({
          agreedPrice: depositOnlyRecalc.price, depositAmount: depositOnlyRecalc.depositAmount, project, owner,
          companyDefaults: releaseContext.ownerCommissionDefaults,
        });
        Object.assign(pending, {
          saleAmount: depositOnlyRecalc.price, commissionAmount: figures.commissionAmount, vatAmount: figures.vatAmount,
          receivableAmount: figures.receivableAmount, updatedBy: userId,
        });
        await pending.save();
      }
    }

    auditSale(req, business, { action: "deals.update", targetType: "SaleDeal", target: deal, label: deal.dealNumber, message: `Edited sale ${deal.dealNumber}: ${Object.keys(updates).join(", ") || "no fields"}`, metadata: { fields: Object.keys(updates), agreedPrice: deal.agreedPrice } });
    const totalPaid = deal.collectionMode === "deposit_only" ? 0 : await computeTotals(business, deal._id);
    res.status(200).json({ ...deal, ...dealTotals(deal, totalPaid) });
  } catch (err) {
    next(err);
  }
};

export const closeDeal = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const closeAdvocateScope = req.saleAdvocateId ? await advocateProjectFilter(req, business, "listing") : {};
    const deal = await SaleDeal.findOne({ _id: req.params.id, business, ...agentFilter(req), ...closeAdvocateScope });
    if (!deal) return next(createError(404, "Deal not found"));
    if (deal.status !== "active") return next(createError(400, `Deal is already ${deal.status}`));
    if (deal.collectionMode === "deposit_only") {
      return next(createError(400, "A deposit-only deal closes by itself once its deposit is fully confirmed"));
    }

    const totalPaid = await computeTotals(business, deal._id);
    if (round2(totalPaid) < round2(deal.agreedPrice) - 0.01) {
      return next(createError(400, `Outstanding balance of KES ${round2(deal.agreedPrice - totalPaid).toLocaleString()} must be cleared before closing`));
    }

    const stampDutyAmount = Number(req.body.stampDutyAmount || 0);

    // Resolve stamp duty cashbook BEFORE mutating the deal so a bad account can't leave a half-closed deal
    let stampDutyCashbookId = null;
    if (stampDutyAmount > 0 && req.body.stampDutyCashbook) {
      const cbAcc = await ChartOfAccount.findOne({
        _id: req.body.stampDutyCashbook, business,
        isPosting: { $ne: false }, isHeader: { $ne: true },
      }).lean();
      if (!cbAcc) return next(createError(400, "Stamp duty cashbook account not found"));
      stampDutyCashbookId = cbAcc._id;
    }

    // Snapshot fields close mutates so a GL failure can restore them exactly
    const prior = {
      stampDutyAmount:   deal.stampDutyAmount,
      actualClosingDate: deal.actualClosingDate,
      titleTransferDate: deal.titleTransferDate,
      handoverNotes:     deal.handoverNotes,
    };
    deal.status = "closed";
    deal.actualClosingDate = req.body.actualClosingDate || new Date();
    deal.titleTransferDate = req.body.titleTransferDate || null;
    deal.handoverNotes = req.body.handoverNotes || deal.handoverNotes;
    if (stampDutyAmount > 0) deal.stampDutyAmount = stampDutyAmount;
    deal.updatedBy = userId;
    await deal.save();

    const [, pendingCommissions, depositPayments] = await Promise.all([
      SaleListing.findByIdAndUpdate(deal.listing, { status: "sold" }),
      SaleCommission.find({ business, deal: deal._id, status: "pending" }).lean(),
      SalePayment.find({ business, deal: deal._id, paymentType: "deposit", status: "paid" }).lean(),
    ]);

    // Post all GL: commissions + deposit transfers + stamp duty — roll back if any fail
    try {
      await Promise.all([
        ...pendingCommissions.map((commission) =>
          postPropertySaleCommissionAccrual({ businessId: business, commission, userId })
        ),
        ...depositPayments.map((payment) =>
          transferDepositToRevenue({ businessId: business, payment, userId })
        ),
      ]);
      if (stampDutyAmount > 0) {
        await postStampDutyEntry({
          businessId: business,
          dealId: String(deal._id),
          amount: stampDutyAmount,
          cashbookAccountId: stampDutyCashbookId,
          userId,
          date: deal.actualClosingDate,
        });
      }
    } catch (glErr) {
      deal.status = "active";
      deal.stampDutyAmount   = prior.stampDutyAmount;
      deal.actualClosingDate = prior.actualClosingDate;
      deal.titleTransferDate = prior.titleTransferDate;
      deal.handoverNotes     = prior.handoverNotes;
      deal.updatedBy = userId;
      await deal.save();
      await SaleListing.findByIdAndUpdate(deal.listing, { status: "under_contract" });
      return next(createError(422, `GL posting failed during deal close: ${glErr.message}. Deal has been rolled back to active.`));
    }
    await SaleCommission.updateMany({ business, deal: deal._id, status: "pending" }, { status: "approved" });

    // Awaited so the close can say if the PMS handover failed; it never throws and never undoes the close.
    const pmsHandoff = await handlePmsHandoffOnDealClose({ business, deal }).catch(() => null);

    if (deal.agent) {
      SaleAgent.findById(deal.agent).select("userId").lean()
        .then((agent) => agent?.userId && sendPushToUsers([agent.userId], {
          title: "Deal closed",
          body: `Deal #${deal.dealNumber || ""} closed at KES ${round2(deal.agreedPrice).toLocaleString()}`,
          data: { type: "deal_closed", dealId: String(deal._id) },
        }))
        .catch(() => {});
    }

    logAuditEvent({
      req, company: business, actor: { id: userId },
      action: "deals.close",
      category: "propertySale",
      severity: "important",
      targetType: "SaleDeal",
      targetId: deal._id,
      targetName: deal.dealNumber,
      message: `Closed deal ${deal.dealNumber} at KES ${round2(deal.agreedPrice).toLocaleString()}`,
      metadata: { agreedPrice: deal.agreedPrice, stampDutyAmount: deal.stampDutyAmount || 0 },
    });

    res.status(200).json({ ...deal.toObject(), totalPaid, balance: 0, pmsHandoff: pmsHandoff ? { ...pmsHandoff, at: new Date() } : deal.pmsHandoff });
  } catch (err) {
    next(err);
  }
};

// POST /deals/:id/pms-handoff — try the PMS handover again on a closed deal (after fixing what it reported)
export const retryPmsHandoff = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const advocateScope = req.saleAdvocateId ? await advocateProjectFilter(req, business, "listing") : {};
    const deal = await SaleDeal.findOne({ _id: req.params.id, business, ...agentFilter(req), ...advocateScope }).lean();
    if (!deal) return next(createError(404, "Deal not found"));
    if (deal.status !== "closed") return next(createError(400, "Only a closed deal is handed over to PMS"));
    const result = await handlePmsHandoffOnDealClose({ business, deal });
    if (!result) return next(createError(400, "Nothing to hand over: PMS handoff is off, the project isn't linked to a PMS property, or the unit is already in PMS"));
    res.status(200).json({ pmsHandoff: { ...result, at: new Date() } });
  } catch (err) {
    next(err);
  }
};

export const cancelDeal = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const cancelAdvocateScope = req.saleAdvocateId ? await advocateProjectFilter(req, business, "listing") : {};
    const deal = await SaleDeal.findOne({ _id: req.params.id, business, ...agentFilter(req), ...cancelAdvocateScope });
    if (!deal) return next(createError(404, "Deal not found"));
    if (deal.status === "closed") return next(createError(400, "Cannot cancel a closed deal"));
    if (deal.status === "cancelled") return next(createError(400, "Deal is already cancelled"));

    // depositAction: "void" means caller must void deposits first; "forfeit" means retain as income
    const depositAction = req.body.depositAction === "forfeit" ? "forfeit" : "void";

    const [depositPayments, nonDepositPaidCount, paidCommissionCount] = await Promise.all([
      SalePayment.find({ business, deal: deal._id, paymentType: "deposit", status: "paid" }).lean(),
      SalePayment.countDocuments({ business, deal: deal._id, paymentType: { $ne: "deposit" }, status: "paid" }),
      SaleCommission.countDocuments({ business, deal: deal._id, status: "paid" }),
    ]);
    if (nonDepositPaidCount > 0) {
      return next(createError(400, `${nonDepositPaidCount} non-deposit payment(s) must be voided before cancelling this deal`));
    }
    if (depositPayments.length > 0 && depositAction === "void") {
      return next(createError(400, `${depositPayments.length} deposit payment(s) must be voided first, or set depositAction="forfeit" to retain them as income`));
    }
    if (paidCommissionCount > 0) {
      return next(createError(400, `${paidCommissionCount} commission(s) have already been paid out — reverse them before cancelling this deal`));
    }
    if (deal.collectionMode === "deposit_only") {
      const collected = await SaleOwnerCommission.exists({
        business, deal: deal._id, $or: [{ receivedAmount: { $gt: 0.005 } }, { writtenOffAmount: { $gt: 0.005 } }],
      });
      if (collected) return next(createError(400, "The payer has already paid (or the commission was written off) for this deal — void that receipt first"));
    }

    deal.status = "cancelled";
    deal.notes = req.body.cancellationReason ? `Cancelled: ${req.body.cancellationReason}` : deal.notes;
    deal.updatedBy = userId;
    await deal.save();

    // Widened to include "pending": tier accrual is payment-driven and never advances commission.status
    // past "pending" (see commissionReleaseService.applyTierCrossings), so a staged commission with
    // already-accrued tiers would otherwise be invisible here.
    const [, brokerCommissions, ownerCommissions] = await Promise.all([
      SaleListing.findByIdAndUpdate(deal.listing, { status: "available" }),
      SaleCommission.find({ business, deal: deal._id, status: { $in: ["pending", "approved"] } }).lean(),
      SaleOwnerCommission.find({ business, deal: deal._id, status: { $in: ["pending", "approved"] } }).lean(),
    ]);

    // Reverse GL for anything accrued — legacy whole-amount accrual (approved, empty release schedule) or
    // per-tier staged accruals (pending/approved, non-empty release schedule) for both the broker's
    // commission and the company's own owner commission. Roll back deal if any reversal fails.
    const cancellationReason = req.body.cancellationReason ? `Deal cancelled: ${req.body.cancellationReason}` : "Deal cancelled";
    // A commission can reach this point already (partially) paid out — commissionsController.js only
    // advances status to "paid" once the FULL amount is disbursed, so a partial payout leaves status
    // "approved" with paidOutAmount > 0, invisible to the paidCommissionCount guard above. The full
    // reversal below (Dr 2180 commissionAmount / Cr Expense commissionAmount) is only correct when
    // nothing was ever paid out — the original payout already debited 2180 by paidOutAmount when the
    // cash went out, so reversing the FULL amount on top of that overdraws 2180 by exactly
    // paidOutAmount. postPropertySaleCommissionClawbackOnCancellation corrects exactly that gap.
    const clawbackCommissions = brokerCommissions.filter((c) => round2(Number(c.paidOutAmount || 0)) > 0);
    // One at a time, clawbacks last: a failure part-way must not leave some accruals reversed on a deal
    // that is put back to active. Every posting here skips what is already posted/reversed, so on failure
    // the accruals are simply re-posted (restoring the books) and cancelling can be tried again.
    const steps = [
      ...brokerCommissions.flatMap((commission) => {
        if (commission.releaseSchedule?.length) {
          return commission.tierReleases.map((tierRelease) => () =>
            reversePropertySaleCommissionTierRelease({ businessId: business, commission, tierRelease, userId, reason: cancellationReason })
          );
        }
        if (commission.status === "approved") {
          return [() => reversePropertySaleCommissionAccrual({ businessId: business, commission, userId, reason: cancellationReason })];
        }
        return []; // legacy "pending" commission never accrued — nothing to reverse
      }),
      // Reverse whatever is actually in tierReleases — not gated on releaseSchedule.length, since an
      // owner commission created with no staged schedule still gets one synthetic 100% tier posted
      // immediately (see createOwnerCommissionForDeal); this way both the genuinely-staged and the
      // immediate-release case are covered the same way.
      ...ownerCommissions.flatMap((ownerCommission) =>
        (ownerCommission.tierReleases || []).map((tierRelease) => () =>
          reversePropertySaleOwnerCommissionTierRelease({ businessId: business, ownerCommission, tierRelease, userId, reason: cancellationReason })
        )
      ),
      // last: it is one posting, so if it fails nothing of it exists and only the reversals need restoring
      ...clawbackCommissions.map((commission) => () =>
        postPropertySaleCommissionClawbackOnCancellation({
          businessId: business, commission, amount: commission.paidOutAmount, userId, reason: cancellationReason,
        })
      ),
    ];
    try {
      for (const step of steps) await step();
    } catch (glErr) {
      let restored = true;
      try {
        for (const commission of brokerCommissions) {
          if (commission.releaseSchedule?.length) {
            for (const tierRelease of commission.tierReleases || []) {
              await postPropertySaleCommissionTierRelease({ businessId: business, commission, tierRelease, userId });
            }
          } else if (commission.status === "approved") {
            await postPropertySaleCommissionAccrual({ businessId: business, commission, userId });
          }
        }
        for (const ownerCommission of ownerCommissions) {
          for (const tierRelease of ownerCommission.tierReleases || []) {
            await postPropertySaleOwnerCommissionTierRelease({ businessId: business, ownerCommission, tierRelease: { ...tierRelease }, userId });
          }
        }
      } catch {
        restored = false;
      }
      deal.status = "active";
      deal.updatedBy = userId;
      await deal.save();
      await SaleListing.findByIdAndUpdate(deal.listing, { status: "under_contract" });
      return next(createError(422, restored
        ? `GL reversal failed during deal cancellation: ${glErr.message}. Deal has been rolled back to active and its commission postings restored; you can try cancelling again.`
        : `GL reversal failed during deal cancellation: ${glErr.message}. Deal has been rolled back to active, but some commission postings could not be restored — check Ledger Diagnostics.`));
    }
    await Promise.all([
      SaleCommission.updateMany({ business, deal: deal._id, status: { $in: ["pending", "approved"] } }, { status: "cancelled" }),
      SaleOwnerCommission.updateMany({ business, deal: deal._id, status: { $in: ["pending", "approved"] } }, { status: "cancelled" }),
      // Record the receivable on each clawed-back commission itself, not just in the GL — so the
      // amount owed back from the agent is visible on the commission record, not only in the ledger.
      ...clawbackCommissions.map((commission) =>
        SaleCommission.updateOne(
          { _id: commission._id, business },
          { clawbackReceivable: { amount: clawbackSplitOf(commission).fromAgent, createdAt: new Date(), settledAmount: 0, status: "outstanding" } }
        )
      ),
    ]);

    // Forfeit deposit payments to income if requested
    if (depositPayments.length > 0 && depositAction === "forfeit") {
      const forfeitReason = `Deposit forfeited — deal ${deal.dealNumber} cancelled${req.body.cancellationReason ? `: ${req.body.cancellationReason}` : ""}`;
      try {
        await Promise.all(depositPayments.map((payment) =>
          forfeitDepositIncome({ businessId: business, payment, userId, reason: forfeitReason })
        ));
      } catch (glErr) {
        // Forfeit posting failed — log but don't roll back; deal is already cancelled
        // User can post a manual journal entry to fix the GL
        return next(createError(422, `Deal cancelled but deposit forfeit GL posting failed: ${glErr.message}. Post a manual journal entry to transfer deposits from "Buyer Deposit Held" to "Forfeited Deposit Income".`));
      }
    }

    logAuditEvent({
      req, company: business, actor: { id: userId },
      action: "deals.cancel",
      category: "propertySale",
      severity: "critical",
      targetType: "SaleDeal",
      targetId: deal._id,
      targetName: deal.dealNumber,
      message: `Cancelled deal ${deal.dealNumber}${req.body.cancellationReason ? `: ${req.body.cancellationReason}` : ""}`,
      metadata: { depositAction, cancellationReason: req.body.cancellationReason || "" },
    });

    res.status(200).json(deal);
  } catch (err) {
    next(err);
  }
};

export const deleteDeal = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const deleteAdvocateScope = req.saleAdvocateId ? await advocateProjectFilter(req, business, "listing") : {};
    const deal = await SaleDeal.findOne({ _id: req.params.id, business, ...agentFilter(req), ...deleteAdvocateScope }).lean();
    if (!deal) return next(createError(404, "Deal not found"));
    if (deal.status !== "cancelled") return next(createError(400, "Only cancelled deals can be deleted"));

    const paidPayments = await SalePayment.countDocuments({ business, deal: deal._id, status: "paid" });
    if (paidPayments > 0) return next(createError(400, "Cannot delete a deal with confirmed payments — void them first"));

    await Promise.all([
      SalePayment.deleteMany({ business, deal: deal._id }),
      SaleCommission.deleteMany({ business, deal: deal._id }),
      SalePaymentSchedule.deleteMany({ business, deal: deal._id }),
      SaleDeal.findByIdAndDelete(deal._id),
    ]);
    // Remove the deal's uploaded files from disk so they aren't orphaned
    (deal.documents || []).forEach((d) => d?.filename && deleteDocumentFile(d.filename));

    logAuditEvent({
      req, company: business, actor: { id: userId },
      action: "deals.delete",
      category: "propertySale",
      severity: "critical",
      targetType: "SaleDeal",
      targetId: deal._id,
      targetName: deal.dealNumber,
      message: `Deleted cancelled deal ${deal.dealNumber}`,
      metadata: {},
    });

    res.status(200).json({ message: "Deal deleted" });
  } catch (err) {
    next(err);
  }
};

export const sendDealSms = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const advocateScope = req.saleAdvocateId ? await advocateProjectFilter(req, business, "listing") : {};
    const deal = await SaleDeal.findOne({ _id: req.params.id, business, ...agentFilter(req), ...advocateScope })
      .populate("buyer", "fullName phone").lean();
    if (!deal) return next(createError(404, "Deal not found"));
    const phone = String(req.body.phone || deal.buyer?.phone || "").trim();
    const body  = String(req.body.body || "").trim();
    if (!phone) return next(createError(400, "Buyer has no phone number on this deal"));
    if (!body)  return next(createError(400, "Message body is required"));
    await sendAdHocSms({ businessId: business, phone, body, templateKey: "sale_deal_manual" });
    res.json({ success: true, message: "SMS sent" });
  } catch (err) {
    next(err);
  }
};

export const sendDealEmail = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const advocateScope = req.saleAdvocateId ? await advocateProjectFilter(req, business, "listing") : {};
    const [deal, company] = await Promise.all([
      SaleDeal.findOne({ _id: req.params.id, business, ...agentFilter(req), ...advocateScope })
        .populate("buyer",   "fullName email phone buyerNumber")
        .populate("listing", "title listingNumber propertyType location town county askingPrice size sizeUnit")
        .populate("agent",   "fullName")
        .lean(),
      Company.findById(business).select("companyName name phoneNo email").lean(),
    ]);
    if (!deal) return next(createError(404, "Deal not found"));
    const to      = String(req.body.to      || deal.buyer?.email || "").trim();
    const subject = String(req.body.subject || "").trim();
    const body    = String(req.body.body    || "").trim();
    if (!to)      return next(createError(400, "Buyer has no email address on this deal"));
    if (!subject) return next(createError(400, "Email subject is required"));
    if (!body)    return next(createError(400, "Email body is required"));
    const fmtDate = (d) => d ? new Date(d).toLocaleDateString("en-KE", { day: "2-digit", month: "short", year: "numeric" }) : "";
    const fmtNum  = (n) => n != null ? Number(n).toLocaleString() : "";
    const vars = {
      // Buyer
      buyerName:            deal.buyer?.fullName      || "Buyer",
      buyerNumber:          deal.buyer?.buyerNumber   || "",
      phone:                deal.buyer?.phone         || "",
      email:                deal.buyer?.email         || "",
      // Deal
      dealNumber:           deal.dealNumber           || "",
      dealStatus:           deal.status               || "",
      salePrice:            fmtNum(deal.agreedPrice),
      dealDate:             fmtDate(deal.dealDate),
      expectedClosingDate:  fmtDate(deal.expectedClosingDate),
      actualClosingDate:    fmtDate(deal.actualClosingDate),
      titleTransferDate:    fmtDate(deal.titleTransferDate),
      stampDuty:            fmtNum(deal.stampDutyAmount),
      // Listing / Property
      listingTitle:         deal.listing?.title          || "",
      listingNumber:        deal.listing?.listingNumber  || "",
      propertyType:         deal.listing?.propertyType   || "",
      propertyLocation:     deal.listing?.location       || "",
      propertyTown:         deal.listing?.town           || "",
      propertyCounty:       deal.listing?.county         || "",
      propertySize:         deal.listing?.size != null ? `${deal.listing.size} ${deal.listing.sizeUnit || ""}`.trim() : "",
      askingPrice:          fmtNum(deal.listing?.askingPrice),
      // Agent
      agentName:            deal.agent?.fullName         || "",
      // Company
      companyName:          company?.companyName || company?.name || "",
      companyPhone:         company?.phoneNo     || "",
      companyEmail:         company?.email       || "",
    };
    await sendAdHocEmail({ businessId: business, to, subject: fillPlaceholders(subject, vars), bodyText: fillPlaceholders(body, vars) });
    res.json({ success: true, message: "Email sent" });
  } catch (err) {
    next(err);
  }
};

// ── Convert accepted/pending offer directly into a deal ─────────────────────
export const createDealFromOffer = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId   = currentUserId(req);

    // The duplicate-deal lookup is independent of the offer fetch — run both together; the checks
    // below still evaluate in the original order so error precedence is unchanged.
    const [offer, existingDeal] = await Promise.all([
      SaleOffer.findOne({ _id: req.params.offerId, business, ...agentFilter(req) }).populate("listing buyer agent").lean(),
      SaleDeal.findOne({ business, offer: req.params.offerId }).select("_id").lean(),
    ]);
    if (!offer) return next(createError(404, "Offer not found"));
    if (TERMINAL_OFFER_STATUSES.includes(offer.status)) {
      return next(createError(400, `Cannot convert a ${offer.status} offer to a deal`));
    }
    if (!offer.listing || !offer.buyer) return next(createError(400, "Offer has a missing listing or buyer"));
    // offer.listing is already a full lean listing doc from the populate above — reuse it, keeping the
    // tenant check the old re-fetch enforced (persistNewDeal's atomic claim remains the concurrency gate).
    const listing = String(offer.listing.business) === String(business) ? offer.listing : null;
    if (!listing) return next(createError(400, "Listing not found"));
    if (listing.status === "sold")           return next(createError(400, "Listing is already sold"));
    if (listing.status === "under_contract") return next(createError(400, "Listing already has an active deal"));

    if (existingDeal) return next(createError(400, "A deal already exists for this offer"));

    const agreedPrice = Number(req.body.agreedPrice ?? offer.counterOfferAmount ?? offer.offerAmount);
    const {
      commissionRateOverride, commissionTypeOverride, commissionAmountOverride, whtRate,
      brokerCommissionTiersOverride, ownerCommissionTiersOverride, ...rest
    } = req.body;
    const sanitized = sanitizeDealBody(rest);
    // A converted offer can carry its own release schedule, same as a deal entered directly
    const tiers = parseTierOverrides({ brokerCommissionTiersOverride, ownerCommissionTiersOverride });
    if (tiers.error) return next(createError(400, tiers.error));

    // Same override-else-inherit shape as agreedPrice above: an explicit additionalCharges in the
    // request wins (already validated against the business's configured charge types); otherwise the
    // offer's own charges carry straight over (they were already valid when saved to the offer, so no
    // re-validation needed for that fallback).
    let additionalCharges = offer.additionalCharges || [];
    if (rest.additionalCharges !== undefined) {
      const chargesError = await applyAdditionalCharges(sanitized, rest.additionalCharges, business);
      if (chargesError) return next(createError(400, chargesError));
      additionalCharges = sanitized.additionalCharges;
    }

    // The offer may already carry its own agent (set when the offer was first created) — the convert
    // form can still assign a different agent for this specific deal, same as a plain (non-offer) deal
    // lets you pick any agent. Omitting "agent" entirely (older callers) keeps today's exact behavior —
    // always the offer's own agent.
    let agentDoc = offer.agent || null;
    if (sanitized.agent) {
      agentDoc = await SaleAgent.findOne({ _id: sanitized.agent, business }).lean();
      if (!agentDoc) return next(createError(400, "Agent not found"));
    }

    // Unlike agent, an offer carries no advocate of its own to fall back to — omitted means "use the
    // listing/project's default resolution at query time" (advocateScope.js), not "keep some prior value".
    let advocateDoc = null;
    if (sanitized.advocate) {
      advocateDoc = await SaleAdvocate.findOne({ _id: sanitized.advocate, business }).lean();
      if (!advocateDoc) return next(createError(400, "Advocate not found"));
    }

    const dealNumber = await generateSequentialNumber(SaleDeal, business, "DL");
    const dealDoc = new SaleDeal({
      business, dealNumber,
      offer:    offer._id,
      listing:  offer.listing._id,
      buyer:    offer.buyer._id,
      agent:    agentDoc?._id ?? null,
      advocate: advocateDoc?._id ?? null,
      agreedPrice,
      additionalCharges,
      paymentPlan:         sanitized.paymentPlan || "installment",
      dealDate:            sanitized.dealDate            || new Date(),
      expectedClosingDate: sanitized.expectedClosingDate || null,
      notes:               sanitized.notes               || offer.notes || "",
      // Deposit-only projects: the deal's own deposit % and programme number (persistNewDeal falls back to
      // the project default and clears both for full-price projects)
      depositPct:          sanitized.depositPct ?? null,
      programmeReference:  sanitized.programmeReference || "",
      createdBy: userId,
      updatedBy: userId,
    });

    await persistNewDeal({
      business, userId, dealDoc, listing,
      agent: agentDoc,
      offer: { _id: offer._id, status: offer.status },
      commissionArgs: {
        listingId: offer.listing._id, buyerId: offer.buyer._id,
        agreedPrice,
        overrides: { commissionRateOverride, commissionTypeOverride, commissionAmountOverride, whtRate },
        brokerTiersOverride: tiers.brokerTiersOverride, ownerTiersOverride: tiers.ownerTiersOverride,
      },
    });

    auditSale(req, business, { action: "deals.create", targetType: "SaleDeal", target: dealDoc, label: dealDoc.dealNumber, message: `Recorded sale ${dealDoc.dealNumber} from offer ${offer.offerNumber || ""} · ${auditMoney(dealDoc.agreedPrice)}` });
    const populated = await populateDeal(SaleDeal.findById(dealDoc._id)).lean();
    res.status(201).json({ ...populated, ...dealTotals(populated, 0) });
  } catch (err) {
    next(err);
  }
};

// ── Deal documents ───────────────────────────────────────────────────────────
export const uploadDealDocument = async (req, res, next) => {
  // multer has already written the file to disk — remove it on every failure path
  const discardUpload = () => { if (req.file?.filename) deleteDocumentFile(req.file.filename); };
  try {
    const business = resolveActiveBusinessId(req);
    const userId   = currentUserId(req);
    const uploadAdvocateScope = req.saleAdvocateId ? await advocateProjectFilter(req, business, "listing") : {};
    const deal = await SaleDeal.findOne({ _id: req.params.id, business, ...agentFilter(req), ...uploadAdvocateScope });
    if (!deal) { discardUpload(); return next(createError(404, "Deal not found")); }
    if (!req.file)  return next(createError(400, "No file uploaded"));

    deal.documents.push({
      label:        String(req.body.label || "").trim() || req.file.originalname,
      originalName: req.file.originalname,
      filename:     req.file.filename,
      mimetype:     req.file.mimetype,
      size:         req.file.size,
      uploadedAt:   new Date(),
      uploadedBy:   userId,
    });
    await deal.save();
    res.status(201).json(deal.documents[deal.documents.length - 1]);
  } catch (err) {
    discardUpload();
    next(err);
  }
};

export const deleteDealDocument = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const docAdvocateScope = req.saleAdvocateId ? await advocateProjectFilter(req, business, "listing") : {};
    const deal = await SaleDeal.findOne({ _id: req.params.id, business, ...agentFilter(req), ...docAdvocateScope });
    if (!deal) return next(createError(404, "Deal not found"));
    const doc = deal.documents.id(req.params.docId);
    if (!doc) return next(createError(404, "Document not found"));
    const filename = doc.filename;
    doc.deleteOne();
    await deal.save();
    deleteDocumentFile(filename);
    res.json({ message: "Document deleted" });
  } catch (err) {
    next(err);
  }
};

const LEGAL_STATUSES = ["not_prepared", "under_preparation", "sent_to_customer", "pending_signature", "signed_confirmed", "cancelled"];

// Deliberately separate from saleAgreementUploaded/saleAgreementUrl (a simple "a file was attached"
// flag, untouched here) and from updateDeal's generic field editor — only this dedicated, audited
// action can move legalStatus.status, so the system never infers "lawyer-confirmed" just because an
// offer was accepted, a deposit was received, or a document was uploaded (see SaleDeal.js's comment).
export const updateLegalStatus = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const { status, documentReference = "", lawFirm = "" } = req.body;
    if (!LEGAL_STATUSES.includes(status)) return next(createError(400, "Invalid legal status"));

    const dealAdvocateScope = req.saleAdvocateId ? await advocateProjectFilter(req, business, "listing") : {};

    // "Signed" is a lawyer's statement, so it is recorded only with the evidence for it: the signed
    // agreement uploaded on the sale, a named lawyer, and the lawyer's confirmation reference.
    if (status === "signed_confirmed") {
      const current = await SaleDeal.findOne({ _id: req.params.id, business, ...agentFilter(req), ...dealAdvocateScope })
        .select("documents advocate").lean();
      if (!current) return next(createError(404, "Deal not found"));
      const missing = [];
      if (!current.documents?.length) missing.push("upload the signed sale agreement to this sale");
      if (!current.advocate && !String(lawFirm || "").trim()) missing.push("name the lawyer or law firm");
      if (!String(documentReference || "").trim()) missing.push("enter the lawyer's confirmation reference");
      if (missing.length) return next(createError(400, `Before marking the agreement signed: ${missing.join("; ")}`));
    }

    const deal = await SaleDeal.findOneAndUpdate(
      { _id: req.params.id, business, ...agentFilter(req), ...dealAdvocateScope },
      {
        legalStatus: {
          status,
          documentReference: String(documentReference || "").trim(),
          lawFirm: String(lawFirm || "").trim(),
          confirmedAt: status === "signed_confirmed" ? new Date() : null,
          confirmedBy: status === "signed_confirmed" ? userId : null,
        },
        updatedBy: userId,
      },
      { new: true, runValidators: true }
    ).lean();
    if (!deal) return next(createError(404, "Deal not found"));

    logAuditEvent({
      req, company: business, actor: { id: userId },
      action: "deals.legal_status_update",
      category: "propertySale",
      severity: "important",
      targetType: "SaleDeal",
      targetId: deal._id,
      targetName: deal.dealNumber,
      message: `Legal status for deal ${deal.dealNumber} set to "${status}"`,
      metadata: { status, lawFirm: deal.legalStatus.lawFirm },
    });

    res.status(200).json(deal);
  } catch (err) {
    next(err);
  }
};
