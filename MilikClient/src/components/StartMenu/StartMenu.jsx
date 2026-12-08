// The MENU launcher: search any page you may open (also Ctrl+K from anywhere), your recent pages, the
// company's modules, settings and communications — thin rows, keyboard-driven, like Switch Company.
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  FaAddressBook, FaBoxes, FaEnvelope, FaSms, FaUserCircle, FaSignOutAlt, FaThLarge, FaBuilding,
  FaUserShield, FaChartLine, FaCog, FaCar, FaUserTie, FaCity, FaTimes, FaBalanceScale, FaSearch,
  FaHistory, FaFileAlt,
} from "react-icons/fa";
import { useLocation, useNavigate } from "react-router-dom";
import { useDispatch, useSelector } from "react-redux";
import { selectCurrentUser, selectCurrentCompany } from "../../redux/selectors";
import { signOut } from "../../redux/apiCalls";
import { confirmLeave, dirtyPaths } from "../../utils/unsavedChanges";
import { getCompanyOperatingModeLabel, isSelfManagingLandlordCompany } from "../../utils/companyModules";
import { isModuleVisibleToUser } from "../../utils/moduleVisibility";
import { useTermPresetLabel, useTerm } from "../../hooks/useTerm";
import { WORKSPACE_IDS, getWorkspaceFromRoute } from "../../utils/workspaceRoutes";
import { getPageTitle, resolveRouteTitle } from "../../utils/tabRouteNames";
import { canOpenPage } from "../../utils/pageAccess";
import PAGE_INDEX from "../../utils/pageIndex.generated";

const PAGE_BY_PATH = new Map(PAGE_INDEX.map((p) => [p.path, p]));
const NO_TERMS = {};
const MAX_RESULTS = 12;
const MAX_RECENT = 6;
const RECENT_PREFIX = "milik-recent-pages:"; // per user and company; cleared at sign-out (sessionCleanup.js)

// Same names and order as the module dashboard.
const MODULES = [
  { id: "milik",        workspace: WORKSPACE_IDS.PROPERTY,       moduleKey: "propertyManagement", label: "Property Management", icon: FaCity,         to: "/dashboard" },
  { id: "accounts",     workspace: WORKSPACE_IDS.ACCOUNTS,       moduleKey: "accounts",           label: "Accounting",          icon: FaChartLine,    to: "/accounts/dashboard" },
  { id: "propertySale", workspace: WORKSPACE_IDS.PROPERTY_SALE,  moduleKey: "propertySale",       label: "Property Sales",      icon: FaBuilding,     to: "/sale/dashboard" },
  { id: "inventory",    workspace: WORKSPACE_IDS.INVENTORY,      moduleKey: "inventory",          label: "Inventory",           icon: FaBoxes,        to: "/inventory/dashboard" },
  { id: "carwash",      workspace: WORKSPACE_IDS.CARWASH,        moduleKey: "carwash",            label: "Car Wash",            icon: FaCar,          to: "/carwash/dashboard" },
  { id: "hr",           workspace: WORKSPACE_IDS.HUMAN_RESOURCE, moduleKey: "hr",                 label: "Human Resource",      icon: FaUserTie,      to: "/hr/dashboard" },
  { id: "clients",      workspace: WORKSPACE_IDS.CLIENTS,        moduleKey: "clients",            label: "Contract Management", icon: FaAddressBook,  to: "/clients/dashboard" },
  { id: "legal",        workspace: WORKSPACE_IDS.LEGAL,          moduleKey: "legal",              label: "Legal",               icon: FaBalanceScale, to: "/legal/dashboard" },
];
const OTHER_AREAS = {
  [WORKSPACE_IDS.SYSTEM_ADMIN]: "System Admin",
  [WORKSPACE_IDS.COMPANY_SETUP]: "Company Setup",
  [WORKSPACE_IDS.COMMUNICATIONS]: "Communications",
  [WORKSPACE_IDS.NEUTRAL]: "Account",
};
const SETTINGS = [
  { path: "/company-setup", label: "Company Setup", icon: FaBuilding },
  { path: "/settings", label: "Operational Settings", icon: FaCog },
  { path: "/system-setup/overview", label: "System Administration", icon: FaUserShield },
];
const COMMUNICATIONS = [
  { path: "/communications/sms", label: "SMS", icon: FaSms },
  { path: "/communications/email", label: "Email", icon: FaEnvelope },
];

