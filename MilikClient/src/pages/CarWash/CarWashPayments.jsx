import React, { useCallback, useMemo, useRef, useState } from "react";
import { useSelector } from "react-redux";
import { selectCurrentCompany } from "../../redux/selectors";
import { FaChevronDown, FaChevronRight, FaRedoAlt, FaSearch, FaSms, FaTv } from "react-icons/fa";
import { toast } from "react-toastify";
import { carWashApi, formatMoney, getActiveBranchId, normalizeListPayload } from "../../services/carWashApi";
import CarWashShell from "./CarWashShell";
import CwSmsModal from "./CwSmsModal";
import AppSelect from "../../components/common/AppSelect";
import ListToolbar from "../../components/common/ListToolbar";
import MilikTable from "../../components/common/MilikTable";
import RowSelect from "../../components/common/RowSelect";
import StatusBadge from "../../components/common/StatusBadge";
import PaginationBar from "../../components/PaginationBar";
import TableProgressBar from "../../components/common/TableProgressBar";
import useCarWashPermission from "../../hooks/useCarWashPermission";
import useCarWashCashbooks from "../../hooks/useCarWashCashbooks";
import { useTabState } from "../../hooks/useTabState";
import { usePagedList } from "../../hooks/usePagedList";
import { useIsDesktop } from "../../hooks/useIsDesktop";
import { useStaleRows, STALE_BODY_CLASS } from "../../hooks/useStaleRows";
import { fmtDateTime, todayISO, datePresetRanges, matchDatePreset, DATE_PRESET_OPTIONS } from "../../utils/dates";
import MilikLoader from "../../components/common/MilikLoader";

const NS = "/carwash/payments";
const DEFAULT_PAGE_SIZE = 50;
const RECONCILIATION_OPTIONS = [
  { value: "pending", label: "Pending" },
  { value: "reconciled", label: "Reconciled" },
  { value: "flagged", label: "Flagged" },
];
const METHOD_OPTIONS = ["cash", "mpesa", "bank", "card", "other"].map((m) => ({ value: m, label: m === "mpesa" ? "M-Pesa" : m.charAt(0).toUpperCase() + m.slice(1) }));
const methodLabel = (m) => METHOD_OPTIONS.find((o) => o.value === m)?.label || m || "-";
const reconciliationBadgeClass = {
  pending:    "border-orange-200 bg-orange-50 text-orange-700",
  reconciled: "border-emerald-200 bg-emerald-50 text-emerald-700",
  flagged:    "border-red-200 bg-red-50 text-red-700",
};

const defaultFilters = () => {
  const t = todayISO();
  return { dateFrom: t, dateTo: t, method: "", cashbookAccount: "", reference: "", reconciliationStatus: "" };
};

const resolvePhone = (row) => row.receivedFromPhone || row.job?.phone || "";
const cashbookLabel = (cb) => (cb ? `${cb.code} - ${cb.name}` : "-");
const personName = (p) => p?.name || p?.username || p?.email || "-";

const buildTemplates = (row) => {
  const name   = row.job?.customerName || "Customer";
  const amount = Number(row.amount || 0).toLocaleString();
  const num    = row.job?.jobNumber || "";
  const plate  = row.job?.plateNumber || "";
  return [
    { label: "Payment Confirmed", color: "green", body: `Hi ${name}! Payment of KES ${amount} received for ${plate || num} wash. Thank you!` },
    { label: "Receipt",           color: "blue",  body: `Hi ${name}, your payment of KES ${amount} for car wash job ${num} has been received. Balance cleared. Thank you!` },
    { label: "Partial Payment",   color: "amber", body: `Hi ${name}, we received KES ${amount} toward job ${num}. Please pay the remaining balance. Thank you!` },
  ];
};

