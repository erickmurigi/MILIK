// Credit customers (/api/inventory/credit-customers): who owes for till sales put on credit, their
// statement, and the payments they bring in later. The till posts a credit sale to POS Trade Debtors
// (1280); a payment here is applied to that customer's open credit sales and posts Dr the cash / bank /
// M-Pesa account / Cr 1280, in one transaction with the sales it clears.
import mongoose from "mongoose";
import POSSale from "../models/POSSale.js";
import POSReturn from "../models/POSReturn.js";
import POSCreditPayment from "../models/POSCreditPayment.js";
import ChartOfAccount from "../../../models/ChartOfAccount.js";
import { runInvTransaction } from "../services/stockLedger.js";
import { resolveVoidDate } from "../../../services/ledgerPostingService.js";
import { createError } from "../../../utils/error.js";
import { round2 } from "../../../utils/math.js";
import { resolveActiveBusinessId, currentUserId, dayRangeFilter, nextSequenceNumber } from "../services/inventoryScope.js";
import {
  postCreditPaymentLedger, reverseCreditPaymentLedger, refreshInvBalances, accountBookBalance,
} from "../services/inventoryAccountingService.js";
import InvCreditCustomer from "../models/InvCreditCustomer.js";
import {
  loadCreditSales, summarizeCustomers, creditOnSale, creditReturnedBySale, creditLimitsByKey, normalizePhone,
} from "../services/posCredit.js";
import { claimPaymentReference, releasePaymentReference } from "../../../services/paymentReferenceGuard.js";
import { logAuditEvent } from "../../../utils/auditLogger.js";

const EPS = 0.009;
const cleanKey = (raw) => {
  const key = String(raw || "").trim();
  if (!/^[pn]:.+/.test(key) || key.length > 200) throw createError(400, "Choose the customer");
  return key;
};

const withLimit = (c, limits) => {
  const creditLimit = limits.has(c.key) ? limits.get(c.key) : null;
  return { ...c, creditLimit, overLimit: creditLimit !== null && c.balance > creditLimit + EPS };
};

// ─── Customers with what they owe ────────────────────────────────────────────
export const listCreditCustomers = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const [sales, books, limits] = await Promise.all([loadCreditSales(business), accountBookBalance(business, "1280"), creditLimitsByKey(business)]);
    const all = summarizeCustomers(sales).map((c) => withLimit(c, limits));
    const owed = round2(all.reduce((s, c) => s + c.balance, 0));
    const aging = all.reduce((a, c) => {
      for (const k of Object.keys(a)) a[k] = round2(a[k] + c.aging[k]);
      return a;
    }, { current: 0, d31_60: 0, d61_90: 0, over90: 0 });

    const term = String(req.query.search || "").trim().toLowerCase();
    const digits = term.replace(/\D/g, "");
    let rows = all;
    if (req.query.status !== "all") rows = rows.filter((c) => c.balance > EPS);
    if (term) {
      rows = rows.filter((c) => c.customerName.toLowerCase().includes(term)
        || (digits.length >= 3 && String(c.customerPhone || "").replace(/\D/g, "").includes(digits)));
    }
    rows.sort((a, b) => b.balance - a.balance || String(a.customerName).localeCompare(String(b.customerName)));

    const limit = Math.min(Math.max(Number(req.query.limit || 50), 1), 500);
    const page = Math.max(Number(req.query.page || 1), 1);
    res.json({
      success: true,
      data: rows.slice((page - 1) * limit, page * limit),
      total: rows.length, page, pages: Math.max(1, Math.ceil(rows.length / limit)),
      // the whole business, whatever the filters: what customers owe, and whether 1280 agrees
      summary: { owed, customers: all.filter((c) => c.balance > EPS).length, aging, booksValue: books, booksDifference: round2(books - owed) },
    });
  } catch (err) { next(err); }
};

