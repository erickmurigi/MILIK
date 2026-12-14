// Runs scripts/fixPropertySaleAccountCodes.js against the in-memory test database only.
import { it, expect } from "vitest";
import mongoose from "mongoose";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createTestCompany } from "../test/factories.js";
import Company from "../models/Company.js";
import ChartOfAccount from "../models/ChartOfAccount.js";
import FinancialLedgerEntry from "../models/FinancialLedgerEntry.js";
import SaleSettings from "../modules/propertySale/models/SaleSettings.js";

const execFileAsync = promisify(execFile);
const pair = async ({ business, credit, debitAccount, amount, sourceTransactionType }) => {
  const row = { business, sourceTransactionType, sourceTransactionId: String(new mongoose.Types.ObjectId()), category: "ADJUSTMENT", status: "approved", transactionDate: new Date(), createdAt: new Date(), amount, journalGroupId: new mongoose.Types.ObjectId() };
  await FinancialLedgerEntry.collection.insertMany([
    { ...row, accountId: debitAccount, debit: amount, credit: 0, direction: "debit" },
    { ...row, accountId: credit, debit: 0, credit: amount, direction: "credit" },
  ]);
};

it("separates Property Sales money from shared accounts, recodes its own, and is safe to run twice", async () => {
  const company = await createTestCompany();
  await Company.updateOne({ _id: company._id }, { $set: { companyCode: "TSPS" } });
  const business = company._id;
  const acct = (code, name, type = "liability") => ChartOfAccount.create({ business, code, name, type, group: type === "asset" ? "assets" : "liabilities", isPosting: true });
  const bank = await acct("1199", "Bank", "asset");
  const shared = await acct("2150", "Buyer Deposit Held"); // PS created it first, then PMS posted into it too
  const own = await acct("2165", "Buyer Advance / Unapplied Receipts");
  const misnamed = await acct("2160", "Car Wash Staff Commissions Payable"); // CarWash chart made it, only PS posted to it
  await pair({ business, credit: shared._id, debitAccount: bank._id, amount: 40000, sourceTransactionType: "property_sale_payment" });
  await pair({ business, credit: shared._id, debitAccount: bank._id, amount: 300, sourceTransactionType: "landlord_receipt" });
  await pair({ business, credit: own._id, debitAccount: bank._id, amount: 700, sourceTransactionType: "property_sale_payment" });
  await pair({ business, credit: misnamed._id, debitAccount: bank._id, amount: 15000, sourceTransactionType: "property_sale_payment" });
  await SaleSettings.create({ business, accountingDefaults: { 2160: bank._id } });

  const url = new URL(mongoose.connection.getClient().s.url);
  url.pathname = "/milik-test";
  const run = async (extra = []) => {
    try {
      return (await execFileAsync("node", ["scripts/fixPropertySaleAccountCodes.js", "--companyCode=TSPS", ...extra], { env: { ...process.env, MONGO_URL: url.toString() }, encoding: "utf8" })).stdout;
    } catch (err) { throw new Error(`script failed: ${err.stdout || ""}\n${err.stderr || ""}`); }
  };

  const preview = await run();
  expect(preview).toMatch(/MOVE/);
  expect(preview).toMatch(/RECODE 2165/);
  await run(["--apply"]);

  // the PMS money stays on 2150, which gets its proper name back; the deposit moved to 2151
  expect(await ChartOfAccount.findById(shared._id).lean()).toMatchObject({ code: "2150", name: "Landlord Funds Held" });
  const newDeposit = await ChartOfAccount.findOne({ business, code: "2151" }).lean();
  const psLegs = await FinancialLedgerEntry.find({ business, sourceTransactionType: "property_sale_payment", direction: "credit", amount: 40000 }).lean();
  expect(psLegs.every((e) => String(e.accountId) === String(newDeposit._id) && e.metadata?.accountMovedFrom)).toBe(true);
  const pmsLeg = await FinancialLedgerEntry.findOne({ business, sourceTransactionType: "landlord_receipt", direction: "credit" }).lean();
  expect(String(pmsLeg.accountId)).toBe(String(shared._id));
  expect((await ChartOfAccount.findById(newDeposit._id).lean()).balance).toBe(40000);
  expect((await ChartOfAccount.findById(shared._id).lean()).balance).toBe(300);
  // Property Sales' own account just took the new code
  expect(await ChartOfAccount.findById(own._id).lean()).toMatchObject({ code: "2166", name: "Buyer Advance / Unapplied Receipts" });
  // a Property-Sales-only account that carried another module's name gets the right one
  expect(await ChartOfAccount.findById(misnamed._id).lean()).toMatchObject({ code: "2163", name: "Other Customer Charges Held" });
  // the old-code override now answers to the new code too
  const settings = await SaleSettings.findOne({ business }).lean();
  expect(String(settings.accountingDefaults["2163"] || settings.accountingDefaults.get?.("2163"))).toBe(String(bank._id));

  expect(await run()).toMatch(/0 recoded, 0 moved/);
}, 180000);
