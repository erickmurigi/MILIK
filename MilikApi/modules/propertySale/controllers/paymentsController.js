import mongoose from "mongoose";
import { auditSale, auditMoney } from "../services/saleAudit.js";
import { createError } from "../../../utils/error.js";
import ChartOfAccount from "../../../models/ChartOfAccount.js";
import SalePayment from "../models/SalePayment.js";
import SaleDeal from "../models/SaleDeal.js";
import SaleListing from "../models/SaleListing.js";
import SaleProject from "../models/SaleProject.js";
import SaleAdvocate from "../models/SaleAdvocate.js";
import SaleSettings from "../models/SaleSettings.js";
import SalePaymentSchedule from "../models/SalePaymentSchedule.js";
import { round2 } from "../../../utils/math.js";
import { currentUserId, generateSequentialNumber, resolveActiveBusinessId } from "../services/businessScope.js";
import { agentFilter, ownDealIds } from "../middleware/agentScope.js";
import { ownAdvocateDealIds, advocateProjectFilter } from "../middleware/advocateScope.js";
import {
  postPropertySalePaymentLedger,
  reversePropertySalePaymentLedger,
} from "../services/propertySaleAccountingService.js";
import { sumPaidForDeal, sumPaidByChargeType, percentPaid, dealAdvocateTrustBalance } from "../services/dealProgress.js";
import { expectedCollectionMethod } from "../services/projectMode.js";
import { sanitizePaymentAllocations, chargeCapForDeal, chargeLabelForDeal } from "../services/chargeTypes.js";
import { deleteDocumentFile } from "../middleware/dealDocumentUpload.js";
import { applyTierCrossings } from "../services/commissionReleaseService.js";
import { claimPaymentReference, releasePaymentReference } from "../../../services/paymentReferenceGuard.js";
import { voucherReferenceKey } from "../../../utils/voucherReference.js";
import { logAuditEvent } from "../../../utils/auditLogger.js";
import { attachResolvedCompany } from "../../../controllers/verifyToken.js";
import { hasCompanyActionPermission, isSystemAdminUser } from "../../../utils/permissionControl.js";
import { withSaleDateRange } from "../services/saleDateRange.js";
import SaleBuyer from "../models/SaleBuyer.js";
import { andInto, wordsSearchFilter } from "../services/saleSearch.js";
import { cleanTerm } from "../../../utils/listSearch.js";
import { escapeRegex } from "../../../utils/escapeRegex.js";

const SOURCE_MODEL = "SalePayment";

// Agent-scoped or advocate-scoped users only see payments on their own deals (query fragment; empty for
// everyone else). The two scopes are mutually exclusive in practice (a user is linked to at most one of
// SaleAgent/SaleAdvocate), so whichever lookup returns a restriction (non-null) wins.
const dealScope = async (req, business) => {
  const agentIds = await ownDealIds(req, business);
  if (agentIds) return { deal: { $in: agentIds } };
  const advocateIds = await ownAdvocateDealIds(req, business);
  if (advocateIds) return { deal: { $in: advocateIds } };
  return {};
};

// The project a deal's listing belongs to (null for standalone listings) — its advocate is the payment's
// default advocate, and its "money collected by" setting is the payment's default collection method.
const resolveListingProject = async (business, listingId) => {
  if (!listingId) return null;
  const listing = await SaleListing.findOne({ business, _id: listingId }).select("project").lean();
  if (!listing?.project) return null;
  return SaleProject.findOne({ business, _id: listing.project })
    .select("name assignedAdvocate owner collectionMode salesMode moneyCollectedBy").lean();
};

const METHOD_LABEL = { advocate_trust: "the advocate's trust account", direct: "the company" };

// A payment taken differently from its project's "money collected by" needs a reason (kept on the
// payment and in the audit log). Returns { reason } or { error }.
const collectionOverride = (project, method, rawReason) => {
  const expected = expectedCollectionMethod(project);
  if (!expected || method === expected) return { reason: "" };
  const reason = String(rawReason || "").trim();
  if (reason.length < 5) {
    return { error: `${project.name} is set up for buyers to pay ${METHOD_LABEL[expected]}. To record this one as paid to ${METHOD_LABEL[method]}, give a reason` };
  }
  return { reason: reason.slice(0, 300) };
};

// An advocate must belong to this business and be active
const resolveAdvocate = async (businessId, advocateId) => {
  if (!advocateId || !mongoose.isValidObjectId(String(advocateId))) return null;
  return SaleAdvocate.findOne({ _id: advocateId, business: businessId, status: "active" }).select("_id").lean();
};

// Deep-populate: deal includes nested listing + buyer so receipt/table fields work
const populatePayment = (query) =>
  query.populate({
    path: "deal",
    // additionalCharges is needed so a receipt can label each allocation row (Water Deposit, etc.)
    // rather than just show the chargeType code.
    select: "dealNumber agreedPrice status additionalCharges",
    populate: [
      { path: "listing", select: "title listingNumber propertyType" },
      { path: "buyer",   select: "fullName buyerNumber phone email" },
    ],
  });

const sanitizePaymentBody = (body) => {
  const out = { ...body };
  if ("amount" in out)      out.amount      = out.amount      !== "" && out.amount      != null ? Number(out.amount)      : 0;
  if ("paymentDate" in out) out.paymentDate = out.paymentDate || null;
  // Normalize so an empty/omitted value lands on the documented default rather than tripping enum validation
  if ("collectionMethod" in out) out.collectionMethod = out.collectionMethod === "advocate_trust" ? "advocate_trust" : "direct";
  // allocations needs the deal's own additionalCharges to validate against — handled separately by
  // createPayment/updatePayment via sanitizePaymentAllocations, not here.
  delete out.allocations;
  return out;
};

