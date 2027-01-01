/**
 * Accounting for the Inventory / POS module.
 *
 *   - System accounts are resolved by upsert (idempotent, never null) and always OUTSIDE any
 *     transaction, so a cached account id can never point at a row a rolled-back transaction made.
 *   - Every event posts a balanced journal through postEntries. Callers pass their transaction
 *     `session`, so the journal commits together with the sale / delivery / stock move it records —
 *     never a sale without its books, never books without the sale.
 *   - Each posting function returns the account ids it touched; refreshInvBalances() updates those
 *     accounts' chart balances after the transaction commits.
 *
 * Accounts used:
 *   1100 / 1110 / 1130  Cash on Hand / Bank / M-Pesa — default destinations for POS takings
 *   1280  POS Trade Debtors                (asset)    credit sales
 *   1285  Staff Till Shortages Recoverable (asset)    till shortages charged to a cashier
 *   1300  Inventory / Stock on Hand        (asset)
 *   1310  POS Receipts Control             (asset)    takings by a payment method with no account set
 *   2000  Accounts Payable – Suppliers     (header; one sub-account per supplier)
 *   2190  VAT Payable – Output Tax         (liability)
 *   3050  Opening Balance Equity           (equity)   opening stock
 *   4000  POS Sales Revenue                (income)   net of VAT
 *   5000  Cost of Goods Sold               (expense)
 *   5010  Stock Adjustments & Write-offs   (expense)  also cost revaluations
 *   5020  Cash Short / Over                (expense)  till count differences
 */

import mongoose from "mongoose";
import ChartOfAccount from "../../../models/ChartOfAccount.js";
import InvSupplier from "../models/InvSupplier.js";
import InvPaymentMethod from "../models/InvPaymentMethod.js";
import FinancialLedgerEntry from "../../../models/FinancialLedgerEntry.js";
import { postEntries, postReversal } from "../../../services/ledgerPostingService.js";
import { aggregateChartOfAccountBalances } from "../../../services/chartAccountAggregationService.js";
import { round2 } from "../../../utils/math.js";
import { createError } from "../../../utils/error.js";

const INV_ACCOUNT_TEMPLATES = {
  "1280": { name: "POS Trade Debtors",               type: "asset",     group: "assets",      subGroup: "Current Assets",        isHeader: false, isPosting: true  },
  "1285": { name: "Staff Till Shortages Recoverable", type: "asset",   group: "assets",      subGroup: "Current Assets",        isHeader: false, isPosting: true  },
  "1290": { name: "VAT Input Tax — Claimable",       type: "asset",     group: "assets",      subGroup: "Current Assets",        isHeader: false, isPosting: true  },
  "1300": { name: "Inventory / Stock on Hand",       type: "asset",     group: "assets",      subGroup: "Current Assets",        isHeader: false, isPosting: true  },
  "1310": { name: "POS Receipts Control",            type: "asset",     group: "assets",      subGroup: "Current Assets",        isHeader: false, isPosting: true  },
  "2000": { name: "Accounts Payable — Suppliers",    type: "liability", group: "liabilities", subGroup: "Payables",              isHeader: true,  isPosting: false },
  "2190": { name: "VAT Payable — Output Tax",        type: "liability", group: "liabilities", subGroup: "Tax Liabilities",       isHeader: false, isPosting: true  },
  "3050": { name: "Opening Balance Equity",          type: "equity",    group: "equity",      subGroup: "Equity",                isHeader: false, isPosting: true  },
  "4000": { name: "POS Sales Revenue",               type: "income",    group: "income",      subGroup: "Sales Revenue",         isHeader: false, isPosting: true  },
  "5000": { name: "Cost of Goods Sold",              type: "expense",   group: "expenses",    subGroup: "Cost of Revenue",       isHeader: false, isPosting: true  },
  "5010": { name: "Stock Adjustments & Write-offs",  type: "expense",   group: "expenses",    subGroup: "Inventory Adjustments", isHeader: false, isPosting: true  },
  "5020": { name: "Cash Short / Over",               type: "expense",   group: "expenses",    subGroup: "Inventory Adjustments", isHeader: false, isPosting: true  },
};

// Where a built-in payment method's takings land when the method has no account of its own.
// Shared cashbooks first (every company has them); a method with nothing resolvable falls back to 1310.
const DEFAULT_METHOD_CASHBOOK = { cash: "1100", mpesa: "1130", card: "1110" };

const dayRange = (value = new Date()) => {
  const d = value ? new Date(value) : new Date();
  const safe = Number.isNaN(d.getTime()) ? new Date() : d;
  const start = new Date(safe);
  start.setHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  return { start, end };
};

// Every inventory journal goes through here. The shared postEntries saves leg by leg and never checks the
// total, so a leg with no account or a journal whose debits and credits differ would be saved as it is.
// Here it can't: each journal (journalGroupId) must balance to the cent, or nothing is posted and the
// whole sale / delivery / adjustment it belongs to rolls back with it.
export const postInvJournal = async (legs, { session = null } = {}) => {
  const groups = new Map();
  for (const leg of legs) {
    if (!leg.accountId) throw createError(500, `Inventory journal leg has no account (${leg.notes || leg.sourceTransactionType})`);
    const amount = Number(leg.amount);
    if (!(amount > 0) || round2(amount) !== amount) throw createError(500, `Inventory journal leg has a bad amount (${leg.notes || leg.sourceTransactionType}: ${leg.amount})`);
    if (leg.direction !== "debit" && leg.direction !== "credit") throw createError(500, "Inventory journal leg has no direction");
    const key = String(leg.journalGroupId || "");
    if (!key) throw createError(500, "Inventory journal leg has no journal group");
    const g = groups.get(key) || { d: 0, c: 0 };
    if (leg.direction === "debit") g.d += amount; else g.c += amount;
    groups.set(key, g);
  }
  for (const { d, c } of groups.values()) {
    if (Math.abs(round2(d) - round2(c)) > 0.001) throw createError(500, `Inventory journal does not balance (debits ${round2(d)}, credits ${round2(c)}) — nothing was posted`);
  }
  return postEntries(legs, { session });
};

