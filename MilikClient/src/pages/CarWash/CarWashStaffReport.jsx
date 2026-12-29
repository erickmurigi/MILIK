import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTabState } from "../../hooks/useTabState";
import { useStaleRows, STALE_BODY_CLASS } from "../../hooks/useStaleRows";
import TableProgressBar from "../../components/common/TableProgressBar";
import { useSelector } from "react-redux";
import { FaPrint, FaRedoAlt, FaSearch, FaTv } from "react-icons/fa";
import { carWashApi, formatMoney, getActiveBranchId, todayISO } from "../../services/carWashApi";
import { selectCurrentCompany } from "../../redux/selectors";
import CarWashShell from "./CarWashShell";
import ListToolbar from "../../components/common/ListToolbar";
import { printTabularList } from "../../utils/printList";
import { toast } from "react-toastify";
import { fmtDate } from "../../utils/dates";

const startOfMonthISO = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;
};

const pct = (value) => `${Number(value || 0).toFixed(1)}%`;

const CarWashStaffReport = () => {
  const currentCompany = useSelector(selectCurrentCompany);
  const [from, setFrom] = useTabState("/carwash/reports/staff:from", () => startOfMonthISO());
  const [to, setTo] = useTabState("/carwash/reports/staff:to", () => todayISO());
  const [search, setSearch] = useTabState("/carwash/reports/staff:search", "");
  const [applied, setApplied] = useTabState("/carwash/reports/staff:applied", () => ({ from: startOfMonthISO(), to: todayISO() }));
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true); // true until the first reply, so a revisit never flashes "no data"
  const reqRef = useRef(0); // latest request wins: an older range's slow reply must not overwrite a newer one

  const load = useCallback(async () => {
    const req = ++reqRef.current;
    setLoading(true);
    try {
      const result = await carWashApi.getStaffReport({ from: applied.from, to: applied.to });
      if (req === reqRef.current) setData(result || null);
    } catch {
      if (req === reqRef.current) setData(null);
    } finally {
      if (req === reqRef.current) setLoading(false);
    }
  }, [applied]);

  useEffect(() => {
    load();
  }, [load]);

  const rows = useMemo(() => {
    const all = data?.rows || [];
    if (!search.trim()) return all;
    const term = search.trim().toLowerCase();
    return all.filter((row) => String(row.staff || "").toLowerCase().includes(term));
  }, [data, search]);

  const { displayRows, stale, showSpinner, spinnerVisible } = useStaleRows(rows, loading);

  const totalJobs = Number(data?.totalJobs || 0);
  const totalRevenue = Number(data?.totalRevenue || 0);
  const totalCommission = Number(data?.totalCommission || 0);
  const staffCount = Number(data?.staffCount || 0);
  const period = data?.period;

  const totals = useMemo(
    () =>
      rows.reduce(
        (acc, row) => ({
          jobs: acc.jobs + Number(row.jobs || 0),
          paidJobs: acc.paidJobs + Number(row.paidJobs || 0),
          revenue: acc.revenue + Number(row.revenue || 0),
          commission: acc.commission + Number(row.commission || 0),
          netRevenue: acc.netRevenue + Number(row.netRevenue || 0),
          cash: acc.cash + Number(row.cash || 0),
          mpesa: acc.mpesa + Number(row.mpesa || 0),
        }),
        { jobs: 0, paidJobs: 0, revenue: 0, commission: 0, netRevenue: 0, cash: 0, mpesa: 0 }
      ),
    [rows]
  );

  const submit = (event) => {
    event.preventDefault();
    setApplied({ from, to });
  };

  const reset = () => {
    const f = startOfMonthISO();
    const t = todayISO();
    setFrom(f);
    setTo(t);
    setSearch("");
    setApplied({ from: f, to: t });
  };

  const handlePrint = useCallback(() => {
    const fmt = (v) => `KES ${Number(v || 0).toLocaleString()}`;
    const net = totalRevenue - totalCommission;
    const printed = printTabularList({
      title: "Staff Performance Report",
      subtitle: `Period: ${fmtDate(applied.from)} to ${fmtDate(applied.to)}`,
      company: currentCompany,
      summaryItems: [["Staff", String(staffCount)], ["Total jobs", String(totalJobs)], ["Total revenue", fmt(totalRevenue)], ["Commission", fmt(totalCommission)], ["Net revenue", fmt(net)]],
      columns: [
        { label: "#", value: (row, i) => i + 1 },
        { label: "Staff", bold: true, value: (row) => row.staff },
        { label: "Jobs", align: "right", value: (row) => row.jobs },
        { label: "Paid", align: "right", value: (row) => row.paidJobs },
        { label: "Revenue", align: "right", value: (row) => fmt(row.revenue) },
        { label: "Commission", align: "right", value: (row) => fmt(row.commission) },
        { label: "Net", align: "right", tone: (row) => (Number(row.netRevenue || 0) >= 0 ? "pos" : "neg"), value: (row) => fmt(row.netRevenue) },
        { label: "Cash", align: "right", value: (row) => fmt(row.cash) },
        { label: "M-Pesa", align: "right", value: (row) => fmt(row.mpesa) },
        { label: "Avg/Job", align: "right", value: (row) => (totalJobs > 0 ? fmt(Number(row.revenue || 0) / Math.max(Number(row.jobs || 1), 1)) : "—") },
        { label: "% Rev", align: "right", value: (row) => (totalRevenue > 0 ? `${((Number(row.revenue || 0) / totalRevenue) * 100).toFixed(1)}%` : "0%") },
      ],
      rows,
      totalsRow: ["", "TOTALS", String(totals.jobs), String(totals.paidJobs), fmt(totals.revenue), fmt(totals.commission), fmt(totals.netRevenue), fmt(totals.cash), fmt(totals.mpesa), "", "100%"],
    });
    if (!printed) toast.error("Pop-up blocked — allow pop-ups for this site to print");
  }, [currentCompany, rows, totals, totalJobs, totalRevenue, totalCommission, staffCount, applied]);

  const openQueueDisplay = () => {
    const activeId = localStorage.getItem("milik_active_company_id");
    if (!activeId) return;
    window.open(`/display/carwash/${activeId}`, "_blank", "noopener,noreferrer");
  };

  return (
    <CarWashShell showToolbar={false}>
      <ListToolbar className="mb-2">
        <span className="shrink-0 text-sm font-extrabold text-slate-900">Staff Performance Report</span>
        <ListToolbar.Divider />
        <ListToolbar.Button variant="outline" onClick={load}>
          <FaRedoAlt size={9} className={loading ? "animate-spin" : ""} /> Refresh
        </ListToolbar.Button>
        <ListToolbar.Button icon={FaPrint} variant="outline" onClick={handlePrint}>Print</ListToolbar.Button>
        <ListToolbar.Button icon={FaTv} variant="outline" onClick={openQueueDisplay} title="Open customer queue display screen">Queue Display</ListToolbar.Button>
      </ListToolbar>

      <form onSubmit={submit} className="mb-2 grid gap-2 border border-slate-200 bg-white p-2 shadow-sm grid-cols-1 sm:grid-cols-2 lg:grid-cols-[180px_180px_1fr_auto_auto]">
        <input
          type="date"
          className="h-8 border border-slate-300 px-2 text-xs font-semibold text-slate-700 focus:border-[#0B3B2E] focus:outline-none"
          value={from}
          onChange={(e) => setFrom(e.target.value)}
        />
        <input
          type="date"
          className="h-8 border border-slate-300 px-2 text-xs font-semibold text-slate-700 focus:border-[#0B3B2E] focus:outline-none"
          value={to}
          onChange={(e) => setTo(e.target.value)}
        />
        <input
          className="h-8 border border-slate-300 px-2 text-xs font-semibold text-slate-700 focus:border-[#0B3B2E] focus:outline-none"
          placeholder="Filter by staff name…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <button type="submit" className="inline-flex h-8 items-center justify-center gap-1.5 bg-[#F85A00] px-4 text-xs font-bold text-white hover:bg-[#D94E00]">
          <FaSearch />
          Search
        </button>
        <button type="button" onClick={reset} className="inline-flex h-8 items-center justify-center gap-1.5 bg-[#0B3B2E] px-4 text-xs font-bold text-white hover:bg-[#0A3127]">
          <FaRedoAlt />
          Reset
        </button>
      </form>

      <div className="mb-2 flex flex-wrap items-center gap-x-5 gap-y-1 border border-slate-200 bg-[#EDF5F1] px-3 py-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-600">
        <span>Period: <strong className="text-slate-900">{period ? `${period.from} → ${period.to}` : "—"}</strong></span>
        {!getActiveBranchId() && <span className="border border-slate-300 bg-white px-1.5 py-0.5 text-[10px] font-bold normal-case text-slate-500 tracking-normal">All Branches</span>}
        <span>Staff: <strong className="text-[#0B3B2E]">{staffCount}</strong></span>
        <span>Total Jobs: <strong className="text-[#0B3B2E]">{totalJobs}</strong></span>
        <span>Total Revenue: <strong className="text-[#0B3B2E]">{formatMoney(totalRevenue)}</strong></span>
        <span>Total Commission: <strong className="text-[#F85A00]">{formatMoney(totalCommission)}</strong></span>
        <span>Net: <strong className={totalRevenue - totalCommission >= 0 ? "text-[#0B3B2E]" : "text-red-700"}>{formatMoney(totalRevenue - totalCommission)}</strong></span>
        {search && <span>Filtered: <strong className="text-[#F85A00]">{rows.length}</strong></span>}
      </div>

      <div className="overflow-x-auto border border-slate-200 bg-white shadow-sm">
        <table className="w-full min-w-[1020px] text-xs">
          <thead className="bg-[#0B3B2E] text-white">
            <tr>
              <th className="w-8 px-2 py-1.5 text-center font-bold uppercase tracking-wide">#</th>
              <th className="px-2 py-1.5 text-left font-bold uppercase tracking-wide">Staff</th>
              <th className="px-2 py-1.5 text-right font-bold uppercase tracking-wide">Jobs</th>
              <th className="px-2 py-1.5 text-right font-bold uppercase tracking-wide">Paid</th>
              <th className="px-2 py-1.5 text-right font-bold uppercase tracking-wide">Revenue</th>
              <th className="px-2 py-1.5 text-right font-bold uppercase tracking-wide">Commission</th>
              <th className="px-2 py-1.5 text-right font-bold uppercase tracking-wide">Net</th>
              <th className="px-2 py-1.5 text-right font-bold uppercase tracking-wide">Cash</th>
              <th className="px-2 py-1.5 text-right font-bold uppercase tracking-wide">M-Pesa</th>
              <th className="px-2 py-1.5 text-right font-bold uppercase tracking-wide">Avg / Job</th>
              <th className="px-2 py-1.5 text-right font-bold uppercase tracking-wide">% Rev</th>
            </tr>
            {stale && <TableProgressBar colSpan={11} />}
          </thead>
          <tbody className={stale ? STALE_BODY_CLASS : undefined}>
            {displayRows.length ? (
              displayRows.map((row, index) => (
                <tr key={row.staff} className="border-b border-slate-200 hover:bg-slate-50">
                  <td className="px-2 py-1.5 text-center font-bold text-slate-500">{index + 1}</td>
                  <td className="px-2 py-1.5 font-extrabold text-slate-900">{row.staff}</td>
                  <td className="px-2 py-1.5 text-right font-extrabold text-slate-900">{row.jobs}</td>
                  <td className="px-2 py-1.5 text-right font-semibold text-emerald-700">{row.paidJobs}</td>
                  <td className="px-2 py-1.5 text-right font-extrabold text-slate-900">{formatMoney(row.revenue)}</td>
                  <td className="px-2 py-1.5 text-right font-semibold text-[#F85A00]">{formatMoney(row.commission)}</td>
                  <td className={`px-2 py-1.5 text-right font-extrabold ${row.netRevenue >= 0 ? "text-[#0B3B2E]" : "text-red-700"}`}>
                    {formatMoney(row.netRevenue)}
                  </td>
                  <td className="px-2 py-1.5 text-right font-semibold text-slate-700">{formatMoney(row.cash)}</td>
                  <td className="px-2 py-1.5 text-right font-semibold text-slate-700">{formatMoney(row.mpesa)}</td>
                  <td className="px-2 py-1.5 text-right font-semibold text-slate-700">{formatMoney(row.avgPrice)}</td>
                  <td className="px-2 py-1.5 text-right">
                    <div className="flex items-center justify-end gap-1.5">
                      <div className="h-1.5 w-16 overflow-hidden rounded-full bg-slate-200">
                        <div className="h-full rounded-full bg-[#0B3B2E]" style={{ width: `${Math.min(row.revenueShare, 100)}%` }} />
                      </div>
                      <span className="font-bold text-[#0B3B2E]">{pct(row.revenueShare)}</span>
                    </div>
                  </td>
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={11} className={`px-3 py-10 text-center text-xs font-semibold text-slate-500 ${showSpinner && !spinnerVisible ? "invisible" : ""}`}>
                  {showSpinner ? "Loading…" : "No staff activity found for this period."}
                </td>
              </tr>
            )}
          </tbody>
          {rows.length > 0 && (
            <tfoot className="border-t-2 border-[#0B3B2E] bg-[#EDF5F1]">
              <tr>
                <td className="px-2 py-1.5" />
                <td className="px-2 py-1.5 text-[11px] font-extrabold uppercase tracking-wide text-[#0B3B2E]">
                  Total ({rows.length} staff member{rows.length !== 1 ? "s" : ""})
                </td>
                <td className="px-2 py-1.5 text-right text-[11px] font-extrabold text-slate-900">{totals.jobs}</td>
                <td className="px-2 py-1.5 text-right text-[11px] font-extrabold text-emerald-700">{totals.paidJobs}</td>
                <td className="px-2 py-1.5 text-right text-[11px] font-extrabold text-slate-900">{formatMoney(totals.revenue)}</td>
                <td className="px-2 py-1.5 text-right text-[11px] font-extrabold text-[#F85A00]">{formatMoney(totals.commission)}</td>
                <td className={`px-2 py-1.5 text-right text-[11px] font-extrabold ${totals.netRevenue >= 0 ? "text-[#0B3B2E]" : "text-red-700"}`}>
                  {formatMoney(totals.netRevenue)}
                </td>
                <td className="px-2 py-1.5 text-right text-[11px] font-extrabold text-slate-900">{formatMoney(totals.cash)}</td>
                <td className="px-2 py-1.5 text-right text-[11px] font-extrabold text-slate-900">{formatMoney(totals.mpesa)}</td>
                <td className="px-2 py-1.5 text-right text-[11px] font-semibold text-slate-700">
                  {formatMoney(totals.jobs ? totals.revenue / totals.jobs : 0)}
                </td>
                <td className="px-2 py-1.5 text-right text-[11px] font-bold text-[#0B3B2E]">100%</td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </CarWashShell>
  );
};

export default CarWashStaffReport;