// Resolve a cashbook ChartOfAccount from an _id sent by the frontend
const resolveCashbook = async (businessId, cashbookId) => {
  if (!cashbookId || !mongoose.isValidObjectId(String(cashbookId))) return null;
  return ChartOfAccount.findOne({
    _id: cashbookId,
    business: businessId,
    isPosting: { $ne: false },
    isHeader:  { $ne: true },
  }).lean();
};

const OVERPAY_TOLERANCE = 0.01;
const LOCKED_DEAL_STATUSES = ["closed", "cancelled"];

const overpaymentError = (amount, remaining, label = "remaining balance") =>
  createError(400, `Payment of ${Number(amount).toLocaleString()} exceeds ${label} of ${remaining.toLocaleString("en-KE", { minimumFractionDigits: 2 })}`);

// The portion of an amount that counts toward the purchase price — matches PURCHASE_PRICE_PAID_EXPR's
// own fallback (no allocations = the whole amount is the price). Shared by updatePayment and
// confirmPayment, both of which need "how much of THIS payment moves sale-price progress."
const pricePortionOf = (amount, allocs) =>
  allocs?.length ? (allocs.find((a) => a.chargeType === "purchase_price")?.amount || 0) : Number(amount);

// Payments on a closed/cancelled deal cannot be voided or edited: closing/cancelling posts separate
// deposit-transfer / forfeit GL entries that payment-level reversal does not touch.
const lockedDealError = (dealStatus, action) =>
  LOCKED_DEAL_STATUSES.includes(dealStatus)
    ? createError(409, `Cannot ${action} a payment on a ${dealStatus} deal. Reverse or reopen the deal through the deal workflow first.`)
    : null;

export const listPayments = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const bId = new mongoose.Types.ObjectId(String(business));
    const { deal = "", buyer = "", paymentType = "", paymentMethod = "", status = "", search = "", dateFrom = "", dateTo = "" } = req.query;
    const page  = Math.max(1, parseInt(req.query.page)  || 1);
    const limit = Math.min(200, parseInt(req.query.limit) || 50);
    const skip  = (page - 1) * limit;

    const filter = { business };
    if (deal)          filter.deal          = new mongoose.Types.ObjectId(String(deal));
    if (buyer)         filter.buyer         = new mongoose.Types.ObjectId(String(buyer));
    if (paymentType)   filter.paymentType   = paymentType;
    if (paymentMethod) filter.paymentMethod = paymentMethod;
    if (status)        filter.status        = status;
    withSaleDateRange(filter, "paymentDate", dateFrom, dateTo);

    const scopedDealFilter = await dealScope(req, business);
    if (scopedDealFilter.deal) andInto(filter, scopedDealFilter);
    // receipt no., reference, or the buyer (name / number / phone) — on the payment or on its deal
    const term = cleanTerm(search);
    if (term) {
      const rx = new RegExp(escapeRegex(term), "i");
      const buyerIds = await SaleBuyer.distinct("_id", { business, ...wordsSearchFilter(term, ["fullName", "buyerNumber", "phone"], { phoneFields: ["phone"] }) });
      const dealIds = buyerIds.length ? await SaleDeal.distinct("_id", { business, buyer: { $in: buyerIds } }) : [];
      andInto(filter, { $or: [{ paymentNumber: rx }, { reference: rx }, { buyer: { $in: buyerIds } }, { deal: { $in: dealIds } }] });
    }

    // "Collected" follows every filter on the list (dates, type, method, search…) but only ever counts
    // paid receipts, so a list filtered to another status has nothing collected.
    const collectedMatch = { ...filter, business: bId, status: "paid" };

    const [payments, total, [agg]] = await Promise.all([
      populatePayment(SalePayment.find(filter).sort({ paymentDate: -1 }).skip(skip).limit(limit)).lean(),
      SalePayment.countDocuments(filter),
      status && status !== "paid" ? [] : SalePayment.aggregate([
        { $match: collectedMatch },
        { $group: { _id: null, totalCollected: { $sum: "$amount" } } },
      ]),
    ]);

    res.status(200).json({ data: payments, total, totalCollected: agg?.totalCollected || 0, page, pages: Math.ceil(total / limit) || 1 });
  } catch (err) {
    next(err);
  }
};

export const getPayment = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const payment = await populatePayment(SalePayment.findOne({ _id: req.params.id, business, ...(await dealScope(req, business)) })).lean();
    if (!payment) return next(createError(404, "Payment not found"));
    res.status(200).json(payment);
  } catch (err) {
    next(err);
  }
};

// sale-payments.process is the finance-confirmation right (same as the Confirm route).
const canConfirmPayments = async (req) => {
  if (isSystemAdminUser(req.user)) return true;
  const company = await attachResolvedCompany(req);
  return hasCompanyActionPermission({ user: req.user, company, moduleKey: "propertySale", resource: "sale-payments", action: "process" });
};

