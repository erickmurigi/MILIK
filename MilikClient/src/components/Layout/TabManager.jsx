import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useSelector } from 'react-redux';
import { FaTimes, FaHome, FaChevronLeft, FaChevronRight, FaWindowClose, FaThumbtack } from 'react-icons/fa';
import { toast } from 'react-toastify';
import { selectCurrentCompany } from '../../redux/selectors';
import { getWorkspaceFromRoute } from '../../utils/workspaceRoutes';
import {
  activeTabIdOf, getCompanyTabs, orderedTabs, otherTabsOf, removableTabsOf, subscribeTabs, tabHref, tabsOf,
  tabsRightOf, tabAfterClosing, touchCompany, updateCompanyTabs, withActiveTab, withMovedTab, withOnlyHomeTab,
  withoutOtherTabs, withoutTab, withoutTabsToRight, withPinned, withRoute,
} from '../../utils/workspaceTabsStore';
import { confirmLeave, dirtyPaths as listDirtyPaths, isDirty, subscribe as subscribeDirty } from '../../utils/unsavedChanges';
import TabContextMenu from './TabContextMenu';
import TabOverflowMenu from './TabOverflowMenu';
import { getPageTitle } from '../../utils/tabRouteNames';
import { clearTabCache } from '../../hooks/useTabState';
import { getTerm } from '../../hooks/useTerm';
import { preloadRoute, preloadRoutesWhenIdle } from '../../utils/routePreloader';

const resolveRouteTitle = (route, terminology) => {
  if (!route || !terminology) return null;
  const t = (key) => getTerm(terminology, key);
  const overrides = {
    '/tenants':                       t('tenants'),
    '/tenants/deposits':              `${t('tenant')} Deposits`,
    '/tenants/terminated':            `Terminated ${t('tenants')}`,
    '/tenants/take-on-balances':      'Take-On Balances',
    '/agreements':                    `${t('tenant')} Agreements`,
    '/properties':                    t('properties'),
    '/properties/new':                `New ${t('property')}`,
    '/landlords':                     t('landlords'),
    '/landlords/new':                 `New ${t('landlord')}`,
    '/landlord-payments':             `${t('landlord')} Payments`,
    '/landlord/statements':           `${t('landlord')} Statements`,
    '/landlord/processed-statements': 'Processed Statements',
    '/financial/landlord-statement':  `${t('landlord')} Statement`,
    '/units':                         t('units'),
    '/units/new':                     `New ${t('unit')}`,
    '/units/space-types':             `${t('unit')} Types`,
    '/vacants':                       `${t('unit')} Availability`,
    '/invoices/rental':               `Rental ${t('invoices')}`,
    '/receipts':                      t('receipts'),
    '/receipts/landlord':             `${t('landlord')} ${t('receipts')}`,
    '/meter-readings':                `${t('meter')} Readings`,
    // Sales module
    '/sale/listings':                 t('saleListings'),
    '/sale/projects':                 t('saleProjects'),
    '/sale/units':                    t('saleUnits'),
    '/sale/buyers':                   t('saleBuyers'),
    '/sale/agents':                   t('saleAgents'),
    '/sale/agents/performance':       `${t('saleAgent')} Performance`,
    '/sale/offers':                   t('saleOffers'),
    '/sale/deals':                    t('saleDeals'),
    '/sale/crm/leads':                t('saleLeads'),
  };
  if (overrides[route] != null) return overrides[route];

  if (route.startsWith('/properties/edit/')) return `${t('property')} Details`;
  if (route.startsWith('/sale/projects/')) return `${t('saleProject')} Details`;
  if (
    route === '/tenant/new' ||
    (route.startsWith('/tenant/') && route.endsWith('/edit'))
  ) return `${t('tenant')} Details`;
  if (
    route.startsWith('/units/') &&
    route !== '/units/new' &&
    route.split('/').filter(Boolean).length === 2
  ) return `${t('unit')} Details`;

  return null;
};

const NO_TERMS = {};
const NO_TABS = [];
const IS_MAC = typeof navigator !== 'undefined' && /Mac|iP(hone|ad|od)/.test(navigator.platform || navigator.userAgent);
const isEditable = (el) => el?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el?.tagName || '');
const tabUrl = (tab, workspaceId) => window.location.origin + tabHref(tab, workspaceId);

