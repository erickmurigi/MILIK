import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useSelector } from "react-redux";
import {
  FaExclamationTriangle,
  FaSearch, FaRedoAlt, FaTimes, FaLink, FaBan, FaUndo,
  FaReceipt, FaUser, FaTrash, FaInfoCircle,
} from "react-icons/fa";
import { useConfirm } from "../../context/ConfirmContext";
import { todayISO, fmtDate, fmtDateTime } from "../../utils/dates";

// Banks that send only a date (Co-op: "2026-12-14T00:00:00") would otherwise show a fake 00:00.
const fmtWhen = (d) => {
  const t = new Date(d);
  return !Number.isNaN(t.getTime()) && t.getHours() === 0 && t.getMinutes() === 0 ? fmtDate(d) : fmtDateTime(d);
};
import { formatMoney } from "../../utils/money";
import StatusBadge from "../../components/common/StatusBadge";
import Spinner from "../../components/common/Spinner";
import { toast } from "react-toastify";
import { adminRequests } from "../../utils/requestMethods";
import { selectCurrentCompany } from "../../redux/selectors";
import DashboardLayout from "../../components/Layout/DashboardLayout";
import ListToolbar from "../../components/common/ListToolbar";
import { useTabState } from "../../hooks/useTabState";
import useDebounce from "../../hooks/useDebounce";
import { useTerms } from '../../hooks/useTerm';
import AppSelect from "../../components/common/AppSelect";
import MilikTable from "../../components/common/MilikTable";
import PaginationBar from "../../components/PaginationBar";
import BankPayloadModal from "../../components/common/BankPayloadModal";

// This page mirrors CoopCollections.jsx (itself mirroring PmsMpesaNotifications.jsx) field for
// field, adapted to KCB Buni's IPN vocabulary (transactionReference/customerReference/tillNumber
// instead of Co-op's transactionReferenceCode/documentReferenceNumber/institutionCode).

const DEFAULT_PAGE_SIZE = 50;
const AUTO_RELOAD       = 30;

// Stable reference for the "no KCB configs" case — `|| []` alone would create a new array
// every render and defeat the renderKcbActions useCallback below.
const EMPTY_KCB_CONFIGS = [];

const STATUS_MAP = {
  unmatched:      "border-amber-200 bg-amber-50 text-amber-700",
  matched_tenant: "border-blue-200 bg-blue-50 text-blue-700",
  captured:       "border-emerald-200 bg-emerald-50 text-emerald-700",
  recorded:       "border-emerald-200 bg-emerald-50 text-emerald-700",
  ignored:        "border-red-200 bg-red-50 text-red-700",
};

// "Recorded" matches the verb on the Record button elsewhere — the raw backend value stays
// "captured"; only the label shown to the user changes.
const STATUS_LABEL = { captured: "Recorded", matched_tenant: "Matched", unmatched: "Unmatched", ignored: "Ignored" };

// Last time this payment's receipt was reversed/deleted (services/collectionReceiptLink.js) — shown
// while the payment waits to be assigned again.
const lastRelease = (item) => {
  const h = Array.isArray(item?.metadata?.releaseHistory) ? item.metadata.releaseHistory : [];
  const last = h[h.length - 1];
  return last && (last.action === "receipt_reversed" || last.action === "receipt_deleted") ? last : null;
};

const STATUS_CHIP_META = {
  captured:       { accent: "border-l-emerald-400", border: "border-emerald-200", bg: "bg-emerald-50", text: "text-emerald-700" },
  unmatched:      { accent: "border-l-amber-400",   border: "border-amber-200",   bg: "bg-amber-50",   text: "text-amber-700"   },
  matched_tenant: { accent: "border-l-blue-400",    border: "border-blue-200",    bg: "bg-blue-50",    text: "text-blue-700"    },
  ignored:        { accent: "border-l-red-400",     border: "border-red-200",     bg: "bg-red-50",     text: "text-red-600"     },
};

