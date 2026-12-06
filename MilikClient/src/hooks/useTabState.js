import { useState, useCallback } from "react";
import { store } from "../redux/store";
import { onTabsForgotten } from "../utils/workspaceTabsStore";

// What each open tab was showing (filters, page, sub-tab, cached rows), kept per company so that
// switching back to a company finds its tabs exactly as they were left. The company is read from the
// store at call time, not from React: a switch dispatches before the remounted pages first render.
// A mounted page keeps writing to the company it was opened for, even if it outlives a switch.
const MAX_COMPANIES = 3; // same as the saved tabs (workspaceTabsStore)
const _byCompany = new Map(); // companyId -> Map("<route>:<name>" -> value), most recent last

const companyKey = () => String(store.getState()?.company?.currentCompany?._id || "none");

/** The current company's tab cache (a Map) — capture it to write back to the same company later. */
export const currentTabCache = () => {
  const key = companyKey();
  let cache = _byCompany.get(key);
  if (cache) {
    if (_byCompany.size > 1) { _byCompany.delete(key); _byCompany.set(key, cache); } // mark as recent
    return cache;
  }
  cache = new Map();
  _byCompany.set(key, cache);
  while (_byCompany.size > MAX_COMPANIES) _byCompany.delete(_byCompany.keys().next().value);
  return cache;
};

export const clearTabCache = (routePrefix) => {
  const cache = currentTabCache();
  for (const key of [...cache.keys()]) {
    if (key.startsWith(routePrefix + ":")) cache.delete(key);
  }
};

/** Every company's tab state — logout (sessionCleanup -> forgetAllTabs). */
export const clearAllTabCache = () => _byCompany.clear();
onTabsForgotten(clearAllTabCache);

// Clears every key whose route part ("<route>:<name>") matches — e.g. all tabs of one module.
export const clearTabCacheWhere = (routeMatches) => {
  const cache = currentTabCache();
  for (const key of [...cache.keys()]) {
    const i = key.indexOf(":");
    if (i > 0 && routeMatches(key.slice(0, i))) cache.delete(key);
  }
};

export const getTabCache = (key) => currentTabCache().get(key);
export const setTabCache = (key, value) => currentTabCache().set(key, value);

/**
 * Drop-in useState replacement that persists state across tab switches.
 * cacheKey must be globally unique: "/route/path:stateName"
 */
export function useTabState(cacheKey, defaultValue) {
  const [cache] = useState(currentTabCache);
  const [state, setState] = useState(() => {
    if (cache.has(cacheKey)) return cache.get(cacheKey);
    return typeof defaultValue === "function" ? defaultValue() : defaultValue;
  });

  const setTabState = useCallback(
    (val) => {
      setState((prev) => {
        const next = typeof val === "function" ? val(prev) : val;
        cache.set(cacheKey, next);
        return next;
      });
    },
    [cache, cacheKey]
  );

  return [state, setTabState];
}

const _appliedArrivals = new Set(); // history entries whose filters were already applied

/**
 * Opens a list page already filtered when it was reached through a link that names the filters
 * (navigate(route, { state: { listFilters } })), e.g. a dashboard count. Call it BEFORE the page's
 * useTabState calls: it saves the filters as the tab's own state, so they also survive tab switches.
 * toState maps the incoming filters to the page's saved state: { appliedFilters: {...} }.
 * Applied once per visit: pressing Back to the list later keeps whatever the user changed since.
 */
export function useArrivalFilters(route, listFilters, toState) {
  useState(() => {
    const visit = window.history.state?.key;
    if (listFilters && !_appliedArrivals.has(visit)) {
      if (visit) _appliedArrivals.add(visit);
      Object.entries({ currentPage: 1, ...toState(listFilters) }).forEach(([name, value]) => currentTabCache().set(`${route}:${name}`, value));
    }
    return null;
  });
}
