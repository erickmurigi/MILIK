import mongoose from "mongoose";
import RentPayment from "../../models/RentPayment.js";
import TenantInvoice from "../../models/TenantInvoice.js";
import TenantInvoiceNote from "../../models/TenantInvoiceNote.js";
import AuditLog from "../../models/AuditLog.js";
import Tenant from "../../models/Tenant.js";
import Unit from "../../models/Unit.js";
import { recomputeTenantFinancialState, computeTenantInvoiceSnapshots } from "../propertyController/tenantInvoices.js";
import { escapeRegex } from "../../utils/escapeRegex.js";
import { logAuditEvent } from "../../utils/auditLogger.js";
import { round2 } from "../../utils/math.js";

const isAdmin = (u) => Boolean(u?.isSystemAdmin || u?.superAdminAccess);
const isOid = (id) => mongoose.Types.ObjectId.isValid(id);

const CATEGORY_TO_SUMMARY_KEY = {
  RENT_CHARGE: "rent",
  DEPOSIT_CHARGE: "deposit",
  UTILITY_CHARGE: "utility",
  LATE_PENALTY_CHARGE: "latePenalty",
  OTHER_CHARGE: "other",
  DEBIT_NOTE: "debitNote",
};

function rebuildAllocationSummary(allocations = []) {
  const s = { rent: 0, deposit: 0, utility: 0, latePenalty: 0, debitNote: 0, other: 0, unapplied: 0 };
  for (const a of allocations) {
    let key;
    if (!a.invoice) {
      key = "unapplied";
    } else if (a.priorityGroup === "debit_note") {
      // Debit notes store their real charge category (e.g. UTILITY_CHARGE), not "DEBIT_NOTE",
      // so CATEGORY_TO_SUMMARY_KEY would misroute them to "utility". Use priorityGroup instead.
      key = "debitNote";
    } else {
      key = CATEGORY_TO_SUMMARY_KEY[a.category] || "other";
    }
    s[key] = round2(s[key] + Number(a.appliedAmount || 0));
  }
  return s;
}

// Formalizes implicit FIFO allocations (computed by buildLegacyReceiptAllocations) into
// persistent RentPayment.allocations[] records. Only writes if the receipt currently has
// NO formal allocations — never overwrites manual or admin-reallocated records.
async function autoAllocateLegacyReceipts({ businessId, tenantId, snapshotBundle }) {
  const { receiptAllocations = [] } = snapshotBundle;

  // Only process receipts whose rows came from legacy implicit matching (no formal records)
  const toWrite = receiptAllocations.filter(
    (ra) => ra.rows.length > 0 && ra.rows.every((r) => r.source === "legacy_payment_type")
  );
  if (toWrite.length === 0) return 0;

  const bIdObj = new mongoose.Types.ObjectId(businessId);
  const bulkOps = toWrite.map(({ receiptId, rows }) => {
    const allocations = rows
      .filter((r) => r.invoice)
      .map((r) => ({
        invoice: new mongoose.Types.ObjectId(r.invoice),
        invoiceNumber: r.invoiceNumber || "",
        category: r.category || "",
        priorityGroup: r.priorityGroup || "",
        appliedAmount: round2(Number(r.appliedAmount || 0)),
        beforeOutstanding: round2(Number(r.beforeOutstanding || 0)),
        afterOutstanding: round2(Number(r.afterOutstanding || 0)),
        invoiceDate: r.invoiceDate || null,
        dueDate: r.dueDate || null,
        description: r.description || "",
        utilityType: r.utilityType || undefined,
        metadata: { autoAllocated: true, utilityType: r.utilityType || undefined },
      }));
    const allocationSummary = rebuildAllocationSummary(allocations);
    return {
      updateOne: {
        filter: {
          _id: new mongoose.Types.ObjectId(receiptId),
          business: bIdObj,
          // Guard: only write if no formal allocations exist yet
          $or: [{ allocations: { $exists: false } }, { "allocations.0": { $exists: false } }],
        },
        update: { $set: { allocations, allocationSummary } },
      },
    };
  });

  const result = await RentPayment.bulkWrite(bulkOps, { ordered: false });
  return result.modifiedCount || 0;
}

function getBizId(req) {
  return String(req.headers?.["x-active-company-id"] || req.query?.business || req.body?.business || "");
}

const POPULATE_UNIT = { path: "unit", select: "unitNumber property", populate: { path: "property", select: "propertyName" } };
const POPULATE_TENANT = { path: "tenant", select: "name tenantCode balance" };

