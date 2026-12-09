// Runs scripts/repairLeaseFeeIncome.js against the in-memory test database only.
import { it, expect } from "vitest";
import mongoose from "mongoose";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
const execFileAsync = promisify(execFile);
import { createTestCompany, createTestChartOfAccounts, createTestUser, createTestLandlord, createTestProperty, createTestUnit, createTestTenant } from "../test/factories.js";
import { callController } from "../test/callController.js";
import { createTenantInvoiceNote } from "../controllers/propertyController/tenantInvoices.js";
import TenantInvoiceNote from "../models/TenantInvoiceNote.js";
import FinancialLedgerEntry from "../models/FinancialLedgerEntry.js";
import ChartOfAccount from "../models/ChartOfAccount.js";
import CompanySettings from "../models/CompanySettings.js";

it("moves old lease fees to the lease fee income account and makes them company income", async () => {
  const company = await createTestCompany();
  await createTestChartOfAccounts(company._id);
  const { landlord } = await createTestLandlord({ company });
  const { property } = await createTestProperty({ company, landlord });
  const { unit } = await createTestUnit({ property, company });
  const { tenant } = await createTestTenant({ unit, property, company });
  const user = await createTestUser({ company });
  const fallback = await ChartOfAccount.findOne({ business: company._id, type: "income", code: { $in: ["4101", "4300"] } }).lean();
  const leaseAcct = await ChartOfAccount.create({ business: company._id, code: "44000", name: "LEASE FEE INCOME", type: "income", isPosting: true });

  // an "old" lease fee: posted to the fallback account and tagged as landlord money
  await callController(createTenantInvoiceNote, { user, body: {
    noteType: "DEBIT_NOTE", tenantId: String(tenant._id), propertyId: String(property._id), noteDate: new Date(), amount: 1000,
    category: "OTHER_CHARGE", chartAccountId: String(fallback._id), description: "old lease fee",
    metadata: { billItemKey: "lease_fee", includeInLandlordStatement: true },
  } });
  const note = await TenantInvoiceNote.findOne({ tenant: tenant._id }).lean();
  await FinancialLedgerEntry.collection.updateMany({ sourceTransactionId: String(note._id) }, { $set: { ownerKey: "landlord" } });
  await CompanySettings.updateOne({ company: company._id }, { $set: { "accountingDefaults.leaseAgreementFeeIncomeAccount": leaseAcct._id } }, { upsert: true });

  // the in-memory replica set the tests run on (never a real database)
  const url = new URL(mongoose.connection.getClient().s.url);
  url.pathname = "/milik-test";
  const env = { ...process.env, MONGO_URL: url.toString() };
  // async, so the in-memory database keeps running while the script talks to it
  const run = async (extra = []) => {
    try {
      const { stdout } = await execFileAsync("node", ["scripts/repairLeaseFeeIncome.js", `--company=${company._id}`, ...extra], { env, encoding: "utf8" });
      return stdout;
    } catch (err) {
      throw new Error(`script failed: ${err.stdout || ""}
${err.stderr || ""}`);
    }
  };

  const preview = await run();
  expect(preview).toMatch(/PREVIEW/);
  expect(preview).toMatch(/tagged as landlord money/);
  expect((await FinancialLedgerEntry.find({ sourceTransactionId: String(note._id) }).lean()).some((e) => String(e.accountId) === String(fallback._id))).toBe(true);

  const applied = await run(["--apply"]);
  expect(applied).toMatch(/moved to 44000: 1/);
  const legs = await FinancialLedgerEntry.find({ sourceTransactionId: String(note._id) }).lean();
  // net effect: the fallback account nets to zero, the lease fee account holds the income
  const net = (acct) => legs.filter((e) => String(e.accountId) === String(acct)).reduce((s, e) => s + Number(e.credit || 0) - Number(e.debit || 0), 0);
  expect(net(fallback._id)).toBe(0);
  expect(net(leaseAcct._id)).toBe(1000);
  expect(legs.every((e) => e.ownerKey === "lease_fee")).toBe(true);
  expect(legs.filter((e) => e.metadata?.postingKind === "lease_fee_reclass")).toHaveLength(2);
  const after = await TenantInvoiceNote.findById(note._id).lean();
  expect(after.metadata.includeInLandlordStatement).toBe(false);
  expect(String(after.chartAccount)).toBe(String(leaseAcct._id));
  expect(after.amount).toBe(1000);
  expect(after.ledgerEntries.length).toBe(legs.length); // reclass linked, so reversing the note reverses it too

  expect(await run()).toMatch(/To fix — landlord tag: 0, owner keys: 0, moved to 44000: 0/); // nothing left
}, 120000);
