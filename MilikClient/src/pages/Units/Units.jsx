// pages/Units.js
import React, { useMemo, useRef, useState, useEffect, useCallback } from "react";
import { useTabState, getTabCache, setTabCache } from "../../hooks/useTabState";
import { getDataVersion } from "../../utils/dataVersion";
import { useEntityCache } from "../../hooks/useEntityCache";
import { usePagedList } from "../../hooks/usePagedList";
import { useDispatch, useSelector } from "react-redux";
import { useNavigate } from "react-router-dom";
import DashboardLayout from "../../components/Layout/DashboardLayout";
import {
  FaPlus,
  FaSearch,
  FaFileExport,
  FaPrint,
  FaGripVertical,
  FaTimes,
  FaSave,
  FaRedoAlt,
  FaEdit,
  FaTrash,
  FaChevronDown,
  FaChevronUp,
  FaArchive,
  FaUndo,
  FaExpandAlt,
  FaCompressAlt,
} from "react-icons/fa";
import MilikTable from '../../components/common/MilikTable';
import ListToolbar from '../../components/common/ListToolbar';
import { deleteUnit, updateUnit } from "../../redux/unitRedux";
import { getProperties } from "../../redux/propertyRedux";
import { selectCurrentCompany, selectCurrentUser, selectAllProperties } from "../../redux/selectors";
import { hasCompanyPermission } from "../../utils/permissions";
import { toast } from "react-toastify";
import MilikConfirmDialog from "../../components/Modals/MilikConfirmDialog";
import ImportModal from "../../components/Modals/ImportModal";
import { 
  downloadUnitsTemplate, 
  exportUnitsToExcel, 
  parseUnitsExcel 
} from "../../utils/excelTemplates";
import { adminRequests } from "../../utils/requestMethods";
import { getCompanyUnitTypes } from "../../redux/apiCalls";
import { printTabularList } from "../../utils/printList";
import { fetchAllPages } from "../../utils/fetchAllPages";
import { useTerms } from "../../hooks/useTerm";
import { normalizeUppercaseInput, toListingCaps } from "../../utils/listingPageUtils";
import { fmtDate } from "../../utils/dates";
import AppSelect from "../../components/common/AppSelect";

const MILIK_GREEN = "bg-[#0B3B2E]";
const MILIK_GREEN_HOVER = "hover:bg-[#0A3127]";
const MILIK_ORANGE = "bg-[#F85A00]";
const MILIK_ORANGE_HOVER = "hover:bg-[#D94E00]";

import PaginationBar from "../../components/PaginationBar";

const DEFAULT_COMPANY_UNIT_TYPES = ["studio", "1bed", "2bed", "3bed", "4bed", "commercial"];

// Module-scope constants — avoids re-allocating on every render
const EMPTY_FILTERS = {
  property: "any",
  status: "active",
  unitType: "any",
  unitNo: "",
  tenant: "",
};

const PROPERTIES_FOR_DROPDOWN = ["A1, KH KENYA", "AAA, PARKLANDS KENYA", "ALL PURPOSE APARTMENT", "ALPHA APARTMENT", "BASIL TOWERS", "BLUE SKY PLAZA"];
const CHARGE_FREQUENCIES = ["Monthly", "Quarterly", "Semi-Annually", "Annually", "One-time"];

// Module-scope option arrays so AppSelect gets a stable reference every render
const PROPERTIES_FOR_DROPDOWN_OPTIONS = PROPERTIES_FOR_DROPDOWN.map((p) => ({ value: p, label: p }));
const CHARGE_FREQUENCIES_OPTIONS = CHARGE_FREQUENCIES.map((f) => ({ value: f, label: f }));

