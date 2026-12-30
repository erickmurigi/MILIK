// Milik Legal settings: matter numbers, practice areas and matter types, time and fee note rules,
// client account approvals and diary reminders. One compact page (house rule for settings).
import React, { useEffect, useMemo, useState } from 'react';
import { tellOtherTabs } from '../../utils/settingsSync';
import { useNavigate } from 'react-router-dom';
import { useSelector } from 'react-redux';
import { toast } from 'react-toastify';
import { FaTrash } from 'react-icons/fa';
import LegalShell from './LegalShell';
import CurrencyInput from '../../components/common/CurrencyInput';
import AppSelect from '../../components/common/AppSelect';
import Spinner from '../../components/common/Spinner';
import { Section, labelClass, inputClass, tableInputClass, footerBtn, footerPrimary, iconBtnDanger } from '../../components/Clients/Billing/BillingUi';
import { selectCurrentUser, selectCurrentCompany } from '../../redux/selectors';
import { hasCompanyPermission } from '../../utils/permissions';
import { legalSettingsApi, unwrapData, apiError } from '../../services/legalApi';
import { invalidateLegalSettingsCache } from '../../components/Legal/legalShared';

const FORM_ID = 'legal-settings';
const th = 'px-2 py-1 text-left text-[10px] font-black uppercase tracking-widest text-white';
const td = 'px-1.5 py-0.5 border-r border-gray-100';
const checkbox = 'accent-[#0B3B2E]';
const toggleLabel = 'inline-flex h-7 items-center gap-1.5 text-xs font-bold text-slate-900';
const GROUP_OPTIONS = [{ value: 'advocate', label: 'One line per advocate' }, { value: 'entry', label: 'One line per entry' }];
const ETIMS_OPTIONS = [{ value: 'on_fee_note', label: 'When the fee note is issued' }, { value: 'on_payment', label: 'When the client pays' }];

// Same rules as the server's formatMatterNumber, for the live preview only.
const previewNumber = ({ format, prefix, seqDigits }, area) => {
  const year = String(new Date().getFullYear());
  const values = { PREFIX: prefix, AREA: area, YYYY: year, YY: year.slice(-2), SEQ: '1'.padStart(Number(seqDigits) || 1, '0') };
  return String(format || '')
    .toUpperCase()
    .replace(/\{([A-Z]+)\}/g, (_, t) => values[t] ?? '')
    .replace(/([/\-._])[/\-._]+/g, '$1')
    .replace(/^[/\-._]+|[/\-._]+$/g, '');
};

const toForm = (s = {}) => ({
  matterNumbering: { prefix: 'MAT', format: '{PREFIX}/{AREA}/{YYYY}/{SEQ}', seqDigits: 4, resetYearly: true, ...(s.matterNumbering || {}) },
  practiceAreas: (s.practiceAreas || []).map((a) => ({ ...a })),
  matterTypes: (s.matterTypes || []).map((t) => ({ ...t, stagesText: (t.stages || []).join(', ') })),
  time: { billingUnitMinutes: 6, defaultHourlyRate: 0, ...(s.time || {}) },
  feeNotes: { approvalRequired: true, etimsTiming: 'on_fee_note', interestRatePercent: 14, interestGraceDays: 30, groupTimeBy: 'advocate', ...(s.feeNotes || {}) },
  trust: { dualApprovalThreshold: s.trust?.dualApprovalThreshold ?? 0 },
  reminders: {
    dailyDigestTime: '06:00', dayBeforeReminder: true, dayBeforeTime: '17:00', notifyClientByDefault: false,
    ...(s.reminders || {}),
    limitationText: (s.reminders?.limitationWarningDays || [90, 30, 7]).join(', '),
  },
});

