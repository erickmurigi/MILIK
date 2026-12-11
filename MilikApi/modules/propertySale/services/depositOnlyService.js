// Deposit-only deals — for companies that sell on behalf of a programme / financier (e.g. Boma Yangu):
// the buyer pays a deposit (usually 5%) to the programme and the rest directly to them. The company never
// holds the buyer's money; it confirms the deposit, earns its agency commission once the deposit is complete,
// and is paid that commission by the programme (the project's owner) whenever the programme pays.
//
//   deal created   → SaleOwnerCommission (collectionMode deposit_only, collectionStatus not_earned), no posting
//   deposit confirmed until total ≥ depositAmount
//                  → commission earned: one 100% tier, Dr 1315 / Cr 4430 [+ output VAT]; deal closed, unit sold
//   owner pays     → SaleCommissionReceipt: Dr cashbook + Dr 1316 WHT / Cr 1315 (gross); matched to commissions
//                    by hand, oldest first, or left on account and matched later (matching never posts)
//   won't be paid  → write-off: Dr 5330 / Cr 1315 for the unpaid balance
//   deal cancelled → the existing cancel path reverses the earned tier (blocked once anything was received)
import mongoose from "mongoose";
import { createError } from "../../../utils/error.js";
import { round2 } from "../../../utils/math.js";
import SaleDeal from "../models/SaleDeal.js";
import SaleListing from "../models/SaleListing.js";
import SaleOwner from "../models/SaleOwner.js";
import SaleSettings from "../models/SaleSettings.js";
import SaleOwnerCommission from "../models/SaleOwnerCommission.js";
import SaleCommissionReceipt from "../models/SaleCommissionReceipt.js";
import SaleCommission from "../models/SaleCommission.js";
import ChartOfAccount from "../../../models/ChartOfAccount.js";
import { generateSequentialNumber } from "./businessScope.js";
import {
  postPropertySaleCommissionAccrual,
  reversePropertySaleCommissionAccrual,
  postPropertySaleOwnerCommissionTierRelease,
  reversePropertySaleOwnerCommissionTierRelease,
  postCommissionReceipt,
  reverseCommissionReceipt,
  postCommissionWriteOff,
} from "./propertySaleAccountingService.js";

const EPS = 0.005;
const toId = (v) => new mongoose.Types.ObjectId(String(v));

// ── Commission figures ────────────────────────────────────────────────────────

// Agency commission + VAT for a deposit-only deal, from the project's rate (or the company default) and the
// owner's commission terms. A percentage applies to the deal price, or to the deposit when the project says so
// (agencyCommissionBasis "deposit"). The agent's commission on these deals always follows the deposit.
export const depositOnlyCommissionFigures = ({ agreedPrice, depositAmount, project, owner, companyDefaults }) => {
  const rate = project?.agencyCommissionRate ?? companyDefaults?.rate ?? 3;
  const commissionType = project?.agencyCommissionType || companyDefaults?.commissionType || "percentage";
  const base = project?.agencyCommissionBasis === "deposit" ? Number(depositAmount || 0) : Number(agreedPrice || 0);
  const quoted = round2(commissionType === "percentage" ? (base * rate) / 100 : rate);

  const terms = owner?.commissionTerms || {};
  const vatRate = terms.vatApplies ? Number(terms.vatRate ?? 16) : 0;
  let commissionAmount = quoted;
  let vatAmount = 0;
  if (vatRate > 0) {
    if (terms.vatInclusive) {
      commissionAmount = round2(quoted / (1 + vatRate / 100));
      vatAmount = round2(quoted - commissionAmount);
    } else {
      vatAmount = round2((quoted * vatRate) / 100);
    }
  }
  return { rate, commissionType, commissionAmount, vatRate, vatAmount, receivableAmount: round2(commissionAmount + vatAmount) };
};

export const depositAmountFor = (agreedPrice, depositPct) => round2((Number(agreedPrice || 0) * Number(depositPct || 0)) / 100);