// ─── Assign Tenant Modal ──────────────────────────────────────────────────────
function AssignTenantModal({ collection, businessId, onClose, onAssigned }) {
  const { tenant: termTenant } = useTerms("tenant");
  const [search, setSearch]   = useState(collection?.tenantCode || collection?.customerReference || "");
  const [tenants, setTenants] = useState([]);
  const [searching, setSearching] = useState(false);
  const [selected, setSelected]   = useState(null);
  const [saving, setSaving]       = useState(false);
  const inputRef = useRef(null);

  const doSearch = async (q = search) => {
    const term = q.trim();
    if (!term) return;
    setSearching(true); setSelected(null);
    try {
      const res  = await adminRequests.get("/tenants", { params: { business: businessId, search: term, limit: 20 } });
      // GET /tenants answers { success, data: [...] } (same read as PmsMpesaNotifications.jsx).
      const list = Array.isArray(res?.data?.data) ? res.data.data : Array.isArray(res?.data) ? res.data : [];
      setTenants(list);
    } catch { toast.error("Tenant search failed"); }
    finally   { setSearching(false); }
  };

  useEffect(() => {
    inputRef.current?.focus();
    if (collection?.tenantCode) doSearch(collection.tenantCode);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSubmit = async () => {
    if (!selected) return;
    setSaving(true);
    try {
      const res = await adminRequests.post(`/kcb-collections/${collection._id}/assign-tenant`, { tenantId: selected._id, business: businessId });
      toast.success(`Assigned to ${selected.name}`);
      onAssigned(res?.data?.data || res?.data);
      onClose();
    } catch (err) {
      toast.error(err?.response?.data?.message || "Assignment failed");
    } finally { setSaving(false); }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="w-full max-w-lg border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between bg-[#0B3B2E] px-4 py-3">
          <div>
            <p className="text-xs font-black uppercase tracking-wide text-white">Assign to {termTenant}</p>
            <p className="text-[11px] text-emerald-200">
              {formatMoney(collection.amount)} · ref: <span className="font-mono">{collection.tenantCode || collection.customerReference || "—"}</span>
            </p>
          </div>
          <button onClick={onClose} className="text-white/70 hover:text-white"><FaTimes size={14} /></button>
        </div>

        <div className="border-b border-amber-100 bg-amber-50 px-4 py-2.5 text-[11px] text-amber-800">
          <FaExclamationTriangle className="mr-1.5 inline text-amber-500" size={11} />
          {lastRelease(collection)
            ? <>Receipt <strong className="font-mono">{lastRelease(collection).receiptNumber}</strong> for this payment was {lastRelease(collection).action === "receipt_deleted" ? "deleted" : "reversed"} — choose the right {termTenant.toLowerCase()}.</>
            : collection.tenant
              ? <>Currently matched to <strong>{collection.tenant.name}</strong> — choose a different {termTenant.toLowerCase()} if that is wrong.</>
              : <>{termTenant} code <strong className="font-mono">&ldquo;{collection.tenantCode || collection.customerReference}&rdquo;</strong> was not auto-matched — search to find the correct {termTenant.toLowerCase()}.</>}
        </div>

        <div className="px-4 pb-2 pt-3">
          <div className="flex gap-2">
            <input ref={inputRef}
              className="h-9 flex-1 border border-slate-300 px-3 text-xs font-semibold placeholder:font-normal focus:border-[#0B3B2E] focus:outline-none"
              placeholder="Name, tenant code, or phone"
              value={search} onChange={e => setSearch(e.target.value)}
              onKeyDown={e => e.key === "Enter" && doSearch()} />
            <button type="button" onClick={() => doSearch()} disabled={searching}
              className="inline-flex h-9 items-center gap-1.5 bg-[#F85A00] px-4 text-xs font-bold text-white hover:bg-[#D94E00] disabled:opacity-50">
              <FaSearch size={10} /> Search
            </button>
          </div>
        </div>

        <div className="max-h-64 overflow-y-auto border-t border-slate-100">
          {searching && <p className="px-4 py-6 text-center text-xs text-slate-400">Searching…</p>}
          {!searching && tenants.length === 0 && <p className="px-4 py-6 text-center text-xs text-slate-400">No tenants found.</p>}
          {!searching && tenants.map(t => {
            const isSel = selected?._id === t._id;
            return (
              <button key={t._id} type="button" onClick={() => setSelected(t)}
                className={`flex w-full items-center gap-3 border-b border-slate-100 px-4 py-2.5 text-left transition-colors ${isSel ? "border-l-2 border-l-emerald-500 bg-emerald-50" : "hover:bg-slate-50"}`}>
                <FaUser size={12} className={isSel ? "text-emerald-600" : "text-slate-400"} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-extrabold text-slate-900">{t.name}</span>
                    <span className="font-mono text-[10px] text-slate-500">{t.tenantCode}</span>
                  </div>
                  <div className="mt-0.5 text-[10px] text-slate-500">
                    {[t?.unit?.unitNumber, t?.unit?.property?.propertyName].filter(Boolean).join(" · ")}{t.phone ? ` · ${t.phone}` : ""}
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-4 py-3">
          {selected
            ? <div className="text-[11px] text-slate-600">Assigning to <strong className="text-[#0B3B2E]">{selected.name} · {selected.tenantCode}</strong></div>
            : <span className="text-[11px] text-slate-400">Select a {termTenant.toLowerCase()} above</span>}
          <div className="flex gap-2">
            <button onClick={onClose} className="inline-flex h-8 items-center px-3 text-xs font-bold text-slate-600 hover:text-slate-900">Cancel</button>
            <button onClick={handleSubmit} disabled={!selected || saving}
              className="inline-flex h-8 items-center gap-1.5 bg-[#0B3B2E] px-4 text-xs font-bold text-white hover:bg-[#0A3127] disabled:opacity-50">
              <FaLink size={10} /> {saving ? "Assigning…" : "Confirm Assignment"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── Main Page ────────────────────────────────────────────────────────────────
export default function KcbCollections() {
  const confirm = useConfirm();
  const navigate = useNavigate();
  const currentCompany = useSelector(selectCurrentCompany);
  const businessId     = currentCompany?._id || "";
  const kcbConfigs      = currentCompany?.paymentIntegration?.kcbB2BConfigs || EMPTY_KCB_CONFIGS;
  const { tenant: termTenant } = useTerms("tenant");

  const [items,    setItems]    = useState([]);
  const [total,    setTotal]    = useState(0);
  const [summary,  setSummary]  = useState({ unmatched: 0, matched_tenant: 0, captured: 0, ignored: 0, totalAmount: 0 });
  const [page,     setPage]     = useTabState("/receipts/kcb-collections:page", 1);
  const [pages,    setPages]    = useState(1);
  const [pageSize, setPageSize] = useTabState("/receipts/kcb-collections:pageSize", DEFAULT_PAGE_SIZE);
  const [loading,  setLoading]  = useState(false);
  const [statusFilter, setStatusFilter] = useTabState("/receipts/kcb-collections:statusFilter", "");
  const [search,   setSearch]   = useTabState("/receipts/kcb-collections:search", "");
  const debouncedSearch = useDebounce(search, 400);
  const [dateFrom, setDateFrom] = useTabState("/receipts/kcb-collections:dateFrom", "");
  const [dateTo,   setDateTo]   = useTabState("/receipts/kcb-collections:dateTo", () => todayISO());
  const [countdown, setCountdown] = useState(AUTO_RELOAD);
  const [assignTarget, setAssignTarget] = useState(null);
  const [ignoreTarget, setIgnoreTarget] = useState(null);
  const [detailsTarget, setDetailsTarget] = useState(null);
  const [deletingId,   setDeletingId]   = useState(null);
  const [unignoringId, setUnignoringId] = useState(null);
  const countdownRef = useRef(null);

  const fetchDataReqRef = useRef(0);
  const fetchData = useCallback(async (pg = 1, silent = false) => {
    if (!businessId) return;
    const requestId = ++fetchDataReqRef.current;
    if (!silent) setLoading(true); // the auto-reload is silent so current rows don't fade every cycle
    try {
      const params = { business: businessId, page: pg, limit: pageSize };
      if (statusFilter) params.status = statusFilter;
      if (debouncedSearch.trim()) params.search = debouncedSearch.trim();
      if (dateFrom) params.dateFrom = dateFrom;
      if (dateTo)   params.dateTo   = dateTo;
      const res = await adminRequests.get("/kcb-collections", { params });
      if (requestId !== fetchDataReqRef.current) return; // superseded by a newer request
      setItems(Array.isArray(res.data?.data) ? res.data.data : []);
      setTotal(res.data?.total  || 0);
      setPages(res.data?.pages  || 1);
      setSummary(res.data?.summary || { unmatched: 0, matched_tenant: 0, captured: 0, ignored: 0, totalAmount: 0 });
      setPage(pg);
    } catch {
      toast.error("Failed to load KCB collections");
    } finally {
      if (requestId === fetchDataReqRef.current) setLoading(false);
    }
  }, [businessId, statusFilter, debouncedSearch, dateFrom, dateTo, pageSize]);

  // First load uses the remembered page (a tab revisit used to snap back to page 1); a later
  // filter change (new fetchData identity) starts again from page 1.
  const initialFetchRef = useRef(fetchData);
  useEffect(() => {
    fetchData(fetchData === initialFetchRef.current ? page : 1);
  }, [fetchData]); // eslint-disable-line react-hooks/exhaustive-deps

  // Countdown timer — pauses while the browser tab is hidden and catches up with one refresh
  // when it becomes visible again, same as the M-Pesa/Co-op Collections pages.
  useEffect(() => {
    setCountdown(AUTO_RELOAD);
    countdownRef.current = setInterval(() => {
      setCountdown(prev => {
        if (prev <= 1) {
          if (document.visibilityState === "visible") fetchData(page, true);
          return AUTO_RELOAD;
        }
        return prev - 1;
      });
    }, 1000);
    const onVisible = () => { if (document.visibilityState === "visible") fetchData(page, true); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(countdownRef.current);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [fetchData, page]);

  // useCallback — renderActions (passed to MilikTable) closes over these; leaving them as
  // plain functions would recreate renderActions every render regardless of memoizing it.
  const handleDelete = useCallback(async (item) => {
    if (!await confirm({ message: `Delete this KCB collection (${formatMoney(item.amount)})? This cannot be undone.`, confirmText: "Delete", isDangerous: true })) return;
    setDeletingId(item._id);
    try {
      await adminRequests.delete(`/kcb-collections/${item._id}`, { params: { business: businessId } });
      toast.success("Collection deleted");
      setItems(prev => prev.filter(c => c._id !== item._id));
    } catch (err) {
      toast.error(err?.response?.data?.message || "Delete failed");
    } finally { setDeletingId(null); }
  }, [confirm, businessId]);

  const handleUnignore = useCallback(async (item) => {
    setUnignoringId(item._id);
    try {
      const res = await adminRequests.post(`/kcb-collections/${item._id}/unignore`, { business: businessId });
      const updated = res?.data?.data || res?.data;
      setItems(prev => prev.map(c => c._id === updated._id ? updated : c));
      toast.success("Collection unignored");
    } catch (err) {
      toast.error(err?.response?.data?.message || "Unignore failed");
    } finally { setUnignoringId(null); }
  }, [businessId]);

  const onAssigned = (updated) => {
    if (!updated?._id) { fetchData(page); return; }
    setItems(prev => prev.map(c => c._id === updated._id ? updated : c));
  };

  const onIgnored = (updated) => {
    if (!updated?._id) { fetchData(page); return; }
    setItems(prev => prev.map(c => c._id === updated._id ? updated : c));
  };

  // Clicking a summary chip quick-filters by that status
  const quickFilter = (status) => {
    const next = statusFilter === status ? "" : status;
    setStatusFilter(next);
    fetchData(1);
  };

  // amount: KES per status from the server, so money waiting is visible, not just a count.
  const SUMMARY_CHIPS = useMemo(() => [
    { key: "captured",       value: summary.captured,       amount: summary.amounts?.captured },
    { key: "unmatched",      value: summary.unmatched,      amount: summary.amounts?.unmatched },
    { key: "matched_tenant", value: summary.matched_tenant, amount: summary.amounts?.matched_tenant },
    { key: "ignored",        value: summary.ignored,        amount: summary.amounts?.ignored },
  ], [summary]);

  // ─── MilikTable props, stabilized ──────────────────────────────────────────
  const tableColumns = useMemo(() => [
    { label: "Date", width: "11%" },
    { label: "Transaction Ref", width: "13%" },
    { label: "Account Ref", width: "11%" },
    { label: "Amount", align: "right", width: "9%" },
    { label: "Payer", width: "11%" },
    { label: termTenant, width: "21%" },
    { label: "Status", width: "16%" },
  ], [termTenant]);

  // Row cells; navigate (stable) opens the linked receipt.
  const renderKcbRow = useCallback((item) => (
    <>
      <td className="px-3 py-1.5 border-r border-gray-100 whitespace-nowrap text-[10px] text-slate-500">{fmtWhen(item.transactionDate)}</td>
      <td className="px-3 py-1.5 border-r border-gray-100 font-mono text-[11px] text-slate-700">{item.transactionReference || "—"}</td>
      <td className="px-3 py-1.5 border-r border-gray-100">
        <span className="font-bold text-slate-900">{item.customerReference || "—"}</span>
        {item.tenantCode && <span className="ml-1.5 font-mono text-[10px] text-slate-400">↳ {item.tenantCode}</span>}
      </td>
      <td className="px-3 py-1.5 border-r border-gray-100 text-right font-bold text-slate-900 tabular-nums">{formatMoney(item.amount)}</td>
      <td className="px-3 py-1.5 border-r border-gray-100 font-semibold text-slate-700">{item.payerName || <span className="font-normal italic text-slate-400">—</span>}</td>
      <td className="px-3 py-1.5 border-r border-gray-100">
        {item.tenant ? (
          <>
            <span className="font-bold text-[#0B3B2E]">{item.tenant.name}</span>
            <span className="ml-1.5 font-mono text-[10px] text-slate-500">{item.tenant.tenantCode}</span>
            {item.tenant.unit?.unitNumber && (
              <span className="ml-1 text-[10px] text-slate-500">· {[item.tenant.unit.unitNumber, item.tenant.unit.property?.propertyName].filter(Boolean).join(", ")}</span>
            )}
            {item.metadata?.manualAssignment?.assignedByName && (
              <span title={`Assigned by hand${item.metadata.manualAssignment.assignedAt ? ` on ${new Date(item.metadata.manualAssignment.assignedAt).toLocaleString()}` : ""}`}
                className="ml-1.5 border border-orange-300 bg-orange-50 px-1 py-px text-[9px] font-bold uppercase text-orange-700 whitespace-nowrap">✎ {item.metadata.manualAssignment.assignedByName}</span>
            )}
          </>
        ) : <span className="italic text-[10px] text-slate-400">—</span>}
      </td>
      <td className="px-3 py-1.5 border-r border-gray-100">
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <StatusBadge status={STATUS_LABEL[item.matchingStatus] || item.matchingStatus} map={STATUS_MAP} />
          {item.matchedReceipt?._id ? (
            <button type="button" onClick={() => navigate(`/receipts?receipt=${item.matchedReceipt._id}`)} title="Open receipt"
              className="font-mono text-[10px] font-bold text-emerald-700 hover:underline">
              {item.matchedReceipt.receiptNumber || item.matchedReceipt.referenceNumber || "Receipt"}
            </button>
          ) : lastRelease(item) ? (
            <span className="text-[9px] font-bold text-amber-700" title={lastRelease(item).reason || ""}>
              {lastRelease(item).receiptNumber} {lastRelease(item).action === "receipt_deleted" ? "deleted" : "reversed"}
            </span>
          ) : item.metadata?.autoReceiptSkipReason ? (
            <span className="text-[9px] text-amber-600" title={item.metadata.autoReceiptSkipReason}>⚠ not receipted</span>
          ) : null}
        </span>
      </td>
    </>
  ), [navigate]);

  // Closes over handleUnignore/handleDelete (both stable via their own useCallback above),
  // unignoringId/deletingId, kcbConfigs and navigate. Mirrors CoopCollections.jsx's
  // renderCoopActions exactly — Assign only while unmatched, Record once a tenant is
  // attached, Ignore while still open, Delete while not yet captured.
  const renderKcbActions = useCallback((item) => {
    const isUnmatched = item.matchingStatus === "unmatched" || item.matchingStatus === "matched_tenant";
    // Assign stays available until a receipt exists, so a wrong match can be changed.
    const canAssign = isUnmatched && !item.matchedReceipt;
    const canRecord = isUnmatched && !!item.tenant && !item.matchedReceipt;
    return (
      <div className="flex flex-nowrap items-center gap-1">
        {item.matchingStatus === "ignored" ? (
          <button onClick={() => handleUnignore(item)} disabled={unignoringId === item._id} className="inline-flex h-6 items-center gap-1 border border-slate-300 bg-white px-2 text-[10px] font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"><FaUndo size={9} /> {unignoringId === item._id ? "…" : "Restore"}</button>
        ) : item.matchingStatus !== "captured" ? (
          <>
            {canAssign && <button onClick={() => setAssignTarget(item)} className="inline-flex h-6 items-center gap-1 border border-slate-300 bg-white px-2 text-[10px] font-bold text-slate-700 hover:bg-slate-50"><FaLink size={9} /> {item.tenant ? "Change" : "Assign"}</button>}
            {canRecord && (
              <button type="button" onClick={() => {
                const cfg = kcbConfigs.find((c) => String(c.tillNumber || "") === String(item.tillNumber || "")) || kcbConfigs[0];
                const cbParam = cfg?.defaultCashbookAccountId ? `&cashbookAccountId=${cfg.defaultCashbookAccountId}` : "";
                navigate(`/receipts/new?tenant=${item.tenant?._id}&amount=${item.amount}&reference=${item.transactionReference}&collectionId=${item._id}&paymentMethod=bank_transfer&payerName=${encodeURIComponent(item.payerName || "")}${cbParam}`);
              }} className="inline-flex h-6 items-center gap-1 border border-slate-300 bg-white px-2 text-[10px] font-bold text-slate-700 hover:bg-slate-50"><FaReceipt size={9} /> Record</button>
            )}
            <button onClick={() => setIgnoreTarget(item)} className="inline-flex h-6 items-center gap-1 border border-red-300 bg-white px-2 text-[10px] font-bold text-red-600 hover:bg-red-50"><FaBan size={9} /> Ignore</button>
          </>
        ) : null}
        <button type="button" onClick={() => setDetailsTarget(item)} title="What the bank sent"
          className="inline-flex h-6 items-center gap-1 border border-slate-300 bg-white px-2 text-[10px] font-bold text-slate-700 hover:bg-slate-50"><FaInfoCircle size={9} /></button>
        {item.matchingStatus !== "captured" && (
          <button onClick={() => handleDelete(item)} disabled={deletingId === item._id} className="inline-flex h-6 items-center gap-1 border border-red-300 bg-white px-2 text-[10px] font-bold text-red-600 hover:bg-red-50 disabled:opacity-50">
            {deletingId === item._id ? <Spinner size="sm" /> : <FaTrash size={9} />}
          </button>
        )}
      </div>
    );
  }, [handleUnignore, unignoringId, handleDelete, deletingId, kcbConfigs, navigate]);

  return (
    <DashboardLayout lockContentScroll>
      <div className="flex h-full flex-col overflow-hidden bg-slate-50">

        {/* Filter bar — status chips (clickable quick-filters) and filters share one line */}
        <ListToolbar>
          {SUMMARY_CHIPS.map(({ key, value, amount }) => {
            const meta   = STATUS_CHIP_META[key];
            const active = statusFilter === key;
            return (
              <button key={key} type="button" onClick={() => quickFilter(key)}
                title={`Filter by ${STATUS_LABEL[key]}`}
                className={`inline-flex h-[22px] shrink-0 items-center gap-1 border-l-2 border border-r px-1 text-left transition-all whitespace-nowrap
                  ${meta.accent} ${meta.border}
                  ${active ? `${meta.bg} ring-1 ring-inset ring-[#0B3B2E]/25` : `bg-white hover:${meta.bg}`}`}>
                <span className={`text-[10px] font-black tabular-nums ${meta.text}`}>{value}</span>
                <span className="text-[9px] font-bold uppercase tracking-wide text-slate-500">{STATUS_LABEL[key]}</span>
                {amount > 0 && <span className="text-[9px] font-bold tabular-nums text-slate-600">· {formatMoney(amount)}</span>}
                {active && <FaTimes size={7} className="shrink-0 text-slate-400" />}
              </button>
            );
          })}
          <span className="inline-flex h-[22px] shrink-0 items-center gap-1 border border-slate-200 bg-slate-50 px-1 whitespace-nowrap">
            <span className="text-[10px] font-black tabular-nums text-slate-700">{total}</span>
            <span className="text-[9px] font-bold uppercase tracking-wide text-slate-500">Total</span>
          </span>
          <ListToolbar.Divider />
          <AppSelect
            value={statusFilter}
            onChange={(v) => { setStatusFilter(v ?? ""); fetchData(1); }}
            options={[
              { value: "unmatched", label: "Unmatched" },
              { value: "matched_tenant", label: "Matched" },
              { value: "captured", label: "Recorded" },
              { value: "ignored", label: "Ignored" },
            ]}
            placeholder="All statuses"
            clearable
            compact
          />
          <ListToolbar.Input
            width="w-44"
            value={search}
            onChange={e => { setSearch(e.target.value); if (!e.target.value) fetchData(1); }}
            onKeyDown={e => e.key === "Enter" && fetchData(1)}
            placeholder="Ref, tenant code, or payer"
          />
          <span className="shrink-0 text-[10px] font-semibold text-slate-500">From</span>
          <ListToolbar.Input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)} />
          <span className="shrink-0 text-[10px] font-semibold text-slate-500">To</span>
          <ListToolbar.Input type="date" value={dateTo} onChange={e => setDateTo(e.target.value)} />
          <ListToolbar.Button icon={FaSearch} variant="accent" onClick={() => fetchData(1)}>Search</ListToolbar.Button>
          <ListToolbar.Divider />
          <ListToolbar.Button icon={FaRedoAlt} variant="outline" onClick={() => fetchData(page)} disabled={loading}>
            {loading ? "…" : `${countdown}s`}
          </ListToolbar.Button>
        </ListToolbar>

        {/* Table */}
        <MilikTable
          columns={tableColumns}
          rows={items}
          rowKey="_id"
          loading={loading}
          empty="No KCB Bank collections yet. Payments will appear here automatically."
          minWidth={1100}
          actionsWidth="250px"
          renderRow={renderKcbRow}
          renderActions={renderKcbActions}
        />

        {/* Pagination */}
        <PaginationBar
          page={page}
          pages={pages}
          total={total}
          pageSize={pageSize}
          onPageChange={(p) => fetchData(p)}
          onPageSizeChange={(n) => { setPageSize(n); fetchData(1); }}
          loading={loading}
          label="collections"
        />
      </div>

      {detailsTarget && (
        <BankPayloadModal
          title={`KCB Bank payment · ${formatMoney(detailsTarget.amount)}`}
          row={detailsTarget}
          onClose={() => setDetailsTarget(null)}
        />
      )}

      {/* Assign Tenant Modal */}
      {assignTarget && (
        <AssignTenantModal
          collection={assignTarget}
          businessId={businessId}
          onClose={() => setAssignTarget(null)}
          onAssigned={(updated) => { onAssigned(updated); setAssignTarget(null); }}
        />
      )}

      {/* Ignore Confirm */}
      {ignoreTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between bg-red-700 px-4 py-3">
              <div>
                <p className="text-xs font-black uppercase tracking-wide text-white">Ignore Collection</p>
                <p className="text-[11px] text-red-200">{formatMoney(ignoreTarget.amount)} · <span className="font-mono">{ignoreTarget.transactionReference || "—"}</span></p>
              </div>
              <button onClick={() => setIgnoreTarget(null)} className="text-white/70 hover:text-white"><FaTimes size={14} /></button>
            </div>
            <div className="space-y-3 p-4">
              <p className="text-sm text-slate-700">Mark this KCB payment as ignored? It will be excluded from auto-matching.</p>
              <p className="text-[11px] text-slate-500">Use this for wrong till payments, test transactions, or non-rent receipts.</p>
            </div>
            <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-4 py-3">
              <button onClick={() => setIgnoreTarget(null)} className="inline-flex h-8 items-center px-3 text-xs font-bold text-slate-600 hover:text-slate-900">Cancel</button>
              <button
                onClick={async () => {
                  try {
                    const res = await adminRequests.post(`/kcb-collections/${ignoreTarget._id}/ignore`, { business: businessId });
                    toast.success("Collection ignored");
                    onIgnored(res?.data?.data || res?.data);
                    setIgnoreTarget(null);
                  } catch (err) {
                    toast.error(err?.response?.data?.message || "Failed to ignore");
                  }
                }}
                className="inline-flex h-8 items-center gap-1.5 bg-red-600 px-4 text-xs font-bold text-white hover:bg-red-700"
              >
                <FaBan size={10} /> Mark as Ignored
              </button>
            </div>
          </div>
        </div>
      )}
    </DashboardLayout>
  );
}