/** What an inventory system account (1300, 1280…) holds, debit side positive, summed from the journals
 *  themselves rather than the cached chart balance. */
export const accountBookBalance = async (businessId, code) => {
  const business = new mongoose.Types.ObjectId(String(businessId));
  const acc = await ChartOfAccount.findOne({ business, code }).select("_id").lean();
  if (!acc) return 0;
  const [row] = await FinancialLedgerEntry.aggregate([
    { $match: { business, accountId: acc._id, status: { $nin: ["void", "draft"] } } },
    { $group: { _id: null, net: { $sum: { $cond: [{ $eq: ["$direction", "debit"] }, "$amount", { $multiply: ["$amount", -1] }] } } } },
  ]);
  return round2(row?.net || 0);
};

const ids = (...accounts) => accounts.filter(Boolean).map((a) => String(a._id || a));

// Each refresh re-sums every journal line ever posted to those accounts (Sales, Cash, COGS…), so with
// several tills selling at once the same big sums ran side by side for every sale. Refreshes are queued
// per company instead: at most one runs at a time, and everything asked for while it runs is merged into
// ONE follow-up run. A caller still waits until a run that started after its own posting committed has
// finished, so the chart balances are just as current when its response goes out.
const refreshQueues = new Map(); // businessId -> { tail: Promise, queued: { ids: Set, promise } | null }

/** Refreshes chart balances for accounts a committed posting touched. Never throws. */
export const refreshInvBalances = async (businessId, accountIds = []) => {
  const unique = [...new Set(accountIds.filter(Boolean).map(String))];
  if (!unique.length) return;
  const key = String(businessId);
  let q = refreshQueues.get(key);
  if (!q) { q = { tail: Promise.resolve(), queued: null }; refreshQueues.set(key, q); }
  if (q.queued) { // a run is already waiting to start: ride on it
    for (const id of unique) q.queued.ids.add(id);
    return q.queued.promise;
  }
  const job = { ids: new Set(unique), promise: null };
  job.promise = q.tail.then(async () => {
    if (q.queued === job) q.queued = null; // from here on, new requests queue a fresh run
    try {
      await aggregateChartOfAccountBalances(businessId, [...job.ids]);
    } catch (err) {
      console.error("[INV GL] balance refresh failed:", err?.message || err);
    } finally {
      if (q.tail === job.promise && !q.queued) refreshQueues.delete(key);
    }
  });
  q.queued = job;
  q.tail = job.promise;
  return job.promise;
};

// ─── Account resolution ───────────────────────────────────────────────────────
// Fixed system accounts whose _id never changes once created — cached in-process.
const invAccountIdCache = new Map(); // `${businessId}:${code}` -> ObjectId

export const resolveInvAccount = async (businessId, code) => {
  const cacheKey = `${businessId}:${code}`;
  const cachedId = invAccountIdCache.get(cacheKey);
  if (cachedId) return { _id: cachedId };

  const tpl = INV_ACCOUNT_TEMPLATES[code];
  if (!tpl) throw new Error(`resolveInvAccount: unknown code "${code}"`);
  const acc = await ChartOfAccount.findOneAndUpdate(
    { business: businessId, code },
    {
      $setOnInsert: {
        business:     businessId,
        code,
        name:         tpl.name,
        type:         tpl.type,
        group:        tpl.group,
        subGroup:     tpl.subGroup,
        isSystem:     true,
        isPosting:    tpl.isPosting,
        isHeader:     tpl.isHeader,
        level:        0,
        balance:      0,
        moduleScopes: ["inventory"],
      },
    },
    { upsert: true, new: true }
  );
  invAccountIdCache.set(cacheKey, acc._id);
  return acc;
};

/** Test hook: the test database is wiped between files, so cached account ids go stale. */
export const resetInvAccountCache = () => {
  invAccountIdCache.clear();
  supplierApAccountIdCache.clear();
};

// ─── Supplier AP sub-account resolution ──────────────────────────────────────
// Each supplier gets its own posting sub-account under 2000, created on first use and linked back to
// the supplier. Codes are taken as max+1 and inserted with create(), retrying on a clash — an upsert
// keyed on a count-based code would hand a second supplier created at the same moment the FIRST
// supplier's account (the old code did exactly that).
const supplierApAccountIdCache = new Map(); // supplierId -> ObjectId

