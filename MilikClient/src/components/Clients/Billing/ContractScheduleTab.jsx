// Contract billing schedule grid (one row per line per period) with hold / skip / release —
// the contract counterpart of TenantStatement's billing schedule.
import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'react-toastify';
import { FaPause, FaPlay, FaForward, FaSyncAlt, FaFileInvoice } from 'react-icons/fa';
import MilikTable from '../../common/MilikTable';
import ListToolbar from '../../common/ListToolbar';
import Modal from '../../common/Modal';
import { fmtDate } from '../../../utils/dates';
import { contractsApi, apiError } from '../../../services/clientsBillingApi';
import { Chip, ReasonModal, StatusPill, cell, cellLast, numCell, iconBtn, footerBtn, footerPrimary } from './BillingUi';
import { money } from './billingShared';

const STATUS_ORDER = ['scheduled', 'invoiced', 'invoicing', 'held', 'skipped', 'cancelled'];
const isoDay = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');
const inputCls = 'h-7 w-full border border-slate-300 bg-white px-2 text-xs focus:border-[#0B3B2E] focus:outline-none';

// "Billed outside Milik up to": periods ending on/before the date were invoiced by hand (e.g. before
// the contract was set up here) and are never billed by a run. Shows exactly which periods change.
const BilledOutsideModal = ({ contract, current, onClose, onSaved }) => {
  const [until, setUntil] = useState(isoDay(current.until));
  const [reference, setReference] = useState(current.reference || '');
  const [plan, setPlan] = useState(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let alive = true;
    contractsApi.billedOutside(contract._id, { until: until || null, reference, dryRun: true })
      .then((res) => { if (alive) setPlan(res.data?.data || res.data); })
      .catch(() => { if (alive) setPlan(null); });
    return () => { alive = false; };
  }, [contract._id, until, reference]);

  const save = async () => {
    setSaving(true);
    try {
      const res = await contractsApi.billedOutside(contract._id, { until: until || null, reference });
      const body = res.data?.data || res.data || {};
      toast.success(until ? `${body.skipped || 0} period(s) marked billed outside Milik${body.released ? `, ${body.released} made billable again` : ''}` : `Cleared — ${body.released || 0} period(s) billable again`);
      onSaved({ until: body.billedOutsideUntil || null, reference: body.billedOutsideReference || '' });
    } catch (err) {
      toast.error(apiError(err, 'Could not save'));
    } finally {
      setSaving(false);
    }
  };
  const list = (rows) => rows.map((r) => (
    <li key={r._id} className="flex justify-between gap-2"><span className="truncate">{r.itemName} · {fmtDate(r.from)} – {fmtDate(r.to)}</span><span className="tabular-nums">{money(r.totalAmount)}</span></li>
  ));
  const skip = plan?.skip || [];
  const release = plan?.release || [];
  return (
    <Modal title="Billed outside Milik" size="sm" onClose={saving ? () => {} : onClose} footer={(
      <>
        <button type="button" className={footerBtn} onClick={onClose} disabled={saving}>Cancel</button>
        <button type="button" className={footerPrimary} onClick={save} disabled={saving || (!skip.length && !release.length && isoDay(current.until) === until && (current.reference || '') === reference)}>{saving ? 'Saving…' : until ? 'Save' : 'Clear date'}</button>
      </>
    )}>
      <div className="space-y-2 text-xs text-slate-700">
        <p>Use this when this client was invoiced by hand for earlier periods (for example before the contract was set up in Milik). Periods ending on or before the date are marked as billed and no billing run will bill them again.</p>
        <label className="block"><span className="mb-0.5 block text-[10px] font-bold uppercase text-slate-600">Already invoiced up to</span>
          <input type="date" className={inputCls} value={until} min={isoDay(contract.startDate)} onChange={(e) => setUntil(e.target.value)} />
        </label>
        <label className="block"><span className="mb-0.5 block text-[10px] font-bold uppercase text-slate-600">Reference (manual invoice numbers)</span>
          <input type="text" className={inputCls} value={reference} maxLength={120} placeholder="e.g. CINV-00007" onChange={(e) => setReference(e.target.value)} />
        </label>
        {skip.length > 0 && (
          <div><p className="font-semibold text-[#0B3B2E]">{skip.length} period(s) will be marked billed:</p>
            <ul className="mt-0.5 max-h-36 space-y-0.5 overflow-y-auto border border-slate-200 bg-slate-50 p-1.5 text-[11px]">{list(skip)}</ul></div>
        )}
        {release.length > 0 && (
          <div><p className="font-semibold text-amber-800">{release.length} period(s) will become billable again:</p>
            <ul className="mt-0.5 max-h-36 space-y-0.5 overflow-y-auto border border-amber-200 bg-amber-50 p-1.5 text-[11px]">{list(release)}</ul></div>
        )}
        {plan && !skip.length && !release.length && <p className="text-slate-500">No unbilled periods change with this date. Periods already invoiced in Milik are never changed — cancel those invoices first if they are duplicates.</p>}
      </div>
    </Modal>
  );
};

