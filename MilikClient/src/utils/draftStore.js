// One place where half-typed work is kept, so a tab switch or a browser refresh never loses it.
//   • Tied to the signed-in user and the active company: nobody else on the computer, and no other
//     company, ever sees it.
//   • sessionStorage: it survives a refresh but goes when the browser tab closes, and logout clears it
//     (sessionCleanup clears sessionStorage).
//   • Passwords, PINs, card numbers, keys and tokens are never written.
//   • Each draft remembers the page it belongs to, so closing that tab (after "discard?") drops it.
// The app chrome sets the scope (DashboardChrome → setDraftScope) before any page renders.

const PREFIX = "milik:draft:";
const INDEX = "milik:draftpaths"; // { [path]: [fullKey, …] }
const MAX_AGE_MS = 24 * 3600 * 1000;
const SECRET = /pass(word)?|pin$|^pin|secret|token|cvv|cvc|card.?num|otp|api.?key|private.?key/i;

let scope = { user: "", company: "" };

/** Called by the app chrome on every render (cheap): drafts are keyed to this user + company. */
export const setDraftScope = (user, company) => {
  scope = { user: String(user || ""), company: String(company || "") };
};

const ss = () => { try { return window.sessionStorage; } catch { return null; } };
const fullKey = (key) => (scope.user && scope.company ? `${PREFIX}${scope.company}:${scope.user}:${key}` : "");

const stripSecrets = (value, depth = 0) => {
  if (depth > 6 || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((v) => stripSecrets(v, depth + 1));
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (SECRET.test(k)) continue;
    out[k] = stripSecrets(v, depth + 1);
  }
  return out;
};

const readIndex = () => { try { return JSON.parse(ss()?.getItem(INDEX) || "{}") || {}; } catch { return {}; } };
const writeIndex = (idx) => { try { ss()?.setItem(INDEX, JSON.stringify(idx)); } catch { /* full or blocked */ } };
const currentPath = () => (typeof window === "undefined" ? "" : window.location.pathname);

/** The saved draft for this key (null when none, too old, or no one is signed in). */
export const readDraft = (key) => {
  const k = fullKey(key);
  if (!k) return null;
  try {
    const raw = ss()?.getItem(k);
    if (!raw) return null;
    const { at, data } = JSON.parse(raw);
    if (!at || Date.now() - at > MAX_AGE_MS) { ss()?.removeItem(k); return null; }
    return data ?? null;
  } catch { return null; }
};

/** Saves (or replaces) the draft. `path` = the page it belongs to (defaults to the one on screen). */
export const writeDraft = (key, data, path = currentPath()) => {
  const k = fullKey(key);
  if (!k) return;
  try {
    ss()?.setItem(k, JSON.stringify({ at: Date.now(), data: stripSecrets(data) }));
    if (path) {
      const idx = readIndex();
      if (!(idx[path] || []).includes(k)) { idx[path] = [...(idx[path] || []), k]; writeIndex(idx); }
    }
  } catch { /* storage full or blocked: the form still works, it just isn't kept */ }
};

export const clearDraft = (key) => {
  const k = fullKey(key);
  if (!k) return;
  try { ss()?.removeItem(k); } catch { /* blocked */ }
};

/** Drops every draft kept for these pages (their tab was closed and the user chose to discard). */
export const clearDraftsForPaths = (...paths) => {
  const idx = readIndex();
  let changed = false;
  for (const path of paths) {
    for (const k of idx[path] || []) { try { ss()?.removeItem(k); } catch { /* blocked */ } }
    if (idx[path]) { delete idx[path]; changed = true; }
  }
  if (changed) writeIndex(idx);
};

/** True when this page has a draft saved for the current user + company (switching away loses nothing). */
export const pathHasDraft = (path) => {
  const prefix = fullKey("");
  if (!prefix) return false;
  return (readIndex()[path] || []).some((k) => k.startsWith(prefix) && ss()?.getItem(k) != null);
};

// Older builds kept Car Wash drafts in localStorage with no user or company, and they outlived logout.
// Drop them the first time this loads.
try {
  Object.keys(localStorage).filter((k) => k.startsWith("milik-form-draft:")).forEach((k) => localStorage.removeItem(k));
} catch { /* storage blocked */ }