export const createPayment = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId   = currentUserId(req);

    // Advocate-scoped users can only record payments against deals under their own assigned project(s)
    const advocateScopeFilter = req.saleAdvocateId ? await advocateProjectFilter(req, business, "listing") : {};
    const deal = await SaleDeal.findOne({ _id: req.body.deal, business, ...agentFilter(req), ...advocateScopeFilter }).lean();
    if (!deal) return next(createError(400, "Deal not found"));
    if (deal.status !== "active") return next(createError(400, "Payments can only be recorded for active deals"));
    if (deal.collectionMode === "deposit_only") {
      return next(createError(400, "The buyer pays the programme directly on a deposit-only deal — confirm the deposit on the deal instead of recording a payment"));
    }

    // Only present when this payment is split across the deal's purchase price AND/OR its additional
    // charges (SaleDeal.additionalCharges) — validated against what THIS deal actually has. Absent
    // (every payment on every deal that never uses additional charges, and every payment that
    // predates this feature) means "the whole amount is the purchase price," exactly today's
    // behavior, and nothing below this point changes for that case.
    const { allocations, error: allocError } = sanitizePaymentAllocations(req.body.allocations, req.body.amount, deal.additionalCharges);
    if (allocError) return next(createError(400, allocError));

    // Resolve cashbook in parallel with the deal's paid-to-date total(s) — independent lookups.
    // cashbook is still validated/stored even for an advocate_trust payment (kept for consistency with the
    // existing field and in case the record is later corrected to "direct") — the accounting service simply
    // ignores it for the debit side while collectionMethod stays "advocate_trust".
    const [totalPaid, cashbookAcc, paidByChargeType, dealProject] = await Promise.all([
      sumPaidForDeal(business, deal._id),
      resolveCashbook(business, req.body.cashbook),
      allocations ? sumPaidByChargeType(business, deal._id) : Promise.resolve(null),
      resolveListingProject(business, deal.listing),
    ]);

    if (allocations) {
      // Each allocation line is checked against ITS OWN obligation's cap — a water-deposit line can
      // never overpay using headroom from the purchase price, or vice versa.
      for (const a of allocations) {
        const cap = chargeCapForDeal(a.chargeType, deal);
        const already = paidByChargeType.get(a.chargeType) || 0;
        if (round2(already + a.amount) > round2(cap) + OVERPAY_TOLERANCE) {
          const label = chargeLabelForDeal(a.chargeType, deal);
          return next(overpaymentError(a.amount, round2(cap - already), `the remaining "${label}" balance`));
        }
      }
    } else {
      // No explicit allocations sent at all — every deal with no additionalCharges, AND every caller
      // that doesn't know about allocations (bulk/mobile import flows in particular — see
      // mobileContract.test.js's "record payment failures the sheet relies on" test, which this exact
      // guard backs). This stays a hard reject, unchanged: an overpayment becoming an "unapplied"
      // credit (below) is a deliberate, explicit action the Property Sales UI now takes by sending a
      // real `allocations` array (including "unapplied") once the typed amount exceeds the balance —
      // never a silent fallback for a bare `amount` that could just as easily be a data-entry typo.
      const remaining  = round2(deal.agreedPrice - totalPaid);
      if (Number(req.body.amount) > remaining + OVERPAY_TOLERANCE) {
        return next(overpaymentError(req.body.amount, remaining));
      }
    }

    if (req.body.cashbook && !cashbookAcc) {
      return next(createError(400, "Selected cashbook account not found"));
    }

    // Advocate: explicit body value (validated) > the scoped advocate's own id > auto-filled from the
    // deal's listing's project.assignedAdvocate (mirrors dealsController.js's resolveListingOwner pattern).
    let advocateId = null;
    if (req.body.advocate) {
      const advocateAcc = await resolveAdvocate(business, req.body.advocate);
      if (!advocateAcc) return next(createError(400, "Selected advocate not found or inactive"));
      advocateId = advocateAcc._id;
    } else if (req.saleAdvocateId) {
      advocateId = req.saleAdvocateId;
    } else {
      advocateId = dealProject?.assignedAdvocate || null;
    }

    // Collection method: what the caller chose, else what the project says (so mobile/imports follow it too)
    const expectedMethod = expectedCollectionMethod(dealProject);
    const collectionMethod = req.body.collectionMethod
      ? (req.body.collectionMethod === "advocate_trust" ? "advocate_trust" : "direct")
      : (expectedMethod || "direct");
    const override = collectionOverride(dealProject, collectionMethod, req.body.collectionOverrideReason);
    if (override.error) return next(createError(400, override.error));
    if (collectionMethod === "advocate_trust" && !advocateId) {
      return next(createError(400, "Pick the advocate who received this payment"));
    }

    // A caller that explicitly sends isConfirmed (true OR false) is always respected — mirrors
    // rentPayment.js's identical convention for PMS receipts. Only when it's omitted does the
    // company's own saleSettings.paymentConfirmation policy decide. "on_save" (the default) keeps
    // every existing company's exact current behavior: immediately confirmed, GL posted right away.
    // "on_review" (test 6.4/6.6/6.7) records it as "pending" instead — real money already received,
    // but nothing posts to the books and no receipt is valid until someone with the separate
    // sale-payments.process permission confirms it (confirmPayment, below).
    const explicitConfirmed = Object.prototype.hasOwnProperty.call(req.body || {}, "isConfirmed")
      ? req.body.isConfirmed === true
      : null;
    const onReview = (await SaleSettings.findOne({ business }).select("paymentConfirmation").lean())?.paymentConfirmation === "on_review";
    // Under finance review, only someone who may confirm payments can skip the review by sending
    // isConfirmed:true; anyone else's payment is recorded pending like everybody's.
    const isConfirmedOnCreate = explicitConfirmed === false
      ? false
      : !onReview || (explicitConfirmed === true && (await canConfirmPayments(req)));

    const paymentNumber = await generateSequentialNumber(SalePayment, business, "PMT");
    const payment = await SalePayment.create({
      ...sanitizePaymentBody(req.body),
      collectionMethod,
      collectionOverrideReason: override.reason,
      business,
      paymentNumber,
      cashbook: cashbookAcc?._id || null,
      advocate: advocateId || null,
      listing:  deal.listing,
      buyer:    deal.buyer,
      status:   isConfirmedOnCreate ? "paid" : "pending",
      ...(isConfirmedOnCreate && { confirmedAt: new Date(), confirmedBy: userId }),
      allocations: allocations || [],
      createdBy: userId,
      updatedBy: userId,
    });

    // Claim the reference before any GL work — a duplicate here must never leave a GL entry to unwind.
    try {
      await claimPaymentReference({ business, reference: payment.reference, sourceModel: SOURCE_MODEL, sourceId: payment._id });
    } catch (refErr) {
      await SalePayment.deleteOne({ _id: payment._id });
      return next(refErr);
    }

    // Everything below — the race re-check, GL posting, commission tier crossing — only applies to a
    // CONFIRMED payment. sumPaidForDeal only ever counts status:"paid" payments, so a "pending" one is
    // invisible to every one of these anyway (nothing to post, no tier could have moved); skipping the
    // block entirely for it is just avoiding dead work, not a behavior change on the confirmed path.
    if (isConfirmedOnCreate) {
      // The check above is read-then-write, so two concurrent submits can both pass it. Re-check after
      // the insert (before any GL posting): if the deal is now overpaid, remove this payment and
      // reject. Worst case under a true race is that both requests are rejected; never that both are kept.
      const totalAfter = await sumPaidForDeal(business, deal._id);
      if (round2(totalAfter) > round2(deal.agreedPrice) + OVERPAY_TOLERANCE) {
        await SalePayment.deleteOne({ _id: payment._id });
        await releasePaymentReference({ business, reference: payment.reference, sourceModel: SOURCE_MODEL, sourceId: payment._id }).catch(() => {});
        return next(overpaymentError(payment.amount, round2(deal.agreedPrice - (totalAfter - payment.amount))));
      }
      // Same race re-check as above, one per allocated charge type — totalAfter above only re-verifies
      // the purchase-price slice (sumPaidForDeal counts nothing else).
      if (allocations) {
        const paidByChargeTypeAfter = await sumPaidByChargeType(business, deal._id);
        for (const a of allocations) {
          const cap = chargeCapForDeal(a.chargeType, deal);
          if (round2(paidByChargeTypeAfter.get(a.chargeType) || 0) > round2(cap) + OVERPAY_TOLERANCE) {
            await SalePayment.deleteOne({ _id: payment._id });
            await releasePaymentReference({ business, reference: payment.reference, sourceModel: SOURCE_MODEL, sourceId: payment._id }).catch(() => {});
            const label = chargeLabelForDeal(a.chargeType, deal);
            return next(overpaymentError(payment.amount, round2(cap - (paidByChargeTypeAfter.get(a.chargeType) - a.amount)), `the remaining "${label}" balance`));
          }
        }
      }

      try {
        await postPropertySalePaymentLedger({
          businessId: business,
          payment,
          userId,
          cashbookAccountId: cashbookAcc?._id || null,
        });
      } catch (glErr) {
        // GL failed — delete the payment so DB and ledger stay in sync
        await SalePayment.deleteOne({ _id: payment._id });
        await releasePaymentReference({ business, reference: payment.reference, sourceModel: SOURCE_MODEL, sourceId: payment._id }).catch(() => {});
        return next(createError(422, `Payment saved but GL posting failed: ${glErr.message}. Payment has been rolled back.`));
      }

      try {
        await applyTierCrossings({
          businessId: business, dealId: deal._id, userId,
          previousPctPaid: percentPaid(totalPaid, deal.agreedPrice),
          newPctPaid: percentPaid(totalAfter, deal.agreedPrice),
        });
      } catch (tierErr) {
        // Never leave a payment recorded with an un-posted tier — unwind the payment and its GL together.
        await reversePropertySalePaymentLedger({ businessId: business, payment, userId }).catch(() => {});
        await SalePayment.deleteOne({ _id: payment._id });
        await releasePaymentReference({ business, reference: payment.reference, sourceModel: SOURCE_MODEL, sourceId: payment._id }).catch(() => {});
        return next(createError(422, `Payment saved but commission tier posting failed: ${tierErr.message}. Payment has been rolled back.`));
      }
    }

    auditSale(req, business, { action: "payments.create", targetType: "SalePayment", target: payment, label: payment.paymentNumber, message: `Recorded payment ${payment.paymentNumber} · ${auditMoney(payment.amount)}${payment.status === "pending" ? " (awaiting finance confirmation)" : ""}${override.reason ? ` · paid to ${METHOD_LABEL[collectionMethod]} instead of the project's usual — ${override.reason}` : ""}`, metadata: { deal: String(payment.deal), status: payment.status, reference: payment.reference, collectionMethod, ...(override.reason && { collectionOverrideReason: override.reason }) } });
    const populated = await populatePayment(SalePayment.findById(payment._id)).lean();
    res.status(201).json(populated);
  } catch (err) {
    next(err);
  }
};

