import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSelector } from "react-redux";
import { selectCurrentCompany } from "../../redux/selectors";
import { FaChevronDown, FaChevronRight, FaPlus, FaRedoAlt, FaSearch, FaTv } from "react-icons/fa";
import { toast } from "react-toastify";
import { carWashApi, formatMoney, getActiveBranchId, normalizeListPayload } from "../../services/carWashApi";
import CarWashShell from "./CarWashShell";
import ListToolbar from "../../components/common/ListToolbar";
import MilikTable from "../../components/common/MilikTable";
import RowSelect from "../../components/common/RowSelect";
import PaginationBar from "../../components/PaginationBar";
import AppSelect from "../../components/common/AppSelect";
import Modal from "../../components/common/Modal";
import StatusBadge from "../../components/common/StatusBadge";
import TableProgressBar from "../../components/common/TableProgressBar";
import useCarWashPermission from "../../hooks/useCarWashPermission";
import useCarWashCashbooks, { cashbookLabel } from "../../hooks/useCarWashCashbooks";
import { clearDraft, readDraft, writeDraft } from "../../hooks/useFormDraft";
import { useTabState } from "../../hooks/useTabState";
import { usePagedList } from "../../hooks/usePagedList";
import { useIsDesktop } from "../../hooks/useIsDesktop";
import { useStaleRows, STALE_BODY_CLASS } from "../../hooks/useStaleRows";
import { inputClass, labelClass } from "../../utils/formStyles";
import { fmtDate, fmtDateTime, todayISO, datePresetRanges, matchDatePreset, DATE_PRESET_OPTIONS } from "../../utils/dates";
import MilikLoader from "../../components/common/MilikLoader";

const NS = "/carwash/deposits";
const DEFAULT_PAGE_SIZE = 50;
const DESTINATION_OPTIONS = [
  { value: "bank", label: "Bank" },
  { value: "mpesa", label: "M-Pesa" },
  { value: "safe", label: "Safe" },
  { value: "other", label: "Other" },
];
const STATUS_OPTIONS = [
  { value: "pending", label: "Pending" },
  { value: "confirmed", label: "Confirmed" },
  { value: "cancelled", label: "Cancelled" },
];
// Only the allowed forward transitions from each status
const NEXT_STATUSES = {
  pending:   ["pending", "confirmed", "cancelled"],
  confirmed: ["confirmed", "cancelled"],
  cancelled: ["cancelled"],
};
const statusBadgeClass = {
  pending: "border-orange-200 bg-orange-50 text-orange-700",
  confirmed: "border-emerald-200 bg-emerald-50 text-emerald-700",
  cancelled: "border-red-200 bg-red-50 text-red-700",
};
const destinationLabel = (d) => DESTINATION_OPTIONS.find((o) => o.value === d)?.label || d || "-";
const personName = (p) => p?.name || p?.username || p?.email || "-";

const defaultFilters = () => {
  const t = todayISO();
  return { dateFrom: t, dateTo: t, status: "", destination: "", cashbookAccount: "", reference: "" };
};
const emptyForm = () => ({ depositDate: todayISO(), amount: "", destination: "bank", cashbookAccount: "", reference: "", notes: "", branch: "" });

const DepositDetails = ({ row }) => {
  const item = (label, value) => (
    <div><span className="font-extrabold uppercase text-slate-400">{label}</span><div className="mt-0.5 font-semibold">{value || "-"}</div></div>
  );
  return (
    <div className="grid gap-3 text-[11px] text-slate-600 sm:grid-cols-3 lg:grid-cols-5">
      {item("Cashbook", cashbookLabel(row.cashbookAccount))}
      {item("Deposited By", personName(row.depositedBy))}
      {item("Confirmed By", personName(row.confirmedBy))}
      {item("Confirmed At", row.confirmedAt ? fmtDateTime(row.confirmedAt) : "-")}
      {item("Created", fmtDateTime(row.createdAt))}
      <div className="sm:col-span-3 lg:col-span-5">{item("Notes", row.notes)}</div>
    </div>
  );
};

