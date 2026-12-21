import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTabState } from "../../hooks/useTabState";
import { useEntityCache } from "../../hooks/useEntityCache";
import { useDispatch, useSelector } from "react-redux";
import { useLocation, useNavigate } from "react-router-dom";
import { FaCheckCircle, FaDownload, FaExclamationTriangle, FaFileAlt, FaFileExcel, FaPrint, FaSyncAlt, FaTimes } from "react-icons/fa";
import { downloadStatementExcel, excelErrorMessage, filenameFrom, fetchDocumentBlob } from "../../utils/downloadStatementExcel";
import StatementPdfPreviewModal from "../../components/Landlord/StatementPdfPreviewModal";
import { toast } from "react-toastify";
import DashboardLayout from "../../components/Layout/DashboardLayout";
import { fmtDate, fmtDateTime } from "../../utils/dates";
import {
  approveStatement,
  createDraftStatement,
  getLandlords,
  getStatement,
} from "../../redux/apiCalls";
import { getProperties } from "../../redux/propertyRedux";
import { selectCurrentCompany, selectCurrentUser, selectAllProperties, selectAllLandlords } from "../../redux/selectors";
import { adminRequests } from "../../utils/requestMethods";
import { hasCompanyPermission } from "../../utils/permissions";
import { isSelfManagingLandlordCompany } from "../../utils/companyModules";
import useScopedSessionDraft, { buildScopedDraftKey } from "../../hooks/useScopedSessionDraft";
import useApprovalGuard from "../../hooks/useApprovalGuard";
import ListToolbar from "../../components/common/ListToolbar";
import AppSelect from "../../components/common/AppSelect";
import HoverCard from "../../components/common/HoverCard";
import Modal from "../../components/common/Modal";

const _KES_FMT = new Intl.NumberFormat("en-KE", {
  style: "currency",
  currency: "KES",
  minimumFractionDigits: 2,
});
const currency = (value) => _KES_FMT.format(Number(value || 0));
// Compact, no-currency-symbol whole-number format for the dense per-tenant schedule grid —
// that table is read as a fast scan of many rows, so "Ksh 17,000.00" everywhere is noise;
// a bare "17,000" (or "—" for nothing) reads faster at a glance. Used only in that table —
// every other total/figure on the page keeps the full currency() formatting.
const compactAmount = (value) => {
  const n = Number(value || 0);
  if (Math.abs(n) < 0.005) return "—";
  return Math.round(n).toLocaleString("en-KE");
};


// Returns payment status for a single statement row. Must consider the FULL bill — rent,
// every utility (garbage, water, ...) and tax — not just rent: a tenant billed only for
// garbage (no rent line at all) has row.invoicedRent === 0 but is very much billed. Checking
// rent alone wrongly classified them "nobill", which then forced every invoiced cell on their
// row (including their real, nonzero garbage amount) to render as "—" regardless of the
// underlying data being correct.
const getRowPaymentStatus = (row) => {
  if (!row.tenantId || String(row.tenantName || "").toLowerCase() === "vacant") return "vacant";
  // Moved out, money still on their line: figures shown, but not counted as an occupied unit
  if (row.formerTenant) return "former";
  const invoicedUtilities = Object.values(row?.utilities || {}).reduce((sum, u) => sum + Number(u?.invoiced || 0), 0);
  const invoiced = Number(row.invoicedRent || 0) + invoicedUtilities + Number(row.invoicedTax || 0);
  if (Math.abs(invoiced) < 0.005) return "nobill";
  // Symmetric with "invoiced" above (rent + every utility + tax) — deliberately NOT
  // row.totalPaid, which also folds in deposit collections; a tenant who's only paid a
  // deposit but hasn't touched their rent/garbage bill must not show as "paid".
  const paidUtilities = Object.values(row?.utilities || {}).reduce((sum, u) => sum + Number(u?.paid || 0), 0);
  const paid = Number(row.paidRent || 0) + paidUtilities + Number(row.paidTax || 0);
  if (paid >= invoiced) return "paid";
  if (paid > 0) return "partial";
  return "unpaid";
};

const ROW_STATUS = {
  paid:    { border: "border-l-[3px] border-l-emerald-400", badge: "bg-emerald-100 text-emerald-700", label: "PAID",   textMuted: false },
  partial: { border: "border-l-[3px] border-l-amber-400",   badge: "bg-amber-100 text-amber-700",   label: "PART",   textMuted: false },
  unpaid:  { border: "border-l-[3px] border-l-red-400",     badge: "bg-red-100 text-red-700",       label: "UNPAID", textMuted: false },
  nobill:  { border: "border-l-[3px] border-l-slate-200",   badge: "",                               label: "",       textMuted: false },
  vacant:  { border: "border-l-[3px] border-l-slate-200",   badge: "",                               label: "",       textMuted: true  },
  former:  { border: "border-l-[3px] border-l-slate-400",   badge: "",                               label: "",       textMuted: false },
};


const formatDateTime = (value) => {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return date.toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
};

const buildStatementPeriodLabel = (workspace = {}, statement = {}) => {
  const explicit =
    workspace?.statementPeriodLabel ||
    workspace?.periodLabel ||
    "";

  if (String(explicit || "").trim()) {
    return String(explicit).trim();
  }

  const start = workspace?.statementPeriodStart || statement?.periodStart || null;
  const end = workspace?.statementPeriodEnd || statement?.periodEnd || null;
  const startLabel = fmtDate(start);
  const endLabel = fmtDate(end);

  if (startLabel && endLabel) return `${startLabel} - ${endLabel}`;
  return startLabel || endLabel || "-";
};

const sumSectionAmounts = (items = []) =>
  items.reduce((sum, item) => sum + Number(item?.amount || 0), 0);

const getStatementSettlement = (summary = {}) => {
  const netStatement = Number(summary?.netStatement || 0);
  const explicitRecovery = Math.max(
    Number(summary?.amountPayableByLandlordToManager || 0),
    0
  );
  const isNegative =
    Boolean(summary?.isNegativeStatement) || explicitRecovery > 0 || netStatement < 0;

  if (isNegative) {
    return {
      isNegative: true,
      label: summary?.settlementLabel || "Landlord owes manager",
      amount: explicitRecovery > 0 ? explicitRecovery : Math.abs(netStatement),
    };
  }

  return {
    isNegative: false,
    label: summary?.settlementLabel || "Net payable to landlord",
    amount: Number(
      summary?.amountPayableToLandlord ??
        summary?.netPayableToLandlord ??
        (netStatement > 0 ? netStatement : 0)
    ),
  };
};

const normalizeId = (value) => {
  if (!value) return "";
  if (typeof value === "object") return String(value._id || value.id || "");
  return String(value);
};

const monthOptions = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const MONTH_SELECT_OPTIONS = monthOptions.map((label, index) => ({ value: String(index + 1), label }));

const toIsoDate = (date) => {
  const d = new Date(date);
  const y = d.getFullYear();
  const m = `${d.getMonth() + 1}`.padStart(2, "0");
  const day = `${d.getDate()}`.padStart(2, "0");
  return `${y}-${m}-${day}`;
};

const resolveDayKey = (value) => {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return toIsoDate(date);
};

const buildPeriod = (month, year) => {
  const monthIndex = Number(month) - 1;
  const y = Number(year);
  const start = new Date(y, monthIndex, 1);
  return {
    periodStart: toIsoDate(start),
    periodEnd: "",
  };
};

const getMonthEndDate = (month, year) => {
  const monthIndex = Number(month) - 1;
  const y = Number(year);
  return new Date(y, monthIndex + 1, 0, 23, 59, 59, 999);
};

const getDefaultPeriodStart = ({ month, year, latestProcessedCutoffAt, propertyDateAcquired, todayIso }) => {
  const fallback = buildPeriod(month, year).periodStart;

  if (latestProcessedCutoffAt) {
    const latestCutoff = new Date(latestProcessedCutoffAt);
    if (!Number.isNaN(latestCutoff.getTime())) {
      const nextStatementAnchor = new Date(latestCutoff.getTime() + 1);
      nextStatementAnchor.setHours(0, 0, 0, 0);
      return toIsoDate(nextStatementAnchor);
    }
  }

  if (propertyDateAcquired) {
    const acquiredDate = new Date(propertyDateAcquired);
    if (!Number.isNaN(acquiredDate.getTime())) {
      acquiredDate.setHours(0, 0, 0, 0);
      const todayStart = new Date(`${todayIso}T00:00:00`);
      return toIsoDate(acquiredDate.getTime() > todayStart.getTime() ? todayStart : acquiredDate);
    }
  }

  return fallback;
};

const isFutureIsoDate = (value, todayIso) => Boolean(value) && value > todayIso;

const isSameMonthAndYear = (value, month, year) => {
  if (!value) return false;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return false;
  return date.getMonth() + 1 === Number(month) && date.getFullYear() === Number(year);
};

const getPropertyLabel = (property) => {
  const code = property?.propertyCode ? `[${property.propertyCode}] ` : "";
  return `${code}${property?.propertyName || property?.name || "Unnamed Property"}`;
};

const normalizeReopenDraftContext = (value = null) => {
  if (!value || typeof value !== "object") return null;

  const propertyId = normalizeId(value?.propertyId || value?.property || "");
  const landlordId = normalizeId(value?.landlordId || value?.landlord || "");
  const rawPeriodStart = value?.periodStart || value?.statementStartAt || value?.startAt || "";
  const rawPeriodEnd =
    value?.periodEnd ||
    value?.statementEndAt ||
    value?.cutoffAt ||
    value?.closedAt ||
    "";
  const periodStart = rawPeriodStart ? toIsoDate(rawPeriodStart) : "";
  const periodEnd = rawPeriodEnd ? toIsoDate(rawPeriodEnd) : "";

  if (!propertyId || !periodStart || !periodEnd) return null;

  return {
    propertyId,
    landlordId,
    statementType: String(value?.statementType || "provisional").toLowerCase(),
    periodStart,
    periodEnd,
  };
};

const resolveStatementType = (statement = null, fallback = "provisional") =>
  String(
    statement?.metadata?.statementType ||
      statement?.metadata?.workspace?.statementType ||
      fallback
  );

const buildStatementSelectionKey = ({
  companyId = "",
  propertyId = "",
  landlordId = "",
  periodStart = "",
  periodEnd = "",
} = {}) =>
  [
    String(companyId || "").trim(),
    normalizeId(propertyId),
    normalizeId(landlordId),
    // the type is no longer chosen: a draft is provisional and approving makes it final, so it
    // must not decide whether the open statement matches the selection
    resolveDayKey(periodStart),
    resolveDayKey(periodEnd),
  ].join("|");


const toUtilityKey = (value = "") =>
  String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "") || "other_utility";

