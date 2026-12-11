import mongoose from "mongoose";
import SaleOwnerCommission from "../models/SaleOwnerCommission.js";
import SaleAgencyCommissionPayout from "../models/SaleAgencyCommissionPayout.js";
import { round2 } from "../../../utils/math.js";

const toId = (v) => new mongoose.Types.ObjectId(String(v));

// Every owner (agency) commission with at least one DEFERRED tier (tierReleases[].deferred — the deal's
// proceeds are sitting in an advocate's trust account, not yet the company's own cash) that isn't fully
// paid out yet, scoped to the given set of deal ids. Deliberately TRUST-scoped (by deal, i.e. by
// whichever advocate actually holds that cash), not owner-centric the way recoverable-expense visibility
// is — this is real custody of money, not a shared visibility concern. Callers resolve `dealIds` via
// middleware/advocateScope.js's ownAdvocateDealIds (a scoped advocate's own deals) or, for a staff
// caller viewing a specific advocate, the same function with a fake req carrying that advocate's id.
export const outstandingAgencyCommissions = async (business, dealIds) => {
  if (!dealIds?.length) return [];
  const commissions = await SaleOwnerCommission.find({
    business, deal: { $in: dealIds }, status: { $ne: "cancelled" }, "tierReleases.deferred": true,
  }).select("commissionNumber deal owner tierReleases").lean();
  if (!commissions.length) return [];

  const commissionIds = commissions.map((c) => toId(c._id));
  const paidRows = await SaleAgencyCommissionPayout.aggregate([
    { $match: { business: toId(business), status: { $ne: "cancelled" }, "allocations.ownerCommission": { $in: commissionIds } } },
    { $unwind: "$allocations" },
    { $match: { "allocations.ownerCommission": { $in: commissionIds } } },
    { $group: { _id: "$allocations.ownerCommission", total: { $sum: "$allocations.amount" } } },
  ]);
  const paidByCommission = new Map(paidRows.map((r) => [String(r._id), round2(r.total || 0)]));

  return commissions
    .map((c) => {
      const deferredAmount = round2((c.tierReleases || []).filter((t) => t.deferred).reduce((s, t) => s + Number(t.amount || 0), 0));
      const paid = paidByCommission.get(String(c._id)) || 0;
      return {
        ownerCommissionId: c._id,
        commissionNumber: c.commissionNumber,
        deal: c.deal,
        owner: c.owner,
        deferredAmount,
        outstanding: round2(Math.max(0, deferredAmount - paid)),
      };
    })
    .filter((c) => c.outstanding > 0);
};

// Deferred agency commission still to be paid over from each deal's trust money: the advocate owes it
// to the agency out of that same pool, so an owner payout from trust must leave it there.
export const agencyCommissionReservedByDeal = async (business, dealIds) => {
  const out = new Map();
  for (const c of await outstandingAgencyCommissions(business, dealIds)) {
    const key = String(c.deal);
    out.set(key, round2((out.get(key) || 0) + c.outstanding));
  }
  return out;
};

// Deferred agency commission the advocate can no longer pay over: the deal's trust money is less than
// what is still deferred (it was paid out to the owner, or the money came straight to the company, under
// the old rule that deferred whenever a deal had EVER had trust money). Recognises the shortfall from
// money the company holds — newest wholly-unpaid tiers first (payouts settle the oldest first), each
// Dr 2186 / Cr 4430. Preview unless `apply`. Returns one line per commission it would touch.
export const recognizeStuckAgencyCommissions = async ({ business, apply = false, userId = null }) => {
  const [{ default: SaleOwnerCommissionModel }, { dealAdvocateTrustBalances }, { recognizeDeferredAgencyTier }] = await Promise.all([
    import("../models/SaleOwnerCommission.js"),
    import("./dealProgress.js"),
    import("./propertySaleAccountingService.js"),
  ]);
  const dealIds = await SaleOwnerCommissionModel.distinct("deal", { business, status: { $ne: "cancelled" }, "tierReleases.deferred": true });
  const outstanding = await outstandingAgencyCommissions(business, dealIds);
  if (!outstanding.length) return [];
  const balances = await dealAdvocateTrustBalances(business, outstanding.map((o) => o.deal));
  const lines = [];
  for (const o of outstanding) {
    const held = Math.max(balances.get(String(o.deal))?.available || 0, 0);
    let excess = round2(o.outstanding - held);
    if (excess <= 0.01) continue;
    const commission = await SaleOwnerCommissionModel.findOne({ _id: o.ownerCommissionId, business });
    let unpaid = o.outstanding;
    const tiers = (commission.tierReleases || []).filter((t) => t.deferred)
      .sort((a, b) => new Date(b.accruedAt) - new Date(a.accruedAt));
    const recognised = [];
    for (const tier of tiers) {
      if (excess <= 0.01) break;
      const amount = round2(Number(tier.amount || 0));
      if (amount > unpaid + 0.01) break; // partly paid over already — leave it
      if (apply) {
        await recognizeDeferredAgencyTier({ businessId: business, ownerCommission: commission, tierRelease: tier, userId });
        tier.deferred = false;
        tier.recognizedAt = new Date();
      }
      recognised.push(amount);
      unpaid = round2(unpaid - amount);
      excess = round2(excess - amount);
    }
    if (apply && recognised.length) await commission.save();
    lines.push({
      commissionNumber: commission.commissionNumber, deal: o.deal, deferredOutstanding: o.outstanding, heldInTrust: round2(held),
      recognised: round2(recognised.reduce((s, a) => s + a, 0)), leftStuck: round2(Math.max(excess, 0)),
    });
  }
  return lines;
};
