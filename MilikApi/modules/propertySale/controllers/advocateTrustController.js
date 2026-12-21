import mongoose from "mongoose";
import { createError } from "../../../utils/error.js";
import SaleAdvocate from "../models/SaleAdvocate.js";
import SalePayment from "../models/SalePayment.js";
import SaleDeal from "../models/SaleDeal.js";
import { round2 } from "../../../utils/math.js";
import { resolveActiveBusinessId } from "../services/businessScope.js";
import { dealAdvocateTrustBalances } from "../services/dealProgress.js";

// Outstanding advocate_trust balance, across every deal this advocate has ever collected trust for.
// `outstanding` is the TRUE remaining balance — collected minus EVERY way trust money can leave a deal
// (a broker commission payout, an owner payout, or an agency commission payout, any of which can draw
// straight from trust). Reuses dealAdvocateTrustBalance's own (batched) disbursement accounting per deal (the same
// function every individual disbursement action already validates against) rather than re-deriving it,
// so this can never drift out of sync with what each of those actions actually checks.
export const advocateTrustBalance = async (business, advocateId) => {
  const bId = new mongoose.Types.ObjectId(String(business));
  const aId = new mongoose.Types.ObjectId(String(advocateId));

  const dealIds = await SalePayment.distinct("deal", { business: bId, advocate: aId, collectionMethod: "advocate_trust", status: "paid" });
  const balances = [...(await dealAdvocateTrustBalances(business, dealIds)).values()];
  const collected = balances.reduce((s, b) => s + b.collected, 0);
  const disbursed = balances.reduce((s, b) => s + b.disbursed, 0);
  return { collected: round2(collected), outstanding: round2(collected - disbursed) };
};

export const getAdvocateTrustBalance = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    if (req.saleAdvocateId && req.saleAdvocateId !== String(req.params.advocateId)) {
      return next(createError(404, "Advocate not found"));
    }
    const advocate = await SaleAdvocate.findOne({ _id: req.params.advocateId, business }).select("_id").lean();
    if (!advocate) return next(createError(404, "Advocate not found"));
    const balance = await advocateTrustBalance(business, advocate._id);
    res.status(200).json(balance);
  } catch (err) {
    next(err);
  }
};

// Where every shilling this advocate collected in trust went, deal by deal: paid to agents, to the
// owner, to us (agency commission), to repay recharged expenses — and what is still held. Same figures
// every payout guard checks (dealAdvocateTrustBalances), so the report can't disagree with them.
export const getAdvocateTrustPosition = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    if (req.saleAdvocateId && req.saleAdvocateId !== String(req.params.advocateId)) {
      return next(createError(404, "Advocate not found"));
    }
    const advocate = await SaleAdvocate.findOne({ _id: req.params.advocateId, business }).select("_id").lean();
    if (!advocate) return next(createError(404, "Advocate not found"));

    const bId = new mongoose.Types.ObjectId(String(business));
    const dealIds = await SalePayment.distinct("deal", { business: bId, advocate: advocate._id, collectionMethod: "advocate_trust", status: "paid" });
    const [balances, deals] = await Promise.all([
      dealAdvocateTrustBalances(business, dealIds),
      SaleDeal.find({ business: bId, _id: { $in: dealIds } })
        .select("dealNumber status buyer listing")
        .populate("buyer", "fullName")
        .populate({ path: "listing", select: "title unitNumber project", populate: { path: "project", select: "name" } })
        .lean(),
    ]);
    const KEYS = ["collected", "paidAgents", "paidOwner", "paidAgency", "paidExpenses", "available"];
    const totals = Object.fromEntries(KEYS.map((k) => [k, 0]));
    const rows = deals.map((d) => {
      const b = balances.get(String(d._id)) || {};
      for (const k of KEYS) totals[k] = round2(totals[k] + (b[k] || 0));
      return {
        _id: d._id, dealNumber: d.dealNumber, status: d.status,
        buyer: d.buyer?.fullName || "", unit: d.listing?.unitNumber || d.listing?.title || "",
        project: d.listing?.project?.name || "",
        ...Object.fromEntries(KEYS.map((k) => [k, round2(b[k] || 0)])),
      };
    }).sort((a, b) => b.available - a.available || String(a.dealNumber).localeCompare(String(b.dealNumber)));
    res.status(200).json({ data: rows, totals });
  } catch (err) {
    next(err);
  }
};
