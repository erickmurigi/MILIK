import React, { useCallback, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  FaBan, FaCar, FaCheck, FaChevronRight, FaClock, FaFlagCheckered,
  FaMoneyBillWave, FaPhone, FaPlus, FaRedoAlt, FaSoap, FaTv, FaWind,
} from "react-icons/fa";
import { carWashApi, formatMoney, normalizeListPayload, todayISO } from "../../services/carWashApi";
import CarWashShell from "./CarWashShell";
import ListToolbar from "../../components/common/ListToolbar";
import { useStaleRows, STALE_BODY_CLASS } from "../../hooks/useStaleRows";
import TableProgressBar from "../../components/common/TableProgressBar";
import DashboardCard, { DashboardStatCard } from "../../components/Dashboard/DashboardCard";
import MilikLoader from "../../components/common/MilikLoader";

const paymentLabels = { cash: "Cash", mpesa: "M-Pesa", bank: "Bank", card: "Card", other: "Other" };

const paymentColors = {
  cash:  { bar: "bg-[#0B3B2E]",   text: "text-[#0B3B2E]" },
  mpesa: { bar: "bg-[#E65F1A]",   text: "text-[#E65F1A]" },
  bank:  { bar: "bg-sky-600",     text: "text-sky-600" },
  card:  { bar: "bg-violet-600",  text: "text-violet-600" },
  other: { bar: "bg-slate-400",   text: "text-slate-500" },
};

// The stages a car goes through, in order. "Done" means finished (and paid); the other four are the open queue.
const queueStages = [
  { key: "waiting", label: "Waiting", icon: FaClock,          ring: "border-amber-400",   num: "text-amber-600",   bg: "bg-amber-50",   hover: "hover:bg-amber-50"   },
  { key: "washing", label: "Washing", icon: FaSoap,           ring: "border-sky-400",     num: "text-sky-600",     bg: "bg-sky-50",       hover: "hover:bg-sky-50"     },
  { key: "drying",  label: "Drying",  icon: FaWind,           ring: "border-purple-400",  num: "text-purple-600",  bg: "bg-purple-50",  bar: "bg-purple-500",  hover: "hover:bg-purple-50"  },
  { key: "ready",   label: "Ready",   icon: FaCheck,          ring: "border-green-500",   num: "text-green-700",   bg: "bg-green-50",   hover: "hover:bg-green-50"   },
  { key: "done",    label: "Done",    icon: FaFlagCheckered,  ring: "border-slate-500",   num: "text-slate-700",   bg: "bg-slate-100",  hover: "hover:bg-slate-100"  },
];

// how the day's jobs stand on payment, whatever stage they are at
const paymentSplit = [
  { key: "paid",    label: "Paid",      tone: "border-emerald-200 bg-emerald-50 text-emerald-700" },
  { key: "partial", label: "Part-paid", tone: "border-amber-200 bg-amber-50 text-amber-700" },
  { key: "unpaid",  label: "Unpaid",    tone: "border-orange-200 bg-orange-50 text-orange-700" },
];

const fmt = (v) => {
  if (!v) return "—";
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleTimeString("en-KE", { hour: "2-digit", minute: "2-digit" });
};

const StatCard = DashboardStatCard;
const Card     = DashboardCard;

const jobStatusBadge = (status) => {
  const map = {
    waiting:   "border-amber-200 bg-amber-50 text-amber-700",
    washing:   "border-sky-200 bg-sky-50 text-sky-700",
    drying:    "border-purple-200 bg-purple-50 text-purple-700",
    ready:     "border-green-200 bg-green-50 text-green-700",
    done:      "border-slate-300 bg-slate-100 text-slate-700",
    paid:      "border-emerald-200 bg-emerald-50 text-emerald-700",
    cancelled: "border-slate-200 bg-slate-50 text-slate-400",
  };
  return map[status] || "border-slate-200 bg-slate-50 text-slate-500";
};

