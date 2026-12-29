import React, { useMemo, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { useSelector } from "react-redux";
import { useQuery } from "@tanstack/react-query";
import { Bar, BarChart, CartesianGrid, ReferenceArea, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { FaArrowDown, FaArrowUp, FaChartLine, FaCheckCircle, FaRedoAlt, FaUniversity } from "react-icons/fa";
import DashboardLayout from "../../components/Layout/DashboardLayout";
import DashboardCard, { DashboardLinkButton, DashboardStatCard } from "../../components/Dashboard/DashboardCard";
import { shortKES } from "../../components/Dashboard/dashboardUtils";
import { setTabCache, useTabState } from "../../hooks/useTabState";
import { getAccountsDashboard } from "../../redux/apiCalls";
import { selectCurrentCompany, selectCurrentUser } from "../../redux/selectors";
import { getDataVersion } from "../../utils/dataVersion";
import { formatMoney } from "../../utils/money";
import MilikLoader from "../../components/common/MilikLoader";

const PERIODS = [
  { key: "year", label: "This year" },
  { key: "month", label: "This month" },
  { key: "lastMonth", label: "Last month" },
];
const CHARTS = [
  {
    key: "profit", label: "Profit", net: "Profit", report: "/accounts/income-statement",
    series: [{ key: "income", name: "Income", color: "#0B3B2E" }, { key: "expenses", name: "Expenses", color: "#F85A00" }],
  },
  {
    key: "cash", label: "Cash", net: "Net change", report: "/accounts/cash-flow",
    series: [{ key: "cashIn", name: "Cash in", color: "#0B3B2E" }, { key: "cashOut", name: "Cash out", color: "#F85A00" }],
  },
];
const OWN_COLOR = "#12805C";
const HELD_COLORS = { landlords: "#F85A00", deposits: "#2563A8", sales: "#D29A0B", customers: "#8B5CC7", taxes: "#C2407A" };
const TODO_DOT = { bad: "bg-rose-600", warn: "bg-amber-500", info: "bg-slate-400" };
const TODO_TEXT = { bad: "text-rose-800", warn: "text-amber-800", info: "text-slate-800" };

const amount = (v) => `${v < 0 ? "-" : ""}${formatMoney(Math.abs(v || 0), 0)}`;
const plain = (v) => Math.round(v || 0).toLocaleString("en-KE");
const shortDate = (d) => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

const PANEL = "flex min-h-0 min-w-0 flex-col";
const SCROLL = "max-h-72 min-h-0 divide-y divide-slate-100 overflow-y-auto xl:max-h-none xl:flex-1";
const Note = ({ children }) => <p className="px-3 py-6 text-center text-xs font-semibold text-slate-400">{children}</p>;

const Switch = ({ options, value, onChange, label }) => (
  <div role="group" aria-label={label} className="flex border border-[#0B3B2E]/30">
    {options.map((o) => (
      <button
        key={o.key}
        type="button"
        aria-pressed={o.key === value}
        onClick={() => onChange(o.key)}
        className={`px-2 py-0.5 text-[10px] font-bold ${o.key === value ? "bg-[#0B3B2E] text-white" : "bg-white text-[#0B3B2E] hover:bg-[#F1F6F3]"}`}
      >
        {o.label}
      </button>
    ))}
  </div>
);

/** One line of a list: a label on the left, a figure on the right. `share` (0-1) draws a faint bar behind it. */
const Line = ({ label, note, noteClass = "text-slate-500", value, valueClass = "text-slate-900", color, share, hint, onClick }) => {
  const Tag = onClick ? "button" : "div";
  return (
    <Tag type={onClick ? "button" : undefined} onClick={onClick} title={hint} className={`relative flex w-full items-center gap-2 px-3 py-1 text-left text-[11px] 2xl:py-1.5 2xl:text-xs ${onClick ? "hover:bg-[#F1F6F3]" : ""}`}>
      {share > 0 && <span className="absolute inset-y-0.5 left-0 bg-[#12805C]/10" style={{ width: `${Math.min(100, share * 100)}%` }} />}
      {color && <span className="relative h-2.5 w-2.5 shrink-0" style={{ backgroundColor: color }} />}
      <span className="relative min-w-0 flex-1">
        <span className="block truncate font-bold text-slate-800" title={label}>{label}</span>
        {note && <span className={`block truncate text-[10px] ${noteClass}`}>{note}</span>}
      </span>
      <span className={`relative shrink-0 font-extrabold tabular-nums ${value < 0 ? "text-rose-700" : valueClass}`}>{plain(value)}</span>
    </Tag>
  );
};

const ChartTooltip = ({ active, payload, chart }) => {
  if (!active || !payload?.length) return null;
  const m = payload[0].payload;
  const [plus, minus] = chart.series;
  return (
    <div className="border border-slate-200 bg-white px-3 py-2 text-[10px] shadow-lg">
      <p className="mb-1 font-extrabold uppercase tracking-wide text-slate-700">{m.month} {m.key.slice(0, 4)}</p>
      {chart.series.map((s) => (
        <p key={s.key} className="flex items-center gap-2">
          <span className="h-2 w-2 shrink-0" style={{ backgroundColor: s.color }} />
          <span className="text-slate-500">{s.name}</span>
          <span className="ml-auto pl-3 font-bold text-slate-900">{amount(m[s.key])}</span>
        </p>
      ))}
      <p className="mt-1 flex border-t border-slate-100 pt-1">
        <span className="text-slate-500">{chart.net}</span>
        <span className="ml-auto pl-3 font-bold text-slate-900">{amount(m[plus.key] - m[minus.key])}</span>
      </p>
    </div>
  );
};

const AccountsDashboard = () => {
  const navigate = useNavigate();
  const businessId = useSelector(selectCurrentCompany)?._id || "";
  const userId = useSelector(selectCurrentUser)?._id || "";
  const [periodKey, setPeriod] = useTabState("/accounts/dashboard:period", "year");
  const [chartKey, setChart] = useTabState("/accounts/dashboard:chart", "profit");

  // After this user saves something, ask for fresh figures instead of the server's short-lived copy
  const version = getDataVersion();
  const forceRef = useRef(false);
  const { data, isFetching, isError, refetch } = useQuery({
    queryKey: ["acc-dashboard", businessId, userId, version],
    enabled: Boolean(businessId),
    staleTime: 60_000,
    placeholderData: (previous, query) => (query?.queryKey[1] === businessId && query?.queryKey[2] === userId ? previous : undefined),
    queryFn: () => {
      const refresh = forceRef.current || version > 0;
      forceRef.current = false;
      return getAccountsDashboard({ refresh });
    },
  });
  const refresh = () => { forceRef.current = true; refetch(); };

  const chart = CHARTS.find((c) => c.key === chartKey) || CHARTS[0];
  const period = data?.periods?.[periodKey];
  const periodLabel = PERIODS.find((p) => p.key === periodKey)?.label.toLowerCase();
  const cash = data?.cash;
  const cashParts = useMemo(
    () => (cash ? [{ key: "own", label: "The company's own", amount: cash.own, color: OWN_COLOR }, ...cash.held.map((h) => ({ ...h, color: HELD_COLORS[h.key] }))] : []),
    [cash],
  );
  const shaded = useMemo(
    () => (period ? data.months.filter((m) => m.endDate >= period.startDate && m.startDate <= period.endDate) : []),
    [data, period],
  );

  const go = (row) => row.to && (() => navigate(row.to, { state: { listFilters: row.listFilters } }));
  const openReport = (route, { startDate, endDate }) => {
    setTabCache(`${route}:filters`, { startDate, endDate, propertyId: "" });
    navigate(route);
  };
  const openAccount = (id, drill) => navigate(`/accounts/chart-of-accounts/${id}/activity`, { state: drill });
  const today = () => ({ trialBalanceDrillDown: { endDate: data.months.at(-1).endDate } });

  const todo = (
    <DashboardCard
      title="To do"
      className={PANEL}
      right={
        <button type="button" onClick={refresh} disabled={isFetching} title="Refresh figures" aria-label="Refresh figures" className="text-[11px] text-[#0B3B2E] hover:text-[#F85A00] disabled:opacity-40">
          <FaRedoAlt className={isFetching ? "animate-spin" : ""} />
        </button>
      }
    >
      <div className={SCROLL}>
        {!data && <Note><MilikLoader size="md" /></Note>}
        {data?.todo.length === 0 && (
          <p className="flex items-center gap-2 px-3 py-3 text-[11px] font-bold text-emerald-700"><FaCheckCircle className="shrink-0" /> All clear. Nothing is waiting.</p>
        )}
        {data?.todo.map((item) => (
          <button key={item.text} type="button" onClick={go(item)} className="flex w-full items-start gap-2 px-3 py-1.5 text-left text-[11px] hover:bg-[#F1F6F3] 2xl:py-2 2xl:text-xs">
            <span className={`mt-1 h-2 w-2 shrink-0 ${TODO_DOT[item.tone]}`} />
            <span className="min-w-0">
              <span className={`block font-bold leading-tight ${TODO_TEXT[item.tone]}`}>{item.text}</span>
              {item.hint && <span className="block text-[10px] text-slate-500">{item.hint}</span>}
            </span>
          </button>
        ))}
      </div>
    </DashboardCard>
  );

  const largest = (title, rows, total) => (
    <DashboardCard title={`${title} · ${periodLabel}`} className={PANEL} right={<span className="text-[11px] font-extrabold tabular-nums text-[#0B3B2E]">{period ? plain(total) : ""}</span>}>
      <div className={SCROLL}>
        {!period && <Note><MilikLoader size="md" /></Note>}
        {period && rows.length === 0 && <Note>Nothing recorded {periodLabel}.</Note>}
        {period && rows.map((row) => (
          <Line
            key={row._id || "rest"}
            label={row.name}
            value={row.amount}
            share={rows[0].amount > 0 ? row.amount / rows[0].amount : 0}
            onClick={row._id ? () => openAccount(row._id, { incomeStatementDrillDown: { startDate: period.startDate, endDate: period.endDate } }) : () => openReport("/accounts/income-statement", period)}
          />
        ))}
      </div>
    </DashboardCard>
  );

  const owed = (title, group, field) => (
    <>
      <p className="flex justify-between bg-slate-50 px-3 py-1 text-[10px] font-black uppercase tracking-wide text-slate-600">
        <span>{title}</span><span className="tabular-nums">{plain(group.total)}</span>
      </p>
      {group.rows.length === 0 && <p className="px-3 py-1.5 text-[11px] text-slate-500">Nothing outstanding</p>}
      {group.rows.map((row) => (
        <Line
          key={row.label}
          label={row.label}
          value={row[field]}
          hint={row.hint}
          note={row.overdue > 0 ? `${plain(row.overdue)} overdue` : row.dueDate ? `Due ${shortDate(row.dueDate)}` : ""}
          noteClass={row.overdue > 0 ? "font-semibold text-rose-700" : undefined}
          onClick={go(row)}
        />
      ))}
    </>
  );

  const change = period && period.previousNet !== null ? period.net - period.previousNet : null;
  const overdueNote = (group) => (!group ? "" : group.overdue > 0 ? `${amount(group.overdue)} overdue` : "Nothing overdue");

  return (
    <DashboardLayout lockContentScroll>
      {/* Fits one screen on desktop: long lists scroll inside their own panel. Smaller screens scroll the page. */}
      <div className="flex h-full flex-col gap-1.5 overflow-y-auto overflow-x-hidden bg-[#EEF3F0] p-2 xl:overflow-hidden">
        {isError && (
          <div role="alert" className="flex shrink-0 items-center justify-between border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700">
            Couldn't load the dashboard{data ? ". Showing the last figures loaded." : "."}
            <button type="button" onClick={refresh} className="underline">Try again</button>
          </div>
        )}

        {data?.restricted ? (
          <>
            <p className="shrink-0 border border-slate-200 bg-white px-3 py-2 text-xs text-slate-600">Figures are shown to people with access to financial reports.</p>
            {todo}
          </>
        ) : (
          <>
            <div className="grid shrink-0 grid-cols-2 gap-1.5 lg:grid-cols-4">
              <DashboardStatCard
                compact label="Cash & bank" icon={FaUniversity} value={cash ? amount(cash.total) : "…"} tone={cash?.own < 0 ? "red" : "green"}
                sub={cash && (cash.own < 0 ? `${amount(-cash.own)} short of what you hold for others` : cash.heldTotal ? `${amount(cash.own)} is the company's own` : "All of it is the company's own")}
                onClick={() => navigate("/accounts/cash-flow")}
              />
              <DashboardStatCard
                compact label={`${period?.net < 0 ? "Loss" : "Profit"} · ${periodLabel}`} icon={FaChartLine} value={period ? amount(Math.abs(period.net)) : "…"} tone={period?.net < 0 ? "red" : "green"}
                sub={period && (change === null ? "No earlier figures to compare" : change === 0 ? `Same as ${period.versus}` : `${amount(Math.abs(change))} ${change > 0 ? "more" : "less"} than ${period.versus}`)}
                onClick={period && (() => openReport("/accounts/income-statement", period))}
              />
              <DashboardStatCard compact label="To collect" icon={FaArrowDown} value={data ? amount(data.toCollect.total) : "…"} tone="orange" sub={overdueNote(data?.toCollect)} />
              <DashboardStatCard compact label="To pay" icon={FaArrowUp} value={data ? amount(data.toPay.total) : "…"} tone="slate" sub={overdueNote(data?.toPay)} />
            </div>

            <div className="grid gap-1.5 xl:min-h-0 xl:flex-[11] xl:grid-cols-4">
              <DashboardCard
                title="Last 12 months"
                className={`${PANEL} xl:col-span-2`}
                right={
                  <>
                    {chart.series.map((s) => (
                      <span key={s.key} className="hidden items-center gap-1 text-[10px] font-bold text-slate-600 sm:flex">
                        <span className="h-2 w-2" style={{ backgroundColor: s.color }} />{s.name}
                      </span>
                    ))}
                    <Switch label="Graph" options={CHARTS} value={chart.key} onChange={setChart} />
                    <Switch label="Period" options={PERIODS} value={periodKey} onChange={setPeriod} />
                  </>
                }
              >
                <div className="h-48 min-h-[96px] px-2 pt-2 xl:h-auto xl:flex-1">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={data?.months || []}
                      barCategoryGap="30%"
                      barGap={2}
                      className="cursor-pointer [&_g]:outline-none"
                      onClick={(state) => {
                        const month = data?.months[Number(state?.activeTooltipIndex ?? NaN)];
                        if (month) openReport(chart.report, month);
                      }}
                    >
                      <CartesianGrid stroke="#f1f5f9" vertical={false} />
                      {/* the months counted in the figures above and below */}
                      {shaded.length > 0 && shaded.length < data.months.length && <ReferenceArea x1={shaded[0].key} x2={shaded.at(-1).key} fill="#0B3B2E" fillOpacity={0.05} />}
                      <XAxis dataKey="key" tickFormatter={(key) => data?.months.find((m) => m.key === key)?.month || ""} tick={{ fontSize: 10, fill: "#64748b" }} axisLine={{ stroke: "#cbd5e1" }} tickLine={false} height={20} interval={0} />
                      <YAxis tickFormatter={shortKES} tick={{ fontSize: 10, fill: "#64748b" }} axisLine={false} tickLine={false} width={40} />
                      <Tooltip content={<ChartTooltip chart={chart} />} cursor={{ fill: "#0B3B2E", fillOpacity: 0.025 }} />
                      {chart.series.map((s) => <Bar key={s.key} dataKey={s.key} name={s.name} fill={s.color} maxBarSize={24} isAnimationActive={false} />)}
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </DashboardCard>

              <DashboardCard title="Whose cash is it?" className={PANEL}>
                {cash && cash.total > 0 && (
                  <div className="flex h-5 shrink-0 gap-0.5 px-3 pt-2" aria-hidden="true">
                    {cashParts.filter((p) => p.amount > 0).map((p) => <span key={p.key} className="min-w-[3px]" style={{ flex: p.amount, backgroundColor: p.color }} />)}
                  </div>
                )}
                <div className={`${SCROLL} pt-1`}>
                  {!cash && <Note><MilikLoader size="md" /></Note>}
                  {cashParts.map((p) => <Line key={p.key} label={p.label} value={p.amount} color={p.color} hint={p.hint} />)}
                </div>
              </DashboardCard>

              {todo}
            </div>

            <div className="grid gap-1.5 sm:grid-cols-2 xl:min-h-0 xl:flex-[10] xl:grid-cols-4">
              {largest("Top income", period?.topIncome, period?.income)}
              {largest("Top expenses", period?.topExpenses, period?.expenses)}
              <DashboardCard title="To collect & to pay" className={PANEL}>
                <div className={SCROLL}>
                  {!data && <Note><MilikLoader size="md" /></Note>}
                  {data && owed("To collect", data.toCollect, "total")}
                  {data && owed("To pay", data.toPay, "amount")}
                </div>
              </DashboardCard>
              <DashboardCard title="Cash & bank accounts" className={PANEL} right={<DashboardLinkButton onClick={() => navigate("/accounts/bank-reconciliation")}>Reconcile →</DashboardLinkButton>}>
                <div className={SCROLL}>
                  {!cash && <Note><MilikLoader size="md" /></Note>}
                  {cash?.accounts.length === 0 && <Note>No cash or bank accounts yet.</Note>}
                  {cash?.accounts.map((a) => (
                    <Line
                      key={a._id}
                      label={a.name}
                      note={a.reconciledTo ? `Reconciled to ${shortDate(a.reconciledTo)}` : "Never reconciled"}
                      value={a.balance}
                      onClick={() => openAccount(a._id, today())}
                    />
                  ))}
                </div>
              </DashboardCard>
            </div>
          </>
        )}
      </div>
    </DashboardLayout>
  );
};

export default AccountsDashboard;
