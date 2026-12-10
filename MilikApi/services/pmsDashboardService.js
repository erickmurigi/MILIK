import mongoose from "mongoose";
import { getInvoiceDueDateSettings } from "./invoiceDueDateSettingsService.js";
import Tenant from "../models/Tenant.js";
import RentPayment from "../models/RentPayment.js";
import Maintenance from "../models/Maintenance.js";
import Unit from "../models/Unit.js";
import Property from "../models/Property.js";
import TenantInvoice from "../models/TenantInvoice.js";
import TenantInvoiceNote from "../models/TenantInvoiceNote.js";
import PaymentVoucher from "../models/PaymentVoucher.js";
import ProcessedStatement from "../models/ProcessedStatement.js";
import ExpenseProperty from "../models/ExpenseProperty.js";
import Lease from "../models/Lease.js";

// Every figure on the PMS dashboard is defined here, once. Where a figure links to a list page, that
// page filters by the same match, so the number clicked and the rows shown always agree.

const TZ = "Africa/Nairobi";
const EAT_OFFSET_MS = 3 * 60 * 60 * 1000;
const DAY_MS = 86_400_000;
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

const kenyaParts = (date) => {
  const d = new Date(new Date(date).getTime() + EAT_OFFSET_MS);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth(), day: d.getUTCDate() };
};
const kenyaMidnight = (year, month, day = 1) => new Date(Date.UTC(year, month, day) - EAT_OFFSET_MS);
const startOfTodayKenya = () => {
  const { year, month, day } = kenyaParts(new Date());
  return kenyaMidnight(year, month, day);
};

// ── Shared definitions (also used by the list pages the dashboard links to) ──────────────────────

/** Unpaid invoices whose due date, plus the company's grace days, has fully passed. Due today is not overdue. */
export const getOverdueInvoiceMatch = async (business) => {
  const { graceDaysBeforeOverdue } = await getInvoiceDueDateSettings(business);
  return {
    status: { $in: ["pending", "partially_paid"] },
    dueDate: { $lt: new Date(startOfTodayKenya().getTime() - graceDaysBeforeOverdue * DAY_MS) },
  };
};

/** Receipts that still need action: not confirmed yet, or their posting to the ledger didn't go through. */
export const UNPOSTED_RECEIPT_MATCH = {
  isCancelled: { $ne: true },
  isReversed: { $ne: true },
  $and: [{ $or: [{ isConfirmed: { $ne: true } }, { postingStatus: { $in: ["unposted", "failed"] } }] }],
};

/** Landlord statements with money still owed to the landlord. */
export const OUTSTANDING_STATEMENT_MATCH = {
  status: { $in: ["unpaid", "part_paid"] },
  isNegativeStatement: { $ne: true },
};

// ── Query pieces ─────────────────────────────────────────────────────────────────────────────────

// Opening balances brought into Milik are not billing or cash of the month they were entered in.
export const NOT_OPENING_BALANCE = {
  "metadata.isTakeOnBalance": { $ne: true },
  "metadata.sourceTransactionType": { $nin: ["tenant_take_on_balance", "tenant_opening_balance", "opening_balance"] },
};
const LIVE_INVOICE = { status: { $nin: ["cancelled", "reversed"] } };
const billDate = { $ifNull: ["$bookingDate", "$invoiceDate"] };
const monthOf = (date) => ({ $subtract: [{ $month: { date, timezone: TZ } }, 1] });
const yearMonth = (date) => ({ $dateToString: { date, format: "%Y-%m", timezone: TZ } });
const billedWithin = (range) => ({
  category: { $ne: "DEPOSIT_CHARGE" },
  ...LIVE_INVOICE,
  ...NOT_OPENING_BALANCE,
  $or: [{ bookingDate: range }, { bookingDate: null, invoiceDate: range }],
});