export const confirmedDepositTotal = (deal) =>
  round2((deal.depositConfirmations || []).filter((c) => !c.voided).reduce((s, c) => s + Number(c.amount || 0), 0));

// Collection status from the amounts (never "not_earned" once a tier is posted)
const collectionStatusOf = (c) => {
  if (!c.tierReleases?.length) return "not_earned";
  if (Number(c.writtenOffAmount || 0) > EPS) return "written_off";
  const received = Number(c.receivedAmount || 0);
  if (received >= Number(c.receivableAmount || 0) - EPS) return "paid";
  return received > EPS ? "partly_paid" : "earned";
};

// ── Earning ───────────────────────────────────────────────────────────────────

const earnCommission = async ({ business, deal, ownerCommission, earnedAt, userId }) => {
  if (ownerCommission.tierReleases?.length) return; // already earned
  ownerCommission.tierReleases.push({
    thresholdPct: Number(deal.depositPct || 0), releasePct: 100,
    amount: ownerCommission.commissionAmount, accruedAt: earnedAt,
  });
  const tierRelease = ownerCommission.tierReleases[ownerCommission.tierReleases.length - 1];
  ownerCommission.releasedAmount = ownerCommission.commissionAmount;
  ownerCommission.status = "approved";
  ownerCommission.earnedAt = earnedAt;
  ownerCommission.collectionStatus = "earned";
  ownerCommission.updatedBy = userId;
  await postPropertySaleOwnerCommissionTierRelease({ businessId: business, ownerCommission, tierRelease, userId });
  try {
    await ownerCommission.save();
  } catch (err) {
    await reversePropertySaleOwnerCommissionTierRelease({ businessId: business, ownerCommission, tierRelease, userId, reason: "Commission earn save failed — compensating reversal" });
    throw err;
  }
};

const unearnCommission = async ({ business, ownerCommission, userId, reason }) => {
  if (!ownerCommission.tierReleases?.length) return;
  if (Number(ownerCommission.receivedAmount || 0) > EPS || Number(ownerCommission.writtenOffAmount || 0) > EPS) {
    throw createError(400, "The owner has already paid (or the commission was written off) — void that first");
  }
  await Promise.all(ownerCommission.tierReleases.map((tierRelease) =>
    reversePropertySaleOwnerCommissionTierRelease({ businessId: business, ownerCommission, tierRelease, userId, reason })));
  ownerCommission.tierReleases = [];
  ownerCommission.releasedAmount = 0;
  ownerCommission.status = "pending";
  ownerCommission.earnedAt = null;
  ownerCommission.collectionStatus = "not_earned";
  ownerCommission.updatedBy = userId;
  await ownerCommission.save();
};

// A broker / employee on a deposit-only deal earns their commission at the same moment the company does:
// deposit complete. Posted like a closed deal's accrual (Dr 5320 Commission Expense / Cr 2180 Payable —
// no owner on these commissions), then paid out through the normal commission payout screens.
const earnBrokerCommissions = async ({ business, deal, userId }) => {
  const pending = await SaleCommission.find({ business, deal: deal._id, status: "pending" }).lean();
  for (const commission of pending) {
    await postPropertySaleCommissionAccrual({ businessId: business, commission, userId });
    await SaleCommission.updateOne({ _id: commission._id, business, status: "pending" }, { status: "approved", updatedBy: userId });
  }
};

const unearnBrokerCommissions = async ({ business, deal, userId, reason }) => {
  const approved = await SaleCommission.find({ business, deal: deal._id, status: { $in: ["approved", "paid"] } }).lean();
  if (approved.some((c) => c.status === "paid" || Number(c.paidOutAmount || 0) > EPS)) {
    throw createError(400, "The agent's commission on this deal was already paid out — reverse that payout first");
  }
  for (const commission of approved) {
    await reversePropertySaleCommissionAccrual({ businessId: business, commission, userId, reason });
    await SaleCommission.updateOne({ _id: commission._id, business }, { status: "pending", updatedBy: userId });
  }
};