export const resolveSupplierApAccount = async (businessId, supplierId) => {
  const cachedId = supplierApAccountIdCache.get(String(supplierId));
  if (cachedId) return { _id: cachedId };

  const supplier = await InvSupplier.findOne({ _id: supplierId, business: businessId });
  if (!supplier) throw new Error(`Supplier ${supplierId} not found`);

  if (supplier.apAccountId) {
    const existing = await ChartOfAccount.findOne({ _id: supplier.apAccountId, business: businessId }).select("_id").lean();
    if (existing) {
      supplierApAccountIdCache.set(String(supplierId), existing._id);
      return existing;
    }
  }

  const parent = await resolveInvAccount(businessId, "2000");
  const safeName = String(supplier.name).replace(/[^\w\s&.,-]/g, "").trim().slice(0, 60);

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const subs = await ChartOfAccount.find({ business: businessId, code: { $regex: /^2000-SUP\d+$/ } }).select("code").lean();
    const maxSeq = subs.reduce((m, a) => Math.max(m, Number(String(a.code).slice(8)) || 0), 0);
    const code = `2000-SUP${String(maxSeq + 1).padStart(3, "0")}`;
    try {
      const account = await ChartOfAccount.create({
        business:      businessId,
        code,
        name:          `AP — ${safeName}`,
        type:          "liability",
        group:         "liabilities",
        subGroup:      "Payables",
        parentAccount: parent._id,
        level:         1,
        isSystem:      false,
        isPosting:     true,
        isHeader:      false,
        moduleScopes:  ["inventory"],
        balance:       0,
      });
      // Link only if no one else linked an account first; otherwise use theirs.
      const linked = await InvSupplier.findOneAndUpdate(
        { _id: supplierId, business: businessId, $or: [{ apAccountId: null }, { apAccountId: { $exists: false } }, { apAccountId: supplier.apAccountId }] },
        { $set: { apAccountId: account._id } },
        { new: true }
      ).select("apAccountId").lean();
      const finalId = linked?.apAccountId || account._id;
      if (String(finalId) !== String(account._id)) await ChartOfAccount.deleteOne({ _id: account._id });
      supplierApAccountIdCache.set(String(supplierId), finalId);
      return { _id: finalId };
    } catch (err) {
      if (err?.code !== 11000) throw err; // code taken a moment ago — try the next number
    }
  }
  throw new Error(`Could not create a payable account for supplier ${supplier.name}`);
};

// ─── Payment method → account ────────────────────────────────────────────────
// A method's own ledgerAccount wins; built-in codes fall back to the shared cashbooks; credit sales go
// to POS Trade Debtors; anything else lands in 1310 POS Receipts Control until an account is set.
export const resolvePaymentAccounts = async (businessId, methodCodes = []) => {
  const codes = [...new Set(methodCodes.map((c) => String(c || "").toLowerCase()).filter(Boolean))];
  const methods = await InvPaymentMethod.find({ business: businessId, code: { $in: codes } }).select("code ledgerAccount").lean();
  const ownAccountIds = methods.map((m) => m.ledgerAccount).filter(Boolean);
  const [ownAccounts, cashbooks] = await Promise.all([
    ownAccountIds.length
      ? ChartOfAccount.find({ _id: { $in: ownAccountIds }, business: businessId, isPosting: { $ne: false }, isHeader: { $ne: true } }).select("_id").lean()
      : [],
    ChartOfAccount.find({ business: businessId, code: { $in: Object.values(DEFAULT_METHOD_CASHBOOK) }, isPosting: { $ne: false }, isHeader: { $ne: true } }).select("_id code").lean(),
  ]);
  const ownSet = new Set(ownAccounts.map((a) => String(a._id)));
  const methodAccount = new Map(methods.filter((m) => m.ledgerAccount && ownSet.has(String(m.ledgerAccount))).map((m) => [m.code, m.ledgerAccount]));
  const cashbookByCode = new Map(cashbooks.map((a) => [a.code, a._id]));

  const map = {};
  for (const code of codes) {
    if (methodAccount.has(code)) { map[code] = methodAccount.get(code); continue; }
    if (code === "credit") { map[code] = (await resolveInvAccount(businessId, "1280"))._id; continue; }
    const cb = DEFAULT_METHOD_CASHBOOK[code] && cashbookByCode.get(DEFAULT_METHOD_CASHBOOK[code]);
    map[code] = cb || (await resolveInvAccount(businessId, "1310"))._id;
  }
  return map;
};

const alreadyPosted = (businessId, type, sourceId, session) =>
  FinancialLedgerEntry.countDocuments({
    business: businessId,
    sourceTransactionType: type,
    sourceTransactionId: String(sourceId),
    status: { $ne: "reversed" },
  }).session(session || null);

/** Reverses every live journal of `type` for the given source ids (exported for landed costs). */
export const reverseInvJournals = (args) => reverseAll(args);

const reverseAll = async ({ businessId, type, sourceIds, reason, userId, session, reversalDate = null }) => {
  const entries = await FinancialLedgerEntry.find({
    business: businessId,
    sourceTransactionType: type,
    sourceTransactionId: { $in: sourceIds.map(String) },
    status: { $nin: ["reversed", "void"] },
  }).select("_id accountId").session(session || null).lean();
  // Sequential: reversals share the transaction, and a session can't run operations in parallel.
  for (const entry of entries) {
    await postReversal({ entryId: entry._id, reason, userId, session, reversalDate });
  }
  return entries.map((e) => String(e.accountId));
};

// ─── POS sale ────────────────────────────────────────────────────────────────
/**
 *   Dr <payment account> per method      — what was actually taken (payments are stored net of change)
 *       Cr 4000 Sales Revenue             — net of VAT
 *       Cr 2190 VAT Payable               — output VAT
 *   Dr 5000 COGS / Cr 1300 Inventory      — at weighted average cost
 */
