import { useState, useCallback } from "react";

// Survives component unmounts — cleared when a tab is closed or on logout
const _cache = new Map();

export const clearTabCache = (routePrefix) => {
  for (const key of _cache.keys()) {
    if (key.startsWith(routePrefix + ":")) _cache.delete(key);
  }
};

export const clearAllTabCache = () => _cache.clear();

// Clears every key whose route part ("<route>:<name>") matches — e.g. all tabs of one module.
export const clearTabCacheWhere = (routeMatches) => {
  for (const key of [..._cache.keys()]) {
    const i = key.indexOf(":");
    if (i > 0 && routeMatches(key.slice(0, i))) _cache.delete(key);
  }
};

export const getTabCache = (key) => _cache.get(key);
export const setTabCache = (key, value) => _cache.set(key, value);

/**
 * Drop-in useState replacement that persists state across tab switches.
 * cacheKey must be globally unique: "/route/path:stateName"
 */
export function useTabState(cacheKey, defaultValue) {
  const [state, setState] = useState(() => {
    if (_cache.has(cacheKey)) return _cache.get(cacheKey);
    return typeof defaultValue === "function" ? defaultValue() : defaultValue;
  });

  const setTabState = useCallback(
    (val) => {
      setState((prev) => {
        const next = typeof val === "function" ? val(prev) : val;
        _cache.set(cacheKey, next);
        return next;
      });
    },
    [cacheKey]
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
      Object.entries({ currentPage: 1, ...toState(listFilters) }).forEach(([name, value]) => _cache.set(`${route}:${name}`, value));
    }
    return null;
  });
}
