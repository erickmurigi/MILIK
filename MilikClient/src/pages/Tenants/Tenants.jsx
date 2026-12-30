import React, { useMemo, useState, useEffect, useRef, useCallback } from "react";
import { useDispatch, useSelector } from "react-redux";
import {
  selectCurrentUser,
  selectCurrentCompany,
  selectAllProperties,
  selectAllUnits,
  selectAllLeases,
} from "../../redux/selectors";
import { useNavigate, useLocation } from "react-router-dom";
import { useEntityCache } from "../../hooks/useEntityCache";
import DashboardLayout from "../../components/Layout/DashboardLayout";
import ListToolbar from "../../components/common/ListToolbar";
import { useTerm } from "../../hooks/useTerm";
import {
  FaPlus,
  FaCheck,
  FaSearch,
  FaChevronDown,
  FaFileExport,
  FaRedoAlt,
  FaEdit,
  FaEllipsisV,
  FaFileInvoiceDollar,
  FaUserEdit,
  FaBolt,
  FaChartLine,
  FaMoneyBillWave,
  FaTrash,
  FaPrint,
  FaSms,
  FaExchangeAlt,
  FaUndoAlt,
  FaUserSlash,
  FaTimes,
  FaHandshake,
} from "react-icons/fa";
import { toast } from "react-toastify";
import { batchDeleteTenants, updateTenant } from "../../redux/tenantsRedux";
import { fetchCompanySettings, selectCompanySettings } from "../../redux/companySettingsRedux";
import { getUnits } from "../../redux/unitRedux";
import { getProperties } from "../../redux/propertyRedux";
import ImportModal from "../../components/Modals/ImportModal";
import CommunicationComposerModal from "../../components/Communications/CommunicationComposerModal";
import {
  downloadTenantsTemplate,
  exportTenantsToExcel,
  parseTenantsExcel,
} from "../../utils/excelTemplates";
import { adminRequests } from "../../utils/requestMethods";
import { printTabularList } from "../../utils/printList";
import { fetchAllPages } from "../../utils/fetchAllPages";
import { createTenantInvoice, getLeases, chargeTenantUtilitiesNow } from "../../redux/apiCalls";
import { hasCompanyPermission } from "../../utils/permissions";
import { normalizeUppercaseInput, toListingCaps } from "../../utils/listingPageUtils";
import { fmtDate } from "../../utils/dates";
import { useTabState, useArrivalFilters } from "../../hooks/useTabState";
import AppSelect from "../../components/common/AppSelect";
import CurrencyInput from "../../components/common/CurrencyInput";
import Spinner from "../../components/common/Spinner";
import MilikTable from "../../components/common/MilikTable";
import PaginationBar from "../../components/PaginationBar";
import DepositSettlementModal from "./DepositSettlementModal";
import TextArea from "../../components/common/TextArea";

const MILIK_GREEN = "bg-[#0B3B2E]";
const MILIK_ORANGE = "bg-[#F85A00]";
const DEFAULT_PAGE_SIZE = 50;

// The listing keeps its own rows, keyed by the exact query that produced them. It used to render
// the shared Redux tenant list, which other pages and the other listing tab (active vs terminated)
// overwrite with different queries — so a visit briefly showed someone else's rows (terminated mixed
// into active) until its own fetch landed, or kept them when that other fetch landed last.
// Module-level so revisiting a tab repaints its last result for the same query instantly.
const tenantListCache = new Map();
const TENANT_LIST_CACHE_LIMIT = 20;
const tenantListRows = (body) => (Array.isArray(body) ? body : Array.isArray(body?.data) ? body.data : Array.isArray(body?.tenants) ? body.tenants : []);
const fmtKES = (n) => Number(n || 0).toLocaleString("en-KE");

const normalizeId = (value) => {
  if (!value) return "";
  if (typeof value === "string") return value;
  if (typeof value === "object" && value._id) return String(value._id);
  return String(value);
};

const isActiveInvoice = (invoice) => {
  const status = String(invoice?.status || "").toLowerCase();
  return status !== "cancelled" && status !== "reversed";
};

const getTenantUnitLabel = (tenant = {}) => {
  const primary = tenant?.unit?.unitNumber || tenant?.unit?.unitName || tenant?.unit?.name || tenant?.unitNumber || "";
  const additional = Array.isArray(tenant?.additionalUnits)
    ? tenant.additionalUnits
        .map((unit) => unit?.unitNumber || unit?.unitName || unit?.name || "")
        .filter(Boolean)
    : [];
  const labels = [primary, ...additional].filter(Boolean);
  return labels.length ? labels.join(", ") : "-";
};

const computeOperationalStatus = ({ tenant }) => {
  const currentStatus = String(tenant?.status || "active").toLowerCase();

  if (["terminated", "moved_out"].includes(currentStatus)) {
    return "terminated";
  }

  if (["inactive", "evicted"].includes(currentStatus)) {
    return currentStatus;
  }

  return "active";
};

const EXPIRY_WARNING_DAYS = 30;
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

const getDaysUntil = (value) => {
  if (!value) return null;
  const targetDate = new Date(value);
  if (Number.isNaN(targetDate.getTime())) return null;

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  targetDate.setHours(0, 0, 0, 0);

  return Math.ceil((targetDate.getTime() - today.getTime()) / ONE_DAY_MS);
};

const formatWarningDate = (value) => {
  if (!value) return "";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? "" : parsed.toLocaleDateString();
};

const buildExpiryWarning = ({ tenant = {}, lease = null } = {}) => {
  const messages = [];
  const normalizedLeaseType = String(lease?.leaseType || tenant?.leaseType || "").toLowerCase();
  const normalizedLeaseStatus = String(lease?.status || "active").toLowerCase();

  const leaseEndDate = lease?.endDate || null;
  const leaseDaysRemaining = getDaysUntil(leaseEndDate);
  const hasLeaseWarning =
    normalizedLeaseType === "fixed" &&
    normalizedLeaseStatus === "active" &&
    leaseDaysRemaining !== null &&
    leaseDaysRemaining <= EXPIRY_WARNING_DAYS;

  if (hasLeaseWarning) {
    if (leaseDaysRemaining < 0) {
      messages.push(`Lease expired ${Math.abs(leaseDaysRemaining)} day${Math.abs(leaseDaysRemaining) === 1 ? "" : "s"} ago (${formatWarningDate(leaseEndDate)})`);
    } else {
      messages.push(`Lease expires in ${leaseDaysRemaining} day${leaseDaysRemaining === 1 ? "" : "s"} (${formatWarningDate(leaseEndDate)})`);
    }
  }

  const billingEndDate = tenant?.moveOutDate || null;
  const billingDaysRemaining = getDaysUntil(billingEndDate);
  const hasBillingWarning =
    billingDaysRemaining !== null &&
    billingDaysRemaining <= EXPIRY_WARNING_DAYS;

  if (hasBillingWarning) {
    if (billingDaysRemaining < 0) {
      messages.push(`Billing schedule expired ${Math.abs(billingDaysRemaining)} day${Math.abs(billingDaysRemaining) === 1 ? "" : "s"} ago (${formatWarningDate(billingEndDate)})`);
    } else {
      messages.push(`Billing schedule ends in ${billingDaysRemaining} day${billingDaysRemaining === 1 ? "" : "s"} (${formatWarningDate(billingEndDate)})`);
    }
  }

  return {
    hasWarning: messages.length > 0,
    isLeaseWarning: hasLeaseWarning,
    isBillingWarning: hasBillingWarning,
    leaseDaysRemaining,
    billingDaysRemaining,
    summary: messages.join(" • "),
  };
};

// ─── Utility helpers (mirrors AddTenant.jsx) ──────────────────────────────────
const normalizeUtilityEntry = (util = {}) => {
  let utilityLabel = "Unknown Utility";
  let utilityValue = "";
  if (util.utility && typeof util.utility === "object" && !Array.isArray(util.utility)) {
    utilityValue = util.utility._id || util.utility.name || util.utility.utilityName || "";
    utilityLabel = util.utility.name || util.utility.utilityName || "Unknown Utility";
  } else if (typeof util.utility === "string" && util.utility.trim() !== "") {
    utilityValue = util.utility.trim();
    utilityLabel = util.utilityLabel || util.utility.trim();
  } else if (typeof util.utilityLabel === "string" && util.utilityLabel.trim() !== "") {
    utilityLabel = util.utilityLabel.trim();
  }
  return { utility: utilityValue, utilityLabel, isIncluded: !!util.isIncluded, unitCharge: Number(util.unitCharge || 0) };
};

const buildUtilitySignature = (item = {}) =>
  [String(item.utility || "").trim().toLowerCase(), String(item.utilityLabel || "").trim().toLowerCase(),
    Number(item.unitCharge || 0).toFixed(2), item.isIncluded ? "1" : "0"].join("|");

const mergeUtilityEntries = (utilities = []) => {
  const merged = new Map();
  (Array.isArray(utilities) ? utilities : []).forEach((entry) => {
    const n = normalizeUtilityEntry(entry);
    const v = String(n.utility || n.utilityLabel || "").trim();
    const l = String(n.utilityLabel || v || "").trim();
    if (!v && !l) return;
    const sig = [v.toLowerCase(), l.toLowerCase(), n.isIncluded ? "1" : "0"].join("|");
    const cur = merged.get(sig) || { utility: v || l, utilityLabel: l || v, unitCharge: 0, isIncluded: n.isIncluded };
    cur.unitCharge = Number(cur.unitCharge || 0) + Number(n.unitCharge || 0);
    if (!cur.utility && v) cur.utility = v;
    if (!cur.utilityLabel && l) cur.utilityLabel = l;
    merged.set(sig, cur);
  });
  return Array.from(merged.values()).map((item) => ({
    utility: item.utility || item.utilityLabel || "",
    utilityLabel: item.utilityLabel || item.utility || "",
    unitCharge: Number(item.unitCharge || 0),
    isIncluded: !!item.isIncluded,
  }));
};

const buildUtilitiesPayload = ({ inheritedUtilities = [], customUtilities = [] } = {}) =>
  mergeUtilityEntries([
    ...(Array.isArray(inheritedUtilities) ? inheritedUtilities : []),
    ...(Array.isArray(customUtilities) ? customUtilities : []).map((item) => ({
      utility: String(item?.utility || item?.utilityLabel || "").trim(),
      utilityLabel: String(item?.utilityLabel || item?.utility || "").trim(),
      unitCharge: Number(item?.unitCharge || 0),
      isIncluded: !!item?.isIncluded,
    })),
  ]);

const STANDARD_UTILITY_OPTIONS = ["Water", "Garbage", "Electricity", "Service Charge", "Security", "Others"];

// Derives additional utilities for a tenant (those not inherited from its units)
const deriveAdditionalUtilities = (tenant, tenantUnitUtils) => {
  const tenantUtils = (tenant?.utilities || []).map(normalizeUtilityEntry);
  const counts = tenantUnitUtils.reduce((map, item) => {
    const sig = buildUtilitySignature(item);
    map.set(sig, (map.get(sig) || 0) + 1);
    return map;
  }, new Map());
  const additional = [];
  tenantUtils.forEach((item) => {
    const sig = buildUtilitySignature(item);
    const count = counts.get(sig) || 0;
    if (count > 0) counts.set(sig, count - 1);
    else additional.push({ utility: item.utility || item.utilityLabel, utilityLabel: item.utilityLabel || item.utility, unitCharge: String(item.unitCharge || ""), isIncluded: item.isIncluded });
  });
  return additional;
};

const getTenantUnitUtils = (tenant, allUnits) => {
  const unitIds = [normalizeId(tenant?.unit?._id || tenant?.unit), ...(Array.isArray(tenant?.additionalUnits) ? tenant.additionalUnits : []).map((u) => normalizeId(u?._id || u))].filter(Boolean);
  const recs = (Array.isArray(allUnits) ? allUnits : []).filter((u) => unitIds.includes(normalizeId(u?._id)));
  return mergeUtilityEntries(recs.flatMap((u) => (u?.utilities || []).map(normalizeUtilityEntry)));
};

