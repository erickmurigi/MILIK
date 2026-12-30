// What the app remembers while it is open: the last rows of each list and the choices behind each
// picker. Nothing is written to the phone, and every key carries the signed-in user and company, so one
// account or company can never see another's.
import { store } from '../redux/store';

/** Who is signed in, and to which company. */
export const scope = (): string => {
  const { user, company } = store.getState().auth;
  return `${user?._id ?? user?.id ?? ''}|${company?._id ?? company?.id ?? ''}`;
};

/* ── Last rows of a list ─────────────────────────────────────────────────── */

const MAX_LISTS = 40;
const lists = new Map<string, unknown>();

export const listMemory = {
  key:  (name: string, filters: string) => `${scope()}|${name}|${filters}`,
  read: <T>(key: string): T | undefined => lists.get(key) as T | undefined,
  save: (key: string, value: unknown) => {
    lists.delete(key); // re-added last, so the oldest is the first to go
    lists.set(key, value);
    if (lists.size > MAX_LISTS) lists.delete(lists.keys().next().value as string);
  },
};

/* ── Has anything been saved since? ──────────────────────────────────────── */

let savedAt = 0;
/** Called by services/api.ts after every successful save. */
export const noteSaved = () => { savedAt = Date.now(); };
export const savedSince = (time: number) => savedAt >= time;

/* ── Picker choices ──────────────────────────────────────────────────────── */

const LOOKUP_TTL = 5 * 60_000;
const lookups = new Map<string, { at: number; value: Promise<unknown> }>();

/** Loads once and reuses the answer for five minutes; screens asking together share one request. */
export const remember = <T>(name: string, load: () => Promise<T>): Promise<T> => {
  const key = `${scope()}|${name}`;
  const hit = lookups.get(key);
  if (hit && Date.now() - hit.at < LOOKUP_TTL) return hit.value as Promise<T>;
  const value = load();
  lookups.set(key, { at: Date.now(), value });
  value.catch(() => { if (lookups.get(key)?.value === value) lookups.delete(key); }); // a failure is never kept
  return value;
};

/** Drops one remembered answer (settings that may have changed), so the next ask loads it again. */
export const forget = (name: string) => { lookups.delete(`${scope()}|${name}`); };

export const forgetEverything = () => { lists.clear(); lookups.clear(); };
