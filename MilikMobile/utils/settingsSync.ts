// One "settings may have changed" signal for the whole app (the web's utils/settingsSync.js, for the phone).
//
// The phone only reads settings: they are changed on the web. So the copies kept in memory are dropped and
// read again when the app comes back to the front, when a screen that shows them opens or comes back into
// view, and on pull-to-refresh. Each area is read again at most once a minute (pull-to-refresh always), and
// only by the screens open at the time, so this never adds a request to every tap.
//
// A module that keeps a copy registers how to drop it: onSettingsStale(area, fn).
// A screen that shows settings reads useSettingsVersion(area) and puts it in the deps of the effect that
// loads them; useSettingsOnFocus(area) checks them again when the screen comes back into view.
import { useCallback, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect } from 'expo-router';

export type SettingsArea = 'inventoryPos' | 'paymentMethods' | 'carWash' | 'propertySales' | 'companySettings';
const ALL: SettingsArea[] = ['inventoryPos', 'paymentMethods', 'carWash', 'propertySales', 'companySettings'];

/** How long a fresh read is trusted before it is asked for again. */
const FRESH_MS = 60_000;

const clearers = new Map<SettingsArea, Set<() => void>>();
const version: Record<SettingsArea, number> = { inventoryPos: 0, paymentMethods: 0, carWash: 0, propertySales: 0, companySettings: 0 };
const freshAt: Record<SettingsArea, number> = { inventoryPos: 0, paymentMethods: 0, carWash: 0, propertySales: 0, companySettings: 0 };
const listeners = new Set<() => void>();

/** Registers how to drop one cached copy of an area's settings; returns an unsubscribe. */
export const onSettingsStale = (area: SettingsArea, fn: () => void) => {
  if (!clearers.has(area)) clearers.set(area, new Set());
  clearers.get(area)!.add(fn);
  return () => { clearers.get(area)?.delete(fn); };
};

/** Drops the copies of the areas older than a minute (all of them with force). Returns the ones dropped. */
const expire = (areas: SettingsArea[], force: boolean): SettingsArea[] => {
  const now = Date.now();
  const stale = areas.filter((a) => force || now - freshAt[a] >= FRESH_MS);
  stale.forEach((a) => {
    freshAt[a] = now;
    clearers.get(a)?.forEach((fn) => { try { fn(); } catch { /* one stale copy never blocks the rest */ } });
  });
  return stale;
};

/**
 * Reads the areas again: drops the cached copies and tells the open screens to reload them.
 * Without `force`, an area read in the last minute is left alone.
 */
export const refreshSettings = (areas: SettingsArea[] = ALL, { force = false } = {}) => {
  const stale = expire(areas, force);
  if (!stale.length) return;
  stale.forEach((a) => { version[a] += 1; });
  listeners.forEach((l) => l());
};

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

/**
 * A number that goes up whenever the areas' settings should be read again. Put it in the deps of the effect
 * that loads them. Opening a screen after a minute or more drops the old copies first, so it loads fresh ones.
 */
export function useSettingsVersion(...areas: SettingsArea[]): number {
  const key = areas.join('|');
  // before any effect of this render runs, so the screen's own first load already gets fresh values
  useState(() => { expire(areas, false); return 0; });
  const snapshot = useCallback(() => key.split('|').reduce((n, a) => n + version[a as SettingsArea], 0), [key]);
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

/** Checks the areas again each time the screen comes back into view (at most once a minute). Screens only. */
export function useSettingsOnFocus(...areas: SettingsArea[]) {
  const key = areas.join('|');
  useFocusEffect(useCallback(() => {
    refreshSettings(key.split('|') as SettingsArea[]);
  }, [key]));
}

/** Mount once for the signed-in app: coming back to the front reads every area again (at most once a minute). */
export function startSettingsSync(): () => void {
  const sub = AppState.addEventListener('change', (next) => { if (next === 'active') refreshSettings(); });
  return () => sub.remove();
}
