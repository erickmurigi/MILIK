import React, { useCallback, useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useSelector } from 'react-redux';
import { FaHome, FaTimes, FaCog, FaBuilding, FaCar, FaHandshake, FaUsers, FaBook, FaBoxes, FaSms, FaFileContract, FaBalanceScale } from 'react-icons/fa';
import { selectCurrentCompany, selectCurrentUser } from '../../redux/selectors';
import { WORKSPACE_IDS, getWorkspaceFromRoute } from '../../utils/workspaceRoutes';
import { clearTabCacheWhere } from '../../hooks/useTabState';
import {
  getCompanyModules, isWorkspaceAllowed, lastRouteInWorkspace, subscribeTabs, touchCompany, updateCompanyModules,
} from '../../utils/workspaceTabsStore';
import { preloadRoute, preloadRoutesWhenIdle } from '../../utils/routePreloader';
import { confirmLeave, dirtyPaths } from '../../utils/unsavedChanges';
import { pathHasDraft } from '../../utils/draftStore';
import { openableRoute } from '../../utils/moduleLanding';
import { WORKSPACE_MODULE_KEY } from '../../utils/workspaceTabsStore';
import { useTerm } from '../../hooks/useTerm';

const MODULES = {
  [WORKSPACE_IDS.PROPERTY]: {
    id: WORKSPACE_IDS.PROPERTY,
    title: 'Property Management',
    route: '/dashboard',
    icon: <FaHome className="w-4 h-4" />,
    closable: true,
  },
  [WORKSPACE_IDS.ACCOUNTS]: {
    id: WORKSPACE_IDS.ACCOUNTS,
    title: 'Accounting',
    route: '/accounts/dashboard',
    icon: <FaBook className="w-4 h-4" />,
    closable: true,
  },
  [WORKSPACE_IDS.PROPERTY_SALE]: {
    id: WORKSPACE_IDS.PROPERTY_SALE,
    title: 'Property Sales',
    route: '/sale/dashboard',
    icon: <FaHandshake className="w-4 h-4" />,
    closable: true,
  },
  [WORKSPACE_IDS.INVENTORY]: {
    id: WORKSPACE_IDS.INVENTORY,
    title: 'Inventory',
    route: '/inventory/dashboard',
    icon: <FaBoxes className="w-4 h-4" />,
    closable: true,
  },
  [WORKSPACE_IDS.CARWASH]: {
    id: WORKSPACE_IDS.CARWASH,
    title: 'Car Wash',
    route: '/carwash/dashboard',
    icon: <FaCar className="w-4 h-4" />,
    closable: true,
  },
  [WORKSPACE_IDS.HUMAN_RESOURCE]: {
    id: WORKSPACE_IDS.HUMAN_RESOURCE,
    title: 'Human Resource',
    route: '/hr/dashboard',
    icon: <FaUsers className="w-4 h-4" />,
    closable: true,
  },
  [WORKSPACE_IDS.SYSTEM_ADMIN]: {
    id: WORKSPACE_IDS.SYSTEM_ADMIN,
    title: 'System Admin',
    route: '/system-setup/overview',
    icon: <FaCog className="w-4 h-4" />,
    closable: true,
  },
  [WORKSPACE_IDS.COMPANY_SETUP]: {
    id: WORKSPACE_IDS.COMPANY_SETUP,
    title: 'Company Setup',
    route: '/company-setup',
    icon: <FaBuilding className="w-4 h-4" />,
    closable: true,
  },
  [WORKSPACE_IDS.COMMUNICATIONS]: {
    id: WORKSPACE_IDS.COMMUNICATIONS,
    title: 'Communications',
    route: '/communications/sms',
    icon: <FaSms className="w-4 h-4" />,
    closable: true,
  },
  [WORKSPACE_IDS.CLIENTS]: {
    id: WORKSPACE_IDS.CLIENTS,
    title: 'Contract Management',
    route: '/clients/dashboard',
    icon: <FaFileContract className="w-4 h-4" />,
    closable: true,
  },
  [WORKSPACE_IDS.LEGAL]: {
    id: WORKSPACE_IDS.LEGAL,
    title: 'Legal',
    route: '/legal/dashboard',
    icon: <FaBalanceScale className="w-4 h-4" />,
    closable: true,
  },
};