const payBadge = (status) =>
  status === "paid"
    ? "border-emerald-200 bg-emerald-50 text-emerald-700"
    : status === "partial"
      ? "border-amber-200 bg-amber-50 text-amber-700"
      : "border-orange-200 bg-orange-50 text-orange-700";

// assignedStaff is a list of staff members (one per service line), not a single one
const staffNames = (job) => {
  const list = Array.isArray(job?.assignedStaff) ? job.assignedStaff : job?.assignedStaff ? [job.assignedStaff] : [];
  const names = [...new Set(list.map((member) => member?.name).filter(Boolean))];
  return names.length ? names.join(", ") : "—";
};

const DASH_DATE_KEY = "cw_dash_date";

const EMPTY_JOBS = [];

const CarWashDashboard = () => {
  const navigate      = useNavigate();
  const queryClient   = useQueryClient();
  const dateInputRef  = useRef(null);
  const [date, setDate] = useState(() => sessionStorage.getItem(DASH_DATE_KEY) || todayISO());

  const today = useMemo(() => todayISO(), []);

  const changeDate = useCallback((val) => {
    sessionStorage.setItem(DASH_DATE_KEY, val);
    setDate(val);
  }, []);

  const stepDay = useCallback((n) => {
    const d = new Date(date + "T00:00:00");
    d.setDate(d.getDate() + n);
    const yyyy = d.getFullYear();
    const mm   = String(d.getMonth() + 1).padStart(2, "0");
    const dd   = String(d.getDate()).padStart(2, "0");
    changeDate(`${yyyy}-${mm}-${dd}`);
  }, [date, changeDate]);

  const resetToday = useCallback(() => {
    sessionStorage.removeItem(DASH_DATE_KEY);
    setDate(todayISO());
  }, []);

  const { data: dashData, isFetching: loading, isLoading: jobsLoading, isPlaceholderData } = useQuery({
    queryKey: ["cw-dashboard", date],
    queryFn: async () => {
      const [sumRes, jobsRes, payRes] = await Promise.all([
        carWashApi.getDailySummary(date),
        carWashApi.listJobs({ date, limit: 60 }),
        carWashApi.listPayments({ date, limit: 10 }),
      ]);
      return {
        summary:  sumRes || null,
        jobs:     normalizeListPayload(jobsRes, "jobs"),
        payments: normalizeListPayload(payRes, "payments"),
      };
    },
    placeholderData: (prev) => prev,
    staleTime: 60_000,
  });

  const summary  = dashData?.summary  || null;
  const jobs     = dashData?.jobs     || EMPTY_JOBS;
  // another date's jobs stay on screen, faded and inert, while the picked date loads
  const { displayRows: shownJobs, stale: jobsStale, showSpinner: jobsSpinner, spinnerVisible: jobsSpinnerVisible } = useStaleRows(jobs, jobsLoading, isPlaceholderData);
  const payments = dashData?.payments || [];

  const counts        = summary?.statusCounts    || {};
  const totalRevenue  = Number(summary?.totalRevenue ?? summary?.todayRevenue ?? 0);
  const paymentCounts = summary?.paymentStatusCounts || {};
  const hasPaymentSplit = Boolean(summary?.paymentStatusCounts);
  // still in the shop: waiting, washing, drying or ready (done and cancelled jobs are finished)
  const activeQueue   = summary?.openJobs ?? ((counts.waiting || 0) + (counts.washing || 0) + (counts.drying || 0) + (counts.ready || 0));
  const jobsLink     = (params) => `/carwash/jobs?${new URLSearchParams({ ...params, dateFrom: date, dateTo: date })}`;
  const cashTotal     = Number(summary?.cashTotal   || 0);
  const mpesaTotal    = Number(summary?.mpesaTotal  || 0);
  const nonCash       = totalRevenue - cashTotal;

  const dateLabel = useMemo(
    () => new Date(date + "T00:00:00").toLocaleDateString("en-KE", { day: "2-digit", month: "short", year: "numeric" }),
    [date]
  );

  const cardHeaderDate = useMemo(
    () => new Date(date + "T00:00:00").toLocaleDateString("en-KE", { weekday: "long", day: "2-digit", month: "short", year: "numeric" }),
    [date]
  );

  const paymentRows = useMemo(
    () => Object.keys(paymentLabels).map((m) => ({ method: m, label: paymentLabels[m], amount: Number(summary?.revenueByMethod?.[m] || 0) })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [summary?.revenueByMethod]
  );

  const openQueueDisplay = () => {
    const activeId = localStorage.getItem("milik_active_company_id");
    if (!activeId) return;
    window.open(`/display/carwash/${activeId}`, "_blank", "noopener,noreferrer");
  };

  return (
    <CarWashShell showToolbar={false}>
      <ListToolbar className="mb-1.5">
        <span className="shrink-0 text-sm font-extrabold text-slate-900">Daily Operations</span>
        <ListToolbar.Divider />
        {/* Date stepper */}
        <div className="flex h-[22px] items-center divide-x divide-slate-300 border border-slate-300 bg-white shrink-0">
          <button
            type="button"
            onClick={() => stepDay(-1)}
            className="flex h-full w-5 items-center justify-center text-slate-500 hover:bg-slate-100"
            title="Previous day"
          >
            ‹
          </button>
          <button
            type="button"
            onClick={() => dateInputRef.current?.showPicker()}
            className="relative flex h-full items-center px-2 text-[10px] font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            title="Pick a date"
          >
            {dateLabel}
            <input
              ref={dateInputRef}
              type="date"
              value={date}
              onChange={(e) => changeDate(e.target.value)}
              className="pointer-events-none absolute inset-0 h-0 w-0 opacity-0"
              tabIndex={-1}
            />
          </button>
          <button
            type="button"
            onClick={() => stepDay(1)}
            className="flex h-full w-5 items-center justify-center text-slate-500 hover:bg-slate-100"
            title="Next day"
          >
            ›
          </button>
        </div>
        {/* Today reset — only shown when not on today */}
        {date !== today && (
          <ListToolbar.Button variant="outline" onClick={resetToday}>Today</ListToolbar.Button>
        )}
        <ListToolbar.Button variant="outline" onClick={() => queryClient.invalidateQueries({ queryKey: ["cw-dashboard", date] })}>
          <FaRedoAlt size={9} className={loading ? "animate-spin" : ""} /> Refresh
        </ListToolbar.Button>
        <ListToolbar.Button icon={FaTv} variant="outline" onClick={openQueueDisplay} title="Open customer queue display screen">Queue Display</ListToolbar.Button>
        <ListToolbar.Divider />
        <ListToolbar.Button icon={FaPlus} variant="accent" onClick={() => navigate("/carwash/jobs/new")}>New Job</ListToolbar.Button>
      </ListToolbar>

      <div className="flex-1 min-h-0 overflow-y-auto xl:flex xl:flex-col xl:overflow-hidden">
      {/* ── Stat cards ─────────────────────────────────────────────────────── */}
      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 xl:grid-cols-5">
        <StatCard compact label={date === today ? "Today Jobs" : "Jobs"} value={summary?.jobsCount ?? summary?.todayJobsCount ?? 0} icon={FaCar} tone="green" />
        <StatCard compact label="In the Shop"  value={activeQueue}                  icon={FaClock}         tone="orange" sub={activeQueue > 0 ? "waiting · washing · drying · ready" : "all clear"} />
        <StatCard compact label={date === today ? "Today Revenue" : "Revenue"} value={formatMoney(totalRevenue)} icon={FaMoneyBillWave} tone="green" />
        <StatCard compact label="Cash"          value={formatMoney(cashTotal)}       icon={FaMoneyBillWave} tone="orange" />
        <StatCard compact label="M-Pesa"        value={formatMoney(mpesaTotal)}      icon={FaPhone}         tone="green" />
      </div>

      {/* ── Operations Queue ───────────────────────────────────────────────── */}
      <Card title="Operations Queue" className="mt-1.5" right={
        <>
          {hasPaymentSplit && paymentSplit.map(({ key, label, tone }) => (
            <button
              key={key}
              type="button"
              onClick={() => navigate(jobsLink({ paymentStatus: key }))}
              className={`inline-flex items-center gap-1 border px-1.5 py-px text-[9px] font-bold uppercase ${tone} hover:brightness-95`}
              title={`View ${label.toLowerCase()} jobs`}
            >
              {label} <span className="tabular-nums text-[10px] font-black">{paymentCounts[key] || 0}</span>
            </button>
          ))}
          <button
            type="button"
            onClick={() => navigate(jobsLink({ status: "cancelled" }))}
            className="inline-flex items-center gap-1 text-[9px] font-bold uppercase text-slate-400 hover:text-slate-600"
            title="View cancelled jobs"
          >
            <FaBan className="h-2.5 w-2.5" /> Cancelled <span className="tabular-nums text-[10px] font-black">{counts.cancelled || 0}</span>
          </button>
          <span className="text-[10px] font-bold text-slate-400">
            {activeQueue > 0 ? `${activeQueue} in the shop · ` : ""}{cardHeaderDate}
          </span>
        </>
      }>
        {/* stages, in the order a car goes through them */}
        <div className="grid grid-cols-2 sm:grid-cols-5">
          {queueStages.map(({ key, label, icon: Icon, ring, num, bg, hover }, index) => (
            <button
              key={key}
              type="button"
              onClick={() => navigate(jobsLink({ status: key }))}
              className={`group relative flex items-center justify-between gap-2 border-b border-slate-100 px-3 py-2 transition sm:border-b-0 ${index > 0 ? "sm:border-l" : ""} ${hover}`}
              title={`View ${label.toLowerCase()} jobs`}
            >
              <div className="flex items-center gap-2">
                <span className={`inline-flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full border-2 ${ring} ${bg}`}>
                  <Icon className={`h-3 w-3 ${num}`} />
                </span>
                <span className="text-[10px] font-bold uppercase tracking-wide text-slate-500">{label}</span>
              </div>
              <span className={`text-xl font-black leading-none tabular-nums ${counts[key] ? num : "text-slate-300"}`}>{counts[key] || 0}</span>
              {index < queueStages.length - 1 && (
                <FaChevronRight className="pointer-events-none absolute -right-1.5 top-1/2 z-10 hidden h-3 w-3 -translate-y-1/2 bg-white text-slate-300 sm:block" />
              )}
            </button>
          ))}
        </div>

      </Card>

      {/* ── Main two-column area ───────────────────────────────────────────── */}
      <div className="mt-1.5 grid grid-cols-1 items-start gap-1.5 xl:min-h-0 xl:flex-1 xl:grid-cols-[1fr_280px] xl:items-stretch">

        {/* Left: Today Jobs */}
        <Card
          className="xl:flex xl:min-h-0 xl:flex-col"
          title="Today Jobs"
          right={
            <button
              type="button"
              onClick={() => navigate("/carwash/jobs")}
              className="text-[10px] font-extrabold uppercase tracking-wide text-[#0B3B2E] hover:text-[#F85A00]"
            >
              View All →
            </button>
          }
        >
          {/* Mobile cards */}
          {jobsStale && <div className="xl:hidden"><TableProgressBar /></div>}
          <div className={`divide-y divide-slate-100 xl:hidden ${jobsStale ? STALE_BODY_CLASS : ""}`}>
            {jobsSpinner ? (
              <p className={`px-3 py-8 text-center text-xs font-semibold text-slate-400 ${jobsSpinnerVisible ? "" : "invisible"}`}><MilikLoader size="md" /></p>
            ) : shownJobs.length ? shownJobs.slice(0, 10).map((job) => (
              <div key={job._id} className="flex items-center justify-between gap-2 px-3 py-2.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-xs">
                    <span className="font-mono font-bold text-[#0B3B2E]">{job.jobNumber || "—"}</span>
                    <span className="font-extrabold text-slate-800">{job.plateNumber || "—"}</span>
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500">
                    {job.serviceName || "—"} · {fmt(job.createdAt)}
                  </div>
                </div>
                <div className="flex flex-shrink-0 flex-col items-end gap-1">
                  <span className={`border px-1.5 py-0.5 text-[9px] font-bold uppercase ${jobStatusBadge(job.status)}`}>
                    {job.status || "—"}
                  </span>
                  <span className="text-xs font-extrabold text-slate-900">{formatMoney(job.price)}</span>
                </div>
              </div>
            )) : (
              <p className="px-3 py-8 text-center text-xs font-semibold text-slate-400">
                No jobs recorded for this date.
              </p>
            )}
          </div>
          {/* Desktop table */}
          <div className="hidden overflow-auto xl:block xl:min-h-0 xl:flex-1">
            <table className="w-full min-w-[700px] text-xs">
              <thead className="sticky top-0 z-10">
                <tr className="bg-[#0B3B2E]">
                  <th className="px-3 py-2 text-left text-[10px] font-black uppercase tracking-widest text-white">Time</th>
                  <th className="px-3 py-2 text-left text-[10px] font-black uppercase tracking-widest text-white">Job No.</th>
                  <th className="px-3 py-2 text-left text-[10px] font-black uppercase tracking-widest text-white">Plate</th>
                  <th className="px-3 py-2 text-left text-[10px] font-black uppercase tracking-widest text-white">Service</th>
                  <th className="px-3 py-2 text-left text-[10px] font-black uppercase tracking-widest text-white">Staff</th>
                  <th className="px-3 py-2 text-left text-[10px] font-black uppercase tracking-widest text-white">Status</th>
                  <th className="px-3 py-2 text-left text-[10px] font-black uppercase tracking-widest text-white">Payment</th>
                  <th className="px-3 py-2 text-right text-[10px] font-black uppercase tracking-widest text-white">Price</th>
                </tr>
                {jobsStale && <TableProgressBar colSpan={8} />}
              </thead>
              <tbody className={jobsStale ? STALE_BODY_CLASS : undefined}>
                {jobsSpinner ? (
                  <tr><td colSpan={8} className={`px-3 py-10 text-center text-xs font-semibold text-slate-400 ${jobsSpinnerVisible ? "" : "invisible"}`}><MilikLoader size="md" /></td></tr>
                ) : shownJobs.length ? shownJobs.map((job) => (
                  <tr key={job._id} className="border-b border-slate-100 hover:bg-slate-50">
                    <td className="px-3 py-2 text-slate-400">{fmt(job.createdAt)}</td>
                    <td className="px-3 py-2 font-mono font-bold text-[#0B3B2E]">{job.jobNumber || "—"}</td>
                    <td className="px-3 py-2 font-extrabold text-slate-900">{job.plateNumber || "—"}</td>
                    <td className="px-3 py-2 text-slate-600">{job.serviceName || "—"}</td>
                    <td className="max-w-[160px] truncate px-3 py-2 text-slate-600">{staffNames(job)}</td>
                    <td className="px-3 py-2">
                      <span className={`border px-1.5 py-0.5 text-[9px] font-bold uppercase ${jobStatusBadge(job.status)}`}>
                        {job.status || "—"}
                      </span>
                    </td>
                    <td className="px-3 py-2">
                      <span className={`border px-1.5 py-0.5 text-[9px] font-bold uppercase ${payBadge(job.paymentStatus)}`}>
                        {job.paymentStatus || "unpaid"}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right font-bold text-slate-900">{formatMoney(job.price)}</td>
                  </tr>
                )) : (
                  <tr>
                    <td colSpan={8} className="px-3 py-10 text-center text-xs font-semibold text-slate-400">
                      No Car Wash jobs recorded for this date.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Card>

        {/* Right sidebar */}
        <div className="flex flex-col gap-1.5 xl:min-h-0 xl:overflow-y-auto">

          {/* Daily Summary */}
          <Card title="Daily Summary">
            <div className="divide-y divide-slate-100">
              {[
                { label: "Completed",     value: counts.done || 0,               note: "washed, paid and released", bold: true },
                { label: "In the Shop",   value: activeQueue,                    note: "waiting · washing · drying · ready", warn: activeQueue > 0 },
                ...(hasPaymentSplit ? [{ label: "Awaiting Payment", value: (paymentCounts.unpaid || 0) + (paymentCounts.partial || 0), note: "unpaid or part-paid jobs", warn: ((paymentCounts.unpaid || 0) + (paymentCounts.partial || 0)) > 0 }] : []),
                { label: "Cancelled",     value: counts.cancelled || 0,          note: "not counted in revenue",  muted: true },
                { label: "Payments",      value: summary?.paymentCount || 0,     note: "transactions recorded" },
                { label: "Non-Cash",      value: formatMoney(nonCash),           note: "M-Pesa · bank · card",   money: true },
              ].map(({ label, value, note, bold, warn, muted, money }) => (
                <div key={label} title={note} className="flex items-center justify-between gap-2 px-3 py-2.5">
                  <p className={`text-xs font-semibold ${muted ? "text-slate-400" : "text-slate-600"}`}>{label}</p>
                  <span className={`text-right font-extrabold tabular-nums ${
                    bold ? "text-emerald-700" :
                    warn ? "text-orange-600" :
                    muted ? "text-slate-400" :
                    money ? "text-[#0B3B2E]" :
                    "text-slate-900"
                  } text-xs`}>
                    {value}
                  </span>
                </div>
              ))}
            </div>
          </Card>

          {/* Payment Mix */}
          <Card title="Payment Mix">
            <div className="space-y-1 px-3 py-2">
              {paymentRows.map(({ method, label, amount }) => {
                const pct = totalRevenue > 0 ? Math.round((amount / totalRevenue) * 100) : 0;
                const { bar, text } = paymentColors[method] || paymentColors.other;
                return (
                  <div key={method}>
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-600">{label}</span>
                      <span className={`font-extrabold tabular-nums ${amount > 0 ? text : "text-slate-300"}`}>
                        {formatMoney(amount)}
                      </span>
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5">
                      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100">
                        <div className={`h-full rounded-full ${bar} transition-all`} style={{ width: `${pct}%` }} />
                      </div>
                      <span className="w-7 text-right text-[10px] font-bold text-slate-400">{pct}%</span>
                    </div>
                  </div>
                );
              })}
              {totalRevenue === 0 && (
                <p className="py-2 text-center text-[10px] text-slate-400">No revenue recorded yet.</p>
              )}
            </div>
          </Card>

          {/* Recent Payments */}
          <Card title="Recent Payments">
            <div className="divide-y divide-slate-100">
              {payments.length ? payments.map((p) => (
                <div key={p._id} className="flex items-center justify-between gap-2 px-3 py-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-xs">
                      <span className="font-bold uppercase text-slate-800">{p.method || "—"}</span>
                      {p.reference && <span className="truncate font-mono text-[10px] text-slate-400">{p.reference}</span>}
                    </div>
                    <p className="text-[10px] text-slate-400">
                      {fmt(p.paymentDate)}{p.job?.jobNumber ? ` · ${p.job.jobNumber}` : ""}
                    </p>
                  </div>
                  <span className="flex-shrink-0 text-sm font-extrabold tabular-nums text-[#0B3B2E]">
                    {formatMoney(p.amount)}
                  </span>
                </div>
              )) : (
                <p className="px-3 py-6 text-center text-[11px] font-semibold text-slate-400">
                  No payments recorded yet.
                </p>
              )}
            </div>
          </Card>

        </div>
      </div>
      </div>{/* end overflow-y-auto */}
    </CarWashShell>
  );
};

export default CarWashDashboard;