// `outstanding` is the balance kept in step by every receipt/credit note; older rows may not have it yet.
export const outstandingExpr = {
  $cond: [{ $eq: ["$status", "paid"] }, 0, { $max: [0, { $ifNull: ["$outstanding", "$amount"] }] }],
};

const isDepositRow = { $or: [{ $eq: ["$$row.category", "DEPOSIT_CHARGE"] }, { $eq: ["$$row.priorityGroup", "deposit"] }] };
const sumAllocations = (cond) => ({
  $sum: {
    $map: {
      input: { $filter: { input: { $ifNull: ["$allocations", []] }, as: "row", cond } },
      as: "row",
      in: { $ifNull: ["$$row.appliedAmount", 0] },
    },
  },
});

const months = () => Array(12).fill(0);

// A note is either a single charge or a list of lines; this gives its charges as `items` either way.
const unwindNoteItems = [
  {
    $project: {
      items: {
        $cond: [{ $gt: [{ $size: { $ifNull: ["$lines", []] } }, 0] }, "$lines", [{ sourceInvoice: "$sourceInvoice", amount: "$amount" }]],
      },
    },
  },
  { $unwind: "$items" },
];
const LIVE_NOTE = { status: { $nin: ["draft", "cancelled", "reversed"] } };

/** What receipts and credit notes have taken off bills that have no stored balance. */
export const loadSettledAmounts = async (business, ids) => {
  const settled = new Map();
  if (!ids.length) return settled;
  const receipts = RentPayment.aggregate([
    {
      $match: {
        business, isConfirmed: true, isCancelled: { $ne: true }, isReversed: { $ne: true }, reversalOf: null,
        "allocations.invoice": { $in: ids },
      },
    },
    { $unwind: "$allocations" },
    { $match: { "allocations.invoice": { $in: ids } } },
    { $group: { _id: "$allocations.invoice", amount: { $sum: "$allocations.appliedAmount" } } },
  ]);
  const credits = TenantInvoiceNote.aggregate([
    { $match: { business, noteType: "CREDIT_NOTE", ...LIVE_NOTE } },
    ...unwindNoteItems,
    { $match: { "items.sourceInvoice": { $in: ids } } },
    { $group: { _id: "$items.sourceInvoice", amount: { $sum: "$items.amount" } } },
  ]);
  (await Promise.all([receipts, credits])).flat().forEach((r) => settled.set(String(r._id), (settled.get(String(r._id)) || 0) + r.amount));
  return settled;
};

// A multi-line debit note is several charges, each with its own balance.
export const chargesOfNote = (note) =>
  note.lines?.length
    ? note.lines.map((line) => ({ ...note, _id: line._id, amount: line.amount, category: line.category, outstanding: null }))
    : [note];

/** What tenants owe today (every unpaid invoice and debit note), and how much of it is past due. */
export const getTenantArrears = async (businessId) => {
  const business = new mongoose.Types.ObjectId(String(businessId));
  const unpaid = { business, status: { $in: ["pending", "partially_paid"] } };
  const pastDue = (await getOverdueInvoiceMatch(business)).dueDate.$lt;
  const [[invoices], unsynced, notes] = await Promise.all([
    TenantInvoice.aggregate([
      { $match: unpaid },
      {
        $group: {
          _id: null,
          total: { $sum: outstandingExpr },
          overdue: { $sum: { $cond: [{ $and: [{ $gt: ["$dueDate", null] }, { $lt: ["$dueDate", pastDue] }] }, outstandingExpr, 0] } },
        },
      },
    ]),
    TenantInvoice.find({ ...unpaid, outstanding: null }).select("amount dueDate").lean(),
    TenantInvoiceNote.find({ business, noteType: "DEBIT_NOTE", status: { $nin: ["paid", ...LIVE_NOTE.status.$nin] } })
      .select("amount noteDate outstanding lines._id lines.amount").lean(),
  ]);
  const charges = notes.flatMap(chargesOfNote);
  const settled = await loadSettledAmounts(business, [...unsynced, ...charges.filter((c) => c.outstanding == null)].map((d) => d._id));
  const settledOf = (doc) => Math.min(Number(doc.amount || 0), settled.get(String(doc._id)) || 0);

  let total = Number(invoices?.total || 0);
  let overdue = Number(invoices?.overdue || 0);
  const add = (amount, due) => {
    total += amount;
    if (due && new Date(due) < pastDue) overdue += amount;
  };
  unsynced.forEach((invoice) => add(-settledOf(invoice), invoice.dueDate));
  charges.forEach((c) => add(Math.max(0, c.outstanding ?? c.amount - settledOf(c)), c.noteDate));
  return { total: Math.max(0, round2(total)), overdue: Math.max(0, round2(overdue)) };
};