const ContractScheduleTab = ({ contract, schedule, loading, onReload, canEdit }) => {
  const navigate = useNavigate();
  const [statusFilter, setStatusFilter] = useState('');
  const [action, setAction] = useState(null); // { kind, row }
  const [refreshing, setRefreshing] = useState(false);
  const [billedOutside, setBilledOutside] = useState({ until: contract.billedOutsideUntil || null, reference: contract.billedOutsideReference || '' });
  const [editingBilledOutside, setEditingBilledOutside] = useState(false);
  const rows = useMemo(
    () => (schedule?.rows || []).filter((r) => !statusFilter || r.status === statusFilter),
    [schedule, statusFilter],
  );
  const summary = schedule?.summary || {};
  const cur = contract.currency || 'KES';

  const refresh = async () => {
    setRefreshing(true);
    try { await onReload(true); } finally { setRefreshing(false); }
  };

  const run = async (kind, row, reason = '') => {
    try {
      await contractsApi.scheduleAction(contract._id, row._id, kind, reason);
      toast.success(`Period ${kind === 'release' ? 'released' : kind === 'hold' ? 'held' : 'skipped'}`);
      await onReload(false);
      setAction(null);
    } catch (err) {
      toast.error(apiError(err, 'Could not update the period'));
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ListToolbar>
        {STATUS_ORDER.filter((s) => summary[s]).map((s) => (
          <Chip key={s} active={statusFilter === s} onClick={() => setStatusFilter(statusFilter === s ? '' : s)} title={`Net ${money(summary[s].net)} · tax ${money(summary[s].tax)}`}>
            <span className="capitalize">{s}</span>: {summary[s].count} · {cur} {money(summary[s].total)}
          </Chip>
        ))}
        {!Object.keys(summary).length && <span className="text-[10px] text-slate-500">No billing periods generated yet{contract.status === 'draft' ? ' — the schedule is built when the contract is activated' : ''}.</span>}
        <ListToolbar.Divider />
        {billedOutside.until && <Chip title={billedOutside.reference || ''}>Billed outside Milik to {fmtDate(billedOutside.until)}</Chip>}
        {canEdit && contract.status !== 'cancelled' && (
          <ListToolbar.Button variant="outline" icon={FaFileInvoice} onClick={() => setEditingBilledOutside(true)}>{billedOutside.until ? 'Change billed-outside date' : 'Billed outside Milik…'}</ListToolbar.Button>
        )}
        <ListToolbar.Button variant="outline" icon={FaSyncAlt} onClick={refresh} disabled={refreshing}>{refreshing ? 'Rebuilding…' : 'Rebuild schedule'}</ListToolbar.Button>
      </ListToolbar>
      <MilikTable
        columns={[
          { label: 'Item', width: '22%' },
          { label: 'Bills on', width: '10%' },
          { label: 'Service from – to', width: '17%' },
          { label: 'Net', align: 'right', width: '10%' },
          { label: 'Tax', align: 'right', width: '9%' },
          { label: 'Total', align: 'right', width: '10%' },
          { label: 'Status', width: '10%' },
          { label: 'Invoice', width: '12%' },
        ]}
        rows={rows}
        groupBy={(r) => r.periodKey}
        loading={loading && rows.length === 0}
        empty={statusFilter ? `No ${statusFilter} periods.` : 'No billing periods yet.'}
        tableFixed
        minWidth={900}
        actionsWidth="70px"
        renderRow={(r) => (
          <>
            <td className={cell}>
              <span className="block truncate font-semibold text-slate-900">{r.itemName}</span>
              <span className="block truncate text-[10px] text-slate-500">
                {r.quantity} × {money(r.unitPrice)}{r.discountPercent ? ` · −${r.discountPercent}%` : ''}{r.prorationFactor && r.prorationFactor !== 1 ? ` · prorated ${Math.round(r.prorationFactor * 100)}%` : ''}{r.contractVersion ? ` · v${r.contractVersion}` : ''}
              </span>
            </td>
            <td className={`${cell} whitespace-nowrap text-slate-700`}>{fmtDate(r.billingDate)}</td>
            <td className={`${cell} whitespace-nowrap text-slate-700`}>{fmtDate(r.from)} – {fmtDate(r.to)}</td>
            <td className={numCell}>{money(r.netAmount)}</td>
            <td className={numCell}>{money(r.taxAmount)}</td>
            <td className={`${numCell} font-bold text-slate-900`}>{money(r.totalAmount)}</td>
            <td className={cell} title={r.statusReason || ''}>
              <StatusPill status={r.status} />
              {r.statusReason && <span className="block truncate text-[10px] text-slate-500">{r.statusReason}</span>}
            </td>
            <td className={cellLast}>
              {r.invoice ? (
                <button type="button" className="font-bold text-[#0B3B2E] hover:underline" onClick={() => navigate(`/clients/invoices/${r.invoice}`, { state: { tabTitle: r.invoiceNumber || 'Invoice' } })}>{r.invoiceNumber || 'Invoice'}</button>
              ) : <span className="text-slate-400">—</span>}
            </td>
          </>
        )}
        renderActions={(r) => (canEdit ? (
          <div className="flex justify-end gap-0.5">
            {r.status === 'scheduled' && <button type="button" className={iconBtn} title="Hold this period" onClick={() => setAction({ kind: 'hold', row: r })}><FaPause size={11} /></button>}
            {['scheduled', 'held'].includes(r.status) && <button type="button" className={iconBtn} title="Skip — never bill this period" onClick={() => setAction({ kind: 'skip', row: r })}><FaForward size={11} /></button>}
            {['held', 'skipped'].includes(r.status) && r.holdSource !== 'billed_outside' && <button type="button" className={iconBtn} title="Release — billable again" onClick={() => setAction({ kind: 'release', row: r })}><FaPlay size={11} /></button>}
          </div>
        ) : null)}
      />
      {editingBilledOutside && (
        <BilledOutsideModal
          contract={contract}
          current={billedOutside}
          onClose={() => setEditingBilledOutside(false)}
          onSaved={async (next) => { setBilledOutside(next); setEditingBilledOutside(false); await onReload(false); }}
        />
      )}
      {action && (
        <ReasonModal
          title={`${action.kind === 'hold' ? 'Hold' : action.kind === 'skip' ? 'Skip' : 'Release'} ${action.row.itemName} · ${fmtDate(action.row.from)} – ${fmtDate(action.row.to)}`}
          message={action.kind === 'hold'
            ? 'A held period is not billed until it is released.'
            : action.kind === 'skip'
              ? 'A skipped period is never billed (e.g. a free month). It can be released later.'
              : 'The period becomes billable again on the next billing run.'}
          withReason={action.kind !== 'release'}
          danger={action.kind === 'skip'}
          confirmLabel={action.kind === 'hold' ? 'Hold period' : action.kind === 'skip' ? 'Skip period' : 'Release'}
          onClose={() => setAction(null)}
          onConfirm={(reason) => run(action.kind, action.row, reason)}
        />
      )}
    </div>
  );
};

export default ContractScheduleTab;
