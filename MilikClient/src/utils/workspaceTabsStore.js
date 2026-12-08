// Each company's open tabs: the page tabs per workspace (top bar), which one is active in each
// workspace, and the open module tabs (bottom bar). Held in memory per company and written to
// localStorage when the browser is idle, so switching back to a company (or reloading) restores its
// tabs. Changes apply to the in-memory copy at once, so a tab bar that remounts with the next page
// already sees them. Logout forgets everything (forgetAllTabs, called by sessionCleanup.js).
import { WORKSPACE_IDS, getWorkspaceDefaultRoute, getWorkspaceDefaultTab } from './workspaceRoutes';
import { isModuleVisibleToUser } from './moduleVisibility';

const TABS_PREFIX = 'milik-workspace-tabs-';
const ACTIVE_TABS_PREFIX = 'milik-active-tabs-by-workspace-';
const MODULES_PREFIX = 'milik-open-modules-';
const ACTIVE_MODULE_PREFIX = 'milik-active-module-';
const COMPANY_PREFIXES = [TABS_PREFIX, ACTIVE_TABS_PREFIX, MODULES_PREFIX, ACTIVE_MODULE_PREFIX];
const RECENT_KEY = 'milik-tab-companies'; // companies whose tabs are kept, most recent first
const OWNER_KEY = 'milik-tabs-owner'; // the user the saved tabs belong to
const MAX_COMPANIES = 3;

const STALE_MS = 30 * 24 * 60 * 60 * 1000; // a closable tab untouched for 30 days is dropped
const MAX_CLOSABLE_TABS = 15;
const NO_COMPANY = 'default-company'; // signed out / no company yet: kept in memory only

export const companyStorageKey = (companyId) => String(companyId || NO_COMPANY);

const TAB_WORKSPACES = Object.values(WORKSPACE_IDS).filter((id) => id !== WORKSPACE_IDS.NEUTRAL);

// Module tabs that need a module: the company must have it and the user must be allowed into it.
export const WORKSPACE_MODULE_KEY = {
  [WORKSPACE_IDS.PROPERTY]: 'propertyManagement',
  [WORKSPACE_IDS.ACCOUNTS]: 'accounts',
  [WORKSPACE_IDS.PROPERTY_SALE]: 'propertySale',
  [WORKSPACE_IDS.INVENTORY]: 'inventory',
  [WORKSPACE_IDS.CARWASH]: 'carwash',
  [WORKSPACE_IDS.HUMAN_RESOURCE]: 'hr',
  [WORKSPACE_IDS.CLIENTS]: 'clients',
  [WORKSPACE_IDS.LEGAL]: 'legal',
};

export const isWorkspaceAllowed = (user, company, workspaceId) => {
  const moduleKey = WORKSPACE_MODULE_KEY[workspaceId];
  if (!moduleKey) return true;
  if (!company?._id) return workspaceId === WORKSPACE_IDS.PROPERTY;
  return isModuleVisibleToUser(user, company, moduleKey);
};

// ── pure tab logic ──────────────────────────────────────────────────────────────
// My Account and other cross-module pages have no dashboard tab of their own.
const NO_TABS = Object.freeze([]);
export const baseTabs = (workspaceId) =>
  workspaceId === WORKSPACE_IDS.NEUTRAL ? NO_TABS : [getWorkspaceDefaultTab(workspaceId)];
export const homeRoute = (workspaceId) =>
  workspaceId === WORKSPACE_IDS.NEUTRAL ? '/moduleDashboard' : getWorkspaceDefaultRoute(workspaceId);

export const tabsOf = (state, workspaceId) => state.tabsByWorkspace[workspaceId] || baseTabs(workspaceId);
export const activeTabIdOf = (state, workspaceId) =>
  state.activeTabsByWorkspace[workspaceId] || tabsOf(state, workspaceId)[0]?.id;