// ── Deposit confirmations ─────────────────────────────────────────────────────

const loadDepositOnlyDeal = async (business, dealId, extraFilter = {}) => {
  if (!mongoose.isValidObjectId(String(dealId))) throw createError(404, "Deal not found");
  const deal = await SaleDeal.findOne({ _id: dealId, business, ...extraFilter });
  if (!deal) throw createError(404, "Deal not found");
  if (deal.collectionMode !== "deposit_only") throw createError(400, "This deal is not a deposit-only deal");
  return deal;
};

export const confirmDeposit = async ({ business, dealId, body = {}, userId, extraFilter }) => {
  const deal = await loadDepositOnlyDeal(business, dealId, extraFilter);
  if (deal.status === "cancelled") throw createError(400, "This deal is cancelled");
  const amount = round2(Number(body.amount));
  if (!Number.isFinite(amount) || amount <= 0) throw createError(400, "Enter the deposit amount confirmed");
  const date = body.date ? new Date(body.date) : new Date();
  if (Number.isNaN(date.getTime())) throw createError(400, "Enter a valid confirmation date");
  if (date.getTime() > Date.now() + 86_400_000) throw createError(400, "The confirmation date can't be in the future");
  const outstanding = round2(Number(deal.depositAmount || 0) - confirmedDepositTotal(deal));
  if (outstanding <= EPS) throw createError(400, "The deposit is already fully confirmed");
  if (amount > outstanding + EPS) throw createError(400, `Only KES ${outstanding.toLocaleString()} of the deposit is left to confirm`);

  deal.depositConfirmations.push({
    date, amount,
    reference: String(body.reference ?? "").trim().slice(0, 120),
    notes: String(body.notes ?? "").trim().slice(0, 500),
    confirmedBy: userId,
  });
  deal.updatedBy = userId;
  await deal.save();

  // Deposit complete → commission earned, deal closed, unit sold
  if (confirmedDepositTotal(deal) >= Number(deal.depositAmount || 0) - EPS && !deal.depositCompletedAt) {
    const ownerCommission = await SaleOwnerCommission.findOne({ business, deal: deal._id, status: { $ne: "cancelled" } });
    if (ownerCommission) await earnCommission({ business, deal, ownerCommission, earnedAt: date, userId });
    await earnBrokerCommissions({ business, deal, userId });
    deal.depositCompletedAt = date;
    deal.status = "closed";
    deal.actualClosingDate = date;
    await deal.save();
    await SaleListing.updateOne({ _id: deal.listing, business }, { status: "sold" });
  }
  return deal;
};

export const voidDepositConfirmation = async ({ business, dealId, confirmationId, reason, userId, extraFilter }) => {
  const deal = await loadDepositOnlyDeal(business, dealId, extraFilter);
  const confirmation = deal.depositConfirmations.id(confirmationId);
  if (!confirmation || confirmation.voided) throw createError(404, "Confirmation not found");
  if (!String(reason || "").trim()) throw createError(400, "Give a reason for voiding this confirmation");

  const wasComplete = Boolean(deal.depositCompletedAt);
  const stillComplete = round2(confirmedDepositTotal(deal) - Number(confirmation.amount || 0)) >= Number(deal.depositAmount || 0) - EPS;
  if (wasComplete && !stillComplete) {
    // The commission was earned on this deposit: un-earn it (blocked if the owner already paid) and reopen
    const ownerCommission = await SaleOwnerCommission.findOne({ business, deal: deal._id, status: { $ne: "cancelled" } });
    // checked first so a paid-out broker blocks the void before anything is reversed
    const brokerPaid = await SaleCommission.exists({ business, deal: deal._id, $or: [{ status: "paid" }, { paidOutAmount: { $gt: EPS } }] });
    if (brokerPaid) throw createError(400, "The agent's commission on this deal was already paid out — reverse that payout first");
    if (ownerCommission) await unearnCommission({ business, ownerCommission, userId, reason: `Deposit confirmation voided: ${reason}` });
    await unearnBrokerCommissions({ business, deal, userId, reason: `Deposit confirmation voided: ${reason}` });
    deal.depositCompletedAt = null;
    deal.status = "active";
    deal.actualClosingDate = null;
    await SaleListing.updateOne({ _id: deal.listing, business }, { status: "under_contract" });
  }
  Object.assign(confirmation, { voided: true, voidedAt: new Date(), voidedBy: userId, voidReason: String(reason).trim().slice(0, 300) });
  deal.updatedBy = userId;
  await deal.save();
  return deal;
};

