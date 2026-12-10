// Runs scripts/redateVoidReversals.js against the in-memory test database only.
import { it, expect } from "vitest";
import mongoose from "mongoose";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createTestCompany, createTestChartOfAccounts, createTestUser, createTestLease } from "../test/factories.js";
import { createTenantInvoiceRecord } from "../controllers/propertyController/tenantInvoices.js";
import { postReversal } from "../services/ledgerPostingService.js";
import FinancialLedgerEntry from "../models/FinancialLedgerEntry.js";
import AccountingPeriod from "../models/AccountingPeriod.js";
import Company from "../models/Company.js";
import Unit from "../models/Unit.js";

const execFileAsync = promisify(execFile);
const sameMonth = (a, b) => new Date(a).getMonth() === new Date(b).getMonth() && new Date(a).getFullYear() === new Date(b).getFullYear();

it("moves old reversals to the original month, skips closed months, and is safe to run twice", async () => {
  const company = await createTestCompany();
  await Company.updateOne({ _id: company._id }, { $set: { companyCode: "TSTV" } });
  await createTestChartOfAccounts(company._id);
  const user = await createTestUser({ company });
  const { tenant, unit } = await createTestLease({ company });
  const unitDoc = await Unit.findById(unit._id).lean();
  const now = new Date();
  const book = async (monthsBack) => {
    const dated = new Date(now.getFullYear(), now.getMonth() - monthsBack, 10);
    const created = await createTenantInvoiceRecord({ req: { user, body: {} }, payload: {
      business: String(company._id), tenant: String(tenant._id), unit: String(unit._id), property: String(unitDoc.property),
      category: "OTHER_CHARGE", amount: 1000, invoiceDate: dated, dueDate: dated, description: `Charge ${monthsBack}`,
    } });
    const invoice = created.invoice || created;
    const legs = await FinancialLedgerEntry.find({ sourceTransactionId: String(invoice._id), reversalOf: null }).lean();
    for (const leg of legs) await postReversal({ entryId: leg._id, reason: "old-style reversal", userId: user._id }); // dated today, as before
    return { invoice, dated };
  };
  const open = await book(1);
  const closed = await book(2);
  await AccountingPeriod.create({ business: company._id, name: "Closed", status: "closed", startDate: new Date(closed.dated.getFullYear(), closed.dated.getMonth(), 1), endDate: new Date(closed.dated.getFullYear(), closed.dated.getMonth() + 1, 0, 23, 59, 59) });

  const url = new URL(mongoose.connection.getClient().s.url);
  url.pathname = "/milik-test";
  const run = async (extra = []) => {
    try {
      return (await execFileAsync("node", ["scripts/redateVoidReversals.js", "--companyCode=TSTV", ...extra], { env: { ...process.env, MONGO_URL: url.toString() }, encoding: "utf8" })).stdout;
    } catch (err) {
      throw new Error(`script failed: ${err.stdout || ""}\n${err.stderr || ""}`);
    }
  };

  const preview = await run();
  expect(preview).toMatch(/Would move 1 document/);
  expect(preview).toMatch(/SKIP/);
  await run(["--apply"]);

  const openRev = await FinancialLedgerEntry.find({ sourceTransactionId: String(open.invoice._id), reversalOf: { $ne: null } }).lean();
  expect(openRev.every((e) => sameMonth(e.transactionDate, open.dated) && e.metadata.voidDateMovedFrom)).toBe(true);
  // the month stays balanced: original + reversal net to zero in that month
  const monthLegs = await FinancialLedgerEntry.find({ sourceTransactionId: String(open.invoice._id) }).lean();
  expect(Math.round(monthLegs.reduce((s, e) => s + Number(e.debit || 0) - Number(e.credit || 0), 0) * 100)).toBe(0);
  const closedRev = await FinancialLedgerEntry.find({ sourceTransactionId: String(closed.invoice._id), reversalOf: { $ne: null } }).lean();
  expect(closedRev.every((e) => sameMonth(e.transactionDate, now))).toBe(true); // closed month untouched

  expect(await run()).toMatch(/Would move 0 document/);
}, 180000);