export const postPosSaleLedger = async ({ businessId, sale, userId, session = null }) => {
  const grandTotal = round2(Number(sale.grandTotal || 0));
  if (grandTotal <= 0) return [];
  if ((await alreadyPosted(businessId, "pos_sale", sale._id, session)) > 0) return [];

  const totalVat   = round2(Number(sale.totalVat || 0));
  const netRevenue = round2(grandTotal - totalVat);
  const totalCOGS  = round2((sale.lines || []).reduce((s, l) => s + round2(Number(l.qty || 0) * Number(l.costPrice || 0)), 0));

  const byMethod = new Map();
  for (const p of sale.payments || []) {
    const code = String(p.method || "").toLowerCase();
    byMethod.set(code, round2((byMethod.get(code) || 0) + Number(p.amount || 0)));
  }
  const [payAccounts, revenueAcc, vatAcc, cogsAcc, invAcc] = await Promise.all([
    resolvePaymentAccounts(businessId, [...byMethod.keys()]),
    resolveInvAccount(businessId, "4000"),
    totalVat > 0 ? resolveInvAccount(businessId, "2190") : null,
    totalCOGS > 0 ? resolveInvAccount(businessId, "5000") : null,
    totalCOGS > 0 ? resolveInvAccount(businessId, "1300") : null,
  ]);

  const { start, end } = dayRange(sale.createdAt);
  const base = {
    business: businessId,
    sourceTransactionType: "pos_sale",
    sourceTransactionId: String(sale._id),
    transactionDate: sale.createdAt || new Date(),
    statementPeriodStart: start,
    statementPeriodEnd: end,
    category: "POS_SALE",
    createdBy: userId,
    allowUnscoped: true,
  };
  const saleGroup = { ...base, journalGroupId: new mongoose.Types.ObjectId() };
  const legs = [];
  for (const [code, amount] of byMethod) {
    if (amount > 0) legs.push({ ...saleGroup, accountId: payAccounts[code], direction: "debit", amount, notes: `POS sale ${sale.receiptNumber} — ${code} taken` });
  }
  legs.push({ ...saleGroup, accountId: revenueAcc._id, direction: "credit", amount: netRevenue, notes: `POS sale ${sale.receiptNumber} — sales revenue (net)` });
  if (totalVat > 0) legs.push({ ...saleGroup, accountId: vatAcc._id, direction: "credit", amount: totalVat, notes: `POS sale ${sale.receiptNumber} — output VAT` });
  if (totalCOGS > 0) {
    const cogsGroup = { ...base, journalGroupId: new mongoose.Types.ObjectId() };
    legs.push(
      { ...cogsGroup, accountId: cogsAcc._id, direction: "debit",  amount: totalCOGS, notes: `POS sale ${sale.receiptNumber} — cost of goods sold` },
      { ...cogsGroup, accountId: invAcc._id,  direction: "credit", amount: totalCOGS, notes: `POS sale ${sale.receiptNumber} — stock out` },
    );
  }
  await postInvJournal(legs, { session });
  return ids(...Object.values(payAccounts), revenueAcc, vatAcc, cogsAcc, invAcc);
};

export const reversePosSaleLedger = async ({ businessId, sale, userId, session = null, reversalDate = null }) =>
  reverseAll({
    businessId, type: "pos_sale", sourceIds: [sale._id], userId, session, reversalDate,
    reason: `Void of POS sale ${sale.receiptNumber}: ${sale.voidReason || "voided"}`,
  });

// ─── Customer return / refund ────────────────────────────────────────────────
/**
 * The mirror of the sale, for what came back:
 *   Dr 4000 Sales (net) + Dr 2190 Output VAT / Cr the refund accounts (cash, M-Pesa, card, 1280 for credit)
 *   and for the part put back on the shelf: Dr 1300 Inventory / Cr 5000 Cost of sales (at the cost it left at).
 * Damaged goods that are not restocked keep their cost in 5000 — that stock is gone.
 */
export const postPosReturnLedger = async ({ businessId, ret, userId, session = null }) => {
  const totalRefund = round2(Number(ret.totalRefund || 0));
  if (totalRefund <= 0) return [];
  if ((await alreadyPosted(businessId, "pos_return", ret._id, session)) > 0) return [];

  const totalVat = round2(Number(ret.totalVat || 0));
  const netRevenue = round2(totalRefund - totalVat);
  const restockCost = round2(Number(ret.totalCost || 0));
  const byMethod = new Map();
  for (const p of ret.refunds || []) {
    const code = String(p.method || "").toLowerCase();
    byMethod.set(code, round2((byMethod.get(code) || 0) + Number(p.amount || 0)));
  }
  const [payAccounts, revenueAcc, vatAcc, cogsAcc, invAcc] = await Promise.all([
    resolvePaymentAccounts(businessId, [...byMethod.keys()]),
    resolveInvAccount(businessId, "4000"),
    totalVat > 0 ? resolveInvAccount(businessId, "2190") : null,
    restockCost > 0 ? resolveInvAccount(businessId, "5000") : null,
    restockCost > 0 ? resolveInvAccount(businessId, "1300") : null,
  ]);
  const { start, end } = dayRange(ret.createdAt);
  const base = {
    business: businessId,
    sourceTransactionType: "pos_return",
    sourceTransactionId: String(ret._id),
    transactionDate: ret.createdAt || new Date(),
    statementPeriodStart: start,
    statementPeriodEnd: end,
    category: "POS_RETURN",
    createdBy: userId,
    allowUnscoped: true,
  };
  const label = `Return ${ret.returnNumber} (receipt ${ret.receiptNumber})`;
  const refundGroup = { ...base, journalGroupId: new mongoose.Types.ObjectId() };
  const legs = [
    { ...refundGroup, accountId: revenueAcc._id, direction: "debit", amount: netRevenue, notes: `${label} — sales returned (net)` },
  ];
  if (totalVat > 0) legs.push({ ...refundGroup, accountId: vatAcc._id, direction: "debit", amount: totalVat, notes: `${label} — output VAT reversed` });
  for (const [code, amount] of byMethod) {
    if (amount > 0) legs.push({ ...refundGroup, accountId: payAccounts[code], direction: "credit", amount, notes: `${label} — refunded by ${code}` });
  }
  if (restockCost > 0) {
    const stockGroup = { ...base, journalGroupId: new mongoose.Types.ObjectId() };
    legs.push(
      { ...stockGroup, accountId: invAcc._id,  direction: "debit",  amount: restockCost, notes: `${label} — back on the shelf` },
      { ...stockGroup, accountId: cogsAcc._id, direction: "credit", amount: restockCost, notes: `${label} — cost of sales reversed` },
    );
  }
  await postInvJournal(legs, { session });
  return ids(...Object.values(payAccounts), revenueAcc, vatAcc, cogsAcc, invAcc);
};

