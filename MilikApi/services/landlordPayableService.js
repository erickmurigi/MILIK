// What the company owes a landlord, kept the same in the books (2110) and on the processed statements.
import mongoose from "mongoose";
import AuditLog from "../models/AuditLog.js";
import FinancialLedgerEntry from "../models/FinancialLedgerEntry.js";
import ProcessedStatement from "../models/ProcessedStatement.js";
import Property from "../models/Property.js";
import RentPayment from "../models/RentPayment.js";
import Unit from "../models/Unit.js";
import { createError } from "../utils/error.js";
import { round2 } from "../utils/math.js";
import { aggregateChartOfAccountBalances } from "./chartAccountAggregationService.js";
import { creditExpr, debitExpr } from "./ledgerExpressions.js";
import { postEntries } from "./ledgerPostingService.js";
import { ensurePropertyControlAccount, resolveLandlordRemittancePayableAccount } from "./propertyAccountingService.js";

const oid = (value) => new mongoose.Types.ObjectId(String(value));

/**
 * Brings Landlord Payable to exactly what the statement says is owed. Part of a statement's total is usually
 * on the account already (last statement's unpaid balance, deposits passed on, advances, standing orders,
 * journals), so only the difference is posted: adding the whole total again would count those twice.
 */
export const postLandlordPayable = async ({ statement, userId, transactionDate }) => {
  const alreadyPosted = await FinancialLedgerEntry.exists({
    business: statement.business,
    sourceTransactionType: "processed_statement",
    sourceTransactionId: String(statement._id),
    "metadata.postingKind": "landlord_payable_creation",
    status: { $ne: "reversed" },
  });
  if (alreadyPosted) return [];

  const [control, payable] = await Promise.all([
    ensurePropertyControlAccount({ businessId: statement.business, propertyId: statement.property }),
    resolveLandlordRemittancePayableAccount(statement.business),
  ]);
  const cutoff = statement.cutoffAt || statement.periodEnd;
  const [onAccount] = await FinancialLedgerEntry.aggregate([
    {
      $match: {
        business: oid(statement.business),
        property: oid(statement.property),
        landlord: oid(statement.landlord),
        accountId: payable._id,
        status: "approved",
        reversalOf: null,
        // Payments of earlier statements count whenever they were made
        $or: [
          { transactionDate: { $lte: cutoff } },
          { "metadata.postingRole": "landlord_payable_reduction", statementPeriodEnd: { $lte: cutoff } },
        ],
      },
    },
    { $group: { _id: null, owed: { $sum: { $subtract: [creditExpr, debitExpr] } } } },
  ]);

  const difference = round2(Number(statement.balanceDue || 0) - Number(onAccount?.owed || 0));
  if (!difference) return [];

  const amount = Math.abs(difference);
  const leg = (account, direction, receiver, postingRole) => ({
    business: statement.business,
    property: statement.property,
    landlord: statement.landlord,
    sourceTransactionType: "processed_statement",
    sourceTransactionId: String(statement._id),
    transactionDate,
    statementPeriodStart: statement.periodStart,
    statementPeriodEnd: statement.periodEnd,
    category: "LANDLORD_PAYABLE",
    amount,
    direction,
    accountId: account._id,
    payer: "manager",
    receiver,
    notes: `Landlord payable — statement ${statement.sourceStatementNumber || statement._id}`,
    metadata: { processedStatementId: String(statement._id), postingKind: "landlord_payable_creation", postingRole },
    createdBy: userId,
    approvedBy: userId,
    approvedAt: transactionDate,
    status: "approved",
  });
  const owesMore = difference > 0;
  const journalGroupId = new mongoose.Types.ObjectId();
  const entries = await postEntries([
    { ...leg(control, owesMore ? "debit" : "credit", "landlord", "property_control_payable_transfer"), journalGroupId },
    { ...leg(payable, owesMore ? "credit" : "debit", "system", "landlord_remittance_payable"), journalGroupId },
  ]);
  await aggregateChartOfAccountBalances(statement.business, [String(control._id), String(payable._id)]);
  return entries;
};

