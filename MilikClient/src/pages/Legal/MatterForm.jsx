// Open a matter (with its conflict check) or edit one. The conflict check sits inside the form: the matter
// can only be opened once a check covering the client and every party is clear, or cleared by override.
import React, { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { useSelector } from 'react-redux';
import { toast } from 'react-toastify';
import { FaPlus, FaTrash, FaSearch, FaTimes, FaUserPlus } from 'react-icons/fa';
import LegalShell from './LegalShell';
import AppSelect from '../../components/common/AppSelect';
import CurrencyInput from '../../components/common/CurrencyInput';
import Spinner from '../../components/common/Spinner';
import {
  Section, Required, ReasonModal, labelClass, inputClass, tableInputClass, footerBtn, footerPrimary, footerDark, iconBtnDanger,
} from '../../components/Clients/Billing/BillingUi';
import { ClientPicker, ConflictResult } from '../../components/Legal/legalUi';
import { FEE_OPTIONS, ROLE_OPTIONS, SIDE_OPTIONS, nameKey, useLegalPeople, useLegalSettings } from '../../components/Legal/legalShared';
import { useTabState } from '../../hooks/useTabState';
import { clearDirty } from '../../utils/unsavedChanges';
import { selectCurrentCompany, selectCurrentUser } from '../../redux/selectors';
import { hasCompanyPermission } from '../../utils/permissions';
import { clientsApi } from '../../services/clientsApi';
import { conflictsApi, mattersApi, unwrapData, apiError } from '../../services/legalApi';
import TextArea from "../../components/common/TextArea";

const NEW_ROUTE = '/legal/matters/new';
const FORM_ID = 'legal-matter-form';
const th = 'px-2 py-1 text-left text-[10px] font-black uppercase tracking-widest text-white';
const td = 'px-1 py-0.5 border-r border-gray-100';
const isoDay = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');
const idOf = (v) => (v && typeof v === 'object' ? v._id : v) || '';

const blankParty = () => ({ name: '', side: 'opposing', role: 'defendant', idNumber: '', taxPin: '', phone: '', representedBy: '' });

const emptyForm = (userId) => ({
  client: null,
  title: '',
  description: '',
  practiceArea: '',
  matterType: '',
  stage: '',
  court: { name: '', station: '', division: '', caseNumber: '' },
  parties: [],
  responsibleAdvocate: userId || '',
  originatingAdvocate: '',
  team: [],
  feeArrangement: { type: 'hourly', fixedAmount: '', estimate: '' },
  limitationDate: '',
  filePlace: '',
  openedAt: isoDay(new Date()),
});

const fromMatter = (m) => ({
  client: m.client || null,
  title: m.title || '',
  description: m.description || '',
  practiceArea: m.practiceArea || '',
  matterType: m.matterType || '',
  stage: m.stage || '',
  court: { name: '', station: '', division: '', caseNumber: '', ...(m.court || {}) },
  parties: (m.parties || []).map((p) => ({ ...blankParty(), ...p })),
  responsibleAdvocate: idOf(m.responsibleAdvocate),
  originatingAdvocate: idOf(m.originatingAdvocate),
  team: (m.team || []).map(idOf),
  feeArrangement: { type: m.feeArrangement?.type || 'hourly', fixedAmount: m.feeArrangement?.fixedAmount || '', estimate: m.feeArrangement?.estimate || '' },
  limitationDate: isoDay(m.limitationDate),
  filePlace: m.fileLocation?.place || '',
  openedAt: isoDay(m.openedAt),
});

const MatterForm = () => {
  const { id } = useParams();
  const isEdit = Boolean(id);
  const navigate = useNavigate();
  const location = useLocation();
  const company = useSelector(selectCurrentCompany);
  const user = useSelector(selectCurrentUser);
  const canOverride = hasCompanyPermission(user, company, 'legalConflicts', 'override', 'legal');
  const canRun = hasCompanyPermission(user, company, 'legalConflicts', 'run', 'legal');
  const canAddClient = hasCompanyPermission(user, company, 'clientRecords', 'create', 'clients');
  const settings = useLegalSettings();
  const people = useLegalPeople();

  // A new matter's draft lives in tab state, so a trip to add a new client doesn't lose it.
  const [newDraft, setNewDraft] = useTabState(`${NEW_ROUTE}:draft`, () => emptyForm(user?._id));
  const [newCheck, setNewCheck] = useTabState(`${NEW_ROUTE}:check`, null);
  const [editForm, setEditForm] = useState(null);
  const [editCheck, setEditCheck] = useState(null);
  const form = isEdit ? editForm : newDraft;
  const setForm = isEdit ? setEditForm : setNewDraft;
  const check = isEdit ? editCheck : newCheck;
  const setCheck = isEdit ? setEditCheck : setNewCheck;

  const [matter, setMatter] = useState(null);
  const [loading, setLoading] = useState(isEdit);
  const [running, setRunning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [overriding, setOverriding] = useState(false);

  // ── Load (edit) ──
  useEffect(() => {
    if (!isEdit) return undefined;
    let alive = true;
    setLoading(true);
    mattersApi.get(id)
      .then((res) => { if (!alive) return; const m = unwrapData(res); setMatter(m); setEditForm(fromMatter(m)); setEditCheck(null); })
      .catch((err) => toast.error(apiError(err, 'Could not load the matter')))
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [id, isEdit]);

  // ── Back from "New client" with the client just created ──
  const newClientId = location.state?.newClientId;
  useEffect(() => {
    if (isEdit || !newClientId) return;
    clientsApi.get(newClientId)
      .then((res) => {
        const c = res.data?.data || res.data?.client;
        if (c?._id) setNewDraft((f) => ({ ...f, client: c }));
      })
      .catch(() => {})
      .finally(() => navigate(location.pathname, { replace: true, state: {} }));
  }, [newClientId]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }));
  const setCourt = (key, value) => setForm((f) => ({ ...f, court: { ...f.court, [key]: value } }));
  const setFee = (key, value) => setForm((f) => ({ ...f, feeArrangement: { ...f.feeArrangement, [key]: value } }));
  const setParty = (i, key, value) => setForm((f) => ({ ...f, parties: f.parties.map((p, j) => (j === i ? { ...p, [key]: value } : p)) }));

  // ── Lookups ──
  const areaOptions = useMemo(() => (settings?.practiceAreas || []).filter((a) => a.active || a.code === form?.practiceArea)
    .map((a) => ({ value: a.code, label: `${a.name} · ${a.code}` })), [settings, form?.practiceArea]);
  const types = useMemo(() => (settings?.matterTypes || []).filter((t) => t.practiceArea === form?.practiceArea && (t.active || t.key === form?.matterType)),
    [settings, form?.practiceArea, form?.matterType]);
  const typeOptions = useMemo(() => types.map((t) => ({ value: t.key, label: t.name })), [types]);
  const stageOptions = useMemo(() => (types.find((t) => t.key === form?.matterType)?.stages || []).map((s) => ({ value: s, label: s })),
    [types, form?.matterType]);
  const peopleOptions = useMemo(() => people.map((p) => ({ value: p._id, label: p.name })), [people]);
  const peopleName = useMemo(() => Object.fromEntries(people.map((p) => [p._id, p.name])), [people]);

  // ── Which names the conflict check must cover ──
  const originalKeys = useMemo(() => new Set(matter
    ? [matter.client?.name, ...(matter.parties || []).map((p) => p.name)].map(nameKey) : []), [matter]);
  const partiesNamed = (form?.parties || []).filter((p) => p.name.trim());
  const namesToCheck = useMemo(() => {
    if (!form) return [];
    const all = isEdit ? partiesNamed : [...(form.client ? [{ name: form.client.name, side: 'ours', client: true }] : []), ...partiesNamed];
    const seen = new Set();
    return all.filter((p) => {
      const k = nameKey(p.name);
      if (!k || seen.has(k) || (isEdit && originalKeys.has(k))) return false;
      seen.add(k);
      return true;
    });
  }, [form, isEdit, originalKeys]); // eslint-disable-line react-hooks/exhaustive-deps

  const checkedKeys = useMemo(() => new Set((check?.terms || []).map((t) => t.key)), [check]);
  const checkCovers = namesToCheck.every((p) => checkedKeys.has(nameKey(p.name)));
  const needsCheck = namesToCheck.length > 0;
  const checkOk = !needsCheck || (check && checkCovers && check.cleared);
  const checkStale = Boolean(check) && !checkCovers;

  const runCheck = async () => {
    if (!namesToCheck.length) { toast.info(isEdit ? 'No new names to check.' : 'Choose the client first.'); return; }
    setRunning(true);
    try {
      const terms = namesToCheck.map((p) => (p.client
        ? { name: p.name, side: 'ours', idNumber: form.client.idNumber || '', taxPin: form.client.taxPin || '' }
        : { name: p.name.trim(), side: p.side, idNumber: p.idNumber, taxPin: p.taxPin }));
      const res = await conflictsApi.run({
        terms,
        purpose: isEdit ? `New parties on ${matter?.matterNumber}` : `New matter: ${form.title || form.client?.name || ''}`.trim(),
        reference: isEdit ? matter?.matterNumber : '',
        ...(isEdit ? { excludeMatter: id } : {}),
      });
      setCheck(unwrapData(res));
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

  // The draft is kept in tab state, so this hop loses nothing: don't let the unsaved-changes guard ask.
  const goNewClient = () => {
    clearDirty(NEW_ROUTE);
    navigate('/legal/clients/new', { state: { returnTo: NEW_ROUTE, tabTitle: 'New Client' } });
  };

  // ── Save ──
  const payload = () => ({
    title: form.title,
    description: form.description,
    practiceArea: form.practiceArea,
    matterType: form.matterType,
    stage: form.stage,
    court: form.court,
    parties: partiesNamed.map(({ _id, name, side, role, idNumber, taxPin, phone, representedBy }) => ({
      ...(_id ? { _id } : {}), name: name.trim(), side, role, idNumber, taxPin, phone, representedBy,
    })),
    responsibleAdvocate: form.responsibleAdvocate,
    originatingAdvocate: form.originatingAdvocate || null,
    team: form.team,
    feeArrangement: { type: form.feeArrangement.type, fixedAmount: Number(form.feeArrangement.fixedAmount || 0), estimate: Number(form.feeArrangement.estimate || 0) },
    limitationDate: form.limitationDate || null,
    ...(needsCheck && check ? { conflictCheck: check._id } : {}),
  });

  const save = async (e) => {
    e?.preventDefault();
    if (!isEdit && !form.client) { toast.error('Choose the client'); return; }
    if (!form.title.trim()) { toast.error('Give the matter a title'); return; }
    if (!form.practiceArea || !form.matterType) { toast.error('Choose the practice area and matter type'); return; }
    if (!form.responsibleAdvocate) { toast.error('Choose the advocate in charge'); return; }
    if (!checkOk) { toast.error(checkStale ? 'Names changed since the check. Run the conflict check again.' : 'Run the conflict check first'); return; }
    setSaving(true);
    try {
      if (isEdit) {
        await mattersApi.update(id, payload());
        toast.success('Matter saved');
        navigate(`/legal/matters/${id}`, { replace: true, state: { tabTitle: matter?.matterNumber } });
      } else {
        const res = await mattersApi.open({ ...payload(), client: form.client._id, openedAt: form.openedAt, fileLocation: { place: form.filePlace } });
        const m = unwrapData(res);
        toast.success(`Matter ${m.matterNumber} opened`);
        setNewDraft(emptyForm(user?._id));
        setNewCheck(null);
        navigate(`/legal/matters/${m._id}`, { replace: true, state: { tabTitle: m.matterNumber } });
      }
    } catch (err) {
      toast.error(apiError(err, isEdit ? 'Could not save the matter' : 'Could not open the matter'));
    } finally {
      setSaving(false);
    }
  };

  if (loading || !form) {
    return <LegalShell><div className="flex flex-1 items-center justify-center"><Spinner /></div></LegalShell>;
  }

  const closed = matter?.status === 'closed';
  const locked = saving || closed;
  const feeNeedsAmount = ['fixed', 'retainer', 'mixed'].includes(form.feeArrangement.type);
  const teamOptions = peopleOptions.filter((o) => o.value !== form.responsibleAdvocate && !form.team.includes(o.value));

  let checkHint = '';
  if (!needsCheck) checkHint = isEdit ? '' : 'Choose the client, add the parties, then run the conflict check.';
  else if (!check) checkHint = isEdit ? `New ${namesToCheck.length === 1 ? 'name' : 'names'} on the matter: run a conflict check before saving.` : 'Run the conflict check before opening the matter.';
  else if (checkStale) checkHint = 'Names changed since the last check. Run it again.';
  else if (!check.cleared) {
    const found = check.status === 'conflict' ? 'a conflict' : 'a possible conflict';
    checkHint = canOverride
      ? `The check found ${found}. Clear it with a reason, or change the parties.`
      : `The check found ${found}. Someone with the override right must clear it.`;
  }

  return (
    <LegalShell>
      <form id={FORM_ID} onSubmit={save} className="flex-1 overflow-y-auto p-2">
        {closed && <p className="mb-2 border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800">This matter is closed. Reopen it before making changes.</p>}
        <fieldset disabled={locked} className="grid gap-2 xl:grid-cols-2">
          <div className="space-y-2">
            <Section title={isEdit ? `Matter ${matter?.matterNumber || ''}` : 'Client & matter'}>
              <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
                <div className="col-span-2 md:col-span-4">
                  <div className="flex items-end justify-between">
                    <label className={labelClass}>Client<Required /></label>
                    {!isEdit && canAddClient && (
                      <button type="button" onClick={goNewClient} className="mb-1 inline-flex items-center gap-1 text-[11px] font-bold text-[#0B3B2E] hover:underline">
                        <FaUserPlus size={10} /> New client
                      </button>
                    )}
                  </div>
                  <ClientPicker value={form.client} onChange={(c) => set('client', c)} disabled={isEdit} inputClass={inputClass} />
                </div>
                <div className="col-span-2 md:col-span-4">
                  <label className={labelClass}>Title<Required /></label>
                  <input className={inputClass} value={form.title} onChange={(e) => set('title', e.target.value)} maxLength={200} placeholder="e.g. Kamau v Equity Bank: wrongful auction" />
                </div>
                <div className="col-span-2">
                  <label className={labelClass}>Practice area<Required /></label>
                  <AppSelect size="sm" value={form.practiceArea} options={areaOptions} placeholder="Choose…"
                    onChange={(v) => setForm((f) => ({ ...f, practiceArea: v || '', matterType: '', stage: '' }))} />
                </div>
                <div className="col-span-2">
                  <label className={labelClass}>Matter type<Required /></label>
                  <AppSelect size="sm" value={form.matterType} options={typeOptions} placeholder={form.practiceArea ? 'Choose…' : 'Choose the area first'} disabled={!form.practiceArea}
                    onChange={(v) => {
                      const first = types.find((t) => t.key === v)?.stages?.[0] || '';
                      setForm((f) => ({ ...f, matterType: v || '', stage: first }));
                    }} />
                </div>
                <div className="col-span-2">
                  <label className={labelClass}>Stage</label>
                  <AppSelect size="sm" value={form.stage} options={stageOptions} placeholder={stageOptions.length ? 'Choose…' : 'No stages set'} disabled={!stageOptions.length}
                    onChange={(v) => set('stage', v || '')} />
                </div>
                {!isEdit && (
                  <div>
                    <label className={labelClass}>Opened on</label>
                    <input type="date" className={inputClass} value={form.openedAt} onChange={(e) => set('openedAt', e.target.value)} max={isoDay(new Date())} />
                  </div>
                )}
                <div>
                  <label className={labelClass} title="Last day to file. The diary warns ahead of it.">Limitation date</label>
                  <input type="date" className={inputClass} value={form.limitationDate} onChange={(e) => set('limitationDate', e.target.value)} />
                </div>
                <div className="col-span-2 md:col-span-4">
                  <label className={labelClass}>Description</label>
                  <TextArea value={form.description} onChange={(e) => set('description', e.target.value)} maxLength={2000} placeholder="Instructions received, what the client wants" />
                </div>
              </div>
            </Section>

            <Section title="Court">
              <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
                <div className="col-span-2">
                  <label className={labelClass}>Court</label>
                  <input className={inputClass} value={form.court.name} onChange={(e) => setCourt('name', e.target.value)} placeholder="e.g. High Court" />
                </div>
                <div className="col-span-2">
                  <label className={labelClass}>Case number</label>
                  <input className={inputClass} value={form.court.caseNumber} onChange={(e) => setCourt('caseNumber', e.target.value)} placeholder="e.g. HCCC E123 of 2026" />
                </div>
                <div className="col-span-2">
                  <label className={labelClass}>Station</label>
                  <input className={inputClass} value={form.court.station} onChange={(e) => setCourt('station', e.target.value)} placeholder="e.g. Milimani" />
                </div>
                <div className="col-span-2">
                  <label className={labelClass}>Division</label>
                  <input className={inputClass} value={form.court.division} onChange={(e) => setCourt('division', e.target.value)} placeholder="e.g. Commercial & Tax" />
                </div>
              </div>
            </Section>

            <Section title="People & fees">
              <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
                <div className="col-span-2">
                  <label className={labelClass}>Advocate in charge<Required /></label>
                  <AppSelect size="sm" searchable value={form.responsibleAdvocate} options={peopleOptions} placeholder="Choose…"
                    onChange={(v) => setForm((f) => ({ ...f, responsibleAdvocate: v || '', team: f.team.filter((t) => t !== v) }))} />
                </div>
                <div className="col-span-2">
                  <label className={labelClass} title="Who brought the client in">Originating advocate</label>
                  <AppSelect size="sm" searchable clearable value={form.originatingAdvocate} options={peopleOptions} placeholder="Same as in charge"
                    onChange={(v) => set('originatingAdvocate', v || '')} />
                </div>
                <div className="col-span-2 md:col-span-4">
                  <label className={labelClass}>Team</label>
                  <div className="flex flex-wrap items-center gap-1">
                    {form.team.map((t) => (
                      <span key={t} className="inline-flex h-7 items-center gap-1.5 border border-slate-300 bg-slate-50 px-2 text-xs font-semibold text-slate-800">
                        {peopleName[t] || 'User'}
                        <button type="button" onClick={() => set('team', form.team.filter((x) => x !== t))} className="text-slate-400 hover:text-slate-700"><FaTimes size={8} /></button>
                      </span>
                    ))}
                    <div className="w-56">
                      <AppSelect size="sm" searchable value="" options={teamOptions} placeholder="Add a team member…"
                        onChange={(v) => v && set('team', [...form.team, v])} />
                    </div>
                  </div>
                </div>
                <div className="col-span-2">
                  <label className={labelClass}>Fee arrangement</label>
                  <AppSelect size="sm" value={form.feeArrangement.type} options={FEE_OPTIONS} onChange={(v) => setFee('type', v || 'hourly')} />
                </div>
                {feeNeedsAmount && (
                  <div>
                    <label className={labelClass}>{form.feeArrangement.type === 'retainer' ? 'Retainer amount' : 'Agreed fee'}</label>
                    <CurrencyInput className={inputClass} value={form.feeArrangement.fixedAmount} onChange={(e) => setFee('fixedAmount', e.target.value)} />
                  </div>
                )}
                <div>
                  <label className={labelClass} title="What the client was told the matter may cost">Fee estimate</label>
                  <CurrencyInput className={inputClass} value={form.feeArrangement.estimate} onChange={(e) => setFee('estimate', e.target.value)} />
                </div>
                {!isEdit && (
                  <div className="col-span-2">
                    <label className={labelClass}>File kept at</label>
                    <input className={inputClass} value={form.filePlace} onChange={(e) => set('filePlace', e.target.value)} placeholder="e.g. Registry cabinet B" />
                  </div>
                )}
              </div>
            </Section>
          </div>

          <div className="space-y-2">
            <Section
              bodyClass="p-0"
              title={(
                <div className="flex items-center justify-between">
                  <h3 className="text-[11px] font-black uppercase tracking-wide text-slate-800">Parties</h3>
                  <button type="button" onClick={() => set('parties', [...form.parties, blankParty()])} className="inline-flex items-center gap-1 text-[11px] font-bold text-[#0B3B2E] hover:underline">
                    <FaPlus size={9} /> Add party
                  </button>
                </div>
              )}
            >
              <table className="w-full table-fixed text-xs">
                <thead className="bg-[#0B3B2E]">
                  <tr>
                    <th className={`${th} w-[28%]`}>Name</th>
                    <th className={`${th} w-[17%]`}>Side</th>
                    <th className={`${th} w-[17%]`}>Role</th>
                    <th className={`${th} w-[16%]`}>ID / PIN</th>
                    <th className={`${th} w-[17%]`}>Advocates</th>
                    <th className={`${th} w-[5%]`} />
                  </tr>
                </thead>
                <tbody>
                  {form.parties.length === 0 && (
                    <tr><td colSpan={6} className="px-3 py-4 text-center text-xs text-slate-400">No other parties yet. Add the other side, and anyone else involved, so the conflict check covers them.</td></tr>
                  )}
                  {form.parties.map((p, i) => (
                    <tr key={p._id || i} className="border-b border-gray-100">
                      <td className={td}><input className={tableInputClass} value={p.name} onChange={(e) => setParty(i, 'name', e.target.value)} placeholder="Full name or company" maxLength={120} /></td>
                      <td className={td}><AppSelect size="sm" value={p.side} options={SIDE_OPTIONS} onChange={(v) => setParty(i, 'side', v || 'opposing')} /></td>
                      <td className={td}><AppSelect size="sm" value={p.role} options={ROLE_OPTIONS} onChange={(v) => setParty(i, 'role', v || 'other')} /></td>
                      <td className={td}><input className={tableInputClass} value={p.idNumber || p.taxPin} onChange={(e) => {
                        const v = e.target.value.toUpperCase();
                        setForm((f) => ({ ...f, parties: f.parties.map((x, j) => (j === i ? { ...x, ...(/^[A-Z]\d/.test(v) ? { taxPin: v, idNumber: '' } : { idNumber: v, taxPin: '' }) } : x)) }));
                      }} placeholder="Optional" maxLength={30} /></td>
                      <td className={td}><input className={tableInputClass} value={p.representedBy} onChange={(e) => setParty(i, 'representedBy', e.target.value)} placeholder="Their advocates" maxLength={120} /></td>
                      <td className="px-1 text-center"><button type="button" title="Remove" className={iconBtnDanger} onClick={() => set('parties', form.parties.filter((_, j) => j !== i))}><FaTrash size={10} /></button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Section>

            <Section
              title={(
                <div className="flex items-center justify-between">
                  <h3 className="text-[11px] font-black uppercase tracking-wide text-slate-800">Conflict check</h3>
                  {needsCheck && <span className="text-[10px] font-semibold text-slate-500">{namesToCheck.length} {namesToCheck.length === 1 ? 'name' : 'names'} to search</span>}
                </div>
              )}
            >
              {!needsCheck && isEdit && <p className="text-xs text-slate-500">No new names. Saving doesn&apos;t need a new check.</p>}
              {needsCheck && (
                <p className="mb-2 text-[11px] text-slate-600">
                  Searches every client and every party on every matter, by name (any order, small typos, initials) and by ID or PIN.
                </p>
              )}
              {checkStale && <p className="mb-2 text-xs font-bold text-amber-700">Names changed since this check. Run it again.</p>}
              <ConflictResult check={checkStale ? null : check} />
              {needsCheck && (canRun || canOverride) && (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {canRun && (
                    <button type="button" onClick={runCheck} disabled={running || locked} className={footerDark}>
                      <FaSearch size={10} /> {running ? 'Searching…' : check ? 'Run again' : 'Run conflict check'}
                    </button>
                  )}
                  {check && !checkStale && !check.cleared && canOverride && (
                    <button type="button" className={footerDark} onClick={() => setOverriding(true)}>Clear with a reason…</button>
                  )}
                </div>
              )}
              {needsCheck && !canRun && <p className="text-xs text-amber-700">You don&apos;t have the right to run conflict checks. Ask a partner.</p>}
            </Section>
          </div>
        </fieldset>
      </form>

      <div className="flex-shrink-0 border-t border-slate-200 bg-white px-3 py-2">
        <div className="flex items-center justify-end gap-2">
          {checkHint && <span className="mr-auto text-[11px] font-semibold text-slate-600">{checkHint}</span>}
          <button type="button" className={footerBtn} onClick={() => navigate(isEdit ? `/legal/matters/${id}` : '/legal/matters', { replace: true })} disabled={saving}>Cancel</button>
          {!isEdit && (
            <button type="button" className={footerBtn} disabled={saving} onClick={() => { setNewDraft(emptyForm(user?._id)); setNewCheck(null); }}>Clear</button>
          )}
          <button type="submit" form={FORM_ID} className={footerPrimary} disabled={locked || !checkOk}>
            {saving ? 'Saving…' : isEdit ? 'Save' : 'Open matter'}
          </button>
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
};

export default MatterForm;