// ─── Till close — cash count difference ──────────────────────────────────────
/**
 *   Short (counted < expected): Dr 5020 Cash Short/Over / Cr cash account
 *   Over  (counted > expected): Dr cash account / Cr 5020 Cash Short/Over
 */
export const postSessionVarianceLedger = async ({ businessId, posSession, userId, session = null }) => {
  const variance = round2(Number(posSession.cashVariance || 0));
  if (variance === 0) return [];
  if ((await alreadyPosted(businessId, "pos_session_close", posSession._id, session)) > 0) return [];

  const [payAccounts, shortOverAcc] = await Promise.all([
    resolvePaymentAccounts(businessId, ["cash"]),
    resolveInvAccount(businessId, "5020"),
  ]);
  const cashAccId = payAccounts.cash;
  const date = posSession.closedAt || new Date();
  const { start, end } = dayRange(date);
  const base = {
    business: businessId,
    sourceTransactionType: "pos_session_close",
    sourceTransactionId: String(posSession._id),
    transactionDate: date,
    statementPeriodStart: start,
    statementPeriodEnd: end,
    journalGroupId: new mongoose.Types.ObjectId(),
    category: "POS_SESSION_VARIANCE",
    createdBy: userId,
    allowUnscoped: true,
  };
  const amount = Math.abs(variance);
  const label = `Till ${posSession.sessionNumber} cash ${variance < 0 ? "short" : "over"}`;
  await postInvJournal(variance < 0
    ? [
        { ...base, accountId: shortOverAcc._id, direction: "debit",  amount, notes: label },
        { ...base, accountId: cashAccId,        direction: "credit", amount, notes: label },
      ]
    : [
        { ...base, accountId: cashAccId,        direction: "debit",  amount, notes: label },
        { ...base, accountId: shortOverAcc._id, direction: "credit", amount, notes: label },
      ], { session });
  return ids(cashAccId, shortOverAcc);
};

// ─── Till cash in / out — till cash against the account the money came from / went to ───
/** Which accounts a till movement may name as its other side. Cash out: banking it (asset) or paying a
 *  small bill (expense). Cash in: from the bank/safe (asset), the owner (equity) or a loan (liability).
 *  Control accounts (debtors, stock, payables…) are owned by their modules and never offered. */
export const TILL_MOVEMENT_ACCOUNT_TYPES = { cash_out: ["asset", "expense"], cash_in: ["asset", "equity", "liability"] };

export const tillMovementAccountFilter = (businessId, type) => ({
  business: businessId,
  type: { $in: TILL_MOVEMENT_ACCOUNT_TYPES[type] || [] },
  isActive: { $ne: false },
  isHeader: { $ne: true },
  isPosting: { $ne: false },
  isControl: { $ne: true },
});

/** Cash out: Dr other side / Cr till cash. Cash in: Dr till cash / Cr other side. No account = no entry
 *  (the cash stayed in the same cash account, e.g. moved to the office safe). */
export const postTillMovementLedger = async ({ businessId, movement, sessionNumber = "", userId, session = null }) => {
  const amount = round2(Number(movement.amount || 0));
  if (amount <= 0 || !movement.account) return [];
  if ((await alreadyPosted(businessId, "pos_till_movement", movement._id, session)) > 0) return [];

  const payAccounts = await resolvePaymentAccounts(businessId, ["cash"]);
  const cashAccId = payAccounts.cash;
  if (String(cashAccId) === String(movement.account)) return [];
  const date = movement.createdAt || new Date();
  const { start, end } = dayRange(date);
  const base = {
    business: businessId,
    sourceTransactionType: "pos_till_movement",
    sourceTransactionId: String(movement._id),
    transactionDate: date,
    statementPeriodStart: start,
    statementPeriodEnd: end,
    journalGroupId: new mongoose.Types.ObjectId(),
    category: "POS_TILL_MOVEMENT",
    createdBy: userId,
    allowUnscoped: true,
  };
  const out = movement.type === "cash_out";
  const label = `Till ${sessionNumber} cash ${out ? "out" : "in"}${movement.reason ? `: ${movement.reason}` : ""}`;
  await postInvJournal([
    { ...base, accountId: out ? movement.account : cashAccId, direction: "debit",  amount, notes: label },
    { ...base, accountId: out ? cashAccId : movement.account, direction: "credit", amount, notes: label },
  ], { session });
  return ids(cashAccId, movement.account);
};

// ─── Purchase receipt — Dr Inventory / Cr Accounts Payable ───────────────────
/** One journal per goods-received stock entry: stock at cost (qty × unitCost, excl. VAT), the VAT you can
 *  claim back on 1290, and the supplier owed both. */
