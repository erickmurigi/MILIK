// Property Sales' own account codes (Dec 2026): buyer deposits, other charges and buyer advances no longer
// share a code with PMS (2150), Car Wash (2160) or Clients (2165) — and nothing already posted is stranded.
import { describe, it, expect } from "vitest";
import mongoose from "mongoose";
import { createTestCompany, createTestUser } from "../../../test/factories.js";
import ChartOfAccount from "../../../models/ChartOfAccount.js";
import FinancialLedgerEntry from "../../../models/FinancialLedgerEntry.js";
import { resolvePSAccount, clearPSAccountCache, postPropertySalePaymentLedger, transferDepositToRevenue } from "./propertySaleAccountingService.js";

const insertPair = async ({ business, credit, debitAccount, amount, sourceTransactionType, sourceTransactionId }) => {
  const row = { business, sourceTransactionType, sourceTransactionId, category: "ADJUSTMENT", status: "approved", transactionDate: new Date(), createdAt: new Date(), amount, journalGroupId: new mongoose.Types.ObjectId() };
  await FinancialLedgerEntry.collection.insertMany([
    { ...row, accountId: debitAccount, debit: amount, credit: 0, direction: "debit" },
    { ...row, accountId: credit, debit: 0, credit: amount, direction: "credit" },
  ]);
};

describe("property sales account codes", () => {
  it("a new deposit is held on 2151 Buyer Deposit Held, never on PMS's 2150", async () => {
    const company = await createTestCompany();
    clearPSAccountCache(String(company._id));
    const user = await createTestUser({ company });
    const payment = { _id: new mongoose.Types.ObjectId(), amount: 50000, paymentType: "deposit", deal: new mongoose.Types.ObjectId(), paymentDate: new Date() };
    await postPropertySalePaymentLedger({ businessId: company._id, payment, userId: user._id });
    const credit = await FinancialLedgerEntry.findOne({ sourceTransactionId: String(payment._id), direction: "credit" }).lean();
    const account = await ChartOfAccount.findById(credit.accountId).lean();
    expect(account).toMatchObject({ code: "2151", name: "Buyer Deposit Held" });
  }, 60000);

  it("Property Sales' own account under the old code is recoded in place, keeping its history", async () => {
    const company = await createTestCompany();
    clearPSAccountCache(String(company._id));
    const own = await ChartOfAccount.create({ business: company._id, code: "2165", name: "Buyer Advance / Unapplied Receipts", type: "liability", group: "liabilities", isPosting: true });
    const bank = await ChartOfAccount.create({ business: company._id, code: "1199", name: "Bank", type: "asset", group: "assets", isPosting: true });
    await insertPair({ business: company._id, credit: own._id, debitAccount: bank._id, amount: 700, sourceTransactionType: "property_sale_payment", sourceTransactionId: "p1" });
    const resolved = await resolvePSAccount(company._id, "2166");
    expect(String(resolved._id)).toBe(String(own._id));
    expect((await ChartOfAccount.findById(own._id).lean()).code).toBe("2166");
  }, 60000);

  it("an account shared with another module stays put, and a deposit still on it moves to revenue from where it sits", async () => {
    const company = await createTestCompany();
    clearPSAccountCache(String(company._id));
    const user = await createTestUser({ company });
    const shared = await ChartOfAccount.create({ business: company._id, code: "2150", name: "Landlord Funds Held", type: "liability", group: "liabilities", isPosting: true });
    const bank = await ChartOfAccount.create({ business: company._id, code: "1199", name: "Bank", type: "asset", group: "assets", isPosting: true });
    await insertPair({ business: company._id, credit: shared._id, debitAccount: bank._id, amount: 300, sourceTransactionType: "landlord_receipt", sourceTransactionId: "l1" });
    const paymentId = new mongoose.Types.ObjectId();
    await insertPair({ business: company._id, credit: shared._id, debitAccount: bank._id, amount: 40000, sourceTransactionType: "property_sale_payment", sourceTransactionId: String(paymentId) });

    const own = await resolvePSAccount(company._id, "2151");
    expect(String(own._id)).not.toBe(String(shared._id)); // the PMS account is never recoded
    expect((await ChartOfAccount.findById(shared._id).lean()).code).toBe("2150");

    await transferDepositToRevenue({ businessId: company._id, payment: { _id: paymentId, amount: 40000 }, userId: user._id });
    const transfer = await FinancialLedgerEntry.findOne({ sourceTransactionType: "property_sale_deposit_transfer", sourceTransactionId: String(paymentId), direction: "debit" }).lean();
    expect(String(transfer.accountId)).toBe(String(shared._id)); // released from where it actually sits
  }, 60000);
});