const byTimestamp = (tabs) => [...tabs].sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
// Bar order: pinned tabs first, then each tab's `order` (set when opened or dragged).
export const orderedTabs = (tabs) => [...tabs].sort((a, b) =>
  (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || (a.order ?? -1) - (b.order ?? -1) || (a.timestamp || 0) - (b.timestamp || 0));
const isRemovable = (t) => t.closable && !t.pinned;

const withOrder = (list) => list.map((t, i) => (t.order === i ? t : { ...t, order: i }));

const put = (state, workspaceId, tabs, activeId) => ({
  tabsByWorkspace: tabs === undefined ? state.tabsByWorkspace : { ...state.tabsByWorkspace, [workspaceId]: tabs },
  activeTabsByWorkspace: activeId === undefined || state.activeTabsByWorkspace[workspaceId] === activeId
    ? state.activeTabsByWorkspace
    : { ...state.activeTabsByWorkspace, [workspaceId]: activeId },
});

// Activation times strictly increase, so "the tab you were on before" is never a tie, even for two
// activations in the same millisecond.
let lastStamp = 0;
const nextStamp = () => { lastStamp = Math.max(Date.now(), lastStamp + 1); return lastStamp; };

/** Makes a tab the active one of its workspace (and records when it was last used). */
export const withActiveTab = (state, workspaceId, tabId, now = nextStamp()) => {
  const tabs = tabsOf(state, workspaceId);
  const tab = tabs.find((t) => t.id === tabId);
  if (!tab) return state;
  if (activeTabIdOf(state, workspaceId) === tabId) return state;
  return put(state, workspaceId, tabs.map((t) => (t === tab ? { ...t, lastAccessed: now } : t)), tabId);
};

// Addresses that only forward to another page (a <Navigate> route). They never become tabs, however
// long the forward takes (a permission check can hold it for several frames), and tabs saved before
// this rule are dropped when read.
const FORWARDING_ROUTES = new Set([
  '/accounts', '/accounts/creditor-ledger', '/system-setup', '/system-setup/trials', '/system-setup/rights',
  '/system-setup/database', '/system-setup/sessions', '/invoices/landlord', '/invoices/withholding-vat',
  '/invoices/withholding-tax', '/financial/ledger-entries', '/tools/import-export', '/tools/backup',
]);
export const isForwardingRoute = (path = '') => FORWARDING_ROUTES.has(path.length > 1 ? path.replace(/[/]+$/, '') : path);

let tabIdCounter = 0;

/**
 * The page on screen gets a tab (one per path; its query string is what the tab shows) and becomes
 * active. Returns `state` itself when nothing changes, so a navigation inside a tab costs no render.
 * `title` is one the link asked for (it renames the tab); `newTitle` only names a new tab.
 * `evicted` collects routes of tabs pushed out by the tab limit.
 */
export const withRoute = (state, workspaceId, { path, search = '', title = null, newTitle = null, now = nextStamp(), evicted = [] }) => {
  if (isForwardingRoute(path)) return state;
  const tabs = tabsOf(state, workspaceId);
  const existing = tabs.find((t) => t.route === path);
  if (existing) {
    const isActive = activeTabIdOf(state, workspaceId) === existing.id;
    const retitle = Boolean(title) && existing.title !== title;
    if (isActive && !retitle && (existing.search || '') === search) return state;
    const updated = {
      ...existing,
      search,
      ...(retitle ? { title } : null),
      ...(isActive ? null : { lastAccessed: now }),
    };
    return put(state, workspaceId, tabs.map((t) => (t === existing ? updated : t)), existing.id);
  }

  tabIdCounter += 1;
  const tab = {
    id: `${workspaceId}-${now}-${tabIdCounter}`,
    title: title || newTitle,
    route: path,
    search,
    closable: true,
    timestamp: now,
    lastAccessed: now,
    order: tabs.reduce((max, t) => Math.max(max, t.order ?? -1), -1) + 1,
  };
  let next = [...tabs, tab];
  const closable = next.filter(isRemovable);
  if (closable.length > MAX_CLOSABLE_TABS) {
    const keep = new Set(
      closable.sort((a, b) => (b.lastAccessed || b.timestamp || 0) - (a.lastAccessed || a.timestamp || 0))
        .slice(0, MAX_CLOSABLE_TABS)
    );
    next = next.filter((t) => {
      if (!isRemovable(t) || keep.has(t)) return true;
      evicted.push(t.route);
      return false;
    });
  }
  return put(state, workspaceId, next, tab.id);
};

const mostRecent = (tabs) =>
  tabs.reduce((best, t) => ((t.lastAccessed || 0) > (best?.lastAccessed || 0) ? t : best), null);

// Closing the active tab goes back to the tab you were on before it (most recently used), like a
// browser — not simply its neighbour. Tabs never opened this session fall back to the left neighbour.
export const tabAfterClosing = (tabs, closing) => {
  const recent = mostRecent(tabs.filter((t) => t !== closing));
  if (recent?.lastAccessed) return recent;
  const ordered = orderedTabs(tabs);
  const i = ordered.indexOf(closing);
  return ordered[i - 1] || ordered[i + 1] || null;
};

/**
 * Closes a tab (pinned and home tabs stay): returns { state, next } where `next` is the tab to show,
 * or null if the active tab is unchanged.
 */
export const withoutTab = (state, workspaceId, tabId) => {
  const tabs = tabsOf(state, workspaceId);
  const closing = tabs.find((t) => t.id === tabId);
  if (!closing || !isRemovable(closing)) return { state, next: null };
  const remaining = tabs.filter((t) => t !== closing);
  const kept = remaining.length ? remaining : baseTabs(workspaceId);
  if (activeTabIdOf(state, workspaceId) !== tabId) return { state: put(state, workspaceId, kept), next: null };
  const next = tabAfterClosing(tabs, closing) || kept[0] || null;
  return { state: put(state, workspaceId, kept, next?.id), next };
};

/** The tabs "close others" / "close tabs to the right" of a tab would close. */
export const otherTabsOf = (tabs, tabId) => tabs.filter((t) => t.id !== tabId && isRemovable(t));
export const tabsRightOf = (tabs, tabId) => {
  const ordered = orderedTabs(tabs);
  const i = ordered.findIndex((t) => t.id === tabId);
  return i < 0 ? [] : ordered.slice(i + 1).filter(isRemovable);
};
export const removableTabsOf = (tabs) => tabs.filter(isRemovable);

// Closes several tabs; if the active one goes, `nextId` (else the most recently used) takes over.
const withoutTabs = (state, workspaceId, closing, nextId) => {
  if (!closing.length) return { state, next: null };
  const tabs = tabsOf(state, workspaceId);
  const drop = new Set(closing.map((t) => t.id));
  const remaining = tabs.filter((t) => !drop.has(t.id));
  const kept = remaining.length ? remaining : baseTabs(workspaceId);
  if (!drop.has(activeTabIdOf(state, workspaceId))) return { state: put(state, workspaceId, kept), next: null };
  const next = kept.find((t) => t.id === nextId) || mostRecent(kept) || kept[0] || null;
  return { state: put(state, workspaceId, kept, next?.id), next };
};

export const withoutOtherTabs = (state, workspaceId, tabId) =>
  withoutTabs(state, workspaceId, otherTabsOf(tabsOf(state, workspaceId), tabId), tabId);
export const withoutTabsToRight = (state, workspaceId, tabId) =>
  withoutTabs(state, workspaceId, tabsRightOf(tabsOf(state, workspaceId), tabId), tabId);

/** Close all: only the home tab and pinned tabs stay; the home tab becomes active. */
export const withOnlyHomeTab = (state, workspaceId) => {
  const tabs = tabsOf(state, workspaceId);
  const kept = tabs.filter((t) => !isRemovable(t));
  const home = kept.find((t) => !t.closable);
  const next = home ? kept : [...baseTabs(workspaceId), ...kept];
  const activeId = (home || next[0])?.id;
  if (next.length === tabs.length && activeTabIdOf(state, workspaceId) === activeId) return state;
  return put(state, workspaceId, next, activeId);
};

/** Moves a tab to `toIndex` of the bar order, kept within its group (pinned or not). */
export const withMovedTab = (state, workspaceId, tabId, toIndex) => {
  const ordered = orderedTabs(tabsOf(state, workspaceId));
  const from = ordered.findIndex((t) => t.id === tabId);
  if (from < 0) return state;
  const tab = ordered[from];
  const pinnedCount = ordered.filter((t) => t.pinned).length;
  const to = tab.pinned
    ? Math.min(Math.max(toIndex, 0), pinnedCount - 1)
    : Math.min(Math.max(toIndex, pinnedCount), ordered.length - 1);
  if (to === from) return state;
  ordered.splice(from, 1);
  ordered.splice(to, 0, tab);
  return put(state, workspaceId, withOrder(ordered));
};

/** Pins (to the end of the pinned group) or unpins (to the start of the rest) a closable tab. */
export const withPinned = (state, workspaceId, tabId, pinned) => {
  const ordered = orderedTabs(tabsOf(state, workspaceId));
  const tab = ordered.find((t) => t.id === tabId);
  if (!tab?.closable || Boolean(tab.pinned) === pinned) return state;
  const rest = ordered.filter((t) => t !== tab);
  const { pinned: _drop, ...plain } = tab;
  rest.splice(rest.filter((t) => t.pinned).length, 0, pinned ? { ...plain, pinned: true } : plain);
  return put(state, workspaceId, withOrder(rest));
};

export const tabHref = (tab, workspaceId) => (tab?.route ? tab.route + (tab.search || '') : homeRoute(workspaceId));

// ── storage ───────────────────────────────────────────────────────────────────────
const readJson = (key) => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};
const writeJson = (key, value) => {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage full or blocked */ }
};

