// Landlord recoveries on negative processed statements ("the landlord owes the manager").
//
// A recovery posts two ledger legs (Dr cashbook / Cr property control, sourceTransactionType
// "processed_statement_payment", metadata.postingKind "landlord_recovery") and, from Dec 2026, a posted
// LandlordReceipt (category "statement_recovery") pointing at those same legs, so the recovery shows in
// Landlord Receipts and can be reversed there. Reversing a recovery reverses its legs and re-syncs the
// statement — the statement rebuilds amountRecovered / recoveryHistory / recoveryBalance from the live
// legs (processedStatementSettlementService), so nothing is adjusted by hand.
import FinancialLedgerEntry from "../models/FinancialLedgerEntry.js";
import LandlordReceipt from "../models/LandlordReceipt.js";
import ProcessedStatement from "../models/ProcessedStatement.js";
import { postReversal } from "./ledgerPostingService.js";
import { aggregateChartOfAccountBalances } from "./chartAccountAggregationService.js";
import { syncProcessedStatementSettlementState } from "./processedStatementSettlementService.js";

const httpError = (status, message) => Object.assign(new Error(message), { status });

/**
 * Reverse one recovery (both legs) on a processed statement and re-sync the statement.
 * Also marks the linked "statement_recovery" landlord receipt reversed, if there is one.
 */
export const reverseStatementRecovery = async ({ businessId, statementId, recoveryEntryId, reason, userId }) => {
  if (!statementId || !recoveryEntryId) throw httpError(400, "statementId and the recovery entry are required.");
  const statement = await ProcessedStatement.findOne({ _id: statementId, business: businessId });
  if (!statement) throw httpError(404, "Processed statement not found.");
  if (statement.status === "reversed") throw httpError(400, "This processed statement is already reversed.");

  const legs = await FinancialLedgerEntry.find({
    business: statement.business,
    sourceTransactionType: "processed_statement_payment",
    sourceTransactionId: String(recoveryEntryId),
    status: "approved",
    reversalOf: null,
    "metadata.processedStatementId": String(statement._id),
    "metadata.postingKind": "landlord_recovery",
  });
  if (!legs.length) throw httpError(400, "This recovery was not found or has already been reversed.");

  const note = String(reason || "Landlord recovery reversed").trim();
  const reversals = [];
  for (const leg of legs) {
    if (leg.reversedByEntry || leg.status === "reversed") continue;
    const result = await postReversal({ entryId: leg._id, reason: note, userId });
    reversals.push(result.reversalEntry);
  }

  const touched = [...new Set([...legs, ...reversals].map((e) => String(e?.accountId || "")).filter(Boolean))];
  if (touched.length) await aggregateChartOfAccountBalances(statement.business, touched);

  // The landlord receipt that records this recovery (if it was created with one) follows the reversal
  await LandlordReceipt.updateMany(
    { business: statement.business, category: "statement_recovery", "metadata.recoveryEntryId": String(recoveryEntryId), status: "posted" },
    { $set: { status: "reversed", reversedBy: userId || null, reversedAt: new Date(), reversalReason: note, updatedBy: userId || null } }
  );

  const synced = await syncProcessedStatementSettlementState({
    statementDocument: statement,
    statementId: statement._id,
    businessId: statement.business,
  });
  return { statement: synced?.statement || statement, reversedEntries: reversals };
};