// ── Commission receipts ───────────────────────────────────────────────────────

// Applies up to `amount` to one commission, atomically: never past what is still outstanding on it.
const applyToCommission = async ({ business, commissionId, ownerId, amount }) => {
  const value = round2(amount);
  const updated = await SaleOwnerCommission.findOneAndUpdate(
    {
      _id: commissionId, business, owner: ownerId, collectionMode: "deposit_only",
      status: "approved", "tierReleases.0": { $exists: true },
      $expr: { $lte: [{ $add: ["$receivedAmount", "$writtenOffAmount", value] }, { $add: ["$receivableAmount", EPS] }] },
    },
    { $inc: { receivedAmount: value } },
    { new: true }
  );
  if (!updated) return null;
  updated.collectionStatus = collectionStatusOf(updated);
  await updated.save();
  return updated;
};

const releaseFromCommission = async ({ business, commissionId, amount }) => {
  const c = await SaleOwnerCommission.findOneAndUpdate({ _id: commissionId, business }, { $inc: { receivedAmount: -round2(amount) } }, { new: true });
  if (!c) return;
  if (c.receivedAmount < 0) c.receivedAmount = 0;
  c.collectionStatus = collectionStatusOf(c);
  await c.save();
};

// Open (earned, not fully paid, not written off) deposit-only commissions for an owner, oldest first
export const openCommissionsForOwner = (business, ownerId) =>
  SaleOwnerCommission.find({
    business, owner: ownerId, collectionMode: "deposit_only", status: "approved",
    collectionStatus: { $in: ["earned", "partly_paid"] },
  }).sort({ earnedAt: 1, createdAt: 1 });

// Matches `budget` of a receipt: explicit [{ ownerCommission, amount }] or, mode "oldest", oldest first.
// Returns the allocation rows actually applied (each already reflected on its commission).
const matchAmount = async ({ business, ownerId, budget, mode, requested = [], userId }) => {
  const applied = [];
  let left = round2(budget);
  if (mode === "oldest") {
    const open = await openCommissionsForOwner(business, ownerId).lean();
    for (const c of open) {
      if (left <= EPS) break;
      const due = round2(Number(c.receivableAmount || 0) - Number(c.receivedAmount || 0) - Number(c.writtenOffAmount || 0));
      if (due <= EPS) continue;
      const take = round2(Math.min(due, left));
      const ok = await applyToCommission({ business, commissionId: c._id, ownerId, amount: take });
      if (!ok) continue;
      applied.push({ ownerCommission: c._id, deal: c.deal, amount: take, allocatedBy: userId });
      left = round2(left - take);
    }
    return applied;
  }
  const total = round2(requested.reduce((s, r) => s + Number(r.amount || 0), 0));
  if (total > left + EPS) throw createError(400, `The amounts matched (KES ${total.toLocaleString()}) are more than what is available (KES ${left.toLocaleString()})`);
  for (const r of requested) {
    const amount = round2(Number(r.amount));
    if (!mongoose.isValidObjectId(String(r.ownerCommission)) || !(amount > 0)) throw createError(400, "Each matched commission needs an amount");
    const ok = await applyToCommission({ business, commissionId: r.ownerCommission, ownerId, amount });
    if (!ok) {
      // undo what this request already applied, then explain
      await Promise.all(applied.map((a) => releaseFromCommission({ business, commissionId: a.ownerCommission, amount: a.amount })));
      throw createError(400, "One of the commissions can't take that amount — it isn't earned yet, belongs to another payer, or would be overpaid");
    }
    applied.push({ ownerCommission: ok._id, deal: ok.deal, amount, allocatedBy: userId });
  }
  return applied;
};