// Every workspace in WORKSPACE_IDS (except NEUTRAL, which is cross-module and never gets
// its own tab) must have an entry above, or that workspace can never appear in this bar —
// visibleIds silently drops anything MODULES doesn't know about. This caught the
// Clients workspace being missing once already; keep it so the next new workspace doesn't
// repeat it silently.
if (import.meta.env.DEV) {
  const missingFromModules = Object.values(WORKSPACE_IDS).filter(
    (id) => id !== WORKSPACE_IDS.NEUTRAL && !MODULES[id]
  );
  if (missingFromModules.length) {
    console.warn(
      `ModuleTabManager: MODULES is missing workspace id(s): ${missingFromModules.join(', ')}. ` +
      'Add an entry for each in MODULES or its module tab will never show.'
    );
  }
}

// Gates both the company's subscription to this workspace's module AND the current user's own
// moduleAccess level for it (utils/moduleVisibility.js) — a user with "Not allowed" set must not be
// able to restore, open or switch into a tab for it, same as the route itself would block them.
const visibleIds = (modules, user, company) =>
  modules.filter((id, index) => MODULES[id] && modules.indexOf(id) === index && isWorkspaceAllowed(user, company, id));

// Same as TabManager's: each history entry is recorded once, under the company that navigated to it.
let syncedLocationKey = null;

