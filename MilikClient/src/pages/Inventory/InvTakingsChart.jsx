// The Inventory dashboard's 7-day takings chart. Its own file so the chart library (recharts) loads
// after the dashboard's figures have painted, not before (InventoryDashboard lazy-loads it).
import React from "react";
import { Bar, BarChart, CartesianGrid, ReferenceArea, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { shortKES } from "../../components/Dashboard/dashboardUtils";

const ChartTooltip = ({ active, payload, dayLabel, kes, plural }) => {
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

/** trend: [{ date, total, count }]; date: the day shown; onPick(date) when a bar is clicked. */
const InvTakingsChart = ({ trend, date, onPick, dayLabel, kes, plural }) => (
  <ResponsiveContainer width="100%" height="100%">
    <BarChart
      data={trend}
      barCategoryGap="30%"
      className="cursor-pointer [&_g]:outline-none"
      onClick={(state) => {
        const row = trend[Number(state?.activeTooltipIndex ?? NaN)];
        if (row) onPick(row.date);
      }}
    >
      <CartesianGrid stroke="#f1f5f9" vertical={false} />
      {/* marks the day whose figures are shown */}
      <ReferenceArea x1={date} x2={date} fill="#0B3B2E" fillOpacity={0.07} />
      <XAxis dataKey="date" tickFormatter={(v) => dayLabel(v, { weekday: "short", day: "2-digit" })} tick={{ fontSize: 10, fill: "#64748b" }} axisLine={{ stroke: "#cbd5e1" }} tickLine={false} height={20} />
      <YAxis tickFormatter={shortKES} tick={{ fontSize: 10, fill: "#64748b" }} axisLine={false} tickLine={false} width={40} />
      <Tooltip content={<ChartTooltip dayLabel={dayLabel} kes={kes} plural={plural} />} cursor={{ fill: "#0B3B2E", fillOpacity: 0.025 }} />
      <Bar dataKey="total" name="Takings" fill="#0B3B2E" maxBarSize={40} isAnimationActive={false} />
    </BarChart>
  </ResponsiveContainer>
);

export default InvTakingsChart;