const initials = (value = "") =>
  String(value || "").split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p.charAt(0).toUpperCase()).join("") || "M";

const readRecent = (key) => {
  try { const list = JSON.parse(localStorage.getItem(key) || "[]"); return Array.isArray(list) ? list : []; } catch { return []; }
};

const BUILD = import.meta.env.VITE_APP_BUILD;
const buildLabel = BUILD
  ? new Date(BUILD).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
  : "dev";

// Only the newest mounted menu answers Ctrl+K (the module picker and the app bar each have one).
const shortcutOwners = [];

// Search: every word must appear in the page's name or area; whole-word starts rank first.
const scoreMatch = (words, haystack, label) => {
  let score = 0;
  for (const w of words) {
    const at = haystack.indexOf(w);
    if (at < 0) return -1;
    score += at === 0 ? 3 : haystack[at - 1] === " " ? 2 : 1;
  }
  if (label.startsWith(words[0])) score += 3;
  return score;
};

const Row = ({ item, active, onHover }) => {
  const Icon = item.icon || FaFileAlt;
  return (
    <button
      type="button"
      role="menuitem"
      data-active={active || undefined}
      onMouseMove={onHover}
      onClick={item.onSelect}
      className={`flex h-[30px] w-full items-center gap-2.5 px-3 text-left text-[12px] transition-colors ${
        active ? "bg-[#0B3B2E]/[0.07] text-[#0B3B2E]" : "text-slate-700"
      }`}
    >
      <Icon className={`h-3 w-3 flex-shrink-0 ${item.current ? "text-[#F85A00]" : "text-[#0B3B2E]/70"}`} />
      <span className="min-w-0 flex-1 truncate font-semibold">{item.label}</span>
      {item.current && (
        <span className="flex-shrink-0 border border-[#F85A00]/40 px-1 text-[9px] font-bold uppercase tracking-wide text-[#F85A00]">Current</span>
      )}
      {item.area && <span className="flex-shrink-0 truncate text-[10px] text-slate-400">{item.area}</span>}
    </button>
  );
};

// Same group header as the property groups on the Tenants and Units lists (MilikTable groupBy).
const SectionLabel = ({ children, count }) => (
  <div className="px-3 pb-1 pt-2.5">
    <div className="flex items-center gap-2.5">
      <div className="h-4 w-1 shrink-0 rounded-full bg-[#F85A00]" />
      <span className="text-[11px] font-black uppercase tracking-widest text-slate-800">{children}</span>
      {count != null && (
        <span className="rounded-full border border-slate-200 bg-slate-100 px-2 py-0.5 text-[10px] font-bold tabular-nums text-slate-500">{count}</span>
      )}
    </div>
    <div className="mt-1.5 h-px bg-gradient-to-r from-[#F85A00]/50 via-orange-200/60 to-transparent" />
  </div>
);

