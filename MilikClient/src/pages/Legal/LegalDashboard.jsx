// Milik Legal dashboard. Until matters, the diary and the client account are live, it shows the firm's
// setup progress and what each part of Milik Legal covers. Each panel gets its real figures as its
// screen ships (today's diary, unclosed entries, unbilled work, client money held).
import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSelector } from 'react-redux';
import { FaCheckCircle, FaRegCircle, FaArrowRight } from 'react-icons/fa';
import LegalShell from './LegalShell';
import { Section, Chip } from '../../components/Clients/Billing/BillingUi';
import { selectCurrentUser, selectCurrentCompany } from '../../redux/selectors';
import { hasCompanyPermission } from '../../utils/permissions';
import { clientsApi } from '../../services/clientsApi';
import { legalSettingsApi, mattersApi, unwrapData } from '../../services/legalApi';

const PARTS = [
  { title: 'Clients & KYC', text: 'One client list shared with billing, with ID and KRA PIN for conflict checks.', live: true },
  { title: 'Settings', text: 'Matter numbers, practice areas, stages, rates, fee note and reminder rules.', live: true },
  { title: 'Matters & conflict check', text: 'Open a matter only after a recorded conflict search across every client and party.', live: true },
  { title: 'Client account', text: 'Client money kept apart from office money, per client and matter, never below zero.' },
  { title: 'Court diary', text: 'Every court date closed with an outcome and a next date. Morning SMS to each advocate.' },
  { title: 'Time & disbursements', text: 'Timer on web and phone, 6-minute units, disbursements from office or client money.' },
  { title: 'Fee notes', text: 'Built from unbilled work, partner approval, eTIMS, withholding tax and interest.' },
  { title: 'Reports', text: 'Unbilled work, aged fees, realisation, client account listing and reconciliation.' },
];

const Step = ({ done, title, action, onClick }) => (
  <li className="flex items-center gap-2 border-b border-gray-100 px-3 py-1.5 last:border-b-0">
    {done ? <FaCheckCircle size={12} className="shrink-0 text-emerald-600" /> : <FaRegCircle size={12} className="shrink-0 text-slate-400" />}
    <span className={`flex-1 text-xs ${done ? 'text-slate-500' : 'font-semibold text-slate-900'}`}>{title}</span>
    {onClick && (
      <button type="button" onClick={onClick} className="inline-flex items-center gap-1 text-[11px] font-bold text-[#0B3B2E] hover:underline">
        {action} <FaArrowRight size={9} />
      </button>
    )}
  </li>
);

const LegalDashboard = () => {
  const navigate = useNavigate();
  const user = useSelector(selectCurrentUser);
  const company = useSelector(selectCurrentCompany);
  const canSeeClients = hasCompanyPermission(user, company, 'clientRecords', 'view', 'clients');
  const canSeeSettings = hasCompanyPermission(user, company, 'legalSettings', 'view', 'legal');
  const canSeeMatters = hasCompanyPermission(user, company, 'legalMatters', 'view', 'legal');
  const canOpenMatter = hasCompanyPermission(user, company, 'legalMatters', 'create', 'legal');
  const [matterCounts, setMatterCounts] = useState(null); // { active, all }
  const [clientTotal, setClientTotal] = useState(null);
  const [settingsReviewed, setSettingsReviewed] = useState(false);

  useEffect(() => {
    let alive = true;
    if (canSeeClients) {
      clientsApi.list({ limit: 1 })
        .then((res) => { if (alive) setClientTotal(res?.data?.pagination?.total ?? 0); })
        .catch(() => {});
    }
    if (canSeeSettings) {
      legalSettingsApi.get()
        .then((res) => { if (alive) setSettingsReviewed(Boolean(unwrapData(res)?.updatedBy)); })
        .catch(() => {});
    }
    if (canSeeMatters) {
      Promise.all([mattersApi.page({ status: 'active', limit: 1 }), mattersApi.page({ status: 'all', limit: 1 })])
        .then(([active, all]) => { if (alive) setMatterCounts({ active: active.total, all: all.total }); })
        .catch(() => {});
    }
    return () => { alive = false; };
  }, [canSeeClients, canSeeSettings, canSeeMatters]);

  return (
    <LegalShell>
      <div className="flex flex-nowrap items-center gap-1.5 overflow-x-auto border-b border-slate-200 px-2 py-1.5">
        <Chip title="Clients on record" onClick={canSeeClients ? () => navigate('/legal/clients') : undefined}>Clients: {clientTotal ?? '-'}</Chip>
        {canSeeMatters && <Chip title="Open and on-hold matters" onClick={() => navigate('/legal/matters')}>Active matters: {matterCounts?.active ?? '-'}</Chip>}
      </div>
      <div className="grid flex-1 content-start gap-2 overflow-y-auto p-2 xl:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <Section title="Get started" bodyClass="p-0">
          <ul>
            <Step done={settingsReviewed} title="Set your matter numbers, practice areas and fee note rules" action="Settings" onClick={canSeeSettings ? () => navigate('/legal/settings') : null} />
            <Step done={(clientTotal || 0) > 0} title="Add your clients, with ID or KRA PIN" action="Add client" onClick={canSeeClients ? () => navigate('/legal/clients/new') : null} />
            <Step done={(matterCounts?.all || 0) > 0} title="Run a conflict check and open your first matter" action="New matter" onClick={canOpenMatter ? () => navigate('/legal/matters/new') : null} />
          </ul>
        </Section>

        <Section title="What Legal covers" bodyClass="p-0">
          <ul className="grid sm:grid-cols-2">
            {PARTS.map((part) => (
              <li key={part.title} className="flex items-start gap-2 border-b border-r border-gray-100 px-3 py-2">
                <span className={`mt-0.5 shrink-0 border px-1 py-px text-[9px] font-bold uppercase tracking-wide ${part.live ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-slate-200 bg-slate-50 text-slate-500'}`}>
                  {part.live ? 'Live' : 'Next'}
                </span>
                <span className="text-xs">
                  <span className="font-semibold text-slate-900">{part.title}</span>
                  <span className="block text-[11px] text-slate-500">{part.text}</span>
                </span>
              </li>
            ))}
          </ul>
        </Section>
      </div>
    </LegalShell>
  );
};

export default LegalDashboard;
