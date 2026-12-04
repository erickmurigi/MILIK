import React, { useMemo } from 'react';
import { Bar, BarChart, CartesianGrid, ReferenceArea, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { FaRedoAlt } from 'react-icons/fa';
import AppSelect from '../common/AppSelect';
import DashboardCard from './DashboardCard';
import { MONTHS, collectionRate, fmtKES, fullKES, isMonthDue, shortKES } from './dashboardUtils';
import { useTerm } from '../../hooks/useTerm';

const SERIES = [
  { key: 'billed', name: 'Billed', color: '#C8511A' },
  { key: 'collected', name: 'Collected', color: '#0B3B2E' },
];
const MONTH_OPTIONS = MONTHS.map((label, value) => ({ value, label }));

const ChartTooltip = ({ active, payload, year }) => {
  if (!active || !payload?.length) return null;
  return (
    <div className="border border-slate-200 bg-white px-3 py-2 text-[10px] shadow-lg">
      <p className="mb-1 font-extrabold uppercase tracking-wide text-slate-700">{payload[0].payload.month} {year}</p>
      {payload.map((entry) => (
        <div key={entry.dataKey} className="flex items-center gap-2">
          <span className="h-2 w-2 shrink-0" style={{ backgroundColor: entry.color }} />
          <span className="text-slate-500">{entry.name}</span>
          <span className="ml-auto font-bold text-slate-900">{fullKES(entry.value)}</span>
        </div>
      ))}
    </div>
  );
};

const FinancialOverview = ({ summary, month, onMonthChange, onYearChange, onRefresh, refreshing }) => {
  const termTenants = useTerm('tenants');
  const year = summary?.year;

  const chartData = useMemo(
    () => MONTHS.map((label, m) => ({
      month: label,
      billed: summary?.billedByMonth?.[m] || 0,
      collected: summary?.collectedByMonth?.[m] || 0,
    })),
    [summary],
  );
  const yearOptions = useMemo(() => {
    if (!summary) return [];
    return Array.from({ length: summary.currentYear - summary.firstYear + 1 }, (_, i) => {
      const value = summary.currentYear - i;
      return { value, label: String(value) };
    });
  }, [summary]);

  if (summary && !summary.billedByMonth) return null; // no access to financial figures

  const at = (field) => summary?.[field]?.[month] || 0;
  const rate = collectionRate(at('paidByMonth'), at('billedByMonth'));
  const figures = [
    { label: 'Billed', value: at('billedByMonth'), hint: 'Invoices for this month after credit notes. Deposits are not included.' },
    { label: 'Paid so far', value: at('paidByMonth'), hint: "How much of this month's bills has been paid, whenever the money came in." },
    {
      label: 'Collection rate',
      text: rate === null ? '—' : `${rate.toFixed(1)}%`,
      cls: rate === null ? '' : rate >= 80 ? 'text-emerald-700' : !isMonthDue(summary, month) ? '' : rate >= 50 ? 'text-amber-700' : 'text-red-700',
      hint: 'Paid so far ÷ Billed',
    },
    { label: 'Arrears recovered', value: at('arrearsRecoveredByMonth'), hint: "Money received this month for earlier months' bills." },
    { label: 'Deposits received', value: at('depositsByMonth'), hint: 'Deposits received this month. Not counted as collections.' },
    { label: `Owed by ${termTenants} (all time)`, value: summary?.outstandingArrears || 0, cls: 'text-amber-700', hint: 'Every unpaid invoice and debit note, whatever its month.' },
  ];

  return (
    <DashboardCard
      title="Billing & Collections"
      className="flex min-h-0 flex-col xl:flex-[11]"
      right={
        <>
          {SERIES.map((s) => (
            <span key={s.key} className="hidden items-center gap-1 text-[10px] font-bold text-slate-600 sm:flex">
              <span className="h-2 w-2" style={{ backgroundColor: s.color }} />{s.name}
            </span>
          ))}
          <AppSelect value={month} onChange={(v) => onMonthChange(Number(v))} options={MONTH_OPTIONS} compact />
          <AppSelect value={year} onChange={(v) => onYearChange(Number(v))} options={yearOptions} compact />
          <button type="button" onClick={onRefresh} disabled={refreshing} title="Refresh figures" aria-label="Refresh figures" className="text-[11px] text-[#0B3B2E] hover:text-[#C8511A] disabled:opacity-40">
            <FaRedoAlt className={refreshing ? 'animate-spin' : ''} />
          </button>
        </>
      }
    >
      <div className="grid shrink-0 grid-cols-2 gap-px border-b border-slate-200 bg-slate-200 sm:grid-cols-3 lg:grid-cols-6">
        {figures.map((f) => (
          <div key={f.label} className="min-w-0 bg-white px-3 py-1" title={f.text ? f.hint : `${fullKES(f.value)}\n${f.hint}`}>
            <p className="truncate text-[10px] font-semibold text-slate-500">{f.label}</p>
            <p className={`text-sm font-extrabold tabular-nums ${f.cls || 'text-slate-900'}`}>{summary ? f.text || fmtKES(f.value) : '…'}</p>
          </div>
        ))}
      </div>
      <div className="h-48 min-h-[96px] px-2 pt-2 xl:h-auto xl:flex-1">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={chartData}
            barCategoryGap="30%"
            barGap={2}
            className="cursor-pointer [&_g]:outline-none"
            onClick={(state) => {
              const index = Number(state?.activeTooltipIndex ?? NaN);
              if (index >= 0) onMonthChange(index);
            }}
          >
            <CartesianGrid stroke="#f1f5f9" vertical={false} />
            {/* marks the month whose figures are shown above */}
            <ReferenceArea x1={MONTHS[month]} x2={MONTHS[month]} fill="#0B3B2E" fillOpacity={0.07} />
            <XAxis dataKey="month" tick={{ fontSize: 10, fill: '#64748b' }} axisLine={{ stroke: '#cbd5e1' }} tickLine={false} height={20} />
            <YAxis tickFormatter={shortKES} tick={{ fontSize: 10, fill: '#64748b' }} axisLine={false} tickLine={false} width={40} />
            <Tooltip content={<ChartTooltip year={year} />} cursor={{ fill: '#0B3B2E', fillOpacity: 0.025 }} />
            {SERIES.map((s) => (
              <Bar key={s.key} dataKey={s.key} name={s.name} fill={s.color} maxBarSize={24} isAnimationActive={false} />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
    </DashboardCard>
  );
};

export default React.memo(FinancialOverview);