// Confirms a "pending" payment (test 6.4/6.6/6.7 — recorded now, posted to the books only once finance
// reviews it) — gated on its own "process" permission, separate from "create", so a sales executive
// who can record a payment still can't be the one who confirms it. Re-runs the exact same overpayment
// guards createPayment's confirmed path runs, since time may have passed since it was recorded (other
// payments on the same deal could have been confirmed in the meantime).
export const confirmPayment = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId   = currentUserId(req);

    let payment = await SalePayment.findOne({ _id: req.params.id, business, ...(await dealScope(req, business)) });
    if (!payment) return next(createError(404, "Payment not found"));
    if (payment.status !== "pending") return next(createError(400, `Only a pending payment can be confirmed (this one is "${payment.status}")`));

    const deal = await SaleDeal.findOne({ _id: payment.deal, business }).lean();
    if (!deal) return next(createError(404, "Deal not found"));

    const totalPaidBefore = await sumPaidForDeal(business, deal._id);
    const totalAfter = round2(totalPaidBefore + pricePortionOf(payment.amount, payment.allocations));
    if (round2(totalAfter) > round2(deal.agreedPrice) + OVERPAY_TOLERANCE) {
      return next(overpaymentError(payment.amount, round2(deal.agreedPrice - totalPaidBefore)));
    }
    if (payment.allocations?.length) {
      const paidByChargeType = await sumPaidByChargeType(business, deal._id);
      for (const a of payment.allocations) {
        const cap = chargeCapForDeal(a.chargeType, deal);
        const already = paidByChargeType.get(a.chargeType) || 0;
        if (round2(already + a.amount) > round2(cap) + OVERPAY_TOLERANCE) {
          const label = chargeLabelForDeal(a.chargeType, deal);
          return next(overpaymentError(a.amount, round2(cap - already), `the remaining "${label}" balance`));
        }
      }
    }

    // Claimed atomically: two people pressing Confirm at once must not post the payment twice.
    const claimed = await SalePayment.findOneAndUpdate(
      { _id: payment._id, business, status: "pending" },
      { $set: { status: "paid", confirmedAt: new Date(), confirmedBy: userId, updatedBy: userId } },
      { new: true }
    );
    if (!claimed) return next(createError(409, "This payment was just confirmed by someone else"));
    payment = claimed;

    try {
      await postPropertySalePaymentLedger({
        businessId: business,
        payment,
        userId,
        cashbookAccountId: payment.cashbook || null,
      });
    } catch (glErr) {
      payment.status = "pending";
      payment.confirmedAt = null;
      payment.confirmedBy = null;
      await payment.save();
      return next(createError(422, `GL posting failed: ${glErr.message}. The payment is still pending — fix the issue and confirm again.`));
    }

    try {
      await applyTierCrossings({
        businessId: business, dealId: deal._id, userId,
        previousPctPaid: percentPaid(totalPaidBefore, deal.agreedPrice),
        newPctPaid: percentPaid(totalAfter, deal.agreedPrice),
      });
    } catch (tierErr) {
      await reversePropertySalePaymentLedger({ businessId: business, payment, userId }).catch(() => {});
      payment.status = "pending";
      payment.confirmedAt = null;
      payment.confirmedBy = null;
      await payment.save();
      return next(createError(422, `Commission tier posting failed: ${tierErr.message}. The payment is still pending — fix the issue and confirm again.`));
    }

    auditSale(req, business, { action: "payments.confirm", targetType: "SalePayment", target: payment, label: payment.paymentNumber, message: `Finance confirmed payment ${payment.paymentNumber} · ${auditMoney(payment.amount)}` });
    const populated = await populatePayment(SalePayment.findById(payment._id)).lean();
    res.status(200).json(populated);
  } catch (err) {
    next(err);
  }
};

