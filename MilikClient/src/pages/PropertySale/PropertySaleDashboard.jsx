// Property Sales dashboard — same shape as the PMS dashboard: a row of headline figures, a Sales &
// Collections panel with a month/year picker and chart, projects, and a right-hand column for what
// needs attention, inventory and the agents. Data: /sale/reports/overview (+ the existing dashboard
// stats for leads and recent deals, and the overdue instalment list).
import React, { useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { useSelector } from "react-redux";
import { useQuery } from "@tanstack/react-query";
import { Bar, BarChart, CartesianGrid, ReferenceArea, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import {
  FaBuilding, FaChartLine, FaExclamationTriangle, FaHandshake, FaMoneyBillWave, FaRedoAlt, FaTag, FaUserFriends, FaFileInvoice } from "react-icons/fa";
import { saleApi } from "../../services/propertySaleApi";
import PropertySaleShell from "./PropertySaleShell";
import { useTerms } from "../../hooks/useTerm";
import { useTabState } from "../../hooks/useTabState";
import AppSelect from "../../components/common/AppSelect";
import DashboardCard, { DashboardStatCard, DashboardLinkButton } from "../../components/Dashboard/DashboardCard";
import { MONTHS, fmtKES, fullKES, shortKES } from "../../components/Dashboard/dashboardUtils";
import TargetBar from "./TargetBar";
import SaleProjectFilter from "./SaleProjectFilter";
import { projectParam } from "../../services/propertySaleApi";
import useSaleFormOptions from "../../hooks/useSaleFormOptions";

// Like with like: what the company expects to collect vs what it has. On deposit-only deals that is
// the deposit (expected in the month signed, collected as confirmed) — never the full price.
const SERIES = [
  { key: "expected", name: "Expected", color: "#F85A00" },
  { key: "collected", name: "Collected", color: "#0B3B2E" },
];
const MONTH_OPTIONS = MONTHS.map((label, value) => ({ value, label }));
const Money = ({ value }) => <span title={fullKES(value)}>{fmtKES(value)}</span>;
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const monthRange = (year, month) => ({ dateFrom: iso(new Date(year, month, 1)), dateTo: iso(new Date(year, month + 1, 0)) });
const pct = (part, whole) => (whole > 0 ? Math.min(100, Math.max(0, (part / whole) * 100)) : null);

const ChartTooltip = ({ active, payload, year }) => {
  if (!active || !payload?.length) return null;
  const row = payload[0].payload;
  return (
    <div className="border border-slate-200 bg-white px-3 py-2 text-[10px] shadow-lg">
      <p className="mb-1 font-extrabold uppercase tracking-wide text-slate-700">{row.month} {year}</p>
      {payload.map((entry) => (
        <div key={entry.dataKey} className="flex items-center gap-2">
          <span className="h-2 w-2 shrink-0" style={{ backgroundColor: entry.color }} />
          <span className="text-slate-500">{entry.name}</span>
          <span className="ml-auto font-bold text-slate-900">{fullKES(entry.value)}</span>
        </div>
      ))}
      {row.salesValue > 0 && <p className="mt-1 text-slate-500">Sales signed: <b className="text-slate-800">{fullKES(row.salesValue)}</b></p>}
    </div>
  );
};

/** One-line row: label (+ muted note) on the left, figure on the right; whole row clickable when `onClick` is set. */
const Row = ({ label, note, value, tone, onClick }) => {
  const Tag = onClick ? "button" : "div";
  return (
    <Tag
      type={onClick ? "button" : undefined}
      onClick={onClick}
      className={`flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left ${onClick ? "hover:bg-[#EBF5EF]" : ""}`}
    >
      <span className="min-w-0 truncate text-xs font-bold text-slate-700" title={typeof label === "string" ? `${label}${note ? ` · ${note}` : ""}` : undefined}>
        {label}{note ? <span className="ml-1 font-normal text-slate-400">· {note}</span> : null}
      </span>
      <span className={`shrink-0 text-right text-sm font-extrabold tabular-nums ${tone === "bad" ? "text-red-700" : tone === "warn" ? "text-amber-700" : tone === "good" ? "text-emerald-700" : "text-slate-900"}`}>
        {value}
      </span>
    </Tag>
  );
};

const PropertySaleDashboard = () => {
  const T = useTerms("saleListing", "saleListings", "saleBuyer", "saleBuyers", "saleAgent", "saleAgents", "saleOffers", "saleDeal", "saleDeals", "saleLeads");
  const navigate = useNavigate();
  const biz = useSelector((s) => s.company?.currentCompany?._id);
  // Every figure opens the list behind it, already filtered to exactly what it counts (the list
  // applies state.listFilters on arrival — useArrivalFilters)
  const go = (route, tabTitle, listFilters) => () =>
    navigate(route, (tabTitle || listFilters) ? { state: { ...(tabTitle ? { tabTitle } : {}), ...(listFilters ? { listFilters } : {}) } } : undefined);

  // null = the current year / month
  const [year, setYear] = useTabState("/sale/dashboard:year", null);
  const [pickedMonth, setMonth] = useTabState("/sale/dashboard:month", null);
  const [projectFilter, setProjectFilter] = useTabState("/sale/dashboard:project", "");

  const overviewQ = useQuery({
    queryKey: ["sale-overview", biz, year || "current", projectFilter],
    queryFn: () => saleApi.getSalesOverview({ ...(year ? { year } : {}), ...projectParam(projectFilter) }),
    placeholderData: (prev) => prev,
    staleTime: 60_000,
    enabled: !!biz,
  });
  const { data: stats } = useQuery({
    queryKey: ["sale-dashboard", biz, projectFilter],
    queryFn: () => saleApi.getDashboardStats(projectParam(projectFilter)),
    placeholderData: (prev) => prev,
    staleTime: 60_000,
    enabled: !!biz,
  });
  const { data: overdueList } = useQuery({
    queryKey: ["sale-overdue-schedule", biz],
    queryFn: () => saleApi.getOverdueSchedule({ limit: 4 }),
    staleTime: 5 * 60_000,
    enabled: !!biz,
  });

  const { saleSettings } = useSaleFormOptions(biz);
  const targets = saleSettings?.salesTargets || {};

  const o = overviewQ.data;
  const loading = !o;
  const month = pickedMonth ?? o?.currentMonth ?? new Date().getMonth();
  const m = o?.months?.[month] || { salesValue: 0, salesCount: 0, collected: 0, due: 0, expected: 0 };
  const money = o?.money || {};
  const inv = o?.inventory || {};
  const leads = stats?.leads || {};
  const recentDeals = stats?.recentDeals || [];
  const overdueItems = overdueList?.data || [];
  const v = (x) => (loading ? "…" : x);

  const chartData = useMemo(
    () => MONTHS.map((label, i) => ({ month: label, ...(o?.months?.[i] || { salesValue: 0, collected: 0, due: 0, expected: 0 }) })),
    [o],
  );
  const yearOptions = useMemo(() => {
    if (!o) return [];
    return Array.from({ length: o.currentYear - o.firstYear + 1 }, (_, i) => ({ value: o.currentYear - i, label: String(o.currentYear - i) }));
  }, [o]);
  const yearSales = useMemo(() => (o?.months || []).reduce((t, r) => t + r.salesValue, 0), [o]);

  // every project, then the properties in none, so the table adds up to the cards
  const projectRows = useMemo(() => {
    const rows = [...(o?.projects || [])];
    if (o?.otherProperties?.units) rows.push({ ...o.otherProperties, _id: null, name: `Other ${T.saleListings.toLowerCase()} (no project)` });
    return rows;
  }, [o, T.saleListings]);
  const projectTotals = useMemo(
    () => projectRows.reduce((t, p) => ({ units: t.units + p.units, sold: t.sold + p.sold, salesValue: t.salesValue + p.salesValue, collected: t.collected + p.collected }), { units: 0, sold: 0, salesValue: 0, collected: 0 }),
    [projectRows],
  );

  const hasDepositOnly = (money.depositOnlyDeals || 0) > 0;
  const collectedPct = pct(money.collected, money.expected);
  const monthRate = pct(m.collected, m.expected);
  const period = `${MONTHS[month]} ${o?.year ?? ""}`;

  const cards = [
    { label: `Available ${T.saleListings}`, value: v(inv.available?.count ?? 0), sub: loading ? "" : `${fmtKES(inv.available?.value)} stock value`, icon: FaBuilding, onClick: go("/sale/listings", `Available ${T.saleListings}`, { status: "available" }) },
    { label: `Active ${T.saleDeals}`, value: v(o?.deals?.active?.count ?? 0), sub: loading ? "" : `${fmtKES(o?.deals?.active?.value)} under contract`, icon: FaHandshake, onClick: go("/sale/deals", `Active ${T.saleDeals}`, { status: "active" }) },
    { label: "Invoiced to date · all time", value: v(<Money value={money.invoiced} />), sub: loading ? "" : `${fmtKES(Math.max(0, (money.invoiced || 0) - (money.collected || 0)))} of it unpaid`, icon: FaFileInvoice, tone: "slate", onClick: go("/sale/schedule", "Instalments due to date", { dateTo: iso(new Date()) }) },
    { label: "Collected from buyers · all time", value: v(<Money value={money.collected} />), sub: loading ? "" : collectedPct === null ? "Nothing expected yet" : `${collectedPct.toFixed(0)}% of ${fmtKES(money.expected)} expected`, icon: FaMoneyBillWave, tone: "orange", onClick: go("/sale/payments", "Payments received", { status: "paid" }) },
    { label: "Owed by buyers · all time", value: v(<Money value={money.owed} />), sub: loading ? "" : money.overdueAmount > 0 ? `${fmtKES(money.overdueAmount)} overdue` : hasDepositOnly && money.depositsPending > 0 ? `${money.depositsPending} deposit(s) not yet confirmed` : "Nothing overdue", icon: FaExclamationTriangle, tone: money.overdueAmount > 0 ? "red" : "slate", onClick: go("/sale/schedule", "Instalments still owed", { status: "upcoming,overdue" }) },
    { label: "Commissions payable", value: v(<Money value={o?.commissions?.payable} />), sub: loading ? "" : `${fmtKES(o?.commissions?.paid)} paid out`, icon: FaChartLine, onClick: go("/sale/commissions", "Commissions payable", { status: "pending,approved" }) },
    { label: `Open ${T.saleOffers}`, value: v(o?.offers?.count ?? 0), sub: loading ? "" : `${fmtKES(o?.offers?.value)} on the table`, icon: FaTag, tone: "slate", onClick: go("/sale/offers", `Open ${T.saleOffers}`, { status: "pending,negotiating" }) },
  ];

  const yearNow = o?.year ?? new Date().getFullYear();
  const monthFilter = monthRange(yearNow, month);
  const today = new Date();
  const next30 = { dateFrom: iso(today), dateTo: iso(new Date(today.getFullYear(), today.getMonth(), today.getDate() + 30)) };
  const figures = [
    { label: "Sales signed", onClick: go("/sale/deals", `${T.saleDeals} signed · ${period}`, monthFilter), value: m.salesValue, note: `${m.salesCount} ${m.salesCount === 1 ? T.saleDeal.toLowerCase() : T.saleDeals.toLowerCase()}`, hint: "Agreed price of deals signed this month (cancelled excluded)." },
    { label: "Expected", onClick: go("/sale/schedule", `Due · ${period}`, monthFilter), value: m.expected, hint: hasDepositOnly ? "Instalments due this month, plus the deposit on deposit-only deals signed this month." : "Instalments falling due this month, paid or not." },
    { label: "Collected", onClick: go("/sale/payments", `Payments · ${period}`, { status: "paid", ...monthFilter }), value: m.collected, hint: hasDepositOnly ? "Buyer payments received this month, plus deposits confirmed on deposit-only deals." : "Buyer payments received this month." },
    {
      label: "Collection rate", onClick: go(`/sale/reports/monthly/${yearNow}/${month + 1}`, period), text: monthRate === null ? "—" : `${monthRate.toFixed(0)}%`,
      cls: monthRate === null ? "" : monthRate >= 80 ? "text-emerald-700" : monthRate >= 50 ? "text-amber-700" : "text-red-700",
      hint: "Collected ÷ Expected, this month.",
    },
    { label: "Overdue (all time)", onClick: go("/sale/schedule", "Overdue instalments", { status: "overdue" }), value: money.overdueAmount, cls: money.overdueAmount > 0 ? "text-red-700" : "", hint: "Unpaid instalments past their due date." },
    { label: "Due next 30 days", onClick: go("/sale/schedule", "Due in the next 30 days", { status: "upcoming", ...next30 }), value: money.next30Amount, hint: `${money.next30Count || 0} instalment(s) falling due in the next 30 days.` },
  ];

  const inventoryRows = [
    { key: "available", label: "Available", tone: "good", status: "available" },
    { key: "reserved", label: "Reserved", status: "reserved" },
    { key: "underContract", label: "Under contract", status: "under_contract" },
    { key: "sold", label: "Sold", status: "sold" },
    { key: "blocked", label: "Blocked", status: "blocked" },
  ];

  const attention = [
    money.overdueCount > 0 && { label: "Overdue instalments", note: fmtKES(money.overdueAmount), value: money.overdueCount, tone: "bad", open: go("/sale/schedule", "Overdue instalments", { status: "overdue" }) },
    money.next30Count > 0 && { label: "Due in the next 30 days", note: fmtKES(money.next30Amount), value: money.next30Count, tone: "warn", open: go("/sale/schedule", "Due in the next 30 days", { status: "upcoming", ...next30 }) },
    money.closedNoPayments > 0 && { label: `Closed ${T.saleDeals.toLowerCase()} with no payments recorded`, note: fmtKES(money.closedNoPaymentsValue), value: money.closedNoPayments, tone: "warn", open: go("/sale/deals", `Closed ${T.saleDeals}`, { status: "closed" }) },
    hasDepositOnly && money.depositsPending > 0 && { label: "Deposits not yet confirmed", note: fmtKES(money.depositsPendingAmount), value: money.depositsPending, tone: "warn", open: go("/sale/reports/deposits-pending", "Deposits pending") },
    o?.commissions?.agencyReceivable > 0 && { label: "Agency commission not yet received", note: fmtKES(o.commissions.agencyReceivable), value: o.commissions.agencyReceivableCount, open: go("/sale/reports/commission-receivable", "Commission receivable") },
    leads.overdue > 0 && { label: "Follow-ups overdue", note: T.saleLeads.toLowerCase(), value: leads.overdue, tone: "warn", open: go("/sale/crm/leads", T.saleLeads) },
    o?.offers?.count > 0 && { label: `${T.saleOffers} awaiting a decision`, note: fmtKES(o.offers.value), value: o.offers.count, open: go("/sale/offers", `Open ${T.saleOffers}`, { status: "pending,negotiating" }) },
  ].filter(Boolean);

  return (
    <PropertySaleShell>
      {/* Fits one screen on desktop: long lists scroll inside their own panel. Smaller screens scroll the page. */}
      <div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto overflow-x-hidden xl:overflow-hidden">
        {overviewQ.isError && (
          <div role="alert" className="flex shrink-0 items-center justify-between border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700">
            Couldn't load the dashboard.
            <button type="button" onClick={() => overviewQ.refetch()} className="underline">Try again</button>
          </div>
        )}

        {/* ── Headline figures ── */}
        <div className="grid shrink-0 grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-flow-col lg:auto-cols-fr lg:grid-cols-none">
          {cards.map((c) => <DashboardStatCard key={c.label} compact {...c} />)}
        </div>

        <div className="grid gap-1.5 xl:min-h-0 xl:flex-1 xl:grid-cols-[minmax(0,1fr)_330px]">
          {/* ── Left ── */}
          <div className="flex min-h-0 min-w-0 flex-col gap-1.5">
            <DashboardCard
              title="Sales & Collections"
              className="flex min-h-0 flex-col xl:flex-[11]"
              right={
                <>
                  {SERIES.map((s) => (
                    <span key={s.key} className="hidden items-center gap-1 text-[10px] font-bold text-slate-600 sm:flex">
                      <span className="h-2 w-2" style={{ backgroundColor: s.color }} />{s.name}
                    </span>
                  ))}
                  <SaleProjectFilter value={projectFilter} onChange={setProjectFilter} />
                  <AppSelect value={month} onChange={(val) => setMonth(Number(val))} options={MONTH_OPTIONS} compact />
                  <AppSelect value={o?.year} onChange={(val) => setYear(Number(val))} options={yearOptions} compact />
                  <button
                    type="button"
                    onClick={() => overviewQ.refetch()}
                    disabled={overviewQ.isFetching}
                    title="Refresh figures"
                    aria-label="Refresh figures"
                    className="text-[11px] text-[#0B3B2E] hover:text-[#F85A00] disabled:opacity-40"
                  >
                    <FaRedoAlt className={overviewQ.isFetching ? "animate-spin" : ""} />
                  </button>
                </>
              }
            >
              <div className="grid shrink-0 grid-cols-2 gap-px border-b border-slate-200 bg-slate-200 sm:grid-cols-3 lg:grid-cols-6">
                {figures.map((f) => (
                  <button
                    type="button"
                    key={f.label}
                    onClick={f.onClick}
                    className="min-w-0 bg-white px-3 py-1 text-left hover:bg-[#EBF5EF]"
                    title={`${f.text ? f.hint : `${fullKES(f.value)}\n${f.hint}`}\nClick to open the list.`}
                  >
                    <p className="truncate text-[10px] font-semibold text-slate-500">
                      {f.label}{["Sales signed", "Expected", "Collected", "Collection rate"].includes(f.label) ? <span className="text-slate-400"> · {period}</span> : null}
                    </p>
                    <p className={`text-sm font-extrabold tabular-nums ${f.cls || "text-slate-900"}`}>
                      {loading ? "…" : f.text || fmtKES(f.value)}
                      {f.note && !loading ? <span className="ml-1 text-[10px] font-semibold text-slate-400">{f.note}</span> : null}
                    </p>
                  </button>
                ))}
              </div>
              {(targets.monthlyRevenue > 0 || targets.annualRevenue > 0) && (
                <div className="flex shrink-0 flex-wrap gap-4 border-b border-slate-100 px-3 py-1.5">
                  {targets.monthlyRevenue > 0 && <TargetBar label={`Sales ${period} vs target`} actual={m.salesValue} target={targets.monthlyRevenue} format={fmtKES} />}
                  {targets.annualRevenue > 0 && <TargetBar label={`Sales ${o?.year ?? ""} vs target`} actual={yearSales} target={targets.annualRevenue} format={fmtKES} />}
                </div>
              )}
              <div className="h-52 min-h-[110px] px-2 pt-2 xl:h-auto xl:flex-1">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={chartData}
                    barCategoryGap="30%"
                    barGap={2}
                    className="cursor-pointer [&_g]:outline-none"
                    onClick={(state) => {
                      const index = Number(state?.activeTooltipIndex ?? NaN);
                      if (index >= 0) setMonth(index);
                    }}
                  >
                    <CartesianGrid stroke="#f1f5f9" vertical={false} />
                    <ReferenceArea x1={MONTHS[month]} x2={MONTHS[month]} fill="#0B3B2E" fillOpacity={0.07} />
                    <XAxis dataKey="month" tick={{ fontSize: 10, fill: "#64748b" }} axisLine={{ stroke: "#cbd5e1" }} tickLine={false} height={20} />
                    <YAxis tickFormatter={shortKES} tick={{ fontSize: 10, fill: "#64748b" }} axisLine={false} tickLine={false} width={44} />
                    <Tooltip content={<ChartTooltip year={o?.year} />} cursor={{ fill: "#0B3B2E", fillOpacity: 0.025 }} />
                    {SERIES.map((s) => <Bar key={s.key} dataKey={s.key} name={s.name} fill={s.color} maxBarSize={24} isAnimationActive={false} />)}
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </DashboardCard>

            {/* ── Projects ── */}
            <DashboardCard
              title="Projects"
              className="flex min-h-0 flex-col xl:flex-[9]"
              right={<DashboardLinkButton onClick={go("/sale/projects", "Projects")} />}
            >
              <div className="min-h-0 flex-1 overflow-auto">
                <table className="w-full min-w-[640px] border-collapse text-xs">
                  <thead className="sticky top-0 z-10">
                    <tr className="bg-[#0B3B2E] text-white">
                      {[["Project", "left"], ["Units", "right"], ["Sold", "left"], ["Sales value", "right"], ["Collected", "right"]].map(([h, a]) => (
                        <th key={h} className={`px-3 py-1.5 text-[10px] font-black uppercase tracking-widest text-${a}`}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {projectRows.map((p, i) => {
                      const soldPct = pct(p.sold, p.units) ?? 0;
                      const collPct = pct(p.collected, p.expected || p.salesValue);
                      return (
                        <tr
                          key={p._id || "other"}
                          onClick={p._id ? go(`/sale/projects/${p._id}`, p.name) : go("/sale/listings", `Standalone ${T.saleListings}`, { scope: "none" })}
                          title={p._id ? "Open this project" : `${T.saleListings} that are not in any project`}
                          className={`cursor-pointer border-b border-slate-100 hover:bg-[#EBF5EF] ${p._id ? (i % 2 ? "bg-slate-50/50" : "bg-white") : "bg-slate-50 italic"}`}
                        >
                          <td className="max-w-[240px] truncate px-3 py-1.5 font-semibold text-slate-900" title={p.depositOnly ? "Deposit-only: collected is the deposits confirmed" : undefined}>
                            {p.name}
                            {p.depositOnly && <span className="ml-1.5 border border-slate-200 bg-slate-50 px-1 py-px text-[9px] font-bold uppercase text-slate-600">Deposit</span>}
                          </td>
                          <td className="px-3 py-1.5 text-right tabular-nums text-slate-700">
                            {p.units}
                            <span className="ml-1 text-[10px] text-slate-400">· {p.available} free</span>
                          </td>
                          <td className="px-3 py-1.5">
                            <div className="flex items-center gap-2">
                              <div className="h-1.5 w-24 overflow-hidden bg-slate-100">
                                <div className="h-full bg-[#0B3B2E]" style={{ width: `${soldPct}%` }} />
                              </div>
                              <span className="text-[10px] font-bold tabular-nums text-slate-600">{p.sold}/{p.units} · {soldPct.toFixed(0)}%</span>
                            </div>
                          </td>
                          <td className="px-3 py-1.5 text-right font-bold tabular-nums text-slate-900"><Money value={p.salesValue} /></td>
                          <td className="px-3 py-1.5 text-right tabular-nums text-slate-700">
                            <Money value={p.collected} />
                            {collPct !== null && <span className="ml-1 text-[10px] text-slate-400">· {collPct.toFixed(0)}%</span>}
                          </td>
                        </tr>
                      );
                    })}
                    {projectRows.length > 0 && (
                      <tr className="border-t-2 border-slate-300 bg-slate-100 font-bold">
                        <td className="px-3 py-1.5 text-[11px] text-slate-900">Total</td>
                        <td className="px-3 py-1.5 text-right tabular-nums text-slate-700">{projectTotals.units}</td>
                        <td className="px-3 py-1.5 text-[10px] tabular-nums text-slate-600">{projectTotals.sold}/{projectTotals.units}</td>
                        <td className="px-3 py-1.5 text-right tabular-nums text-slate-900"><Money value={projectTotals.salesValue} /></td>
                        <td className="px-3 py-1.5 text-right tabular-nums text-slate-900"><Money value={projectTotals.collected} /></td>
                      </tr>
                    )}
                    {!loading && !projectRows.length && (
                      <tr><td colSpan={5} className="px-3 py-8 text-center text-xs text-slate-500">No projects yet. Group your {T.saleListings.toLowerCase()} into projects to compare them here.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </DashboardCard>
          </div>

          {/* ── Right ── */}
          <div className="flex min-h-0 min-w-0 flex-col gap-1.5 xl:overflow-y-auto">
            <DashboardCard title={attention.length ? "Needs attention" : "All clear"}>
              {attention.length ? (
                <div className="divide-y divide-slate-100">
                  {attention.map((a) => <Row key={a.label} label={a.label} note={a.note} value={a.value} tone={a.tone} onClick={a.open} />)}
                </div>
              ) : (
                <p className="px-3 py-3 text-xs text-slate-500">{loading ? "…" : "Nothing overdue and no open follow-ups."}</p>
              )}
              {overdueItems.length > 0 && (
                <div className="border-t border-slate-200">
                  {overdueItems.slice(0, 3).map((item) => (
                    <button key={item._id} type="button" title="Open this deal" onClick={item.deal?._id ? go(`/sale/deals/${item.deal._id}/summary`, item.deal.dealNumber) : go("/sale/schedule", "Overdue instalments", { status: "overdue" })} className="flex w-full items-center justify-between gap-2 px-3 py-1 text-left text-[11px] hover:bg-[#EBF5EF]">
                      <span className="min-w-0 truncate text-slate-600">
                        <span className="font-bold text-slate-800">{item.deal?.dealNumber || "—"}</span>
                        <span className="text-slate-400"> · due {item.dueDate ? new Date(item.dueDate).toLocaleDateString("en-KE", { day: "2-digit", month: "short" }) : "—"}</span>
                      </span>
                      <span className="shrink-0 font-bold tabular-nums text-red-700">{fmtKES(item.expectedAmount)}</span>
                    </button>
                  ))}
                </div>
              )}
            </DashboardCard>

            <DashboardCard title="Inventory" right={<span className="text-[10px] font-bold text-slate-500">{v(inv.total ?? 0)} {T.saleListings.toLowerCase()}</span>}>
              <div className="divide-y divide-slate-100">
                {inventoryRows.map((r) => {
                  const cell = inv[r.key] || { count: 0, value: 0 };
                  if (r.key === "blocked" && !cell.count) return null;
                  return (
                    <Row
                      key={r.key}
                      label={r.label}
                      note={cell.count ? fmtKES(cell.value) : null}
                      value={v(cell.count)}
                      tone={r.tone && cell.count ? r.tone : undefined}
                      onClick={go("/sale/listings", `${r.label} ${T.saleListings}`, { status: r.status })}
                    />
                  );
                })}
              </div>
            </DashboardCard>

            <DashboardCard title={`Top ${T.saleAgents} · ${o?.year ?? ""}`} right={<DashboardLinkButton onClick={go("/sale/agents/performance", "Agent Performance")} />}>
              {(o?.agents || []).length ? (
                <div className="divide-y divide-slate-100">
                  {o.agents.map((a, i) => (
                    <Row
                      key={a._id}
                      label={`${i + 1}. ${a.name}`}
                      note={`${a.deals} ${a.deals === 1 ? T.saleDeal.toLowerCase() : T.saleDeals.toLowerCase()}`}
                      value={<Money value={a.value} />}
                      onClick={go("/sale/deals", `${a.name} · ${yearNow}`, { agent: a._id, dateFrom: `${yearNow}-01-01`, dateTo: `${yearNow}-12-31` })}
                    />
                  ))}
                </div>
              ) : (
                <p className="px-3 py-3 text-xs text-slate-500">{loading ? "…" : `No ${T.saleDeals.toLowerCase()} signed this year yet.`}</p>
              )}
            </DashboardCard>

            <DashboardCard title={`Recent ${T.saleDeals}`} className="xl:min-h-0 xl:flex-1" right={<DashboardLinkButton onClick={go("/sale/deals", T.saleDeals)} />}>
              <div className="divide-y divide-slate-100 xl:overflow-y-auto">
                {recentDeals.length ? recentDeals.map((d) => {
                  // deposit-only: progress is the deposit confirmed, the deal is settled once it's all confirmed
                  const isDep = d.collectionMode === "deposit_only";
                  const confirmedDep = isDep ? (d.depositConfirmations || []).filter((c) => !c.voided).reduce((t, c) => t + Number(c.amount || 0), 0) : 0;
                  const paidPct = (isDep ? pct(confirmedDep, d.depositAmount) : pct(d.totalPaid || 0, d.agreedPrice)) ?? 0;
                  return (
                    <button key={d._id} type="button" title="Open this deal" onClick={go(`/sale/deals/${d._id}/summary`, d.dealNumber)} className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left hover:bg-[#EBF5EF]">
                      <span className="min-w-0">
                        <span className="block truncate text-xs font-bold text-slate-900">
                          {d.dealNumber} <span className="font-normal text-slate-500">· {d.listing?.title || d.listing?.listingNumber || "—"}</span>
                        </span>
                        <span className="block truncate text-[10px] text-slate-500">{d.buyer?.fullName || "—"}{d.status !== "active" ? ` · ${d.status}` : ""}</span>
                      </span>
                      <span className="shrink-0 text-right">
                        <span className="block text-xs font-extrabold tabular-nums text-slate-900"><Money value={d.agreedPrice} /></span>
                        <span className="block text-[10px] tabular-nums text-slate-500">{paidPct.toFixed(0)}% {isDep ? "deposit" : "paid"}</span>
                      </span>
                    </button>
                  );
                }) : (
                  <p className="px-3 py-3 text-xs text-slate-500">No {T.saleDeals.toLowerCase()} yet.</p>
                )}
              </div>
            </DashboardCard>

            {leads.active > 0 && (
              <button type="button" onClick={go("/sale/crm/leads", T.saleLeads)} className="flex shrink-0 items-center justify-between border border-slate-200 bg-white px-3 py-2 text-left hover:bg-[#EBF5EF]">
                <span className="flex items-center gap-2 text-xs font-bold text-slate-700"><FaUserFriends className="text-[#0B3B2E]" /> Active {T.saleLeads.toLowerCase()}</span>
                <span className="text-sm font-extrabold tabular-nums text-slate-900">{leads.active}<span className="ml-1 text-[10px] font-semibold text-slate-400">of {leads.total}</span></span>
              </button>
            )}
          </div>
        </div>
      </div>
    </PropertySaleShell>
  );
};

export default PropertySaleDashboard;