// ─── One customer: their open credit sales and payments ──────────────────────
export const getCreditCustomer = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const key = cleanKey(req.query.key);
    const [sales, payments] = await Promise.all([
      loadCreditSales(business, { key }),
      POSCreditPayment.find({ business, customerKey: key }).sort({ paymentDate: -1, createdAt: -1 }).limit(500)
        .populate("createdBy", "surname otherNames username").lean(),
    ]);
    if (!sales.length && !payments.length) throw createError(404, "No credit sales for this customer");
    const limits = await creditLimitsByKey(business, [key]);
    const [summary] = summarizeCustomers(sales);
    const customer = summary ? withLimit(summary, limits) : null;
    res.json({
      success: true,
      data: {
        customer: customer || { key, customerName: payments[0]?.customerName || "", customerPhone: payments[0]?.customerPhone || "", balance: 0 },
        openSales: sales.filter((s) => s.balance > EPS),
        payments,
      },
    });
  } catch (err) { next(err); }
};

// ─── Statement: every credit sale, credit return and payment, with a running balance ─
export const getCreditStatement = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const key = cleanKey(req.query.key);
    const sales = await loadCreditSales(business, { key });
    const saleIds = sales.map((s) => s._id);
    const [returns, payments] = await Promise.all([
      saleIds.length
        ? POSReturn.find({ business, sale: { $in: saleIds }, "refunds.method": "credit" }).select("returnNumber receiptNumber refunds createdAt").lean()
        : [],
      POSCreditPayment.find({ business, customerKey: key }).select("paymentNumber amount paymentDate reference status voidedAt voidReason allocations createdAt").lean(),
    ]);

    const events = [];
    for (const s of sales) {
      events.push({ id: `s${s._id}`, date: s.createdAt, type: "CHARGE", kind: "Credit sale", amount: s.credit,
        description: `Receipt ${s.receiptNumber} — on credit${s.credit < s.grandTotal - EPS ? ` (of KES ${round2(s.grandTotal).toFixed(2)})` : ""}` });
    }
    for (const r of returns) {
      const amt = round2((r.refunds || []).filter((x) => x.method === "credit").reduce((t, x) => t + x.amount, 0));
      if (amt > 0) events.push({ id: `r${r._id}`, date: r.createdAt, type: "CREDIT_NOTE", kind: "Return", amount: -amt, description: `Return ${r.returnNumber} of ${r.receiptNumber}` });
    }
    for (const p of payments) {
      const on = (p.allocations || []).map((a) => a.receiptNumber).filter(Boolean).join(", ");
      events.push({ id: `p${p._id}`, date: p.paymentDate, type: "PAYMENT", kind: "Payment", amount: -round2(p.amount),
        description: `Payment ${p.paymentNumber}${p.reference ? ` ref ${p.reference}` : ""}${on ? ` · for ${on}` : ""}` });
      // a voided payment stays on the statement with its reversal, like the books
      if (p.status === "voided") {
        events.push({ id: `v${p._id}`, date: p.voidedAt || p.paymentDate, type: "DEBIT_NOTE", kind: "Payment voided", amount: round2(p.amount),
          description: `Payment ${p.paymentNumber} voided${p.voidReason ? ` — ${p.voidReason}` : ""}` });
      }
    }
    events.sort((a, b) => new Date(a.date) - new Date(b.date) || (a.type === "CHARGE" ? -1 : 1));
    let balance = 0;
    const transactions = events.map((e) => { balance = round2(balance + e.amount); return { ...e, balance, shortDescription: e.description }; });
    const [customer] = summarizeCustomers(sales);
    res.json({
      success: true,
      data: {
        customer: customer || { key, customerName: "", customerPhone: "" },
        openingBalance: 0, closingBalance: balance, currentBalance: balance, unappliedCredits: 0,
        totalCharges: round2(events.filter((e) => e.amount > 0).reduce((t, e) => t + e.amount, 0)),
        totalPayments: round2(-events.filter((e) => e.amount < 0).reduce((t, e) => t + e.amount, 0)),
        transactions,
      },
    });
  } catch (err) { next(err); }
};

