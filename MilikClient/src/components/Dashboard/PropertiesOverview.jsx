import React, { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import DashboardCard, { DashboardLinkButton } from './DashboardCard';
import { MONTHS, collectionRate, fmtKES, fullKES, isMonthDue } from './dashboardUtils';
import { useTerms } from '../../hooks/useTerm';

const health = (pct) => (pct >= 80 ? '#0B3B2E' : pct >= 50 ? '#C8511A' : '#DC2626');

// Up to this many properties fit in one row, so they stay in one row at their normal size instead of stretching
const FEW = 8;

const Meter = ({ label, pct, note, title, neutral }) => (
  <div title={title}>
    <div className="flex items-baseline justify-between text-[10px]">
      <span className="text-slate-500">{label}</span>
      <span className="font-extrabold text-slate-800">{pct === null ? '—' : `${Math.round(pct)}%`}</span>
    </div>
    <div className="my-0.5 h-1 bg-slate-100">
      <div className="h-full" style={{ width: `${pct || 0}%`, backgroundColor: neutral && pct < 80 ? '#94A3B8' : health(pct) }} />
    </div>
    <p className="truncate text-[10px] text-slate-500">{note}</p>
  </div>
);

const PropertiesOverview = ({ summary, month }) => {
  const navigate = useNavigate();
  const { properties: termProperties, tenants: termTenants, units: termUnits } = useTerms('properties', 'tenants', 'units');

  // Most vacant first, then the weakest collection: the ones needing attention lead
  const rows = useMemo(
    () => (summary?.properties || [])
      .map((p) => {
        const billed = p.billedByMonth?.[month];
        const paid = p.paidByMonth?.[month];
        return { ...p, billed, paid, rate: billed === undefined ? undefined : collectionRate(paid, billed) };
      })
      .sort((a, b) => b.vacantUnits - a.vacantUnits || (a.rate ?? 101) - (b.rate ?? 101) || a.name.localeCompare(b.name)),
    [summary, month],
  );

  const few = rows.length <= FEW;
  const due = isMonthDue(summary, month);

  return (
    <DashboardCard
      title={`${termProperties} Pulse`}
      className="flex min-h-0 flex-col xl:flex-[9]"
      right={
        <>
          <span className="text-[10px] font-semibold text-slate-500">{MONTHS[month]} {summary?.year}</span>
          <DashboardLinkButton onClick={() => navigate('/properties', { state: { tabTitle: termProperties } })} />
        </>
      }
    >
      {rows.length === 0 ? (
        <p className="py-8 text-center text-xs font-semibold text-slate-400">{summary ? `No active ${termProperties.toLowerCase()} found.` : 'Loading…'}</p>
      ) : (
        // Two rows that scroll sideways; one row on short screens, where two would not fit
        <div className={`grid min-h-0 grid-flow-col gap-1.5 overflow-x-auto overflow-y-hidden bg-[#F6F9F7] p-1.5 xl:flex-1 ${few ? 'auto-cols-[minmax(170px,264px)] content-start' : 'auto-cols-[minmax(170px,1fr)] [@media(min-height:895px)]:grid-rows-2'}`}>
          {rows.map((p) => (p.totalUnits === 0 && !p.billed ? (
            <button
              key={p.id}
              type="button"
              title={`Open ${p.name}`}
              onClick={() => navigate(`/properties/${p.id}`)}
              className="flex min-w-0 flex-col border border-dashed border-slate-300 px-2.5 py-1.5 text-left transition-colors hover:border-[#0B3B2E] hover:bg-white"
            >
              <p className="w-full truncate text-xs font-extrabold text-slate-600">{p.name}</p>
              <p className="my-auto w-full text-center text-[11px] text-slate-500">No {termUnits.toLowerCase()} yet</p>
            </button>
          ) : (
            <button
              key={p.id}
              type="button"
              title={`${p.name}: view ${termTenants.toLowerCase()}`}
              onClick={() => navigate('/tenants', { state: { tabTitle: termTenants, listFilters: { property: p.name } } })}
              className="flex min-w-0 flex-col justify-between gap-1 border border-slate-200 bg-white px-2.5 py-1.5 text-left transition-colors hover:border-[#0B3B2E]"
            >
              <p className="w-full truncate text-xs font-extrabold text-slate-800">{p.name}</p>
              <Meter
                label="Occupancy"
                pct={p.totalUnits ? p.occupancyRate : null}
                note={p.totalUnits ? `${p.occupiedUnits}/${p.totalUnits} occupied · ${p.vacantUnits} vacant` : `No ${termUnits.toLowerCase()} yet`}
              />
              {p.billed !== undefined && (
                <Meter
                  neutral={!due}
                  label="Collection"
                  pct={p.rate}
                  note={p.billed > 0 ? `${fmtKES(p.paid)} of ${fmtKES(p.billed, false)}` : 'Nothing billed'}
                  title={`${fullKES(p.paid)} paid of ${fullKES(p.billed)} billed`}
                />
              )}
            </button>
          )))}
        </div>
      )}
    </DashboardCard>
  );
};

export default React.memo(PropertiesOverview);