// Expanded detail — same content on the table and the mobile card.
const PaymentDetails = ({ row, onSms }) => {
  const phone = resolvePhone(row);
  const item = (label, value) => (
    <div><span className="font-extrabold uppercase text-slate-400">{label}</span><div className="mt-0.5 font-semibold">{value || "-"}</div></div>
  );
  return (
    <div className="grid gap-3 text-[11px] text-slate-600 sm:grid-cols-3 lg:grid-cols-5">
      {item("Time", fmtDateTime(row.paymentDate))}
      <div>
        <span className="font-extrabold uppercase text-slate-400">Customer</span>
        <div className="mt-0.5 flex items-center gap-2">
          <span className="font-semibold">{row.job?.customerName || "-"}</span>
          {phone && (
            <button type="button" onClick={() => onSms(row)} className="inline-flex items-center gap-1 border border-[#B7C9C0] bg-white px-1.5 text-[10px] font-bold text-[#0B3B2E] hover:bg-[#F1F6F3]">
              <FaSms /> SMS
            </button>
          )}
        </div>
      </div>
      {item("Service", row.job?.serviceName)}
      {item("Job Status", row.job?.status)}
      {item("Received By", personName(row.receivedBy))}
      {item("Cashbook", cashbookLabel(row.cashbookAccount))}
      {row.receivedFromPhone && item("M-Pesa Phone", row.receivedFromPhone)}
      {item("Reviewed By", personName(row.reconciledBy))}
      {item("Reviewed At", row.reconciledAt ? fmtDateTime(row.reconciledAt) : "-")}
      {row.reconciliationNote && <div className="sm:col-span-3 lg:col-span-5">{item("Reconciliation Note", row.reconciliationNote)}</div>}
    </div>
  );
};

