import mongoose from "mongoose";
import SalePayment from "../models/SalePayment.js";
import SaleCommission from "../models/SaleCommission.js";
import SaleOwnerPayout from "../models/SaleOwnerPayout.js";
import SaleOwnerCommission from "../models/SaleOwnerCommission.js";
import SaleAgencyCommissionPayout from "../models/SaleAgencyCommissionPayout.js";
import SaleAdvocateRechargeRemittance from "../models/SaleAdvocateRechargeRemittance.js";
import { round2 } from "../../../utils/math.js";

// A payment's `allocations` (see SalePayment.js) splits its amount across the deal's purchase price
// and any additional charges (Water Deposit, Survey Fee, etc. — SaleDeal.additionalCharges). This
// expression yields only the slice allocated to "purchase_price" — the one that must drive sale-price
// progress (percentPaid, staged commission-tier release, the agreedPrice-vs-paid guards). A payment
// with no `allocations` at all (every payment that predates this feature, and every payment on any
// deal/company that never uses additional charges) falls back to its full `amount`, which is exactly
// today's number — this fallback is the entire backward-compatibility story for this expression.
export const PURCHASE_PRICE_PAID_EXPR = {
  $cond: [
    { $eq: [{ $size: { $ifNull: ["$allocations", []] } }, 0] },
    "$amount",
    { $reduce: {
        input: { $ifNull: ["$allocations", []] },
        initialValue: 0,
        in: {
          $cond: [
            { $eq: ["$$this.chargeType", "purchase_price"] },
            { $add: ["$$value", "$$this.amount"] },
            "$$value",
          ],
        },
    } },
  ],
};

// Same shape as PURCHASE_PRICE_PAID_EXPR, for the "unapplied" bucket instead (a payment's overflow
// beyond every current obligation — see propertySale/services/chargeTypes.js's
// UNAPPLIED_CHARGE_TYPE_CODE). Used wherever a deal list needs this figure without an extra per-deal
// round-trip (dealsController.js's listDeals groups both sums in the same aggregate pass).
export const UNAPPLIED_PAID_EXPR = {
  $reduce: {
    input: { $ifNull: ["$allocations", []] },
    initialValue: 0,
    in: {
      $cond: [
        { $eq: ["$$this.chargeType", "unapplied"] },
        { $add: ["$$value", "$$this.amount"] },
        "$$value",
      ],
    },
  },
};

// Sum of a deal's confirmed ("paid") payments, optionally excluding one payment — shared by
// paymentsController.js and dealsController.js, which both used to keep their own copy of this
// aggregate. Counts only the purchase-price-allocated portion of each payment (see
// PURCHASE_PRICE_PAID_EXPR) — a buyer paying, say, a Water Deposit must not count toward sale-price
// progress. commissionRecalculateService.js's buildDealDataCache and commissionReleaseService.js's
// buildCurrentPctCache are two more hand-duplicated copies of this same aggregate (kept separate to
// avoid an import cycle) — any future change here must be mirrored in both.
export const sumPaidForDeal = async (business, dealId, excludePaymentId = null) => {
  const match = { business: new mongoose.Types.ObjectId(String(business)), deal: new mongoose.Types.ObjectId(String(dealId)), status: "paid" };
  if (excludePaymentId) match._id = { $ne: excludePaymentId };
  const [agg] = await SalePayment.aggregate([
    { $match: match },
    { $group: { _id: null, total: { $sum: PURCHASE_PRICE_PAID_EXPR } } },
  ]);
  return agg?.total || 0;
};