function shapePayment(p) {
  const receiptNum = p.receiptNumber || null;
  const refNum = p.referenceNumber || null;
  return {
    _id: p._id, type: "payment",
    refNumber: receiptNum || refNum,
    // Show bank/payment ref separately if it differs from receipt number
    refAlt: (receiptNum && refNum && receiptNum !== refNum) ? refNum : null,
    tenantName: p.tenant?.name || "-", tenantId: p.tenant?._id, tenantBalance: p.tenant?.balance,
    unitNumber: p.unit?.unitNumber || "-", propertyName: p.unit?.property?.propertyName || "-",
    amount: p.amount, transactionDate: p.paymentDate,
    bookingDate: p.bookingDate || null,
    effectiveDate: p.bookingDate || p.paymentDate,
    status: p.isCancelled ? "cancelled" : p.isReversed ? "reversed" : p.isConfirmed ? "confirmed" : "pending",
    description: p.description || "",
    subType: p.paymentType, allocationSummary: p.allocationSummary, allocations: p.allocations,
    // what the shared reallocation window needs to open this receipt
    receipt: { _id: p._id, amount: p.amount, isConfirmed: p.isConfirmed, postingStatus: p.postingStatus, paymentDate: p.paymentDate, paymentMethod: p.paymentMethod, referenceNumber: refNum, receiptNumber: receiptNum },
  };
}

function shapeInvoice(i) {
  const tax = i.taxSnapshot || {};
  return {
    _id: i._id, type: "invoice",
    refNumber: i.invoiceNumber, tenantName: i.tenant?.name || "-", tenantId: i.tenant?._id, tenantBalance: i.tenant?.balance,
    unitNumber: i.unit?.unitNumber || "-", propertyName: i.unit?.property?.propertyName || "-",
    amount: i.amount, transactionDate: i.invoiceDate,
    bookingDate: i.bookingDate || null, effectiveDate: i.bookingDate || i.invoiceDate,
    status: i.status, subType: i.category, outstanding: i.outstanding,
    description: i.description || "",
    taxAmount: tax.isTaxable ? (tax.taxAmount || 0) : 0,
    taxRate: tax.isTaxable ? (tax.taxRate || 0) : 0,
    taxMode: tax.isTaxable ? (tax.taxMode || "exclusive") : null,
  };
}

function shapeNote(n) {
  return {
    _id: n._id, type: n.noteType === "CREDIT_NOTE" ? "credit_note" : "debit_note",
    refNumber: n.noteNumber, tenantName: n.tenant?.name || "-", tenantId: n.tenant?._id, tenantBalance: n.tenant?.balance,
    unitNumber: n.unit?.unitNumber || "-", propertyName: n.unit?.property?.propertyName || "-",
    amount: n.amount, transactionDate: n.noteDate,
    bookingDate: n.bookingDate || null, effectiveDate: n.bookingDate || n.noteDate,
    status: n.status, subType: n.category, outstanding: n.outstanding,
    lines: (n.lines || []).map((line) => ({ _id: line._id })), // receipts pay a note through its lines
    description: n.description || "",
  };
}

// autoApplyPrepayments (rentPayment.js) removes a held prepayment's placeholder allocation
// row the moment it recognizes it against a real invoice — the live receipt.allocations
// array only ever shows the CURRENT state, never the "it used to be a held credit" fact.
// The prepayment_recognized AuditLog entry it writes is the only surviving record of that
// held state; reshape it back into the same transaction shape searchTransactions already
// returns so it renders as its own historical ledger row, purely for visibility — its
// amount must never be summed into totals since the live recognized row already counts it.
function shapePrepaymentHistory(log, receipt) {
  if (!receipt) return null;
  const m = log.metadata || {};
  const receiptNum = receipt.receiptNumber || null;
  const refNum = receipt.referenceNumber || null;
  return {
    _id: `hist-${log._id}`,
    type: "payment",
    refNumber: receiptNum || refNum,
    refAlt: (receiptNum && refNum && receiptNum !== refNum) ? refNum : null,
    tenantName: receipt.tenant?.name || "-", tenantId: receipt.tenant?._id, tenantBalance: receipt.tenant?.balance,
    unitNumber: receipt.unit?.unitNumber || "-", propertyName: receipt.unit?.property?.propertyName || "-",
    amount: m.amount, transactionDate: m.heldSince,
    bookingDate: m.heldSince, effectiveDate: m.heldSince,
    status: "recognized",
    description: m.prepaymentLabel || "Prepayment",
    subType: m.billItemKey || "rent",
    allocationSummary: null, allocations: null,
    _historical: true,
    _propertyId: receipt.unit?.property?._id ? String(receipt.unit.property._id) : null,
    _recognizedInvoiceNumber: m.invoiceNumber || null,
    _recognizedInvoiceDate: m.invoiceDate || null,
  };
}