const CarWashPayments = () => {
  const currentCompany = useSelector(selectCurrentCompany);
  const isConsolidated = !getActiveBranchId();
  const canReconcile   = useCarWashPermission("carwash-payments", "record"); // server: PATCH /:id/reconciliation needs carwash-payments.record
  const isDesktop      = useIsDesktop();

  const [filters,        setFilters]        = useTabState(`${NS}:filters`, defaultFilters);
  const [appliedFilters, setAppliedFilters] = useTabState(`${NS}:appliedFilters`, defaultFilters);
  const [page,           setPage]           = useTabState(`${NS}:page`, 1);
  const [pageSize,       setPageSize]       = useTabState(`${NS}:pageSize`, DEFAULT_PAGE_SIZE);
  const [expandedMobile, setExpandedMobile] = useState(null);
  const [smsTarget,      setSmsTarget]      = useState(null);
  const [smsSending,     setSmsSending]     = useState(false);
  const reconcilingRef = useRef(new Set());

  // ── List (shared loader: latest request wins, per-tab cache, hover prefetch) ──
  const listBusiness = localStorage.getItem("milik_active_company_id") || currentCompany?._id || "";
  const listParams = useMemo(() => (listBusiness ? {
    business: listBusiness,
    dateFrom: appliedFilters.dateFrom || undefined,
    dateTo: appliedFilters.dateTo || undefined,
    method: appliedFilters.method || undefined,
    cashbookAccount: appliedFilters.cashbookAccount || undefined,
    reconciliationStatus: appliedFilters.reconciliationStatus || undefined,
    reference: appliedFilters.reference || undefined,
    page,
    limit: pageSize,
  } : null), [listBusiness, appliedFilters, page, pageSize]);
  const fetchPage = useCallback(async ({ business: _business, ...params }, opts) => {
    const payload = await carWashApi.listPayments(params, opts);
    return {
      data: normalizeListPayload(payload, "payments"),
      total: payload?.pagination?.total,
      pages: payload?.pagination?.pages,
      meta: payload?.summary ?? null,
    };
  }, []);
  const onListError = useCallback(() => toast.error("Failed to load payments"), []);
  const { rows, total, pages, meta: summary, loading, reload, prefetchPage } = usePagedList(NS, listParams, fetchPage, { onError: onListError });
  const { displayRows, stale, showSpinner, spinnerVisible } = useStaleRows(rows, loading && !rows.length, loading && rows.length > 0);

  // ── Cashbooks (reference data) ──
  const { cashbookOptions } = useCarWashCashbooks();

  // ── Filters ──
  const setF = useCallback((key, val) => setFilters((prev) => ({ ...prev, [key]: val })), [setFilters]);
  const dateRanges = useMemo(() => datePresetRanges(), []);
  const quickPickActive = matchDatePreset(filters.dateFrom, filters.dateTo, dateRanges);
  const applyFilters = (e) => { e.preventDefault(); setPage(1); setAppliedFilters({ ...filters }); };
  const resetFilters = () => { const d = defaultFilters(); setFilters(d); setPage(1); setAppliedFilters(d); };

  // ── Row actions ──
  const updateReconciliation = useCallback(async (row, status) => {
    const paymentId = row._id;
    if (reconcilingRef.current.has(paymentId)) return;
    const note = status === "flagged"
      ? window.prompt("Reason for flagging this payment?", row.reconciliationNote || "")
      : row.reconciliationNote || "";
    if (note === null) return; // cancelled the prompt
    reconcilingRef.current.add(paymentId);
    try {
      await carWashApi.updatePaymentReconciliation(paymentId, { reconciliationStatus: status, reconciliationNote: note });
      await reload();
      toast.success("Reconciliation updated");
    } catch (err) {
      toast.error(err?.response?.data?.message || "Unable to update reconciliation");
    } finally {
      reconcilingRef.current.delete(paymentId);
    }
  }, [reload]);

  const sendSms = async (phone, body) => {
    if (!smsTarget) return;
    if (!phone) { toast.error("No phone number available for this payment"); return; }
    setSmsSending(true);
    try {
      await carWashApi.sendPaymentSms(smsTarget._id, { phone, body });
      toast.success("SMS sent successfully");
      setSmsTarget(null);
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to send SMS");
    } finally {
      setSmsSending(false);
    }
  };

  const openQueueDisplay = () => {
    const activeId = localStorage.getItem("milik_active_company_id");
    if (activeId) window.open(`/display/carwash/${activeId}`, "_blank", "noopener,noreferrer");
  };

  const reconciliationCell = useCallback((row, large = false) => {
    const status = row.reconciliationStatus || "pending";
    return canReconcile
      ? <RowSelect value={status} onChange={(v) => updateReconciliation(row, v)} options={RECONCILIATION_OPTIONS} large={large} className="w-24" />
      : <StatusBadge status={status} map={reconciliationBadgeClass} />;
  }, [canReconcile, updateReconciliation]);

  // ── Table ──
  const cell = "px-3 py-1.5 border-r border-gray-100";
  const columns = useMemo(() => [
    // data columns ~76%, Vehicle · Customer absorbs the rest (column rule)
    { label: "Date", width: "12%" },
    { label: "Job", width: "11%" },
    { label: "Vehicle · Customer" },
    ...(isConsolidated ? [{ label: "Branch", width: "8%" }] : []),
    { label: "Method · Reference", width: isConsolidated ? "13%" : "15%" },
    { label: "Cashbook", width: isConsolidated ? "12%" : "14%" },
    { label: "Reconciliation", width: "11%" },
    { label: "Amount", align: "right", width: "9%" },
  ], [isConsolidated]);

  const renderRow = useCallback((row) => (
    <>
      <td className={`${cell} truncate text-slate-600`}>{fmtDateTime(row.paymentDate)}</td>
      <td className={`${cell} truncate font-bold text-slate-900`}>{row.job?.jobNumber || "-"}</td>
      <td className={`${cell} truncate`} title={[row.job?.plateNumber, row.job?.customerName].filter(Boolean).join(" · ")}>
        <span className="font-bold text-slate-900">{row.job?.plateNumber || "-"}</span>
        {row.job?.customerName && <span className="text-slate-500"> · {row.job.customerName}</span>}
      </td>
      {isConsolidated && <td className={`${cell} truncate text-slate-700`}>{row.branch?.name || "-"}</td>}
      <td className={`${cell} truncate`} title={row.reference || ""}>
        <span className="font-semibold text-slate-800">{methodLabel(row.method)}</span>
        {row.reference && <span className="text-slate-500"> · {row.reference}</span>}
      </td>
      <td className={`${cell} truncate text-slate-700`} title={cashbookLabel(row.cashbookAccount)}>{cashbookLabel(row.cashbookAccount)}</td>
      <td className="px-3 py-0 border-r border-gray-100">{reconciliationCell(row)}</td>
      <td className={`${cell} text-right font-bold tabular-nums text-slate-900`}>{formatMoney(row.amount)}</td>
    </>
  ), [isConsolidated, reconciliationCell]);

  const renderActions = useCallback((row) => (
    <div className="flex items-center justify-end">
      <button type="button" disabled={!resolvePhone(row)} onClick={() => setSmsTarget(row)} title="Send SMS"
        className="p-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-40">
        <FaSms size={12} />
      </button>
    </div>
  ), []);

  const renderExpanded = useCallback((row) => <PaymentDetails row={row} onSms={setSmsTarget} />, []);

  return (
    <CarWashShell showToolbar={false}>
      <form onSubmit={applyFilters}>
        <ListToolbar className="mb-1">
          {summary && (
            <>
              <ListToolbar.Stat label="Payments" value={summary.count} />
              <ListToolbar.Stat label="Amount" value={`KES ${formatMoney(summary.amount)}`} title="Total of every payment matching the filters" />
              <ListToolbar.Stat label="Pending" value={summary.pending} tone={summary.pending > 0 ? "warn" : "neutral"} title="Not yet reconciled" />
              {summary.flagged > 0 && <ListToolbar.Stat label="Flagged" value={summary.flagged} tone="warn" />}
              <ListToolbar.Divider />
            </>
          )}
          <ListToolbar.Input width="w-[150px]" placeholder="Reference / receipt code" value={filters.reference} onChange={(e) => setF("reference", e.target.value)} />
          <AppSelect value={filters.method} onChange={(v) => setF("method", v ?? "")} options={METHOD_OPTIONS} placeholder="All Methods" clearable compact />
          <AppSelect value={filters.cashbookAccount} onChange={(v) => setF("cashbookAccount", v ?? "")} options={cashbookOptions} placeholder="All Cashbooks" searchable clearable compact />
          <AppSelect value={filters.reconciliationStatus} onChange={(v) => setF("reconciliationStatus", v ?? "")} options={RECONCILIATION_OPTIONS} placeholder="All Reconciliation" clearable compact />
          <AppSelect
            value={quickPickActive}
            onChange={(v) => { const r = dateRanges[v]; if (r) setFilters((p) => ({ ...p, dateFrom: r.from, dateTo: r.to })); }}
            options={DATE_PRESET_OPTIONS}
            placeholder="Quick pick…"
            clearable
            compact
          />
          <ListToolbar.Input type="date" title="From" width="w-[110px]" value={filters.dateFrom} onChange={(e) => setF("dateFrom", e.target.value)} />
          <span className="shrink-0 text-[10px] text-slate-400">—</span>
          <ListToolbar.Input type="date" title="To" width="w-[110px]" value={filters.dateTo} min={filters.dateFrom} onChange={(e) => setF("dateTo", e.target.value)} />
          <ListToolbar.Button type="submit" icon={FaSearch} variant="accent">Search</ListToolbar.Button>
          <ListToolbar.Button type="button" onClick={resetFilters} icon={FaRedoAlt} variant="dark">Reset</ListToolbar.Button>
          <ListToolbar.Divider />
          <ListToolbar.Button type="button" onClick={reload} icon={FaRedoAlt} variant="outline" iconClassName={loading ? "animate-spin" : ""}>Refresh</ListToolbar.Button>
          <ListToolbar.Button type="button" onClick={openQueueDisplay} icon={FaTv} variant="outline" title="Open customer queue display screen">Queue Display</ListToolbar.Button>
        </ListToolbar>
      </form>

      <div className="flex flex-col flex-1 min-h-0 border border-slate-200 bg-white shadow-sm">
        {isDesktop ? (
          <div className="flex flex-col flex-1 min-h-0 overflow-hidden">
            <MilikTable
              columns={columns}
              rows={rows}
              rowKey="_id"
              loading={loading}
              minWidth="1000px"
              tableFixed
              actionsWidth="60px"
              empty="No payments found for the selected filters."
              renderRow={renderRow}
              renderActions={renderActions}
              renderExpanded={renderExpanded}
            />
          </div>
        ) : (
          <div className="flex-1 min-h-0 overflow-y-auto">
            {stale && <TableProgressBar />}
            <div className={`divide-y divide-slate-200 ${stale ? STALE_BODY_CLASS : ""}`}>
              {showSpinner ? (
                <div className={`py-10 text-center text-xs font-semibold text-slate-400 ${spinnerVisible ? "" : "invisible"}`}><MilikLoader size="md" /></div>
              ) : displayRows.length ? displayRows.map((row) => {
                const expanded = expandedMobile === row._id;
                return (
                  <div key={row._id} className="p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-extrabold text-slate-900">{row.job?.jobNumber || "-"}</span>
                          <span className="font-bold text-slate-700">{methodLabel(row.method)}</span>
                        </div>
                        <div className="mt-0.5 font-bold text-slate-800">{row.job?.plateNumber || "-"}{row.job?.customerName && <span className="font-normal text-slate-500"> · {row.job.customerName}</span>}</div>
                        <div className="text-[10px] text-slate-400">{fmtDateTime(row.paymentDate)}</div>
                      </div>
                      <div className="flex-shrink-0 text-right">
                        <div className="font-extrabold text-slate-900">{formatMoney(row.amount)}</div>
                        <div className="mt-1">{reconciliationCell(row, true)}</div>
                      </div>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      {resolvePhone(row) && (
                        <button type="button" onClick={() => setSmsTarget(row)} className="inline-flex items-center gap-1 border border-[#B7C9C0] bg-white px-2.5 py-1 text-xs font-bold text-[#0B3B2E]">
                          <FaSms /> SMS
                        </button>
                      )}
                      <button type="button" onClick={() => setExpandedMobile(expanded ? null : row._id)} className="inline-flex items-center gap-1 border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-500">
                        {expanded ? <FaChevronDown className="text-[9px]" /> : <FaChevronRight className="text-[9px]" />} Details
                      </button>
                    </div>
                    {expanded && <div className="mt-2 border border-slate-200 bg-[#F8FBF9] p-2"><PaymentDetails row={row} onSms={setSmsTarget} /></div>}
                  </div>
                );
              }) : (
                <div className="py-10 text-center text-xs font-semibold text-slate-500">No payments found for the selected filters.</div>
              )}
            </div>
          </div>
        )}

        <PaginationBar
          page={page}
          pages={pages}
          total={total}
          label="payments"
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
          loading={loading}
          onPrefetch={prefetchPage}
        />
      </div>

      {smsTarget && (
        <CwSmsModal
          target={{ _id: smsTarget._id, name: smsTarget.job?.customerName, phone: resolvePhone(smsTarget) }}
          defaultBody={buildTemplates(smsTarget)[0].body}
          templates={buildTemplates(smsTarget)}
          context={`Payment · ${smsTarget.job?.jobNumber || ""}${smsTarget.receivedFromPhone ? ` · M-Pesa: ${smsTarget.receivedFromPhone}` : ""}`}
          onSend={sendSms}
          onClose={() => setSmsTarget(null)}
          sending={smsSending}
        />
      )}
    </CarWashShell>
  );
};

export default CarWashPayments;
