// Brings Inventory / POS books written before the Dec 2026 fixes in line with how the module books now:
//   1. Supplier payments that never reached the books (their ledger type wasn't accepted, so the posting
//      failed and was only logged) — posted now on the payment's own date: Dr supplier payable / Cr cashbook.
//   2. Opening stock credited to 5010 Stock Adjustments (an expense — it showed as profit) — moved to
//      3050 Opening Balance Equity: Dr 5010 / Cr 3050 on the entry's date.
//   3. POS takings left in 1310 POS Receipts Control — moved to where each payment method's money
//      really is (Cash on Hand / M-Pesa / Bank / POS Trade Debtors, or the method's own account):
//      Dr that account / Cr 1310 on the sale's date. Posted under the sale itself, so voiding the sale
//      later reverses this too. Methods with no account to go to stay in 1310 and are listed.
//   4. Till cash differences on closed sessions that were never booked — Dr/Cr 5020 Cash Short / Over
//      against the cash account, on the close date.
// Posted entries are never edited — every fix is a new, balanced, linked journal. Nothing is posted into
// a closed or locked accounting period; those are listed so the period can be reopened and the run repeated.
// Safe to run again: anything already fixed is skipped.
//
// Usage (preview writes nothing):
//   node scripts/repairInventoryBooks.js                    all companies with inventory records
//   node scripts/repairInventoryBooks.js --companyCode=ABC
//   node scripts/repairInventoryBooks.js --companyCode=ABC --apply
import mongoose from "mongoose";
import dotenv from "dotenv";
import FinancialLedgerEntry from "../models/FinancialLedgerEntry.js";
import ChartOfAccount from "../models/ChartOfAccount.js";
import Company from "../models/Company.js";
import InvSupplierPayment from "../modules/inventory/models/InvSupplierPayment.js";
import InvStockEntry from "../modules/inventory/models/InvStockEntry.js";
import InvPaymentMethod from "../modules/inventory/models/InvPaymentMethod.js";
import POSSale from "../modules/inventory/models/POSSale.js";
import POSSession from "../modules/inventory/models/POSSession.js";
import { postEntries } from "../services/ledgerPostingService.js";
import { aggregateChartOfAccountBalances } from "../services/chartAccountAggregationService.js";
import {
  resolveInvAccount, resolvePaymentAccounts, postSupplierPaymentLedger, postSessionVarianceLedger,
} from "../modules/inventory/services/inventoryAccountingService.js";

dotenv.config();

