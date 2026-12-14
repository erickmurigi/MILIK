import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSelector } from "react-redux";
import {
  FaSearch, FaRedoAlt, FaTimes, FaBan, FaTrash, FaUser, FaPaperPlane, FaPlus,
} from "react-icons/fa";
import { useConfirm } from "../../context/ConfirmContext";
import { fmtDate } from "../../utils/dates";
import { formatMoney } from "../../utils/money";
import StatusBadge from "../../components/common/StatusBadge";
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

// Unlike CoopCollections/KcbCollections (one row per bank-pushed notification for a payment the
// tenant made unprompted), Equity's Jenga API has no pay-anytime-to-a-fixed-till product — every
// row here starts as a Payment Link WE generate and send (SMS/email) to a chosen tenant, and
// Equity's IPN updates its status once paid. See equityPaymentLinks.js on the backend.

const DEFAULT_PAGE_SIZE = 50;
const AUTO_RELOAD       = 30;
const EMPTY_EQUITY_CONFIGS = [];

const STATUS_MAP = {
  pending:   "border-slate-200 bg-slate-50 text-slate-600",
  sent:      "border-amber-200 bg-amber-50 text-amber-700",
  paid:      "border-emerald-200 bg-emerald-50 text-emerald-700",
  failed:    "border-red-200 bg-red-50 text-red-700",
  expired:   "border-red-200 bg-red-50 text-red-500",
  cancelled: "border-slate-200 bg-slate-50 text-slate-500",
};
const STATUS_LABEL = { pending: "Pending", sent: "Link Sent", paid: "Paid", failed: "Failed", expired: "Expired", cancelled: "Cancelled" };

const STATUS_CHIP_META = {
  paid:      { accent: "border-l-emerald-400", border: "border-emerald-200", bg: "bg-emerald-50", text: "text-emerald-700" },
  sent:      { accent: "border-l-amber-400",   border: "border-amber-200",   bg: "bg-amber-50",   text: "text-amber-700"   },
  failed:    { accent: "border-l-red-400",     border: "border-red-200",     bg: "bg-red-50",     text: "text-red-600"     },
  cancelled: { accent: "border-l-slate-400",   border: "border-slate-200",   bg: "bg-slate-50",   text: "text-slate-500"   },
};

