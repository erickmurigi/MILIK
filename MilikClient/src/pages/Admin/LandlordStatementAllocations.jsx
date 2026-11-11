import React, { useState, useCallback, useMemo, useEffect, useRef } from "react";
import { useTabState } from "../../hooks/useTabState";
import { useEntityCache } from "../../hooks/useEntityCache";
import { useDispatch, useSelector } from "react-redux";
import { selectCurrentUser, selectCurrentCompany, selectAllProperties } from "../../redux/selectors";
import { getProperties } from "../../redux/propertyRedux";
import { adminRequests } from "../../utils/requestMethods";
import { toast } from "react-toastify";
import DashboardLayout from "../../components/Layout/DashboardLayout";
import AppSelect from "../../components/common/AppSelect";
import PaginationBar from "../../components/PaginationBar";
import MilikTable from "../../components/common/MilikTable";
import ListToolbar from "../../components/common/ListToolbar";
import { printTabularList } from "../../utils/printKit";
import {
  FaSearch, FaCalendarAlt, FaExchangeAlt, FaShieldAlt,
  FaTimes, FaCheck, FaInfoCircle, FaFileInvoice,
  FaRedoAlt, FaPrint, FaDownload,
  FaUser, FaPlus, FaChevronDown, FaChevronUp, FaWrench,
} from "react-icons/fa";
import { fmtDate } from "../../utils/dates";
import { useChangeEffect } from "../../hooks/useChangeEffect";
import { useStaleRows, STALE_BODY_CLASS } from "../../hooks/useStaleRows";
import TableProgressBar from "../../components/common/TableProgressBar";

