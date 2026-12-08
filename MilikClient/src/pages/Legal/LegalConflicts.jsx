// Conflict register: every search the firm has run, newest first, with its result and the matter it opened.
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
import { checkPillStatus, personName } from '../../components/Legal/legalShared';
import { useTabState } from '../../hooks/useTabState';
import { useChangeEffect } from '../../hooks/useChangeEffect';
import { usePagedList } from '../../hooks/usePagedList';
import { selectCurrentCompany, selectCurrentUser } from '../../redux/selectors';
import { hasCompanyPermission } from '../../utils/permissions';
import { fmtDate } from '../../utils/dates';
import { conflictsApi, apiError } from '../../services/legalApi';

const ROUTE = '/legal/conflicts';
const STATUS_OPTIONS = [
  { value: 'clear', label: 'Clear' },
  { value: 'possible_conflict', label: 'Possible conflict' },
  { value: 'conflict', label: 'Conflict' },
];

const LegalConflicts = () => {
  const navigate = useNavigate();
  const company = useSelector(selectCurrentCompany);
  const user = useSelector(selectCurrentUser);
  const canRun = hasCompanyPermission(user, company, 'legalConflicts', 'run', 'legal');

  const [search, setSearch] = useTabState(`${ROUTE}:search`, '');
  const [query, setQuery] = useTabState(`${ROUTE}:query`, '');
  const [status, setStatus] = useTabState(`${ROUTE}:status`, '');
  const [page, setPage] = useTabState(`${ROUTE}:page`, 1);
  const [limit, setLimit] = useTabState(`${ROUTE}:limit`, 50);
  const debounceRef = useRef(null);

  const params = useMemo(() => {
    const p = { business: company?._id, page, limit };
    if (query) p.search = query;
    if (status) p.status = status;
    return p;
  }, [company?._id, page, limit, query, status]);

  const onError = useCallback((err) => toast.error(apiError(err, 'Could not load conflict checks')), []);
  const { rows, total, pages, loading, prefetchPage } = usePagedList(ROUTE, params, conflictsApi.page, { onError });
  useChangeEffect(() => { setPage(1); }, [query, status, limit]);

  const onSearch = (value) => {
    setSearch(value);
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => setQuery(value.trim()), 350);
  };
  const reset = () => { setSearch(''); setQuery(''); setStatus(''); };
  const isFiltered = Boolean(query || status);
  const open = useCallback((c) => navigate(`/legal/conflicts/${c._id}`, { state: { tabTitle: `Check ${fmtDate(c.createdAt)}` } }), [navigate]);

  return (
    <LegalShell>
      <ListToolbar>
        <Chip>Checks: {total.toLocaleString()}</Chip>
        <ListToolbar.Divider />
        <div className="relative shrink-0">
          <FaSearch className="pointer-events-none absolute left-1.5 top-1/2 -translate-y-1/2 text-[8px] text-slate-400" />
          <ListToolbar.Input value={search} onChange={(e) => onSearch(e.target.value)} placeholder="Name searched…" width="w-56" className="pl-5 pr-5" />
          {search && <button type="button" onClick={() => onSearch('')} className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"><FaTimes size={8} /></button>}
        </div>
        <AppSelect compact clearable placeholder="Any result" value={status} onChange={(v) => setStatus(v || '')} options={STATUS_OPTIONS} />
        <ListToolbar.Divider />
        <ListToolbar.Button variant="outline" onClick={reset} disabled={!isFiltered}>Reset</ListToolbar.Button>
        <ListToolbar.Divider />
        {canRun && <ListToolbar.Button icon={FaPlus} onClick={() => navigate('/legal/conflicts/new')}>Run Check</ListToolbar.Button>}
      </ListToolbar>

      <MilikTable
        tableFixed
        columns={[
          { label: 'Date', width: '9%' },
          { label: 'Names searched', width: '33%' },
          { label: 'Purpose', width: '18%' },
          { label: 'Result', width: '16%' },
          { label: 'Matter', width: '12%' },
          { label: 'By', width: '9%' },
        ]}
        actionsWidth="3%"
        rows={rows}
        loading={loading && rows.length === 0}
        empty={isFiltered ? 'No checks match these filters' : 'No conflict checks yet.'}
        onRowClick={open}
        renderRow={(c) => (
          <>
            <td className={`${cell} tabular-nums text-slate-700`}>{fmtDate(c.createdAt)}</td>
            <td className={`${cell} truncate font-semibold text-slate-900`} title={(c.terms || []).map((t) => t.name).join(', ')}>
              {(c.terms || []).map((t) => t.name).join(', ')}
            </td>
            <td className={`${cell} truncate text-slate-700`}>{[c.purpose, c.reference].filter(Boolean).join(' · ') || '-'}</td>
            <td className={`${cell} truncate`}>
              <LegalPill status={checkPillStatus(c)} />
              {(c.conflictHits > 0 || c.relatedHits > 0) && (
                <span className="ml-1.5 text-slate-500">
                  {[c.conflictHits ? `${c.conflictHits} conflict` : '', c.relatedHits ? `${c.relatedHits} related` : ''].filter(Boolean).join(' · ')}
                </span>
              )}
            </td>
            <td className={`${cell} truncate`}>
              {c.matter?._id
                ? <button type="button" className="font-semibold text-[#0B3B2E] hover:underline" onClick={(e) => { e.stopPropagation(); navigate(`/legal/matters/${c.matter._id}`, { state: { tabTitle: c.matter.matterNumber } }); }}>{c.matter.matterNumber}</button>
                : <span className="text-slate-400">-</span>}
            </td>
            <td className={`${cellLast} truncate text-slate-700`}>{personName(c.searchedBy) || '-'}</td>
          </>
        )}
        renderActions={(c) => (
          <div className="flex justify-end">
            <button type="button" title="Open" className={iconBtn} onClick={() => open(c)}><FaEye size={12} /></button>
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
        label="checks"
      />
    </LegalShell>
  );
};

export default LegalConflicts;