const APPLY = process.argv.includes("--apply");
const getArg = (name) => {
  const match = process.argv.find((a) => a.startsWith(`--${name}=`));
  return match ? match.slice(name.length + 3).trim() : "";
};
const kes = (n) => `KES ${Number(n || 0).toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const day = (d) => (d ? new Date(d).toISOString().slice(0, 10) : "-");
const r2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const DEFAULT_METHOD_CASHBOOK = { cash: "1100", mpesa: "1130", card: "1110" };

const periodOf = (date) => {
  const d = new Date(date);
  return {
    statementPeriodStart: new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0),
    statementPeriodEnd: new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 0, 0, 0, 0),
  };
};

// Read-only twin of resolvePaymentAccounts for the preview: where would each method's money go?
const previewMethodTargets = async (business, codes) => {
  const methods = await InvPaymentMethod.find({ business, code: { $in: codes } }).select("code ledgerAccount").populate("ledgerAccount", "code name").lean();
  const byCode = new Map(methods.map((m) => [m.code, m.ledgerAccount]));
  const cashbooks = await ChartOfAccount.find({ business, code: { $in: Object.values(DEFAULT_METHOD_CASHBOOK) } }).select("code name").lean();
  const cb = new Map(cashbooks.map((a) => [a.code, a]));
  const out = {};
  for (const code of codes) {
    const own = byCode.get(code);
    if (own?.name) out[code] = `${own.code} ${own.name}`;
    else if (code === "credit") out[code] = "1280 POS Trade Debtors";
    else if (DEFAULT_METHOD_CASHBOOK[code] && cb.get(DEFAULT_METHOD_CASHBOOK[code])) {
      const a = cb.get(DEFAULT_METHOD_CASHBOOK[code]);
      out[code] = `${a.code} ${a.name}`;
    } else out[code] = null; // stays in 1310
  }
  return out;
};

async function repairCompany(company) {
  const business = company._id;
  const blocked = [];
  const touched = new Set();
  const report = { supplierPayments: [], opening: [], takings: [], sessions: [] };
  const userId = company.createdBy || null;

  // ── 1. Supplier payments with no journal ──────────────────────────────────────
  const payments = await InvSupplierPayment.find({ business, status: "confirmed" }).lean();
  if (payments.length) {
    const posted = new Set((await FinancialLedgerEntry.distinct("sourceTransactionId", {
      business, sourceTransactionType: "inv_supplier_payment", sourceTransactionId: { $in: payments.map((p) => String(p._id)) },
    })).map(String));
    for (const p of payments.filter((x) => !posted.has(String(x._id)))) {
      report.supplierPayments.push(p);
      if (!APPLY) continue;
      try {
        const ids = await postSupplierPaymentLedger({ businessId: business, payment: p, userId: p.createdBy || userId });
        ids.forEach((id) => touched.add(id));
      } catch (err) { blocked.push(`Supplier payment ${p.paymentNumber} (${day(p.paymentDate)}): ${err.message}`); }
    }
  }

  // ── 2. Opening stock booked to 5010 ───────────────────────────────────────────
  const acc5010 = await ChartOfAccount.findOne({ business, code: "5010" }).select("_id").lean();
  if (acc5010) {
    const openings = await InvStockEntry.find({ business, type: "opening", totalCost: { $gt: 0 } }).select("_id createdAt totalCost reference").lean();
    if (openings.length) {
      const ids = openings.map((e) => String(e._id));
      const credits5010 = await FinancialLedgerEntry.find({
        business, sourceTransactionType: "pos_stock_adjustment", sourceTransactionId: { $in: ids },
        accountId: acc5010._id, direction: "credit", status: "approved", category: { $ne: "REVERSAL" },
      }).select("sourceTransactionId amount").lean();
      const done = new Set((await FinancialLedgerEntry.distinct("sourceTransactionId", {
        business, sourceTransactionType: "pos_stock_adjustment", sourceTransactionId: { $in: ids }, "metadata.kind": "opening_equity_reclass",
      })).map(String));
      const byEntry = new Map(openings.map((e) => [String(e._id), e]));
      for (const leg of credits5010.filter((l) => !done.has(String(l.sourceTransactionId)))) {
        const entry = byEntry.get(String(leg.sourceTransactionId));
        report.opening.push({ entry, amount: leg.amount });
        if (!APPLY) continue;
        try {
          const equity = await resolveInvAccount(business, "3050");
          const base = {
            business, sourceTransactionType: "pos_stock_adjustment", sourceTransactionId: String(entry._id),
            transactionDate: entry.createdAt, ...periodOf(entry.createdAt), journalGroupId: new mongoose.Types.ObjectId(),
            category: "POS_STOCK_ADJUSTMENT", createdBy: userId, allowUnscoped: true, metadata: { kind: "opening_equity_reclass" },
          };
          const note = `Opening stock ${entry.reference || ""} — moved from Stock Adjustments to Opening Balance Equity`.trim();
          await postEntries([
            { ...base, accountId: acc5010._id, direction: "debit", amount: leg.amount, notes: note },
            { ...base, accountId: equity._id, direction: "credit", amount: leg.amount, notes: note },
          ]);
          touched.add(String(acc5010._id)); touched.add(String(equity._id));
        } catch (err) { blocked.push(`Opening stock ${day(entry.createdAt)} ${kes(leg.amount)}: ${err.message}`); }
      }
    }
  }

  // ── 3. POS takings left in 1310 ───────────────────────────────────────────────
  const acc1310 = await ChartOfAccount.findOne({ business, code: "1310" }).select("_id").lean();
  if (acc1310) {
    const debits = await FinancialLedgerEntry.find({
      business, sourceTransactionType: "pos_sale", accountId: acc1310._id, direction: "debit", status: "approved", category: { $ne: "REVERSAL" },
    }).select("sourceTransactionId amount").lean();
    if (debits.length) {
      const saleIds = [...new Set(debits.map((d) => String(d.sourceTransactionId)))];
      const done = new Set((await FinancialLedgerEntry.distinct("sourceTransactionId", {
        business, sourceTransactionType: "pos_sale", sourceTransactionId: { $in: saleIds }, "metadata.kind": "pos_takings_reclass",
      })).map(String));
      const sales = await POSSale.find({ _id: { $in: saleIds.filter((id) => !done.has(id)) }, business, status: "completed" })
        .select("receiptNumber createdAt grandTotal payments").lean();
      const codes = [...new Set(sales.flatMap((s) => (s.payments || []).map((p) => String(p.method).toLowerCase())))];
      const targets = APPLY ? await resolvePaymentAccounts(business, codes) : await previewMethodTargets(business, codes);
      const acc1310Id = String(acc1310._id);
      for (const sale of sales) {
        // Split the 1310 amount by method; payments older than the change fix may include change, so
        // scale to the amount actually debited to 1310.
        const debited = r2(debits.filter((d) => String(d.sourceTransactionId) === String(sale._id)).reduce((s, d) => s + d.amount, 0));
        const byMethod = new Map();
        for (const p of sale.payments || []) {
          const code = String(p.method).toLowerCase();
          byMethod.set(code, r2((byMethod.get(code) || 0) + Number(p.amount || 0)));
        }
        const paid = r2([...byMethod.values()].reduce((s, v) => s + v, 0));
        const scale = paid > 0 ? debited / paid : 0;
        let left = debited;
        const parts = [...byMethod.entries()].map(([code, amt], i, arr) => {
          const amount = i === arr.length - 1 ? r2(left) : r2(amt * scale);
          left = r2(left - amount);
          return { code, amount, target: targets[code] };
        }).filter((p) => p.amount > 0);
        const movable = parts.filter((p) => p.target && String(p.target) !== acc1310Id);
        report.takings.push({ sale, parts });
        if (!APPLY || !movable.length) continue;
        try {
          const base = {
            business, sourceTransactionType: "pos_sale", sourceTransactionId: String(sale._id),
            transactionDate: sale.createdAt, ...periodOf(sale.createdAt), journalGroupId: new mongoose.Types.ObjectId(),
            category: "POS_SALE", createdBy: userId, allowUnscoped: true, metadata: { kind: "pos_takings_reclass" },
          };
          const legs = [];
          for (const p of movable) {
            const note = `POS sale ${sale.receiptNumber} — ${p.code} takings moved out of POS Receipts Control`;
            legs.push({ ...base, accountId: p.target, direction: "debit", amount: p.amount, notes: note });
            legs.push({ ...base, accountId: acc1310._id, direction: "credit", amount: p.amount, notes: note });
            touched.add(String(p.target));
          }
          await postEntries(legs);
          touched.add(acc1310Id);
        } catch (err) { blocked.push(`POS sale ${sale.receiptNumber} (${day(sale.createdAt)}): ${err.message}`); }
      }
    }
  }

  // ── 4. Unbooked till cash differences ─────────────────────────────────────────
  const sessions = await POSSession.find({ business, status: "closed", cashVariance: { $ne: 0 } }).lean();
  if (sessions.length) {
    const booked = new Set((await FinancialLedgerEntry.distinct("sourceTransactionId", {
      business, sourceTransactionType: "pos_session_close", sourceTransactionId: { $in: sessions.map((s) => String(s._id)) },
    })).map(String));
    for (const s of sessions.filter((x) => !booked.has(String(x._id)) && Math.abs(Number(x.cashVariance)) >= 0.01)) {
      report.sessions.push(s);
      if (!APPLY) continue;
      try {
        const ids = await postSessionVarianceLedger({ businessId: business, posSession: s, userId: s.closedBy || userId });
        ids.forEach((id) => touched.add(id));
      } catch (err) { blocked.push(`Till session ${s.sessionNumber} (${day(s.closedAt)}): ${err.message}`); }
    }
  }

  if (APPLY && touched.size) await aggregateChartOfAccountBalances(business, [...touched]);
  return { report, blocked };
}

async function main() {
  await mongoose.connect(process.env.MONGO_URL || process.env.MONGODB_URL);
  const code = getArg("companyCode");
  let companies;
  if (code) {
    const c = await Company.findOne({ companyCode: new RegExp(`^${code.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i") }).select("_id companyName companyCode createdBy").lean();
    if (!c) throw new Error(`No company with code ${code}`);
    companies = [c];
  } else {
    const ids = [...new Set([
      ...(await InvSupplierPayment.distinct("business")),
      ...(await InvStockEntry.distinct("business")),
      ...(await POSSale.distinct("business")),
    ].map(String))];
    companies = await Company.find({ _id: { $in: ids } }).select("_id companyName companyCode createdBy").lean();
  }

  console.log(APPLY ? "APPLYING fixes\n" : "PREVIEW — nothing is written. Add --apply to post the fixes.\n");
  for (const company of companies) {
    const { report, blocked } = await repairCompany(company);
    const { supplierPayments, opening, takings, sessions } = report;
    const nothing = !supplierPayments.length && !opening.length && !takings.length && !sessions.length;
    console.log(`=== ${company.companyName} (${company.companyCode || "-"}) ${nothing ? "— nothing to fix" : ""}`);
    if (supplierPayments.length) {
      console.log(`  1. Supplier payments missing from the books: ${supplierPayments.length}, ${kes(supplierPayments.reduce((s, p) => s + p.amount, 0))}`);
      supplierPayments.slice(0, 10).forEach((p) => console.log(`     ${p.paymentNumber}  ${day(p.paymentDate)}  ${kes(p.amount)}`));
    }
    if (opening.length) {
      console.log(`  2. Opening stock booked as profit (5010 → 3050): ${opening.length}, ${kes(opening.reduce((s, o) => s + o.amount, 0))}`);
    }
    if (takings.length) {
      const total = takings.reduce((s, t) => s + t.parts.reduce((a, p) => a + p.amount, 0), 0);
      const stuck = takings.flatMap((t) => t.parts.filter((p) => !p.target)).reduce((s, p) => s + p.amount, 0);
      console.log(`  3. POS takings sitting in 1310: ${takings.length} sales, ${kes(total)}${stuck ? ` (${kes(stuck)} has no account to go to and stays)` : ""}`);
      const byTarget = new Map();
      takings.forEach((t) => t.parts.forEach((p) => {
        const k = `${p.code} → ${p.target || "stays in 1310"}`;
        byTarget.set(k, r2((byTarget.get(k) || 0) + p.amount));
      }));
      byTarget.forEach((v, k) => console.log(`     ${k}: ${kes(v)}`));
    }
    if (sessions.length) {
      console.log(`  4. Till cash differences never booked: ${sessions.length}, net ${kes(sessions.reduce((s, x) => s + x.cashVariance, 0))}`);
    }
    if (blocked.length) {
      console.log(`  Not posted (closed/locked period or other error):`);
      blocked.forEach((b) => console.log(`     ${b}`));
    }
  }
  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error(err);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