export const postPurchaseReceiptLedger = async ({ businessId, stockEntry, poNumber, supplierId, userId, vatAmount = 0, session = null }) => {
  const amount = round2(Number(stockEntry.totalCost || 0));
  const vat = Math.max(0, round2(Number(vatAmount) || 0));
  if (amount <= 0 && vat <= 0) return [];
  if ((await alreadyPosted(businessId, "pos_purchase_receipt", stockEntry._id, session)) > 0) return [];

  const [inventoryAcc, payableAcc, vatAcc] = await Promise.all([
    resolveInvAccount(businessId, "1300"),
    supplierId ? resolveSupplierApAccount(businessId, String(supplierId)) : resolveInvAccount(businessId, "2000"),
    vat > 0 ? resolveInvAccount(businessId, "1290") : null,
  ]);
  const { start, end } = dayRange(stockEntry.createdAt);
  const base = {
    business: businessId,
    sourceTransactionType: "pos_purchase_receipt",
    sourceTransactionId: String(stockEntry._id),
    transactionDate: stockEntry.createdAt || new Date(),
    statementPeriodStart: start,
    statementPeriodEnd: end,
    journalGroupId: new mongoose.Types.ObjectId(),
    category: "POS_PURCHASE",
    createdBy: userId,
    allowUnscoped: true,
  };
  await postInvJournal([
    ...(amount > 0 ? [{ ...base, accountId: inventoryAcc._id, direction: "debit", amount, notes: `Goods received PO ${poNumber} — stock in` }] : []),
    ...(vat > 0 ? [{ ...base, accountId: vatAcc._id, direction: "debit", amount: vat, notes: `Goods received PO ${poNumber} — VAT to claim` }] : []),
    { ...base, accountId: payableAcc._id,   direction: "credit", amount: round2(amount + vat), notes: `Goods received PO ${poNumber} — supplier payable` },
  ], { session });
  return vatAcc ? ids(inventoryAcc, payableAcc, vatAcc) : ids(inventoryAcc, payableAcc);
};

/**
 * Taking a delivery back out can leave value in Inventory with no stock behind it: units sold since went
 * out at a blended average, so q × the delivery's cost no longer matches what the shelf is worth (the
 * stock engine works this out — postStockEntries' costResidual). It belongs to cost of sales:
 *   residual > 0 (books too high): Dr 5000 / Cr 1300      residual < 0: Dr 1300 / Cr 5000
 */
export const postCostResidualLedger = async ({ businessId, amount, sourceId, label, userId, session = null }) => {
  const value = round2(Number(amount) || 0);
  if (Math.abs(value) < 0.01) return [];
  const [inventoryAcc, cogsAcc] = await Promise.all([resolveInvAccount(businessId, "1300"), resolveInvAccount(businessId, "5000")]);
  const date = new Date();
  const { start, end } = dayRange(date);
  const base = {
    business: businessId,
    sourceTransactionType: "inv_cost_revaluation",
    sourceTransactionId: String(sourceId),
    transactionDate: date,
    statementPeriodStart: start,
    statementPeriodEnd: end,
    journalGroupId: new mongoose.Types.ObjectId(),
    category: "INVENTORY_REVALUATION",
    createdBy: userId,
    allowUnscoped: true,
  };
  const amt = Math.abs(value);
  const note = `${label} — cost already sold at the blended average`;
  await postInvJournal(value > 0
    ? [
        { ...base, accountId: cogsAcc._id,      direction: "debit",  amount: amt, notes: note },
        { ...base, accountId: inventoryAcc._id, direction: "credit", amount: amt, notes: note },
      ]
    : [
        { ...base, accountId: inventoryAcc._id, direction: "debit",  amount: amt, notes: note },
        { ...base, accountId: cogsAcc._id,      direction: "credit", amount: amt, notes: note },
      ], { session });
  return ids(inventoryAcc, cogsAcc);
};

/** Reverses the journals posted for the given goods-received stock entries. */
export const reversePurchaseReceiptLedger = async ({ businessId, stockEntryIds, poNumber, userId, session = null }) => {
  if (!stockEntryIds?.length) return [];
  return reverseAll({
    businessId, type: "pos_purchase_receipt", sourceIds: stockEntryIds, userId, session,
    reason: `PO ${poNumber} — goods received reversed`,
  });
};

// ─── Supplier payment — Dr AP / Cr Cashbook ──────────────────────────────────
export const postSupplierPaymentLedger = async ({ businessId, payment, userId, session = null }) => {
  const amount = round2(Number(payment.amount || 0));
  if (amount <= 0) return [];
  if ((await alreadyPosted(businessId, "inv_supplier_payment", payment._id, session)) > 0) return [];

  const [payableAcc, cashbookAcc] = await Promise.all([
    payment.supplier ? resolveSupplierApAccount(businessId, String(payment.supplier)) : resolveInvAccount(businessId, "2000"),
    ChartOfAccount.findOne({ _id: payment.cashbookAccountId, business: businessId }).lean(),
  ]);
  if (!cashbookAcc) throw new Error(`Cashbook account ${payment.cashbookAccountId} not found`);

  const narration = payment.reference ? `Supplier payment ref ${payment.reference}` : `Supplier payment ${payment.paymentNumber}`;
  const { start, end } = dayRange(payment.paymentDate || new Date());
  const base = {
    business: businessId,
    sourceTransactionType: "inv_supplier_payment",
    sourceTransactionId: String(payment._id),
    transactionDate: payment.paymentDate || new Date(),
    statementPeriodStart: start,
    statementPeriodEnd: end,
    journalGroupId: new mongoose.Types.ObjectId(),
    category: "SUPPLIER_PAYMENT",
    createdBy: userId,
    allowUnscoped: true,
  };
  await postInvJournal([
    { ...base, accountId: payableAcc._id,  direction: "debit",  amount, notes: `${narration} — payable cleared` },
    { ...base, accountId: cashbookAcc._id, direction: "credit", amount, notes: `${narration} — paid from ${cashbookAcc.name}` },
  ], { session });
  return ids(payableAcc, cashbookAcc);
};

