import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSelector } from "react-redux";
import { useNavigate, useLocation } from "react-router-dom";
import { toast } from "react-toastify";
import { FaBell, FaChevronDown, FaExternalLinkAlt, FaFilter, FaRedoAlt, FaTimes } from "react-icons/fa";
import PropertySaleShell from "./PropertySaleShell";
import SaleFilterBar, { FilterDateRange } from "./SaleFilterBar";
import ListToolbar from "../../components/common/ListToolbar";
import PaginationBar from "../../components/PaginationBar";
import { fmtKES, saleApi } from "../../services/propertySaleApi";
import { useTabState, useArrivalFilters } from "../../hooks/useTabState";
import { useChangeEffect } from "../../hooks/useChangeEffect";
import { useTerms } from "../../hooks/useTerm";
import { fmtDate, localISODate } from "../../utils/dates";
import MilikTable from "../../components/common/MilikTable";
import SalePrintButton from "./SalePrintButton";
import SaleExportButton from "./SaleExportButton";
import { exportAfterFetch, fetchAllPages, money, printAfterFetch } from "./salePrint";

// Stable empty fallbacks, so memos keyed on them don't rerun every render
const NO_ROWS = [];
const NO_FIELDS = {};

const DEFAULT_PAGE_SIZE = 50;

const STATUS_BADGE = {
  upcoming: "border-blue-200  bg-blue-50  text-blue-700",
  overdue:  "border-rose-200  bg-rose-50  text-rose-700",
  paid:     "border-emerald-200 bg-emerald-50 text-emerald-700",
  waived:   "border-slate-200 bg-slate-50 text-slate-500",
};

const STATUS_OPTS = [
  { value: "upcoming,overdue", label: "Still owed" },
  { value: "overdue",  label: "Overdue" },
  { value: "upcoming", label: "Upcoming" },
  { value: "paid",     label: "Paid" },
  { value: "waived",   label: "Waived" },
];

const scheduleTableCols = (T) => [
  { label: "#" },
  { label: T.saleDeal },
  { label: "Property" },
  { label: T.saleBuyer },
  { label: "Description" },
  { label: "Due Date" },
  { label: "Amount", align: "right" },
  { label: "Status" },
];

// Module scope so MilikTable's React.memo isn't defeated by a fresh function identity each parent
// render — same convention as SaleDeals.jsx's renderDealRow etc. Pure functions of `item` alone, no
// component state to close over.
const scheduleRowClassName = (item) => (item.status === "overdue" ? "!bg-rose-50/40 border-l-2 border-l-rose-400" : "");
const renderScheduleRow = (item) => {
  const isOverdue = item.status === "overdue";
  return (
    <>
      <td className="px-3 py-1.5 border-r border-gray-100 font-mono text-slate-500">{item.installmentNumber}</td>
      <td className="px-3 py-1.5 border-r border-gray-100 font-mono font-black text-[#0B3B2E]">{item.deal?.dealNumber || "—"}</td>
      <td className="max-w-[140px] truncate px-3 py-1.5 border-r border-gray-100 text-slate-700">{item.deal?.listing?.title || item.deal?.listing?.listingNumber || "—"}</td>
      <td className="px-3 py-1.5 border-r border-gray-100 text-slate-600">{item.deal?.buyer?.fullName || "—"}</td>
      <td className="max-w-[140px] truncate px-3 py-1.5 border-r border-gray-100 text-slate-500">{item.description || `Installment ${item.installmentNumber}`}</td>
      <td className={`px-3 py-1.5 border-r border-gray-100 font-mono tabular-nums ${isOverdue ? "font-black text-rose-700" : "text-slate-700"}`}>{fmtDate(item.dueDate)}</td>
      <td className={`px-3 py-1.5 border-r border-gray-100 text-right font-mono font-black tabular-nums ${isOverdue ? "text-rose-700" : "text-slate-900"}`}>{fmtKES(item.expectedAmount)}</td>
      <td className="px-3 py-1.5">
        <span className={`inline-block border px-1.5 py-0.5 text-[9px] font-black uppercase ${STATUS_BADGE[item.status] || STATUS_BADGE.upcoming}`}>{item.status}</span>
      </td>
    </>
  );
};