export const updatePayment = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId   = currentUserId(req);

    // Computed once and reused below — for an advocate-scoped caller this resolves through
    // ownAdvocateDealIds -> ownListingIds (3 queries); resolving it twice in the same request (once per
    // SalePayment lookup) doubled that for no reason, since nothing in between changes the caller's scope.
    const scope = await dealScope(req, business);
    const old = await SalePayment.findOne({ _id: req.params.id, business, ...scope }).lean();
    if (!old) return next(createError(404, "Payment not found"));
    if (old.status === "cancelled") return next(createError(400, "Cannot edit a voided payment"));
    // The take-on line was booked in the old system: editing it here would post it to the books
    if (old.isTakeOn) return next(createError(400, "This is the amount paid before going live on Milik — void it and bring the sale in again to correct it"));

    const dealForUpdate = await SaleDeal.findOne({ _id: old.deal, business }).select("status agreedPrice additionalCharges").lean();

    const {
      business: _b, paymentNumber: _n, createdBy: _c,
      deal: _d, listing: _l, buyer: _by, status: _s,
      ...rawUpdates
    } = req.body;
    const updates = sanitizePaymentBody(rawUpdates);

    // A payment that already carries allocations can't have its amount changed without resubmitting
    // a matching split — there's no way to infer how the new total should divide across charges.
    // A payment with no allocations keeps today's exact behavior unless this update introduces some.
    const oldAllocations = old.allocations || [];
    let allocations; // stays undefined when allocations aren't involved in this update at all
    if (rawUpdates.allocations !== undefined) {
      const effectiveAmount = updates.amount !== undefined ? Number(updates.amount) : Number(old.amount);
      const { allocations: validated, error: allocError } = sanitizePaymentAllocations(rawUpdates.allocations, effectiveAmount, dealForUpdate?.additionalCharges);
      if (allocError) return next(createError(400, allocError));
      allocations = validated;
    } else if (oldAllocations.length && updates.amount !== undefined && Number(updates.amount) !== Number(old.amount)) {
      return next(createError(400, "This payment is split across multiple charges — resubmit allocations that add up to the new amount"));
    }
    const allocationsChanged = rawUpdates.allocations !== undefined;
    if (allocationsChanged) updates.allocations = allocations;

    // Resolve new cashbook if changed
    const newCashbookId = updates.cashbook !== undefined ? updates.cashbook : String(old.cashbook || "");
    const cashbookAcc   = await resolveCashbook(business, newCashbookId);
    if (newCashbookId && !cashbookAcc) return next(createError(400, "Selected cashbook account not found"));
    updates.cashbook = cashbookAcc?._id || null;

    // Resolve new advocate if changed (same validation as createPayment)
    const newAdvocateId = updates.advocate !== undefined ? updates.advocate : String(old.advocate || "");
    const advocateAcc   = newAdvocateId ? await resolveAdvocate(business, newAdvocateId) : null;
    if (newAdvocateId && !advocateAcc) return next(createError(400, "Selected advocate not found or inactive"));
    updates.advocate = advocateAcc?._id || null;

    const amountChanged = updates.amount    !== undefined && Number(updates.amount)   !== Number(old.amount);
    const dateChanged   = updates.paymentDate !== undefined && new Date(updates.paymentDate).toDateString() !== new Date(old.paymentDate).toDateString();
    const cashbookChanged = String(updates.cashbook || "") !== String(old.cashbook || "");
    // The debit side depends on collectionMethod (1314 vs cashbook/1311), so a method change needs the
    // same reverse-and-repost as an amount/date/cashbook change even if nothing else moved.
    const collectionMethodChanged = updates.collectionMethod !== undefined && updates.collectionMethod !== (old.collectionMethod || "direct");
    if (collectionMethodChanged) {
      const override = collectionOverride(await resolveListingProject(business, old.listing), updates.collectionMethod, rawUpdates.collectionOverrideReason);
      if (override.error) return next(createError(400, override.error));
      updates.collectionOverrideReason = override.reason;
    } else {
      delete updates.collectionOverrideReason;
    }
    // A re-split (allocationsChanged) can move money between charge types without changing the total —
    // still needs the same reverse-and-repost as an amount change, since each allocation line posts to
    // its own GL account.
    const glCorrectionNeeded = amountChanged || dateChanged || cashbookChanged || collectionMethodChanged || allocationsChanged;

    // Only edits that rewrite GL (amount/date/cashbook/allocations) are unsafe on a closed/cancelled
    // deal; descriptive fields (reference, notes) stay editable.
    const updateLockErr = glCorrectionNeeded && dealForUpdate && lockedDealError(dealForUpdate.status, "edit");
    if (updateLockErr) return next(updateLockErr);

    // Amount/split edits must keep the deal's total paid within the agreed price, AND keep every
    // individual charge type within ITS OWN cap (same rules as createPayment).
    let previousPctPaid = null, newPctPaid = null;
    if ((amountChanged || allocationsChanged) && dealForUpdate && old.status === "paid") {
      const effectiveAmount = updates.amount !== undefined ? Number(updates.amount) : Number(old.amount);
      // Purchase-price-only total from every OTHER payment on this deal — reused for both the
      // simple-path remaining-balance check and the tier %paid calc below.
      const otherPricePaid = await sumPaidForDeal(business, old.deal, old._id);

      if (allocations) {
        const paidByChargeType = await sumPaidByChargeType(business, old.deal, old._id);
        for (const a of allocations) {
          const cap = chargeCapForDeal(a.chargeType, dealForUpdate);
          const already = paidByChargeType.get(a.chargeType) || 0;
          if (round2(already + a.amount) > round2(cap) + OVERPAY_TOLERANCE) {
            const label = chargeLabelForDeal(a.chargeType, dealForUpdate);
            return next(overpaymentError(a.amount, round2(cap - already), `the remaining "${label}" balance`));
          }
        }
      } else {
        const remaining = round2(dealForUpdate.agreedPrice - otherPricePaid);
        if (effectiveAmount > remaining + OVERPAY_TOLERANCE) {
          return next(overpaymentError(effectiveAmount, remaining));
        }
      }
      // Tiers key off cumulative %paid of the PURCHASE PRICE specifically — an edit that only moves
      // money between charge types (same total) can still cross a threshold if it changes how much of
      // that total counted as purchase price.
      previousPctPaid = percentPaid(otherPricePaid + pricePortionOf(old.amount, oldAllocations), dealForUpdate.agreedPrice);
      newPctPaid       = percentPaid(otherPricePaid + pricePortionOf(effectiveAmount, allocations), dealForUpdate.agreedPrice);
    }

    // Reference change — claim the new one before any GL work, so a duplicate never leaves GL to unwind.
    const newReference     = updates.reference !== undefined ? updates.reference : old.reference;
    const referenceChanged = voucherReferenceKey(newReference) !== voucherReferenceKey(old.reference);
    if (referenceChanged) {
      try {
        await claimPaymentReference({ business, reference: newReference, sourceModel: SOURCE_MODEL, sourceId: old._id });
      } catch (refErr) {
        return next(refErr);
      }
    }

    if (glCorrectionNeeded) {
      // Reverse old GL entries first
      try {
        await reversePropertySalePaymentLedger({ businessId: business, payment: old, userId });
      } catch (glErr) {
        if (referenceChanged) await releasePaymentReference({ business, reference: newReference, sourceModel: SOURCE_MODEL, sourceId: old._id }).catch(() => {});
        return next(createError(422, `GL reversal failed: ${glErr.message}. Payment not updated.`));
      }
    }

    const payment = await populatePayment(
      SalePayment.findOneAndUpdate(
        { _id: req.params.id, business, ...scope },
        { ...updates, updatedBy: userId },
        { new: true, runValidators: true }
      )
    ).lean();
    if (!payment) {
      if (referenceChanged) await releasePaymentReference({ business, reference: newReference, sourceModel: SOURCE_MODEL, sourceId: old._id }).catch(() => {});
      if (glCorrectionNeeded) {
        // The old GL was already reversed above (line ~329) before this update ran — if the payment
        // vanished out from under us in between (concurrently voided/deleted/scoped out), that reversal
        // must be undone too, or the ledger is left with no entry for a payment that still exists.
        await postPropertySalePaymentLedger({
          businessId: business, payment: old, userId, cashbookAccountId: old.cashbook || null,
        }).catch(() => {});
      }
      return next(createError(404, "Payment not found"));
    }
    if (referenceChanged) {
      await releasePaymentReference({ business, reference: old.reference, sourceModel: SOURCE_MODEL, sourceId: old._id }).catch(() => {});
    }

    if (glCorrectionNeeded) {
      try {
        await postPropertySalePaymentLedger({
          businessId: business,
          payment,
          userId,
          cashbookAccountId: cashbookAcc?._id || null,
        });
      } catch (glErr) {
        // Re-post of new GL failed — restore old GL so ledger isn't left empty
        await postPropertySalePaymentLedger({
          businessId: business,
          payment: old,
          userId,
          cashbookAccountId: old.cashbook || null,
        }).catch(() => {});
        // ...and the payment itself, so the record keeps agreeing with the books (a refused edit into a
        // closed month used to keep its new date while its entries went back to the old one)
        const restore = Object.fromEntries(Object.keys(updates).map((key) => [key, old[key] === undefined ? null : old[key]]));
        await SalePayment.updateOne({ _id: old._id, business }, { $set: { ...restore, updatedBy: old.updatedBy ?? null } }).catch(() => {});
        if (referenceChanged) {
          await claimPaymentReference({ business, reference: old.reference, sourceModel: SOURCE_MODEL, sourceId: old._id }).catch(() => {});
          await releasePaymentReference({ business, reference: newReference, sourceModel: SOURCE_MODEL, sourceId: old._id }).catch(() => {});
        }
        return next(createError(422, `GL re-posting failed: ${glErr.message}. The payment and its GL are unchanged.`));
      }
    }

    if (previousPctPaid != null && newPctPaid > previousPctPaid) {
      try {
        await applyTierCrossings({ businessId: business, dealId: old.deal, userId, previousPctPaid, newPctPaid });
      } catch (tierErr) {
        return next(createError(422, `Payment updated but commission tier posting failed: ${tierErr.message}. Review commission tiers manually for this deal.`));
      }
    }

    auditSale(req, business, { action: "payments.update", targetType: "SalePayment", target: old, label: old.paymentNumber, message: `Edited payment ${old.paymentNumber}`, changes: ["amount", "paymentDate", "paymentMethod", "reference"].filter((f) => payment?.[f] !== undefined && String(payment[f]) !== String(old[f])).map((f) => ({ field: f, from: old[f] ?? null, to: payment[f] ?? null })) });
    res.status(200).json(payment);
  } catch (err) {
    next(err);
  }
};

