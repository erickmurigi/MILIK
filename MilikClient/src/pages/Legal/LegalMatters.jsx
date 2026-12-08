// Matters list: one thin row per matter (number · title, client, court case, advocate, stage, status).
import React, { useCallback, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSelector } from 'react-redux';
import { toast } from 'react-toastify';
import { FaPlus, FaSearch, FaTimes, FaEye } from 'react-icons/fa';
import LegalShell from './LegalShell';
import ListToolbar from '../../components/common/ListToolbar';
import MilikTable from '../../components/common/MilikTable';
import PaginationBar from '../../components/PaginationBar';
import AppSelect from '../../components/common/AppSelect';
import { Chip, cell, cellLast, iconBtn } from '../../components/Clients/Billing/BillingUi';
import { LegalPill } from '../../components/Legal/legalUi';
import { MATTER_STATUS_OPTIONS, personName, useLegalPeople, useLegalSettings } from '../../components/Legal/legalShared';
import { useTabState } from '../../hooks/useTabState';
import { useChangeEffect } from '../../hooks/useChangeEffect';
import { usePagedList } from '../../hooks/usePagedList';
import { selectCurrentCompany, selectCurrentUser } from '../../redux/selectors';
import { hasCompanyPermission } from '../../utils/permissions';
import { fmtDate } from '../../utils/dates';
import { mattersApi, apiError } from '../../services/legalApi';

const ROUTE = '/legal/matters';

const LegalMatters = () => {
  const navigate = useNavigate();
  const company = useSelector(selectCurrentCompany);
  const user = useSelector(selectCurrentUser);
  const canCreate = hasCompanyPermission(user, company, 'legalMatters', 'create', 'legal');
  const settings = useLegalSettings();
  const people = useLegalPeople();

  const [search, setSearch] = useTabState(`${ROUTE}:search`, '');
  const [query, setQuery] = useTabState(`${ROUTE}:query`, '');
  const [status, setStatus] = useTabState(`${ROUTE}:status`, 'active');
  const [area, setArea] = useTabState(`${ROUTE}:area`, '');
  const [advocate, setAdvocate] = useTabState(`${ROUTE}:advocate`, '');
  const [page, setPage] = useTabState(`${ROUTE}:page`, 1);
  const [limit, setLimit] = useTabState(`${ROUTE}:limit`, 50);
  const debounceRef = useRef(null);

  const params = useMemo(() => {
    const p = { business: company?._id, page, limit, status: status || 'active' };
    if (query) p.search = query;
    if (area) p.practiceArea = area;
    if (advocate) p.advocate = advocate;
    return p;
  }, [company?._id, page, limit, status, query, area, advocate]);

  const onError = useCallback((err) => toast.error(apiError(err, 'Could not load matters')), []);
  const { rows, total, pages, loading, prefetchPage } = usePagedList(ROUTE, params, mattersApi.page, { onError });
  useChangeEffect(() => { setPage(1); }, [query, status, area, advocate, limit]);

  const onSearch = (value) => {
    setSearch(value);
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => setQuery(value.trim()), 350);
  };
  const reset = () => { setSearch(''); setQuery(''); setStatus('active'); setArea(''); setAdvocate(''); };
  const isFiltered = Boolean(query || area || advocate || status !== 'active');

  const areaOptions = useMemo(() => (settings?.practiceAreas || []).map((a) => ({ value: a.code, label: a.name })), [settings]);
  const typeName = useMemo(() => Object.fromEntries((settings?.matterTypes || []).map((t) => [t.key, t.name])), [settings]);
  const peopleOptions = useMemo(() => people.map((p) => ({ value: p._id, label: p.name })), [people]);
  const open = useCallback((m) => navigate(`/legal/matters/${m._id}`, { state: { tabTitle: m.matterNumber } }), [navigate]);

  return (
    <LegalShell>
      <ListToolbar>
        <Chip>Matters: {total.toLocaleString()}</Chip>
        <ListToolbar.Divider />
        <div className="relative shrink-0">
          <FaSearch className="pointer-events-none absolute left-1.5 top-1/2 -translate-y-1/2 text-[8px] text-slate-400" />
          <ListToolbar.Input value={search} onChange={(e) => onSearch(e.target.value)} placeholder="Number, title, case no., client or party…" width="w-64" className="pl-5 pr-5" />
          {search && <button type="button" onClick={() => onSearch('')} className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"><FaTimes size={8} /></button>}
        </div>
        <AppSelect compact value={status} onChange={(v) => setStatus(v || 'active')} options={MATTER_STATUS_OPTIONS} />
        <AppSelect compact clearable placeholder="All areas" value={area} onChange={(v) => setArea(v || '')} options={areaOptions} />
        <AppSelect compact clearable searchable placeholder="Any advocate" value={advocate} onChange={(v) => setAdvocate(v || '')} options={peopleOptions} />
        <ListToolbar.Divider />
        <ListToolbar.Button variant="outline" onClick={reset} disabled={!isFiltered}>Reset</ListToolbar.Button>
        <ListToolbar.Divider />
        {canCreate && <ListToolbar.Button icon={FaPlus} onClick={() => navigate('/legal/matters/new')}>New Matter</ListToolbar.Button>}
      </ListToolbar>

      <MilikTable
        tableFixed
        columns={[
          { label: 'Matter', width: '30%' },
          { label: 'Client', width: '18%' },
          { label: 'Court · case no.', width: '16%' },
          { label: 'Advocate', width: '12%' },
          { label: 'Stage', width: '10%' },
          { label: 'Opened', width: '7%' },
          { label: 'Status', width: '7%' },
        ]}
        actionsWidth="4%"
        rows={rows}
        loading={loading && rows.length === 0}
        empty={isFiltered ? 'No matters match these filters' : 'No matters yet. Open the first one with New Matter.'}
        onRowClick={open}
        renderRow={(m) => (
          <>
            <td className={`${cell} truncate`} title={m.title}>
              <span className="font-bold text-slate-900">{m.matterNumber}</span>
              <span className="ml-1.5 font-normal text-slate-700">· {m.title}</span>
            </td>
            <td className={`${cell} truncate`}>
              <span className="font-semibold text-slate-900">{m.client?.name || '-'}</span>
              {m.client?.phone && <span className="ml-1.5 text-slate-500">· {m.client.phone}</span>}
            </td>
            <td className={`${cell} truncate text-slate-700`}>
              {m.court?.caseNumber || m.court?.name ? [m.court?.name, m.court?.caseNumber].filter(Boolean).join(' · ') : <span className="text-slate-400">{typeName[m.matterType] || '-'}</span>}
            </td>
            <td className={`${cell} truncate text-slate-700`}>{personName(m.responsibleAdvocate) || '-'}</td>
            <td className={`${cell} truncate text-slate-700`}>{m.stage || '-'}</td>
            <td className={`${cell} tabular-nums text-slate-700`}>{fmtDate(m.openedAt)}</td>
            <td className={cellLast}><LegalPill status={m.status} /></td>
          </>
        )}
        renderActions={(m) => (
          <div className="flex justify-end">
            <button type="button" title="Open" className={iconBtn} onClick={() => open(m)}><FaEye size={12} /></button>
          </div>
        )}
      />

      <PaginationBar
        page={page}
        pages={pages}
        total={total}
        pageSize={limit}
        onPageChange={setPage}
        onPageSizeChange={setLimit}
        onPrefetch={prefetchPage}
        loading={loading}
        label="matters"
      />
    </LegalShell>
  );
};

export default LegalMatters;