const titleCase = (value = "") =>
  String(value || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");

const normalizeRowUtilities = (row = {}) => {
  const map = {};

  if (row?.utilities && typeof row.utilities === "object") {
    Object.values(row.utilities).forEach((item) => {
      const key = toUtilityKey(item?.key || item?.label || "");
      map[key] = {
        key,
        label: item?.label || titleCase(key.replace(/_/g, " ")) || "Other Utility",
        invoiced: Number(item?.invoiced || 0),
        paid: Number(item?.paid || 0),
      };
    });
  }

  if (Number(row?.invoicedGarbage || 0) !== 0 || Number(row?.paidGarbage || 0) !== 0) {
    map.garbage = {
      key: "garbage",
      label: "Garbage",
      invoiced: Number(row?.invoicedGarbage || 0),
      paid: Number(row?.paidGarbage || 0),
    };
  }

  if (Number(row?.invoicedWater || 0) !== 0 || Number(row?.paidWater || 0) !== 0) {
    map.water = {
      key: "water",
      label: "Water",
      invoiced: Number(row?.invoicedWater || 0),
      paid: Number(row?.paidWater || 0),
    };
  }

  return map;
};

const buildUtilityColumns = (workspace = null, rows = []) => {
  if (Array.isArray(workspace?.utilityColumns) && workspace.utilityColumns.length > 0) {
    return workspace.utilityColumns.map((item) => ({
      key: toUtilityKey(item?.key || item?.label || ""),
      label: item?.label || titleCase(String(item?.key || item?.label || "").replace(/_/g, " ")),
      invoiced: Number(item?.invoiced || 0),
      paid: Number(item?.paid || 0),
    }));
  }

  const map = new Map();

  rows.forEach((row) => {
    Object.values(normalizeRowUtilities(row)).forEach((item) => {
      const key = toUtilityKey(item?.key || item?.label || "");
      if (!map.has(key)) {
        map.set(key, {
          key,
          label: item?.label || titleCase(key.replace(/_/g, " ")) || "Other Utility",
          invoiced: 0,
          paid: 0,
        });
      }

      const entry = map.get(key);
      entry.invoiced += Number(item?.invoiced || 0);
      entry.paid += Number(item?.paid || 0);
    });
  });

  return Array.from(map.values()).sort((a, b) => a.label.localeCompare(b.label));
};

const normalizeRowDeposits = (row = {}) => {
  const map = {};

  if (row?.deposits && typeof row.deposits === "object") {
    Object.values(row.deposits).forEach((item) => {
      const key = toUtilityKey(item?.key || "deposit") || "deposit";
      map[key] = {
        key,
        label: item?.label || "Deposit",
        invoiced: Number(item?.invoiced || 0),
        paid: Number(item?.paid || 0),
      };
    });
  }

  return map;
};

const buildDepositColumns = (workspace = null, rows = []) => {
  if (Array.isArray(workspace?.depositColumns) && workspace.depositColumns.length > 0) {
    return workspace.depositColumns
      .map((item) => ({
        key: toUtilityKey(item?.key || "deposit") || "deposit",
        label: item?.label || "Deposit",
        invoiced: Number(item?.invoiced || 0),
        paid: Number(item?.paid || 0),
      }))
      .filter((item) => item.invoiced !== 0 || item.paid !== 0);
  }

  const map = new Map();

  rows.forEach((row) => {
    Object.values(normalizeRowDeposits(row)).forEach((item) => {
      const key = item.key;
      if (!map.has(key)) {
        map.set(key, { key, label: item?.label || "Deposit", invoiced: 0, paid: 0 });
      }
      const entry = map.get(key);
      entry.invoiced += Number(item?.invoiced || 0);
      entry.paid += Number(item?.paid || 0);
    });
  });

  return Array.from(map.values())
    .filter((item) => item.invoiced !== 0 || item.paid !== 0)
    .sort((a, b) => a.label.localeCompare(b.label));
};

const buildStatementColumns = (workspace = null, utilityColumns = [], depositColumns = []) => {
  if (Array.isArray(workspace?.statementColumns) && workspace.statementColumns.length > 0) {
    return workspace.statementColumns.map((item) => ({
      key: String(item?.key || ''),
      label: item?.label || titleCase(String(item?.key || '').replace(/_/g, ' ')),
      sourceKeys: Array.isArray(item?.sourceKeys) && item.sourceKeys.length > 0 ? item.sourceKeys.map((value) => toUtilityKey(value)) : [toUtilityKey(item?.key || item?.label || '')],
      invoiced: Number(item?.invoiced || 0),
      paid: Number(item?.paid || 0),
      isGrouped: Boolean(item?.isGrouped),
      categoryType: item?.categoryType || 'utility',
    }));
  }

  const utilityPart = utilityColumns.length <= 4
    ? utilityColumns.map((item) => ({
      key: item.key,
      label: item.label,
      sourceKeys: [item.key],
      invoiced: Number(item?.invoiced || 0),
      paid: Number(item?.paid || 0),
      isGrouped: false,
      categoryType: item?.categoryType || 'utility',
    }))
    : (() => {
      const visible = utilityColumns.slice(0, 3).map((item) => ({
        key: item.key,
        label: item.label,
        sourceKeys: [item.key],
        invoiced: Number(item?.invoiced || 0),
        paid: Number(item?.paid || 0),
        isGrouped: false,
        categoryType: item?.categoryType || 'utility',
      }));
      const overflow = utilityColumns.slice(3);
      visible.push({
        key: 'other_charges',
        label: 'Other Charges',
        sourceKeys: overflow.map((item) => item.key),
        invoiced: overflow.reduce((sum, item) => sum + Number(item?.invoiced || 0), 0),
        paid: overflow.reduce((sum, item) => sum + Number(item?.paid || 0), 0),
        isGrouped: true,
        categoryType: 'mixed',
      });
      return visible;
    })();

  // Deposit is a memo-only column — never grouped into "Other Charges", so it stays
  // clearly labeled and never feeds row.totalPaid/Bal C/F (those are computed server-side
  // from rent+utility+tax only; this column is display-only, sourced from row.__depositMap).
  const depositPart = depositColumns.map((item) => ({
    key: item.key,
    label: item.label,
    sourceKeys: [item.key],
    invoiced: Number(item?.invoiced || 0),
    paid: Number(item?.paid || 0),
    isGrouped: false,
    categoryType: 'deposit',
  }));

  return [...utilityPart, ...depositPart];
};

const getUtilityValue = (row = {}, key = "", phase = "invoiced") =>
  Number(normalizeRowUtilities(row)?.[key]?.[phase] || 0);

const getPreparedUtilityValue = (row = {}, key = "", phase = "invoiced") =>
  Number(row?.__utilityMap?.[key]?.[phase] || 0);


const buildPreparedStatementColumnMap = (row = {}, statementColumns = []) => {
  const utilityMap = row?.__utilityMap && typeof row.__utilityMap === 'object' ? row.__utilityMap : normalizeRowUtilities(row);
  const depositMap = row?.__depositMap && typeof row.__depositMap === 'object' ? row.__depositMap : normalizeRowDeposits(row);
  if (row?.statementColumns && typeof row.statementColumns === 'object') {
    return row.statementColumns;
  }
  return (Array.isArray(statementColumns) ? statementColumns : []).reduce((acc, column) => {
    const sourceKeys = Array.isArray(column?.sourceKeys) && column.sourceKeys.length > 0 ? column.sourceKeys : [column?.key];
    const sourceMap = column?.categoryType === 'deposit' ? depositMap : utilityMap;
    acc[column.key] = sourceKeys.reduce(
      (totals, sourceKey) => {
        totals.invoiced += Number(sourceMap?.[sourceKey]?.invoiced || 0);
        totals.paid += Number(sourceMap?.[sourceKey]?.paid || 0);
        return totals;
      },
      { invoiced: 0, paid: 0 }
    );
    return acc;
  }, {});
};

const getPreparedStatementColumnValue = (row = {}, key = '', phase = 'invoiced') =>
  Number(row?.__statementColumnMap?.[key]?.[phase] || row?.statementColumns?.[key]?.[phase] || 0);

const paidCellDisplay = (val, isVacant, isNoBill) => {
  if (isVacant || isNoBill) return { text: "—", cls: "text-slate-300" };
  const n = Number(val || 0);
  if (n > 0.005) return { text: compactAmount(n), cls: "text-slate-800 font-medium" };
  // Negative = a receipt passed on in an earlier statement was reversed this period and taken back
  // (net of any new receipts). Showing "—" hid it and made the row look unpaid.
  if (n < -0.005) return { text: `−${compactAmount(Math.abs(n))}`, cls: "text-amber-700 font-semibold", title: "Net of a receipt reversed this period after an earlier statement passed it on" };
  return { text: "—", cls: "text-slate-300" };
};

// ── Hover explanations (Dec 2026): how a row's balances are made up, in plain words ─────────────
const kesWord = (n) => `KES ${Math.abs(Number(n || 0)).toLocaleString("en-KE", { maximumFractionDigits: 2 })}`;
const balanceWord = (n) => (Number(n) > 0.005 ? `${kesWord(n)} owing` : Number(n) < -0.005 ? `${kesWord(n)} credit` : "nil");
const signedAmount = (n) => `${Number(n) < 0 ? "−" : "+"}${Math.abs(Number(n || 0)).toLocaleString("en-KE", { maximumFractionDigits: 2 })}`;
const ExplainLine = ({ label, value, strong = false, muted = false }) => (
  <div className={`flex items-baseline justify-between gap-3 ${strong ? "border-t border-slate-200 pt-1 font-bold text-slate-900" : muted ? "text-slate-500" : ""}`}>
    <span>{label}</span>
    <span className="tabular-nums">{value}</span>
  </div>
);
const SOURCE_TEXT = {
  receipt_changed: (s) => `${s.ref} (paid ${fmtDate(s.date)}): money on it was moved on ${fmtDate(s.changedAt)}`,
  late_receipt: (s) => `${s.ref} (paid ${fmtDate(s.date)}) was only recorded on ${fmtDate(s.changedAt)}`,
  late_bill: (s) => `${s.ref} (dated ${fmtDate(s.date)}, ${kesWord(s.amount)}) was added on ${fmtDate(s.changedAt)}`,
  late_credit: (s) => `${s.ref} credit (dated ${fmtDate(s.date)}, ${kesWord(s.amount)}) was added on ${fmtDate(s.changedAt)}`,
};

const OpeningBalanceExplain = ({ row }) => {
  const adjustment = Number(row.priorPeriodAdjustment || 0);
  const carried = Number(row.frozenBalanceBF || 0);
  const now = Number(row.openingBalance ?? row.balanceBF ?? 0);
  const sources = Array.isArray(row.adjustmentSources) ? row.adjustmentSources : [];
  const closed = row.lastStatementClosedAt ? fmtDate(row.lastStatementClosedAt) : "the last statement closed";
  return (
    <div>
      <div className="border-b border-slate-200 bg-slate-50 px-3 py-1.5 text-[10px] font-black uppercase tracking-wide text-slate-700">Opening balance (Bal B/F)</div>
      <div className="space-y-1 px-3 py-2">
        <ExplainLine label={`Last statement carried (closed ${closed})`} value={balanceWord(carried)} />
        <ExplainLine label="Changes since then" value={signedAmount(adjustment)} />
        <ExplainLine label="Bal B/F now" value={balanceWord(now)} strong />
        <p className="pt-1 text-slate-600">
          {adjustment < 0
            ? <>The tenant has <strong>{kesWord(adjustment)} more credit</strong> than the last statement knew about.</>
            : <>The tenant owes <strong>{kesWord(adjustment)} more</strong> than the last statement knew about.</>}
        </p>
        {sources.length > 0 ? (
          <div className="pt-1">
            <div className="text-[10px] font-bold uppercase tracking-wide text-slate-500">What changed after {closed}</div>
            <ul className="mt-0.5 list-disc space-y-0.5 pl-4">
              {sources.map((src, i) => <li key={`${src.ref}-${i}`}>{(SOURCE_TEXT[src.kind] || (() => src.ref))(src)}</li>)}
            </ul>
          </div>
        ) : (
          <p className="text-slate-500">Usually money moved between bills after that statement closed (for example off a lease fee onto rent), or a payment or bill was entered late.</p>
        )}
        <p className="border-t border-slate-100 pt-1 text-[10px] text-slate-500">Bal B/F follows the tenant's own records, so it always matches their statement. The approved statement itself is not changed.</p>
      </div>
    </div>
  );
};

const ClosingBalanceExplain = ({ row }) => {
  const opening = Number(row.openingBalance ?? row.balanceBF ?? 0);
  const invoiced = Number(row.invoicedRent || 0) + Number(row.totalUtilityInvoiced || 0) + Number(row.invoicedTax || 0);
  const received = Number(row.received || 0);
  const fromCredit = Number(row.fromCredit || 0);
  const closing = Number(row.closingBalance ?? row.balanceCF ?? 0);
  const managerOwed = Number(row.managerChargesOwed || 0);
  return (
    <div>
      <div className="border-b border-slate-200 bg-slate-50 px-3 py-1.5 text-[10px] font-black uppercase tracking-wide text-slate-700">How Bal C/F is worked out</div>
      <div className="space-y-1 px-3 py-2">
        <ExplainLine label="Bal B/F" value={balanceWord(opening)} />
        <ExplainLine label="+ Invoiced this period (rent & utilities)" value={invoiced.toLocaleString("en-KE", { maximumFractionDigits: 2 })} />
        <ExplainLine label="− Received this period" value={received.toLocaleString("en-KE", { maximumFractionDigits: 2 })} />
        <ExplainLine label="Bal C/F" value={balanceWord(closing)} strong />
        {fromCredit > 0.005 && (
          <p className="pt-1 text-slate-600">{kesWord(fromCredit)} of earlier credit also paid bills this period. It is in the Paid columns, but not subtracted again: it was already counted in Bal B/F.</p>
        )}
        {managerOwed > 0.005 && (
          <p className="pt-1 text-amber-800">
            <strong>+LF:</strong> the tenant also owes {kesWord(managerOwed)} on lease fees or charges that are the manager's, not the landlord's, so they are not on this statement. Their own statement shows {balanceWord(closing + managerOwed)}.
          </p>
        )}
      </div>
    </div>
  );
};

const _TODAY = new Date();
const _INITIAL_MONTH = String(_TODAY.getMonth() + 1);
const _INITIAL_YEAR = String(_TODAY.getFullYear());
const _INITIAL_PERIOD = { ...buildPeriod(Number(_INITIAL_MONTH), Number(_INITIAL_YEAR)), periodEnd: toIsoDate(_TODAY) };

const Statements = () => {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const location = useLocation();

  const currentCompany = useSelector(selectCurrentCompany);
  const currentUser = useSelector(selectCurrentUser);
  const properties = useSelector(selectAllProperties);
  const { propertiesLoaded, landlordsLoaded } = useEntityCache(currentCompany?._id);
  const landlords = useSelector(selectAllLandlords);
  const { canCreateStatement, canApproveStatement, canExportStatement } = useMemo(() => ({
    canCreateStatement: hasCompanyPermission(currentUser || {}, currentCompany, "statements", "create", "propertyManagement"),
    canApproveStatement: hasCompanyPermission(currentUser || {}, currentCompany, "statements", "approve", "propertyManagement"),
    canExportStatement: hasCompanyPermission(currentUser || {}, currentCompany, "statements", "export", "propertyManagement"),
  }), [currentUser, currentCompany]);

  const statementDraftKey = buildScopedDraftKey({
    page: "landlord-statement",
    companyId: currentCompany?._id,
    userId: currentUser?._id || currentUser?.id || currentUser?.email,
  });
  const [statementDraft, setStatementDraft, clearStatementDraft] = useScopedSessionDraft(statementDraftKey, {
    statementType: "provisional",
    selectedPropertyId: "",
    month: _INITIAL_MONTH,
    year: _INITIAL_YEAR,
    periodStart: _INITIAL_PERIOD.periodStart,
    periodEnd: _INITIAL_PERIOD.periodEnd,
    periodEndIsCustom: false,
    draftStatement: null,
    activeTab: "workspace",
    collapseAdditionalUnitRows: false,
  });
  const statementType = statementDraft.statementType || "provisional";
  const [approveCheck, setApproveCheck] = useState(null);
  const setStatementType = (value) => setStatementDraft((prev) => ({ ...prev, statementType: typeof value === "function" ? value(prev.statementType || "provisional") : value }));
  const selectedPropertyId = statementDraft.selectedPropertyId || "";
  const setSelectedPropertyId = (value) => setStatementDraft((prev) => ({ ...prev, selectedPropertyId: typeof value === "function" ? value(prev.selectedPropertyId || "") : value }));
  const month = statementDraft.month || _INITIAL_MONTH;
  const setMonth = (value) => setStatementDraft((prev) => ({ ...prev, month: typeof value === "function" ? value(prev.month || _INITIAL_MONTH) : value }));
  const year = statementDraft.year || _INITIAL_YEAR;
  const setYear = (value) => setStatementDraft((prev) => ({ ...prev, year: typeof value === "function" ? value(prev.year || _INITIAL_YEAR) : value }));
  const periodStart = statementDraft.periodStart || _INITIAL_PERIOD.periodStart;
  const setPeriodStart = (value) => setStatementDraft((prev) => ({ ...prev, periodStart: typeof value === "function" ? value(prev.periodStart || _INITIAL_PERIOD.periodStart) : value }));
  const periodEnd = statementDraft.periodEnd || _INITIAL_PERIOD.periodEnd;
  const setPeriodEnd = (value) => setStatementDraft((prev) => ({ ...prev, periodEnd: typeof value === "function" ? value(prev.periodEnd || _INITIAL_PERIOD.periodEnd) : value }));
  const periodEndIsCustom = Boolean(statementDraft.periodEndIsCustom);
  const setPeriodEndIsCustom = (value) => setStatementDraft((prev) => ({ ...prev, periodEndIsCustom: Boolean(value) }));
  const draftStatement = statementDraft.draftStatement || null;
  const setDraftStatement = (value) => setStatementDraft((prev) => ({ ...prev, draftStatement: typeof value === "function" ? value(prev.draftStatement || null) : value }));
  // Provisional until approved: the type follows what was done to the statement, not a choice
  const displayType = ["approved", "sent", "revised"].includes(String(draftStatement?.status || "")) ? "Final" : "Provisional";
  const approvalBlock = useApprovalGuard();
  // maker-checker: whoever first generated this draft can't approve it
  const statementSelfBlock = approvalBlock(draftStatement?.metadata?.generatedBy, "landlord statement");
  const [loadingDraft, setLoadingDraft] = useState(false);
  const [processing, setProcessing] = useState(false);
  const activeTab = statementDraft.activeTab || "workspace";
  const setActiveTab = (value) => setStatementDraft((prev) => ({ ...prev, activeTab: typeof value === "function" ? value(prev.activeTab || "workspace") : value }));
  const collapseAdditionalUnitRows = Boolean(statementDraft.collapseAdditionalUnitRows);
  const setCollapseAdditionalUnitRows = (value) => setStatementDraft((prev) => ({ ...prev, collapseAdditionalUnitRows: typeof value === "function" ? value(Boolean(prev.collapseAdditionalUnitRows)) : Boolean(value) }));
  const [processedStatements, setProcessedStatements] = useState([]);
  const [loadingProcessedContext, setLoadingProcessedContext] = useState(false);
  const [processedContextLoaded, setProcessedContextLoaded] = useState(false);
  const [pdfPreviewOpen, setPdfPreviewOpen]   = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [downloadingExcel, setDownloadingExcel] = useState(false);
  const handlePdfPreviewClose = useCallback(() => setPdfPreviewOpen(false), []);
  const [statementNotes, setStatementNotes] = useState("");
  const [savingNotes, setSavingNotes] = useState(false);

  const autoDraftTimerRef = useRef(null);
  const lastAutoLoadedSelectionRef = useRef("");
  const inFlightSelectionRef = useRef("");
  const pendingReopenContextRef = useRef(null);
  const draftAbortControllerRef = useRef(null);
  const processedAbortControllerRef = useRef(null);
  // Track last context that triggered a period-date reset so user edits to
  // periodEnd do not cause the effect to re-run and reset back to today.
  const lastResetContextRef = useRef("");
  const periodStartRef = useRef(periodStart);
  const periodEndRef = useRef(periodEnd);
  // Read periodEndIsCustom in the effect without adding it to deps (avoids circular)
  const periodEndIsCustomRef = useRef(periodEndIsCustom);
  const monthRef = useRef(month);
  const yearRef = useRef(year);
  // Keep refs in sync on every render (cheap, no extra effect)
  periodStartRef.current = periodStart;
  periodEndRef.current = periodEnd;
  periodEndIsCustomRef.current = periodEndIsCustom;
  monthRef.current = month;
  yearRef.current = year;

  const todayIso = useMemo(() => toIsoDate(new Date()), []);
  // The default close date for the selected month — today for the current/a future month,
  // else that month's own last day, so a past month's default never bleeds into the next one.
  const defaultPeriodEndIso = useMemo(() => {
    const monthEndIso = toIsoDate(getMonthEndDate(month, year));
    return monthEndIso < todayIso ? monthEndIso : todayIso;
  }, [month, year, todayIso]);

  useEffect(() => {
    if (!currentCompany?._id) return;
    if (!propertiesLoaded) dispatch(getProperties({ business: currentCompany._id }));
    if (!landlordsLoaded) dispatch(getLandlords({ company: currentCompany._id }));
  }, [currentCompany?._id]);  // eslint-disable-line react-hooks/exhaustive-deps

  const selectedProperty = useMemo(
    () => properties.find((item) => normalizeId(item?._id) === normalizeId(selectedPropertyId)) || null,
    [properties, selectedPropertyId]
  );

  const landlordId = useMemo(() => {
    const landlordsOnProperty = Array.isArray(selectedProperty?.landlords) ? selectedProperty.landlords : [];
    const primary = landlordsOnProperty.find((item) => item?.isPrimary && item?.landlordId);
    const fallback = landlordsOnProperty.find((item) => item?.landlordId);
    return normalizeId(primary?.landlordId || fallback?.landlordId);
  }, [selectedProperty]);

  const landlord = useMemo(
    () => landlords.find((item) => normalizeId(item?._id) === landlordId) || null,
    [landlords, landlordId]
  );

  const currentSelectionKey = useMemo(
    () =>
      buildStatementSelectionKey({
        companyId: currentCompany?._id || "",
        propertyId: selectedPropertyId,
        landlordId,
        statementType,
        periodStart,
        periodEnd,
      }),
    [currentCompany?._id, landlordId, periodEnd, periodStart, selectedPropertyId, statementType]
  );

  const draftSelectionKey = useMemo(
    () =>
      draftStatement?._id
        ? buildStatementSelectionKey({
            companyId: currentCompany?._id || "",
            propertyId: draftStatement?.property,
            landlordId: draftStatement?.landlord,
            statementType: resolveStatementType(draftStatement, statementType),
            periodStart: draftStatement?.periodStart,
            periodEnd: draftStatement?.periodEnd,
          })
        : "",
    [
      currentCompany?._id,
      draftStatement?._id,
      draftStatement?.property,
      draftStatement?.landlord,
      draftStatement?.periodStart,
      draftStatement?.periodEnd,
      draftStatement?.metadata?.statementType,
      draftStatement?.metadata?.workspace?.statementType,
      statementType,
    ]
  );

  const latestProcessedStatement = useMemo(
    () =>
      (Array.isArray(processedStatements) ? processedStatements : []).find(
        (item) => String(item?.status || "") !== "reversed"
      ) || null,
    [processedStatements]
  );

  const latestProcessedCutoffAt = useMemo(
    () =>
      latestProcessedStatement?.cutoffAt ||
      latestProcessedStatement?.closedAt ||
      latestProcessedStatement?.periodEnd ||
      "",
    [latestProcessedStatement]
  );

  useEffect(() => {
    const reopenDraftContext = normalizeReopenDraftContext(location.state?.reopenDraftContext);
    if (!reopenDraftContext) return;

    const reopenStartDate = new Date(`${reopenDraftContext.periodStart}T00:00:00`);
    const nextMonth = !Number.isNaN(reopenStartDate.getTime())
      ? String(reopenStartDate.getMonth() + 1)
      : monthRef.current;
    const nextYear = !Number.isNaN(reopenStartDate.getTime())
      ? String(reopenStartDate.getFullYear())
      : yearRef.current;

    pendingReopenContextRef.current = reopenDraftContext;
    lastAutoLoadedSelectionRef.current = "";
    inFlightSelectionRef.current = "";
    setDraftStatement(null);
    setStatementType(reopenDraftContext.statementType || "provisional");
    setSelectedPropertyId(reopenDraftContext.propertyId);
    setMonth(nextMonth);
    setYear(nextYear);
    setPeriodStart(reopenDraftContext.periodStart);
    setPeriodEnd(reopenDraftContext.periodEnd);

    navigate(location.pathname, { replace: true, state: null });
  }, [location.pathname, location.state, navigate]);

  useEffect(() => {
    if (!currentCompany?._id || !selectedPropertyId) {
      setProcessedStatements([]);
      setProcessedContextLoaded(false);
      return;
    }

    // Cancel any in-flight processed-context request before starting a new one
    if (processedAbortControllerRef.current) {
      processedAbortControllerRef.current.abort();
    }
    const controller = new AbortController();
    processedAbortControllerRef.current = controller;

    setLoadingProcessedContext(true);
    setProcessedContextLoaded(false);

    adminRequests
      .get(`/processed-statements/business/${currentCompany._id}`, {
        signal: controller.signal,
        params: {
          property: selectedPropertyId,
          limit: 3,
        },
      })
      .then((response) => {
        setProcessedStatements(Array.isArray(response?.data?.statements) ? response.data.statements : []);
      })
      .catch((err) => {
        if (err?.name === "CanceledError" || err?.name === "AbortError") return;
        setProcessedStatements([]);
      })
      .finally(() => {
        if (controller.signal.aborted) return;
        setLoadingProcessedContext(false);
        setProcessedContextLoaded(true);
      });

    return () => {
      controller.abort();
    };
  }, [currentCompany?._id, selectedPropertyId, landlordId]);

  useEffect(() => {
    const pendingReopenContext = pendingReopenContextRef.current;
    if (pendingReopenContext) {
      // Use refs so we read current values without adding periodStart/periodEnd to deps
      const matchesPendingSelection =
        normalizeId(selectedPropertyId) === normalizeId(pendingReopenContext.propertyId) &&
        resolveDayKey(periodStartRef.current) === resolveDayKey(pendingReopenContext.periodStart) &&
        resolveDayKey(periodEndRef.current) === resolveDayKey(pendingReopenContext.periodEnd);

      if (!processedContextLoaded || matchesPendingSelection) {
        setDraftStatement(null);
        return;
      }

      pendingReopenContextRef.current = null;
    }

    // Build a key from the things that should trigger a period-date reset.
    // Does NOT include periodEnd/periodStart — those are user-controlled values.
    // The key also does NOT change when only processedContextLoaded flips,
    // because the loaded flag is handled separately below.
    const contextKey = `${selectedPropertyId}|${month}|${year}|${latestProcessedCutoffAt || ""}`;
    const contextChanged = lastResetContextRef.current !== contextKey;
    if (!contextChanged && lastResetContextRef.current !== "") {
      // Only periodEnd/periodStart or processedContextLoaded changed — don't reset dates.
      // Still update periodStart when processedContext finishes loading (so the locked
      // start date reflects the actual last-statement cutoff).
      if (processedContextLoaded && selectedPropertyId) {
        setPeriodStart(
          getDefaultPeriodStart({
            month,
            year,
            latestProcessedCutoffAt,
            propertyDateAcquired: selectedProperty?.dateAcquired,
            todayIso,
          })
        );
      }
      return;
    }
    lastResetContextRef.current = contextKey;

    if (!selectedPropertyId) {
      // No property — clear everything including custom flag
      setPeriodEndIsCustom(false);
      const nextPeriod = buildPeriod(month, year);
      setPeriodStart(nextPeriod.periodStart);
      setPeriodEnd("");
      setDraftStatement(null);
      return;
    }

    if (!processedContextLoaded) {
      // Context is still loading — set period start from month/year only,
      // do not reset periodEnd (preserve custom date from session draft).
      setPeriodStart(buildPeriod(month, year).periodStart);
      setDraftStatement(null);
      return;
    }

    // Context changed and loaded — recalculate period start.
    // Only reset periodEnd to today if the user hasn't set a custom close date.
    setPeriodEndIsCustom(false);
    setPeriodStart(
      getDefaultPeriodStart({
        month,
        year,
        latestProcessedCutoffAt,
        propertyDateAcquired: selectedProperty?.dateAcquired,
        todayIso,
      })
    );
    // Cap at the end of the selected month for a past period, so switching to e.g. October
    // while today is in November doesn't silently pull November's dates into it — only the
    // current (or a future) month's default end stays pinned to today.
    setPeriodEnd(defaultPeriodEndIso);
    setDraftStatement(null);
  }, [month, year, selectedPropertyId, processedContextLoaded, latestProcessedCutoffAt, selectedProperty?.dateAcquired, todayIso, defaultPeriodEndIso, periodStart, periodEnd]);

  const workspace = draftStatement?.metadata?.workspace || null;
  const summary = workspace?.summary || {};
  // Self-managing landlord companies have no manager — this page renders as their own
  // "Property Performance Statement" instead of a remittance document. Company-level check
  // covers UI that renders before any statement is drafted (title, nav); summary.isSelfManaged
  // (set server-side from the same company-mode check) covers everything statement-derived.
  const isSelfManaged = isSelfManagingLandlordCompany(currentCompany) || Boolean(summary?.isSelfManaged);
  const rows = workspace?.rows || [];
  const depositMemo = workspace?.depositMemo || {};
  const depositMemoRows = Array.isArray(depositMemo?.rows) ? depositMemo.rows : [];
  const depositMemoTotals = depositMemo?.totals || {};
  const depositSettlement = workspace?.depositSettlement || {};
  const depositSettlementRows = Array.isArray(depositSettlement?.rows)
    ? depositSettlement.rows
    : [];
  const depositSettlementTotals = depositSettlement?.totals || {};
  const statementPeriodLabel = useMemo(
    () => buildStatementPeriodLabel(workspace, draftStatement || {}),
    [draftStatement?._id, draftStatement?.periodStart, draftStatement?.periodEnd, workspace]
  );
  const totals = workspace?.totals || {};
  const expenseRows = workspace?.expenseRows || workspace?.deductionRows || [];
  const additionRows = workspace?.additionRows || [];
  const directToLandlordRows = workspace?.directToLandlordRows || [];
  // Distinct from directToLandlordAmount below (which deliberately excludes deposits — a
  // deposit isn't income, so it must not inflate "Total Income This Period"). This table's
  // own footer must instead always match the rows actually listed in it, deposits included,
  // or the total silently disagrees with what's printed above it.
  const directToLandlordTableTotal = sumSectionAmounts(directToLandlordRows);
  const advanceRecoveryRows = workspace?.advanceRecoveryRows || [];
  const earlyPayoutRows = workspace?.earlyPayoutRows || [];
  const settlement = useMemo(() => getStatementSettlement(summary), [summary]);
  // Surfaces an already-processed negative statement for this property/landlord that still has
  // money outstanding, so the manager sees it right here in the workspace instead of only finding
  // it by browsing to Processed Statements and noticing the red badge themselves.
  const outstandingRecoveryStatement = useMemo(() => {
    return processedStatements.find((s) => {
      if (s?.status === "reversed") return false;
      const isNegative = Boolean(s?.isNegativeStatement) || Number(s?.amountPayableByLandlordToManager || 0) > 0;
      if (!isNegative) return false;
      const outstanding = Number(s?.amountPayableByLandlordToManager || 0) - Number(s?.amountRecovered || 0);
      return outstanding > 0;
    }) || null;
  }, [processedStatements]);
  const outstandingRecoveryAmount = outstandingRecoveryStatement
    ? Number(outstandingRecoveryStatement.amountPayableByLandlordToManager || 0) - Number(outstandingRecoveryStatement.amountRecovered || 0)
    : 0;
  const goToRecovery = useCallback((statement) => {
    navigate("/landlord/processed-statements", {
      state: {
        focusStatementId: String(statement?._id || ""),
        focusStatementNumber: statement?.sourceStatementNumber || "",
        tab: "recoveries",
      },
    });
  }, [navigate]);
  const {
    basisCollectionsLabel,
    basisCollectionsAmount,
    additionsAmount,
    commissionAmount,
    commissionTaxAmount,
    invoiceVatPassThroughLabel,
    invoiceVatPassThroughAmount,
    totalInvoiceVatReceived,
    nonCommissionDeductions,
    directToLandlordAmount,
    openingLandlordSettlementBalance,
  } = useMemo(() => {
    const commission = Number(summary?.commissionAmount || 0);
    return {
      basisCollectionsLabel: summary?.basisCollectionsLabel || "Collections",
      basisCollectionsAmount: Number(summary?.basisCollections ?? summary?.managerCollections ?? summary?.totalCollections ?? 0),
      additionsAmount: Number(summary?.additions ?? summary?.totalAdditions ?? sumSectionAmounts(additionRows)),
      commissionAmount: commission,
      commissionTaxAmount: Number(summary?.commissionTaxAmount || 0),
      invoiceVatPassThroughLabel: summary?.invoiceVatPassThroughLabel || "Invoice VAT (pass-through)",
      invoiceVatPassThroughAmount: Number(summary?.invoiceVatPassThroughAmount ?? summary?.totalInvoiceVatInvoiced ?? 0),
      totalInvoiceVatReceived: Number(summary?.totalInvoiceVatReceived ?? totals?.paidTax ?? 0),
      nonCommissionDeductions: Number(summary?.nonCommissionDeductions ?? summary?.totalExpenses ?? Math.max(sumSectionAmounts(expenseRows) - commission, 0)),
      directToLandlordAmount: Number(summary?.directToLandlordCollections ?? summary?.directToLandlordOffsets ?? summary?.totalDirectToLandlordCollections ?? sumSectionAmounts(directToLandlordRows)),
      openingLandlordSettlementBalance: Number(summary?.openingLandlordSettlementBalance ?? summary?.openingSettlementBalance ?? 0),
    };
  }, [summary, totals, additionRows, expenseRows, directToLandlordRows]);
  const utilityColumns = useMemo(() => buildUtilityColumns(workspace, rows), [workspace, rows]);
  const depositColumns = useMemo(() => buildDepositColumns(workspace, rows), [workspace, rows]);
  const statementColumns = useMemo(
    () => buildStatementColumns(workspace, utilityColumns, depositColumns),
    [workspace, utilityColumns, depositColumns]
  );
  const preparedRows = useMemo(
    () =>
      rows.map((row) => {
        const utilityMap = normalizeRowUtilities(row);
        const depositMap = normalizeRowDeposits(row);
        const enriched = {
          ...row,
          __utilityMap: utilityMap,
          __depositMap: depositMap,
          __statementColumnMap: buildPreparedStatementColumnMap({ ...row, __utilityMap: utilityMap, __depositMap: depositMap }, statementColumns),
        };
        return { ...enriched, __paymentStatus: getRowPaymentStatus(enriched) };
      }),
    [rows, statementColumns]
  );

  // Genuine concurrent multi-unit occupancy only, as computed by the backend from
  // tenant.additionalUnits (see ensureRow in landlordStatementService.js). A tenant with
  // several rows this period purely from transaction history (a mid-period transfer, or a
  // stray invoice at an old unit) is NOT "multi-unit" — the Multi toggle must not merge or
  // badge those rows. Only rows where the backend reports multiUnitCount > 1 qualify.
  const statementDisplayRows = useMemo(() => {
    if (!collapseAdditionalUnitRows) {
      return preparedRows.map((row) => {
        const backendCount = Number(row?.multiUnitCount || 1);
        const backendLabels = Array.isArray(row?.multiUnitLabels) && row.multiUnitLabels.length > 0
          ? row.multiUnitLabels
          : [row.unit].filter(Boolean);
        return {
          ...row,
          multiUnitCount: backendCount,
          displayUnitLabel: row.unit,
          allUnitLabels: backendLabels,
        };
      });
    }

    const grouped = new Map();

    preparedRows.forEach((row) => {
      const tenantKey = String(row?.tenantId || "");
      const isGenuineMultiUnit = tenantKey && Number(row?.multiUnitCount || 1) > 1;
      if (!isGenuineMultiUnit) {
        // Not genuine multi-unit occupancy (vacant, or a tenant whose multiple rows this
        // period are just transaction-history artifacts) — keep as its own separate,
        // unmerged, unbadged row.
        const uniqueKey = `single:${row?.unitId || row?.unit || Math.random()}:${tenantKey || "vacant"}`;
        grouped.set(uniqueKey, {
          ...row,
          multiUnitCount: 1,
          displayUnitLabel: row.unit,
          allUnitLabels: [row.unit].filter(Boolean),
        });
        return;
      }

      const existing = grouped.get(tenantKey);
      if (!existing) {
        grouped.set(tenantKey, {
          ...row,
          multiUnitCount: Number(row?.multiUnitCount || 1),
          allUnitLabels: Array.isArray(row?.multiUnitLabels) && row.multiUnitLabels.length > 0
            ? [...row.multiUnitLabels]
            : [row.unit].filter(Boolean),
          displayUnitLabel: row.unit,
          __utilityMap: { ...(row.__utilityMap || {}) },
          __depositMap: { ...(row.__depositMap || {}) },
        });
        return;
      }

      if (row?.unit && !existing.allUnitLabels.includes(String(row.unit))) {
        existing.allUnitLabels.push(String(row.unit));
      }

      [
        "openingBalance",
        "balanceBF",
        "invoicedRent",
        "invoicedTax",
        "paidRent",
        "paidTax",
        "totalPaid",
        "closingBalance",
        "balanceCF",
        "balance",
        "received",
        "fromCredit",
        "priorPeriodAdjustment",
        "frozenBalanceBF",
        "managerChargesOwed",
        "totalUtilityInvoiced",
      ].forEach((field) => {
        existing[field] = Number(existing[field] || 0) + Number(row[field] || 0);
      });

      const utilityMap = existing.__utilityMap;
      Object.entries(row.__utilityMap || {}).forEach(([utilityKey, utilityPhases]) => {
        const curr = utilityMap[utilityKey];
        if (curr) {
          curr.invoiced += Number(utilityPhases?.invoiced || 0);
          curr.paid += Number(utilityPhases?.paid || 0);
          if (!curr.label) curr.label = utilityPhases?.label || utilityKey;
        } else {
          utilityMap[utilityKey] = {
            invoiced: Number(utilityPhases?.invoiced || 0),
            paid: Number(utilityPhases?.paid || 0),
            label: utilityPhases?.label || utilityKey,
          };
        }
      });

      const depositMap = existing.__depositMap;
      Object.entries(row.__depositMap || {}).forEach(([depositKey, depositPhases]) => {
        const curr = depositMap[depositKey];
        if (curr) {
          curr.invoiced += Number(depositPhases?.invoiced || 0);
          curr.paid += Number(depositPhases?.paid || 0);
          if (!curr.label) curr.label = depositPhases?.label || "Deposit";
        } else {
          depositMap[depositKey] = {
            invoiced: Number(depositPhases?.invoiced || 0),
            paid: Number(depositPhases?.paid || 0),
            label: depositPhases?.label || "Deposit",
          };
        }
      });
    });

    return Array.from(grouped.values())
      .map((row) => ({
        ...row,
        __statementColumnMap: buildPreparedStatementColumnMap(row, statementColumns),
        displayUnitLabel:
          row.allUnitLabels.length > 1
            ? `${row.allUnitLabels[0]} + ${row.allUnitLabels.length - 1} more`
            : row.allUnitLabels[0] || row.unit,
      }))
      .sort((a, b) =>
        String(a.displayUnitLabel || a.unit || "").localeCompare(
          String(b.displayUnitLabel || b.unit || ""),
          undefined,
          { numeric: true }
        )
      );
  }, [collapseAdditionalUnitRows, preparedRows, statementColumns]);
  const [rowFilter, setRowFilter] = useTabState(`${location.pathname}:rowFilter`, "all");

  const collectionStats = useMemo(() => {
    if (!draftStatement || !preparedRows.length) return null;
    const totalInvoiced = Number(totals.invoicedRent || 0) +
      statementColumns.reduce((s, c) => s + Number(c.invoiced || 0), 0);
    const totalCollected = Number(totals.paidRent || 0) +
      statementColumns.reduce((s, c) => s + Number(c.paid || 0), 0);
    const rate = totalInvoiced > 0 ? Math.round((totalCollected / totalInvoiced) * 100) : null;
    let paidCount = 0, partialCount = 0, unpaidCount = 0, nobillCount = 0, vacantCount = 0;
    preparedRows.forEach((row) => {
      const s = row.__paymentStatus;
      if (s === "paid") paidCount++;
      else if (s === "partial") partialCount++;
      else if (s === "unpaid") unpaidCount++;
      else if (s === "nobill") nobillCount++;
      else if (s === "vacant") vacantCount++;
    });
    return { totalInvoiced, totalCollected, rate, paid: paidCount, partial: partialCount, unpaid: unpaidCount, nobill: nobillCount, vacant: vacantCount, occupied: paidCount + partialCount + unpaidCount + nobillCount };
  }, [draftStatement, totals, statementColumns, preparedRows]);

  const filteredTableRows = useMemo(() => {
    if (rowFilter === "all") return statementDisplayRows;
    return statementDisplayRows.filter((r) => r.__paymentStatus === rowFilter);
  }, [statementDisplayRows, rowFilter]);

  const nonDepositAdditionRows = useMemo(
    () => additionRows.filter((item) => String(item?.category || "") !== "deposit_remittance"),
    [additionRows]
  );
  const nonDepositExpenseRows = useMemo(
    () => expenseRows.filter((item) => String(item?.category || "") !== "deposit_direct_offset"),
    [expenseRows]
  );
  const depositSettlementAdditionRows = useMemo(() => {
    const raw = depositSettlementRows.filter(
      (item) =>
        String(item?.effect || "").toLowerCase() === "addition" &&
        String(item?.holder || "").toLowerCase() === "landlord"
    );
    // Consolidate: group by unit+holder so a tenant who paid in instalments appears once
    const map = new Map();
    for (const item of raw) {
      const key = `${item?.unit || ""}::${item?.holder || ""}`;
      if (map.has(key)) {
        map.get(key).amount = Number(map.get(key).amount || 0) + Number(item?.amount || 0);
      } else {
        map.set(key, { ...item, amount: Number(item?.amount || 0) });
      }
    }
    return Array.from(map.values());
  }, [depositSettlementRows]);
  const hasWorkspaceDetailSections =
    nonDepositExpenseRows.length > 0 ||
    nonDepositAdditionRows.length > 0 ||
    directToLandlordRows.length > 0 ||
    depositSettlementRows.length > 0 ||
    depositMemoRows.length > 0 ||
    advanceRecoveryRows.length > 0 ||
    earlyPayoutRows.length > 0;
  const hasInvoiceVatColumn = useMemo(
    () =>
      Number(summary?.totalInvoiceVatInvoiced || 0) > 0 ||
      Number(summary?.totalInvoiceVatReceived || 0) > 0 ||
      preparedRows.some(
        (row) => Number(row?.invoicedTax || 0) > 0 || Number(row?.paidTax || 0) > 0
      ),
    [preparedRows, summary]
  );
  const statementColSpan = 8 + (hasInvoiceVatColumn ? 2 : 0) + statementColumns.length * 2;
  const hasFuturePeriodDate =
    isFutureIsoDate(periodStart, todayIso) || isFutureIsoDate(periodEnd, todayIso);
  const hasValidPeriodSelection =
    Boolean(periodStart) &&
    Boolean(periodEnd) &&
    !hasFuturePeriodDate &&
    new Date(periodStart) <= new Date(periodEnd);

  const loadDraftWorkspace = async (options = {}) => {
    const requestedSelectionKey =
      options.selectionKey ||
      buildStatementSelectionKey({
        companyId: currentCompany?._id || "",
        propertyId: selectedPropertyId,
        landlordId,
        statementType,
        periodStart,
        periodEnd,
      });

    if (!currentCompany?._id || !selectedPropertyId) {
      setDraftStatement(null);
      return;
    }

    if (!periodStart || !periodEnd) {
      setDraftStatement(null);
      return;
    }

    if (hasFuturePeriodDate) {
      toast.error("Statement dates cannot be in the future");
      setDraftStatement(null);
      return;
    }

    if (new Date(periodStart) > new Date(periodEnd)) {
      toast.error("Select a valid statement period");
      setDraftStatement(null);
      return;
    }

    // Cancel any previous in-flight draft generation
    if (draftAbortControllerRef.current) {
      draftAbortControllerRef.current.abort();
    }
    const controller = new AbortController();
    draftAbortControllerRef.current = controller;

    setLoadingDraft(true);
    try {
      const result = await dispatch(
        createDraftStatement({
          propertyId: selectedPropertyId,
          landlordId: landlordId || undefined,
          periodStart,
          periodEnd,
          statementType,
          // Deliberately NOT sending statementNotes here — this call also fires
          // automatically (debounced) on every property/period switch, and statementNotes
          // is never reset on switch. Sending it would silently overwrite a DIFFERENT
          // statement's already-saved notes with whatever was left over from the one
          // previously being viewed. Notes have their own dedicated save path
          // (handleSaveNotes / PATCH /statements/:id/notes) — regenerating the financial
          // lines should never have a side effect on notes at all.
          refresh: options.refresh !== false,
          _signal: controller.signal,
        })
      );

      if (controller.signal.aborted) return;

      // Backend now returns { statement, lines } in one call — no second getStatement needed.
      const nextStatement = result?.statement || null;

      const nextPeriodStart = nextStatement?.periodStart ? toIsoDate(nextStatement.periodStart) : periodStart;
      const nextPeriodEnd = nextStatement?.periodEnd ? toIsoDate(nextStatement.periodEnd) : periodEnd;
      const nextSelectionKey = buildStatementSelectionKey({
        companyId: currentCompany?._id || "",
        propertyId: nextStatement?.property || selectedPropertyId,
        landlordId: nextStatement?.landlord || landlordId,
        statementType: resolveStatementType(nextStatement, statementType),
        periodStart: nextPeriodStart,
        periodEnd: nextPeriodEnd,
      });

      lastAutoLoadedSelectionRef.current = nextSelectionKey || requestedSelectionKey;

      if (nextStatement?.periodStart && nextPeriodStart !== periodStart) {
        setPeriodStart(nextPeriodStart);
      }
      if (nextStatement?.periodEnd && nextPeriodEnd !== periodEnd) {
        setPeriodEnd(nextPeriodEnd);
      }

      pendingReopenContextRef.current = null;
      setDraftStatement(nextStatement);
      setStatementNotes(nextStatement?.notes || "");
    } catch (error) {
      if (error?.name === "CanceledError" || error?.name === "AbortError") return;
      lastAutoLoadedSelectionRef.current = requestedSelectionKey;
      pendingReopenContextRef.current = null;
      toast.error(error?.response?.data?.message || "Failed to load landlord statement workspace");
      setDraftStatement(null);
    } finally {
      // Was this request superseded/cancelled? Skip cleanup so a newer in-flight
      // request's state doesn't get stomped on by this stale one finishing late.
      // (No `return` here — that would silently swallow whatever the try/catch
      // above produced, which is exactly what no-unsafe-finally warns about.)
      if (!controller.signal.aborted) {
        if (inFlightSelectionRef.current === requestedSelectionKey) {
          inFlightSelectionRef.current = "";
        }
        setLoadingDraft(false);
      }
    }
  };

  useEffect(() => {
    if (!selectedPropertyId || !processedContextLoaded || !hasValidPeriodSelection) {
      setDraftStatement(null);
      lastAutoLoadedSelectionRef.current = "";
      inFlightSelectionRef.current = "";
      if (autoDraftTimerRef.current) {
        window.clearTimeout(autoDraftTimerRef.current);
        autoDraftTimerRef.current = null;
      }
      return;
    }

    if (
      draftStatement?._id &&
      draftSelectionKey &&
      currentSelectionKey &&
      draftSelectionKey !== currentSelectionKey &&
      !loadingDraft
    ) {
      setDraftStatement(null);
    }
  }, [
    currentSelectionKey,
    draftSelectionKey,
    draftStatement?._id,
    hasValidPeriodSelection,
    loadingDraft,
    processedContextLoaded,
    selectedPropertyId,
  ]);

  useEffect(() => {
    if (!selectedPropertyId || !processedContextLoaded || !hasValidPeriodSelection || loadingDraft) {
      if (autoDraftTimerRef.current) {
        window.clearTimeout(autoDraftTimerRef.current);
        autoDraftTimerRef.current = null;
      }
      return undefined;
    }

    if (!currentSelectionKey) {
      return undefined;
    }

    if (draftStatement?._id && draftSelectionKey === currentSelectionKey) {
      return undefined;
    }

    if (
      inFlightSelectionRef.current === currentSelectionKey ||
      lastAutoLoadedSelectionRef.current === currentSelectionKey
    ) {
      return undefined;
    }

    if (autoDraftTimerRef.current) {
      window.clearTimeout(autoDraftTimerRef.current);
    }

    autoDraftTimerRef.current = window.setTimeout(async () => {
      inFlightSelectionRef.current = currentSelectionKey;
      await loadDraftWorkspace({ selectionKey: currentSelectionKey });
    }, 450);

    return () => {
      if (autoDraftTimerRef.current) {
        window.clearTimeout(autoDraftTimerRef.current);
        autoDraftTimerRef.current = null;
      }
    };
  }, [
    currentSelectionKey,
    draftSelectionKey,
    draftStatement?._id,
    hasValidPeriodSelection,
    loadingDraft,
    processedContextLoaded,
    selectedPropertyId,
  ]);

  // Approve & close (Dec 2026): one confirmation does both. Approving no longer waits for a separate
  // Process step, so what the checker approves is what gets posted. Closing regenerates the statement
  // at its cut-off: the checks fetch those figures next to the draft's, and if anything changed the
  // checker sees before/after first. The server refuses (409) if they move again before posting.
  // An approved statement that was never closed (older ones, or one where closing failed) opens the
  // same confirmation in "close" mode.
  const isApprovedStatement = ["approved", "sent"].includes(String(draftStatement?.status || ""));
  const isCompanyAdmin = Boolean(currentUser?.adminAccess || currentUser?.isSystemAdmin || currentUser?.superAdminAccess);

  // Started when the pointer reaches the button, so the confirmation usually opens already filled.
  // Reused for 30s per version of the draft and period; fixing something elsewhere (vouchers,
  // readings, receipts) doesn't change the draft, so older results are fetched again.
  const closeChecksRef = useRef(null);
  const prefetchCloseChecks = () => {
    if (!draftStatement?._id) return null;
    const key = `${draftStatement._id}:${draftStatement.updatedAt || ""}:${draftStatement.status}:${periodStart}:${periodEnd}`;
    if (closeChecksRef.current?.key !== key || Date.now() - closeChecksRef.current.at > 30000) {
      const promise = adminRequests
        .get(`/statements/${draftStatement._id}/close-checks`, { params: { periodStart, periodEnd } })
        .then(({ data }) => data?.data || {});
      promise.catch(() => { if (closeChecksRef.current?.key === key) closeChecksRef.current = null; });
      closeChecksRef.current = { key, promise, at: Date.now() };
    }
    return closeChecksRef.current.promise;
  };

  // The cut-off, anything worth sorting out first (warnings only, never blocking), whether it can be
  // closed now, and the figures closing would post.
  const openApproveCheck = async () => {
    if (!canApproveStatement) {
      toast.warning("You do not have permission to approve landlord statements");
      return;
    }
    if (!draftStatement?._id) return;
    if (!hasValidPeriodSelection) {
      toast.error("Select a valid statement period first");
      return;
    }
    const mode = isApprovedStatement ? "close" : "approve";
    setApproveCheck({ mode, loading: true, warnings: [], cutoffAt: draftStatement.periodEnd });
    try {
      setApproveCheck({ mode, loading: false, ...(await prefetchCloseChecks()) });
    } catch {
      closeChecksRef.current = null; // let the next click try again
      setApproveCheck({ mode, loading: false, warnings: [], cutoffAt: draftStatement.periodEnd, failed: true });
    }
  };

  const afterClosed = (processed) => {
    toast.success("Statement closed and posted");
    clearStatementDraft();
    const isNegative = Boolean(processed?.isNegativeStatement) || Number(processed?.amountPayableByLandlordToManager || 0) > 0;
    // A negative statement lands the manager straight on its Recoveries row instead of a
    // plain list they'd have to search through to find the Record Recovery button.
    navigate("/landlord/processed-statements", isNegative ? {
      state: {
        focusStatementId: String(processed?._id || ""),
        focusStatementNumber: processed?.sourceStatementNumber || "",
        tab: "recoveries",
      },
    } : undefined);
  };

  const handleConfirmCheck = async () => {
    const check = approveCheck;
    if (!check || !draftStatement?._id || processing) return;
    if (!canApproveStatement) {
      toast.warning("You do not have permission to approve landlord statements");
      return;
    }
    const readiness = check.readiness || {};
    // checks that failed to load: approve only, never post blind
    const closing = Boolean(readiness.canClose && readiness.figures);
    setProcessing(true);
    try {
      if (check.mode === "approve") {
        try {
          await dispatch(approveStatement(draftStatement._id, "Approved from landlord statement workspace"));
        } catch (error) {
          toast.error(error?.response?.data?.message || "Failed to approve statement");
          return;
        }
        const full = await dispatch(getStatement(draftStatement._id)).catch(() => null);
        if (full?.statement) {
          setDraftStatement(full.statement);
          setStatementNotes(full.statement.notes || "");
        } else {
          setDraftStatement((prev) => (prev ? { ...prev, status: "approved" } : prev));
        }
        closeChecksRef.current = null;
        if (!closing) {
          setApproveCheck(null);
          toast.success(readiness.blockers?.length ? "Statement approved. It still needs closing." : "Statement approved");
          return;
        }
      } else if (!closing) {
        return;
      }

      try {
        const { data } = await adminRequests.post("/processed-statements", {
          statementId: draftStatement._id,
          propertyId: selectedPropertyId,
          businessId: currentCompany?._id,
          periodStart,
          periodEnd,
          expectedFigures: readiness.figures.now,
        });
        setApproveCheck(null);
        afterClosed(data?.statement);
      } catch (error) {
        const body = error?.response?.data;
        if (error?.response?.status === 409 && body?.code === "FIGURES_CHANGED") {
          // something was recorded in the last moments: show it and ask again; nothing was posted
          setApproveCheck({
            ...check,
            mode: "close",
            readiness: { ...readiness, figures: { draft: readiness.figures.now, now: body.figures, changes: body.changes || [] } },
            changedAgain: true,
          });
          toast.warning(check.mode === "approve" ? "Approved, but the figures changed just now. Review them to close." : "The figures changed just now. Review them to close.");
          return;
        }
        setApproveCheck(null);
        toast.error(`${check.mode === "approve" ? "Approved, but not closed: " : ""}${body?.message || "Failed to close statement"}`);
      }
    } finally {
      setProcessing(false);
    }
  };

  const handleSaveNotes = async () => {
    if (!draftStatement?._id) return;
    setSavingNotes(true);
    try {
      await adminRequests.patch(`/statements/${draftStatement._id}/notes`, { notes: statementNotes });
      setDraftStatement((prev) => prev ? { ...prev, notes: statementNotes } : prev);
      toast.success("Notes saved");
    } catch (error) {
      toast.error(error?.response?.data?.message || "Failed to save notes");
    } finally {
      setSavingNotes(false);
    }
  };

  const handlePreviewPdf = () => {
    if (!canExportStatement) {
      toast.warning("You do not have permission to view landlord statements");
      return;
    }
    if (draftStatement?._id) setPdfPreviewOpen(true);
  };

  const handleDownloadPdf = async () => {
    if (!canExportStatement) {
      toast.warning("You do not have permission to download landlord statements");
      return;
    }
    if (!draftStatement?._id || downloadingPdf) return;
    setDownloadingPdf(true);
    try {
      // Same longer allowance as the print preview — a cold Puppeteer render can exceed the
      // client's default 30s timeout, especially under load.
      const { data, headers } = await fetchDocumentBlob(`/statements/${draftStatement._id}/pdf`);
      const url = window.URL.createObjectURL(new Blob([data], { type: "application/pdf" }));
      const propName = selectedProperty?.propertyName || selectedProperty?.name || "Property";
      const period = periodStart ? periodStart.slice(0, 7) : "";
      const a = document.createElement("a");
      a.href = url;
      a.download = filenameFrom(headers?.["content-disposition"], `Statement-${propName.replace(/\s+/g, "_")}-${period}.pdf`);
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.URL.revokeObjectURL(url);
    } catch (error) {
      toast.error(error?.response?.data?.message || "Failed to download statement PDF");
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handleDownloadExcel = async () => {
    if (!canExportStatement) {
      toast.warning("You do not have permission to download landlord statements");
      return;
    }
    if (!draftStatement?._id || downloadingExcel) return;
    setDownloadingExcel(true);
    try {
      const propName = selectedProperty?.propertyName || selectedProperty?.name || "Property";
      await downloadStatementExcel(draftStatement._id, `Statement-${propName.replace(/\s+/g, "_")}.xlsx`);
    } catch (error) {
      toast.error(await excelErrorMessage(error));
    } finally {
      setDownloadingExcel(false);
    }
  };

  const propertyOptions = useMemo(() => properties.map((p) => ({ value: p._id, label: getPropertyLabel(p) })), [properties]);

  return (
    <DashboardLayout lockContentScroll>
      <div className="flex h-full min-h-0 flex-col overflow-hidden bg-slate-100">

        {/* ── TOP CONTROLS: filter/action row, then tabs + workspace summary row ── */}
        <div className="flex-none">
          <ListToolbar>
            <div className="w-56">
              <AppSelect
                value={selectedPropertyId}
                onChange={setSelectedPropertyId}
                options={propertyOptions}
                placeholder="Property"
                searchable
                compact
              />
            </div>
            <ListToolbar.Divider />
            <div className="w-24">
              <AppSelect
                value={month}
                onChange={setMonth}
                options={MONTH_SELECT_OPTIONS}
                placeholder="Month"
                compact
              />
            </div>
            <ListToolbar.Input type="number" width="w-16" value={year} onChange={(e) => setYear(e.target.value)} />
            <ListToolbar.Divider />
            {latestProcessedCutoffAt ? (
              // Locked — must continue from the day after the last statement closed.
              <span className="flex h-[22px] shrink-0 items-center gap-1.5 border border-slate-200 bg-slate-100 px-2 text-[10px] font-semibold text-slate-500">
                {periodStart || "—"}
                <span className="bg-slate-200 px-1 text-[9px] font-bold uppercase">locked</span>
              </span>
            ) : (
              <ListToolbar.Input
                type="date"
                width="w-[6.5rem]"
                value={periodStart}
                max={todayIso}
                onChange={(e) => setPeriodStart(e.target.value)}
                title="First statement — pick a start date"
              />
            )}
            <span className="text-[10px] text-slate-400">to</span>
            <ListToolbar.Input
              type="date"
              width="w-[6.5rem]"
              value={periodEnd}
              min={periodStart || undefined}
              max={todayIso}
              onChange={(e) => {
                const v = e.target.value;
                setPeriodEnd(v);
                setPeriodEndIsCustom(v !== defaultPeriodEndIso && v !== "");
              }}
              title="Defaults to today, or the month's last day for a past period — change to close the period earlier"
            />
            {periodEnd && periodEnd !== defaultPeriodEndIso && (
              <span className="shrink-0 border border-amber-200 bg-amber-50 px-1 text-[9px] font-bold uppercase text-amber-700">Custom</span>
            )}
            <ListToolbar.Button
              icon={FaSyncAlt}
              onClick={() => loadDraftWorkspace({ refresh: true })}
              disabled={!canCreateStatement || !selectedPropertyId || loadingDraft || loadingProcessedContext || !hasValidPeriodSelection}
            >
              {loadingDraft ? "Loading…" : loadingProcessedContext ? "Checking…" : "Generate"}
            </ListToolbar.Button>

            <div className="ml-auto flex items-center gap-1">
              {draftStatement?.status && (
                <span className={`shrink-0 border px-1.5 text-[10px] font-bold uppercase ${
                  draftStatement.status === "approved" ? "border-emerald-200 bg-emerald-50 text-emerald-700" :
                  draftStatement.status === "sent"     ? "border-sky-200 bg-sky-50 text-sky-700" :
                  "border-amber-200 bg-amber-50 text-amber-700"
                }`}>
                  {displayType} · {draftStatement.status}
                </span>
              )}
              <ListToolbar.Button
                icon={FaPrint}
                variant="outline"
                onClick={handlePreviewPdf}
                disabled={!canExportStatement || !draftStatement?._id || pdfPreviewOpen}
                title="Preview & print statement"
              >
                Print
              </ListToolbar.Button>
              <ListToolbar.Button
                icon={FaDownload}
                variant="outline"
                onClick={handleDownloadPdf}
                disabled={!canExportStatement || !draftStatement?._id || downloadingPdf}
                title="Download PDF to device"
              >
                Download
              </ListToolbar.Button>
              <ListToolbar.Button
                icon={FaFileExcel}
                variant="outline"
                onClick={handleDownloadExcel}
                disabled={!canExportStatement || !draftStatement?._id || downloadingExcel}
                title="Download as an Excel workbook"
              >
                {downloadingExcel ? "Exporting…" : "Excel"}
              </ListToolbar.Button>
              <ListToolbar.Divider />
              <ListToolbar.Button
                icon={isApprovedStatement ? FaFileAlt : FaCheckCircle}
                variant={isApprovedStatement ? undefined : "outlineOk"}
                onClick={openApproveCheck}
                onMouseEnter={() => { if (canApproveStatement && draftStatement?._id && (isApprovedStatement || !statementSelfBlock)) prefetchCloseChecks(); }}
                disabled={!canApproveStatement || !draftStatement?._id || processing || !hasValidPeriodSelection || (!isApprovedStatement && !!statementSelfBlock) || !["draft", "reviewed", "approved", "sent"].includes(String(draftStatement?.status || ""))}
                title={
                  !draftStatement?._id ? "Generate a draft first" :
                  !canApproveStatement ? "You do not have permission to approve statements" :
                  !isApprovedStatement && statementSelfBlock ? statementSelfBlock :
                  isApprovedStatement ? "Approved but not yet closed: post it to the landlord's account" :
                  isCompanyAdmin ? "Approve this statement and post it to the landlord's account" :
                  "Approve this statement; an admin then closes it"
                }
              >
                {processing ? "Working…" : isApprovedStatement ? "Close" : isCompanyAdmin ? "Approve & close" : "Approve"}
              </ListToolbar.Button>
            </div>
          </ListToolbar>

          <ListToolbar>
            {[
              { id: "workspace", label: "Workspace" },
              { id: "summary", label: "Summary" },
            ].map((tab) => (
              <ListToolbar.Button
                key={tab.id}
                variant={activeTab === tab.id ? "dark" : "outline"}
                onClick={() => setActiveTab(tab.id)}
              >
                {tab.label}
              </ListToolbar.Button>
            ))}

            {activeTab === "workspace" && draftStatement && (
              <>
                <ListToolbar.Divider />
                <span className="text-xs font-black text-slate-900">
                  {selectedProperty ? getPropertyLabel(selectedProperty) : "Statement Workspace"}
                </span>
                {landlord && (
                  <span className="truncate text-[10px] text-slate-500">· {landlord.name || landlord.fullName || ""}</span>
                )}
                <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] text-slate-700">{statementPeriodLabel}</span>
                {collectionStats && collectionStats.rate !== null && (
                  <span className={`shrink-0 text-[10px] font-bold ${
                    collectionStats.rate >= 80 ? "text-emerald-700" :
                    collectionStats.rate >= 50 ? "text-amber-700" : "text-red-700"
                  }`}>
                    {collectionStats.rate}% collected · {collectionStats.occupied} occ
                    {collectionStats.vacant > 0 && ` · ${collectionStats.vacant} vac`}
                    {collectionStats.nobill > 0 && ` · ${collectionStats.nobill} no bill`}
                    {collectionStats.unpaid > 0 && ` · ${collectionStats.unpaid} unpaid`}
                  </span>
                )}
                <ListToolbar.Divider />
                {preparedRows.length > 0 && [
                  { key: "all",     label: `All·${preparedRows.length}`,                cls: "border-slate-300 bg-white text-slate-700" },
                  { key: "unpaid",  label: `Unpaid·${collectionStats?.unpaid ?? 0}`,   cls: "border-red-200 bg-red-50 text-red-700" },
                  { key: "partial", label: `Partial·${collectionStats?.partial ?? 0}`, cls: "border-amber-200 bg-amber-50 text-amber-700" },
                  { key: "paid",    label: `Paid·${collectionStats?.paid ?? 0}`,       cls: "border-emerald-200 bg-emerald-50 text-emerald-700" },
                  { key: "nobill",  label: `No Bill·${collectionStats?.nobill ?? 0}`,  cls: "border-slate-200 bg-slate-50 text-slate-500" },
                  { key: "vacant",  label: `Vacant·${collectionStats?.vacant ?? 0}`,   cls: "border-slate-200 bg-slate-50 text-slate-500" },
                ].map((chip) => (
                  <button
                    key={chip.key}
                    type="button"
                    onClick={() => setRowFilter(chip.key)}
                    className={`h-[22px] shrink-0 border px-2 text-[10px] font-semibold transition-colors ${chip.cls} ${
                      rowFilter === chip.key ? "font-bold ring-1 ring-slate-700" : "opacity-70 hover:opacity-100"
                    }`}
                  >
                    {chip.label}
                  </button>
                ))}
                <ListToolbar.Divider />
                <ListToolbar.Button
                  variant={collapseAdditionalUnitRows ? "dark" : "outline"}
                  onClick={() => setCollapseAdditionalUnitRows(!collapseAdditionalUnitRows)}
                  title="Toggle multi-unit row collapsing"
                >
                  {collapseAdditionalUnitRows ? "Multi ▲" : "Multi ▼"}
                </ListToolbar.Button>
              </>
            )}
          </ListToolbar>
        </div>

        {draftStatement && (settlement.isNegative || outstandingRecoveryStatement) && (
          <div className="mx-4 mt-3 border-l-[3px] border-red-700 bg-red-50 px-3 py-2">
            <p className="flex items-center gap-1.5 text-[9px] font-bold uppercase tracking-widest text-red-700">
              <FaExclamationTriangle size={10} /> Action Required
            </p>
            {settlement.isNegative && (
              <p className="mt-1 text-xs text-red-800">
                For this period, the landlord owes the manager <strong>{currency(settlement.amount)}</strong>.{" "}
                {isApprovedStatement
                  ? "Close this statement, then record the landlord's payment from Processed Statements."
                  : "Approve & close this statement, then record the landlord's payment from Processed Statements."}
              </p>
            )}
            {outstandingRecoveryStatement && (
              <p className={`text-xs text-red-800 ${settlement.isNegative ? "mt-1" : ""}`}>
                A prior statement ({fmtDate(outstandingRecoveryStatement.periodStart)} – {fmtDate(outstandingRecoveryStatement.periodEnd)}) still owes the manager{" "}
                <strong>{currency(outstandingRecoveryAmount)}</strong>.{" "}
                <button
                  type="button"
                  onClick={() => goToRecovery(outstandingRecoveryStatement)}
                  className="font-bold underline hover:no-underline"
                >
                  Record Recovery →
                </button>
              </p>
            )}
          </div>
        )}

        {/* ── MAIN CONTENT ─────────────────────────────────────────────── */}
        {!selectedPropertyId ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center">
            <div className="flex h-14 w-14 items-center justify-center bg-slate-100">
              <FaFileAlt className="text-slate-800" size={22} />
            </div>
            <div>
              <p className="text-sm font-bold text-slate-700">Select a Property</p>
              <p className="mt-1 max-w-xs text-xs text-slate-400">Choose a property from the filter above to load the landlord statement workspace.</p>
            </div>
          </div>
        ) : !draftStatement ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center">
            <div className={`flex h-14 w-14 items-center justify-center ${loadingDraft ? "bg-slate-100" : "bg-slate-200/60"}`}>
              <FaSyncAlt className={`${loadingDraft ? "animate-spin text-slate-800" : "text-slate-400"}`} size={22} />
            </div>
            <div>
              <p className="text-sm font-bold text-slate-700">{loadingDraft ? "Building Statement…" : "No Statement Loaded"}</p>
              <p className="mt-1 max-w-xs text-xs text-slate-400">{loadingDraft ? "Compiling workspace from ledger data…" : "Click Generate to load the statement for this period."}</p>
            </div>
          </div>
        ) : (
          <>
            {activeTab === "summary" ? (

              /* ══════════ SUMMARY TAB ══════════ */
              <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                {/* Header */}
                <div className="flex-shrink-0 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3 py-1.5">
                  <div className="flex min-w-0 flex-wrap items-baseline gap-2">
                    <span className="text-[10px] font-bold uppercase tracking-widest text-slate-500">{isSelfManaged ? "Property Performance Statement" : "Landlord Statement"}</span>
                    <span className="text-[11px] font-bold text-slate-900">{selectedProperty ? getPropertyLabel(selectedProperty) : "Statement Summary"}</span>
                    {landlord && (
                      <span className="text-[10px] text-slate-500">· {landlord.name || landlord.fullName || ""}</span>
                    )}
                  </div>
                  <div className="flex items-center gap-3 text-[10px] text-slate-600">
                    <span>Period: <b className="text-slate-900">{statementPeriodLabel}</b></span>
                    <span title={displayType === "Provisional" ? "A preview as at now: nothing is posted or closed until it is approved and processed" : "Approved: this is the statement the landlord is paid on"}>Type: <b className="text-slate-900">{displayType}</b></span>
                  </div>
                </div>

                {/* KPI strip */}
                <div className="flex-shrink-0 grid grid-cols-2 divide-x divide-slate-100 border-b border-slate-200 bg-white md:grid-cols-5">
                  <div className="px-5 py-4">
                    <p className="text-[9px] font-bold uppercase tracking-widest text-slate-400">Opening Balance</p>
                    <p className="mt-1.5 text-base font-bold text-slate-900">{currency(summary.openingBalance)}</p>
                  </div>
                  <div className="px-5 py-4">
                    <p className="text-[9px] font-bold uppercase tracking-widest text-slate-400">Closing Balance</p>
                    <p className="mt-1.5 text-base font-bold text-slate-900">{currency(summary.closingBalance)}</p>
                  </div>
                  <div className="px-5 py-4">
                    <p className="text-[9px] font-bold uppercase tracking-widest text-slate-400">Occupied Units</p>
                    <p className="mt-1.5 text-base font-bold text-slate-900">{Number(summary.occupiedUnits || 0)}</p>
                  </div>
                  <div className="px-5 py-4">
                    <p className="text-[9px] font-bold uppercase tracking-widest text-amber-500">Unapplied Credits</p>
                    <p className="mt-1.5 text-base font-bold text-amber-700">{currency(summary.unappliedPayments || 0)}</p>
                  </div>
                  <div className={`px-5 py-4 ${settlement.isNegative ? "bg-red-50" : "bg-slate-100"}`}>
                    <p className={`text-[9px] font-bold uppercase tracking-widest ${settlement.isNegative ? "text-red-500" : "text-slate-500"}`}>
                      {settlement.label}
                    </p>
                    <p className={`mt-1.5 text-base font-bold ${settlement.isNegative ? "text-red-700" : "text-slate-900"}`}>
                      {currency(settlement.amount)}
                    </p>
                  </div>
                </div>

                {/* Scrollable breakdown */}
                <div className="min-h-0 flex-1 overflow-y-auto bg-slate-50">
                  {Number(summary.unappliedPayments || 0) > 0 && (
                    <div className="px-5 pt-4">
                      <div className="flex items-start gap-3 border border-amber-200 bg-amber-50 px-4 py-3">
                        <div className="mt-0.5 h-2 w-2 flex-shrink-0 bg-amber-400" />
                        <p className="text-xs text-amber-800">
                          Unapplied tenant credits are carried separately from allocated rent and utility receipts. They reduce the tenant net position but do not count as paid until allocated to actual bills.
                        </p>
                      </div>
                    </div>
                  )}
                  <div className="p-5">
                    <div className="overflow-hidden border border-slate-200 bg-white shadow-sm">
                      <div className="border-b border-slate-100 bg-slate-50 px-5 py-2.5">
                        <p className="text-[9px] font-bold uppercase tracking-widest text-slate-500">Settlement Breakdown</p>
                      </div>
                      <table className="min-w-full divide-y divide-slate-100 text-sm">
                        <tbody className="divide-y divide-slate-100 bg-white">
                          <tr className="transition-colors hover:bg-slate-50/60">
                            <td className="px-5 py-3 font-medium text-slate-700">Opening landlord settlement B/F</td>
                            <td className={`px-5 py-3 text-right font-semibold ${openingLandlordSettlementBalance < 0 ? "text-red-600" : "text-slate-900"}`}>
                              {currency(openingLandlordSettlementBalance)}
                            </td>
                          </tr>
                          <tr className="transition-colors hover:bg-slate-50/60">
                            <td className="px-5 py-3 font-medium text-slate-700">{basisCollectionsLabel}</td>
                            <td className="px-5 py-3 text-right font-semibold text-slate-900">{currency(basisCollectionsAmount)}</td>
                          </tr>
                          {Number(summary?.utilityPassThroughAmount || 0) > 0 && (
                            <tr className="transition-colors hover:bg-slate-50/60">
                              <td className="px-5 py-3 font-medium text-slate-700">{summary?.utilityPassThroughLabel || "Utilities (added as billed)"}</td>
                              <td className="px-5 py-3 text-right font-semibold text-slate-900">{currency(summary?.utilityPassThroughAmount || 0)}</td>
                            </tr>
                          )}
                          {invoiceVatPassThroughAmount > 0 && (
                            <tr className="transition-colors hover:bg-slate-50/60">
                              <td className="px-5 py-3 font-medium text-slate-700">{invoiceVatPassThroughLabel}</td>
                              <td className="px-5 py-3 text-right font-semibold text-slate-900">{currency(invoiceVatPassThroughAmount)}</td>
                            </tr>
                          )}
                          <tr className="transition-colors hover:bg-slate-50/60">
                            <td className="px-5 py-3 font-medium text-slate-700">Additions</td>
                            <td className="px-5 py-3 text-right font-semibold text-slate-900">{currency(additionsAmount)}</td>
                          </tr>
                          <tr className="transition-colors hover:bg-slate-50/60">
                            <td className="px-5 py-3 font-medium text-slate-700">Expenses &amp; other deductions</td>
                            <td className="px-5 py-3 text-right font-semibold text-slate-900">{currency(nonCommissionDeductions)}</td>
                          </tr>
                          {commissionAmount > 0 && (
                            <tr className="transition-colors hover:bg-slate-50/60">
                              <td className="px-5 py-3 font-medium text-slate-700">Commission</td>
                              <td className="px-5 py-3 text-right font-semibold text-slate-900">{currency(commissionAmount)}</td>
                            </tr>
                          )}
                          {commissionTaxAmount > 0 && (
                            <tr className="transition-colors hover:bg-slate-50/60">
                              <td className="px-5 py-3 font-medium text-slate-700">VAT on commission</td>
                              <td className="px-5 py-3 text-right font-semibold text-slate-900">{currency(commissionTaxAmount)}</td>
                            </tr>
                          )}
                          {!isSelfManaged && (
                            <tr className="transition-colors hover:bg-slate-50/60">
                              <td className="px-5 py-3 font-medium text-slate-700">Direct to landlord collections</td>
                              <td className="px-5 py-3 text-right font-semibold text-slate-900">{currency(directToLandlordAmount)}</td>
                            </tr>
                          )}
                          {Number(summary?.totalEarlyPayouts || 0) > 0 && (
                            <tr className="transition-colors hover:bg-slate-50/60">
                              <td className="px-5 py-3 font-medium text-slate-700">Early payout already paid to landlord</td>
                              <td className="px-5 py-3 text-right font-semibold text-amber-700">({currency(Number(summary?.totalEarlyPayouts || 0))})</td>
                            </tr>
                          )}
                          {Number(summary?.totalAdvanceRecoveries || 0) > 0 && (
                            <tr className="transition-colors hover:bg-slate-50/60">
                              <td className="px-5 py-3 font-medium text-slate-700">Advance recovery deduction</td>
                              <td className="px-5 py-3 text-right font-semibold text-red-600">({currency(Number(summary?.totalAdvanceRecoveries || 0))})</td>
                            </tr>
                          )}
                          <tr className={settlement.isNegative ? "bg-red-50" : "bg-slate-100"}>
                            <td className={`px-5 py-4 text-sm font-bold ${settlement.isNegative ? "text-red-700" : "text-slate-900"}`}>{settlement.label}</td>
                            <td className={`px-5 py-4 text-right text-sm font-bold ${settlement.isNegative ? "text-red-700" : "text-slate-900"}`}>{currency(settlement.amount)}</td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              </div>

            ) : (

              /* ══════════ WORKSPACE TAB ══════════ */
              <div className="flex min-h-0 flex-1 flex-col overflow-hidden">

                {/* KPI strip removed — every figure it showed (occupancy, paid/partial/
                    unpaid counts, Net to Landlord) already appears either in the status
                    chips directly above or the totals footer below; showing it a third
                    time was pure duplication. */}

                {/* Scrollable table + detail sections */}
                <div className="min-h-0 flex-1 overflow-auto bg-white">
                  <table className="w-max min-w-full whitespace-nowrap text-xs">
                    <thead className="sticky top-0 z-20">
                      {/* ── Row 1: Group span headers ── */}
                      <tr className="bg-slate-100">
                        <th rowSpan={2} className="sticky left-0 z-30 w-[60px] min-w-[60px] max-w-[60px] overflow-hidden bg-slate-100 px-2 py-1 text-left align-bottom border-b border-slate-200">
                          <div className="text-[11px] font-bold text-slate-800">Unit</div>
                        </th>
                        <th rowSpan={2} className="sticky left-[60px] z-30 w-[180px] min-w-[180px] max-w-[180px] overflow-hidden bg-slate-100 px-2 py-1 text-left align-bottom border-r border-slate-200 border-b border-slate-200">
                          <div className="text-[11px] font-bold text-slate-800">Tenant</div>
                        </th>
                        <th rowSpan={2} className="w-[88px] min-w-[88px] max-w-[88px] px-2 py-1 text-right align-bottom border-b border-slate-200">
                          <div className="text-[9px] font-black uppercase tracking-widest text-slate-400 mb-0.5">Ledger</div>
                          <div className="text-[11px] font-bold text-slate-800">Bal B/F</div>
                        </th>
                        {/* INVOICED group */}
                        <th
                          colSpan={1 + (hasInvoiceVatColumn ? 1 : 0) + statementColumns.length}
                          className="border-l border-slate-200 px-2 py-1 text-center"
                        >
                          <div className="text-[9px] font-black uppercase tracking-widest text-slate-500">Invoiced</div>
                        </th>
                        {/* PAID group */}
                        <th
                          colSpan={1 + (hasInvoiceVatColumn ? 1 : 0) + statementColumns.length}
                          className="border-l border-slate-200 px-2 py-1 text-center"
                        >
                          <div className="text-[9px] font-black uppercase tracking-widest text-emerald-700">Paid</div>
                        </th>
                        {/* SUMMARY group */}
                        <th
                          colSpan={3}
                          className="border-l border-slate-200 px-2 py-1 text-center"
                        >
                          <div className="text-[9px] font-black uppercase tracking-widest text-slate-400" title="Bal B/F + Invoiced − Received = Bal C/F">Summary</div>
                        </th>
                      </tr>
                      {/* ── Row 2: Individual column names ── */}
                      <tr className="bg-slate-100 border-t border-slate-200">
                        {/* Invoiced sub-columns */}
                        <th className="w-[100px] min-w-[100px] max-w-[100px] border-l border-slate-200 px-2 py-1 text-right">
                          <div className="text-[11px] font-bold text-slate-900">Rent</div>
                        </th>
                        {hasInvoiceVatColumn && (
                          <th className="w-[80px] min-w-[80px] max-w-[80px] px-2 py-1 text-right">
                            <div className="text-[11px] font-bold text-slate-500">VAT</div>
                          </th>
                        )}
                        {statementColumns.map((column) => (
                          <th key={`inv-head-${column.key}`} className="w-[100px] min-w-[100px] max-w-[100px] px-2 py-1 text-right" title={column.label}>
                            <div className="truncate text-[11px] font-bold text-slate-900">{column.label}</div>
                          </th>
                        ))}
                        {/* Paid sub-columns */}
                        <th className="w-[100px] min-w-[100px] max-w-[100px] border-l border-slate-200 px-2 py-1 text-right">
                          <div className="text-[11px] font-bold text-emerald-700">Rent</div>
                        </th>
                        {hasInvoiceVatColumn && (
                          <th className="w-[80px] min-w-[80px] max-w-[80px] px-2 py-1 text-right">
                            <div className="text-[11px] font-bold text-emerald-600">VAT</div>
                          </th>
                        )}
                        {statementColumns.map((column) => (
                          <th key={`paid-head-${column.key}`} className="w-[100px] min-w-[100px] max-w-[100px] px-2 py-1 text-right" title={column.label}>
                            <div className="truncate text-[11px] font-bold text-emerald-700">{column.label}</div>
                          </th>
                        ))}
                        {/* Summary sub-columns */}
                        <th className="w-[100px] min-w-[100px] max-w-[100px] border-l border-slate-200 px-2 py-1 text-right" title="Rent and utility cash received this period — what Bal C/F subtracts">
                          <div className="text-[11px] font-bold text-slate-900">Received</div>
                        </th>
                        <th className="w-[84px] min-w-[84px] max-w-[84px] px-2 py-1 text-right" title="Earlier credit used up this period: part of Paid, already counted in Bal B/F">
                          <div className="text-[11px] font-bold text-slate-500">From credit</div>
                        </th>
                        <th className="w-[90px] min-w-[90px] max-w-[90px] px-2 py-1 text-right">
                          <div className="text-[11px] font-bold text-slate-900">Bal C/F</div>
                        </th>
                      </tr>
                    </thead>
                    <tbody className="bg-white">
                      {filteredTableRows.length === 0 ? (
                        <tr>
                          <td colSpan={statementColSpan} className="px-4 py-10 text-center">
                            <div className="flex flex-col items-center gap-2">
                              <div className="flex h-10 w-10 items-center justify-center bg-slate-100">
                                <FaFileAlt className="text-slate-400" size={14} />
                              </div>
                              <p className="text-sm font-semibold text-slate-700">
                                {rowFilter === "all" ? "No rows generated" : `No ${rowFilter} tenants`}
                              </p>
                              {rowFilter !== "all" && (
                                <button type="button" onClick={() => setRowFilter("all")} className="text-xs text-slate-800 underline">Show all rows</button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ) : (
                        filteredTableRows.map((row, index) => {
                          const closingBal = Number(row.closingBalance ?? row.balanceCF ?? row.balance ?? 0);
                          const status = row.__paymentStatus;
                          const st = ROW_STATUS[status] || ROW_STATUS.vacant;
                          // A moved-out line reads like a vacant one: who and when, no figures
                          const isVacant = status === "vacant" || Boolean(row.amountsHidden);
                          const isNoBill = status === "nobill";
                          const isOdd = index % 2 !== 0;
                          const rowBase = isOdd ? "bg-slate-50" : "bg-white";

                          // Bal C/F: positive = tenant owes (arrears = red),
                          //          negative = tenant has credit (green),
                          //          zero = settled (muted).
                          const balCls = isVacant ? "text-slate-300"
                            : closingBal > 0.005  ? "text-red-600 font-semibold"
                            : closingBal < -0.005 ? "text-emerald-700 font-semibold"
                            : "text-slate-400";

                          const paidRentCell   = paidCellDisplay(row.paidRent, isVacant, isNoBill);
                          const paidTaxCell    = paidCellDisplay(row.paidTax, isVacant, isNoBill);
                          // Older saved statements have no "received": they show their Total Paid as before
                          const totalPaidCell  = paidCellDisplay(row.received ?? row.totalPaid, isVacant, isNoBill);
                          const fromCreditCell = paidCellDisplay(row.fromCredit, isVacant, isNoBill);
                          const bfAdjustment   = Number(row.priorPeriodAdjustment || 0);
                          const managerOwed    = Number(row.managerChargesOwed || 0);

                          // Show the inline badge for PAID, PARTIAL and UNPAID — the meaningful exceptions
                          // (a bare "no bill"/vacant row needs no badge at all).
                          const showBadge = status === "paid" || status === "partial" || status === "unpaid";

                          return (
                            <tr
                              key={row.unitId ? `u-${row.unitId}:${row.tenantId || "vacant"}` : row._id ? `d-${row._id}` : `n-${row.unitNumber || index}`}
                              className={`${rowBase} border-b border-slate-100 transition-colors hover:bg-slate-100`}
                            >
                              <td className={`sticky left-0 z-10 w-[60px] min-w-[60px] max-w-[60px] overflow-hidden ${rowBase} ${st.border} px-2 py-0.5 shadow-[2px_0_5px_-3px_rgba(0,0,0,0.07)]`}>
                                <div className={`truncate text-[11px] font-semibold ${isVacant ? "text-slate-400" : "text-slate-900"}`} title={row.displayUnitLabel || row.unit || row.unitNumber || ""}>{row.displayUnitLabel || row.unit || row.unitNumber || "—"}</div>
                              </td>
                              <td className={`sticky left-[60px] z-10 w-[180px] min-w-[180px] max-w-[180px] overflow-hidden ${rowBase} border-r border-slate-100 px-2 py-0.5 shadow-[2px_0_5px_-3px_rgba(0,0,0,0.07)]`}>
                                <div className="flex items-center gap-1.5">
                                  {showBadge && (
                                    <span className={`shrink-0 rounded px-1 py-px text-[8px] font-bold uppercase tracking-wide ${st.badge}`}>
                                      {st.label}
                                    </span>
                                  )}
                                  <div className={`truncate text-[11px] font-semibold ${isVacant ? "text-slate-400 italic" : "text-slate-800"}`}>
                                    {row.tenantName || "—"}
                                  </div>
                                  {/* Account code, always shown when known — two rows can share a name
                                      while being genuinely different tenant records; the code is the
                                      only reliable way to tell whether a "X units" badge really means
                                      one tenant spanning multiple units, or two separate people. */}
                                  {!isVacant && row.accountNo && row.accountNo !== "-" && (
                                    <span className="shrink-0 text-[9px] text-slate-400">{row.accountNo}</span>
                                  )}
                                </div>
                                {Number(row.multiUnitCount || 1) > 1 && (
                                  <div
                                    className="mt-0.5 inline-flex border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-amber-700"
                                    title={Array.isArray(row.allUnitLabels) && row.allUnitLabels.length > 0 ? `Units: ${row.allUnitLabels.join(", ")}` : undefined}
                                  >
                                    {row.multiUnitCount} units
                                  </div>
                                )}
                              </td>
                              {/* Bal B/F — muted, context only */}
                              <td className="px-2 py-0.5 text-right text-slate-400 text-[10px]">
                                {isVacant ? "—" : Math.abs(bfAdjustment) > 0.005 ? (
                                  <HoverCard content={<OpeningBalanceExplain row={row} />} className="cursor-help">
                                    {compactAmount(row.openingBalance ?? row.balanceBF ?? 0)}
                                    <span className="ml-0.5 font-bold text-amber-600">*</span>
                                  </HoverCard>
                                ) : compactAmount(row.openingBalance ?? row.balanceBF ?? 0)}
                              </td>
                              {/* ── INVOICED block ── */}
                              <td className={`border-l border-slate-100 px-2 py-0.5 text-right text-[11px] ${(isVacant || isNoBill) ? "text-slate-300" : "text-slate-700"}`}>
                                {(isVacant || isNoBill) ? "—" : compactAmount(row.invoicedRent)}
                              </td>
                              {hasInvoiceVatColumn && (
                                <td className={`px-2 py-0.5 text-right text-[11px] ${(isVacant || isNoBill) ? "text-slate-300" : "text-slate-500"}`}>
                                  {(isVacant || isNoBill) ? "—" : compactAmount(row.invoicedTax ?? 0)}
                                </td>
                              )}
                              {statementColumns.map((column) => {
                                const invVal = getPreparedStatementColumnValue(row, column.key, "invoiced");
                                return (
                                  <td key={`inv-${row.unitId || row.unitNumber || "row"}-${column.key}`} className={`px-2 py-0.5 text-right text-[11px] ${(isVacant || isNoBill) ? "text-slate-300" : "text-slate-700"}`}>
                                    {(isVacant || isNoBill) ? "—" : compactAmount(invVal)}
                                  </td>
                                );
                              })}
                              {/* ── PAID block ── */}
                              <td className={`border-l border-slate-100 px-2 py-0.5 text-right text-[11px] ${paidRentCell.cls}`} title={paidRentCell.title}>{paidRentCell.text}</td>
                              {hasInvoiceVatColumn && (
                                <td className={`px-2 py-0.5 text-right text-[11px] ${paidTaxCell.cls}`} title={paidTaxCell.title}>{paidTaxCell.text}</td>
                              )}
                              {statementColumns.map((column) => {
                                const padVal = paidCellDisplay(getPreparedStatementColumnValue(row, column.key, "paid"), isVacant, isNoBill);
                                return (
                                  <td key={`paid-${row.unitId || row.unitNumber || "row"}-${column.key}`} className={`px-2 py-0.5 text-right text-[11px] ${padVal.cls}`} title={padVal.title}>{padVal.text}</td>
                                );
                              })}
                              {/* Total Paid */}
                              <td className={`border-l border-slate-100 px-2 py-0.5 text-right text-[11px] font-semibold ${totalPaidCell.cls}`} title={totalPaidCell.title}>{totalPaidCell.text}</td>
                              <td className={`px-2 py-0.5 text-right text-[10px] ${fromCreditCell.text === "—" ? "text-slate-300" : "text-slate-500"}`}>{fromCreditCell.text}</td>
                              {/* Bal C/F — positive = arrears (red), negative = credit (green) */}
                              <td className={`px-2 py-0.5 text-right text-[11px] ${balCls}`}>
                                {isVacant ? "—" : (
                                  <HoverCard content={row.received !== undefined ? <ClosingBalanceExplain row={row} /> : null} className="cursor-help">
                                    {compactAmount(closingBal)}
                                    {managerOwed > 0.005 && <span className="ml-0.5 text-[9px] font-bold text-amber-600">+LF</span>}
                                  </HoverCard>
                                )}
                              </td>
                            </tr>
                          );
                        })
                      )}
                      {/* Totals row */}
                      {preparedRows.length > 0 && (
                        <tr className="border-t-2 border-slate-300 bg-slate-100">
                          <td className="sticky left-0 z-10 w-[60px] min-w-[60px] max-w-[60px] overflow-hidden bg-slate-100 px-2 py-1.5 text-[11px] font-bold text-slate-900">Totals</td>
                          <td className="sticky left-[60px] z-10 w-[180px] min-w-[180px] max-w-[180px] overflow-hidden border-r border-slate-200 bg-slate-100 px-2 py-1.5"></td>
                          <td className="px-2 py-1.5 text-right text-[11px] font-semibold text-slate-600">{currency(totals.openingBalance ?? summary.openingBalance ?? 0)}</td>
                          {/* Invoiced totals */}
                          <td className="border-l border-slate-200 px-2 py-1.5 text-right text-[11px] font-semibold text-slate-900">{currency(totals.invoicedRent ?? summary.rentInvoiced ?? 0)}</td>
                          {hasInvoiceVatColumn && (
                            <td className="px-2 py-1.5 text-right text-[11px] font-semibold text-slate-600">{currency(totals.invoicedTax ?? summary.totalInvoiceVatInvoiced ?? 0)}</td>
                          )}
                          {statementColumns.map((column) => (
                            <td key={`foot-inv-${column.key}`} className="px-2 py-1.5 text-right text-[11px] font-semibold text-slate-900">{currency(Number(column?.invoiced || 0))}</td>
                          ))}
                          {/* Paid totals */}
                          <td className="border-l border-slate-200 px-2 py-1.5 text-right text-[11px] font-bold text-slate-900">{currency(totals.paidRent ?? summary.totalRentReceived ?? 0)}</td>
                          {hasInvoiceVatColumn && (
                            <td className="px-2 py-1.5 text-right text-[11px] font-semibold text-slate-600">{currency(totals.paidTax ?? totalInvoiceVatReceived ?? 0)}</td>
                          )}
                          {statementColumns.map((column) => (
                            <td key={`foot-paid-${column.key}`} className="px-2 py-1.5 text-right text-[11px] font-bold text-slate-900">{currency(Number(column?.paid || 0))}</td>
                          ))}
                          <td className="border-l border-slate-200 px-2 py-1.5 text-right text-[11px] font-bold text-slate-900">{currency(totals.received ?? totals.totalPaid ?? 0)}</td>
                          <td className="px-2 py-1.5 text-right text-[11px] font-semibold text-slate-500">{currency(totals.fromCredit ?? 0)}</td>
                          <td className="px-2 py-1.5 text-right text-[11px] font-bold text-slate-900">{currency(totals.closingBalance ?? summary.closingBalance ?? 0)}</td>
                        </tr>
                      )}
                    </tbody>
                  </table>

                  {/* Detail sections */}
                  {hasWorkspaceDetailSections && (
                    <div className="space-y-3 border-t border-slate-200 bg-slate-50 px-4 py-3">
                      {depositSettlementAdditionRows.length > 0 && (
                        <div>
                          {/* Offset rows deliberately not shown here — they duplicate what's
                              already listed in "Payments Collected Directly by Landlord" below,
                              and reading "Offset ... [Tenant] ... Ksh X" in a deductions-styled
                              table was easy to misread as money being taken from the landlord.
                              This section is purely informational (it doesn't feed the Net to
                              Landlord total anywhere) — it just records that you, not the
                              manager, now hold these tenants' deposits. */}
                          <div className="overflow-hidden border border-slate-200 bg-white">
                            <div className="flex items-center justify-between bg-slate-50 px-3 py-1.5">
                              <span className="text-[10px] font-black uppercase tracking-widest text-slate-800">Deposits You Now Hold</span>
                              <span className="text-[10px] font-black text-slate-800">{currency(depositSettlementTotals.additions)}</span>
                            </div>
                            <table className="min-w-full text-[11px]">
                              <thead>
                                <tr className="border-b border-slate-200 bg-slate-50">
                                  <th className="px-2 py-1 text-left text-[9px] font-bold uppercase tracking-wide text-slate-400">#</th>
                                  <th className="px-2 py-1 text-left text-[9px] font-bold uppercase tracking-wide text-slate-400">Description</th>
                                  <th className="px-2 py-1 text-right text-[9px] font-bold uppercase tracking-wide text-slate-400">Amount</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100">
                                {depositSettlementAdditionRows.map((item, index) => (
                                  <tr key={item._id || item.id || `deposit-settlement-add-${index}`} className="odd:bg-white even:bg-emerald-50/20 hover:bg-slate-100 transition-colors">
                                    <td className="px-2 py-0.5 text-[10px] text-slate-400">{index + 1}</td>
                                    <td className="px-2 py-0.5 text-slate-700">
                                      {item.description || "Deposit remittance"}
                                      {item.unit && <span className="ml-1.5 rounded bg-slate-100 px-1 py-px text-[9px] font-semibold text-slate-500">{item.unit}</span>}
                                    </td>
                                    <td className="px-2 py-0.5 text-right font-semibold text-emerald-700">{currency(item.amount)}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}

                      {nonDepositExpenseRows.length > 0 && (
                        <div>
                          <div className="overflow-hidden border border-slate-200 bg-white">
                            <div className="flex items-center justify-between bg-slate-50 px-3 py-1.5">
                              <span className="text-[10px] font-black uppercase tracking-widest text-slate-800">Deductions / Expenses</span>
                              <span className="text-[10px] font-black text-rose-700">{currency(nonDepositExpenseRows.reduce((s, r) => s + Number(r.amount || 0), 0))}</span>
                            </div>
                            <table className="min-w-full text-[11px]">
                              <thead>
                                <tr className="border-b border-slate-200 bg-slate-50">
                                  <th className="px-2 py-1 text-left text-[9px] font-bold uppercase tracking-wide text-slate-400">#</th>
                                  <th className="px-2 py-1 text-left text-[9px] font-bold uppercase tracking-wide text-slate-400">Description</th>
                                  <th className="px-2 py-1 text-right text-[9px] font-bold uppercase tracking-wide text-slate-400">Amount</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100">
                                {nonDepositExpenseRows.map((item, index) => (
                                  <tr key={item._id || item.id || `expense-${index}`} className="odd:bg-white even:bg-slate-50/60 hover:bg-slate-100 transition-colors">
                                    <td className="px-2 py-0.5 text-[10px] text-slate-400">{index + 1}</td>
                                    <td className="px-2 py-0.5 text-slate-700">{item.description || item.name || "Expense"}</td>
                                    <td className="px-2 py-0.5 text-right font-semibold text-rose-700">{currency(item.amount)}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}

                      {nonDepositAdditionRows.length > 0 && (
                        <div>
                          <div className="overflow-hidden border border-slate-200 bg-white">
                            <div className="flex items-center justify-between bg-slate-50 px-3 py-1.5">
                              <span className="text-[10px] font-black uppercase tracking-widest text-slate-800">Additions</span>
                              <span className="text-[10px] font-black text-slate-800">{currency(nonDepositAdditionRows.reduce((s, r) => s + Number(r.amount || 0), 0))}</span>
                            </div>
                            <table className="min-w-full text-[11px]">
                              <thead>
                                <tr className="border-b border-slate-200 bg-slate-50">
                                  <th className="px-2 py-1 text-left text-[9px] font-bold uppercase tracking-wide text-slate-400">#</th>
                                  <th className="px-2 py-1 text-left text-[9px] font-bold uppercase tracking-wide text-slate-400">Description</th>
                                  <th className="px-2 py-1 text-right text-[9px] font-bold uppercase tracking-wide text-slate-400">Amount</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100">
                                {nonDepositAdditionRows.map((item, index) => (
                                  <tr key={item._id || item.id || `addition-${index}`} className="odd:bg-white even:bg-emerald-50/20 hover:bg-slate-100 transition-colors">
                                    <td className="px-2 py-0.5 text-[10px] text-slate-400">{index + 1}</td>
                                    <td className="px-2 py-0.5 text-slate-700">{item.description || item.name || "Addition"}</td>
                                    <td className="px-2 py-0.5 text-right font-semibold text-emerald-700">{currency(item.amount)}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}

                      {earlyPayoutRows.length > 0 && (
                        <div>
                          <div className="overflow-hidden border border-amber-300/60 bg-white">
                            <div className="flex items-center justify-between bg-amber-50 px-3 py-1.5">
                              <span className="text-[10px] font-black uppercase tracking-widest text-amber-700">Early Payouts to Landlord</span>
                              <span className="text-[10px] font-black text-amber-800">({currency(Number(summary?.totalEarlyPayouts || 0))})</span>
                            </div>
                            <table className="min-w-full text-[11px]">
                              <thead>
                                <tr className="border-b border-amber-200 bg-amber-50/60">
                                  <th className="px-2 py-1 text-left text-[9px] font-bold uppercase tracking-wide text-amber-600">#</th>
                                  <th className="px-2 py-1 text-left text-[9px] font-bold uppercase tracking-wide text-amber-600">Description</th>
                                  <th className="px-2 py-1 text-left text-[9px] font-bold uppercase tracking-wide text-amber-600">Date</th>
                                  <th className="px-2 py-1 text-right text-[9px] font-bold uppercase tracking-wide text-amber-600">Amount</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-amber-100">
                                {earlyPayoutRows.map((item, index) => (
                                  <tr key={item._id || item.id || `early-payout-${index}`} className="odd:bg-white even:bg-amber-50/30 hover:bg-slate-100 transition-colors">
                                    <td className="px-2 py-0.5 text-[10px] text-slate-400">{index + 1}</td>
                                    <td className="px-2 py-0.5 text-slate-700">{item.description || "Early payout"}</td>
                                    <td className="px-2 py-0.5 text-slate-500">{item.date ? new Date(item.date).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "—"}</td>
                                    <td className="px-2 py-0.5 text-right font-semibold text-amber-700">({currency(item.amount)})</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}

                      {advanceRecoveryRows.length > 0 && (
                        <div>
                          <div className="overflow-hidden border border-red-300/60 bg-white">
                            <div className="flex items-center justify-between bg-red-50 px-3 py-1.5">
                              <span className="text-[10px] font-black uppercase tracking-widest text-red-700">Advance Recoveries</span>
                              <span className="text-[10px] font-black text-red-800">({currency(Number(summary?.totalAdvanceRecoveries || 0))})</span>
                            </div>
                            <table className="min-w-full text-[11px]">
                              <thead>
                                <tr className="border-b border-red-200 bg-red-50/60">
                                  <th className="px-2 py-1 text-left text-[9px] font-bold uppercase tracking-wide text-red-600">#</th>
                                  <th className="px-2 py-1 text-left text-[9px] font-bold uppercase tracking-wide text-red-600">Description</th>
                                  <th className="px-2 py-1 text-left text-[9px] font-bold uppercase tracking-wide text-red-600">Date</th>
                                  <th className="px-2 py-1 text-right text-[9px] font-bold uppercase tracking-wide text-red-600">Amount</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-red-100">
                                {advanceRecoveryRows.map((item, index) => (
                                  <tr key={item._id || item.id || `advance-recovery-${index}`} className="odd:bg-white even:bg-red-50/30 hover:bg-slate-100 transition-colors">
                                    <td className="px-2 py-0.5 text-[10px] text-slate-400">{index + 1}</td>
                                    <td className="px-2 py-0.5 text-slate-700">{item.description || "Advance recovery"}</td>
                                    <td className="px-2 py-0.5 text-slate-500">{item.date ? new Date(item.date).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "—"}</td>
                                    <td className="px-2 py-0.5 text-right font-semibold text-red-600">({currency(item.amount)})</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}

                      {/* Meaningless for a self-managed property — there's no manager to
                          distinguish "direct" collections from; everything is direct. */}
                      {!isSelfManaged && directToLandlordRows.length > 0 && (
                        <div>
                          <div className="overflow-hidden border border-slate-200 bg-white">
                            <div className="flex items-center justify-between bg-slate-50 px-3 py-1.5">
                              <span className="text-[10px] font-black uppercase tracking-widest text-slate-800">Payments Collected Directly by Landlord</span>
                              <span className="text-[10px] font-black text-slate-800">{currency(directToLandlordTableTotal)}</span>
                            </div>
                            <div className="grid grid-cols-[80px_60px_1fr_80px_80px_90px] gap-0 border-b border-slate-200 bg-slate-50 px-3 py-1.5">
                              {["Date", "Unit", "Tenant", "A/C No.", "Reference", "Amount"].map((h) => (
                                <span key={h} className="text-[9px] font-black uppercase tracking-widest text-slate-500">{h}</span>
                              ))}
                            </div>
                            {directToLandlordRows.map((item, index) => (
                              <div key={item._id || item.id || `direct-${index}`} className={`grid grid-cols-[80px_60px_1fr_80px_80px_90px] gap-0 border-b border-slate-100 px-3 py-1.5 last:border-0 items-center ${index % 2 === 0 ? "bg-white" : "bg-slate-50/50"}`}>
                                <span className="text-[10px] text-slate-600">
                                  {item.date ? new Date(item.date).toLocaleDateString("en-GB", { day: "2-digit", month: "short" }) : "—"}
                                </span>
                                <span className="text-[10px] font-semibold text-slate-700">{item.unit || "—"}</span>
                                <span className="text-[10px] font-semibold text-slate-800 truncate">{item.tenantName || item.description || "—"}</span>
                                <span className="text-[10px] text-slate-400">{item.tenantCode && item.tenantCode !== "-" ? item.tenantCode : "—"}</span>
                                <span className="text-[10px] text-slate-500 truncate">{item.receiptRef || "—"}</span>
                                <span className="text-[10px] font-bold text-slate-900 text-right">{currency(item.amount)}</span>
                              </div>
                            ))}
                          </div>
                          <p className="mt-1.5 text-[9px] italic text-slate-400 leading-4">
                            These payments were made directly to you by tenants and are NOT included in the manager&apos;s remittance transfer below.
                          </p>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Notes to landlord */}
                  {draftStatement && (
                    <div className="border-t border-slate-200 bg-slate-50 px-5 py-4">
                      <h4 className="mb-2 border-l-2 border-slate-400 pl-2.5 text-[10px] font-bold uppercase tracking-widest text-slate-800">
                        Notes to Landlord
                      </h4>
                      <textarea
                        value={statementNotes}
                        onChange={(e) => setStatementNotes(e.target.value)}
                        placeholder="Add notes for the landlord — these will appear on the printed statement..."
                        rows={3}
                        className="w-full resize-y border border-slate-200 bg-white px-3 py-2.5 text-xs text-slate-700 placeholder-slate-400 focus:border-slate-400 focus:outline-none focus:ring-1 focus:ring-[#0B3B2E]/20"
                      />
                      <div className="mt-1.5 flex items-center justify-between">
                        <span className="text-[9px] text-slate-400">
                          {statementNotes.length > 0 ? `${statementNotes.length} characters` : "No notes added"}
                        </span>
                        <button
                          type="button"
                          onClick={handleSaveNotes}
                          disabled={savingNotes || !draftStatement?._id}
                          className="inline-flex items-center gap-1.5 border border-slate-400 bg-[#0B3B2E] px-3 py-1 text-[10px] font-semibold text-white transition-colors hover:bg-[#0A3127] disabled:opacity-40"
                        >
                          {savingNotes ? "Saving…" : "Save Notes"}
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* KPI footer */}
                <div className="flex-shrink-0 border-t border-slate-200 bg-white shadow-[0_-2px_6px_rgba(0,0,0,0.05)]">
                  <div className="grid grid-cols-2 divide-x divide-slate-100 md:grid-cols-5">
                    {/* Total Invoiced */}
                    <div className="px-3 py-1.5">
                      <p className="text-[9px] font-bold uppercase tracking-widest text-slate-400">Total Invoiced</p>
                      <p className="mt-0.5 text-sm font-bold text-slate-700">{currency(collectionStats?.totalInvoiced ?? totals.invoicedRent)}</p>
                      {collectionStats?.rate !== null && collectionStats?.rate !== undefined && (
                        <p className={`mt-0.5 text-[10px] font-semibold ${
                          collectionStats.rate >= 80 ? "text-emerald-600" :
                          collectionStats.rate >= 50 ? "text-amber-600" :
                          collectionStats.rate > 0  ? "text-orange-500" : "text-slate-400"
                        }`}>
                          {collectionStats.rate > 0 ? `${collectionStats.rate}% collected` : "Nothing collected yet"}
                        </p>
                      )}
                    </div>
                    {/* Rent Collected */}
                    <div className="px-3 py-1.5">
                      <p className="text-[9px] font-bold uppercase tracking-widest text-slate-400">Rent Collected</p>
                      <p className={`mt-0.5 text-sm font-bold ${Number(totals.rentPaid || 0) > 0 ? "text-emerald-700" : "text-slate-400"}`}>
                        {Number(totals.rentPaid || 0) > 0 ? currency(totals.rentPaid) : "—"}
                      </p>
                      {hasInvoiceVatColumn && Number(totalInvoiceVatReceived || 0) > 0 && (
                        <p className="mt-0.5 text-[10px] text-slate-400">VAT: {currency(totalInvoiceVatReceived)}</p>
                      )}
                      {Number(summary?.directRentCollections || 0) > 0 && (
                        <p className="mt-0.5 text-[10px] text-slate-400">
                          of which {currency(summary.directRentCollections)} direct to landlord
                        </p>
                      )}
                    </div>
                    {/* Utilities Paid */}
                    <div className="px-3 py-1.5">
                      <p className="text-[9px] font-bold uppercase tracking-widest text-slate-400">Utilities Paid</p>
                      <p className={`mt-0.5 text-sm font-bold ${Number(totals.utilityPaid || 0) > 0 ? "text-emerald-700" : "text-slate-400"}`}>
                        {Number(totals.utilityPaid || 0) > 0 ? currency(totals.utilityPaid) : "—"}
                      </p>
                      {Number(summary?.directUtilityCollections || 0) > 0 && (
                        <p className="mt-0.5 text-[10px] text-slate-400">
                          of which {currency(summary.directUtilityCollections)} direct to landlord
                        </p>
                      )}
                    </div>
                    {/* Expenses */}
                    <div className="px-3 py-1.5">
                      <p className="text-[9px] font-bold uppercase tracking-widest text-slate-400">Expenses</p>
                      <p className={`mt-0.5 text-sm font-bold ${Number(totals.expenses || 0) > 0 ? "text-amber-700" : "text-slate-400"}`}>
                        {Number(totals.expenses || 0) > 0 ? currency(totals.expenses) : "—"}
                      </p>
                    </div>
                    {/* Net to Landlord — swaps to the "owes manager" label/amount when negative,
                        so the tile itself states the direction instead of a generic heading
                        with the direction buried in the subtext below. */}
                    <div className={`px-3 py-1.5 ${settlement.isNegative ? "bg-red-50" : "bg-slate-100"}`}>
                      <p className={`text-[9px] font-bold uppercase tracking-widest ${settlement.isNegative ? "text-red-500" : "text-slate-500"}`}>
                        {isSelfManaged ? "Net Operating Income" : settlement.isNegative ? settlement.label : "Net to Landlord"}
                      </p>
                      <p className={`mt-0.5 text-base font-black ${settlement.isNegative ? "text-red-700" : "text-slate-900"}`}>
                        {currency(settlement.amount)}
                      </p>
                      <p className={`text-[9px] ${settlement.isNegative ? "text-red-400" : "text-slate-400"}`}>
                        Incl. b/f balances
                      </p>
                    </div>
                  </div>
                  {/* The manager-transfers/deposits-held/credit-balances recap that used to
                      live here is deliberately not duplicated in the live workspace — it's
                      already shown in full on the printed/PDF statement (Statement Summary +
                      Deposits You Now Hold sections), and repeating it here just ate vertical
                      space that should go to the tenant rows above. */}
                </div>
              </div>

            )}
          </>
        )}
      </div>

      {approveCheck && (() => {
        const readiness = approveCheck.readiness || {};
        const closing = Boolean(readiness.canClose && readiness.figures);
        const changes = readiness.figures?.changes || [];
        const isClose = approveCheck.mode === "close";
        const label = isClose
          ? (changes.length ? "Close with new figures" : "Close")
          : closing
            ? (changes.length ? "Approve & close with new figures" : approveCheck.warnings?.length ? "Approve & close anyway" : "Approve & close")
            : approveCheck.warnings?.length ? "Approve anyway" : "Approve";
        return (
          <Modal
            title={isClose ? "Close statement" : closing || approveCheck.loading ? "Approve & close statement" : "Approve statement"}
            icon={<FaCheckCircle />}
            onClose={() => { if (!processing) setApproveCheck(null); }}
            footer={(
              <>
                <button type="button" onClick={() => setApproveCheck(null)} disabled={processing} className="h-8 border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">Cancel</button>
                <button type="button" onClick={handleConfirmCheck} disabled={approveCheck.loading || processing || (isClose && !closing)} className="h-8 bg-[#0B3B2E] px-3 text-xs font-bold text-white hover:bg-[#0e4a3a] disabled:opacity-50">
                  {processing ? "Working…" : label}
                </button>
              </>
            )}
          >
            <div className="space-y-3 text-xs text-slate-700">
              <p>
                {isClose ? "Closing" : closing ? "Approving makes this the final statement and closing" : "Approving makes this the final statement. Closing"}{" "}
                posts it to the landlord&apos;s account. It covers everything recorded up to{" "}
                <b>{fmtDateTime(approveCheck.cutoffAt || draftStatement?.periodEnd)}</b>; anything recorded after that appears on the next statement.
              </p>
              {approveCheck.loading ? (
                <p className="text-slate-500">Checking the statement and its figures…</p>
              ) : approveCheck.failed ? (
                <p className="text-slate-500">The checks could not be run. You can still approve; close it once the checks load.</p>
              ) : (
                <>
                  {readiness.blockers?.length > 0 && (
                    <div className="border-l-2 border-slate-400 bg-slate-50 px-3 py-2">
                      <p className="font-bold text-slate-900">{isClose ? "It can't be closed yet" : "It will be approved but not closed"}</p>
                      <ul className="mt-0.5 list-disc pl-4 text-[11px] text-slate-600">
                        {readiness.blockers.map((b) => <li key={b}>{b}</li>)}
                      </ul>
                    </div>
                  )}
                  {changes.length > 0 && (
                    <div className="border-l-2 border-[#F85A00] bg-orange-50/60 px-3 py-2">
                      <p className="flex items-center gap-1.5 font-bold text-slate-900">
                        <FaExclamationTriangle className="text-[#F85A00]" />
                        {approveCheck.changedAgain ? "The figures changed again just now" : "The figures changed since this draft was generated"}
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-600">Something was recorded in the meantime. Closing posts the new figures and the statement is updated to match.</p>
                      <table className="mt-1 w-full text-[11px]">
                        <thead>
                          <tr className="text-slate-500"><th className="text-left font-semibold"></th><th className="text-right font-semibold">Was</th><th className="text-right font-semibold">Now</th></tr>
                        </thead>
                        <tbody>
                          {changes.map((c) => (
                            <tr key={c.key}>
                              <td className="py-0.5 text-slate-700">{c.label}</td>
                              <td className="py-0.5 text-right tabular-nums text-slate-500">{kesWord(c.before)}</td>
                              <td className="py-0.5 text-right font-semibold tabular-nums text-slate-900">{kesWord(c.after)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  {closing && changes.length === 0 && (
                    <p className="text-[11px] text-slate-600">
                      Net to landlord: <b className="tabular-nums text-slate-900">{kesWord(readiness.figures.now.netToLandlord)}</b> · the figures match the draft.
                    </p>
                  )}
                  {approveCheck.warnings?.length ? (
                    <div className="space-y-2">
                      <p className="font-semibold text-slate-900">Worth sorting out first (optional):</p>
                      {approveCheck.warnings.map((w) => (
                        <div key={w.key} className="border-l-2 border-[#F85A00] bg-orange-50/60 px-3 py-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="flex items-center gap-1.5 font-bold text-slate-900"><FaExclamationTriangle className="text-[#F85A00]" />{w.title}</span>
                            <span className="whitespace-nowrap font-semibold tabular-nums">{kesWord(w.amount)}</span>
                          </div>
                          <p className="mt-0.5 text-[11px] text-slate-600">{w.detail}</p>
                          {w.items?.length > 0 && (
                            <ul className="mt-1 text-[11px] text-slate-600">
                              {w.items.map((it, i) => (
                                <li key={i} className="flex justify-between gap-2"><span className="truncate">{it.ref}{it.note ? ` · ${it.note}` : ""}</span><span className="tabular-nums">{kesWord(it.amount)}</span></li>
                              ))}
                            </ul>
                          )}
                          <button type="button" onClick={() => { setApproveCheck(null); closeChecksRef.current = null; navigate(w.link); }} className="mt-1 text-[11px] font-semibold text-[#F85A00] hover:underline">Open →</button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="flex items-center gap-1.5 text-emerald-700"><FaCheckCircle /> Nothing outstanding: no draft landlord vouchers, unbilled meter readings or unapplied tenant money.</p>
                  )}
                </>
              )}
            </div>
          </Modal>
        );
      })()}

      <StatementPdfPreviewModal
        open={pdfPreviewOpen}
        statementId={draftStatement?._id || ""}
        propertyLabel={selectedProperty ? getPropertyLabel(selectedProperty) : ""}
        periodStart={periodStart}
        periodEnd={periodEnd}
        onClose={handlePdfPreviewClose}
        isSelfManaged={isSelfManaged}
      />
    </DashboardLayout>
  );
};

export default Statements;