const formatUnitTypeLabel = (value = "") => {
  const raw = String(value || "").trim();
  if (!raw) return "";
  const lower = raw.toLowerCase();
  const legacyLabels = {
    studio: "Studio",
    "1bed": "1 Bedroom",
    "2bed": "2 Bedrooms",
    "3bed": "3 Bedrooms",
    "4bed": "4 Bedrooms",
    commercial: "Commercial",
    residential: "Residential",
    utility: "Utility",
    "mixed use": "Mixed Use",
    mixed_use: "Mixed Use",
  };
  if (legacyLabels[lower]) return legacyLabels[lower];
  return raw
    .replace(/[_-]+/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(" ");
};

const sanitizeCompanyUnitTypes = (value = []) => {
  const items = Array.isArray(value) ? value : [value];
  const normalized = Array.from(
    new Set(
      items
        .map((item) => String(item || "").trim())
        .filter(Boolean)
        .map((item) => item.slice(0, 80))
    )
  );
  return normalized.length ? normalized : [...DEFAULT_COMPANY_UNIT_TYPES];
};

// Pure helper — moved out of component so it's not re-declared every render
const formatRentAmount = (amount) => {
  const numericAmount = Number(amount);
  if (!Number.isFinite(numericAmount)) return "Ksh 0";
  return `Ksh ${numericAmount.toLocaleString("en-KE")}`;
};


const Units = () => {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const { unit: termUnit, units: termUnits, property: termProperty, properties: termProperties, tenant: termTenant, rent: termRent } = useTerms("unit", "units", "property", "properties", "tenant", "rent");
  
  const currentCompany = useSelector(selectCurrentCompany);
  const currentUser = useSelector(selectCurrentUser);
  const properties = useSelector(selectAllProperties);
  const { propertiesLoaded } = useEntityCache(currentCompany?._id);

  const { canCreateUnit, canUpdateUnit, canDeleteUnit } = useMemo(() => ({
    canCreateUnit: hasCompanyPermission(currentUser || {}, currentCompany, "units", "create", "propertyManagement"),
    canUpdateUnit: hasCompanyPermission(currentUser || {}, currentCompany, "units", "update", "propertyManagement"),
    canDeleteUnit: hasCompanyPermission(currentUser || {}, currentCompany, "units", "delete", "propertyManagement"),
  }), [currentUser, currentCompany]);

  // ---------------------------
  // UI STATE
  // ---------------------------
  // Unit types + billing periods rarely change: remembered per company in the tab cache and
  // refetched only after 5 minutes or after any save in the app (settings edits included).
  const refCacheKey = `/units:ref:${currentCompany?._id || ""}`;
  const cachedRef = getTabCache(refCacheKey);
  const [configuredUnitTypes, setConfiguredUnitTypes] = useState(() => cachedRef?.unitTypes || []);
  const [configuredBillingPeriods, setConfiguredBillingPeriods] = useState(() => cachedRef?.billingPeriods || []);
  const [pageSize, setPageSize] = useTabState("/units:pageSize", 50);
  const [currentPage, setCurrentPage] = useTabState("/units:currentPage", 1);
  const [expandedUnits, setExpandedUnits] = useState(new Set()); // unit ids currently expanded — Set, matches MilikTable's expandedKeys shape

  const [selectedUnits, setSelectedUnits] = useState([]);
  const [selectAll, setSelectAll] = useState(false);
  const selectedUnitsSet = useMemo(() => new Set(selectedUnits), [selectedUnits]);

  const [isResizing, setIsResizing] = useState(false);
  const resizingRef = useRef(null);

  // Archive/Restore dropdown
  const [actionMenuOpen, setActionMenuOpen] = useState(false);
  const actionMenuBtnRef = useRef(null);

  // Modal
  const [showAddUnitModal, setShowAddUnitModal] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);

  // ---------------------------
  // MODAL FORM STATE (kept from your code)
  // ---------------------------
  const [formData, setFormData] = useState({
    property: "",
    specifiedFloor: "",
    generalFloorNo: "",
    unitSpaceNo: "",
    ownerOccupied: "No",
    rentPerUnitArea: "",
    marketRent: "",
    areaSqFt: "",
    chargeFreq: "",
    electricityAccountNo: "",
    waterAccountNo: "",
    electricityMeterNo: "",
    waterMeterNo: "",
  });

  const [services, setServices] = useState([{ service: "", costPerArea: "", totalCost: "", checked: false }]);
  const [extraMeters, setExtraMeters] = useState([{ meterNo: "", readingSetup: false }]);

  // Draft persistence — survives tab switches for the Add Unit modal
  const _uDraftKey = (currentCompany?._id && (currentUser?._id || currentUser?.id))
    ? `milik:draft:unit-modal:${currentCompany._id}:${currentUser?._id || currentUser?.id || "u"}`
    : null;
  const _uDraftRestored = useRef(false);

  useEffect(() => {
    if (!_uDraftKey || _uDraftRestored.current) return;
    _uDraftRestored.current = true;
    try {
      const raw = window.sessionStorage.getItem(_uDraftKey);
      if (raw) {
        const { formData: fd, services: sv, extraMeters: em } = JSON.parse(raw);
        if (fd) { setFormData(fd); setShowAddUnitModal(true); }
        if (sv) setServices(sv);
        if (em) setExtraMeters(em);
      }
    } catch {}
  }, [_uDraftKey]);

  useEffect(() => {
    if (!_uDraftKey || !_uDraftRestored.current || !showAddUnitModal) return;
    try { window.sessionStorage.setItem(_uDraftKey, JSON.stringify({ formData, services, extraMeters })); } catch {}
  }, [_uDraftKey, formData, services, extraMeters, showAddUnitModal]);

  // Milik Confirm Dialog
  const [confirmDialog, setConfirmDialog] = useState({
    isOpen: false,
    title: "",
    message: "",
    confirmText: "Confirm",
    isDangerous: false,
    onConfirm: null,
  });

  // ---------------------------
  // FILTERS (Draft -> Apply with Search button)
  // ---------------------------
  const [appliedFilters, setAppliedFilters] = useTabState("/units:appliedFilters", EMPTY_FILTERS);
  const [draftFilters, setDraftFilters] = useState(appliedFilters);

  const buildUnitParams = useCallback((overridePage = 1, overrideFilters = null) => {
    const f = overrideFilters || appliedFilters;
    const params = { business: currentCompany?._id, page: overridePage, limit: pageSize };
    if (f.property && f.property !== "any") params.property = f.property;
    if (f.status && f.status !== "any") params.status = f.status; // "active" hides archived units
    if (f.unitType && f.unitType !== "any") params.unitType = f.unitType;
    if (f.unitNo) params.unitNumber = f.unitNo.trim();
    if (f.tenant) params.tenantName = f.tenant.trim();
    return params;
  }, [appliedFilters, currentCompany?._id, pageSize]);

  // The page's own rows (not the shared unit slice other pages also load into), so a tab revisit
  // always shows exactly the filtered page the toolbar and pager display.
  const unitListParams = useMemo(() => buildUnitParams(currentPage), [buildUnitParams, currentPage]);
  const fetchUnitPage = useCallback(
    (params, { signal } = {}) => adminRequests.get(`/units?${new URLSearchParams(params)}`, { signal }).then((res) => res.data),
    []
  );
  const onUnitListError = useCallback(
    (error) => toast.error(error?.response?.data?.message || `Failed to load ${termUnits.toLowerCase()}`),
    [termUnits]
  );
  const {
    rows: unitsData, total: unitTotal, pages: unitPages,
    loading: isFetching, blank: unitsBlank, reload: reloadUnits, prefetchPage,
  } = usePagedList("/units", unitListParams, fetchUnitPage, { onError: onUnitListError });
  const unitPagination = useMemo(() => ({ total: unitTotal, pages: unitPages }), [unitTotal, unitPages]);

  const applySearch = useCallback(() => {
    const newFilters = {
      ...draftFilters,
      unitNo: draftFilters.unitNo.trim(),
      tenant: draftFilters.tenant.trim(),
    };
    setAppliedFilters(newFilters);
    setCurrentPage(1);
    setSelectAll(false);
    setSelectedUnits([]);
    setExpandedUnits(new Set());
  }, [draftFilters, setAppliedFilters, setCurrentPage]);

  const resetFilters = useCallback(() => {
    setDraftFilters(EMPTY_FILTERS);
    setAppliedFilters(EMPTY_FILTERS);
    setCurrentPage(1);
    setExpandedUnits(new Set());
    setSelectAll(false);
    setSelectedUnits([]);
    setActionMenuOpen(false);
  }, [setAppliedFilters, setCurrentPage]);

  const onFilterEnter = useCallback((e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      applySearch();
    }
  }, [applySearch]);


  // Reset selectAll whenever page changes
  useEffect(() => setSelectAll(false), [currentPage]);

  // Reference data on mount / company switch (the unit list itself loads through usePagedList).
  useEffect(() => {
    if (currentCompany?._id) {
      if (!propertiesLoaded) dispatch(getProperties({ business: currentCompany._id }));
      const cached = getTabCache(refCacheKey);
      if (cached && cached.version === getDataVersion() && Date.now() - cached.at < 5 * 60_000) {
        setConfiguredUnitTypes(cached.unitTypes);
        setConfiguredBillingPeriods(cached.billingPeriods);
        return;
      }
      const version = getDataVersion();
      let cancelled = false;
      Promise.all([
        getCompanyUnitTypes(currentCompany._id)
          .then((res) => (Array.isArray(res?.unitTypes) ? res.unitTypes.filter((t) => t.isActive !== false) : []))
          .catch(() => null),
        // the company's own billing periods (Operational Settings) are also valid in an import
        adminRequests.get(`/company-settings/${currentCompany._id}`)
          .then((r) => (Array.isArray(r?.data?.billingPeriods) ? r.data.billingPeriods.filter((p) => p.isActive !== false) : []))
          .catch(() => null),
      ]).then(([unitTypes, billingPeriods]) => {
        if (cancelled) return;
        if (unitTypes) setConfiguredUnitTypes(unitTypes);
        if (billingPeriods) setConfiguredBillingPeriods(billingPeriods);
        if (unitTypes && billingPeriods) setTabCache(refCacheKey, { unitTypes, billingPeriods, version, at: Date.now() });
      });
      return () => { cancelled = true; };
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dispatch, currentCompany?._id]);

  // Transform units data to match the table structure (formatRentAmount moved to module scope)
  const propertyById = useMemo(() => {
    const m = new Map();
    (properties || []).forEach(p => { if (p?._id) m.set(String(p._id), p); });
    return m;
  }, [properties]);

  const unitIndexByProperty = useMemo(() => {
    const countByProp = new Map();
    const indexMap = new Map();
    (unitsData || []).forEach(unit => {
      const propObj = typeof unit.property === 'string' ? propertyById.get(unit.property) : unit.property;
      const propId = String(propObj?._id || unit.property || '');
      const idx = (countByProp.get(propId) || 0) + 1;
      countByProp.set(propId, idx);
      indexMap.set(String(unit._id), idx);
    });
    return indexMap;
  }, [unitsData, propertyById]);

  const transformedUnits = useMemo(() => {
    return (unitsData || []).map((unit) => {
      const propertyObj = typeof unit.property === 'string'
        ? propertyById.get(unit.property)
        : unit.property;

      const propertyDisplayName = propertyObj?.propertyName || "Unknown Property";
      const propertyCode = propertyObj?.propertyCode || "XX";
      const propertyId = String(propertyObj?._id || unit.property || "");
      const first2Letters = propertyDisplayName.substring(0, 2).toUpperCase();
      const unitIndexInProperty = unitIndexByProperty.get(String(unit._id)) || 1;
      
      // Generate unit code: first 2 letters of property name + 4 digit index within property
      const unitCode = `${first2Letters}${String(unitIndexInProperty).padStart(4, '0')}`;

      const rawStatus = (unit.status || "vacant").toLowerCase();
      const hasLiveTenant = Boolean(unit.currentTenant?._id || unit.currentTenant?.name);
      const normalizedStatus = hasLiveTenant && rawStatus !== "archived" ? "occupied" : rawStatus;
      const tenantName = hasLiveTenant ? (unit.currentTenant?.name || "-") : "-";
      const hasCurrentOccupant = normalizedStatus === "occupied" || hasLiveTenant;
      const hasTenantHistory = Boolean(unit.lastTenant?._id || unit.lastTenant?.name || unit.tenant?._id || unit.tenant?.name);
      const canArchive = normalizedStatus !== "archived" && !hasCurrentOccupant;
      const canRestore = normalizedStatus === "archived" && !hasCurrentOccupant;
      const canDelete = !hasCurrentOccupant && !hasTenantHistory;
      const blockedReason = hasCurrentOccupant
        ? "This unit is still occupied by a live tenant."
        : hasTenantHistory
        ? "This unit already has tenant history and should stay protected."
        : "";
      
      return {
        id: unit._id,
        unitNo: unit.unitNumber,
        unitCode: unitCode,
        propertyName: propertyDisplayName, // Store full property name
        propertyCode: propertyCode, // Store property code
        property: propertyId, // Use property ID for reliable filtering
        tenant: tenantName,
        area: typeof unit.areaSqFt === "number" ? unit.areaSqFt.toFixed(2) : "0.00",
        rentUnit: formatRentAmount(unit.rent),
        marketRent: formatRentAmount(unit.rent),
        currentRent: formatRentAmount(unit.rent),
        rentAmount: Number(unit.rent) || 0,
        unitType: unit.unitType || "N/A",
        status: normalizedStatus,
        vacantFrom: unit.vacantSince ? fmtDate(unit.vacantSince) : "-",
        propertyId: propertyId,
        canArchive,
        canRestore,
        canDelete,
        blockedReason,
      };
    }).sort((a, b) =>
      String(a.propertyName).localeCompare(String(b.propertyName)) ||
      String(a.unitNo).localeCompare(String(b.unitNo), undefined, { numeric: true })
    );
  }, [unitsData, propertyById, unitIndexByProperty]);

  // For filter dropdown property list
  const uniqueProperties = useMemo(() => {
    const options = (properties || [])
      .filter((p) => p?._id)
      .map((p) => ({
        value: p._id,
        label: p.propertyCode ? `${p.propertyCode} - ${p.propertyName}` : p.propertyName,
      }))
      .sort((a, b) => a.label.localeCompare(b.label));

    return [{ value: "any", label: termProperty }, ...options];
  }, [properties]);

  // ---------------------------
  // GROUP + PAGINATION (server already filters — we just group visible rows)
  // ---------------------------
  // Pagination driven by server response
  const totalPages = Math.max(1, unitPagination.pages || 1);
  const safeCurrentPage = Math.min(currentPage, totalPages);
  // Server returns exactly the current page — no client slicing needed
  const currentUnits = transformedUnits;

  const handlePageChange = useCallback((page) => {
    const target = Math.max(1, Math.min(totalPages, page));
    setCurrentPage(target);
    setSelectAll(false);
    setSelectedUnits([]);
  }, [totalPages, setCurrentPage]);

  // A delete/archive can leave the remembered page past the last one — step back to it.
  useEffect(() => {
    if (!unitsBlank && currentPage > totalPages) setCurrentPage(totalPages);
  }, [unitsBlank, currentPage, totalPages, setCurrentPage]);

  // Visible unit IDs on current page (for selectAll)
  const visibleUnitIds = useMemo(() => {
    return currentUnits.map((u) => u.id);
  }, [currentUnits]);

  const handleSelectUnit = useCallback((id) => {
    setSelectedUnits((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }, []);

  const handleSelectAll = useCallback(() => {
    if (selectAll) {
      const visibleSet = new Set(visibleUnitIds);
      setSelectedUnits((prev) => prev.filter((id) => !visibleSet.has(id)));
      setSelectAll(false);
    } else {
      setSelectedUnits((prev) => Array.from(new Set([...prev, ...visibleUnitIds])));
      setSelectAll(true);
    }
  }, [selectAll, visibleUnitIds]);

  // Expand all visible units on current page
  const expandAllUnits = useCallback(() => {
    if (currentUnits && currentUnits.length > 0) {
      setExpandedUnits(new Set(currentUnits.map((u) => u.id)));
    }
  }, [currentUnits]);

  // Collapse all units
  const collapseAllUnits = useCallback(() => {
    setExpandedUnits(new Set());
  }, []);

  // Check if all visible units are expanded
  const allUnitsExpanded = useMemo(
    () => currentUnits.length > 0 && currentUnits.every((unit) => expandedUnits.has(unit.id)),
    [currentUnits, expandedUnits]
  );

  const selectedCount = selectedUnits.length;
  const canEdit = selectedCount === 1 && canUpdateUnit;

  const selectedUnitRows = useMemo(
    () => transformedUnits.filter((unit) => selectedUnits.includes(unit.id)),
    [transformedUnits, selectedUnits]
  );
  const selectedArchivableUnits = useMemo(
    () => selectedUnitRows.filter((unit) => unit.canArchive),
    [selectedUnitRows]
  );
  const selectedRestorableUnits = useMemo(
    () => selectedUnitRows.filter((unit) => unit.canRestore),
    [selectedUnitRows]
  );
  const selectedDeletableUnits = useMemo(
    () => selectedUnitRows.filter((unit) => unit.canDelete),
    [selectedUnitRows]
  );

  // CRUD Actions
  const archiveSelected = async () => {
    setActionMenuOpen(false);
    if (selectedCount === 0) return;

    if (selectedArchivableUnits.length === 0) {
      toast.warning(`Only non-archived, non-occupied ${termUnits.toLowerCase()} can be archived from this list.`);
      return;
    }

    const archiveCount = selectedArchivableUnits.length;
    const skippedCount = selectedUnitRows.length - archiveCount;

    setConfirmDialog({
      isOpen: true,
      title: `Archive ${termUnits}`,
      message:
        skippedCount > 0
          ? `Archive ${archiveCount} eligible ${termUnit.toLowerCase()}(s). ${skippedCount} selected ${termUnit.toLowerCase()}(s) will be skipped because they are already archived or still occupied.`
          : `Are you sure you want to archive ${archiveCount} selected ${termUnit.toLowerCase()}(s)? You can restore them later.`,
      confirmText: "Archive",
      isDangerous: false,
      onConfirm: async () => {
        setConfirmDialog((prev) => ({ ...prev, isOpen: false }));
        setSelectedUnits([]);
        setSelectAll(false);
        const archiveResults = await Promise.allSettled(
          selectedArchivableUnits.map((unit) =>
            dispatch(updateUnit({ id: unit.id, unitData: { status: "archived", isVacant: true, vacantSince: new Date() } })).unwrap()
          )
        );
        const archiveOk = archiveResults.filter((r) => r.status === "fulfilled").length;
        const archiveFail = archiveResults.filter((r) => r.status === "rejected").length;
        if (archiveOk > 0) toast.success(`${archiveOk} ${termUnit.toLowerCase()}(s) archived successfully.`);
        if (archiveFail > 0) toast.error(`${archiveFail} ${termUnit.toLowerCase()}(s) could not be archived.`);
        if (skippedCount > 0) toast.info(`${skippedCount} ${termUnit.toLowerCase()}(s) were skipped (occupied or already archived).`);
        reloadUnits();
      },
    });
  };

  const restoreSelected = async () => {
    setActionMenuOpen(false);
    if (selectedCount === 0) return;

    if (selectedRestorableUnits.length === 0) {
      toast.warning(`Select archived ${termUnits.toLowerCase()} to restore them back to vacant status.`);
      return;
    }

    const restoreCount = selectedRestorableUnits.length;
    const skippedCount = selectedUnitRows.length - restoreCount;

    setConfirmDialog({
      isOpen: true,
      title: `Restore ${termUnits}`,
      message:
        skippedCount > 0
          ? `Restore ${restoreCount} archived ${termUnit.toLowerCase()}(s). ${skippedCount} selected ${termUnit.toLowerCase()}(s) will be skipped because they are not archived.`
          : `Are you sure you want to restore ${restoreCount} selected ${termUnit.toLowerCase()}(s)?`,
      confirmText: "Restore",
      isDangerous: false,
      onConfirm: async () => {
        setConfirmDialog((prev) => ({ ...prev, isOpen: false }));
        setSelectedUnits([]);
        setSelectAll(false);
        const restoreResults = await Promise.allSettled(
          selectedRestorableUnits.map((unit) =>
            dispatch(updateUnit({ id: unit.id, unitData: { status: "vacant", isVacant: true, vacantSince: new Date() } })).unwrap()
          )
        );
        const restoreOk = restoreResults.filter((r) => r.status === "fulfilled").length;
        const restoreFail = restoreResults.filter((r) => r.status === "rejected").length;
        if (restoreOk > 0) toast.success(`${restoreOk} ${termUnit.toLowerCase()}(s) restored successfully.`);
        if (restoreFail > 0) toast.error(`${restoreFail} ${termUnit.toLowerCase()}(s) could not be restored.`);
        if (skippedCount > 0) toast.info(`${skippedCount} ${termUnit.toLowerCase()}(s) were skipped (not archived).`);
        reloadUnits();
      },
    });
  };

  const deleteSelected = async () => {
    if (selectedCount === 0) return;

    if (selectedDeletableUnits.length === 0) {
      toast.warning(`Selected ${termUnits.toLowerCase()} are protected because they are occupied or already carry tenant history.`);
      return;
    }

    const deleteCount = selectedDeletableUnits.length;
    const skippedCount = selectedUnitRows.length - deleteCount;

    setConfirmDialog({
      isOpen: true,
      title: `Delete ${termUnits}`,
      message:
        skippedCount > 0
          ? `Delete ${deleteCount} eligible ${termUnit.toLowerCase()}(s). ${skippedCount} selected ${termUnit.toLowerCase()}(s) will be skipped because they are occupied or already have tenant history.`
          : `Are you sure you want to delete ${deleteCount} selected ${termUnit.toLowerCase()}(s)? This action cannot be undone.`,
      confirmText: "Delete",
      isDangerous: true,
      onConfirm: async () => {
        setConfirmDialog((prev) => ({ ...prev, isOpen: false }));
        setSelectedUnits([]);
        setSelectAll(false);
        const deleteResults = await Promise.allSettled(
          selectedDeletableUnits.map((unit) => dispatch(deleteUnit(unit.id)).unwrap())
        );
        const deleteOk = deleteResults.filter((r) => r.status === "fulfilled").length;
        const deleteFail = deleteResults.filter((r) => r.status === "rejected").length;
        if (deleteOk > 0) toast.success(`${deleteOk} ${termUnit.toLowerCase()}(s) deleted successfully.`);
        if (deleteFail > 0) toast.error(`${deleteFail} ${termUnit.toLowerCase()}(s) could not be deleted.`);
        if (skippedCount > 0) toast.info(`${skippedCount} ${termUnit.toLowerCase()}(s) were skipped (occupied or have tenant history).`);
        reloadUnits();
      },
    });
  };

  // ---------------------------
  // EXCEL IMPORT/EXPORT HANDLERS
  // ---------------------------
  const handleDownloadTemplate = () => {
    downloadUnitsTemplate(properties || [], { unitTypes: configuredUnitTypes, billingPeriods: configuredBillingPeriods });
    toast.info(`${termUnits} import template downloaded!`);
  };

  const handleBulkImport = async (validRecords) => {
    try {
      const response = await adminRequests.post('/units/bulk-import', {
        units: validRecords,
        business: currentCompany._id
      }, { timeout: 0 });

      // Refresh units list
      await reloadUnits();

      return response.data?.data || { successful: [], failed: [] };
    } catch (error) {
      console.error('Bulk import error:', error);
      throw new Error(error.response?.data?.message || 'Failed to import units');
    }
  };

  // Prints EVERY unit matching the current filters (all pages), grouped by property like the list on screen.
  const handlePrintList = async () => {
    let raw;
    try {
      const bodies = await fetchAllPages((page, limit) => fetchUnitPage({ ...buildUnitParams(page), limit }), 500);
      raw = bodies.flatMap((body) => (Array.isArray(body) ? body : Array.isArray(body?.data) ? body.data : []));
    } catch {
      toast.error(`Could not load the ${termUnits.toLowerCase()} to print`);
      return;
    }
    if (!raw.length) {
      toast.warning(`No ${termUnits.toLowerCase()} to print`);
      return;
    }

    const rows = raw.map((unit) => {
      const prop = typeof unit.property === "string" ? propertyById.get(unit.property) : unit.property;
      const rawStatus = String(unit.status || "vacant").toLowerCase();
      const tenantName = unit.currentTenant?.name || "";
      const status = tenantName && rawStatus !== "archived" ? "occupied" : rawStatus;
      return {
        property: prop?.propertyName || "Not assigned",
        unitNo: unit.unitNumber || "-",
        type: formatUnitTypeLabel(unit.unitType) || "-",
        rent: Number(unit.rent) || 0,
        status,
        tenant: status === "occupied" ? tenantName || "-" : "-",
        vacantSince: status === "vacant" && unit.vacantSince ? fmtDate(unit.vacantSince) : "-",
      };
    }).sort((x, y) => x.property.localeCompare(y.property) || String(x.unitNo).localeCompare(String(y.unitNo), undefined, { numeric: true }));

    const money = (n) => Number(n || 0).toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const occupied = rows.filter((r) => r.status === "occupied").length;
    const vacant = rows.filter((r) => r.status === "vacant").length;
    const propertyFilter = appliedFilters.property && appliedFilters.property !== "any" ? propertyById.get(appliedFilters.property)?.propertyName || "" : "";
    const printedBy = [currentUser?.otherNames, currentUser?.surname].filter(Boolean).join(" ") || currentUser?.email || "";

    printTabularList({
      title: `${termUnits} List`,
      subtitle: `Grouped by ${termProperty.toLowerCase()}`,
      company: currentCompany || {},
      filters: [
        [termProperty, propertyFilter || "All"],
        ["Status", appliedFilters.status && appliedFilters.status !== "any" ? appliedFilters.status.charAt(0).toUpperCase() + appliedFilters.status.slice(1) : "All"],
        ["Type", appliedFilters.unitType && appliedFilters.unitType !== "any" ? formatUnitTypeLabel(appliedFilters.unitType) : ""],
        ["Search", appliedFilters.unitNo || appliedFilters.tenant || ""],
      ],
      printedBy,
      summaryItems: [
        [termUnits, rows.length.toLocaleString()],
        ["Occupied", occupied.toLocaleString()],
        ["Vacant", vacant.toLocaleString(), vacant ? "neg" : ""],
        ["Occupancy", rows.length ? `${Math.round((occupied / rows.length) * 100)}%` : "-"],
        [`${termRent} roll`, money(rows.reduce((sum, r) => sum + r.rent, 0))],
      ],
      noun: [termUnit.toLowerCase(), termUnits.toLowerCase()],
      groupNoun: [termProperty.toLowerCase(), termProperties.toLowerCase()],
      groupBy: (r) => r.property,
      columns: [
        { label: "#", value: (r, i) => i + 1 },
        { label: `${termUnit} no.`, value: (r) => r.unitNo, narrow: true },
        { label: "Type", value: (r) => r.type, narrow: true },
        { label: termTenant, value: (r) => r.tenant },
        { label: "Status", value: (r) => r.status.charAt(0).toUpperCase() + r.status.slice(1), narrow: true, tone: (r) => (r.status === "vacant" ? "neg" : "") },
        { label: "Vacant since", value: (r) => r.vacantSince, narrow: true },
        { label: termRent, value: (r) => money(r.rent), sum: (r) => r.rent, align: "right" },
      ],
      rows,
    });
  };

  // exports every unit that matches the filters (same as Print), not just the page on screen
  const handleExportToExcel = async () => {
    let raw;
    try {
      const bodies = await fetchAllPages((page, limit) => fetchUnitPage({ ...buildUnitParams(page), limit }), 500);
      raw = bodies.flatMap((body) => (Array.isArray(body) ? body : Array.isArray(body?.data) ? body.data : []));
    } catch {
      toast.error(`Could not load the ${termUnits.toLowerCase()} to export`);
      return;
    }
    if (!raw.length) {
      toast.warning(`No ${termUnits.toLowerCase()} to export`);
      return;
    }
    exportUnitsToExcel(raw);
    toast.success(`${termUnits} exported successfully!`);
  };

  // ---------------------------
  // COLUMN RESIZING (Unit table columns only)
  // ---------------------------
  const [unitColumnWidths, setUnitColumnWidths] = useState({
    id: 120,
    unitNo: 140,
    tenant: 170,
    area: 140,
    rentUnit: 160,
    marketRent: 150,
    currentRent: 150,
    unitType: 140,
    status: 120,
    vacantFrom: 140,
    detailed: 110,
  });

  const startResizing = (columnKey, e) => {
    e.preventDefault();
    setIsResizing(true);

    const startWidth = unitColumnWidths[columnKey] ?? 140;

    resizingRef.current = {
      columnKey,
      startX: e.clientX,
      startWidth,
    };

    const handleMouseMove = (evt) => {
      if (!resizingRef.current) return;
      const { columnKey: ck, startX, startWidth: sw } = resizingRef.current;
      const diff = evt.clientX - startX;
      const newWidth = Math.max(80, sw + diff);

      setUnitColumnWidths((prev) => ({
        ...prev,
        [ck]: newWidth,
      }));
    };

    const handleMouseUp = () => {
      setIsResizing(false);
      resizingRef.current = null;
      document.removeEventListener("mousemove", handleMouseMove);
      document.removeEventListener("mouseup", handleMouseUp);
    };

    document.addEventListener("mousemove", handleMouseMove);
    document.addEventListener("mouseup", handleMouseUp);
  };

  // ---------------------------
  // MODAL HANDLERS (kept)
  // ---------------------------
  const handleInputChange = (e) => {
    const { name, value } = e.target;
    setFormData((p) => ({ ...p, [name]: value }));
  };

  const handleServiceChange = (index, field, value) => {
    const updated = [...services];
    updated[index][field] = value;

    if (field === "checked") updated[index].checked = value;

    if (field === "costPerArea" && formData.areaSqFt) {
      const cost = parseFloat(value) || 0;
      const area = parseFloat(formData.areaSqFt) || 0;
      updated[index].totalCost = (cost * area).toFixed(2);
    }
    setServices(updated);
  };

  const addServiceRow = () => setServices((p) => [...p, { service: "", costPerArea: "", totalCost: "", checked: false }]);
  const removeServiceRow = (index) => {
    if (services.length <= 1) return;
    setServices((p) => p.filter((_, i) => i !== index));
  };

  const handleMeterChange = (index, field, value) => {
    const updated = [...extraMeters];
    updated[index][field] = value;
    setExtraMeters(updated);
  };
  const addMeterRow = () => setExtraMeters((p) => [...p, { meterNo: "", readingSetup: false }]);
  const removeMeterRow = (index) => {
    if (extraMeters.length <= 1) return;
    setExtraMeters((p) => p.filter((_, i) => i !== index));
  };

  const closeAddUnitModal = () => {
    if (_uDraftKey) { try { window.sessionStorage.removeItem(_uDraftKey); } catch {} }
    setShowAddUnitModal(false);
  };

  const handleAddUnitSubmit = (e) => {
    e.preventDefault();
    if (!formData.property || !formData.unitSpaceNo) return;

    // wire later — payload when wired: ownerOccupied: formData.ownerOccupied === "Yes"
    if (_uDraftKey) { try { window.sessionStorage.removeItem(_uDraftKey); } catch {} }
    setShowAddUnitModal(false);

    setFormData({
      property: "",
      specifiedFloor: "",
      generalFloorNo: "",
      unitSpaceNo: "",
      ownerOccupied: "No",
      rentPerUnitArea: "",
      marketRent: "",
      areaSqFt: "",
      chargeFreq: "",
      electricityAccountNo: "",
      waterAccountNo: "",
      electricityMeterNo: "",
      waterMeterNo: "",
    });
    setServices([{ service: "", costPerArea: "", totalCost: "", checked: false }]);
    setExtraMeters([{ meterNo: "", readingSetup: false }]);
  };

  // propertiesForDropdown and chargeFrequencies are now module-scope constants (PROPERTIES_FOR_DROPDOWN, CHARGE_FREQUENCIES)
  // Produce { value, label } directly so the JSX prop needs no extra .map()
  const unitTypeOptions = useMemo(() => {
    const apiTypes = configuredUnitTypes.length
      ? configuredUnitTypes.map((t) => t.name.toLowerCase().replace(/\s+/g, ""))
      : sanitizeCompanyUnitTypes(currentCompany?.unitTypes);
    const existingTypes = Array.from(new Set((unitsData || []).map((item) => String(item?.unitType || "").trim()).filter(Boolean)));
    return Array.from(new Set([...apiTypes, ...existingTypes])).map((type) => ({ value: type, label: formatUnitTypeLabel(type) }));
  }, [configuredUnitTypes, currentCompany?.unitTypes, unitsData]);

  const renderUnitRow = useCallback((u) => (
    <>
      <td className="px-3 py-1 border-r border-gray-100 overflow-hidden">
        <span className="font-semibold text-slate-900 truncate block">{toListingCaps(u.unitNo)}</span>
      </td>
      <td className="px-3 py-1 border-r border-gray-100 overflow-hidden">
        <span className="text-slate-700 truncate block">{toListingCaps(u.unitCode)}</span>
      </td>
      <td className="px-3 py-1 border-r border-gray-100 overflow-hidden">
        <span className="text-slate-700 truncate block">{formatUnitTypeLabel(u.unitType) || '—'}</span>
      </td>
      <td className="px-3 py-1 border-r border-gray-100 text-right whitespace-nowrap">
        <span className="font-semibold text-slate-900 tabular-nums">{u.currentRent}</span>
      </td>
      <td className="px-3 py-1 border-r border-gray-100 text-center">
        <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border ${
          u.status === 'occupied' ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
          : u.status === 'owner_occupied' ? 'bg-slate-100 text-slate-700 border-slate-300'
          : u.status === 'maintenance' ? 'bg-amber-50 text-amber-700 border-amber-200'
          : 'bg-slate-100 text-slate-600 border-slate-300'
        }`}>
          {u.status === 'owner_occupied' ? 'Owner occupied' : u.status.charAt(0).toUpperCase() + u.status.slice(1)}
        </span>
      </td>
      <td className="px-3 py-1 border-r border-gray-100 overflow-hidden">
        {u.status === 'owner_occupied' ? (
          <span className="text-slate-600 text-[11px]">Owner occupied</span>
        ) : u.status === 'occupied' && u.tenant !== '-' ? (
          <span className="font-semibold text-slate-900 truncate block">{toListingCaps(u.tenant)}</span>
        ) : u.status === 'vacant' ? (
          <span className="text-slate-600 text-[11px] truncate block">Vacant since {u.vacantFrom}</span>
        ) : u.status === 'maintenance' ? (
          <span className="text-slate-600 text-[11px]">In maintenance</span>
        ) : u.status === 'archived' ? (
          <span className="text-slate-500 text-[11px]">Archived</span>
        ) : (
          <span className="text-slate-400">—</span>
        )}
      </td>
    </>
  ), []);

  const renderUnitActions = useCallback((u) => (
    <button
      className="px-2 py-0.5 text-[10px] text-white rounded font-semibold bg-[#0B3B2E] hover:bg-[#0A3127] transition-colors"
      onClick={() => navigate(`/units/${u.id}`)}
    >
      View
    </button>
  ), [navigate]);

  const renderUnitExpanded = useCallback((u) => (
    <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-4">
      <div className="space-y-3 border border-slate-200 bg-white p-3">
        <h4 className="border-b border-slate-300 pb-2 text-sm font-bold text-gray-900">{termUnit} details</h4>
        <div><span className="text-xs font-semibold text-gray-700">{termUnit} number</span><p className="mt-1 text-sm font-bold text-gray-900">{u.unitNo || 'N/A'}</p></div>
        <div><span className="text-xs font-semibold text-gray-700">{termUnit} code</span><p className="mt-1 text-sm font-bold text-gray-900">{u.unitCode || 'N/A'}</p></div>
        <div><span className="text-xs font-semibold text-gray-700">{termUnit} type</span><p className="mt-1 text-sm font-bold text-gray-900">{formatUnitTypeLabel(u.unitType) || 'N/A'}</p></div>
        <div><span className="text-xs font-semibold text-gray-700">Status</span><p className="mt-1 text-sm font-bold text-gray-900">{u.status.charAt(0).toUpperCase() + u.status.slice(1)}</p></div>
      </div>
      <div className="space-y-3 border border-slate-200 bg-white p-3">
        <h4 className="border-b border-slate-300 pb-2 text-sm font-bold text-gray-900">Financial details</h4>
        <div><span className="text-xs font-semibold text-gray-700">Monthly {termRent}</span><p className="mt-1 text-sm font-bold text-gray-900">{u.currentRent || 'Ksh 0'}</p></div>
        <div><span className="text-xs font-semibold text-gray-700">Market {termRent}</span><p className="mt-1 text-sm font-bold text-gray-900">{u.marketRent || 'N/A'}</p></div>
        <div><span className="text-xs font-semibold text-gray-700">Billing frequency</span><p className="mt-1 text-sm font-bold text-gray-900">Monthly</p></div>
      </div>
      <div className="space-y-3 border border-slate-200 bg-white p-3">
        <h4 className="border-b border-slate-300 pb-2 text-sm font-bold text-gray-900">Occupancy</h4>
        <div><span className="text-xs font-semibold text-gray-700">Current {termTenant}</span><p className="mt-1 text-sm font-bold text-gray-900">{u.tenant || '-'}</p></div>
        <div><span className="text-xs font-semibold text-gray-700">Vacant since</span><p className="mt-1 text-sm font-bold text-gray-900">{u.status === 'vacant' ? u.vacantFrom : '-'}</p></div>
        <div><span className="text-xs font-semibold text-gray-700">{termProperty}</span><p className="mt-1 text-sm font-bold text-gray-900">{u.propertyName || 'Unknown'}</p></div>
      </div>
      <div className="space-y-3 border border-slate-200 bg-white p-3">
        <h4 className="border-b border-slate-300 pb-2 text-sm font-bold text-gray-900">Actions</h4>
        <button onClick={() => navigate(`/units/${u.id}`)} className={`w-full px-3 py-2 text-xs text-white flex items-center justify-center gap-2 transition-colors font-bold ${MILIK_GREEN} ${MILIK_GREEN_HOVER}`}>
          <FaEdit /> View full details
        </button>
      </div>
    </div>
  ), [termUnit, termRent, termTenant, termProperty, navigate]);

  // ---------------------------
  // RENDER
  // ---------------------------
  return (
    <DashboardLayout lockContentScroll>
      <div className="flex flex-col h-full min-h-0 p-0 bg-gray-50 overflow-hidden">
        {/* Toolbar — single scrollable row */}
        <ListToolbar>
          <AppSelect
            value={draftFilters.property === "any" ? "" : draftFilters.property}
            onChange={(v) => setDraftFilters((p) => ({ ...p, property: v ?? "any" }))}
            options={uniqueProperties.filter((p) => p.value !== "any")}
            placeholder={termProperty}
            searchable
            clearable
            compact
          />

          <AppSelect
            value={draftFilters.status}
            onChange={(v) => setDraftFilters((p) => ({ ...p, status: v ?? "active" }))}
            options={[
              { value: "active", label: "Active" },
              { value: "any", label: "All Statuses" },
              { value: "occupied", label: "Occupied" },
              { value: "owner_occupied", label: "Owner occupied" },
              { value: "vacant", label: "Vacant" },
              { value: "maintenance", label: "Maintenance" },
              { value: "archived", label: "Archived" },
            ]}
            placeholder="All Statuses"
            clearable
            compact
          />

          <AppSelect
            value={draftFilters.unitType === "any" ? "" : draftFilters.unitType}
            onChange={(v) => setDraftFilters((p) => ({ ...p, unitType: v ?? "any" }))}
            options={unitTypeOptions}
            placeholder={`${termUnit} Type`}
            searchable
            clearable
            compact
          />

          <ListToolbar.Divider />

          <ListToolbar.Input value={draftFilters.unitNo} onChange={(e) => setDraftFilters((p) => ({ ...p, unitNo: normalizeUppercaseInput(e.target.value) }))}
            onKeyDown={onFilterEnter} placeholder={`${termUnit} No.`} />
          <ListToolbar.Input value={draftFilters.tenant} onChange={(e) => setDraftFilters((p) => ({ ...p, tenant: normalizeUppercaseInput(e.target.value) }))}
            onKeyDown={onFilterEnter} placeholder={termTenant} />

          <ListToolbar.Divider />

          <ListToolbar.Button icon={FaSearch} variant="accent" onClick={applySearch}>Search</ListToolbar.Button>
          <ListToolbar.Button icon={FaRedoAlt} onClick={resetFilters}>Reset</ListToolbar.Button>
          <ListToolbar.Button
            icon={allUnitsExpanded ? FaCompressAlt : FaExpandAlt}
            variant={allUnitsExpanded ? "toggle" : "primary"}
            disabled={currentUnits.length === 0}
            onClick={allUnitsExpanded ? collapseAllUnits : expandAllUnits}
          >
            {allUnitsExpanded ? "Collapse" : "Expand"}
          </ListToolbar.Button>
          {canUpdateUnit && (
            <ListToolbar.Button icon={FaEdit} disabled={!canEdit} onClick={() => { const id = selectedUnits[0]; if (id) navigate(`/units/${id}`); }}>
              Edit
            </ListToolbar.Button>
          )}

          {(canUpdateUnit || canDeleteUnit) && (
            <div className="shrink-0">
              <ListToolbar.Button
                icon={FaChevronDown}
                ref={actionMenuBtnRef}
                disabled={selectedCount === 0}
                onClick={() => setActionMenuOpen((v) => !v)}
              >
                Actions{selectedCount > 0 ? ` (${selectedCount})` : ""}
              </ListToolbar.Button>
              <ListToolbar.Menu open={actionMenuOpen && selectedCount > 0} onClose={() => setActionMenuOpen(false)} anchorRef={actionMenuBtnRef}>
                {canUpdateUnit && <ListToolbar.MenuItem icon={FaArchive} disabled={selectedArchivableUnits.length === 0} onClick={archiveSelected}>Archive</ListToolbar.MenuItem>}
                {canUpdateUnit && <ListToolbar.MenuItem icon={FaUndo} disabled={selectedRestorableUnits.length === 0} onClick={restoreSelected}>Restore</ListToolbar.MenuItem>}
                {canDeleteUnit && <ListToolbar.MenuItem icon={FaTrash} disabled={selectedDeletableUnits.length === 0} onClick={deleteSelected}>Delete</ListToolbar.MenuItem>}
              </ListToolbar.Menu>
            </div>
          )}

          {canCreateUnit && (
            <ListToolbar.Button icon={FaPlus} onClick={() => navigate("/units/new")}>Add</ListToolbar.Button>
          )}
          <ListToolbar.Button icon={FaFileExport} variant="outlineOk" onClick={() => setShowImportModal(true)}>Import</ListToolbar.Button>
          <ListToolbar.Button icon={FaPrint} variant="dark" onClick={handlePrintList}>Print</ListToolbar.Button>
          <ListToolbar.Button icon={FaFileExport} variant="outline" onClick={handleExportToExcel}>Export</ListToolbar.Button>
        </ListToolbar>

        {/* PROPERTIES TABLE (Units appear below property) */}
        <div className="flex-1 min-h-0 px-2 pb-2 overflow-hidden">
          <div className="bg-white border border-gray-200 rounded-lg shadow-sm h-full flex flex-col">
            <MilikTable
              tableFixed
              actionsWidth="72px"
              columns={[
                { label: `${termUnit} No`, width: '9%' },
                { label: 'Code', width: '10%' },
                { label: `${termUnit} Type`, width: '13%' },
                { label: termRent, align: 'right', width: '12%' },
                { label: 'Status', align: 'center', width: '12%' },
                { label: termTenant, width: '44%' },
              ]}
              rows={currentUnits}
              rowKey="id"
              loading={unitsBlank}
              empty={appliedFilters.property !== 'any' || appliedFilters.status !== 'any' ? `No ${termUnits.toLowerCase()} match the current filters.` : `No ${termUnits.toLowerCase()} found. Create a ${termUnit.toLowerCase()} or import existing ${termUnits.toLowerCase()}.`}
              groupBy={(u) => u.propertyName}
              checkboxes
              allChecked={selectAll && visibleUnitIds.length > 0}
              someChecked={selectedUnits.length > 0 && !selectAll}
              onCheckAll={handleSelectAll}
              isChecked={(u) => selectedUnitsSet.has(u.id)}
              onCheckRow={(u) => handleSelectUnit(u.id)}
              onRowClick={(u) => handleSelectUnit(u.id)}
              isSelected={(u) => selectedUnitsSet.has(u.id)}
              expandedKeys={expandedUnits}
              onExpandedKeysChange={setExpandedUnits}
              renderRow={renderUnitRow}
              renderActions={renderUnitActions}
              renderExpanded={renderUnitExpanded}
            />

            <PaginationBar
              onPrefetch={prefetchPage}
              page={safeCurrentPage}
              pages={totalPages}
              total={unitPagination.total}
              pageSize={pageSize}
              onPageChange={handlePageChange}
              onPageSizeChange={(n) => {
                setPageSize(n);
                setCurrentPage(1);
                setSelectAll(false);
                setSelectedUnits([]);
              }}
              loading={isFetching}
              label={termUnits.toLowerCase()}
            />
          </div>
        </div>

        {/* Resizing overlay */}
        {isResizing && <div className="fixed inset-0 z-50 cursor-col-resize" style={{ cursor: "col-resize" }} />}

        {/* Add Unit Modal (kept; styling aligned a bit) */}
        {showAddUnitModal && (
          <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-950/45 px-4 py-6 backdrop-blur-[2px] sm:items-center">
            <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden border border-slate-200 bg-white shadow-2xl">
              <div className="flex flex-shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-[#0B3B2E] px-4 py-3 text-white">
                <h2 className="flex items-center gap-2 text-sm font-black uppercase tracking-wide">Add New {termUnit}/Space</h2>
                <button
                  onClick={closeAddUnitModal}
                  className="text-white/70 transition-colors hover:text-white"
                >
                  <FaTimes />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto bg-white px-5 py-4">
                <form onSubmit={handleAddUnitSubmit} id="unitForm">
                  <div className="mb-6">
                    <h3 className="mb-3 border-b border-slate-100 pb-1 text-[10px] font-black uppercase tracking-wide text-slate-500">General Information</h3>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <label className="mb-1.5 block text-[10px] font-black uppercase tracking-wide text-slate-500">{termProperty} <span className="text-red-500">*</span></label>
                        <AppSelect
                          value={formData.property}
                          onChange={(v) => setFormData((p) => ({ ...p, property: v ?? "" }))}
                          options={PROPERTIES_FOR_DROPDOWN_OPTIONS}
                          placeholder={`Select ${termProperty}`}
                          searchable
                          clearable
                          size="md"
                        />
                      </div>

                      <div>
                        <label className="mb-1.5 block text-[10px] font-black uppercase tracking-wide text-slate-500">Specified Floor</label>
                        <input
                          type="text"
                          name="specifiedFloor"
                          value={formData.specifiedFloor}
                          onChange={handleInputChange}
                          className="w-full border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20"
                          placeholder="e.g., Ground Floor"
                        />
                      </div>

                      <div>
                        <label className="mb-1.5 block text-[10px] font-black uppercase tracking-wide text-slate-500">General Floor No.</label>
                        <input
                          type="number"
                          name="generalFloorNo"
                          value={formData.generalFloorNo}
                          onChange={handleInputChange}
                          className="w-full border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20"
                          placeholder="e.g., 1, 2, 3..."
                        />
                      </div>

                      <div>
                        <label className="mb-1.5 block text-[10px] font-black uppercase tracking-wide text-slate-500">{termUnit}/Space No. <span className="text-red-500">*</span></label>
                        <input
                          type="text"
                          name="unitSpaceNo"
                          value={formData.unitSpaceNo}
                          onChange={handleInputChange}
                          className="w-full border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20"
                          placeholder="e.g., A101, 201, etc."
                          required
                        />
                      </div>

                      <div className="md:col-span-2">
                        <label className="mb-1.5 block text-[10px] font-black uppercase tracking-wide text-slate-500">Owner Occupied?</label>
                        <div className="flex gap-4">
                          <label className="flex items-center gap-2">
                            <input
                              type="radio"
                              name="ownerOccupied"
                              value="Yes"
                              checked={formData.ownerOccupied === "Yes"}
                              onChange={handleInputChange}
                              className="text-emerald-600 focus:ring-[#0B3B2E]/20"
                            />
                            <span className="text-sm">Yes</span>
                          </label>
                          <label className="flex items-center gap-2">
                            <input
                              type="radio"
                              name="ownerOccupied"
                              value="No"
                              checked={formData.ownerOccupied === "No"}
                              onChange={handleInputChange}
                              className="text-emerald-600 focus:ring-[#0B3B2E]/20"
                            />
                            <span className="text-sm">No</span>
                          </label>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* AREA/SPACE MANAGEMENT & COSTING */}
                  <div className="mb-6 border-t pt-4">
                    <h3 className="mb-3 border-b border-slate-100 pb-1 text-[10px] font-black uppercase tracking-wide text-slate-500">Area/Space Management &amp; Costing</h3>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <label className="mb-1.5 block text-[10px] font-black uppercase tracking-wide text-slate-500">{termRent} Per {termUnit} Area (Ksh)</label>
                        <input
                          type="number"
                          name="rentPerUnitArea"
                          value={formData.rentPerUnitArea}
                          onChange={handleInputChange}
                          className="w-full border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20"
                          placeholder="0.00"
                          step="0.01"
                        />
                      </div>

                      <div>
                        <label className="mb-1.5 block text-[10px] font-black uppercase tracking-wide text-slate-500">Market {termRent} (Ksh)</label>
                        <input
                          type="number"
                          name="marketRent"
                          value={formData.marketRent}
                          onChange={handleInputChange}
                          className="w-full border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20"
                          placeholder="0.00"
                          step="0.01"
                        />
                      </div>

                      <div>
                        <label className="mb-1.5 block text-[10px] font-black uppercase tracking-wide text-slate-500">Area (Sq Ft)</label>
                        <input
                          type="number"
                          name="areaSqFt"
                          value={formData.areaSqFt}
                          onChange={handleInputChange}
                          className="w-full border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20"
                          placeholder="0.00"
                          step="0.01"
                        />
                      </div>

                      <div>
                        <label className="mb-1.5 block text-[10px] font-black uppercase tracking-wide text-slate-500">Charge Freq.</label>
                        <AppSelect
                          value={formData.chargeFreq}
                          onChange={(v) => setFormData((p) => ({ ...p, chargeFreq: v ?? "" }))}
                          options={CHARGE_FREQUENCIES_OPTIONS}
                          placeholder="Select Frequency"
                          clearable
                          size="md"
                        />
                      </div>
                    </div>

                    {/* Services */}
                    <div className="mt-4">
                      <div className="flex justify-between items-center mb-2">
                        <h4 className="text-[10px] font-black uppercase tracking-wide text-slate-500">Service Charge/Utility/Amenity</h4>
                        <button
                          type="button"
                          onClick={addServiceRow}
                          className={`px-3 py-1 text-xs text-white transition-colors ${MILIK_GREEN} ${MILIK_GREEN_HOVER}`}
                        >
                          Add Service
                        </button>
                      </div>

                      <div className="overflow-x-auto border border-gray-200">
                        <table className="min-w-full text-[11px] border-collapse">
                          <thead>
                            <tr className="bg-[#0B3B2E] text-white">
                              <th className="px-3 py-1 font-bold border-r border-white/10 w-8"></th>
                              <th className="px-3 py-1 text-left font-bold border-r border-white/10">Service</th>
                              <th className="px-3 py-1 text-left font-bold border-r border-white/10">Cost Per Area</th>
                              <th className="px-3 py-1 text-left font-bold border-r border-white/10">Total Cost</th>
                              <th className="px-3 py-1 text-left font-bold w-16">Actions</th>
                            </tr>
                          </thead>
                          <tbody>
                            {services.map((s, i) => (
                              <tr key={i} className={`border-b border-gray-100 ${i % 2 === 0 ? "bg-white" : "bg-slate-50/60"}`}>
                                <td className="px-3 py-2 border-b">
                                  <input
                                    type="checkbox"
                                    checked={s.checked}
                                    onChange={(e) => handleServiceChange(i, "checked", e.target.checked)}
                                    className="border-gray-300 text-emerald-600 focus:ring-[#0B3B2E]/20"
                                  />
                                </td>
                                <td className="px-3 py-2 border-b">
                                  <input
                                    type="text"
                                    value={s.service}
                                    onChange={(e) => handleServiceChange(i, "service", e.target.value)}
                                    className="w-full px-2 py-1 border border-gray-300 focus:outline-none focus:ring-1 focus:ring-[#0B3B2E]"
                                    placeholder="e.g., Water"
                                  />
                                </td>
                                <td className="px-3 py-2 border-b">
                                  <input
                                    type="number"
                                    value={s.costPerArea}
                                    onChange={(e) => handleServiceChange(i, "costPerArea", e.target.value)}
                                    className="w-full px-2 py-1 border border-gray-300 focus:outline-none focus:ring-1 focus:ring-[#0B3B2E]"
                                    placeholder="0.00"
                                    step="0.01"
                                  />
                                </td>
                                <td className="px-3 py-2 border-b">
                                  <input
                                    type="text"
                                    value={s.totalCost}
                                    readOnly
                                    className="w-full px-2 py-1 border border-gray-300 bg-gray-50"
                                  />
                                </td>
                                <td className="px-3 py-2 border-b">
                                  {services.length > 1 && (
                                    <button
                                      type="button"
                                      onClick={() => removeServiceRow(i)}
                                      className="px-2 py-1 text-xs bg-red-100 text-red-700 hover:bg-red-200 transition-colors"
                                    >
                                      Remove
                                    </button>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>

                  {/* Utility meters */}
                  <div className="mb-6 border-t pt-4">
                    <h3 className="mb-3 border-b border-slate-100 pb-1 text-[10px] font-black uppercase tracking-wide text-slate-500">Utility Account &amp; Meter No.</h3>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <label className="mb-1.5 block text-[10px] font-black uppercase tracking-wide text-slate-500">Electricity Ac/No.</label>
                        <input
                          type="text"
                          name="electricityAccountNo"
                          value={formData.electricityAccountNo}
                          onChange={handleInputChange}
                          className="w-full border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20"
                        />
                      </div>

                      <div>
                        <label className="mb-1.5 block text-[10px] font-black uppercase tracking-wide text-slate-500">Water Ac/No.</label>
                        <input
                          type="text"
                          name="waterAccountNo"
                          value={formData.waterAccountNo}
                          onChange={handleInputChange}
                          className="w-full border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20"
                        />
                      </div>

                      <div>
                        <label className="mb-1.5 block text-[10px] font-black uppercase tracking-wide text-slate-500">Electricity Meter/No.</label>
                        <input
                          type="text"
                          name="electricityMeterNo"
                          value={formData.electricityMeterNo}
                          onChange={handleInputChange}
                          className="w-full border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20"
                        />
                      </div>

                      <div>
                        <label className="mb-1.5 block text-[10px] font-black uppercase tracking-wide text-slate-500">Water Meter/No.</label>
                        <input
                          type="text"
                          name="waterMeterNo"
                          value={formData.waterMeterNo}
                          onChange={handleInputChange}
                          className="w-full border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20"
                        />
                      </div>
                    </div>

                    <div className="mt-4">
                      <div className="flex justify-between items-center mb-2">
                        <h4 className="text-[10px] font-black uppercase tracking-wide text-slate-500">Extra Meter Numbers</h4>
                        <button
                          type="button"
                          onClick={addMeterRow}
                          className={`px-3 py-1 text-xs text-white transition-colors ${MILIK_GREEN} ${MILIK_GREEN_HOVER}`}
                        >
                          Add Meter
                        </button>
                      </div>

                      <div className="overflow-x-auto border border-gray-200">
                        <table className="min-w-full text-[11px] border-collapse">
                          <thead>
                            <tr className="bg-[#0B3B2E] text-white">
                              <th className="px-3 py-1 font-bold border-r border-white/10 w-8"></th>
                              <th className="px-3 py-1 text-left font-bold border-r border-white/10">Meter No</th>
                              <th className="px-3 py-1 text-left font-bold border-r border-white/10 w-28">Reading Setup</th>
                              <th className="px-3 py-1 text-left font-bold w-16">Actions</th>
                            </tr>
                          </thead>
                          <tbody>
                            {extraMeters.map((m, i) => (
                              <tr key={i} className={`border-b border-gray-100 ${i % 2 === 0 ? "bg-white" : "bg-slate-50/60"}`}>
                                <td className="px-3 py-2 border-b"></td>
                                <td className="px-3 py-2 border-b">
                                  <input
                                    type="text"
                                    value={m.meterNo}
                                    onChange={(e) => handleMeterChange(i, "meterNo", e.target.value)}
                                    className="w-full px-2 py-1 border border-gray-300 focus:outline-none focus:ring-1 focus:ring-[#0B3B2E]"
                                    placeholder="Meter number"
                                  />
                                </td>
                                <td className="px-3 py-2 border-b">
                                  <div className="flex items-center">
                                    <input
                                      type="checkbox"
                                      checked={m.readingSetup}
                                      onChange={(e) => handleMeterChange(i, "readingSetup", e.target.checked)}
                                      className="border-gray-300 text-emerald-600 focus:ring-[#0B3B2E]/20"
                                    />
                                    <span className="ml-2 text-xs">Enabled</span>
                                  </div>
                                </td>
                                <td className="px-3 py-2 border-b">
                                  {extraMeters.length > 1 && (
                                    <button
                                      type="button"
                                      onClick={() => removeMeterRow(i)}
                                      className="px-2 py-1 text-xs bg-red-100 text-red-700 hover:bg-red-200 transition-colors"
                                    >
                                      Remove
                                    </button>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                </form>
              </div>

              <div className="flex flex-shrink-0 items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
                  <button
                    type="button"
                    onClick={closeAddUnitModal}
                    className="border border-slate-300 bg-white px-4 py-2 text-xs font-bold uppercase tracking-wide text-slate-700 transition-colors hover:bg-slate-100"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setFormData({
                        property: "",
                        specifiedFloor: "",
                        generalFloorNo: "",
                        unitSpaceNo: "",
                        ownerOccupied: "No",
                        rentPerUnitArea: "",
                        marketRent: "",
                        areaSqFt: "",
                        chargeFreq: "",
                        electricityAccountNo: "",
                        waterAccountNo: "",
                        electricityMeterNo: "",
                        waterMeterNo: "",
                      });
                      setServices([{ service: "", costPerArea: "", totalCost: "", checked: false }]);
                      setExtraMeters([{ meterNo: "", readingSetup: false }]);
                    }}
                    className="border border-slate-300 bg-white px-4 py-2 text-xs font-bold uppercase tracking-wide text-slate-700 transition-colors hover:bg-slate-100"
                  >
                    Reset
                  </button>
                  <button
                    type="submit"
                    form="unitForm"
                    className="flex items-center gap-2 bg-[#0B3B2E] px-4 py-2 text-xs font-black uppercase tracking-wide text-white transition-colors hover:bg-[#0A3127] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <FaSave /> Save {termUnit}
                  </button>
              </div>
            </div>
          </div>
        )}

        <ImportModal
          isOpen={showImportModal}
          onClose={() => setShowImportModal(false)}
          title={`Import ${termUnits} from Excel`}
          entityName={termUnit.toLowerCase()}
          parseFile={(file) => parseUnitsExcel(file, { unitTypes: configuredUnitTypes, billingPeriods: configuredBillingPeriods })}
          downloadTemplate={handleDownloadTemplate}
          onImport={handleBulkImport}
          maxWidthClass="max-w-4xl"
          getErrorRowLabel={(e) => e.data?.unitNumber}
          getFailureRowLabel={(f) => f.unitNumber}
          previewCols={[
            { header: `${termUnit} Number`, render: (r) => <span className="font-semibold">{r.unitNumber}</span> },
            { header: `${termProperty} Code`, render: (r) => r.propertyCode },
            { header: "Type", render: (r) => r.unitType },
            { header: `${termRent} (KES)`, render: (r) => <span className="tabular-nums">{Number(r.rent || 0).toLocaleString()}</span> },
            { header: "Deposit (KES)", render: (r) => <span className="tabular-nums">{Number(r.deposit || 0).toLocaleString()}</span> },
            { header: "Billing", render: (r) => r.billingFrequency || "monthly" },
            { header: "Status", render: (r) => <span className="capitalize">{r.status}</span> },
          ]}
        />

        <MilikConfirmDialog
          isOpen={confirmDialog.isOpen}
          title={confirmDialog.title}
          message={confirmDialog.message}
          confirmText={confirmDialog.confirmText || "Confirm"}
          cancelText="Cancel"
          isDangerous={confirmDialog.isDangerous}
          onConfirm={() => confirmDialog.onConfirm?.()}
          onCancel={() => setConfirmDialog((prev) => ({ ...prev, isOpen: false }))}
        />
      </div>
    </DashboardLayout>
  );
};

export default Units;