const unlinkVoidedPaymentFromSchedule = async ({ business, payment, userId }) => {
  const items = await SalePaymentSchedule.find({
    business, deal: payment.deal, $or: [{ "linkedPayments.payment": payment._id }, { linkedPayment: payment._id }],
  });
  for (const item of items) {
    const mine = item.linkedPayments.filter((l) => String(l.payment) === String(payment._id));
    // a legacy link (single linkedPayment, no array entry) counted the whole payment, capped at the instalment
    const removedAmount = mine.length
      ? mine.reduce((sum, l) => sum + Number(l.amount || 0), 0)
      : Math.min(Number(payment.amount || 0), Number(item.amountPaid || 0));
    item.linkedPayments = item.linkedPayments.filter((l) => String(l.payment) !== String(payment._id));
    item.amountPaid = round2(Math.max(0, Number(item.amountPaid || 0) - removedAmount));
    item.linkedPayment = item.linkedPayments.length ? item.linkedPayments[item.linkedPayments.length - 1].payment : null;
    if (item.status === "paid" && item.amountPaid < item.expectedAmount - 0.01) {
      item.status = item.dueDate < new Date() ? "overdue" : "upcoming";
    }
    item.updatedBy = userId;
    await item.save();
  }
};

export const voidPayment = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId   = currentUserId(req);

    const payment = await SalePayment.findOne({ _id: req.params.id, business, ...(await dealScope(req, business)) });
    if (!payment) return next(createError(404, "Payment not found"));
    if (payment.status === "cancelled") return next(createError(400, "Payment is already cancelled/voided"));

    // Closing/cancelling a deal posts separate deposit-transfer/forfeit entries that this void would not reverse
    const voidDeal = await SaleDeal.findOne({ _id: payment.deal, business }).select("status").lean();
    const voidLockErr = voidDeal && lockedDealError(voidDeal.status, "void");
    if (voidLockErr) return next(voidLockErr);

    // Voiding an advocate_trust payment represents a REAL refund the advocate must have actually made
    // to the buyer — not a data-entry correction, which is all a "direct" void ever means. Require the
    // caller to confirm that and provide a reference before anything is touched. "direct" payments are
    // completely unaffected (no change from today's behavior).
    if (payment.collectionMethod === "advocate_trust") {
      const refundReference = String(req.body.refundReference || "").trim();
      if (req.body.refundConfirmed !== true || !refundReference) {
        return next(createError(400, "Voiding an advocate-trust payment represents a real refund — confirm the advocate has refunded the buyer and provide a reference"));
      }
      // The refund comes out of the money still held in trust; what was already paid out of it (owner,
      // broker, agency) can't be handed back to the buyer as well.
      const trust = await dealAdvocateTrustBalance(business, payment.deal);
      const held = round2(trust?.available ?? 0);
      if (round2(payment.amount) > held + 0.005) {
        return next(createError(400, `Only KES ${held.toLocaleString()} of this deal is still held in trust, so this KES ${round2(payment.amount).toLocaleString()} payment can't be refunded. Reverse the payouts made from trust first.`));
      }
      payment.refundReference = refundReference;
    }

    payment.status    = "cancelled";
    payment.updatedBy = userId;
    await payment.save();

    try {
      await reversePropertySalePaymentLedger({ businessId: business, payment, userId });
    } catch (glErr) {
      // GL reversal failed — restore payment status so records are consistent
      payment.status = "paid";
      await payment.save();
      return next(createError(422, `GL reversal failed: ${glErr.message}. Payment void has been rolled back.`));
    }

    // A voided payment no longer pays any instalment it was linked to (same as unlinking it by hand).
    await unlinkVoidedPaymentFromSchedule({ business, payment, userId });

    // Voided payments are corrections, not real transactions — free the reference for reuse.
    await releasePaymentReference({ business, reference: payment.reference, sourceModel: SOURCE_MODEL, sourceId: payment._id }).catch(() => {});

    // No tier-crossing check here, deliberately: voiding a payment only ever decreases %paid, and tier
    // release is a one-way ratchet (applyTierCrossings no-ops whenever newPctPaid <= previousPctPaid) —
    // only an explicit deal cancellation claws back an already-released tier.

    const populated = await populatePayment(SalePayment.findById(payment._id)).lean();

    logAuditEvent({
      req, company: business, actor: { id: userId },
      action: "payments.void",
      category: "propertySale",
      severity: "critical",
      targetType: "SalePayment",
      targetId: payment._id,
      targetName: payment.paymentNumber,
      message: `Voided payment ${payment.paymentNumber} of KES ${round2(payment.amount).toLocaleString()}`,
      metadata: { amount: payment.amount, deal: String(payment.deal || ""), refundReference: payment.refundReference || "" },
    });

    res.status(200).json(populated);
  } catch (err) {
    next(err);
  }
};