// Sum of a deal's confirmed ("paid") payments, broken down per allocated charge type — a payment
// with no `allocations` counts its full amount under "purchase_price", the same fallback
// PURCHASE_PRICE_PAID_EXPR uses above. Used to (a) validate a new/edited payment doesn't overpay any
// single obligation (paymentsController.js) and (b) guard an additionalCharges edit against what's
// already been paid toward a specific charge (dealsController.js's updateDeal).
export const sumPaidByChargeType = async (business, dealId, excludePaymentId = null) => {
  const match = { business: new mongoose.Types.ObjectId(String(business)), deal: new mongoose.Types.ObjectId(String(dealId)), status: "paid" };
  if (excludePaymentId) match._id = { $ne: excludePaymentId };
  const rows = await SalePayment.aggregate([
    { $match: match },
    { $project: {
        parts: {
          $cond: [
            { $eq: [{ $size: { $ifNull: ["$allocations", []] } }, 0] },
            [{ chargeType: "purchase_price", amount: "$amount" }],
            "$allocations",
          ],
        },
    } },
    { $unwind: "$parts" },
    { $group: { _id: "$parts.chargeType", total: { $sum: "$parts.amount" } } },
  ]);
  return new Map(rows.map((r) => [r._id, r.total || 0]));
};

// % of a deal's agreed price paid so far — the metric staged commission-release tiers key off.
export const percentPaid = (totalPaid, agreedPrice) =>
  agreedPrice > 0 ? round2((Number(totalPaid) / Number(agreedPrice)) * 100) : 0;

// Money an advocate holds in trust FOR THIS SPECIFIC DEAL that hasn't yet been disbursed to anyone —
// broker, agent, or owner. Prevents one deal's completion from drawing against another deal's funds
// (both an LSK trust-compliance concern for the advocate and a leak in our own records). Every
// disbursement action (broker payout via advocate_trust, owner payout via advocate_trust, agency
// commission payout) MUST call this and reject if the requested amount exceeds `available`, before
// posting anything.
export const dealAdvocateTrustBalance = async (business, dealId) =>
  (await dealAdvocateTrustBalances(business, [dealId])).get(String(dealId));