// The newest this many receipts, invoices and notes are returned; `truncated` says when there were more.
const MAX_PER_TYPE = 500;

// ─── SEARCH ────────────────────────────────────────────────────────────────────
export const searchTransactions = async (req, res, next) => {
  try {
    if (!isAdmin(req.user)) return res.status(403).json({ success: false, status: 403, message: "Milik Admin access required", error: "Milik Admin access required" });

    const businessId = getBizId(req);
    if (!isOid(businessId)) return res.status(400).json({ success: false, status: 400, message: "Valid business required", error: "Valid business required" });

    const { dateFrom, dateTo, property, tenantId } = req.query;
    const search = escapeRegex(String(req.query.search || "").trim());
    const bId = new mongoose.Types.ObjectId(businessId);

    const dateRange = {};
    if (dateFrom) dateRange.$gte = new Date(dateFrom);
    if (dateTo) { const d = new Date(dateTo); d.setHours(23, 59, 59, 999); dateRange.$lte = d; }
    const hasDate = Object.keys(dateRange).length > 0;
    const propOid = property && isOid(property) ? new mongoose.Types.ObjectId(property) : null;

    // Direct tenant ID filter takes priority over text-based tenant search
    let directTenantOid = null;
    let tenantIds = null;
    if (tenantId && isOid(tenantId)) {
      directTenantOid = new mongoose.Types.ObjectId(tenantId);
    } else if (search) {
      const ts = await Tenant.find({
        business: bId,
        $or: [{ name: { $regex: search, $options: "i" } }, { tenantCode: { $regex: search, $options: "i" } }],
      }).select("_id").lean();
      tenantIds = ts.map((t) => t._id);
    }

    // Receipts don't store their property, only their unit
    const inProperty = propOid ? { property: propOid } : {};
    const inPropertyUnits = propOid ? { unit: { $in: await Unit.find({ business: bId, property: propOid }).distinct("_id") } } : {};

    const matching = (refFields, dateField) => {
      const all = [];
      if (search) all.push({ $or: [...refFields.map((f) => ({ [f]: { $regex: search, $options: "i" } })), ...(tenantIds?.length ? [{ tenant: { $in: tenantIds } }] : [])] });
      if (hasDate) all.push({ $or: [{ bookingDate: dateRange }, { [dateField]: dateRange }] });
      return {
        business: bId,
        ...(all.length ? { $and: all } : {}),
        ...(directTenantOid ? { tenant: directTenantOid } : {}),
      };
    };

    // Held-prepayment history — see shapePrepaymentHistory above for why this can't be
    // read off RentPayment.allocations directly.
    const histFilter = { company: bId, action: "prepayment_recognized" };
    if (hasDate) histFilter["metadata.heldSince"] = dateRange;
    if (directTenantOid) histFilter["metadata.tenant"] = String(directTenantOid);
    else if (tenantIds?.length) histFilter["metadata.tenant"] = { $in: tenantIds.map(String) };
    else if (search) histFilter.targetName = { $regex: search, $options: "i" };

    const [payments, invoices, notes, logs] = await Promise.all([
      RentPayment.find({ ...matching(["referenceNumber", "receiptNumber"], "paymentDate"), ...inPropertyUnits, isCancellationEntry: { $ne: true }, reversalOf: null })
        .select("_id referenceNumber receiptNumber tenant unit amount paymentDate paymentType paymentMethod postingStatus isConfirmed isCancelled isReversed allocationSummary allocations bookingDate description")
        .populate(POPULATE_TENANT).populate(POPULATE_UNIT)
        .sort({ paymentDate: -1 }).limit(MAX_PER_TYPE + 1).lean(),
      TenantInvoice.find({ ...matching(["invoiceNumber", "description"], "invoiceDate"), ...inProperty, status: { $nin: ["cancelled", "reversed"] } })
        .select("_id invoiceNumber tenant unit amount invoiceDate bookingDate dueDate status category description outstanding taxSnapshot")
        .populate(POPULATE_TENANT).populate(POPULATE_UNIT)
        .sort({ bookingDate: -1, invoiceDate: -1 }).limit(MAX_PER_TYPE + 1).lean(),
      TenantInvoiceNote.find({ ...matching(["noteNumber", "description"], "noteDate"), ...inProperty, status: { $nin: ["cancelled", "reversed"] } })
        .select("_id noteNumber noteType tenant unit amount noteDate bookingDate status category description outstanding lines._id")
        .populate(POPULATE_TENANT).populate(POPULATE_UNIT)
        .sort({ noteDate: -1 }).limit(MAX_PER_TYPE + 1).lean(),
      AuditLog.find(histFilter).select("metadata createdAt").sort({ createdAt: -1 }).limit(MAX_PER_TYPE).lean(),
    ]);

    let held = [];
    if (logs.length) {
      const receipts = await RentPayment.find({ _id: { $in: [...new Set(logs.map((l) => l.metadata?.receiptId).filter(Boolean))] }, business: bId })
        .select("_id receiptNumber referenceNumber tenant unit")
        .populate(POPULATE_TENANT).populate(POPULATE_UNIT).lean();
      const receiptMap = new Map(receipts.map((r) => [String(r._id), r]));
      held = logs
        .map((log) => shapePrepaymentHistory(log, receiptMap.get(String(log.metadata?.receiptId))))
        .filter((row) => row && (!propOid || row._propertyId === String(propOid)));
    }

    const truncated = [payments, invoices, notes].some((rows) => rows.length > MAX_PER_TYPE);
    const shaped = (rows, shape) => rows.slice(0, MAX_PER_TYPE).map(shape);
    const data = [...shaped(payments, shapePayment), ...shaped(invoices, shapeInvoice), ...shaped(notes, shapeNote), ...held]
      .sort((a, b) => new Date(b.effectiveDate) - new Date(a.effectiveDate));

    res.json({ data, total: data.length, truncated, limitPerType: MAX_PER_TYPE });
  } catch (err) {
    console.error("[statementAllocations.searchTransactions]", err);
    next(err);
  }
};

