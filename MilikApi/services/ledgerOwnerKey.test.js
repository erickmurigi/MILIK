import mongoose from "mongoose";
import FinancialLedgerEntry from "../models/FinancialLedgerEntry.js";
import { ledgerOwnerKey, ownerKeyExpression, refreshLedgerOwnerKeys } from "./ledgerOwnerKey.js";
import { getProfitRules } from "./moneyOwnership.js";

const oid = () => new mongoose.Types.ObjectId();

// Every combination of the details the owner rules look at, including missing / null / "" / false values
// and reversals that carry the original's details in metadata.originalMetadata.
const combos = () => {
  const sources = ["invoice", "invoice_note", "payment_voucher", "petty_cash_disbursement", "expense_requisition", "journal", "receipt"];
  const categories = [undefined, null, "RENT_INVOICE", "UTILITY_INVOICE", "OTHER"];
  const metas = [
    {}, { invoiceCategory: "LATE_PENALTY_CHARGE" }, { billItemKey: "lease_fee" }, { billItemKey: "late_payment" }, { billItemKey: "other_charge" },
    { chargeOwner: "landlord" }, { chargeOwner: "company" }, { includeInLandlordStatement: false }, { includeInLandlordStatement: true },
    { voucherCategory: "" }, { voucherCategory: null }, { voucherCategory: "landlord_other" }, { voucherCategory: "company_operational" },
    { chargedToLandlord: true }, { chargedToLandlord: "true" }, { statementBucket: "addition" }, { statementBucket: "deduction" },
    { reversedEntryCategory: "RENT_INVOICE" }, { reversedEntryCategory: null },
    { originalMetadata: { billItemKey: "lease_fee" }, billItemKey: "late_payment" },
    { originalMetadata: { voucherCategory: null }, voucherCategory: "landlord_maintenance" },
    { originalMetadata: { chargeOwner: "landlord" } },
    { billItemKey: "charge:parking", chargeOwner: "landlord", includeInLandlordStatement: false },
    { billItemKey: "charge:parking", chargeOwner: "manager", includeInLandlordStatement: false },
    { billItemKey: "charge:", chargeOwner: "landlord" }, { billItemKey: "charg" },
    { originalMetadata: { billItemKey: "charge:insurance", chargeOwner: "landlord" }, includeInLandlordStatement: false },
  ];
  const out = [];
  for (const sourceTransactionType of sources) for (const category of categories) for (const metadata of metas) for (const property of [null, oid()]) {
    const doc = { sourceTransactionType, metadata, property };
    if (category !== undefined) doc.category = category;
    out.push(doc);
  }
  return out;
};

describe("ledger owner key", () => {
  it("the JavaScript rules and the MongoDB rules give the same key for every combination", async () => {
    const docs = combos().map((d) => ({ _id: oid(), business: oid(), ...d }));
    await FinancialLedgerEntry.collection.insertMany(docs);
    const fromDb = await FinancialLedgerEntry.aggregate([{ $project: { key: ownerKeyExpression } }]);
    const byId = new Map(docs.map((d) => [String(d._id), d]));
    const mismatches = fromDb.filter((row) => ledgerOwnerKey(byId.get(String(row._id))) !== row.key);
    expect(docs.length).toBeGreaterThan(1000);
    expect(mismatches.map((m) => ({ db: m.key, js: ledgerOwnerKey(byId.get(String(m._id))), doc: byId.get(String(m._id)) }))).toEqual([]);
  });

  it("new postings get their key on save and on insertMany", async () => {
    const base = { business: oid(), accountId: oid(), transactionDate: new Date(), amount: 100, direction: "debit", debit: 100, credit: 0, sourceTransactionId: "x", status: "approved", statementPeriodStart: new Date(), statementPeriodEnd: new Date() };
    const saved = await new FinancialLedgerEntry({ ...base, sourceTransactionType: "invoice", category: "RENT_INVOICE" }).save().catch((e) => e);
    if (saved instanceof Error) throw saved;
    expect(saved.ownerKey).toBe("landlord");
    const [many] = await FinancialLedgerEntry.insertMany([{ ...base, sourceTransactionType: "payment_voucher", category: "EXPENSE_DEDUCTION", metadata: { voucherCategory: "company_operational" } }]);
    const stored = await FinancialLedgerEntry.findById(many._id).lean();
    expect(stored.ownerKey).toBe("company");
  });

  it("refreshLedgerOwnerKeys follows a cost that was charged to a landlord after posting", async () => {
    const business = oid();
    await FinancialLedgerEntry.collection.insertOne({ business, sourceTransactionType: "payment_voucher", sourceTransactionId: "v1", metadata: { voucherCategory: "company_operational" }, ownerKey: "company" });
    await FinancialLedgerEntry.collection.updateMany({ business }, { $set: { "metadata.voucherCategory": "manager_property" } });
    expect(await refreshLedgerOwnerKeys(FinancialLedgerEntry, { business, sourceTransactionType: "payment_voucher", sourceTransactionId: "v1" })).toBe(1);
    expect((await FinancialLedgerEntry.findOne({ business }).lean()).ownerKey).toBe("landlord");
  });

  it("reports group by the stored key only once every entry of the company has one, with the same result", async () => {
    const business = oid();
    const company = { companyMode: "property_manager", modules: {} };
    const docs = combos().map((d, i) => ({
      _id: oid(), business, accountId: oid(), status: "approved", transactionDate: new Date(), amount: 10 + i, direction: i % 2 ? "credit" : "debit",
      ...d, ownerKey: ledgerOwnerKey(d),
    }));
    await FinancialLedgerEntry.collection.insertMany(docs);
    const group = async () => {
      const rules = await getProfitRules(business, company);
      const rows = await FinancialLedgerEntry.aggregate([{ $match: { business } }, { $project: { owner: rules.owner } }]);
      return { rules, owners: new Map(rows.map((r) => [String(r._id), r.owner])) };
    };
    const fast = await group();
    expect(JSON.stringify(fast.rules.owner)).toContain("$ownerKey");

    await FinancialLedgerEntry.collection.updateOne({ _id: docs[0]._id }, { $unset: { ownerKey: "" } });
    const slow = await group();
    expect(JSON.stringify(slow.rules.owner)).not.toContain("$ownerKey");
    expect([...slow.owners]).toEqual([...fast.owners]);
  });
});
