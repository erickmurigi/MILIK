import { useCallback, useEffect, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import api from '../services/api';
import { listMemory, savedSince } from '../services/memory';
import { apiError } from '../utils/pmsFormat';

/** Debounce a fast-changing value (search boxes). */
export function useDebounced<T>(value: T, ms = 400): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return debounced;
}

type Parsed<T, X> = { rows: T[]; pages?: number; total?: number; extra?: X };

type Options<T, X> = {
  path: string;
  /** Query params (without page/limit). A change in content resets the list to page 1. */
  params: Record<string, string | number | boolean | undefined>;
  limit?: number;
  /** Adapt the server payload (shapes differ per endpoint). */
  parse: (data: any) => Parsed<T, X>;
};

type Remembered<T, X> = { rows: T[]; extra?: X; total: number };
/** A reload brings back this many pages at most, so the place in a long list is kept. */
const MAX_RELOAD_PAGES = 4;

/**
 * Paginated list with race-safe loading, pull-to-refresh, infinite scroll and error state.
 * Only the newest request may touch state, so quick filter/search changes never show stale rows.
 * A list seen before opens on its last rows (with the refresh spinner) while fresh ones load.
 */
export function usePmsList<T extends { _id: string }, X = undefined>({ path, params, limit = 50, parse }: Options<T, X>) {
  const paramsKey = JSON.stringify(params);
  const memoryKey = listMemory.key(path, `${paramsKey}|${limit}`);
  const [first] = useState(() => listMemory.read<Remembered<T, X>>(memoryKey));
  const [items, setItems] = useState<T[]>(first?.rows ?? []);
  const [extra, setExtra] = useState<X | undefined>(first?.extra);
  const [total, setTotal] = useState(first?.total ?? 0);
  const [loading, setLoading] = useState(!first);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pageRef = useRef(1);
  const hasMoreRef = useRef(false);
  const busyMoreRef = useRef(false);
  const reqRef = useRef(0);
  const parseRef = useRef(parse);
  parseRef.current = parse;

  const fetchPage = useCallback(
    async (pg: number, mode: 'initial' | 'refresh' | 'more' | 'silent') => {
      const id = ++reqRef.current;
      const remembered = mode === 'initial' ? listMemory.read<Remembered<T, X>>(memoryKey) : undefined;
      if (remembered) {
        setItems(remembered.rows); setExtra(remembered.extra); setTotal(remembered.total);
        setLoading(false); setRefreshing(true);
      } else if (mode === 'initial') setLoading(true);
      else if (mode === 'refresh') setRefreshing(true);
      else if (mode === 'more') { busyMoreRef.current = true; setLoadingMore(true); }

      try {
        const clean: Record<string, string | number | boolean> = {};
        Object.entries(JSON.parse(paramsKey) as Record<string, unknown>).forEach(([k, v]) => {
          if (v !== undefined && v !== null && v !== '') clean[k] = v as string | number | boolean;
        });
        const getPage = async (n: number) => (await api.get(path, { params: { ...clean, page: n, limit } })).data;
        // After a save, every page already scrolled through comes back, not just the first
        const upTo = mode === 'silent' ? Math.min(pageRef.current, MAX_RELOAD_PAGES) : pg;
        const [data, ...others] = await Promise.all(Array.from({ length: upTo - pg + 1 }, (_, i) => getPage(pg + i)));
        if (id !== reqRef.current) return;

        const p = parseRef.current(data);
        const found = new Map<string, T>();
        [p, ...others.map((d) => parseRef.current(d))].forEach((part) => (Array.isArray(part.rows) ? part.rows : []).forEach((r) => found.set(r._id, r)));
        const rows = [...found.values()];
        if (pg === 1) listMemory.save(memoryKey, { rows: rows.slice(0, limit), extra: p.extra, total: p.total ?? rows.length });
        setItems((prev) => {
          if (pg === 1) return rows;
          const seen = new Set(prev.map((r) => r._id));
          return [...prev, ...rows.filter((r) => !seen.has(r._id))];
        });
        if (pg === 1 || p.extra !== undefined) setExtra(p.extra);
        setTotal(p.total ?? rows.length);
        hasMoreRef.current = p.pages ? upTo < p.pages : rows.length === limit * (upTo - pg + 1);
        pageRef.current = upTo;
        setError(null);
      } catch (err) {
        if (id !== reqRef.current) return;
        setError(apiError(err, 'Could not load data.'));
        // old rows are never left up as if they were current
        if (mode === 'initial') setItems([]);
      } finally {
        if (id === reqRef.current) {
          setLoading(false);
          setRefreshing(false);
          setLoadingMore(false);
          busyMoreRef.current = false;
        }
      }
    },
    [path, paramsKey, limit, memoryKey],
  );

  useEffect(() => { fetchPage(1, 'initial'); }, [fetchPage]);

  return {
    items, setItems, extra, total, loading, refreshing, loadingMore, error,
    /** Re-fetch page 1 without the full-screen loader (after a mutation). */
    reload: useCallback(() => fetchPage(1, 'silent'), [fetchPage]),
    /** Full retry with loader (error state button). */
    retry: useCallback(() => fetchPage(1, 'initial'), [fetchPage]),
    refresh: useCallback(() => fetchPage(1, 'refresh'), [fetchPage]),
    loadMore: useCallback(() => {
      if (hasMoreRef.current && !busyMoreRef.current) fetchPage(pageRef.current + 1, 'more');
    }, [fetchPage]),
  };
}

/**
 * Run `fn` when the screen regains focus and there is a reason to: something was saved in the app since
 * the last run, or a minute has passed. Coming straight back from looking at a record costs nothing.
 */
export function useReloadOnFocus(fn: () => void) {
  const lastRun = useRef(0);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  useFocusEffect(
    useCallback(() => {
      const now = Date.now();
      const firstTime = lastRun.current === 0;
      if (!firstTime && !savedSince(lastRun.current) && now - lastRun.current < 60_000) return;
      lastRun.current = now;
      if (firstTime) return; // the screen loads itself when it opens
      fnRef.current();
    }, []),
  );
}
