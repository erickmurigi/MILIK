// Shared plumbing for the PMS reports: the web's percent format and one remembered, race-safe
// request per filter change. (Periods live in components/reports/ReportFilters.)
import { useCallback, useEffect, useRef, useState } from 'react';
import { listMemory } from '../services/memory';
import { apiError } from './pmsFormat';

/** Same as the web formatPercent: up to one decimal, em dash when there is no rate. */
export const fmtPercent = (v: unknown): string => {
  if (v === null || v === undefined) return '—';
  const n = Number(v) || 0;
  return `${Number(n.toFixed(1))}%`;
};

/**
 * Loads a report once per filter key. A report seen earlier in this session shows at once while
 * the fresh copy loads; a slower, older answer never overwrites a newer one.
 */
export function useRememberedReport<T>(name: string, filterKey: string, fetch: () => Promise<T>, failMessage: string) {
  const memoryKey = listMemory.key(name, filterKey);
  const [data, setData] = useState<T | null>(() => listMemory.read<T>(memoryKey) ?? null);
  const [loading, setLoading] = useState(() => !listMemory.read(memoryKey));
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const gen = useRef(0);
  const fetchRef = useRef(fetch);
  useEffect(() => { fetchRef.current = fetch; }, [fetch]);

  const load = useCallback(async (mode: 'initial' | 'refresh') => {
    const id = ++gen.current;
    const remembered = mode === 'initial' ? listMemory.read<T>(memoryKey) : undefined;
    if (remembered) { setData(remembered); setLoading(false); }
    else if (mode === 'initial') { setData(null); setLoading(true); }
    if (mode === 'refresh') setRefreshing(true);
    try {
      const next = await fetchRef.current();
      if (id !== gen.current) return; // a newer filter's request has started
      setData(next);
      setError(null);
      listMemory.save(memoryKey, next);
    } catch (err) {
      if (id !== gen.current) return;
      setError(apiError(err, failMessage));
    } finally {
      if (id === gen.current) { setLoading(false); setRefreshing(false); }
    }
  }, [memoryKey, failMessage]);

  useEffect(() => { load('initial'); }, [load]);

  return { data, loading, refreshing, error, reload: load };
}
