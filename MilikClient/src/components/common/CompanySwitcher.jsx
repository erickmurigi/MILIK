import React, { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  FaBuilding, FaCheckCircle, FaChevronDown, FaChevronRight,
  FaLock, FaSearch, FaSync, FaTimes,
} from "react-icons/fa";
import { useQueryClient } from "@tanstack/react-query";
import { useDispatch, useSelector } from "react-redux";
import { useNavigate } from "react-router-dom";
import { selectCurrentUser, selectCurrentCompany } from "../../redux/selectors";
import { toast } from "react-toastify";
import { clearAllTabCache } from "../../hooks/useTabState";
import { getAccessibleCompanies, switchCompany } from "../../redux/apiCalls";
import { setCurrentCompany } from "../../redux/companiesRedux";
import { getCompanyOperatingModeLabel } from "../../utils/companyModules";
import { useTermPresetLabel } from "../../hooks/useTerm";

const initials = (value = "") =>
  String(value || "")
    .split(/\s+/).filter(Boolean).slice(0, 2)
    .map((p) => p.charAt(0).toUpperCase()).join("") || "M";

/**
 * Standalone company switcher: a trigger (company name + chevron, styled per `variant`)
 * plus the switch-company dialog — portalled, so a header can't clip it. Same switch logic
 * StartMenu's "Switch Company" tile used to own; this is now the one dedicated place for it.
 */
