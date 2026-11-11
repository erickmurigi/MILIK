import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useSelector } from 'react-redux';
import { FaHome, FaTimes, FaCog, FaBuilding, FaCar, FaHandshake, FaUsers, FaBook, FaBoxes, FaSms, FaFileContract } from 'react-icons/fa';
import { selectCurrentCompany, selectCurrentUser } from '../../redux/selectors';
import {
  WORKSPACE_IDS,
  getWorkspaceDefaultRoute,
  getWorkspaceFromRoute,
} from '../../utils/workspaceRoutes';
import { isModuleVisibleToUser } from '../../utils/moduleVisibility';
import { clearAllTabCache, clearTabCacheWhere } from '../../hooks/useTabState';
import { useTerm } from '../../hooks/useTerm';

const MODULES = {
  [WORKSPACE_IDS.PROPERTY]: {
    id: WORKSPACE_IDS.PROPERTY,
    moduleKey: 'propertyManagement',
    title: 'Property Management',
    route: '/dashboard',
    icon: <FaHome className="w-4 h-4" />,
    closable: true,
  },
  [WORKSPACE_IDS.ACCOUNTS]: {
    id: WORKSPACE_IDS.ACCOUNTS,
    moduleKey: 'accounts',
    title: 'Financial Accounts',
    route: '/accounts/dashboard',
    icon: <FaBook className="w-4 h-4" />,
    closable: true,
  },
  [WORKSPACE_IDS.PROPERTY_SALE]: {
    id: WORKSPACE_IDS.PROPERTY_SALE,
    moduleKey: 'propertySale',
    title: 'Property Sales',
    route: '/sale/dashboard',
    icon: <FaHandshake className="w-4 h-4" />,
    closable: true,
  },
  [WORKSPACE_IDS.INVENTORY]: {
    id: WORKSPACE_IDS.INVENTORY,
    moduleKey: 'inventory',
    title: 'Inventory & POS',
    route: '/inventory/dashboard',
    icon: <FaBoxes className="w-4 h-4" />,
    closable: true,
  },
  [WORKSPACE_IDS.CARWASH]: {
    id: WORKSPACE_IDS.CARWASH,
    moduleKey: 'carwash',
    title: 'MILIK Car Wash',
    route: '/carwash/dashboard',
    icon: <FaCar className="w-4 h-4" />,
    closable: true,
  },
  [WORKSPACE_IDS.HUMAN_RESOURCE]: {
    id: WORKSPACE_IDS.HUMAN_RESOURCE,
    moduleKey: 'hr',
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
    moduleKey: 'clients',
    title: 'Contract Management',
    route: '/clients/dashboard',
    icon: <FaFileContract className="w-4 h-4" />,
    closable: true,
  },
};

// Every workspace in WORKSPACE_IDS (except NEUTRAL, which is cross-module and never gets
// its own tab) must have an entry above, or that workspace can never appear in this bar —
// sanitizeOpenModules silently drops anything MODULES doesn't know about. This caught the
// Clients workspace being missing once already; keep it so the next new workspace doesn't
// repeat it silently.
if (import.meta.env.DEV) {
  const missingFromModules = Object.values(WORKSPACE_IDS).filter(
    (id) => id !== WORKSPACE_IDS.NEUTRAL && !MODULES[id]
  );
  if (missingFromModules.length) {
    // eslint-disable-next-line no-console
    console.warn(
      `ModuleTabManager: MODULES is missing workspace id(s): ${missingFromModules.join(', ')}. ` +
      'Add an entry for each in MODULES or its module tab will never show.'
    );
  }
}

const MODULES_STORAGE_KEY_PREFIX = 'milik-open-modules';
const ACTIVE_MODULE_STORAGE_KEY_PREFIX = 'milik-active-module';

const getModulesStorageKey = (companyKey) => `${MODULES_STORAGE_KEY_PREFIX}-${companyKey}`;
const getActiveModuleStorageKey = (companyKey) =>
  `${ACTIVE_MODULE_STORAGE_KEY_PREFIX}-${companyKey}`;

// Gates both the company's subscription to this workspace's module AND the current user's
// own moduleAccess level for it (see utils/moduleVisibility.js) — a user with "Not allowed"
// set must not be able to restore, open or switch into a tab for it, same as the route
// itself would block them.
const isCompanyWorkspaceAllowed = (user, company, workspaceId) => {
  const moduleKey = MODULES[workspaceId]?.moduleKey;
  if (!moduleKey) return true;
  if (!company?._id) return workspaceId === WORKSPACE_IDS.PROPERTY;
  return isModuleVisibleToUser(user, company, moduleKey);
};

const sanitizeOpenModules = (modules = [], user, company) =>
  (Array.isArray(modules) ? modules : []).filter(
    (workspaceId, index, list) =>
      MODULES[workspaceId] &&
      list.indexOf(workspaceId) === index &&
      isCompanyWorkspaceAllowed(user, company, workspaceId)
  );

