import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  FaBan,
  FaBuilding,
  FaChevronDown,
  FaChevronUp,
  FaEye,
  FaEyeSlash,
  FaExclamationTriangle,
  FaFilter,
  FaKey,
  FaSave,
  FaShieldAlt,
  FaSearch,
  FaStar,
  FaRegStar,
  FaTimes,
  FaUnlockAlt,
} from 'react-icons/fa';
import DashboardLayout from '../../components/Layout/DashboardLayout';
import AppSelect from '../../components/common/AppSelect';
import PropertyAccessPicker from '../../components/Properties/PropertyAccessPicker';
import { useDispatch, useSelector } from 'react-redux';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { selectCurrentUser, selectCurrentCompany } from '../../redux/selectors';
import { toast } from "react-toastify";
import { adminRequests } from '../../utils/requestMethods';
import { createUser, updateUser } from '../../redux/apiCalls';
import { getEnabledCompanyModuleKeys, MODULE_LABELS } from '../../utils/companyModules';
import {
  ACCESS_SECTIONS,
  isPermissionKeyPresent,
  normalizePermissionMap,
  setPermissionGroupValue,
  getEffectivePermissionValue,
} from '../../utils/accessMatrix';
import { MODULE_ROLE_PRESETS, applyModuleRole, detectModuleRole } from '../../utils/moduleRolePresets';
import {
  PROFILE_MODULE_ROLES,
  MODULE_KEY_MAP,
  makeDefaultAssignment,
  applyProfileToAssignment,
  applyRoleToAssignment,
  assignmentIsCustom,
} from '../../utils/userProfileAssignment';
import { useConfirmOrNative } from '../../context/ConfirmContext';

const PROFILE_OPTIONS = [
  { value: 'Administrator',  label: 'Administrator',  description: 'Full access across all modules — can manage users, settings & all operations' },
  { value: 'Manager',        label: 'Manager',        description: 'Manage properties, collections, approvals & reports across all enabled modules' },
  { value: 'Accountant',     label: 'Accountant',     description: 'Accounts: journals, vouchers, reconciliation & financial reports' },
  { value: 'Property Agent', label: 'Property Agent', description: 'View & manage tenants, leases, receipts & maintenance requests' },
  { value: 'Field Officer',  label: 'Field Officer',  description: 'On-site: log inspections, close maintenance jobs, submit meter readings & view tenant balances' },
  { value: 'Sales Agent',    label: 'Sales Agent',    description: 'Property sales: listings, buyers, offers, deals & commissions' },
  { value: 'Advocate',       label: 'Advocate',       description: 'External conveyancing advocate — view-only access to their own assigned property sale deals and payments' },
  { value: 'HR Officer',     label: 'HR Officer',     description: 'Employee management, leave applications & payroll viewing' },
  { value: 'Viewer',         label: 'Viewer',         description: 'Read-only access across all assigned modules — no create or edit actions' },
];

const SECTION_META = {
  workspace:      { bar: 'bg-indigo-500'  },
  users:          { bar: 'bg-purple-500'  },
  property:       { bar: 'bg-emerald-600' },
  leases:         { bar: 'bg-green-500'   },
  collections:    { bar: 'bg-orange-500'  },
  accounts:       { bar: 'bg-teal-600'    },
  pmReports:      { bar: 'bg-cyan-600'    },
  operations:     { bar: 'bg-amber-500'   },
  propertySale:   { bar: 'bg-blue-600'    },
  humanResource:  { bar: 'bg-rose-500'    },
  carwash:        { bar: 'bg-sky-500'     },
  inventory:      { bar: 'bg-lime-600'    },
  pos:            { bar: 'bg-yellow-500'  },
  communications: { bar: 'bg-violet-500'  },
};

const DANGER_ACTIONS = new Set(['delete', 'reverse', 'lock', 'approve', 'pay', 'process', 'repair', 'close', 'dispose']);

const PROFILE_SELECT_OPTIONS = PROFILE_OPTIONS.map(({ value, label }) => ({ value, label }));

// ─── House form standard (see reference_milik_ui_standard.md) — local copy, same as AddLandlord.jsx ───
const inputClass = (hasError = false) =>
  `h-7 w-full border bg-white px-2.5 text-sm text-slate-900 placeholder:text-slate-500 outline-none transition focus:ring-1 ${
    hasError
      ? "border-red-500 focus:border-red-500 focus:ring-red-500/20"
      : "border-slate-300 focus:border-[#0B3B2E] focus:ring-[#0B3B2E]/20"
  }`;
const labelClass = "mb-1 block text-xs font-bold text-slate-900";
const Required = () => <span className="ml-0.5 font-black text-red-600">*</span>;
const FieldError = ({ error }) => (error ? <p className="mt-0.5 text-[11px] font-semibold text-red-600">{error}</p> : null);
const Section = ({ title, right, children, className = "" }) => (
  <div className={`border border-slate-200 bg-white ${className}`}>
    <div className="flex items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3 py-1.5">
      <h3 className="text-[11px] font-black uppercase tracking-wide text-slate-800">{title}</h3>
      {right}
    </div>
    <div className="p-2.5">{children}</div>
  </div>
);
// One consistent pill-style toggle for every checkbox in Account Status & Access — never colored
// just for being sensitive (per house standard: color is for genuine blocking warnings only).
const ToggleField = ({ checked, onChange, label, hint, disabled = false }) => (
  <label className={`flex items-center gap-1.5 border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 ${disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer hover:bg-slate-50"}`}>
    <input type="checkbox" checked={checked} onChange={onChange} disabled={disabled} className="accent-[#0B3B2E]" />
    {label}
    {hint && <span className="font-normal text-slate-400">— {hint}</span>}
  </label>
);

const normalizeUserToForm = (user, companies) => {
  const selectedCompanies = Array.isArray(user?.accessibleCompanies) && user.accessibleCompanies.length > 0
    ? user.accessibleCompanies.map((item) => item?._id || item)
    : [user?.primaryCompany?._id || user?.company?._id || user?.company].filter(Boolean);

  const assignments = (Array.isArray(user?.companyAssignments) && user.companyAssignments.length > 0
    ? user.companyAssignments
    : selectedCompanies.map((companyId) => ({ company: companyId })))
    .map((assignment) => {
      const companyId = assignment?.company?._id || assignment?.company;
      const company = companies.find((item) => item._id === companyId);
      const defaults = makeDefaultAssignment(company);
      return {
        ...defaults,
        ...assignment,
        company: companyId,
        moduleAccess: { ...defaults.moduleAccess, ...(assignment?.moduleAccess || {}) },
        permissions: normalizePermissionMap(assignment?.permissions || {}),
        rights: Array.isArray(assignment?.rights) ? assignment.rights : [],
        carwashBranch: assignment?.carwashBranch || null,
        properties: (Array.isArray(assignment?.properties) ? assignment.properties : []).map((p) => String(p?._id || p)),
        propertyMode: Array.isArray(assignment?.properties) && assignment.properties.length ? 'selected' : 'all',
      };
    });

  return {
    surname: user?.surname || '',
    otherNames: user?.otherNames || '',
    idNumber: user?.idNumber || '',
    gender: user?.gender || '',
    postalAddress: user?.postalAddress || '',
    phoneNumber: user?.phoneNumber || '',
    email: user?.email || '',
    profile: user?.profile === 'Agent' ? 'Property Agent' : (user?.profile || 'Property Agent'),
    userControl: user?.userControl ?? true,
    superAdminAccess: user?.superAdminAccess ?? false,
    adminAccess: user?.adminAccess ?? false,
    setupAccess: user?.setupAccess ?? false,
    companySetupAccess: user?.companySetupAccess ?? false,
    password: '',
    confirmPassword: '',
    autoGeneratePassword: false,
    sendOnboardingEmail: false,
    primaryCompany: user?.primaryCompany?._id || user?.company?._id || user?.company || selectedCompanies[0] || '',
    accessibleCompanies: selectedCompanies,
    companyAssignments: assignments,
  };
};

const sectionPermissionCount = (permissions = {}, items = []) =>
  items.reduce((count, item) => count + (permissions?.[item.resource]?.[item.action] ? 1 : 0), 0);

