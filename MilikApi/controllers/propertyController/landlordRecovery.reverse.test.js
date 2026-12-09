// A landlord recovery on a negative processed statement now creates a "statement_recovery" landlord
// receipt; reversing that receipt (or the Recovery History row) reverses the recovery, the statement
// shows it outstanding again, and the statement itself can then be reversed.
import { describe, it, expect } from "vitest";
import { callController } from "../../test/callController.js";
import { createTestCompany, createTestLandlord, createTestProperty, createTestUser } from "../../test/factories.js";
import { createTestProcessedStatement } from "../../test/factories.landlord.js";
import { recordRecoveryFromLandlord, reverseRecoveryFromLandlord } from "./landlordPaymentController.js";
import { reverseLandlordReceipt } from "./landlordReceipts.js";
import { reverseStatement } from "./processedStatements.js";
import LandlordReceipt from "../../models/LandlordReceipt.js";
import ProcessedStatement from "../../models/ProcessedStatement.js";
import FinancialLedgerEntry from "../../models/FinancialLedgerEntry.js";
import { ensureSystemChartOfAccounts } from "../../services/chartOfAccountsService.js";

const setup = async () => {
  const company = await createTestCompany();
  await ensureSystemChartOfAccounts(company._id);
  const { landlord } = await createTestLandlord({ company });
  const { property } = await createTestProperty({ company, landlord });
  const { statement } = await createTestProcessedStatement({
    company, landlord, property, netAmountDue: 0, isNegativeStatement: true, amountPayableByLandlordToManager: 6746.8,
  });
  const user = await createTestUser({ company });
  const recorded = await callController(recordRecoveryFromLandlord, {
    user, body: { statementId: String(statement._id), amount: 6746.8, paymentMethod: "bank_transfer", cashbook: "Main Cashbook" },
  });
  expect(recorded.statusCode).toBe(200);
  return { company, user, statement };
};

describe("landlord recovery reversal", () => {
  it("records a statement_recovery landlord receipt pointing at the recovery's own legs", async () => {
    const { company, statement } = await setup();
    const receipt = await LandlordReceipt.findOne({ business: company._id, category: "statement_recovery" }).lean();
    expect(receipt).toMatchObject({ status: "posted", amount: 6746.8, linkedDocumentId: String(statement._id) });
    expect(receipt.ledgerEntries).toHaveLength(2);
    const after = await ProcessedStatement.findById(statement._id).lean();
    expect(after.amountRecovered).toBe(6746.8);
    expect(after.recoveryHistory[0].receiptNumber).toBe(receipt.receiptNumber);
    // no extra ledger posting beyond the recovery's two legs
    expect(await FinancialLedgerEntry.countDocuments({ business: company._id, sourceTransactionType: "landlord_receipt" })).toBe(0);
  }, 60000);

  it("reversing the receipt reverses the recovery and lets the statement be reversed", async () => {
    const { company, user, statement } = await setup();
    const receipt = await LandlordReceipt.findOne({ business: company._id, category: "statement_recovery" });

    const res = await callController(reverseLandlordReceipt, { user, params: { id: String(receipt._id) }, body: { reason: "Wrong cashbook" } });
    expect(res.statusCode).toBe(200);
    expect((await LandlordReceipt.findById(receipt._id).lean()).status).toBe("reversed");

    const after = await ProcessedStatement.findById(statement._id).lean();
    expect(after.amountRecovered).toBe(0);
    expect(after.recoveryHistory).toHaveLength(0);
    expect(after.recoveryBalance).toBe(6746.8);
    expect(await FinancialLedgerEntry.countDocuments({ business: company._id, sourceTransactionType: "processed_statement_payment", status: "approved", reversalOf: null, "metadata.postingKind": "landlord_recovery" })).toBe(0);

    const reversedStatement = await callController(reverseStatement, { user, params: { statementId: String(statement._id) }, body: { reason: "Redo" } })
      .catch((err) => ({ statusCode: err.status, payload: { message: err.message } }));
    expect(reversedStatement.payload?.message || "").not.toMatch(/recovery activity/);
  }, 60000);

  it("the Recovery History row can reverse it too (older recoveries with no receipt)", async () => {
    const { company, user, statement } = await setup();
    const row = (await ProcessedStatement.findById(statement._id).lean()).recoveryHistory[0];
    await LandlordReceipt.deleteMany({ business: company._id }); // as if recorded before receipts existed
    const res = await callController(reverseRecoveryFromLandlord, { user, body: { statementId: String(statement._id), entryId: row.entryId, reason: "Bounced" } });
    expect(res.statusCode).toBe(200);
    expect((await ProcessedStatement.findById(statement._id).lean()).amountRecovered).toBe(0);
    await expect(callController(reverseRecoveryFromLandlord, { user, body: { statementId: String(statement._id), entryId: row.entryId } }))
      .rejects.toMatchObject({ status: 400 });
  }, 60000);
});
