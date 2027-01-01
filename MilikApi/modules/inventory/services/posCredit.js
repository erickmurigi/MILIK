// Credit customers at the till. There is no customer record: a credit sale carries the name and phone
// typed at the till, so a customer is everyone sharing a phone number (or, with no phone, the same name).
// What a credit sale still owes = its credit part − credit taken off by returns − payments applied.
import mongoose from "mongoose";
import POSSale from "../models/POSSale.js";
import POSReturn from "../models/POSReturn.js";
import InvCreditCustomer from "../models/InvCreditCustomer.js";
import { round2 } from "../../../utils/math.js";

const oid = (v) => new mongoose.Types.ObjectId(String(v));

/** 0712 345 678, +254712345678 and 254712345678 are the same phone. */
export const normalizePhone = (phone) => {
  let d = String(phone || "").replace(/\D/g, "");
  if (d.startsWith("254") && d.length === 12) d = `0${d.slice(3)}`;
  else if (d.length === 9 && /^[17]/.test(d)) d = `0${d}`;
  return d.length >= 9 ? d : "";
};

export const customerKeyOf = ({ customerName, customerPhone }) => {
  const phone = normalizePhone(customerPhone);
  if (phone) return `p:${phone}`;
  const name = String(customerName || "").trim().toLowerCase().replace(/\s+/g, " ");
  return name ? `n:${name}` : "";
};

/** Narrows the query for a name key; phones are typed many ways (spaces, +254), so they're matched in code. */
const saleFilterFor = (key) => {
  if (key.startsWith("p:")) return {};
  const name = key.slice(2).replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+");
  return { customerName: { $regex: `^\\s*${name}\\s*$`, $options: "i" } };
};

export const creditOnSale = (sale) => round2((sale.payments || []).filter((p) => p.method === "credit").reduce((s, p) => s + Number(p.amount || 0), 0));

/** Credit taken off each sale by returns, as Map(saleId → amount). Pass the transaction to read inside it. */
export const creditReturnedBySale = async (business, saleIds, session = null) => {
  if (!saleIds.length) return new Map();
  const rows = await POSReturn.aggregate([
    { $match: { business: oid(business), sale: { $in: saleIds.map(oid) }, "refunds.method": "credit" } },
    { $unwind: "$refunds" },
    { $match: { "refunds.method": "credit" } },
    { $group: { _id: "$sale", amount: { $sum: "$refunds.amount" } } },
  ]).session(session);
  return new Map(rows.map((r) => [String(r._id), round2(r.amount)]));
};

/**
 * The business's completed credit sales with what each still owes, oldest first. `key` narrows to one
 * customer. Each row: { _id, receiptNumber, createdAt, customerName, customerPhone, key, credit,
 * returned, paid, balance }.
 */
export const loadCreditSales = async (business, { key = "", session = null } = {}) => {
  const filter = { business: oid(business), "payments.method": "credit", status: "completed", ...(key ? saleFilterFor(key) : {}) };
  const sales = await POSSale.find(filter)
    .select("receiptNumber createdAt customerName customerPhone payments creditPaid grandTotal location")
    .sort({ createdAt: 1, _id: 1 })
    .session(session)
    .lean();
  const rows = sales
    .map((s) => ({ ...s, key: customerKeyOf(s) }))
    .filter((s) => s.key && (!key || s.key === key));
  const returned = await creditReturnedBySale(business, rows.map((s) => s._id), session);
  return rows.map((s) => {
    const credit = creditOnSale(s);
    const back = returned.get(String(s._id)) || 0;
    const paid = round2(s.creditPaid || 0);
    return {
      _id: s._id, receiptNumber: s.receiptNumber, createdAt: s.createdAt, location: s.location,
      customerName: s.customerName, customerPhone: s.customerPhone, key: s.key, grandTotal: s.grandTotal,
      credit, returned: back, paid, balance: round2(credit - back - paid),
    };
  });
};

const AGE_BUCKETS = [
  { key: "current", maxDays: 30 },
  { key: "d31_60", maxDays: 60 },
  { key: "d61_90", maxDays: 90 },
  { key: "over90", maxDays: Infinity },
];

/** One row per customer: name (latest used), phone, totals, balance and its age (from each sale's date). */
export const summarizeCustomers = (sales, now = new Date()) => {
  const byKey = new Map();
  for (const s of sales) {
    let c = byKey.get(s.key);
    if (!c) {
      c = { key: s.key, customerName: "", customerPhone: "", sales: 0, openSales: 0, credit: 0, returned: 0, paid: 0, balance: 0,
        oldestOpen: null, lastSaleAt: null, aging: { current: 0, d31_60: 0, d61_90: 0, over90: 0 } };
      byKey.set(s.key, c);
    }
    c.customerName = s.customerName || c.customerName; // oldest first, so the latest name wins
    c.customerPhone = s.customerPhone || c.customerPhone;
    c.sales += 1;
    c.credit = round2(c.credit + s.credit);
    c.returned = round2(c.returned + s.returned);
    c.paid = round2(c.paid + s.paid);
    c.balance = round2(c.balance + s.balance);
    c.lastSaleAt = s.createdAt;
    if (s.balance > 0.009) {
      c.openSales += 1;
      if (!c.oldestOpen) c.oldestOpen = s.createdAt;
      const days = Math.floor((now - new Date(s.createdAt)) / 86_400_000);
      const bucket = AGE_BUCKETS.find((b) => days <= b.maxDays).key;
      c.aging[bucket] = round2(c.aging[bucket] + s.balance);
    }
  }
  return [...byKey.values()];
};

/** Credit limits by customer key, as Map(key → limit). Only customers with a limit set are in it. */
export const creditLimitsByKey = async (business, keys = null) => {
  const rows = await InvCreditCustomer.find({ business: oid(business), creditLimit: { $ne: null }, ...(keys ? { key: { $in: keys } } : {}) })
    .select("key creditLimit").lean();
  return new Map(rows.map((r) => [r.key, round2(r.creditLimit)]));
};

/** What one customer owes now and their limit (null = none): used by the till before a credit sale. */
export const creditPosition = async (business, key, { session = null } = {}) => {
  const [sales, limits] = await Promise.all([loadCreditSales(business, { key, session }), creditLimitsByKey(business, [key])]);
  const [c] = summarizeCustomers(sales);
  return { owes: round2(c?.balance || 0), openSales: c?.openSales || 0, oldestOpen: c?.oldestOpen || null, creditLimit: limits.has(key) ? limits.get(key) : null };
};
