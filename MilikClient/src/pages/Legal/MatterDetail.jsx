// One matter: header facts, then Overview / Parties / Conflict checks. Diary, time, fee notes and the
// client account join as tabs when those parts ship.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useSelector } from 'react-redux';
import { toast } from 'react-toastify';
import { FaEdit, FaFolderOpen, FaLock, FaLockOpen, FaTrash } from 'react-icons/fa';
import LegalShell from './LegalShell';
import Modal from '../../components/common/Modal';
import AppSelect from '../../components/common/AppSelect';
import Spinner from '../../components/common/Spinner';
import {
  Section, Metric, TabStrip, EmptyNote, ReasonModal, barBtn, barDanger, labelClass, inputClass, footerBtn, footerPrimary, cell, cellLast,
} from '../../components/Clients/Billing/BillingUi';
import { ConflictResult, LegalPill } from '../../components/Legal/legalUi';
import { FEE_OPTIONS, SIDE_LABEL, checkPillStatus, personName, roleLabel, useLegalPeople, useLegalSettings } from '../../components/Legal/legalShared';
import { useTabState } from '../../hooks/useTabState';
import { selectCurrentCompany, selectCurrentUser } from '../../redux/selectors';
import { hasCompanyPermission } from '../../utils/permissions';
import { fmtDate } from '../../utils/dates';
import { money } from '../../components/Clients/clientHelpers';
import { mattersApi, unwrapData, apiError } from '../../services/legalApi';
import TextArea from "../../components/common/TextArea";

const th = 'px-3 py-1 text-left text-[10px] font-black uppercase tracking-widest text-white';

const KV = ({ label, children }) => (
  <div className="flex justify-between gap-3 border-b border-slate-100 py-1 text-xs last:border-b-0">
    <span className="shrink-0 text-slate-500">{label}</span>
    <span className="truncate text-right font-semibold text-slate-900">{children || '—'}</span>
  </div>
);