// Batch form of dealAdvocateTrustBalance — the one implementation both use. Resolves any number of deals
// in 5 queries total (instead of 5 per deal), for summaries that list many deals at once. Returns a Map
// keyed by deal id string, with an entry (possibly all zeros) for every id passed in.
export const dealAdvocateTrustBalances = async (business, dealIds) => {
  const bId = new mongoose.Types.ObjectId(String(business));
  const dIds = [...new Set(dealIds.map(String))].map((id) => new mongoose.Types.ObjectId(id));
  const out = new Map();
  if (!dIds.length) return out;
  // A deal has at most one SaleOwnerCommission (created once, alongside the deal itself) — resolved up
  // front so the agency-commission-payout aggregate below can match on it directly, same join-avoidance
  // approach as everything else in this function. First one per deal wins (same as the old findOne).
  const ownerCommissions = await SaleOwnerCommission.find({ business: bId, deal: { $in: dIds } }).select("_id deal").lean();
  const dealByOwnerCommission = new Map();
  const seenDeals = new Set();
  for (const oc of ownerCommissions) {
    if (seenDeals.has(String(oc.deal))) continue;
    seenDeals.add(String(oc.deal));
    dealByOwnerCommission.set(String(oc._id), String(oc.deal));
  }
  const ocIds = [...dealByOwnerCommission.keys()].map((id) => new mongoose.Types.ObjectId(id));

  const [collectedRows, commissionRows, ownerRows, agencyRows, rechargeRows] = await Promise.all([
    SalePayment.aggregate([
      { $match: { business: bId, deal: { $in: dIds }, collectionMethod: "advocate_trust", status: "paid" } },
      { $group: { _id: "$deal", total: { $sum: "$amount" } } },
    ]),
    // A commission's top-level `payoutSource` only ever reflects its MOST RECENT payout tranche
    // (commissionsController.js's updateCommissionStatus overwrites it on every partial payout) — a
    // commission settled partly from trust and partly from the company cashbook would be invisible here
    // (or, the other way round, double-counted) if we matched/summed at the commission level. Unwind to
    // the actual `payouts[]` tranches and sum only the ones whose OWN `source` is "advocate_trust" —
    // that's the only amount that genuinely left this deal's trust pool, regardless of commission status.
    SaleCommission.aggregate([
      { $match: { business: bId, deal: { $in: dIds } } },
      { $unwind: "$payouts" },
      { $match: { "payouts.source": "advocate_trust" } },
      { $group: { _id: "$deal", total: { $sum: "$payouts.amount" } } }, // gross — this is what left the trust pool, net-to-broker + withheld both came out of it
    ]),
    // A payout draws a deal's trust either via the single `deal` field (the original, single-deal
    // shape — amount+cgtAmount in full) or via `allocations` (a combined multi-deal payout — only THAT
    // deal's own slice, see SaleOwnerPayout.js's comment). Each payout is split into per-deal parts:
    // its own `deal` gets amount+cgtAmount, and every allocation to a DIFFERENT deal gets its slice — so
    // a legacy single-deal payout is counted byte-identically to before, and a combined one only ever
    // counts its own slice per deal (the same trust shilling can never be recognized as spent twice).
    SaleOwnerPayout.aggregate([
      { $match: { business: bId, source: "advocate_trust", status: { $ne: "cancelled" }, $or: [{ deal: { $in: dIds } }, { "allocations.deal": { $in: dIds } }] } },
      { $project: {
          parts: { $concatArrays: [
            { $cond: [
              { $in: [{ $ifNull: ["$deal", null] }, dIds] },
              [{ deal: "$deal", amount: { $add: ["$amount", { $ifNull: ["$cgtAmount", 0] }] } }],
              [],
            ] },
            { $map: {
                input: { $filter: {
                  input: { $ifNull: ["$allocations", []] }, as: "a",
                  cond: { $and: [{ $in: ["$$a.deal", dIds] }, { $ne: ["$$a.deal", { $ifNull: ["$deal", null] }] }] },
                } },
                as: "a", in: { deal: "$$a.deal", amount: "$$a.amount" },
            } },
          ] },
      } },
      { $unwind: "$parts" },
      { $group: { _id: "$parts.deal", total: { $sum: "$parts.amount" } } },
    ]),
    // The agency commission's own payout — real cash the advocate hands over specifically to settle the
    // company's deferred commission (propertySaleAccountingService.js's postAgencyCommissionPayout).
    // Only relevant for deals that actually have an owner commission at all.
    ocIds.length
      ? SaleAgencyCommissionPayout.aggregate([
          { $match: { business: bId, status: { $ne: "cancelled" }, "allocations.ownerCommission": { $in: ocIds } } },
          { $unwind: "$allocations" },
          { $match: { "allocations.ownerCommission": { $in: ocIds } } },
          { $group: { _id: "$allocations.ownerCommission", total: { $sum: "$allocations.amount" } } },
        ])
      : Promise.resolve([]),
    // Recoverable expenses the advocate repaid to the company out of this deal's trust money
    SaleAdvocateRechargeRemittance.aggregate([
      { $match: { business: bId, deal: { $in: dIds }, source: "owner_trust", status: { $ne: "cancelled" } } },
      { $group: { _id: "$deal", total: { $sum: "$amount" } } },
    ]),
  ]);

  const byDeal = (rows) => new Map(rows.map((r) => [String(r._id), r.total || 0]));
  const collected = byDeal(collectedRows);
  const commissionPaid = byDeal(commissionRows);
  const ownerPaid = byDeal(ownerRows);
  const rechargePaid = byDeal(rechargeRows);
  const agencyPaid = new Map(agencyRows.map((r) => [dealByOwnerCommission.get(String(r._id)), r.total || 0]));
  for (const id of dIds) {
    const key = String(id);
    const collectedTotal = round2(collected.get(key) || 0);
    const paidAgents = round2(commissionPaid.get(key) || 0);
    const paidOwner = round2(ownerPaid.get(key) || 0);
    const paidAgency = round2(agencyPaid.get(key) || 0);
    const paidExpenses = round2(rechargePaid.get(key) || 0);
    const disbursed = round2(paidAgents + paidOwner + paidAgency + paidExpenses);
    out.set(key, { collected: collectedTotal, disbursed, available: round2(collectedTotal - disbursed), paidAgents, paidOwner, paidAgency, paidExpenses });
  }
  return out;
};