export const deletePayment = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId   = currentUserId(req);
    const payment  = await SalePayment.findOne({ _id: req.params.id, business, ...(await dealScope(req, business)) });
    if (!payment) return next(createError(404, "Payment not found"));
    if (payment.status === "paid") return next(createError(400, "Cannot delete a confirmed payment — void it first to reverse it"));
    await payment.deleteOne();
    // Defensive — a voided payment already released its reference, this is a no-op in that case.
    await releasePaymentReference({ business, reference: payment.reference, sourceModel: SOURCE_MODEL, sourceId: payment._id }).catch(() => {});

    logAuditEvent({
      req, company: business, actor: { id: userId },
      action: "payments.delete",
      category: "propertySale",
      severity: "important",
      targetType: "SalePayment",
      targetId: payment._id,
      targetName: payment.paymentNumber,
      message: `Deleted unconfirmed payment ${payment.paymentNumber}`,
      metadata: { amount: payment.amount, deal: String(payment.deal || "") },
    });

    res.status(200).json({ message: "Payment deleted" });
  } catch (err) {
    next(err);
  }
};

// ── Payment evidence (bank slip / M-Pesa screenshot) ─────────────────────────
// Attached while a payment is still "pending" as proof it was received — the file alone never
// confirms the payment, the same "evidence is not confirmation" discipline this module applies
// everywhere else (see SalePayment.js's attachments field comment).
export const uploadPaymentEvidence = async (req, res, next) => {
  const discardUpload = () => { if (req.file?.filename) deleteDocumentFile(req.file.filename); };
  try {
    const business = resolveActiveBusinessId(req);
    const userId   = currentUserId(req);
    const payment  = await SalePayment.findOne({ _id: req.params.id, business, ...(await dealScope(req, business)) });
    if (!payment) { discardUpload(); return next(createError(404, "Payment not found")); }
    if (!req.file)  return next(createError(400, "No file uploaded"));

    payment.attachments.push({
      label:        String(req.body.label || "").trim() || req.file.originalname,
      originalName: req.file.originalname,
      filename:     req.file.filename,
      mimetype:     req.file.mimetype,
      size:         req.file.size,
      uploadedAt:   new Date(),
      uploadedBy:   userId,
    });
    await payment.save();
    res.status(201).json(payment.attachments[payment.attachments.length - 1]);
  } catch (err) {
    discardUpload();
    next(err);
  }
};

export const deletePaymentEvidence = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const payment  = await SalePayment.findOne({ _id: req.params.id, business, ...(await dealScope(req, business)) });
    if (!payment) return next(createError(404, "Payment not found"));
    const doc = payment.attachments.id(req.params.docId);
    if (!doc) return next(createError(404, "Attachment not found"));
    const filename = doc.filename;
    doc.deleteOne();
    await payment.save();
    deleteDocumentFile(filename);
    res.json({ message: "Attachment deleted" });
  } catch (err) {
    next(err);
  }
};
