import React from 'react';
import { useNavigate } from 'react-router-dom';
import { FaReceipt, FaTools, FaUserMinus, FaUserPlus } from 'react-icons/fa';
import DashboardCard from './DashboardCard';
import { fullKES } from './dashboardUtils';
import { useTerms } from '../../hooks/useTerm';

const fmtRel = (value) => {
  const d = new Date(value);
  const mins = Math.floor((Date.now() - d.getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  if (mins < 1440) return `${Math.floor(mins / 60)}h ago`;
  if (mins < 10080) return `${Math.floor(mins / 1440)}d ago`;
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
};

const RecentActivity = ({ summary }) => {
  const navigate = useNavigate();
  const { tenant, unit, receipt } = useTerms('tenant', 'unit', 'receipt');
  const statement = (item) => `/tenant/${item.refId}/statement`;
  const types = {
    receipt: { icon: FaReceipt, title: (i) => `${receipt} ${i.number} · ${fullKES(i.amount)}`, to: () => '/receipts', filters: (i) => ({ search: i.number, status: 'all' }) },
    moveIn: { icon: FaUserPlus, title: () => `${tenant} added`, to: statement },
    moveOut: { icon: FaUserMinus, title: () => `${tenant} moved out`, to: statement },
    maintenance: { icon: FaTools, title: () => 'Maintenance request', to: () => '/maintenances' },
  };
  const items = summary?.activity || [];

  return (
    <DashboardCard title="Recent Activity" className="flex min-h-0 flex-1 flex-col">
      <div className="max-h-72 min-h-0 divide-y divide-slate-100 overflow-y-auto xl:max-h-none xl:flex-1">
        {items.length === 0 && <p className="py-8 text-center text-xs font-semibold text-slate-400">{summary ? 'No activity yet.' : 'Loading…'}</p>}
        {items.map((item) => {
          const { icon: Icon, title, to, filters } = types[item.type];
          const detail = [item.name, item.unit && `${unit} ${item.unit}`].filter(Boolean).join(' · ');
          return (
            <button key={item.id} type="button" onClick={() => navigate(to(item), { state: { listFilters: filters?.(item) } })} className="flex w-full items-center gap-2 px-3 py-1 text-left hover:bg-[#F1F6F3]">
              <Icon className="shrink-0 text-xs text-[#0B3B2E]" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[11px] font-bold text-slate-800">{title(item)}</span>
                <span className="block truncate text-[10px] text-slate-500" title={detail}>{detail}</span>
              </span>
              <span className="shrink-0 text-[10px] text-slate-400">{fmtRel(item.time)}</span>
            </button>
          );
        })}
      </div>
    </DashboardCard>
  );
};

export default React.memo(RecentActivity);
