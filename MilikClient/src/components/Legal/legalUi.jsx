// Milik Legal shared components: status pill, conflict result panel and the client picker.
import React, { useEffect, useRef, useState } from 'react';
import { FaCheckCircle, FaExclamationTriangle, FaInfoCircle, FaSearch, FaTimes } from 'react-icons/fa';
import { clientsApi } from '../../services/clientsApi';
import { checkPillStatus, personName } from './legalShared';

const TONES = {
  open: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  on_hold: 'border-amber-200 bg-amber-50 text-amber-700',
  closed: 'border-slate-200 bg-slate-50 text-slate-600',
  clear: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  possible_conflict: 'border-amber-200 bg-amber-50 text-amber-700',
  conflict: 'border-red-200 bg-red-50 text-red-700',
  overridden: 'border-blue-200 bg-blue-50 text-blue-700',
};
const LABELS = { on_hold: 'On hold', possible_conflict: 'Possible conflict', overridden: 'Cleared by override' };

export const LegalPill = ({ status, title }) => (
  <span title={title} className={`inline-block whitespace-nowrap border px-1.5 py-px text-[9px] font-bold uppercase tracking-wide ${TONES[status] || TONES.closed}`}>
    {LABELS[status] || String(status || '-').replace(/_/g, ' ')}
  </span>
);

// ─── Conflict result ─────────────────────────────────────────────────────────

export const ConflictResult = ({ check, children }) => {
  if (!check) return null;
  const pill = checkPillStatus(check);
  const conflicts = (check.hits || []).filter((h) => h.kind === 'conflict');
  const related = (check.hits || []).filter((h) => h.kind === 'related');
  const Icon = pill === 'clear' || pill === 'overridden' ? FaCheckCircle : FaExclamationTriangle;
  const tone = pill === 'clear' ? 'text-emerald-700' : pill === 'overridden' ? 'text-blue-700' : pill === 'conflict' ? 'text-red-700' : 'text-amber-700';
  const headline = {
    clear: 'No conflict found.',
    overridden: 'Conflict cleared by override.',
    conflict: 'Conflict found. The matter can only be opened if someone with the override right clears it.',
    possible_conflict: 'Possible conflict. Check the names below before going on.',
  }[pill];

  return (
    <div className="space-y-1.5">
      <p className={`flex items-center gap-1.5 text-xs font-bold ${tone}`}><Icon size={12} /> {headline}</p>
      {check.override?.reason && (
        <p className="text-[11px] text-slate-600">Reason: {check.override.reason}{check.override.by ? ` · ${personName(check.override.by)}` : ''}</p>
      )}
      {[...conflicts, ...related].length > 0 && (
        <table className="w-full table-fixed text-xs">
          <thead className="bg-[#0B3B2E]">
            <tr>
              {[['Searched', 'w-[20%]'], ['Found', 'w-[22%]'], ['Where', 'w-[38%]'], ['Match', 'w-[20%]']].map(([h, w]) => <th key={h} className={`${w} px-2 py-1 text-left text-[10px] font-black uppercase tracking-widest text-white`}>{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {[...conflicts, ...related].map((h, i) => (
              <tr key={i} className={`border-b border-gray-100 ${h.kind === 'conflict' ? 'bg-red-50/40' : 'odd:bg-white even:bg-slate-50/50'}`}>
                <td className="truncate border-r border-gray-100 px-2 py-1 font-semibold text-slate-900" title={h.term}>{h.term}</td>
                <td className="truncate border-r border-gray-100 px-2 py-1" title={h.label}>
                  {h.kind === 'conflict'
                    ? <FaExclamationTriangle size={9} className="mr-1 inline text-red-600" />
                    : <FaInfoCircle size={9} className="mr-1 inline text-slate-400" />}
                  {h.label}
                </td>
                <td className="truncate border-r border-gray-100 px-2 py-1 text-slate-600" title={h.detail}>{h.detail}</td>
                <td className="truncate px-2 py-1 text-slate-600" title={h.reasons?.join(', ')}>{Math.round((h.score || 0) * 100)}%{h.reasons?.length ? ` · ${h.reasons.join(', ')}` : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {children && <div className="flex flex-wrap items-center gap-2 pt-0.5">{children}</div>}
    </div>
  );
};

// ─── Client picker ───────────────────────────────────────────────────────────
// Searches the server as you type (a firm can have thousands of clients), 20 at a time.

export const ClientPicker = ({ value, onChange, disabled, inputClass }) => {
  const [text, setText] = useState('');
  const [rows, setRows] = useState([]);
  const [openList, setOpenList] = useState(false);
  const [busy, setBusy] = useState(false);
  const timer = useRef(null);
  const seq = useRef(0);

  useEffect(() => () => clearTimeout(timer.current), []);

  const search = (q) => {
    setText(q);
    setOpenList(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      const mine = ++seq.current;
      setBusy(true);
      try {
        const res = await clientsApi.list({ search: q.trim() || undefined, limit: 20 });
        if (mine === seq.current) setRows(res.data?.data?.clients || res.data?.clients || []);
      } catch { if (mine === seq.current) setRows([]); }
      finally { if (mine === seq.current) setBusy(false); }
    }, q ? 250 : 0);
  };

  if (value?._id) {
    return (
      <div className={`${inputClass} flex items-center justify-between gap-2`}>
        <span className="truncate"><span className="font-semibold">{value.name}</span>{value.clientCode ? <span className="text-slate-500"> · {value.clientCode}</span> : null}{value.phone ? <span className="text-slate-500"> · {value.phone}</span> : null}</span>
        {!disabled && <button type="button" title="Change client" onClick={() => { onChange(null); search(''); }} className="text-slate-400 hover:text-slate-700"><FaTimes size={9} /></button>}
      </div>
    );
  }

  return (
    <div className="relative">
      <FaSearch className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-[9px] text-slate-400" />
      <input
        className={`${inputClass} pl-6`}
        value={text}
        disabled={disabled}
        placeholder="Search by name, code, phone, ID or PIN…"
        onFocus={() => search(text)}
        onBlur={() => setTimeout(() => setOpenList(false), 150)}
        onChange={(e) => search(e.target.value)}
      />
      {openList && (
        <div className="absolute left-0 right-0 top-full z-30 max-h-64 overflow-y-auto border border-slate-300 bg-white shadow-lg">
          {busy && !rows.length && <p className="px-2.5 py-2 text-xs text-slate-500">Searching…</p>}
          {!busy && !rows.length && <p className="px-2.5 py-2 text-xs text-slate-500">No client found. Use New client to add one.</p>}
          {rows.map((c) => (
            <button
              key={c._id}
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => { onChange(c); setOpenList(false); setText(''); }}
              className="block w-full truncate px-2.5 py-1.5 text-left text-xs hover:bg-slate-100"
            >
              <span className="font-semibold text-slate-900">{c.name}</span>
              <span className="text-slate-500">{[c.clientCode, c.phone, c.idNumber || c.taxPin].filter(Boolean).map((v) => ` · ${v}`).join('')}</span>
              {['blacklisted', 'churned'].includes(c.status) && <span className="ml-1.5 text-[10px] font-bold uppercase text-red-600">{c.status}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