const parseMatching = (body) => {
  const mode = ["oldest", "manual", "on_account"].includes(body.matchMode) ? body.matchMode : "oldest";
  const requested = Array.isArray(body.allocations) ? body.allocations : [];
  return { mode, requested };
};

// The payer's VAT rate on agency fees (0 when its terms charge none)
const payerVatRate = (owner) => (owner?.commissionTerms?.vatApplies ? Number(owner.commissionTerms.vatRate ?? 16) : 0);

// Withholding tax is charged on the fee before VAT. For a fee N with VAT v and WHT w (as fractions) the
// payer owes N(1+v) and pays N(1+v-w), so from what was received R: N = R/(1+v-w), WHT = w·N.
// With no VAT this is the plain "received is (100-w)% of the gross".
export const whtOnReceipt = (received, whtPct, vatPct = 0) => {
  const w = Number(whtPct || 0) / 100;
  const v = Number(vatPct || 0) / 100;
  if (!(w > 0) || !(received > 0)) return 0;
  return round2((received / (1 + v - w)) * w);
};

export const createCommissionReceipt = async ({ business, body = {}, userId }) => {
  if (!mongoose.isValidObjectId(String(body.owner))) throw createError(400, "Choose who paid");
  const amountReceived = round2(Number(body.amountReceived));
  if (!(amountReceived > 0)) throw createError(400, "Enter the amount received");
  const hasRate = body.whtRate !== undefined && body.whtRate !== null && body.whtRate !== "";
  const whtRate = hasRate ? Number(body.whtRate) : 0;
  if (hasRate && (!Number.isFinite(whtRate) || whtRate < 0 || whtRate >= 100)) throw createError(400, "Tax withheld must be a percentage from 0 to below 100");
  const date = body.date ? new Date(body.date) : new Date();
  if (Number.isNaN(date.getTime())) throw createError(400, "Enter a valid payment date");
  if (!mongoose.isValidObjectId(String(body.cashbook))) throw createError(400, "Choose the cashbook the money went into");

  const [owner, cashbook] = await Promise.all([
    SaleOwner.findOne({ _id: body.owner, business }).select("_id fullName commissionTerms").lean(),
    ChartOfAccount.findOne({ _id: body.cashbook, business, isPosting: { $ne: false }, isHeader: { $ne: true } }).select("_id").lean(),
  ]);
  if (!owner) throw createError(400, "Payer not found");
  if (!cashbook) throw createError(400, "Cashbook not found");

  // Tax withheld is a % of the fee BEFORE VAT (from Sale Settings / the payer, editable per receipt). An
  // explicit whtAmount (older clients) is still accepted when no rate is sent.
  const whtAmount = hasRate ? whtOnReceipt(amountReceived, whtRate, payerVatRate(owner)) : round2(Number(body.whtAmount || 0));
  if (whtAmount < 0) throw createError(400, "Tax withheld can't be negative");
  const grossAmount = round2(amountReceived + whtAmount);
  const receipt = new SaleCommissionReceipt({
    business, owner: owner._id, date, amountReceived, whtAmount, grossAmount, cashbook: cashbook._id,
    whtRate: hasRate ? whtRate : grossAmount > 0 ? round2((whtAmount / grossAmount) * 100) : 0, // with VAT, a % of the fee before VAT
    receiptNumber: await generateSequentialNumber(SaleCommissionReceipt, business, "CRC"),
    reference: String(body.reference ?? "").trim().slice(0, 120),
    notes: String(body.notes ?? "").trim().slice(0, 500),
    unallocatedAmount: grossAmount, createdBy: userId,
  });
  await receipt.validate();

  // Match first (it can fail with a clear message), then post, then save — undoing in reverse on failure
  const { mode, requested } = parseMatching(body);
  const allocations = mode === "on_account" ? [] : await matchAmount({ business, ownerId: owner._id, budget: grossAmount, mode, requested, userId });
  receipt.allocations = allocations;
  receipt.unallocatedAmount = round2(grossAmount - allocations.reduce((s, a) => s + a.amount, 0));
  try {
    await postCommissionReceipt({ businessId: business, receipt, userId });
  } catch (err) {
    await Promise.all(allocations.map((a) => releaseFromCommission({ business, commissionId: a.ownerCommission, amount: a.amount })));
    throw err;
  }
  try {
    await receipt.save();
  } catch (err) {
    await reverseCommissionReceipt({ businessId: business, receipt, userId, reason: "Receipt save failed — compensating reversal" });
    await Promise.all(allocations.map((a) => releaseFromCommission({ business, commissionId: a.ownerCommission, amount: a.amount })));
    throw err;
  }
  return receipt;
};