/** The previous statement's unpaid balance is part of this one, so it can no longer be paid on its own. */
export const carryBalanceForward = async ({ fromStatementId, toStatement }) => {
  const amount = Math.abs(Number(toStatement.openingBalance || 0));
  if (!fromStatementId || !amount) return;
  const previous = await ProcessedStatement.findOne({ _id: fromStatementId, business: toStatement.business });
  if (!previous) return;
  previous.carriedForward = amount;
  previous.carriedTo = toStatement._id;
  await previous.save();
};

const billedOn = (row) => new Date(row.invoiceDate || 0);
const byBill = (rows) => {
  const totals = new Map();
  rows.filter((row) => row.invoice).forEach((row) => totals.set(String(row.invoice), round2((totals.get(String(row.invoice)) || 0) + Number(row.appliedAmount || 0))));
  return totals;
};

/**
 * Call before saving new allocations on a receipt. When the landlord was already paid on the old ones, keeps them so the
 * next statement takes that money back and passes on the new use. `previous` is the receipt as it was (toObject()).
 */
export const rememberPassedOnMoney = async ({ payment, previous, session = null }) => {
  if (!payment.isConfirmed || payment.reversalOf) return;
  const unit = await Unit.findById(previous.unit).select("property").session(session).lean();
  const statements = unit?.property
    ? await ProcessedStatement.find({ business: payment.business, property: unit.property, status: { $ne: "reversed" } })
        .select("cutoffAt periodEnd closedAt").sort({ cutoffAt: 1 }).session(session).lean()
    : [];
  if (!statements.length) return;
  const cutoff = (statement) => new Date(statement.cutoffAt || statement.periodEnd);
  const receivedOn = new Date(previous.bookingDate || previous.paymentDate);
  // Older receipts don't name their statement
  const settledBy = payment.landlordStatement ||
    statements.find((s) => receivedOn <= cutoff(s) && new Date(payment.confirmedAt || 0) <= new Date(s.closedAt))?._id;
  if (!settledBy) return;

  if (String(payment.unit) !== String(previous.unit)) {
    const target = await Unit.findById(payment.unit).select("property").session(session).lean();
    if (String(target?.property) !== String(unit.property)) {
      throw createError(400, "This payment was already passed on to the landlord of another property. Reverse the receipt and record it again instead.");
    }
  }

  // Money held in advance and now used on a new month's bill is passed on with that month anyway
  const before = byBill(previous.allocations || []);
  const after = byBill(payment.allocations);
  const lastCutoff = cutoff(statements[statements.length - 1]);
  const takenAway = [...before].some(([bill, amount]) => (after.get(bill) || 0) < amount);
  const usedOnSettledMonth = payment.allocations.some((row) =>
    row.invoice && after.get(String(row.invoice)) > (before.get(String(row.invoice)) || 0) && billedOn(row) <= lastCutoff);
  if (!takenAway && !usedOnSettledMonth) return;

  payment.landlordStatement = settledBy;
  if (payment.landlordMoves?.some((move) => !move.settledBy)) return; // moved again before the next statement
  const { allocations = [], allocationSummary, paymentType } = previous;
  payment.landlordMoves = [...(payment.landlordMoves || []), { allocations, allocationSummary, paymentType, unit: previous.unit, from: settledBy }];
};

/** Remembers which payments this statement passed on to the landlord, and which bounced ones it took back. */
export const markReceiptsSettled = ({ statement, settled = [], returned = [] }) =>
  Promise.all([
    RentPayment.updateMany({ _id: { $in: settled } }, { $set: { landlordStatement: statement._id } }),
    RentPayment.updateMany(
      { _id: { $in: settled }, "landlordMoves.settledBy": null, "landlordMoves.0": { $exists: true } },
      { $set: { "landlordMoves.$[move].settledBy": statement._id } },
      { arrayFilters: [{ "move.settledBy": null }] },
    ),
    RentPayment.updateMany({ _id: { $in: returned } }, { $set: { landlordStatementReturned: statement._id } }),
  ]);

