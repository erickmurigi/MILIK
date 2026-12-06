import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FaBuilding, FaChevronDown, FaLock, FaSearch, FaSync, FaTimes } from "react-icons/fa";
import { useQueryClient } from "@tanstack/react-query";
import { useDispatch, useSelector } from "react-redux";
import { useNavigate } from "react-router-dom";
import { toast } from "react-toastify";
import { selectCurrentUser, selectCurrentCompany } from "../../redux/selectors";
import { getAccessibleCompanies, switchCompany } from "../../redux/apiCalls";
import { setCurrentCompany } from "../../redux/companiesRedux";
import { getCompanyOperatingModeLabel } from "../../utils/companyModules";
import { companyLandingRoute } from "../../utils/workspaceTabsStore";
import { preloadRoute } from "../../utils/routePreloader";
import { confirmLeave, dirtyPaths } from "../../utils/unsavedChanges";
import { useTermPresetLabel } from "../../hooks/useTerm";

const initials = (value = "") =>
  String(value || "").split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p.charAt(0).toUpperCase()).join("") || "M";

// "NAIROBI" / "nairobi" → "Nairobi"
const titleCase = (value = "") => String(value || "").toLowerCase().replace(/(^|[\s\-/])(\p{L})/gu, (m, sep, ch) => sep + ch.toUpperCase());

// ── recent companies (per user, this browser) ─────────────────────────────────
const RECENT_LIMIT = 3;
const recentKey = (userId) => `milik-recent-companies:${userId || "anon"}`;
const readRecent = (userId) => {
  try { return JSON.parse(localStorage.getItem(recentKey(userId)) || "[]"); } catch { return []; }
};
const pushRecent = (userId, companyId) => {
  try {
    const next = [String(companyId), ...readRecent(userId).filter((id) => id !== String(companyId))].slice(0, RECENT_LIMIT + 1);
    localStorage.setItem(recentKey(userId), JSON.stringify(next));
  } catch { /* storage blocked: recents are a nicety */ }
};

// Locked companies, and licences suspended for non-payment, stay out of the list unless asked for.
const isHiddenByDefault = (c) => Boolean(c?.locked) || c?.licence?.status === "suspended";

const Tag = ({ tone = "slate", children, title }) => {
  const tones = {
    slate: "border-slate-200 bg-slate-50 text-slate-600",
    green: "border-emerald-200 bg-emerald-50 text-emerald-700",
    amber: "border-amber-200 bg-amber-50 text-amber-700",
    red: "border-rose-200 bg-rose-50 text-rose-700",
  };
  return <span title={title} className={`shrink-0 border px-1 py-px text-[9px] font-bold uppercase tracking-wide ${tones[tone]}`}>{children}</span>;
};

/**
 * Standalone company switcher: a trigger (company name + chevron, styled per `variant`)
 * plus the switch-company dialog — portalled, so a header can't clip it.
 */