const readTabs = (key) => {
  const tabsByWorkspace = Object.fromEntries(TAB_WORKSPACES.map((id) => [id, baseTabs(id)]));
  const now = Date.now();
  const saved = readJson(TABS_PREFIX + key);
  if (saved && typeof saved === 'object') {
    for (const [workspaceId, tabs] of Object.entries(saved)) {
      if (workspaceId === 'null' || workspaceId === 'undefined') continue;
      const neutral = workspaceId === WORKSPACE_IDS.NEUTRAL; // older saves gave it a dashboard tab
      let kept = Array.isArray(tabs)
        ? tabs.filter((t) => t?.id && t?.route && !isForwardingRoute(t.route) && (!neutral || t.closable)
          && (!isRemovable(t) || !t.lastAccessed || now - t.lastAccessed < STALE_MS))
        : [];
      if (kept.some((t) => typeof t.order !== 'number')) kept = withOrder(byTimestamp(kept)); // older saves
      tabsByWorkspace[workspaceId] = kept.length ? kept : baseTabs(workspaceId);
    }
  }
  const savedActive = readJson(ACTIVE_TABS_PREFIX + key);
  const activeTabsByWorkspace = Object.fromEntries(
    Object.entries(tabsByWorkspace).map(([id, tabs]) => {
      const wanted = savedActive?.[id];
      return [id, tabs.some((t) => t.id === wanted) ? wanted : tabs[0]?.id];
    }).filter(([, tabId]) => tabId)
  );
  return { tabsByWorkspace, activeTabsByWorkspace };
};