export const reverseSupplierPaymentLedger = async ({ businessId, paymentId, userId, session = null, reversalDate = null }) =>
  reverseAll({ businessId, type: "inv_supplier_payment", sourceIds: [paymentId], reason: "Supplier payment voided", userId, session, reversalDate });

// ─── Credit customer payment — Dr Cashbook / Cr 1280 POS Trade Debtors ──────
export const postCreditPaymentLedger = async ({ businessId, payment, userId, session = null }) => {
  const amount = round2(Number(payment.amount || 0));
  if (amount <= 0) return [];
  if ((await alreadyPosted(businessId, "pos_credit_payment", payment._id, session)) > 0) return [];

  const [debtorsAcc, cashbookAcc] = await Promise.all([
    resolveInvAccount(businessId, "1280"),
    ChartOfAccount.findOne({ _id: payment.cashbookAccountId, business: businessId }).lean(),
  ]);
  if (!cashbookAcc) throw createError(404, "The account the money went into was not found");

  const who = payment.customerName || payment.customerPhone || "customer";
  const narration = `Credit payment ${payment.paymentNumber} from ${who}${payment.reference ? ` ref ${payment.reference}` : ""}`;
  const { start, end } = dayRange(payment.paymentDate || new Date());
  const base = {
    business: businessId,
    sourceTransactionType: "pos_credit_payment",
    sourceTransactionId: String(payment._id),
    transactionDate: payment.paymentDate || new Date(),
    statementPeriodStart: start,
    statementPeriodEnd: end,
    journalGroupId: new mongoose.Types.ObjectId(),
    category: "POS_CREDIT_PAYMENT",
    createdBy: userId,
    allowUnscoped: true,
  };
  await postInvJournal([
    { ...base, accountId: cashbookAcc._id, direction: "debit",  amount, notes: `${narration} — received into ${cashbookAcc.name}` },
    { ...base, accountId: debtorsAcc._id,  direction: "credit", amount, notes: `${narration} — debt cleared` },
  ], { session });
  return ids(cashbookAcc, debtorsAcc);
};

export const reverseCreditPaymentLedger = async ({ businessId, paymentId, userId, session = null, reversalDate = null }) =>
  reverseAll({ businessId, type: "pos_credit_payment", sourceIds: [paymentId], reason: "Credit customer payment voided", userId, session, reversalDate });

// ─── Till shortages charged to staff ─────────────────────────────────────────
/**
 * The close already booked a shortage as Dr 5020 Cash Short/Over. Charging it to the cashier moves it to
 * a receivable; getting the money back clears that receivable:
 *   Charge:              Dr 1285 Staff Till Shortages / Cr 5020 Cash Short/Over
 *   Paid back in cash:   Dr cash / bank / M-Pesa      / Cr 1285
 *   Taken from salary:   Dr 2174 Other Payroll Deductions Payable / Cr 1285 (the payroll journal put the
 *                        deduction in 2174; this hands it over to the receivable it pays)
 * Cancelling a charge reverses it, back to a company loss in 5020.
 */
const shortageBase = (businessId, type, sourceId, date, userId, category) => {
  const { start, end } = dayRange(date);
  return {
    business: businessId,
    sourceTransactionType: type,
    sourceTransactionId: String(sourceId),
    transactionDate: date,
    statementPeriodStart: start,
    statementPeriodEnd: end,
    journalGroupId: new mongoose.Types.ObjectId(),
    category,
    createdBy: userId,
    allowUnscoped: true,
  };
};

export const postShortageChargeLedger = async ({ businessId, charge, userId, session = null }) => {
  const amount = round2(Number(charge.amount || 0));
  if (amount <= 0) return [];
  if ((await alreadyPosted(businessId, "pos_shortage_charge", charge._id, session)) > 0) return [];
  const [staffAcc, shortOverAcc] = await Promise.all([resolveInvAccount(businessId, "1285"), resolveInvAccount(businessId, "5020")]);
  const base = shortageBase(businessId, "pos_shortage_charge", charge._id, charge.chargedAt || new Date(), userId, "POS_SHORTAGE_CHARGE");
  const label = `Till ${charge.sessionNumber} shortage ${charge.chargeNumber} charged to ${charge.staffName}`;
  await postInvJournal([
    { ...base, accountId: staffAcc._id,     direction: "debit",  amount, notes: label },
    { ...base, accountId: shortOverAcc._id, direction: "credit", amount, notes: `${label} — no longer a company loss` },
  ], { session });
  return ids(staffAcc, shortOverAcc);
};

export const reverseShortageChargeLedger = ({ businessId, chargeId, userId, session = null, reversalDate = null }) =>
  reverseAll({ businessId, type: "pos_shortage_charge", sourceIds: [chargeId], reason: "Till shortage charge cancelled", userId, session, reversalDate });

/** One recovery (cash paid back, or a payroll deduction): Dr `fromAccountId` / Cr 1285. */
export const postShortageRecoveryLedger = async ({ businessId, charge, recovery, fromAccountId, userId, session = null }) => {
  const amount = round2(Number(recovery.amount || 0));
  if (amount <= 0) return [];
  if ((await alreadyPosted(businessId, "pos_shortage_recovery", recovery._id, session)) > 0) return [];
  const [staffAcc, fromAcc] = await Promise.all([
    resolveInvAccount(businessId, "1285"),
    ChartOfAccount.findOne({ _id: fromAccountId, business: businessId }).select("_id name").lean(),
  ]);
  if (!fromAcc) throw createError(404, "The account for this recovery was not found");
  const base = shortageBase(businessId, "pos_shortage_recovery", recovery._id, recovery.date || new Date(), userId, "POS_SHORTAGE_RECOVERY");
  const how = recovery.kind === "payroll" ? `taken from ${charge.staffName}'s salary${recovery.periodLabel ? ` (${recovery.periodLabel})` : ""}` : `paid back by ${charge.staffName}`;
  const label = `Till shortage ${charge.chargeNumber} ${how}${recovery.reference ? ` ref ${recovery.reference}` : ""}`;
  await postInvJournal([
    { ...base, accountId: fromAcc._id,  direction: "debit",  amount, notes: label },
    { ...base, accountId: staffAcc._id, direction: "credit", amount, notes: `${label} — recovered` },
  ], { session });
  return ids(fromAcc, staffAcc);
};

