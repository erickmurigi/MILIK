import React from 'react';
import { useNavigate } from 'react-router-dom';
import { FaArrowRight, FaClipboardList, FaFileAlt, FaFileInvoiceDollar, FaHome, FaMoneyCheckAlt, FaReceipt, FaTools } from 'react-icons/fa';
import DashboardCard from './DashboardCard';
import { useTerms } from '../../hooks/useTerm';

// Each row opens its list already filtered to exactly the records it counted (listFilters is read by useArrivalFilters).
// Listed most urgent first.
const QuickActions = ({ summary, isLandlord }) => {
  const navigate = useNavigate();
  const t = useTerms('unit', 'units', 'landlord', 'receipts', 'invoices', 'lease');

  const items = [
    { field: 'overdueInvoiceCount', label: `Overdue ${t.invoices}`, icon: FaFileInvoiceDollar, route: '/invoices/rental', tabTitle: `Rental ${t.invoices}`, listFilters: { status: 'Overdue' } },
    { field: 'unpostedReceiptCount', label: `Unposted ${t.receipts}`, icon: FaReceipt, route: '/receipts', tabTitle: t.receipts, listFilters: { status: 'unposted' } },
    { field: 'pendingMaintenance', label: 'Pending maintenance', icon: FaTools, route: '/maintenances', tabTitle: 'Maintenance', listFilters: { status: 'pending' } },
    { field: 'leasesExpiringSoonCount', label: `${t.lease}s expired or ending in 30 days`, icon: FaFileAlt, route: '/agreements', tabTitle: 'Agreements', listFilters: { expiringOnly: true } },
    { field: 'draftVoucherCount', label: 'Vouchers awaiting approval', icon: FaMoneyCheckAlt, route: '/financial/payment-vouchers', tabTitle: 'Payment Vouchers', listFilters: { status: 'draft' } },
    ...(isLandlord ? [] : [{ field: 'pendingStatementCount', label: `${t.landlord} statements to settle`, icon: FaClipboardList, route: '/landlord/processed-statements', tabTitle: 'Processed Statements', listFilters: { tab: 'outstanding' } }]),
    { field: 'vacantUnits', label: `Vacant ${t.units}`, icon: FaHome, route: '/vacants', tabTitle: `${t.unit} Availability`, listFilters: { status: 'vacant' } },
  ].filter((item) => !summary || summary[item.field] !== undefined);

  const live = items.filter((item) => summary?.[item.field] > 0).length;

  return (
    <DashboardCard
      title="Action Centre"
      className="shrink-0"
      right={<span className="text-[10px] font-bold text-[#0B3B2E]">{live} need{live === 1 ? 's' : ''} attention</span>}
    >
      <div className="divide-y divide-slate-100">
        {items.map(({ field, label, icon: Icon, route, tabTitle, listFilters }) => {
          const count = summary?.[field];
          return (
            <button
              key={field}
              type="button"
              onClick={() => navigate(route, { state: { tabTitle, listFilters } })}
              className="flex w-full items-center gap-2 px-3 py-1 text-left hover:bg-[#F1F6F3]"
            >
              <Icon className="shrink-0 text-xs text-[#0B3B2E]" />
              <span className="min-w-0 flex-1 truncate text-xs font-semibold text-slate-700" title={label}>{label}</span>
              <span className={`shrink-0 text-xs font-extrabold tabular-nums ${count > 0 ? 'text-[#C8511A]' : 'text-slate-400'}`}>{count ?? '…'}</span>
              <FaArrowRight size={9} className="shrink-0 text-slate-300" />
            </button>
          );
        })}
      </div>
    </DashboardCard>
  );
};

export default React.memo(QuickActions);
