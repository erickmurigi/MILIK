import { useCallback, useEffect, useRef, useState } from "react";
import { currentTabCache, getTabCache } from "./useTabState";
import { getDataVersion } from "../utils/dataVersion";
import { onLiveChange } from "../utils/liveRefresh";

// A list page's OWN rows, kept out of the shared Redux slices.
//
// Units/Properties/Landlords used to render straight from the shared slice, which every other
// page also writes to (a Tenants or Dashboard visit loads the company's full unit list into it).
// Whichever reply landed last won, so a filtered page could show unfiltered data under a toolbar
// that still showed the filter. Here the page holds its own rows, a reply is only shown if it is
// the latest request for this page, and rows are only ever shown for exactly the current query.
//
// `params` is the full query (business/company, page, limit, filters). Whenever it changes the list
// reloads, so pages just update their tab state. Results are cached per query in the tab cache:
//   - revisiting a tab (or paging back) within FRESH_MS, with nothing saved anywhere in the app
//     since, paints the cached rows with no request and no extra render;
//   - otherwise the cached rows paint instantly while a fresh copy loads in the background.
// `prefetchPage(n)` (wire it to PaginationBar's onPrefetch) loads a page on hover, so the click is
// instant; a click while that prefetch is still in flight joins it instead of asking twice.
// Closing the tab or logging out clears the cache with the rest of that tab's state.
//
// fetchPage(params, { signal }) must resolve to { data, total, pages }. Pass `signal` to the
// request so superseded/unmounted loads are cancelled instead of finishing in the background.
const CACHE_LIMIT = 20;
const FRESH_MS = 30_000;
const EMPTY = { key: null, data: [], total: 0, pages: 1 };

// In-flight prefetches by cache key, so a click can join one instead of re-requesting. Keys hold the
// query, which names its company, so two companies never share one.
const prefetching = new Map();

const isFresh = (entry) =>
  !!entry && entry.version === getDataVersion() && Date.now() - entry.at < FRESH_MS;

const isAbort = (err) => err?.name === "CanceledError" || err?.name === "AbortError" || err?.code === "ERR_CANCELED";

const toEntry = (key, res, version) => {
  const data = Array.isArray(res?.data) ? res.data : [];
  return {
    key,
    data,
    total: Number(res?.total ?? data.length) || 0,
    pages: Math.max(1, Number(res?.pages) || 1),
    meta: res?.meta ?? null, // optional extras a page wants kept with its rows (e.g. status counts)
    version,
    at: Date.now(),
  };
};

export function usePagedList(namespace, params, fetchPage, { onError } = {}) {
  // nothing loads until the query names its company (business or company)
  const key = params?.business || params?.company ? JSON.stringify(params) : "";
  const prefix = `${namespace}:list:`;
  const indexKey = `${namespace}:listIndex`;

  // key: null = nothing loaded yet, so the first paint shows loading rather than "no records"
  const [list, setList] = useState(() => getTabCache(prefix + key) || EMPTY);
  const [loading, setLoading] = useState(() => !!key && !isFresh(getTabCache(prefix + key)));
  const requestRef = useRef(0);
  const abortRef = useRef(null);
  const fetchRef = useRef(fetchPage);
  fetchRef.current = fetchPage;
  const errorRef = useRef(onError);
  errorRef.current = onError;

  // `cache` is the company's tab cache captured when the request started: a reply that lands after a
  // company switch is kept with the company that asked for it.
  const remember = useCallback((cache, entry) => {
    cache.set(prefix + entry.key, entry);
    const index = (cache.get(indexKey) || []).filter((k) => k !== entry.key);
    index.push(entry.key);
    while (index.length > CACHE_LIMIT) cache.delete(prefix + index.shift());
    cache.set(indexKey, index);
  }, [prefix, indexKey]);

  const load = useCallback(async (force = false) => {
    if (!key) return;
    const cache = currentTabCache();
    const cached = cache.get(prefix + key);
    // never show rows that belong to a different query (same object → React skips the render)
    setList((prev) => cached || (prev.key === key ? prev : EMPTY));
    if (!force && isFresh(cached)) {
      abortRef.current?.abort();
      requestRef.current += 1; // an older in-flight reply must not replace these rows
      setLoading(false);
      return;
    }

    abortRef.current?.abort();
    const requestId = ++requestRef.current;
    setLoading(true);
    try {
      let entry;
      const joined = !force && prefetching.get(prefix + key);
      if (joined) {
        entry = await joined; // hover prefetch already asking for exactly this page
      } else {
        const controller = new AbortController();
        abortRef.current = controller;
        const version = getDataVersion();
        entry = toEntry(key, await fetchRef.current(JSON.parse(key), { signal: controller.signal }), version);
      }
      if (requestId !== requestRef.current) return; // superseded by a newer query
      remember(cache, entry);
      setList(entry);
    } catch (err) {
      if (requestId !== requestRef.current || isAbort(err)) return;
      setList((prev) => (prev.key === key ? prev : { ...EMPTY, key }));
      errorRef.current?.(err);
    } finally {
      if (requestId === requestRef.current) setLoading(false);
    }
  }, [key, prefix, remember]);

  useEffect(() => { load(); }, [load]);
  // someone else saved something (utils/liveRefresh): the list on screen refetches quietly
  useEffect(() => onLiveChange(() => load()), [load]);
  // cancel whatever is still loading when the page unmounts (tab switch)
  useEffect(() => () => abortRef.current?.abort(), []);

  // Load another page of the same query into the cache without showing it (hover on the pager).
  const prefetchPage = useCallback((page) => {
    if (!key) return;
    const base = JSON.parse(key);
    if (base.page === undefined || Number(page) === Number(base.page) || Number(page) < 1) return;
    const nextParams = { ...base, page }; // same key order as the page's own params
    const nextKey = JSON.stringify(nextParams);
    const cacheKey = prefix + nextKey;
    const cache = currentTabCache();
    if (isFresh(cache.get(cacheKey)) || prefetching.has(cacheKey)) return;
    const version = getDataVersion();
    const pending = Promise.resolve(fetchRef.current(nextParams, {}))
      .then((res) => {
        const entry = toEntry(nextKey, res, version);
        remember(cache, entry);
        return entry;
      })
      .finally(() => prefetching.delete(cacheKey));
    pending.catch(() => {}); // a failed prefetch is silent; the click just loads normally
    prefetching.set(cacheKey, pending);
  }, [key, prefix, remember]);

  // After a create/edit/delete/import every cached view may be stale: drop them, then refetch.
  const reload = useCallback(() => {
    const cache = currentTabCache();
    for (const k of cache.get(indexKey) || []) cache.delete(prefix + k);
    cache.delete(indexKey);
    return load(true);
  }, [indexKey, prefix, load]);

  const isCurrent = list.key === key;
  return {
    rows: isCurrent ? list.data : EMPTY.data,
    // the pager keeps the last known totals while the next page loads (MilikTable keeps the last
    // rows faded meanwhile), instead of collapsing to "page 1 of 1" for a moment
    total: list.total,
    pages: list.pages,
    meta: list.meta ?? null,
    loading,
    // true while the table has nothing valid for this query to show yet
    blank: !isCurrent,
    reload,
    prefetchPage,
  };
}