const CompanySwitcher = ({ variant = "navbar" }) => {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const currentUser = useSelector(selectCurrentUser);
  const currentCompany = useSelector(selectCurrentCompany);
  const isCompanySwitching = useSelector((state) => state.company?.isSwitching);
  const isMilikAdmin = Boolean(currentUser?.isSystemAdmin || currentUser?.superAdminAccess);
  const userId = String(currentUser?._id || currentUser?.id || "");

  const [showModal, setShowModal] = useState(false);
  const [companies, setCompanies] = useState([]);
  const [loadingCompanies, setLoadingCompanies] = useState(false);
  const [switchingId, setSwitchingId] = useState(null);
  const [search, setSearch] = useState("");
  const [showHidden, setShowHidden] = useState(false);
  const [cursor, setCursor] = useState(0);
  const listRef = useRef(null);

  const activeCompanyCtx = currentCompany || currentUser?.company || null;
  const activeId = String(activeCompanyCtx?._id || "");
  const companyName = activeCompanyCtx?.companyName || "No active company";
  const operatingMode = getCompanyOperatingModeLabel(activeCompanyCtx?.companyMode);
  const presetLabel = useTermPresetLabel();

  const openSwitchCompany = useCallback(async ({ forceRefresh = false } = {}) => {
    setSearch("");
    setCursor(0);
    setShowModal(true);
    setLoadingCompanies(true);
    try {
      const items = await getAccessibleCompanies({ forceRefresh });
      setCompanies(Array.isArray(items) ? items : []);
    } catch (err) {
      setCompanies([]);
      toast.error(err?.response?.data?.message || err?.message || "Failed to load companies");
    } finally {
      setLoadingCompanies(false);
    }
  }, []);

  // Active first, then recent, then A–Z; locked/suspended only when ticked. One flat list keeps the
  // keyboard cursor simple; `group` labels the section headers.
  const { rows, hiddenCount } = useMemo(() => {
    const term = search.trim().toLowerCase();
    const recent = readRecent(userId).filter((id) => id !== activeId).slice(0, RECENT_LIMIT);
    const matches = (c) => !term || [c?.companyName, c?.companyCode, c?.town, c?.country, getCompanyOperatingModeLabel(c?.companyMode)]
      .filter(Boolean).some((v) => String(v).toLowerCase().includes(term));
    let hidden = 0;
    const visible = companies.filter((c) => {
      if (!matches(c)) return false;
      if (String(c._id) !== activeId && isHiddenByDefault(c) && !showHidden) { hidden += 1; return false; }
      return true;
    });
    const byName = (a, b) => String(a?.companyName || "").localeCompare(String(b?.companyName || ""));
    const active = visible.filter((c) => String(c._id) === activeId);
    const recentRows = term ? [] : recent.map((id) => visible.find((c) => String(c._id) === id)).filter(Boolean);
    const taken = new Set([...active, ...recentRows].map((c) => String(c._id)));
    const rest = visible.filter((c) => !taken.has(String(c._id))).sort(byName);
    return {
      rows: [
        ...active.map((c) => ({ c, group: "Current" })),
        ...recentRows.map((c) => ({ c, group: "Recent" })),
        ...rest.map((c) => ({ c, group: recentRows.length || active.length ? "All companies" : "" })),
      ],
      hiddenCount: hidden,
    };
  }, [companies, search, showHidden, activeId, userId]);

  // Milik admins may open a locked company (to sort it out); everyone else can't.
  const canOpen = useCallback((c) => !switchingId && !isCompanySwitching && (!c?.locked || isMilikAdmin), [switchingId, isCompanySwitching, isMilikAdmin]);

  useEffect(() => { setCursor(0); }, [search, showHidden]);
  useEffect(() => {
    listRef.current?.querySelector(`[data-row="${cursor}"]`)?.scrollIntoView({ block: "nearest" });
  }, [cursor]);

  const handleSwitchCompany = useCallback(async (company) => {
    if (!company?._id) return;
    setShowModal(false);
    if (String(company._id) === activeId) return;
    if (isCompanySwitching || switchingId) return;
    if (!(await confirmLeave(dirtyPaths()))) return;

    const prevCompany = currentCompany || null;
    // Back on the tab that was active in that company when you left it, else its module dashboard.
    // Each company keeps its own tabs and remembered filters (workspaceTabsStore / useTabState), so
    // nothing is wiped here; server data is refetched for the new company.
    const route = companyLandingRoute(currentUser, company);
    pushRecent(userId, activeId);

    dispatch(setCurrentCompany(company));
    queryClient.clear();
    setSwitchingId(company._id);
    navigate(route, { replace: true });

    try {
      await dispatch(switchCompany(company._id));
    } catch (err) {
      if (prevCompany) {
        dispatch(setCurrentCompany(prevCompany));
        queryClient.clear();
        navigate(companyLandingRoute(currentUser, prevCompany), { replace: true });
      }
      toast.error(err?.response?.data?.message || err?.message || "Failed to switch company");
    } finally {
      setSwitchingId(null);
    }
  }, [activeId, currentCompany, currentUser, isCompanySwitching, switchingId, userId, dispatch, navigate, queryClient]);

  const onKeyDown = (e) => {
    if (e.key === "Escape") { setShowModal(false); return; }
    if (!rows.length) return;
    if (e.key === "ArrowDown") { e.preventDefault(); setCursor((i) => Math.min(i + 1, rows.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setCursor((i) => Math.max(i - 1, 0)); }
    else if (e.key === "Enter") {
      e.preventDefault();
      const target = rows[cursor]?.c;
      if (target && canOpen(target)) handleSwitchCompany(target);
    }
  };

  const trigger = variant === "corner" ? (
    <button type="button" onClick={() => openSwitchCompany()} className="group flex min-w-0 flex-col items-start leading-tight" title="Switch company">
      <span className="flex items-center gap-1.5">
        <span className="truncate text-sm font-black uppercase tracking-wide">{companyName}</span>
        <FaChevronDown className="text-[9px] text-white/50 transition group-hover:text-white/90" />
      </span>
      {(presetLabel || operatingMode) && (
        <span className="truncate text-[11px] font-bold uppercase tracking-wider text-emerald-200">{presetLabel || operatingMode}</span>
      )}
    </button>
  ) : (
    <button type="button" onClick={() => openSwitchCompany()} className="group flex min-w-0 items-center gap-1.5" title="Switch company">
      <h1 className="truncate text-[12px] font-bold leading-none tracking-tight text-white sm:text-[13px]">{companyName}</h1>
      <FaChevronDown className="flex-shrink-0 text-[9px] text-white/50 transition group-hover:text-white/90" />
    </button>
  );

  return (
    <>
      {trigger}

      {showModal && createPortal(
        <div
          className="fixed inset-0 z-[140] flex items-start justify-center overflow-y-auto bg-slate-950/45 px-4 py-10 sm:items-center"
          onClick={(e) => { if (e.target === e.currentTarget) setShowModal(false); }}
          onKeyDown={onKeyDown}
        >
          <div className="flex max-h-[80vh] w-full max-w-[620px] flex-col overflow-hidden border border-slate-200 bg-white shadow-2xl">
            <div className="flex shrink-0 items-center justify-between border-b border-slate-200 bg-slate-50 px-3 py-1.5">
              <h2 className="text-[11px] font-black uppercase tracking-wide text-slate-800">Switch company</h2>
              <div className="flex items-center gap-0.5">
                <button type="button" onClick={() => openSwitchCompany({ forceRefresh: true })} disabled={loadingCompanies} title="Refresh list" className="p-1 text-slate-500 hover:bg-slate-200 hover:text-slate-900 disabled:opacity-40">
                  <FaSync size={10} className={loadingCompanies ? "animate-spin" : ""} />
                </button>
                <button type="button" onClick={() => setShowModal(false)} title="Close (Esc)" className="p-1 text-slate-500 hover:bg-slate-200 hover:text-slate-900">
                  <FaTimes size={11} />
                </button>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2 border-b border-slate-200 px-3 py-2">
              <div className="relative flex-1">
                <FaSearch size={9} className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search name, code, town or type — ↑ ↓ to move, Enter to open"
                  autoFocus
                  className="h-7 w-full border border-slate-300 bg-white pl-6 pr-2 text-xs text-slate-900 outline-none placeholder:text-slate-400 focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20"
                />
              </div>
              {(hiddenCount > 0 || showHidden) && (
                <label className="flex shrink-0 cursor-pointer items-center gap-1.5 text-[11px] font-semibold text-slate-600" title="Companies that are locked, or whose Milik licence is suspended">
                  <input type="checkbox" checked={showHidden} onChange={(e) => setShowHidden(e.target.checked)} className="h-3.5 w-3.5 accent-[#0B3B2E]" />
                  Show locked{hiddenCount > 0 ? ` (${hiddenCount})` : ""}
                </label>
              )}
              {search.trim() && <span className="shrink-0 text-[10px] font-semibold tabular-nums text-slate-500">{rows.length} of {companies.length}</span>}
            </div>

            <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto">
              {loadingCompanies ? (
                <div className="flex items-center justify-center gap-2 py-10 text-[11px] text-slate-400">
                  <FaSync className="animate-spin" size={10} /> Loading companies…
                </div>
              ) : rows.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-1.5 py-10 text-[11px] text-slate-400">
                  <FaBuilding className="text-xl text-slate-200" />
                  {search ? "No company matches that search" : "No companies to show"}
                </div>
              ) : rows.map(({ c, group }, i) => {
                const active = String(c._id) === activeId;
                const openable = canOpen(c);
                const status = c?.licence?.status;
                const modCount = Array.isArray(c?.enabledModules) ? c.enabledModules.length : 0;
                const meta = [c?.companyCode ? String(c.companyCode).toUpperCase() : "", titleCase(c?.town)].filter(Boolean).join(" · ");
                const showHeader = group && group !== rows[i - 1]?.group;
                return (
                  <React.Fragment key={c._id}>
                    {showHeader && (
                      <div className="sticky top-0 z-[1] border-b border-slate-200 bg-slate-50 px-3 py-0.5 text-[9px] font-black uppercase tracking-widest text-slate-500">{group}</div>
                    )}
                    <button
                      type="button"
                      data-row={i}
                      onClick={() => openable && handleSwitchCompany(c)}
                      onMouseEnter={() => { setCursor(i); if (openable && !active) preloadRoute(companyLandingRoute(currentUser, c)); }}
                      disabled={!openable && !active}
                      className={[
                        "relative flex w-full items-center gap-2 border-b border-gray-100 px-3 py-1.5 text-left text-[11px] transition-colors",
                        i === cursor ? "bg-[#EBF5EF]" : active ? "bg-[#0B3B2E]/[0.03]" : "",
                        !openable && !active ? "cursor-not-allowed opacity-50" : "cursor-pointer",
                      ].join(" ")}
                    >
                      {active && <span className="absolute inset-y-0 left-0 w-[3px] bg-[#0B3B2E]" />}
                      <span className={`flex h-5 w-5 shrink-0 items-center justify-center overflow-hidden border text-[8px] font-black ${active ? "border-[#0B3B2E] bg-[#0B3B2E] text-white" : "border-slate-200 bg-slate-100 text-slate-600"}`}>
                        {c?.logo ? <img src={c.logo} alt="" className="h-full w-full object-contain" /> : initials(c?.companyName)}
                      </span>
                      <span className="truncate font-bold uppercase text-slate-900">{c?.companyName}</span>
                      {meta && <span className="shrink-0 truncate text-slate-500">· {meta}</span>}
                      <span className="ml-auto flex shrink-0 items-center gap-1">
                        <Tag>{active ? (presetLabel || getCompanyOperatingModeLabel(c?.companyMode)) : getCompanyOperatingModeLabel(c?.companyMode)}</Tag>
                        {modCount > 0 && <span className="text-[10px] tabular-nums text-slate-400" title={(c.enabledModules || []).join(", ")}>{modCount} mod</span>}
                        {active && <Tag tone="green">Current</Tag>}
                        {c?.locked && <Tag tone="red"><FaLock size={7} className="mr-0.5 inline" />Locked</Tag>}
                        {isMilikAdmin && status === "grace" && <Tag tone="amber" title="An invoice is overdue but still within the grace days">Grace</Tag>}
                        {isMilikAdmin && status === "suspended" && !c?.locked && <Tag tone="red" title="Licence suspended for non-payment">Suspended</Tag>}
                        {switchingId === c._id && <FaSync size={9} className="animate-spin text-[#0B3B2E]" />}
                      </span>
                    </button>
                  </React.Fragment>
                );
              })}
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  );
};

export default CompanySwitcher;