// ─── Payments list ───────────────────────────────────────────────────────────
export const listCreditPayments = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const filter = { business };
    if (req.query.key) filter.customerKey = cleanKey(req.query.key);
    if (["confirmed", "voided"].includes(req.query.status)) filter.status = req.query.status;
    else filter.status = "confirmed"; // voided ones are audit trail: shown only when asked for
    const range = dayRangeFilter({ from: req.query.from, to: req.query.to });
    if (range) filter.paymentDate = range;
    const limit = Math.min(Math.max(Number(req.query.limit || 50), 1), 500);
    const page = Math.max(Number(req.query.page || 1), 1);
    const [rows, total] = await Promise.all([
      POSCreditPayment.find(filter).sort({ paymentDate: -1, createdAt: -1 }).skip((page - 1) * limit).limit(limit)
        .populate("createdBy", "surname otherNames username").lean(),
      POSCreditPayment.countDocuments(filter),
    ]);
    res.json({ success: true, data: rows, total, page, pages: Math.max(1, Math.ceil(total / limit)) });
  } catch (err) { next(err); }
};

// ─── Receive a payment ───────────────────────────────────────────────────────
// Applied to the sales picked, or to the oldest open sales first. A customer can't pay more than they
// owe: an overpayment has nowhere honest to sit (it would be a debt we owe them, not a receivable).
export const createCreditPayment = async (req, res, next) => {
  let business = null;
  let claimed = null;
  const paymentId = new mongoose.Types.ObjectId();
  try {
    business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const { amount, cashbookAccountId, paymentDate, reference, notes, allocations } = req.body || {};
    const key = cleanKey(req.body?.customerKey);
    const amt = round2(Number(amount));
    if (!Number.isFinite(amt) || amt <= 0) throw createError(400, "Enter an amount above zero");
    if (!mongoose.isValidObjectId(String(cashbookAccountId || ""))) throw createError(400, "Choose the account the money went into");
    if (!paymentDate || Number.isNaN(new Date(paymentDate).getTime())) throw createError(400, "Enter the payment date");

    const [cashbookAcc, sales] = await Promise.all([
      ChartOfAccount.findOne({ _id: cashbookAccountId, business }).select("name type isPosting isHeader").lean(),
      loadCreditSales(business, { key }),
    ]);
    if (!cashbookAcc) throw createError(404, "That account was not found");
    if (!cashbookAcc.isPosting || cashbookAcc.isHeader || cashbookAcc.type !== "asset") throw createError(400, "Receive into a cash, bank or M-Pesa account");
    const open = sales.filter((s) => s.balance > EPS);
    if (!open.length) throw createError(400, "This customer owes nothing");
    const owed = round2(open.reduce((s, x) => s + x.balance, 0));
    if (amt > owed + EPS) throw createError(400, `KES ${amt.toFixed(2)} is more than the KES ${owed.toFixed(2)} this customer owes`);

    // which sales it pays: as picked, else oldest first
    const openById = new Map(open.map((s) => [String(s._id), s]));
    let plan = [];
    if (Array.isArray(allocations) && allocations.length) {
      const seen = new Set();
      for (const a of allocations) {
        const id = String(a?.sale || "");
        const part = round2(Number(a?.amount || 0));
        if (part <= 0) continue;
        const s = openById.get(id);
        if (!s) throw createError(400, "One of the receipts picked is not an open credit sale of this customer");
        if (seen.has(id)) throw createError(400, `Receipt ${s.receiptNumber} is picked twice`);
        seen.add(id);
        if (part > s.balance + EPS) throw createError(400, `Receipt ${s.receiptNumber} only owes KES ${s.balance.toFixed(2)}`);
        plan.push({ sale: s._id, receiptNumber: s.receiptNumber, amount: part });
      }
      const applied = round2(plan.reduce((t, p) => t + p.amount, 0));
      if (Math.abs(applied - amt) > EPS) throw createError(400, `The receipts picked add up to KES ${applied.toFixed(2)}, not KES ${amt.toFixed(2)}`);
    } else {
      let left = amt;
      for (const s of open) {
        if (left <= EPS) break;
        const part = round2(Math.min(left, s.balance));
        plan.push({ sale: s._id, receiptNumber: s.receiptNumber, amount: part });
        left = round2(left - part);
      }
    }
    plan = plan.filter((p) => p.amount > 0);
    const latest = open[open.length - 1];

    const ref = String(reference || "").trim();
    if (ref) {
      await claimPaymentReference({ business, reference: ref, sourceModel: "POSCreditPayment", sourceId: paymentId });
      claimed = ref;
    }
    const paymentNumber = await nextSequenceNumber(business, "pos_credit_payment", "CRP");

    const { payment, touched } = await runInvTransaction(async (txn) => {
      // Re-check each sale inside the transaction: a return or another payment a moment ago may have
      // cleared part of it. Both of those write the sale too, so two at once can't both pass.
      const fresh = await POSSale.find({ _id: { $in: plan.map((p) => p.sale) }, business, status: "completed" })
        .select("receiptNumber payments creditPaid").session(txn).lean();
      const freshById = new Map(fresh.map((s) => [String(s._id), s]));
      const returned = await creditReturnedBySale(business, plan.map((p) => p.sale), txn);
      for (const p of plan) {
        const s = freshById.get(String(p.sale));
        if (!s) throw createError(409, `Receipt ${p.receiptNumber} was voided just now — reload`);
        const left = round2(creditOnSale(s) - (returned.get(String(p.sale)) || 0) - Number(s.creditPaid || 0));
        if (p.amount > left + EPS) throw createError(409, `Receipt ${p.receiptNumber} changed just now (owes KES ${Math.max(0, left).toFixed(2)}) — reload`);
        await POSSale.updateOne({ _id: p.sale, business }, { $inc: { creditPaid: p.amount } }, { session: txn });
      }
      const [created] = await POSCreditPayment.create([{
        _id: paymentId,
        business,
        paymentNumber,
        customerKey: key,
        customerName: latest.customerName || "",
        customerPhone: latest.customerPhone || "",
        amount: amt,
        cashbookAccountId,
        cashbookAccountName: cashbookAcc.name,
        paymentDate: new Date(paymentDate),
        reference: ref,
        notes: String(notes || "").trim(),
        allocations: plan,
        createdBy: userId || null,
      }], { session: txn });
      const accountIds = await postCreditPaymentLedger({ businessId: business, payment: created, userId, session: txn });
      return { payment: created, touched: accountIds };
    });
    claimed = null;
    await refreshInvBalances(business, touched);

    logAuditEvent({
      req, company: business, actor: { id: userId },
      action: "inventory.credit_payments.create",
      category: "inventory",
      severity: "important",
      targetType: "POSCreditPayment",
      targetId: payment._id,
      targetName: payment.paymentNumber,
      message: `Received KES ${amt.toFixed(2)} from credit customer ${payment.customerName || payment.customerPhone} (${plan.map((p) => p.receiptNumber).join(", ")})`,
    });
    res.status(201).json({ success: true, data: payment.toObject() });
  } catch (err) {
    if (claimed) await releasePaymentReference({ business, reference: claimed, sourceModel: "POSCreditPayment", sourceId: paymentId }).catch(() => {});
    next(err);
  }
};

