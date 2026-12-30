// Stand-alone conflict check (at enquiry, before anyone is a client) and the view of a past check.
// /legal/conflicts/new runs a search; /legal/conflicts/:id shows one, with override when it is blocked.
import React, { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useSelector } from 'react-redux';
import { toast } from 'react-toastify';
import { FaPlus, FaSearch, FaTrash } from 'react-icons/fa';
import LegalShell from './LegalShell';
import AppSelect from '../../components/common/AppSelect';
import Spinner from '../../components/common/Spinner';
import {
  Section, ReasonModal, labelClass, inputClass, tableInputClass, footerBtn, footerPrimary, footerDark, iconBtnDanger, EmptyNote,
} from '../../components/Clients/Billing/BillingUi';
import { ConflictResult, LegalPill } from '../../components/Legal/legalUi';
import { SIDE_OPTIONS, checkPillStatus, personName } from '../../components/Legal/legalShared';
import { useTabState } from '../../hooks/useTabState';
import { selectCurrentCompany, selectCurrentUser } from '../../redux/selectors';
import { hasCompanyPermission } from '../../utils/permissions';
import { fmtDate } from '../../utils/dates';
import { conflictsApi, unwrapData, apiError } from '../../services/legalApi';
import TextArea from "../../components/common/TextArea";

const NEW_ROUTE = '/legal/conflicts/new';
const th = 'px-2 py-1 text-left text-[10px] font-black uppercase tracking-widest text-white';
const td = 'px-1 py-0.5 border-r border-gray-100';
const blankTerm = (side = 'ours') => ({ name: '', side, idPin: '' });
const toTerm = ({ name, side, idPin }) => {
  const v = String(idPin || '').trim().toUpperCase();
  return { name: name.trim(), side, ...(/^[A-Z]\d/.test(v) ? { taxPin: v } : { idNumber: v }) };
};