const toPayload = (f) => ({
  matterNumbering: { ...f.matterNumbering, seqDigits: Number(f.matterNumbering.seqDigits) },
  practiceAreas: f.practiceAreas.map(({ code, name, active }) => ({ code, name, active })),
  matterTypes: f.matterTypes.map(({ key, name, practiceArea, stagesText, active }) => ({
    key, name, practiceArea, active, stages: String(stagesText || '').split(',').map((s) => s.trim()).filter(Boolean),
  })),
  time: { billingUnitMinutes: Number(f.time.billingUnitMinutes), defaultHourlyRate: Number(f.time.defaultHourlyRate || 0) },
  feeNotes: { ...f.feeNotes, interestRatePercent: Number(f.feeNotes.interestRatePercent), interestGraceDays: Number(f.feeNotes.interestGraceDays) },
  trust: { dualApprovalThreshold: Number(f.trust.dualApprovalThreshold || 0) },
  reminders: {
    dailyDigestTime: f.reminders.dailyDigestTime,
    dayBeforeReminder: f.reminders.dayBeforeReminder,
    dayBeforeTime: f.reminders.dayBeforeTime,
    notifyClientByDefault: f.reminders.notifyClientByDefault,
    limitationWarningDays: String(f.reminders.limitationText || '').split(',').map((d) => Number(d.trim())).filter((d) => d > 0),
  },
});