const daysTo = (d) => (d ? Math.ceil((new Date(d).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86400000) : null);

const MatterDetail = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const company = useSelector(selectCurrentCompany);
  const user = useSelector(selectCurrentUser);
  const can = (action) => hasCompanyPermission(user, company, 'legalMatters', action, 'legal');
  const settings = useLegalSettings();
  const people = useLegalPeople();

  const [tab, setTab] = useTabState(`/legal/matters/${id}:tab`, 'overview');
  const [matter, setMatter] = useState(null);
  const [loading, setLoading] = useState(true);
  const [modal, setModal] = useState(null); // 'file' | 'close' | 'reopen' | 'delete'
  const [busy, setBusy] = useState(false);
  const [notes, setNotes] = useState('');
  const [filePlace, setFilePlace] = useState('');
  const [fileHolder, setFileHolder] = useState('');

  const load = useCallback(() => {
    setLoading(true);
    return mattersApi.get(id)
      .then((res) => setMatter(unwrapData(res)))
      .catch((err) => toast.error(apiError(err, 'Could not load the matter')))
      .finally(() => setLoading(false));
  }, [id]);
  useEffect(() => { load(); }, [load]);

  const areaName = useMemo(() => Object.fromEntries((settings?.practiceAreas || []).map((a) => [a.code, a.name])), [settings]);
  const typeName = useMemo(() => Object.fromEntries((settings?.matterTypes || []).map((t) => [t.key, t.name])), [settings]);
  const peopleOptions = useMemo(() => people.map((p) => ({ value: p._id, label: p.name })), [people]);

  const act = async (fn, success) => {
    setBusy(true);
    try {
      await fn();
      toast.success(success);
      setModal(null);
      await load();
    } catch (err) {
      toast.error(apiError(err, 'That did not work'));
    } finally {
      setBusy(false);
    }
  };

  if (loading && !matter) return <LegalShell><div className="flex flex-1 items-center justify-center"><Spinner /></div></LegalShell>;
  if (!matter) return <LegalShell><EmptyNote>Matter not found.</EmptyNote></LegalShell>;

  const closed = matter.status === 'closed';
  const limitDays = daysTo(matter.limitationDate);
  const fee = matter.feeArrangement || {};
  const feeLabel = FEE_OPTIONS.find((o) => o.value === fee.type)?.label || '—';
  const courtLine = [matter.court?.name, matter.court?.station, matter.court?.division].filter(Boolean).join(' · ');
  const checks = [...(matter.conflictChecks || [])].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

  const openFileModal = () => {
    setFilePlace(matter.fileLocation?.place || '');
    setFileHolder(matter.fileLocation?.heldBy?._id || '');
    setModal('file');
  };

  return (
    <LegalShell>
      {/* Action bar */}
      <div className="flex flex-none flex-wrap items-center gap-1.5 border-b border-slate-200 bg-white px-2 py-1">
        <span className="text-sm font-black text-slate-900">{matter.matterNumber}</span>
        <span className="truncate text-xs text-slate-700">· {matter.title}</span>
        <LegalPill status={matter.status} />
        <div className="ml-auto flex items-center gap-1">
          {can('update') && !closed && <button type="button" className={barBtn} onClick={() => navigate(`/legal/matters/${id}/edit`, { state: { tabTitle: `Edit ${matter.matterNumber}` } })}><FaEdit size={10} /> Edit</button>}
          {can('update') && <button type="button" className={barBtn} onClick={openFileModal}><FaFolderOpen size={10} /> Move file</button>}
          {can('update') && !closed && (
            <button type="button" className={barBtn} disabled={busy}
              onClick={() => act(() => mattersApi.update(id, { status: matter.status === 'on_hold' ? 'open' : 'on_hold' }), matter.status === 'on_hold' ? 'Matter back to open' : 'Matter put on hold')}>
              {matter.status === 'on_hold' ? 'Resume' : 'Put on hold'}
            </button>
          )}
          {can('close') && !closed && <button type="button" className={barBtn} onClick={() => { setNotes(''); setModal('close'); }}><FaLock size={10} /> Close matter</button>}
          {can('close') && closed && <button type="button" className={barBtn} onClick={() => setModal('reopen')}><FaLockOpen size={10} /> Reopen</button>}
          {can('delete') && <button type="button" className={barDanger} onClick={() => setModal('delete')}><FaTrash size={10} /> Delete</button>}
        </div>
      </div>

      {/* Facts */}
      <div className="grid flex-none grid-cols-2 gap-y-1.5 border-b border-slate-200 bg-white px-3 py-2 md:grid-cols-6">
        <Metric label="Client" value={matter.client?.name || '—'} sub={[matter.client?.clientCode, matter.client?.phone].filter(Boolean).join(' · ')} />
        <Metric label="Type" value={typeName[matter.matterType] || matter.matterType} sub={areaName[matter.practiceArea] || matter.practiceArea} />
        <Metric label="Stage" value={matter.stage || '—'} />
        <Metric label="Advocate in charge" value={personName(matter.responsibleAdvocate) || '—'} sub={matter.team?.length ? `+ ${matter.team.length} on the team` : ''} />
        <Metric label="Case no." value={matter.court?.caseNumber || '—'} sub={matter.court?.name || ''} />
        <Metric
          label="Limitation"
          value={matter.limitationDate ? fmtDate(matter.limitationDate) : '—'}
          sub={limitDays == null ? '' : limitDays < 0 ? `${Math.abs(limitDays)} days past` : `${limitDays} days left`}
          tone={limitDays != null && limitDays <= 30 && !closed ? 'text-red-700' : 'text-slate-900'}
        />
      </div>

      <TabStrip
        tabs={[
          { key: 'overview', label: 'Overview' },
          { key: 'parties', label: 'Parties', count: matter.parties?.length || 0 },
          { key: 'conflicts', label: 'Conflict checks', count: checks.length },
        ]}
        active={tab}
        onChange={setTab}
      />

      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {tab === 'overview' && (
          <div className="grid gap-2 xl:grid-cols-3">
            <Section title="Matter">
              <KV label="Opened">{fmtDate(matter.openedAt)}{matter.openedBy ? ` · ${personName(matter.openedBy)}` : ''}</KV>
              <KV label="Practice area">{areaName[matter.practiceArea] || matter.practiceArea}</KV>
              <KV label="Matter type">{typeName[matter.matterType] || matter.matterType}</KV>
              <KV label="Stage">{matter.stage}</KV>
              <KV label="Court">{courtLine}</KV>
              <KV label="Case number">{matter.court?.caseNumber}</KV>
              {closed && <KV label="Closed">{fmtDate(matter.closedAt)}{matter.closedBy ? ` · ${personName(matter.closedBy)}` : ''}</KV>}
              {matter.description && <p className="mt-2 whitespace-pre-wrap text-xs text-slate-700">{matter.description}</p>}
              {closed && matter.closingNotes && <p className="mt-2 whitespace-pre-wrap border-t border-slate-100 pt-2 text-xs text-slate-700"><span className="font-bold">Closing notes: </span>{matter.closingNotes}</p>}
            </Section>
            <Section title="People & fees">
              <KV label="Advocate in charge">{personName(matter.responsibleAdvocate)}</KV>
              <KV label="Originating advocate">{personName(matter.originatingAdvocate) || personName(matter.responsibleAdvocate)}</KV>
              <KV label="Team">{(matter.team || []).map(personName).join(', ')}</KV>
              <KV label="Fee arrangement">{feeLabel}</KV>
              {Number(fee.fixedAmount) > 0 && <KV label={fee.type === 'retainer' ? 'Retainer' : 'Agreed fee'}>KES {money(fee.fixedAmount)}</KV>}
              {Number(fee.estimate) > 0 && <KV label="Fee estimate">KES {money(fee.estimate)}</KV>}
            </Section>
            <Section title="Client & file">
              <KV label="Client">{matter.client?.name}</KV>
              <KV label="Phone">{matter.client?.phone}</KV>
              <KV label="Email">{matter.client?.email}</KV>
              <KV label={matter.client?.clientType === 'individual' ? 'ID / passport' : 'Registration no.'}>{matter.client?.idNumber}</KV>
              <KV label="KRA PIN">{matter.client?.taxPin}</KV>
              <KV label="File kept at">{matter.fileLocation?.place}</KV>
              <KV label="File with">{personName(matter.fileLocation?.heldBy)}</KV>
              {matter.fileLocation?.updatedAt && <KV label="File moved">{fmtDate(matter.fileLocation.updatedAt)}</KV>}
            </Section>
          </div>
        )}

        {tab === 'parties' && (
          <div className="border border-slate-200">
            <table className="w-full table-fixed text-xs">
              <thead className="bg-[#0B3B2E]">
                <tr>
                  <th className={`${th} w-[30%]`}>Name</th>
                  <th className={`${th} w-[13%]`}>Side</th>
                  <th className={`${th} w-[14%]`}>Role</th>
                  <th className={`${th} w-[15%]`}>ID / PIN</th>
                  <th className={`${th} w-[28%]`}>Advocates</th>
                </tr>
              </thead>
              <tbody>
                <tr className="border-b border-gray-100 bg-emerald-50/40">
                  <td className={`${cell} truncate font-semibold text-slate-900`}>{matter.client?.name}{matter.client?.phone && <span className="ml-1.5 font-normal text-slate-500">· {matter.client.phone}</span>}</td>
                  <td className={cell}>Our client</td>
                  <td className={cell}>Client</td>
                  <td className={`${cell} truncate`}>{matter.client?.idNumber || matter.client?.taxPin || '-'}</td>
                  <td className={cellLast}>Us</td>
                </tr>
                {(matter.parties || []).map((p) => (
                  <tr key={p._id} className="border-b border-gray-100 odd:bg-white even:bg-slate-50/50">
                    <td className={`${cell} truncate font-semibold text-slate-900`}>{p.name}{p.phone && <span className="ml-1.5 font-normal text-slate-500">· {p.phone}</span>}</td>
                    <td className={`${cell} ${p.side === 'opposing' ? 'font-semibold text-red-700' : ''}`}>{SIDE_LABEL[p.side] || p.side}</td>
                    <td className={cell}>{roleLabel(p.role)}</td>
                    <td className={`${cell} truncate`}>{p.idNumber || p.taxPin || '-'}</td>
                    <td className={`${cellLast} truncate`}>{p.representedBy || '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!matter.parties?.length && <EmptyNote>No other parties on this matter.</EmptyNote>}
          </div>
        )}

        {tab === 'conflicts' && (
          <div className="space-y-2">
            {!checks.length && <EmptyNote>No conflict checks linked to this matter.</EmptyNote>}
            {checks.map((c) => (
              <Section
                key={c._id}
                title={(
                  <div className="flex items-center gap-2 text-[11px]">
                    <LegalPill status={checkPillStatus(c)} />
                    <span className="font-bold text-slate-800">{fmtDate(c.createdAt)}</span>
                    <span className="truncate text-slate-600">· {personName(c.searchedBy)} · {(c.terms || []).map((t) => t.name).join(', ')}</span>
                  </div>
                )}
              >
                <ConflictResult check={c} />
              </Section>
            ))}
          </div>
        )}
      </div>

      {modal === 'file' && (
        <Modal
          title={`Move file · ${matter.matterNumber}`}
          size="sm"
          onClose={() => !busy && setModal(null)}
          footer={(
            <>
              <button type="button" className={footerBtn} onClick={() => setModal(null)} disabled={busy}>Cancel</button>
              <button type="button" className={footerPrimary} disabled={busy}
                onClick={() => act(() => mattersApi.moveFile(id, { place: filePlace, heldBy: fileHolder || null }), 'File location updated')}>
                {busy ? 'Saving…' : 'Save'}
              </button>
            </>
          )}
        >
          <div className="space-y-2">
            <div>
              <label className={labelClass}>Kept at</label>
              <input autoFocus className={inputClass} value={filePlace} onChange={(e) => setFilePlace(e.target.value)} maxLength={120} placeholder="e.g. Registry cabinet B, court, archive box 14" />
            </div>
            <div>
              <label className={labelClass}>With</label>
              <AppSelect size="sm" searchable clearable value={fileHolder} options={peopleOptions} placeholder="Nobody (in its place)" onChange={(v) => setFileHolder(v || '')} />
            </div>
          </div>
        </Modal>
      )}

      {modal === 'close' && (
        <Modal
          title={`Close ${matter.matterNumber}`}
          size="sm"
          onClose={() => !busy && setModal(null)}
          footer={(
            <>
              <button type="button" className={footerBtn} onClick={() => setModal(null)} disabled={busy}>Cancel</button>
              <button type="button" className={footerPrimary} disabled={busy} onClick={() => act(() => mattersApi.close(id, notes.trim()), 'Matter closed')}>
                {busy ? 'Closing…' : 'Close matter'}
              </button>
            </>
          )}
        >
          <p className="mb-2 text-xs text-slate-700">A closed matter can&apos;t be changed until it is reopened. It stays searchable and in conflict checks.</p>
          <label className={labelClass}>Closing notes</label>
          <TextArea autoFocus value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} placeholder="Outcome, where the file went, anything to know later" />
        </Modal>
      )}

      {modal === 'reopen' && (
        <ReasonModal
          title={`Reopen ${matter.matterNumber}`}
          message="The matter goes back to open and can be changed again."
          confirmLabel="Reopen"
          danger={false}
          withReason={false}
          onClose={() => setModal(null)}
          onConfirm={() => act(() => mattersApi.reopen(id), 'Matter reopened')}
        />
      )}

      {modal === 'delete' && (
        <ReasonModal
          title={`Delete ${matter.matterNumber}`}
          message="Only for a matter opened by mistake. Its number is not reused. Once time, fee notes or client money are recorded, close the matter instead."
          confirmLabel="Delete matter"
          withReason={false}
          onClose={() => setModal(null)}
          onConfirm={async () => {
            try {
              await mattersApi.remove(id);
              toast.success('Matter deleted');
              navigate('/legal/matters', { replace: true });
            } catch (err) {
              toast.error(apiError(err, 'Could not delete the matter'));
            }
          }}
        />
      )}
    </LegalShell>
  );
};

export default MatterDetail;
