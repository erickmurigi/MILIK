// TEMPORARY benchmark (not part of the suite): seeds a large company in the in-memory DB and prints
// how every Financial Accounting list/report query runs (index used, docs read vs returned, time).
import mongoose from "mongoose";
import FinancialLedgerEntry from "../models/FinancialLedgerEntry.js";
import JournalEntry from "../models/JournalEntry.js";
import PaymentVoucher from "../models/PaymentVoucher.js";
import ExpenseRequisition from "../models/ExpenseRequisition.js";
import ServiceProvider from "../models/ServiceProvider.js";
import ChartOfAccount from "../models/ChartOfAccount.js";

const N_LEDGER = Number(process.env.BENCH_LEDGER || 150000);
const N_JOURNAL = 20000, N_VOUCHER = 20000, N_REQ = 10000, N_SP = 3000, N_ACC = 300;
const oid = () => new mongoose.Types.ObjectId();
const biz = oid();
const other = oid(); // a second company, so business filters matter
const accounts = Array.from({ length: N_ACC }, oid);
const props = Array.from({ length: 40 }, oid);
const day = (i) => new Date(Date.UTC(2022, 0, 1) + (i % 1400) * 86400000);
const pick = (arr, i) => arr[i % arr.length];

const insertMany = async (Model, n, make) => {
  const B = 5000;
  for (let i = 0; i < n; i += B) {
    const docs = [];
    for (let j = i; j < Math.min(n, i + B); j++) docs.push(make(j));
    await Model.collection.insertMany(docs, { ordered: false });
  }
};

const summarize = (plan) => {
  const stages = [];
  const walk = (s) => { if (!s) return; stages.push(s.stage + (s.indexName ? `(${s.indexName})` : "")); walk(s.inputStage); (s.inputStages || []).forEach(walk); };
  walk(plan);
  return stages.join(" < ");
};

const rows = [];
const explainFind = async (label, Model, filter, sort, limit = 50, skip = 0) => {
  const t = Date.now();
  const ex = await Model.find(filter).sort(sort).skip(skip).limit(limit).explain("executionStats");
  const e = Array.isArray(ex) ? ex[0] : ex;
  const st = e.executionStats;
  rows.push({ label, ms: Date.now() - t, keys: st.totalKeysExamined, docs: st.totalDocsExamined, ret: st.nReturned, plan: summarize(e.queryPlanner.winningPlan).slice(0, 150) });
};
const explainCount = async (label, Model, filter) => {
  const t = Date.now();
  const r = await Model.collection.countDocuments(Model.find(filter).cast(Model, filter));
  rows.push({ label: label + " [count]", ms: Date.now() - t, keys: "", docs: "", ret: r, plan: "" });
};
const explainAgg = async (label, Model, pipeline) => {
  const t = Date.now();
  const ex = await Model.aggregate(pipeline).explain("executionStats");
  const ms = Date.now() - t;
  const stage0 = ex.stages ? ex.stages[0].$cursor : ex;
  const st = stage0?.executionStats || {};
  const plan = stage0?.queryPlanner?.winningPlan;
  rows.push({ label, ms, keys: st.totalKeysExamined, docs: st.totalDocsExamined, ret: st.nReturned, plan: summarize(plan?.queryPlan || plan).slice(0, 150) });
};