export const reverseShortageRecoveryLedger = ({ businessId, recoveryIds, reason, userId, session = null, reversalDate = null }) =>
  reverseAll({ businessId, type: "pos_shortage_recovery", sourceIds: recoveryIds, reason, userId, session, reversalDate });

// ─── Manual stock movements ──────────────────────────────────────────────────
/**
 *   Opening stock:          Dr 1300 Inventory / Cr 3050 Opening Balance Equity
 *   Stock added (count up): Dr 1300 Inventory / Cr 5010 Adjustments
 *   Stock removed:          Dr 5010 Adjustments / Cr 1300 Inventory
 * Opening stock used to credit 5010 (an expense), which showed it as profit in its first month.
 */
export const postStockAdjustmentLedger = async ({ businessId, stockEntry, userId, session = null }) => {
  const GL_TYPES = new Set(["adjustment", "writeoff", "opening", "return"]);
  if (!GL_TYPES.has(stockEntry.type)) return [];
  const amount = round2(Number(stockEntry.totalCost || 0));
  if (amount <= 0) return [];
  if ((await alreadyPosted(businessId, "pos_stock_adjustment", stockEntry._id, session)) > 0) return [];

  const isStockIn = Number(stockEntry.qty) > 0;
  const offsetCode = stockEntry.type === "opening" ? "3050" : "5010";
  const [inventoryAcc, offsetAcc] = await Promise.all([
    resolveInvAccount(businessId, "1300"),
    resolveInvAccount(businessId, offsetCode),
  ]);
  const typeLabel = stockEntry.type === "writeoff" ? "write-off" : stockEntry.type;
  const { start, end } = dayRange(stockEntry.createdAt);
  const base = {
    business: businessId,
    sourceTransactionType: "pos_stock_adjustment",
    sourceTransactionId: String(stockEntry._id),
    transactionDate: stockEntry.createdAt || new Date(),
    statementPeriodStart: start,
    statementPeriodEnd: end,
    journalGroupId: new mongoose.Types.ObjectId(),
    category: "POS_STOCK_ADJUSTMENT",
    createdBy: userId,
    allowUnscoped: true,
  };
  await postInvJournal(isStockIn
    ? [
        { ...base, accountId: inventoryAcc._id, direction: "debit",  amount, notes: `Stock ${typeLabel} — stock in` },
        { ...base, accountId: offsetAcc._id,    direction: "credit", amount, notes: `Stock ${typeLabel} — ${offsetCode === "3050" ? "opening balance" : "adjustment"}` },
      ]
    : [
        { ...base, accountId: offsetAcc._id,    direction: "debit",  amount, notes: `Stock ${typeLabel} — stock reduction` },
        { ...base, accountId: inventoryAcc._id, direction: "credit", amount, notes: `Stock ${typeLabel} — stock out` },
      ], { session });
  return ids(inventoryAcc, offsetAcc);
};

// ─── Cost revaluation ────────────────────────────────────────────────────────
/**
 * A manual change to a product's cost while stock is on hand changes what that stock is worth:
 *   up:   Dr 1300 Inventory / Cr 5010 Adjustments
 *   down: Dr 5010 Adjustments / Cr 1300 Inventory
 * for qtyOnHand × (newCost − oldCost). Keeps the Inventory account equal to the stock valuation.
 */
export const postCostRevaluationLedger = async ({ businessId, product, qtyOnHand, oldCost, newCost, userId, session = null }) => {
  const amount = round2(Math.abs(Number(qtyOnHand) * (Number(newCost) - Number(oldCost))));
  if (!amount) return [];
  const [inventoryAcc, adjAcc] = await Promise.all([
    resolveInvAccount(businessId, "1300"),
    resolveInvAccount(businessId, "5010"),
  ]);
  const up = (Number(newCost) - Number(oldCost)) * Number(qtyOnHand) > 0;
  const date = new Date();
  const { start, end } = dayRange(date);
  const base = {
    business: businessId,
    sourceTransactionType: "inv_cost_revaluation",
    sourceTransactionId: String(product._id),
    transactionDate: date,
    statementPeriodStart: start,
    statementPeriodEnd: end,
    journalGroupId: new mongoose.Types.ObjectId(),
    category: "INVENTORY_REVALUATION",
    createdBy: userId,
    allowUnscoped: true,
  };
  const note = `Cost of ${product.name} changed ${round2(oldCost)} → ${round2(newCost)} on ${qtyOnHand} in stock`;
  await postInvJournal(up
    ? [
        { ...base, accountId: inventoryAcc._id, direction: "debit",  amount, notes: note },
        { ...base, accountId: adjAcc._id,       direction: "credit", amount, notes: note },
      ]
    : [
        { ...base, accountId: adjAcc._id,       direction: "debit",  amount, notes: note },
        { ...base, accountId: inventoryAcc._id, direction: "credit", amount, notes: note },
      ], { session });
  return ids(inventoryAcc, adjAcc);
};