const CarWashDeposits = () => {
  const currentCompany = useSelector(selectCurrentCompany);
  const isConsolidated = !getActiveBranchId();
  const isDesktop = useIsDesktop();
  const canCreate = useCarWashPermission("carwash-deposits", "create");
  const canUpdate = useCarWashPermission("carwash-deposits", "update");

  // ":range" keys: the filters moved from one date to a from–to range
  const [filters, setFilters] = useTabState(`${NS}:rangeFilters`, defaultFilters);
  const [appliedFilters, setAppliedFilters] = useTabState(`${NS}:rangeApplied`, defaultFilters);
  const [page, setPage] = useTabState(`${NS}:page`, 1);
  const [pageSize, setPageSize] = useTabState(`${NS}:pageSize`, DEFAULT_PAGE_SIZE);
  const [form, setForm] = useState(() => readDraft("cw-deposits-form") || emptyForm());
  const [showModal, setShowModal] = useState(false);
  const [saving, setSaving] = useState(false);
  const [expandedMobile, setExpandedMobile] = useState(null);

  // ── List (shared loader) ──
  const listBusiness = localStorage.getItem("milik_active_company_id") || currentCompany?._id || "";
  const listParams = useMemo(() => (listBusiness ? {
    business: listBusiness,
    dateFrom: appliedFilters.dateFrom || undefined,
    dateTo: appliedFilters.dateTo || undefined,
    status: appliedFilters.status || undefined,
    destination: appliedFilters.destination || undefined,
    cashbookAccount: appliedFilters.cashbookAccount || undefined,
    reference: appliedFilters.reference || undefined,
    page,
    limit: pageSize,
  } : null), [listBusiness, appliedFilters, page, pageSize]);
  const fetchPage = useCallback(async ({ business: _business, ...params }, opts) => {
    const payload = await carWashApi.listDeposits(params, opts);
    return {
      data: normalizeListPayload(payload, "deposits"),
      total: payload?.pagination?.total,
      pages: payload?.pagination?.pages,
      meta: payload?.summary ?? null,
    };
  }, []);
  const onListError = useCallback(() => toast.error("Failed to load Car Wash deposits"), []);
  const { rows, total, pages, meta: summary, loading, reload, prefetchPage } = usePagedList(NS, listParams, fetchPage, { onError: onListError });
  const { displayRows, stale, showSpinner, spinnerVisible } = useStaleRows(rows, loading && !rows.length, loading && rows.length > 0);

  // ── Reference data ──
  const { cashbooks, cashbookOptions } = useCarWashCashbooks();

  const { data: branchesRaw } = useQuery({
    queryKey: ["cw-branches-all"],
    queryFn: () => carWashApi.listBranches({ limit: 100 }),
    enabled: isConsolidated,
    staleTime: 5 * 60_000,
  });
  const branchOptions = useMemo(() => normalizeListPayload(branchesRaw, "branches").map((b) => ({ value: b._id, label: b.name })), [branchesRaw]);

  // Auto-select first cashbook when the form has none
  useEffect(() => {
    if (cashbooks[0]?._id) setForm((prev) => (prev.cashbookAccount ? prev : { ...prev, cashbookAccount: cashbooks[0]._id }));
  }, [cashbooks]);

  // Auto-save the form draft
  useEffect(() => {
    const dirty = form.amount || form.reference || form.notes;
    if (!dirty) { clearDraft("cw-deposits-form"); return; }
    const t = setTimeout(() => writeDraft("cw-deposits-form", form), 400);
    return () => clearTimeout(t);
  }, [form]);

  // ── Filters ──
  const setF = useCallback((key, val) => setFilters((prev) => ({ ...prev, [key]: val })), [setFilters]);
  const dateRanges = useMemo(() => datePresetRanges(), []);
  const quickPickActive = matchDatePreset(filters.dateFrom, filters.dateTo, dateRanges);
  const applyFilters = (e) => { e.preventDefault(); setPage(1); setAppliedFilters({ ...filters }); };
  const resetFilters = () => { const d = defaultFilters(); setFilters(d); setPage(1); setAppliedFilters(d); };

  // ── Form ──
  const closeModal = () => {
    clearDraft("cw-deposits-form");
    setShowModal(false);
    setForm({ ...emptyForm(), cashbookAccount: cashbooks[0]?._id || "" });
  };
  const openModal = () => {
    setForm((prev) => ({ ...prev, cashbookAccount: prev.cashbookAccount || cashbooks[0]?._id || "" }));
    setShowModal(true);
  };
  const createDeposit = async (event) => {
    event.preventDefault();
    if (saving) return;
    if (isConsolidated && !form.branch) { toast.error("Select a branch for this deposit"); return; }
    if (!form.cashbookAccount) { toast.error("Select the cashbook where this deposit was made"); return; }
    setSaving(true);
    try {
      await carWashApi.createDeposit({ ...form, amount: Number(form.amount || 0) });
      closeModal();
      await reload();
      toast.success("Deposit recorded");
    } catch (error) {
      toast.error(error?.response?.data?.message || "Unable to record deposit");
    } finally {
      setSaving(false);
    }
  };

  const updateStatus = useCallback(async (row, status) => {
    if (status === (row.status || "pending")) return;
    const notes = status === "cancelled" ? window.prompt("Reason for cancelling this deposit?", row.notes || "") : row.notes || "";
    if (notes === null) return; // cancelled the prompt
    try {
      await carWashApi.updateDepositStatus(row._id, { status, notes });
      await reload();
      toast.success("Deposit status updated");
    } catch (error) {
      toast.error(error?.response?.data?.message || "Unable to update deposit");
    }
  }, [reload]);

  const openQueueDisplay = () => {
    const activeId = localStorage.getItem("milik_active_company_id");
    if (activeId) window.open(`/display/carwash/${activeId}`, "_blank", "noopener,noreferrer");
  };

  const statusCell = useCallback((row, large = false) => {
    const status = row.status || "pending";
    return canUpdate && status !== "cancelled"
      ? <RowSelect value={status} onChange={(v) => updateStatus(row, v)} large={large} className="w-24"
          options={STATUS_OPTIONS.filter((o) => (NEXT_STATUSES[status] || ["pending"]).includes(o.value))} />
      : <StatusBadge status={status} map={statusBadgeClass} />;
  }, [canUpdate, updateStatus]);

  // ── Table ──
  const cell = "px-3 py-1.5 border-r border-gray-100";
  const columns = useMemo(() => [
    { label: "Date", width: "10%" },
    { label: "Deposit", width: "11%" },
    { label: "Destination · Reference" },
    { label: "Cashbook", width: isConsolidated ? "16%" : "20%" },
    ...(isConsolidated ? [{ label: "Branch", width: "10%" }] : []),
    { label: "Status", width: "11%" },
    { label: "Amount", align: "right", width: "10%" },
  ], [isConsolidated]);

  const renderRow = useCallback((row) => (
    <>
      <td className={`${cell} truncate text-slate-600`}>{fmtDate(row.depositDate)}</td>
      <td className={`${cell} truncate font-bold text-slate-900`}>{row.depositNumber || "-"}</td>
      <td className={`${cell} truncate`} title={row.reference || ""}>
        <span className="font-semibold text-slate-800">{destinationLabel(row.destination)}</span>
        {row.reference && <span className="text-slate-500"> · {row.reference}</span>}
      </td>
      <td className={`${cell} truncate text-slate-700`} title={cashbookLabel(row.cashbookAccount)}>{cashbookLabel(row.cashbookAccount)}</td>
      {isConsolidated && <td className={`${cell} truncate text-slate-700`}>{row.branch?.name || "-"}</td>}
      <td className="px-3 py-0 border-r border-gray-100">{statusCell(row)}</td>
      <td className={`${cell} text-right font-bold tabular-nums text-slate-900`}>{formatMoney(row.amount)}</td>
    </>
  ), [isConsolidated, statusCell]);

  const renderExpanded = useCallback((row) => <DepositDetails row={row} />, []);

  return (
    <CarWashShell showToolbar={false}>
      <form onSubmit={applyFilters}>
        <ListToolbar className="mb-1">
          {summary && (
            <>
              <ListToolbar.Stat label="Deposits" value={summary.totalCount ?? 0} />
              <ListToolbar.Stat label="Amount" value={`KES ${formatMoney(summary.totalAmount)}`} title="Pending + confirmed (cancelled excluded)" />
              <ListToolbar.Stat label="Pending" value={`KES ${formatMoney(summary.pending?.amount)}`} tone={summary.pending?.count > 0 ? "warn" : "neutral"} title={`${summary.pending?.count || 0} not yet confirmed`} />
              <ListToolbar.Divider />
            </>
          )}
          <ListToolbar.Input width="w-[120px]" placeholder="Reference" value={filters.reference} onChange={(e) => setF("reference", e.target.value)} />
          <AppSelect value={filters.status} onChange={(v) => setF("status", v ?? "")} options={STATUS_OPTIONS} placeholder="All Statuses" clearable compact />
          <AppSelect value={filters.destination} onChange={(v) => setF("destination", v ?? "")} options={DESTINATION_OPTIONS} placeholder="All Destinations" clearable compact />
          <AppSelect value={filters.cashbookAccount} onChange={(v) => setF("cashbookAccount", v ?? "")} options={cashbookOptions} placeholder="All Cashbooks" searchable clearable compact />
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
          {canCreate && (
            <>
              <ListToolbar.Divider />
              <ListToolbar.Button type="button" onClick={openModal} icon={FaPlus} variant="primary">New Deposit</ListToolbar.Button>
            </>
          )}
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
              minWidth="900px"
              tableFixed
              empty="No Car Wash deposits found for the selected filters."
              renderRow={renderRow}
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
                        <div className="font-extrabold text-slate-900">{row.depositNumber || "-"}</div>
                        <div className="mt-0.5 font-bold text-slate-700">{destinationLabel(row.destination)}{row.reference && <span className="font-normal text-slate-500"> · {row.reference}</span>}</div>
                        <div className="text-[10px] text-slate-400">{fmtDate(row.depositDate)}</div>
                      </div>
                      <div className="flex-shrink-0 text-right">
                        <div className="font-extrabold text-slate-900">{formatMoney(row.amount)}</div>
                        <div className="mt-1">{statusCell(row, true)}</div>
                      </div>
                    </div>
                    <button type="button" onClick={() => setExpandedMobile(expanded ? null : row._id)} className="mt-2 inline-flex items-center gap-1 border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-500">
                      {expanded ? <FaChevronDown className="text-[9px]" /> : <FaChevronRight className="text-[9px]" />} Details
                    </button>
                    {expanded && <div className="mt-2 border border-slate-200 bg-[#F8FBF9] p-2"><DepositDetails row={row} /></div>}
                  </div>
                );
              }) : (
                <div className="py-10 text-center text-xs font-semibold text-slate-500">No Car Wash deposits found for the selected filters.</div>
              )}
            </div>
          </div>
        )}
        <PaginationBar
          page={page}
          pages={pages}
          total={total}
          label="deposits"
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
          loading={loading}
          onPrefetch={prefetchPage}
        />
      </div>

      {showModal && (
        <Modal
          title="Record Cash Deposit"
          onClose={closeModal}
          footer={
            <>
              <button type="button" onClick={closeModal} className="border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100">Cancel</button>
              {canCreate && (
                <button type="submit" form="carwash-deposit-form" disabled={saving} className="bg-[#0B3B2E] px-4 py-2 text-xs font-bold text-white hover:bg-[#0A3127] disabled:opacity-60">
                  {saving ? "Saving…" : "Save Deposit"}
                </button>
              )}
            </>
          }
        >
          <form id="carwash-deposit-form" onSubmit={createDeposit} className="grid gap-3 md:grid-cols-2">
            {isConsolidated && (
              <div className="md:col-span-2">
                <AppSelect size="md" label="Branch" required searchable placeholder="— Select branch —" value={form.branch}
                  onChange={(v) => setForm((prev) => ({ ...prev, branch: v ?? "" }))} options={branchOptions} />
              </div>
            )}
            <div><label className={labelClass}>Deposit Date *</label><input type="date" className={inputClass} value={form.depositDate} onChange={(e) => setForm((prev) => ({ ...prev, depositDate: e.target.value }))} required /></div>
            <div><label className={labelClass}>Amount *</label><input type="number" min="1" className={inputClass} value={form.amount} onChange={(e) => setForm((prev) => ({ ...prev, amount: e.target.value }))} required autoFocus /></div>
            <div>
              <AppSelect size="md" label="Destination" value={form.destination} onChange={(v) => setForm((prev) => ({ ...prev, destination: v ?? "bank" }))} options={DESTINATION_OPTIONS} />
            </div>
            <div>
              <AppSelect size="md" label="Cashbook Account" required searchable placeholder="Select cashbook" value={form.cashbookAccount}
                onChange={(v) => setForm((prev) => ({ ...prev, cashbookAccount: v ?? "" }))} options={cashbookOptions} />
            </div>
            <div className="md:col-span-2"><label className={labelClass}>Reference</label><input className={inputClass} value={form.reference} onChange={(e) => setForm((prev) => ({ ...prev, reference: e.target.value }))} placeholder="Bank slip, M-Pesa ref..." /></div>
            <div className="md:col-span-2"><label className={labelClass}>Notes</label><textarea className="min-h-20 w-full border border-slate-300 px-2 py-2 text-sm text-slate-800 focus:border-[#0B3B2E] focus:outline-none" value={form.notes} onChange={(e) => setForm((prev) => ({ ...prev, notes: e.target.value }))} /></div>
          </form>
        </Modal>
      )}
    </CarWashShell>
  );
};

export default CarWashDeposits;