// For an existing user, find every catalogue permission their saved record never
// actually set (in any key format) — these are either brand-new catalogue
// additions or ones added after this user was last saved. Keyed by companyId so
// the UI can badge them as "new" instead of silently reading as "denied".
const computeUnreviewedByCompany = (rawUser, companyList) => {
  const map = {};
  const rawAssignments = Array.isArray(rawUser?.companyAssignments) ? rawUser.companyAssignments : [];
  rawAssignments.forEach((assignment) => {
    const companyId = assignment?.company?._id || assignment?.company;
    if (!companyId) return;
    const company = companyList.find((item) => item._id === companyId);
    const enabledModuleKeys = getEnabledCompanyModuleKeys(company);
    const rawPerms = assignment?.permissions || {};
    const unreviewed = new Set();
    ACCESS_SECTIONS.forEach((section) => {
      section.permissions.forEach((permission) => {
        if (permission.moduleKey && !enabledModuleKeys.includes(permission.moduleKey)) return;
        if (!isPermissionKeyPresent(rawPerms, permission.resource, permission.action)) {
          unreviewed.add(`${permission.resource}.${permission.action}`);
        }
      });
    });
    if (unreviewed.size) map[companyId] = unreviewed;
  });
  return map;
};

const applyPreset = (preset, enabledModuleKeys, assignment) => {
  const allPerms = ACCESS_SECTIONS.flatMap((s) =>
    s.permissions.filter((p) => !p.moduleKey || enabledModuleKeys.includes(p.moduleKey))
  );
  if (preset === 'full') return setPermissionGroupValue(assignment.permissions, allPerms, true);
  if (preset === 'none') return setPermissionGroupValue(assignment.permissions, allPerms, false);
  const viewPerms = allPerms.filter((p) => p.action === 'view');
  const cleared = setPermissionGroupValue(assignment.permissions, allPerms, false);
  return setPermissionGroupValue(cleared, viewPerms, true);
};

