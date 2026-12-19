import MilikSelect from "../../components/common/MilikSelect";
import React, { useState, useEffect, useRef, useMemo } from "react";
import {
  useEntityCache } from "../../hooks/useEntityCache";
import { useDispatch,
  useSelector } from "react-redux";
import {
  selectCurrentUser,
  selectCurrentCompany,
  selectAllProperties,
  selectAllUnits,
  } from "../../redux/selectors";
import { useLocation,
  useNavigate,
  useParams } from "react-router-dom";
import DashboardLayout from "../../components/Layout/DashboardLayout";
import Spinner from "../../components/common/Spinner";
import {
  FaSave,
  FaTimes,
  FaChevronDown,
  FaCalculator,
  FaPlus,
  FaTrash,
  FaUser,
  FaEnvelope,
  FaPhone,
  FaIdCard,
  FaArrowLeft,
} from "react-icons/fa";
import { toast } from "react-toastify";
import { getProperties } from "../../redux/propertyRedux";
import { getUnits } from "../../redux/unitRedux";
import { createTenant, getTenants, updateTenant } from "../../redux/tenantsRedux";
import { createTenantInvoicesBatch, chargeTenantUtilitiesNow } from "../../redux/apiCalls";
import { adminRequests } from "../../utils/requestMethods";
import { fetchCompanySettings, selectCompanySettings } from "../../redux/companySettingsRedux";
import { isSelfManagingLandlordCompany } from "../../utils/companyModules";
import { resolveDefaultDepositHolder } from "../../utils/depositHolder";
import { hasCompanyPermission } from "../../utils/permissions";
import { normalizeUppercaseInput } from "../../utils/listingPageUtils";
import AppSelect from "../../components/common/AppSelect";
import CurrencyInput from "../../components/common/CurrencyInput";
import { useTerms } from "../../hooks/useTerm";
import {
  buildRecurringInvoiceDescription,
  buildUtilityChargeDescription,
  getDueDateForPeriod,
} from "./invoiceBookingUtils";

// Rental bookings default to the 5th; Add Tenant opening invoices use the same due day.
const DEFAULT_BOOKING_DUE_DAY = 5;

// Milik theme constants
const MILIK_GREEN_BG = "bg-[#0B3B2E]";
const MILIK_GREEN_BG_HOVER = "hover:bg-[#0A3127]";
const MILIK_ORANGE_BG = "bg-[#F85A00]";
const MILIK_ORANGE_BG_HOVER = "hover:bg-[#D94E00]";
const MILIK_ORANGE_RING = "";
const MILIK_ORANGE_BORDER_FOCUS = "";

const slugifyTakeOnValue = (value) =>
  String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "") || "other";


const normalizeId = (value) => {
  if (!value) return "";
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (typeof value === "object") {
    if (value._id) return normalizeId(value._id);
    if (value.id) return normalizeId(value.id);
  }
  return String(value);
};

const parseTakeOnPreselection = (location) => {
  try {
    const params = new URLSearchParams(location?.search || "");
    const state = location?.state || {};
    const propertyId = normalizeId(state.preselectedPropertyId || params.get("propertyId"));
    const unitId = normalizeId(state.preselectedUnitId || params.get("unitId") || params.get("unit"));

    if (!propertyId || !unitId) {
      return null;
    }

    return {
      propertyId,
      unitId,
      source: String(state.preselectionSource || params.get("source") || "availability_status"),
      snapshot: state.preselectedUnitSnapshot && typeof state.preselectedUnitSnapshot === "object"
        ? state.preselectedUnitSnapshot
        : null,
    };
  } catch {
    return null;
  }
};


const sanitizeTenantSaveError = (error, fallback = "Failed to save tenant", terms = {}) => {
  const rawMessage =
    error?.response?.data?.message ||
    error?.response?.data?.error ||
    error?.data?.message ||
    error?.message ||
    error?.error ||
    fallback;

  // Only remap when the error is specifically about the lease agreement number index
  if (/Milik\.leases|agreementNumber/i.test(String(rawMessage || ""))) {
    return `${terms.tenant || "Tenant"} could not be created because the ${(terms.lease || "lease").toLowerCase()} agreement number already exists. Please try again.`;
  }

  return String(rawMessage || fallback);
};

const normalizeDepositHolder = (value = "") => {
  const normalized = String(value || "").trim().toLowerCase();
  if (["landlord", "held_by_landlord"].includes(normalized)) return "landlord";
  if (
    [
      "management company",
      "management_company",
      "propertymanager",
      "property manager",
      "property_manager",
      "manager",
    ].includes(normalized)
  ) {
    return "manager";
  }
  return "";
};

const getUnitPropertyId = (unit = {}) =>
  normalizeId(unit?.property?._id || unit?.property?.id || unit?.property);

const dedupeUnitsById = (items = []) =>
  (Array.isArray(items) ? items : []).filter((item, index, list) => {
    const itemId = normalizeId(item?._id || item?.id || item);
    return itemId && list.findIndex((candidate) => normalizeId(candidate?._id || candidate?.id || candidate) === itemId) === index;
  });

const formatDateInput = (value) => {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toISOString().slice(0, 10);
};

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

  return {
    utility: utilityValue,
    utilityLabel,
    isIncluded: !!util.isIncluded,
    unitCharge: Number(util.unitCharge || 0),
  };
};

