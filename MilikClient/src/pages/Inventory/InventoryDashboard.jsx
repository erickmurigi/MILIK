// Inventory & POS dashboard — same shape as the PMS dashboard: a row of headline figures, a Takings
// panel with the day picker, figures strip and 7-day chart, the day's sales, and a right-hand column
// for quick actions, what needs attention, payment mix and top sellers. One request: /inventory/dashboard.
import React, { useCallback, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { useSelector } from "react-redux";
import { useQuery } from "@tanstack/react-query";
import { Bar, BarChart, CartesianGrid, ReferenceArea, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import {
  FaBan, FaBoxes, FaBoxOpen, FaCalendarAlt, FaCashRegister, FaChartLine, FaChevronLeft, FaChevronRight, FaClipboardCheck,
  FaExclamationTriangle, FaExchangeAlt, FaFileInvoice, FaMoneyBillWave, FaReceipt, FaRedoAlt, FaTruck, FaUndoAlt, FaWarehouse,
} from "react-icons/fa";
import { selectCurrentCompany } from "../../redux/selectors";
import InventoryShell from "./InventoryShell";
import DashboardCard, { DashboardActionRow, DashboardLinkButton, DashboardStatGrid } from "../../components/Dashboard/DashboardCard";
import { shortKES } from "../../components/Dashboard/dashboardUtils";
import { useTabState } from "../../hooks/useTabState";
import { todayISO } from "../../utils/dates";
import { inventoryApi } from "../../services/inventoryApi";
import { Pill } from "./invUi";
import { activeBusinessId, fmtAmt, fmtQty, payLabel, fmtTime, personName } from "./invHelpers";

const NS = "/inventory/dashboard";
const kes = (v) => `KES ${fmtAmt(v)}`;
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const shiftDay = (ymd, n) => {
  const d = new Date(`${ymd}T12:00:00`);
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const dayLabel = (ymd, opts = { weekday: "short", day: "2-digit", month: "short" }) => new Date(`${ymd}T12:00:00`).toLocaleDateString("en-GB", opts);
const headerBtn = "text-[11px] text-[#0B3B2E] hover:text-[#F85A00] disabled:opacity-30";

const QUICK_ACTIONS = [
  { label: "Open till", icon: FaCashRegister, to: "/pos/terminal" },
  { label: "New PO", icon: FaFileInvoice, to: "/inventory/purchase-orders" },
  { label: "Receive stock", icon: FaBoxOpen, to: "/inventory/purchase-orders" },
  { label: "New transfer", icon: FaExchangeAlt, to: "/inventory/transfers" },
  { label: "Stock take", icon: FaClipboardCheck, to: "/inventory/stock-takes" },
  { label: "Low stock", icon: FaExclamationTriangle, to: "/inventory/low-stock" },
];

const ChartTooltip = ({ active, payload }) => {
  if (!active || !payload?.length) return null;
  const row = payload[0].payload;
  return (
    <div className="border border-slate-200 bg-white px-3 py-2 text-[10px] shadow-lg">
      <p className="mb-1 font-extrabold uppercase tracking-wide text-slate-700">{dayLabel(row.date)}</p>
      <div className="flex items-center gap-2">
        <span className="h-2 w-2 shrink-0 bg-[#0B3B2E]" />
        <span className="text-slate-500">Takings</span>
        <span className="ml-auto font-bold text-slate-900">{kes(row.total)}</span>
      </div>
      <p className="mt-0.5 text-slate-500">{plural(row.count, "sale")}</p>
    </div>
  );
};

// One labelled horizontal bar, one line: label · note on the left, figure on the right, the bar under it.
const BarRow = ({ label, note, value, max }) => (
  <div className="px-3 py-1" title={`${label}: ${kes(value)}`}>
    <div className="flex items-baseline justify-between gap-2 text-xs">
      <span className="min-w-0 truncate font-semibold text-slate-700">{label}{note && <span className="ml-1 font-normal text-slate-400">· {note}</span>}</span>
      <span className="shrink-0 font-extrabold tabular-nums text-slate-900">{fmtAmt(value)}</span>
    </div>
    <div className="mt-0.5 h-1 bg-slate-100"><div className="h-full bg-[#0B3B2E]" style={{ width: `${max > 0 ? Math.max(2, (value / max) * 100) : 0}%` }} /></div>
  </div>
);

const Empty = ({ loading, children }) => <p className="px-3 py-3 text-xs text-slate-500">{loading ? "…" : children}</p>;

const InventoryDashboard = () => {
  const navigate = useNavigate();
  const company = useSelector(selectCurrentCompany);
  const business = activeBusinessId(company);
  const today = todayISO();
  const [date, setDate] = useTabState(`${NS}:date`, today);

  const { data: d, isFetching, isError, refetch } = useQuery({
    queryKey: ["inv-dashboard", business, date],
    queryFn: ({ signal }) => inventoryApi.getDashboard({ date }, { signal }),
    enabled: !!business,
    staleTime: 30_000,
    placeholderData: (prev) => prev,
  });

  const loading = !d;
  const s = d?.sales;
  const c = d?.counts;
  const isToday = date === today;
  const day = isToday ? "today" : dayLabel(date);
  const go = useCallback((to) => () => navigate(to), [navigate]);
  const methods = useMemo(() => Object.entries(s?.byMethod || {}).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]), [s]);
  const methodMax = methods[0]?.[1] || 0;
  const methodTotal = methods.reduce((t, [, v]) => t + v, 0);
  const topProducts = d?.topProducts || [];
  const topMax = topProducts.reduce((m, t) => Math.max(m, t.revenue), 0);
  const trend = d?.trend || [];
  const recentSales = d?.recentSales || [];

  const cards = [
    { label: `Takings · ${day}`, value: s && kes(s.takings), sub: s && `${plural(s.count, "sale")}${s.refunds ? " · after refunds" : ""}`, icon: FaMoneyBillWave, onClick: go("/pos/sales") },
    { label: `Refunds · ${day}`, value: s && kes(s.refunds), sub: s && (s.refundCount ? plural(s.refundCount, "return") : "No returns"), icon: FaUndoAlt, tone: s?.refunds > 0 ? "orange" : "slate", onClick: go("/pos/sales") },
    { label: "Gross profit", value: s && kes(s.grossProfit), sub: s && (s.margin === null ? "No sales yet" : `${s.margin}% margin`), icon: FaChartLine, tone: s?.grossProfit < 0 ? "red" : "green" },
    { label: "Stock value", value: d && kes(d.stockValue), sub: d && (d.inTransitValue ? `+ ${kes(d.inTransitValue)} in transit` : "On hand × average cost"), icon: FaWarehouse, tone: "slate", onClick: go("/inventory/valuation") },
    { label: "Low / out of stock", value: c && `${c.lowStock} / ${c.outOfStock}`, sub: "At or below reorder level", icon: FaBoxes, tone: c?.outOfStock ? "red" : "slate", onClick: go("/inventory/low-stock") },
    { label: "On order", value: c && kes(c.openPurchaseValue), sub: c && plural(c.openPurchaseOrders, "open purchase order"), icon: FaTruck, tone: "orange", onClick: go("/inventory/purchase-orders") },
  ];

  const figures = [
    { label: "Gross takings", value: s?.grossTakings, hint: "Completed sales before refunds, VAT included." },
    { label: "Refunds", value: s?.refunds, cls: s?.refunds > 0 ? "text-red-700" : "", hint: "Money paid back on returns taken this day." },
    { label: "Sales before VAT", value: s?.netSales, hint: "Takings after refunds, without VAT." },
    { label: "VAT", value: s?.vat, hint: "VAT on the day's sales, less VAT refunded." },
    { label: "Discounts", value: s?.discount, hint: "Discounts given at the till." },
    { label: "Cost of sales", value: s?.cost, hint: "Average cost of what was sold, less what came back." },
  ];

  const attention = [
    { label: "Tills open now", icon: FaCashRegister, count: c?.openSessions, to: "/pos/sessions" },
    { label: "Out of stock", icon: FaBan, count: c?.outOfStock, to: "/inventory/low-stock" },
    { label: "Low stock", icon: FaExclamationTriangle, count: c?.lowStock, to: "/inventory/low-stock" },
    {
      label: "Expiring in 30 days", icon: FaCalendarAlt, count: d?.expiring?.count, to: "/inventory/expiring",
      note: d?.expiring?.count ? `${kes(d.expiring.value)}${d.expiring.expired ? ` · ${d.expiring.expired} expired` : ""}` : null,
    },
    { label: "Transfers on the road", icon: FaExchangeAlt, count: c?.inTransit, note: c?.inTransit ? kes(d.inTransitValue) : null, to: "/inventory/transfers" },
    { label: "Purchase orders open", icon: FaFileInvoice, count: c?.openPurchaseOrders, note: c?.openPurchaseOrders ? kes(c.openPurchaseValue) : null, to: "/inventory/purchase-orders" },
  ];
  const live = attention.filter((a) => a.count > 0).length;

  return (
    <InventoryShell>
      {/* Fits one screen on desktop: long lists scroll inside their own panel. Smaller screens scroll the page. */}
      <div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto overflow-x-hidden xl:overflow-hidden">
        {isError && (
          <div role="alert" className="flex shrink-0 items-center justify-between border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700">
            Couldn't load the dashboard.
            <button type="button" onClick={() => refetch()} className="underline">Try again</button>
          </div>
        )}

        <DashboardStatGrid cards={cards} />

        <div className="grid gap-1.5 xl:min-h-0 xl:flex-1 xl:grid-cols-[minmax(0,1fr)_330px]">
          {/* ── Left ── */}
          <div className="flex min-h-0 min-w-0 flex-col gap-1.5">
            <DashboardCard
              title="Takings · last 7 days"
              className="flex min-h-0 flex-col xl:flex-[11]"
              right={
                <>
                  <button type="button" onClick={() => setDate(shiftDay(date, -1))} title="Previous day" aria-label="Previous day" className={headerBtn}><FaChevronLeft /></button>
                  <input
                    type="date"
                    value={date}
                    max={today}
                    onChange={(e) => setDate(e.target.value || today)}
                    className="h-[22px] w-[118px] border border-slate-300 bg-white px-1 text-[11px] text-slate-800 outline-none focus:border-[#0B3B2E]"
                  />
                  <button type="button" onClick={() => setDate(shiftDay(date, 1))} disabled={date >= today} title="Next day" aria-label="Next day" className={headerBtn}><FaChevronRight /></button>
                  {!isToday && <DashboardLinkButton onClick={() => setDate(today)}>Today</DashboardLinkButton>}
                  <button type="button" onClick={() => refetch()} disabled={isFetching} title="Refresh figures" aria-label="Refresh figures" className={headerBtn}>
                    <FaRedoAlt className={isFetching ? "animate-spin" : ""} />
                  </button>
                </>
              }
            >
              <div className="grid shrink-0 grid-cols-2 gap-px border-b border-slate-200 bg-slate-200 sm:grid-cols-3 lg:grid-cols-6">
                {figures.map((f) => (
                  <div key={f.label} className="min-w-0 bg-white px-3 py-1" title={`${kes(f.value)}\n${f.hint}`}>
                    <p className="truncate text-[10px] font-semibold text-slate-500">{f.label}</p>
                    <p className={`truncate text-sm font-extrabold tabular-nums ${f.cls || "text-slate-900"}`}>{loading ? "…" : fmtAmt(f.value)}</p>
                  </div>
                ))}
              </div>
              <div className="h-48 min-h-[96px] px-2 pt-2 xl:h-auto xl:flex-1">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={trend}
                    barCategoryGap="30%"
                    className="cursor-pointer [&_g]:outline-none"
                    onClick={(state) => {
                      const row = trend[Number(state?.activeTooltipIndex ?? NaN)];
                      if (row) setDate(row.date);
                    }}
                  >
                    <CartesianGrid stroke="#f1f5f9" vertical={false} />
                    {/* marks the day whose figures are shown */}
                    <ReferenceArea x1={date} x2={date} fill="#0B3B2E" fillOpacity={0.07} />
                    <XAxis dataKey="date" tickFormatter={(v) => dayLabel(v, { weekday: "short", day: "2-digit" })} tick={{ fontSize: 10, fill: "#64748b" }} axisLine={{ stroke: "#cbd5e1" }} tickLine={false} height={20} />
                    <YAxis tickFormatter={shortKES} tick={{ fontSize: 10, fill: "#64748b" }} axisLine={false} tickLine={false} width={40} />
                    <Tooltip content={<ChartTooltip />} cursor={{ fill: "#0B3B2E", fillOpacity: 0.025 }} />
                    <Bar dataKey="total" name="Takings" fill="#0B3B2E" maxBarSize={40} isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </DashboardCard>

            <DashboardCard
              title={isToday ? "Latest sales" : `Sales · ${dayLabel(date)}`}
              className="flex min-h-0 flex-col xl:flex-[9]"
              right={
                <>
                  {(s?.voids > 0 || s?.refundCount > 0) && (
                    <span className="text-[10px] font-semibold text-slate-500">
                      {[s.voids && `${s.voids} voided`, s.refundCount && `${plural(s.refundCount, "refund")} · ${kes(s.refunds)}`].filter(Boolean).join(" · ")}
                    </span>
                  )}
                  <DashboardLinkButton onClick={go("/pos/sales")} />
                </>
              }
            >
              <div className="max-h-72 min-h-0 divide-y divide-slate-100 overflow-y-auto xl:max-h-none xl:flex-1">
                {!recentSales.length && <Empty loading={loading}>No sales on this day.</Empty>}
                {recentSales.map((r) => {
                  const voided = r.status === "voided";
                  const pays = [...new Set((r.payments || []).map((p) => payLabel(p.method)))].join(" + ");
                  const detail = [r.customerName || "Walk-in", pays, personName(r.cashier)].filter(Boolean).join(" · ");
                  return (
                    <button key={r._id} type="button" onClick={go("/pos/sales")} className="flex w-full items-center gap-2 px-3 py-1 text-left hover:bg-[#F1F6F3]">
                      {voided ? <FaBan className="shrink-0 text-xs text-red-600" /> : <FaReceipt className="shrink-0 text-xs text-[#0B3B2E]" />}
                      <span className="w-10 shrink-0 text-[10px] tabular-nums text-slate-400">{fmtTime(r.createdAt)}</span>
                      <span className="min-w-0 flex-1 truncate text-xs" title={detail}>
                        <span className="font-bold text-slate-800">{r.receiptNumber}</span>
                        <span className="ml-1 text-slate-500">· {detail}</span>
                      </span>
                      {voided && <Pill tone="red">Voided</Pill>}
                      <span className={`shrink-0 text-xs font-extrabold tabular-nums ${voided ? "text-slate-400 line-through" : "text-slate-900"}`}>{fmtAmt(r.grandTotal)}</span>
                    </button>
                  );
                })}
              </div>
            </DashboardCard>
          </div>

          {/* ── Right ── */}
          <div className="flex min-h-0 min-w-0 flex-col gap-1.5 xl:overflow-y-auto">
            <DashboardCard title="Quick actions" className="shrink-0">
              <div className="grid grid-cols-2 gap-px bg-slate-100">
                {QUICK_ACTIONS.map(({ label, icon: Icon, to }) => (
                  <button key={label} type="button" onClick={go(to)} className="flex items-center gap-2 bg-white px-3 py-1.5 text-left text-xs font-semibold text-slate-700 hover:bg-[#F1F6F3] hover:text-[#0B3B2E]">
                    <Icon className="shrink-0 text-xs text-[#F85A00]" />
                    <span className="truncate">{label}</span>
                  </button>
                ))}
              </div>
            </DashboardCard>

            <DashboardCard
              title="Needs attention"
              className="shrink-0"
              right={<span className="text-[10px] font-bold text-[#0B3B2E]">{loading ? "…" : `${live} need${live === 1 ? "s" : ""} attention`}</span>}
            >
              <div className="divide-y divide-slate-100">
                {attention.map((a) => <DashboardActionRow key={a.label} icon={a.icon} label={a.label} note={a.note} count={a.count} onClick={go(a.to)} />)}
              </div>
            </DashboardCard>

            <DashboardCard title={`Payment mix · ${day}`} className="shrink-0">
              <div className="py-0.5">
                {methods.length
                  ? methods.map(([m, v]) => <BarRow key={m} label={payLabel(m)} note={methodTotal > 0 ? `${Math.round((v / methodTotal) * 100)}%` : null} value={v} max={methodMax} />)
                  : <Empty loading={loading}>No payments yet.</Empty>}
              </div>
            </DashboardCard>

            <DashboardCard title={`Top sellers · ${day}`} className="xl:min-h-0 xl:flex-1">
              <div className="py-0.5">
                {topProducts.length
                  ? topProducts.map((t) => <BarRow key={t.product} label={t.name} note={`${fmtQty(t.qty)} sold`} value={t.revenue} max={topMax} />)
                  : <Empty loading={loading}>Nothing sold yet.</Empty>}
              </div>
            </DashboardCard>
          </div>
        </div>
      </div>
    </InventoryShell>
  );
};

export default InventoryDashboard;
