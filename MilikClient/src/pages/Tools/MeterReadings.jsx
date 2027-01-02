import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTabState } from "../../hooks/useTabState";
import { useEntityCache } from "../../hooks/useEntityCache";
import PaginationBar from '../../components/PaginationBar';
import MilikTable from '../../components/common/MilikTable';
import ListToolbar from '../../components/common/ListToolbar';
import { useDispatch, useSelector } from "react-redux";
import {
  selectCurrentCompany,
  selectCurrentUser,
  selectAllProperties,
  selectAllUnits,
  selectAllTenants,
} from "../../redux/selectors";
import { getProperties } from "../../redux/propertyRedux";
import { getUnits } from "../../redux/unitRedux";
import { getTenants } from "../../redux/tenantsRedux";
import { fetchCompanySettings, selectCompanySettings } from "../../redux/companySettingsRedux";
import { toast } from "react-toastify";
import {
  FaArrowLeft,
  FaArrowRight,
  FaBan,
  FaBolt,
  FaCalendarTimes,
  FaEdit,
  FaEnvelope,
  FaFileInvoiceDollar,
  FaPlus,
  FaPrint,
  FaRedoAlt,
  FaSave,
  FaSearch,
  FaSms,
  FaSync,
  FaTint,
  FaTrash,
} from "react-icons/fa";
import AppSelect from "../../components/common/AppSelect";
import DashboardLayout from "../../components/Layout/DashboardLayout";
import CommunicationComposerModal from "../../components/Communications/CommunicationComposerModal";
import { hasCompanyPermission } from "../../utils/permissions";
import { adminRequests } from "../../utils/requestMethods";
import { useConfirm } from "../../context/ConfirmContext";
import { formatMoney } from "../../utils/money";
import { fmtDate, localISODate } from "../../utils/dates";
import { printTabularList } from "../../utils/printKit";
import {
  billMeterReading,
  billMeterReadingsBatch,
  createMeterReading,
  createMeterReadingsBatch,
  deleteMeterReading,
  deleteMeterReadingsBatch,
  downloadInvoicePdf,
  getMeterReadings,
  unscheduleMeterReading,
  updateMeterReading,
  voidMeterReading,
} from "../../redux/apiCalls";
import { useTerms } from "../../hooks/useTerm";
import { useChangeEffect } from "../../hooks/useChangeEffect";
import TextArea from "../../components/common/TextArea";

const MILIK_GREEN = "bg-[#0B3B2E]";

// Full-page add/edit form conventions — matches AddLandlord.jsx (Section header bars,
// h-7 compact inputs, bold labels, plain Cancel/Save footer, no modal/colored banner).
const formInputClass = "h-7 w-full border border-slate-300 bg-white px-2.5 text-sm text-slate-900 placeholder:text-slate-500 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20";
const formLabelClass = "mb-1 block text-xs font-bold text-slate-900";
const FormRequired = () => <span className="ml-0.5 font-black text-red-600">*</span>;
const FormSection = ({ title, children, className = "" }) => (
  <div className={`border border-slate-200 bg-white ${className}`}>
    <div className="border-b border-slate-200 bg-slate-50 px-3 py-1.5">
      <h3 className="text-[11px] font-black uppercase tracking-wide text-slate-800">{title}</h3>
    </div>
    <div className="p-2.5">{children}</div>
  </div>
);

const STALE_MS = 30_000;
const pageDataCache = new Map();

const normalizeList = (payload) => {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.data)) return payload.data;
  if (Array.isArray(payload?.properties)) return payload.properties;
  if (Array.isArray(payload?.units)) return payload.units;
  if (Array.isArray(payload?.tenants)) return payload.tenants;
  return [];
};

const emptyForm = {
  property: "",
  unit: "",
  tenant: "",
  utilityType: "",
  meterNumber: "",
  billingPeriod: new Date().toISOString().slice(0, 7),
  readingDate: new Date().toISOString().slice(0, 10),
  previousReading: "",
  currentReading: "",
  rate: "",
  notes: "",
  isMeterReset: false,
  allowVacant: false,
};

const emptyBatchForm = {
  property: "",
  utilityType: "",
  billingPeriod: new Date().toISOString().slice(0, 7),
  readingDate: new Date().toISOString().slice(0, 10),
  isMeterReset: false,
  allowVacant: false,
  generateInvoices: true,
};

const emptyFilters = {
  status: "ALL",
  search: "",
  property: "any",
  unit: "any",
  utilityType: "any",
  billingPeriod: "",
};

const ACTIVE_TENANT_STATUSES = new Set(["active", "overdue"]);

const getMeterPaymentStatus = (reading) => {
  if (reading.status === "void") return "voided";
  // Waiting for its billing period to start — not a receivable yet.
  if (reading.status === "scheduled") return "scheduled";
  const s = String(reading?.billedInvoice?.status || "").toLowerCase();
  if (s === "paid") return "paid";
  if (s === "partial") return "partial";
  // No tenant on a still-draft reading means it can never be billed via the normal
  // flow (billMeterReading requires an active tenant) — it's not a receivable yet,
  // so it must not be counted as "unpaid" or it silently inflates the Unpaid KPI
  // with money nobody actually owes. Edit + save once a tenant moves in to resolve it.
  if (!reading?.tenant && String(reading?.status || "") === "draft") return "vacant";
  return "unpaid";
};

const PAYMENT_BADGE = {
  paid:    "border border-green-200 bg-green-50 text-green-700",
  partial: "border border-amber-200 bg-amber-50 text-amber-700",
  unpaid:  "border border-red-200 bg-red-50 text-red-700",
  vacant:  "border border-slate-300 bg-slate-50 text-slate-600",
  voided:  "border border-slate-200 bg-slate-100 text-slate-500",
  scheduled: "border border-sky-200 bg-sky-50 text-sky-700",
};

const PAYMENT_LABEL = {
  paid:    "Paid",
  partial: "Partially Paid",
  unpaid:  "Unpaid",
  vacant:  "Vacant",
  voided:  "Voided",
  scheduled: "Scheduled",
};

// First day of a "YYYY-MM" billing period as a local Date (null if the period is malformed).
const periodStartDate = (billingPeriod) => {
  const match = /^(\d{4})-(\d{2})$/.exec(String(billingPeriod || ""));
  return match ? new Date(Number(match[1]), Number(match[2]) - 1, 1) : null;
};

// The day a scheduled reading bills: the server's scheduledFor, else its period start.
const scheduledBillDate = (reading) => reading?.scheduledFor || periodStartDate(reading?.billingPeriod);

// Invoice date for billing a reading: the reading date when it falls inside the billing
// period, otherwise the first day of the period (e.g. a January reading taken 31 Dec).
const billingInvoiceDate = ({ readingDate, billingPeriod }) => {
  const period = String(billingPeriod || "");
  const day = readingDate ? localISODate(readingDate) : "";
  if (!/^\d{4}-\d{2}$/.test(period)) return day || undefined;
  return day.slice(0, 7) === period ? day : `${period}-01`;
};

// Batch-bill result split into real invoices vs readings put on schedule. Scheduled items
// may sit inside `succeeded` flagged `scheduled: true`; those are not counted as billed.
const summarizeBatchBill = (response) => {
  const succeeded = Array.isArray(response?.succeeded) ? response.succeeded : null;
  const flagged = succeeded ? succeeded.filter((item) => item?.scheduled).length : 0;
  return {
    billedCount: succeeded ? succeeded.length - flagged : Number(response?.succeededCount ?? 0),
    scheduledCount: Number(response?.scheduledCount ?? flagged),
  };
};

// "12 billed · 60 scheduled for their period"
const batchBillText = ({ billedCount, scheduledCount }) =>
  [
    (billedCount > 0 || scheduledCount === 0) && `${billedCount} billed`,
    scheduledCount > 0 && `${scheduledCount} scheduled for their period`,
  ].filter(Boolean).join(" · ");

const METER_STATUS_MAP = {
  draft:   "border-orange-200 bg-orange-100 text-orange-700",
  scheduled: "border-sky-200 bg-sky-50 text-sky-700",
  billed:  "border-green-200 bg-green-100 text-green-700",
  void:    "border-slate-200 bg-slate-100 text-slate-700",
  deleted: "border-red-200 bg-red-100 text-red-700",
};

const formatNumber = (value) => {
  const num = Number(value || 0);
  return Number.isFinite(num) ? num.toLocaleString() : "0";
};


const sanitizeDecimalInput = (value) => {
  const raw = String(value ?? "")
    .replace(/,/g, "")
    .replace(/[^\d.]/g, "");

  if (!raw) return "";

  const [whole = "", ...fractionParts] = raw.split(".");
  if (!fractionParts.length) return whole;
  return `${whole}.${fractionParts.join("")}`;
};

const inferUnitsConsumed = (form) => {
  const previous = Number(form.previousReading || 0);
  const current = Number(form.currentReading || 0);
  if (!Number.isFinite(previous) || !Number.isFinite(current)) return 0;
  if (form.isMeterReset) return Math.max(current, 0);
  return Math.max(current - previous, 0);
};

const getStatusLabel = (reading) => {
  if (!reading || typeof reading !== "object") return "Unknown";
  if (String(reading.status || "").toLowerCase() === "deleted") return "Deleted";
  const ps = getMeterPaymentStatus(reading);
  return PAYMENT_LABEL[ps] || "Unknown";
};