// ─── Void a payment ──────────────────────────────────────────────────────────
// Reverses its journal (in the payment's own period while that is open) and puts what it paid back on
// the sales it cleared.
export const voidCreditPayment = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const voidReason = String(req.body?.reason || "").trim();
    if (!voidReason) throw createError(400, "Give a reason for voiding the payment");
    const existing = await POSCreditPayment.findOne({ _id: req.params.id, business }).select("status paymentDate").lean();
    if (!existing) throw createError(404, "Payment not found");
    if (existing.status === "voided") throw createError(400, "This payment is already voided");
    const reversalDate = await resolveVoidDate({ businessId: business, originalDate: existing.paymentDate });

    const { payment, touched } = await runInvTransaction(async (txn) => {
      const doc = await POSCreditPayment.findOneAndUpdate(
        { _id: req.params.id, business, status: "confirmed" },
        { $set: { status: "voided", voidedAt: new Date(), voidedBy: userId || null, voidReason } },
        { new: true, session: txn }
      );
      if (!doc) throw createError(400, "This payment is already voided");
      for (const a of doc.allocations) {
        const back = await POSSale.updateOne(
          { _id: a.sale, business, creditPaid: { $gte: round2(a.amount - EPS) } },
          { $inc: { creditPaid: -a.amount } },
          { session: txn }
        );
        if (!back.matchedCount) throw createError(409, `Receipt ${a.receiptNumber} does not show this payment — nothing was voided`);
      }
      const accountIds = await reverseCreditPaymentLedger({ businessId: business, paymentId: doc._id, userId, session: txn, reversalDate });
      return { payment: doc, touched: accountIds };
    });
    await releasePaymentReference({ business, reference: payment.reference, sourceModel: "POSCreditPayment", sourceId: payment._id }).catch(() => {});
    await refreshInvBalances(business, touched);

    logAuditEvent({
      req, company: business, actor: { id: userId },
      action: "inventory.credit_payments.void",
      category: "inventory",
      severity: "critical",
      targetType: "POSCreditPayment",
      targetId: payment._id,
      targetName: payment.paymentNumber,
      message: `Voided credit payment ${payment.paymentNumber} of KES ${Number(payment.amount).toFixed(2)}: ${voidReason}`,
    });
    res.json({ success: true, data: payment.toObject() });
  } catch (err) { next(err); }
};