const mergeUtilityEntries = (utilities = []) => {
  const merged = new Map();

  (Array.isArray(utilities) ? utilities : []).forEach((entry) => {
    const normalized = normalizeUtilityEntry(entry);
    const utilityValue = String(normalized.utility || normalized.utilityLabel || "").trim();
    const utilityLabel = String(normalized.utilityLabel || utilityValue || "").trim();
    const unitCharge = Number(normalized.unitCharge || 0);
    const isIncluded = !!normalized.isIncluded;

    if (!utilityValue && !utilityLabel) {
      return;
    }

    const signature = [utilityValue.toLowerCase(), utilityLabel.toLowerCase(), isIncluded ? "1" : "0"].join("|");
    const current = merged.get(signature) || {
      utility: utilityValue || utilityLabel,
      utilityLabel: utilityLabel || utilityValue,
      unitCharge: 0,
      isIncluded,
    };

    current.unitCharge = Number(current.unitCharge || 0) + unitCharge;
    if (!current.utility && utilityValue) current.utility = utilityValue;
    if (!current.utilityLabel && utilityLabel) current.utilityLabel = utilityLabel;

    merged.set(signature, current);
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


// ─── House form standard (see reference_milik_ui_standard.md) — local copy, same as AddLandlord.jsx / AddUsers.jsx ───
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
const DUPLICATE_CHECK_FIELDS = new Set(["tenantCode", "name", "idNumber", "emergencyContactName"]);

const AddTenant = () => {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const location = useLocation();
  const { id: routeTenantId } = useParams();
  const isEditMode = Boolean(routeTenantId);

  const currentCompany = useSelector(selectCurrentCompany);
  const currentUser = useSelector(selectCurrentUser);
  const { propertiesLoaded, unitsLoaded } = useEntityCache(currentCompany?._id);
  const { canSaveTenant } = useMemo(
    () => ({
      canSaveTenant: isEditMode
        ? hasCompanyPermission(currentUser || {}, currentCompany, "tenants", "update", "propertyManagement")
        : hasCompanyPermission(currentUser || {}, currentCompany, "tenants", "create", "propertyManagement"),
    }),
    [currentUser, currentCompany, isEditMode]
  );
  const isSelfManagingLandlordMode = useMemo(
    () => isSelfManagingLandlordCompany(currentCompany || currentUser?.company || null),
    [currentCompany, currentUser?.company]
  );
  const { isFetching: loading } = useSelector(
    (state) => state.tenant || { isFetching: false }
  );
  const unitLoading = useSelector((state) => state.unit?.isFetching || false);
  const properties = useSelector(selectAllProperties);
  const units = useSelector(selectAllUnits);
  const activeProperties = useMemo(
    () => properties.filter((property) => String(property?.status || "active").toLowerCase() !== "archived"),
    [properties]
  );
  const {
    tenant: termTenant,
    tenants: termTenants,
    property: termProperty,
    unit: termUnit,
    units: termUnits,
    landlord: termLandlord,
    rent: termRent,
    lease: termLease,
    invoice: termInvoice,
    invoices: termInvoices,
    utilities: termUtilities,
  } = useTerms("tenant", "tenants", "property", "unit", "units", "landlord", "rent", "lease", "invoice", "invoices", "utility", "utilities", "receipts");

  const generateNextTenantCode = () => "";

  const [formData, setFormData] = useState({
    tenantCode: generateNextTenantCode(),
    name: "",
    phone: "",
    email: "",
    idNumber: "",
    property: "",
    unit: "",
    additionalUnits: [],
    moveInDate: "",
    moveOutDate: "",
    leaseType: "at_will",
    rent: "",
    depositAmount: "",
    otherDeposits: [],
    depositHeldBy: isSelfManagingLandlordMode ? "Landlord" : "Management Company",
    depositForfeitTo: "",
    status: "active",
    emergencyContactName: "",
    emergencyContactPhone: "",
    emergencyContactRelationship: "Family",
    utilities: [],
    recurringCharges: [],
    createLeaseFeeInvoice: false,
    leaseFeeAmount: "",
    leaseFeeDescription: "",
  });

  const [fieldErrors, setFieldErrors] = useState({});
  const [generalError, setGeneralError] = useState("");
  const [availableUnits, setAvailableUnits] = useState([]);
  const [currentEditUnit, setCurrentEditUnit] = useState(null);
  const [currentEditAdditionalUnits, setCurrentEditAdditionalUnits] = useState([]);
  const [additionalUtilities, setAdditionalUtilities] = useState([]);
  const [showAdditionalUnits, setShowAdditionalUnits] = useState(false);
  const [showInvoicePrompt, setShowInvoicePrompt] = useState(false);
  const [pendingInvoiceContext, setPendingInvoiceContext] = useState(null);
  const [isCreatingInitialInvoices, setIsCreatingInitialInvoices] = useState(false);
  const [checkedInvoiceItems, setCheckedInvoiceItems] = useState(new Set());
  const [tenantLoading, setTenantLoading] = useState(false);
  const [openingInvoiceMode, setOpeningInvoiceMode] = useState("separate");
  const [proratedOverride, setProratedOverride] = useState("");
  const storedSettings = useSelector(selectCompanySettings);
  const utilityOptions = useMemo(
    () => Array.from(new Set(
      (storedSettings?.utilityTypes || []).filter((item) => item?.isActive !== false && item?.name).map((item) => String(item.name))
    )),
    [storedSettings?.utilityTypes]
  );
  // The same company-wide deposit catalog AddUnit.jsx's "Deposit type" dropdown uses, so a
  // manually-added deposit at tenant level stays named consistently with what's configured on units.
  const depositTypeCatalog = useMemo(
    () =>
      (storedSettings?.depositTypes || [])
        .filter((item) => item?.isActive !== false && item?.name && !String(item.name).toLowerCase().includes("rent")),
    [storedSettings?.depositTypes]
  );
  // Company charge types (Settings → Charge Types) a tenant can be billed every cycle with rent
  const chargeTypeCatalog = useMemo(
    () => (storedSettings?.chargeTypes || []).filter((item) => item?.isActive !== false && item?.billing !== "one_off" && item?.code),
    [storedSettings?.chargeTypes]
  );
  const draftStorageKey = currentCompany?._id ? `milik:new-tenant-draft:${currentCompany._id}:${currentUser?._id || currentUser?.id || currentUser?.email || "user"}` : null;
  const draftRestoredRef = useRef(false);
  const submittingRef = useRef(false);
  const lastPropertyRef = useRef("");
  const skipNextUnitAutofillRef = useRef(false);
  // Edit mode: the unit(s) the tenant had when loaded. The tenant's saved utilities are what they are
  // billed, so the unit's utilities are only pulled in again when the tenant is moved to other units.
  const loadedUnitsKeyRef = useRef("");
  const additionalUtilitiesSectionRef = useRef(null);
  const utilityActionAppliedRef = useRef(false);
  const takeOnPreselectionAppliedRef = useRef(false);
  const [takeOnPreselection, setTakeOnPreselection] = useState(null);
  const [takeOnSelectionLocked, setTakeOnSelectionLocked] = useState(false);

  useEffect(() => {
    if (currentCompany?._id) {
      if (!propertiesLoaded) dispatch(getProperties({ business: currentCompany._id }));
      if (!unitsLoaded) dispatch(getUnits({ business: currentCompany._id }));
      dispatch(fetchCompanySettings(currentCompany._id));
    }
  }, [dispatch, currentCompany?._id]);

  useEffect(() => {
    if (utilityActionAppliedRef.current) return;
    if (location.state?.focusSection !== "additional-utilities") return;
    if (loading || tenantLoading) return;

    utilityActionAppliedRef.current = true;

    if (location.state?.autoAddUtility && additionalUtilities.length === 0) {
      setAdditionalUtilities((prev) =>
        prev.length > 0 ? prev : [{ utility: "", unitCharge: "", isIncluded: false }]
      );
    }

    const scrollToUtilities = () => {
      additionalUtilitiesSectionRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
    };

    if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
      window.requestAnimationFrame(scrollToUtilities);
    } else {
      scrollToUtilities();
    }
  }, [location.state, loading, tenantLoading, additionalUtilities.length]);

  useEffect(() => {
    if (isEditMode) return;

    const parsedPreselection = parseTakeOnPreselection(location);
    if (!parsedPreselection?.propertyId || !parsedPreselection?.unitId) return;

    const preselectionChanged =
      normalizeId(takeOnPreselection?.propertyId) !== normalizeId(parsedPreselection.propertyId) ||
      normalizeId(takeOnPreselection?.unitId) !== normalizeId(parsedPreselection.unitId);

    if (takeOnPreselectionAppliedRef.current && !preselectionChanged) {
      return;
    }

    takeOnPreselectionAppliedRef.current = true;
    setTakeOnPreselection(parsedPreselection);
    setTakeOnSelectionLocked(true);
    setShowAdditionalUnits(false);
    setAdditionalUtilities([]);
    setGeneralError("");
    lastPropertyRef.current = parsedPreselection.propertyId;

    setFormData((prev) => ({
      ...prev,
      property: parsedPreselection.propertyId,
      unit: parsedPreselection.unitId,
      additionalUnits: [],
      rent: "",
      depositAmount: "",
      utilities: [],
    }));

    setFieldErrors((prev) => ({
      ...prev,
      property: "",
      unit: "",
      additionalUnits: "",
    }));
  }, [isEditMode, location, takeOnPreselection?.propertyId, takeOnPreselection?.unitId]);

  useEffect(() => {
    if (!formData.property) {
      lastPropertyRef.current = "";
      setAvailableUnits((prev) => (prev.length === 0 ? prev : []));
      setShowAdditionalUnits(false);
      // Bail out to the SAME object when nothing would actually change — formData.additionalUnits
      // is this effect's own dependency, so a fresh [] literal here every run (even though "empty"
      // both times) is a new reference every time, which re-triggers this very effect forever and
      // hangs the tab (confirmed root cause of the Add Tenant navigation freeze).
      setFormData((prev) => {
        const alreadyEmpty =
          prev.unit === "" &&
          (!Array.isArray(prev.additionalUnits) || prev.additionalUnits.length === 0) &&
          (!Array.isArray(prev.utilities) || prev.utilities.length === 0);
        return alreadyEmpty ? prev : { ...prev, unit: "", additionalUnits: [], utilities: [] };
      });
      setAdditionalUtilities((prev) => (prev.length === 0 ? prev : []));
      return;
    }

    if (unitLoading && (!Array.isArray(units) || units.length === 0) && !currentEditUnit) {
      return;
    }

    const propertyId = normalizeId(formData.property);
    const propertyUnitsFromStore = (Array.isArray(units) ? units : []).filter(
      (unit) => getUnitPropertyId(unit) === propertyId
    );

    const propertyUnitsForEdit = dedupeUnitsById(
      [currentEditUnit, ...(Array.isArray(currentEditAdditionalUnits) ? currentEditAdditionalUnits : [])].filter(
        (unit) => getUnitPropertyId(unit) === propertyId
      )
    );

    const propertyUnits = dedupeUnitsById([...propertyUnitsFromStore, ...propertyUnitsForEdit]);

    const vacant = propertyUnits.filter((unit) => {
      const status = String(unit?.status || "").toLowerCase();
      return status === "vacant" && unit?.isVacant !== false;
    });

    const selectedUnitIds = new Set(
      [
        normalizeId(formData.unit),
        ...(Array.isArray(formData.additionalUnits)
          ? formData.additionalUnits.map((unitId) => normalizeId(unitId))
          : []),
      ].filter(Boolean)
    );

    const selectedOccupiedUnits = propertyUnits.filter((unit) =>
      selectedUnitIds.has(normalizeId(unit?._id || unit?.id || unit))
    );

    const unitOptions = dedupeUnitsById([...selectedOccupiedUnits, ...vacant]);

    setAvailableUnits(unitOptions);

    if (lastPropertyRef.current && lastPropertyRef.current !== formData.property) {
      setShowAdditionalUnits(false);
      setFormData((prev) => ({ ...prev, unit: "", additionalUnits: [], utilities: [], rent: "", depositAmount: "" }));
      setAdditionalUtilities([]);
    }

    lastPropertyRef.current = formData.property;
  }, [
    currentEditAdditionalUnits,
    currentEditUnit,
    formData.additionalUnits,
    formData.property,
    formData.unit,
    unitLoading,
    units,
  ]);


useEffect(() => {
  if (!formData.unit) {
    if (Array.isArray(formData.additionalUnits) && formData.additionalUnits.length > 0) {
      setFormData((prev) => ({ ...prev, additionalUnits: [] }));
    }
    return;
  }

  const cleanedAdditionalUnits = Array.from(
    new Set((Array.isArray(formData.additionalUnits) ? formData.additionalUnits : []).filter((unitId) => normalizeId(unitId) !== normalizeId(formData.unit)))
  );

  const assignedUnits = availableUnits.filter((unit) =>
    [formData.unit, ...cleanedAdditionalUnits].some((unitId) => normalizeId(unitId) === normalizeId(unit?._id))
  );

  const computedRent = assignedUnits.reduce((sum, unit) => sum + Number(unit?.rent || 0), 0);
  const nextRent = computedRent > 0 ? String(computedRent) : formData.rent;
  const additionalChanged = cleanedAdditionalUnits.join(",") !== (Array.isArray(formData.additionalUnits) ? formData.additionalUnits.map((unitId) => normalizeId(unitId)).join(",") : "");
  const rentChanged = nextRent !== String(formData.rent ?? "");

  if (!additionalChanged && !rentChanged) {
    return;
  }

  // Right after an edit-mode load, availableUnits hasn't been rebuilt with the
  // tenant's occupied additional units yet (that happens in a separate effect
  // whose setState lands on the next render) — recomputing rent here would
  // momentarily sum only whatever availableUnits already had (e.g. just the
  // primary unit) and stomp the correctly-loaded combined rent. Same guard the
  // deposit/utilities autofill effect below already uses.
  if (skipNextUnitAutofillRef.current) {
    return;
  }

  setFormData((prev) => ({
    ...prev,
    additionalUnits: additionalChanged ? cleanedAdditionalUnits : prev.additionalUnits,
    rent: rentChanged ? nextRent : prev.rent,
  }));
}, [availableUnits, formData.additionalUnits, formData.rent, formData.unit]);

  useEffect(() => {
    if (!formData.unit || availableUnits.length === 0) return;

    const assignedUnitRecords = availableUnits.filter((unit) =>
      [formData.unit, ...(Array.isArray(formData.additionalUnits) ? formData.additionalUnits : [])].some(
        (unitId) => normalizeId(unitId) === normalizeId(unit?._id)
      )
    );

    const selectedUnit = assignedUnitRecords.find(
      (u) => normalizeId(u._id) === normalizeId(formData.unit)
    );

    if (!selectedUnit) return;

    const mappedUtilities = mergeUtilityEntries(
      assignedUnitRecords.flatMap((unit) => (unit?.utilities || []).map((util) => normalizeUtilityEntry(util)))
    );

    if (skipNextUnitAutofillRef.current) {
      skipNextUnitAutofillRef.current = false;
      return;
    }

    const unitsKey = [formData.unit, ...(Array.isArray(formData.additionalUnits) ? formData.additionalUnits : [])]
      .map((unitId) => normalizeId(unitId)).filter(Boolean).sort().join(",");
    const unitsUnchangedInEdit = isEditMode && unitsKey === loadedUnitsKeyRef.current;

    // The unit's "other" deposit types (Key Deposit, Utility Deposit, ...) — excludes the rent
    // deposit entry (handled above via the singular `deposit` field), same exclusion AddUnit.jsx
    // uses when pulling these from the property. Only seeds when the form has none yet, so it never
    // clobbers values the admin already adjusted or that were loaded for edit.
    const unitOtherDeposits = Array.isArray(selectedUnit.deposits)
      ? selectedUnit.deposits
          .filter((dep) => dep?.depositType && !String(dep.depositType).toLowerCase().includes("rent"))
          .map((dep) => {
            const configuredAmount = Number(dep.amount || 0);
            const isPercentage = dep.chargeMode === "Percentage";
            // Resolve a percentage-of-rent type to a concrete Ksh figure up front, same as the
            // rent deposit itself always shows a resolved number, never a raw percentage.
            const resolvedAmount = isPercentage
              ? Math.round(((configuredAmount / 100) * Number(selectedUnit.rent || 0)) * 100) / 100
              : configuredAmount;
            return {
              depositType: dep.depositType,
              amount: resolvedAmount,
              chargeMode: isPercentage ? "Percentage" : "Fixed Amount",
              refundable: dep.refundable !== false,
              currency: dep.currency === "USD" ? "USD" : "KES",
            };
          })
      : [];

    setFormData((prev) => ({
      ...prev,
      depositAmount:
        prev.depositAmount !== "" && prev.depositAmount !== null && prev.depositAmount !== undefined
          ? prev.depositAmount
          : String(selectedUnit.deposit || selectedUnit.rent || ""),
      otherDeposits: Array.isArray(prev.otherDeposits) && prev.otherDeposits.length > 0 ? prev.otherDeposits : unitOtherDeposits,
      // Same units as when the tenant was loaded: keep their own utilities exactly as saved.
      utilities: unitsUnchangedInEdit ? prev.utilities : mappedUtilities,
    }));

    // Moved to other units while editing: the new units' utilities replace the tenant's rows with the
    // same name, so nothing is billed twice. Rows for other utilities stay.
    if (isEditMode && !unitsUnchangedInEdit && mappedUtilities.length > 0) {
      const inheritedNames = new Set(mappedUtilities.map((u) => String(u.utilityLabel || u.utility || "").trim().toLowerCase()));
      setAdditionalUtilities((prev) => {
        const kept = prev.filter((u) => !inheritedNames.has(String(u.utilityLabel || u.utility || "").trim().toLowerCase()));
        return kept.length === prev.length ? prev : kept;
      });
    }
  }, [availableUnits, formData.additionalUnits, formData.unit, isEditMode]);


  const selectedUnitRecord = useMemo(() => {
    const selectedUnitId = normalizeId(formData.unit);
    if (!selectedUnitId) return null;

    return (
      availableUnits.find((unit) => normalizeId(unit?._id || unit?.id || unit) === selectedUnitId) ||
      (normalizeId(currentEditUnit?._id || currentEditUnit?.id || currentEditUnit) === selectedUnitId
        ? currentEditUnit
        : null) ||
      null
    );
  }, [availableUnits, currentEditUnit, formData.unit]);

  const selectedAdditionalUnitRecords = useMemo(() => {
    const selectedIds = new Set(
      Array.isArray(formData.additionalUnits)
        ? formData.additionalUnits.map((unitId) => normalizeId(unitId)).filter(Boolean)
        : []
    );

    return dedupeUnitsById([
      ...availableUnits.filter((unit) =>
        selectedIds.has(normalizeId(unit?._id || unit?.id || unit))
      ),
      ...(Array.isArray(currentEditAdditionalUnits) ? currentEditAdditionalUnits.filter((unit) =>
        selectedIds.has(normalizeId(unit?._id || unit?.id || unit))
      ) : []),
    ]);
  }, [availableUnits, currentEditAdditionalUnits, formData.additionalUnits]);

  const inheritedUnitUtilities = useMemo(
    () => mergeUtilityEntries([...(Array.isArray(formData.utilities) ? formData.utilities : [])]),
    [formData.utilities]
  );

  // One-time rows are never part of the recurring catalog — they're charged immediately
  // instead (right after save, both create and edit mode — see handleSubmit), so they must
  // never show up here, in the saved utilities payload, or in the opening-invoice checklist.
  const recurringAdditionalUtilities = useMemo(
    () => additionalUtilities.filter((u) => u.chargeMode !== "one_time"),
    [additionalUtilities]
  );
  const oneTimeAdditionalUtilities = useMemo(
    () => additionalUtilities.filter((u) => u.chargeMode === "one_time" && !u.isIncluded && Number(u.unitCharge || 0) > 0 && String(u.utility || "").trim()),
    [additionalUtilities]
  );

  const combinedUtilitiesPreview = useMemo(
    () => buildUtilitiesPayload({ inheritedUtilities: inheritedUnitUtilities, customUtilities: recurringAdditionalUtilities }),
    [recurringAdditionalUtilities, inheritedUnitUtilities]
  );


  const selectedPropertyRecord = useMemo(
    () =>
      properties.find((property) => normalizeId(property?._id) === normalizeId(formData.property)) || null,
    [properties, formData.property]
  );

  const isLettingProperty = ["Letting", "Both"].includes(selectedPropertyRecord?.letManage);

  const computedLettingFee = useMemo(() => {
    if (!isLettingProperty) return 0;
    const rent = parseFloat(formData.rent) || 0;
    const feeMode = selectedPropertyRecord?.lettingFeeMode || "percentage";
    const feeValue = parseFloat(selectedPropertyRecord?.lettingFeeValue ?? 100) || 0;
    if (feeMode === "fixed") return Math.round(feeValue * 100) / 100;
    return Math.round((feeValue / 100) * rent * 100) / 100;
  }, [isLettingProperty, formData.rent, selectedPropertyRecord?.lettingFeeMode, selectedPropertyRecord?.lettingFeeValue]);

  useEffect(() => {
    if (isEditMode) return;
    if (!isLettingProperty) {
      setFormData((prev) => {
        if (!prev.createLeaseFeeInvoice && prev.leaseFeeAmount === "") return prev;
        return { ...prev, createLeaseFeeInvoice: false, leaseFeeAmount: "", leaseFeeDescription: "" };
      });
      return;
    }
    setFormData((prev) => ({
      ...prev,
      createLeaseFeeInvoice: true,
      leaseFeeAmount: prev.leaseFeeAmount || (computedLettingFee > 0 ? String(computedLettingFee) : ""),
      leaseFeeDescription: prev.leaseFeeDescription || "Letting fee",
    }));
  }, [isEditMode, isLettingProperty, computedLettingFee]);

  const selectedPrimaryUnitStatus = useMemo(() => {
    const unitRecord = selectedUnitRecord || (Array.isArray(units)
      ? units.find((unit) => normalizeId(unit?._id || unit?.id || unit) === normalizeId(formData.unit))
      : null);
    const rawStatus = String(unitRecord?.status || takeOnPreselection?.snapshot?.status || "").toLowerCase();
    if (rawStatus === "reserved") return "Reserved";
    if (rawStatus === "vacant" || unitRecord?.isVacant !== false) return "Vacant";
    if (rawStatus === "occupied") return "Occupied";
    if (rawStatus === "under_maintenance") return "Under Maintenance";
    if (rawStatus === "off_market" || rawStatus === "archived") return "Off Market";
    return rawStatus ? rawStatus.replace(/[_-]+/g, " ") : "Unknown";
  }, [formData.unit, selectedUnitRecord, takeOnPreselection?.snapshot?.status, units]);

  const preselectedUnitBanner = useMemo(() => {
    if (!takeOnPreselection) return null;
    const propertyName =
      selectedPropertyRecord?.propertyName ||
      selectedPropertyRecord?.name ||
      takeOnPreselection?.snapshot?.propertyName ||
      `Selected ${termProperty}`;
    const unitNumber =
      selectedUnitRecord?.unitNumber ||
      selectedUnitRecord?.unitName ||
      takeOnPreselection?.snapshot?.unitNumber ||
      `Selected ${termUnit}`;
    return {
      propertyName,
      unitNumber,
      statusLabel: takeOnPreselection?.snapshot?.statusLabel || selectedPrimaryUnitStatus,
      rentLabel:
        selectedUnitRecord?.rent !== undefined && selectedUnitRecord?.rent !== null
          ? `Ksh ${Number(selectedUnitRecord.rent || 0).toLocaleString("en-KE")}`
          : null,
    };
  }, [selectedPrimaryUnitStatus, selectedPropertyRecord, selectedUnitRecord, takeOnPreselection]);

  // Who holds the deposit by default: self-managing and pure Letting → landlord, otherwise the
  // property's own setting, otherwise the company default (Operational Settings → Deposit Holder).
  const defaultDepositHolder = useMemo(
    () => resolveDefaultDepositHolder({
      selfManaging: isSelfManagingLandlordMode,
      property: selectedPropertyRecord,
      companyDefault: storedSettings?.depositHolderDefault,
    }),
    [isSelfManagingLandlordMode, selectedPropertyRecord, storedSettings?.depositHolderDefault]
  );

  // New tenants follow that default whenever it changes (a different property was picked); the user
  // can still change the field for this one tenant afterwards.
  useEffect(() => {
    if (isEditMode) return;
    setFormData((prev) => (prev.depositHeldBy === defaultDepositHolder ? prev : { ...prev, depositHeldBy: defaultDepositHolder }));
  }, [defaultDepositHolder, isEditMode]);

  useEffect(() => {
    if (isEditMode || !draftStorageKey) {
      draftRestoredRef.current = true;
      return;
    }
    try {
      const savedDraft = sessionStorage.getItem(draftStorageKey);
      if (!savedDraft) return;
      const parsedDraft = JSON.parse(savedDraft);
      if (parsedDraft?.formData && typeof parsedDraft.formData === "object") {
        lastPropertyRef.current = parsedDraft.formData.property || "";
        setFormData((prev) => ({ ...prev, ...parsedDraft.formData }));
      }
      if (Array.isArray(parsedDraft?.additionalUtilities)) {
        setAdditionalUtilities(parsedDraft.additionalUtilities);
      }
      if (parsedDraft?.openingInvoiceMode) {
        setOpeningInvoiceMode(parsedDraft.openingInvoiceMode);
      }
      if (typeof parsedDraft?.showAdditionalUnits === "boolean") {
        setShowAdditionalUnits(parsedDraft.showAdditionalUnits);
      }
    } catch (draftError) {
      console.warn("Failed to restore tenant draft", draftError);
    } finally {
      draftRestoredRef.current = true;
    }
  }, [draftStorageKey, isEditMode]);

  useEffect(() => {
    if (isEditMode || !draftStorageKey || !draftRestoredRef.current || submittingRef.current) return;
    try {
      sessionStorage.setItem(
        draftStorageKey,
        JSON.stringify({
          formData,
          additionalUtilities,
          openingInvoiceMode,
          showAdditionalUnits,
        })
      );
    } catch (draftError) {
      console.warn("Failed to persist tenant draft", draftError);
    }
  }, [additionalUtilities, draftStorageKey, formData, isEditMode, openingInvoiceMode, showAdditionalUnits]);


  useEffect(() => {
    if (!isEditMode || !routeTenantId) return;

    let isMounted = true;

    const loadTenantForEdit = async () => {
      setTenantLoading(true);
      setGeneralError("");

      try {
        const response = await adminRequests.get(`/tenants/${routeTenantId}`, {
          params: currentCompany?._id ? { business: currentCompany._id } : undefined,
        });

        const tenant = response?.data?.data || response?.data?.tenant || response?.data;
        if (!tenant?._id) {
          throw new Error(`${termTenant} record could not be loaded for editing.`);
        }

        const unitId = normalizeId(tenant.unit?._id || tenant.unit?.id || tenant.unit);
        const propertyId = normalizeId(
          tenant.property?._id ||
          tenant.property?.id ||
          tenant.property ||
          tenant.unit?.property?._id ||
          tenant.unit?.property?.id ||
          tenant.unit?.property
        );
        const normalizedTenantUtilities = Array.isArray(tenant.utilities)
          ? tenant.utilities.map((item) => normalizeUtilityEntry(item))
          : [];
        // The tenant's saved utilities are exactly what they are billed every cycle (autoRentInvoicing
        // reads tenant.utilities), so they are shown as the editable rows — nothing from the unit is
        // added on top. (Adding the unit's copy on top used to double every charge on save.)
        const editableTenantUtilities = normalizedTenantUtilities
          .filter((item) => String(item.utility || item.utilityLabel || "").trim())
          .map((item) => ({ ...item, chargeMode: "recurring" }));

        if (!isMounted) return;

        skipNextUnitAutofillRef.current = true;
        loadedUnitsKeyRef.current = [unitId, ...(Array.isArray(tenant.additionalUnits) ? tenant.additionalUnits : [])]
          .map((item) => normalizeId(item?._id || item?.id || item)).filter(Boolean).sort().join(",");
        lastPropertyRef.current = propertyId || "";
        setCurrentEditUnit(tenant.unit || null);
        setCurrentEditAdditionalUnits(
          Array.isArray(tenant.additionalUnits) ? tenant.additionalUnits.filter(Boolean) : []
        );
        setFormData((prev) => ({
          ...prev,
          tenantCode: tenant.tenantCode || "",
          name: tenant.name || "",
          phone: tenant.phone || "",
          email: tenant.email || "",
          idNumber: tenant.idNumber || "",
          property: propertyId,
          unit: unitId,
          additionalUnits: Array.isArray(tenant.additionalUnits) ? tenant.additionalUnits.map((item) => normalizeId(item?._id || item?.id || item)) : [],
          moveInDate: formatDateInput(tenant.moveInDate),
          moveOutDate: formatDateInput(tenant.moveOutDate),
          leaseType: tenant.leaseType || "at_will",
          rent:
            tenant.rent !== undefined && tenant.rent !== null ? String(tenant.rent) : "",
          depositAmount:
            tenant.depositAmount !== undefined && tenant.depositAmount !== null
              ? String(tenant.depositAmount)
              : "",
          otherDeposits: Array.isArray(tenant.otherDeposits)
            ? tenant.otherDeposits.map((dep) => ({
                depositType: dep.depositType || "",
                amount: Number(dep.amount || 0),
                chargeMode: dep.chargeMode === "Percentage" ? "Percentage" : "Fixed Amount",
                refundable: dep.refundable !== false,
                currency: dep.currency === "USD" ? "USD" : "KES",
              }))
            : [],
          depositHeldBy: tenant.depositHeldBy || "Management Company",
          depositForfeitTo: tenant.depositForfeitTo || "",
          status: tenant.status || "active",
          emergencyContactName: tenant.emergencyContact?.name || "",
          emergencyContactPhone: tenant.emergencyContact?.phone || "",
          emergencyContactRelationship:
            tenant.emergencyContact?.relationship || "Family",
          utilities: [],
          recurringCharges: Array.isArray(tenant.recurringCharges)
            ? tenant.recurringCharges.map((row) => ({ chargeType: row.chargeType || "", label: row.label || "", amount: Number(row.amount || 0) }))
            : [],
        }));
        setAdditionalUtilities(editableTenantUtilities);
        setShowAdditionalUnits(
          Array.isArray(tenant.additionalUnits) && tenant.additionalUnits.length > 0
        );
      } catch (error) {
        if (!isMounted) return;
        const message =
          error?.response?.data?.message ||
          error?.message ||
          `Failed to load ${termTenant.toLowerCase()} details for editing.`;
        setGeneralError(message);
        toast.error(message);
      } finally {
        if (isMounted) {
          setTenantLoading(false);
        }
      }
    };

    loadTenantForEdit();

    return () => {
      isMounted = false;
    };
  }, [currentCompany?._id, isEditMode, routeTenantId]);

  useEffect(() => {
    if (!isEditMode) return;
    if (currentEditUnit || !formData.unit || !Array.isArray(units) || units.length === 0) return;

    const matchedUnit = units.find(
      (unit) => normalizeId(unit?._id || unit?.id || unit) === normalizeId(formData.unit)
    );

    if (matchedUnit) {
      setCurrentEditUnit(matchedUnit);
    }
  }, [currentEditUnit, formData.unit, isEditMode, units]);

  useEffect(() => {
    if (!isEditMode || formData.unit || !currentEditUnit) return;

    const currentUnitId = normalizeId(currentEditUnit?._id || currentEditUnit?.id || currentEditUnit);
    if (!currentUnitId) return;

    setFormData((prev) => (prev.unit ? prev : { ...prev, unit: currentUnitId }));
  }, [currentEditUnit, formData.unit, isEditMode]);

  const clearDraftState = () => {
    if (isEditMode || !draftStorageKey) return;
    sessionStorage.removeItem(draftStorageKey);
  };

  const calculateProratedRent = () => {
    if (!formData.moveInDate || !formData.rent) return null;
    const startDate = new Date(formData.moveInDate);
    const day = startDate.getDate();
    if (day === 1) return null;
    const month = startDate.getMonth();
    const year = startDate.getFullYear();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const remainingDays = daysInMonth - day + 1;
    const monthlyRent = parseFloat(formData.rent) || 0;
    const dailyRate = monthlyRent / daysInMonth;
    return { daysInMonth, remainingDays, dailyRate, proratedAmount: dailyRate * remainingDays };
  };

  const proratedInfo = useMemo(() => calculateProratedRent(), [formData.moveInDate, formData.rent]);

  useEffect(() => { setProratedOverride(""); }, [formData.moveInDate, formData.rent]);

  const effectiveFirstMonthRent = useMemo(() => {
    if (!proratedInfo) return Number(formData.rent || 0);
    const override = parseFloat(proratedOverride);
    return proratedOverride !== "" && !isNaN(override) && override >= 0 ? override : proratedInfo.proratedAmount;
  }, [proratedInfo, proratedOverride, formData.rent]);

  const invoicePreviewItems = useMemo(() => {
    const utilityRows = combinedUtilitiesPreview
      .filter((item) => item && !item.isIncluded && Number(item.unitCharge || 0) > 0)
      .map((item) => ({
        label: item.utilityLabel || item.utility || "Utility",
        amount: Number(item.unitCharge || 0),
      }));

    const utilityTotal = utilityRows.reduce((sum, item) => sum + Number(item.amount || 0), 0);

    const items = [];

    if (effectiveFirstMonthRent > 0) {
      items.push({
        key: "rent",
        title: termRent,
        amount: effectiveFirstMonthRent,
        isProrated: !!proratedInfo,
        detail: proratedInfo
          ? `Prorated first-month ${termRent.toLowerCase()} (${proratedInfo.remainingDays} of ${proratedInfo.daysInMonth} days)${selectedUnitRecord?.unitNumber ? ` · ${termUnit} ${selectedUnitRecord.unitNumber}` : ""}`
          : selectedUnitRecord?.unitNumber
            ? `Monthly ${termRent.toLowerCase()} for ${termUnit} ${selectedUnitRecord.unitNumber}`
            : `Monthly ${termRent.toLowerCase()} charge`,
      });
    }

    if (utilityTotal > 0) {
      items.push({
        key: "utility",
        title: termUtilities,
        amount: utilityTotal,
        detail: utilityRows.map((row) => row.label).join(", "),
      });
    }

    if (Number(formData.depositAmount || 0) > 0) {
      const depositHolder = formData.depositHeldBy || defaultDepositHolder;
      items.push({
        key: "deposit",
        title: "Deposit",
        amount: Number(formData.depositAmount || 0),
        detail: `Held by ${depositHolder === "Landlord" ? termLandlord : depositHolder}`,
      });
    }

    (Array.isArray(formData.otherDeposits) ? formData.otherDeposits : []).forEach((dep, idx) => {
      const amount = Number(dep?.amount || 0);
      if (!dep?.depositType || amount <= 0) return;
      items.push({
        key: `other_deposit_${idx}`,
        title: dep.depositType,
        amount,
        detail: dep.refundable ? "Refundable deposit" : "Non-refundable charge",
        otherDeposit: dep,
      });
    });

    return items;
  }, [combinedUtilitiesPreview, defaultDepositHolder, effectiveFirstMonthRent, formData.depositAmount, formData.depositHeldBy, formData.otherDeposits, proratedInfo, selectedUnitRecord]);


  const buildTenantInvoiceContext = (savedTenantPayload) => {
    const savedTenant =
      savedTenantPayload?.data && typeof savedTenantPayload.data === "object"
        ? savedTenantPayload.data
        : savedTenantPayload;

    if (!savedTenant?._id) {
      throw new Error(`Saved ${termTenant.toLowerCase()} record was not returned from the backend.`);
    }

    const propertyId =
      selectedPropertyRecord?._id ||
      selectedUnitRecord?.property?._id ||
      selectedUnitRecord?.property ||
      savedTenant?.property?._id ||
      savedTenant?.property ||
      formData.property;

    const landlordId =
      selectedPropertyRecord?.landlords?.[0]?.landlordId?._id ||
      selectedPropertyRecord?.landlords?.[0]?.landlordId ||
      selectedPropertyRecord?.landlords?.[0]?._id ||
      selectedPropertyRecord?.landlords?.[0] ||
      null;

    const unitId =
      savedTenant?.unit?._id ||
      savedTenant?.unit ||
      selectedUnitRecord?._id ||
      formData.unit;

    if (!currentCompany?._id || !propertyId || !landlordId || !unitId) {
      throw new Error(`${termTenant} was saved, but ${termInvoice.toLowerCase()} context is incomplete for ${termProperty.toLowerCase()}, ${termLandlord.toLowerCase()}, or ${termUnit.toLowerCase()}.`);
    }

    const invoiceDate = formData.moveInDate ? new Date(formData.moveInDate) : new Date();
    const dueDate = new Date(invoiceDate.getFullYear(), invoiceDate.getMonth() + 1, 0);

    return {
      tenant: savedTenant,
      business: currentCompany._id,
      property: propertyId,
      landlord: landlordId,
      unit: unitId,
      invoiceDate,
      dueDate,
      leaseFeeAmount: formData.createLeaseFeeInvoice ? parseFloat(formData.leaseFeeAmount || 0) : 0,
      isLettingFee: isLettingProperty,
      items: invoicePreviewItems,
      utilityRows: combinedUtilitiesPreview
        .filter((item) => item && !item.isIncluded && Number(item.unitCharge || 0) > 0)
        .map((item) => ({
          label: item.utilityLabel || item.utility || "Utility",
          amount: Number(item.unitCharge || 0),
        })),
    };
  };


  const uppercaseTenantFields = DUPLICATE_CHECK_FIELDS;

  const handleInputChange = (e) => {
    const { name, value } = e.target;
    const nextValue = uppercaseTenantFields.has(name) ? normalizeUppercaseInput(value) : value;
    setFormData((prev) => ({ ...prev, [name]: nextValue }));

    if (fieldErrors[name]) {
      setFieldErrors((prev) => ({ ...prev, [name]: "" }));
    }
    if (generalError) {
      setGeneralError("");
    }
  };

  const updateOtherDeposit = (index, patch) => {
    setFormData((prev) => ({
      ...prev,
      otherDeposits: (prev.otherDeposits || []).map((dep, i) => (i === index ? { ...dep, ...patch } : dep)),
    }));
  };

  const addOtherDeposit = () => {
    setFormData((prev) => ({
      ...prev,
      otherDeposits: [...(prev.otherDeposits || []), { depositType: "", amount: 0, chargeMode: "Fixed Amount", refundable: true, currency: "KES" }],
    }));
  };

  const updateRecurringCharge = (index, patch) => {
    setFormData((prev) => ({
      ...prev,
      recurringCharges: (prev.recurringCharges || []).map((row, i) => (i === index ? { ...row, ...patch } : row)),
    }));
  };

  const addRecurringCharge = () => {
    setFormData((prev) => ({ ...prev, recurringCharges: [...(prev.recurringCharges || []), { chargeType: "", amount: "" }] }));
  };

  const removeRecurringCharge = (index) => {
    setFormData((prev) => ({ ...prev, recurringCharges: (prev.recurringCharges || []).filter((_, i) => i !== index) }));
  };

  const removeOtherDeposit = (index) => {
    setFormData((prev) => ({
      ...prev,
      otherDeposits: (prev.otherDeposits || []).filter((_, i) => i !== index),
    }));
  };

  const selectOtherDepositType = (index, depositTypeName) => {
    const catalogMatch = depositTypeCatalog.find((item) => item.name === depositTypeName);
    updateOtherDeposit(index, {
      depositType: depositTypeName,
      amount: catalogMatch ? Number(catalogMatch.defaultAmount || 0) : 0,
      refundable: catalogMatch ? catalogMatch.refundable !== false : true,
    });
  };

  const fullUtilityOptions = useMemo(
    () => (utilityOptions.length ? utilityOptions : ["Water", "Garbage", "Electricity", "Service Charge", "Security", "Others"]),
    [utilityOptions]
  );

  const addAdditionalUtility = () => {
    setAdditionalUtilities((prev) => [
      ...prev,
      { utility: "", unitCharge: "", isIncluded: false, chargeMode: "recurring" },
    ]);
  };

  const removeAdditionalUtility = (index) => {
    setAdditionalUtilities((prev) => prev.filter((_, i) => i !== index));
  };

  const updateAdditionalUtility = (index, field, value) => {
    setAdditionalUtilities((prev) => {
      const updated = [...prev];
      const normalizedValue = field === "utility" ? String(value || "").trim() : value;
      updated[index] = {
        ...updated[index],
        [field]: normalizedValue,
        ...(field === "utility" ? { utilityLabel: normalizedValue } : {}),
      };
      return updated;
    });
  };

  const validateForm = () => {
    const errors = {};

    if (!formData.name?.trim()) errors.name = `${termTenant} name is required`;
    if (formData.email?.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formData.email.trim())) {
      errors.email = "Enter a valid email address";
    }
    if (!formData.property?.trim()) errors.property = `${termProperty} is required`;
    if (!formData.unit?.trim()) errors.unit = `${termUnit} is required`;
    if (Array.isArray(formData.additionalUnits) && formData.additionalUnits.some((unitId) => normalizeId(unitId) === normalizeId(formData.unit))) {
      errors.additionalUnits = `Additional ${termUnits.toLowerCase()} cannot include the primary ${termUnit.toLowerCase()}`;
    }
    if (!formData.moveInDate) errors.moveInDate = "Move-in date is required (billing anchor)";
    if (formData.rent === "" || formData.rent === null || Number.isNaN(parseFloat(formData.rent)) || parseFloat(formData.rent) < 0) {
      errors.rent = "Valid monthly rent is required";
    }
    if (formData.depositAmount === "" || Number(formData.depositAmount) < 0) {
      errors.depositAmount = "Deposit amount is required";
    }
    if (!["Management Company", "Landlord"].includes(formData.depositHeldBy)) {
      errors.depositHeldBy = "Choose who holds the deposit";
    }

    const invalidAdditionalUtility = (Array.isArray(additionalUtilities) ? additionalUtilities : []).find((item) => {
      const hasAnyValue = String(item?.utility || item?.utilityLabel || "").trim() || String(item?.unitCharge || "").trim();
      if (!hasAnyValue) return false;
      return !String(item?.utility || item?.utilityLabel || "").trim() || Number(item?.unitCharge || 0) < 0;
    });

    if (invalidAdditionalUtility) {
      errors.additionalUtilities = "Complete each added utility with a utility type and a valid charge.";
    }

    if (formData.leaseType === "fixed" && !formData.moveOutDate) {
      errors.moveOutDate = "Move-out date is required for fixed-term leases";
    }

    if (formData.leaseType === "fixed" && formData.moveInDate && formData.moveOutDate) {
      const moveIn = new Date(formData.moveInDate);
      const moveOut = new Date(formData.moveOutDate);
      if (moveOut <= moveIn) {
        errors.moveOutDate = "Move-out date must be after move-in date";
      }
    }

    if (!isEditMode && formData.createLeaseFeeInvoice) {
      if (formData.leaseFeeAmount === "" || Number(formData.leaseFeeAmount) <= 0) {
        errors.leaseFeeAmount = `Enter a valid ${termLease.toLowerCase()} / agreement fee amount`;
      }
    }

    setFieldErrors(errors);
    return errors;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!canSaveTenant) {
      toast.error(isEditMode ? `You do not have permission to update ${termTenants.toLowerCase()}` : `You do not have permission to create ${termTenants.toLowerCase()}`);
      return;
    }
    if (submittingRef.current) return;
    submittingRef.current = true;
    setGeneralError("");

    const errors = validateForm();
    if (Object.keys(errors).length > 0) {
      submittingRef.current = false;
      toast.error("Please fix validation errors");
      return;
    }

    const selectedUnitForSubmission =
      selectedUnitRecord ||
      (Array.isArray(units)
        ? units.find((unit) => normalizeId(unit?._id || unit?.id || unit) === normalizeId(formData.unit))
        : null);

    if (!isEditMode) {
      const currentUnitStatus = String(selectedUnitForSubmission?.status || "").toLowerCase();
      const isUnitAssignable =
        (currentUnitStatus === "vacant" && selectedUnitForSubmission?.isVacant !== false) ||
        currentUnitStatus === "reserved";

      if (!selectedUnitForSubmission || !isUnitAssignable) {
        submittingRef.current = false;
        const availabilityMessage = `The selected ${termUnit.toLowerCase()} is no longer available for ${termTenant.toLowerCase()} take-on. Refresh the Availability Status page and choose another ${termUnit.toLowerCase()}.`;
        setGeneralError(availabilityMessage);
        setFieldErrors((prev) => ({ ...prev, unit: availabilityMessage }));
        toast.error(availabilityMessage);
        return;
      }
    }

    try {
      const payload = {
        ...formData,
        additionalUnits: showAdditionalUnits
          ? Array.from(new Set((Array.isArray(formData.additionalUnits) ? formData.additionalUnits : []).map((unitId) => normalizeId(unitId)).filter(Boolean)))
          : [],
        rent: parseFloat(formData.rent),
        depositAmount: parseFloat(formData.depositAmount || 0),
        otherDeposits: (Array.isArray(formData.otherDeposits) ? formData.otherDeposits : [])
          .map((dep) => ({ ...dep, amount: Number(dep.amount || 0) }))
          .filter((dep) => dep.depositType && dep.amount > 0),
        business: currentCompany?._id,
        recurringCharges: (Array.isArray(formData.recurringCharges) ? formData.recurringCharges : [])
          .map((row) => ({ chargeType: row.chargeType, amount: Number(row.amount || 0) }))
          .filter((row) => row.chargeType && row.amount > 0),
        utilities: buildUtilitiesPayload({
          inheritedUtilities: inheritedUnitUtilities,
          customUtilities: recurringAdditionalUtilities,
        }),
        emergencyContact: {
          name: formData.emergencyContactName || "",
          phone: formData.emergencyContactPhone || "",
          relationship: formData.emergencyContactRelationship || "Family",
        },
        createLeaseFeeInvoice: !isEditMode && !!formData.createLeaseFeeInvoice,
        leaseFeeAmount: !isEditMode && formData.createLeaseFeeInvoice ? parseFloat(formData.leaseFeeAmount || 0) : 0,
        leaseFeeDescription: !isEditMode && formData.createLeaseFeeInvoice ? formData.leaseFeeDescription || "" : "",
      };

      const result = isEditMode
        ? await dispatch(updateTenant({ id: routeTenantId, tenantData: payload })).unwrap()
        : await dispatch(createTenant(payload)).unwrap();
      submittingRef.current = true;
      clearDraftState();
      toast.success(result?.message || `${termTenant} ${isEditMode ? "updated" : "created"} successfully!`);

      // One-time utility rows are charged immediately here, unconditionally — not folded into
      // the (optional, declinable) opening-invoice checklist below, so a one-time charge the
      // admin added is never silently skipped just because they close that dialog without
      // posting it.
      if (oneTimeAdditionalUtilities.length) {
        const savedTenantForCharge = result?.data && typeof result.data === "object" ? result.data : result;
        const tenantIdForCharge = savedTenantForCharge?._id || routeTenantId;
        if (tenantIdForCharge) {
          const chargeResults = await Promise.allSettled(
            oneTimeAdditionalUtilities.map((row) =>
              chargeTenantUtilitiesNow({
                tenantIds: [String(tenantIdForCharge)],
                utility: row.utility,
                utilityLabel: row.utilityLabel || row.utility,
                unitCharge: Number(row.unitCharge || 0),
              })
            )
          );
          const chargedCount = chargeResults.filter((r) => r.status === "fulfilled").length;
          const failedCount = chargeResults.length - chargedCount;
          if (failedCount > 0) {
            toast.warning(`${chargedCount} one-time utility charge(s) posted, ${failedCount} failed — add the failed one(s) again from the ${termTenant} page.`);
          } else if (chargedCount > 0) {
            toast.success(`${chargedCount} one-time utility charge${chargedCount !== 1 ? "s" : ""} posted`);
          }
        }
      }

      setAdditionalUtilities([]);
      dispatch(getTenants({ business: currentCompany?._id }));

      if (isEditMode) {
        navigate("/tenants");
        return;
      }

      const nextInvoiceContext = buildTenantInvoiceContext(result);
      if (!nextInvoiceContext.items.length) {
        navigate("/tenants");
        return;
      }

      setPendingInvoiceContext(nextInvoiceContext);
      setCheckedInvoiceItems(new Set(nextInvoiceContext.items.map((i) => i.key)));
      setShowInvoicePrompt(true);
    } catch (err) {
      submittingRef.current = false;
      const errorMsg = sanitizeTenantSaveError(
        err,
        `Failed to ${isEditMode ? "update" : "create"} ${termTenant.toLowerCase()}`,
        { tenant: termTenant, lease: termLease }
      );
      setGeneralError(errorMsg);
      toast.error(errorMsg);
    }
  };

  const handleConfirmInitialInvoicing = async () => {
    if (!pendingInvoiceContext?.tenant?._id) {
      toast.error(`Saved ${termTenant.toLowerCase()} ${termInvoice.toLowerCase()} context is missing.`);
      setShowInvoicePrompt(false);
      navigate("/tenants");
      return;
    }

    const selectedItems = pendingInvoiceContext.items.filter((i) => checkedInvoiceItems.has(i.key));
    if (selectedItems.length === 0) {
      toast.error(`Select at least one ${termInvoice.toLowerCase()} line to post.`);
      return;
    }

    try {
      setIsCreatingInitialInvoices(true);

      const actorId =
        currentUser?._id ||
        currentUser?.id ||
        pendingInvoiceContext.tenant?.createdBy?._id ||
        pendingInvoiceContext.tenant?.createdBy ||
        null;

      // Ordinary invoices, built the same way as the rental booking path: dated to the start of
      // the move-in month (the billing period they are for) and narrated with the same builders.
      const moveInDate = new Date(pendingInvoiceContext.invoiceDate);
      const periodMonth = moveInDate.getMonth();
      const periodYear = moveInDate.getFullYear();
      const periodStart = new Date(periodYear, periodMonth, 1);
      const unitName = selectedUnitRecord?.unitNumber || selectedUnitRecord?.name || "";

      const baseRequest = {
        business: pendingInvoiceContext.business,
        property: pendingInvoiceContext.property,
        landlord: pendingInvoiceContext.landlord,
        tenant: pendingInvoiceContext.tenant._id,
        unit: pendingInvoiceContext.unit,
        invoiceDate: periodStart,
        dueDate: getDueDateForPeriod(periodMonth, periodYear, DEFAULT_BOOKING_DUE_DAY),
        createdBy: actorId,
      };

      const normalizedDepositHolder = normalizeDepositHolder(formData.depositHeldBy) || "manager";
      const depositLedgerMode = normalizedDepositHolder === "landlord" ? "off_ledger" : undefined;

      const invoiceItems = [];

      if (checkedInvoiceItems.has("rent")) {
        const rentItem = pendingInvoiceContext.items.find((i) => i.key === "rent");
        if (Number(rentItem?.amount || 0) > 0) {
          invoiceItems.push({
            ...baseRequest,
            category: "RENT_CHARGE",
            amount: Number(rentItem.amount),
            description: buildRecurringInvoiceDescription({ month: periodMonth, year: periodYear, label: `Rent - ${unitName}` }),
            metadata: { billItemKey: "rent", billItemLabel: "Rent", invoicePriorityCategory: "rent" },
          });
        }
      }

      if (checkedInvoiceItems.has("utility")) {
        const utilityRows = pendingInvoiceContext.utilityRows.filter((r) => Number(r.amount || 0) > 0);
        utilityRows.forEach((row) => {
          const label = row.label || "Utility";
          invoiceItems.push({
            ...baseRequest,
            category: "UTILITY_CHARGE",
            amount: Number(row.amount),
            description: buildUtilityChargeDescription({ utilityLabel: label, month: periodMonth, year: periodYear }),
            metadata: {
              billItemKey: `utility:${slugifyTakeOnValue(label)}`,
              billItemLabel: label,
              utilityType: label,
              meterUtilityType: label,
              statementUtilityType: label,
              invoicePriorityCategory: "utility",
            },
          });
        });
      }

      if (checkedInvoiceItems.has("deposit")) {
        const depositItem = pendingInvoiceContext.items.find((i) => i.key === "deposit");
        if (Number(depositItem?.amount || 0) > 0) {
          invoiceItems.push({
            ...baseRequest,
            category: "DEPOSIT_CHARGE",
            amount: Number(depositItem.amount),
            depositHeldBy: normalizedDepositHolder,
            ledgerMode: depositLedgerMode,
            description: `Security deposit - ${unitName}`.trim(),
            metadata: {
              billItemKey: "deposit:security",
              billItemLabel: "Security Deposit",
              invoicePriorityCategory: "deposit",
              depositHeldBy: normalizedDepositHolder,
              ledgerMode: depositLedgerMode,
            },
          });
        }
      }

      // Same category, account and metadata shape as the Tenant Deposits module (TenantDeposits.jsx)
      // uses for every configured deposit type — "refundable" is informational metadata there too,
      // never a different GL account, so an other-deposit invoiced here lines up with one invoiced
      // from that screen instead of posting to a different account depending on which screen was used.
      pendingInvoiceContext.items
        .filter((item) => item.key.startsWith("other_deposit_") && checkedInvoiceItems.has(item.key) && Number(item.amount || 0) > 0)
        .forEach((item) => {
          const dep = item.otherDeposit || {};
          const catalogMatch = depositTypeCatalog.find((c) => c.name === dep.depositType);
          const depositTypeKey = slugifyTakeOnValue(catalogMatch?.code || dep.depositType || item.title);
          invoiceItems.push({
            ...baseRequest,
            category: "DEPOSIT_CHARGE",
            amount: Number(item.amount),
            depositHeldBy: normalizedDepositHolder,
            ledgerMode: depositLedgerMode,
            description: `${dep.depositType || item.title} - ${unitName}`.trim(),
            metadata: {
              billItemKey: `deposit:${depositTypeKey}`,
              billItemLabel: dep.depositType || item.title,
              depositTypeId: catalogMatch?._id || "",
              depositTypeCode: catalogMatch?.code || "",
              depositTypeName: dep.depositType || item.title,
              refundable: dep.refundable !== false,
              invoicePriorityCategory: "deposit",
              sourceTransactionType: "tenant_onboarding",
              includeInLandlordStatement: false,
              includeInCategoryTotals: false,
              depositHeldBy: normalizedDepositHolder,
              ledgerMode: depositLedgerMode,
            },
          });
        });

      await createTenantInvoicesBatch({ business: pendingInvoiceContext.business, items: invoiceItems });

      toast.success(`${termTenant} saved and opening ${termInvoices.toLowerCase()} created successfully.`);
      setShowInvoicePrompt(false);
      setPendingInvoiceContext(null);
      navigate("/tenants");
    } catch (error) {
      const message =
        error?.response?.data?.error ||
        error?.response?.data?.message ||
        error?.message ||
        `${termTenant} saved, but ${termInvoice.toLowerCase()} creation failed.`;
      toast.error(message);
    } finally {
      setIsCreatingInitialInvoices(false);
    }
  };

  const handleSkipInitialInvoicing = () => {
    setShowInvoicePrompt(false);
    setPendingInvoiceContext(null);
    toast.info(`${termTenant} was saved without creating ${termInvoices.toLowerCase()}.`);
    navigate("/tenants");
  };

  const handleCancel = () => {
    clearDraftState();
    navigate("/tenants");
  };

  const handleReset = () => {
    if (isEditMode) return;
    setFormData({
      tenantCode: generateNextTenantCode(),
      name: "", phone: "", email: "", idNumber: "",
      property: "", unit: "", additionalUnits: [],
      moveInDate: "", moveOutDate: "",
      leaseType: "at_will", rent: "", depositAmount: "",
      depositHeldBy: resolveDefaultDepositHolder({ selfManaging: isSelfManagingLandlordMode, companyDefault: storedSettings?.depositHolderDefault }),
      status: "active",
      emergencyContactName: "", emergencyContactPhone: "", emergencyContactRelationship: "Family",
      utilities: [], recurringCharges: [], createLeaseFeeInvoice: false, leaseFeeAmount: "", leaseFeeDescription: "",
    });
    setFieldErrors({});
    setGeneralError("");
    clearDraftState();
  };

  return (
    <DashboardLayout lockContentScroll>
      <div className="flex h-full min-h-0 flex-col overflow-hidden bg-slate-50">
        {/* Scrollable content */}
        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {generalError && (
            <div className="mb-2 border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs text-red-700">
              {generalError}
            </div>
          )}

          {isEditMode && tenantLoading ? (
            <div className="border border-slate-200 bg-white px-6 py-10 flex items-center justify-center gap-3 text-slate-700">
              <Spinner size="sm" />
              <span className="text-xs font-semibold">Loading {termTenant.toLowerCase()} details...</span>
            </div>
          ) : (
          <form id="tenant-form" onSubmit={handleSubmit}>
            <div className="grid grid-cols-1 gap-2 xl:grid-cols-2 xl:items-start">
              <div className="space-y-2">

              {/* ── Tenant Information ── */}
              <Section
                title={`${termTenant} Information`}
                right={
                  <input
                    type="text"
                    name="tenantCode"
                    value={formData.tenantCode}
                    onChange={handleInputChange}
                    placeholder={`${termTenant} Code (auto)`}
                    className="h-7 w-36 border border-slate-200 bg-white px-2 text-xs font-mono text-slate-700 focus:outline-none focus:ring-1 focus:ring-[#0B3B2E]/30"
                  />
                }
              >
                <div className="grid grid-cols-1 gap-x-3 gap-y-2 md:grid-cols-2 xl:grid-cols-4">
                  <div>
                    <label className={labelClass}>Full Name <Required /></label>
                    <div className="relative">
                      <FaUser className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={11} />
                      <input type="text" name="name" value={formData.name} onChange={handleInputChange} placeholder="John Doe"
                        className={`${inputClass(Boolean(fieldErrors.name))} pl-8`} />
                    </div>
                    <FieldError error={fieldErrors.name} />
                  </div>

                  <div>
                    <label className={labelClass}>Phone Number</label>
                    <div className="relative">
                      <FaPhone className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={11} />
                      <input type="tel" name="phone" value={formData.phone} onChange={handleInputChange} placeholder="+254 712 345 678"
                        className={`${inputClass(Boolean(fieldErrors.phone))} pl-8`} />
                    </div>
                    <FieldError error={fieldErrors.phone} />
                  </div>

                  <div>
                    <label className={labelClass}>Email Address</label>
                    <div className="relative">
                      <FaEnvelope className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={11} />
                      <input type="email" name="email" value={formData.email} onChange={handleInputChange} placeholder="tenant@example.com"
                        className={`${inputClass(Boolean(fieldErrors.email))} pl-8`} />
                    </div>
                    <FieldError error={fieldErrors.email} />
                  </div>

                  <div>
                    <label className={labelClass}>ID / Passport Number</label>
                    <div className="relative">
                      <FaIdCard className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={11} />
                      <input type="text" name="idNumber" value={formData.idNumber} onChange={handleInputChange} placeholder="12345678"
                        className={`${inputClass(Boolean(fieldErrors.idNumber))} pl-8`} />
                    </div>
                    <FieldError error={fieldErrors.idNumber} />
                  </div>
                </div>
              </Section>

              {/* ── Property & Unit ── */}
              <Section title={`${termProperty} & ${termUnit}`}>
                <div className="space-y-2">

                  {preselectedUnitBanner && !isEditMode && (
                    <div className="mb-2 border border-slate-200 bg-slate-50 p-2.5">
                      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                        <div>
                          <p className="text-[11px] font-black uppercase tracking-wide text-slate-800">Availability Status handoff</p>
                          <p className="mt-1 text-sm font-bold text-slate-900">
                            {preselectedUnitBanner.propertyName} • {preselectedUnitBanner.unitNumber}
                          </p>
                          <p className="mt-1 text-xs text-slate-600">
                            Status: <span className="font-semibold text-slate-800">{preselectedUnitBanner.statusLabel}</span>
                            {preselectedUnitBanner.rentLabel ? ` • ${termRent}: ${preselectedUnitBanner.rentLabel}` : ""}
                          </p>
                          <p className="mt-2 text-xs text-slate-500">
                            This {termUnit.toLowerCase()} was opened directly from Availability Status.
                            {takeOnSelectionLocked
                              ? ` ${termProperty} and ${termUnit.toLowerCase()} are locked to avoid assigning the wrong space.`
                              : ` You can now change the ${termProperty.toLowerCase()} or ${termUnit.toLowerCase()} selection manually.`}
                          </p>
                        </div>

                        <div className="flex flex-wrap gap-2">
                          {takeOnSelectionLocked ? (
                            <button
                              type="button"
                              onClick={() => setTakeOnSelectionLocked(false)}
                              className="h-7 border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50"
                            >
                              Change Selection
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setTakeOnSelectionLocked(true);
                                if (takeOnPreselection?.propertyId && takeOnPreselection?.unitId) {
                                  lastPropertyRef.current = takeOnPreselection.propertyId;
                                  setShowAdditionalUnits(false);
                                  setAdditionalUtilities([]);
                                  setFormData((prev) => ({
                                    ...prev,
                                    property: takeOnPreselection.propertyId,
                                    unit: takeOnPreselection.unitId,
                                    additionalUnits: [],
                                    rent: "",
                                    depositAmount: "",
                                    utilities: [],
                                  }));
                                }
                              }}
                              className="h-7 border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50"
                            >
                              Re-lock Selected Unit
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                  <div className="grid grid-cols-1 gap-x-3 gap-y-2 md:grid-cols-2 xl:grid-cols-3">
                    <MilikSelect
                      label={termProperty}
                      required
                      placeholder={`Select ${termProperty}`}
                      items={activeProperties}
                      value={formData.property}
                      onChange={(val) => {
                        setFormData((prev) => ({ ...prev, property: val, unit: "", additionalUnits: [] }));
                        if (fieldErrors.property) {
                          setFieldErrors((prev) => ({ ...prev, property: "" }));
                        }
                      }}
                      getLabel={(p) => p.propertyName || p.name || "Unknown"}
                      getValue={(p) => p._id || p.id}
                      error={fieldErrors.property}
                      disabled={Boolean(takeOnPreselection && takeOnSelectionLocked)}
                    />

                    <MilikSelect
                      label={isEditMode ? termUnit : `${termUnit} (Vacant Only)`}
                      required
                      placeholder={`Select ${termUnit}`}
                      items={availableUnits}
                      value={formData.unit}
                      onChange={(val) => {
                        setFormData((prev) => ({ ...prev, unit: val }));
                        if (fieldErrors.unit) {
                          setFieldErrors((prev) => ({ ...prev, unit: "" }));
                        }
                      }}
                      getLabel={(u) => `${u.unitNumber} - Ksh ${(u.rent || 0).toLocaleString()}`}
                      getValue={(u) => u._id || u.id}
                      error={fieldErrors.unit}
                      disabled={!formData.property || Boolean(takeOnPreselection && takeOnSelectionLocked)}
                    />
                  </div>

                  {formData.property && (availableUnits.length > 1 || (isEditMode && (formData.additionalUnits?.length ?? 0) > 0)) && (
                    <div className="mt-2 border border-slate-200 bg-slate-50 p-2.5">
                      <label className="flex items-center gap-3 text-sm font-semibold text-slate-800">
                        <input
                          type="checkbox"
                          checked={showAdditionalUnits}
                          disabled={Boolean(takeOnPreselection && takeOnSelectionLocked)}
                          onChange={(e) => {
                            const enabled = e.target.checked;
                            setShowAdditionalUnits(enabled);
                            if (!enabled) {
                              setFormData((prev) => ({ ...prev, additionalUnits: [] }));
                            }
                            if (fieldErrors.additionalUnits) {
                              setFieldErrors((prev) => ({ ...prev, additionalUnits: "" }));
                            }
                          }}
                          className="rounded border-slate-300 text-[#0B3B2E] focus:ring-[#0B3B2E]/30 disabled:cursor-not-allowed disabled:opacity-60"
                        />
                        Assign additional {termUnits.toLowerCase()} to this {termTenant.toLowerCase()}
                      </label>
                      {showAdditionalUnits && selectedAdditionalUnitRecords.length > 0 && (
                        <p className="mt-2 text-xs font-semibold text-slate-700">{selectedAdditionalUnitRecords.length} additional {termUnit.toLowerCase()}(s) selected.</p>
                      )}
                      {showAdditionalUnits ? (
                        <div className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-2">
                          {(() => {
                            // Base list: available units excluding the primary
                            const base = availableUnits.filter((u) => normalizeId(u?._id) !== normalizeId(formData.unit));
                            const baseIds = new Set(base.map((u) => normalizeId(u?._id)));
                            // In edit mode, also show currently-assigned additional units that
                            // may be occupied and therefore absent from availableUnits
                            const orphaned = isEditMode
                              ? (currentEditAdditionalUnits || []).filter((eu) => {
                                  const id = normalizeId(eu?._id || eu?.id);
                                  return id && !baseIds.has(id) && id !== normalizeId(formData.unit);
                                })
                              : [];
                            return [...base, ...orphaned];
                          })().map((unit) => {
                            const unitId = unit._id || unit.id;
                            const checked = Array.isArray(formData.additionalUnits) && formData.additionalUnits.some((id) => normalizeId(id) === normalizeId(unitId));
                            return (
                              <label key={unitId} className="flex items-center justify-between gap-3 border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700">
                                <span>{unit.unitNumber} - Ksh {Number(unit.rent || 0).toLocaleString()}</span>
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={(e) => {
                                    setFormData((prev) => ({
                                      ...prev,
                                      additionalUnits: e.target.checked
                                        ? [...(Array.isArray(prev.additionalUnits) ? prev.additionalUnits : []), unitId]
                                        : (Array.isArray(prev.additionalUnits) ? prev.additionalUnits : []).filter((id) => normalizeId(id) !== normalizeId(unitId)),
                                    }));
                                    if (fieldErrors.additionalUnits) {
                                      setFieldErrors((prev) => ({ ...prev, additionalUnits: "" }));
                                    }
                                  }}
                                />
                              </label>
                            );
                          })}
                        </div>
                      ) : null}
                      {fieldErrors.additionalUnits && <p className="mt-2 text-xs text-red-600">{fieldErrors.additionalUnits}</p>}
                    </div>
                  )}

                </div>
              </Section>

              {/* ── Emergency Contact ── */}
              <Section title="Emergency Contact">
                <div className="grid grid-cols-1 gap-x-3 gap-y-2 md:grid-cols-3">
                  <div>
                    <label className={labelClass}>Contact Name</label>
                    <input
                      type="text"
                      name="emergencyContactName"
                      value={formData.emergencyContactName}
                      onChange={handleInputChange}
                      placeholder="Jane Doe"
                      className={inputClass()}
                    />
                  </div>

                  <div>
                    <label className={labelClass}>Contact Phone</label>
                    <input
                      type="tel"
                      name="emergencyContactPhone"
                      value={formData.emergencyContactPhone}
                      onChange={handleInputChange}
                      placeholder="+254 700 000 000"
                      className={inputClass()}
                    />
                  </div>

                  <div>
                    <label className={labelClass}>Relationship</label>
                    <AppSelect
                      value={formData.emergencyContactRelationship}
                      onChange={(v) => handleInputChange({ target: { name: "emergencyContactRelationship", value: v ?? "Family" } })}
                      options={[
                        { value: "Family", label: "Family" },
                        { value: "Friend", label: "Friend" },
                        { value: "Guardian", label: "Guardian" },
                        { value: "Colleague", label: "Colleague" },
                        { value: "Other", label: "Other" },
                      ]}
                      size="sm"
                    />
                  </div>
                </div>
              </Section>

              </div>
              <div className="space-y-2">
              {/* ── Billing Information ── */}
              <Section title="Billing Information">
                <div className="space-y-2">
                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
                    <div>
                      <label className={labelClass}>
                        Move-In Date (Billing Anchor) <Required />
                      </label>
                      <input
                        type="date"
                        name="moveInDate"
                        value={formData.moveInDate}
                        onChange={handleInputChange}
                        className={inputClass(Boolean(fieldErrors.moveInDate))}
                      />
                      <FieldError error={fieldErrors.moveInDate} />
                    </div>

                    <div>
                      <label className={labelClass}>
                        Monthly {termRent} (Ksh) <Required />
                      </label>
                      <CurrencyInput
                        name="rent"
                        value={formData.rent}
                        onChange={handleInputChange}
                        placeholder="30,000.00"
                        inputClassName={inputClass(Boolean(fieldErrors.rent)).replace("px-2.5", "pl-10 pr-2.5")}
                      />
                      <FieldError error={fieldErrors.rent} />
                    </div>

                    <div>
                      <label className={labelClass}>
                        Deposit Amount (Ksh) <Required />
                      </label>
                      <CurrencyInput
                        name="depositAmount"
                        value={formData.depositAmount}
                        onChange={handleInputChange}
                        placeholder="30,000.00"
                        inputClassName={inputClass(Boolean(fieldErrors.depositAmount)).replace("px-2.5", "pl-10 pr-2.5")}
                      />
                      <FieldError error={fieldErrors.depositAmount} />
                    </div>

                    <div>
                      <AppSelect
                        label="Who Holds Deposit?"
                        required
                        value={formData.depositHeldBy}
                        onChange={(v) => handleInputChange({ target: { name: "depositHeldBy", value: v ?? defaultDepositHolder } })}
                        options={isSelfManagingLandlordMode
                          ? [{ value: "Landlord", label: termLandlord }]
                          : [{ value: "Management Company", label: "Management Company" }, { value: "Landlord", label: termLandlord }]
                        }
                        disabled={isSelfManagingLandlordMode}
                        error={fieldErrors.depositHeldBy || ""}
                        size="sm"
                      />
                      <FieldError error={fieldErrors.depositHeldBy} />
                    </div>

                    {!isSelfManagingLandlordMode && (
                      <div>
                        <AppSelect
                          label="Forfeited Deposit Goes To"
                          value={formData.depositForfeitTo || ""}
                          onChange={(v) => handleInputChange({ target: { name: "depositForfeitTo", value: v || "" } })}
                          options={[
                            { value: "", label: `Same as ${termProperty.toLowerCase()}` },
                            { value: "landlord", label: termLandlord },
                            { value: "propertyManager", label: "Manager" },
                          ]}
                          size="sm"
                        />
                      </div>
                    )}

                    <div className="md:col-span-2">
                      <label className={labelClass}>{termUtilities} & Charges (Ksh)</label>
                      <div className="border border-slate-200 bg-slate-50 p-2 min-h-7 max-h-32 overflow-y-auto">
                        {combinedUtilitiesPreview.length > 0 ? (
                          <div className="space-y-1">
                            {combinedUtilitiesPreview.map((util, idx) => {
                              const charge = parseFloat(util.unitCharge) || 0;
                              return (
                                <div key={util.utility || util.utilityLabel || idx} className="text-xs flex justify-between items-center">
                                  <span className="text-slate-700 font-medium">
                                    {util.utilityLabel}:
                                  </span>
                                  <span className="text-slate-900 font-bold">
                                    Ksh {charge.toFixed(2)}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        ) : (
                          <p className="text-xs text-slate-500">No {termUtilities.toLowerCase()}</p>
                        )}
                      </div>
                    </div>

                    <div>
                      <label className={labelClass}>Total Monthly Bill (Ksh)</label>
                      <div className="border border-slate-200 bg-slate-50 p-2 min-h-7 flex items-center justify-center">
                        <div className="text-center">
                          <p className="text-2xl font-black text-[#0B3B2E]">
                            {(
                              parseFloat(formData.rent || 0) +
                              (combinedUtilitiesPreview.reduce(
                                (sum, u) => sum + (parseFloat(u.unitCharge) || 0),
                                0
                              ) || 0)
                            ).toFixed(2)}
                          </p>
                          <p className="text-xs text-[#0B3B2E]/70 mt-0.5">{termRent} + {termUtilities}</p>
                        </div>
                      </div>
                    </div>

                    <div className="md:col-span-1">
                      <AppSelect
                        label={`${termLease} Type`}
                        required
                        value={formData.leaseType}
                        onChange={(v) => handleInputChange({ target: { name: "leaseType", value: v ?? "at_will" } })}
                        options={[
                          { value: "at_will", label: "At Will" },
                          { value: "fixed", label: "Fixed Term" },
                        ]}
                        size="sm"
                      />
                    </div>
</div>

                  {!isEditMode && (
                    <div className={`mt-2 border border-slate-200 bg-slate-50 p-2.5`}>
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <h4 className={`text-[11px] font-black uppercase tracking-wide text-slate-800`}>
                            {isLettingProperty ? "Letting Fee" : `${termLease} / Agreement Fee`}
                          </h4>
                          {isLettingProperty && computedLettingFee > 0 && (
                            <p className="mt-1 text-xs font-semibold text-slate-800">
                              Computed fee: Ksh {computedLettingFee.toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </p>
                          )}
                        </div>
                        <label className={`inline-flex items-center gap-2 text-xs font-bold text-slate-900`}>
                          <input
                            type="checkbox"
                            name="createLeaseFeeInvoice"
                            checked={!!formData.createLeaseFeeInvoice}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setFormData((prev) => ({
                                ...prev,
                                createLeaseFeeInvoice: checked,
                                leaseFeeAmount: checked ? prev.leaseFeeAmount : "",
                                leaseFeeDescription: checked ? prev.leaseFeeDescription : "",
                              }));
                              if (!checked) {
                                setFieldErrors((prev) => ({ ...prev, leaseFeeAmount: undefined }));
                              }
                            }}
                            className="h-4 w-4 rounded border-slate-300 text-[#0B3B2E] focus:ring-[#0B3B2E]/30"
                          />
                          Apply fee
                        </label>
                      </div>

                      {formData.createLeaseFeeInvoice && (
                        <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-4">
                          <div>
                            <label className={labelClass}>
                              {isLettingProperty ? "Letting Fee Amount (Ksh)" : `${termLease} / Agreement Fee Amount (Ksh)`}{" "}
                              <Required />
                            </label>
                            <CurrencyInput
                              name="leaseFeeAmount"
                              value={formData.leaseFeeAmount}
                              onChange={handleInputChange}
                              placeholder="5,000.00"
                              inputClassName={inputClass(Boolean(fieldErrors.leaseFeeAmount)).replace("px-2.5", "pl-10 pr-2.5")}
                            />
                            {isLettingProperty && computedLettingFee > 0 && (
                              <p className="mt-1 text-xs text-slate-500">
                                Auto-computed: Ksh {computedLettingFee.toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} — adjust if needed
                              </p>
                            )}
                            <FieldError error={fieldErrors.leaseFeeAmount} />
                          </div>

                          <div>
                            <label className={labelClass}>Fee Description</label>
                            <input
                              type="text"
                              name="leaseFeeDescription"
                              value={formData.leaseFeeDescription}
                              onChange={handleInputChange}
                              placeholder={isLettingProperty ? "Letting fee" : `${termLease} preparation and agreement fee`}
                              className={inputClass()}
                            />
                            <p className="mt-1 text-xs text-slate-500">
                              Posting uses the {termLease} / Agreement Fee Income Account under Accounting Defaults when configured.
                            </p>
                          </div>
                        </div>
                      )}
                    </div>
                  )}


                  {formData.leaseType === "fixed" && (
                    <div className="mt-4">
                      <label className={labelClass}>
                        Move-Out Date (End of {termLease}) <Required />
                      </label>
                      <input
                        type="date"
                        name="moveOutDate"
                        value={formData.moveOutDate}
                        onChange={handleInputChange}
                        className={inputClass(Boolean(fieldErrors.moveOutDate))}
                      />
                      <FieldError error={fieldErrors.moveOutDate} />
                    </div>
                  )}

                  {proratedInfo && (
                    <div className="mt-2 border border-slate-200 bg-slate-50 p-2.5">
                      <div className="flex items-start gap-2">
                        <FaCalculator className="mt-1 flex-shrink-0 text-slate-600" />
                        <div className="flex-1">
                          <h4 className="font-bold text-[#0B3B2E] text-sm mb-2">Prorated {termRent} Calculation (First Month)</h4>
                          <div className="text-xs text-[#0B3B2E]/70 space-y-1">
                            <p>• Days in month: <span className="font-bold">{proratedInfo.daysInMonth}</span></p>
                            <p>• Remaining days (including start date): <span className="font-bold">{proratedInfo.remainingDays}</span></p>
                            <p>• Daily rate: <span className="font-bold">Ksh {proratedInfo.dailyRate.toFixed(2)}</span></p>
                          </div>
                          <div className="mt-2 pt-2 border-t border-slate-200">
                            <label className="block text-xs font-bold text-slate-800 mb-1">First month bill (Ksh) — editable</label>
                            <div className="flex items-center gap-2">
                              <CurrencyInput
                                value={proratedOverride !== "" ? proratedOverride : proratedInfo.proratedAmount.toFixed(2)}
                                onChange={(e) => setProratedOverride(e.target.value)}
                                inputClassName="h-9 w-48 border border-[#0B3B2E]/30 bg-white pl-10 pr-3 text-sm font-bold text-[#0B3B2E] focus:outline-none focus:ring-1 focus:ring-[#0B3B2E]/40"
                              />
                              {proratedOverride !== "" && (
                                <button
                                  type="button"
                                  onClick={() => setProratedOverride("")}
                                  className="text-[11px] text-slate-500 hover:text-slate-700 underline"
                                >
                                  Reset to calculated
                                </button>
                              )}
                            </div>
                            {proratedOverride !== "" && Math.abs(parseFloat(proratedOverride) - proratedInfo.proratedAmount) > 0.01 && (
                              <p className="mt-1 text-[10px] text-amber-600">
                                Calculated: Ksh {proratedInfo.proratedAmount.toFixed(2)} — invoice will use your amount of Ksh {parseFloat(proratedOverride).toFixed(2)}
                              </p>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </Section>

              {/* ── Other Deposits ── */}
              <Section
                title="Other Deposits"
                right={
                  <button
                    type="button"
                    onClick={addOtherDeposit}
                    className="flex items-center gap-1 text-[11px] font-bold text-[#0B3B2E] hover:underline"
                  >
                    <FaPlus size={9} /> Add deposit
                  </button>
                }
              >
                <p className="-mt-1 mb-2 text-[11px] text-slate-500">
                  Auto-picked from the {termUnit.toLowerCase()}'s configured deposit types — adjust or remove as needed, or add one for this {termTenant.toLowerCase()} only.
                </p>
                {(!Array.isArray(formData.otherDeposits) || formData.otherDeposits.length === 0) ? (
                  <p className="px-2.5 py-2 text-[11px] italic text-slate-500">No other deposits.</p>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {formData.otherDeposits.map((dep, idx) => (
                      <div key={idx} className="grid grid-cols-1 items-end gap-x-3 gap-y-2 p-2.5 md:grid-cols-[1fr_1fr_auto_auto]">
                        <div>
                          <label className={labelClass}>Deposit type</label>
                          <AppSelect
                            size="sm"
                            placeholder="Select type"
                            value={dep.depositType}
                            onChange={(val) => selectOtherDepositType(idx, val ?? "")}
                            options={depositTypeCatalog.map((item) => ({ value: item.name, label: item.name }))}
                          />
                        </div>
                        <div>
                          <label className={labelClass}>Amount (Ksh)</label>
                          <CurrencyInput
                            value={dep.amount}
                            onChange={(e) => updateOtherDeposit(idx, { amount: e.target.value })}
                            placeholder="0.00"
                            inputClassName={inputClass().replace("px-2.5", "pl-10 pr-2.5")}
                          />
                        </div>
                        <label className="flex h-7 items-center gap-2 text-xs font-bold text-slate-900">
                          <input
                            type="checkbox"
                            checked={dep.refundable !== false}
                            onChange={(e) => updateOtherDeposit(idx, { refundable: e.target.checked })}
                            className="h-3.5 w-3.5 rounded border-slate-300 text-[#0B3B2E] focus:ring-[#0B3B2E]/30"
                          />
                          Refundable
                        </label>
                        <button
                          type="button"
                          onClick={() => removeOtherDeposit(idx)}
                          className="flex h-7 items-center justify-center px-2 text-slate-500 hover:text-red-600"
                          title="Remove"
                        >
                          <FaTrash size={11} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </Section>

              {/* ── Recurring Charges (company charge types: service charge, parking...) ── */}
              <Section
                title="Recurring Charges"
                right={chargeTypeCatalog.length > 0 ? (
                  <button
                    type="button"
                    onClick={addRecurringCharge}
                    className="flex items-center gap-1 text-[11px] font-bold text-[#0B3B2E] hover:underline"
                  >
                    <FaPlus size={9} /> Add charge
                  </button>
                ) : null}
              >
                <p className="-mt-1 mb-2 text-[11px] text-slate-500">
                  Billed every cycle with rent, with the same due date. Who the money belongs to, late penalties and tax follow each charge type's settings.
                </p>
                {chargeTypeCatalog.length === 0 && (!Array.isArray(formData.recurringCharges) || formData.recurringCharges.length === 0) ? (
                  <p className="px-2.5 py-2 text-[11px] italic text-slate-500">No recurring charge types yet — add service charge, parking and others under Settings → Charge Types.</p>
                ) : (!Array.isArray(formData.recurringCharges) || formData.recurringCharges.length === 0) ? (
                  <p className="px-2.5 py-2 text-[11px] italic text-slate-500">No recurring charges.</p>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {formData.recurringCharges.map((row, idx) => {
                      const takenCodes = new Set(formData.recurringCharges.filter((_, i) => i !== idx).map((r) => r.chargeType));
                      const options = chargeTypeCatalog
                        .filter((t) => !takenCodes.has(t.code))
                        .map((t) => ({ value: t.code, label: `${t.name} · ${t.owner === "landlord" ? "Landlord" : "Manager"}` }));
                      if (row.chargeType && !options.some((o) => o.value === row.chargeType)) {
                        options.push({ value: row.chargeType, label: `${row.label || row.chargeType} (archived)` });
                      }
                      return (
                        <div key={idx} className="grid grid-cols-1 items-end gap-x-3 gap-y-2 p-2.5 md:grid-cols-[1fr_1fr_auto]">
                          <div>
                            <label className={labelClass}>Charge type</label>
                            <AppSelect
                              size="sm"
                              placeholder="Select charge"
                              value={row.chargeType}
                              onChange={(val) => {
                                const type = chargeTypeCatalog.find((t) => t.code === val);
                                updateRecurringCharge(idx, {
                                  chargeType: val ?? "",
                                  label: type?.name || "",
                                  ...(type && !(Number(row.amount) > 0) && Number(type.defaultAmount) > 0 ? { amount: type.defaultAmount } : {}),
                                });
                              }}
                              options={options}
                            />
                          </div>
                          <div>
                            <label className={labelClass}>Amount per cycle (Ksh)</label>
                            <CurrencyInput
                              value={row.amount}
                              onChange={(e) => updateRecurringCharge(idx, { amount: e.target.value })}
                              placeholder="0.00"
                              inputClassName={inputClass().replace("px-2.5", "pl-10 pr-2.5")}
                            />
                          </div>
                          <button
                            type="button"
                            onClick={() => removeRecurringCharge(idx)}
                            className="flex h-7 items-center justify-center px-2 text-slate-500 hover:text-red-600"
                            title="Remove"
                          >
                            <FaTrash size={11} />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </Section>

              {/* ── Additional Utilities ── */}
              <Section
                title={isEditMode ? `${termUtilities} billed every cycle` : `Additional ${termUtilities}`}
                right={
                  <button
                    type="button"
                    onClick={addAdditionalUtility}
                    className="flex items-center gap-1 text-[11px] font-bold text-[#0B3B2E] hover:underline"
                  >
                    <FaPlus size={10} /> Add Utility
                  </button>
                }
              >
                <div ref={additionalUtilitiesSectionRef} className="space-y-2">

                  {additionalUtilities.length === 0 ? (
                    <div className="text-center py-6 text-xs text-slate-500">
                      <p className="text-sm font-medium">{isEditMode ? `No ${termUtilities.toLowerCase()} are billed to this ${termTenant.toLowerCase()}` : "No additional utilities added yet"}</p>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {additionalUtilities.map((util, idx) => (
                        <div
                          key={util.utility || idx}
                          className="p-2.5 bg-white border border-slate-200"
                        >
                          <div className="grid grid-cols-1 md:grid-cols-5 gap-x-3 gap-y-2 items-end">
                            <div>
                              <MilikSelect
                                label="Utility Type"
                                placeholder="Select"
                                items={fullUtilityOptions}
                                value={util.utility}
                                onChange={(val) => updateAdditionalUtility(idx, "utility", val)}
                                getLabel={(x) => x}
                                getValue={(x) => x}
                                disabled={!canSaveTenant || loading || tenantLoading}
                              />
                            </div>

                            <div>
                              <label className={labelClass}>Charge (Ksh)</label>
                              <CurrencyInput
                                value={util.unitCharge}
                                onChange={(e) =>
                                  updateAdditionalUtility(idx, "unitCharge", e.target.value)
                                }
                                inputClassName={inputClass().replace("px-2.5", "pl-10 pr-2.5")}
                              />
                            </div>

                            <div className="md:col-span-2">
                              <label className={labelClass}>Included?</label>
                              <div className="h-7 flex items-center">
                                <label className="inline-flex items-center gap-2 text-sm text-slate-700 font-medium">
                                  <input
                                    type="checkbox"
                                    checked={!!util.isIncluded}
                                    onChange={(e) =>
                                      updateAdditionalUtility(idx, "isIncluded", e.target.checked)
                                    }
                                    className="border-slate-300 text-[#0B3B2E] focus:ring-[#0B3B2E]/30"
                                  />
                                  Included in rent
                                </label>
                              </div>
                            </div>

                            <div>
                              <button
                                type="button"
                                onClick={() => removeAdditionalUtility(idx)}
                                className="h-7 px-2 text-xs font-bold text-red-600 hover:underline flex items-center justify-center gap-1"
                              >
                                <FaTrash /> Remove
                              </button>
                            </div>
                          </div>

                          {/* Recurring vs one-time — irrelevant for an "Incl. in rent" row, since that's never billed separately either way */}
                          {!util.isIncluded && (
                            <div className="mt-2 flex items-center gap-1.5">
                              <span className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Billing:</span>
                              <div className="flex h-6 overflow-hidden border border-slate-300">
                                <button type="button" onClick={() => updateAdditionalUtility(idx, "chargeMode", "recurring")}
                                  className={`px-2 text-[10px] font-black transition-colors ${util.chargeMode !== "one_time" ? "bg-[#0B3B2E] text-white" : "bg-white text-slate-500 hover:bg-slate-50"}`}>
                                  Recurring
                                </button>
                                <button type="button" onClick={() => updateAdditionalUtility(idx, "chargeMode", "one_time")}
                                  className={`border-l border-slate-300 px-2 text-[10px] font-black transition-colors ${util.chargeMode === "one_time" ? "bg-[#0B3B2E] text-white" : "bg-white text-slate-500 hover:bg-slate-50"}`}>
                                  One-Time
                                </button>
                              </div>
                              <span className="text-[10px] text-slate-400">
                                {util.chargeMode === "one_time"
                                  ? `Charged once, immediately on ${isEditMode ? "save" : `${termTenant.toLowerCase()} creation`}`
                                  : "Billed every billing cycle alongside rent"}
                              </span>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                  {fieldErrors.additionalUtilities && (
                    <p className="mt-3 text-xs text-red-600">{fieldErrors.additionalUtilities}</p>
                  )}
                </div>
              </Section>

              </div>
            </div>
          </form>
          )}
        </div>

        {/* Sticky footer */}
        <div className="flex-shrink-0 border-t border-slate-200 bg-white px-3 py-2">
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={handleCancel}
              className="h-8 border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            {!isEditMode && (
              <button
                type="button"
                onClick={handleReset}
                disabled={loading}
                className="h-8 border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Reset
              </button>
            )}
            <button
              type="submit"
              form="tenant-form"
              disabled={loading || tenantLoading}
              className={`flex h-8 items-center gap-1.5 px-3 text-xs font-black text-white transition ${loading || tenantLoading ? "bg-slate-400 cursor-not-allowed" : "bg-[#0B3B2E] hover:bg-[#0A3127]"}`}
            >
              {loading ? <Spinner size="sm" /> : <FaSave />}
              {loading ? (isEditMode ? "Updating…" : "Saving…") : (isEditMode ? `Update ${termTenant}` : `Save ${termTenant}`)}
            </button>
          </div>
        </div>
      </div>

      {showInvoicePrompt && pendingInvoiceContext ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
          <div className="w-full max-w-sm border border-slate-300 bg-white shadow-xl overflow-hidden">
            {/* Header */}
            <div className={`flex items-start justify-between gap-3 ${MILIK_GREEN_BG} px-4 py-3`}>
              <div>
                <h2 className="text-sm font-black text-white tracking-tight">Post opening {termInvoice.toLowerCase()}?</h2>
                <p className="text-[11px] text-white/70 mt-0.5 leading-tight">
                  {pendingInvoiceContext.tenant?.name || formData.name}
                  {selectedUnitRecord?.unitNumber ? ` · ${termUnit} ${selectedUnitRecord.unitNumber}` : ""}
                  {(selectedPropertyRecord?.propertyName || selectedPropertyRecord?.name) ? ` · ${selectedPropertyRecord?.propertyName || selectedPropertyRecord?.name}` : ""}
                </p>
              </div>
              <button
                type="button"
                onClick={handleSkipInitialInvoicing}
                disabled={isCreatingInitialInvoices}
                className="text-white/60 hover:text-white transition mt-0.5 disabled:opacity-40"
              >
                <FaTimes size={13} />
              </button>
            </div>

            {/* Lease fee notice */}
            {pendingInvoiceContext?.leaseFeeAmount > 0 && (
              <div className="px-4 pt-3">
                <div className="border border-slate-200 bg-slate-50 px-2.5 py-1.5">
                  <p className="text-[11px] font-semibold text-slate-800">
                    {pendingInvoiceContext?.isLettingFee ? "Letting fee" : `${termLease} / Agreement fee`} already posted
                  </p>
                  <p className="text-[10px] text-slate-600 mt-0.5">
                    KES {Number(pendingInvoiceContext.leaseFeeAmount).toLocaleString()} was invoiced automatically when the tenant was saved.
                  </p>
                </div>
              </div>
            )}

            {/* Items */}
            <div className="px-4 pt-3 pb-1 divide-y divide-slate-100">
              {pendingInvoiceContext.items.map((item) => {
                const checked = checkedInvoiceItems.has(item.key);
                return (
                  <label key={item.key} className={`flex items-center gap-3 py-2.5 cursor-pointer select-none ${checked ? "" : "opacity-50"}`}>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => {
                        setCheckedInvoiceItems((prev) => {
                          const next = new Set(prev);
                          e.target.checked ? next.add(item.key) : next.delete(item.key);
                          return next;
                        });
                      }}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-[#0B3B2E] focus:ring-[#0B3B2E]/30 flex-shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <p className="text-xs font-semibold text-slate-800">{item.title}</p>
                        {item.isProrated && (
                          <span className="rounded bg-amber-100 px-1 py-0.5 text-[9px] font-bold uppercase tracking-wide text-amber-700">Prorated</span>
                        )}
                      </div>
                      <p className="text-[10px] text-slate-400 mt-0.5 truncate">{item.detail}</p>
                    </div>
                    <p className={`text-xs font-bold whitespace-nowrap tabular-nums ${checked ? "text-slate-900" : "text-slate-400 line-through"}`}>
                      KES {Number(item.amount || 0).toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </p>
                  </label>
                );
              })}
              <div className="flex items-center justify-between py-2.5">
                <p className="text-[11px] font-black uppercase tracking-wide text-slate-600">Total to post</p>
                <p className="text-sm font-black text-[#0B3B2E] tabular-nums">
                  KES {pendingInvoiceContext.items
                    .filter((i) => checkedInvoiceItems.has(i.key))
                    .reduce((s, i) => s + Number(i.amount || 0), 0)
                    .toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </p>
              </div>
            </div>

            {/* Footer */}
            <div className="flex items-center justify-end gap-2 border-t border-slate-100 bg-slate-50 px-4 py-3">
              <button
                type="button"
                onClick={handleSkipInitialInvoicing}
                disabled={isCreatingInitialInvoices}
                className="h-8 px-3 border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-100 disabled:opacity-60 transition"
              >
                Skip for now
              </button>
              <button
                type="button"
                onClick={handleConfirmInitialInvoicing}
                disabled={isCreatingInitialInvoices}
                className={`h-8 px-4 text-white text-xs font-black flex items-center gap-1.5 transition-colors ${
                  isCreatingInitialInvoices ? "bg-slate-400 cursor-not-allowed" : `${MILIK_ORANGE_BG} ${MILIK_ORANGE_BG_HOVER}`
                }`}
              >
                {isCreatingInitialInvoices ? <><Spinner size="sm" /> Creating…</> : <><FaSave size={10} /> Continue &amp; {termInvoice}</>}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </DashboardLayout>
  );
};

export default AddTenant;