const ModuleTabManager = ({ darkMode }) => {
  const saleModuleName = useTerm('saleModule');
  const location = useLocation();
  const navigate = useNavigate();
  const currentCompany = useSelector(selectCurrentCompany);
  const currentUser = useSelector(selectCurrentUser);
  const companyId = currentCompany?._id;

  // The company's module tabs as saved (workspaceTabsStore); access is checked when shown.
  const { openModules, activeModule } = useSyncExternalStore(subscribeTabs, () => getCompanyModules(companyId));
  useEffect(() => { touchCompany(companyId); }, [companyId]);
  const visible = useMemo(
    () => visibleIds(openModules, currentUser, currentCompany),
    [openModules, currentUser, currentCompany]
  );

  // The module of the page on screen is open and active.
  useLayoutEffect(() => {
    if (location.key === syncedLocationKey) return;
    syncedLocationKey = location.key;
    const moduleId = getWorkspaceFromRoute(location.pathname);
    if (!MODULES[moduleId] || !isWorkspaceAllowed(currentUser, currentCompany, moduleId)) return;
    updateCompanyModules(companyId, (prev) => {
      const open = prev.openModules.includes(moduleId);
      if (open && prev.activeModule === moduleId) return prev;
      return { openModules: open ? prev.openModules : [...prev.openModules, moduleId], activeModule: moduleId };
    });
  }, [location.key]); // eslint-disable-line react-hooks/exhaustive-deps -- once per history entry

  // Each open module's last page, warmed in the background.
  useEffect(() => {
    preloadRoutesWhenIdle(visible.map((id) => lastRouteInWorkspace(companyId, id)));
  }, [companyId, visible]);

  // the location a tab click started from: the bar shows until the next page commits (a new key)
  const [navigatingFrom, setNavigatingFrom] = useState(null);
  const isNavigating = navigatingFrom !== null && navigatingFrom === location.key;

  // Back to the tab that was active in that module (with its query string), not its dashboard.
  const switchModule = useCallback(async (moduleId) => {
    if (!MODULES[moduleId] || !isWorkspaceAllowed(currentUser, currentCompany, moduleId)) return;
    const route = openableRoute(currentUser, currentCompany, lastRouteInWorkspace(companyId, moduleId), WORKSPACE_MODULE_KEY[moduleId]);
    // switching module keeps a page's draft, so only pages without one ask
    if (route.split('?')[0] !== location.pathname && !pathHasDraft(location.pathname) && !(await confirmLeave())) return;
    updateCompanyModules(companyId, (prev) => (prev.activeModule === moduleId ? prev : { ...prev, activeModule: moduleId }));
    if (route === location.pathname + location.search) return;
    preloadRoute(route);
    setNavigatingFrom(location.key);
    navigate(route);
  }, [companyId, currentUser, currentCompany, location.pathname, location.search, location.key, navigate]);

  const closeModule = async (moduleId) => {
    if (!MODULES[moduleId]?.closable) return;
    // its pages' remembered state goes with it, unsaved edits included
    if (!(await confirmLeave(dirtyPaths().filter((path) => getWorkspaceFromRoute(path) === moduleId)))) return;
    // forget only this module's remembered pages — the other open modules keep theirs
    clearTabCacheWhere((route) => getWorkspaceFromRoute(route) === moduleId);
    const wasActive = activeModule === moduleId || getWorkspaceFromRoute(location.pathname) === moduleId;
    updateCompanyModules(companyId, (prev) => ({
      openModules: prev.openModules.filter((id) => id !== moduleId),
      activeModule: prev.activeModule === moduleId ? null : prev.activeModule,
    }));
    if (!wasActive) return;
    const next = visible.find((id) => id !== moduleId);
    if (next) switchModule(next);
    else {
      setNavigatingFrom(location.key);
      navigate('/moduleDashboard');
    }
  };

  const visibleModules = useMemo(() => visible.map((id) => MODULES[id]), [visible]);

  if (visibleModules.length === 0) return null;

  return (
    <div
      className={`fixed bottom-0 left-0 right-0 z-50 border-t shadow-lg ${
        darkMode ? 'bg-gray-800 border-gray-700' : 'bg-[#0B3B2E] border-[#0A3127]'
      }`}
    >
      <div
        className="relative flex items-center px-3 py-1 gap-1.5 overflow-x-auto"
        style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
      >
      {isNavigating && (
        <div className="absolute top-0 left-0 right-0 h-0.5 bg-orange-400 animate-pulse pointer-events-none" />
      )}
      {visibleModules.map((module) => {
        const isActive = activeModule === module.id;
        // The Sales module carries the company's own name for it (Company Settings -> Terminology)
        const moduleTitle = module.id === WORKSPACE_IDS.PROPERTY_SALE ? saleModuleName : module.title;
        return (
          <div
            key={module.id}
            onClick={() => switchModule(module.id)}
            onMouseEnter={() => { if (!isActive) preloadRoute(lastRouteInWorkspace(companyId, module.id)); }}
            title={moduleTitle}
            className={`flex items-center gap-2 px-3 py-1.5 rounded cursor-pointer whitespace-nowrap transition-all duration-150 text-sm font-medium border-t-2 ${
              isActive
                ? darkMode
                  ? 'bg-gray-700 text-white border-orange-400 shadow-md'
                  : 'bg-[#0B3B2E] text-white border-[#E85C0D] shadow-md'
                : darkMode
                  ? 'bg-gray-900 text-gray-400 border-transparent hover:bg-gray-800 hover:text-gray-200'
                  : 'bg-[#0A3127] text-gray-400 border-transparent hover:bg-[#0B3B2E] hover:text-gray-200'
            }`}
          >
            <span className={`flex-shrink-0 ${isActive ? 'text-current' : 'opacity-60'}`}>
              {module.icon}
            </span>
            <span className="text-xs uppercase truncate max-w-[130px]">{moduleTitle}</span>
            {module.closable && (
              <button
                onClick={(e) => { e.stopPropagation(); closeModule(module.id); }}
                className="ml-0.5 p-0.5 rounded-full flex-shrink-0 text-gray-500 hover:bg-red-600 hover:text-white transition-colors duration-150"
                title="Close module"
              >
                <FaTimes className="w-2.5 h-2.5" />
              </button>
            )}
          </div>
        );
      })}
      </div>
    </div>
  );
};

export default ModuleTabManager;