// ─── Send Payment Link Modal ─────────────────────────────────────────────────
function SendLinkModal({ businessId, equityConfigs, onClose, onCreated }) {
  const { tenant: termTenant } = useTerms("tenant");
  const [search, setSearch]   = useState("");
  const [tenants, setTenants] = useState([]);
  const [searching, setSearching] = useState(false);
  const [selected, setSelected]   = useState(null);
  const [amount, setAmount]       = useState("");
  const [description, setDescription] = useState("");
  const [notifySms, setNotifySms]     = useState(true);
  const [notifyEmail, setNotifyEmail] = useState(false);
  const [saving, setSaving] = useState(false);
  const inputRef = useRef(null);

  useEffect(() => { inputRef.current?.focus(); }, []);

  const doSearch = async () => {
    const term = search.trim();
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

  const handleSubmit = async () => {
    if (!selected) { toast.error(`Select a ${termTenant.toLowerCase()}`); return; }
    const amt = Number(amount);
    if (!amt || amt <= 0) { toast.error("Enter a valid amount"); return; }
    const notifications = [notifySms && "SMS", notifyEmail && "EMAIL"].filter(Boolean);
    if (!notifications.length) { toast.error("Choose at least one delivery method"); return; }
    setSaving(true);
    try {
      const res = await adminRequests.post("/equity-payment-links", {
        business: businessId,
        tenantId: selected._id,
        configId: equityConfigs[0]?._id,
        amount: amt,
        description: description.trim(),
        notifications,
      });
      toast.success(`Payment link sent to ${selected.name}`);
      onCreated(res?.data?.data || res?.data);
      onClose();
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to send payment link");
    } finally { setSaving(false); }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="w-full max-w-lg border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between bg-[#0B3B2E] px-4 py-3">
          <p className="text-xs font-black uppercase tracking-wide text-white">Send Equity Payment Link</p>
          <button onClick={onClose} className="text-white/70 hover:text-white"><FaTimes size={14} /></button>
        </div>

        <div className="px-4 pb-2 pt-3">
          <label className="text-xs font-bold text-slate-700">{termTenant}</label>
          <div className="mt-1 flex gap-2">
            <input ref={inputRef}
              className="h-9 flex-1 border border-slate-300 px-3 text-xs font-semibold placeholder:font-normal focus:border-[#0B3B2E] focus:outline-none"
              placeholder="Name, tenant code, or phone"
              value={search} onChange={e => setSearch(e.target.value)}
              onKeyDown={e => e.key === "Enter" && doSearch()} />
            <button type="button" onClick={doSearch} disabled={searching}
              className="inline-flex h-9 items-center gap-1.5 bg-[#F85A00] px-4 text-xs font-bold text-white hover:bg-[#D94E00] disabled:opacity-50">
              <FaSearch size={10} /> Search
            </button>
          </div>
        </div>

        <div className="max-h-48 overflow-y-auto border-t border-slate-100">
          {searching && <p className="px-4 py-6 text-center text-xs text-slate-400">Searching…</p>}
          {!searching && tenants.length === 0 && <p className="px-4 py-6 text-center text-xs text-slate-400">Search to find a {termTenant.toLowerCase()}.</p>}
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

        <div className="space-y-3 border-t border-slate-200 p-4">
          <div>
            <label className="text-xs font-bold text-slate-700">Amount (KES)</label>
            <input type="number" min="1" className="mt-1 h-9 w-full border border-slate-300 px-3 text-xs font-semibold focus:border-[#0B3B2E] focus:outline-none"
              value={amount} onChange={e => setAmount(e.target.value)} placeholder="e.g. 15000" />
          </div>
          <div>
            <label className="text-xs font-bold text-slate-700">Description (optional)</label>
            <input className="mt-1 h-9 w-full border border-slate-300 px-3 text-xs font-semibold placeholder:font-normal focus:border-[#0B3B2E] focus:outline-none"
              value={description} onChange={e => setDescription(e.target.value)} placeholder="e.g. Rent for November" />
          </div>
          <div className="flex items-center gap-4">
            <label className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
              <input type="checkbox" checked={notifySms} onChange={e => setNotifySms(e.target.checked)} /> Send via SMS
            </label>
            <label className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
              <input type="checkbox" checked={notifyEmail} onChange={e => setNotifyEmail(e.target.checked)} /> Send via Email
            </label>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-4 py-3">
          <button onClick={onClose} className="inline-flex h-8 items-center px-3 text-xs font-bold text-slate-600 hover:text-slate-900">Cancel</button>
          <button onClick={handleSubmit} disabled={saving}
            className="inline-flex h-8 items-center gap-1.5 bg-[#0B3B2E] px-4 text-xs font-bold text-white hover:bg-[#0A3127] disabled:opacity-50">
            <FaPaperPlane size={10} /> {saving ? "Sending…" : "Send Payment Link"}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Main Page ────────────────────────────────────────────────────────────────
export default function EquityPaymentLinks() {
  const confirm = useConfirm();
  const currentCompany = useSelector(selectCurrentCompany);
  const businessId     = currentCompany?._id || "";
  const equityConfigs   = currentCompany?.paymentIntegration?.equityB2BConfigs || EMPTY_EQUITY_CONFIGS;
  const { tenant: termTenant } = useTerms("tenant");

  const [items,    setItems]    = useState([]);
  const [total,    setTotal]    = useState(0);
  const [summary,  setSummary]  = useState({ pending: 0, sent: 0, paid: 0, failed: 0, expired: 0, cancelled: 0, totalAmount: 0 });
  const [page,     setPage]     = useTabState("/receipts/equity-payment-links:page", 1);
  const [pages,    setPages]    = useState(1);
  const [pageSize, setPageSize] = useTabState("/receipts/equity-payment-links:pageSize", DEFAULT_PAGE_SIZE);
  const [loading,  setLoading]  = useState(false);
  const [statusFilter, setStatusFilter] = useTabState("/receipts/equity-payment-links:statusFilter", "");
  const [search,   setSearch]   = useTabState("/receipts/equity-payment-links:search", "");
  const debouncedSearch = useDebounce(search, 400);
  const [countdown, setCountdown] = useState(AUTO_RELOAD);
  const [sendModalOpen, setSendModalOpen] = useState(false);
  const [cancellingId, setCancellingId] = useState(null);
  const [deletingId,   setDeletingId]   = useState(null);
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
      const res = await adminRequests.get("/equity-payment-links", { params });
      if (requestId !== fetchDataReqRef.current) return; // superseded by a newer request
      setItems(Array.isArray(res.data?.data) ? res.data.data : []);
      setTotal(res.data?.total || 0);
      setPages(res.data?.pages || 1);
      setSummary(res.data?.summary || { pending: 0, sent: 0, paid: 0, failed: 0, expired: 0, cancelled: 0, totalAmount: 0 });
      setPage(pg);
    } catch {
      toast.error("Failed to load Equity payment links");
    } finally {
      if (requestId === fetchDataReqRef.current) setLoading(false);
    }
  }, [businessId, statusFilter, debouncedSearch, pageSize]);

  // First load uses the remembered page (a tab revisit used to snap back to page 1); a later
  // filter change (new fetchData identity) starts again from page 1.
  const initialFetchRef = useRef(fetchData);
  useEffect(() => {
    fetchData(fetchData === initialFetchRef.current ? page : 1);
  }, [fetchData]); // eslint-disable-line react-hooks/exhaustive-deps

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

  const handleCancel = useCallback(async (item) => {
    if (!await confirm({ message: `Cancel this payment link (${formatMoney(item.amount)})?`, confirmText: "Cancel Link", isDangerous: true })) return;
    setCancellingId(item._id);
    try {
      const res = await adminRequests.post(`/equity-payment-links/${item._id}/cancel`, { business: businessId });
      const updated = res?.data?.data || res?.data;
      setItems(prev => prev.map(c => c._id === updated._id ? updated : c));
      toast.success("Payment link cancelled");
    } catch (err) {
      toast.error(err?.response?.data?.message || "Cancel failed");
    } finally { setCancellingId(null); }
  }, [confirm, businessId]);

  const handleDelete = useCallback(async (item) => {
    if (!await confirm({ message: `Delete this payment link (${formatMoney(item.amount)})? This cannot be undone.`, confirmText: "Delete", isDangerous: true })) return;
    setDeletingId(item._id);
    try {
      await adminRequests.delete(`/equity-payment-links/${item._id}`, { params: { business: businessId } });
      toast.success("Payment link deleted");
      setItems(prev => prev.filter(c => c._id !== item._id));
    } catch (err) {
      toast.error(err?.response?.data?.message || "Delete failed");
    } finally { setDeletingId(null); }
  }, [confirm, businessId]);

  const quickFilter = (status) => {
    const next = statusFilter === status ? "" : status;
    setStatusFilter(next);
    fetchData(1);
  };

  const SUMMARY_CHIPS = useMemo(() => [
    { key: "paid",      value: summary.paid,      sub: formatMoney(summary.totalAmount) },
    { key: "sent",      value: summary.sent,      sub: "awaiting payment" },
    { key: "failed",    value: summary.failed,    sub: "needs attention" },
    { key: "cancelled", value: summary.cancelled, sub: "excluded" },
  ], [summary]);

  const tableColumns = useMemo(() => [
    { label: "Date", width: "10%" },
    { label: "Reference", width: "16%" },
    { label: termTenant, width: "20%" },
    { label: "Amount", align: "right", width: "12%" },
    { label: "Sent Via", width: "12%" },
    { label: "Status", width: "12%" },
  ], [termTenant]);

  const renderLinkRow = useCallback((item) => (
    <>
      <td className="px-3 py-1.5 border-r border-gray-100 whitespace-nowrap text-[10px] text-slate-500">{fmtDate(item.createdAt)}</td>
      <td className="px-3 py-1.5 border-r border-gray-100 font-mono text-[11px] text-slate-700">{item.externalRef || "—"}</td>
      <td className="px-3 py-1.5 border-r border-gray-100">
        {item.tenant ? (
          <>
            <span className="font-bold text-[#0B3B2E]">{item.tenant.name}</span>
            <span className="ml-1.5 font-mono text-[10px] text-slate-500">{item.tenant.tenantCode}</span>
          </>
        ) : <span className="font-semibold text-slate-700">{item.payerName || "—"}</span>}
      </td>
      <td className="px-3 py-1.5 border-r border-gray-100 text-right font-bold text-slate-900 tabular-nums">{formatMoney(item.amount)}</td>
      <td className="px-3 py-1.5 border-r border-gray-100 text-slate-700">{(item.notifications || []).join(", ") || "—"}</td>
      <td className="px-3 py-1.5 border-r border-gray-100"><StatusBadge status={STATUS_LABEL[item.status] || item.status} map={STATUS_MAP} /></td>
    </>
  ), []);

  const renderLinkActions = useCallback((item) => (
    <div className="flex flex-nowrap items-center gap-1">
      {(item.status === "pending" || item.status === "sent") && (
        <button onClick={() => handleCancel(item)} disabled={cancellingId === item._id} className="inline-flex h-6 items-center gap-1 border border-red-300 bg-white px-2 text-[10px] font-bold text-red-600 hover:bg-red-50 disabled:opacity-50"><FaBan size={9} /> Cancel</button>
      )}
      {item.status !== "paid" && (
        <button onClick={() => handleDelete(item)} disabled={deletingId === item._id} className="inline-flex h-6 items-center gap-1 border border-red-300 bg-white px-2 text-[10px] font-bold text-red-600 hover:bg-red-50 disabled:opacity-50"><FaTrash size={9} /></button>
      )}
    </div>
  ), [handleCancel, cancellingId, handleDelete, deletingId]);

  return (
    <DashboardLayout lockContentScroll>
      <div className="flex h-full flex-col overflow-hidden bg-slate-50">

        <ListToolbar>
          {SUMMARY_CHIPS.map(({ key, value, sub }) => {
            const meta   = STATUS_CHIP_META[key];
            const active = statusFilter === key;
            return (
              <button key={key} type="button" onClick={() => quickFilter(key)}
                title={`Filter by ${STATUS_LABEL[key]}${sub ? ` (${sub})` : ""}`}
                className={`inline-flex h-[22px] shrink-0 items-center gap-1 border-l-2 border border-r px-1 text-left transition-all whitespace-nowrap
                  ${meta.accent} ${meta.border}
                  ${active ? `${meta.bg} ring-1 ring-inset ring-[#0B3B2E]/25` : `bg-white hover:${meta.bg}`}`}>
                <span className={`text-[10px] font-black tabular-nums ${meta.text}`}>{value}</span>
                <span className="text-[9px] font-bold uppercase tracking-wide text-slate-500">{STATUS_LABEL[key]}</span>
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
              { value: "pending", label: "Pending" },
              { value: "sent", label: "Link Sent" },
              { value: "paid", label: "Paid" },
              { value: "failed", label: "Failed" },
              { value: "expired", label: "Expired" },
              { value: "cancelled", label: "Cancelled" },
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
            placeholder="Ref, tenant, or payer"
          />
          <ListToolbar.Button icon={FaSearch} variant="accent" onClick={() => fetchData(1)}>Search</ListToolbar.Button>
          <ListToolbar.Divider />
          <ListToolbar.Button icon={FaRedoAlt} variant="outline" onClick={() => fetchData(page)} disabled={loading}>
            {loading ? "…" : `${countdown}s`}
          </ListToolbar.Button>
          <div className="flex-1" />
          <ListToolbar.Button icon={FaPlus} variant="primary" onClick={() => setSendModalOpen(true)} disabled={!equityConfigs.length}>
            Send Payment Link
          </ListToolbar.Button>
        </ListToolbar>

        <MilikTable
          columns={tableColumns}
          rows={items}
          rowKey="_id"
          loading={loading}
          empty='No Equity Bank payment links yet — click "Send Payment Link" to create one.'
          minWidth={1000}
          actionsWidth="130px"
          renderRow={renderLinkRow}
          renderActions={renderLinkActions}
        />

        <PaginationBar
          page={page}
          pages={pages}
          total={total}
          pageSize={pageSize}
          onPageChange={(p) => fetchData(p)}
          onPageSizeChange={(n) => { setPageSize(n); fetchData(1); }}
          loading={loading}
          label="payment links"
        />
      </div>

      {sendModalOpen && (
        <SendLinkModal
          businessId={businessId}
          equityConfigs={equityConfigs}
          onClose={() => setSendModalOpen(false)}
          onCreated={() => fetchData(1)}
        />
      )}
    </DashboardLayout>
  );
}