const LegalSettings = () => {
  const navigate = useNavigate();
  const user = useSelector(selectCurrentUser);
  const company = useSelector(selectCurrentCompany);
  const canManage = hasCompanyPermission(user, company, 'legalSettings', 'manage', 'legal');
  const [loaded, setLoaded] = useState(null);
  const [form, setForm] = useState(toForm());
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    legalSettingsApi.get()
      .then((res) => {
        if (!alive) return;
        const data = unwrapData(res);
        setLoaded(data);
        setForm(toForm(data));
      })
      .catch((err) => toast.error(apiError(err, 'Could not load Legal settings')));
    return () => { alive = false; };
  }, []);

  const setIn = (section, key) => (e) => {
    const value = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    setForm((f) => ({ ...f, [section]: { ...f[section], [key]: value } }));
  };
  const setRow = (list, index, key, value) =>
    setForm((f) => ({ ...f, [list]: f[list].map((row, i) => (i === index ? { ...row, [key]: value } : row)) }));
  const removeRow = (list, index) => setForm((f) => ({ ...f, [list]: f[list].filter((_, i) => i !== index) }));

  const activeAreas = useMemo(() => form.practiceAreas.filter((a) => a.active && a.code), [form.practiceAreas]);
  const preview = previewNumber(form.matterNumbering, activeAreas[0]?.code || 'LIT');

  const save = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      const data = unwrapData(await legalSettingsApi.update(toPayload(form)));
      setLoaded(data);
      setForm(toForm(data));
      invalidateLegalSettingsCache(data);
      tellOtherTabs("legal");
      toast.success('Legal settings saved');
    } catch (err) {
      toast.error(apiError(err, 'Could not save Legal settings'));
    } finally {
      setSaving(false);
    }
  };

  if (!loaded) {
    return <LegalShell><div className="flex flex-1 items-center justify-center"><Spinner /></div></LegalShell>;
  }

  return (
    <LegalShell>
      <div className="flex h-full min-h-0 flex-col">
        <form id={FORM_ID} onSubmit={save} className="flex-1 overflow-y-auto p-2">
          <fieldset disabled={!canManage || saving} className="grid gap-2 xl:grid-cols-2">
            <div className="space-y-2">
              <Section title="Matter numbers">
                <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
                  <div>
                    <label className={labelClass}>Prefix</label>
                    <input className={`${inputClass} uppercase`} value={form.matterNumbering.prefix} maxLength={10}
                      onChange={(e) => setForm((f) => ({ ...f, matterNumbering: { ...f.matterNumbering, prefix: e.target.value.replace(/[^A-Za-z0-9]/g, '').toUpperCase() } }))} />
                  </div>
                  <div className="md:col-span-2">
                    <label className={labelClass}>Format</label>
                    <input className={`${inputClass} uppercase`} value={form.matterNumbering.format} maxLength={60} onChange={setIn('matterNumbering', 'format')} />
                  </div>
                  <div>
                    <label className={labelClass}>Number digits</label>
                    <input type="number" min={1} max={8} className={inputClass} value={form.matterNumbering.seqDigits} onChange={setIn('matterNumbering', 'seqDigits')} />
                  </div>
                </div>
                <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[11px] text-slate-500">
                    Use {'{PREFIX} {AREA} {YYYY} {YY} {SEQ}'}. First matter: <span className="font-bold text-slate-900">{preview || '-'}</span>
                  </p>
                  <label className={toggleLabel}>
                    <input type="checkbox" className={checkbox} checked={form.matterNumbering.resetYearly} onChange={setIn('matterNumbering', 'resetYearly')} />
                    Restart numbering each year
                  </label>
                </div>
              </Section>

              <Section title="Time & fee notes">
                <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
                  <div>
                    <label className={labelClass}>Time unit (minutes)</label>
                    <input type="number" min={1} max={60} className={inputClass} value={form.time.billingUnitMinutes} onChange={setIn('time', 'billingUnitMinutes')} />
                  </div>
                  <div>
                    <label className={labelClass}>Default hourly rate</label>
                    <CurrencyInput value={form.time.defaultHourlyRate} onChange={setIn('time', 'defaultHourlyRate')} />
                  </div>
                  <AppSelect size="sm" label="Fee note time lines" value={form.feeNotes.groupTimeBy} options={GROUP_OPTIONS} disabled={!canManage}
                    onChange={(v) => setForm((f) => ({ ...f, feeNotes: { ...f.feeNotes, groupTimeBy: v || 'advocate' } }))} />
                  <AppSelect size="sm" label="eTIMS invoice issued" value={form.feeNotes.etimsTiming} options={ETIMS_OPTIONS} disabled={!canManage}
                    onChange={(v) => setForm((f) => ({ ...f, feeNotes: { ...f.feeNotes, etimsTiming: v || 'on_fee_note' } }))} />
                  <div>
                    <label className={labelClass}>Interest on overdue fees (% a year)</label>
                    <input type="number" min={0} max={100} step="0.01" className={inputClass} value={form.feeNotes.interestRatePercent} onChange={setIn('feeNotes', 'interestRatePercent')} />
                  </div>
                  <div>
                    <label className={labelClass}>Interest starts after (days)</label>
                    <input type="number" min={0} max={365} className={inputClass} value={form.feeNotes.interestGraceDays} onChange={setIn('feeNotes', 'interestGraceDays')} />
                  </div>
                  <div className="col-span-2 flex items-end">
                    <label className={toggleLabel}>
                      <input type="checkbox" className={checkbox} checked={form.feeNotes.approvalRequired} onChange={setIn('feeNotes', 'approvalRequired')} />
                      A partner approves every fee note before it goes out
                    </label>
                  </div>
                </div>
              </Section>

              <Section title="Client account">
                <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
                  <div className="md:col-span-2">
                    <label className={labelClass}>Second approver needed above</label>
                    <CurrencyInput value={form.trust.dualApprovalThreshold} onChange={setIn('trust', 'dualApprovalThreshold')} />
                  </div>
                  <p className="col-span-2 self-end text-[11px] text-slate-500">
                    Payments out of client money above this amount need two people. 0 means every payment does.
                  </p>
                </div>
              </Section>

              <Section title="Diary reminders">
                <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
                  <div>
                    <label className={labelClass}>Morning diary SMS at</label>
                    <input type="time" className={inputClass} value={form.reminders.dailyDigestTime} onChange={setIn('reminders', 'dailyDigestTime')} />
                  </div>
                  <div>
                    <label className={labelClass}>Day-before reminder at</label>
                    <input type="time" className={inputClass} value={form.reminders.dayBeforeTime} disabled={!form.reminders.dayBeforeReminder} onChange={setIn('reminders', 'dayBeforeTime')} />
                  </div>
                  <div className="col-span-2">
                    <label className={labelClass}>Limitation warnings (days before)</label>
                    <input className={inputClass} value={form.reminders.limitationText} placeholder="90, 30, 7" onChange={setIn('reminders', 'limitationText')} />
                  </div>
                  <label className={`${toggleLabel} col-span-2`}>
                    <input type="checkbox" className={checkbox} checked={form.reminders.dayBeforeReminder} onChange={setIn('reminders', 'dayBeforeReminder')} />
                    Remind the advocate the day before
                  </label>
                  <label className={`${toggleLabel} col-span-2`}>
                    <input type="checkbox" className={checkbox} checked={form.reminders.notifyClientByDefault} onChange={setIn('reminders', 'notifyClientByDefault')} />
                    SMS the client about court dates by default
                  </label>
                </div>
              </Section>
            </div>

            <div className="space-y-2">
              <Section title="Practice areas" bodyClass="p-0">
                <table className="w-full text-xs">
                  <thead className="bg-[#0B3B2E]">
                    <tr><th className={`${th} w-[18%]`}>Code</th><th className={th}>Name</th><th className={`${th} w-[10%]`}>Active</th><th className="w-8" /></tr>
                  </thead>
                  <tbody>
                    {form.practiceAreas.map((area, i) => (
                      <tr key={i} className="border-b border-gray-100 odd:bg-white even:bg-slate-50/50">
                        <td className={td}><input className={`${tableInputClass} uppercase`} value={area.code} maxLength={8} onChange={(e) => setRow('practiceAreas', i, 'code', e.target.value.replace(/[^A-Za-z0-9]/g, '').toUpperCase())} /></td>
                        <td className={td}><input className={tableInputClass} value={area.name} maxLength={60} onChange={(e) => setRow('practiceAreas', i, 'name', e.target.value)} /></td>
                        <td className={`${td} text-center`}><input type="checkbox" className={checkbox} checked={area.active} onChange={(e) => setRow('practiceAreas', i, 'active', e.target.checked)} /></td>
                        <td className="px-1 text-center"><button type="button" className={iconBtnDanger} title="Remove" onClick={() => removeRow('practiceAreas', i)}><FaTrash size={11} /></button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <button type="button" className="m-2 text-[11px] font-bold text-[#0B3B2E] hover:underline"
                  onClick={() => setForm((f) => ({ ...f, practiceAreas: [...f.practiceAreas, { code: '', name: '', active: true }] }))}>
                  + Add practice area
                </button>
              </Section>

              <Section title="Matter types & stages" bodyClass="p-0">
                <table className="w-full text-xs">
                  <thead className="bg-[#0B3B2E]">
                    <tr><th className={`${th} w-[24%]`}>Matter type</th><th className={`${th} w-[18%]`}>Area</th><th className={th}>Stages (in order, comma separated)</th><th className={`${th} w-[8%]`}>Active</th><th className="w-8" /></tr>
                  </thead>
                  <tbody>
                    {form.matterTypes.map((type, i) => (
                      <tr key={type.key || `new-${i}`} className="border-b border-gray-100 odd:bg-white even:bg-slate-50/50">
                        <td className={td}><input className={tableInputClass} value={type.name} maxLength={60} onChange={(e) => setRow('matterTypes', i, 'name', e.target.value)} /></td>
                        <td className={td}>
                          <select className={tableInputClass} value={type.practiceArea} onChange={(e) => setRow('matterTypes', i, 'practiceArea', e.target.value)}>
                            {!activeAreas.some((a) => a.code === type.practiceArea) && <option value={type.practiceArea}>{type.practiceArea || 'Choose'}</option>}
                            {activeAreas.map((a) => <option key={a.code} value={a.code}>{a.name}</option>)}
                          </select>
                        </td>
                        <td className={td}><input className={tableInputClass} value={type.stagesText} onChange={(e) => setRow('matterTypes', i, 'stagesText', e.target.value)} /></td>
                        <td className={`${td} text-center`}><input type="checkbox" className={checkbox} checked={type.active} onChange={(e) => setRow('matterTypes', i, 'active', e.target.checked)} /></td>
                        <td className="px-1 text-center"><button type="button" className={iconBtnDanger} title="Remove" onClick={() => removeRow('matterTypes', i)}><FaTrash size={11} /></button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <button type="button" className="m-2 text-[11px] font-bold text-[#0B3B2E] hover:underline"
                  onClick={() => setForm((f) => ({ ...f, matterTypes: [...f.matterTypes, { key: '', name: '', practiceArea: activeAreas[0]?.code || '', stagesText: '', active: true }] }))}>
                  + Add matter type
                </button>
              </Section>
            </div>
          </fieldset>
        </form>

        <div className="flex-shrink-0 border-t border-slate-200 bg-white px-3 py-2">
          <div className="flex items-center justify-end gap-2">
            {!canManage && <span className="mr-auto text-[11px] text-slate-500">You can view these settings. Changing them needs the "Change Legal settings" right.</span>}
            <button type="button" className={footerBtn} onClick={() => navigate(-1)} disabled={saving}>Cancel</button>
            <button type="button" className={footerBtn} onClick={() => setForm(toForm(loaded))} disabled={saving || !canManage}>Reset</button>
            <button type="submit" form={FORM_ID} className={footerPrimary} disabled={saving || !canManage}>{saving ? 'Saving…' : 'Save'}</button>
          </div>
        </div>
      </div>
    </LegalShell>
  );
};

export default LegalSettings;