// ─── Till checkout: find a credit customer as the cashier types ──────────────
// Name or phone; every customer who ever bought on credit (paid up or not), with what they owe now,
// how old the debt is and their limit, so the cashier sees it before giving more credit.
export const lookupCreditCustomers = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const q = String(req.query.q || "").trim();
    if (q.length < 2) return res.json({ success: true, data: [] });
    const [sales, limits] = await Promise.all([loadCreditSales(business), creditLimitsByKey(business)]);
    const term = q.toLowerCase();
    const digits = q.replace(/\D/g, "");
    // +254 7… typed part-way is the same as 07…
    const localDigits = digits.startsWith("254") ? `0${digits.slice(3)}` : digits;
    const now = Date.now();
    const data = summarizeCustomers(sales)
      .filter((c) => {
        if (c.customerName.toLowerCase().includes(term)) return true;
        if (digits.length < 3) return false;
        const phone = normalizePhone(c.customerPhone) || String(c.customerPhone || "").replace(/\D/g, "");
        return phone.includes(digits) || phone.includes(localDigits);
      })
      .sort((a, b) => b.balance - a.balance || String(a.customerName).localeCompare(String(b.customerName)))
      .slice(0, 8)
      .map((c) => {
        const { creditLimit, overLimit } = withLimit(c, limits);
        return {
          key: c.key, customerName: c.customerName, customerPhone: c.customerPhone,
          owes: c.balance, openSales: c.openSales, creditLimit, overLimit,
          oldestDays: c.oldestOpen ? Math.floor((now - new Date(c.oldestOpen)) / 86_400_000) : 0,
        };
      });
    res.json({ success: true, data });
  } catch (err) { next(err); }
};

// ─── Credit limit ────────────────────────────────────────────────────────────
// A number caps what the customer may owe (0 = no more credit); null / "" removes the cap.
export const setCreditLimit = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const key = cleanKey(req.body?.key);
    const raw = req.body?.creditLimit;
    const creditLimit = raw === null || raw === undefined || raw === "" ? null : round2(Number(raw));
    if (creditLimit !== null && (!Number.isFinite(creditLimit) || creditLimit < 0)) throw createError(400, "Enter a limit of zero or more, or leave it blank for no limit");
    const sales = await loadCreditSales(business, { key });
    if (!sales.length) throw createError(404, "No credit sales for this customer");
    const latest = sales[sales.length - 1];
    const before = await InvCreditCustomer.findOne({ business, key }).select("creditLimit").lean();
    const doc = await InvCreditCustomer.findOneAndUpdate(
      { business, key },
      { $set: { creditLimit, customerName: latest.customerName || "", customerPhone: latest.customerPhone || "", updatedBy: userId || null } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ).lean();
    const fmt = (v) => (v === null || v === undefined ? "no limit" : `KES ${Number(v).toFixed(2)}`);
    logAuditEvent({
      req, company: business, actor: { id: userId },
      action: "inventory.credit_customers.limit",
      category: "inventory",
      severity: "important",
      targetType: "InvCreditCustomer",
      targetId: doc._id,
      targetName: latest.customerName || latest.customerPhone,
      message: `Credit limit for ${latest.customerName || latest.customerPhone}: ${fmt(before?.creditLimit)} → ${fmt(creditLimit)}`,
    });
    res.json({ success: true, data: { key, creditLimit } });
  } catch (err) { next(err); }
};