const readModules = (key) => {
  const openModules = readJson(MODULES_PREFIX + key);
  let activeModule = null;
  try { activeModule = localStorage.getItem(ACTIVE_MODULE_PREFIX + key) || null; } catch { /* blocked */ }
  return { openModules: Array.isArray(openModules) ? openModules : [], activeModule };
};

const write = (key, { tabs, modules }) => {
  writeJson(TABS_PREFIX + key, tabs.tabsByWorkspace);
  writeJson(ACTIVE_TABS_PREFIX + key, tabs.activeTabsByWorkspace);
  writeJson(MODULES_PREFIX + key, modules.openModules);
  try {
    if (modules.activeModule) localStorage.setItem(ACTIVE_MODULE_PREFIX + key, modules.activeModule);
    else localStorage.removeItem(ACTIVE_MODULE_PREFIX + key);
  } catch { /* blocked */ }
};

// ── the store ─────────────────────────────────────────────────────────────────────
const companies = new Map(); // companyKey -> { tabs, modules }
const listeners = new Set();
const dirty = new Set();
const forgetHandlers = new Set();
let flushHandle = null;

const hasIdle = typeof requestIdleCallback === 'function';

// Only the most recently used companies keep their tabs; an older one opens fresh next time.
let recent = null;
const dropCompany = (key) => {
  companies.delete(key);
  dirty.delete(key);
  COMPANY_PREFIXES.forEach((prefix) => { try { localStorage.removeItem(prefix + key); } catch { /* blocked */ } });
};

// Saved tabs (titles, addresses, search text) belong to the person who opened them. If someone else
// is signed in — the browser was closed without logging out, or a "view as" session started or
// ended — they are wiped before anything is read, so one user never sees another's tabs.
let ownerChecked = false;
const signedInUserId = () => {
  try {
    const user = JSON.parse(localStorage.getItem('milik_user') || 'null');
    return String(user?._id || user?.id || '');
  } catch {
    return '';
  }
};
const removeSavedTabs = () => {
  try {
    const keys = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key && (key === RECENT_KEY || key === OWNER_KEY || COMPANY_PREFIXES.some((prefix) => key.startsWith(prefix)))) keys.push(key);
    }
    keys.forEach((key) => localStorage.removeItem(key));
  } catch { /* storage blocked */ }
};
const ensureOwner = () => {
  if (ownerChecked) return;
  const user = signedInUserId();
  if (!user) return; // not signed in yet: checked again on the next read
  ownerChecked = true;
  let owner = null;
  try { owner = localStorage.getItem(OWNER_KEY); } catch { /* blocked */ }
  if (owner === user) return;
  removeSavedTabs();
  companies.clear();
  recent = null;
  try { localStorage.setItem(OWNER_KEY, user); } catch { /* blocked */ }
};

