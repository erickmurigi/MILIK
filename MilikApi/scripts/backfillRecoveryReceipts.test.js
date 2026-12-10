// Runs scripts/backfillRecoveryReceipts.js against the in-memory test database only.
import { it, expect } from "vitest";
import mongoose from "mongoose";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { callController } from "../test/callController.js";
import { createTestCompany, createTestLandlord, createTestProperty, createTestUser } from "../test/factories.js";
import { createTestProcessedStatement } from "../test/factories.landlord.js";
import { recordRecoveryFromLandlord } from "../controllers/propertyController/landlordPaymentController.js";
import LandlordReceipt from "../models/LandlordReceipt.js";
import ProcessedStatement from "../models/ProcessedStatement.js";
import "../models/LandlordStatement.js";
import FinancialLedgerEntry from "../models/FinancialLedgerEntry.js";
import { ensureSystemChartOfAccounts } from "../services/chartOfAccountsService.js";

const execFileAsync = promisify(execFile);

it("creates receipts for old recoveries, finishes a half-done one, and is safe to run twice", async () => {
  const company = await createTestCompany();
  await ensureSystemChartOfAccounts(company._id);
  const { landlord } = await createTestLandlord({ company });
  const { property } = await createTestProperty({ company, landlord });
  const user = await createTestUser({ company });
  const record = async () => {
    const { statement } = await createTestProcessedStatement({ company, landlord, property, netAmountDue: 0, isNegativeStatement: true, amountPayableByLandlordToManager: 5000 });
    await callController(recordRecoveryFromLandlord, { user, body: { statementId: String(statement._id), amount: 5000, paymentMethod: "bank_transfer", cashbook: "Main Cashbook" } });
    return statement;
  };
  const oldOne = await record();
  const halfDone = await record();
  const unstamp = (statementId) => FinancialLedgerEntry.collection.updateMany({ "metadata.processedStatementId": String(statementId) }, { $unset: { "metadata.landlordReceiptNumber": "" } });
  // "old" recovery: from before receipts existed — no receipt, legs unstamped
  await LandlordReceipt.collection.deleteMany({ "metadata.processedStatementId": String(oldOne._id) });
  await unstamp(oldOne._id);
  // "half-done": the earlier crash — receipt created, legs never stamped
  await unstamp(halfDone._id);

  const url = new URL(mongoose.connection.getClient().s.url);
  url.pathname = "/milik-test";
  const run = async (extra = []) => {
    try {
      return (await execFileAsync("node", ["scripts/backfillRecoveryReceipts.js", ...extra], { env: { ...process.env, MONGO_URL: url.toString() }, encoding: "utf8" })).stdout;
    } catch (err) {
      throw new Error(`script failed: ${err.stdout || ""}\n${err.stderr || ""}`);
    }
  };

  expect(await run()).toMatch(/PREVIEW/);
  const applied = await run(["--apply"]);
  expect(applied).toMatch(/finishing/);
  expect(await LandlordReceipt.countDocuments({ category: "statement_recovery" })).toBe(2);
  const legs = await FinancialLedgerEntry.find({ "metadata.postingKind": "landlord_recovery" }).lean();
  expect(legs.length).toBe(4);
  expect(legs.every((l) => l.metadata.landlordReceiptNumber)).toBe(true);
  const st = await ProcessedStatement.findById(oldOne._id).lean();
  expect(st.recoveryHistory[0].receiptNumber).toBeTruthy();

  await run(["--apply"]); // second run changes nothing
  expect(await LandlordReceipt.countDocuments({ category: "statement_recovery" })).toBe(2);
}, 180000);