const SaleSchedule = () => {
  const T = useTerms("saleDeal", "saleBuyer");
  const scheduleCols = useMemo(() => scheduleTableCols(T), [T]);
  const navigate       = useNavigate();
  const queryClient     = useQueryClient();
  const currentCompany = useSelector((s) => s.company?.currentCompany);
  const biz            = currentCompany?._id;

  // Opened from a dashboard figure: start with exactly the filters it names (Dec 2026)
  useArrivalFilters("/sale/schedule", useLocation().state?.listFilters, (f) => ({ status: f.status || "", dateFrom: f.dateFrom || "", dateTo: f.dateTo || "", page: 1 }));
  const [statusFilter, setStatusFilter] = useTabState("/sale/schedule:status", "");
  const [dateFrom,     setDateFrom]     = useTabState("/sale/schedule:dateFrom", "");
  const [dateTo,       setDateTo]       = useTabState("/sale/schedule:dateTo", "");
  const [page,     setPage]     = useTabState("/sale/schedule:page", 1);
  const [pageSize, setPageSize] = useTabState("/sale/schedule:pageSize", DEFAULT_PAGE_SIZE);
  const [showStatusMenu, setShowStatusMenu] = useState(false);
  const statusBtnRef = useRef(null);

  const { data, isLoading, isFetching, error, isPlaceholderData } = useQuery({
    queryKey: ["sale-all-schedule", biz, statusFilter, dateFrom, dateTo, page, pageSize],
    queryFn:  () => saleApi.listAllSchedule({
      ...(statusFilter && { status: statusFilter }),
      ...(dateFrom     && { dateFrom }),
      ...(dateTo       && { dateTo }),
      page,
      limit: pageSize,
    }),
    enabled:  !!biz,
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey?.[1] === biz ? prev : undefined),
    staleTime: 30_000,
  });

  const { data: summary } = useQuery({
    queryKey: ["sale-schedule-summary", biz],
    queryFn:  () => saleApi.getScheduleSummary(),
    enabled:  !!biz,
    staleTime: 60_000,
  });

  useEffect(() => { if (error) toast.error("Failed to load payment schedule"); }, [error]);

  const items      = data?.data  ?? NO_ROWS;
  const total      = data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  const overdueAmt  = Number(summary?.overdueAmt  || 0);
  const due30Amt    = Number(summary?.due30Amt    || 0);
  const upcomingAmt = Number(summary?.upcomingAmt || 0);

  const activeFilterCount = [statusFilter, dateFrom, dateTo].filter(Boolean).length;

  const [selectedIds,       setSelectedIds]       = useState(new Set());
  const [showReminderModal, setShowReminderModal] = useState(false);
  const [reminderChannel,   setReminderChannel]   = useState("sms");
  const [reminderMessage,   setReminderMessage]   = useState("");
  const [sendingReminders,  setSendingReminders]  = useState(false);
  // Remind sends to the ticked ids as they are, so a filter or page change must drop ticks on rows no longer shown
  useChangeEffect(() => { setSelectedIds(new Set()); }, [statusFilter, dateFrom, dateTo, page, pageSize]);

  const toggleSelect = useCallback((id) =>
    setSelectedIds((prev) => { const s = new Set(prev); s.has(id) ? s.delete(id) : s.add(id); return s; }), []);
  const allSelected = items.length > 0 && items.every((i) => selectedIds.has(i._id));
  const toggleAll   = useCallback(() =>
    setSelectedIds(allSelected ? new Set() : new Set(items.map((i) => i._id))), [allSelected, items]);
  const isChecked   = useCallback((item) => selectedIds.has(item._id), [selectedIds]);
  const onCheckRow  = useCallback((item) => toggleSelect(item._id), [toggleSelect]);
  const renderScheduleActions = useCallback((item) => item.deal?._id ? (
    <button onClick={() => navigate("/sale/deals", { state: { openDealId: item.deal._id } })} className="border border-slate-200 bg-white px-2 py-0.5 text-[10px] text-slate-600 hover:bg-slate-50" title={`Open ${T.saleDeal.toLowerCase()}`}>
      <FaExternalLinkAlt className="inline" />
    </button>
  ) : null, [navigate, T.saleDeal]);

  const handleSendReminders = async (e) => {
    e.preventDefault();
    if (selectedIds.size === 0) return;
    setSendingReminders(true);
    try {
      const res = await saleApi.sendReminders({
        business:      biz,
        itemIds:       [...selectedIds],
        channel:       reminderChannel,
        customMessage: reminderMessage || undefined,
      });
      toast.success(`Reminders sent (${res?.sent ?? selectedIds.size} dispatched)`);
      setShowReminderModal(false);
      setSelectedIds(new Set());
      setReminderMessage("");
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to send reminders");
    } finally {
      setSendingReminders(false);
    }
  };

  const resetFilters = () => {
    setStatusFilter("");
    setDateFrom("");
    setDateTo("");
    setPage(1);
  };

  const due30Cutoff = localISODate(new Date(Date.now() + 30 * 24 * 60 * 60 * 1000));
  const applyDue30Filter = () => {
    setStatusFilter("upcoming");
    setDateFrom("");
    setDateTo(due30Cutoff);
    setPage(1);
    setShowStatusMenu(false);
  };

  const buildReportFilters = () => ({
    ...(statusFilter && { status: statusFilter }),
    ...(dateFrom     && { dateFrom }),
    ...(dateTo       && { dateTo }),
  });
  const reportColumns = [
    { label: "#", value: (i) => i.installmentNumber },
    { label: T.saleDeal, value: (i) => i.deal?.dealNumber || "—" },
    { label: "Property", value: (i) => i.deal?.listing?.title || i.deal?.listing?.listingNumber || "—" },
    { label: T.saleBuyer, value: (i) => i.deal?.buyer?.fullName || "—" },
    { label: "Description", value: (i) => i.description || `Installment ${i.installmentNumber}` },
    { label: "Due Date", value: (i) => fmtDate(i.dueDate) },
    { label: "Amount (KES)", align: "right", value: (i) => money(i.expectedAmount) },
    { label: "Status", value: (i) => i.status },
  ];

  const [printing, setPrinting] = useState(false);
  const printReport = async () => {
    setPrinting(true);
    const described = [
      statusFilter && STATUS_OPTS.find((o) => o.value === statusFilter)?.label,
      (dateFrom || dateTo) && `${dateFrom ? fmtDate(dateFrom) : "…"} – ${dateTo ? fmtDate(dateTo) : "…"}`,
    ].filter(Boolean);
    await printAfterFetch(() => fetchAllPages(saleApi.listAllSchedule, buildReportFilters()), ({ rows }) => ({
      title: "Payment Schedule",
      subtitle: described.join(" · ") || "All schedule entries",
      company: currentCompany,
      summaryItems: [["Overdue", money(overdueAmt)], ["Due within 30 days", money(due30Amt)], ["Upcoming", money(upcomingAmt)]],
      columns: reportColumns,
      rows,
      totalsRow: ["", "TOTAL", "", "", "", "", money(rows.reduce((s, i) => s + Number(i.expectedAmount || 0), 0)), ""],
    }));
    setPrinting(false);
  };

  const [exporting, setExporting] = useState(false);
  const exportReport = async () => {
    setExporting(true);
    await exportAfterFetch(() => fetchAllPages(saleApi.listAllSchedule, buildReportFilters()), ({ rows }) => ({
      filename: "payment-schedule",
      columns: reportColumns,
      rows,
    }));
    setExporting(false);
  };

  return (
    <PropertySaleShell>
      <div className="flex h-full flex-col gap-1.5">
      {/* Filters */}
      <SaleFilterBar
        onReset={resetFilters}
        activeCount={activeFilterCount}
        trailing={
          <>
            <SalePrintButton onClick={printReport} busy={printing} disabled={isLoading || total === 0} />
            <SaleExportButton onClick={exportReport} busy={exporting} disabled={isLoading || total === 0} />
            <ListToolbar.Button
              variant="outline"
              onClick={() => queryClient.invalidateQueries({ queryKey: ["sale-all-schedule", biz] })}
            >
              <FaRedoAlt size={7} className={isFetching ? "animate-spin" : ""} /> Refresh
            </ListToolbar.Button>
            {selectedIds.size > 0 && (
              <ListToolbar.Button
                icon={FaBell}
                className="!border-amber-300 !bg-amber-50 !text-amber-700 hover:!bg-amber-100"
                variant="outline"
                onClick={() => setShowReminderModal(true)}
              >
                Remind ({selectedIds.size})
              </ListToolbar.Button>
            )}
          </>
        }
      >
        <div className="relative">
          <ListToolbar.Button
            ref={statusBtnRef}
            icon={FaFilter}
            variant={statusFilter ? "dark" : "outline"}
            onClick={() => setShowStatusMenu((o) => !o)}
          >
            {statusFilter ? STATUS_OPTS.find((o) => o.value === statusFilter)?.label : "All Statuses"}
            <FaChevronDown size={7} />
          </ListToolbar.Button>
          <ListToolbar.Menu open={showStatusMenu} onClose={() => setShowStatusMenu(false)} anchorRef={statusBtnRef} width="w-72">
            <ListToolbar.MenuItem onClick={() => { setStatusFilter(""); setPage(1); setShowStatusMenu(false); }} className={!statusFilter ? "bg-[#F1F6F3] font-bold text-[#0B3B2E]" : ""}>
              All Statuses
            </ListToolbar.MenuItem>
            <ListToolbar.MenuItem onClick={() => { setStatusFilter("overdue"); setPage(1); setShowStatusMenu(false); }} className={`justify-between whitespace-nowrap ${statusFilter === "overdue" ? "bg-[#F1F6F3] font-bold text-[#0B3B2E]" : ""}`}>
              <span>Overdue</span>
              <span className="font-mono text-rose-600">{fmtKES(overdueAmt)}</span>
            </ListToolbar.MenuItem>
            <ListToolbar.MenuItem onClick={applyDue30Filter} className="justify-between whitespace-nowrap">
              <span>Due within 30 days</span>
              <span className="font-mono text-blue-600">{fmtKES(due30Amt)}</span>
            </ListToolbar.MenuItem>
            <ListToolbar.MenuItem onClick={() => { setStatusFilter("upcoming"); setDateFrom(""); setDateTo(""); setPage(1); setShowStatusMenu(false); }} className={`justify-between whitespace-nowrap ${statusFilter === "upcoming" ? "bg-[#F1F6F3] font-bold text-[#0B3B2E]" : ""}`}>
              <span>Upcoming</span>
              <span className="font-mono text-slate-500">{fmtKES(upcomingAmt)}</span>
            </ListToolbar.MenuItem>
            <ListToolbar.MenuItem onClick={() => { setStatusFilter("paid"); setPage(1); setShowStatusMenu(false); }} className={statusFilter === "paid" ? "bg-[#F1F6F3] font-bold text-[#0B3B2E]" : ""}>
              Paid
            </ListToolbar.MenuItem>
            <ListToolbar.MenuItem onClick={() => { setStatusFilter("waived"); setPage(1); setShowStatusMenu(false); }} className={statusFilter === "waived" ? "bg-[#F1F6F3] font-bold text-[#0B3B2E]" : ""}>
              Waived
            </ListToolbar.MenuItem>
          </ListToolbar.Menu>
        </div>
        <FilterDateRange from={dateFrom} to={dateTo} onChange={({ from, to }) => { setDateFrom(from); setDateTo(to); setPage(1); }} />
      </SaleFilterBar>

      {/* Table */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden border border-slate-200 bg-white shadow-sm">
        <MilikTable
          columns={scheduleCols}
          rows={items}
          loading={isLoading}
          refreshing={isPlaceholderData}
          empty="No schedule items found for the selected filter."
          groupBy={(item) => item.deal?.buyer?.fullName || "Unknown Buyer"}
          onRowClick={onCheckRow}
          checkboxes
          allChecked={allSelected}
          someChecked={selectedIds.size > 0 && !allSelected}
          onCheckAll={toggleAll}
          isChecked={isChecked}
          onCheckRow={onCheckRow}
          rowClassName={scheduleRowClassName}
          renderRow={renderScheduleRow}
          renderActions={renderScheduleActions}
        />

        <PaginationBar
          page={page}
          pages={totalPages}
          total={total}
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={(n) => { setPageSize(n); setPage(1); }}
          loading={isFetching}
          label="schedule entries"
        />
      </div>
      </div>
      {/* ── Send Reminders Modal ─────────────────────────────────────────────── */}
      {showReminderModal && (
        <div className="fixed inset-0 z-[130] flex items-end justify-center bg-slate-950/45 backdrop-blur-[2px] sm:items-center sm:p-4" onClick={() => setShowReminderModal(false)}>
          <form onSubmit={handleSendReminders} onClick={(e) => e.stopPropagation()} className="flex w-full flex-col bg-white shadow-2xl sm:max-w-sm sm:border sm:border-slate-200 max-h-[92dvh] sm:max-h-[90vh] rounded-t-2xl sm:rounded-none">
            <div className="flex flex-shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-[#0B3B2E] px-4 py-3 text-white rounded-t-2xl sm:rounded-none">
              <h3 className="flex items-center gap-2 text-sm font-black uppercase tracking-wide">
                <FaBell />Send Reminders
              </h3>
              <button type="button" onClick={() => setShowReminderModal(false)} className="p-1 text-white/70 hover:bg-white/10 hover:text-white"><FaTimes /></button>
            </div>
            <div className="flex-1 overflow-y-auto bg-white px-5 py-4 space-y-4">
              <p className="text-xs text-slate-600">
                Sending reminders for <strong>{selectedIds.size}</strong> schedule item{selectedIds.size !== 1 ? "s" : ""}.
              </p>
              <div>
                <label className="mb-1 block text-[10px] font-black uppercase tracking-wide text-slate-500">Channel</label>
                <div className="flex gap-2">
                  {["sms", "email", "both"].map((ch) => (
                    <label key={ch} className="flex items-center gap-1.5 text-xs cursor-pointer">
                      <input type="radio" name="channel" value={ch} checked={reminderChannel === ch} onChange={() => setReminderChannel(ch)} />
                      {ch.charAt(0).toUpperCase() + ch.slice(1)}
                    </label>
                  ))}
                </div>
              </div>
              <div>
                <label className="mb-1 block text-[10px] font-black uppercase tracking-wide text-slate-500">Custom Message (optional)</label>
                <textarea
                  rows={3}
                  value={reminderMessage}
                  onChange={(e) => setReminderMessage(e.target.value)}
                  placeholder="Leave blank to use the default reminder template…"
                  className="w-full resize-none border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-[#0B3B2E] focus:outline-none"
                />
              </div>
            </div>
            <div className="flex flex-shrink-0 items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-4 py-3">
              <button type="button" onClick={() => setShowReminderModal(false)} className="border border-slate-200 bg-white px-4 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50">Cancel</button>
              <button type="submit" disabled={sendingReminders} className="bg-amber-600 px-4 py-1.5 text-xs font-black text-white hover:bg-amber-700 disabled:opacity-60">
                {sendingReminders ? "Sending…" : "Send Reminders"}
              </button>
            </div>
          </form>
        </div>
      )}
    </PropertySaleShell>
  );
};

export default SaleSchedule;