/** Marks a company as just used, forgetting the tabs of any beyond the last MAX_COMPANIES. */
export const touchCompany = (companyId) => {
  const key = companyStorageKey(companyId);
  if (key === NO_COMPANY) return;
  ensureOwner();
  if (!recent) recent = Array.isArray(readJson(RECENT_KEY)) ? readJson(RECENT_KEY) : [];
  if (recent[0] === key) return;
  recent = [key, ...recent.filter((k) => k !== key)];
  recent.splice(MAX_COMPANIES).forEach(dropCompany);
  writeJson(RECENT_KEY, recent);
};

const entry = (key) => {
  ensureOwner();
  let saved = companies.get(key);
  if (!saved) {
    saved = { tabs: readTabs(key), modules: readModules(key) };
    companies.set(key, saved);
  }
  return saved;
};

export const flushSavedTabs = () => {
  if (flushHandle !== null) {
    if (hasIdle) cancelIdleCallback(flushHandle); else clearTimeout(flushHandle);
    flushHandle = null;
  }
  for (const key of dirty) if (companies.has(key)) write(key, companies.get(key));
  dirty.clear();
};

const schedule = (key) => {
  if (key === NO_COMPANY) return;
  dirty.add(key);
  if (flushHandle !== null) return;
  flushHandle = hasIdle ? requestIdleCallback(flushSavedTabs, { timeout: 1000 }) : setTimeout(flushSavedTabs, 200);
};

if (typeof window !== 'undefined') window.addEventListener('pagehide', flushSavedTabs);

const emit = () => listeners.forEach((fn) => fn());

export const subscribeTabs = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

/** { tabsByWorkspace, activeTabsByWorkspace } of a company — the same object until it changes. */
export const getCompanyTabs = (companyId) => entry(companyStorageKey(companyId)).tabs;
/** { openModules, activeModule } of a company as saved — unfiltered; callers check access. */
export const getCompanyModules = (companyId) => entry(companyStorageKey(companyId)).modules;

const update = (companyId, part, fn) => {
  const key = companyStorageKey(companyId);
  const saved = entry(key);
  const next = fn(saved[part]);
  if (next === saved[part]) return saved[part];
  companies.set(key, { ...saved, [part]: next });
  touchCompany(key);
  schedule(key);
  emit();
  return next;
};
export const updateCompanyTabs = (companyId, fn) => update(companyId, 'tabs', fn);
export const updateCompanyModules = (companyId, fn) => update(companyId, 'modules', fn);

/** Runs on logout, after the saved tabs are dropped (e.g. the per-tab page state cache). */
export const onTabsForgotten = (fn) => { forgetHandlers.add(fn); };

/** Logout: every company's tabs, in memory and saved. */
export const forgetAllTabs = () => {
  dirty.clear();
  flushSavedTabs(); // just cancels the pending write
  companies.clear();
  recent = null;
  ownerChecked = false;
  removeSavedTabs();
  forgetHandlers.forEach((fn) => fn());
  emit();
};

/** The page (with its query string) the active tab of a workspace shows, for a company. */
export const lastRouteInWorkspace = (companyId, workspaceId) => {
  const state = getCompanyTabs(companyId);
  const tabs = tabsOf(state, workspaceId);
  const id = activeTabIdOf(state, workspaceId);
  return tabHref(tabs.find((t) => t.id === id) || tabs[0], workspaceId);
};

/**
 * Where a company opens after switching to it: the tab that was active there when you left it, or
 * its module dashboard the first time. Modules the company or user can no longer reach are skipped.
 */
export const companyLandingRoute = (user, company) => {
  const { openModules, activeModule } = getCompanyModules(company?._id);
  const open = openModules.filter((id) => id !== WORKSPACE_IDS.NEUTRAL && isWorkspaceAllowed(user, company, id));
  const workspaceId = open.includes(activeModule) ? activeModule : open[0];
  return workspaceId ? lastRouteInWorkspace(company?._id, workspaceId) : '/moduleDashboard';
};