const MeterReadings = () => {
  const [pageSize, setPageSize] = useTabState("/meter-readings:pageSize", 50);
  const confirm = useConfirm();
  const dispatch = useDispatch();
  const currentCompany = useSelector(selectCurrentCompany);
  const businessId = currentCompany?._id || "";
  const currentUser = useSelector(selectCurrentUser);

  const companySettings = useSelector(selectCompanySettings);
  const reduxProperties = useSelector(selectAllProperties);
  const reduxUnits      = useSelector(selectAllUnits);
  const reduxTenants    = useSelector(selectAllTenants);
  const { propertiesLoaded, unitsLoaded, tenantsLoaded } = useEntityCache(businessId);

  const canCreateReading = hasCompanyPermission(
    currentUser || {},
    currentCompany,
    "meterReadings",
    "create",
    "propertyManagement"
  );
  const canUpdateReading = hasCompanyPermission(
    currentUser || {},
    currentCompany,
    "meterReadings",
    "create", // server uses meterReadings.create for create, edit, delete, void and bill
    "propertyManagement"
  );
  const canDeleteReading = hasCompanyPermission(
    currentUser || {},
    currentCompany,
    "meterReadings",
    "create", // server uses meterReadings.create for create, edit, delete, void and bill
    "propertyManagement"
  );
  const canProcessReading = hasCompanyPermission(
    currentUser || {},
    currentCompany,
    "meterReadings",
    "create", // server uses meterReadings.create for create, edit, delete, void and bill
    "propertyManagement"
  );
  // Bill a scheduled reading before its period starts.
  const canBillEarly = hasCompanyPermission(
    currentUser || {},
    currentCompany,
    "meterReadings",
    "billEarly",
    "propertyManagement"
  );

  const { property: termProperty, unit: termUnit, units: termUnits, tenant: termTenant } = useTerms(
    "property",
    "unit",
    "units",
    "tenant"
  );

  const [properties, setProperties] = useState([]);
  const [unitsByProperty, setUnitsByProperty] = useState({});
  const [tenants, setTenants] = useState([]);
  const [utilityList, setUtilityList] = useState([]);
  const [readings, setReadings] = useState([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [bulkBilling, setBulkBilling] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);
  const [showBatchModal, setShowBatchModal] = useState(false);
  const [batchForm, setBatchForm] = useState(emptyBatchForm);
  const [batchIncluded, setBatchIncluded] = useState({});
  const [batchValues, setBatchValues] = useState({});
  const [batchSaving, setBatchSaving] = useState(false);
  const [selectedReadingIds, setSelectedReadingIds] = useState([]);
  const selectedReadingSet = useMemo(() => new Set(selectedReadingIds), [selectedReadingIds]);
  const [appliedFilters, setAppliedFilters] = useTabState("/meter-readings:appliedFilters", emptyFilters);
  const [draftFilters, setDraftFilters] = useState(appliedFilters);
  const setFilter = (key) => (e) => setDraftFilters((prev) => ({ ...prev, [key]: e.target.value }));
  const [form, setForm] = useState(emptyForm);
  const [editingId, setEditingId] = useState("");
  const [communicationModal, setCommunicationModal] = useState(null);
  const [currentPage, setCurrentPage] = useTabState("/meter-readings:currentPage", 1);
  const [rowActionKey, setRowActionKey] = useState("");

  // Sync local state from Redux so existing JSX references work unchanged
  useEffect(() => { if (reduxProperties.length) setProperties(reduxProperties); }, [reduxProperties]);
  useEffect(() => { if (reduxTenants.length) setTenants(reduxTenants); }, [reduxTenants]);

  // The shared units list is only the first page of /units (500, sorted by property
  // name), so large portfolios get properties cut off mid-way or missing entirely.
  // Each property picked on this page is fetched in full and overrides the shared list.
  const units = useMemo(() => {
    const fetchedIds = Object.keys(unitsByProperty);
    if (!fetchedIds.length) return reduxUnits;
    const fetched = new Set(fetchedIds);
    const base = reduxUnits.filter(
      (unit) => !fetched.has(String(unit?.property?._id || unit?.property || ""))
    );
    return base.concat(...Object.values(unitsByProperty));
  }, [reduxUnits, unitsByProperty]);

  const requestedPropertyUnitsRef = useRef(new Set());
  useEffect(() => {
    requestedPropertyUnitsRef.current = new Set();
    setUnitsByProperty({});
  }, [businessId]);

  useEffect(() => {
    if (!businessId) return;
    const wanted = [form.property, batchForm.property, draftFilters.property]
      .map((id) => String(id || ""))
      .filter((id) => id && id !== "any" && !requestedPropertyUnitsRef.current.has(id));
    wanted.forEach((propertyId) => {
      requestedPropertyUnitsRef.current.add(propertyId);
      adminRequests
        .get(`/units?business=${businessId}&property=${propertyId}&limit=5000`)
        .then((res) => {
          setUnitsByProperty((prev) => ({ ...prev, [propertyId]: normalizeList(res.data) }));
        })
        .catch(() => {
          requestedPropertyUnitsRef.current.delete(propertyId);
        });
    });
  }, [businessId, form.property, batchForm.property, draftFilters.property]);

  // Derive utility options from Redux data and the raw /utilities response
  const propertyOptions = useMemo(
    () => properties.map((property) => ({ value: property._id, label: property.propertyName || property.name || property.propertyCode })),
    [properties]
  );

  const utilityOptions = useMemo(() => {
    const names = new Set();
    utilityList.forEach((item) => { if (item?.name) names.add(String(item.name)); });
    (companySettings?.utilityTypes || []).forEach((item) => {
      if (item?.isActive !== false && item?.name) names.add(String(item.name));
    });
    units.forEach((unit) => {
      (unit?.utilities || []).forEach((item) => {
        if (item?.utility) names.add(String(item.utility));
      });
    });
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [utilityList, companySettings, units]);

  // Readings + the utility list (also used by this page's own filter bar) are local
  // state, not Redux — so unlike properties/units/tenants above, they'd normally be
  // refetched from scratch every time this tab remounts. A tiny module-level cache
  // (outside React, so it survives unmount) keyed by business gives the same "instant
  // on revisit" behavior as useEntityCache. `force: true` always hits the server;
  // refreshReadings() (used after every create/edit/bill/delete/void) invalidates the
  // cache so a later revisit doesn't serve pre-mutation data.
  const loadPageData = useCallback(async ({ force = false } = {}) => {
    if (!businessId) return;

    const cached = pageDataCache.get(businessId);
    if (!force && cached && Date.now() - cached.loadedAt < STALE_MS) {
      setUtilityList(cached.utilityList);
      setReadings(cached.readings);
      return;
    }

    setLoading(true);
    try {
      const [utilitiesRes, readingsRes] = await Promise.all([
        adminRequests.get(`/utilities?business=${businessId}`),
        getMeterReadings({ business: businessId }),
      ]);

      const nextUtilityList = normalizeList(utilitiesRes.data);
      const nextReadings = Array.isArray(readingsRes) ? readingsRes : [];
      setUtilityList(nextUtilityList);
      setReadings(nextReadings);
      setSelectedReadingIds((prev) => prev.filter((id) => nextReadings.some((row) => row._id === id)));
      pageDataCache.set(businessId, { utilityList: nextUtilityList, readings: nextReadings, loadedAt: Date.now() });
    } catch (error) {
      toast.error(
        error.response?.data?.message ||
          error.response?.data?.error ||
          "Failed to load meter readings data."
      );
    } finally {
      setLoading(false);
    }
  }, [businessId]);

  // Trigger Redux loads for shared data — these used to be unconditional (including two
  // raw, uncached apiCalls fetches that always hit the network), so every visit to this
  // tab re-pulled the full properties/units/tenants collections even when another page
  // had loaded them seconds earlier. Gated the same way as the rest of the app now.
  useEffect(() => {
    if (!businessId) return;
    if (!propertiesLoaded) dispatch(getProperties({ business: businessId }));
    if (!unitsLoaded) dispatch(getUnits({ business: businessId }));
    if (!tenantsLoaded) dispatch(getTenants({ business: businessId }));
    dispatch(fetchCompanySettings(businessId));
    // Keyed on company only: with the *Loaded flags as deps, each one flipping true after its own
    // fetch re-ran this effect and re-requested company settings up to three extra times.
  }, [businessId, dispatch]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    loadPageData();
  }, [loadPageData]);

  const filteredUnits = useMemo(() => {
    if (!form.property) return units;
    return units.filter(
      (unit) => String(unit?.property?._id || unit?.property) === String(form.property)
    );
  }, [units, form.property]);

  const filteredTenants = useMemo(() => {
    const scopedTenants = !form.unit
      ? tenants
      : tenants.filter((tenant) => {
          const uid = String(form.unit);
          if (String(tenant?.unit?._id || tenant?.unit) === uid) return true;
          return (tenant?.additionalUnits ?? []).some((u) => String(u?._id || u) === uid);
        });

    return scopedTenants.filter((tenant) => {
      const status = String(tenant?.status || "").trim().toLowerCase();
      return ACTIVE_TENANT_STATUSES.has(status) || String(tenant?._id || "") === String(form.tenant || "");
    });
  }, [tenants, form.unit, form.tenant]);

  const unitsForSelectedProperty = useMemo(() => {
    if (draftFilters.property === "any") return units;
    return units.filter(
      (unit) =>
        String(unit?.property?._id || unit?.property) === String(draftFilters.property)
    );
  }, [units, draftFilters.property]);

  const selectedUnit = useMemo(
    () => units.find((unit) => String(unit._id) === String(form.unit)),
    [units, form.unit]
  );

  const selectedUnitUtilityOptions = useMemo(() => {
    const unitUtilityNames = Array.from(
      new Set(
        (selectedUnit?.utilities || [])
          .map((item) => String(item?.utility || "").trim())
          .filter(Boolean)
      )
    ).sort((a, b) => a.localeCompare(b));

    if (!unitUtilityNames.length) return utilityOptions;

    const seen = new Set(unitUtilityNames.map((item) => item.toLowerCase()));
    const fallback = utilityOptions.filter((item) => !seen.has(String(item || "").toLowerCase()));
    return [...unitUtilityNames, ...fallback];
  }, [selectedUnit, utilityOptions]);

  const inferredPreviousReading = useMemo(() => {
    if (!form.property || !form.unit || !form.utilityType) return 0;

    const targetUtility = String(form.utilityType || "").trim().toLowerCase();
    const targetPeriod = String(form.billingPeriod || "").trim();

    const candidates = readings
      .filter((reading) => {
        if (editingId && String(reading?._id || "") === String(editingId)) return false;
        if (!["draft", "scheduled", "billed"].includes(String(reading?.status || "").trim().toLowerCase())) return false;
        if (String(reading?.property?._id || reading?.property || "") !== String(form.property)) return false;
        if (String(reading?.unit?._id || reading?.unit || "") !== String(form.unit)) return false;
        if (String(reading?.utilityType || "").trim().toLowerCase() !== targetUtility) return false;

        const readingPeriod = String(reading?.billingPeriod || "").trim();
        if (/^\d{4}-\d{2}$/.test(targetPeriod) && /^\d{4}-\d{2}$/.test(readingPeriod)) {
          return readingPeriod < targetPeriod;
        }

        return true;
      })
      .sort((a, b) => {
        const periodCompare = String(b?.billingPeriod || "").localeCompare(String(a?.billingPeriod || ""));
        if (periodCompare !== 0) return periodCompare;
        return new Date(b?.readingDate || 0).getTime() - new Date(a?.readingDate || 0).getTime();
      });

    return Number(candidates[0]?.currentReading || 0);
  }, [readings, form.property, form.unit, form.utilityType, form.billingPeriod, editingId]);

  const effectivePreviousReading = form.previousReading === "" ? inferredPreviousReading : Number(form.previousReading || 0);

  const formDerived = useMemo(() => {
    const unitsConsumed = inferUnitsConsumed({
      ...form,
      previousReading: effectivePreviousReading,
    });
    const rate = Number(form.rate || 0);
    return {
      unitsConsumed,
      amount: Number((unitsConsumed * rate).toFixed(2)),
    };
  }, [form, effectivePreviousReading]);

  const selectedAutoTenant = useMemo(
    () => filteredTenants.find((tenant) => ACTIVE_TENANT_STATUSES.has(String(tenant?.status || "").trim().toLowerCase())) || null,
    [filteredTenants]
  );

  // ── Batch add: pure client-side derivation over already-loaded units/readings/tenants ──
  const batchUnits = useMemo(() => {
    if (!batchForm.property) return [];
    return units.filter(
      (unit) => String(unit?.property?._id || unit?.property) === String(batchForm.property)
    );
  }, [units, batchForm.property]);

  const batchTenantByUnit = useMemo(() => {
    const map = new Map();
    tenants.forEach((tenant) => {
      const status = String(tenant?.status || "").trim().toLowerCase();
      if (!ACTIVE_TENANT_STATUSES.has(status)) return;
      const unitIds = [
        String(tenant?.unit?._id || tenant?.unit || ""),
        ...(tenant?.additionalUnits || []).map((u) => String(u?._id || u)),
      ].filter(Boolean);
      unitIds.forEach((uid) => {
        if (!map.has(uid)) map.set(uid, tenant);
      });
    });
    return map;
  }, [tenants]);

  const batchPreviousByUnit = useMemo(() => {
    const map = new Map();
    if (!batchForm.property || !batchForm.utilityType) return map;

    const targetUtility = String(batchForm.utilityType || "").trim().toLowerCase();
    const targetPeriod = String(batchForm.billingPeriod || "").trim();
    const candidatesByUnit = new Map();

    readings.forEach((reading) => {
      if (!["draft", "scheduled", "billed"].includes(String(reading?.status || "").trim().toLowerCase())) return;
      if (String(reading?.property?._id || reading?.property || "") !== String(batchForm.property)) return;
      if (String(reading?.utilityType || "").trim().toLowerCase() !== targetUtility) return;

      const readingPeriod = String(reading?.billingPeriod || "").trim();
      if (/^\d{4}-\d{2}$/.test(targetPeriod) && /^\d{4}-\d{2}$/.test(readingPeriod)) {
        if (!(readingPeriod < targetPeriod)) return;
      }

      const uid = String(reading?.unit?._id || reading?.unit || "");
      if (!uid) return;
      const list = candidatesByUnit.get(uid) || [];
      list.push(reading);
      candidatesByUnit.set(uid, list);
    });

    candidatesByUnit.forEach((list, uid) => {
      list.sort((a, b) => {
        const periodCompare = String(b?.billingPeriod || "").localeCompare(String(a?.billingPeriod || ""));
        if (periodCompare !== 0) return periodCompare;
        return new Date(b?.readingDate || 0).getTime() - new Date(a?.readingDate || 0).getTime();
      });
      map.set(uid, Number(list[0]?.currentReading || 0));
    });

    return map;
  }, [readings, batchForm.property, batchForm.utilityType, batchForm.billingPeriod]);

  const visibleBatchUnits = useMemo(() => {
    if (batchForm.allowVacant) return batchUnits;
    return batchUnits.filter((unit) => batchTenantByUnit.get(String(unit._id)));
  }, [batchUnits, batchTenantByUnit, batchForm.allowVacant]);

  const hiddenVacantCount = batchUnits.length - visibleBatchUnits.length;

  const batchUnitHasUtility = useMemo(() => {
    const map = new Map();
    if (!batchForm.utilityType) return map;
    const normalizedUtility = String(batchForm.utilityType || "").trim().toLowerCase();
    batchUnits.forEach((unit) => {
      const hasIt = (unit?.utilities || []).some(
        (item) => String(item?.utility || "").trim().toLowerCase() === normalizedUtility
      );
      map.set(String(unit._id), hasIt);
    });
    return map;
  }, [batchUnits, batchForm.utilityType]);

  const batchDefaultRateByUnit = useMemo(() => {
    const map = new Map();
    if (!batchForm.property || !batchForm.utilityType) return map;

    const normalizedUtility = String(batchForm.utilityType || "").trim().toLowerCase();
    const property = properties.find((p) => String(p._id) === String(batchForm.property));
    const propertyRate = (property?.utilityRates || []).find(
      (r) => String(r?.utilityType || "").trim().toLowerCase() === normalizedUtility && r?.isActive !== false
    );

    batchUnits.forEach((unit) => {
      const unitUtility = (unit?.utilities || []).find(
        (item) => String(item?.utility || "").trim().toLowerCase() === normalizedUtility
      );
      let rate = 0;
      if (unitUtility && Number.isFinite(Number(unitUtility.unitCharge))) {
        rate = Number(unitUtility.unitCharge || 0);
      } else if (propertyRate && Number.isFinite(Number(propertyRate.unitCost))) {
        rate = Number(propertyRate.unitCost || 0);
      }
      map.set(String(unit._id), rate);
    });

    return map;
  }, [batchUnits, properties, batchForm.property, batchForm.utilityType]);

  const resetBatchForm = () => {
    setBatchForm(emptyBatchForm);
    setBatchIncluded({});
    setBatchValues({});
  };

  const openBatchModal = () => {
    resetBatchForm();
    setShowBatchModal(true);
  };

  const handleBatchFormChange = (field, value) => {
    setBatchForm((prev) => ({ ...prev, [field]: value }));

    // Disallowing vacant units mid-flow drops any vacant rows already checked in.
    if (field === "allowVacant" && !value) {
      setBatchIncluded((prev) => {
        const next = { ...prev };
        batchUnits.forEach((unit) => {
          const uid = String(unit._id);
          if (!batchTenantByUnit.get(uid)) next[uid] = false;
        });
        return next;
      });
    }
  };

  const handleBatchRowChange = (unitId, field, value) => {
    const normalizedValue = ["previousReading", "currentReading", "rate"].includes(field)
      ? sanitizeDecimalInput(value)
      : value;
    setBatchValues((prev) => ({
      ...prev,
      [unitId]: { ...prev[unitId], [field]: normalizedValue },
    }));
  };

  const toggleBatchInclude = (unitId) => {
    const isVacant = !batchTenantByUnit.get(String(unitId));
    if (isVacant && !batchForm.allowVacant) return; // vacant units are opt-in via the toggle above
    setBatchIncluded((prev) => ({ ...prev, [unitId]: !prev[unitId] }));
  };

  const batchIncludedCount = batchUnits.filter((unit) => batchIncluded[unit._id]).length;

  const refreshReadings = useCallback(async () => {
    if (!businessId) return;
    try {
      const list = await getMeterReadings({ business: businessId });
      const normalized = Array.isArray(list) ? list : [];
      setReadings(normalized);
      setSelectedReadingIds((prev) => prev.filter((id) => normalized.some((row) => row._id === id)));
      // Keep the page-data cache in step with this mutation (rather than just deleting
      // it) so a tab revisit within the staleness window still renders instantly.
      const cached = pageDataCache.get(businessId);
      pageDataCache.set(businessId, { utilityList: cached?.utilityList || [], readings: normalized, loadedAt: Date.now() });
    } catch (error) {
      toast.error(
        error.response?.data?.message ||
          error.response?.data?.error ||
          "Failed to refresh meter readings."
      );
    }
  }, [businessId]);

  const handleBatchSubmit = async (e) => {
    e.preventDefault();
    if (!businessId) {
      toast.error("Select a company first.");
      return;
    }

    if (!batchForm.property || !batchForm.utilityType || !batchForm.billingPeriod) {
      toast.error(`${termProperty}, utility type, and billing period are required.`);
      return;
    }

    const readingsPayload = batchUnits
      .filter((unit) => batchIncluded[unit._id])
      .map((unit) => {
        const uid = String(unit._id);
        const values = batchValues[uid] || {};
        if (values.currentReading === undefined || values.currentReading === "") return null;

        const tenantId = batchTenantByUnit.get(uid)?._id || null;
        if (!tenantId && !batchForm.allowVacant) return null; // vacant units are opt-in only
        const previousReading =
          values.previousReading !== undefined && values.previousReading !== ""
            ? Number(values.previousReading)
            : batchPreviousByUnit.get(uid) || 0;
        const rate =
          values.rate !== undefined && values.rate !== ""
            ? Number(values.rate)
            : batchDefaultRateByUnit.get(uid) || 0;

        return {
          unit: unit._id,
          tenant: tenantId,
          meterNumber: values.meterNumber || "",
          previousReading,
          currentReading: Number(values.currentReading),
          rate,
          notes: values.notes || "",
        };
      })
      .filter(Boolean);

    if (!readingsPayload.length) {
      toast.error(`Select at least one ${termUnit.toLowerCase()} and enter a current reading.`);
      return;
    }

    setBatchSaving(true);
    try {
      const response = await createMeterReadingsBatch({
        business: businessId,
        property: batchForm.property,
        utilityType: batchForm.utilityType,
        billingPeriod: batchForm.billingPeriod,
        readingDate: batchForm.readingDate,
        isMeterReset: Boolean(batchForm.isMeterReset),
        readings: readingsPayload,
      });

      const createdCount = response?.createdCount ?? response?.created?.length ?? 0;
      const skippedCount = response?.skippedCount ?? response?.skipped?.length ?? 0;
      const skippedList = Array.isArray(response?.skipped) ? response.skipped : [];
      const createdIds = Array.isArray(response?.created) ? response.created.map((r) => r._id) : [];

      // Chain straight into billing so a batch capture becomes a batch of invoices in one
      // step, unless the admin explicitly wants to review the drafts first (the "Bill
      // Selected" bulk action already covers that path for any reading left as a draft).
      let billedCount = 0;
      let scheduledCount = 0;
      let billFailedCount = 0;
      let billFailedList = [];
      if (batchForm.generateInvoices && createdIds.length) {
        try {
          const billResponse = await billMeterReadingsBatch(createdIds);
          ({ billedCount, scheduledCount } = summarizeBatchBill(billResponse));
          billFailedCount = billResponse?.failedCount ?? billResponse?.failed?.length ?? 0;
          billFailedList = Array.isArray(billResponse?.failed) ? billResponse.failed : [];
        } catch (billError) {
          billFailedCount = createdIds.length;
          billFailedList = [{ reason: billError.response?.data?.message || "Invoice generation failed." }];
        }
      }

      await refreshReadings();

      const skipReasons = skippedList
        .slice(0, 3)
        .map((s) => `${s.unitNumber || s.unit}: ${s.reason}`)
        .join("; ");
      const billFailReasons = billFailedList.slice(0, 3).map((f) => f.reason).filter(Boolean).join("; ");
      const parts = [];
      if (createdCount > 0) {
        parts.push(
          batchForm.generateInvoices
            ? `${createdCount} reading${createdCount > 1 ? "s" : ""} captured: ${batchBillText({ billedCount, scheduledCount })}`
            : `${createdCount} meter reading${createdCount > 1 ? "s" : ""} captured`
        );
      }
      if (skippedCount > 0) parts.push(`${skippedCount} skipped (${skipReasons})`);
      if (billFailedCount > 0) parts.push(`${billFailedCount} invoice generation failed (${billFailReasons})`);

      if (createdCount === 0) {
        toast.error(`No meter readings were captured.${skipReasons ? ` ${skipReasons}` : ""}`);
      } else if (skippedCount === 0 && billFailedCount === 0) {
        toast.success(parts.join(" — "));
      } else {
        toast.warn(parts.join(" — "));
      }

      setShowBatchModal(false);
      resetBatchForm();
    } catch (error) {
      toast.error(
        error.response?.data?.message ||
          error.response?.data?.error ||
          "Failed to save batch meter readings."
      );
    } finally {
      setBatchSaving(false);
    }
  };

  useEffect(() => {
    if (!form.property || !form.utilityType) return;
    if (form.rate !== "" && form.rate !== null) return;

    const normalizedUtility = String(form.utilityType || "").trim().toLowerCase();

    const matchingUnitUtility = (selectedUnit?.utilities || []).find(
      (item) => String(item.utility || "").trim().toLowerCase() === normalizedUtility
    );
    if (matchingUnitUtility && Number.isFinite(Number(matchingUnitUtility.unitCharge))) {
      setForm((prev) => ({ ...prev, rate: String(Number(matchingUnitUtility.unitCharge || 0)) }));
      return;
    }

    const selectedProperty = properties.find((p) => String(p._id) === String(form.property));
    const propertyRate = (selectedProperty?.utilityRates || []).find(
      (r) => String(r?.utilityType || "").trim().toLowerCase() === normalizedUtility && r?.isActive !== false
    );
    if (propertyRate && Number.isFinite(Number(propertyRate.unitCost))) {
      setForm((prev) => ({ ...prev, rate: String(Number(propertyRate.unitCost || 0)) }));
    }
  }, [selectedUnit, form.utilityType, form.property, properties]);

  useEffect(() => {
    setSelectedReadingIds((prev) => prev.filter((id) => readings.some((reading) => reading._id === id)));
  }, [readings]);

  const filteredReadings = useMemo(() => {
    return readings.filter((reading) => {
      const searchBase = [
        reading?.property?.propertyName,
        reading?.unit?.unitNumber,
        reading?.tenant?.name,
        reading?.tenant?.tenantCode,
        reading?.utilityType,
        reading?.billingPeriod,
        reading?.meterNumber,
        reading?.billedInvoice?.invoiceNumber,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();

      if (appliedFilters.status !== "ALL" && getMeterPaymentStatus(reading) !== appliedFilters.status) {
        return false;
      }
      if (
        appliedFilters.property !== "any" &&
        String(reading?.property?._id || reading?.property) !== String(appliedFilters.property)
      ) {
        return false;
      }
      if (
        appliedFilters.unit !== "any" &&
        String(reading?.unit?._id || reading?.unit) !== String(appliedFilters.unit)
      ) {
        return false;
      }
      if (
        appliedFilters.utilityType !== "any" &&
        String(reading?.utilityType || "").toLowerCase() !==
          String(appliedFilters.utilityType).toLowerCase()
      ) {
        return false;
      }
      if (
        appliedFilters.billingPeriod &&
        String(reading?.billingPeriod || "") !== String(appliedFilters.billingPeriod)
      ) {
        return false;
      }
      if (appliedFilters.search && !searchBase.includes(String(appliedFilters.search).toLowerCase())) {
        return false;
      }
      return true;
    });
  }, [readings, appliedFilters]);

  useChangeEffect(() => {
    setCurrentPage(1);
  }, [appliedFilters]);

  const totalPages = Math.max(1, Math.ceil(filteredReadings.length / pageSize));
  const currentSafePage = Math.min(currentPage, totalPages);
  const startIndex = (currentSafePage - 1) * pageSize;
  const endIndex = startIndex + pageSize;
  const currentPageReadings = filteredReadings.slice(startIndex, endIndex);

  const selectedRows = useMemo(
    () => readings.filter((row) => selectedReadingSet.has(row._id)),
    [readings, selectedReadingSet]
  );
  const selectedDraftRows = selectedRows.filter((row) => row.status === "draft");
  const selectedDeletableRows = selectedRows.filter((row) => row.status !== "deleted");
  const selectedCount = selectedRows.length;
  const selectedDraftCount = selectedDraftRows.length;
  const canEditSelected =
    canUpdateReading && selectedRows.length === 1 && String(selectedRows[0]?.status || "") !== "void";

  const visibleSelectableRows = currentPageReadings.filter((row) => row.status !== "deleted");
  const selectAll =
    visibleSelectableRows.length > 0 &&
    visibleSelectableRows.every((row) => selectedReadingSet.has(row._id));

  const totalAmount = filteredReadings.reduce((sum, item) => sum + Number(item?.amount || 0), 0);
  const unpaidAmount = filteredReadings
    .filter((item) => getMeterPaymentStatus(item) === "unpaid")
    .reduce((sum, item) => sum + Number(item?.amount || 0), 0);
  const paidAmount = filteredReadings
    .filter((item) => getMeterPaymentStatus(item) === "paid")
    .reduce((sum, item) => sum + Number(item?.amount || 0), 0);
  const scheduledRows = filteredReadings.filter((item) => item.status === "scheduled");
  const scheduledAmount = scheduledRows.reduce((sum, item) => sum + Number(item?.amount || 0), 0);
  const vacantCount = filteredReadings.filter((item) => getMeterPaymentStatus(item) === "vacant").length;
  const vacantAmount = filteredReadings
    .filter((item) => getMeterPaymentStatus(item) === "vacant")
    .reduce((sum, item) => sum + Number(item?.amount || 0), 0);

  const resetForm = useCallback(() => {
    setForm(emptyForm);
    setEditingId("");
  }, []);

  const openAddSectionForNew = () => {
    resetForm();
    setShowAddModal(true);
  };

  const handleFormChange = (field, value) => {
    setForm((prev) => {
      const normalizedValue = ["previousReading", "currentReading", "rate"].includes(field)
        ? sanitizeDecimalInput(value)
        : value;

      const next = { ...prev, [field]: normalizedValue };
      if (field === "property") {
        next.unit = "";
        next.tenant = "";
      }
      if (field === "unit") {
        next.tenant = "";
      }
      return next;
    });
  };

  const handleEdit = useCallback((reading) => {
    if (reading.status !== "draft" && reading.status !== "scheduled") {
      toast.info("Only draft or scheduled meter readings can be edited.");
      return;
    }

    setEditingId(reading._id);
    setForm({
      property: String(reading?.property?._id || reading?.property || ""),
      unit: String(reading?.unit?._id || reading?.unit || ""),
      tenant: String(reading?.tenant?._id || reading?.tenant || ""),
      utilityType: reading?.utilityType || "",
      meterNumber: reading?.meterNumber || "",
      billingPeriod: reading?.billingPeriod || new Date().toISOString().slice(0, 7),
      readingDate: reading?.readingDate
        ? new Date(reading.readingDate).toISOString().slice(0, 10)
        : new Date().toISOString().slice(0, 10),
      previousReading: String(reading?.previousReading ?? ""),
      currentReading: String(reading?.currentReading ?? ""),
      rate: String(reading?.rate ?? ""),
      notes: reading?.notes || "",
      isMeterReset: Boolean(reading?.isMeterReset),
    });
    setShowAddModal(true);
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!businessId) {
      toast.error("Select a company first.");
      return;
    }

    setSaving(true);
    try {
      const payload = {
        business: businessId,
        property: form.property,
        unit: form.unit,
        tenant: form.tenant || selectedAutoTenant?._id || null,
        utilityType: form.utilityType,
        meterNumber: form.meterNumber,
        billingPeriod: form.billingPeriod,
        readingDate: form.readingDate,
        previousReading: form.previousReading === "" ? undefined : Number(form.previousReading),
        currentReading: Number(form.currentReading),
        rate: form.rate === "" ? undefined : Number(form.rate),
        notes: form.notes,
        isMeterReset: Boolean(form.isMeterReset),
      };

      if (
        !payload.property ||
        !payload.unit ||
        !payload.utilityType ||
        form.currentReading === "" ||
        !payload.billingPeriod
      ) {
        toast.error(
          "Property, unit, utility type, billing period, and current reading are required."
        );
        setSaving(false);
        return;
      }

      if (!editingId && !selectedAutoTenant && !form.allowVacant) {
        toast.error(
          `This ${termUnit.toLowerCase()} has no active ${termTenant.toLowerCase()} — check "Record this reading anyway for the vacant ${termUnit.toLowerCase()}" to proceed.`
        );
        setSaving(false);
        return;
      }

      if (editingId) {
        await updateMeterReading(editingId, payload);
        toast.success("Meter reading updated successfully.");
      } else {
        const created = await createMeterReading(payload);
        const newId = created?._id || created?.reading?._id || created?.data?._id;
        if (newId) {
          try {
            const invoiceDate = billingInvoiceDate(payload);
            const billResponse = await billMeterReading(newId, { invoiceDate, dueDate: invoiceDate });
            toast.success(
              billResponse?.scheduled
                ? `Meter reading saved. ${billResponse?.message || "Scheduled to bill when its period starts."}`
                : "Meter reading saved and invoiced."
            );
          } catch {
            toast.warn("Reading saved but invoice generation failed — check utility billing setup.");
          }
        } else {
          toast.success("Meter reading saved.");
        }
      }

      await refreshReadings();
      resetForm();
      setShowAddModal(false);
    } catch (error) {
      toast.error(
        error.response?.data?.message ||
          error.response?.data?.error ||
          "Failed to save meter reading."
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteSingle = useCallback(async (reading) => {
    if (!canDeleteReading) return;

    const isBilled = String(reading?.status || "") === "billed";
    const confirmMessage = isBilled
      ? `Delete meter reading for ${reading?.unit?.unitNumber || "this unit"}? This will also reverse the linked invoice ledger entries.`
      : `Delete meter reading for ${reading?.unit?.unitNumber || "this unit"}?`;

    const ok = await confirm({ title: "Delete Meter Reading", message: confirmMessage, confirmText: "Delete", isDangerous: true });
    if (!ok) return;

    setRowActionKey(`delete-${reading._id}`);
    try {
      const response = await deleteMeterReading(reading._id);
      toast.success(response?.message || "Meter reading deleted successfully.");
      await refreshReadings();
      if (editingId === reading._id) {
        resetForm();
        setShowAddModal(false);
      }
      setSelectedReadingIds((prev) => prev.filter((id) => id !== reading._id));
    } catch (error) {
      toast.error(
        error.response?.data?.message ||
          error.response?.data?.error ||
          "Failed to delete meter reading."
      );
    } finally {
      setRowActionKey("");
    }
  }, [canDeleteReading, confirm, editingId, refreshReadings, resetForm]);

  const handleVoidSingle = useCallback(async (reading) => {
    if (!canDeleteReading) return;
    if (!await confirm({ title: "Void Meter Reading", message: "Void this meter reading? This action cannot be undone.", confirmText: "Void", isDangerous: true })) return;

    setRowActionKey(`void-${reading._id}`);
    try {
      const response = await voidMeterReading(reading._id, {
        notes: reading.notes || "Voided from meter readings page",
      });
      toast.success(response?.message || "Meter reading voided successfully.");
      await refreshReadings();
      if (editingId === reading._id) {
        resetForm();
        setShowAddModal(false);
      }
      setSelectedReadingIds((prev) => prev.filter((id) => id !== reading._id));
    } catch (error) {
      toast.error(
        error.response?.data?.message ||
          error.response?.data?.error ||
          "Failed to void meter reading."
      );
    } finally {
      setRowActionKey("");
    }
  }, [canDeleteReading, confirm, editingId, refreshReadings, resetForm]);

  // billNow: a scheduled reading billed before its period starts (needs meterReadings.billEarly).
  const handleBillSingle = useCallback(async (reading, { billNow = false } = {}) => {
    if (!canProcessReading) return;
    const periodStart = periodStartDate(reading?.billingPeriod);
    const futurePeriod = Boolean(periodStart && periodStart > new Date());
    const ok = billNow
      ? await confirm({
          title: "Bill Now",
          message: `Bill this reading now instead of waiting for ${fmtDate(scheduledBillDate(reading))}? The invoice is still dated the first day of its period.`,
          confirmText: "Bill now",
        })
      : await confirm({
          title: "Generate Utility Invoice",
          message: futurePeriod
            ? `This reading's period has not started yet. It will be scheduled and billed automatically on ${fmtDate(periodStart)}.`
            : "Convert this meter reading into a tenant utility invoice?",
          confirmText: futurePeriod ? "Schedule" : "Generate Invoice",
        });
    if (!ok) return;

    setRowActionKey(`bill-${reading._id}`);
    try {
      const invoiceDate = billingInvoiceDate(reading);
      const response = await billMeterReading(reading._id, {
        invoiceDate,
        dueDate: invoiceDate,
        ...(billNow ? { billNow: true } : {}),
      });
      toast.success(
        response?.message ||
          (response?.scheduled
            ? `Scheduled: bills on ${fmtDate(scheduledBillDate(response?.data || reading))}`
            : `Meter reading billed${
                response?.invoice?.invoiceNumber ? ` as ${response.invoice.invoiceNumber}` : ""
              }.`)
      );
      await refreshReadings();
      if (editingId === reading._id) {
        resetForm();
        setShowAddModal(false);
      }
      setSelectedReadingIds((prev) => prev.filter((id) => id !== reading._id));
    } catch (error) {
      toast.error(
        error.response?.data?.message ||
          error.response?.data?.error ||
          "Failed to bill meter reading."
      );
    } finally {
      setRowActionKey("");
    }
  }, [canProcessReading, confirm, editingId, refreshReadings, resetForm]);

  // Takes a scheduled reading off the schedule — it goes back to draft.
  const handleUnschedule = useCallback(async (reading) => {
    if (!canProcessReading) return;
    if (!await confirm({ title: "Unschedule Reading", message: "Take this reading off the billing schedule? It goes back to draft and will not bill on its own.", confirmText: "Unschedule" })) return;

    setRowActionKey(`unschedule-${reading._id}`);
    try {
      await unscheduleMeterReading(reading._id);
      toast.success("Reading taken off the schedule.");
      await refreshReadings();
    } catch (error) {
      toast.error(
        error.response?.data?.message ||
          error.response?.data?.error ||
          "Failed to unschedule meter reading."
      );
    } finally {
      setRowActionKey("");
    }
  }, [canProcessReading, confirm, refreshReadings]);

  // Reuses the same PDF endpoint/template as Rental Invoices — a billed meter reading
  // is a real TenantInvoice (category UTILITY_CHARGE) under the hood, so no separate
  // print pipeline is needed here.
  const handlePrintInvoice = useCallback(async (reading) => {
    const invoiceId = reading?.billedInvoice?._id || reading?.billedInvoice;
    if (!invoiceId) return;
    try {
      await downloadInvoicePdf(invoiceId, {
        preview: true,
        filename: `Invoice-${reading.billedInvoice?.invoiceNumber || invoiceId}.pdf`,
      });
    } catch {
      toast.error("Failed to open invoice PDF. Try again.");
    }
  }, []);

  const toggleRowSelection = (readingId) => {
    setSelectedReadingIds((prev) =>
      prev.includes(readingId) ? prev.filter((id) => id !== readingId) : [...prev, readingId]
    );
  };

  const toggleSelectAll = () => {
    if (selectAll) {
      setSelectedReadingIds((prev) =>
        prev.filter((id) => !visibleSelectableRows.some((row) => row._id === id))
      );
      return;
    }

    setSelectedReadingIds((prev) => {
      const next = new Set(prev);
      visibleSelectableRows.forEach((row) => next.add(row._id));
      return Array.from(next);
    });
  };

  const handleRowClick = (reading) => {
    if (reading.status === "deleted") return;
    toggleRowSelection(reading._id);
  };

  const handleBulkBill = async () => {
    if (selectedDraftRows.length === 0) {
      toast.info("Select at least one draft meter reading to bill.");
      return;
    }

    if (!await confirm({
      title: "Bill Selected Readings",
      message: `Generate utility invoices for ${selectedDraftRows.length} selected meter reading${selectedDraftRows.length > 1 ? "s" : ""}?`,
      confirmText: "Bill All",
    })) return;

    setBulkBilling(true);
    try {
      const response = await billMeterReadingsBatch(selectedDraftRows.map((reading) => reading._id));
      const summary = summarizeBatchBill(response);
      const successCount = summary.billedCount + summary.scheduledCount;
      const failedCount = response?.failedCount ?? response?.failed?.length ?? 0;
      const failedList = Array.isArray(response?.failed) ? response.failed : [];
      const failedReasons = failedList.slice(0, 4).map((f) => f.reason).filter(Boolean).join("; ");

      await refreshReadings();
      setSelectedReadingIds([]);

      if (successCount > 0 && failedCount === 0) {
        toast.success(batchBillText(summary));
      } else if (successCount > 0 && failedCount > 0) {
        toast.warn(`${batchBillText(summary)} · ${failedCount} failed${failedReasons ? ` — ${failedReasons}` : ""}.`);
      } else {
        toast.error(`No selected meter readings were billed.${failedReasons ? ` ${failedReasons}` : ""}`);
      }
    } catch (error) {
      toast.error(error.response?.data?.message || "Failed to bill the selected meter readings.");
    } finally {
      setBulkBilling(false);
    }
  };

  const handleDeleteSelected = async () => {
    if (selectedDeletableRows.length === 0) {
      toast.info("Select at least one meter reading to delete.");
      return;
    }

    const billedCount = selectedDeletableRows.filter((row) => row.status === "billed").length;
    const confirmMessage = billedCount > 0
      ? `Delete ${selectedDeletableRows.length} selected meter reading(s)? ${billedCount} billed reading(s) will also reverse linked invoice ledger entries.`
      : `Delete ${selectedDeletableRows.length} selected meter reading(s)?`;

    if (!await confirm({ title: "Delete Meter Readings", message: confirmMessage, confirmText: "Delete", isDangerous: true })) return;

    setBulkDeleting(true);
    try {
      const response = await deleteMeterReadingsBatch(selectedDeletableRows.map((reading) => reading._id));
      const successCount = response?.succeededCount ?? response?.succeeded?.length ?? 0;
      const failedCount = response?.failedCount ?? response?.failed?.length ?? 0;

      await refreshReadings();
      setSelectedReadingIds([]);

      if (successCount > 0 && failedCount === 0) {
        toast.success(
          `${successCount} meter reading${successCount > 1 ? "s" : ""} deleted successfully.`
        );
      } else if (successCount > 0 && failedCount > 0) {
        toast.warn(`${successCount} deleted, ${failedCount} failed.`);
      } else {
        toast.error("No selected meter readings were deleted.");
      }
    } finally {
      setBulkDeleting(false);
    }
  };

  const handleEditSelected = () => {
    if (!canEditSelected) {
      toast.info("Select one draft meter reading to edit.");
      return;
    }
    handleEdit(selectedRows[0]);
  };

  const applySearch = () => {
    setAppliedFilters({ ...draftFilters });
  };

  const resetFilters = () => {
    setDraftFilters(emptyFilters);
    setAppliedFilters(emptyFilters);
  };

  const handlePrintList = () => {
    if (filteredReadings.length === 0) {
      toast.info("There are no meter readings to print.");
      return;
    }
    const filterNote = [
      appliedFilters?.billingPeriod ? `Period: ${appliedFilters.billingPeriod}` : "",
      appliedFilters?.utilityType && appliedFilters.utilityType !== "any" ? `Utility: ${appliedFilters.utilityType}` : "",
    ].filter(Boolean).join("  ·  ");
    const printed = printTabularList({
      title: "Meter Readings Register",
      subtitle: [`${filteredReadings.length.toLocaleString()} reading${filteredReadings.length !== 1 ? "s" : ""}`, filterNote].filter(Boolean).join("  ·  "),
      company: currentCompany,
      summaryItems: [["Total Records", filteredReadings.length.toLocaleString()], ["Total Amount", formatMoney(totalAmount)]],
      columns: [
        { label: "Period", value: (row) => row.billingPeriod || "-" },
        { label: "Tenant", value: (row) => row.tenant?.name || "—" },
        { label: "Property", value: (row) => row.property?.propertyName || "-" },
        { label: "Unit", value: (row) => row.unit?.unitNumber || "-" },
        { label: "Utility", value: (row) => row.utilityType || "-" },
        { label: "Previous", align: "right", value: (row) => formatNumber(row.previousReading) },
        { label: "Current", align: "right", value: (row) => formatNumber(row.currentReading) },
        { label: "Consumed", align: "right", bold: true, value: (row) => formatNumber(row.unitsConsumed) },
        { label: "Rate", align: "right", value: (row) => formatNumber(row.rate) },
        { label: "Amount", align: "right", bold: true, value: (row) => formatMoney(row.amount) },
        { label: "Status", value: (row) => getStatusLabel(row) },
        { label: "Reading Date", value: (row) => fmtDate(row.readingDate) },
      ],
      rows: filteredReadings,
      totalsRow: [`Total (${filteredReadings.length.toLocaleString()} records)`, "", "", "", "", "", "", "", "", formatMoney(totalAmount), "", ""],
    });
    if (!printed) toast.error("Pop-up blocked — allow pop-ups for this site to print");
  };

  const renderMeterReadingRow = useCallback((reading) => (
    <>
      <td className="px-3 py-1 border-r border-gray-100 whitespace-nowrap">
        <span className="font-bold text-blue-700">{reading.billingPeriod || "-"}</span>
        <span className="ml-1.5 text-[10px] text-slate-400">{fmtDate(reading.readingDate)}</span>
      </td>
      <td className="px-3 py-1 border-r border-gray-100">
        <span className="font-bold text-slate-900">{reading?.tenant?.name || "Auto / Not linked"}</span>
        {reading?.tenant?.tenantCode && <span className="ml-1.5 text-[10px] text-slate-400">{reading.tenant.tenantCode}</span>}
      </td>
      <td className="px-3 py-1 border-r border-gray-100 font-semibold text-slate-900 whitespace-nowrap">
        {reading?.property?.propertyName || "-"}
      </td>
      <td className="px-3 py-1 border-r border-gray-100 font-semibold text-slate-900">
        {reading?.unit?.unitNumber || "-"}
      </td>
      <td className="px-3 py-1 border-r border-gray-100 whitespace-nowrap">
        <span className="font-semibold text-orange-700">{reading.utilityType || "-"}</span>
        {reading.meterNumber && <span className="ml-1.5 text-[10px] text-slate-400">· {reading.meterNumber}</span>}
        {reading.lastSmsAt && <span className="ml-1.5 border border-slate-300 px-1 text-[9px] font-bold uppercase text-slate-500" title={`SMS sent ${fmtDate(reading.lastSmsAt)}`}>SMS</span>}{reading.lastEmailAt && <span className="ml-1.5 border border-slate-300 px-1 text-[9px] font-bold uppercase text-slate-500" title={`Emailed ${fmtDate(reading.lastEmailAt)}`}>EMAIL</span>}
      </td>
      <td className="px-3 py-1 border-r border-gray-100 text-right text-slate-700 tabular-nums">
        {formatNumber(reading.previousReading)}
      </td>
      <td className="px-3 py-1 border-r border-gray-100 text-right text-slate-700 tabular-nums">
        {formatNumber(reading.currentReading)}
      </td>
      <td className="px-3 py-1 border-r border-gray-100 text-right font-semibold text-slate-900 tabular-nums">
        {formatNumber(reading.unitsConsumed)}
      </td>
      <td className="px-3 py-1 border-r border-gray-100 text-right text-slate-700 tabular-nums">
        {formatNumber(reading.rate)}
      </td>
      <td className="px-3 py-1 border-r border-gray-100 text-right font-bold text-slate-900 tabular-nums whitespace-nowrap">
        {formatMoney(reading.amount)}
      </td>
      <td className="px-3 py-1 border-r border-gray-100 text-center whitespace-nowrap">
        {(() => {
          const ps = getMeterPaymentStatus(reading);
          const billsOn = ps === "scheduled" ? fmtDate(scheduledBillDate(reading)) : "";
          return (
            <span
              className={`inline-block px-1.5 py-0.5 text-[10px] font-semibold ${PAYMENT_BADGE[ps]}`}
              title={
                ps === "vacant"
                  ? "No active tenant to bill yet — edit and save once a tenant moves in, or void it"
                  : ps === "scheduled"
                    ? `Bills automatically on ${billsOn}, the first day of its period`
                    : undefined
              }
            >
              {PAYMENT_LABEL[ps]}
              {billsOn && <span className="font-normal"> · bills {billsOn}</span>}
              {reading.isMeterReset && <span className="ml-1 opacity-70">· Reset</span>}
            </span>
          );
        })()}
      </td>
    </>
  ), []);

  const renderMeterReadingActions = useCallback((reading) => {
    const isVoid = reading.status === "void";
    const deleteBusy = rowActionKey === `delete-${reading._id}`;
    const voidBusy = rowActionKey === `void-${reading._id}`;
    const billBusy = rowActionKey === `bill-${reading._id}`;
    // Billable one at a time: draft, has a linked tenant (vacant readings have
    // no tenant to invoice — bill via bulk-select once one is attached instead).
    const canBillThis = reading.status === "draft" && Boolean(reading?.tenant);
    const isScheduled = reading.status === "scheduled";
    const unscheduleBusy = rowActionKey === `unschedule-${reading._id}`;
    return (
      <div className="flex justify-end gap-1">
        {!isVoid && (
          <button onClick={() => handleEdit(reading)} className="p-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900" title="Edit meter reading" disabled={!canUpdateReading}>
            <FaEdit size={12} />
          </button>
        )}
        {canBillThis && (
          <button onClick={() => handleBillSingle(reading)} className="p-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900" title="Generate utility invoice" disabled={!canProcessReading || billBusy}>
            <FaFileInvoiceDollar size={12} />
          </button>
        )}
        {isScheduled && canBillEarly && (
          <button onClick={() => handleBillSingle(reading, { billNow: true })} className="p-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900" title="Bill now (don't wait for the period to start)" disabled={!canProcessReading || billBusy}>
            <FaFileInvoiceDollar size={12} />
          </button>
        )}
        {isScheduled && (
          <button onClick={() => handleUnschedule(reading)} className="p-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900" title="Unschedule (back to draft)" disabled={!canProcessReading || unscheduleBusy}>
            <FaCalendarTimes size={12} />
          </button>
        )}
        {reading.status === "billed" && reading?.billedInvoice && (
          <button onClick={() => handlePrintInvoice(reading)} className="p-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900" title="Print invoice">
            <FaPrint size={12} />
          </button>
        )}
        {!isVoid && (
          <button onClick={() => handleVoidSingle(reading)} className="p-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900" title="Void meter reading" disabled={!canDeleteReading || voidBusy}>
            <FaBan size={12} />
          </button>
        )}
        {reading?.tenant && reading.status !== "deleted" && (
          <button type="button" onClick={() => setCommunicationModal({ contextType: "meter_reading", recordIds: [reading._id], title: "Notify Affected Tenant", subtitle: "Preview the final meter or usage notification before sending.", allowedChannels: ["sms", "email"], defaultChannel: "sms" })} className="rounded p-1 text-indigo-600 hover:bg-indigo-50 hover:text-indigo-800" title="Notify tenant">
            <FaSms size={12} />
          </button>
        )}
        <button onClick={() => handleDeleteSingle(reading)} className="rounded p-1 text-red-600 hover:bg-red-50 hover:text-red-800" title={isVoid ? "Delete voided meter reading" : "Delete meter reading and reverse linked invoice"} disabled={!canDeleteReading || deleteBusy}>
          <FaTrash size={12} />
        </button>
      </div>
    );
  }, [rowActionKey, canUpdateReading, canProcessReading, canBillEarly, canDeleteReading, handleEdit, handleBillSingle, handleUnschedule, handlePrintInvoice, handleVoidSingle, handleDeleteSingle]);

  return (
    <DashboardLayout lockContentScroll>
      <div className="flex h-full min-h-0 flex-col overflow-hidden bg-gray-50">
        <div className="flex min-h-0 flex-1 flex-col">

          {showAddModal && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4">
              <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden border border-slate-200 bg-white shadow-2xl">
                <div className="flex items-center justify-between bg-[#0B3B2E] px-4 py-3 text-white">
                  <h2 className="text-sm font-black uppercase tracking-wide">
                    {editingId ? "Edit meter reading" : "Add meter reading"}
                  </h2>
                  <button
                    type="button"
                    onClick={() => {
                      if (saving) return;
                      resetForm();
                      setShowAddModal(false);
                    }}
                    className="text-white/70 transition-colors hover:text-white"
                  >
                    <FaBan />
                  </button>
                </div>

                <form onSubmit={handleSubmit} noValidate className="flex flex-1 flex-col overflow-hidden">
                  <div className="flex-1 overflow-y-auto bg-white px-5 py-4 space-y-3">
                  <FormSection title="Reading Details">
                    <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
                      <AppSelect
                        label="Property"
                        required
                        value={form.property}
                        onChange={(v) => handleFormChange("property", v ?? "")}
                        options={propertyOptions}
                        placeholder="Select property"
                        searchable
                        size="md"
                      />

                      <AppSelect
                        label="Unit"
                        required
                        value={form.unit}
                        onChange={(v) => handleFormChange("unit", v ?? "")}
                        options={filteredUnits.map((unit) => ({ value: unit._id, label: unit.unitNumber }))}
                        placeholder="Select unit"
                        size="md"
                      />

                      <AppSelect
                        label="Utility type"
                        required
                        value={form.utilityType}
                        onChange={(v) => handleFormChange("utilityType", v ?? "")}
                        options={selectedUnitUtilityOptions.map((utility) => ({ value: utility, label: utility }))}
                        placeholder="Select utility"
                        size="md"
                      />

                      <div>
                        <label className={formLabelClass} htmlFor="mr-billingPeriod">Billing period<FormRequired /></label>
                        <input
                          id="mr-billingPeriod"
                          type="month"
                          value={form.billingPeriod}
                          onChange={(e) => handleFormChange("billingPeriod", e.target.value)}
                          className={formInputClass}
                        />
                      </div>

                      {/* ── Tenant (read-only, auto-detected from unit) ── */}
                      {form.unit && (
                        <div className={`col-span-2 flex items-center gap-3 border px-4 py-2.5 md:col-span-4 ${
                          selectedAutoTenant
                            ? "border-emerald-200 bg-emerald-50"
                            : "border-amber-200 bg-amber-50"
                        }`}>
                          <div className={`flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full text-[11px] font-black ${
                            selectedAutoTenant ? "bg-emerald-600 text-white" : "bg-amber-500 text-white"
                          }`}>
                            {selectedAutoTenant ? selectedAutoTenant.name?.charAt(0)?.toUpperCase() || "T" : "!"}
                          </div>
                          <div className="min-w-0">
                            <p className="text-[10px] font-black uppercase tracking-wide text-slate-500">Tenant / Occupant</p>
                            {selectedAutoTenant ? (
                              <p className="truncate text-xs font-semibold text-emerald-800">
                                {selectedAutoTenant.name}
                                <span className="ml-2 font-normal text-emerald-600">· auto-detected</span>
                              </p>
                            ) : (
                              <>
                                <p className="text-xs font-semibold text-amber-800">No active tenant found for this unit (vacant)</p>
                                <label className="mt-1.5 flex items-center gap-2 text-[11px] font-medium text-amber-800">
                                  <input
                                    type="checkbox"
                                    checked={Boolean(form.allowVacant)}
                                    onChange={(e) => handleFormChange("allowVacant", e.target.checked)}
                                    className="h-3.5 w-3.5 border-amber-300"
                                  />
                                  Record this reading anyway for the vacant unit
                                </label>
                              </>
                            )}
                          </div>
                        </div>
                      )}

                      <div>
                        <label className={formLabelClass} htmlFor="mr-readingDate">Reading date</label>
                        <input
                          id="mr-readingDate"
                          type="date"
                          value={form.readingDate}
                          onChange={(e) => handleFormChange("readingDate", e.target.value)}
                          className={formInputClass}
                        />
                      </div>

                      <div>
                        <label className={formLabelClass} htmlFor="mr-rate">Rate per unit</label>
                        <input
                          id="mr-rate"
                          type="text"
                          inputMode="decimal"
                          value={form.rate}
                          onChange={(e) => handleFormChange("rate", e.target.value)}
                          className={formInputClass}
                        />
                      </div>

                      <div>
                        <label className={formLabelClass} htmlFor="mr-previousReading">Previous reading</label>
                        <input
                          id="mr-previousReading"
                          type="text"
                          inputMode="decimal"
                          value={form.previousReading === "" ? (inferredPreviousReading > 0 ? String(inferredPreviousReading) : "") : form.previousReading}
                          onChange={(e) => handleFormChange("previousReading", e.target.value)}
                          className={formInputClass}
                          placeholder="0"
                        />
                      </div>

                      <div>
                        <label className={formLabelClass} htmlFor="mr-currentReading">Current reading<FormRequired /></label>
                        <input
                          id="mr-currentReading"
                          type="text"
                          inputMode="decimal"
                          value={form.currentReading}
                          onChange={(e) => handleFormChange("currentReading", e.target.value)}
                          className={formInputClass}
                        />
                      </div>

                      <div className="col-span-2">
                        <label className={formLabelClass} htmlFor="mr-meterNumber">Meter number</label>
                        <input
                          id="mr-meterNumber"
                          type="text"
                          value={form.meterNumber}
                          onChange={(e) => handleFormChange("meterNumber", e.target.value)}
                          className={formInputClass}
                        />
                      </div>

                      <div className="col-span-2 md:col-span-4">
                        <label className={formLabelClass} htmlFor="mr-notes">Notes</label>
                        <TextArea
                          id="mr-notes"
                          value={form.notes}
                          onChange={(e) => handleFormChange("notes", e.target.value)}
                        />
                      </div>
                    </div>
                  </FormSection>

                  <FormSection title="Flags & Preview">
                    <div className="space-y-2.5">
                      <div className="flex items-center gap-2 border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                        <input
                          id="meter-reset"
                          type="checkbox"
                          checked={Boolean(form.isMeterReset)}
                          onChange={(e) => handleFormChange("isMeterReset", e.target.checked)}
                          className="h-4 w-4 border-amber-300"
                        />
                        <label htmlFor="meter-reset" className="cursor-pointer font-medium">
                          Meter reset / rollover during this capture
                        </label>
                      </div>

                      <div className="grid gap-3 md:grid-cols-3">
                        <div className="border border-slate-200 bg-slate-50 p-3">
                          <p className="text-[11px] font-semibold text-slate-500">Units Consumed</p>
                          <p className="text-lg font-bold text-slate-900">
                            {formatNumber(formDerived.unitsConsumed)} units
                          </p>
                        </div>
                        <div className="border border-slate-200 bg-slate-50 p-3">
                          <p className="text-[11px] font-semibold text-slate-500">Rate</p>
                          <p className="text-lg font-bold text-slate-900">
                            {formatMoney(form.rate || 0)}
                          </p>
                        </div>
                        <div className="border border-[#0B3B2E]/30 bg-[#0B3B2E]/5 p-3">
                          <p className="text-[11px] font-semibold text-[#0B3B2E]">Charge Preview</p>
                          <p className="text-lg font-bold text-[#0B3B2E]">
                            {formatMoney(formDerived.amount)}
                          </p>
                        </div>
                      </div>
                    </div>
                  </FormSection>
                  </div>

                  <div className="flex flex-shrink-0 items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
                    <button
                      type="button"
                      onClick={() => {
                        resetForm();
                        setShowAddModal(false);
                      }}
                      className="h-8 border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={saving || (!editingId && !canCreateReading) || (editingId && !canUpdateReading)}
                      className={`inline-flex h-8 items-center gap-1.5 px-4 text-xs font-black text-white transition ${
                        saving || (!editingId && !canCreateReading) || (editingId && !canUpdateReading)
                          ? "cursor-not-allowed bg-gray-400"
                          : `${MILIK_GREEN} hover:bg-[#0A3127]`
                      }`}
                    >
                      <FaSave size={11} /> {saving ? "Saving..." : editingId ? "Update Reading" : "Save Reading"}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}

          {showBatchModal && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4">
              <div className="flex flex-col max-h-[92vh] w-full max-w-6xl overflow-hidden border border-slate-200 bg-white shadow-2xl">
                <div className="flex items-center justify-between bg-[#0B3B2E] px-4 py-3 text-white">
                  <h2 className="text-sm font-black uppercase tracking-wide">Batch add meter readings</h2>
                  <button
                    type="button"
                    onClick={() => {
                      if (batchSaving) return;
                      resetBatchForm();
                      setShowBatchModal(false);
                    }}
                    className="text-white/70 transition-colors hover:text-white"
                  >
                    <FaBan />
                  </button>
                </div>

                <form className="flex flex-col flex-1 overflow-hidden" onSubmit={handleBatchSubmit}>
                  <div className="flex-1 overflow-y-auto bg-white px-5 py-4 space-y-4">
                    {/* ── Shared batch settings ── */}
                    <div className="grid gap-4 md:grid-cols-5">
                      <AppSelect
                        label={termProperty}
                        required
                        value={batchForm.property}
                        onChange={(v) => handleBatchFormChange("property", v ?? "")}
                        options={propertyOptions}
                        placeholder={`Select ${termProperty.toLowerCase()}`}
                        searchable
                        size="md"
                      />

                      <AppSelect
                        label="Utility type"
                        required
                        value={batchForm.utilityType}
                        onChange={(v) => handleBatchFormChange("utilityType", v ?? "")}
                        options={utilityOptions.map((utility) => ({ value: utility, label: utility }))}
                        placeholder="Select utility"
                        size="md"
                      />

                      <label className="block">
                        <span className="mb-1.5 block text-[10px] font-black uppercase tracking-wide text-slate-500">
                          Billing period <span className="text-red-500">*</span>
                        </span>
                        <input
                          type="month"
                          value={batchForm.billingPeriod}
                          onChange={(e) => handleBatchFormChange("billingPeriod", e.target.value)}
                          className="w-full border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20"
                        />
                      </label>

                      <label className="block">
                        <span className="mb-1.5 block text-[10px] font-black uppercase tracking-wide text-slate-500">Reading date</span>
                        <input
                          type="date"
                          value={batchForm.readingDate}
                          onChange={(e) => handleBatchFormChange("readingDate", e.target.value)}
                          className="w-full border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20"
                        />
                      </label>

                      <label className="flex items-center gap-2 self-end rounded-md border border-purple-200 bg-purple-50 px-3 py-2 text-xs text-purple-900">
                        <input
                          type="checkbox"
                          checked={Boolean(batchForm.isMeterReset)}
                          onChange={(e) => handleBatchFormChange("isMeterReset", e.target.checked)}
                          className="h-4 w-4 rounded border-purple-300"
                        />
                        <span className="font-medium">Meter reset (whole batch)</span>
                      </label>
                    </div>

                    <label className="flex items-center gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                      <input
                        type="checkbox"
                        checked={Boolean(batchForm.allowVacant)}
                        onChange={(e) => handleBatchFormChange("allowVacant", e.target.checked)}
                        className="h-4 w-4 rounded border-amber-300"
                      />
                      <span className="font-medium">
                        Allow readings for {termUnits.toLowerCase()} with no active {termTenant.toLowerCase()} (vacant)
                      </span>
                    </label>

                    {hiddenVacantCount > 0 && (
                      <p className="text-[11px] font-medium text-slate-500">
                        {hiddenVacantCount} vacant {hiddenVacantCount === 1 ? termUnit.toLowerCase() : termUnits.toLowerCase()} hidden — check "Allow readings for vacant {termUnits.toLowerCase()}" above to include{hiddenVacantCount === 1 ? " it" : " them"}.
                      </p>
                    )}

                    <label className="flex items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
                      <input
                        type="checkbox"
                        checked={Boolean(batchForm.generateInvoices)}
                        onChange={(e) => handleBatchFormChange("generateInvoices", e.target.checked)}
                        className="h-4 w-4 rounded border-emerald-300"
                      />
                      <span className="font-medium">
                        Generate invoices immediately after saving
                      </span>
                      <span className="text-emerald-700/70">
                        — unchecked, readings are saved as drafts to review and bill later
                      </span>
                    </label>

                    {/* ── Units table ── */}
                    {!batchForm.property ? (
                      <div className="rounded border border-dashed border-slate-300 bg-slate-50 px-4 py-8 text-center text-xs font-semibold text-slate-500">
                        Select a {termProperty.toLowerCase()} to list its {termUnits.toLowerCase()}.
                      </div>
                    ) : !batchForm.utilityType ? (
                      <div className="rounded border border-dashed border-slate-300 bg-slate-50 px-4 py-8 text-center text-xs font-semibold text-slate-500">
                        Select a utility type to capture readings.
                      </div>
                    ) : visibleBatchUnits.length === 0 ? (
                      <div className="rounded border border-dashed border-slate-300 bg-slate-50 px-4 py-8 text-center text-xs font-semibold text-slate-500">
                        {batchUnits.length === 0
                          ? `No ${termUnits.toLowerCase()} found for this ${termProperty.toLowerCase()}.`
                          : `All ${termUnits.toLowerCase()} for this ${termProperty.toLowerCase()} are vacant — check "Allow readings for vacant ${termUnits.toLowerCase()}" above to list them.`}
                      </div>
                    ) : (
                      <div className="overflow-x-auto rounded border border-slate-200">
                        <table className="min-w-full text-xs">
                          <thead className="bg-slate-100">
                            <tr>
                              <th className="px-2 py-2 text-left text-[10px] font-black uppercase tracking-wide text-slate-500"></th>
                              <th className="px-2 py-2 text-left text-[10px] font-black uppercase tracking-wide text-slate-500">{termUnit}</th>
                              <th className="px-2 py-2 text-left text-[10px] font-black uppercase tracking-wide text-slate-500">{termTenant}</th>
                              <th className="px-2 py-2 text-right text-[10px] font-black uppercase tracking-wide text-slate-500">Previous</th>
                              <th className="px-2 py-2 text-right text-[10px] font-black uppercase tracking-wide text-slate-500">Current *</th>
                              <th className="px-2 py-2 text-right text-[10px] font-black uppercase tracking-wide text-slate-500">Rate</th>
                              <th className="px-2 py-2 text-right text-[10px] font-black uppercase tracking-wide text-slate-500">Consumed</th>
                              <th className="px-2 py-2 text-right text-[10px] font-black uppercase tracking-wide text-slate-500">Amount</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {visibleBatchUnits.map((unit) => {
                              const uid = String(unit._id);
                              const included = Boolean(batchIncluded[uid]);
                              const values = batchValues[uid] || {};
                              const tenant = batchTenantByUnit.get(uid);
                              const inferredPrevious = batchPreviousByUnit.get(uid) || 0;
                              const defaultRate = batchDefaultRateByUnit.get(uid) || 0;
                              const previousReading =
                                values.previousReading !== undefined && values.previousReading !== ""
                                  ? Number(values.previousReading)
                                  : inferredPrevious;
                              const currentReading = Number(values.currentReading || 0);
                              const rate =
                                values.rate !== undefined && values.rate !== "" ? Number(values.rate) : defaultRate;
                              const unitsConsumed = inferUnitsConsumed({
                                previousReading,
                                currentReading,
                                isMeterReset: batchForm.isMeterReset,
                              });
                              const amount = Number((unitsConsumed * rate).toFixed(2));

                              return (
                                <tr key={uid} className={included ? "bg-emerald-50/40" : undefined}>
                                  <td className="px-2 py-1.5">
                                    <input
                                      type="checkbox"
                                      checked={included}
                                      onChange={() => toggleBatchInclude(uid)}
                                      className="h-3.5 w-3.5 rounded border-slate-300"
                                    />
                                  </td>
                                  <td className="px-2 py-1.5 whitespace-nowrap font-semibold text-slate-900">
                                    {unit.unitNumber}
                                    {batchUnitHasUtility.get(uid) && (
                                      <span className="ml-1.5 rounded bg-blue-100 px-1 py-0.5 text-[9px] font-semibold text-blue-700">
                                        unit rate
                                      </span>
                                    )}
                                  </td>
                                  <td className="px-2 py-1.5 whitespace-nowrap">
                                    {tenant ? (
                                      <span className="text-slate-800">
                                        {tenant.name} <span className="font-normal text-slate-400">· auto</span>
                                      </span>
                                    ) : (
                                      <span className="text-amber-600" title="Vacant — opt in above to record a reading anyway">
                                        No active {termTenant.toLowerCase()} (vacant)
                                      </span>
                                    )}
                                  </td>
                                  <td className="px-1 py-1.5">
                                    <input
                                      type="text"
                                      inputMode="decimal"
                                      disabled={!included}
                                      value={
                                        values.previousReading === undefined || values.previousReading === ""
                                          ? (inferredPrevious > 0 ? String(inferredPrevious) : "")
                                          : values.previousReading
                                      }
                                      onChange={(e) => handleBatchRowChange(uid, "previousReading", e.target.value)}
                                      className="w-24 border border-slate-200 bg-white px-2 py-1 text-right text-xs text-slate-900 outline-none focus:border-[#0B3B2E] disabled:bg-slate-50"
                                      placeholder="0"
                                    />
                                  </td>
                                  <td className="px-1 py-1.5">
                                    <input
                                      type="text"
                                      inputMode="decimal"
                                      disabled={!included}
                                      value={values.currentReading ?? ""}
                                      onChange={(e) => handleBatchRowChange(uid, "currentReading", e.target.value)}
                                      className="w-24 border border-slate-200 bg-white px-2 py-1 text-right text-xs font-semibold text-slate-900 outline-none focus:border-[#0B3B2E] disabled:bg-slate-50"
                                      placeholder="0"
                                    />
                                  </td>
                                  <td className="px-1 py-1.5">
                                    <input
                                      type="text"
                                      inputMode="decimal"
                                      disabled={!included}
                                      value={
                                        values.rate === undefined || values.rate === ""
                                          ? (defaultRate > 0 ? String(defaultRate) : "")
                                          : values.rate
                                      }
                                      onChange={(e) => handleBatchRowChange(uid, "rate", e.target.value)}
                                      className="w-20 border border-slate-200 bg-white px-2 py-1 text-right text-xs text-slate-900 outline-none focus:border-[#0B3B2E] disabled:bg-slate-50"
                                      placeholder="0"
                                    />
                                  </td>
                                  <td className="px-2 py-1.5 text-right font-semibold text-slate-700 tabular-nums">
                                    {formatNumber(unitsConsumed)}
                                  </td>
                                  <td className="whitespace-nowrap px-2 py-1.5 text-right font-bold text-slate-900 tabular-nums">
                                    {formatMoney(amount)}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  <div className="flex flex-shrink-0 items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
                    <span className="text-[11px] font-semibold text-slate-500">
                      {batchIncludedCount} {termUnit.toLowerCase()}
                      {batchIncludedCount === 1 ? "" : "s"} included
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          resetBatchForm();
                          setShowBatchModal(false);
                        }}
                        className="border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={batchSaving || !canCreateReading || batchIncludedCount === 0}
                        className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-black text-white ${
                          batchSaving || !canCreateReading || batchIncludedCount === 0
                            ? "cursor-not-allowed bg-gray-400"
                            : `${MILIK_GREEN} hover:bg-[#0A3127]`
                        }`}
                      >
                        <FaSave />{" "}
                        {batchSaving
                          ? (batchForm.generateInvoices ? "Saving & invoicing..." : "Saving...")
                          : `${batchForm.generateInvoices ? "Save & Invoice" : "Save"} ${batchIncludedCount} Reading${batchIncludedCount === 1 ? "" : "s"}`}
                      </button>
                    </div>
                  </div>
                </form>
              </div>
            </div>
          )}

          <div className="flex min-h-0 flex-1 flex-col overflow-hidden border border-slate-200 bg-white">
            <ListToolbar>
                <AppSelect
                  compact
                  value={draftFilters.status}
                  onChange={(v) => {
                    const status = v ?? "ALL";
                    setDraftFilters((prev) => ({ ...prev, status }));
                    setAppliedFilters((prev) => ({ ...prev, status }));
                  }}
                  options={[
                    { value: "ALL", label: "All statuses" },
                    { value: "paid", label: "Paid" },
                    { value: "unpaid", label: "Unpaid" },
                    { value: "partial", label: "Partial" },
                    { value: "scheduled", label: "Scheduled" },
                    { value: "vacant", label: "Vacant" },
                    { value: "voided", label: "Voided" },
                  ]}
                />
                <ListToolbar.Divider />
                <ListToolbar.Input type="text" value={draftFilters.search} onChange={setFilter("search")} placeholder="Search…" width="w-36" />
                <AppSelect value={draftFilters.property} onChange={(v) => setDraftFilters((prev) => ({ ...prev, property: v ?? "any", unit: "any" }))} options={propertyOptions} placeholder="Property" clearable searchable compact />
                <AppSelect value={draftFilters.unit} onChange={(v) => setDraftFilters((prev) => ({ ...prev, unit: v ?? "any" }))} options={unitsForSelectedProperty.map((unit) => ({ value: unit._id, label: unit.unitNumber }))} placeholder="Unit" clearable compact />
                <AppSelect value={draftFilters.utilityType} onChange={(v) => setDraftFilters((prev) => ({ ...prev, utilityType: v ?? "any" }))} options={utilityOptions.map((utility) => ({ value: utility, label: utility }))} placeholder="Utility" clearable compact />
                <ListToolbar.Input type="month" value={draftFilters.billingPeriod} onChange={setFilter("billingPeriod")} width="w-[5.5rem]" />
                <ListToolbar.Button icon={FaSearch} onClick={applySearch}>Search</ListToolbar.Button>
                <ListToolbar.Button icon={FaRedoAlt} onClick={resetFilters}>Reset</ListToolbar.Button>
                <ListToolbar.Button icon={FaEdit} onClick={handleEditSelected} disabled={!canEditSelected}>Edit</ListToolbar.Button>
                <ListToolbar.Button
                  icon={FaTrash}
                  variant="danger"
                  onClick={handleDeleteSelected}
                  disabled={selectedDeletableRows.length === 0 || bulkDeleting || !canDeleteReading}
                >
                  Delete
                </ListToolbar.Button>
                <ListToolbar.Button
                  icon={FaFileInvoiceDollar}
                  onClick={handleBulkBill}
                  disabled={selectedDraftCount === 0 || bulkBilling || !canProcessReading}
                  title={selectedDraftCount === 0 ? "Select draft readings to bill" : `Bill ${selectedDraftCount} draft reading${selectedDraftCount !== 1 ? "s" : ""} (future periods are scheduled)`}
                >
                  {bulkBilling ? "Billing…" : "Bill"}
                </ListToolbar.Button>
                <ListToolbar.Button
                  icon={FaSms}
                  onClick={() => setCommunicationModal({ contextType: "meter_reading", recordIds: selectedReadingIds, title: `Notify ${selectedCount} Tenant${selectedCount !== 1 ? "s" : ""}`, subtitle: "Send meter reading notification via SMS.", allowedChannels: ["sms", "email"], defaultChannel: "sms" })}
                  disabled={selectedCount === 0}
                  title={selectedCount === 0 ? "Select readings to SMS tenants" : `SMS ${selectedCount} tenant${selectedCount !== 1 ? "s" : ""}`}
                >
                  SMS
                </ListToolbar.Button>
                <ListToolbar.Button
                  icon={FaEnvelope}
                  onClick={() => setCommunicationModal({ contextType: "meter_reading", recordIds: selectedReadingIds, title: `Email ${selectedCount} Tenant${selectedCount !== 1 ? "s" : ""}`, subtitle: "Send meter reading notification via email.", allowedChannels: ["email"], defaultChannel: "email" })}
                  disabled={selectedCount === 0}
                  title={selectedCount === 0 ? "Select readings to email tenants" : `Email ${selectedCount} tenant${selectedCount !== 1 ? "s" : ""}`}
                >
                  Email
                </ListToolbar.Button>
                <ListToolbar.Button icon={FaPrint} onClick={handlePrintList} disabled={filteredReadings.length === 0}>Print</ListToolbar.Button>
                <ListToolbar.Button icon={FaSync} onClick={() => loadPageData({ force: true })}>Refresh</ListToolbar.Button>
                <ListToolbar.Button icon={FaPlus} onClick={openAddSectionForNew} disabled={!canCreateReading}>Add</ListToolbar.Button>
                <ListToolbar.Button icon={FaBolt} onClick={openBatchModal} disabled={!canCreateReading}>Batch Add</ListToolbar.Button>
            </ListToolbar>

            <MilikTable
              columns={[
                { label: 'Period', width: '8%' },
                { label: 'Tenant', width: '10%' },
                { label: 'Property', width: '11%' },
                { label: 'Unit', width: '6%' },
                { label: 'Utility', width: '9%' },
                { label: 'Previous', align: 'right', width: '7%' },
                { label: 'Current', align: 'right', width: '7%' },
                { label: 'Consumed', align: 'right', width: '7%' },
                { label: 'Rate', align: 'right', width: '7%' },
                { label: 'Amount', align: 'right', width: '9%' },
                { label: 'Status', align: 'center', width: '11%' },
              ]}
              rows={currentPageReadings}
              loading={loading && readings.length === 0}
              empty="No meter readings found. Add a new reading or adjust the filters."
              checkboxes
              allChecked={currentPageReadings.length > 0 && selectAll}
              someChecked={selectedReadingIds.length > 0 && !selectAll}
              onCheckAll={toggleSelectAll}
              isChecked={(reading) => selectedReadingSet.has(reading._id)}
              onCheckRow={(reading) => toggleRowSelection(reading._id)}
              onRowClick={(reading) => handleRowClick(reading)}
              isSelected={(reading) => selectedReadingSet.has(reading._id)}
              renderRow={renderMeterReadingRow}
              renderActions={renderMeterReadingActions}
            />

            <PaginationBar
              stats={[
                { label: "Unpaid", value: `KES ${unpaidAmount.toLocaleString()}`, tone: unpaidAmount > 0 ? "warn" : undefined },
                { label: "Paid", value: `KES ${paidAmount.toLocaleString()}` },
                scheduledRows.length > 0 && { label: `Scheduled (${scheduledRows.length})`, value: `KES ${scheduledAmount.toLocaleString()}`, title: "Readings that bill on the first day of their period" },
                vacantCount > 0 && { label: `Vacant (${vacantCount})`, value: `KES ${vacantAmount.toLocaleString()}`, title: "Readings on vacant units" },
              ]}
              page={currentSafePage}
              pages={totalPages}
              total={filteredReadings.length}
              pageSize={pageSize}
              onPageChange={setCurrentPage}
              onPageSizeChange={(n) => { setPageSize(n); setCurrentPage(1); }}
              loading={loading}
              label="meter readings"
            />
          </div>
        </div>
      </div>

      <CommunicationComposerModal
        open={Boolean(communicationModal)}
        onClose={() => setCommunicationModal(null)}
        businessId={currentCompany?._id || ""}
        contextType={communicationModal?.contextType || "meter_reading"}
        recordIds={communicationModal?.recordIds || []}
        title={communicationModal?.title || "Notify Affected Tenant"}
        subtitle={
          communicationModal?.subtitle ||
          "Preview the final meter or usage notification before sending."
        }
        allowedChannels={communicationModal?.allowedChannels || ["sms", "email"]}
        defaultChannel={communicationModal?.defaultChannel || "sms"}
      />
    </DashboardLayout>
  );
};

export default MeterReadings;
