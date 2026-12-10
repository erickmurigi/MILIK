// Runs scripts/fixReversalEntryPrepaymentReleases.js against the in-memory test database only.
import { it, expect } from "vitest";
import mongoose from "mongoose";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { callController } from "../test/callController.js";
import { createTestLease, createTestUser, createTestChartOfAccounts } from "../test/factories.js";
import { createTenantInvoiceRecord } from "../controllers/propertyController/tenantInvoices.js";
import { createPayment, reversePayment } from "../controllers/propertyController/rentPayment.js";
import { pmsReconciliations } from "../services/pmsReconciliations.js";
import RentPayment from "../models/RentPayment.js";
import FinancialLedgerEntry from "../models/FinancialLedgerEntry.js";
import Company from "../models/Company.js";
import Unit from "../models/Unit.js";

const execFileAsync = promisify(execFile);

it("undoes a prepayment release made from a reversal entry, and is safe to run twice", async () => {
  const { tenant, unit, company } = await createTestLease({});
  await Company.updateOne({ _id: company._id }, { $set: { companyCode: "TSRV" } });
  await createTestChartOfAccounts(company._id);
  const user = await createTestUser({ company });
  const unitDoc = await Unit.findById(unit._id).lean();
  const now = new Date();
  const first = (await callController(createPayment, { user, body: { tenant: String(tenant._id), unit: String(unit._id), amount: 3000, referenceNumber: `A-${Date.now()}`, cashbook: "Main Cashbook", paymentMethod: "cash", paymentDate: now, isConfirmed: true } })).payload;
  await callController(reversePayment, { user, params: { id: String(first._id) }, body: { reason: "Bounced" } });
  await createTenantInvoiceRecord({ req: { user, body: {} }, payload: { business: String(company._id), tenant: String(tenant._id), unit: String(unit._id), property: String(unitDoc.property), category: "RENT_CHARGE", amount: 10000, invoiceDate: now, dueDate: now } });

  // the damage the old code did: a release journal under the reversal entry
  const reversalEntry = await RentPayment.findOne({ reversalOf: first._id }).lean();
  const legs = await FinancialLedgerEntry.find({ sourceTransactionId: String(first._id), sourceTransactionType: "rent_payment", reversalOf: null }).lean();
  const liability = legs.find((l) => l.metadata?.postingRole === "tenant_advance_liability");
  const receivableId = (await FinancialLedgerEntry.findOne({ sourceTransactionType: "invoice", "metadata.postingRole": "tenant_receivable" }).lean()).accountId;
  const row = { business: company._id, sourceTransactionType: "rent_payment", sourceTransactionId: String(reversalEntry._id), category: "ADJUSTMENT", status: "approved", transactionDate: now, createdAt: now, amount: 3000, journalGroupId: new mongoose.Types.ObjectId(), reversalOf: null, statementPeriodStart: now, statementPeriodEnd: now };
  await FinancialLedgerEntry.collection.insertMany([
    { ...row, accountId: liability.accountId, debit: 3000, credit: 0, direction: "debit", metadata: { allocationRelease: true, postingRole: "tenant_advance_release" } },
    { ...row, accountId: receivableId, debit: 0, credit: 3000, direction: "credit", metadata: { allocationRelease: true, postingRole: "tenant_receivable" } },
  ]);
  const before = (await pmsReconciliations(company._id)).find((r) => r.key === "pms-tenant-receivables");
  expect(before.difference).toBe(-3000);

  const url = new URL(mongoose.connection.getClient().s.url);
  url.pathname = "/milik-test";
  const run = async (extra = []) => {
    try {
      return (await execFileAsync("node", ["scripts/fixReversalEntryPrepaymentReleases.js", "--companyCode=TSRV", ...extra], { env: { ...process.env, MONGO_URL: url.toString() }, encoding: "utf8" })).stdout;
    } catch (err) { throw new Error(`script failed: ${err.stdout || ""}\n${err.stderr || ""}`); }
  };
  expect(await run()).toMatch(/Would undo: 1 release/);
  await run(["--apply"]);
  const after = await pmsReconciliations(company._id);
  expect(after.find((r) => r.key === "pms-tenant-receivables").difference).toBe(0);
  expect(after.find((r) => r.key === "pms-unallocated-receipts").difference).toBe(0);
  expect(await run()).toMatch(/Would undo: 0 release/);
}, 180000);
