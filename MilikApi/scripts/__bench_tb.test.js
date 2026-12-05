// TEMPORARY benchmark: Trial Balance ledger pass before (owner worked out per entry) vs after (stored ownerKey).
import mongoose from "mongoose";
import FinancialLedgerEntry from "../models/FinancialLedgerEntry.js";
import { debitExpr, creditExpr } from "../services/ledgerExpressions.js";
import { getProfitRules } from "../services/moneyOwnership.js";
import { ledgerOwnerKey } from "../services/ledgerOwnerKey.js";

const N = Number(process.env.BENCH_LEDGER || 150000);
const oid = () => new mongoose.Types.ObjectId();
const biz = oid();
const accounts = Array.from({ length: 300 }, oid);
const day = (i) => new Date(Date.UTC(2022, 0, 1) + (i % 1400) * 86400000);

const time = async (label, fn, runs = 4) => {
  const ms = [];
  let out;
  for (let r = 0; r < runs; r++) { const t = Date.now(); out = await fn(); ms.push(Date.now() - t); }
  console.log(`${label.padEnd(44)} ${ms.join(" / ")} ms  (groups: ${out.length})`);
  return out;
};

describe("tb bench", () => {
  it("times", async () => {
    await FinancialLedgerEntry.init();
    for (let i = 0; i < N; i += 5000) {
      const docs = [];
      for (let j = i; j < Math.min(N, i + 5000); j++) {
        const amt = 100 + (j % 977), debit = j % 2 === 0;
        const d = {
          business: biz, accountId: accounts[(j * 7) % 300], transactionDate: day(j), createdAt: day(j), status: j % 50 === 0 ? "reversed" : "approved",
          direction: debit ? "debit" : "credit", amount: amt, debit: debit ? amt : 0, credit: debit ? 0 : amt,
          sourceTransactionType: ["invoice", "receipt", "payment_voucher", "journal"][j % 4], sourceTransactionId: String(j), category: j % 3 ? "RENT_INVOICE" : "ADJUSTMENT",
          metadata: { invoiceCategory: "RENT_CHARGE", chargeOwner: j % 5 ? "landlord" : "company", voucherCategory: "landlord_other", note: "x".repeat(120) },
          notes: "Posting narration ".repeat(4), journalGroupId: oid(),
        };
        d.ownerKey = ledgerOwnerKey(d);
        docs.push(d);
      }
      await FinancialLedgerEntry.collection.insertMany(docs, { ordered: false });
    }
    await FinancialLedgerEntry.syncIndexes();
    const company = { companyMode: "property_manager", modules: {} };
    const match = { business: biz, status: { $in: ["approved", "reversed"] }, transactionDate: { $lte: day(1399) } };
    const split = day(1100);
    const before = { $lt: ["$transactionDate", split] };
    const pipeline = (owner) => [
      { $match: match },
      { $project: { _id: 0, accountId: 1, transactionDate: 1, debit: 1, credit: 1, direction: 1, amount: 1, owner } },
      { $group: {
        _id: { account: "$accountId", owner: "$owner" }, debit: { $sum: debitExpr }, credit: { $sum: creditExpr },
        priorDebit: { $sum: { $cond: [before, debitExpr, 0] } }, priorCredit: { $sum: { $cond: [before, creditExpr, 0] } },
        yearDebit: { $sum: { $cond: [before, 0, debitExpr] } }, yearCredit: { $sum: { $cond: [before, 0, creditExpr] } },
      } },
    ];

    const fast = await getProfitRules(biz, company);
    const fastRows = await time("after: stored owner key", () => FinancialLedgerEntry.aggregate(pipeline(fast.owner)).allowDiskUse(true));
    const ex = await FinancialLedgerEntry.aggregate(pipeline(fast.owner)).explain("executionStats");
    const c = ex.stages?.[0]?.$cursor || ex;
    console.log("after: entries opened:", c?.executionStats?.totalDocsExamined, "index keys read:", c?.executionStats?.totalKeysExamined);

    await FinancialLedgerEntry.collection.updateOne({ business: biz }, { $unset: { ownerKey: "" } }); // one entry without a key
    const slow = await getProfitRules(biz, company);
    const slowRows = await time("before: owner worked out per entry", () => FinancialLedgerEntry.aggregate(pipeline(slow.owner)).allowDiskUse(true));

    const norm = (rows) => rows.map((r) => `${r._id.account}|${r._id.owner}|${r.debit}|${r.credit}|${r.priorDebit}|${r.yearCredit}`).sort().join("\n");
    console.log("same totals before and after:", norm(fastRows) === norm(slowRows));
  }, 900000);
});