const ConflictCheckRun = () => {
  const { id } = useParams();
  const isView = Boolean(id) && id !== 'new';
  const navigate = useNavigate();
  const company = useSelector(selectCurrentCompany);
  const user = useSelector(selectCurrentUser);
  const canRun = hasCompanyPermission(user, company, 'legalConflicts', 'run', 'legal');
  const canOverride = hasCompanyPermission(user, company, 'legalConflicts', 'override', 'legal');

  const [terms, setTerms] = useTabState(`${NEW_ROUTE}:terms`, () => [blankTerm('ours'), blankTerm('opposing')]);
  const [purpose, setPurpose] = useTabState(`${NEW_ROUTE}:purpose`, '');
  const [reference, setReference] = useTabState(`${NEW_ROUTE}:reference`, '');
  const [check, setCheck] = useState(null);
  const [loading, setLoading] = useState(isView);
  const [running, setRunning] = useState(false);
  const [overriding, setOverriding] = useState(false);

  useEffect(() => {
    if (!isView) { setCheck(null); return undefined; }
    let alive = true;
    setLoading(true);
    conflictsApi.get(id)
      .then((res) => { if (alive) setCheck(unwrapData(res)); })
      .catch((err) => toast.error(apiError(err, 'Could not load the conflict check')))
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [id, isView]);

  const setTerm = (i, key, value) => setTerms((list) => list.map((t, j) => (j === i ? { ...t, [key]: value } : t)));
  const named = terms.filter((t) => t.name.trim());

  const run = async (e) => {
    e?.preventDefault();
    if (!named.length) { toast.error('Enter at least one name'); return; }
    setRunning(true);
    try {
      const res = await conflictsApi.run({ terms: named.map(toTerm), purpose, reference });
      const c = unwrapData(res);
      setTerms([blankTerm('ours'), blankTerm('opposing')]);
      setPurpose('');
      setReference('');
      navigate(`/legal/conflicts/${c._id}`, { replace: true, state: { tabTitle: `Check ${fmtDate(c.createdAt)}` } });
    } catch (err) {
      toast.error(apiError(err, 'Could not run the conflict check'));
    } finally {
      setRunning(false);
    }
  };

  const override = async (reason) => {
    if (reason.length < 10) { toast.error('Give a fuller reason (at least 10 characters)'); return; }
    try {
      const res = await conflictsApi.override(check._id, reason);
      setCheck(unwrapData(res));
      setOverriding(false);
      toast.success('Conflict cleared by override');
    } catch (err) {
      toast.error(apiError(err, 'Could not clear the conflict'));
    }
  };

  if (loading) return <LegalShell><div className="flex flex-1 items-center justify-center"><Spinner /></div></LegalShell>;

  // ── A past check ──
  if (isView) {
    if (!check) return <LegalShell><EmptyNote>Conflict check not found.</EmptyNote></LegalShell>;
    return (
      <LegalShell>
        <div className="flex-1 overflow-y-auto p-2">
          <div className="grid gap-2 xl:grid-cols-3">
            <Section title="Search">
              <div className="space-y-1 text-xs">
                <p className="flex items-center gap-2"><LegalPill status={checkPillStatus(check)} /><span className="font-semibold text-slate-800">{fmtDate(check.createdAt)}</span><span className="text-slate-500">· {personName(check.searchedBy)}</span></p>
                {check.purpose && <p className="text-slate-700"><span className="text-slate-500">Purpose: </span>{check.purpose}</p>}
                {check.reference && <p className="text-slate-700"><span className="text-slate-500">Reference: </span>{check.reference}</p>}
                {check.matter?._id && (
                  <p className="text-slate-700"><span className="text-slate-500">Used to open: </span>
                    <button type="button" className="font-semibold text-[#0B3B2E] hover:underline" onClick={() => navigate(`/legal/matters/${check.matter._id}`, { state: { tabTitle: check.matter.matterNumber } })}>
                      {check.matter.matterNumber} · {check.matter.title}
                    </button>
                  </p>
                )}
              </div>
              <table className="mt-2 w-full text-xs">
                <thead className="bg-[#0B3B2E]"><tr><th className={th}>Name</th><th className={th}>Side</th><th className={th}>ID / PIN</th></tr></thead>
                <tbody>
                  {(check.terms || []).map((t, i) => (
                    <tr key={i} className="border-b border-gray-100">
                      <td className="px-2 py-1 font-semibold text-slate-900">{t.name}</td>
                      <td className="px-2 py-1 text-slate-700">{SIDE_OPTIONS.find((o) => o.value === t.side)?.label || t.side}</td>
                      <td className="px-2 py-1 text-slate-700">{t.idNumber || t.taxPin || '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Section>
            <Section title="Result" className="xl:col-span-2">
              <ConflictResult check={check}>
                {!check.cleared && canOverride && (
                  <button type="button" className={footerDark} onClick={() => setOverriding(true)}>Clear with a reason…</button>
                )}
              </ConflictResult>
            </Section>
          </div>
        </div>
        <div className="flex-shrink-0 border-t border-slate-200 bg-white px-3 py-2">
          <div className="flex items-center justify-end gap-2">
            <button type="button" className={footerBtn} onClick={() => navigate('/legal/conflicts')}>Register</button>
            {canRun && <button type="button" className={footerPrimary} onClick={() => navigate(NEW_ROUTE)}><FaSearch size={10} /> New check</button>}
          </div>
        </div>
        {overriding && (
          <ReasonModal
            title="Clear conflict by override"
            message="This is recorded against your name in the audit log. Say why the firm can act despite the match (for example: different person, client consent obtained, information barrier in place)."
            confirmLabel="Clear conflict"
            onClose={() => setOverriding(false)}
            onConfirm={override}
          />
        )}
      </LegalShell>
    );
  }

  // ── New search ──
  return (
    <LegalShell>
      <form id="legal-conflict-run" onSubmit={run} className="flex-1 overflow-y-auto p-2">
        <fieldset disabled={running || !canRun} className="grid gap-2 xl:grid-cols-3">
          <Section
            className="xl:col-span-2"
            bodyClass="p-0"
            title={(
              <div className="flex items-center justify-between">
                <h3 className="text-[11px] font-black uppercase tracking-wide text-slate-800">Names to search</h3>
                <button type="button" onClick={() => setTerms([...terms, blankTerm('opposing')])} className="inline-flex items-center gap-1 text-[11px] font-bold text-[#0B3B2E] hover:underline">
                  <FaPlus size={9} /> Add name
                </button>
              </div>
            )}
          >
            <table className="w-full table-fixed text-xs">
              <thead className="bg-[#0B3B2E]">
                <tr>
                  <th className={`${th} w-[45%]`}>Name</th>
                  <th className={`${th} w-[25%]`}>Side</th>
                  <th className={`${th} w-[24%]`}>ID / PIN</th>
                  <th className={`${th} w-[6%]`} />
                </tr>
              </thead>
              <tbody>
                {terms.map((t, i) => (
                  <tr key={i} className="border-b border-gray-100">
                    <td className={td}><input autoFocus={i === 0} className={tableInputClass} value={t.name} onChange={(e) => setTerm(i, 'name', e.target.value)} placeholder={t.side === 'ours' ? 'Prospective client' : 'Other party'} maxLength={120} /></td>
                    <td className={td}><AppSelect size="sm" value={t.side} options={SIDE_OPTIONS} onChange={(v) => setTerm(i, 'side', v || 'opposing')} /></td>
                    <td className={td}><input className={tableInputClass} value={t.idPin} onChange={(e) => setTerm(i, 'idPin', e.target.value.toUpperCase())} placeholder="Optional" maxLength={30} /></td>
                    <td className="px-1 text-center">
                      <button type="button" title="Remove" className={iconBtnDanger} disabled={terms.length === 1} onClick={() => setTerms(terms.filter((_, j) => j !== i))}><FaTrash size={10} /></button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="px-3 py-2 text-[11px] text-slate-600">
              Every client and every party on every matter is searched, by name (any word order, small typos, initials) and by ID number or KRA PIN.
              Someone on the other side who is, or was, the firm&apos;s client is a conflict.
            </p>
          </Section>
          <Section title="About this search">
            <div className="space-y-2">
              <div>
                <label className={labelClass}>Purpose</label>
                <TextArea value={purpose} onChange={(e) => setPurpose(e.target.value)} maxLength={200} placeholder="e.g. Enquiry: land dispute in Kiambu" />
              </div>
              <div>
                <label className={labelClass}>Reference</label>
                <input className={inputClass} value={reference} onChange={(e) => setReference(e.target.value)} maxLength={60} placeholder="Optional" />
              </div>
            </div>
          </Section>
        </fieldset>
      </form>
      <div className="flex-shrink-0 border-t border-slate-200 bg-white px-3 py-2">
        <div className="flex items-center justify-end gap-2">
          {!canRun && <span className="mr-auto text-[11px] text-slate-500">Running conflict checks needs the &quot;Run conflict checks&quot; right.</span>}
          <button type="button" className={footerBtn} onClick={() => navigate('/legal/conflicts')} disabled={running}>Cancel</button>
          <button type="submit" form="legal-conflict-run" className={footerPrimary} disabled={running || !canRun || !named.length}>
            <FaSearch size={10} /> {running ? 'Searching…' : 'Run check'}
          </button>
        </div>
      </div>
    </LegalShell>
  );
};

export default ConflictCheckRun;
