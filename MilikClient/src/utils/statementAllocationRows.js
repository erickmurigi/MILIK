// Turns the Statement Allocations search results into one row per document, grouped by tenant.
import { billTargetIds } from "./allocationTrace";

const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const numFmt = new Intl.NumberFormat("en-KE", { maximumFractionDigits: 2 });
export const fmtAmount = (n) => numFmt.format(round2(n));
export const fmtMonth = (d) => (d ? new Date(d).toLocaleDateString("en-KE", { month: "short", year: "numeric" }) : "—");

const CATEGORY_LABEL = {
  RENT_CHARGE: "Rent", DEPOSIT_CHARGE: "Deposit", UTILITY_CHARGE: "Utility", LATE_PENALTY_CHARGE: "Late penalty", OTHER_CHARGE: "Other charge",
};
const sentence = (text) => {
  const t = String(text || "").replace(/[_-]+/g, " ").trim().toLowerCase();
  return t ? t[0].toUpperCase() + t.slice(1) : "";
};

export const TYPE_OPTIONS = [
  { value: "all", label: "All types" },
  { value: "receipt", label: "Receipts" },
  { value: "RENT_CHARGE", label: "Rent bills" },
  { value: "DEPOSIT_CHARGE", label: "Deposit bills" },
  { value: "UTILITY_CHARGE", label: "Utility bills" },
  { value: "LATE_PENALTY_CHARGE", label: "Late penalties" },
  { value: "OTHER_CHARGE", label: "Other charges" },
  { value: "debit_note", label: "Debit notes" },
  { value: "credit_note", label: "Credit notes" },
];
export const typeOf = (tx) => (tx.type === "payment" ? "receipt" : tx.type === "invoice" ? tx.subType : tx.type);

const isClosed = (status) => ["cancelled", "reversed"].includes(status);

// What one receipt was used for: the bills it paid, and any money still held.
const buildSplits = (tx) => {
  const rows = (tx.allocations || []).map((a, i) => ({
    key: `${a.invoice || "held"}-${i}`,
    billId: a.invoice ? String(a.invoice) : "",
    billNumber: a.invoiceNumber || "",
    label: a.invoice
      ? a.priorityGroup === "debit_note" ? "Debit note" : (a.utilityType && sentence(a.utilityType)) || CATEGORY_LABEL[a.category] || "Charge"
      : a.prepaymentLabel || "Not allocated",
    // debit note lines are described as "DN00004 · Lease fee"; the number already has its own place
    description: a.invoiceNumber && a.description?.startsWith(`${a.invoiceNumber} · `) ? a.description.slice(a.invoiceNumber.length + 3) : a.description || "",
    amount: round2(a.appliedAmount),
    balanceAfter: round2(a.afterOutstanding),
  }));
  const left = round2(Number(tx.amount || 0) - rows.reduce((sum, r) => sum + r.amount, 0));
  if (left > 0.009) rows.push({ key: "left", billId: "", billNumber: "", label: "Not allocated", description: "", amount: left, balanceAfter: 0 });
  return rows;
};

const receiptRow = (tx) => {
  // An advance that has since paid a bill. The receipt's own row already counts the money.
  if (tx._historical) {
    return {
      typeLabel: "Advance", details: `${tx.description} used on ${tx._recognizedInvoiceNumber || "a bill"}`,
      splits: [], paid: round2(tx.amount), status: { label: "Already counted", tone: "muted" }, notCounted: true,
    };
  }
  const splits = buildSplits(tx);
  const unallocated = round2(splits.filter((s) => !s.billId).reduce((sum, s) => sum + s.amount, 0));
  const status = isClosed(tx.status) ? { label: sentence(tx.status), tone: "bad" }
    : tx.status === "pending" ? { label: "Not confirmed", tone: "warn" }
    : unallocated > 0.009 ? { label: `${fmtAmount(unallocated)} not allocated`, tone: "warn" }
    : { label: "Fully allocated", tone: "good" };
  const details = splits.length === 1 && splits[0].billId
    ? `${splits[0].billNumber} · ${splits[0].description || splits[0].label}`
    : splits.map((s) => `${s.label} ${fmtAmount(s.amount)}`).join(", ");
  return { typeLabel: "Receipt", details, splits, paid: round2(tx.amount), status };
};

