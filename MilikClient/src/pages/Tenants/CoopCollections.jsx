import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useSelector } from "react-redux";
import {
  FaCheckCircle, FaExclamationTriangle, FaTimesCircle,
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

const DEFAULT_PAGE_SIZE = 50;
const AUTO_RELOAD       = 30;

// Countdown/refresh button — owns the per-second tick so it no longer re-renders the whole page
// (table included) every second. Polling pauses while the browser tab is hidden and catches up
// with one refresh when it becomes visible again (same as PmsMpesaNotifications.jsx).
const CountdownButton = React.memo(function CountdownButton({ onPoll, onRefresh, loading }) {
  const [countdown, setCountdown] = useState(AUTO_RELOAD);
  useEffect(() => {
    setCountdown(AUTO_RELOAD);
    const tick = setInterval(() => {
      setCountdown((prev) => (prev <= 1 ? AUTO_RELOAD : prev - 1));
    }, 1000);
    const poll = setInterval(() => {
      if (document.visibilityState === "visible") onPoll();
    }, AUTO_RELOAD * 1000);
    const onVisible = () => { if (document.visibilityState === "visible") onPoll(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(tick);
      clearInterval(poll);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [onPoll]);
  return (
    <ListToolbar.Button icon={FaRedoAlt} variant="outline" onClick={onRefresh} disabled={loading}>
      {loading ? "…" : `${countdown}s`}
    </ListToolbar.Button>
  );
});

// Stable reference for the "no Co-op configs" case — `|| []` alone would create a new
// array every render and defeat the renderCoopActions useCallback below.
const EMPTY_COOP_CONFIGS = [];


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
  const [search, setSearch]   = useState(collection?.tenantCode || collection?.documentReferenceNumber || "");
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
      const res = await adminRequests.post(`/coop-collections/${collection._id}/assign-tenant`, { tenantId: selected._id, business: businessId });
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
              {formatMoney(collection.amount)} · ref: <span className="font-mono">{collection.tenantCode || collection.documentReferenceNumber || "—"}</span>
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
              : <>{termTenant} code <strong className="font-mono">&ldquo;{collection.tenantCode || collection.documentReferenceNumber}&rdquo;</strong> was not auto-matched — search to find the correct {termTenant.toLowerCase()}.</>}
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
export default function CoopCollections() {
  const confirm = useConfirm();
  const navigate = useNavigate();
  const currentCompany = useSelector(selectCurrentCompany);
  const businessId     = currentCompany?._id || "";
  const coopConfigs    = currentCompany?.paymentIntegration?.coopB2BConfigs || EMPTY_COOP_CONFIGS;
  const { tenant: termTenant } = useTerms("tenant");

  const [items,    setItems]    = useState([]);
  const [total,    setTotal]    = useState(0);
  const [summary,  setSummary]  = useState({ unmatched: 0, matched_tenant: 0, captured: 0, ignored: 0, totalAmount: 0 });
  const [page,     setPage]     = useTabState("/receipts/coop-collections:page", 1);
  const [pages,    setPages]    = useState(1);
  const [pageSize, setPageSize] = useTabState("/receipts/coop-collections:pageSize", DEFAULT_PAGE_SIZE);
  const [loading,  setLoading]  = useState(false);
  const [statusFilter, setStatusFilter] = useTabState("/receipts/coop-collections:statusFilter", "");
  const [search,   setSearch]   = useTabState("/receipts/coop-collections:search", "");
  const debouncedSearch = useDebounce(search, 400);
  const [dateFrom, setDateFrom] = useTabState("/receipts/coop-collections:dateFrom", "");
  const [dateTo,   setDateTo]   = useTabState("/receipts/coop-collections:dateTo", () => todayISO());
  const [assignTarget, setAssignTarget] = useState(null);
  const [ignoreTarget, setIgnoreTarget] = useState(null);
  const [detailsTarget, setDetailsTarget] = useState(null);
  const [deletingId,   setDeletingId]   = useState(null);
  const [unignoringId, setUnignoringId] = useState(null);
  const fetchDataReqRef = useRef(0);
  const fetchData = useCallback(async (pg = 1, { silent = false } = {}) => {
    if (!businessId) return;
    if (!silent) setLoading(true);
    const requestId = ++fetchDataReqRef.current;
    try {
      const params = { business: businessId, page: pg, limit: pageSize };
      if (statusFilter) params.status = statusFilter;
      if (debouncedSearch.trim()) params.search = debouncedSearch.trim();
      if (dateFrom) params.dateFrom = dateFrom;
      if (dateTo)   params.dateTo   = dateTo;
      const res = await adminRequests.get("/coop-collections", { params });
      if (requestId !== fetchDataReqRef.current) return; // superseded by a newer request
      setItems(Array.isArray(res.data?.data) ? res.data.data : []);
      setTotal(res.data?.total  || 0);
      setPages(res.data?.pages  || 1);
      setSummary(res.data?.summary || { unmatched: 0, matched_tenant: 0, captured: 0, ignored: 0, totalAmount: 0 });
      setPage(pg);
    } catch {
      if (!silent) toast.error("Failed to load Co-op collections");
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

  // Stable poll/refresh callbacks for CountdownButton (read latest fetchData/page via refs so
  // the button's timers aren't torn down and restarted on every page/filter change). The
  // background poll is silent — no spinner/toast flicker every 30s.
  const fetchDataRef = useRef(fetchData);
  fetchDataRef.current = fetchData;
  const pageRef = useRef(page);
  pageRef.current = page;
  const pollRefresh = useCallback(() => fetchDataRef.current(pageRef.current, { silent: true }), []);
  const manualRefresh = useCallback(() => fetchDataRef.current(pageRef.current), []);

  // useCallback — renderActions (passed to MilikTable) closes over these; leaving them as
  // plain functions would recreate renderActions every render regardless of memoizing it.
  const handleDelete = useCallback(async (item) => {
    if (!await confirm({ message: `Delete this Co-op collection (${formatMoney(item.amount)})? This cannot be undone.`, confirmText: "Delete", isDangerous: true })) return;
    setDeletingId(item._id);
    try {
      await adminRequests.delete(`/coop-collections/${item._id}`, { params: { business: businessId } });
      toast.success("Collection deleted");
      setItems(prev => prev.filter(c => c._id !== item._id));
    } catch (err) {
      toast.error(err?.response?.data?.message || "Delete failed");
    } finally { setDeletingId(null); }
  }, [confirm, businessId]);

  const handleUnignore = useCallback(async (item) => {
    setUnignoringId(item._id);
    try {
      const res = await adminRequests.post(`/coop-collections/${item._id}/unignore`, { business: businessId });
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
  // Same reasoning as PmsMpesaNotifications.jsx: MilikTable is React.memo'd, this page also
  // polls every AUTO_RELOAD seconds, and every keystroke in the (undebounced) search input
  // re-renders the whole component — none of that should re-render the table itself unless
  // its actual data changed.
  const tableColumns = useMemo(() => [
    { label: "Date", width: "11%" },
    { label: "Transaction Ref", width: "13%" },
    { label: "Account Ref", width: "11%" },
    { label: "Amount", align: "right", width: "9%" },
    { label: termTenant, width: "21%" },
    // Co-op sends no payer name, so the column the payer would take shows the receipt instead.
    { label: "Receipt", width: "13%" },
    { label: "Status", width: "9%" },
  ], [termTenant]);

  // Row cells; navigate (stable) opens the linked receipt.
  const renderCoopRow = useCallback((item) => (
    <>
      <td className="px-3 py-1.5 border-r border-gray-100 whitespace-nowrap text-[10px] text-slate-500">{fmtWhen(item.paymentDate || item.transactionDate)}</td>
      <td className="px-3 py-1.5 border-r border-gray-100 font-mono text-[11px] text-slate-700">{item.transactionReferenceCode || "—"}</td>
      <td className="px-3 py-1.5 border-r border-gray-100">
        <span className="font-bold text-slate-900">{item.documentReferenceNumber || "—"}</span>
        {item.tenantCode && <span className="ml-1.5 font-mono text-[10px] text-slate-400">↳ {item.tenantCode}</span>}
      </td>
      <td className="px-3 py-1.5 border-r border-gray-100 text-right font-bold text-slate-900 tabular-nums">{formatMoney(item.amount)}</td>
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
      <td className="px-3 py-1.5 border-r border-gray-100 whitespace-nowrap">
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
          ) : <span className="text-[10px] italic text-slate-400">—</span>}
      </td>
      <td className="px-3 py-1.5 border-r border-gray-100"><StatusBadge status={STATUS_LABEL[item.matchingStatus] || item.matchingStatus} map={STATUS_MAP} /></td>
    </>
  ), [navigate]);

  // Closes over handleUnignore/handleDelete (both stable via their own useCallback above),
  // unignoringId/deletingId, coopConfigs and navigate. Mirrors PmsMpesaNotifications.jsx's
  // renderMpesaActions exactly — Assign only while unmatched, Record once a tenant is
  // attached, Ignore while still open, Delete while not yet captured.
  const renderCoopActions = useCallback((item) => {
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
                const cfg = coopConfigs.find((c) => String(c.institutionCode || "") === String(item.institutionCode || "")) || coopConfigs[0];
                const cbParam = cfg?.defaultCashbookAccountId ? `&cashbookAccountId=${cfg.defaultCashbookAccountId}` : "";
                navigate(`/receipts/new?tenant=${item.tenant?._id}&amount=${item.amount}&reference=${item.transactionReferenceCode}&collectionId=${item._id}&paymentMethod=bank_transfer&payerName=${encodeURIComponent(item.payerName || "")}${cbParam}`);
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
  }, [handleUnignore, unignoringId, handleDelete, deletingId, coopConfigs, navigate]);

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
            onChange={(v) => setStatusFilter(v ?? "")}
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
            onChange={e => setSearch(e.target.value)}
            onKeyDown={e => e.key === "Enter" && fetchData(1)}
            placeholder="Ref or tenant code"
          />
          <span className="shrink-0 text-[10px] font-semibold text-slate-500">From</span>
          <ListToolbar.Input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)} />
          <span className="shrink-0 text-[10px] font-semibold text-slate-500">To</span>
          <ListToolbar.Input type="date" value={dateTo} onChange={e => setDateTo(e.target.value)} />
          <ListToolbar.Button icon={FaSearch} variant="accent" onClick={() => fetchData(1)}>Search</ListToolbar.Button>
          <ListToolbar.Divider />
          <CountdownButton onPoll={pollRefresh} onRefresh={manualRefresh} loading={loading} />
        </ListToolbar>

        {/* Table */}
        <MilikTable
          columns={tableColumns}
          rows={items}
          rowKey="_id"
          loading={loading}
          empty="No Co-op Bank B2B collections yet. Payments will appear here automatically."
          minWidth={1100}
          actionsWidth="250px"
          renderRow={renderCoopRow}
          renderActions={renderCoopActions}
        />

        {/* Pagination */}
        <PaginationBar
          page={page}
          pages={pages}
          total={total}
          pageSize={pageSize}
          onPageChange={(p) => fetchData(p)}
          onPageSizeChange={(n) => setPageSize(n)}
          loading={loading}
          label="collections"
        />
      </div>

      {detailsTarget && (
        <BankPayloadModal
          title={`Co-op Bank payment · ${formatMoney(detailsTarget.amount)}`}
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
                <p className="text-[11px] text-red-200">{formatMoney(ignoreTarget.amount)} · <span className="font-mono">{ignoreTarget.transactionReferenceCode || "—"}</span></p>
              </div>
              <button onClick={() => setIgnoreTarget(null)} className="text-white/70 hover:text-white"><FaTimes size={14} /></button>
            </div>
            <div className="space-y-3 p-4">
              <p className="text-sm text-slate-700">Mark this Co-op payment as ignored? It will be excluded from auto-matching.</p>
              <p className="text-[11px] text-slate-500">Use this for wrong paybill payments, test transactions, or non-rent receipts.</p>
            </div>
            <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-4 py-3">
              <button onClick={() => setIgnoreTarget(null)} className="inline-flex h-8 items-center px-3 text-xs font-bold text-slate-600 hover:text-slate-900">Cancel</button>
              <button
                onClick={async () => {
                  try {
                    const res = await adminRequests.post(`/coop-collections/${ignoreTarget._id}/ignore`, { business: businessId });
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