// ─── ADJUST BOOKING DATE ────────────────────────────────────────────────────────
export const adjustBookingDate = async (req, res, next) => {
  try {
    if (!isAdmin(req.user)) return res.status(403).json({ success: false, status: 403, message: "Milik Admin access required", error: "Milik Admin access required" });

    const businessId = getBizId(req);
    const { type, id, bookingDate, narration, reason } = req.body;

    if (!type || !id || !reason?.trim())
      return res.status(400).json({ success: false, status: 400, message: "type, id, and reason are all required", error: "type, id, and reason are all required" });
    if (!bookingDate && narration === undefined)
      return res.status(400).json({ success: false, status: 400, message: "At least one of bookingDate or narration must be provided", error: "At least one of bookingDate or narration must be provided" });
    if (!isOid(id) || !isOid(businessId))
      return res.status(400).json({ success: false, status: 400, message: "Invalid ID", error: "Invalid ID" });

    const newDate = bookingDate ? new Date(bookingDate) : null;
    if (newDate && isNaN(newDate.getTime())) return res.status(400).json({ success: false, status: 400, message: "Invalid booking date", error: "Invalid booking date" });

    const MODEL_MAP = {
      payment:    { Model: RentPayment,       dateField: "paymentDate",  refField: "receiptNumber"  },
      invoice:    { Model: TenantInvoice,     dateField: "invoiceDate",  refField: "invoiceNumber"  },
      credit_note:{ Model: TenantInvoiceNote, dateField: "noteDate",     refField: "noteNumber"     },
      debit_note: { Model: TenantInvoiceNote, dateField: "noteDate",     refField: "noteNumber"     },
    };

    const conf = MODEL_MAP[type];
    if (!conf) return res.status(400).json({ success: false, status: 400, message: `Unknown transaction type: ${type}`, error: `Unknown transaction type: ${type}` });
    const doc = await conf.Model.findOne({ _id: id, business: businessId });
    if (!doc) return res.status(404).json({ success: false, status: 404, message: "Transaction not found", error: "Transaction not found" });
    const originalDate = doc.bookingDate || doc[conf.dateField];
    const refNumber = doc[conf.refField];
    const targetType = conf.Model.modelName;

    const originalNarration = doc.description || null;
    if (newDate) doc.bookingDate = newDate;
    if (narration !== undefined) doc.description = narration;
    await doc.save();

    const changeParts = [];
    if (newDate) changeParts.push(`date: ${originalDate ? new Date(originalDate).toDateString() : "N/A"} → ${newDate.toDateString()}`);
    if (narration !== undefined) changeParts.push(`narration: "${originalNarration || ""}" → "${narration}"`);

    await logAuditEvent({
      req,
      company: businessId,
      action: "booking_date_adjusted",
      category: "finance",
      severity: "important",
      targetType,
      targetId: String(doc._id),
      targetName: refNumber || String(doc._id),
      message: `Transaction edited: ${changeParts.join("; ")}`,
      metadata: {
        originalDate: newDate ? originalDate : undefined,
        newBookingDate: newDate || undefined,
        originalNarration: narration !== undefined ? originalNarration : undefined,
        newNarration: narration !== undefined ? narration : undefined,
        reason: reason.trim(),
        adjustedAt: new Date(),
        transactionType: type,
      },
    });

    // Background: auto-allocate unallocated receipts then recompute invoice statuses
    if (doc.tenant) {
      const tenantId = String(doc.tenant);
      if (type === "payment") {
        computeTenantInvoiceSnapshots({ businessId, tenantId })
          .then((bundle) => autoAllocateLegacyReceipts({ businessId, tenantId, snapshotBundle: bundle }))
          .then(() => recomputeTenantFinancialState({ businessId, tenantId }))
          .catch((e) => console.error("[adjustBookingDate] post-save recompute:", e.message));
      } else {
        recomputeTenantFinancialState({ businessId, tenantId })
          .catch((e) => console.error("[adjustBookingDate] post-save recompute:", e.message));
      }
    }

    res.json({ success: true, bookingDate: newDate || undefined, docId: doc._id });
  } catch (err) {
    console.error("[statementAllocations.adjustBookingDate]", err);
    next(err);
  }
};