const billRow = (tx) => {
  const amount = round2(tx.amount);
  const details = [tx.description, tx.taxAmount > 0 ? `VAT ${tx.taxRate}% ${fmtAmount(tx.taxAmount)}` : ""].filter(Boolean).join(" · ");
  if (tx.type === "credit_note") return { typeLabel: "Credit note", details, splits: [], paid: amount, status: { label: "Credited", tone: "good" } };
  const owed = tx.outstanding == null ? null : round2(tx.outstanding);
  const status = owed === 0 || (owed == null && tx.status === "paid") ? { label: "Paid", tone: "good" }
    : owed == null ? { label: sentence(tx.status), tone: "muted" }
    : owed < amount ? { label: `${fmtAmount(owed)} left`, tone: "warn" }
    : { label: "Unpaid", tone: "bad" };
  return { typeLabel: tx.type === "debit_note" ? "Debit note" : CATEGORY_LABEL[tx.subType] || "Bill", details, splits: [], billed: amount, status };
};

const monthKey = (d) => { const dt = new Date(d); return dt.getFullYear() * 12 + dt.getMonth(); };

export const buildTenantGroups = (transactions = [], { type = "all", showReversed = false } = {}) => {
  // who paid each bill, from every receipt found (not only the type on screen)
  const paidBy = new Map();
  transactions.forEach((tx) => {
    if (tx.type !== "payment" || tx._historical || isClosed(tx.status)) return;
    buildSplits(tx).forEach((s) => {
      if (!s.billId) return;
      paidBy.set(s.billId, [...(paidBy.get(s.billId) || []), { key: `${tx._id}-${s.key}`, receiptNumber: tx.refNumber, date: tx.transactionDate, amount: s.amount }]);
    });
  });

  const groups = new Map();
  transactions.forEach((tx) => {
    if (!showReversed && isClosed(tx.status)) return;
    if (type !== "all" && typeOf(tx) !== type) return;
    const key = String(tx.tenantId || `${tx.tenantName}-${tx.unitNumber}`);
    if (!groups.has(key)) {
      groups.set(key, {
        key, tenantId: tx.tenantId, tenantName: tx.tenantName || "Unknown tenant", unitNumber: tx.unitNumber, propertyName: tx.propertyName,
        balance: tx.tenantBalance == null ? null : round2(tx.tenantBalance), rows: [],
      });
    }
    const statementDate = tx.bookingDate || tx.transactionDate;
    groups.get(key).rows.push({
      key: String(tx._id), groupKey: key, tx,
      date: tx.transactionDate, number: tx.refNumber || "", reference: tx.refAlt || "",
      statementDate,
      // paid on the 15th but counted on the 1st is still the same statement: only flag another month
      movedMonth: monthKey(statementDate) !== monthKey(tx.transactionDate),
      closed: isClosed(tx.status), billed: 0, paid: 0,
      paidBy: tx.type === "payment" ? [] : billTargetIds(tx).flatMap((id) => paidBy.get(id) || []),
      ...(tx.type === "payment" ? receiptRow(tx) : billRow(tx)),
    });
  });

  return [...groups.values()]
    .map((group) => ({ ...group, rows: group.rows.sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0)) }))
    .sort((a, b) => String(a.propertyName || "").localeCompare(String(b.propertyName || "")) || a.tenantName.localeCompare(b.tenantName));
};

// Reversed receipts and used-up advances are listed for the record, never added up.
export const sumRows = (rows = []) => rows
  .filter((r) => !r.closed && !r.notCounted)
  .reduce((sum, r) => ({ billed: round2(sum.billed + r.billed), paid: round2(sum.paid + r.paid) }), { billed: 0, paid: 0 });

const splitText = (rows = []) => rows
  .filter((r) => Number(r.appliedAmount) > 0)
  .map((r) => `${r.invoiceNumber || "Not allocated"} ${fmtAmount(r.appliedAmount)}`)
  .join(", ") || "nothing";

// One line for the history list: what it was, then what it became.
export const describeChange = (log, fmtDate) => {
  const m = log?.metadata || {};
  if (log?.action === "booking_date_adjusted") {
    return [
      m.newBookingDate ? `${m.originalDate ? fmtDate(m.originalDate) : "No date"} → ${fmtDate(m.newBookingDate)}` : "",
      m.newNarration !== undefined && m.newNarration !== (m.originalNarration || "") ? `"${m.originalNarration || ""}" → "${m.newNarration}"` : "",
    ].filter(Boolean).join(" · ");
  }
  if (log?.action === "prepayment_recognized") return `${fmtAmount(m.amount)} held since ${fmtDate(m.heldSince)} → ${m.invoiceNumber || "a bill"}`;
  return `${splitText(m.previousAllocations)} → ${splitText(m.newAllocations)}`;
};