const readOpenModules = (companyKey, user, company) => {
  const saved = localStorage.getItem(getModulesStorageKey(companyKey));
  if (!saved) return [];

  try {
    return sanitizeOpenModules(JSON.parse(saved), user, company);
  } catch {
    return [];
  }
};

const readActiveModule = (companyKey, user, company, openModules = []) => {
  const saved = localStorage.getItem(getActiveModuleStorageKey(companyKey));
  if (saved && openModules.includes(saved) && isCompanyWorkspaceAllowed(user, company, saved)) return saved;
  return openModules[0] || null;
};

const ModuleTabManager = ({ darkMode }) => {
  const saleModuleName = useTerm('saleModule');
  const location = useLocation();
  const navigate = useNavigate();
  const currentCompany = useSelector(selectCurrentCompany);
  const currentUser = useSelector(selectCurrentUser);
  const currentCompanyKey = String(currentCompany?._id || 'default-company');
  const previousCompanyKeyRef = useRef(currentCompanyKey);

  const currentModule = useMemo(() => getWorkspaceFromRoute(location.pathname), [location.pathname]);

  const pendingRouteRef = useRef(null);
  const [isNavigating, setIsNavigating] = useState(false);

  // Where the user last was inside each module, so switching back lands on that page (with its
  // query string) instead of the module's dashboard.
  const lastLocationRef = useRef({});
  useEffect(() => {
    if (currentModule) lastLocationRef.current[currentModule] = location.pathname + location.search;
  }, [currentModule, location.pathname, location.search]);

  const [openModules, setOpenModules] = useState(() => readOpenModules(currentCompanyKey, currentUser, currentCompany));
  const [activeModule, setActiveModule] = useState(() =>
    readActiveModule(currentCompanyKey, currentUser, currentCompany, readOpenModules(currentCompanyKey, currentUser, currentCompany))
  );

  useEffect(() => {
    localStorage.setItem(getModulesStorageKey(currentCompanyKey), JSON.stringify(openModules));
    localStorage.setItem(getActiveModuleStorageKey(currentCompanyKey), activeModule);
  }, [currentCompanyKey, openModules, activeModule]);

  useEffect(() => {
    if (previousCompanyKeyRef.current === currentCompanyKey) return;

    clearAllTabCache();
    lastLocationRef.current = {};
    setOpenModules([]);
    setActiveModule(null);

    localStorage.setItem(getModulesStorageKey(currentCompanyKey), JSON.stringify([]));
    localStorage.removeItem(getActiveModuleStorageKey(currentCompanyKey));

    previousCompanyKeyRef.current = currentCompanyKey;
  }, [currentCompanyKey]);

  useEffect(() => {
    if (!pendingRouteRef.current) return;
    pendingRouteRef.current = null;
    setIsNavigating(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!currentModule) return;
    if (!isCompanyWorkspaceAllowed(currentUser, currentCompany, currentModule)) return;

    setOpenModules((prev) => {
      const clean = sanitizeOpenModules(prev, currentUser, currentCompany);
      return clean.includes(currentModule) ? clean : [...clean, currentModule];
    });
    setActiveModule(currentModule);
  }, [currentUser, currentCompany, currentModule, location.pathname, navigate]);

  const switchModule = (moduleId) => {
    const config = MODULES[moduleId];
    if (!config) return;
    if (!isCompanyWorkspaceAllowed(currentUser, currentCompany, moduleId)) return;

    const route = lastLocationRef.current[moduleId] || config.route || getWorkspaceDefaultRoute(moduleId);
    if (route !== location.pathname + location.search) {
      pendingRouteRef.current = route;
      setIsNavigating(true);
    }
    setActiveModule(moduleId);
    navigate(route);
  };

  const closeModule = (moduleId) => {
    if (!MODULES[moduleId]?.closable) return;
    // forget only this module's remembered pages — the other open modules keep theirs
    clearTabCacheWhere((route) => getWorkspaceFromRoute(route) === moduleId);
    delete lastLocationRef.current[moduleId];

    const nextModules = openModules.filter((id) => id !== moduleId);
    setOpenModules(nextModules);

    if (moduleId === activeModule) {
      if (nextModules.length > 0) {
        switchModule(nextModules[0]);
      } else {
        setActiveModule(null);
        navigate('/moduleDashboard');
      }
    }
  };

  const visibleModules = useMemo(
    () => sanitizeOpenModules(openModules, currentUser, currentCompany).map((id) => MODULES[id]).filter(Boolean),
    [currentUser, currentCompany, openModules]
  );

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
        const moduleTitle = module.moduleKey === 'propertySale' ? saleModuleName : module.title;
        return (
          <div
            key={module.id}
            onClick={() => switchModule(module.id)}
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