export default function AddUserPage() {
  const navigate = useNavigate();
  const { id } = useParams();
  const { state: locationState } = useLocation();
  const returnTo = locationState?.returnTo || '/system-setup/users';
  const dispatch = useDispatch();
  const currentUser = useSelector(selectCurrentUser);
  const currentCompany = useSelector(selectCurrentCompany);
  const isEditing = Boolean(id);
  const isSystemAdmin = Boolean(currentUser?.isSystemAdmin || currentUser?.superAdminAccess);
  const isSelf = isEditing && String(id) === String(currentUser?._id || currentUser?.id || '');

  const [companies, setCompanies] = useState([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [branchesByCompany, setBranchesByCompany] = useState({});
  const [rolesByCompany, setRolesByCompany] = useState({});
  // Keyed `${companyId}:${sectionId}` — each company assignment collapses independently.
  const [openSections, setOpenSections] = useState(() => new Set());
  const [showPw, setShowPw] = useState(false);
  const [showCpw, setShowCpw] = useState(false);
  const [permissionSearch, setPermissionSearch] = useState('');
  const [sensitiveOnly, setSensitiveOnly] = useState(false);
  const [companySearch, setCompanySearch] = useState('');
  const [companyDropdownOpen, setCompanyDropdownOpen] = useState(false);
  const [companyDropdownStyle, setCompanyDropdownStyle] = useState({});
  const companyTriggerRef = useRef(null);
  // companyId -> Set('resource.action') the saved record never explicitly set.
  const [unreviewedByCompany, setUnreviewedByCompany] = useState({});
  // Keyed `${companyId}:${moduleKey}` — role-preset blocks collapse independently too.
  const [openRolePresets, setOpenRolePresets] = useState(() => new Set());
  // Keyed by companyId — the whole granular checklist hides behind one toggle per company,
  // since module level + role presets already cover the vast majority of cases.
  const [openCustomizePermissions, setOpenCustomizePermissions] = useState(() => new Set());
  const seededOpenSectionsRef = useRef(false);

  const toggleCustomizePermissions = (companyId) => {
    setOpenCustomizePermissions((prev) => {
      const next = new Set(prev);
      next.has(companyId) ? next.delete(companyId) : next.add(companyId);
      return next;
    });
  };

  const toggleSection = (companyId, sectionId) => {
    const key = `${companyId}:${sectionId}`;
    setOpenSections((prev) => {
      const next = new Set(prev);
      next.has(key) ? next.delete(key) : next.add(key);
      return next;
    });
  };

  const toggleRolePreset = (companyId, moduleKey) => {
    const key = `${companyId}:${moduleKey}`;
    setOpenRolePresets((prev) => {
      const next = new Set(prev);
      next.has(key) ? next.delete(key) : next.add(key);
      return next;
    });
  };

  const [form, setForm] = useState({
    surname: '',
    otherNames: '',
    idNumber: '',
    gender: '',
    postalAddress: '',
    phoneNumber: '',
    email: '',
    profile: 'Property Agent',
    userControl: true,
    superAdminAccess: false,
    adminAccess: false,
    setupAccess: false,
    companySetupAccess: false,
    password: '',
    confirmPassword: '',
    autoGeneratePassword: true,
    sendOnboardingEmail: true,
    primaryCompany: '',
    accessibleCompanies: [],
    companyAssignments: [],
  });

  useEffect(() => {
    const load = async () => {
      setIsLoading(true);
      try {
        const [companyRes, userRes] = await Promise.all([
          // GET /companies is Milik-admin only (403 for a company admin, which failed this whole load);
          // a company admin picks from the companies they can open
          isSystemAdmin
            ? adminRequests.get('/companies', { params: { limit: 500, view: 'list' } })
            : adminRequests.get('/companies/accessible'),
          isEditing ? adminRequests.get(`/users/${id}`) : Promise.resolve(null),
        ]);
        const companyList = Array.isArray(companyRes?.data?.companies)
          ? companyRes.data.companies
          : Array.isArray(companyRes?.data)
            ? companyRes.data
            : [];
        setCompanies(companyList);

        if (isEditing) {
          setForm(normalizeUserToForm(userRes.data, companyList));
          setUnreviewedByCompany(computeUnreviewedByCompany(userRes.data, companyList));
        } else if (isSystemAdmin) {
          const defaultCompanyId = currentCompany?._id || companyList[0]?._id || '';
          const defaultCompany = companyList.find((item) => item._id === defaultCompanyId);
          setForm((prev) => ({
            ...prev,
            primaryCompany: defaultCompanyId,
            accessibleCompanies: defaultCompanyId ? [defaultCompanyId] : [],
            companyAssignments: defaultCompany ? [makeDefaultAssignment(defaultCompany)] : [],
          }));
        } else if (currentCompany?._id) {
          setForm((prev) => ({
            ...prev,
            primaryCompany: currentCompany._id,
            accessibleCompanies: [currentCompany._id],
            companyAssignments: [makeDefaultAssignment(currentCompany)],
          }));
        }
      } catch (error) {
        toast.error(error?.response?.data?.message || 'Failed to load user setup');
      } finally {
        setIsLoading(false);
      }
    };
    load();
  }, [id, isEditing, isSystemAdmin, currentCompany?._id]);

  const loadedBranchCompanies = useRef(new Set());
  const loadedRoleCompanies = useRef(new Set());
  useEffect(() => {
    const carwashCompanyIds = form.companyAssignments
      .filter((a) => {
        const company = companies.find((c) => c._id === a.company);
        const keys = getEnabledCompanyModuleKeys(company);
        return keys.includes('carwash') && !loadedBranchCompanies.current.has(a.company);
      })
      .map((a) => a.company);

    carwashCompanyIds.forEach((companyId) => {
      loadedBranchCompanies.current.add(companyId);
      adminRequests
        .get('/carwash/branches', { params: { company: companyId, active: true, limit: 100 } })
        .then((res) => {
          const list = Array.isArray(res?.data?.branches)
            ? res.data.branches
            : Array.isArray(res?.data?.data?.branches)
              ? res.data.data.branches
              : [];
          setBranchesByCompany((prev) => ({ ...prev, [companyId]: list }));
        })
        .catch(() => setBranchesByCompany((prev) => ({ ...prev, [companyId]: [] })));
    });
  }, [form.companyAssignments, companies]);

  useEffect(() => {
    const companyIds = form.companyAssignments
      .map((a) => a.company)
      .filter((companyId) => companyId && !loadedRoleCompanies.current.has(companyId));

    companyIds.forEach((companyId) => {
      loadedRoleCompanies.current.add(companyId);
      adminRequests
        .get('/roles', { params: { company: companyId } })
        .then((res) => setRolesByCompany((prev) => ({ ...prev, [companyId]: Array.isArray(res?.data) ? res.data : [] })))
        .catch(() => setRolesByCompany((prev) => ({ ...prev, [companyId]: [] })));
    });
  }, [form.companyAssignments]);

  const availableCompanies = useMemo(() => {
    if (isSystemAdmin) return companies;
    return companies.filter((company) => company._id === currentCompany?._id);
  }, [companies, isSystemAdmin, currentCompany?._id]);

  const enabledModuleKeysByCompany = useMemo(() => {
    const m = {};
    availableCompanies.forEach((c) => { m[c._id] = getEnabledCompanyModuleKeys(c); });
    return m;
  }, [availableCompanies]);

  // Seed which sections / role-preset blocks start open, once: something only
  // needs attention if it's partially granted (not a clean all-or-nothing state),
  // doesn't cleanly match a standard role, or has something unreviewed. Runs once
  // per page load so it never fights the admin's own manual toggling. A brand-new
  // user has nothing to flag yet — defaults (e.g. "View only" seeding some baseline
  // permissions) just haven't been reviewed by anyone, so there's no reason to force
  // every role block open; only existing users can have a genuinely scattered state.
  useEffect(() => {
    if (seededOpenSectionsRef.current) return;
    if (!form.companyAssignments.length) return;
    seededOpenSectionsRef.current = true;
    if (!isEditing) return;
    const nextSections = new Set();
    const nextPresets = new Set();
    const nextCustomize = new Set();
    form.companyAssignments.forEach((assignment) => {
      const enabledModuleKeys = enabledModuleKeysByCompany[assignment.company] || [];
      const unreviewed = unreviewedByCompany[assignment.company];
      ACCESS_SECTIONS.forEach((section) => {
        const enabledPermissions = section.permissions.filter(
          (p) => !p.moduleKey || enabledModuleKeys.includes(p.moduleKey)
        );
        if (!enabledPermissions.length) return;
        const granted = sectionPermissionCount(assignment.permissions, enabledPermissions);
        const isMixed = granted > 0 && granted < enabledPermissions.length;
        const hasUnreviewed = unreviewed && enabledPermissions.some((p) => unreviewed.has(`${p.resource}.${p.action}`));
        if (isMixed || hasUnreviewed) {
          nextSections.add(`${assignment.company}:${section.id}`);
          // A section worth flagging means the granular checklist itself needs a look,
          // not just the role-preset summary above it — so unhide it for this company.
          nextCustomize.add(assignment.company);
        }
      });
      Object.keys(MODULE_ROLE_PRESETS).forEach((moduleKey) => {
        if (!enabledModuleKeys.includes(moduleKey)) return;
        const preset = MODULE_ROLE_PRESETS[moduleKey];
        const role = detectModuleRole(assignment.permissions, moduleKey);
        // A brand-new user starts with nothing granted for the module — that's not a
        // scattered/custom state worth flagging, just unset. Only auto-open when some
        // permission IS granted yet still doesn't cleanly match any standard role.
        const anyGranted = preset.allPermissions.some((p) => assignment.permissions?.[p.resource]?.[p.action] === true);
        if (role === 'custom' && anyGranted) nextPresets.add(`${assignment.company}:${moduleKey}`);
      });
    });
    setOpenSections(nextSections);
    setOpenRolePresets(nextPresets);
    setOpenCustomizePermissions(nextCustomize);
  }, [form.companyAssignments, enabledModuleKeysByCompany, unreviewedByCompany, isEditing]);

  const profileDesc = useMemo(
    () => PROFILE_OPTIONS.find((p) => p.value === form.profile)?.description,
    [form.profile]
  );
  const confirm = useConfirmOrNative();
  // Companies where this user's rights were changed by hand away from the profile: the user is "Custom" there
  const customCompanyNames = useMemo(() => form.companyAssignments.flatMap((a) => {
    const company = companies.find((c) => c._id === a.company);
    return assignmentIsCustom(form.profile, a, company) ? [company.companyName || 'a company'] : [];
  }), [form.companyAssignments, form.profile, companies]);

  const primaryCompanyName = useMemo(
    () => availableCompanies.find((c) => c._id === form.primaryCompany)?.companyName || '—',
    [availableCompanies, form.primaryCompany]
  );

  const updateForm = (field, value) => setForm((prev) => ({ ...prev, [field]: value }));

  const updateAssignment = (companyId, updater) =>
    setForm((prev) => ({
      ...prev,
      companyAssignments: prev.companyAssignments.map((item) =>
        item.company === companyId ? updater(item) : item
      ),
    }));

  const handleProfileChange = async (profile) => {
    if (!profile || profile === form.profile) return;
    // A profile change rewrites the rights in every company: say so before hand-made changes are lost
    if (customCompanyNames.length || isEditing) {
      const ok = await confirm({
        title: `Change profile to ${profile}?`,
        message: customCompanyNames.length
          ? `This resets the rights in ${customCompanyNames.join(', ')} to the ${profile} profile. The changes made by hand there will be lost.`
          : `This resets this user's rights in every company to the ${profile} profile.`,
        confirmText: 'Change profile',
      });
      if (!ok) return;
    }
    setForm((prev) => ({
      ...prev,
      profile,
      companyAssignments: prev.companyAssignments.map((assignment) => {
        const company = companies.find((c) => c._id === assignment.company);
        if (!company) return assignment;
        return applyProfileToAssignment(profile, assignment, company);
      }),
    }));
  };

  const toggleCompany = (company) => {
    setForm((prev) => {
      const exists = prev.accessibleCompanies.includes(company._id);
      const accessibleCompanies = exists
        ? prev.accessibleCompanies.filter((entryId) => entryId !== company._id)
        : [...prev.accessibleCompanies, company._id];
      const companyAssignments = exists
        ? prev.companyAssignments.filter((item) => item.company !== company._id)
        : [...prev.companyAssignments, applyProfileToAssignment(prev.profile, makeDefaultAssignment(company), company)];
      const primaryCompany = accessibleCompanies.includes(prev.primaryCompany)
        ? prev.primaryCompany
        : accessibleCompanies[0] || '';
      return { ...prev, accessibleCompanies, companyAssignments, primaryCompany };
    });
  };

  const makePrimaryCompany = (companyId) => updateForm('primaryCompany', companyId);

  const normalizedCompanySearch = companySearch.trim().toLowerCase();
  const visibleCompanies = normalizedCompanySearch
    ? availableCompanies.filter((company) =>
        company.companyName?.toLowerCase().includes(normalizedCompanySearch) ||
        company.companyCode?.toLowerCase().includes(normalizedCompanySearch)
      )
    : availableCompanies;

  const companyTriggerLabel = !form.accessibleCompanies.length
    ? 'Select companies...'
    : form.accessibleCompanies.length === 1
      ? availableCompanies.find((c) => c._id === form.accessibleCompanies[0])?.companyName || '1 company selected'
      : `${primaryCompanyName} +${form.accessibleCompanies.length - 1} more`;

  const closeCompanyDropdown = useCallback(() => {
    setCompanyDropdownOpen(false);
    setCompanySearch('');
  }, []);

  const openCompanyDropdown = () => {
    const rect = companyTriggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const vp = window.innerHeight;
    const spaceBelow = vp - rect.bottom;
    const spaceAbove = rect.top;
    const dropUp = spaceBelow < 320 && spaceAbove > spaceBelow;
    setCompanyDropdownStyle({
      position: 'fixed',
      left: Math.max(8, Math.min(rect.left, window.innerWidth - Math.max(rect.width, 320) - 8)),
      width: Math.max(rect.width, 320),
      ...(dropUp ? { bottom: vp - rect.top + 4 } : { top: rect.bottom + 4 }),
      zIndex: 9999,
    });
    setCompanyDropdownOpen(true);
  };

  useEffect(() => {
    if (!companyDropdownOpen) return;
    const handleClick = (e) => {
      if (
        !companyTriggerRef.current?.contains(e.target) &&
        !document.getElementById('company-assignment-portal')?.contains(e.target)
      ) {
        closeCompanyDropdown();
      }
    };
    const handleKey = (e) => { if (e.key === 'Escape') closeCompanyDropdown(); };
    const handleScroll = (e) => {
      if (document.getElementById('company-assignment-portal')?.contains(e.target)) return;
      closeCompanyDropdown();
    };
    document.addEventListener('mousedown', handleClick);
    document.addEventListener('keydown', handleKey);
    window.addEventListener('scroll', handleScroll, true);
    window.addEventListener('resize', handleScroll);
    return () => {
      document.removeEventListener('mousedown', handleClick);
      document.removeEventListener('keydown', handleKey);
      window.removeEventListener('scroll', handleScroll, true);
      window.removeEventListener('resize', handleScroll);
    };
  }, [companyDropdownOpen, closeCompanyDropdown]);

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (!form.surname || !form.otherNames || !form.idNumber || !form.phoneNumber || !form.email || !form.profile) {
      toast.error('Fill all required user details first');
      return;
    }
    if (!form.primaryCompany || form.accessibleCompanies.length === 0) {
      toast.error('Select at least one company');
      return;
    }
    if (!isEditing && !form.autoGeneratePassword && !form.password) {
      toast.error('Password is required when automatic first-time access is off');
      return;
    }
    if (!form.autoGeneratePassword && form.password && form.password.length < 8) {
      toast.error('Password must be at least 8 characters');
      return;
    }
    if (isEditing && form.password && form.password.length < 8) {
      toast.error('New password must be at least 8 characters');
      return;
    }
    if (!form.autoGeneratePassword && form.password && form.password !== form.confirmPassword) {
      toast.error('Passwords do not match');
      return;
    }
    if (!form.adminAccess && !form.superAdminAccess
      && form.companyAssignments.some((a) => a.propertyMode === 'selected' && !(a.properties || []).length)) {
      toast.error('Tick at least one property, or choose All properties');
      return;
    }

    const payload = {
      surname: form.surname,
      otherNames: form.otherNames,
      idNumber: form.idNumber,
      gender: form.gender,
      postalAddress: form.postalAddress,
      phoneNumber: form.phoneNumber,
      email: form.email,
      profile: form.profile,
      userControl: form.userControl,
      ...(isSystemAdmin ? { adminAccess: form.adminAccess } : {}),
      setupAccess: form.setupAccess,
      companySetupAccess: form.companySetupAccess,
      company: form.primaryCompany,
      primaryCompany: form.primaryCompany,
      accessibleCompanies: form.accessibleCompanies,
      companyAssignments: form.companyAssignments.map(({ propertyMode, ...assignment }) => ({
        ...assignment,
        permissions: normalizePermissionMap(assignment.permissions || {}),
        // Property Management property access: empty = all properties
        properties: propertyMode === 'selected' ? (assignment.properties || []) : [],
      })),
    };

    if (!isEditing) {
      payload.autoGeneratePassword = form.autoGeneratePassword;
      payload.sendOnboardingEmail = form.autoGeneratePassword ? form.sendOnboardingEmail : false;
      payload.mustChangePassword = form.autoGeneratePassword;
    }
    if (!form.autoGeneratePassword && form.password) payload.password = form.password;

    setIsSaving(true);
    try {
      if (isEditing) {
        await dispatch(updateUser(id, payload));
        toast.success('User updated successfully');
      } else {
        const response = await dispatch(createUser(payload));
        const onboardingEmail = response?.onboardingEmail || null;
        const generatedAccess = response?.generatedAccess || null;
        if (form.autoGeneratePassword) {
          if (onboardingEmail?.sent) toast.success('User created and onboarding email sent successfully');
          else if (generatedAccess?.temporaryPassword) toast.success(`User created. Temporary password: ${generatedAccess.temporaryPassword}`);
          else toast.success('User created successfully');
        } else {
          toast.success('User created successfully');
        }
      }
      navigate(returnTo, { replace: true });
    } catch (error) {
      toast.error(error?.response?.data?.message || error?.message || 'Failed to save user');
    } finally {
      setIsSaving(false);
    }
  };

  const emailError = form.email && !/^\S+@\S+\.\S+$/.test(form.email) ? 'Doesn\'t look like a valid email' : null;
  const phoneError = form.phoneNumber && form.phoneNumber.replace(/\D/g, '').length < 9 ? 'Looks too short for a phone number' : null;
  const newPassword = form.password;
  const passwordTooShort = Boolean(newPassword) && newPassword.length < 8;
  const passwordMismatch = Boolean(newPassword) && form.confirmPassword && newPassword !== form.confirmPassword;

  const normalizedSearch = permissionSearch.trim().toLowerCase();
  const isFiltering = Boolean(normalizedSearch) || sensitiveOnly;
  // Company admin (adminAccess) and Milik system admin pass every permission check on the server
  // (permissionControl.js returns true for them before the module level or any granular right is read),
  // so the editor below is shown but marked as not applying rather than looking like it limits them.
  const rightsBypassed = Boolean(form.adminAccess || form.superAdminAccess);
  const matchesFilters = (permission) => {
    if (sensitiveOnly && !DANGER_ACTIONS.has(permission.action)) return false;
    if (!normalizedSearch) return true;
    return (
      permission.label.toLowerCase().includes(normalizedSearch) ||
      permission.resource.toLowerCase().includes(normalizedSearch) ||
      permission.action.toLowerCase().includes(normalizedSearch)
    );
  };

  return (
    <DashboardLayout lockContentScroll>
      <div className="flex h-full min-h-0 flex-col overflow-hidden bg-slate-50">
        {isLoading ? (
          <div className="flex flex-1 items-center justify-center text-sm text-slate-500">
            Loading user setup...
          </div>
        ) : (
          <form id="user-form" onSubmit={handleSubmit} noValidate className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {/* Scrollable content */}
            <div className="min-h-0 flex-1 overflow-y-auto p-3">
              <div className="space-y-2.5">
                <Section title="User Details" right={isSystemAdmin && <span className="text-[10px] font-bold text-slate-500">Multi-company enabled</span>}>
                  <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
                    {[
                      ['surname',       'Surname',       null,          undefined],
                      ['otherNames',    'Other names',   null,          undefined],
                      ['idNumber',      'ID / Passport', null,          undefined],
                      ['phoneNumber',   'Phone number',  phoneError,    '0712 345 678'],
                    ].map(([field, label, error, placeholder]) => (
                      <div key={field}>
                        <label className={labelClass} htmlFor={field}>{label}<Required /></label>
                        <input
                          id={field}
                          value={form[field]}
                          onChange={(e) => updateForm(field, e.target.value)}
                          placeholder={placeholder}
                          autoComplete="off"
                          className={inputClass(Boolean(error))}
                          aria-invalid={Boolean(error)}
                        />
                        <FieldError error={error} />
                      </div>
                    ))}

                    <div>
                      <label className={labelClass} htmlFor="email">Email<Required /></label>
                      <input
                        id="email"
                        value={form.email}
                        onChange={(e) => updateForm('email', e.target.value)}
                        placeholder="name@company.com"
                        autoComplete="off"
                        className={inputClass(Boolean(emailError))}
                        aria-invalid={Boolean(emailError)}
                      />
                      <FieldError error={emailError} />
                    </div>

                    <div>
                      <label className={labelClass} htmlFor="postalAddress">Postal address</label>
                      <input
                        id="postalAddress"
                        value={form.postalAddress}
                        onChange={(e) => updateForm('postalAddress', e.target.value)}
                        autoComplete="off"
                        className={inputClass()}
                      />
                    </div>

                    <AppSelect
                      label="Gender"
                      value={form.gender}
                      onChange={(v) => updateForm('gender', v ?? '')}
                      options={[
                        { value: 'Male', label: 'Male' },
                        { value: 'Female', label: 'Female' },
                        { value: 'Other', label: 'Other' },
                      ]}
                      placeholder="Select gender"
                      size="sm"
                    />

                    <div>
                      <AppSelect
                        label="Profile *"
                        value={form.profile}
                        onChange={(v) => handleProfileChange(v ?? 'Property Agent')}
                        options={PROFILE_SELECT_OPTIONS}
                        size="sm"
                      />
                      {customCompanyNames.length > 0 && (
                        <p className="mt-0.5 text-[11px] font-semibold text-amber-700" title={`Rights changed by hand in: ${customCompanyNames.join(', ')}`}>
                          Custom: rights changed from this profile{customCompanyNames.length > 1 ? ` in ${customCompanyNames.length} companies` : ''}
                        </p>
                      )}
                    </div>

                    {/* setting someone else's password: admins only, never on another admin (server enforces; Reset password emails one) */}
                    {(isEditing
                      ? isSelf || isSystemAdmin || (currentUser?.adminAccess && !form.adminAccess)
                      : !form.autoGeneratePassword) && (
                      <>
                        <div>
                          <label className={labelClass} htmlFor="password">Password {isEditing ? '(optional)' : <Required />}</label>
                          <div className="relative">
                            <input
                              id="password"
                              type={showPw ? 'text' : 'password'}
                              value={form.password}
                              onChange={(e) => updateForm('password', e.target.value)}
                              autoComplete="new-password"
                              className={`${inputClass(passwordTooShort)} pr-8`}
                            />
                            <button type="button" onClick={() => setShowPw(!showPw)} className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600">
                              {showPw ? <FaEyeSlash size={10} /> : <FaEye size={10} />}
                            </button>
                          </div>
                          {newPassword && (
                            <p className={`mt-0.5 text-[11px] font-semibold ${passwordTooShort ? 'text-red-600' : 'text-emerald-600'}`}>
                              {passwordTooShort ? 'At least 8 characters required' : 'Looks good'}
                            </p>
                          )}
                        </div>
                        <div>
                          <label className={labelClass} htmlFor="confirmPassword">Confirm password</label>
                          <div className="relative">
                            <input
                              id="confirmPassword"
                              type={showCpw ? 'text' : 'password'}
                              value={form.confirmPassword}
                              onChange={(e) => updateForm('confirmPassword', e.target.value)}
                              autoComplete="new-password"
                              className={`${inputClass(passwordMismatch)} pr-8`}
                            />
                            <button type="button" onClick={() => setShowCpw(!showCpw)} className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600">
                              {showCpw ? <FaEyeSlash size={10} /> : <FaEye size={10} />}
                            </button>
                          </div>
                          <FieldError error={passwordMismatch ? "Passwords don't match" : null} />
                        </div>
                      </>
                    )}
                  </div>
                  {profileDesc && <p className="mt-2 text-[11px] text-slate-500">{profileDesc}</p>}
                </Section>

                <Section title="Account Status & Access">
                  <div className="space-y-2.5">
                    <div>
                      <p className="mb-1 text-[10px] font-black uppercase tracking-wide text-slate-500">Account status</p>
                      <ToggleField
                        checked={Boolean(form.userControl)}
                        onChange={(e) => updateForm('userControl', e.target.checked)}
                        label="User control"
                        hint="unchecked blocks this user from signing in"
                      />
                    </div>

                    {(currentUser?.adminAccess || isSystemAdmin) && (
                      <div>
                        <p className="mb-1 text-[10px] font-black uppercase tracking-wide text-slate-500">Administrative privileges</p>
                        <div className="flex flex-wrap gap-2">
                          {[
                            // only Milik admins make company admins (the server refuses it from anyone else)
                            ...(isSystemAdmin ? [['adminAccess', 'Company admin', 'full access to every module & action — module levels and rights below stop applying']] : []),
                            ['setupAccess',        'Operational settings', 'edit zones, chart of accounts, templates & setup data'],
                            ['companySetupAccess', 'Company setup',        'edit company profile, branding & module activation'],
                          ].map(([field, label, hint]) => (
                            <ToggleField
                              key={field}
                              checked={Boolean(form[field])}
                              onChange={(e) => updateForm(field, e.target.checked)}
                              label={label}
                              hint={hint}
                            />
                          ))}
                        </div>
                      </div>
                    )}

                    {!isEditing && (
                      <div>
                        <p className="mb-1 flex items-center gap-1 text-[10px] font-black uppercase tracking-wide text-slate-500">
                          <FaKey size={9} /> First-time sign-in
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <ToggleField
                            checked={form.autoGeneratePassword}
                            onChange={(e) => updateForm('autoGeneratePassword', e.target.checked)}
                            label="Auto-generate password"
                          />
                          <ToggleField
                            checked={form.sendOnboardingEmail}
                            onChange={(e) => updateForm('sendOnboardingEmail', e.target.checked)}
                            disabled={!form.autoGeneratePassword}
                            label="Send onboarding email"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                </Section>

                <Section title="Company Assignment">
                  <div className="relative">
                    <button
                      ref={companyTriggerRef}
                      type="button"
                      onClick={() => (companyDropdownOpen ? closeCompanyDropdown() : openCompanyDropdown())}
                      aria-haspopup="listbox"
                      aria-expanded={companyDropdownOpen}
                      className={`flex h-7 w-full items-center justify-between gap-1.5 border px-2.5 text-left text-xs transition-all focus:outline-none ${
                        companyDropdownOpen
                          ? 'border-[#0B3B2E] bg-white ring-2 ring-[#0B3B2E]/20'
                          : 'border-slate-300 bg-white hover:border-slate-400'
                      }`}
                    >
                      <span className={`flex-1 truncate ${form.accessibleCompanies.length ? 'font-bold text-slate-900' : 'text-slate-400'}`}>
                        {companyTriggerLabel}
                      </span>
                      <FaChevronDown
                        size={10}
                        className={`shrink-0 text-slate-400 transition-transform duration-150 ${companyDropdownOpen ? 'rotate-180' : ''}`}
                      />
                    </button>

                    {companyDropdownOpen && createPortal(
                      <div id="company-assignment-portal" style={companyDropdownStyle} className="border border-slate-300 bg-white shadow-lg">
                        {availableCompanies.length > 6 && (
                          <div className="flex items-center gap-2 border-b border-slate-100 px-2.5 py-1.5">
                            <FaSearch size={10} className="shrink-0 text-slate-400" />
                            <input
                              autoFocus
                              value={companySearch}
                              onChange={(e) => setCompanySearch(e.target.value)}
                              placeholder="Search companies by name or code..."
                              className="flex-1 bg-transparent text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none"
                            />
                            {companySearch && (
                              <button
                                type="button"
                                onClick={() => setCompanySearch('')}
                                className="shrink-0 text-slate-400 hover:text-slate-700"
                              >
                                <FaTimes size={9} />
                              </button>
                            )}
                          </div>
                        )}
                        <ul role="listbox" className="max-h-72 overflow-y-auto py-0.5">
                          {visibleCompanies.map((company) => {
                            const checked = form.accessibleCompanies.includes(company._id);
                            const isPrimary = checked && form.primaryCompany === company._id;
                            const moduleCount = enabledModuleKeysByCompany[company._id]?.length ?? 0;
                            return (
                              <li
                                key={company._id}
                                role="option"
                                aria-selected={checked}
                                className={`flex items-center gap-2 px-2.5 py-1.5 text-xs transition-colors ${
                                  checked ? 'bg-[#EDF5F1]' : 'hover:bg-slate-50'
                                }`}
                              >
                                <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => toggleCompany(company)}
                                    className="accent-[#0B3B2E]"
                                  />
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-1.5">
                                      <span className="truncate font-bold text-slate-900">{company.companyName}</span>
                                      {isPrimary && (
                                        <span className="shrink-0 bg-[#0B3B2E] px-1.5 py-0.5 text-[8px] font-extrabold uppercase text-white">
                                          Primary
                                        </span>
                                      )}
                                    </div>
                                    <div className="text-[10px] text-slate-500">
                                      {company.companyCode || 'No code'} · {moduleCount} module{moduleCount !== 1 ? 's' : ''} enabled
                                    </div>
                                  </div>
                                </label>
                                {checked && (
                                  <button
                                    type="button"
                                    onClick={() => makePrimaryCompany(company._id)}
                                    title={isPrimary ? 'Primary company' : 'Set as primary company'}
                                    className={`shrink-0 p-1 ${isPrimary ? 'text-amber-500' : 'text-slate-300 hover:text-amber-400'}`}
                                  >
                                    {isPrimary ? <FaStar size={12} /> : <FaRegStar size={12} />}
                                  </button>
                                )}
                              </li>
                            );
                          })}
                          {!visibleCompanies.length && (
                            <li className="px-4 py-6 text-center text-[11px] text-slate-400">
                              No companies match "{companySearch}"
                            </li>
                          )}
                        </ul>
                      </div>,
                      document.body
                    )}
                  </div>

                  {!form.accessibleCompanies.length ? (
                    <div className="mt-2 border border-dashed border-amber-300 bg-amber-50 px-3 py-2 text-[11px] text-amber-700">
                      Select at least one company above — this user has no access anywhere yet.
                    </div>
                  ) : (
                    <div className="mt-2 flex items-center gap-4 border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
                      <span>
                        <span className="font-black text-slate-900">{form.accessibleCompanies.length}</span>{' '}
                        compan{form.accessibleCompanies.length === 1 ? 'y' : 'ies'} selected
                      </span>
                      <span className="flex items-center gap-1">
                        <FaStar className="text-amber-500" size={10} /> Primary:{' '}
                        <span className="font-bold text-slate-900">{primaryCompanyName}</span>
                      </span>
                    </div>
                  )}
                </Section>

                <Section
                  title="Modules & Action Privileges"
                  right={<span className="hidden text-[10px] font-normal normal-case text-slate-500 sm:block">Module level sets the ceiling — role presets &amp; checkboxes fine-tune within it</span>}
                >
                  <div className="-m-2.5">
                    {rightsBypassed && (
                      <div role="status" className="flex items-start gap-2 border-b border-amber-300 bg-amber-50 px-3 py-2.5">
                        <FaShieldAlt className="mt-0.5 shrink-0 text-amber-600" size={13} />
                        <div className="text-[11px] leading-snug text-amber-900">
                          <p className="font-black">
                            {form.superAdminAccess
                              ? 'Milik system admin — full access to every company, module and action'
                              : 'Company admin — full access to every module and action in this company'}
                          </p>
                          <p className="mt-0.5">
                            The module levels, role presets and rights below don&apos;t apply while
                            {form.superAdminAccess ? ' system admin access is on' : <> <span className="font-bold">Company admin</span> is ticked</>}
                            {' '}(a module switched off for the company stays off). They are kept as they are —
                            {form.superAdminAccess ? ' remove system admin access' : ' untick Company admin above'} and they take effect again.
                          </p>
                        </div>
                      </div>
                    )}
                    <fieldset
                      disabled={rightsBypassed}
                      aria-disabled={rightsBypassed}
                      title={rightsBypassed ? 'Not applied while this user is an admin' : undefined}
                      className={`m-0 min-w-0 border-0 p-0 ${rightsBypassed ? 'pointer-events-none select-none opacity-50 grayscale' : ''}`}
                    >
                    <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-slate-50 px-3 py-2">
                      <div className="relative min-w-[180px] flex-1">
                        <FaSearch className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[10px] text-slate-400" />
                        <input
                          value={permissionSearch}
                          onChange={(e) => setPermissionSearch(e.target.value)}
                          placeholder="Search permissions — e.g. &quot;commission&quot;, &quot;delete&quot;, &quot;journal&quot;"
                          className={`${inputClass()} pl-7 pr-7`}
                        />
                        {permissionSearch && (
                          <button
                            type="button"
                            onClick={() => setPermissionSearch('')}
                            className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                          >
                            <FaTimes size={10} />
                          </button>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => setSensitiveOnly((v) => !v)}
                        className={`inline-flex h-7 shrink-0 items-center gap-1.5 border px-2.5 text-[10px] font-bold transition-colors ${
                          sensitiveOnly
                            ? 'border-red-300 bg-red-50 text-red-700'
                            : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-50'
                        }`}
                      >
                        <FaFilter size={9} /> Sensitive only
                      </button>
                    </div>

                    <div className="divide-y divide-slate-200">
                      {form.companyAssignments.map((assignment) => {
                        const company = availableCompanies.find((item) => item._id === assignment.company);
                        const enabledModuleKeys = enabledModuleKeysByCompany[assignment.company] || [];

                        const allEnabledPerms = ACCESS_SECTIONS.flatMap((s) =>
                          s.permissions.filter((p) => !p.moduleKey || enabledModuleKeys.includes(p.moduleKey))
                        );
                        const totalGranted = sectionPermissionCount(assignment.permissions, allEnabledPerms);
                        // "New" = never set for this user in any saved record AND not set in this session
                        // either — so ticking/unticking one (or applying a role/quick set) clears its badge
                        // straight away instead of leaving it flagged until the page is reloaded.
                        const savedUnreviewed = unreviewedByCompany[assignment.company];
                        const unreviewedSet = savedUnreviewed
                          ? new Set([...savedUnreviewed].filter((key) => {
                              const dot = key.lastIndexOf('.');
                              return !isPermissionKeyPresent(assignment.permissions, key.slice(0, dot), key.slice(dot + 1));
                            }))
                          : null;
                        const totalUnreviewed = unreviewedSet
                          ? allEnabledPerms.filter((p) => unreviewedSet.has(`${p.resource}.${p.action}`)).length
                          : 0;

                        return (
                          <div key={assignment.company} className="p-3">
                            {/* Company row */}
                            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <FaBuilding className="text-[10px] text-slate-400" />
                                <span className="text-xs font-black text-slate-900">
                                  {company?.companyName || 'Company'}
                                </span>
                                <span className="border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-bold text-slate-500">
                                  {enabledModuleKeys.length} modules
                                </span>
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-[10px] font-semibold text-slate-400">
                                  {totalGranted} permission{totalGranted !== 1 ? 's' : ''} granted
                                </span>
                                {totalUnreviewed > 0 && !rightsBypassed && (
                                  <span
                                    title="Rights this user's saved record never set (new since they were last saved, or never touched). Until set, each follows the module level: View = see only, Full = everything."
                                    className="inline-flex items-center gap-1 bg-amber-100 px-1.5 py-0.5 text-[9px] font-extrabold text-amber-700"
                                  >
                                    <FaExclamationTriangle size={8} /> {totalUnreviewed} new — not yet reviewed
                                  </span>
                                )}
                                {(rolesByCompany[assignment.company] || []).length > 0 && (
                                  <>
                                    <div className="h-3 w-px bg-slate-200" />
                                    <span className="text-[10px] font-bold text-slate-500">Role:</span>
                                    <AppSelect
                                      value=""
                                      placeholder="Apply a role…"
                                      onChange={(roleId) => {
                                        if (!roleId) return;
                                        const role = (rolesByCompany[assignment.company] || []).find((r) => r._id === roleId);
                                        if (!role) return;
                                        updateAssignment(assignment.company, (current) => applyRoleToAssignment(role, current));
                                      }}
                                      options={(rolesByCompany[assignment.company] || []).map((r) => ({ value: r._id, label: r.name }))}
                                      size="sm"
                                      className="w-40"
                                    />
                                  </>
                                )}
                                <div className="h-3 w-px bg-slate-200" />
                                <span className="text-[10px] font-bold text-slate-500">Quick set:</span>
                                {[
                                  { key: 'none',     label: 'None',      cls: 'border-red-200 text-red-600 hover:bg-red-50'             },
                                  { key: 'readonly', label: 'Read Only', cls: 'border-blue-200 text-blue-600 hover:bg-blue-50'          },
                                  { key: 'full',     label: 'Full',      cls: 'border-emerald-200 text-emerald-700 hover:bg-emerald-50' },
                                ].map(({ key, label, cls }) => (
                                  <button
                                    key={key}
                                    type="button"
                                    onClick={() =>
                                      updateAssignment(assignment.company, (current) => ({
                                        ...current,
                                        permissions: applyPreset(key, enabledModuleKeys, current),
                                      }))
                                    }
                                    className={`border px-2 py-0.5 text-[10px] font-extrabold transition-colors ${cls}`}
                                  >
                                    {label}
                                  </button>
                                ))}
                              </div>
                            </div>

                            {/* Module access levels */}
                            <div className="mb-2.5 border border-slate-200 bg-slate-50 p-2.5">
                              <div className="mb-2 flex flex-wrap items-center justify-between gap-1">
                                <p className="text-[10px] font-black uppercase tracking-wide text-slate-500">
                                  Module Access Levels
                                </p>
                                <p className="text-[9px] text-slate-400">
                                  <span className="font-bold text-red-500">None</span> no access ·{' '}
                                  <span className="font-bold text-blue-500">View</span> see only ·{' '}
                                  <span className="font-bold text-emerald-600">Full</span> create, edit &amp; delete
                                </p>
                              </div>
                              <div className="grid gap-1.5 sm:grid-cols-2 xl:grid-cols-3">
                                {enabledModuleKeys.map((moduleKey) => {
                                  const mappedKey = MODULE_KEY_MAP[moduleKey] || moduleKey;
                                  const currentAccess = assignment.moduleAccess?.[mappedKey] || 'View only';
                                  const setAccess = (val) =>
                                    updateAssignment(assignment.company, (current) => ({
                                      ...current,
                                      moduleAccess: { ...current.moduleAccess, [mappedKey]: val },
                                    }));
                                  const cardClass =
                                    currentAccess === 'Not allowed'
                                      ? 'border-red-200 bg-white'
                                      : currentAccess === 'Full access'
                                        ? 'border-emerald-300 bg-emerald-50'
                                        : 'border-blue-200 bg-blue-50';
                                  const dotClass =
                                    currentAccess === 'Not allowed'
                                      ? 'bg-red-400'
                                      : currentAccess === 'Full access'
                                        ? 'bg-emerald-500'
                                        : 'bg-blue-400';

                                  return (
                                    <div key={moduleKey} className={`flex h-7 items-center justify-between gap-2 border px-2 ${cardClass}`}>
                                      <div className="flex min-w-0 items-center gap-1.5">
                                        <span className={`h-1.5 w-1.5 shrink-0 ${dotClass}`} />
                                        <span className="truncate text-[11px] font-bold text-slate-800">
                                          {MODULE_LABELS[moduleKey] || moduleKey}
                                        </span>
                                      </div>
                                      <div className="flex shrink-0 overflow-hidden border border-slate-200 bg-white text-[9px] font-bold">
                                        {[
                                          { val: 'Not allowed', icon: <FaBan size={7} />,       label: 'None',  active: 'bg-red-500 text-white',     idle: 'text-slate-400 hover:bg-slate-50' },
                                          { val: 'View only',   icon: <FaEye size={7} />,       label: 'View',  active: 'bg-blue-500 text-white',    idle: 'text-slate-400 hover:bg-slate-50' },
                                          { val: 'Full access', icon: <FaUnlockAlt size={7} />, label: 'Full',  active: 'bg-emerald-500 text-white', idle: 'text-slate-400 hover:bg-slate-50' },
                                        ].map(({ val, icon, label, active, idle }) => (
                                          <button
                                            key={val}
                                            type="button"
                                            onClick={() => setAccess(val)}
                                            title={val}
                                            className={`flex items-center gap-1 px-1.5 py-1 transition-colors ${
                                              currentAccess === val ? active : idle
                                            }`}
                                          >
                                            {icon}
                                            <span>{label}</span>
                                          </button>
                                        ))}
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>

                              {/* Carwash branch lock */}
                              {enabledModuleKeys.includes('carwash') && assignment.moduleAccess?.carwash !== 'Not allowed' && (
                                <div className="mt-2.5 border border-amber-200 bg-amber-50 p-2.5">
                                  <p className="mb-1 text-[10px] font-black uppercase tracking-wide text-amber-700">
                                    Car Wash Branch Restriction
                                  </p>
                                  <AppSelect
                                    value={assignment.carwashBranch || ''}
                                    onChange={(v) =>
                                      updateAssignment(assignment.company, (current) => ({
                                        ...current,
                                        carwashBranch: v || null,
                                      }))
                                    }
                                    options={(branchesByCompany[assignment.company] || []).map((b) => ({
                                      value: b._id,
                                      label: b.name,
                                    }))}
                                    placeholder="All branches (admin — no restriction)"
                                    clearable
                                    size="sm"
                                  />
                                  <p className="mt-1 text-[10px] text-amber-700/70">
                                    Blank = full multi-branch access. Select a branch to lock this user to it only.
                                  </p>
                                </div>
                              )}

                              {/* Property Management: limit this user to selected properties */}
                              {enabledModuleKeys.includes('propertyManagement') && assignment.moduleAccess?.propertyMgmt !== 'Not allowed' && (
                                <PropertyAccessPicker
                                  companyId={assignment.company}
                                  mode={assignment.propertyMode || 'all'}
                                  selected={assignment.properties || []}
                                  locked={rightsBypassed}
                                  onChange={({ mode, properties }) =>
                                    updateAssignment(assignment.company, (current) => ({
                                      ...current,
                                      propertyMode: mode,
                                      properties,
                                    }))
                                  }
                                />
                              )}

                              {/* Module role presets — one block per enabled module */}
                              {Object.entries(MODULE_ROLE_PRESETS)
                                .filter(([moduleKey]) => {
                                  const accessKey = MODULE_KEY_MAP[moduleKey] ?? moduleKey;
                                  return (
                                    enabledModuleKeys.includes(moduleKey) &&
                                    assignment.moduleAccess?.[accessKey] !== 'Not allowed'
                                  );
                                })
                                .map(([moduleKey, preset]) => {
                                  const currentRole = detectModuleRole(assignment.permissions, moduleKey);
                                  const presetKey = `${assignment.company}:${moduleKey}`;
                                  const isPresetOpen = openRolePresets.has(presetKey);
                                  const currentRoleLabel = currentRole === 'custom'
                                    ? 'Custom'
                                    : preset.roles[currentRole]?.label || 'Not set';
                                  return (
                                    <div key={moduleKey} className={`mt-1.5 border px-2.5 py-1.5 ${preset.blockCls}`}>
                                      <button
                                        type="button"
                                        onClick={() => toggleRolePreset(assignment.company, moduleKey)}
                                        className="flex w-full items-center gap-2 text-left"
                                      >
                                        <span className={`flex-1 text-[10px] font-black uppercase tracking-wide ${preset.titleCls}`}>
                                          {preset.label}
                                        </span>
                                        {!isPresetOpen && (
                                          <span className={`px-2 py-0.5 text-[9px] font-extrabold ${
                                            currentRole === 'custom'
                                              ? 'bg-amber-100 text-amber-700'
                                              : 'bg-white/70 text-slate-600'
                                          }`}>
                                            {currentRoleLabel}
                                          </span>
                                        )}
                                        {isPresetOpen ? (
                                          <FaChevronUp className="shrink-0 text-[10px] opacity-50" />
                                        ) : (
                                          <FaChevronDown className="shrink-0 text-[10px] opacity-50" />
                                        )}
                                      </button>
                                      {isPresetOpen && <div className="mt-1.5 grid gap-1 sm:grid-cols-2 lg:grid-cols-3">
                                        {Object.entries(preset.roles).map(([key, role]) => {
                                          const active = currentRole === key;
                                          return (
                                            <button
                                              key={key}
                                              type="button"
                                              title={role.description}
                                              onClick={() =>
                                                updateAssignment(assignment.company, (current) => ({
                                                  ...current,
                                                  permissions: applyModuleRole(current.permissions, moduleKey, key),
                                                }))
                                              }
                                              className={`flex h-7 items-center truncate border px-2 text-left text-[10px] font-extrabold transition-colors ${
                                                active ? preset.activeCls : preset.inactiveCls
                                              }`}
                                            >
                                              {role.label}
                                            </button>
                                          );
                                        })}
                                        {currentRole === 'custom' && (
                                          <div
                                            title="Permissions were hand-edited below, away from any standard role"
                                            className="flex h-7 items-center gap-1 truncate border border-amber-300 bg-amber-50 px-2 text-[10px] font-extrabold text-amber-700"
                                          >
                                            <FaExclamationTriangle className="shrink-0 text-amber-500" size={9} />
                                            Custom — matches no preset
                                          </div>
                                        )}
                                      </div>}
                                      {isPresetOpen && (
                                        <p className={`mt-1 text-[9px] ${preset.hintCls}`}>
                                          Selecting a role overwrites the {preset.label.replace(' Role', '')} section of granular permissions below.
                                        </p>
                                      )}
                                    </div>
                                  );
                                })
                              }
                            </div>

                            {/* Granular action permissions — collapsed by default. Module level +
                                role presets already cover the common case; this is for a one-off
                                exception, so it stays out of the way until asked for. */}
                            {(() => {
                              const customizeOpen = isFiltering || openCustomizePermissions.has(assignment.company);
                              return (
                            <div className="border border-slate-200 bg-white">
                              <button
                                type="button"
                                onClick={() => toggleCustomizePermissions(assignment.company)}
                                disabled={isFiltering}
                                className="flex w-full items-center gap-2 border-b border-slate-200 bg-slate-50 px-3 py-1.5 text-left transition-colors hover:bg-slate-100 disabled:cursor-default"
                              >
                                <span className="flex-1 text-[10px] font-black uppercase tracking-wide text-slate-500">
                                  Customize permissions
                                </span>
                                <span className="text-[10px] font-semibold text-slate-400">
                                  {totalGranted} granted{totalUnreviewed > 0 ? ` · ${totalUnreviewed} new` : ''}
                                </span>
                                {!isFiltering && (customizeOpen ? (
                                  <FaChevronUp className="shrink-0 text-[10px] text-slate-400" />
                                ) : (
                                  <FaChevronDown className="shrink-0 text-[10px] text-slate-400" />
                                ))}
                              </button>
                              {customizeOpen && (
                              <div className="divide-y divide-slate-200">
                                {ACCESS_SECTIONS.map((section) => {
                                  const enabledPermissions = section.permissions.filter(
                                    (p) => !p.moduleKey || enabledModuleKeys.includes(p.moduleKey)
                                  );
                                  if (!enabledPermissions.length) return null;
                                  const visiblePermissions = enabledPermissions.filter(matchesFilters);
                                  if (isFiltering && !visiblePermissions.length) return null;

                                  const granted = sectionPermissionCount(assignment.permissions, enabledPermissions);
                                  const sectionKey = `${assignment.company}:${section.id}`;
                                  const isOpen = isFiltering || openSections.has(sectionKey);
                                  const meta = SECTION_META[section.id] || { bar: 'bg-slate-400' };
                                  const allGranted = granted === enabledPermissions.length;
                                  const sectionHasUnreviewed = unreviewedSet
                                    ? enabledPermissions.some((p) => unreviewedSet.has(`${p.resource}.${p.action}`))
                                    : false;
                                  const bulkTargets = isFiltering ? visiblePermissions : enabledPermissions;

                                  return (
                                    <div key={section.id}>
                                      <button
                                        type="button"
                                        onClick={() => toggleSection(assignment.company, section.id)}
                                        disabled={isFiltering}
                                        className="flex w-full items-center gap-3 px-3 py-2 text-left transition-colors hover:bg-slate-50 disabled:cursor-default"
                                      >
                                        <span className={`h-2.5 w-1 shrink-0 ${meta.bar}`} />
                                        <span className="flex-1 text-[11px] font-black text-slate-800">
                                          {section.label}
                                        </span>
                                        {sectionHasUnreviewed && (
                                          <span className="inline-flex items-center gap-1 bg-amber-100 px-1.5 py-0.5 text-[8px] font-extrabold uppercase text-amber-700">
                                            <FaExclamationTriangle size={7} /> new
                                          </span>
                                        )}
                                        <span
                                          className={`px-2 py-0.5 text-[9px] font-extrabold ${
                                            allGranted
                                              ? 'bg-emerald-100 text-emerald-700'
                                              : granted > 0
                                                ? 'bg-blue-100 text-blue-700'
                                                : 'bg-slate-100 text-slate-500'
                                          }`}
                                        >
                                          {isFiltering ? `${visiblePermissions.length} match` : `${granted}/${enabledPermissions.length}`}
                                        </span>
                                        <div className="flex gap-1" onClick={(e) => e.stopPropagation()}>
                                          <button
                                            type="button"
                                            onClick={() =>
                                              updateAssignment(assignment.company, (current) => ({
                                                ...current,
                                                permissions: setPermissionGroupValue(
                                                  current.permissions,
                                                  bulkTargets,
                                                  true
                                                ),
                                              }))
                                            }
                                            className="border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[9px] font-extrabold text-emerald-700 hover:bg-emerald-100"
                                          >
                                            All
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() =>
                                              updateAssignment(assignment.company, (current) => ({
                                                ...current,
                                                permissions: setPermissionGroupValue(
                                                  current.permissions,
                                                  bulkTargets,
                                                  false
                                                ),
                                              }))
                                            }
                                            className="border border-slate-200 bg-white px-1.5 py-0.5 text-[9px] font-extrabold text-slate-500 hover:bg-slate-50"
                                          >
                                            Clear
                                          </button>
                                        </div>
                                        {!isFiltering && (isOpen ? (
                                          <FaChevronUp className="shrink-0 text-[10px] text-slate-400" />
                                        ) : (
                                          <FaChevronDown className="shrink-0 text-[10px] text-slate-400" />
                                        ))}
                                      </button>

                                      {isOpen && (
                                        <div className="grid gap-1.5 border-t border-slate-200 bg-slate-50 px-3 py-2.5 sm:grid-cols-2 xl:grid-cols-3">
                                          {(isFiltering ? visiblePermissions : enabledPermissions).map((permission) => {
                                            const permModuleKey = permission.moduleKey
                                              ? (MODULE_KEY_MAP[permission.moduleKey] || permission.moduleKey)
                                              : null;
                                            const permTier = permModuleKey ? (assignment.moduleAccess?.[permModuleKey] || 'View only') : null;
                                            const checked = getEffectivePermissionValue(assignment.permissions, permTier, permission);
                                            const isDanger = DANGER_ACTIONS.has(permission.action);
                                            const isNew = Boolean(
                                              unreviewedSet?.has(`${permission.resource}.${permission.action}`)
                                            );
                                            return (
                                              <label
                                                key={`${permission.resource}.${permission.action}`}
                                                className={`flex cursor-pointer items-center gap-2 border px-2.5 py-1.5 text-[11px] font-semibold transition-all ${
                                                  isNew
                                                    ? 'border-amber-300 bg-amber-50 text-amber-800'
                                                    : checked
                                                      ? isDanger
                                                        ? 'border-red-200 bg-red-50 text-red-800'
                                                        : 'border-[#0B3B2E]/20 bg-[#EDF5F1] text-[#0B3B2E]'
                                                      : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                                                }`}
                                              >
                                                <input
                                                  type="checkbox"
                                                  checked={checked}
                                                  onChange={(e) =>
                                                    updateAssignment(assignment.company, (current) => {
                                                      const perms = normalizePermissionMap(current.permissions || {});
                                                      return {
                                                        ...current,
                                                        permissions: {
                                                          ...perms,
                                                          [permission.resource]: {
                                                            ...perms[permission.resource],
                                                            [permission.action]: e.target.checked,
                                                          },
                                                        },
                                                      };
                                                    })
                                                  }
                                                  className="accent-[#0B3B2E]"
                                                />
                                                <span className="leading-tight">{permission.label}</span>
                                                {isNew && (
                                                  <span className="ml-auto shrink-0 bg-amber-200 px-1 text-[8px] font-extrabold uppercase text-amber-800">
                                                    new
                                                  </span>
                                                )}
                                                {!isNew && isDanger && checked && (
                                                  <span className="ml-auto shrink-0 bg-red-100 px-1 text-[8px] font-extrabold uppercase text-red-600">
                                                    sensitive
                                                  </span>
                                                )}
                                              </label>
                                            );
                                          })}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                              )}
                            </div>
                              );
                            })()}
                          </div>
                        );
                      })}

                      {!form.companyAssignments.length && (
                        <div className="p-8 text-center text-xs text-slate-500">
                          Select at least one company above to configure modules and action permissions.
                        </div>
                      )}
                    </div>
                    </fieldset>
                  </div>
                </Section>
              </div>
            </div>

            {/* Sticky footer */}
            <div className="flex-shrink-0 border-t border-slate-200 bg-white px-3 py-2">
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => navigate(returnTo, { replace: true })}
                  className="h-8 border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="inline-flex h-8 items-center gap-1.5 bg-[#0B3B2E] px-4 text-xs font-black text-white transition hover:bg-[#0A3127] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <FaSave size={11} />
                  {isSaving ? 'Saving...' : isEditing ? 'Update user access' : 'Create user'}
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </DashboardLayout>
  );
}