const CompanySwitcher = ({ variant = "navbar" }) => {
  const dispatch    = useDispatch();
  const navigate    = useNavigate();
  const queryClient = useQueryClient();
  const currentUser    = useSelector(selectCurrentUser);
  const currentCompany = useSelector(selectCurrentCompany);
  const isCompanySwitching = useSelector((state) => state.company?.isSwitching);

  const [showModal, setShowModal]               = useState(false);
  const [companies, setCompanies]               = useState([]);
  const [loadingCompanies, setLoadingCompanies] = useState(false);
  const [switchingId, setSwitchingId]           = useState(null);
  const [search, setSearch]                     = useState("");

  const activeCompanyCtx = currentCompany || currentUser?.company || null;
  const companyName      = activeCompanyCtx?.companyName || "No active company";
  const operatingMode    = getCompanyOperatingModeLabel(activeCompanyCtx?.companyMode);
  const presetLabel      = useTermPresetLabel();

  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") setShowModal(false); };
    if (showModal) window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showModal]);

  const openSwitchCompany = useCallback(async ({ forceRefresh = false } = {}) => {
    setSearch("");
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

  const filteredCompanies = useMemo(() => {
    const activeId = String(currentCompany?._id || currentUser?.company?._id || "");
    const list = companies.slice();
    list.sort((a, b) => {
      const aA = String(a?._id || "") === activeId ? 1 : 0;
      const bA = String(b?._id || "") === activeId ? 1 : 0;
      if (aA !== bA) return bA - aA;
      return String(a?.companyName || "").localeCompare(String(b?.companyName || ""));
    });
    const term = search.trim().toLowerCase();
    if (!term) return list;
    return list.filter((c) =>
      [c?.companyName, c?.companyCode, c?.town, c?.country].filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(term))
    );
  }, [companies, currentCompany?._id, currentUser?.company?._id, search]);

  const handleSwitchCompany = useCallback(async (company) => {
    if (!company?._id) return;
    const activeId = String(currentCompany?._id || currentUser?.company?._id || "");
    if (String(company._id) === activeId) {
      setShowModal(false);
      navigate("/moduleDashboard", { replace: true });
      return;
    }
    if (isCompanySwitching || switchingId) return;

    const prevCompany = currentCompany || null;

    dispatch(setCurrentCompany(company));
    clearAllTabCache();
    queryClient.clear();
    setSwitchingId(company._id);
    setShowModal(false);
    navigate("/moduleDashboard", { replace: true });

    try {
      await dispatch(switchCompany(company._id));
    } catch (err) {
      if (prevCompany) {
        dispatch(setCurrentCompany(prevCompany));
        queryClient.clear();
      }
      toast.error(err?.response?.data?.message || err?.message || "Failed to switch company");
    } finally {
      setSwitchingId(null);
    }
  }, [currentCompany, currentUser?.company?._id, isCompanySwitching, switchingId, dispatch, navigate, queryClient]);

  const isBusy = isCompanySwitching;

  const trigger = variant === "corner" ? (
    <button
      type="button"
      onClick={() => openSwitchCompany()}
      className="group flex min-w-0 flex-col items-start leading-tight"
      title="Switch company"
    >
      <span className="flex items-center gap-1.5">
        <span className="truncate text-sm font-black uppercase tracking-wide">{companyName}</span>
        <FaChevronDown className="text-[9px] text-white/50 transition group-hover:text-white/90" />
      </span>
      {(presetLabel || operatingMode) && (
        <span className="truncate text-[11px] font-bold uppercase tracking-wider text-emerald-200">{presetLabel || operatingMode}</span>
      )}
    </button>
  ) : (
    <button
      type="button"
      onClick={() => openSwitchCompany()}
      className="group flex min-w-0 items-center gap-1.5"
      title="Switch company"
    >
      <h1 className="truncate text-[12px] font-bold leading-none tracking-tight text-white sm:text-[13px]">
        {companyName}
      </h1>
      <FaChevronDown className="flex-shrink-0 text-[9px] text-white/50 transition group-hover:text-white/90" />
    </button>
  );

  return (
    <>
      {trigger}

      {showModal && createPortal(
        <div
          className="fixed inset-0 z-[140] flex items-start justify-center overflow-y-auto bg-slate-950/45 px-4 py-10 backdrop-blur-[2px] sm:items-center"
          onClick={(e) => { if (e.target === e.currentTarget) setShowModal(false); }}
        >
          <div className="flex max-h-[80vh] w-full max-w-[460px] flex-col overflow-hidden border border-slate-200 bg-white shadow-2xl">
            <div className="flex flex-shrink-0 items-center justify-between gap-3 bg-[#0B3B2E] px-4 py-3 text-white">
              <h2 className="text-sm font-black uppercase tracking-wide">Switch company</h2>
              <div className="flex items-center gap-1.5">
                <span className="px-2 py-1 text-[10px] font-bold tabular-nums text-white/70">
                  {filteredCompanies.length} / {companies.length}
                </span>
                <button
                  type="button"
                  onClick={() => openSwitchCompany({ forceRefresh: true })}
                  disabled={loadingCompanies}
                  title="Refresh list"
                  aria-label="Refresh list"
                  className="flex h-7 w-7 items-center justify-center text-white/70 transition hover:bg-white/10 hover:text-white disabled:opacity-40"
                >
                  <FaSync className={`text-[10px] ${loadingCompanies ? "animate-spin" : ""}`} />
                </button>
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  aria-label="Close"
                  className="flex h-7 w-7 items-center justify-center text-white/70 transition hover:bg-white/10 hover:text-white"
                >
                  <FaTimes className="text-[11px]" />
                </button>
              </div>
            </div>

            <div className="flex-shrink-0 border-b border-slate-200 p-3">
              <div className="relative">
                <FaSearch className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[10px] text-slate-400" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search by name, code or town"
                  autoFocus
                  className="w-full border border-slate-300 py-2 pl-8 pr-3 text-xs shadow-sm outline-none transition focus:border-[#0B3B2E] focus:ring-2 focus:ring-[#0B3B2E]/10"
                />
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto">
              {loadingCompanies ? (
                <div className="flex flex-col items-center justify-center gap-3 py-14">
                  <div className="h-7 w-7 animate-spin rounded-full border-2 border-slate-100 border-t-[#0B3B2E]" />
                  <span className="text-[11px] text-slate-400">Loading companies…</span>
                </div>
              ) : filteredCompanies.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2 py-14">
                  <FaBuilding className="text-2xl text-slate-200" />
                  <div className="text-[12px] font-semibold text-slate-400">No companies found</div>
                  {search && <div className="text-[11px] text-slate-400">Try a different search term</div>}
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {filteredCompanies.map((company) => {
                    const activeId    = String(currentCompany?._id || currentUser?.company?._id || "");
                    const active      = String(company?._id) === activeId;
                    const isLocked    = Boolean(company?.locked);
                    const isSwitching = switchingId === company._id;
                    const clickable   = !isBusy && !isLocked && !switchingId;
                    const modCount    = Array.isArray(company?.enabledModules) ? company.enabledModules.length : 0;
                    const modeLabel   = getCompanyOperatingModeLabel(company?.companyMode);
                    const meta        = [company?.companyCode, company?.town].filter(Boolean).join(" · ");
                    return (
                      <button
                        key={company._id}
                        type="button"
                        onClick={() => clickable && handleSwitchCompany(company)}
                        disabled={!clickable}
                        className={[
                          "group relative flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors",
                          active ? "bg-[#0B3B2E]/[0.04]" : isLocked ? "cursor-not-allowed opacity-50" : "cursor-pointer hover:bg-slate-50",
                        ].join(" ")}
                      >
                        {active && <span className="absolute inset-y-0 left-0 w-[3px] bg-[#FF8C00]" />}

                        <div className={`relative flex h-9 w-9 flex-shrink-0 items-center justify-center overflow-hidden border text-[11px] font-black ${
                          active ? "border-[#0B3B2E] bg-[#0B3B2E] text-white" : "border-slate-200 bg-slate-100 text-slate-600"
                        }`}>
                          {company?.logo
                            ? <img src={company.logo} alt={company.companyName} className="h-full w-full object-contain p-0.5" />
                            : <span>{initials(company?.companyName)}</span>}
                          {isLocked && (
                            <div className="absolute inset-0 flex items-center justify-center bg-slate-900/55">
                              <FaLock className="text-[8px] text-white" />
                            </div>
                          )}
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className={`truncate text-[12px] font-bold leading-none ${active ? "text-[#0B3B2E]" : "text-slate-900"}`}>
                              {company?.companyName}
                            </span>
                            {active && (
                              <span className="inline-flex items-center gap-1 bg-emerald-100 px-1.5 py-0.5 text-[9px] font-black uppercase leading-none tracking-wide text-emerald-700">
                                <FaCheckCircle className="text-[7px]" /> Active
                              </span>
                            )}
                            {isLocked && (
                              <span className="inline-flex items-center gap-1 bg-rose-100 px-1.5 py-0.5 text-[9px] font-black uppercase leading-none tracking-wide text-rose-700">
                                <FaLock className="text-[7px]" /> Locked
                              </span>
                            )}
                          </div>
                          <div className="mt-1 flex items-center gap-1.5 overflow-hidden">
                            {meta && <span className="shrink-0 text-[10px] text-slate-400">{meta}</span>}
                            {meta && <span className="h-2.5 w-px flex-shrink-0 bg-slate-200" />}
                            <span className="shrink-0 bg-slate-100 px-1 py-px text-[9px] font-bold uppercase tracking-wide text-slate-500">
                              {active ? (presetLabel || modeLabel) : modeLabel}
                            </span>
                            {modCount > 0 && (
                              <span className="shrink-0 bg-slate-100 px-1 py-px text-[9px] text-slate-400">
                                {modCount} module{modCount !== 1 ? "s" : ""}
                              </span>
                            )}
                          </div>
                        </div>

                        {isSwitching ? (
                          <div className="h-3.5 w-3.5 flex-shrink-0 animate-spin rounded-full border-2 border-slate-200 border-t-[#0B3B2E]" />
                        ) : (
                          !isLocked && <FaChevronRight className={`flex-shrink-0 text-[9px] transition-colors ${active ? "text-[#0B3B2E]" : "text-slate-300 group-hover:text-slate-500"}`} />
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="flex flex-shrink-0 items-center justify-between border-t border-slate-200 bg-slate-50 px-4 py-2.5">
              <div className="text-[10px] text-slate-400">
                Active: <span className="font-bold text-slate-700">{companyName}</span>
              </div>
              {isBusy
                ? <span className="text-[10px] font-semibold text-[#0B3B2E]">Switching workspace…</span>
                : (
                  <button
                    type="button"
                    onClick={() => setShowModal(false)}
                    className="border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-100"
                  >
                    Cancel
                  </button>
                )}
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  );
};

export default CompanySwitcher;