// Match the on-account part of an existing receipt (when the payer's breakdown arrives later)
export const allocateCommissionReceipt = async ({ business, receiptId, body = {}, userId }) => {
  if (!mongoose.isValidObjectId(String(receiptId))) throw createError(404, "Receipt not found");
  const receipt = await SaleCommissionReceipt.findOne({ _id: receiptId, business });
  if (!receipt || receipt.status === "void") throw createError(404, "Receipt not found");
  if (receipt.unallocatedAmount <= EPS) throw createError(400, "This receipt is already fully matched");
  const { mode, requested } = parseMatching(body);
  if (mode === "on_account") return receipt;
  const applied = await matchAmount({ business, ownerId: receipt.owner, budget: receipt.unallocatedAmount, mode, requested, userId });
  if (!applied.length) throw createError(400, "Nothing was matched — this payer has no earned commissions waiting for payment");
  receipt.allocations.push(...applied);
  receipt.unallocatedAmount = round2(receipt.unallocatedAmount - applied.reduce((s, a) => s + a.amount, 0));
  try {
    await receipt.save();
  } catch (err) {
    await Promise.all(applied.map((a) => releaseFromCommission({ business, commissionId: a.ownerCommission, amount: a.amount })));
    throw err;
  }
  return receipt;
};

export const voidCommissionReceipt = async ({ business, receiptId, reason, userId }) => {
  if (!mongoose.isValidObjectId(String(receiptId))) throw createError(404, "Receipt not found");
  if (!String(reason || "").trim()) throw createError(400, "Give a reason for voiding this receipt");
  const receipt = await SaleCommissionReceipt.findOne({ _id: receiptId, business });
  if (!receipt) throw createError(404, "Receipt not found");
  if (receipt.status === "void") throw createError(400, "This receipt is already void");
  // The rest of a commission this receipt paid was later written off: voiding it would make the
  // received part owed again while the commission reads as written off, so nothing would show it.
  const commissionIds = receipt.allocations.map((a) => a.ownerCommission).filter(Boolean);
  if (commissionIds.length && (await SaleOwnerCommission.exists({ _id: { $in: commissionIds }, business, collectionStatus: "written_off" }))) {
    throw createError(400, "This receipt paid a commission whose balance has since been written off, so it can't be voided.");
  }
  await reverseCommissionReceipt({ businessId: business, receipt, userId, reason: `Commission receipt voided: ${reason}` });
  await Promise.all(receipt.allocations.map((a) => releaseFromCommission({ business, commissionId: a.ownerCommission, amount: a.amount })));
  Object.assign(receipt, { status: "void", voidedAt: new Date(), voidedBy: userId, voidReason: String(reason).trim().slice(0, 300) });
  await receipt.save();
  return receipt;
};

// ── Write-off ─────────────────────────────────────────────────────────────────