// ─── Add Utility Modal ────────────────────────────────────────────────────────
function AddUtilityModal({ tenants, allUnits, company, dispatch, onClose, onSaved }) {
  const isMulti = tenants.length > 1;
  const singleTenant = isMulti ? null : tenants[0];
  const termTenants = useTerm("tenants");

  const storedSettings = useSelector(selectCompanySettings);
  const [utilityOptions, setUtilityOptions] = useState([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  // Single-tenant: inherited unit utilities shown read-only
  const singleUnitUtils = useMemo(() =>
    singleTenant ? getTenantUnitUtils(singleTenant, allUnits) : [],
  [singleTenant, allUnits]);

  // Single-tenant: start with their existing additional rows + one empty; multi: just one empty.
  // Existing (already-saved) rows are always "recurring" — a one-time charge is never persisted,
  // so nothing pre-filled here could ever legitimately be anything else.
  const [rows, setRows] = useState(() => {
    if (!isMulti && singleTenant) {
      const existing = deriveAdditionalUtilities(singleTenant, singleUnitUtils).map((r) => ({ ...r, chargeMode: "recurring" }));
      return [...existing, { utility: "", utilityLabel: "", unitCharge: "", isIncluded: false, chargeMode: "recurring" }];
    }
    return [{ utility: "", utilityLabel: "", unitCharge: "", isIncluded: false, chargeMode: "recurring" }];
  });

  useEffect(() => {
    if (storedSettings) {
      const names = Array.from(new Set(
        (storedSettings.utilityTypes || []).filter((item) => item?.isActive !== false && item?.name).map((item) => String(item.name))
      ));
      setUtilityOptions(names);
    } else if (company?._id) {
      dispatch(fetchCompanySettings(company._id));
    }
  }, [storedSettings, company?._id, dispatch]);

  // Produce { value, label } directly so the JSX prop needs no extra .map(); fall back to the
  // standard list only when the company has no configured utility types at all
  const allOptions = useMemo(() => (utilityOptions.length ? utilityOptions : STANDARD_UTILITY_OPTIONS).map((opt) => ({ value: opt, label: opt })), [utilityOptions]);

  const addRow = () => setRows((prev) => [...prev, { utility: "", utilityLabel: "", unitCharge: "", isIncluded: false, chargeMode: "recurring" }]);
  const removeRow = (i) => setRows((prev) => prev.filter((_, idx) => idx !== i));
  const updateRow = (i, field, value) => setRows((prev) => {
    const next = [...prev];
    next[i] = { ...next[i], [field]: value };
    if (field === "utility") next[i].utilityLabel = value;
    return next;
  });

  const handleSave = async () => {
    setError("");
    const invalid = rows.find((r) => String(r.unitCharge || "").trim() && !String(r.utility || "").trim());
    if (invalid) { setError("Each utility must have a type selected."); return; }
    const validRows = rows.filter((r) => String(r.utility || "").trim());
    if (validRows.length === 0) { setError("Add at least one utility before saving."); return; }

    // Recurring rows are saved into tenant.utilities as before (picked up every billing cycle
    // by autoRentInvoicingService.js, same cadence as rent). One-time rows are NEVER saved there
    // — each one fires an immediate real invoice via chargeTenantUtilitiesNow instead, once per
    // row, covering every selected tenant in that one call.
    const recurringRows = validRows.filter((r) => r.chargeMode !== "one_time");
    const oneTimeRows = validRows.filter((r) => r.chargeMode === "one_time" && !r.isIncluded);

    setSaving(true);
    try {
      let savedCount = 0;
      let failed = 0;

      if (recurringRows.length) {
        const results = await Promise.allSettled(
          tenants.map((tenant) => {
            const unitUtils = getTenantUnitUtils(tenant, allUnits);
            const existingAdditional = deriveAdditionalUtilities(tenant, unitUtils);
            const merged = buildUtilitiesPayload({ inheritedUtilities: unitUtils, customUtilities: [...existingAdditional, ...recurringRows] });
            return dispatch(updateTenant({ id: String(tenant._id), tenantData: { utilities: merged } })).unwrap();
          })
        );
        savedCount += results.filter((r) => r.status === "fulfilled").length;
        failed += results.filter((r) => r.status === "rejected").length;
      }

      let charged = 0;
      const chargeFailures = [];
      if (oneTimeRows.length) {
        const chargeResults = await Promise.allSettled(
          oneTimeRows.map((row) =>
            chargeTenantUtilitiesNow({
              tenantIds: tenants.map((t) => String(t._id)),
              utility: row.utility,
              utilityLabel: row.utilityLabel || row.utility,
              unitCharge: Number(row.unitCharge || 0),
            })
          )
        );
        chargeResults.forEach((r) => {
          if (r.status === "fulfilled") {
            charged += r.value?.charged || 0;
            chargeFailures.push(...(r.value?.failed || []));
          } else {
            chargeFailures.push({ message: r.reason?.response?.data?.message || r.reason?.message || "Charge failed" });
          }
        });
      }

      const anyFailure = failed > 0 || chargeFailures.length > 0;
      if (!anyFailure) {
        const parts = [];
        if (recurringRows.length) parts.push(tenants.length === 1 ? "recurring utilities saved" : `recurring utilities saved for ${savedCount} tenant${savedCount !== 1 ? "s" : ""}`);
        if (charged) parts.push(`${charged} one-time invoice${charged !== 1 ? "s" : ""} created`);
        toast.success(parts.join(" · ") || "Saved");
        onSaved();
        onClose();
      } else {
        toast.warning(`${savedCount} tenant update(s) and ${charged} charge(s) succeeded, ${failed + chargeFailures.length} failed`);
        if (savedCount > 0 || charged > 0) { onSaved(); onClose(); }
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[120] flex items-start justify-center overflow-y-auto bg-slate-950/45 px-4 py-6 backdrop-blur-[2px] sm:items-center">
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden border border-slate-200 bg-white shadow-2xl">

        {/* Header */}
        <div className="flex flex-shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-[#0B3B2E] px-4 py-3 text-white">
          <div className="flex items-center gap-2.5">
            <FaBolt size={14} />
            <div>
              <p className="text-[10px] font-bold uppercase tracking-widest text-white/60">
                {isMulti ? `Adding Utilities — ${tenants.length} ${termTenants}` : "Utilities"}
              </p>
              <h3 className="flex items-center gap-2 text-sm font-black uppercase tracking-wide">
                {isMulti
                  ? tenants.map((t) => t.name || t.tenantCode || "Tenant").join(", ")
                  : <>
                      {singleTenant?.name || "Tenant"}
                      {singleTenant?.tenantCode ? <span className="ml-2 font-normal text-white/60">({singleTenant.tenantCode})</span> : null}
                    </>}
              </h3>
            </div>
          </div>
          <button onClick={onClose} disabled={saving}
            className="text-white/70 transition-colors hover:text-white">
            <FaTimes size={13} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto">
          {/* Single-tenant: show inherited unit utilities read-only */}
          {!isMulti && singleUnitUtils.length > 0 && (
            <div className="border-b border-slate-100 bg-slate-50 px-5 py-3">
              <p className="mb-2 text-[10px] font-black uppercase tracking-widest text-slate-400">Unit Utilities (Inherited)</p>
              <div className="flex flex-wrap gap-1.5">
                {singleUnitUtils.map((u, i) => (
                  <span key={u.utility || u.utilityLabel || i} className="inline-flex items-center gap-1 border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-600">
                    {u.utilityLabel || u.utility}
                    {u.isIncluded
                      ? <span className="ml-1 text-emerald-600">incl.</span>
                      : u.unitCharge > 0 ? <span className="ml-1 text-slate-400">Ksh {fmtKES(u.unitCharge)}</span> : null}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Multi-tenant: show selected tenant chips */}
          {isMulti && (
            <div className="border-b border-slate-100 bg-amber-50 px-5 py-3">
              <p className="mb-2 text-[10px] font-black uppercase tracking-widest text-amber-600">
                These utilities will be added to all {tenants.length} selected {termTenants.toLowerCase()}
              </p>
              <div className="flex flex-wrap gap-1.5">
                {tenants.map((t) => (
                  <span key={String(t._id)} className="inline-flex items-center border border-amber-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                    {t.name || t.tenantCode}
                    {t.tenantCode && t.name ? <span className="ml-1 text-slate-400">({t.tenantCode})</span> : null}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Utility rows */}
          <div className="space-y-2.5 px-5 py-4">
            <div>
              <p className="text-[11px] font-black uppercase tracking-wide text-slate-700">
                {isMulti ? "Utilities to Add" : "Additional Utilities"}
              </p>
              <p className="text-[10px] text-slate-500">
                {isMulti ? "Recurring rows are saved to each tenant's billing schedule · One-time rows are charged immediately" : "Utilities beyond the unit's defaults"}
              </p>
            </div>

            {rows.length === 0 ? (
              <p className="py-8 text-center text-sm font-medium text-slate-400">No utilities added yet</p>
            ) : (
              <div className="space-y-2">
                {rows.map((row, idx) => (
                  <div key={row.utility || row.type || row.utilityLabel || idx} className="border border-slate-200 bg-white p-2.5">
                    <div className="grid grid-cols-[1fr_110px_auto_auto] items-end gap-2">
                      <div>
                        <label className="mb-1 block text-[10px] font-black uppercase tracking-wide text-slate-500">Utility Type</label>
                        <AppSelect
                          value={row.utility}
                          onChange={(v) => updateRow(idx, "utility", v ?? "")}
                          options={allOptions}
                          placeholder="Select type…"
                          searchable
                          clearable
                          size="sm"
                          className="w-full"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[10px] font-black uppercase tracking-wide text-slate-500">Charge (Ksh)</label>
                        <CurrencyInput
                          value={row.unitCharge}
                          onChange={(e) => updateRow(idx, "unitCharge", e.target.value)}
                          prefix={null}
                          inputClassName="h-7 w-full border border-slate-300 bg-white px-2 text-xs font-semibold text-slate-700 focus:border-[#0B3B2E] focus:outline-none"
                        />
                      </div>
                      <div className="flex h-7 items-center gap-1.5">
                        <input
                          type="checkbox" id={`util-incl-${idx}`}
                          checked={!!row.isIncluded}
                          onChange={(e) => updateRow(idx, "isIncluded", e.target.checked)}
                          className="border-slate-300 text-[#0B3B2E]"
                        />
                        <label htmlFor={`util-incl-${idx}`} className="whitespace-nowrap text-[10px] font-semibold text-slate-600">Incl. in rent</label>
                      </div>
                      <button type="button" onClick={() => removeRow(idx)}
                        className="flex h-7 w-7 items-center justify-center border border-slate-200 bg-white text-red-600 hover:bg-red-50">
                        <FaTrash size={10} />
                      </button>
                    </div>

                    {/* Recurring vs one-time — irrelevant (and hidden) for an "Incl. in rent" row, since that's never billed separately either way */}
                    {!row.isIncluded && (
                      <div className="mt-2 flex items-center gap-1.5">
                        <span className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Billing:</span>
                        <div className="flex h-6 overflow-hidden border border-slate-300">
                          <button type="button" onClick={() => updateRow(idx, "chargeMode", "recurring")}
                            className={`px-2 text-[10px] font-black transition-colors ${row.chargeMode !== "one_time" ? "bg-[#0B3B2E] text-white" : "bg-white text-slate-500 hover:bg-slate-50"}`}>
                            Recurring
                          </button>
                          <button type="button" onClick={() => updateRow(idx, "chargeMode", "one_time")}
                            className={`border-l border-slate-300 px-2 text-[10px] font-black transition-colors ${row.chargeMode === "one_time" ? "bg-[#0B3B2E] text-white" : "bg-white text-slate-500 hover:bg-slate-50"}`}>
                            One-Time
                          </button>
                        </div>
                        <span className="text-[10px] text-slate-400">
                          {row.chargeMode === "one_time" ? "Charged once, immediately on save" : `Billed every ${isMulti ? "tenant's" : "the"} billing cycle alongside rent`}
                        </span>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            <button type="button" onClick={addRow}
              className="inline-flex h-7 items-center gap-1.5 border border-slate-300 bg-white px-2.5 text-[10px] font-bold text-slate-700 hover:bg-slate-50">
              <FaPlus size={9} /> Add Utility
            </button>

            {error && <p className="text-xs font-medium text-red-600">{error}</p>}
          </div>
        </div>

        {/* Footer */}
        <div className="flex flex-shrink-0 items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
          <button onClick={onClose} disabled={saving}
            className="border border-slate-300 bg-white px-4 py-2 text-xs font-bold uppercase tracking-wide text-slate-700 hover:bg-slate-100 disabled:opacity-50">
            Cancel
          </button>
          <button onClick={handleSave} disabled={saving}
            className="flex items-center gap-2 bg-[#0B3B2E] px-4 py-2 text-xs font-black uppercase tracking-wide text-white hover:bg-[#0A3127] disabled:opacity-50">
            {saving
              ? <><Spinner size="sm" /> Saving…</>
              : isMulti ? `Save to ${tenants.length} ${termTenants}` : "Save Utilities"}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Remove Utility Modal ─────────────────────────────────────────────────────
function RemoveUtilityModal({ tenants, allUnits, dispatch, onClose, onSaved }) {
  const isMulti = tenants.length > 1;
  const termTenant = useTerm("tenant");
  const termTenants = useTerm("tenants");
  const [selected, setSelected] = useState(new Set());
  const [saving, setSaving] = useState(false);

  // Union of all additional utility names across selected tenants, with per-name tenant count
  const utilityOptions = useMemo(() => {
    const countMap = new Map();
    for (const tenant of tenants) {
      const unitUtils = getTenantUnitUtils(tenant, allUnits);
      const additional = deriveAdditionalUtilities(tenant, unitUtils);
      const seen = new Set();
      for (const u of additional) {
        const name = u.utility;
        if (name && !seen.has(name)) {
          seen.add(name);
          countMap.set(name, (countMap.get(name) || 0) + 1);
        }
      }
    }
    return Array.from(countMap.entries()).map(([name, count]) => ({ name, count }));
  }, [tenants, allUnits]);

  const toggle = (name) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(name)) next.delete(name); else next.add(name);
    return next;
  });

  const handleSave = async () => {
    if (selected.size === 0) return;
    setSaving(true);
    try {
      const results = await Promise.allSettled(
        tenants.map((tenant) => {
          const unitUtils = getTenantUnitUtils(tenant, allUnits);
          const existing = deriveAdditionalUtilities(tenant, unitUtils);
          const remaining = existing.filter((u) => !selected.has(u.utility));
          const merged = buildUtilitiesPayload({ inheritedUtilities: unitUtils, customUtilities: remaining });
          return dispatch(updateTenant({ id: String(tenant._id), tenantData: { utilities: merged } })).unwrap();
        })
      );
      const savedCount = results.filter((r) => r.status === "fulfilled").length;
      const failed = results.filter((r) => r.status === "rejected").length;
      if (failed === 0) {
        toast.success(tenants.length === 1
          ? "Utilities removed successfully"
          : `Utilities removed from ${savedCount} tenant${savedCount !== 1 ? "s" : ""}`);
        onSaved();
        onClose();
      } else {
        toast.warning(`Updated ${savedCount} tenant${savedCount !== 1 ? "s" : ""}, ${failed} failed`);
        if (savedCount > 0) { onSaved(); onClose(); }
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[120] flex items-start justify-center overflow-y-auto bg-slate-950/45 px-4 py-6 backdrop-blur-[2px] sm:items-center">
      <div className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden border border-slate-200 bg-white shadow-2xl">

        {/* Header */}
        <div className="flex flex-shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-[#0B3B2E] px-4 py-3 text-white">
          <div className="flex items-center gap-2.5">
            <FaTrash size={13} />
            <div>
              <p className="text-[10px] font-bold uppercase tracking-widest text-white/60">
                {isMulti ? `Remove Utilities — ${tenants.length} ${termTenants}` : "Remove Utilities"}
              </p>
              <h3 className="flex items-center gap-2 text-sm font-black uppercase tracking-wide">
                {isMulti
                  ? tenants.map((t) => t.name || t.tenantCode || "Tenant").join(", ")
                  : <>{tenants[0]?.name || "Tenant"}{tenants[0]?.tenantCode ? <span className="ml-2 font-normal text-white/60">({tenants[0].tenantCode})</span> : null}</>}
              </h3>
            </div>
          </div>
          <button onClick={onClose} disabled={saving}
            className="text-white/70 transition-colors hover:text-white">
            <FaTimes size={13} />
          </button>
        </div>

        {/* Multi-tenant chips */}
        {isMulti && (
          <div className="border-b border-slate-100 bg-red-50 px-5 py-3">
            <p className="mb-2 text-[10px] font-black uppercase tracking-widest text-red-600">
              Selected utilities will be removed from all matching {termTenants.toLowerCase()}
            </p>
            <div className="flex flex-wrap gap-1.5">
              {tenants.map((t) => (
                <span key={String(t._id)} className="inline-flex items-center rounded border border-red-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                  {t.name || t.tenantCode}
                  {t.tenantCode && t.name ? <span className="ml-1 text-slate-400">({t.tenantCode})</span> : null}
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Utility checklist */}
        <div className="flex-1 overflow-y-auto px-5 py-4">
          <p className="mb-3 text-[11px] font-black uppercase tracking-wide text-slate-700">Additional Utilities</p>
          {utilityOptions.length === 0 ? (
            <div className="rounded-lg border border-slate-200 bg-slate-50 py-10 text-center">
              <p className="text-sm font-semibold text-slate-400">No additional utilities found</p>
              <p className="mt-1 text-xs text-slate-400">These {termTenants.toLowerCase()} only have unit-inherited utilities</p>
            </div>
          ) : (
            <div className="space-y-2">
              {utilityOptions.map(({ name, count }) => {
                const checked = selected.has(name);
                return (
                  <label key={name}
                    className={`flex cursor-pointer items-center justify-between rounded-lg border px-4 py-3 transition ${checked ? "border-red-400 bg-red-50" : "border-slate-200 bg-white hover:border-slate-300"}`}>
                    <div className="flex items-center gap-3">
                      <input type="checkbox" checked={checked} onChange={() => toggle(name)}
                        className="h-4 w-4 rounded border-slate-300 text-red-600 focus:ring-red-500" />
                      <span className="text-sm font-semibold text-slate-800">{name}</span>
                    </div>
                    {isMulti && (
                      <span className={`text-[10px] font-bold ${count < tenants.length ? "text-amber-600" : "text-slate-400"}`}>
                        {count}/{tenants.length} {termTenants.toLowerCase()}
                      </span>
                    )}
                  </label>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-shrink-0 items-center justify-between border-t border-slate-200 bg-slate-50 px-5 py-3">
          <p className="text-[11px] text-slate-400">
            {selected.size === 0 ? "Select utilities to remove" : `${selected.size} utility type${selected.size !== 1 ? "s" : ""} selected`}
          </p>
          <div className="flex gap-2">
            <button onClick={onClose} disabled={saving}
              className="border border-slate-300 bg-white px-4 py-2 text-xs font-bold uppercase tracking-wide text-slate-700 hover:bg-slate-100 disabled:opacity-50">
              Cancel
            </button>
            <button onClick={handleSave} disabled={saving || selected.size === 0}
              className="flex items-center gap-2 bg-red-600 px-4 py-2 text-xs font-black uppercase tracking-wide text-white hover:bg-red-700 disabled:opacity-50">
              {saving
                ? <><Spinner size="sm" /> Removing…</>
                : `Remove from ${isMulti ? `${tenants.length} ${termTenants}` : termTenant}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

const Tenants = ({ listingMode = "active" }) => {
  const dispatch  = useDispatch();
  const navigate  = useNavigate();
  const location  = useLocation();
  const termTenants = useTerm("tenants");
  const termTenant = useTerm("tenant");
  const termUnit = useTerm("unit");
  const termProperty = useTerm("property");
  const termProperties = useTerm("properties");
  const termRent = useTerm("rent");

  // Redux state
  const currentCompany = useSelector(selectCurrentCompany);
  const currentUser = useSelector(selectCurrentUser);
  const [tenantList, setTenantList] = useState({ key: null, data: [], total: 0 });
  const [isFetchingTenants, setIsFetchingTenants] = useState(false);
  const tenantsData = tenantList.data;
  const units = useSelector(selectAllUnits);
  const properties = useSelector(selectAllProperties);
  const leases = useSelector(selectAllLeases);
  const { propertiesLoaded, unitsLoaded } = useEntityCache(currentCompany?._id);

  const tenantPagination = { total: tenantList.total };

  const { canViewTenants, canCreateTenant, canUpdateTenant, canTerminateTenant, canDeleteTenant, canRefundDeposit } = useMemo(() => ({
    canViewTenants:  hasCompanyPermission(currentUser || {}, currentCompany, "tenants", "view",   "propertyManagement"),
    canCreateTenant: hasCompanyPermission(currentUser || {}, currentCompany, "tenants", "create", "propertyManagement"),
    canUpdateTenant: hasCompanyPermission(currentUser || {}, currentCompany, "tenants", "update", "propertyManagement"),
    canTerminateTenant: hasCompanyPermission(currentUser || {}, currentCompany, "tenants", "terminate", "propertyManagement"),
    canDeleteTenant: hasCompanyPermission(currentUser || {}, currentCompany, "tenants", "delete", "propertyManagement"),
    canRefundDeposit: hasCompanyPermission(currentUser || {}, currentCompany, "deposits", "refund", "propertyManagement"),
  }), [currentUser, currentCompany]);

  const isTerminatedView = listingMode === "terminated";
  const tenantStatusQuery = isTerminatedView ? "terminated" : undefined;
  const defaultStatusFilter = isTerminatedView ? "terminated" : "active";

  // Active and terminated views are separate tabs (/tenants, /tenants/terminated): each keeps its own state.
  const tabRoute = isTerminatedView ? "/tenants/terminated" : "/tenants";

  // ===== UI STATE =====
  useArrivalFilters(tabRoute, location.state?.listFilters, (f) => ({
    appliedFilters: { property: "any", status: defaultStatusFilter, balanceScope: "any", search: "", tenantName: "", tenantCode: "", ...f },
  }));
  const [pageSize, setPageSize] = useTabState(`${tabRoute}:pageSize`, DEFAULT_PAGE_SIZE);
  const [currentPage, setCurrentPage] = useTabState(`${tabRoute}:currentPage`, 1);
  const [selectedTenants, setSelectedTenants] = useState([]);
  const selectedTenantsSet = useMemo(() => new Set(selectedTenants), [selectedTenants]);
  const [selectAll, setSelectAll] = useState(false);
  const [actionMenuOpen, setActionMenuOpen] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const actionMenuBtnRef = useRef(null);
  const [showImportModal, setShowImportModal] = useState(false);
  const [showCommunicationModal, setShowCommunicationModal] = useState(false);
  const [showTransferModal, setShowTransferModal] = useState(false);
  const [showAddUtilityModal, setShowAddUtilityModal] = useState(false);
  const [showRemoveUtilityModal, setShowRemoveUtilityModal] = useState(false);
  const [isTransferring, setIsTransferring] = useState(false);
const [transferForm, setTransferForm] = useState({ tenantId: "", newUnit: "", effectiveDate: "", reason: "", filterProperty: "", filterSearch: "", depositTopUp: 0, depositTopUpDueDate: "", reduceDeposit: false, invoiceTopUpNow: true });
  const [showTerminateModal, setShowTerminateModal] = useState(false);
  const [isTerminating, setIsTerminating] = useState(false);
  const [terminationForm, setTerminationForm] = useState({ tenantId: "", effectiveDate: "", reason: "" });
  const [showRestoreModal, setShowRestoreModal] = useState(false);
  const [isRestoring, setIsRestoring] = useState(false);
  const [restoreForm, setRestoreForm] = useState({ tenantId: "", notes: "" });
  const [showRollbackTransferModal, setShowRollbackTransferModal] = useState(false);
  const [isRollingBackTransfer, setIsRollingBackTransfer] = useState(false);
  const [rollbackTransferTenantId, setRollbackTransferTenantId] = useState("");
  const [invoiceRefreshTick, setInvoiceRefreshTick] = useState(0);
  const [depositSettlementTenantId, setDepositSettlementTenantId] = useState("");

  // ===== FILTERS =====
  const [appliedFilters, setAppliedFilters] = useTabState(`${tabRoute}:appliedFilters`, {
    property: "any",
    status: defaultStatusFilter,
    balanceScope: "any",
    search: "",
    tenantName: "",
    tenantCode: "",
  });
  const [draftFilters, setDraftFilters] = useState(appliedFilters);

  // Detect filter-level changes (excludes page/limit) so we can show loading
  // when switching from terminated→active view rather than flashing stale data.
  const filterSignature = useMemo(() => JSON.stringify({
    business:    currentCompany?._id,
    statusQuery: tenantStatusQuery,
    status:      appliedFilters.status,
    search:      appliedFilters.search,
    tenantName:  appliedFilters.tenantName,
    tenantCode:  appliedFilters.tenantCode,
    property:    appliedFilters.property,
    balanceScope: appliedFilters.balanceScope,
  }), [
    currentCompany?._id,
    tenantStatusQuery,
    appliedFilters.status,
    appliedFilters.search,
    appliedFilters.tenantName,
    appliedFilters.tenantCode,
    appliedFilters.property,
    appliedFilters.balanceScope,
  ]);

  // "" never equals a real JSON string, so the first fetch always shows loading
  const [resolvedFilterSig, setResolvedFilterSig] = useState("");
  useEffect(() => {
    if (!isFetchingTenants) setResolvedFilterSig(filterSignature);
  }, [isFetchingTenants, filterSignature]);


  // ===== EFFECTS =====
  const propertyIdByName = useMemo(() => {
    const m = new Map();
    for (const p of properties) {
      const name = p.propertyName || p.name;
      if (name) m.set(name, String(p._id));
    }
    return m;
  }, [properties]);

  // The property filter is stored by name; until the property list can resolve it, hold the fetch
  // (sending the query without it showed unfiltered rows under a toolbar still showing the filter).
  const filterPropertyId = appliedFilters.property !== "any" ? propertyIdByName.get(appliedFilters.property) : undefined;
  const propertyFilterPending = appliedFilters.property !== "any" && !filterPropertyId && !propertiesLoaded;

  const tableLoading = propertyFilterPending || (isFetchingTenants && filterSignature !== resolvedFilterSig);

  const buildTenantParams = useCallback((overridePage) => {
    const page = overridePage ?? currentPage;
    return {
      business: currentCompany?._id,
      page,
      limit: pageSize,
      ...(tenantStatusQuery ? { status: tenantStatusQuery } : appliedFilters.status !== "any" ? { status: appliedFilters.status } : {}),
      ...(appliedFilters.search ? { search: appliedFilters.search } : {}),
      ...(appliedFilters.tenantName ? { tenantName: appliedFilters.tenantName } : {}),
      ...(appliedFilters.tenantCode ? { tenantCode: appliedFilters.tenantCode } : {}),
      ...(filterPropertyId ? { property: filterPropertyId } : {}),
      // server-side, so the count and pager match (filtering one fetched page hid rows on later pages)
      ...(appliedFilters.balanceScope === "with_balance" ? { hasBalance: "true" } : {}),
    };
  }, [currentCompany?._id, currentPage, pageSize, tenantStatusQuery, appliedFilters, filterPropertyId]);

  const listRequestRef = useRef(0);
  const loadTenantList = useCallback(async (params = buildTenantParams()) => {
    if (!params?.business || propertyFilterPending) return;
    const key = JSON.stringify(params);
    const cached = tenantListCache.get(key);
    // only ever show rows fetched for exactly this query
    setTenantList((prev) => (cached || (prev.key === key ? prev : { key, data: [], total: 0 })));

    const requestId = ++listRequestRef.current;
    setIsFetchingTenants(true);
    try {
      const res = await adminRequests.get(`/tenants?${new URLSearchParams(params)}`);
      if (requestId !== listRequestRef.current) return; // a newer query superseded this one
      const data = tenantListRows(res.data);
      const next = { key, data, total: Number(res.data?.total ?? data.length) };
      tenantListCache.delete(key);
      tenantListCache.set(key, next);
      if (tenantListCache.size > TENANT_LIST_CACHE_LIMIT) tenantListCache.delete(tenantListCache.keys().next().value);
      setTenantList(next);
    } catch (error) {
      if (requestId === listRequestRef.current) toast.error(error?.response?.data?.message || `Failed to load ${termTenants.toLowerCase()}`);
    } finally {
      if (requestId === listRequestRef.current) setIsFetchingTenants(false);
    }
  }, [buildTenantParams, termTenants, propertyFilterPending]);

  // after a terminate/restore/transfer/delete/import every cached view (active, terminated, other
  // filters) may hold the moved tenant, so drop them all rather than repaint a stale one
  const reloadTenantListAfterChange = useCallback((page) => {
    tenantListCache.clear();
    return loadTenantList(buildTenantParams(page));
  }, [loadTenantList, buildTenantParams]);

  useEffect(() => {
    if (!currentCompany?._id) return;
    if (!unitsLoaded) dispatch(getUnits({ business: currentCompany._id }));
    if (!propertiesLoaded) dispatch(getProperties({ business: currentCompany._id }));
  }, [dispatch, currentCompany?._id, unitsLoaded, propertiesLoaded]);

  useEffect(() => {
    if (!currentCompany?._id) return;
    getLeases(dispatch, currentCompany._id, "active").catch((error) => {
      console.error("Failed to load leases:", error);
    });
  }, [dispatch, currentCompany?._id]);

  useEffect(() => {
    if (!currentCompany?._id) return;
    loadTenantList();
  }, [loadTenantList, currentCompany?._id]);

  useEffect(() => {
    setSelectAll(false);
  }, [currentPage]);

  const lastPassiveRefreshRef = useRef(0);

  useEffect(() => {
    // invoicesUpdated is an explicit in-app signal — always refresh immediately
    const handleInvoiceChange = () => {
      setInvoiceRefreshTick((prev) => prev + 1);
    };

    // storage/focus/visibilitychange can all fire in quick succession on a single
    // tab switch (e.g. both focus and visibilitychange fire together). Debounce
    // to at most once per 5 seconds to avoid redundant fetches.
    const handlePassiveChange = () => {
      const now = Date.now();
      if (now - lastPassiveRefreshRef.current < 5000) return;
      lastPassiveRefreshRef.current = now;
      setInvoiceRefreshTick((prev) => prev + 1);
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") handlePassiveChange();
    };

    window.addEventListener("invoicesUpdated", handleInvoiceChange);
    window.addEventListener("storage", handlePassiveChange);
    window.addEventListener("focus", handlePassiveChange);
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      window.removeEventListener("invoicesUpdated", handleInvoiceChange);
      window.removeEventListener("storage", handlePassiveChange);
      window.removeEventListener("focus", handlePassiveChange);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, []);


  const refreshTenants = useCallback(() => {
    if (!currentCompany?._id) return;
    loadTenantList();
  }, [currentCompany?._id, loadTenantList]);

  useEffect(() => {
    if (invoiceRefreshTick > 0) refreshTenants();
  }, [invoiceRefreshTick, refreshTenants]);

  // ===== TRANSFORM TENANT DATA =====
  const unitById = useMemo(
    () => new Map((Array.isArray(units) ? units : []).map((u) => [normalizeId(u._id), u])),
    [units]
  );
  const propertyById = useMemo(
    () => new Map((Array.isArray(properties) ? properties : []).map((p) => [normalizeId(p._id), p])),
    [properties]
  );

  const resolveTenantPropertyName = useCallback((tenant) => {
    const directPropertyName =
      tenant?.unit?.property?.propertyName ||
      tenant?.property?.propertyName ||
      tenant?.propertyName;
    if (directPropertyName) return directPropertyName;

    const tenantUnitId = normalizeId(tenant?.unit?._id || tenant?.unit);
    const matchedUnit = tenantUnitId ? unitById.get(tenantUnitId) : null;
    const propertyIdFromUnit = normalizeId(matchedUnit?.property?._id || matchedUnit?.property);
    const propertyIdFromTenant = normalizeId(tenant?.property?._id || tenant?.property);
    const resolvedPropertyId = propertyIdFromUnit || propertyIdFromTenant;
    const matchedProperty = resolvedPropertyId ? propertyById.get(resolvedPropertyId) : null;

    return (
      matchedUnit?.property?.propertyName ||
      matchedProperty?.propertyName ||
      matchedProperty?.name ||
      "-"
    );
  }, [unitById, propertyById]);


  const { leaseByTenantId, leaseCountByTenant } = useMemo(() => {
    const byId = new Map();
    const countById = new Map();
    for (const lease of (Array.isArray(leases) ? leases : [])) {
      const tenantId = normalizeId(lease?.tenant?._id || lease?.tenant);
      if (!tenantId) continue;

      countById.set(tenantId, (countById.get(tenantId) || 0) + 1);

      const current = byId.get(tenantId);
      if (!current) {
        byId.set(tenantId, lease);
      } else {
        const currentScore = String(current?.status || "").toLowerCase() === "active" ? 1 : 0;
        const nextScore    = String(lease?.status    || "").toLowerCase() === "active" ? 1 : 0;
        if (nextScore > currentScore) {
          byId.set(tenantId, lease);
        } else {
          const currentEnd = new Date(current?.endDate || 0).getTime();
          const nextEnd    = new Date(lease?.endDate   || 0).getTime();
          if (nextEnd > currentEnd) byId.set(tenantId, lease);
        }
      }
    }
    return { leaseByTenantId: byId, leaseCountByTenant: countById };
  }, [leases]);

  // Transfer modal — expensive computations gated on modal being open
  const transferBase = useMemo(() => {
    if (!showTransferModal || !transferForm.tenantId) return null;
    const rawTenant = (Array.isArray(tenantsData) ? tenantsData : []).find((t) => normalizeId(t._id) === transferForm.tenantId) || null;
    const currentDeposit = Number(rawTenant?.depositAmount || 0);
    const currentRent = Number(rawTenant?.rent || 0);
    const currentUnitId = normalizeId(rawTenant?.unit?._id || rawTenant?.unit);
    const currentUnitDoc = (Array.isArray(units) ? units : []).find((u) => normalizeId(u._id) === currentUnitId) || null;
    const currentPropertyName = currentUnitDoc?.property?.propertyName || rawTenant?.unit?.property?.propertyName || "-";
    const occupiedUnitIds = new Set([
      currentUnitId,
      ...((Array.isArray(rawTenant?.additionalUnits) ? rawTenant.additionalUnits : []).map((u) => normalizeId(u?._id || u))),
    ].filter(Boolean));
    const allVacantUnits = (Array.isArray(units) ? units : []).filter((u) => {
      const id = normalizeId(u?._id);
      if (!id || occupiedUnitIds.has(id)) return false;
      return String(u?.status || "").toLowerCase() === "vacant" && u?.isVacant !== false;
    });
    const uniqueProperties = Array.from(
      new Map(allVacantUnits.map((u) => {
        const id = normalizeId(u?.property?._id || u?.property);
        return [id, { id, name: u?.property?.propertyName || "Unknown" }];
      })).values()
    ).sort((a, b) => a.name.localeCompare(b.name));
    return { rawTenant, currentDeposit, currentRent, currentPropertyName, allVacantUnits, uniqueProperties };
  }, [showTransferModal, transferForm.tenantId, tenantsData, units]);

  // Filtered units and destination — re-runs only when filter fields or selected unit change
  const transferFiltered = useMemo(() => {
    if (!transferBase) return { filteredUnits: [], destUnit: null, depositDiff: 0, rentDiff: 0, destPropertyName: "-", destDeposit: 0, destRent: 0 };
    const { allVacantUnits, currentDeposit, currentRent } = transferBase;
    const filteredUnits = allVacantUnits.filter((u) => {
      const propId = normalizeId(u?.property?._id || u?.property);
      if (transferForm.filterProperty && propId !== transferForm.filterProperty) return false;
      if (transferForm.filterSearch && !String(u?.unitNumber || "").toLowerCase().includes(transferForm.filterSearch.toLowerCase())) return false;
      return true;
    });
    const destUnit = allVacantUnits.find((u) => normalizeId(u._id) === transferForm.newUnit) || null;
    const destDeposit = Number(destUnit?.deposit || 0);
    const destRent = Number(destUnit?.rent || 0);
    return { filteredUnits, destUnit, destDeposit, destRent, destPropertyName: destUnit?.property?.propertyName || "-", depositDiff: destDeposit - currentDeposit, rentDiff: destRent - currentRent };
  }, [transferBase, transferForm.filterProperty, transferForm.filterSearch, transferForm.newUnit]);


  const transformedTenants = useMemo(() => {
    return (Array.isArray(tenantsData) ? tenantsData : []).map((tenant) => {
      const tenantId = normalizeId(tenant._id);
      const tenantLease = leaseByTenantId.get(tenantId) || null;
      const resolvedStartDate = tenantLease?.startDate || tenant.moveInDate;
      const resolvedEndDate = tenantLease?.endDate || tenant.moveOutDate;
      const expiryWarning = buildExpiryWarning({ tenant, lease: tenantLease });
      const balance = Number(tenant?.balance || 0);
      const tenantOperationalStatus = computeOperationalStatus({ tenant });
      const leaseCount = leaseCountByTenant.get(tenantId) || 0;
      const invoiceCount = tenant?.invoiceCount ?? 0;
      const invoiceNoteCount = tenant?.invoiceNoteCount ?? 0;
      const paymentCount = tenant?.paymentCount ?? 0;
      const hasBalance = Math.abs(Number(balance || 0)) > 0.009;
      const canTerminate = tenantOperationalStatus === "active";
      const canTransfer = tenantOperationalStatus === "active";
      const canRestore = tenantOperationalStatus === "terminated";
      const lastTransfer = Array.isArray(tenant.unitTransferHistory) && tenant.unitTransferHistory.length > 0
        ? tenant.unitTransferHistory[tenant.unitTransferHistory.length - 1]
        : null;
      // Only offer rollback while the tenant's current unit still matches where that
      // transfer moved them to — mirrors the backend's own safety check.
      const canRollbackTransfer = !!lastTransfer && !lastTransfer.rolledBack &&
        normalizeId(lastTransfer.toUnit) === normalizeId(tenant.unit);
      const canDelete = !hasBalance && leaseCount === 0 && invoiceCount === 0 && invoiceNoteCount === 0 && paymentCount === 0;
      const deleteBlockedReason = hasBalance
        ? "This tenant still has an outstanding balance."
        : leaseCount > 0 || invoiceCount > 0 || invoiceNoteCount > 0 || paymentCount > 0
        ? "This tenant already has historical records and should remain protected."
        : "";

      return {
        id: tenant._id,
        tenantCode: tenant.tenantCode || "-",
        lastSmsAt: tenant.lastSmsAt || null,
        lastEmailAt: tenant.lastEmailAt || null,
        tenantName: tenant.name || "-",
        unitNumber: getTenantUnitLabel(tenant),
        propertyName: resolveTenantPropertyName(tenant),
        startDate: resolvedStartDate
          ? fmtDate(resolvedStartDate)
          : "-",
        endDate: resolvedEndDate
          ? fmtDate(resolvedEndDate)
          : "-",
        rent: tenant.rent
          ? `Ksh ${Number(tenant.rent).toLocaleString()}`
          : tenant.unit?.rent
          ? `Ksh ${Number(tenant.unit.rent).toLocaleString()}`
          : tenantLease?.rentAmount
          ? `Ksh ${Number(tenantLease.rentAmount).toLocaleString()}`
          : "-",
        balance,
        hasBalance,
        status: tenantOperationalStatus,
        statusLabel: tenantOperationalStatus.charAt(0).toUpperCase() + tenantOperationalStatus.slice(1),
        terminationDate: tenant.terminationDate ? fmtDate(tenant.terminationDate) : "-",
        moveOutDate: tenant.moveOutDate ? fmtDate(tenant.moveOutDate) : "-",
        terminationReason: tenant.terminationReason || "",
        // still held = collected - applied - refunded, worked out server-side
        depositHeld: Number(tenant.depositAvailable ?? 0),
        depositHeldBy: String(tenant.depositHeldBy || tenant.unit?.property?.depositHeldBy || "").toLowerCase() === "landlord" ? "Landlord" : "Manager",
        settlementStatus:
          Number(tenant.depositAvailable ?? 0) > 0.009
            ? "DEPOSIT_TO_SETTLE"
            : Number(balance || 0) > 0.009
            ? "OWES_BALANCE"
            : Number(balance || 0) < -0.009
            ? "CREDIT_DUE"
            : "SETTLED",
        phone: tenant.phone || "-",
        email: tenant.email || "-",
        expiryWarning,
        canDelete,
        canTerminate,
        canTransfer,
        canRestore,
        canRollbackTransfer,
        deleteBlockedReason,
      };
    });
  }, [tenantsData, resolveTenantPropertyName, leaseByTenantId, leaseCountByTenant]);

  // ===== FILTER TENANTS =====
  // every filter (incl. balanceScope -> hasBalance) is applied by the server
  const filteredTenants = transformedTenants;

  const sortedFilteredTenants = useMemo(() => {
    const sorted = [...filteredTenants];
    sorted.sort((a, b) => {
      const propA = String(a.propertyName || "").toLowerCase();
      const propB = String(b.propertyName || "").toLowerCase();
      if (propA !== propB) return propA.localeCompare(propB);
      const unitCmp = String(a.unitNumber || "").localeCompare(String(b.unitNumber || ""), undefined, { numeric: true, sensitivity: "base" });
      if (unitCmp !== 0) return unitCmp;
      return String(a.tenantName || "").localeCompare(String(b.tenantName || ""));
    });
    return sorted;
  }, [filteredTenants]);

  // ===== PAGINATION =====
  const totalPages = Math.max(1, Math.ceil((tenantPagination.total || sortedFilteredTenants.length) / pageSize));
  const safeCurrentPage = Math.min(currentPage, totalPages);
  const startIndex = (safeCurrentPage - 1) * pageSize;
  const endIndex = startIndex + pageSize;
  // Tenants from server are already the current page; local sort/filter on the page subset
  // useMemo: stable identity prevents propertyTenantCounts from recomputing on unrelated state changes
  const currentTenants = useMemo(
    () => sortedFilteredTenants.slice(0, endIndex - startIndex),
    [sortedFilteredTenants, endIndex, startIndex]
  );

  const propertyTenantCounts = useMemo(() => {
    const map = {};
    for (const t of currentTenants) map[t.propertyName] = (map[t.propertyName] || 0) + 1;
    return map;
  }, [currentTenants]);

  const selectedPrimaryTenant = useMemo(
    () => transformedTenants.find((tenant) => tenant.id === selectedTenants[0]) || null,
    [transformedTenants, selectedTenants]
  );

  const selectedPrimaryTenantSource = useMemo(
    () => (Array.isArray(tenantsData) ? tenantsData : []).find((tenant) => normalizeId(tenant?._id) === normalizeId(selectedTenants[0])) || null,
    [tenantsData, selectedTenants]
  );

  const selectedTenantRows = useMemo(
    () => transformedTenants.filter((tenant) => selectedTenantsSet.has(tenant.id)),
    [transformedTenants, selectedTenantsSet]
  );
  const selectedDeletableTenants = useMemo(
    () => selectedTenantRows.filter((tenant) => tenant.canDelete),
    [selectedTenantRows]
  );

  // Action-menu enable/disable flags (avoids repetitive ternaries in JSX)
  const menuHasSel = selectedTenants.length > 0;
  const menuHasOneSel = selectedTenants.length === 1;
  const menuHasMulti = selectedTenants.length > 1;
  const menuCanTransfer = menuHasOneSel && !!selectedPrimaryTenant?.canTransfer && !isTerminatedView;
  const menuCanRollbackTransfer = menuHasOneSel && !!selectedPrimaryTenant?.canRollbackTransfer && !isTerminatedView;
  const menuCanTerminate = canTerminateTenant && menuHasOneSel && !!selectedPrimaryTenant?.canTerminate && !isTerminatedView;
  const menuCanRestore = menuHasOneSel && !!selectedPrimaryTenant?.canRestore;
  const menuHasDeletable = selectedDeletableTenants.length > 0;

  const refreshTenantList = useCallback(() => {
    if (!currentCompany?._id) return;
    reloadTenantListAfterChange();
  }, [currentCompany?._id, reloadTenantListAfterChange]);

  // ===== SELECTION HANDLERS =====
  const handleSelectTenant = (tenantId) => {
    setSelectedTenants((prev) =>
      prev.includes(tenantId)
        ? prev.filter((id) => id !== tenantId)
        : [...prev, tenantId]
    );
  };

  const handleSelectAll = () => {
    if (selectAll) {
      setSelectedTenants([]);
      setSelectAll(false);
    } else {
      setSelectedTenants(currentTenants.map((t) => t.id));
      setSelectAll(true);
    }
  };

  // ===== ACTION MENU HANDLERS =====
  const handleViewStatement = () => {
    if (!canViewTenants) {
      toast.warning("You do not have permission to view tenant statements");
      return;
    }
    if (selectedTenants.length === 0) {
      toast.warning("Please select at least one tenant");
      return;
    }
    const selectedTenant = transformedTenants.find((t) => t.id === selectedTenants[0]);
    const firstName = (selectedTenant?.tenantName || "Tenant").split(" ")[0];
    const tabTitle = `${firstName}-${selectedTenant?.tenantCode || "TT0000"}`;

    if (selectedTenants.length === 1) {
      navigate(`/tenant/${selectedTenants[0]}/statement`, { state: { tabTitle } });
    } else {
      toast.info("Multiple tenants selected. Opening first tenant's statement.");
      navigate(`/tenant/${selectedTenants[0]}/statement`, { state: { tabTitle } });
    }
    setActionMenuOpen(false);
  };

  const handleEditTenant = () => {
    if (!canUpdateTenant) {
      toast.warning("You do not have permission to edit tenants");
      return;
    }
    if (selectedTenants.length === 0) {
      toast.warning("Please select a tenant to edit");
      return;
    }
    if (selectedTenants.length > 1) {
      toast.warning("Please select only one tenant to edit");
      return;
    }
    navigate(`/tenant/${selectedTenants[0]}/edit`);
    setActionMenuOpen(false);
  };

  const handleViewReceipts = () => {
    if (!canViewTenants) {
      toast.warning("You do not have permission to view tenant receipts");
      return;
    }
    if (selectedTenants.length === 0) {
      toast.warning("Please select at least one tenant");
      return;
    }
    navigate(`/receipts/${selectedTenants[0]}`);
    setActionMenuOpen(false);
  };


  const handleOpenAgreement = () => {
    if (!canViewTenants) {
      toast.warning("You do not have permission to view tenant agreements");
      return;
    }
    if (selectedTenants.length === 0) {
      toast.warning("Please select one tenant to open the agreement workspace");
      return;
    }
    if (selectedTenants.length > 1) {
      toast.warning("Please select only one tenant to open the agreement workspace");
      return;
    }

    navigate(`/agreements?tenant=${encodeURIComponent(selectedTenants[0])}`);
    setActionMenuOpen(false);
  };

  const handleAddUtility = () => {
    if (!canUpdateTenant) {
      toast.warning("You do not have permission to update tenant utilities");
      return;
    }
    if (selectedTenants.length === 0) {
      toast.warning("Please select at least one tenant to add a utility for");
      return;
    }
    setShowAddUtilityModal(true);
    setActionMenuOpen(false);
  };

  const handleRemoveUtility = () => {
    if (!canUpdateTenant) {
      toast.warning("You do not have permission to update tenant utilities");
      return;
    }
    if (selectedTenants.length === 0) {
      toast.warning("Please select at least one tenant");
      return;
    }
    setShowRemoveUtilityModal(true);
    setActionMenuOpen(false);
  };


const handleTransferUnit = useCallback(() => {
  if (!canUpdateTenant) { toast.warning("You do not have permission to transfer tenant units"); return; }
  if (selectedTenants.length === 0) { toast.warning("Please select one tenant to transfer"); return; }
  if (selectedTenants.length > 1) { toast.warning("Please select only one tenant to transfer"); return; }
  if (!selectedPrimaryTenant?.canTransfer) { toast.warning("Only active tenants can be transferred to another unit."); return; }
  const due = new Date(); due.setDate(due.getDate() + 7);
  setTransferForm({
    tenantId: selectedTenants[0], newUnit: "", effectiveDate: new Date().toISOString().slice(0, 10),
    reason: "", filterProperty: "", filterSearch: "", depositTopUp: 0,
    depositTopUpDueDate: due.toISOString().slice(0, 10), reduceDeposit: false, invoiceTopUpNow: true,
  });
  setShowTransferModal(true);
  setActionMenuOpen(false);
}, [canUpdateTenant, selectedTenants, selectedPrimaryTenant]);

const confirmTransferUnit = useCallback(async () => {
  if (!canUpdateTenant) { toast.warning("You do not have permission to transfer tenant units"); return; }
  if (!transferForm.tenantId || !transferForm.newUnit) { toast.error("Choose the destination unit before transferring"); return; }
  const topUp = transferForm.invoiceTopUpNow ? Number(transferForm.depositTopUp || 0) : 0;
  setIsTransferring(true);
  try {
    await adminRequests.post(`/tenants/${transferForm.tenantId}/transfer-unit`, {
      business: currentCompany?._id,
      newUnit: transferForm.newUnit,
      effectiveDate: transferForm.effectiveDate,
      reason: transferForm.reason,
      ...(topUp > 0 && { depositTopUpAmount: topUp }),
      ...(transferForm.reduceDeposit && { reduceDepositToNewUnit: true }),
    });

    if (topUp > 0) {
      const newUnitDoc = transferFiltered.destUnit;
      const propertyId = newUnitDoc?.property?._id || newUnitDoc?.property;
      try {
        await createTenantInvoice({
          business: currentCompany?._id,
          tenant: transferForm.tenantId,
          unit: transferForm.newUnit,
          property: propertyId,
          category: "DEPOSIT_CHARGE",
          amount: topUp,
          invoiceDate: transferForm.effectiveDate,
          dueDate: transferForm.depositTopUpDueDate || transferForm.effectiveDate,
          description: `Deposit top-up — unit transfer to ${newUnitDoc?.unitNumber || "new unit"}`,
          metadata: { unitTransfer: true, transferEffectiveDate: transferForm.effectiveDate },
        });
        toast.success(`${termTenant} transferred and deposit top-up invoice created`);
      } catch {
        toast.success(`${termTenant} transferred successfully`);
        toast.warning("Deposit top-up invoice could not be created automatically — please create it manually");
      }
    } else if (transferForm.reduceDeposit && transferFiltered.depositDiff < 0) {
      toast.success(`${termTenant} transferred and deposit record reduced to match new ${termUnit.toLowerCase()}`);
    } else {
      toast.success(`${termTenant} ${termUnit.toLowerCase()} transferred successfully`);
    }

    setShowTransferModal(false);
    await reloadTenantListAfterChange();
    await dispatch(getUnits({ business: currentCompany._id }));
  } catch (error) {
    toast.error(error?.response?.data?.message || error?.response?.data?.error || error?.message || "Failed to transfer tenant unit");
  } finally {
    setIsTransferring(false);
  }
}, [canUpdateTenant, transferForm, transferFiltered, currentCompany, dispatch, reloadTenantListAfterChange]);

  const handleReviewRent = () => {
    if (!canUpdateTenant) {
      toast.warning("You do not have permission to review tenant rent");
      return;
    }
    if (selectedTenants.length === 0) {
      toast.warning("Please select one tenant to review rent for");
      return;
    }
    if (selectedTenants.length > 1) {
      toast.warning("Please select only one tenant to review rent for");
      return;
    }

    const selectedTenant = transformedTenants.find((tenant) => tenant.id === selectedTenants[0]);
    const firstName = (selectedTenant?.tenantName || "Tenant").split(" ")[0];
    const tabTitle = `${firstName}-${selectedTenant?.tenantCode || "TT0000"}`;

    navigate(`/tenant/${selectedTenants[0]}/statement`, {
      state: {
        tabTitle,
        initialTab: "reviews",
        openReviewForm: true,
      },
    });
    setActionMenuOpen(false);
  };

  const handleOpenTerminateTenant = () => {
    if (!canTerminateTenant) {
      toast.warning("You do not have permission to terminate tenants");
      return;
    }
    if (selectedTenants.length === 0) {
      toast.warning("Please select one tenant to terminate");
      return;
    }
    if (selectedTenants.length > 1) {
      toast.warning("Please select only one tenant to terminate");
      return;
    }
    if (!selectedPrimaryTenant?.canTerminate) {
      toast.warning("Only active tenants can be terminated from this list.");
      return;
    }

    setTerminationForm({
      tenantId: selectedTenants[0],
      effectiveDate: new Date().toISOString().slice(0, 10),
      reason: "",
    });
    setShowTerminateModal(true);
    setActionMenuOpen(false);
  };

  const confirmTerminateTenant = async () => {
    if (!canUpdateTenant) {
      toast.warning("You do not have permission to terminate tenants");
      return;
    }
    if (!terminationForm.tenantId || !terminationForm.effectiveDate) {
      toast.error("Termination date is required");
      return;
    }

    setIsTerminating(true);
    try {
      const response = await adminRequests.put(`/tenants/status/${terminationForm.tenantId}`, {
        business: currentCompany?._id,
        status: "terminated",
        terminationDate: terminationForm.effectiveDate,
        moveOutDate: terminationForm.effectiveDate,
        terminationReason: terminationForm.reason,
      });

      toast.success(response?.data?.message || `${termTenant} terminated successfully`);
      const terminatedTenantId = terminationForm.tenantId;
      setShowTerminateModal(false);
      setTerminationForm({ tenantId: "", effectiveDate: "", reason: "" });
      setSelectedTenants([]);
      setSelectAll(false);
      // a held deposit is the next thing to deal with at move-out
      if (Number(selectedPrimaryTenant?.depositHeld || 0) > 0.009) setDepositSettlementTenantId(terminatedTenantId);

      await Promise.all([
        reloadTenantListAfterChange(),
        dispatch(getUnits({ business: currentCompany._id })),
      ]);
    } catch (error) {
      toast.error(
        error?.response?.data?.message ||
          error?.response?.data?.error ||
          error?.message ||
          "Failed to terminate tenant"
      );
    } finally {
      setIsTerminating(false);
    }
  };

  const handleOpenRestoreTenant = () => {
    if (!canUpdateTenant) { toast.warning("You do not have permission to update tenants"); return; }
    if (selectedTenants.length !== 1) { toast.warning("Select exactly one tenant to restore"); return; }
    if (!selectedPrimaryTenant?.canRestore) { toast.warning("Only terminated tenants can be restored"); return; }
    setRestoreForm({ tenantId: selectedTenants[0], notes: "" });
    setShowRestoreModal(true);
    setActionMenuOpen(false);
  };

    const confirmRestoreTenant = async () => {
    if (!canUpdateTenant) { toast.warning("You do not have permission to update tenants"); return; }
    if (!restoreForm.tenantId) { toast.error(`No ${termTenant.toLowerCase()} selected`); return; }
    setIsRestoring(true);
    try {
      const response = await adminRequests.put(`/tenants/status/${restoreForm.tenantId}`, {
        business: currentCompany?._id,
        status: "active",
      });
      toast.success(response?.data?.message || `${termTenant} restored successfully`);
      setShowRestoreModal(false);
      setRestoreForm({ tenantId: "", notes: "" });
      setSelectedTenants([]);
      setSelectAll(false);
      await Promise.allSettled([
        reloadTenantListAfterChange(),
        dispatch(getUnits({ business: currentCompany._id })),
        getLeases(dispatch, currentCompany._id, "active"),
      ]);
    } catch (error) {
      toast.error(
        error?.response?.data?.message ||
          error?.response?.data?.error ||
          error?.message ||
          "Failed to restore tenant"
      );
    } finally {
      setIsRestoring(false);
    }
  };

  const handleOpenRollbackTransfer = () => {
    if (!canUpdateTenant) { toast.warning("You do not have permission to update tenants"); return; }
    if (selectedTenants.length !== 1) { toast.warning("Select exactly one tenant to roll back"); return; }
    if (!selectedPrimaryTenant?.canRollbackTransfer) { toast.warning("This tenant has no recent unit transfer to roll back"); return; }
    setRollbackTransferTenantId(selectedTenants[0]);
    setShowRollbackTransferModal(true);
    setActionMenuOpen(false);
  };

  const confirmRollbackTransfer = async () => {
    if (!canUpdateTenant) { toast.warning("You do not have permission to update tenants"); return; }
    if (!rollbackTransferTenantId) { toast.error(`No ${termTenant.toLowerCase()} selected`); return; }
    setIsRollingBackTransfer(true);
    try {
      const response = await adminRequests.post(`/tenants/${rollbackTransferTenantId}/rollback-transfer`, {
        business: currentCompany?._id,
      });
      toast.success(response?.data?.message || "Unit transfer rolled back successfully");
      setShowRollbackTransferModal(false);
      setRollbackTransferTenantId("");
      await Promise.allSettled([
        reloadTenantListAfterChange(),
        dispatch(getUnits({ business: currentCompany._id })),
      ]);
    } catch (error) {
      toast.error(
        error?.response?.data?.message ||
          error?.response?.data?.error ||
          error?.message ||
          "Failed to roll back unit transfer"
      );
    } finally {
      setIsRollingBackTransfer(false);
    }
  };

  const handleMoveOutInspection = useCallback((tenantId) => {
    const rawTenant = (Array.isArray(tenantsData) ? tenantsData : []).find(
      (t) => normalizeId(t._id) === normalizeId(tenantId)
    );
    const unitId = normalizeId(rawTenant?.unit?._id || rawTenant?.unit) || "";
    const propertyId = normalizeId(rawTenant?.unit?.property?._id || rawTenant?.unit?.property) || "";
    const draftKey = currentCompany?._id && (currentUser?._id || currentUser?.id)
      ? `milik:draft:insp-modal:${currentCompany._id}:${currentUser?._id || currentUser?.id || "u"}`
      : null;
    if (draftKey) {
      try {
        window.sessionStorage.setItem(draftKey, JSON.stringify({
          form: {
            type: "move_out",
            status: "scheduled",
            tenant: normalizeId(tenantId) || "",
            unit: unitId,
            property: propertyId,
            inspectorName: "",
            scheduledDate: new Date().toISOString().slice(0, 10),
            completedDate: "",
            nextInspectionDate: "",
            score: "",
            issuesFound: "0",
            photosCount: "0",
            tenantPresent: false,
            recommendations: "",
            notes: "",
          },
        }));
      } catch {}
    }
    navigate("/inspections");
  }, [currentCompany, currentUser, tenantsData, navigate]);

  const handleResetFilters = () => {
    const resetState = {
      property: "any",
      status: defaultStatusFilter,
      balanceScope: "any",
      search: "",
      tenantName: "",
      tenantCode: "",
    };
    setDraftFilters(resetState);
    setAppliedFilters(resetState);
    setCurrentPage(1);
  };

  // ===== CRUD ACTIONS =====
  const handleDeleteSelectedTenants = async () => {
    if (!canDeleteTenant) {
      toast.warning("You do not have permission to delete tenants");
      return;
    }
    if (selectedTenants.length === 0) {
      toast.warning("Please select at least one tenant to delete");
      return;
    }
    if (selectedDeletableTenants.length === 0) {
      toast.warning("Selected tenants are protected because they are still active, have balances, or already have transaction history.");
      return;
    }
    setShowDeleteModal(true);
  };

  const confirmDeleteTenants = async () => {
    if (!canDeleteTenant) {
      toast.warning("You do not have permission to delete tenants");
      return;
    }
    const skippedCount = selectedTenantRows.length - selectedDeletableTenants.length;
    setIsDeleting(false);
    setShowDeleteModal(false);
    setSelectedTenants([]);
    setSelectAll(false);
    setActionMenuOpen(false);

    const batchResult = await dispatch(
      batchDeleteTenants(selectedDeletableTenants.map((tenant) => tenant.id))
    ).unwrap().catch((error) => error);
    const successCount = batchResult?.succeeded?.length ?? batchResult?.succeededCount ?? 0;
    const failCount = batchResult?.failed?.length ?? batchResult?.failedCount ?? selectedDeletableTenants.length;

    if (successCount > 0) toast.success(`Successfully deleted ${successCount} tenant(s).`);
    if (skippedCount > 0) toast.info(`${skippedCount} tenant(s) skipped — they have balances or transaction history.`);
    if (failCount > 0) {
      const reasons = (batchResult?.failed || [])
        .slice(0, 3)
        .map((f) => f.reason)
        .filter(Boolean)
        .join("; ");
      toast.error(`Failed to delete ${failCount} tenant(s).${reasons ? ` ${reasons}` : ""}`);
    }

    if (currentCompany?._id) reloadTenantListAfterChange();
  };

  // ---------------------------
  // EXCEL IMPORT/EXPORT HANDLERS
  // ---------------------------
  const handleDownloadTemplate = () => {
    downloadTenantsTemplate(units || []);
    toast.info(`${termTenants} import template downloaded!`);
  };

  const handleBulkImport = async (validRecords) => {
    try {
      const response = await adminRequests.post("/tenants/bulk-import", {
        tenants: validRecords,
        business: currentCompany._id,
      }, { timeout: 0 });

      await Promise.all([
        reloadTenantListAfterChange(1),
        dispatch(getUnits({ business: currentCompany._id })),
      ]);
      setCurrentPage(1);

      return response.data?.data || { successful: [], failed: [] };
    } catch (error) {
      console.error("Bulk import error:", error);
      throw new Error(error.response?.data?.message || "Failed to import tenants");
    }
  };

  // Prints EVERY tenant matching the current filters (all pages, not just the one on screen), grouped by property
  // like the list itself, with per-property subtotals and a grand total.
  const handlePrintList = async () => {
    const isArrearsFilter = appliedFilters.balanceScope === "with_balance";
    let raw;
    try {
      const bodies = await fetchAllPages(async (page, limit) => {
        const params = { ...buildTenantParams(page), limit };
        return (await adminRequests.get(`/tenants?${new URLSearchParams(params)}`)).data;
      }, 500);
      raw = bodies.flatMap(tenantListRows);
    } catch {
      toast.error(`Could not load the ${termTenants.toLowerCase()} to print`);
      return;
    }
    if (!raw.length) {
      toast.warning(`No ${termTenants.toLowerCase()} to print`);
      return;
    }

    const rows = raw.map((t) => {
      const lease = leaseByTenantId.get(normalizeId(t._id)) || null;
      const start = lease?.startDate || t.moveInDate;
      const end = lease?.endDate || t.moveOutDate;
      return {
        property: resolveTenantPropertyName(t) || "Not assigned",
        unit: t.unit?.unitNumber || t.unitNumber || "-",
        code: t.tenantCode || t.code || "-",
        name: t.name || "-",
        phone: t.phone || "-",
        rent: Number(t.rent || t.unit?.rent || lease?.rentAmount || 0),
        balance: Number(t.balance || 0),
        lease: start ? `${fmtDate(start)}${end ? ` – ${fmtDate(end)}` : ""}` : "-",
        status: computeOperationalStatus({ tenant: t }),
      };
    });
    const money = (n) => Number(n || 0).toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const totalBalance = rows.reduce((sum, r) => sum + r.balance, 0);
    const inArrears = rows.filter((r) => r.balance > 0.009).length;
    const statusLabel = tenantStatusQuery || (appliedFilters.status !== "any" ? appliedFilters.status : "All");
    const printedBy = [currentUser?.otherNames, currentUser?.surname].filter(Boolean).join(" ") || currentUser?.email || "";

    printTabularList({
      title: `${termTenants} List`,
      subtitle: isArrearsFilter ? `${termTenants} with an outstanding balance` : `Grouped by ${termProperty.toLowerCase()}`,
      company: currentCompany || {},
      filters: [
        [termProperty, appliedFilters.property && appliedFilters.property !== "any" ? appliedFilters.property : "All"],
        ["Status", statusLabel.charAt(0).toUpperCase() + statusLabel.slice(1)],
        ["Balance", isArrearsFilter ? "With balance only" : ""],
        ["Search", appliedFilters.search || appliedFilters.tenantName || appliedFilters.tenantCode || ""],
      ],
      printedBy,
      summaryItems: [
        [termTenants, rows.length.toLocaleString()],
        ["Monthly rent", money(rows.reduce((sum, r) => sum + r.rent, 0))],
        ["Outstanding", money(totalBalance), totalBalance > 0.009 ? "neg" : ""],
        ["In arrears", inArrears.toLocaleString()],
      ],
      noun: [termTenant.toLowerCase(), termTenants.toLowerCase()],
      groupNoun: [termProperty.toLowerCase(), termProperties.toLowerCase()],
      groupBy: (r) => r.property,
      columns: [
        { label: "#", value: (r, i) => i + 1 },
        { label: termUnit, value: (r) => r.unit, narrow: true },
        { label: "A/C no.", value: (r) => r.code, narrow: true },
        { label: `${termTenant} name`, value: (r) => r.name },
        { label: "Phone", value: (r) => r.phone, narrow: true },
        { label: termRent, value: (r) => money(r.rent), sum: (r) => r.rent, align: "right" },
        { label: "Balance", value: (r) => money(r.balance), sum: (r) => r.balance, align: "right", tone: (r) => (r.balance > 0.009 ? "neg" : r.balance < -0.009 ? "pos" : "") },
        { label: "Lease period", value: (r) => r.lease, narrow: true },
        { label: "Status", value: (r) => r.status.charAt(0).toUpperCase() + r.status.slice(1), narrow: true },
      ],
      rows,
    });
  };

  // exports every tenant matching the filters (same as Print), not just the page on screen
  const handleExportToExcel = async () => {
    let raw;
    try {
      const bodies = await fetchAllPages(async (page, limit) => {
        const params = { ...buildTenantParams(page), limit };
        return (await adminRequests.get(`/tenants?${new URLSearchParams(params)}`)).data;
      }, 500);
      raw = bodies.flatMap(tenantListRows);
    } catch {
      toast.error(`Could not load the ${termTenants.toLowerCase()} to export`);
      return;
    }
    if (!raw.length) {
      toast.warning(`No ${termTenants.toLowerCase()} to export`);
      return;
    }
    exportTenantsToExcel(raw);
    toast.info(`${termTenants} exported successfully!`);
  };

  // ===== FILTER OPTIONS =====
  const uniqueProperties = useMemo(() => {
    const propertyNames = properties
      .map((p) => p.propertyName || p.name)
      .filter(Boolean);
    return ["any", ...Array.from(new Set(propertyNames)).sort()];
  }, [properties]);

  const statusOptions = isTerminatedView ? ["terminated", "any"] : ["active", "inactive", "any"];
  const balanceScopeOptions = ["any", "with_balance"];

  // Stable option arrays — avoids busting AppSelect's internal useMemo on every render
  const uniquePropertyOptions = useMemo(() => uniqueProperties.filter((p) => p !== "any").map((p) => ({ value: p, label: p })), [uniqueProperties]);
  const statusSelectOptions   = useMemo(() => statusOptions.filter((s) => s !== "any").map((s) => ({ value: s, label: s.charAt(0).toUpperCase() + s.slice(1) })), [statusOptions]);

  // useCallback-stabilized so it doesn't defeat MilikTable's own React.memo — an inline arrow
  // function here would get a new reference every render (every filter keystroke), forcing the
  // whole table (up to pageSize rows) to re-render even though the row data itself hasn't changed.
  const renderRow = useCallback((tenant) => (
    <>
      <td className="px-3 py-1.5 border-r border-gray-100 overflow-hidden">
        <span className="font-medium text-slate-700 truncate block">{toListingCaps(tenant.unitNumber)}</span>
      </td>
      <td className="px-3 py-1.5 border-r border-gray-100 overflow-hidden">
        <span className="font-mono text-[10px] text-slate-500 tracking-wide truncate block">{toListingCaps(tenant.tenantCode)}{tenant.lastSmsAt && <span className="ml-1.5 border border-slate-300 px-1 text-[9px] font-bold uppercase text-slate-500" title={`SMS sent ${fmtDate(tenant.lastSmsAt)}`}>SMS</span>}{tenant.lastEmailAt && <span className="ml-1.5 border border-slate-300 px-1 text-[9px] font-bold uppercase text-slate-500" title={`Emailed ${fmtDate(tenant.lastEmailAt)}`}>EMAIL</span>}</span>
      </td>
      <td className="px-3 py-1.5 border-r border-gray-100 overflow-hidden group/name">
        <div className="flex items-center gap-1 min-w-0">
          <span className="shrink-0 max-w-[60%] truncate font-semibold text-slate-900 leading-tight" title={toListingCaps(tenant.tenantName)}>{toListingCaps(tenant.tenantName)}</span>
          {tenant.email && tenant.email !== "-" && (
            <span className="min-w-0 truncate text-[10px] normal-case text-slate-500" title={tenant.email}>{tenant.email}</span>
          )}
          <button
            onClick={(e) => { e.stopPropagation(); const firstName = (tenant.tenantName || "Tenant").split(" ")[0]; navigate(`/tenant/${tenant.id}/statement`, { state: { tabTitle: `${firstName}-${tenant.tenantCode || "TT0000"}` } }); }}
            className="flex-shrink-0 opacity-0 group-hover/name:opacity-100 rounded p-0.5 text-[#0B3B2E] hover:bg-[#0B3B2E] hover:text-white transition-all"
            title="Open statement"
          ><FaChartLine size={9} /></button>
        </div>
        {tenant.expiryWarning?.hasWarning && <div className="text-[10px] font-semibold text-red-600 leading-tight truncate">{tenant.expiryWarning.summary}</div>}
      </td>
      {isTerminatedView ? (
        <>
          <td className="px-3 py-1.5 border-r border-gray-100 text-slate-700 overflow-hidden"><span className="truncate block">{tenant.terminationDate}</span></td>
          <td className="px-3 py-1.5 border-r border-gray-100 text-slate-700 overflow-hidden"><span className="truncate block">{tenant.moveOutDate}</span></td>
          <td className="px-3 py-1.5 border-r border-gray-100 text-right whitespace-nowrap">
            {tenant.balance < -0.009 ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">CR&nbsp;{Math.abs(tenant.balance).toLocaleString("en-KE", { minimumFractionDigits: 2 })}</span>
            ) : tenant.balance > 0.009 ? (
              <span className="font-bold text-red-600">Ksh {tenant.balance.toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
            ) : <span className="text-slate-300">—</span>}
          </td>
          <td className="px-3 py-1.5 border-r border-gray-100 text-right font-semibold tabular-nums text-slate-700 whitespace-nowrap">
            {tenant.depositHeld > 0.009
              ? `Ksh ${tenant.depositHeld.toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
              : <span className="text-slate-300">—</span>}
          </td>
          <td className="px-3 py-1.5 border-r border-gray-100 text-center" onClick={(e) => e.stopPropagation()}>
            {tenant.settlementStatus === "DEPOSIT_TO_SETTLE" ? (
              <button
                type="button"
                title="Settle this deposit"
                onClick={() => setDepositSettlementTenantId(tenant.id)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-100"
              ><FaHandshake size={9} /> Settle Deposit</button>
            ) : (
              <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                tenant.settlementStatus === "SETTLED" ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                : tenant.settlementStatus === "CREDIT_DUE" ? "bg-blue-50 text-blue-700 border-blue-200"
                : "bg-red-50 text-red-700 border-red-200"
              }`}>{tenant.settlementStatus.replace(/_/g, " ").toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase())}</span>
            )}
          </td>
          <td className="px-3 py-1.5 border-r border-gray-100 text-slate-700">{tenant.depositHeldBy}</td>
        </>
      ) : (
        <>
          <td className="px-3 py-1.5 border-r border-gray-100 overflow-hidden">
            {tenant.phone && tenant.phone !== "-"
              ? <span className="text-[11px] font-medium text-slate-700 truncate block">{tenant.phone}</span>
              : <span className="text-slate-300">—</span>}
          </td>
          <td className="px-3 py-1.5 border-r border-gray-100 text-right font-semibold text-slate-700 whitespace-nowrap">{tenant.rent}</td>
          <td className="px-3 py-1.5 border-r border-gray-100 text-right whitespace-nowrap">
            {tenant.balance < -0.009 ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">CR&nbsp;{Math.abs(tenant.balance).toLocaleString("en-KE", { minimumFractionDigits: 2 })}</span>
            ) : tenant.balance > 0.009 ? (
              <span className="font-bold text-red-600">Ksh {tenant.balance.toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
            ) : <span className="text-slate-300">—</span>}
          </td>
          <td className="px-3 py-1.5 border-r border-gray-100 whitespace-nowrap">
            {tenant.startDate === "-" && tenant.endDate === "-" ? (
              <span className="text-slate-300">—</span>
            ) : (
              <>
                <span className="text-slate-600">{tenant.startDate}</span>
                <span className="text-slate-300 mx-1.5">→</span>
                {tenant.endDate === "-" ? <span className="text-slate-400 italic text-[10px]">open</span> : <span className={tenant.expiryWarning?.hasWarning ? "font-semibold text-red-600" : "text-slate-600"}>{tenant.endDate}</span>}
              </>
            )}
          </td>
          <td className="px-3 py-1.5 text-center">
            <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border ${
              tenant.status === "active" ? "bg-emerald-50 text-emerald-700 border-emerald-200"
              : tenant.status === "terminated" ? "bg-red-50 text-red-700 border-red-200"
              : "bg-slate-100 text-slate-600 border-slate-200"
            }`}>{tenant.statusLabel}</span>
            {tenant.expiryWarning?.hasWarning && <div className="mt-0.5"><span className="inline-flex items-center rounded-full bg-red-50 border border-red-200 px-1.5 py-0.5 text-[9px] font-bold text-red-600">Expiring</span></div>}
          </td>
        </>
      )}
    </>
  ), [isTerminatedView, navigate]);

  // ===== RENDER =====
  return (
    <DashboardLayout lockContentScroll>
      <div className="flex flex-col h-full min-h-0 p-0 bg-gray-50 overflow-hidden">
        <ListToolbar>
          <AppSelect
            value={draftFilters.property !== "any" ? draftFilters.property : ""}
            onChange={(v) => setDraftFilters({ ...draftFilters, property: v ?? "any" })}
            options={uniquePropertyOptions}
            placeholder="All Properties"
            searchable
            clearable
            compact
          />
          <AppSelect
            value={draftFilters.status !== "any" ? draftFilters.status : ""}
            onChange={(v) => setDraftFilters({ ...draftFilters, status: v ?? "any" })}
            options={statusSelectOptions}
            placeholder="All Status"
            clearable
            compact
          />
          <AppSelect
            value={draftFilters.balanceScope !== "any" ? draftFilters.balanceScope : ""}
            onChange={(v) => setDraftFilters({ ...draftFilters, balanceScope: v ?? "any" })}
            options={[{ value: "with_balance", label: "With Balance" }]}
            placeholder="All Balances"
            clearable
            compact
          />

          <ListToolbar.Divider />

          <ListToolbar.Input width="w-24" type="text" placeholder="Name" value={draftFilters.tenantName}
            onChange={(e) => setDraftFilters({ ...draftFilters, tenantName: normalizeUppercaseInput(e.target.value) })} />
          <ListToolbar.Input width="w-24" type="text" placeholder="Code (TT####)" value={draftFilters.tenantCode}
            onChange={(e) => setDraftFilters({ ...draftFilters, tenantCode: normalizeUppercaseInput(e.target.value) })} />
          <ListToolbar.Input width="w-28" type="text" placeholder={isTerminatedView ? "Search terminated…" : "Search tenants…"} value={draftFilters.search}
            onChange={(e) => setDraftFilters({ ...draftFilters, search: normalizeUppercaseInput(e.target.value) })} />

          <ListToolbar.Divider />

          <ListToolbar.Button icon={FaSearch} onClick={() => { setAppliedFilters(draftFilters); setCurrentPage(1); }}>Search</ListToolbar.Button>
          <ListToolbar.Button icon={FaRedoAlt} variant="dark" onClick={handleResetFilters}>Reset</ListToolbar.Button>
          {canUpdateTenant && (
            <ListToolbar.Button icon={FaEdit} variant="outline" onClick={handleEditTenant} disabled={selectedTenants.length !== 1}>Edit</ListToolbar.Button>
          )}
          {selectedTenants.length > 0 && (
            <span className="shrink-0 text-[10px] font-semibold text-slate-500 tabular-nums">{selectedTenants.length} selected</span>
          )}

          <ListToolbar.Divider />

          <ListToolbar.Button ref={actionMenuBtnRef} icon={FaEllipsisV} onClick={() => setActionMenuOpen((open) => !open)}>Actions</ListToolbar.Button>
          <ListToolbar.Menu open={actionMenuOpen} onClose={() => setActionMenuOpen(false)} anchorRef={actionMenuBtnRef} width="w-64">
            <div className="border-b border-gray-100 bg-slate-50 px-3 py-2">
              <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
                {selectedTenants.length === 0
                  ? `No ${termTenant.toLowerCase()} selected`
                  : `${selectedTenants.length} ${selectedTenants.length !== 1 ? termTenants.toLowerCase() : termTenant.toLowerCase()} selected`}
              </p>
            </div>

            <ListToolbar.MenuItem icon={FaFileInvoiceDollar} disabled={!menuHasSel} onClick={handleViewStatement}>
              View Statement
              {menuHasMulti && <span className="ml-auto text-[10px] text-slate-400">1st selected</span>}
            </ListToolbar.MenuItem>
            <ListToolbar.MenuItem icon={FaMoneyBillWave} disabled={!menuHasSel} onClick={handleViewReceipts}>
              View Receipts
              {menuHasMulti && <span className="ml-auto text-[10px] text-slate-400">1st selected</span>}
            </ListToolbar.MenuItem>
            <ListToolbar.MenuItem icon={FaHandshake} disabled={!menuHasOneSel} onClick={handleOpenAgreement}>
              {termTenant} Agreement
              {!menuHasSel && <span className="ml-auto text-[10px] text-slate-400">select 1</span>}
              {menuHasMulti && <span className="ml-auto text-[10px] text-slate-400">select 1</span>}
            </ListToolbar.MenuItem>

            {canUpdateTenant && (
              <>
                <div className="border-t border-gray-100" />
                <ListToolbar.MenuItem icon={FaUserEdit} disabled={!menuHasOneSel} onClick={handleEditTenant}>
                  Edit {termTenant} Details
                  {!menuHasOneSel && <span className="ml-auto text-[10px] text-slate-400">select 1</span>}
                </ListToolbar.MenuItem>
                <ListToolbar.MenuItem icon={FaExchangeAlt} disabled={!menuCanTransfer} onClick={handleTransferUnit}>
                  Transfer Unit
                  {!menuHasOneSel && <span className="ml-auto text-[10px] text-slate-400">select 1</span>}
                  {menuHasOneSel && !selectedPrimaryTenant?.canTransfer && <span className="ml-auto text-[10px] text-slate-400">not eligible</span>}
                </ListToolbar.MenuItem>
                <ListToolbar.MenuItem icon={FaUndoAlt} disabled={!menuCanRollbackTransfer} onClick={handleOpenRollbackTransfer}>
                  Rollback Last Transfer
                  {menuHasOneSel && !selectedPrimaryTenant?.canRollbackTransfer && <span className="ml-auto text-[10px] text-slate-400">not eligible</span>}
                </ListToolbar.MenuItem>
                <ListToolbar.MenuItem icon={FaChartLine} disabled={!menuHasOneSel} onClick={handleReviewRent}>
                  Review Rent
                  {!menuHasOneSel && <span className="ml-auto text-[10px] text-slate-400">select 1</span>}
                </ListToolbar.MenuItem>

                <div className="border-t border-gray-100" />
                <ListToolbar.MenuItem icon={FaBolt} disabled={!menuHasSel} onClick={handleAddUtility}>
                  Add Utility
                  {menuHasMulti && <span className="ml-auto text-[10px] text-slate-400">{selectedTenants.length} {termTenants.toLowerCase()}</span>}
                </ListToolbar.MenuItem>
                <ListToolbar.MenuItem icon={FaTrash} disabled={!menuHasSel} onClick={handleRemoveUtility}>
                  Remove Utility
                  {menuHasMulti && <span className="ml-auto text-[10px] text-slate-400">{selectedTenants.length} {termTenants.toLowerCase()}</span>}
                </ListToolbar.MenuItem>

                <div className="border-t border-gray-100" />
                {!isTerminatedView && (
                  <ListToolbar.MenuItem icon={FaUserSlash} disabled={!menuCanTerminate} onClick={handleOpenTerminateTenant} className="text-amber-700">
                    Terminate {termTenant}
                    {!menuHasOneSel && <span className="ml-auto text-[10px] text-slate-400">select 1</span>}
                    {menuHasOneSel && !selectedPrimaryTenant?.canTerminate && <span className="ml-auto text-[10px] text-slate-400">not eligible</span>}
                  </ListToolbar.MenuItem>
                )}
                {isTerminatedView && (
                  <ListToolbar.MenuItem icon={FaHandshake} disabled={!menuHasOneSel} onClick={() => { setActionMenuOpen(false); setDepositSettlementTenantId(selectedPrimaryTenant?.id || ""); }} className="font-semibold text-[#0B3B2E]">
                    Settle Deposit
                    {!menuHasOneSel && <span className="ml-auto text-[10px] text-slate-400">select 1</span>}
                  </ListToolbar.MenuItem>
                )}
                {isTerminatedView && (
                  <ListToolbar.MenuItem icon={FaRedoAlt} disabled={!menuCanRestore} onClick={handleOpenRestoreTenant} className="font-semibold">
                    Restore {termTenant}
                    {!menuHasOneSel && <span className="ml-auto text-[10px] text-slate-400">select 1</span>}
                  </ListToolbar.MenuItem>
                )}
              </>
            )}

            <div className="border-t border-gray-100" />
            <ListToolbar.MenuItem icon={FaSms} onClick={() => { setActionMenuOpen(false); setShowCommunicationModal(true); }}>
              SMS {termTenants}
              {menuHasSel && <span className="ml-auto text-[10px] text-slate-400">{selectedTenants.length} selected</span>}
            </ListToolbar.MenuItem>

            {canDeleteTenant && (
              <>
                <div className="border-t border-gray-100" />
                <ListToolbar.MenuItem icon={FaTrash} disabled={!menuHasDeletable} onClick={handleDeleteSelectedTenants} className="font-semibold text-red-600">
                  Delete {termTenant}(s)
                  {menuHasDeletable
                    ? <span className="ml-auto text-[10px]">{selectedDeletableTenants.length} eligible</span>
                    : <span className="ml-auto text-[10px] text-slate-400">none eligible</span>}
                </ListToolbar.MenuItem>
              </>
            )}
          </ListToolbar.Menu>

          {(isTerminatedView || canCreateTenant) && (
            <ListToolbar.Button icon={FaPlus} variant="accent" onClick={() => isTerminatedView ? navigate("/invoices/new") : navigate("/tenant/new")}>
              {isTerminatedView ? "Final Billing" : "Add"}
            </ListToolbar.Button>
          )}
          {canCreateTenant && !isTerminatedView && (
            <ListToolbar.Button variant="accent" onClick={() => setShowImportModal(true)}>
              <FaFileExport size={7} className="rotate-180" /> Import
            </ListToolbar.Button>
          )}
          <ListToolbar.Button icon={FaPrint} variant="dark" onClick={handlePrintList}>Print</ListToolbar.Button>
          <ListToolbar.Button icon={FaFileExport} variant="outline" onClick={handleExportToExcel}>Export</ListToolbar.Button>
        </ListToolbar>

        {/* ===== TENANTS TABLE ===== */}
        <MilikTable
          columns={[
            { label: termUnit, width: "7%" },
            { label: "A/C #", width: "8%" },
            { label: termTenant, width: "30%" },
            ...(isTerminatedView ? [
              { label: "Terminated", width: "11%" },
              { label: "Move-out", width: "10%" },
              { label: "Final Balance", align: "right", width: "11%" },
              { label: "Deposit Held", align: "right", width: "11%" },
              { label: "Settlement", align: "center", width: "11%" },
              { label: "Held By", width: "10%" },
            ] : [
              { label: "Phone", width: "11%" },
              { label: termRent, align: "right", width: "10%" },
              { label: "Balance", align: "right", width: "12%" },
              { label: "Lease Period", width: "15%" },
              { label: "Status", align: "center", width: "7%" },
            ]),
          ]}
          rows={currentTenants}
          rowKey="id"
          loading={tableLoading && currentTenants.length === 0}
          empty={isTerminatedView ? `No terminated ${termTenants.toLowerCase()} found. Try adjusting filters.` : `No ${termTenants.toLowerCase()} found. Try adjusting filters or create a new ${termTenant.toLowerCase()}.`}
          groupBy={(tenant) => toListingCaps(tenant.propertyName)}
          checkboxes
          allChecked={selectAll}
          someChecked={selectedTenants.length > 0 && !selectAll}
          onCheckAll={handleSelectAll}
          isChecked={(tenant) => selectedTenantsSet.has(tenant.id)}
          onCheckRow={(tenant) => handleSelectTenant(tenant.id)}
          onRowClick={(tenant) => handleSelectTenant(tenant.id)}
          isSelected={(tenant) => selectedTenantsSet.has(tenant.id)}
          rowClassName={(tenant) => tenant.expiryWarning?.hasWarning ? "border-red-200 bg-red-50/60 hover:bg-red-100/60" : ""}
          renderRow={renderRow}
        />

        <PaginationBar
          page={safeCurrentPage}
          pages={totalPages}
          total={tenantPagination.total || sortedFilteredTenants.length}
          pageSize={pageSize}
          onPageChange={setCurrentPage}
          onPageSizeChange={(n) => { setPageSize(n); setCurrentPage(1); }}
          loading={isFetchingTenants}
          label="tenants"
        />
      </div>

      {/* ===== DELETE CONFIRMATION MODAL ===== */}


{showTransferModal && (() => {
  const { currentDeposit, currentRent, currentPropertyName, allVacantUnits, uniqueProperties } = transferBase || {};
  const { filteredUnits, destUnit, destDeposit, destRent, destPropertyName, depositDiff, rentDiff } = transferFiltered;
  const diffCls = (v) => v > 0 ? "text-red-600" : v < 0 ? "text-emerald-600" : "text-slate-500";
  const diffLabel = (v) => v === 0 ? "No change" : (v > 0 ? `+Ksh ${fmtKES(Math.abs(v))}` : `-Ksh ${fmtKES(Math.abs(v))}`);
  return (
    <div className="fixed inset-0 z-[120] flex items-start justify-center overflow-y-auto bg-slate-950/45 px-4 py-6 backdrop-blur-[2px] sm:items-center">
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden border border-slate-200 bg-white shadow-2xl">

        {/* Header */}
        <div className="flex flex-shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-[#0B3B2E] px-4 py-3 text-white">
          <div className="flex items-center gap-2.5">
            <FaExchangeAlt size={14} />
            <div>
              <p className="text-[10px] font-bold uppercase tracking-widest text-white/60">Internal Transfer</p>
              <h3 className="flex items-center gap-2 text-sm font-black uppercase tracking-wide">Transfer Tenant to New Unit</h3>
            </div>
          </div>
          <button onClick={() => { if (!isTransferring) setShowTransferModal(false); }}
            className="text-white/70 transition-colors hover:text-white">
            <FaTimes size={13} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto">
          {/* Current tenant summary */}
          <div className="border-b border-slate-100 bg-slate-50 px-5 py-3">
            <div className="grid grid-cols-4 gap-3 text-xs">
              <div>
                <p className="font-bold uppercase tracking-wider text-slate-400">{termTenant}</p>
                <p className="mt-0.5 font-bold text-slate-900 truncate">{selectedPrimaryTenant?.tenantName || "-"}</p>
                <p className="text-slate-500">{selectedPrimaryTenant?.tenantCode || "-"}</p>
              </div>
              <div>
                <p className="font-bold uppercase tracking-wider text-slate-400">Current {termUnit}</p>
                <p className="mt-0.5 font-bold text-slate-900">{selectedPrimaryTenant?.unitNumber || "-"}</p>
                <p className="text-slate-500 truncate">{currentPropertyName}</p>
              </div>
              <div>
                <p className="font-bold uppercase tracking-wider text-slate-400">{termRent}</p>
                <p className="mt-0.5 font-bold text-slate-900">Ksh {fmtKES(currentRent)}</p>
              </div>
              <div>
                <p className="font-bold uppercase tracking-wider text-slate-400">Deposit Held</p>
                <p className="mt-0.5 font-bold text-slate-900">Ksh {fmtKES(currentDeposit)}</p>
              </div>
            </div>
          </div>

          <div className="space-y-4 px-5 py-4">
            {/* Unit search filters */}
            <div>
              <p className="mb-2 text-xs font-black uppercase tracking-wider text-slate-700">Available Vacant Units ({allVacantUnits.length})</p>
              <div className="flex flex-wrap gap-2">
                <AppSelect
                  value={transferForm.filterProperty}
                  onChange={(v) => setTransferForm((p) => ({ ...p, filterProperty: v ?? "" }))}
                  options={(uniqueProperties || []).map((prop) => ({ value: prop.id, label: prop.name }))}
                  placeholder="All properties"
                  searchable
                  clearable
                  size="sm"
                />
                <div className="relative">
                  <FaSearch className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400" size={9} />
                  <input
                    type="text"
                    placeholder="Search unit no."
                    value={transferForm.filterSearch}
                    onChange={(e) => setTransferForm((p) => ({ ...p, filterSearch: e.target.value }))}
                    className="h-7 rounded border border-slate-200 bg-white pl-6 pr-2 text-xs text-slate-700 outline-none focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20"
                  />
                </div>
              </div>
            </div>

            {/* Units list */}
            <div className="max-h-44 overflow-y-auto rounded-lg border border-slate-200">
              {filteredUnits.length === 0 ? (
                <div className="flex items-center justify-center py-6 text-xs text-slate-400">
                  {allVacantUnits.length === 0 ? `No vacant ${termUnit.toLowerCase()}s available for transfer` : `No ${termUnit.toLowerCase()}s match the current filters`}
                </div>
              ) : (
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-slate-50">
                    <tr>
                      <th className="px-3 py-2 text-left font-semibold text-slate-600">{termUnit}</th>
                      <th className="px-3 py-2 text-left font-semibold text-slate-600">{termProperty}</th>
                      <th className="px-3 py-2 text-right font-semibold text-slate-600">{termRent}</th>
                      <th className="px-3 py-2 text-right font-semibold text-slate-600">Deposit</th>
                      <th className="px-3 py-2 text-center font-semibold text-slate-600">Select</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredUnits.map((u) => {
                      const uId = normalizeId(u._id);
                      const isSelected = transferForm.newUnit === uId;
                      const uDeposit = Number(u.deposit || 0);
                      const uRent = Number(u.rent || 0);
                      return (
                        <tr key={uId}
                          onClick={() => setTransferForm((p) => ({
                            ...p,
                            newUnit: uId,
                            depositTopUp: Math.max(0, uDeposit - currentDeposit),
                            reduceDeposit: false,
                            invoiceTopUpNow: true,
                          }))}
                          className={`cursor-pointer border-t border-slate-100 transition ${isSelected ? "bg-[#0B3B2E]/5 font-semibold" : "hover:bg-slate-50"}`}>
                          <td className="px-3 py-2">
                            <span className={`font-bold ${isSelected ? "text-[#0B3B2E]" : "text-slate-900"}`}>{u.unitNumber}</span>
                          </td>
                          <td className="px-3 py-2 text-slate-600 max-w-[120px] truncate">{u.property?.propertyName || "-"}</td>
                          <td className="px-3 py-2 text-right text-slate-700">Ksh {fmtKES(uRent)}</td>
                          <td className="px-3 py-2 text-right text-slate-700">Ksh {fmtKES(uDeposit)}</td>
                          <td className="px-3 py-2 text-center">
                            {isSelected
                              ? <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-[#0B3B2E] text-white"><FaCheck size={8} /></span>
                              : <span className="inline-block h-5 w-5 rounded-full border-2 border-slate-300" />}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>

            {/* Comparison + deposit when unit selected */}
            {destUnit && (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Current</p>
                    <p className="mt-1 text-xs font-bold text-slate-800">{selectedPrimaryTenant?.unitNumber || "-"}</p>
                    <p className="text-[11px] text-slate-500 truncate">{currentPropertyName}</p>
                    <div className="mt-1.5 flex gap-3 text-[11px] text-slate-600">
                      <span>{termRent} <span className="font-bold">Ksh {fmtKES(currentRent)}</span></span>
                      <span>Dep <span className="font-bold">Ksh {fmtKES(currentDeposit)}</span></span>
                    </div>
                  </div>
                  <div className="rounded-lg border border-[#0B3B2E]/20 bg-[#0B3B2E]/5 px-3 py-2.5">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-[#0B3B2E]/60">New Unit</p>
                    <p className="mt-1 text-xs font-bold text-[#0B3B2E]">{destUnit.unitNumber}</p>
                    <p className="text-[11px] text-[#0B3B2E]/70 truncate">{destPropertyName}</p>
                    <div className="mt-1.5 flex gap-3 text-[11px]">
                      <span className={`font-semibold ${diffCls(rentDiff)}`}>
                        Rent Ksh {fmtKES(destRent)} {rentDiff !== 0 && <span>({diffLabel(rentDiff)})</span>}
                      </span>
                    </div>
                    <div className="mt-0.5 text-[11px]">
                      <span className={`font-semibold ${diffCls(depositDiff)}`}>
                        Dep Ksh {fmtKES(destDeposit)} {depositDiff !== 0 && <span>({diffLabel(depositDiff)})</span>}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Deposit top-up section */}
                {depositDiff > 0 ? (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 space-y-3">
                    <div className="flex items-center gap-2">
                      <div className="flex h-5 w-5 items-center justify-center rounded-full bg-amber-500 text-white shrink-0"><span className="text-[9px] font-black">!</span></div>
                      <p className="text-xs font-semibold text-amber-900">New unit needs Ksh {fmtKES(depositDiff)} more deposit</p>
                    </div>
                    <label className="flex cursor-pointer items-start gap-2.5">
                      <input
                        type="checkbox"
                        checked={!!transferForm.invoiceTopUpNow}
                        onChange={(e) => setTransferForm((p) => ({ ...p, invoiceTopUpNow: e.target.checked }))}
                        className="mt-0.5 rounded border-slate-300 text-[#0B3B2E]"
                      />
                      <span className="text-xs text-amber-900">
                        <span className="font-bold">Invoice the deposit top-up now</span> — generates a DEPOSIT_CHARGE invoice for the shortfall right after the transfer.
                      </span>
                    </label>
                    {transferForm.invoiceTopUpNow ? (
                      <>
                        <div className="grid grid-cols-2 gap-3">
                          <div>
                            <label className="mb-0.5 block text-xs font-semibold text-slate-700">Top-up amount <span className="text-red-500">*</span></label>
                            <input
                              type="number"
                              min="0"
                              value={transferForm.depositTopUp}
                              onChange={(e) => setTransferForm((p) => ({ ...p, depositTopUp: Math.max(0, Number(e.target.value || 0)) }))}
                              className="w-full rounded border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20"
                            />
                            <p className="mt-0.5 text-[10px] text-slate-400">Suggested: Ksh {fmtKES(depositDiff)}</p>
                          </div>
                          <div>
                            <label className="mb-0.5 block text-xs font-semibold text-slate-700">Invoice due date <span className="text-red-500">*</span></label>
                            <input
                              type="date"
                              value={transferForm.depositTopUpDueDate}
                              onChange={(e) => setTransferForm((p) => ({ ...p, depositTopUpDueDate: e.target.value }))}
                              className="w-full rounded border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20"
                            />
                          </div>
                        </div>
                        <p className="text-[11px] text-amber-700">
                          {Number(transferForm.depositTopUp) > 0
                            ? `A Ksh ${fmtKES(transferForm.depositTopUp)} DEPOSIT_CHARGE invoice will be created for this tenant after the transfer.`
                            : "Set the top-up amount above to auto-generate a deposit invoice, or uncheck above to handle manually."}
                        </p>
                      </>
                    ) : (
                      <p className="text-[11px] text-amber-700">No invoice will be created — handle the Ksh {fmtKES(depositDiff)} top-up with the tenant manually.</p>
                    )}
                  </div>
                ) : depositDiff < 0 ? (
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 space-y-2.5">
                    <p className="text-xs font-semibold text-emerald-800">
                      Surplus deposit — new unit requires <span className="font-black">Ksh {fmtKES(Math.abs(depositDiff))} less</span> than what's currently held.
                    </p>
                    <label className="flex cursor-pointer items-start gap-2.5">
                      <input
                        type="checkbox"
                        checked={!!transferForm.reduceDeposit}
                        onChange={(e) => setTransferForm((p) => ({ ...p, reduceDeposit: e.target.checked }))}
                        className="mt-0.5 rounded border-slate-300 text-[#0B3B2E]"
                      />
                      <span className="text-xs text-emerald-900">
                        <span className="font-bold">Reduce deposit record</span> from Ksh {fmtKES(currentDeposit)} → Ksh {fmtKES(destDeposit)} to match the new unit's requirement.
                        The Ksh {fmtKES(Math.abs(depositDiff))} surplus should be refunded to the tenant separately via a payment voucher.
                      </span>
                    </label>
                    {!transferForm.reduceDeposit && (
                      <p className="text-[11px] text-emerald-700">Leave unchecked to keep the existing deposit amount — useful when the landlord retains the full deposit.</p>
                    )}
                  </div>
                ) : (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-600">
                    Deposit amounts match — no top-up invoice required.
                  </div>
                )}
              </>
            )}

            {/* Transfer details */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-0.5 block text-xs font-semibold text-slate-700">Effective date <span className="text-red-500">*</span></label>
                <input
                  type="date"
                  value={transferForm.effectiveDate}
                  onChange={(e) => setTransferForm((p) => ({ ...p, effectiveDate: e.target.value }))}
                  className="w-full rounded border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20"
                />
              </div>
              <div>
                <label className="mb-0.5 block text-xs font-semibold text-slate-700">Reason</label>
                <TextArea
                  value={transferForm.reason}
                  onChange={(e) => setTransferForm((p) => ({ ...p, reason: e.target.value }))}
                  placeholder="Upgrade, relocation, preference match…"
                  maxLength={500}
                />
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex flex-shrink-0 items-center justify-between border-t border-slate-200 bg-slate-50 px-5 py-3">
          <p className="text-[11px] text-slate-400">
            {filteredUnits.length} unit{filteredUnits.length !== 1 ? "s" : ""} available
            {transferForm.newUnit && destUnit ? ` · ${destUnit.unitNumber} selected` : ""}
          </p>
          <div className="flex gap-2">
            <button
              onClick={() => { if (!isTransferring) setShowTransferModal(false); }}
              disabled={isTransferring}
              className="border border-slate-300 bg-white px-4 py-2 text-xs font-bold uppercase tracking-wide text-slate-700 hover:bg-slate-100 disabled:opacity-50">
              Cancel
            </button>
            <button
              onClick={confirmTransferUnit}
              disabled={isTransferring || !transferForm.newUnit}
              className="flex items-center gap-2 bg-[#0B3B2E] px-4 py-2 text-xs font-black uppercase tracking-wide text-white hover:bg-[#0A3127] disabled:opacity-50">
              {isTransferring ? "Transferring…" : "Transfer Unit"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
})()}
      {showTerminateModal && (
        <div className="fixed inset-0 z-[130] flex items-start justify-center overflow-y-auto bg-slate-950/45 px-4 py-6 backdrop-blur-[2px] sm:items-center">
          <div className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden border border-slate-200 bg-white shadow-2xl">
            <div className="flex flex-shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-[#0B3B2E] px-4 py-3 text-white">
              <h3 className="flex items-center gap-2 text-sm font-black uppercase tracking-wide">
                <FaUserSlash size={14} />
                Terminate Tenant
              </h3>
              <button
                onClick={() => { if (!isTerminating) setShowTerminateModal(false); }}
                disabled={isTerminating}
                className="text-white/70 transition-colors hover:text-white">
                <FaTimes size={13} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto bg-white px-5 py-4 space-y-4">
              <div className="border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                <p className="font-semibold">This will remove the tenant from active occupancy and future active billing flows.</p>
                <p className="mt-1 text-xs text-amber-800">
                  Historical invoices, receipts, balances, and statements remain intact. The unit is released back to vacant inventory using the same effective date.
                </p>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <div className="border border-slate-200 bg-slate-50 px-4 py-3">
                  <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-slate-500">{termTenant}</p>
                  <p className="mt-1 text-sm font-bold text-slate-900">{selectedPrimaryTenant?.tenantName || "-"}</p>
                  <p className="mt-1 text-xs text-slate-600">{selectedPrimaryTenant?.tenantCode || "-"}</p>
                </div>
                <div className="border border-slate-200 bg-slate-50 px-4 py-3">
                  <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-slate-500">Occupied Space</p>
                  <p className="mt-1 text-sm font-bold text-slate-900">{selectedPrimaryTenant?.unitNumber || "-"}</p>
                  <p className="mt-1 text-xs text-slate-600">{selectedPrimaryTenant?.propertyName || "-"}</p>
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-[10px] font-black uppercase tracking-wide text-slate-500">Effective move-out date</label>
                  <input
                    type="date"
                    max={new Date().toISOString().slice(0, 10)}
                    value={terminationForm.effectiveDate}
                    onChange={(e) => setTerminationForm((prev) => ({ ...prev, effectiveDate: e.target.value }))}
                    className="w-full border border-slate-200 px-4 py-3 text-sm focus:border-[#0B3B2E] focus:outline-none"
                  />
                  <p className="mt-1 text-[11px] text-slate-500">Future-dated termination is blocked so unit occupancy and billing remain consistent.</p>
                </div>
                <div>
                  <label className="mb-1.5 block text-[10px] font-black uppercase tracking-wide text-slate-500">Outstanding balance</label>
                  <div className="flex h-[50px] items-center border border-slate-200 bg-slate-50 px-4 text-sm font-bold text-slate-900">
                    Ksh {Number(selectedPrimaryTenant?.balance || 0).toLocaleString()}
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500">Outstanding balances remain collectible and visible after termination.</p>
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-[10px] font-black uppercase tracking-wide text-slate-500">Reason / notes</label>
                <TextArea
                  value={terminationForm.reason}
                  onChange={(e) => setTerminationForm((prev) => ({ ...prev, reason: e.target.value }))}
                  placeholder="Tenant moved out, lease ended, voluntary exit..."
                  maxLength={500}
                />
              </div>
            </div>
            <div className="flex flex-shrink-0 items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
              <button
                onClick={() => {
                  if (isTerminating) return;
                  setShowTerminateModal(false);
                }}
                disabled={isTerminating}
                className="border border-slate-300 bg-white px-4 py-2 text-xs font-bold uppercase tracking-wide text-slate-700 hover:bg-slate-100 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                onClick={confirmTerminateTenant}
                disabled={!canUpdateTenant || isTerminating}
                className="flex items-center gap-2 bg-red-600 px-4 py-2 text-xs font-black uppercase tracking-wide text-white hover:bg-red-700 disabled:opacity-50"
              >
                {isTerminating ? "Terminating..." : `Terminate ${termTenant}`}
              </button>
            </div>
          </div>
        </div>
      )}
      {showRestoreModal && (
        <div className="fixed inset-0 z-[130] flex items-start justify-center overflow-y-auto bg-slate-950/45 px-4 py-6 backdrop-blur-[2px] sm:items-center">
          <div className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden border border-slate-200 bg-white shadow-2xl">
            <div className="flex flex-shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-[#0B3B2E] px-4 py-3 text-white">
              <div className="flex items-center gap-2.5">
                <FaRedoAlt size={14} />
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-widest text-white/60">Restore</p>
                  <h3 className="flex items-center gap-2 text-sm font-black uppercase tracking-wide">Restore Tenant</h3>
                </div>
              </div>
              <button onClick={() => { if (!isRestoring) { setShowRestoreModal(false); } }}
                className="text-white/70 transition-colors hover:text-white">
                <FaTimes size={13} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto bg-white px-5 py-4 space-y-4">
              <div className="border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900">
                <p className="font-semibold">Re-activating this tenant will restore their occupancy and restart billing.</p>
                <p className="mt-0.5 text-emerald-700">The system will verify the unit is still vacant before completing the restoration.</p>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="border border-slate-200 bg-slate-50 px-3 py-2.5">
                  <p className="text-[10px] font-bold uppercase tracking-widest text-slate-500">{termTenant}</p>
                  <p className="mt-1 text-xs font-bold text-slate-900">{selectedPrimaryTenant?.tenantName || "-"}</p>
                  <p className="text-[11px] text-slate-500">{selectedPrimaryTenant?.tenantCode || "-"}</p>
                </div>
                <div className="border border-slate-200 bg-slate-50 px-3 py-2.5">
                  <p className="text-[10px] font-bold uppercase tracking-widest text-slate-500">{termUnit} / {termProperty}</p>
                  <p className="mt-1 text-xs font-bold text-slate-900">{selectedPrimaryTenant?.unitNumber || "-"}</p>
                  <p className="text-[11px] text-slate-500">{selectedPrimaryTenant?.propertyName || "-"}</p>
                </div>
                <div className="border border-slate-200 bg-slate-50 px-3 py-2.5">
                  <p className="text-[10px] font-bold uppercase tracking-widest text-slate-500">Terminated On</p>
                  <p className="mt-1 text-xs font-bold text-slate-900">{selectedPrimaryTenant?.terminationDate || "-"}</p>
                  {selectedPrimaryTenant?.terminationReason ? (
                    <p className="mt-0.5 text-[11px] italic text-slate-500 line-clamp-2">{selectedPrimaryTenant.terminationReason}</p>
                  ) : null}
                </div>
                <div className="border border-slate-200 bg-slate-50 px-3 py-2.5">
                  <p className="text-[10px] font-bold uppercase tracking-widest text-slate-500">Outstanding Balance</p>
                  <p className={`mt-1 text-xs font-black ${Math.abs(Number(selectedPrimaryTenant?.balance || 0)) > 0.009 ? "text-red-600" : "text-slate-900"}`}>
                    Ksh {Number(selectedPrimaryTenant?.balance || 0).toLocaleString()}
                  </p>
                  <p className="text-[11px] text-slate-500">Remains collectible after restore</p>
                </div>
              </div>

              <div className="border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-800">
                <p className="font-semibold">Conditions that must be met:</p>
                <ul className="mt-1 space-y-0.5 list-disc list-inside text-amber-700">
                  <li>The unit must currently be vacant (not occupied by another tenant)</li>
                  <li>The unit must still be assigned to this tenant on record</li>
                </ul>
                <p className="mt-1.5 text-[11px] text-amber-600">If these conditions are not met, the system will reject the restoration with a clear reason.</p>
              </div>

              <div>
                <label className="mb-1.5 block text-[10px] font-black uppercase tracking-wide text-slate-500">Restoration notes <span className="font-normal text-slate-400">(optional)</span></label>
                <TextArea
                  value={restoreForm.notes}
                  onChange={(e) => setRestoreForm((p) => ({ ...p, notes: e.target.value }))}
                  placeholder="Reason for restoring this tenant..."
                  maxLength={500}
                />
              </div>
            </div>

            <div className="flex flex-shrink-0 items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
              <button
                onClick={() => { if (!isRestoring) setShowRestoreModal(false); }}
                disabled={isRestoring}
                className="border border-slate-300 bg-white px-4 py-2 text-xs font-bold uppercase tracking-wide text-slate-700 hover:bg-slate-100 disabled:opacity-50">
                Cancel
              </button>
              <button
                onClick={confirmRestoreTenant}
                disabled={!canUpdateTenant || isRestoring}
                className="flex items-center gap-2 bg-[#0B3B2E] px-4 py-2 text-xs font-black uppercase tracking-wide text-white hover:bg-[#0A3127] disabled:opacity-50">
                {isRestoring ? "Restoring…" : `Restore ${termTenant}`}
              </button>
            </div>
          </div>
        </div>
      )}

      {showRollbackTransferModal && (
        <div className="fixed inset-0 z-[130] flex items-start justify-center overflow-y-auto bg-slate-950/45 px-4 py-6 backdrop-blur-[2px] sm:items-center">
          <div className="flex max-h-[90vh] w-full max-w-md flex-col overflow-hidden border border-slate-200 bg-white shadow-2xl">
            <div className="flex flex-shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-[#0B3B2E] px-4 py-3 text-white">
              <div className="flex items-center gap-2.5">
                <FaUndoAlt size={14} />
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-widest text-white/60">Rollback</p>
                  <h3 className="flex items-center gap-2 text-sm font-black uppercase tracking-wide">Rollback Last Transfer</h3>
                </div>
              </div>
              <button onClick={() => { if (!isRollingBackTransfer) setShowRollbackTransferModal(false); }}
                className="text-white/70 transition-colors hover:text-white">
                <FaTimes size={13} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto bg-white px-5 py-4 space-y-4">
              <div className="border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800">
                <p className="font-semibold">This moves the {termTenant.toLowerCase()} back to the unit they occupied before their most recent transfer.</p>
                <p className="mt-0.5 text-amber-700">It only proceeds if their current unit hasn't changed since that transfer, and the previous unit is still available.</p>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="border border-slate-200 bg-slate-50 px-3 py-2.5">
                  <p className="text-[10px] font-bold uppercase tracking-widest text-slate-500">{termTenant}</p>
                  <p className="mt-1 text-xs font-bold text-slate-900">{selectedPrimaryTenant?.tenantName || "-"}</p>
                  <p className="text-[11px] text-slate-500">{selectedPrimaryTenant?.tenantCode || "-"}</p>
                </div>
                <div className="border border-slate-200 bg-slate-50 px-3 py-2.5">
                  <p className="text-[10px] font-bold uppercase tracking-widest text-slate-500">Current {termUnit}</p>
                  <p className="mt-1 text-xs font-bold text-slate-900">{selectedPrimaryTenant?.unitNumber || "-"}</p>
                  <p className="text-[11px] text-slate-500">{selectedPrimaryTenant?.propertyName || "-"}</p>
                </div>
              </div>
            </div>

            <div className="flex flex-shrink-0 items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
              <button
                onClick={() => { if (!isRollingBackTransfer) setShowRollbackTransferModal(false); }}
                disabled={isRollingBackTransfer}
                className="border border-slate-300 bg-white px-4 py-2 text-xs font-bold uppercase tracking-wide text-slate-700 hover:bg-slate-100 disabled:opacity-50">
                Cancel
              </button>
              <button
                onClick={confirmRollbackTransfer}
                disabled={!canUpdateTenant || isRollingBackTransfer}
                className="flex items-center gap-2 bg-amber-600 px-4 py-2 text-xs font-black uppercase tracking-wide text-white hover:bg-amber-700 disabled:opacity-50">
                {isRollingBackTransfer ? "Rolling back…" : "Rollback Transfer"}
              </button>
            </div>
          </div>
        </div>
      )}

      {depositSettlementTenantId && (
        <DepositSettlementModal
          tenantId={depositSettlementTenantId}
          businessId={currentCompany?._id}
          canRefund={canRefundDeposit}
          onClose={() => setDepositSettlementTenantId("")}
          onSettled={refreshTenantList}
        />
      )}
      {showDeleteModal && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-950/45 px-4 py-6 backdrop-blur-[2px] sm:items-center">
          <div className="flex max-h-[90vh] w-full max-w-md flex-col overflow-hidden border border-slate-200 bg-white shadow-2xl">
            <div className="flex flex-shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-[#0B3B2E] px-4 py-3 text-white">
              <h3 className="flex items-center gap-2 text-sm font-black uppercase tracking-wide">
                <FaTrash size={13} />
                Confirm Delete
              </h3>
              <button
                onClick={() => setShowDeleteModal(false)}
                disabled={isDeleting}
                className="text-white/70 transition-colors hover:text-white disabled:opacity-50">
                <FaTimes size={13} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto bg-white px-5 py-4 space-y-3">
              <p className="text-xs text-slate-700">
                Delete <strong>{selectedDeletableTenants.length}</strong> eligible {termTenant.toLowerCase()} record(s).
              </p>
              <p className="text-xs font-semibold text-red-600">
                Only unused {termTenant.toLowerCase()} records will be deleted. Active or historical {termTenants.toLowerCase()} stay protected.
              </p>

              {selectedDeletableTenants.length > 0 && (
                <div className="border border-slate-200 bg-slate-50 p-3">
                  <p className="mb-1.5 text-[10px] font-black uppercase tracking-wide text-slate-500">Eligible {termTenants.toLowerCase()} to be deleted:</p>
                  <ul className="text-xs text-slate-700 space-y-1 max-h-32 overflow-y-auto">
                    {selectedDeletableTenants.slice(0, 10).map((tenant) => (
                      <li key={tenant.id} className="flex items-center gap-2">
                        <span className="w-2 h-2 bg-red-500 rounded-full"></span>
                        <span className="font-semibold">{toListingCaps(tenant.tenantCode)}</span> - {toListingCaps(tenant.tenantName)}
                      </li>
                    ))}
                    {selectedDeletableTenants.length > 10 && (
                      <li className="text-slate-500 italic">
                        ...and {selectedDeletableTenants.length - 10} more
                      </li>
                    )}
                  </ul>
                </div>
              )}

              {selectedTenantRows.length > selectedDeletableTenants.length && (
                <div className="border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                  {selectedTenantRows.length - selectedDeletableTenants.length} selected {termTenant.toLowerCase()}(s) will be skipped because they are still active, have balances, or already have history.
                </div>
              )}
            </div>

            <div className="flex flex-shrink-0 items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
              <button
                onClick={() => setShowDeleteModal(false)}
                disabled={isDeleting}
                className="border border-slate-300 bg-white px-4 py-2 text-xs font-bold uppercase tracking-wide text-slate-700 hover:bg-slate-100 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                onClick={confirmDeleteTenants}
                disabled={!canDeleteTenant || isDeleting || selectedDeletableTenants.length === 0}
                className="flex items-center gap-2 bg-red-600 px-4 py-2 text-xs font-black uppercase tracking-wide text-white hover:bg-red-700 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isDeleting ? (
                  <>
                    <Spinner size="sm" />
                    Deleting...
                  </>
                ) : (
                  <>
                    <FaTrash size={10} />
                    Delete {selectedDeletableTenants.length} {termTenant}(s)
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      <CommunicationComposerModal
        open={showCommunicationModal}
        onClose={() => setShowCommunicationModal(false)}
        businessId={currentCompany?._id || ""}
        contextType="tenant_bulk"
        recordIds={selectedTenants}
        title={`SMS ${termTenants}`}
        subtitle={`Use ${termTenant.toLowerCase()}-relevant templates only and preview the resolved message first.`}
        allowedChannels={["sms"]}
        defaultChannel="sms"
      />

      {/* ===== TENANTS IMPORT MODAL ===== */}
      <ImportModal
        isOpen={showImportModal}
        onClose={() => setShowImportModal(false)}
        title={`Import ${termTenants} from Excel`}
        entityName={termTenant.toLowerCase()}
        parseFile={parseTenantsExcel}
        downloadTemplate={handleDownloadTemplate}
        onImport={handleBulkImport}
        maxWidthClass="max-w-6xl"
        getErrorRowLabel={(e) => e.tenantName}
        getFailureRowLabel={(f) => f.tenantName}
        previewCols={[
          { header: termTenant, render: (r) => (
            <div>
              <div className="font-semibold">{r.tenantName}</div>
              <div className="text-[10px] text-slate-400">{r.phoneNumber || "—"}</div>
            </div>
          ) },
          { header: `${termProperty} / ${termUnit}`, render: (r) => (
            <div>
              <div className="font-semibold">{r.propertyCode}</div>
              <div className="text-[10px] text-slate-400">{r.unitNumber}</div>
            </div>
          ) },
          { header: "Addl. Units", render: (r) => (
            Array.isArray(r.additionalUnitNumbers) && r.additionalUnitNumbers.length > 0
              ? r.additionalUnitNumbers.join(", ")
              : "—"
          ) },
          { header: termRent, render: (r) => {
            const amount = Number(r.rent || 0);
            return amount ? amount.toLocaleString() : "Auto";
          } },
          { header: "Deposit", render: (r) => {
            const amount = Number(r.depositAmount || 0);
            return amount ? amount.toLocaleString() : "Auto";
          } },
          { header: "Held By", render: (r) => r.depositHeldBy || `${termProperty} Default` },
          { header: "Utilities", render: (r) => {
            const utilities = Array.isArray(r.utilities) ? r.utilities : [];
            if (utilities.length === 0) return "Auto";
            return utilities
              .map((item) => {
                const amount = Number(item?.unitCharge || 0);
                const inclusion = item?.isIncluded ? "included" : "charged";
                return `${item?.utilityLabel || item?.utility || "Utility"} (${amount.toLocaleString()} ${inclusion})`;
              })
              .join("; ");
          } },
          { header: "Status", render: (r) => <span className="capitalize">{r.status || "active"}</span> },
        ]}
      />

      {/* ===== ADD UTILITY MODAL ===== */}
      {showAddUtilityModal && selectedTenants.length > 0 && (() => {
        const rawTenants = (Array.isArray(tenantsData) ? tenantsData : []).filter((t) =>
          selectedTenants.includes(normalizeId(t._id))
        );
        if (rawTenants.length === 0) return null;
        return (
          <AddUtilityModal
            tenants={rawTenants}
            allUnits={units}
            company={currentCompany}
            dispatch={dispatch}
            onClose={() => setShowAddUtilityModal(false)}
            onSaved={() => loadTenantList()}
          />
        );
      })()}
      {/* ===== REMOVE UTILITY MODAL ===== */}
      {showRemoveUtilityModal && selectedTenants.length > 0 && (() => {
        const rawTenants = (Array.isArray(tenantsData) ? tenantsData : []).filter((t) =>
          selectedTenants.includes(normalizeId(t._id))
        );
        if (rawTenants.length === 0) return null;
        return (
          <RemoveUtilityModal
            tenants={rawTenants}
            allUnits={units}
            dispatch={dispatch}
            onClose={() => setShowRemoveUtilityModal(false)}
            onSaved={() => loadTenantList()}
          />
        );
      })()}
    </DashboardLayout>
  );
};

export default Tenants;