/** Undoes both when the statement is reversed. */
export const releaseCarriedBalance = async (statement) => {
  // Moved payments go back to the statement that first passed them on
  const moved = await RentPayment.find({ business: statement.business, landlordStatement: statement._id, "landlordMoves.0": { $exists: true } });
  for (const receipt of moved) {
    const settled = receipt.landlordMoves.find((move) => String(move.settledBy) === String(statement._id));
    receipt.landlordStatement = settled?.from || null;
    if (settled) settled.settledBy = null;
    else receipt.landlordMoves = receipt.landlordMoves.filter((move) => move.settledBy);
    await receipt.save();
  }
  await Promise.all(["landlordStatement", "landlordStatementReturned"].map((field) =>
    RentPayment.updateMany({ business: statement.business, [field]: statement._id }, { $set: { [field]: null } })));
  const previous = await ProcessedStatement.find({ business: statement.business, carriedTo: statement._id });
  for (const row of previous) {
    row.carriedForward = 0;
    row.carriedTo = null;
    if (row.netAmountDue > 0) row.status = "unpaid"; // the save works out the exact status
    await row.save();
  }
};

/**
 * Statements processed before balances were carried forward: the unpaid balance went into the next statement but
 * stayed payable on the old one too. Closes it on the old one. Where the old one was also paid separately, the
 * money may have gone out twice, so those are returned for a person to check.
 */
export const closeDoubleCountedBalances = async ({ business, apply = false }) => {
  const statements = await ProcessedStatement.find({ business, status: { $ne: "reversed" } })
    .select("-workspaceSnapshot -tenantRows -financialEvents").sort({ property: 1, landlord: 1, cutoffAt: 1, closedAt: 1 });
  const closed = [];
  const check = [];
  for (let i = 1; i < statements.length; i += 1) {
    const [previous, next] = [statements[i - 1], statements[i]];
    const opening = round2(next.summaryBuckets?.openingSettlementBalance || 0);
    const sameChain = String(previous.property) === String(next.property) && String(previous.landlord) === String(next.landlord);
    if (!sameChain || !opening || previous.carriedTo) continue;
    const unpaid = round2(opening > 0 ? previous.balanceDue : previous.recoveryBalance);
    const amount = Math.min(Math.abs(opening), unpaid);
    const row = { property: next.property, from: previous.sourceStatementNumber, to: next.sourceStatementNumber };
    if (amount > 0) closed.push({ ...row, amount });
    const settledSeparately = round2(Math.abs(opening) - amount);
    if (settledSeparately > 0) check.push({ ...row, amount: settledSeparately, nextUnpaid: next.balanceDue });
    if (apply && amount > 0) {
      await ProcessedStatement.updateOne({ _id: next._id }, { $set: { openingBalance: opening } });
      previous.carriedForward = amount;
      previous.carriedTo = next._id;
      await previous.save();
    }
  }
  return { closed, check };
};

/**
 * Rent that older statements got wrong: recorded after its month was processed, or paid in advance and billed after it (never
 * passed on), or reversed after the landlord was paid (never taken back). Reads only. Amounts are the landlord's share, positive when they are owed.
 * `automatic` is put right by the property's next statement; `older` needs a person to settle.
 */