describe("financial bench", () => {
  it("explains", async () => {
    await Promise.all([FinancialLedgerEntry, JournalEntry, PaymentVoucher, ExpenseRequisition, ServiceProvider, ChartOfAccount].map((M) => M.init()));
    const t0 = Date.now();
    await insertMany(FinancialLedgerEntry, N_LEDGER, (i) => {
      const amt = 100 + (i % 977);
      const debit = i % 2 === 0;
      return {
        business: i % 10 === 0 ? other : biz, accountId: pick(accounts, i * 7), property: pick(props, i), transactionDate: day(i), createdAt: day(i),
        status: i % 50 === 0 ? "reversed" : "approved", direction: debit ? "debit" : "credit", amount: amt, debit: debit ? amt : 0, credit: debit ? 0 : amt,
        sourceTransactionType: pick(["invoice", "receipt", "payment_voucher", "journal"], i), sourceTransactionId: oid(), reversalOf: null, category: "X", journalGroupId: oid(),
      };
    });
    await insertMany(JournalEntry, N_JOURNAL, (i) => ({ business: i % 10 === 0 ? other : biz, journalNo: `JE${i}`, date: day(i), createdAt: day(i), status: pick(["draft", "posted", "posted", "posted", "reversed"], i), journalType: pick(["general", "owner_credit", "owner_debit", "accrual"], i), sourceModule: pick(["accounts", "propertyManagement", "hr", "carwash"], i), narration: `Narration ${i}`, reference: `R${i}`, property: pick(props, i) }));
    await insertMany(PaymentVoucher, N_VOUCHER, (i) => ({ business: i % 10 === 0 ? other : biz, voucherNo: `PV${i}`, createdAt: day(i), dueDate: day(i), status: pick(["draft", "approved", "paid", "paid", "reversed"], i), category: pick(["landlord_payment", "company_operational", "property_expense", "deposit_refund"], i), property: pick(props, i), amount: 1000, payeeName: `Payee ${i}`, narration: `N ${i}` }));
    await insertMany(ExpenseRequisition, N_REQ, (i) => ({ business: i % 10 === 0 ? other : biz, requisitionNo: `ER${i}`, referenceNo: `REF${i}`, createdAt: day(i), status: pick(["draft", "submitted", "approved", "rejected", "cancelled"], i), property: pick(props, i), title: `T ${i}`, amount: 500 }));
    await insertMany(ServiceProvider, N_SP, (i) => ({ business: i % 10 === 0 ? other : biz, providerCode: `SP${i}`, name: `Vendor ${i}`, createdAt: day(i), category: pick(["plumbing", "electrical", "cleaning"], i), isActive: i % 7 !== 0 }));
    console.log(`seeded in ${Date.now() - t0}ms`);

    const B = biz;
    const live = { $ne: "reversed" };
    // Journals
    await explainFind("JE default", JournalEntry, { business: B, status: live }, { date: -1, createdAt: -1 });
    await explainCount("JE default", JournalEntry, { business: B, status: live });
    await explainFind("JE default excl hr,carwash", JournalEntry, { business: B, status: live, sourceModule: { $nin: ["hr", "carwash"] } }, { date: -1, createdAt: -1 });
    await explainFind("JE status=posted", JournalEntry, { business: B, status: "posted" }, { date: -1, createdAt: -1 });
    await explainFind("JE type filter", JournalEntry, { business: B, status: live, journalType: "accrual" }, { date: -1, createdAt: -1 });
    await explainFind("JE page 100 (skip 4950)", JournalEntry, { business: B, status: live }, { date: -1, createdAt: -1 }, 50, 4950);
    // Vouchers
    await explainFind("PV default", PaymentVoucher, { business: B, status: live }, { createdAt: -1 });
    await explainFind("PV status=paid", PaymentVoucher, { business: B, status: "paid" }, { createdAt: -1 });
    await explainFind("PV category", PaymentVoucher, { business: B, status: live, category: "deposit_refund" }, { createdAt: -1 });
    await explainFind("PV property", PaymentVoucher, { business: B, status: live, property: props[3] }, { createdAt: -1 });
    await explainFind("PV dueDate range", PaymentVoucher, { business: B, status: live, dueDate: { $gte: day(1300), $lte: day(1330) } }, { createdAt: -1 });
    // Requisitions
    await explainFind("ER default", ExpenseRequisition, { business: B, status: { $ne: "cancelled" } }, { createdAt: -1 });
    await explainFind("ER status=approved", ExpenseRequisition, { business: B, status: "approved" }, { createdAt: -1 });
    // Service providers
    await explainFind("SP default", ServiceProvider, { business: B }, { createdAt: -1 });
    await explainFind("SP active", ServiceProvider, { business: B, isActive: true }, { createdAt: -1 });
    // Ledger
    const acct = accounts[5];
    const activity = { business: B, accountId: acct, status: { $nin: ["void", "draft", "reversed"] }, reversalOf: null, category: { $ne: "REVERSAL" } };
    await explainFind("GL activity page", FinancialLedgerEntry, { ...activity, transactionDate: { $lte: day(1399) } }, { transactionDate: -1, createdAt: -1 });
    await explainAgg("GL activity sums", FinancialLedgerEntry, [{ $match: { ...activity, transactionDate: { $lte: day(1399) } } }, { $group: { _id: null, d: { $sum: "$debit" }, c: { $sum: "$credit" } } }]);
    await explainAgg("TB full (asOf)", FinancialLedgerEntry, [{ $match: { business: B, status: { $in: ["approved", "reversed"] }, transactionDate: { $lte: day(1399) } } }, { $group: { _id: "$accountId", d: { $sum: "$debit" }, c: { $sum: "$credit" } } }]);
    await explainAgg("IS one month", FinancialLedgerEntry, [{ $match: { business: B, status: { $in: ["approved", "reversed"] }, transactionDate: { $gte: day(1360), $lte: day(1390) } } }, { $group: { _id: "$accountId", d: { $sum: "$debit" }, c: { $sum: "$credit" } } }]);
    await explainAgg("IS by property, one month", FinancialLedgerEntry, [{ $match: { business: B, property: props[2], status: { $in: ["approved", "reversed"] }, transactionDate: { $gte: day(1360), $lte: day(1390) } } }, { $group: { _id: "$accountId", d: { $sum: "$debit" }, c: { $sum: "$credit" } } }]);

    console.table(rows);
  }, 600000);
});
