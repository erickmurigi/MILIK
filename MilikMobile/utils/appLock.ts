import { useSyncExternalStore } from 'react';

// Whether the fingerprint lock is covering the app, so nothing else pops up on top of it.
let locked = false;
const listeners = new Set<() => void>();

export const setAppLocked = (next: boolean) => {
  if (next === locked) return;
  locked = next;
  listeners.forEach((fn) => fn());
};

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
};

export const useAppLocked = () => useSyncExternalStore(subscribe, () => locked);

// When the app was last touched (any screen or modal), for the five-minute idle lock.
let lastActivityAt = Date.now();
export const noteActivity = () => { lastActivityAt = Date.now(); };
export const getLastActivityAt = () => lastActivityAt;