// Pages with unsaved edits, as a Set that only changes when that list does (for the tab dots).
let dirtySnapshot = { key: '', paths: new Set() };
const getDirtyPaths = () => {
  const paths = listDirtyPaths();
  const key = paths.join('|');
  if (key !== dirtySnapshot.key) dirtySnapshot = { key, paths: new Set(paths) };
  return dirtySnapshot.paths;
};

// The last history entry turned into a tab. Module-level so a tab bar that remounts with each page —
// or one rendered for a company switch that has not reached its new page yet — doesn't record the
// same visit twice, or record the previous company's page under the new company.
let syncedLocationKey = null;
let currentLocationKey = null;

const TabManager = ({ darkMode }) => {
  const location = useLocation();
  const navigate = useNavigate();
  const currentCompany = useSelector(selectCurrentCompany);
  const terminology = useSelector((s) => s.companySettings?.companySettings?.terminology ?? NO_TERMS);
  const resolveTitle = useCallback((route) => resolveRouteTitle(route, terminology), [terminology]);
  const companyId = currentCompany?._id;
  const currentCompanyName = String(currentCompany?.companyName || currentCompany?.name || '').trim();
  const dirtyPaths = useSyncExternalStore(subscribeDirty, getDirtyPaths);

  // The company's tabs live in workspaceTabsStore: changes land there at once, so they survive this
  // bar remounting with the next page, and a company switch simply reads the other company's tabs.
  const tabState = useSyncExternalStore(subscribeTabs, () => getCompanyTabs(companyId));
  useEffect(() => { touchCompany(companyId); }, [companyId]);

  const currentWorkspace = useMemo(() => getWorkspaceFromRoute(location.pathname), [location.pathname]);
  const workspaceTabs = currentWorkspace ? tabsOf(tabState, currentWorkspace) : NO_TABS;
  const activeTab = currentWorkspace ? activeTabIdOf(tabState, currentWorkspace) : null;
  const sortedTabs = useMemo(() => orderedTabs(workspaceTabs), [workspaceTabs]);
  const labelledTabs = useMemo(
    () => sortedTabs.map((tab) => ({ tab, label: resolveTitle(tab.route) || tab.title || getPageTitle(tab.route) })),
    [sortedTabs, resolveTitle]
  );

  // The page on screen has a tab and it is the active one. A layout effect, so a new tab shows in the
  // same frame as its page; a visit to a page that already is the active tab changes nothing.
  const requestedTitle = location.state?.tabTitle || null;
  useLayoutEffect(() => {
    currentLocationKey = location.key;
    if (location.key === syncedLocationKey) return undefined;
    const workspaceId = getWorkspaceFromRoute(location.pathname);
    if (!workspaceId) return undefined; // the module picker has no tabs
    // Recorded on the next frame, and only if we're still there: an address that only forwards
    // (e.g. /system-setup → /system-setup/overview) has moved on by then and never becomes a tab.
    const { key, pathname, search } = location;
    const id = requestAnimationFrame(() => {
      if (currentLocationKey !== key || syncedLocationKey === key) return;
      syncedLocationKey = key;
      const evicted = [];
      updateCompanyTabs(companyId, (state) => withRoute(state, workspaceId, {
        path: pathname,
        search: search || '',
        title: requestedTitle,
        newTitle: getPageTitle(pathname),
        evicted,
      }));
      evicted.forEach(clearTabCache);
    });
    return () => cancelAnimationFrame(id);
  }, [location.key]); // eslint-disable-line react-hooks/exhaustive-deps -- once per history entry

  // Warm the pages of this workspace's tabs in the background, so switching to one is instant.
  useEffect(() => {
    if (currentWorkspace) preloadRoutesWhenIdle(tabsOf(getCompanyTabs(companyId), currentWorkspace).map((t) => t.route));
  }, [companyId, currentWorkspace]);

  // the location a tab click started from: the bar shows until the next page commits (a new key)
  const [navigatingFrom, setNavigatingFrom] = useState(null);
  const isNavigating = navigatingFrom !== null && navigatingFrom === location.key;

  const go = useCallback((href) => {
    if (href === location.pathname + location.search) return;
    preloadRoute(href);
    setNavigatingFrom(location.key);
    navigate(href);
  }, [location.pathname, location.search, location.key, navigate]);

  // Unsaved work on any of these tabs is confirmed first; only then is there anything to wait for.
  const confirmClosing = useCallback(async (tabs) => {
    const paths = tabs.filter((t) => isDirty(t.route)).map((t) => t.route);
    return !paths.length || confirmLeave(paths);
  }, []);

  const switchTab = useCallback(async (tab) => {
    if (!currentWorkspace) return;
    const state = getCompanyTabs(companyId);
    const activeId = activeTabIdOf(state, currentWorkspace);
    if (tab.id === activeId && tabHref(tab, currentWorkspace) === location.pathname + location.search) return;
    if (tab.id !== activeId && isDirty(location.pathname) && !(await confirmLeave([location.pathname]))) return;
    updateCompanyTabs(companyId, (s) => withActiveTab(s, currentWorkspace, tab.id)); // highlight now
    go(tabHref(tab, currentWorkspace));
  }, [companyId, currentWorkspace, location.pathname, location.search, go]);

  // Applies a close ({ state, next }), dropping the cached page state of the tabs that went.
  const applyClose = useCallback((close) => {
    let before = NO_TABS;
    let after = NO_TABS;
    let next = null;
    updateCompanyTabs(companyId, (state) => {
      const result = close(state);
      before = tabsOf(state, currentWorkspace);
      after = tabsOf(result.state, currentWorkspace);
      next = result.next;
      return result.state;
    });
    before.forEach((t) => { if (t.route && !after.includes(t)) clearTabCache(t.route); });
    if (next) go(tabHref(next, currentWorkspace));
  }, [companyId, currentWorkspace, go]);

  const closeTab = useCallback(async (tabId) => {
    if (!currentWorkspace) return;
    const closing = tabsOf(getCompanyTabs(companyId), currentWorkspace).find((t) => t.id === tabId);
    if (!closing?.closable || closing.pinned) return;
    if (isDirty(closing.route) && !(await confirmLeave([closing.route]))) return;
    applyClose((state) => withoutTab(state, currentWorkspace, tabId));
  }, [companyId, currentWorkspace, applyClose]);

  const closeOthers = useCallback(async (tabId) => {
    if (!currentWorkspace) return;
    if (!(await confirmClosing(otherTabsOf(tabsOf(getCompanyTabs(companyId), currentWorkspace), tabId)))) return;
    applyClose((state) => withoutOtherTabs(state, currentWorkspace, tabId));
  }, [companyId, currentWorkspace, confirmClosing, applyClose]);

  const closeToRight = useCallback(async (tabId) => {
    if (!currentWorkspace) return;
    if (!(await confirmClosing(tabsRightOf(tabsOf(getCompanyTabs(companyId), currentWorkspace), tabId)))) return;
    applyClose((state) => withoutTabsToRight(state, currentWorkspace, tabId));
  }, [companyId, currentWorkspace, confirmClosing, applyClose]);

  const closeAllTabs = useCallback(async () => {
    if (!currentWorkspace) return;
    if (!(await confirmClosing(removableTabsOf(tabsOf(getCompanyTabs(companyId), currentWorkspace))))) return;
    applyClose((state) => {
      const next = withOnlyHomeTab(state, currentWorkspace);
      const activeId = activeTabIdOf(next, currentWorkspace);
      return { state: next, next: tabsOf(next, currentWorkspace).find((t) => t.id === activeId) || null };
    });
  }, [companyId, currentWorkspace, confirmClosing, applyClose]);

  const setPinned = useCallback((tabId, pinned) => {
    if (currentWorkspace) updateCompanyTabs(companyId, (state) => withPinned(state, currentWorkspace, tabId, pinned));
  }, [companyId, currentWorkspace]);

  // Alt shortcuts (Ctrl+Tab / Ctrl+W / Ctrl+T belong to the browser). On a Mac, Option+key types a
  // character, so they are left alone while typing there.
  useEffect(() => {
    if (!currentWorkspace) return undefined;
    const onKeyDown = (e) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.defaultPrevented || (IS_MAC && isEditable(e.target))) return;
      const state = getCompanyTabs(companyId);
      const tabs = orderedTabs(tabsOf(state, currentWorkspace));
      const activeId = activeTabIdOf(state, currentWorkspace);
      const i = tabs.findIndex((t) => t.id === activeId);
      let target;
      if (e.code === 'KeyW') {
        e.preventDefault();
        if (!e.repeat) (e.shiftKey ? closeOthers : closeTab)(activeId);
        return;
      }
      if (e.shiftKey) return;
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        target = tabs[(i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length];
      } else if (/^Digit[1-9]$/.test(e.code)) {
        const n = Number(e.code[5]);
        target = n === 9 ? tabs[tabs.length - 1] : tabs[n - 1];
      } else return;
      e.preventDefault(); // Alt+arrows would otherwise go back / forward in history
      if (target && target.id !== activeId) switchTab(target);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [companyId, currentWorkspace, switchTab, closeTab, closeOthers]);

  const scrollRef = useRef(null);
  const tabRefs = useRef({});
  const [scrollState, setScrollState] = useState({ left: false, right: false });

  const checkScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const left = el.scrollLeft > 1;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setScrollState((prev) => (prev.left === left && prev.right === right ? prev : { left, right }));
  }, []);

  useEffect(() => {
    window.addEventListener('resize', checkScroll);
    return () => window.removeEventListener('resize', checkScroll);
  }, [checkScroll]);

  const scrollTabs = useCallback((dir) => {
    scrollRef.current?.scrollBy({ left: dir === 'left' ? -160 : 160, behavior: 'smooth' });
  }, []);

  // Keep the active tab in view, then update the scroll arrows.
  useLayoutEffect(() => {
    const el = tabRefs.current[activeTab];
    const container = scrollRef.current;
    if (el && container) {
      const tabLeft = el.offsetLeft;
      const tabRight = tabLeft + el.offsetWidth;
      if (tabLeft < container.scrollLeft) container.scrollLeft = tabLeft - 8;
      else if (tabRight > container.scrollLeft + container.clientWidth) container.scrollLeft = tabRight - container.clientWidth + 8;
    }
    checkScroll();
  }, [activeTab, sortedTabs, checkScroll]);

  // Right-click menu; it belongs to the page it was opened on, so any navigation closes it.
  const [menu, setMenu] = useState(null);
  if (menu && menu.key !== location.key) setMenu(null);
  const openMenu = (e, tab) => {
    e.preventDefault();
    const fromKeyboard = e.type === 'keydown' || (!e.clientX && !e.clientY);
    const r = e.currentTarget.getBoundingClientRect();
    setMenu({ tabId: tab.id, key: location.key, x: fromKeyboard ? r.left : e.clientX, y: fromKeyboard ? r.bottom : e.clientY });
  };
  const closeMenu = useCallback(() => setMenu(null), []);
  const menuTab = menu ? sortedTabs.find((t) => t.id === menu.tabId) : null;

  const menuItems = () => {
    const tab = menuTab;
    const removable = tab.closable && !tab.pinned;
    const href = tabHref(tab, currentWorkspace);
    return [
      { label: 'Close', hint: tab.id === activeTab ? 'Alt+W' : null, disabled: !removable, onSelect: () => closeTab(tab.id) },
      { label: 'Close others', hint: tab.id === activeTab ? 'Alt+Shift+W' : null, disabled: !otherTabsOf(sortedTabs, tab.id).length, onSelect: () => closeOthers(tab.id) },
      { label: 'Close tabs to the right', disabled: !tabsRightOf(sortedTabs, tab.id).length, onSelect: () => closeToRight(tab.id) },
      'separator',
      { label: tab.pinned ? 'Unpin' : 'Pin', disabled: !tab.closable, onSelect: () => setPinned(tab.id, !tab.pinned) },
      'separator',
      {
        label: 'Copy link',
        onSelect: () => navigator.clipboard?.writeText(tabUrl(tab, currentWorkspace))
          .then(() => toast.success('Link copied'), () => toast.error('Could not copy the link')),
      },
      { label: 'Open in new window', onSelect: () => { preloadRoute(href); window.open(tabUrl(tab, currentWorkspace), '_blank', 'noopener'); } },
    ];
  };

  // Drag to reorder, within the pinned group or within the rest.
  const dragRef = useRef(null);
  const [dragId, setDragId] = useState(null);
  const [drop, setDrop] = useState(null);
  const endDrag = () => { dragRef.current = null; setDragId(null); setDrop(null); };
  const onDragOver = (e, tab) => {
    const dragged = dragRef.current;
    if (!dragged || Boolean(dragged.pinned) !== Boolean(tab.pinned)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const r = e.currentTarget.getBoundingClientRect();
    const side = e.clientX < r.left + r.width / 2 ? 'before' : 'after';
    setDrop((d) => (d?.id === tab.id && d.side === side ? d : { id: tab.id, side }));
  };
  const onDrop = (e, tab) => {
    e.preventDefault();
    const dragged = dragRef.current;
    if (dragged && drop?.id === tab.id) {
      const from = sortedTabs.findIndex((t) => t.id === dragged.id);
      const at = sortedTabs.findIndex((t) => t.id === tab.id) + (drop.side === 'after' ? 1 : 0);
      updateCompanyTabs(companyId, (state) => withMovedTab(state, currentWorkspace, dragged.id, at > from ? at - 1 : at));
    }
    endDrag();
  };

  const currentTabTitle = useMemo(() => {
    const resolved = resolveTitle(location.pathname);
    if (resolved) return resolved;
    const direct = workspaceTabs.find((t) => t.route === location.pathname);
    if (direct?.title) return direct.title;
    return getPageTitle(location.pathname);
  }, [location.pathname, workspaceTabs, resolveTitle]);

  useEffect(() => {
    const title = currentTabTitle || 'Milik';
    document.title = currentCompanyName ? `${title} | ${currentCompanyName} | Milik` : `${title} | Milik`;
  }, [currentCompanyName, currentTabTitle]);

  const scrollBtnCls = darkMode
    ? 'flex-shrink-0 px-2 py-2 text-gray-400 hover:text-white hover:bg-gray-700 transition-colors duration-150'
    : 'flex-shrink-0 px-2 py-2 text-gray-300 hover:text-white hover:bg-[#2a5a47] transition-colors duration-150';
  const closeOverflowTab = useCallback((tab) => closeTab(tab.id), [closeTab]);

  return (
    <div
      className={`relative flex items-center border-b overflow-hidden ${
        darkMode ? 'bg-gray-800 border-gray-700' : 'bg-[#0B3B2E] border-[#0B3B2E]'
      }`}
    >
      {scrollState.left && (
        <button onClick={() => scrollTabs('left')} className={scrollBtnCls} title="Scroll left">
          <FaChevronLeft className="h-3 w-3" />
        </button>
      )}

      <div
        ref={scrollRef}
        onScroll={checkScroll}
        className="flex-1 overflow-x-auto"
        style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
      >
        <div role="tablist" className="flex min-h-[26px] items-center px-1.5 py-0.5 gap-0.5 min-w-max">
          {labelledTabs.map(({ tab, label }, index) => {
            const isActive = activeTab === tab.id;
            const dirty = dirtyPaths.has(tab.route);
            const shortcut = index < 8 ? `Alt+${index + 1}` : index === sortedTabs.length - 1 ? 'Alt+9' : '';
            return (
              <div
                key={tab.id}
                ref={(el) => { if (el) tabRefs.current[tab.id] = el; else delete tabRefs.current[tab.id]; }}
                onClick={() => switchTab(tab)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); switchTab(tab); }
                  else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) { e.currentTarget.focus(); openMenu(e, tab); }
                  else if (e.key === 'Delete' && tab.closable && !tab.pinned) { e.preventDefault(); closeTab(tab.id); }
                }}
                onContextMenu={(e) => openMenu(e, tab)}
                onMouseEnter={() => { if (!isActive && tab.route) preloadRoute(tab.route); }}
                onAuxClick={(e) => { if (e.button === 1) { e.preventDefault(); closeTab(tab.id); } }}
                draggable
                onDragStart={(e) => {
                  dragRef.current = tab;
                  setDragId(tab.id);
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('text/uri-list', tabUrl(tab, currentWorkspace));
                  e.dataTransfer.setData('text/plain', tabUrl(tab, currentWorkspace));
                }}
                onDragOver={(e) => onDragOver(e, tab)}
                onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setDrop((d) => (d?.id === tab.id ? null : d)); }}
                onDrop={(e) => onDrop(e, tab)}
                onDragEnd={endDrag}
                tabIndex={0}
                role="tab"
                aria-selected={isActive}
                title={`${label}${dirty ? ' (unsaved changes)' : ''}${shortcut ? ` · ${shortcut}` : ''}`}
                className={`relative flex items-center px-2 py-0.5 cursor-pointer transition-colors duration-150 border-t border-l border-r select-none outline-none focus-visible:ring-1 focus-visible:ring-white/50 ${
                  dragId === tab.id ? 'opacity-50 ' : ''
                }${
                  isActive
                    ? darkMode
                      ? 'bg-gray-900 text-white border-gray-600 font-semibold'
                      : 'bg-[#E85C0D] text-white border-[#c94d09] font-semibold'
                    : darkMode
                      ? 'bg-gray-700 text-gray-300 border-gray-700 font-normal hover:bg-gray-600 hover:text-white'
                      : 'bg-[#2a5a47] text-gray-200 border-[#2a5a47] font-normal hover:bg-[#337a57] hover:text-white'
                }`}
              >
                {drop?.id === tab.id && (
                  <span className={`absolute -top-px -bottom-px w-0.5 bg-white pointer-events-none ${drop.side === 'before' ? '-left-[2px]' : '-right-[2px]'}`} />
                )}
                {tab.route === '/dashboard' && (
                  <FaHome className="mr-1 h-3 w-3 flex-shrink-0" />
                )}
                <span className="text-[11px] uppercase truncate max-w-[130px]">{label}</span>
                {dirty && <span className="ml-1 text-[10px] leading-none" aria-label="Unsaved changes">•</span>}
                {tab.pinned ? (
                  <FaThumbtack className="ml-1 h-2 w-2 flex-shrink-0 opacity-80" aria-label="Pinned" />
                ) : tab.closable && sortedTabs.length > 1 && (
                  <button
                    onClick={(e) => { e.stopPropagation(); closeTab(tab.id); }}
                    onMouseEnter={() => {
                      if (!isActive) return;
                      const dest = tabAfterClosing(sortedTabs, tab);
                      if (dest?.route) preloadRoute(dest.route);
                    }}
                    className={`ml-1 p-0.5 flex-shrink-0 transition-colors duration-150 ${
                      isActive
                        ? 'text-white hover:bg-red-600'
                        : 'text-gray-300 hover:bg-red-500 hover:text-white'
                    }`}
                    title="Close tab"
                    type="button"
                    tabIndex={-1}
                  >
                    <FaTimes className="h-2 w-2" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {scrollState.right && (
        <button onClick={() => scrollTabs('right')} className={scrollBtnCls} title="Scroll right">
          <FaChevronRight className="h-3 w-3" />
        </button>
      )}

      {sortedTabs.length > 0 && (
        <TabOverflowMenu
          tabs={labelledTabs}
          activeId={activeTab}
          dirtyPaths={dirtyPaths}
          onSelect={switchTab}
          onCloseTab={closeOverflowTab}
          buttonCls={scrollBtnCls}
          darkMode={darkMode}
        />
      )}

      {sortedTabs.length > 1 && (
        <button
          onClick={closeAllTabs}
          className={`${scrollBtnCls} hover:!bg-red-600 hover:!text-white`}
          title="Close all tabs (pinned tabs stay)"
          type="button"
        >
          <FaWindowClose className="h-3.5 w-3.5" />
        </button>
      )}

      {menuTab && (
        <TabContextMenu x={menu.x} y={menu.y} items={menuItems()} onClose={closeMenu} darkMode={darkMode} />
      )}

      {isNavigating && (
        <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-orange-400 pointer-events-none" />
      )}
    </div>
  );
};

export default TabManager;