// Cache Intl instances — creating them on every render/call is expensive
const _numFmt  = new Intl.NumberFormat("en-KE");
const fmtKES  = (n) => _numFmt.format(Number(n || 0));
const toInput  = (d) => d ? new Date(d).toISOString().slice(0, 10) : "";
// "Water meter reading for 2026-06 (...)" → "Water Rdg"
// "Electricity meter reading…"           → "Electricity Rdg"
const parseMeterUtilityLabel = (desc) => {
  const m = (desc || "").match(/^(.+?)\s+meter\s+reading/i);
  return m ? `${m[1]} Rdg` : null;
};
const round2     = (n) => Math.round(Number(n || 0) * 100) / 100;
const fmtPeriod  = (d) => { if (!d) return "—"; const dt = new Date(d); return `${dt.toLocaleString("en", { month: "short" })}/${dt.getFullYear()}`; };
const titleCase  = (s) => String(s || "").replace(/[_-]+/g, " ").trim()
  .replace(/\w\S*/g, (w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());

const tName = (t) => t?.name || `${t?.firstName || ""} ${t?.lastName || ""}`.trim() || "Unknown";
const isTerminatedTenant = (t) => {
  const s = String(t?.status || t?.tenantStatus || t?.lifecycleStatus || "").toLowerCase().replace(/[^a-z]/g, "_");
  return ["terminated", "inactive", "moved_out", "movedout", "closed"].includes(s) || Boolean(t?.terminatedAt);
};

// "invoice" rows carry a category (subType) of RENT_CHARGE/DEPOSIT_CHARGE/UTILITY_CHARGE/
// LATE_PENALTY_CHARGE/OTHER_CHARGE — split into their own filter entries instead of one
// catch-all "Invoices" bucket, since an admin usually wants just one of those at a time.
const INVOICE_CATEGORY_TABS = [
  { id: "invoice_RENT_CHARGE",         label: "Rent",         category: "RENT_CHARGE" },
  { id: "invoice_DEPOSIT_CHARGE",      label: "Deposit",      category: "DEPOSIT_CHARGE" },
  { id: "invoice_UTILITY_CHARGE",      label: "Utility",      category: "UTILITY_CHARGE" },
  { id: "invoice_LATE_PENALTY_CHARGE", label: "Late Penalty", category: "LATE_PENALTY_CHARGE" },
  { id: "invoice_OTHER_CHARGE",        label: "Other Charge", category: "OTHER_CHARGE" },
];

const TABS = [
  { id: "all",           label: "All" },
  { id: "payment",       label: "Payments" },
  ...INVOICE_CATEGORY_TABS,
  { id: "credit_note",   label: "Credit Notes" },
  { id: "debit_note",    label: "Debit Notes" },
  { id: "meter_reading", label: "Meter Rdgs" },
  { id: "history",       label: "History" },
];

const TYPE_COLOR = {
  payment:       "bg-emerald-100 text-emerald-700",
  invoice:       "bg-blue-100 text-blue-700",
  credit_note:   "bg-purple-100 text-purple-700",
  debit_note:    "bg-orange-100 text-orange-700",
  meter_reading: "bg-slate-100 text-slate-600",
};

const STATUS_CLS = {
  confirmed:     "bg-emerald-50 text-emerald-700 border border-emerald-200",
  pending:       "bg-amber-50 text-amber-700 border border-amber-200",
  cancelled:     "bg-red-50 text-red-600 border border-red-200",
  reversed:      "bg-red-50 text-red-600 border border-red-200",
  paid:          "bg-emerald-50 text-emerald-700 border border-emerald-200",
  partially_paid:"bg-blue-50 text-blue-700 border border-blue-200",
  billed:        "bg-emerald-50 text-emerald-700 border border-emerald-200",
  draft:         "bg-slate-50 text-slate-600 border border-slate-200",
  void:          "bg-red-50 text-red-500 border border-red-100",
  recognized:    "bg-slate-100 text-slate-500 border border-slate-200",
};

const CAT_LABEL = {
  RENT_CHARGE: "Rent", DEPOSIT_CHARGE: "Deposit", UTILITY_CHARGE: "Utility",
  LATE_PENALTY_CHARGE: "Late Penalty", OTHER_CHARGE: "Other",
  DEBIT_NOTE: "Debit Note", CREDIT_NOTE: "Credit Note",
  METER_READING: "Meter Rdg",
};

const CAT_BADGE = {
  RENT_CHARGE:         "bg-blue-100 text-blue-700",
  DEPOSIT_CHARGE:      "bg-amber-100 text-amber-700",
  UTILITY_CHARGE:      "bg-purple-100 text-purple-700",
  LATE_PENALTY_CHARGE: "bg-rose-100 text-rose-700",
  DEBIT_NOTE:          "bg-orange-100 text-orange-700",
  CREDIT_NOTE:         "bg-teal-100 text-teal-700",
  OTHER_CHARGE:        "bg-slate-100 text-slate-600",
  METER_READING:       "bg-cyan-100 text-cyan-700",
};

const PAYMENT_TYPE_LABEL = {
  CASH: "Cash", MPESA: "M-Pesa", BANK_TRANSFER: "Bank Transfer",
  CHEQUE: "Cheque", CARD: "Card", OTHER: "Other",
};

// Shared by the on-screen Type badge and the print/export "Type" column so both always
// agree — see the inline comment this replaced for why the suffixes matter.
const getRowTypeLabel = (row) => {
  const isPaid = row._kind === "paid";
  const baseLabel = row._meterLabel
    || (row.category === "UTILITY_CHARGE" && row.utilityType ? titleCase(row.utilityType) : null)
    || CAT_LABEL[row.category] || row.category || (isPaid ? "Payment" : "—");
  return isPaid
    ? row.isUnapplied
      ? (row.isPrepayment && row.prepaymentLabel ? row.prepaymentLabel : "Unapplied")
      : `${baseLabel}${row.isRecognizedAllocation ? " (Allocation)" : ""}`
    : baseLabel;
};

// ─── SIDE PANEL ────────────────────────────────────────────────────────────────
const SidePanel = React.memo(function SidePanel({ open, onClose, title, subtitle, wide = false, children }) {
  if (!open) return null;
  return (
    <>
      <div className="fixed inset-0 z-40 bg-black/30" onClick={onClose} />
      <aside className={`fixed right-0 top-0 z-50 flex h-full flex-col bg-white shadow-2xl border-l border-slate-200 w-full ${wide ? "max-w-2xl" : "max-w-lg"}`}>
        <div className="flex items-center justify-between border-b border-slate-200 bg-[#0B3B2E] px-5 py-3.5">
          <div>
            <p className="text-sm font-black text-white">{title}</p>
            {subtitle && <p className="mt-0.5 text-xs text-white/70">{subtitle}</p>}
          </div>
          <button onClick={onClose} className=" p-1.5 text-white/70 hover:bg-white/10 hover:text-white"><FaTimes size={13} /></button>
        </div>
        <div className="flex-1 overflow-y-auto">{children}</div>
      </aside>
    </>
  );
});

export default function LandlordStatementAllocations() {
  const dispatch        = useDispatch();
  const currentUser    = useSelector(selectCurrentUser);
  const currentCompany = useSelector(selectCurrentCompany);
  const properties     = useSelector(selectAllProperties);
  const isMilikAdmin   = Boolean(currentUser?.isSystemAdmin || currentUser?.superAdminAccess);
  const bizId          = currentCompany?._id;
  const { propertiesLoaded } = useEntityCache(bizId);

  // This page never dispatched getProperties itself — the Property filter dropdown relied
  // entirely on some OTHER page having already populated Redux first, so opening this page
  // directly (a plausible first stop for a Milik Admin) showed an empty dropdown.
  useEffect(() => {
    if (bizId && !propertiesLoaded) dispatch(getProperties({ business: bizId }));
  }, [bizId, propertiesLoaded, dispatch]);

  // ── Search state ─────────────────────────────────────────────────────────────
  const [activeTab,  setActiveTab]  = useTabState("/landlord/statement-allocations:activeTab", "all");
  const [refSearch,  setRefSearch]  = useTabState("/landlord/statement-allocations:refSearch", "");
  const [dateFrom,   setDateFrom]   = useTabState("/landlord/statement-allocations:dateFrom", "");
  const [dateTo,     setDateTo]     = useTabState("/landlord/statement-allocations:dateTo", "");
  const [property,   setProperty]   = useTabState("/landlord/statement-allocations:property", "");
  // results/searched must survive a DashboardLayout tab switch (it unmounts this page) just
  // like the filter inputs above do — otherwise switching tabs and back silently drops the
  // search results even though every filter still shows selected, forcing a re-search.
  const [results,       setResults]       = useTabState("/landlord/statement-allocations:results", []);
  const [loading,       setLoading]       = useState(false);
  const [searched,      setSearched]      = useTabState("/landlord/statement-allocations:searched", false);
  const [currentPage,   setCurrentPage]   = useTabState("/landlord/statement-allocations:currentPage", 1);
  const [groupsPerPage, setGroupsPerPage] = useTabState("/landlord/statement-allocations:groupsPerPage", 20);
  const [showReversed,  setShowReversed]  = useTabState("/landlord/statement-allocations:showReversed", false);
  const [openActionRow, setOpenActionRow] = useState(null); // rowKey of open actions dropdown

  // ── Tenant combobox ───────────────────────────────────────────────────────────
  const [tenantQuery,      setTenantQuery]      = useState("");
  const [selectedTenant,   setSelectedTenant]   = useTabState("/landlord/statement-allocations:selectedTenant", null);
  const [showTerminated,   setShowTerminated]   = useTabState("/landlord/statement-allocations:showTerminated", false);
  const [tenantDropOpen, setTenantDropOpen] = useState(false);
  const [dropPos,        setDropPos]        = useState({ top: 0, left: 0 });
  const [localTenants,   setLocalTenants]   = useState([]);
  // Starts true (not false) deliberately — the stale-tenant-clear effect below reads this
  // in the SAME commit as mount, before the fetch effect's setTenantsLoading(true) has had
  // a chance to flush, so a false initial value let it slip through and see an empty list.
  const [tenantsLoading, setTenantsLoading] = useState(true);
  const tenantRef   = useRef(null); // button wrapper — for position calc
  const dropdownRef = useRef(null); // panel — for click-outside (panel is fixed, outside tenantRef)

  // ── History state ─────────────────────────────────────────────────────────────
  const [history,     setHistory]     = useTabState("/landlord/statement-allocations:history", []);
  const [histLoading, setHistLoading] = useState(false);
  const [histPage,    setHistPage]    = useTabState("/landlord/statement-allocations:histPage", 1);
  const [histTotal,   setHistTotal]   = useTabState("/landlord/statement-allocations:histTotal", 0);

  // ── Date-shift / narration panel ──────────────────────────────────────────────
  const [datePanel,    setDatePanel]    = useState(null);
  const [newBookDate,  setNewBookDate]  = useState("");
  const [newNarration, setNewNarration] = useState("");
  const [dateReason,   setDateReason]   = useState("");
  const [dateSaving,   setDateSaving]   = useState(false);

  // ── Realloc panel ─────────────────────────────────────────────────────────────
  const [reallocPanel,   setReallocPanel]   = useState(null);
  const [availInvoices,  setAvailInvoices]  = useState([]);
  const [invLoading,     setInvLoading]     = useState(false);
  const [repairing,      setRepairing]      = useState(false);
  const [invFilter,      setInvFilter]      = useState("");
  const [reallocRows,    setReallocRows]    = useState([]);
  const [reallocReason,  setReallocReason]  = useState("");
  const [reallocSaving,  setReallocSaving]  = useState(false);
  const [prepayType,     setPrepayType]     = useState("rent");

  // Fetch tenants from API whenever business or property filter changes
  useEffect(() => {
    if (!bizId) return;
    let cancelled = false;
    setTenantsLoading(true);
    const params = new URLSearchParams({ business: bizId, limit: "2000" });
    if (property) params.set("property", property);
    adminRequests.get(`/tenants?${params}`)
      .then(({ data }) => { if (!cancelled) setLocalTenants(data?.data || []); })
      .catch(() => { if (!cancelled) setLocalTenants([]); })
      .finally(() => { if (!cancelled) setTenantsLoading(false); });
    return () => { cancelled = true; };
  }, [bizId, property]);

  // Clear selected tenant if it's no longer in the fetched list (e.g. after property change).
  // Must wait for the fetch above to actually finish — selectedTenant survives a tab switch
  // via useTabState, but localTenants doesn't, so right after a remount this effect would
  // otherwise see the still-empty [] from the initial useState and wipe a perfectly valid
  // selection before the real list has even loaded.
  useEffect(() => {
    if (!selectedTenant || tenantsLoading) return;
    const still = localTenants.find((x) => String(x._id) === String(selectedTenant._id));
    if (!still) { setSelectedTenant(null); setTenantQuery(""); }
  }, [localTenants, tenantsLoading]); // eslint-disable-line

  // ── Tenant combobox derived data ──────────────────────────────────────────────
  const tenantDropList = useMemo(() => {
    const base = showTerminated ? localTenants : localTenants.filter((t) => !isTerminatedTenant(t));
    const q = tenantQuery.trim().toLowerCase();
    if (!q) return base.slice(0, 60);
    return base.filter((t) => {
      const name = tName(t).toLowerCase();
      const code = (t.tenantCode || "").toLowerCase();
      const unit = (t.unit?.unitNumber || "").toLowerCase();
      return name.includes(q) || code.includes(q) || unit.includes(q);
    }).slice(0, 60);
  }, [localTenants, tenantQuery, showTerminated]);

  // Close tenant dropdown on outside click.
  // dropdownRef covers the fixed panel which is no longer a DOM child of tenantRef.
  useEffect(() => {
    if (!tenantDropOpen) return;
    const handler = (e) => {
      const inButton = tenantRef.current?.contains(e.target);
      const inPanel  = dropdownRef.current?.contains(e.target);
      if (!inButton && !inPanel) setTenantDropOpen(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [tenantDropOpen]);

  const selectTenant = useCallback((t) => {
    setSelectedTenant({ _id: t._id, displayName: tName(t), tenantCode: t.tenantCode, unitNumber: t.unit?.unitNumber });
    setTenantQuery("");
    setTenantDropOpen(false);
  }, []);

  const clearTenant = useCallback(() => {
    setSelectedTenant(null); setTenantQuery(""); setTenantDropOpen(false);
  }, []);

  // ── Derived display data ──────────────────────────────────────────────────────
  // Apply permanent filters first (billed meter readings + reversed toggle),
  // then derive tab counts and per-tab display from the same filtered base.
  const filteredBase = useMemo(() => {
    let list = results;
    // Billed meter readings are kept — they're shown with bill=0 in ledgerRows
    // (the invoice row carries the amount; reading row is informational context)
    if (!showReversed) list = list.filter((r) => r.status !== "reversed");
    return list;
  }, [results, showReversed]);

  const typeCounts = useMemo(() => {
    const c = { all: filteredBase.length, payment: 0, credit_note: 0, debit_note: 0, meter_reading: 0 };
    INVOICE_CATEGORY_TABS.forEach((t) => { c[t.id] = 0; });
    filteredBase.forEach((r) => {
      if (r.type === "invoice") {
        const catId = `invoice_${r.subType}`;
        if (catId in c) c[catId]++;
      } else if (r.type in c) {
        c[r.type]++;
      }
    });
    return c;
  }, [filteredBase]);

  const displayResults = useMemo(() => {
    if (activeTab === "all" || activeTab === "history") return filteredBase;
    if (activeTab.startsWith("invoice_")) {
      const category = activeTab.slice("invoice_".length);
      return filteredBase.filter((r) => r.type === "invoice" && r.subType === category);
    }
    return filteredBase.filter((r) => r.type === activeTab);
  }, [filteredBase, activeTab]);

  // Build ledger rows from a slice of transactions (pure, called per tenant group)
  const buildGroupLedgerRows = useCallback((txns) => {
    const rows = [];
    for (const tx of txns) {
      if (tx.type === "payment") {
        const allocs = tx.allocations || [];
        if (allocs.length > 0) {
          allocs.forEach((a, ai) => {
            const allocMeterLabel = parseMeterUtilityLabel(a.description || "");
            rows.push({
              _rowKey: `${tx._id}-a${ai}`,
              _kind: "paid", _tx: tx, _isFirst: ai === 0,
              category: allocMeterLabel ? "METER_READING" : a.category,
              _meterLabel: allocMeterLabel || null,
              period: a.invoiceDate || tx.transactionDate,
              narration: a.description || CAT_LABEL[a.category] || "",
              invoiceNumber: a.invoiceNumber || null,
              txnNo: tx.refNumber, refAlt: tx.refAlt,
              txDate: tx.transactionDate,
              bankingDate: tx.bookingDate || tx.transactionDate,
              bill: 0, paid: round2(Number(a.appliedAmount || 0)),
              status: tx.status, isUnapplied: !a.invoice,
              isPrepayment: Boolean(a.isPrepayment),
              prepaymentLabel: a.prepaymentLabel || null,
              utilityType: a.utilityType || null,
              // "(Allocation)" only means something for a row that WAS a held prepayment
              // and just landed against this invoice — autoApplyPrepayments tags exactly
              // that case with metadata.autoPrepaymentApply. A normal direct payment
              // against an invoice (the common case) keeps its plain category label.
              isRecognizedAllocation: Boolean(a.metadata?.autoPrepaymentApply),
            });
          });
        } else {
          rows.push({
            _rowKey: `${tx._id}-p`,
            _kind: "paid", _tx: tx, _isFirst: true,
            category: null, period: tx.transactionDate,
            narration: tx.description || "Unapplied receipt",
            invoiceNumber: null,
            txnNo: tx.refNumber, refAlt: tx.refAlt,
            txDate: tx.transactionDate,
            bankingDate: tx.bookingDate || tx.transactionDate,
            bill: 0, paid: round2(Number(tx.amount || 0)),
            status: tx.status, isUnapplied: true,
            // Historical rows come from a prepayment_recognized audit entry (see
            // shapePrepaymentHistory on the backend) — they reconstruct a held
            // prepayment's line AFTER it was already spliced out of the live receipt.
            // Display-only: excluded from every total further down so its cash isn't
            // counted twice (the real recognized row already counts it).
            isPrepayment: tx._historical ? true : false,
            prepaymentLabel: tx._historical ? tx.description : null,
            _historical: Boolean(tx._historical),
            _recognizedInvoiceNumber: tx._recognizedInvoiceNumber || null,
            _recognizedInvoiceDate: tx._recognizedInvoiceDate || null,
          });
        }
      } else {
        const isCreditNote = tx.type === "credit_note";
        const isMeterReading = tx.type === "meter_reading";
        if (isMeterReading && tx.status === "billed") continue;
        const meterLabel = !isCreditNote && !isMeterReading ? parseMeterUtilityLabel(tx.description) : null;
        rows.push({
          _rowKey: `${tx._id}-b`,
          _kind: isCreditNote ? "credit" : "bill", _tx: tx, _isFirst: true,
          category: meterLabel ? "METER_READING" : (isMeterReading ? "METER_READING" : tx.subType),
          _meterLabel: meterLabel || (isMeterReading ? parseMeterUtilityLabel(tx.description) || "Meter Rdg" : null),
          period: tx.transactionDate,
          narration: tx.description || "",
          invoiceNumber: tx.refNumber, txnNo: null, refAlt: null,
          txDate: tx.transactionDate, bankingDate: tx.bookingDate,
          bill: isCreditNote ? 0 : round2(Number(tx.amount || 0)),
          paid: isCreditNote ? round2(Number(tx.amount || 0)) : 0,
          status: tx.status, outstanding: tx.outstanding,
          taxAmount: tx.taxAmount || 0, taxRate: tx.taxRate || 0,
        });
      }
    }
    // Newest transactions first within each tenant group
    return rows.sort((a, b) => new Date(b.txDate || 0) - new Date(a.txDate || 0));
  }, []);

  // Group displayResults by tenant, sorted property → tenant name
  const tenantGroups = useMemo(() => {
    const groupMap = new Map();
    for (const tx of displayResults) {
      const key = String(tx.tenantId || `${tx.tenantName}-${tx.unitNumber}`);
      if (!groupMap.has(key)) {
        groupMap.set(key, {
          key,
          tenantId: tx.tenantId,
          tenantName: tx.tenantName || "Unknown Tenant",
          unitNumber: tx.unitNumber || "—",
          propertyName: tx.propertyName || "—",
          txns: [],
        });
      }
      groupMap.get(key).txns.push(tx);
    }
    return Array.from(groupMap.values())
      .sort((a, b) => {
        const p = (a.propertyName || "").localeCompare(b.propertyName || "");
        return p !== 0 ? p : (a.tenantName || "").localeCompare(b.tenantName || "");
      })
      .map((group) => {
        const rows = buildGroupLedgerRows(group.txns);
        // _historical rows are a reconstructed view of a prepayment's PAST held state —
        // its cash is already counted by the real recognized row, so it must never also
        // land in a total or it'd double the tenant's Paid figure.
        const active = rows.filter((r) => r.status !== "reversed" && !r._historical);
        return {
          ...group,
          rows,
          totals: {
            bill: round2(active.reduce((s, r) => s + (r.bill || 0), 0)),
            paid: round2(active.reduce((s, r) => s + (r.paid || 0), 0)),
          },
        };
      });
  }, [displayResults, buildGroupLedgerRows]);

  const ledgerTotals = useMemo(() => {
    const allActive = tenantGroups.flatMap((g) => g.rows).filter((r) => r.status !== "reversed" && !r._historical);
    return {
      bill: round2(allActive.reduce((s, r) => s + (r.bill || 0), 0)),
      paid: round2(allActive.reduce((s, r) => s + (r.paid || 0), 0)),
    };
  }, [tenantGroups]);

  const totalLedgerRows = useMemo(() => tenantGroups.reduce((s, g) => s + g.rows.length, 0), [tenantGroups]);
  // a re-search (or the refresh after an adjustment) keeps the last results faded instead of blanking
  const { stale: resultsStale, showSpinner: resultsSpinner, spinnerVisible: resultsSpinnerVisible } = useStaleRows(results, loading);

  // Print/export the currently filtered ledger — everything already loaded in tenantGroups
  // (the full search result, not just the paginated on-screen slice), one section per
  // tenant to mirror the on-screen grouping.
  const PRINT_COLUMNS = [
    { label: "Type", value: (r) => getRowTypeLabel(r) },
    { label: "Period", value: (r) => fmtPeriod(r.period) },
    { label: "Narration", value: (r) => r.narration || "-" },
    { label: "Txn No", value: (r) => (r._kind === "paid" ? r.txnNo : r.invoiceNumber) || "-" },
    { label: "Ref No", value: (r) => r.refAlt || "-" },
    { label: "Txn Date", value: (r) => fmtDate(r.txDate) },
    { label: "Banking Date", value: (r) => fmtDate(r.bankingDate || r.txDate) },
    { label: "Billed", align: "right", value: (r) => (r.bill > 0 ? fmtKES(r.bill) : "-") },
    { label: "Paid", align: "right", bold: true, value: (r) => (r.paid > 0 ? fmtKES(r.paid) : "-") },
    { label: "Status", align: "center", value: (r) => titleCase(r.status) },
  ];

  const handlePrintList = () => {
    if (tenantGroups.length === 0) { toast.info("No transactions to print."); return; }
    const printed = printTabularList({
      title: "Transaction Ledger",
      subtitle: `${tenantGroups.length} tenant${tenantGroups.length !== 1 ? "s" : ""} · ${totalLedgerRows} transaction${totalLedgerRows !== 1 ? "s" : ""}`,
      company: currentCompany,
      summaryItems: [
        ["Total Billed", `Ksh ${fmtKES(ledgerTotals.bill)}`],
        ["Total Paid", `Ksh ${fmtKES(ledgerTotals.paid)}`],
        ["Outstanding", `Ksh ${fmtKES(round2(ledgerTotals.bill - ledgerTotals.paid))}`],
      ],
      sections: tenantGroups.map((group) => {
        const balance = round2(group.totals.bill - group.totals.paid);
        const balanceLabel = balance > 0 ? `Owes Ksh ${fmtKES(balance)}` : balance < 0 ? `Credit Ksh ${fmtKES(-balance)}` : "Settled";
        return {
          heading: `${group.tenantName} · ${group.unitNumber}${group.propertyName && group.propertyName !== "—" ? ` · ${group.propertyName}` : ""} — ${balanceLabel}`,
          columns: PRINT_COLUMNS,
          rows: group.rows,
          totalsRow: ["", "", "", "", "", "", "Totals", fmtKES(group.totals.bill), fmtKES(group.totals.paid), ""],
        };
      }),
    });
    if (!printed) toast.error("Pop-up blocked — allow pop-ups for this site to print");
  };

  const handleExportCsv = () => {
    if (tenantGroups.length === 0) { toast.info("No transactions to export."); return; }
    const header = ["Tenant", "Unit", "Property", ...PRINT_COLUMNS.map((c) => c.label)];
    const rows = tenantGroups.flatMap((group) =>
      group.rows.map((r) => [group.tenantName, group.unitNumber, group.propertyName, ...PRINT_COLUMNS.map((c) => c.value(r))])
    );
    const csv = [header, ...rows].map((r) => r.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `statement-allocations-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Paginate by tenant groups
  const { totalPages, safePage, paginatedGroups } = useMemo(() => {
    const tp = Math.max(1, Math.ceil(tenantGroups.length / groupsPerPage));
    const sp = Math.min(currentPage, tp);
    return {
      totalPages: tp,
      safePage: sp,
      paginatedGroups: tenantGroups.slice((sp - 1) * groupsPerPage, sp * groupsPerPage),
    };
  }, [tenantGroups, currentPage, groupsPerPage]);
  const histTotalPages = Math.max(1, Math.ceil(histTotal / 50));

  // Reset to page 1 on tab switch or new search result; safePage already caps for shrinking result sets
  useChangeEffect(() => { setCurrentPage(1); }, [activeTab, results, groupsPerPage]);

  useEffect(() => {
    if (!openActionRow) return;
    const close = () => setOpenActionRow(null);
    document.addEventListener("click", close);
    return () => document.removeEventListener("click", close);
  }, [openActionRow]);

  useEffect(() => {
    if (activeTab === "history" && history.length === 0 && !histLoading) loadHistory(1);
  }, [activeTab]); // eslint-disable-line

  // ── API calls ─────────────────────────────────────────────────────────────────
  const runSearch = useCallback(async () => {
    if (!bizId) return;
    setLoading(true);
    setSearched(true);
    try {
      const { data } = await adminRequests.get("/admin/statement-allocations/search", {
        params: {
          search: refSearch, dateFrom, dateTo, property,
          tenantId: selectedTenant?._id || "",
          business: bizId, page: 1,
        },
      });
      setResults(data.data || []);
      setActiveTab("all"); // always land on All tab after search
    } catch (e) {
      toast.error(e?.response?.data?.error || "Search failed");
    } finally {
      setLoading(false);
    }
  }, [bizId, refSearch, dateFrom, dateTo, property, selectedTenant]);

  const loadHistory = useCallback(async (pg = 1) => {
    if (!bizId) return;
    setHistLoading(true);
    try {
      const { data } = await adminRequests.get("/admin/statement-allocations/history", {
        params: { business: bizId, page: pg },
      });
      setHistory(data.data || []);
      setHistTotal(data.total || 0);
      setHistPage(pg);
    } catch { toast.error("Failed to load history"); }
    finally { setHistLoading(false); }
  }, [bizId]);

  // ── Date shift ─────────────────────────────────────────────────────────────────
  const openDatePanel = useCallback((tx) => {
    setDatePanel(tx);
    setNewBookDate(toInput(tx.bookingDate || tx.transactionDate));
    setNewNarration(tx.description || "");
    setDateReason("");
  }, []);

  const closeDatePanel = useCallback(() => {
    setDatePanel(null); setNewBookDate(""); setNewNarration(""); setDateReason("");
  }, []);

  const saveDateShift = useCallback(async () => {
    if (!dateReason.trim()) { toast.warning("Reason is required"); return; }
    const origDate = toInput(datePanel?.bookingDate || datePanel?.transactionDate);
    const origNarration = datePanel?.description || "";
    const dateChanged = newBookDate && newBookDate !== origDate;
    const narrationChanged = newNarration.trim() !== origNarration.trim();
    if (!dateChanged && !narrationChanged) { toast.warning("No changes detected"); return; }

    if (dateChanged) {
      const origSrc = datePanel?.bookingDate || datePanel?.transactionDate;
      if (origSrc) {
        const diffYears = Math.abs(new Date(newBookDate) - new Date(origSrc)) / (1000 * 60 * 60 * 24 * 365);
        if (diffYears > 3) toast.warning("Booking date is more than 3 years from the original. Please confirm this is correct.");
      }
    }
    setDateSaving(true);
    try {
      await adminRequests.patch("/admin/statement-allocations/booking-date", {
        type: datePanel.type, id: datePanel._id,
        bookingDate: dateChanged ? newBookDate : undefined,
        narration: narrationChanged ? newNarration.trim() : undefined,
        reason: dateReason.trim(), business: bizId,
      });
      const parts = [dateChanged && "booking date", narrationChanged && "narration"].filter(Boolean).join(" and ");
      toast.success(`Transaction ${parts} updated`);
      toast.warning("Regenerate the landlord statement for the affected period to see updated figures.", { autoClose: 8000 });
      closeDatePanel();
      runSearch();
    } catch (e) { toast.error(e?.response?.data?.error || "Failed"); }
    finally { setDateSaving(false); }
  }, [datePanel, newBookDate, newNarration, dateReason, bizId, closeDatePanel, runSearch]);

  const periodLabel = useMemo(() => {
    if (!newBookDate) return null;
    return new Date(newBookDate).toLocaleDateString("en-KE", { month: "long", year: "numeric" });
  }, [newBookDate]);

  const origPeriod = useMemo(() => {
    if (!datePanel) return null;
    const src = datePanel.bookingDate || datePanel.transactionDate;
    return src ? new Date(src).toLocaleDateString("en-KE", { month: "long", year: "numeric" }) : null;
  }, [datePanel]);

  // ── Reallocation ──────────────────────────────────────────────────────────────
  const openReallocPanel = useCallback(async (tx) => {
    setReallocPanel(tx);
    setReallocReason("");
    setInvFilter("");
    setPrepayType("rent");
    setReallocRows((tx.allocations || []).map((a) => ({
      invoiceId: a.invoice ? String(a.invoice) : null,
      invoiceNumber: a.invoiceNumber || "",
      category: a.category || "",
      description: a.description || "",
      outstanding: a.afterOutstanding ?? 0,
      invoiceDate: a.invoiceDate || null,
      amount: a.appliedAmount || 0,
      // Carry forward any existing prepayment tagging (e.g. a row that was already an
      // isPrepayment placeholder before this panel opened) so re-saving it unchanged
      // doesn't silently strip the tag autoApplyPrepayments relies on.
      billItemKey: a.billItemKey || null,
      prepaymentLabel: a.prepaymentLabel || null,
      isPrepayment: Boolean(a.isPrepayment),
      priorityGroup: a.priorityGroup || "",
      utilityType: a.utilityType || "",
    })));
    if (tx.tenantId) {
      setInvLoading(true);
      try {
        const { data } = await adminRequests.get("/admin/statement-allocations/invoices", {
          params: { tenantId: tx.tenantId, paymentId: tx._id, business: bizId },
        });
        setAvailInvoices(data.data || []);
      } catch { setAvailInvoices([]); }
      finally { setInvLoading(false); }
    }
  }, [bizId]);

  const closeReallocPanel = useCallback(() => {
    setReallocPanel(null); setReallocRows([]); setAvailInvoices([]); setReallocReason(""); setInvFilter("");
  }, []);

  const runRepair = useCallback(async () => {
    if (!reallocPanel?.tenantId || repairing) return;
    setRepairing(true);
    try {
      await adminRequests.post("/admin/statement-allocations/recompute", {
        tenantId: reallocPanel.tenantId, business: bizId,
      });
      setInvLoading(true);
      const { data } = await adminRequests.get("/admin/statement-allocations/invoices", {
        params: { tenantId: reallocPanel.tenantId, paymentId: reallocPanel._id, business: bizId },
      });
      setAvailInvoices(data.data || []);
    } catch (e) {
      toast.error(e.response?.data?.error || "Repair failed");
    } finally { setRepairing(false); setInvLoading(false); }
  }, [reallocPanel, bizId, repairing]);

  const reallocTotal  = useMemo(() => round2(reallocRows.reduce((s, r) => s + Number(r.amount || 0), 0)), [reallocRows]);
  const reallocAmt    = useMemo(() => round2(reallocPanel?.amount || 0), [reallocPanel]);
  const reallocDiff   = useMemo(() => round2(reallocTotal - reallocAmt), [reallocTotal, reallocAmt]);
  const reallocValid  = Math.abs(reallocDiff) <= 0.01;
  const remaining     = useMemo(() => round2(reallocAmt - reallocTotal), [reallocAmt, reallocTotal]);

  const updateRow = useCallback((idx, val) => {
    setReallocRows((rows) => rows.map((r, i) => i === idx ? { ...r, amount: val } : r));
  }, []);

  const removeRow = useCallback((idx) => setReallocRows((rows) => rows.filter((_, i) => i !== idx)), []);

  // Which prepayment types this tenant can hold a credit against — mirrors the same
  // derivation used on the New Receipt / Allocation Workspace pages, so an admin
  // correcting a receipt here has the identical Rent/Deposit/<Utility> choices a PM
  // would see there. Built from availInvoices (already fetched for the invoice picker)
  // rather than a fresh query.
  const prepayTypeOptions = useMemo(() => {
    const options = [{ billItemKey: "rent", label: "Rent Prepayment" }];
    const seenKeys = new Set(["rent"]);
    let hasDeposit = false;
    for (const inv of availInvoices) {
      const category = String(inv?.category || "").toUpperCase();
      if (category === "DEPOSIT_CHARGE") { hasDeposit = true; continue; }
      if (category !== "UTILITY_CHARGE") continue;
      const meta = inv?.metadata && typeof inv.metadata === "object" ? inv.metadata : {};
      const utilName = (meta.utilityName || meta.utilityType || meta.takeOnBillItemLabel || "").trim();
      if (!utilName) continue;
      const normalized = utilName.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
      const key = `utility:${normalized}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      options.push({ billItemKey: key, label: `${utilName} Prepayment` });
    }
    if (hasDeposit) options.push({ billItemKey: "deposit", label: "Deposit Prepayment" });
    return options;
  }, [availInvoices]);

  // Clears all allocations and parks the full receipt amount as an unapplied prepayment
  // credit, tagged with isPrepayment/billItemKey exactly like the New Receipt and
  // Allocation Workspace pages — without this tag, autoApplyPrepayments can never find
  // this credit later to auto-clear it against the next invoice raised for this tenant.
  const markAsPrepayment = useCallback(() => {
    const opt = prepayTypeOptions.find((o) => o.billItemKey === prepayType) || prepayTypeOptions[0];
    const isUtility = opt.billItemKey.startsWith("utility:");
    const isDeposit = opt.billItemKey === "deposit";
    setReallocRows([{
      invoiceId: null,
      invoiceNumber: "",
      category: isDeposit ? "DEPOSIT_CHARGE" : isUtility ? "UTILITY_CHARGE" : "RENT_CHARGE",
      priorityGroup: isDeposit ? "deposit" : isUtility ? "utility" : "rent",
      utilityType: isUtility ? opt.billItemKey.replace("utility:", "") : "",
      billItemKey: opt.billItemKey,
      prepaymentLabel: opt.label,
      isPrepayment: true,
      description: `${opt.label} — credit held for future invoice`,
      outstanding: null,
      invoiceDate: null,
      amount: reallocAmt,
    }]);
  }, [reallocAmt, prepayType, prepayTypeOptions]);

  const addInvoice = useCallback((inv) => {
    setReallocRows((rows) => {
      if (rows.some((r) => r.invoiceId === String(inv._id))) return rows;
      const rowTotal = round2(rows.reduce((s, r) => s + Number(r.amount || 0), 0));
      const rem = round2(reallocAmt - rowTotal);
      // For currently-allocated (paid) invoices, the full invoice amount can be re-applied
      const maxApplicable = inv._currentlyAllocated ? Number(inv.amount || 0) : Number(inv.outstanding || 0);
      const smartAmt = round2(Math.min(maxApplicable, Math.max(0, rem)));
      return [...rows, {
        invoiceId: String(inv._id),
        invoiceNumber: inv.invoiceNumber,
        category: inv.category,
        description: inv.description || "",
        outstanding: inv._currentlyAllocated ? inv.amount : inv.outstanding,
        invoiceDate: inv.invoiceDate,
        amount: smartAmt,
      }];
    });
  }, [reallocAmt]);

  const filteredAvailInvoices = useMemo(() => {
    if (!invFilter.trim()) return availInvoices;
    const q = invFilter.toLowerCase();
    return availInvoices.filter((inv) => {
      const num  = (inv.invoiceNumber || "").toLowerCase();
      const cat  = (CAT_LABEL[inv.category] || inv.category || "").toLowerCase();
      const desc = (inv.description || "").toLowerCase();
      return num.includes(q) || cat.includes(q) || desc.includes(q);
    });
  }, [availInvoices, invFilter]);

  const saveRealloc = useCallback(async () => {
    if (!reallocReason.trim()) { toast.warning("Reason required"); return; }
    if (!reallocValid) { toast.warning(`Total must equal Ksh ${fmtKES(reallocAmt)}`); return; }
    setReallocSaving(true);
    try {
      const res = await adminRequests.patch("/admin/statement-allocations/reallocate", {
        paymentId: reallocPanel._id, business: bizId, reason: reallocReason.trim(),
        allocations: reallocRows.map((r) => ({
          invoiceId: r.invoiceId || null,
          category: r.category,
          amount: Number(r.amount || 0),
          // Only meaningful (and only sent by the backend into the stored allocation row)
          // for unapplied/prepayment rows — carrying them through here is what lets
          // autoApplyPrepayments find and auto-clear this credit later.
          priorityGroup: r.priorityGroup || undefined,
          utilityType: r.utilityType || undefined,
          billItemKey: r.billItemKey || undefined,
          prepaymentLabel: r.prepaymentLabel || undefined,
          isPrepayment: r.isPrepayment || undefined,
        })),
      });
      toast.success("Payment reallocated successfully");
      // Always warn: landlord statement must be regenerated to reflect the new allocation
      toast.warning(
        res?.data?.statementWarning || "Regenerate the landlord statement for the affected period to see updated figures.",
        { autoClose: 8000 }
      );
      closeReallocPanel();
      runSearch();
    } catch (e) { toast.error(e?.response?.data?.error || "Reallocation failed"); }
    finally { setReallocSaving(false); }
  }, [reallocPanel, reallocReason, reallocValid, reallocRows, reallocAmt, bizId, closeReallocPanel, runSearch]);

  if (!isMilikAdmin) {
    return (
      <DashboardLayout>
        <div className="flex h-full items-center justify-center">
          <div className="text-center">
            <FaShieldAlt className="mx-auto mb-3 text-slate-300" size={40} />
            <p className="text-sm font-bold text-slate-500">Milik Admin access required</p>
          </div>
        </div>
      </DashboardLayout>
    );
  }

  return (
    <>
      <DashboardLayout lockContentScroll>
        <div className="flex h-full min-h-0 flex-col overflow-hidden bg-slate-50 p-2">
          <div className="mx-auto flex h-full w-full max-w-full min-h-0 flex-1 flex-col overflow-hidden gap-2">

            {/* ── Sticky header — single scrollable line ── */}
            <ListToolbar>

                {/* Transaction type — was 7 separate toolbar tiles, combined into one dropdown
                    to leave room for the rest of the toolbar. */}
                <AppSelect
                  compact
                  value={activeTab}
                  onChange={(v) => setActiveTab(v ?? "all")}
                  options={TABS.map((tab) => ({
                    value: tab.id,
                    label: tab.id !== "history" && searched ? `${tab.label} · ${typeCounts[tab.id]}` : tab.label,
                  }))}
                />

                <ListToolbar.Divider />

                {/* Property */}
                <AppSelect
                  compact
                  clearable
                  searchable
                  placeholder="All properties"
                  value={property}
                  onChange={(v) => setProperty(v ?? "")}
                  options={properties.map((p) => ({ value: p._id, label: p.propertyName }))}
                />

                {/* Tenant searchable dropdown */}
                <div className="shrink-0" ref={tenantRef}>
                  {/* Trigger button — captures screen position for the fixed panel */}
                  <button
                    type="button"
                    onClick={() => {
                      if (!tenantDropOpen) {
                        const rect = tenantRef.current?.getBoundingClientRect();
                        if (rect) setDropPos({ top: rect.bottom + 4, left: rect.left });
                      }
                      setTenantDropOpen((o) => !o);
                    }}
                    className={`h-7 inline-flex items-center gap-1.5  border px-2 text-xs transition
                      ${selectedTenant
                        ? "border-[#0B3B2E]/40 bg-[#0B3B2E]/5 text-[#0B3B2E]"
                        : "border-slate-200 bg-white text-slate-500 hover:border-slate-300"}`}>
                    <FaUser size={8} className={selectedTenant ? "text-[#0B3B2E]" : "text-slate-400"} />
                    {selectedTenant ? (
                      <span className="max-w-[130px] truncate font-bold">{selectedTenant.displayName}
                        {selectedTenant.tenantCode && <span className="ml-1 font-normal opacity-60">({selectedTenant.tenantCode})</span>}
                      </span>
                    ) : (
                      <span>All tenants</span>
                    )}
                    <svg className="ml-0.5 shrink-0 text-slate-400" width="8" height="8" viewBox="0 0 10 10" fill="currentColor">
                      <path d="M5 7L1 3h8z"/>
                    </svg>
                  </button>

                  {/* Dropdown panel — fixed so the overflow-x-auto header never clips or scrolls to it */}
                  {tenantDropOpen && (
                    <div ref={dropdownRef}
                      className="fixed z-[999] w-72  border border-slate-200 bg-white shadow-xl overflow-hidden"
                      style={{ top: dropPos.top, left: dropPos.left }}>
                      {/* Search input inside dropdown */}
                      <div className="border-b border-slate-100 p-2 space-y-1.5">
                        <div className="relative">
                          <FaSearch className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400" size={9} />
                          <input
                            type="text"
                            placeholder="Search by name, code or unit…"
                            value={tenantQuery}
                            onChange={(e) => setTenantQuery(e.target.value)}
                            autoFocus
                            className="h-7 w-full  border border-slate-200 bg-slate-50 pl-6 pr-2 text-xs text-slate-700 outline-none focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20"
                          />
                        </div>
                        <label className="flex items-center gap-1.5 cursor-pointer select-none px-0.5">
                          <input
                            type="checkbox"
                            checked={showTerminated}
                            onChange={(e) => {
                              setShowTerminated(e.target.checked);
                              if (!e.target.checked && selectedTenant) {
                                const full = localTenants.find((t) => String(t._id) === String(selectedTenant._id));
                                if (full && isTerminatedTenant(full)) {
                                  setSelectedTenant(null);
                                  setTenantQuery("");
                                }
                              }
                            }}
                            className="h-3 w-3 rounded border-slate-300 text-[#0B3B2E] focus:ring-[#0B3B2E]"
                          />
                          <span className="text-[10px] text-slate-500">Include terminated tenants</span>
                        </label>
                      </div>
                      {/* All tenants option */}
                      <div className="max-h-52 overflow-y-auto">
                        <button onMouseDown={clearTenant}
                          className={`flex w-full items-center gap-2 border-b border-slate-50 px-3 py-2 text-left text-xs hover:bg-slate-50 ${!selectedTenant ? "bg-[#0B3B2E]/5 font-bold text-[#0B3B2E]" : "text-slate-500"}`}>
                          <FaUser size={8} className="opacity-40 shrink-0" />
                          All tenants
                        </button>
                        {tenantsLoading && (
                          <p className="px-3 py-3 text-center text-xs text-slate-400">Loading tenants…</p>
                        )}
                        {!tenantsLoading && tenantDropList.length === 0 && tenantQuery && (
                          <p className="px-3 py-3 text-center text-xs text-slate-400">No tenants match "{tenantQuery}"</p>
                        )}
                        {!tenantsLoading && tenantDropList.length === 0 && !tenantQuery && (
                          <p className="px-3 py-3 text-center text-xs text-slate-400">No tenants available{property ? " for this property" : ""}</p>
                        )}
                        {tenantDropList.map((t) => {
                          const isSelected = selectedTenant != null && String(selectedTenant._id) === String(t._id);
                          const terminated = isTerminatedTenant(t);
                          return (
                            <button key={t._id} onMouseDown={() => selectTenant(t)}
                              className={`flex w-full items-start gap-2 border-b border-slate-50 px-3 py-2 text-left last:border-0 hover:bg-slate-50 ${isSelected ? "bg-[#0B3B2E]/5" : ""}`}>
                              <FaUser className={`mt-0.5 shrink-0 ${isSelected ? "text-[#0B3B2E]" : terminated ? "text-rose-300" : "text-slate-300"}`} size={9} />
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5">
                                  <p className={`truncate text-xs font-bold ${isSelected ? "text-[#0B3B2E]" : terminated ? "text-slate-500" : "text-slate-800"}`}>{tName(t)}</p>
                                  {terminated && <span className="shrink-0  bg-rose-50 px-1 py-px text-[8px] font-bold uppercase tracking-wide text-rose-500">Terminated</span>}
                                </div>
                                <p className="text-[10px] text-slate-500">
                                  {t.tenantCode && <span className="mr-2 font-mono">{t.tenantCode}</span>}
                                  {t.unit?.unitNumber && <span>Unit {t.unit.unitNumber}</span>}
                                </p>
                              </div>
                              {isSelected && <FaCheck className="ml-auto mt-0.5 shrink-0 text-[#0B3B2E]" size={9} />}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                <ListToolbar.Divider />

                {/* Ref search */}
                <div className="relative shrink-0">
                  <FaSearch className="pointer-events-none absolute left-1.5 top-1/2 -translate-y-1/2 text-[8px] text-slate-400" />
                  <ListToolbar.Input
                    type="text" placeholder="Ref / Txn No…" value={refSearch}
                    onChange={(e) => setRefSearch(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && runSearch()}
                    width="w-32" className="pl-5"
                  />
                </div>

                {/* Date range */}
                <ListToolbar.Input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
                <span className="shrink-0 text-[9px] text-slate-400">–</span>
                <ListToolbar.Input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} />

                <ListToolbar.Divider />

                <ListToolbar.Button icon={FaSearch} onClick={runSearch} disabled={loading}>
                  {loading ? "Searching…" : "Search"}
                </ListToolbar.Button>
                <ListToolbar.Button icon={FaRedoAlt} variant="outline" onClick={runSearch} disabled={loading} title="Refresh" />

                {/* Show reversed toggle — off by default, reversed txns are noise */}
                <label className="ml-2 shrink-0 inline-flex cursor-pointer items-center gap-1.5 border border-slate-200 bg-white px-2 py-0.5 text-[9px] font-semibold text-slate-500 hover:border-slate-300 select-none">
                  <input
                    type="checkbox"
                    checked={showReversed}
                    onChange={(e) => setShowReversed(e.target.checked)}
                    className="h-3 w-3 cursor-pointer accent-[#0B3B2E]"
                  />
                  Show reversed
                </label>

                <ListToolbar.Divider />

                <ListToolbar.Button icon={FaPrint} variant="outline" onClick={handlePrintList} disabled={totalLedgerRows === 0} title="Print">
                  Print
                </ListToolbar.Button>
                <ListToolbar.Button icon={FaDownload} variant="outline" onClick={handleExportCsv} disabled={totalLedgerRows === 0} title="Export CSV">
                  Export
                </ListToolbar.Button>

                <span className="ml-auto shrink-0 inline-flex items-center gap-1 bg-[#0B3B2E] px-2.5 py-0.5 text-[9px] font-black uppercase tracking-wider text-white">
                  <FaShieldAlt size={8} /> Milik Admin
                </span>
            </ListToolbar>

            {/* ── Table card ── */}
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden  border border-slate-200 bg-white shadow-sm">

              {/* History tab */}
              {activeTab === "history" ? (
                <>
                  <MilikTable
                    columns={[
                      { label: "Date" },
                      { label: "Admin" },
                      { label: "Action" },
                      { label: "Reference" },
                      { label: "Reason" },
                    ]}
                    rows={history}
                    rowKey="_id"
                    loading={histLoading}
                    empty="No adjustments recorded yet"
                    renderRow={(h) => (
                      <>
                        <td className="px-2 py-1 text-[11px] text-slate-500">{fmtDate(h.createdAt)}</td>
                        <td className="px-2 py-1 text-[11px] font-semibold text-slate-800">
                          {h.actor?.firstName ? `${h.actor.firstName} ${h.actor.lastName || ""}`.trim() : h.actor?.username || "-"}
                        </td>
                        <td className="px-2 py-1">
                          <span className={`inline-block  px-1.5 py-px text-[9px] font-bold ${
                            h.action === "booking_date_adjusted" ? "bg-amber-50 text-amber-700 border border-amber-200"
                            : h.action === "prepayment_recognized" ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                            : "bg-blue-50 text-blue-700 border border-blue-200"}`}>
                            {h.action === "booking_date_adjusted" ? "Date Adjusted" : h.action === "prepayment_recognized" ? "Prepayment Recognized" : "Reallocated"}
                          </span>
                        </td>
                        <td className="px-2 py-1 text-[11px] font-mono text-slate-700">{h.targetName || "-"}</td>
                        <td className="px-2 py-1 text-[11px] text-slate-500 max-w-xs truncate" title={h.metadata?.reason || h.message}>
                          {h.action === "prepayment_recognized"
                            ? `Ksh ${fmtKES(h.metadata?.amount)} → ${h.metadata?.invoiceNumber || "invoice"} (held since ${fmtDate(h.metadata?.heldSince)})`
                            : (h.metadata?.reason || "-")}
                        </td>
                      </>
                    )}
                  />
                  <PaginationBar
                    page={histPage}
                    pages={histTotalPages}
                    total={histTotal}
                    pageSize={50}
                    onPageChange={(p) => loadHistory(p)}
                    loading={histLoading}
                    label="adjustments"
                  />
                </>
              ) : !searched && !loading ? (
                <div className="flex flex-1 items-center justify-center p-12 text-center">
                  <div>
                    <FaSearch className="mx-auto mb-3 text-slate-300" size={36} />
                    <p className="text-sm font-bold text-slate-500">Search for transactions to adjust</p>
                    <p className="mt-1 text-xs text-slate-400">Select a property, pick a tenant, or enter a ref number and date range</p>
                  </div>
                </div>
              ) : resultsSpinner ? (
                <div className={`flex flex-1 items-center justify-center p-12 ${resultsSpinnerVisible ? "" : "invisible"}`}>
                  <div className="h-6 w-6 animate-spin rounded-full border-2 border-[#0B3B2E] border-t-transparent" />
                </div>
              ) : totalLedgerRows === 0 ? (
                <div className="flex flex-1 items-center justify-center p-12 text-center">
                  <div>
                    <FaInfoCircle className="mx-auto mb-3 text-slate-300" size={32} />
                    <p className="text-sm font-bold text-slate-500">No transactions found</p>
                    <p className="mt-1 text-xs text-slate-400">Try adjusting your search criteria</p>
                  </div>
                </div>
              ) : (
                <div className="flex-1 min-h-0 overflow-auto">
                  <table className="w-full min-w-[1100px] text-[11px] border-collapse">
                    <thead className="sticky top-0 z-10 shadow-sm">
                      <tr className="bg-[#0B3B2E] text-white">
                        <th className="px-2 py-1.5 text-left font-bold border-r border-white/10 w-24">Type</th>
                        <th className="px-2 py-1.5 text-center font-bold border-r border-white/10 w-20 whitespace-nowrap">Period</th>
                        <th className="px-2 py-1.5 text-left font-bold border-r border-white/10">Narration</th>
                        <th className="px-2 py-1.5 text-left font-bold border-r border-white/10 whitespace-nowrap">Txn No</th>
                        <th className="px-2 py-1.5 text-left font-bold border-r border-white/10 whitespace-nowrap">Ref No</th>
                        <th className="px-2 py-1.5 text-center font-bold border-r border-white/10 whitespace-nowrap">Txn Date</th>
                        <th className="px-2 py-1.5 text-center font-bold border-r border-white/10 whitespace-nowrap">Banking Date</th>
                        <th className="px-2 py-1.5 text-right font-bold border-r border-white/10 w-28">Billed</th>
                        <th className="px-2 py-1.5 text-right font-bold border-r border-white/10 w-28">Paid</th>
                        <th className="px-2 py-1.5 text-center font-bold border-r border-white/10 w-24">Status</th>
                        <th className="px-2 py-1.5 text-center font-bold w-28">Actions</th>
                      </tr>
                      {resultsStale && <TableProgressBar colSpan={11} />}
                    </thead>
                    <tbody className={resultsStale ? STALE_BODY_CLASS : undefined}>
                      {paginatedGroups.flatMap((group) => {
                        const balance = round2(group.totals.bill - group.totals.paid);
                        return [
                          /* ── Tenant group header ── */
                          <tr key={`grp-${group.key}`} className="border-t-2 border-slate-200">
                            <td colSpan={11} className="px-3 py-1.5 bg-slate-100 border-l-[3px] border-l-[#0B3B2E]">
                              <div className="flex items-center gap-3 min-w-0">
                                <div className="min-w-0 flex-1 flex items-baseline gap-2">
                                  <span className="font-black text-[12px] text-[#0B3B2E] leading-tight">{group.tenantName}</span>
                                  <span className="text-[11px] text-slate-500 leading-tight whitespace-nowrap">{group.unitNumber}</span>
                                  {group.propertyName && group.propertyName !== "—" && (
                                    <span className="text-[11px] text-slate-400 leading-tight whitespace-nowrap">· {group.propertyName}</span>
                                  )}
                                  <span className="ml-1 text-[10px] text-slate-400">({group.rows.length} txn{group.rows.length !== 1 ? "s" : ""})</span>
                                </div>
                                <span className={` px-2.5 py-0.5 text-[10px] font-black border whitespace-nowrap shrink-0 ${
                                  balance > 0 ? "bg-rose-50 text-rose-700 border-rose-200"
                                  : balance < 0 ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                  : "bg-slate-50 text-slate-500 border-slate-200"
                                }`}>
                                  {balance > 0 ? `Owes ${fmtKES(balance)}` : balance < 0 ? `Credit ${fmtKES(-balance)}` : "Settled ✓"}
                                </span>
                              </div>
                            </td>
                          </tr>,
                          /* ── Tenant's ledger rows ── */
                          ...group.rows.map((row, i) => {
                            const tx = row._tx;
                            const isPaid = row._kind === "paid";
                            const isBill = row._kind === "bill";
                            const hasOverride = row.bankingDate && toInput(row.bankingDate) !== toInput(row.txDate);
                            // Paid/allocation rows get a more specific label than the raw category —
                            // "<Type> Prepayment" while still held with no invoice (so it's obviously
                            // excluded from any invoice type's Paid figures), "<Type> (Allocation)"
                            // only for a row that just landed a previously-held prepayment against a
                            // real invoice (isRecognizedAllocation) — a normal direct payment keeps its
                            // plain label, no suffix. Applies on top of the meter-reading label too (a
                            // utility invoice's narration often reads as a meter reading), not instead
                            // of it — otherwise a recognized water prepayment would misleadingly render
                            // identically to a normal, non-prepayment water payment.
                            const catLabel = getRowTypeLabel(row);
                            const badgeCls = (row._meterLabel ? CAT_BADGE.METER_READING : CAT_BADGE[row.category]) || (row.isUnapplied ? "bg-amber-100 text-amber-700" : "bg-slate-100 text-slate-600");
                            const isReversed = row.status === "reversed";
                            const rowBg = isReversed
                              ? "bg-slate-50/80 opacity-60"
                              : row._historical
                              ? "bg-slate-50/70 italic"
                              : isPaid
                              ? (i % 2 === 0 ? "bg-emerald-50/30 hover:bg-emerald-50/60" : "bg-emerald-50/50 hover:bg-emerald-50/70")
                              : (i % 2 === 0 ? "bg-white hover:bg-slate-50/80" : "bg-slate-50/40 hover:bg-slate-50/80");
                            return (
                              <tr key={row._rowKey} className={`border-b border-slate-100 transition-colors ${rowBg}`}>
                                {/* ── Type ── */}
                                <td className={`px-2 py-1.5 border-r border-slate-100 ${isPaid ? "border-l-2 border-l-emerald-400" : "border-l-2 border-l-transparent"}`}>
                                  <span className={`inline-block  px-1.5 py-px text-[10px] font-bold leading-tight ${badgeCls}`}>
                                    {catLabel}
                                  </span>
                                </td>

                                {/* ── Period ── */}
                                <td className="px-2 py-1 border-r border-slate-100 text-center">
                                  <span className="text-[11px] font-bold text-slate-700 whitespace-nowrap">{fmtPeriod(row.period)}</span>
                                </td>

                                {/* ── Narration ── */}
                                <td className="px-2 py-1 border-r border-slate-100 max-w-[200px]">
                                  <p className="text-[11px] text-slate-700 truncate" title={row.narration}>{row.narration || "—"}</p>
                                  {isBill && row.taxAmount > 0 && (
                                    <p className="text-[9px] text-blue-500 font-semibold leading-tight">VAT {row.taxRate}% · Ksh {fmtKES(row.taxAmount)}</p>
                                  )}
                                  {row._historical && (
                                    <p className="text-[9px] text-slate-400 font-semibold leading-tight">
                                      → Recognized against {row._recognizedInvoiceNumber || "invoice"}
                                      {row._recognizedInvoiceDate && ` on ${fmtDate(row._recognizedInvoiceDate)}`}
                                    </p>
                                  )}
                                </td>

                                {/* ── Txn No ── */}
                                <td className="px-2 py-1 border-r border-slate-100">
                                  <p className="font-mono font-bold text-[10px] text-slate-800 whitespace-nowrap">
                                    {isPaid ? (row.txnNo || "—") : (row.invoiceNumber || "—")}
                                  </p>
                                  {isPaid && row.invoiceNumber && (
                                    <p className="text-[9px] text-slate-400 font-mono whitespace-nowrap">Inv: {row.invoiceNumber}</p>
                                  )}
                                </td>

                                {/* ── Ref No ── */}
                                <td className="px-2 py-1 border-r border-slate-100 max-w-[110px]">
                                  <p className="font-mono text-[10px] text-slate-500 truncate" title={row.refAlt || ""}>{row.refAlt || "—"}</p>
                                </td>

                                {/* ── Txn Date ── */}
                                <td className="px-2 py-1 border-r border-slate-100 text-center text-[11px] text-slate-500 whitespace-nowrap">
                                  {fmtDate(row.txDate)}
                                </td>

                                {/* ── Banking Date ── */}
                                <td className="px-2 py-1 border-r border-slate-100 text-center whitespace-nowrap">
                                  {hasOverride
                                    ? <span className="inline-flex items-center gap-1  bg-amber-50 px-1.5 py-px text-[9px] font-bold text-amber-700 border border-amber-200">⚡ {fmtDate(row.bankingDate)}</span>
                                    : <span className="text-[11px] text-slate-500">{fmtDate(row.bankingDate || row.txDate)}</span>}
                                </td>

                                {/* ── Billed ── */}
                                <td className="px-2 py-1 border-r border-slate-100 text-right">
                                  {row.bill > 0 ? (
                                    <div>
                                      <p className={`font-bold text-[12px] ${isReversed ? "line-through text-slate-400" : "text-slate-900"}`}>{fmtKES(row.bill)}</p>
                                      {row.outstanding != null && row.outstanding > 0 && row.outstanding < row.bill && (
                                        <p className="text-[9px] font-semibold text-orange-500 leading-tight">Due: {fmtKES(row.outstanding)}</p>
                                      )}
                                      {row.outstanding === 0 && <p className="text-[9px] font-semibold text-emerald-500 leading-tight">Settled ✓</p>}
                                      {row.outstanding != null && row.outstanding >= row.bill && (
                                        <p className="text-[9px] font-semibold text-rose-500 leading-tight">Unpaid</p>
                                      )}
                                    </div>
                                  ) : (
                                    <span className="text-slate-200 text-[12px]">—</span>
                                  )}
                                </td>

                                {/* ── Paid ── */}
                                <td className="px-2 py-1 border-r border-slate-100 text-right">
                                  {row.paid > 0 ? (
                                    <p className={`font-bold text-[12px] ${isReversed || row._historical ? "line-through text-slate-400" : "text-emerald-600"}`}>{fmtKES(row.paid)}</p>
                                  ) : (
                                    <span className="text-slate-200 text-[12px]">—</span>
                                  )}
                                  {row._historical && <p className="text-[8px] font-semibold text-slate-400 leading-tight">not counted</p>}
                                </td>

                                {/* ── Status ── */}
                                <td className="px-2 py-1 border-r border-slate-100 text-center">
                                  <span className={`inline-block  px-1.5 py-px text-[9px] font-bold capitalize ${STATUS_CLS[row.status] || "bg-slate-50 text-slate-600 border border-slate-200"}`}>
                                    {(row.status || "").replace(/_/g, " ")}
                                  </span>
                                </td>

                                {/* ── Actions ── */}
                                <td className="px-2 py-1 text-center">
                                  {(() => {
                                    // Historical rows are a reconstructed view of a past held state, not a
                                    // live document — there's no real RentPayment behind row._tx._id to
                                    // edit or reallocate.
                                    if (row._historical) return null;
                                    const canEdit = !["cancelled", "reversed", "void"].includes(tx.status);
                                    const canRealloc = isPaid && row._isFirst && !["cancelled", "reversed"].includes(tx.status);
                                    if (!canEdit && !canRealloc) return null;
                                    const isOpen = openActionRow === row._rowKey;
                                    return (
                                      <div className="relative inline-block">
                                        <button
                                          onClick={(e) => { e.stopPropagation(); setOpenActionRow(isOpen ? null : row._rowKey); }}
                                          className="inline-flex items-center gap-0.5  border border-slate-200 bg-white px-2 py-px text-[10px] font-black text-slate-500 hover:border-[#0B3B2E] hover:text-[#0B3B2E] transition">
                                          •••
                                        </button>
                                        {isOpen && (
                                          <div className="absolute right-0 z-20 mt-1 w-32  border border-slate-200 bg-white shadow-lg py-1"
                                            onClick={(e) => e.stopPropagation()}
                                            onMouseLeave={() => setOpenActionRow(null)}>
                                            {canEdit && (
                                              <button onClick={() => { setOpenActionRow(null); openDatePanel(tx); }}
                                                className="flex w-full items-center gap-2 px-3 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 hover:text-[#0B3B2E]">
                                                <FaCalendarAlt size={9} /> Edit Date
                                              </button>
                                            )}
                                            {canRealloc && (
                                              <button onClick={() => { setOpenActionRow(null); openReallocPanel(tx); }}
                                                className="flex w-full items-center gap-2 px-3 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 hover:text-[#0B3B2E]">
                                                <FaExchangeAlt size={9} /> Reallocate
                                              </button>
                                            )}
                                          </div>
                                        )}
                                      </div>
                                    );
                                  })()}
                                </td>
                              </tr>
                            );
                          }),
                        ];
                      })}

                      {/* ── Grand totals row ── */}
                      {tenantGroups.length > 0 && (
                        <tr className="bg-[#0B3B2E]/5 border-t-2 border-[#0B3B2E]/20">
                          <td colSpan={7} className="px-3 py-2 text-right text-[10px] font-black uppercase tracking-wider text-[#0B3B2E]/70">
                            {totalPages > 1 ? "Page Totals" : "Totals"} · {tenantGroups.length} tenant{tenantGroups.length !== 1 ? "s" : ""}
                          </td>
                          <td className="px-2 py-2 text-right">
                            <p className="font-black text-[12px] text-slate-900">{fmtKES(ledgerTotals.bill)}</p>
                            <p className="text-[9px] font-bold text-slate-400 uppercase tracking-wide">Billed</p>
                          </td>
                          <td className="px-2 py-2 text-right">
                            <p className="font-black text-[12px] text-emerald-700">{fmtKES(ledgerTotals.paid)}</p>
                            <p className="text-[9px] font-bold text-slate-400 uppercase tracking-wide">Paid</p>
                          </td>
                          <td colSpan={2} className="px-3 py-2">
                            {ledgerTotals.bill > 0 && (
                              <div className="text-center">
                                <p className={`font-black text-[12px] ${ledgerTotals.bill > ledgerTotals.paid ? "text-rose-600" : "text-emerald-600"}`}>
                                  {fmtKES(Math.abs(round2(ledgerTotals.bill - ledgerTotals.paid)))}
                                </p>
                                <p className="text-[9px] font-bold text-slate-400 uppercase tracking-wide">
                                  {ledgerTotals.bill > ledgerTotals.paid ? "Outstanding" : ledgerTotals.paid > ledgerTotals.bill ? "Overpaid" : "Settled"}
                                </p>
                              </div>
                            )}
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              )}

              {activeTab !== "history" && searched && !loading && totalLedgerRows > 0 && (
                <PaginationBar
                  page={safePage}
                  pages={totalPages}
                  total={tenantGroups.length}
                  pageSize={groupsPerPage}
                  onPageChange={setCurrentPage}
                  onPageSizeChange={(n) => { setGroupsPerPage(Number(n)); setCurrentPage(1); }}
                  loading={loading}
                  label="tenants"
                />
              )}
            </div>
          </div>
        </div>
      </DashboardLayout>

      {/* ── EDIT TRANSACTION PANEL (date + narration) ──────────────────────── */}
      <SidePanel open={!!datePanel} onClose={closeDatePanel}
        title="Edit Transaction"
        subtitle={datePanel ? `${(datePanel.type || "").replace(/_/g, " ")} · ${datePanel.refNumber}` : ""}>
        {datePanel && (
          <div className="space-y-4 p-5">
            <div className=" border border-slate-200 bg-slate-50 p-3 text-xs">
              <div className="grid grid-cols-2 gap-2">
                {[["Tenant", datePanel.tenantName], ["Unit", datePanel.unitNumber], ["Amount", `Ksh ${fmtKES(datePanel.amount)}`], ["Status", datePanel.status]].map(([l, v]) => (
                  <div key={l}><p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{l}</p><p className="mt-0.5 font-bold text-slate-800 capitalize">{v || "-"}</p></div>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className=" border border-slate-200 p-3">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Current</p>
                <p className="mt-1 text-sm font-bold text-slate-800">{fmtDate(datePanel.bookingDate || datePanel.transactionDate)}</p>
                {origPeriod && <p className="mt-0.5 text-xs text-slate-500">Period: <strong>{origPeriod}</strong></p>}
              </div>
              <div className=" border border-[#0B3B2E]/20 bg-[#0B3B2E]/5 p-3">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[#0B3B2E]/60">New</p>
                <p className="mt-1 text-sm font-bold text-[#0B3B2E]">{newBookDate ? fmtDate(newBookDate) : "—"}</p>
                {periodLabel && <p className="mt-0.5 text-xs text-[#0B3B2E]/70">Period: <strong>{periodLabel}</strong></p>}
              </div>
            </div>

            {datePanel.type === "meter_reading" && (
              <div className="flex gap-2  border border-amber-200 bg-amber-50 p-3 text-xs text-amber-700">
                <FaInfoCircle className="mt-0.5 shrink-0" size={11} />
                <p>For meter readings, the linked invoice ({datePanel.linkedInvoiceNumber || "linked"}) booking date will be adjusted.</p>
              </div>
            )}
            {datePanel.type === "payment" && (
              <div className="flex gap-2  border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-700">
                <FaInfoCircle className="mt-0.5 shrink-0" size={11} />
                <p>Changing the booking date moves this receipt <strong>{datePanel.refNumber}</strong> to a different financial period. The original transaction date stays unchanged.</p>
              </div>
            )}

            <div>
              <label className="mb-0.5 block text-xs font-semibold text-slate-700">Booking Date</label>
              <input type="date" value={newBookDate} onChange={(e) => setNewBookDate(e.target.value)}
                className="w-full  border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 outline-none focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20" />
              <p className="mt-1 text-[10px] text-slate-400">Leave unchanged to keep current date</p>
            </div>

            <div>
              <label className="mb-0.5 block text-xs font-semibold text-slate-700">Narration</label>
              {datePanel?.description && (
                <p className="mb-1 text-[10px] text-slate-400">Current: <span className="font-medium text-slate-600">{datePanel.description}</span></p>
              )}
              <textarea rows={2} value={newNarration} onChange={(e) => setNewNarration(e.target.value)}
                placeholder="e.g. Rent for Jun/2026 — corrected narration"
                className="w-full resize-none  border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 outline-none focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20" />
            </div>

            <div>
              <label className="mb-0.5 block text-xs font-semibold text-slate-700">Reason for change <span className="text-red-500">*</span></label>
              <textarea rows={2} value={dateReason} onChange={(e) => setDateReason(e.target.value)}
                placeholder="e.g. PM requested move to June statement…"
                className="w-full resize-none  border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 outline-none focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20" />
            </div>
            <div className="flex gap-2">
              <button onClick={closeDatePanel} className="flex-1  border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50">Cancel</button>
              <button onClick={saveDateShift} disabled={dateSaving || !dateReason.trim()}
                className="flex-1  bg-[#0B3B2E] px-4 py-2 text-xs font-black text-white hover:bg-[#0A3127] disabled:opacity-60">
                {dateSaving ? "Saving…" : "Save Changes"}
              </button>
            </div>
          </div>
        )}
      </SidePanel>

      {/* ── REALLOCATION PANEL ───────────────────────────────────────────────── */}
      <SidePanel open={!!reallocPanel} onClose={closeReallocPanel} wide
        title="Reallocate Payment"
        subtitle={reallocPanel ? `${reallocPanel.refNumber} · Ksh ${fmtKES(reallocPanel?.amount)}` : ""}>
        {reallocPanel && (
          <div className="flex h-full flex-col">
            {/* Summary bar */}
            <div className="flex-none border-b border-slate-100 bg-slate-50 px-5 py-3">
              <div className="flex items-center gap-4 text-xs">
                {[["Tenant", reallocPanel.tenantName], ["Total Paid", `Ksh ${fmtKES(reallocPanel.amount)}`], ["Date", fmtDate(reallocPanel.transactionDate)]].map(([l, v]) => (
                  <div key={l}><p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{l}</p><p className="mt-0.5 font-bold text-slate-800">{v}</p></div>
                ))}
              </div>
            </div>

            {/* Scrollable body */}
            <div className="flex-1 overflow-y-auto p-5 space-y-5">

              {/* Current allocation rows */}
              <div>
                <p className="mb-2 text-xs font-black uppercase tracking-wider text-slate-700">Allocation Breakdown</p>
                <div className="space-y-1.5">
                  {reallocRows.length === 0 && (
                    <p className=" border border-dashed border-slate-200 px-3 py-3 text-center text-xs text-slate-400">
                      No allocations yet — add invoices below
                    </p>
                  )}
                  {reallocRows.map((row, idx) => {
                    const isDeposit = row.category === "DEPOSIT_CHARGE";
                    // For already-paid invoices (outstanding = 0 in the original allocation),
                    // show the previously applied amount rather than "Outstanding: Ksh 0"
                    const outstandingLabel = row.invoiceId && row.outstanding != null
                      ? row.outstanding === 0
                        ? `Previously applied: Ksh ${fmtKES(row.amount)}`
                        : `Outstanding: Ksh ${fmtKES(row.outstanding)}`
                      : null;
                    return (
                      <div key={idx} className={` border px-3 py-2 text-xs ${isDeposit ? "border-amber-200 bg-amber-50" : "border-slate-200 bg-white"}`}>
                        <div className="flex items-center gap-2">
                          <div className="flex-1 min-w-0">
                            <p className="truncate font-bold text-slate-800">{row.invoiceNumber || "Unapplied"}</p>
                            {row.description && (
                              <p className="truncate text-[10px] font-medium text-slate-600 mt-px">{row.description}</p>
                            )}
                            <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                              <span className="text-[10px] text-slate-400">{CAT_LABEL[row.category] || row.category || "—"}</span>
                              {row.invoiceDate && <span className="text-[10px] text-slate-400">· {fmtDate(row.invoiceDate)}</span>}
                              {outstandingLabel && <span className="text-[10px] text-slate-400">· {outstandingLabel}</span>}
                            </div>
                          </div>
                          <span className="text-[10px] text-slate-400 shrink-0">Ksh</span>
                          <input type="number" min="0" step="0.01" value={row.amount}
                            onChange={(e) => updateRow(idx, e.target.value)}
                            className="w-28  border border-slate-200 bg-white px-2 py-1 text-xs text-right outline-none focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20" />
                          <button onClick={() => removeRow(idx)} className="text-slate-400 hover:text-red-500 shrink-0"><FaTimes size={11} /></button>
                        </div>
                        {isDeposit && (
                          <p className="mt-1 text-[9px] font-semibold text-amber-700 leading-tight">
                            ⚠ Deposit allocations are tracked separately — this will not appear in the landlord statement rent/utility columns.
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Running total + balance bar */}
                <div className={`mt-2 flex items-center justify-between  border px-3 py-2 text-xs ${reallocValid ? "border-emerald-200 bg-emerald-50" : remaining > 0 ? "border-amber-200 bg-amber-50" : "border-red-200 bg-red-50"}`}>
                  <span className={`font-bold ${reallocValid ? "text-emerald-700" : remaining > 0 ? "text-amber-700" : "text-red-600"}`}>
                    {reallocValid
                      ? <span className="flex items-center gap-1"><FaCheck size={9} /> Total matches payment</span>
                      : remaining > 0
                      ? `Ksh ${fmtKES(remaining)} still unallocated`
                      : `Over-allocated by Ksh ${fmtKES(Math.abs(reallocDiff))}`}
                  </span>
                  <span className="font-black text-slate-700">Ksh {fmtKES(reallocTotal)} / {fmtKES(reallocAmt)}</span>
                </div>

                <div className="mt-2 flex flex-wrap items-center gap-3">
                  <button onClick={() => setReallocRows((r) => [...r, { invoiceId: null, invoiceNumber: "", category: "RENT_CHARGE", outstanding: null, invoiceDate: null, amount: round2(Math.max(0, remaining)) }])}
                    className="inline-flex items-center gap-1 text-[10px] font-bold text-slate-500 underline hover:text-[#0B3B2E]">
                    <FaPlus size={8} /> Add unapplied / custom row
                  </button>
                  {prepayTypeOptions.length > 1 && (
                    <select value={prepayType} onChange={(e) => setPrepayType(e.target.value)}
                      className="h-6  border border-slate-200 bg-white px-1.5 text-[10px] font-semibold text-slate-700 outline-none focus:border-[#0B3B2E]">
                      {prepayTypeOptions.map((o) => (
                        <option key={o.billItemKey} value={o.billItemKey}>{o.label}</option>
                      ))}
                    </select>
                  )}
                  <button onClick={markAsPrepayment}
                    title="Clear all rows and park the full amount as an unallocated prepayment credit"
                    className="inline-flex items-center gap-1  border border-[#0B3B2E]/30 bg-[#0B3B2E]/5 px-2.5 py-1 text-[10px] font-bold text-[#0B3B2E] hover:bg-[#0B3B2E] hover:text-white transition-colors">
                    <FaExchangeAlt size={8} /> Mark as Prepayment
                  </button>
                </div>
              </div>

              {/* Open invoices picker */}
              <div>
                <div className="mb-2 flex items-center gap-2 flex-wrap">
                  <p className="text-xs font-black uppercase tracking-wider text-slate-700">
                    Open Invoices
                    {invLoading && <span className="ml-1 text-[10px] font-normal normal-case text-slate-400">Loading…</span>}
                    {!invLoading && <span className="ml-1 text-[10px] font-normal normal-case text-slate-500">({filteredAvailInvoices.length})</span>}
                  </p>
                  {remaining > 0 && (
                    <span className=" bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-700 border border-amber-200">
                      Ksh {fmtKES(remaining)} to allocate
                    </span>
                  )}
                  <button onClick={runRepair} disabled={repairing || invLoading}
                    title="Recompute all invoice balances for this tenant from scratch — fixes stale outstanding figures"
                    className="ml-auto inline-flex items-center gap-1  border border-rose-300 bg-rose-50 px-2 py-0.5 text-[10px] font-bold text-rose-700 hover:bg-rose-600 hover:text-white hover:border-rose-600 disabled:opacity-40 disabled:cursor-not-allowed transition-colors">
                    <FaWrench size={8} /> {repairing ? "Repairing…" : "Repair Balances"}
                  </button>
                </div>

                {/* Filter for invoices */}
                {availInvoices.length > 3 && (
                  <div className="relative mb-2">
                    <FaSearch className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400" size={9} />
                    <input type="text" placeholder="Filter by invoice number or category…" value={invFilter}
                      onChange={(e) => setInvFilter(e.target.value)}
                      className="w-full  border border-slate-200 bg-white py-1.5 pl-6 pr-3 text-xs text-slate-700 outline-none focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20" />
                  </div>
                )}

                {!invLoading && filteredAvailInvoices.length === 0 && availInvoices.length > 0 && (
                  <p className=" border border-dashed border-slate-200 px-3 py-3 text-center text-xs text-slate-400">
                    No invoices match the filter
                  </p>
                )}
                {!invLoading && availInvoices.length === 0 && (
                  <div className=" border border-dashed border-[#0B3B2E]/20 bg-[#0B3B2E]/[0.03] px-4 py-4 text-center">
                    <FaFileInvoice className="mx-auto mb-2 text-slate-300" size={18} />
                    <p className="text-xs font-semibold text-slate-600">No open invoices for this tenant</p>
                    <p className="mt-0.5 text-[10px] text-slate-400">The receipt can be held as an unallocated prepayment until an invoice is raised.</p>
                    <button onClick={markAsPrepayment}
                      className="mt-3 inline-flex items-center gap-1.5  bg-[#0B3B2E] px-3 py-1.5 text-[10px] font-black text-white hover:bg-[#0A3127] transition-colors">
                      <FaExchangeAlt size={9} /> Mark as Prepayment
                    </button>
                    <p className="mt-1.5 text-[9px] text-slate-400">Credit will be auto-applied when the next invoice is raised</p>
                  </div>
                )}

                {!invLoading && filteredAvailInvoices.length > 0 && (
                  <div className=" border border-slate-200 text-xs overflow-hidden">
                    {/* Header */}
                    <div className="grid grid-cols-[1fr_auto_auto_auto] gap-2 border-b border-slate-200 bg-slate-50 px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      <span>Invoice</span>
                      <span>Date</span>
                      <span className="text-right">Outstanding</span>
                      <span></span>
                    </div>
                    {filteredAvailInvoices.map((inv) => {
                      const already = reallocRows.some((r) => r.invoiceId === String(inv._id));
                      const rem = round2(reallocAmt - reallocTotal);
                      const maxApplicable = inv._currentlyAllocated ? Number(inv.amount || 0) : Number(inv.outstanding || 0);
                      const smartAmt = round2(Math.min(maxApplicable, Math.max(0, rem)));
                      const isDeposit = inv.category === "DEPOSIT_CHARGE";
                      const noOutstanding = !inv._currentlyAllocated && maxApplicable <= 0;
                      return (
                        <div key={inv._id}
                          className={`border-b border-slate-100 px-3 py-2 last:border-0 ${already ? "bg-slate-50/60 opacity-50" : isDeposit ? "bg-amber-50/50 hover:bg-amber-50" : "bg-white hover:bg-slate-50"}`}>
                          <div className="grid grid-cols-[1fr_auto_auto_auto] gap-2 items-center">
                            <div className="min-w-0">
                              <p className="truncate font-bold text-slate-800">{inv.invoiceNumber}</p>
                              {inv.description && (
                                <p className="truncate text-[10px] font-medium text-slate-600">{inv.description}</p>
                              )}
                              <div className="flex items-center gap-1 mt-px">
                                <p className="text-[10px] text-slate-400">{CAT_LABEL[inv.category] || inv.category}</p>
                                {inv._currentlyAllocated && <span className="text-[9px] font-bold text-blue-600 bg-blue-50 border border-blue-200  px-1 leading-tight">Currently allocated</span>}
                                {noOutstanding && <span className="text-[9px] font-bold text-rose-600 bg-rose-50 border border-rose-200  px-1 leading-tight">Balance unclear — click Repair Balances above</span>}
                              </div>
                            </div>
                            <span className="shrink-0 text-[10px] text-slate-400">{fmtDate(inv.invoiceDate)}</span>
                            <span className={`shrink-0 font-bold ${inv._currentlyAllocated ? "text-blue-600" : noOutstanding ? "text-rose-500" : "text-slate-700"}`}>
                              {inv._currentlyAllocated
                                ? `Ksh ${fmtKES(inv.amount)}`
                                : `Ksh ${fmtKES(inv.outstanding)}`}
                            </span>
                            <button
                              disabled={already || noOutstanding}
                              onClick={() => !already && !noOutstanding && addInvoice(inv)}
                              title={already ? "Already in allocation" : noOutstanding ? "Invoice has no outstanding balance" : `Add — auto-fills Ksh ${fmtKES(smartAmt)}`}
                              className={`shrink-0 inline-flex items-center gap-1  border px-2 py-0.5 text-[10px] font-bold transition
                                ${already || noOutstanding
                                  ? "cursor-not-allowed border-slate-200 bg-slate-50 text-slate-400"
                                  : "border-[#0B3B2E]/30 bg-[#0B3B2E]/5 text-[#0B3B2E] hover:bg-[#0B3B2E] hover:text-white"}`}>
                              {already ? <FaCheck size={8} /> : <FaPlus size={8} />}
                              {already ? "Added" : "Add"}
                            </button>
                          </div>
                          {isDeposit && !already && (
                            <p className="mt-0.5 text-[9px] font-semibold text-amber-700 leading-tight">
                              ⚠ Deposit — tracked separately, not in statement rent/utility columns
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Reason + actions footer */}
            <div className="flex-none border-t border-slate-200 bg-white p-5 space-y-3">
              <div>
                <label className="mb-0.5 block text-xs font-semibold text-slate-700">Reason for reallocation <span className="text-red-500">*</span></label>
                <textarea rows={2} value={reallocReason} onChange={(e) => setReallocReason(e.target.value)}
                  placeholder="e.g. PM requested allocation to June rent invoice instead of deposit"
                  className="w-full resize-none  border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 outline-none focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20" />
              </div>
              <div className="flex gap-2">
                <button onClick={closeReallocPanel} className="flex-1  border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50">Cancel</button>
                <button onClick={saveRealloc} disabled={reallocSaving || !reallocValid || !reallocReason.trim()}
                  className="flex-1  bg-[#0B3B2E] px-4 py-2 text-xs font-black text-white hover:bg-[#0A3127] disabled:opacity-60">
                  {reallocSaving ? "Saving…" : "Save Reallocation"}
                </button>
              </div>
            </div>
          </div>
        )}
      </SidePanel>
    </>
  );
}