export const writeOffCommission = async ({ business, commissionId, reason, userId, date = null }) => {
  if (!mongoose.isValidObjectId(String(commissionId))) throw createError(404, "Commission not found");
  if (!String(reason || "").trim()) throw createError(400, "Give a reason for writing this commission off");
  const commission = await SaleOwnerCommission.findOne({ _id: commissionId, business });
  if (!commission) throw createError(404, "Commission not found");
  if (commission.collectionMode !== "deposit_only") throw createError(400, "Only commissions owed by a payer on deposit-only deals can be written off");
  if (!commission.tierReleases?.length) throw createError(400, "This commission hasn't been earned yet");
  if (commission.collectionStatus === "written_off") throw createError(400, "This commission is already written off");
  const unpaid = commission.outstandingAmount;
  if (unpaid <= EPS) throw createError(400, "Nothing is left unpaid on this commission");
  // the date it was decided the payer won't pay (defaults to today); never in the future or before it was earned
  const writeOffDate = date ? new Date(date) : new Date();
  if (Number.isNaN(writeOffDate.getTime())) throw createError(400, "Enter a valid write-off date");
  if (writeOffDate.getTime() > Date.now() + 60_000) throw createError(400, "The write-off date can't be in the future");
  const earnedAt = commission.tierReleases[0]?.accruedAt;
  if (earnedAt && writeOffDate < new Date(new Date(earnedAt).setHours(0, 0, 0, 0))) throw createError(400, "The write-off date can't be before the commission was earned");
  await postCommissionWriteOff({ businessId: business, ownerCommission: commission, amount: unpaid, userId, reason, date: writeOffDate });
  commission.writtenOffAmount = unpaid;
  commission.writeOff = { at: writeOffDate, by: userId, reason: String(reason).trim().slice(0, 300) };
  commission.collectionStatus = "written_off";
  commission.updatedBy = userId;
  await commission.save();
  return commission;
};

export { toId };

// After a deposit-only project's agency terms are saved: re-derive every agency commission on it that isn't
// earned yet (nothing posted, so it's a plain figure change). Earned ones are left alone — they're on the books.
export const recomputeUnearnedAgencyCommissions = async ({ business, project, userId = null }) => {
  if (project?.collectionMode !== "deposit_only") return 0;
  const listingIds = await SaleListing.distinct("_id", { business, project: project._id });
  if (!listingIds.length) return 0;
  const deals = await SaleDeal.find({ business, listing: { $in: listingIds }, collectionMode: "deposit_only", depositCompletedAt: null })
    .select("agreedPrice depositAmount").lean();
  if (!deals.length) return 0;
  const dealById = new Map(deals.map((d) => [String(d._id), d]));
  const commissions = await SaleOwnerCommission.find({
    business, deal: { $in: deals.map((d) => d._id) }, collectionMode: "deposit_only", status: "pending", "tierReleases.0": { $exists: false },
  }).select("deal owner commissionAmount").lean();
  if (!commissions.length) return 0;
  const [settings, owners] = await Promise.all([
    SaleSettings.findOne({ business }).select("ownerCommissionDefaults").lean(),
    SaleOwner.find({ business, _id: { $in: [...new Set(commissions.map((c) => String(c.owner)))] } }).select("commissionTerms").lean(),
  ]);
  const ownerById = new Map(owners.map((o) => [String(o._id), o]));
  const ops = [];
  for (const c of commissions) {
    const deal = dealById.get(String(c.deal));
    const f = depositOnlyCommissionFigures({
      agreedPrice: deal.agreedPrice, depositAmount: deal.depositAmount, project,
      owner: ownerById.get(String(c.owner)), companyDefaults: settings?.ownerCommissionDefaults,
    });
    ops.push({ updateOne: {
      filter: { _id: c._id, business, status: "pending", "tierReleases.0": { $exists: false } },
      update: { $set: { commissionRate: f.rate, commissionType: f.commissionType, commissionAmount: f.commissionAmount, vatRate: f.vatRate, vatAmount: f.vatAmount, receivableAmount: f.receivableAmount, updatedBy: userId } },
    } });
  }
  if (ops.length) await SaleOwnerCommission.bulkWrite(ops, { ordered: false });
  return ops.length;
};
