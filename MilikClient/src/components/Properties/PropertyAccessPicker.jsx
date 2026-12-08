import React, { useEffect, useMemo, useState } from 'react';
import { FaSearch } from 'react-icons/fa';
import { adminRequests } from '../../utils/requestMethods';

// Property Management property-level access for one company assignment on the Add/Edit User page.
// "All properties" stores an empty list; "Selected properties" stores the ticked ids. Company admins
// always see every property, so the picker is shown greyed out for them.
//
// Properties are fetched once per company per page visit (module cache), not on every render.
const propertyCache = new Map(); // companyId -> Promise<Array<{ _id, propertyName, propertyCode }>>

const loadProperties = (companyId) => {
  if (!propertyCache.has(companyId)) {
    const request = adminRequests
      .get('/properties', {
        params: { business: companyId, limit: 2000, page: 1 },
        headers: { 'x-company-id': companyId },
      })
      .then((res) => {
        const rows = Array.isArray(res?.data?.data) ? res.data.data : [];
        return rows
          .map((p) => ({ _id: String(p._id), propertyName: p.propertyName || p.name || 'Property', propertyCode: p.propertyCode || '' }))
          .sort((a, b) => a.propertyName.localeCompare(b.propertyName));
      })
      .catch((err) => {
        propertyCache.delete(companyId);
        throw err;
      });
    propertyCache.set(companyId, request);
  }
  return propertyCache.get(companyId);
};

export default function PropertyAccessPicker({ companyId, mode, selected = [], onChange, locked = false }) {
  const [properties, setProperties] = useState(null);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const selectedSet = useMemo(() => new Set((selected || []).map(String)), [selected]);

  useEffect(() => {
    if (mode !== 'selected' || locked || !companyId) return undefined;
    let alive = true;
    loadProperties(companyId)
      .then((rows) => { if (alive) { setProperties(rows); setError(''); } })
      .catch(() => { if (alive) setError('Could not load properties.'); });
    return () => { alive = false; };
  }, [companyId, mode, locked]);

  const term = search.trim().toLowerCase();
  const visible = useMemo(() => {
    if (!properties) return [];
    if (!term) return properties;
    return properties.filter((p) => `${p.propertyName} ${p.propertyCode}`.toLowerCase().includes(term));
  }, [properties, term]);

  const setMode = (next) => onChange({ mode: next, properties: next === 'all' ? [] : [...selectedSet] });
  const toggle = (id) => {
    const next = new Set(selectedSet);
    if (next.has(id)) next.delete(id); else next.add(id);
    onChange({ mode: 'selected', properties: [...next] });
  };
  const selectShown = () => onChange({ mode: 'selected', properties: [...new Set([...selectedSet, ...visible.map((p) => p._id)])] });
  const clearAll = () => onChange({ mode: 'selected', properties: [] });

  const segment = (value, label) => (
    <button
      type="button"
      disabled={locked}
      onClick={() => setMode(value)}
      className={`px-2 py-0.5 text-[11px] font-bold transition-colors disabled:cursor-not-allowed ${
        !locked && mode === value ? 'bg-[#0B3B2E] text-white' : 'bg-white text-slate-600 hover:bg-slate-50'
      }`}
    >
      {label}
    </button>
  );

  return (
    <div className={`mt-2.5 border border-slate-200 bg-white ${locked ? 'opacity-60' : ''}`}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-2.5 py-1">
        <p className="text-[10px] font-black uppercase tracking-wide text-slate-700">
          Property access
          {!locked && mode === 'selected' && (
            <span className="ml-1.5 border border-[#F85A00]/40 bg-[#F85A00]/10 px-1 py-px text-[10px] font-bold normal-case tracking-normal text-[#F85A00]">
              {selectedSet.size} propert{selectedSet.size === 1 ? 'y' : 'ies'}
            </span>
          )}
        </p>
        <div className="flex divide-x divide-slate-300 border border-slate-300">
          {segment('all', 'All properties')}
          {segment('selected', 'Selected properties')}
        </div>
      </div>

      {locked ? (
        <p className="px-2.5 py-1.5 text-[11px] text-slate-500">Company admins see every property.</p>
      ) : mode !== 'selected' ? (
        <p className="px-2.5 py-1.5 text-[11px] text-slate-500">Sees every property in this company, including ones added later.</p>
      ) : (
        <div>
          <div className="flex items-center gap-2 border-b border-slate-200 px-2.5 py-1.5">
            <div className="relative flex-1">
              <FaSearch className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-[10px] text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search properties"
                className="h-7 w-full border border-slate-300 bg-white pl-6 pr-2 text-xs text-slate-900 outline-none focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20"
              />
            </div>
            <button type="button" onClick={selectShown} disabled={!visible.length} className="text-[11px] font-bold text-[#0B3B2E] hover:underline disabled:text-slate-300">
              Select shown
            </button>
            <button type="button" onClick={clearAll} disabled={!selectedSet.size} className="text-[11px] font-bold text-slate-500 hover:underline disabled:text-slate-300">
              Clear
            </button>
          </div>
          <div className="max-h-48 divide-y divide-slate-100 overflow-y-auto">
            {error && <p className="px-2.5 py-1.5 text-[11px] font-semibold text-red-600">{error}</p>}
            {!error && properties === null && <p className="px-2.5 py-1.5 text-[11px] text-slate-400">Loading properties…</p>}
            {!error && properties !== null && !visible.length && (
              <p className="px-2.5 py-1.5 text-[11px] text-slate-400">{term ? 'No property matches.' : 'This company has no properties yet.'}</p>
            )}
            {visible.map((p) => (
              <label key={p._id} className="flex cursor-pointer items-center gap-2 px-2.5 py-1 text-xs hover:bg-slate-50">
                <input type="checkbox" checked={selectedSet.has(p._id)} onChange={() => toggle(p._id)} className="accent-[#0B3B2E]" />
                <span className="truncate font-semibold text-slate-800">{p.propertyName}</span>
                {p.propertyCode && <span className="shrink-0 text-[11px] text-slate-400">· {p.propertyCode}</span>}
              </label>
            ))}
          </div>
          {selectedSet.size === 0 && (
            <p className="border-t border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-red-600">Tick at least one property, or choose All properties.</p>
          )}
        </div>
      )}
    </div>
  );
}
