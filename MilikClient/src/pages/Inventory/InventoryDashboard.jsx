import React, { useCallback, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { useSelector } from "react-redux";
import { useQuery } from "@tanstack/react-query";
import { FaCashRegister, FaChevronLeft, FaChevronRight, FaRedoAlt } from "react-icons/fa";
import { selectCurrentCompany } from "../../redux/selectors";
import InventoryShell from "./InventoryShell";
import ListToolbar from "../../components/common/ListToolbar";
import MilikLoader from "../../components/common/MilikLoader";
import { useTabState } from "../../hooks/useTabState";
import { todayISO } from "../../utils/dates";
import { inventoryApi } from "../../services/inventoryApi";
import { Section, Kpi, Pill } from "./invUi";
import { activeBusinessId, fmtAmt, fmtQty, payLabel, fmtTime, personName } from "./invHelpers";

const NS = "/inventory/dashboard";
const shiftDay = (ymd, n) => {
  const d = new Date(`${ymd}T12:00:00`);
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const dayLabel = (ymd, opts = { weekday: "short", day: "2-digit", month: "short" }) => new Date(`${ymd}T12:00:00`).toLocaleDateString("en-GB", opts);

// One labelled horizontal bar (single series, so no legend; the value is printed beside it).
const BarRow = ({ label, value, max, sub, onClick }) => {
  const pct = max > 0 ? Math.max(2, Math.round((value / max) * 100)) : 0;
  return (
    <div onClick={onClick} className={`py-1 ${onClick ? "cursor-pointer hover:bg-slate-50" : ""}`} title={`${label}: KES ${fmtAmt(value)}`}>
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="truncate font-semibold text-slate-800">{label}{sub && <span className="ml-1.5 font-normal text-slate-500">· {sub}</span>}</span>
        <span className="shrink-0 font-bold tabular-nums text-slate-900">{fmtAmt(value)}</span>
      </div>
      <div className="mt-0.5 h-1.5 bg-slate-100"><div className="h-full bg-[#0B3B2E]" style={{ width: `${pct}%` }} /></div>
    </div>
  );
};

const Attention = ({ label, value, tone, onClick }) => (
  <button type="button" onClick={onClick} className="flex w-full items-center justify-between border-b border-slate-100 px-1 py-1.5 text-left text-xs last:border-b-0 hover:bg-slate-50">
    <span className="font-semibold text-slate-800">{label}</span>
    {value > 0 ? <Pill tone={tone}>{value}</Pill> : <span className="font-bold tabular-nums text-slate-400">0</span>}
  </button>
);

const InventoryDashboard = () => {
  const navigate = useNavigate();
  const company = useSelector(selectCurrentCompany);
  const business = activeBusinessId(company);
  const today = todayISO();
  const [date, setDate] = useTabState(`${NS}:date`, today);

  const { data: d, isFetching, refetch } = useQuery({
    queryKey: ["inv-dashboard", business, date],
    queryFn: ({ signal }) => inventoryApi.getDashboard({ date }, { signal }),
    enabled: !!business,
    staleTime: 30_000,
    placeholderData: (prev) => prev,
  });

  const s = d?.sales;
  const c = d?.counts;
  const methods = useMemo(() => Object.entries(s?.byMethod || {}).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]), [s]);
  const methodMax = methods.reduce((m, [, v]) => Math.max(m, v), 0);
  const topMax = (d?.topProducts || []).reduce((m, t) => Math.max(m, t.revenue), 0);
  const trendMax = (d?.trend || []).reduce((m, t) => Math.max(m, t.total), 0);
  const go = useCallback((to) => () => navigate(to), [navigate]);
  const isToday = date === today;

  return (
    <InventoryShell>
      <ListToolbar className="mb-1">
        <ListToolbar.Button onClick={() => setDate(shiftDay(date, -1))} icon={FaChevronLeft} variant="outline" title="Previous day" />
        <ListToolbar.Input type="date" width="w-[120px]" value={date} max={today} onChange={(e) => setDate(e.target.value || today)} />
        <ListToolbar.Button onClick={() => setDate(shiftDay(date, 1))} icon={FaChevronRight} variant="outline" disabled={date >= today} title="Next day" />
        {!isToday && <ListToolbar.Button onClick={() => setDate(today)} variant="dark">Today</ListToolbar.Button>}
        <ListToolbar.Divider />
        <ListToolbar.Button onClick={() => refetch()} icon={FaRedoAlt} variant="outline" iconClassName={isFetching ? "animate-spin" : ""}>Refresh</ListToolbar.Button>
        <ListToolbar.Divider />
        <ListToolbar.Button onClick={go("/pos/terminal")} icon={FaCashRegister}>Open till</ListToolbar.Button>
      </ListToolbar>

      {!d ? (
        <div className="flex flex-1 items-center justify-center border border-slate-200 bg-white"><MilikLoader size="md" /></div>
      ) : (
        <div className={`min-h-0 flex-1 space-y-1.5 overflow-y-auto ${isFetching ? "opacity-70" : ""}`}>
          <div className="grid grid-cols-2 gap-1.5 md:grid-cols-3 xl:grid-cols-6">
            <Kpi label={isToday ? "Takings today" : `Takings ${dayLabel(date)}`} value={`KES ${fmtAmt(s.takings)}`} sub={`${s.count} sale${s.count === 1 ? "" : "s"}${s.voids ? ` · ${s.voids} voided` : ""}`} onClick={go("/pos/sales")} />
            <Kpi label="Gross profit" value={`KES ${fmtAmt(s.grossProfit)}`} sub={s.margin === null ? "No sales yet" : `${s.margin}% margin on KES ${fmtAmt(s.netSales)} before VAT`} tone={s.grossProfit < 0 ? "text-red-600" : "text-slate-900"} />
            <Kpi label="VAT collected" value={`KES ${fmtAmt(s.vat)}`} sub={s.discount ? `Discounts KES ${fmtAmt(s.discount)}` : "No discounts"} />
            <Kpi label="Stock value" value={`KES ${fmtAmt(d.stockValue)}`} sub="On hand × average cost" onClick={go("/inventory/valuation")} />
            <Kpi label="Low / out of stock" value={`${c.lowStock} / ${c.outOfStock}`} sub="At or below reorder level" tone={c.outOfStock ? "text-red-600" : "text-slate-900"} onClick={go("/inventory/low-stock")} />
            <Kpi label="On order" value={`KES ${fmtAmt(c.openPurchaseValue)}`} sub={`${c.openPurchaseOrders} open purchase order${c.openPurchaseOrders === 1 ? "" : "s"}`} onClick={go("/inventory/purchase-orders")} />
          </div>

          <div className="grid grid-cols-1 items-start gap-1.5 xl:grid-cols-[1fr_320px]">
            <div className="space-y-1.5">
              <Section title="Takings, last 7 days" right={<span className="text-[10px] text-slate-500">Completed sales, KES</span>}>
                <div className="flex h-32 items-end gap-2">
                  {d.trend.map((t) => {
                    const h = trendMax > 0 ? Math.max(2, Math.round((t.total / trendMax) * 100)) : 0;
                    const sel = t.date === date;
                    return (
                      <button key={t.date} type="button" onClick={() => setDate(t.date)} title={`${dayLabel(t.date)}: KES ${fmtAmt(t.total)} · ${t.count} sales`}
                        className="group flex h-full flex-1 flex-col items-center justify-end gap-1">
                        <span className="text-[10px] font-bold tabular-nums text-slate-700">{t.total ? fmtAmt(t.total).replace(/\.00$/, "") : ""}</span>
                        <div className={`w-full max-w-[56px] ${sel ? "bg-[#0B3B2E]" : "bg-[#0B3B2E]/35 group-hover:bg-[#0B3B2E]/60"}`} style={{ height: `${h}%` }} />
                        <span className={`text-[10px] ${sel ? "font-black text-slate-900" : "text-slate-500"}`}>{dayLabel(t.date, { weekday: "short" })}</span>
                      </button>
                    );
                  })}
                </div>
              </Section>

              <Section title={isToday ? "Latest sales" : `Sales on ${dayLabel(date)}`} bodyClass="p-0" right={<button type="button" onClick={go("/pos/sales")} className="text-[10px] font-bold text-[#0B3B2E] hover:underline">All sales</button>}>
                {d.recentSales.length ? (
                  <table className="w-full text-xs">
                    <tbody>
                      {d.recentSales.map((r, i) => (
                        <tr key={r._id} className={`border-b border-gray-100 last:border-b-0 ${i % 2 ? "bg-slate-50/50" : ""}`}>
                          <td className="w-14 px-3 py-1.5 text-slate-500">{fmtTime(r.createdAt)}</td>
                          <td className="w-28 px-3 py-1.5 font-bold text-slate-900">{r.receiptNumber}</td>
                          <td className="truncate px-3 py-1.5 text-slate-700">{r.customerName || "Walk-in"}<span className="ml-1.5 text-slate-500">· {[...new Set((r.payments || []).map((p) => payLabel(p.method)))].join(" + ")} · {personName(r.cashier)}</span></td>
                          <td className="w-20 px-3 py-1.5">{r.status === "voided" && <Pill tone="red">Voided</Pill>}</td>
                          <td className={`w-28 px-3 py-1.5 text-right font-bold tabular-nums ${r.status === "voided" ? "text-slate-400 line-through" : "text-slate-900"}`}>{fmtAmt(r.grandTotal)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : <p className="px-3 py-6 text-center text-xs text-slate-500">No sales on this day.</p>}
              </Section>
            </div>

            <div className="space-y-1.5">
              <Section title="Needs attention">
                <Attention label="Tills open now" value={c.openSessions} tone="blue" onClick={go("/pos/sessions")} />
                <Attention label="Out of stock" value={c.outOfStock} tone="red" onClick={go("/inventory/low-stock")} />
                <Attention label="Low stock" value={c.lowStock} tone="amber" onClick={go("/inventory/low-stock")} />
                <Attention label="Transfers on the way" value={c.inTransit} tone="blue" onClick={go("/inventory/transfers")} />
                <Attention label="Purchase orders open" value={c.openPurchaseOrders} tone="slate" onClick={go("/inventory/purchase-orders")} />
              </Section>
              <Section title="Payment mix">
                {methods.length ? methods.map(([m, v]) => (
                  <BarRow key={m} label={payLabel(m)} value={v} max={methodMax} sub={s.takings > 0 ? `${Math.round((v / s.takings) * 100)}%` : ""} />
                )) : <p className="py-2 text-center text-xs text-slate-500">No payments yet.</p>}
              </Section>
              <Section title="Top sellers">
                {d.topProducts.length ? d.topProducts.map((t) => (
                  <BarRow key={t.product} label={t.name} value={t.revenue} max={topMax} sub={`${fmtQty(t.qty)} sold`} />
                )) : <p className="py-2 text-center text-xs text-slate-500">Nothing sold yet.</p>}
              </Section>
            </div>
          </div>
        </div>
      )}
    </InventoryShell>
  );
};

export default InventoryDashboard;