export const findMissedLandlordMoney = async (business) => {
  const statements = await ProcessedStatement.find({ business, status: { $ne: "reversed" } })
    .select("property periodStart periodEnd cutoffAt closedAt").sort({ cutoffAt: 1 }).lean();
  const byProperty = new Map();
  statements.forEach((s) => byProperty.set(String(s.property), [...(byProperty.get(String(s.property)) || []), s]));
  const [properties, units, advancesUsed] = await Promise.all([
    Property.find({ _id: { $in: [...byProperty.keys()] } }).select("propertyName commissionPercentage commissionPaymentMode commissionRecognitionBasis").lean(),
    Unit.find({ property: { $in: [...byProperty.keys()] } }).select("property").lean(),
    AuditLog.find({ company: business, action: "prepayment_recognized", "metadata.billItemKey": { $ne: "deposit" } }).select("metadata createdAt").lean(),
  ]);
  const results = [];
  for (const property of properties) {
    if (property.commissionRecognitionBasis === "invoiced") continue; // paid on rent billed, not on receipts
    const closed = byProperty.get(String(property._id));
    const lastClosedAt = new Date(Math.max(...closed.map((s) => new Date(s.closedAt))));
    const share = property.commissionPaymentMode === "fixed" ? 1 : 1 - Number(property.commissionPercentage || 0) / 100;
    const receipts = await RentPayment.find({
      business, unit: { $in: units.filter((u) => String(u.property) === String(property._id)).map((u) => u._id) },
      ledgerType: "receipts", isConfirmed: true, isCancelled: { $ne: true }, reversalOf: null, paidDirectToLandlord: { $ne: true }, "metadata.isTakeOnBalance": { $ne: true },
    }).select("paymentDate bookingDate confirmedAt isReversed reversedAt landlordStatement landlordStatementReturned landlordMoves allocations receiptNumber tenant").populate("tenant", "name").lean();

    const row = { property: property.propertyName, automatic: 0, older: 0, receipts: [] };
    const add = (receipt, when, amount, reason) => {
      if (!amount) return;
      row[when] += amount;
      row.receipts.push({ when, reason, amount: round2(amount), number: receipt.receiptNumber, tenant: receipt.tenant?.name, date: receipt.bookingDate || receipt.paymentDate });
    };
    for (const receipt of receipts) {
      const date = new Date(receipt.bookingDate || receipt.paymentDate);
      const statement = closed.find((s) => date >= s.periodStart && date <= new Date(s.cutoffAt || s.periodEnd));
      if (!statement) continue;
      const counted = Boolean(receipt.landlordStatement) || new Date(receipt.confirmedAt || 0) <= new Date(statement.closedAt);
      if (counted && !receipt.isReversed && !receipt.landlordMoves?.length) {
        const billedLate = advancesUsed.filter(({ metadata, createdAt }) => metadata.receiptId === String(receipt._id) && createdAt > statement.closedAt &&
          closed.some((s) => new Date(metadata.invoiceDate) <= new Date(s.cutoffAt || s.periodEnd) && createdAt > s.closedAt));
        add(receipt, "older", billedLate.reduce((sum, { metadata }) => sum + Number(metadata.amount || 0), 0) * share, "paid in advance, billed after that month's statement");
      }
      const missed = !receipt.isReversed && !counted;
      const notTakenBack = receipt.isReversed && counted && !receipt.landlordStatementReturned && new Date(receipt.reversedAt) > new Date(statement.closedAt);
      if (!missed && !notTakenBack) continue;
      const rent = (receipt.allocations || [])
        .filter((a) => a.invoice && ["RENT_CHARGE", "UTILITY_CHARGE"].includes(a.category) && !(new Date(a.invoiceDate) > new Date(statement.cutoffAt || statement.periodEnd)))
        .reduce((sum, a) => sum + Number(a.appliedAmount || 0), 0);
      const since = new Date(missed ? receipt.confirmedAt : receipt.reversedAt);
      add(receipt, since > lastClosedAt ? "automatic" : "older", (missed ? 1 : -1) * rent * share, `${missed ? "recorded" : "reversed"} ${since.toLocaleDateString("en-GB")}, after that month's statement`);
    }
    row.automatic = round2(row.automatic);
    row.older = round2(row.older);
    if (row.automatic || row.older) results.push(row);
  }
  return results;
};