// ─── RECOMPUTE TENANT INVOICE BALANCES ──────────────────────────────────────────
export const recomputeTenantState = async (req, res, next) => {
  try {
    if (!isAdmin(req.user)) return res.status(403).json({ success: false, status: 403, message: "Milik Admin access required", error: "Milik Admin access required" });
    const businessId = getBizId(req);
    const { tenantId } = req.body;
    if (!isOid(businessId) || !isOid(tenantId)) return res.status(400).json({ success: false, status: 400, message: "Valid business and tenantId required", error: "Valid business and tenantId required" });

    // Compute snapshots to identify receipts with only implicit (legacy) FIFO allocations,
    // then write those as formal records so the statement panel can display them correctly.
    const snapshotBundle = await computeTenantInvoiceSnapshots({ businessId, tenantId });
    const autoAllocated = await autoAllocateLegacyReceipts({ businessId, tenantId, snapshotBundle });

    // Full recompute after auto-allocation so invoice statuses reflect new formal allocations
    await recomputeTenantFinancialState({ businessId, tenantId });

    res.json({ success: true, autoAllocated });
  } catch (err) {
    next(err);
  }
};

// ─── ADJUSTMENT HISTORY ─────────────────────────────────────────────────────────
export const getAdjustmentHistory = async (req, res, next) => {
  try {
    if (!isAdmin(req.user)) return res.status(403).json({ success: false, status: 403, message: "Milik Admin access required", error: "Milik Admin access required" });

    const businessId = getBizId(req);
    if (!isOid(businessId)) return res.status(400).json({ success: false, status: 400, message: "Valid business required", error: "Valid business required" });

    const { dateFrom, dateTo, page = 1 } = req.query;
    const PER_PAGE = 50;
    const skip = (Math.max(1, parseInt(page)) - 1) * PER_PAGE;

    const filter = {
      company: new mongoose.Types.ObjectId(businessId),
      action: { $in: ["booking_date_adjusted", "payment_reallocated", "prepayment_recognized"] },
    };
    if (dateFrom || dateTo) {
      const range = {};
      if (dateFrom) range.$gte = new Date(dateFrom);
      if (dateTo) { const d = new Date(dateTo); d.setHours(23, 59, 59, 999); range.$lte = d; }
      filter.createdAt = range;
    }

    const [logs, total] = await Promise.all([
      AuditLog.find(filter)
        .sort({ createdAt: -1 }).skip(skip).limit(PER_PAGE)
        .populate("actor", "surname otherNames email")
        .lean(),
      AuditLog.countDocuments(filter),
    ]);

    res.json({ data: logs, total, page: parseInt(page), limit: PER_PAGE });
  } catch (err) {
    console.error("[statementAllocations.getAdjustmentHistory]", err);
    next(err);
  }
};