const StartMenu = ({ variant = "floating" }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const dispatch = useDispatch();
  const currentUser = useSelector(selectCurrentUser);
  const currentCompany = useSelector(selectCurrentCompany);
  const terminology = useSelector((s) => s.companySettings?.companySettings?.terminology ?? NO_TERMS);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const anchorRef = useRef(null);
  const menuRef = useRef(null);
  const inputRef = useRef(null);
  const listRef = useRef(null);

  const company = currentCompany || currentUser?.company || null;
  const companyName = company?.companyName || "No active company";
  const companyLogo = company?.logo || "";
  const userName = [currentUser?.surname, currentUser?.otherNames].filter(Boolean).join(" ") || "Milik User";
  const userRole = currentUser?.role || "";
  const isLandlordMode = isSelfManagingLandlordCompany(company);
  const presetLabel = useTermPresetLabel();
  const saleModuleName = useTerm("saleModule");
  const modeLabel = presetLabel || getCompanyOperatingModeLabel(company?.companyMode);
  const isBar = variant !== "floating";
  const recentKey = currentUser?._id && company?._id ? `${RECENT_PREFIX}${currentUser._id}:${company._id}` : null;
  const currentWorkspace = getWorkspaceFromRoute(location.pathname);

  const modules = useMemo(() => (company ? MODULES : [])
    .filter((m) => isModuleVisibleToUser(currentUser, company, m.moduleKey))
    .map((m) => {
      if (m.id === "milik" && isLandlordMode) return { ...m, label: "MILIK Landlord" };
      if (m.id === "propertySale" && saleModuleName) return { ...m, label: saleModuleName };
      return m;
    }), [company, currentUser, isLandlordMode, saleModuleName]);

  const areaOf = useCallback((path) => {
    if (path.startsWith("/help/")) return "Help";
    if (path === "/users" || path.startsWith("/users/")) return "Company Setup";
    const ws = getWorkspaceFromRoute(path);
    return modules.find((m) => m.workspace === ws)?.label || OTHER_AREAS[ws] || "";
  }, [modules]);
  const titleOf = useCallback((path) => resolveRouteTitle(path, terminology) || getPageTitle(path), [terminology]);

  // Every page this user may open in this company, named in the company's words.
  const pages = useMemo(() => {
    if (!open || !currentUser) return [];
    return PAGE_INDEX.filter((p) => canOpenPage(p, currentUser, company)).map((p) => {
      const label = titleOf(p.path);
      const area = areaOf(p.path);
      return { path: p.path, label, area, haystack: `${label} ${area}`.toLowerCase(), labelLower: label.toLowerCase() };
    });
  }, [open, currentUser, company, titleOf, areaOf]);

  // Recent pages: remembered as you move around (pages in the index only).
  useEffect(() => {
    if (!recentKey || !PAGE_BY_PATH.has(location.pathname)) return;
    const list = readRecent(recentKey).filter((p) => p !== location.pathname);
    try { localStorage.setItem(recentKey, JSON.stringify([location.pathname, ...list].slice(0, MAX_RECENT))); } catch { /* storage full */ }
  }, [recentKey, location.pathname]);

  const close = useCallback(() => { setOpen(false); setQuery(""); setActiveIndex(0); }, []);
  const go = useCallback((path) => { close(); if (path !== location.pathname) navigate(path); }, [close, navigate, location.pathname]);

  const onSignOut = useCallback(async () => {
    close();
    if (!(await confirmLeave(dirtyPaths()))) return;
    dispatch(signOut());
  }, [close, dispatch]);

  // The rows on screen, as one list for the arrow keys.
  const sections = useMemo(() => {
    if (!open) return [];
    const toItem = (path, extra = {}) => ({ key: path, label: titleOf(path), area: areaOf(path), onSelect: () => go(path), ...extra });
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length) {
      const results = pages
        .map((p) => ({ p, score: scoreMatch(words, p.haystack, p.labelLower) }))
        .filter((r) => r.score >= 0)
        .sort((a, b) => b.score - a.score || a.p.label.localeCompare(b.p.label))
        .slice(0, MAX_RESULTS)
        .map(({ p }) => toItem(p.path));
      return [{ id: "results", label: results.length ? "Pages" : null, items: results }];
    }
    const allowed = new Set(pages.map((p) => p.path));
    const recent = recentKey ? readRecent(recentKey).filter((p) => allowed.has(p) && p !== location.pathname).slice(0, 5) : [];
    return [
      { id: "recent", label: "Recent", items: recent.map((p) => toItem(p, { icon: FaHistory })) },
      { id: "modules", label: "Modules", items: modules.map((m) => ({
        key: m.id, label: m.label, icon: m.icon, current: m.workspace === currentWorkspace, onSelect: () => go(m.to),
      })) },
      { id: "settings", label: "Setup & Admin", items: SETTINGS.filter((s) => allowed.has(s.path)).map((s) => ({ key: s.path, label: s.label, icon: s.icon, onSelect: () => go(s.path) })) },
      { id: "comms", label: "Communications", items: COMMUNICATIONS.filter((s) => allowed.has(s.path)).map((s) => ({ key: s.path, label: s.label, icon: s.icon, onSelect: () => go(s.path) })) },
    ].filter((s) => s.items.length);
  }, [open, query, pages, recentKey, modules, currentWorkspace, location.pathname, titleOf, areaOf, go]);

  const flat = useMemo(() => sections.flatMap((s) => s.items), [sections]);
  const safeIndex = Math.min(activeIndex, Math.max(flat.length - 1, 0));

  // Ctrl+K / Cmd+K opens the menu with the search ready, from anywhere in the app.
  useEffect(() => {
    const owner = {};
    shortcutOwners.push(owner);
    const onKey = (e) => {
      if (shortcutOwners[shortcutOwners.length - 1] !== owner) return;
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key?.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      shortcutOwners.splice(shortcutOwners.indexOf(owner), 1);
    };
  }, []);

  // Outside click, Back/Forward, and focus on the search when it opens.
  useEffect(() => {
    if (!open) return undefined;
    inputRef.current?.focus();
    const onDown = (e) => {
      if (menuRef.current?.contains(e.target) || anchorRef.current?.contains(e.target)) return;
      close();
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("popstate", close);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("popstate", close);
    };
  }, [open, close]);

  // keep the highlighted row in view
  useEffect(() => {
    listRef.current?.querySelector("[data-active]")?.scrollIntoView({ block: "nearest" });
  }, [safeIndex, open]);

  const onInputKey = (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setActiveIndex(flat.length ? (safeIndex + 1) % flat.length : 0); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActiveIndex(flat.length ? (safeIndex - 1 + flat.length) % flat.length : 0); }
    else if (e.key === "Enter") { e.preventDefault(); flat[safeIndex]?.onSelect(); }
    else if (e.key === "Escape") { e.preventDefault(); if (query) { setQuery(""); setActiveIndex(0); } else close(); }
  };

  const triggerBtn = (
    <button
      ref={anchorRef}
      type="button"
      onClick={() => (open ? close() : setOpen(true))}
      aria-haspopup="menu"
      aria-expanded={open}
      aria-label="Open menu (Ctrl+K)"
      title="Menu (Ctrl+K)"
      className={isBar
        ? `group flex h-full items-center gap-2 border-r border-white/10 px-3 text-white transition hover:bg-white/10 ${open ? "bg-white/15" : ""}`
        : "group flex items-center gap-2 rounded-2xl border border-emerald-100 bg-white/85 px-4 py-2 shadow-lg backdrop-blur-xl transition hover:shadow-xl active:scale-[0.98]"}
    >
      <span className={`flex items-center justify-center text-white ${isBar ? "h-[22px] w-[22px] bg-white/15 text-[11px]" : "h-8 w-8 rounded-lg bg-[#0B3B2E] text-sm shadow"}`}>
        <FaThLarge />
      </span>
      <span className={`font-black tracking-widest ${isBar ? "hidden text-[11px] sm:inline" : "text-[13px] text-slate-900"}`}>MENU</span>
    </button>
  );

  let rowIndex = -1;
  const menuPanel = open && (
    <div
      ref={menuRef}
      role="menu"
      className={`${isBar ? "absolute left-0 top-full mt-px" : "absolute bottom-[60px] left-1/2 -translate-x-1/2"} z-[130] flex max-h-[min(80vh,620px)] w-[min(96vw,560px)] flex-col border border-slate-200 bg-white shadow-[0_24px_48px_-12px_rgba(2,44,34,0.35)]`}
    >
      {/* who and where */}
      <div className="flex h-11 flex-shrink-0 items-center gap-2.5 bg-[#0B3B2E] px-3 text-white">
        <span className="flex h-7 w-7 flex-shrink-0 items-center justify-center overflow-hidden border border-white/20 bg-white">
          {companyLogo
            ? <img src={companyLogo} alt="" className="h-full w-full object-contain p-0.5" />
            : <span className="text-[10px] font-black text-[#0B3B2E]">{initials(companyName)}</span>}
        </span>
        <span className="min-w-0 flex-1 truncate text-[12px] font-black uppercase tracking-wide">
          {companyName}
          {modeLabel && <span className="font-semibold normal-case tracking-normal text-emerald-300"> · {modeLabel}</span>}
        </span>
        <span className="hidden flex-shrink-0 truncate text-[11px] text-white/80 sm:inline">
          <span className="font-bold text-white">{userName}</span>{userRole && ` · ${userRole}`}
        </span>
        <button type="button" onClick={close} aria-label="Close menu" className="flex h-7 w-7 flex-shrink-0 items-center justify-center text-white/70 hover:bg-white/10 hover:text-white">
          <FaTimes className="text-[11px]" />
        </button>
      </div>

      {/* search */}
      <div className="flex-shrink-0 border-b border-slate-200 p-2">
        <div className="flex h-8 items-center gap-2 border border-slate-300 px-2.5 focus-within:border-[#0B3B2E]">
          <FaSearch className="h-3 w-3 text-slate-400" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => { setQuery(e.target.value); setActiveIndex(0); }}
            onKeyDown={onInputKey}
            placeholder="Search pages: tenants, receipts, trial balance…"
            aria-label="Search pages"
            className="min-w-0 flex-1 bg-transparent text-[12px] text-slate-800 outline-none placeholder:text-slate-400"
          />
          <kbd className="hidden flex-shrink-0 border border-slate-200 px-1 text-[9px] font-semibold text-slate-400 sm:inline">Ctrl K</kbd>
        </div>
      </div>

      {/* rows */}
      <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto pb-1">
        {flat.length === 0 && (
          <div className="px-3 py-6 text-center text-[11px] text-slate-400">
            {query ? `No page matches “${query}”.` : "No modules are enabled for this company."}
          </div>
        )}
        {sections.map((section) => (
          <div key={section.id}>
            {section.label && <SectionLabel count={section.items.length}>{section.label}</SectionLabel>}
            {section.items.map((item) => {
              rowIndex += 1;
              const index = rowIndex;
              return <Row key={item.key} item={item} active={index === safeIndex} onHover={() => setActiveIndex(index)} />;
            })}
          </div>
        ))}
      </div>

      {/* account */}
      <div className="flex h-9 flex-shrink-0 items-center gap-3 border-t border-slate-200 bg-slate-50 px-3 text-[11px]">
        <button type="button" onClick={() => go("/my-account")} className="flex items-center gap-1.5 font-semibold text-slate-700 hover:text-[#0B3B2E]">
          <FaUserCircle className="h-3 w-3" /> My Account
        </button>
        <span className="text-[10px] text-slate-400" title="The version of Milik you are running">Version {buildLabel}</span>
        <span className="flex-1" />
        <span className="hidden text-[10px] text-slate-400 sm:inline">↑↓ move · Enter open · Esc close</span>
        <button type="button" onClick={onSignOut} className="flex items-center gap-1.5 font-bold text-rose-700 hover:text-rose-800">
          <FaSignOutAlt className="h-3 w-3" /> Sign out
        </button>
      </div>
    </div>
  );

  return (
    <div className={isBar ? "relative z-[120] flex min-h-[34px] items-center border-r border-white/10" : "fixed bottom-4 left-1/2 z-[120] -translate-x-1/2 sm:bottom-12"}>
      {triggerBtn}
      {menuPanel}
    </div>
  );
};

export default StartMenu;