// ── Occupancy ────────────────────────────────────────────────────────────────────────────────────

// Same rules as the Availability page (Vacants.jsx).
const classifyUnit = (unit, occupiedIds, repairIds) => {
  const id = String(unit._id);
  if (unit.status === "owner_occupied" || unit.status === "maintenance" || unit.status === "reserved") return unit.status;
  if (occupiedIds.has(id) || unit.status === "occupied" || unit.isVacant === false) return "occupied";
  return repairIds.has(id) ? "maintenance" : "vacant";
};

// ── Summary ──────────────────────────────────────────────────────────────────────────────────────

/** @param propertyIds null = whole company; otherwise only these properties (Field Officer zones). */
export const buildPmsDashboard = async ({ businessId, year: requestedYear, propertyIds = null }) => {
  const business = new mongoose.Types.ObjectId(String(businessId));
  const today = startOfTodayKenya();
  const now = kenyaParts(new Date());
  const year = Number(requestedYear) >= 2000 && Number(requestedYear) <= now.year ? Number(requestedYear) : now.year;
  const inYear = { $gte: kenyaMidnight(year, 0), $lt: kenyaMidnight(year + 1, 0) };

  const byProperty = propertyIds ? { property: { $in: propertyIds } } : {};
  const [allUnits, overdueMatch, dueSettings] = await Promise.all([
    Unit.find({ business, ...byProperty }).select("property status isVacant").lean(),
    getOverdueInvoiceMatch(business),
    getInvoiceDueDateSettings(business),
  ]);
  const units = allUnits.filter((unit) => unit.status !== "archived");
  // Archived units still carry past receipts, so the zone limit is taken from all units
  const byUnit = propertyIds ? { unit: { $in: allUnits.map((unit) => unit._id) } } : {};

  const liveReceipt = {
    business,
    ...byUnit,
    ledgerType: "receipts",
    isConfirmed: true,
    isCancelled: { $ne: true },
    isReversed: { $ne: true },
    reversalOf: null,
    postingStatus: { $nin: ["reversed", "failed"] },
    // A deposit set against an invoice, or an opening credit, is not new money coming in
    paymentMethod: { $ne: "deposit_applied" },
    ...NOT_OPENING_BALANCE,
  };
  const unpaid = { business, ...byProperty, status: { $in: ["pending", "partially_paid"] } };

  const [
    properties, tenants, repairs, billedRows, creditRows, debitNotes, unsynced, receiptRows, expenseRows,
    outstandingRows, overdueInvoiceCount, unpostedReceiptCount, leasesExpiringSoonCount, pendingMaintenance,
    draftVoucherCount, statementRows, firstBill, recentReceipts, recentTenants, recentMoveOuts, recentRepairs,
  ] = await Promise.all([
    Property.find({ business, status: "active", ...(propertyIds ? { _id: { $in: propertyIds } } : {}) })
      .select("propertyName propertyCode").lean(),
    Tenant.find({ business, ...byUnit, status: { $nin: ["terminated", "moved_out", "inactive", "evicted"] } })
      .select("unit additionalUnits").lean(),
    Maintenance.distinct("unit", { business, ...byUnit, status: { $in: ["pending", "in_progress"] } }),
    TenantInvoice.aggregate([
      { $match: { business, ...byProperty, ...billedWithin(inYear) } },
      { $group: { _id: { month: monthOf(billDate), property: "$property" }, billed: { $sum: "$amount" }, due: { $sum: outstandingExpr } } },
    ]),
    // Credit notes reduce the bill they were raised against, in that bill's own month
    TenantInvoiceNote.aggregate([
      { $match: { business, ...byProperty, noteType: "CREDIT_NOTE", ...LIVE_NOTE } },
      ...unwindNoteItems,
      {
        $lookup: {
          from: TenantInvoice.collection.name,
          localField: "items.sourceInvoice",
          foreignField: "_id",
          pipeline: [{ $match: billedWithin(inYear) }, { $project: { property: 1, date: billDate } }],
          as: "bill",
        },
      },
      { $unwind: "$bill" },
      { $group: { _id: { month: monthOf("$bill.date"), property: "$bill.property" }, credited: { $sum: "$items.amount" } } },
    ]),
    TenantInvoiceNote.find({ business, ...byProperty, noteType: "DEBIT_NOTE", ...LIVE_NOTE })
      .select("property category amount noteDate bookingDate outstanding status lines._id lines.amount lines.category").lean(),
    TenantInvoice.find({ ...unpaid, outstanding: null }).select("property category amount bookingDate invoiceDate metadata").lean(),
    RentPayment.aggregate([
      { $match: { ...liveReceipt, paymentDate: inYear } },
      {
        $project: {
          month: monthOf("$paymentDate"),
          amount: 1,
          deposit: {
            $min: ["$amount", {
              $add: [
                sumAllocations(isDepositRow),
                // a deposit receipt's unallocated part is still deposit money
                { $cond: [{ $eq: ["$paymentType", "deposit"] }, { $max: [0, { $subtract: ["$amount", sumAllocations(true)] }] }, 0] },
              ],
            }],
          },
          arrears: sumAllocations({
            $and: [
              { $not: [isDepositRow] },
              { $ne: [{ $ifNull: ["$$row.invoice", null] }, null] },
              { $ne: [{ $ifNull: ["$$row.invoiceDate", null] }, null] },
              { $lt: [yearMonth("$$row.invoiceDate"), yearMonth("$paymentDate")] },
            ],
          }),
        },
      },
      { $group: { _id: "$month", amount: { $sum: "$amount" }, deposit: { $sum: "$deposit" }, arrears: { $sum: "$arrears" } } },
    ]),
    ExpenseProperty.aggregate([
      { $match: { business, ...byProperty, date: inYear } },
      { $group: { _id: monthOf("$date"), total: { $sum: "$amount" } } },
    ]),
    TenantInvoice.aggregate([{ $match: unpaid }, { $group: { _id: null, total: { $sum: outstandingExpr } } }]),
    TenantInvoice.countDocuments({ business, ...byProperty, ...overdueMatch }),
    RentPayment.countDocuments({ business, ...byUnit, ledgerType: "receipts", reversalOf: null, ...UNPOSTED_RECEIPT_MATCH }),
    // Includes agreements already past their end date but still active — they need renewing too
    Lease.countDocuments({ business, ...byUnit, status: "active", endDate: { $ne: null, $lt: new Date(today.getTime() + 31 * DAY_MS) } }),
    Maintenance.countDocuments({ business, ...byUnit, status: "pending" }),
    PaymentVoucher.countDocuments({ business, ...byProperty, status: "draft" }),
    ProcessedStatement.aggregate([
      { $match: { business, ...byProperty, ...OUTSTANDING_STATEMENT_MATCH } },
      { $group: { _id: null, count: { $sum: 1 }, total: { $sum: { $max: [0, { $ifNull: ["$balanceDue", 0] }] } } } },
    ]),
    TenantInvoice.aggregate([{ $match: { business } }, { $group: { _id: null, date: { $min: "$invoiceDate" } } }]),
    // Newest recorded; the one-year window keeps the search on the payment-date index
    RentPayment.find({ ...liveReceipt, paymentDate: { $gte: new Date(today.getTime() - 365 * DAY_MS) } }).sort({ createdAt: -1 }).limit(10)
      .select("receiptNumber amount createdAt tenant unit").populate("tenant", "name").populate("unit", "unitNumber").lean(),
    Tenant.find({ business, ...byUnit }).sort({ createdAt: -1 }).limit(5)
      .select("name createdAt unit").populate("unit", "unitNumber").lean(),
    Tenant.find({ business, ...byUnit, status: { $in: ["terminated", "moved_out"] }, terminationDate: { $ne: null, $lte: new Date() } })
      .sort({ terminationDate: -1 }).limit(5).select("name terminationDate unit").populate("unit", "unitNumber").lean(),
    Maintenance.find({ business, ...byUnit }).sort({ createdAt: -1 }).limit(5)
      .select("title createdAt unit").populate("unit", "unitNumber").lean(),
  ]);

  // ── Billing: [month][property] ──
  const perProperty = new Map();
  const statsFor = (propertyId) => {
    const key = String(propertyId);
    if (!perProperty.has(key)) perProperty.set(key, { billed: months(), due: months() });
    return perProperty.get(key);
  };
  const addBill = (propertyId, month, billed, due) => {
    const stats = statsFor(propertyId);
    stats.billed[month] += billed;
    stats.due[month] += due;
  };
  billedRows.forEach((r) => addBill(r._id.property, r._id.month, r.billed, r.due));
  creditRows.forEach((r) => addBill(r._id.property, r._id.month, -r.credited, 0));

  // Multi-line debit notes and some older invoices carry no stored balance: work it out
  const noteItems = debitNotes.flatMap(chargesOfNote);
  const missingBalance = [...unsynced, ...noteItems.filter((n) => n.outstanding == null && n.status !== "paid")];
  const settled = await loadSettledAmounts(business, missingBalance.map((d) => d._id));
  const settledOf = (doc) => Math.min(Number(doc.amount || 0), settled.get(String(doc._id)) || 0);

  let outstandingArrears = Number(outstandingRows[0]?.total || 0);
  unsynced.forEach((invoice) => {
    const off = settledOf(invoice);
    if (!off) return;
    outstandingArrears -= off;
    const at = kenyaParts(invoice.bookingDate || invoice.invoiceDate);
    const openingBalance = invoice.metadata?.isTakeOnBalance || /opening_balance|take_on/.test(invoice.metadata?.sourceTransactionType || "");
    if (at.year === year && invoice.category !== "DEPOSIT_CHARGE" && !openingBalance) addBill(invoice.property, at.month, 0, -off);
  });
  noteItems.forEach((note) => {
    const due = note.status === "paid" ? 0 : Math.max(0, note.outstanding ?? note.amount - settledOf(note));
    outstandingArrears += due;
    const at = kenyaParts(note.bookingDate || note.noteDate);
    if (at.year === year && note.category !== "DEPOSIT_CHARGE") addBill(note.property, at.month, note.amount, due);
  });

  // ── Receipts ──
  const collectedByMonth = months();
  const depositsByMonth = months();
  const arrearsRecoveredByMonth = months();
  receiptRows.forEach((r) => {
    collectedByMonth[r._id] = round2(r.amount - r.deposit);
    depositsByMonth[r._id] = round2(r.deposit);
    arrearsRecoveredByMonth[r._id] = round2(r.arrears);
  });
  const expensesByMonth = months();
  expenseRows.forEach((r) => { expensesByMonth[r._id] = round2(r.total); });

  // ── Units ──
  const occupiedIds = new Set(tenants.flatMap((t) => [t.unit, ...(t.additionalUnits || [])]).filter(Boolean).map(String));
  const repairIds = new Set(repairs.filter(Boolean).map(String));
  const emptyCount = () => ({ total: 0, rentable: 0, occupied: 0, vacant: 0 });
  const totals = emptyCount();
  const unitsByProperty = new Map();
  units.forEach((unit) => {
    const key = String(unit.property);
    if (!unitsByProperty.has(key)) unitsByProperty.set(key, emptyCount());
    const state = classifyUnit(unit, occupiedIds, repairIds);
    [totals, unitsByProperty.get(key)].forEach((c) => {
      c.total += 1;
      if (state !== "owner_occupied") c.rentable += 1;
      if (state === "occupied" || state === "vacant") c[state] += 1;
    });
  });
  const occupancy = (c) => (c.rentable > 0 ? (c.occupied / c.rentable) * 100 : 0);

  const billedByMonth = months();
  const paidByMonth = months();
  const paidOf = (stats, m) => Math.max(0, round2(stats.billed[m] - stats.due[m]));
  perProperty.forEach((stats) => {
    for (let m = 0; m < 12; m += 1) {
      billedByMonth[m] = round2(billedByMonth[m] + stats.billed[m]);
      paidByMonth[m] = round2(paidByMonth[m] + paidOf(stats, m));
    }
  });

  const event = (type, doc, time, extra = {}) => ({
    id: `${type}-${doc._id}`, type, refId: String(doc._id), time, unit: doc.unit?.unitNumber || "", ...extra,
  });
  const activity = [
    ...recentReceipts.map((r) => event("receipt", r, r.createdAt, { name: r.tenant?.name || "", number: r.receiptNumber || "", amount: r.amount })),
    ...recentTenants.map((t) => event("moveIn", t, t.createdAt, { name: t.name })),
    ...recentMoveOuts.map((t) => event("moveOut", t, t.terminationDate, { name: t.name })),
    ...recentRepairs.map((m) => event("maintenance", m, m.createdAt, { name: m.title || "" })),
  ].sort((a, b) => new Date(b.time) - new Date(a.time)).slice(0, 20);

  const firstYear = firstBill[0]?.date ? kenyaParts(firstBill[0].date).year : now.year;

  return {
    year,
    currentYear: now.year,
    currentMonth: now.month,
    // Has this month's rent fallen due yet (company due day plus grace days)? Until then low collection is normal
    currentMonthDue: now.day > dueSettings.defaultDueDay + dueSettings.graceDaysBeforeOverdue,
    firstYear: Math.min(now.year, Math.max(firstYear, now.year - 15)),

    totalProperties: properties.length,
    totalUnits: totals.total,
    occupiedUnits: totals.occupied,
    vacantUnits: totals.vacant,
    occupancyRate: occupancy(totals),

    billedByMonth,
    paidByMonth,
    collectedByMonth,
    arrearsRecoveredByMonth,
    depositsByMonth,
    expensesByMonth,
    collectedThisMonth: year === now.year ? collectedByMonth[now.month] : undefined,
    outstandingArrears: Math.max(0, round2(outstandingArrears)),
    totalLandlordPayable: round2(statementRows[0]?.total),

    overdueInvoiceCount,
    unpostedReceiptCount,
    leasesExpiringSoonCount,
    pendingMaintenance,
    draftVoucherCount,
    pendingStatementCount: statementRows[0]?.count || 0,

    properties: properties.map((p) => {
      const counts = unitsByProperty.get(String(p._id)) || emptyCount();
      const stats = perProperty.get(String(p._id)) || { billed: months(), due: months() };
      return {
        id: String(p._id),
        name: p.propertyName || "Unnamed",
        code: p.propertyCode || "",
        totalUnits: counts.total,
        occupiedUnits: counts.occupied,
        vacantUnits: counts.vacant,
        occupancyRate: occupancy(counts),
        billedByMonth: stats.billed.map(round2),
        paidByMonth: stats.billed.map((_, m) => paidOf(stats, m)),
      };
    }),
    activity,
  };
};
