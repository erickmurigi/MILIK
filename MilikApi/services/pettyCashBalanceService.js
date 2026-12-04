// What is in each petty cash box, read from the ledger so that everything paid from it counts, not only petty cash vouchers.
import mongoose from "mongoose";
import FinancialLedgerEntry from "../models/FinancialLedgerEntry.js";
import PettyCashAccount from "../models/PettyCashAccount.js";
import PettyCashDisbursement from "../models/PettyCashDisbursement.js";
import PettyCashReplenishment from "../models/PettyCashReplenishment.js";
import { round2 } from "../utils/math.js";
import { creditExpr, debitExpr, REPORT_LEDGER_STATUSES } from "./ledgerExpressions.js";

const sumBy = async (Model, match, key, amount) =>
  new Map((await Model.aggregate([{ $match: match }, { $group: { _id: key, total: { $sum: amount } } }])).map((row) => [String(row._id), row.total]));

/** Map of box id to { balance, ownsLedger }. Boxes sharing one ledger account can only count their own vouchers and top-ups. */
export const getPettyCashBalances = async (businessId) => {
  const business = new mongoose.Types.ObjectId(String(businessId));
  const boxes = await PettyCashAccount.find({ business }).select("glAccountId").lean();
  const ownsLedger = (box) => Boolean(box.glAccountId) && boxes.filter((other) => String(other.glAccountId) === String(box.glAccountId)).length === 1;
  const own = boxes.filter(ownsLedger);
  const shared = boxes.filter((box) => !ownsLedger(box)).map((box) => box._id);
  const [ledger, spent, added] = await Promise.all([
    own.length
      ? sumBy(FinancialLedgerEntry, { business, accountId: { $in: own.map((box) => box.glAccountId) }, status: { $in: REPORT_LEDGER_STATUSES } }, "$accountId", { $subtract: [debitExpr, creditExpr] })
      : new Map(),
    shared.length ? sumBy(PettyCashDisbursement, { business, pettyCashAccount: { $in: shared }, status: "active" }, "$pettyCashAccount", "$amount") : new Map(),
    shared.length ? sumBy(PettyCashReplenishment, { business, pettyCashAccount: { $in: shared }, status: "posted" }, "$pettyCashAccount", "$amount") : new Map(),
  ]);
  return new Map(boxes.map((box) => {
    const id = String(box._id);
    const ledgerOwner = ownsLedger(box);
    const balance = ledgerOwner ? ledger.get(String(box.glAccountId)) || 0 : (added.get(id) || 0) - (spent.get(id) || 0);
    return [id, { balance: round2(balance), ownsLedger: ledgerOwner }];
  }));
};

export const getPettyCashBalance = async (box) => (await getPettyCashBalances(box.business)).get(String(box._id)).balance;
