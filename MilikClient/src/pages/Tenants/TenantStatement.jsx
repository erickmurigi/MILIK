import React, { useCallback, useState, useEffect, useMemo } from "react";
import { fmtDate } from "../../utils/dates";
import { useTerms } from "../../hooks/useTerm";
import StatementLedgerTab from "../../components/common/StatementLedgerTab";
import { useTabState } from "../../hooks/useTabState";
import { useEntityCache } from "../../hooks/useEntityCache";
import { useParams, useNavigate, useLocation } from "react-router-dom";
import { useDispatch, useSelector } from "react-redux";
import { getTenantName, getUnitLabel } from "../../utils/tenantUtils";
import {
  formatStatementLongPeriod,
  cleanStatementPart,
  uniqueStatementParts,
  extractUtilityNamesFromInvoice,
  getInvoiceCategoryLabel,
  buildInvoiceNarration,
} from "../../utils/invoiceNarrationUtils";
import { safeId } from "../../utils/idUtils";
import { isActiveReceipt } from "../../utils/receiptUtils";
import {
  selectCurrentCompany,
  selectAllLeases,
  selectAllUnits,
  selectAllProperties,
} from "../../redux/selectors";
import { getUnits } from "../../redux/unitRedux";
import { getProperties } from "../../redux/propertyRedux";
import { getLeasesSuccess } from "../../redux/leasesRedux";
import {
  getLeases,
  getUtilities,
  getTenantStatementBundle,
  updateLease,
  updateLeaseReviews,
  sendCommunicationMessage,
} from "../../redux/apiCalls";
import { deleteTenantInvoicesBatch } from "../../redux/invoiceApi";
import DashboardLayout from "../../components/Layout/DashboardLayout";
import SingleBookingModal from "./SingleBookingModal";
import AppSelect from "../../components/common/AppSelect";
import { toast } from "react-toastify";
import { fetchCompanySettings, selectCompanySettings } from "../../redux/companySettingsRedux";
import { normalizeCompanyTaxConfig } from "./invoiceTaxUtils";
import { printDocument, printTabularList, formatMoney as formatPrintMoney, formatDate as formatPrintDate } from "../../utils/printKit";
import {
  FaArrowLeft,
  FaDownload,
  FaPrint,
  FaChartLine,
  FaFileInvoiceDollar,
  FaCalendarAlt,
  FaUser,
  FaMoneyBillWave,
  FaChartBar,
  FaCog,
  FaPlus,
  FaEdit,
  FaTrash,
  FaCheck,
  FaTimes,
  FaLink,
  FaSms,
  FaArrowUp,
  FaArrowDown,
  FaLock,
  FaSearch,
  FaEnvelope,
  FaBan,
  FaSnowflake,
  FaSun,
  FaSync,
} from "react-icons/fa";

const MILIK_GREEN = "bg-[#165946]";
const DEFAULT_SCHEDULE_MONTHS = 12;

const computeNewRent = (current, type, value, direction = "increase") => {
  const v = Number(value) || 0;
  if (type === "fixed_rent") return Math.max(0, Math.round(v));
  const sign = direction === "decrease" ? -1 : 1;
  if (type === "percentage") return Math.max(0, Math.round(current * (1 + sign * v / 100)));
  return Math.max(0, Math.round(current + sign * v));
};

const computeNextDate = (dateStr, frequency) => {
  const d = new Date(dateStr);
  if (frequency === "quarterly") d.setMonth(d.getMonth() + 3);
  else if (frequency === "biannual") d.setMonth(d.getMonth() + 6);
  else d.setFullYear(d.getFullYear() + 1);
  return d.toISOString().slice(0, 10);
};

const formatFrequency = (frequency) => {
  if (frequency === "biannual") return "Bi-Annual";
  if (frequency === "quarterly") return "Quarterly";
  if (frequency === "once") return "One-Off";
  return "Yearly";
};

const fmtMoney = (n) => `KES ${Number(n || 0).toLocaleString()}`;

const reviewInputCls = "h-7 w-full border border-slate-300 bg-white px-2.5 text-sm text-slate-900 placeholder:text-slate-500 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20";
const reviewLabelCls = "mb-1 block text-xs font-bold text-slate-900";

const formatPeriodLabel = (dateValue) => {
  const dt = new Date(dateValue);
  if (Number.isNaN(dt.getTime())) return "-";
  return dt.toLocaleDateString("en-US", { month: "short", year: "2-digit" });
};

const buildPeriodKey = (year, month) => `${year}-${String(Number(month) + 1).padStart(2, "0")}`;

const normalizeBillingPeriodKey = (value = "") =>
  String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .replace(/_+/g, "_");

const BILLING_PERIOD_ALIASES = {
  monthly: "monthly",
  quarter: "quarterly",
  quarterly: "quarterly",
  annually: "annual",
  annual: "annual",
  yearly: "annual",
  semi_annual: "semi_annual",
  semiannual: "semi_annual",
  semi_annually: "semi_annual",
  biannual: "semi_annual",
  bi_annually: "semi_annual",
  bi_monthly: "bi_monthly",
  bimonthly: "bi_monthly",
};

const canonicalBillingPeriodKey = (value = "") => {
  const normalized = normalizeBillingPeriodKey(value);
  return BILLING_PERIOD_ALIASES[normalized] || normalized || "monthly";
};

const normalizeBillingPeriods = (settings = null) => {
  const source = Array.isArray(settings?.billingPeriods) ? settings.billingPeriods : [];
  const normalized = source
    .filter((item) => item?.isActive !== false)
    .map((item) => ({
      key: canonicalBillingPeriodKey(item?.key || item?.name || "monthly"),
      name: String(item?.name || "Billing Period").trim() || "Billing Period",
      durationInMonths: Math.max(1, Number(item?.durationInMonths || 1)),
    }))
    .filter((item, index, arr) => item.key && arr.findIndex((entry) => entry.key === item.key) === index);

  return normalized.length > 0 ? normalized : [{ key: "monthly", name: "Monthly", durationInMonths: 1 }];
};

const addMonthsPreservingDay = (dateValue, monthsToAdd = 1) => {
  const date = new Date(dateValue);
  if (Number.isNaN(date.getTime())) return null;
  const originalDay = date.getDate();
  const next = new Date(date.getFullYear(), date.getMonth() + Number(monthsToAdd || 0), 1);
  const maxDay = new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate();
  next.setDate(Math.min(originalDay, maxDay));
  next.setHours(date.getHours(), date.getMinutes(), date.getSeconds(), date.getMilliseconds());
  return next;
};

const buildScheduleLabel = ({ startDate, endDate, billingPeriod }) => {
  const start = new Date(startDate);
  const end = new Date(endDate);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return "-";
  if (Number(billingPeriod?.durationInMonths || 1) <= 1) {
    return start.toLocaleDateString("en-US", { month: "short", year: "2-digit" });
  }
  return `${start.toLocaleDateString("en-US", { month: "short", year: "2-digit" })} - ${end.toLocaleDateString("en-US", { month: "short", year: "2-digit" })}`;
};

const buildSchedulePeriodKey = ({ startDate, billingPeriodKey = "monthly" }) => {
  const dt = new Date(startDate);
  if (Number.isNaN(dt.getTime())) return `monthly:${new Date().toISOString()}`;
  return `${canonicalBillingPeriodKey(billingPeriodKey)}:${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
};

const formatInputDate = (value) => {
  if (!value) return "";
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return "";
  const year = dt.getFullYear();
  const month = String(dt.getMonth() + 1).padStart(2, "0");
  const day = String(dt.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

const formatDisplayDate = (value) => {
  if (!value) return "-";
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return "-";
  return `${String(dt.getDate()).padStart(2, "0")}/${String(dt.getMonth() + 1).padStart(2, "0")}/${dt.getFullYear()}`;
};

const round2 = (value) => Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;


const getReceiptAllocationRows = (payment) =>
  Array.isArray(payment?.allocations) ? payment.allocations : [];

const getReceiptAllocationLabel = (row = {}) => {
  const priority = String(row?.priorityGroup || "").toLowerCase();
  if (priority === "utility") {
    const utilityType = String(row?.utilityType || "").trim();
    return utilityType ? `Utility · ${utilityType}` : "Utility";
  }
  if (priority === "deposit") return "Deposit";
  if (priority === "late_penalty") return "Late Penalty";
  if (priority === "debit_note") return "Debit Note";
  if (priority === "rent") return "Rent";
  return row?.category || "Other";
};


// Builds a human-readable description for a credit/debit note statement row.
// Priority: specific utility name → category label → stored description → fallback.
const buildNoteDescription = (note, isCredit) => {
  const noteNum = note.noteNumber || note.invoiceNumber || "";
  const category = String(note.category || "").toUpperCase();
  const storedDesc = cleanStatementPart(note.description || "");
  const sourceRef = note.sourceInvoiceNumber ? ` (against ${note.sourceInvoiceNumber})` : "";

  if (category === "UTILITY_CHARGE") {
    const utilityNames = extractUtilityNamesFromInvoice(note);
    const utilityLabel = utilityNames.length > 0
      ? uniqueStatementParts(utilityNames.map((u) => u.charAt(0).toUpperCase() + u.slice(1).toLowerCase())).slice(0, 2).join(" & ")
      : "Utility";
    const typeWord = isCredit ? "Credit" : "Charge";
    return cleanStatementPart(`${utilityLabel} ${typeWord} – ${noteNum}${sourceRef}`);
  }

  if (category === "RENT_CHARGE") {
    return cleanStatementPart(`${isCredit ? "Rent Credit" : "Rent Charge"} – ${noteNum}${sourceRef}`);
  }

  if (category === "DEPOSIT_CHARGE") {
    return cleanStatementPart(`${isCredit ? "Deposit Refund" : "Deposit Charge"} – ${noteNum}${sourceRef}`);
  }

  if (category === "LATE_PENALTY_CHARGE") {
    return cleanStatementPart(`${isCredit ? "Penalty Credit" : "Late Penalty"} – ${noteNum}${sourceRef}`);
  }

  // OTHER_CHARGE: use stored description if it's not just the generic "Debit/Credit Note DNXXXXX"
  const isGenericDesc = /^(debit|credit)\s+note\s*/i.test(storedDesc);
  if (storedDesc && !isGenericDesc) {
    return cleanStatementPart(`${storedDesc}${noteNum ? ` – ${noteNum}` : ""}${sourceRef}`);
  }

  return cleanStatementPart(`${isCredit ? "Credit Note" : "Debit Note"} ${noteNum}${sourceRef}`);
};

const buildTenantStatementReceiptDescription = (payment = {}, invoiceMap = new Map()) => {
  const reference = cleanStatementPart(payment?.referenceNumber || "");
  const allocationRows = getReceiptAllocationRows(payment);
  const parts = [];

  allocationRows.forEach((row) => {
    const invoiceId = String(row?.invoice || row?.invoiceId || "");
    const invoice = invoiceMap.get(invoiceId) || null;
    const period = formatStatementLongPeriod(
      invoice?.invoiceDate || invoice?.createdAt || row?.invoiceDate || payment?.paymentDate || payment?.createdAt
    );
    const rawLabel = cleanStatementPart(getReceiptAllocationLabel(row));
    const label = rawLabel.replace(/\s*·\s*/g, " ");

    if (label && period) {
      parts.push(`${label} ${period}`);
    } else if (label) {
      parts.push(label);
    }
  });

  const uniqueParts = uniqueStatementParts(parts);
  const hasUnapplied = Number(payment?.allocationSummary?.unapplied || 0) > 0;
  if (hasUnapplied) {
    uniqueParts.push("Unapplied Credit");
  }

  const allocationText = uniqueParts.length > 0 ? ` – ${uniqueParts.join(" + ")}` : "";
  const referenceText = reference ? ` – Ref: ${reference}` : "";

  return cleanStatementPart(`Payment Received${allocationText}${referenceText}`) || "Payment Received";
};

const TenantStatement = () => {
  const { id: tenantId } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const dispatch = useDispatch();

  const initialRequestedTab = String(location.state?.initialTab || "statement").trim().toLowerCase();
  const [activeTab, setActiveTab] = useTabState(
    `${location.pathname}:activeTab`,
    ["statement", "billing", "reviews"].includes(initialRequestedTab) ? initialRequestedTab : "statement"
  );
  // Which of a multi-unit tenant's several leases Billing Schedule / Rent Reviews /
  // the header badge operate on. Empty string = no explicit pick yet, falls back to
  // the auto-picked "best" lease (see tenantLease below) — single-unit tenants never
  // see a selector and this stays unused.
  const [selectedLeaseId, setSelectedLeaseId] = useTabState(`${location.pathname}:selectedLeaseId`, "");
  // Lifted filter state — shared between the statement tab view and print/PDF.
  const [stmtFrom,       setStmtFrom]       = useTabState(`${location.pathname}:stmtFrom`, "2000-01-01");
  const [stmtTo,         setStmtTo]         = useTabState(`${location.pathname}:stmtTo`, () => formatInputDate(new Date()));
  const [stmtTypeFilter, setStmtTypeFilter] = useTabState(`${location.pathname}:stmtTypeFilter`, "ALL");
  const [reviewFormOpen, setReviewFormOpen] = useState(false);
  const [allocationTraceTarget, setAllocationTraceTarget] = useState(null);
  const [editingReviewId, setEditingReviewId] = useState(null);
  const [reviewRecords, setReviewRecords] = useState([]);
  const [reviewSaving, setReviewSaving] = useState(false);
  const [reviewForm, setReviewForm] = useState({
    reviewType: "escalation",
    type: "percentage",
    direction: "increase",
    value: 5,
    frequency: "yearly",
    effectiveDate: new Date().toISOString().split("T")[0],
    note: "",
  });
  const [pendingNoticeReview, setPendingNoticeReview] = useState(null);
  const [sendingNotice, setSendingNotice] = useState(false);
  const [sendingStatementSms, setSendingStatementSms] = useState(false);
  const [sendingStatementEmail, setSendingStatementEmail] = useState(false);
  const [selectedSchedules, setSelectedSchedules] = useState([]);
  const [showDeleteScheduleModal, setShowDeleteScheduleModal] = useState(false);
  const [showFreezeScheduleModal, setShowFreezeScheduleModal] = useState(false);
  const [showEditScheduleModal, setShowEditScheduleModal] = useState(false);
  const [localBillingScheduleAdjustments, setLocalBillingScheduleAdjustments] = useState([]);
  const [editingSchedule, setEditingSchedule] = useState(null);
  const [savingScheduleAction, setSavingScheduleAction] = useState(false);
  const [scheduleForm, setScheduleForm] = useState({
    from: "",
    to: "",
    rent: "",
    utility: "",
  });
  const [showInvoiceModal, setShowInvoiceModal] = useState(false);
  const [selectedSchedulePeriod, setSelectedSchedulePeriod] = useState(null);
  const [invoiceRefresh, setInvoiceRefresh] = useState(0);
  const [tenantInvoices, setTenantInvoices] = useState([]);
  const [tenantInvoiceNotes, setTenantInvoiceNotes] = useState([]);
  const [depositPosition, setDepositPosition] = useState(null);
  const [scheduleDefinedPeriod, setScheduleDefinedPeriod] = useState("custom");
  const [scheduleFilterFrom, setScheduleFilterFrom] = useState("");
  const [scheduleFilterTo, setScheduleFilterTo] = useState("");
  const [scheduleSearchText, setScheduleSearchText] = useState("");
  const [scheduleExtensionMonths, setScheduleExtensionMonths] = useState(0);
  const companyTaxConfig = useSelector(selectCompanySettings);

  const currentCompany = useSelector(selectCurrentCompany);
  const { tenant: termTenant, rent: termRent, landlord: termLandlord, unit: termUnit } = useTerms("tenant", "rent", "landlord", "unit");
  const { propertiesLoaded, unitsLoaded, utilitiesLoaded } = useEntityCache(currentCompany?._id);
  const [tenantData, setTenantData] = useState(null);
  const [tenantLoading, setTenantLoading] = useState(true);
  const leasesFromStore = useSelector(selectAllLeases);
  const [tenantPayments, setTenantPayments] = useState([]);
  const unitsFromStore = useSelector(selectAllUnits);
  const propertiesFromStore = useSelector(selectAllProperties);
  const normalizedTaxConfig = useMemo(
    () => normalizeCompanyTaxConfig(companyTaxConfig),
    [companyTaxConfig]
  );

  const tenant = tenantData;

  useEffect(() => {
    const requestedTab = String(location.state?.initialTab || "").trim().toLowerCase();
    const allowedTabs = ["statement", "billing", "reviews"];

    if (requestedTab && allowedTabs.includes(requestedTab)) {
      setActiveTab(requestedTab);
    }

    if (requestedTab === "reviews" && location.state?.openReviewForm) {
      setReviewFormOpen(true);
    }
  // location.state is a new object reference on every navigation — only key and tenantId are stable identifiers
  }, [tenantId, location.key]); // eslint-disable-line react-hooks/exhaustive-deps

  const tenantUnitRecord = useMemo(() => {
    const unitId = tenant?.unit?._id || tenant?.unit || null;
    return unitsFromStore.find((unit) => String(unit?._id || "") === String(unitId || "")) || null;
  }, [tenant, unitsFromStore]);

  const tenantDepositAmount = useMemo(() => {
    return Number(tenant?.depositAmount ?? tenantUnitRecord?.deposit ?? tenant?.unit?.deposit ?? 0);
  }, [tenant, tenantUnitRecord]);

  const tenantDepositHolder = useMemo(() => {
    if (tenant?.depositHeldBy) return tenant.depositHeldBy;
    const propertyHeldBy = tenantUnitRecord?.property?.depositHeldBy;
    return propertyHeldBy === "landlord" ? termLandlord : "Management Company";
  }, [tenant, tenantUnitRecord, termLandlord]);

  const activeDepositInvoices = useMemo(() => {
    return (tenantInvoices || []).filter((invoice) => {
      const invoiceTenantId = safeId(invoice?.tenant);
      const status = String(invoice?.status || "").toLowerCase();
      const category = String(invoice?.category || "").toUpperCase();
      return (
        invoiceTenantId === String(tenantId) &&
        category === "DEPOSIT_CHARGE" &&
        !["cancelled", "reversed"].includes(status)
      );
    });
  }, [tenantInvoices, tenantId]);

  const depositInvoiceSummary = activeDepositInvoices[0] || null;
  const hasActiveDepositInvoice = activeDepositInvoices.length > 0;

  const resolveTenantPropertyName = (targetTenant) => {
    if (!targetTenant) return "-";

    const directPropertyName =
      targetTenant?.unit?.property?.propertyName ||
      targetTenant?.property?.propertyName ||
      targetTenant?.propertyName;
    if (directPropertyName) return directPropertyName;

    const tenantUnitId = targetTenant?.unit?._id || targetTenant?.unit;
    const tenantUnitIdStr = tenantUnitId ? String(tenantUnitId) : "";
    const matchedUnit = unitsFromStore.find((unit) => String(unit?._id || "") === tenantUnitIdStr);
    const propertyIdFromUnit = matchedUnit?.property?._id || matchedUnit?.property;
    const propertyIdFromTenant = targetTenant?.property?._id || targetTenant?.property;
    const resolvedPropertyId = propertyIdFromUnit || propertyIdFromTenant;
    const resolvedPropertyIdStr = resolvedPropertyId ? String(resolvedPropertyId) : "";
    const matchedProperty = propertiesFromStore.find(
      (property) => String(property?._id || "") === resolvedPropertyIdStr
    );

    return (
      matchedUnit?.property?.propertyName ||
      matchedProperty?.propertyName ||
      matchedProperty?.name ||
      "-"
    );
  };

  const resolveTenantUnitNumber = (targetTenant) => {
    if (!targetTenant) return "-";

    const resolveLabel = (unitRef) => {
      if (!unitRef) return null;
      if (unitRef?.unitNumber) return unitRef.unitNumber;
      const id = String(unitRef?._id || unitRef || "");
      if (!id) return null;
      const matched = unitsFromStore.find((u) => String(u?._id || "") === id);
      return getUnitLabel(matched) || null;
    };

    const primaryLabel = resolveLabel(targetTenant?.unit);
    const additionalLabels = Array.isArray(targetTenant?.additionalUnits)
      ? targetTenant.additionalUnits.map(resolveLabel).filter(Boolean)
      : [];

    const labels = [primaryLabel, ...additionalLabels].filter(Boolean);
    return labels.length ? labels.join(", ") : "-";
  };

  // Every lease belonging to this tenant (one per occupied unit for a multi-unit
  // tenant), best-first: active > pending > draft > renewed > expired > terminated
  // > cancelled, then most-recently-started within a status tier.
  const tenantLeases = useMemo(() => {
    const tenantKey = safeId(tenantId);
    const tenantUnitKey = safeId(tenant?.unit?._id || tenant?.unit);
    const matches = (Array.isArray(leasesFromStore) ? leasesFromStore : []).filter((lease) => {
      const leaseTenantKey = safeId(lease?.tenant);
      const leaseUnitKey = safeId(lease?.unit);
      return (tenantKey && leaseTenantKey === tenantKey) || (tenantUnitKey && leaseUnitKey === tenantUnitKey);
    });

    const preferredStatuses = ["active", "pending_signature", "draft", "renewed", "expired", "terminated", "cancelled"];
    matches.sort((a, b) => {
      const statusRankA = preferredStatuses.indexOf(String(a?.status || "").toLowerCase());
      const statusRankB = preferredStatuses.indexOf(String(b?.status || "").toLowerCase());
      const normalizedRankA = statusRankA === -1 ? preferredStatuses.length : statusRankA;
      const normalizedRankB = statusRankB === -1 ? preferredStatuses.length : statusRankB;
      if (normalizedRankA !== normalizedRankB) return normalizedRankA - normalizedRankB;

      const startA = new Date(a?.startDate || a?.createdAt || 0).getTime();
      const startB = new Date(b?.startDate || b?.createdAt || 0).getTime();
      return startB - startA;
    });

    return matches;
  }, [leasesFromStore, tenantId, tenant?.unit]);

  // The lease every other computation/mutation on this page actually operates on —
  // whichever one is explicitly selected (multi-unit tenants only), falling back to
  // the best-ranked lease from tenantLeases above when nothing's selected yet, or the
  // selection no longer matches any of this tenant's leases (e.g. it was terminated
  // and dropped out of the list).
  const tenantLease = useMemo(() => {
    if (tenantLeases.length === 0) return null;
    const selected = selectedLeaseId
      ? tenantLeases.find((lease) => safeId(lease?._id) === safeId(selectedLeaseId))
      : null;
    return selected || tenantLeases[0];
  }, [tenantLeases, selectedLeaseId]);

  useEffect(() => {
    const rows = Array.isArray(tenantLease?.billingScheduleAdjustments)
      ? tenantLease.billingScheduleAdjustments
      : [];
    setLocalBillingScheduleAdjustments(rows);
  }, [tenantLease]);

  const billingScheduleAdjustmentsByPeriod = useMemo(() => {
    return (Array.isArray(localBillingScheduleAdjustments) ? localBillingScheduleAdjustments : []).reduce((acc, item) => {
      if (item?.periodKey) {
        acc[item.periodKey] = item;
      }
      return acc;
    }, {});
  }, [localBillingScheduleAdjustments]);

  useEffect(() => {
    const rows = Array.isArray(tenantLease?.rentReviewRecords) ? tenantLease.rentReviewRecords : [];
    setReviewRecords(rows);
  }, [tenantLease]);

  useEffect(() => {
    document.title = "MILIK";
  }, []);

  useEffect(() => {
    if (currentCompany?._id) dispatch(fetchCompanySettings(currentCompany._id));
  }, [currentCompany?._id, dispatch]);

  useEffect(() => {
    if (!currentCompany?._id) return;

    if (!unitsLoaded) dispatch(getUnits({ business: currentCompany._id }));
    if (!propertiesLoaded) dispatch(getProperties({ business: currentCompany._id }));
    if (!utilitiesLoaded) getUtilities(dispatch, currentCompany._id);

    getTenantStatementBundle(tenantId)
      .then((data) => {
        setTenantData(data.tenant || null);
        setTenantLoading(false);
        if (Array.isArray(data.leases)) {
          dispatch(getLeasesSuccess(data.leases));
        }
        setTenantPayments(data.receipts?.items ?? []);
        setTenantInvoices(Array.isArray(data.invoices) ? data.invoices : []);
        setTenantInvoiceNotes(Array.isArray(data.invoiceNotes) ? data.invoiceNotes : []);
        setDepositPosition(data.deposit || null);
      })
      .catch(() => { setTenantLoading(false); });
  }, [dispatch, currentCompany?._id, tenantId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!currentCompany?._id || !tenantId || invoiceRefresh === 0) return;
    // On subsequent refreshes (after invoice mutations), re-fetch invoices only
    const loadInvoices = async () => {
      try {
        const bundle = await getTenantStatementBundle(tenantId);
        setTenantInvoices(Array.isArray(bundle.invoices) ? bundle.invoices : []);
        setTenantInvoiceNotes(Array.isArray(bundle.invoiceNotes) ? bundle.invoiceNotes : []);
      } catch {
        // silent — stale data is preferable to crashing
      }
    };
    loadInvoices();
  }, [currentCompany?._id, tenantId, invoiceRefresh]);

  // Stable reference so child handlers that call this don't cause re-renders of memoized subtrees
  // unitId: scope matches to one unit's own invoices — required for the single-lease view,
  // since a multi-unit tenant's invoices often share the same periodKey across units (this
  // was previously unscoped and could match another unit's invoice to a different unit's
  // row). Pass undefined/null to intentionally match across every unit, which is what the
  // "All Units" combined view wants when cancelling every unit's invoice for a period.
  const getInvoicesForPeriod = useCallback((periodRow, categories = ["RENT_CHARGE", "UTILITY_CHARGE"], unitId = undefined) => {
    const allowedCategories = Array.isArray(categories)
      ? categories.map((category) => String(category || "").toUpperCase())
      : [];
    const scopedUnitId = unitId ? safeId(unitId) : null;

    return tenantInvoices.filter((invoice) => {
      const invoicePeriod = formatPeriodLabel(invoice?.invoiceDate || invoice?.createdAt);
      const status = String(invoice?.status || "").toLowerCase();
      const invoiceCategory = String(invoice?.category || "").toUpperCase();
      const metadataPeriodKey = String(invoice?.metadata?.periodKey || "").trim();
      const rowPeriodKey = String(periodRow?.periodKey || "").trim();

      return (
        !["cancelled", "reversed"].includes(status) &&
        (allowedCategories.length === 0 || allowedCategories.includes(invoiceCategory)) &&
        (!scopedUnitId || safeId(invoice?.unit?._id || invoice?.unit) === scopedUnitId) &&
        ((metadataPeriodKey && rowPeriodKey && metadataPeriodKey === rowPeriodKey) ||
          (!metadataPeriodKey && invoicePeriod === periodRow?.description))
      );
    });
  }, [tenantInvoices]);

  const validTenantInvoices = useMemo(() => {
    return tenantInvoices
      .filter((invoice) => {
        const invoiceTenantId = safeId(invoice?.tenant);
        const status = String(invoice?.status || "").toLowerCase();
        return invoiceTenantId === String(tenantId) && !["cancelled", "reversed"].includes(status);
      })
      .sort((a, b) => new Date(a.invoiceDate || a.createdAt) - new Date(b.invoiceDate || b.createdAt));
  }, [tenantInvoices, tenantId]);

  const activeTenantReceipts = useMemo(() => {
    return tenantPayments
      .filter((payment) => safeId(payment?.tenant) === String(tenantId) && isActiveReceipt(payment))
      .sort((a, b) => new Date(a.paymentDate || a.createdAt) - new Date(b.paymentDate || b.createdAt));
  }, [tenantPayments, tenantId]);

  const statementData = useMemo(() => {
    const transactions = [];
    let transactionId = 1;

    const invoiceMap = new Map(validTenantInvoices.map((invoice) => [safeId(invoice), invoice]));

    validTenantInvoices.forEach((invoice) => {
      // invoice.unit may be a populated object {_id, unitNumber, name} from the API
      // or a raw ObjectId string — handle both
      const unitLabel = invoice?.unit
        ? (typeof invoice.unit === "object"
            ? getUnitLabel(invoice.unit)
            : getUnitLabel(unitsFromStore.find((u) => String(u?._id || "") === String(invoice.unit))))
        : "";
      transactions.push({
        id: transactionId++,
        date: invoice.invoiceDate || invoice.createdAt,
        description: buildInvoiceNarration(invoice, unitLabel),
        type: "CHARGE",
        amount: Number(invoice.amount || 0),
        transactionCode: invoice.invoiceNumber || `INV-${transactionId}`,
        sourceKind: "invoice",
        sourceId: safeId(invoice),
      });
    });

    tenantInvoiceNotes
      .filter((note) => {
        const status = String(note?.status || "").toLowerCase();
        return (
          String(note?.tenant?._id || note?.tenant || "") === String(tenantId) &&
          !["cancelled", "reversed"].includes(status)
        );
      })
      .sort((a, b) => new Date(a.noteDate || a.invoiceDate || a.createdAt) - new Date(b.noteDate || b.invoiceDate || b.createdAt))
      .forEach((note) => {
        const isCredit = String(note?.noteType || note?.documentType || "").toUpperCase() === "CREDIT_NOTE";
        transactions.push({
          id: transactionId++,
          date: note.noteDate || note.invoiceDate || note.createdAt,
          description: buildNoteDescription(note, isCredit),
          type: isCredit ? "CREDIT_NOTE" : "DEBIT_NOTE",
          amount: isCredit ? -Math.abs(Number(note.amount || 0)) : Math.abs(Number(note.amount || 0)),
          transactionCode: note.noteNumber || note.invoiceNumber || `NT-${transactionId}`,
          sourceKind: "note",
          sourceId: safeId(note),
        });
      });

    activeTenantReceipts.forEach((payment) => {
      transactions.push({
        id: transactionId++,
        date: payment.paymentDate || payment.createdAt,
        description: buildTenantStatementReceiptDescription(payment, invoiceMap),
        type: "PAYMENT",
        amount: -(Number(payment.amount || 0)),
        transactionCode: payment.receiptNumber || payment.referenceNumber || `RCP-${transactionId}`,
        sourceKind: "receipt",
        sourceId: safeId(payment),
      });
    });

    transactions.sort((a, b) => new Date(a.date) - new Date(b.date));

    let runningBalance = 0;
    transactions.forEach((t) => {
      runningBalance += t.amount;
      t.balance = runningBalance;
    });

    let totalCharges = 0, totalCreditNotes = 0, totalPayments = 0;
    transactions.forEach((t) => {
      const abs = Math.abs(Number(t.amount || 0));
      if (t.type === "CHARGE" || t.type === "DEBIT_NOTE") totalCharges += abs;
      if (t.type === "CREDIT_NOTE") { totalCreditNotes += abs; totalPayments += abs; }
      if (t.type === "PAYMENT") totalPayments += abs;
    });
    const { totalAllocatedReceipts, unappliedCredits } = activeTenantReceipts.reduce((acc, receipt) => {
      const summary = receipt?.allocationSummary || {};
      const allocated = Number(summary?.rent || 0) + Number(summary?.utility || 0) + Number(summary?.deposit || 0) + Number(summary?.latePenalty || 0) + Number(summary?.debitNote || 0);
      const absAllocated = Math.abs(allocated);
      acc.totalAllocatedReceipts += absAllocated;
      const direct = summary?.unapplied;
      const derived = Math.max(0, Math.abs(Number(receipt?.amount || 0)) - absAllocated);
      acc.unappliedCredits += Math.abs(Number((direct ?? derived) || 0));
      return acc;
    }, { totalAllocatedReceipts: 0, unappliedCredits: 0 });
    const operationalOutstanding = round2(totalCharges - totalCreditNotes - totalAllocatedReceipts);
    const netPosition = round2(operationalOutstanding - unappliedCredits);

    return {
      transactions,
      totalCharges,
      totalPayments,
      totalCreditNotes: round2(totalCreditNotes),
      totalAllocatedReceipts: round2(totalAllocatedReceipts),
      unappliedCredits: round2(unappliedCredits),
      currentBalance: netPosition,
      operationalOutstanding,
      netPosition,
    };
  }, [validTenantInvoices, tenantInvoiceNotes, activeTenantReceipts, tenantId, tenant, unitsFromStore]);

  const allocationReceiptRows = useMemo(() => {
    return activeTenantReceipts.map((receipt) => {
      const allocations = getReceiptAllocationRows(receipt).map((row) => ({
        receiptId: safeId(receipt),
        receiptNumber: receipt?.receiptNumber || receipt?.referenceNumber || "-",
        receiptDate: receipt?.paymentDate || receipt?.createdAt || null,
        invoiceId: String(row?.invoice || row?.invoiceId || ""),
        invoiceNumber: row?.invoiceNumber || "-",
        label: getReceiptAllocationLabel(row),
        appliedAmount: round2(Math.abs(Number(row?.appliedAmount || 0))),
        afterOutstanding: round2(Math.abs(Number(row?.afterOutstanding || 0))),
      }));
      const allocatedAmount = round2(allocations.reduce((sum, row) => sum + Number(row?.appliedAmount || 0), 0));
      const unappliedAmount = round2(Math.max(0, Math.abs(Number(
        receipt?.allocationSummary?.unapplied ?? Math.abs(Number(receipt?.amount || 0)) - allocatedAmount
      ))));
      return {
        receiptId: safeId(receipt),
        receiptNumber: receipt?.receiptNumber || receipt?.referenceNumber || "-",
        paymentDate: receipt?.paymentDate || receipt?.createdAt || null,
        paymentType: receipt?.paymentType || "rent",
        amount: round2(Math.abs(Number(receipt?.amount || 0))),
        allocatedAmount,
        unappliedAmount,
        statusLabel: receipt?.isConfirmed ? "Confirmed" : "Pending",
        allocations,
      };
    });
  }, [activeTenantReceipts]);

  const appliedByInvoice = useMemo(() => {
    const map = new Map();
    allocationReceiptRows.forEach((receipt) => {
      receipt.allocations.forEach((row) => {
        if (!row.invoiceId) return;
        const current = map.get(row.invoiceId) || [];
        current.push(row);
        map.set(row.invoiceId, current);
      });
    });
    return map;
  }, [allocationReceiptRows]);

  const allocationTraceData = useMemo(() => {
    const buildRow = (doc, numField) => {
      const id = safeId(doc);
      const receiptApplications = (appliedByInvoice.get(id) || []).sort(
        (a, b) => new Date(a.receiptDate || 0) - new Date(b.receiptDate || 0)
      );
      return {
        invoiceId: id,
        invoiceNumber: doc?.[numField] || doc?.invoiceNumber || "-",
        invoiceDate: doc?.invoiceDate || doc?.noteDate || doc?.createdAt || null,
        categoryLabel: getInvoiceCategoryLabel(doc),
        amount: round2(Math.abs(Number(doc?.amount || 0))),
        appliedAmount: round2(receiptApplications.reduce((s, r) => s + Number(r?.appliedAmount || 0), 0)),
        outstandingAmount: round2(Math.max(0, Math.abs(Number(doc?.balance || doc?.amount || 0)))),
        receiptApplications,
      };
    };

    const invoiceRows = validTenantInvoices.map((inv) => buildRow(inv, "invoiceNumber"));
    const noteRows = tenantInvoiceNotes
      .filter((n) => !["cancelled", "reversed"].includes(String(n?.status || "").toLowerCase()))
      .map((n) => buildRow(n, "noteNumber"));
    const allRows = [...invoiceRows, ...noteRows];

    return {
      receipts: allocationReceiptRows,
      invoices: allRows,
      receiptMap: new Map(allocationReceiptRows.map((item) => [item.receiptId, item])),
      invoiceMap: new Map(allRows.map((item) => [item.invoiceId, item])),
      receiptCount: allocationReceiptRows.length,
      unappliedReceipts: allocationReceiptRows.filter((item) => item.unappliedAmount > 0),
      partiallyAllocatedReceipts: allocationReceiptRows.filter((item) => item.allocatedAmount > 0 || item.unappliedAmount > 0),
    };
  }, [allocationReceiptRows, appliedByInvoice, validTenantInvoices, tenantInvoiceNotes]);

  const selectedAllocationTrace = useMemo(() => {
    if (allocationTraceTarget?.kind === "receipt") {
      return allocationTraceData.receiptMap.get(String(allocationTraceTarget?.id || "")) || null;
    }
    if (allocationTraceTarget?.kind === "invoice") {
      return allocationTraceData.invoiceMap.get(String(allocationTraceTarget?.id || "")) || null;
    }
    return null;
  }, [allocationTraceTarget, allocationTraceData]);

  // useCallback: stable reference prevents re-computing allocationTracePanelJsx on every render
  const openReceiptAllocationWorkspace = useCallback((receiptId = "") => {
    const query = receiptId ? `?receipt=${encodeURIComponent(receiptId)}&mode=allocate` : "";
    const receipt = receiptId
      ? activeTenantReceipts.find((item) => safeId(item) === String(receiptId)) ||
        tenantPayments.find((item) => safeId(item) === String(receiptId)) ||
        null
      : null;
    const receiptNumber = String(receipt?.receiptNumber || receipt?.referenceNumber || "").trim();
    const tabTitle = receiptNumber ? `Allocate ${receiptNumber}` : "Receipts";

    navigate(`/receipts/${tenantId}${query}`, {
      state: { ...(location.state || {}), tabTitle },
    });
  }, [activeTenantReceipts, tenantPayments, navigate, tenantId, location.state]);

  // useMemo: this panel builds ~200 lines of JSX from already-memoized trace data.
  // Previously rebuilt on every render; now only recomputed when trace data or selection changes.
  const allocationTracePanelJsx = useMemo(() => {
    const receiptCount = allocationTraceData.receiptCount || 0;
    const unappliedCount = allocationTraceData.unappliedReceipts.length || 0;
    const hasSelection = Boolean(selectedAllocationTrace && allocationTraceTarget?.kind);

    return (
      <div className="mt-1 grid max-h-[20vh] flex-shrink-0 gap-px overflow-auto border border-slate-200 bg-slate-200 xl:grid-cols-[0.95fr_1.35fr]">
        <div className="bg-white">
          <div className="flex items-center justify-between border-b border-slate-200 px-3 py-1.5">
            <div>
              <p className="text-[8px] font-bold uppercase tracking-widest text-slate-400">Receipt Application Tracing</p>
              <p className="text-[11px] font-bold text-slate-800">Operational settlement view</p>
            </div>
          </div>
          <div className="space-y-1.5 px-3 py-1.5">
            <div className="grid grid-cols-2 gap-1.5">
              <div className="border border-slate-200 bg-slate-50 px-2 py-1">
                <p className="text-[8px] font-bold uppercase tracking-wider text-slate-400">Receipts in trace</p>
                <p className="text-xs font-black text-slate-900">{receiptCount}</p>
              </div>
              <div className="border border-amber-200 bg-amber-50 px-2 py-1">
                <p className="text-[8px] font-bold uppercase tracking-wider text-amber-600">Unapplied balance</p>
                <p className="text-xs font-black text-amber-700">{unappliedCount}</p>
              </div>
            </div>
            <div>
              <p className="text-[8px] font-bold uppercase tracking-wider text-slate-400">Quick trace</p>
              <div className="mt-1 space-y-1">
                {(allocationTraceData.partiallyAllocatedReceipts.length > 0
                  ? allocationTraceData.partiallyAllocatedReceipts
                  : allocationTraceData.receipts)
                  .slice(0, 6)
                  .map((receipt) => (
                    <button
                      key={receipt.receiptId}
                      type="button"
                      onClick={() => setAllocationTraceTarget({ kind: "receipt", id: receipt.receiptId })}
                      className={`flex w-full items-center justify-between border px-2 py-1 text-left transition ${
                        allocationTraceTarget?.kind === "receipt" && allocationTraceTarget?.id === receipt.receiptId
                          ? "border-orange-300 bg-orange-50"
                          : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50"
                      }`}
                    >
                      <div>
                        <p className="text-[11px] font-bold text-slate-900">{receipt.receiptNumber}</p>
                        <p className="text-[10px] text-slate-500">
                          {receipt.paymentDate ? new Date(receipt.paymentDate).toLocaleDateString() : "-"} · {receipt.paymentType}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="text-[11px] font-black text-slate-900">Ksh {receipt.amount.toLocaleString()}</p>
                        <p className="text-[10px] text-amber-700">Unapplied {receipt.unappliedAmount.toLocaleString()}</p>
                      </div>
                    </button>
                  ))}
              </div>
            </div>
          </div>
        </div>

        <div className="bg-white">
          <div className="flex items-center justify-between border-b border-slate-200 px-3 py-1.5">
            <div>
              <p className="text-[8px] font-bold uppercase tracking-widest text-slate-400">Trace detail</p>
              <p className="text-[11px] font-bold text-slate-800">
                {allocationTraceTarget?.kind === "invoice"
                  ? "Invoice settlement trace"
                  : allocationTraceTarget?.kind === "receipt"
                  ? "Receipt application trace"
                  : "Choose a receipt or charge row"}
              </p>
            </div>
            <button
              type="button"
              onClick={() => openReceiptAllocationWorkspace(allocationTraceTarget?.kind === "receipt" ? allocationTraceTarget?.id : "")}
              className="inline-flex items-center gap-1 bg-[#0B3B2E] px-2 py-1 text-[10px] font-bold text-white hover:bg-[#0A3127]"
            >
              <FaLink size={10} />
              {allocationTraceTarget?.kind === "receipt" ? "Manage this receipt" : "Open receipts workspace"}
            </button>
          </div>
          <div className="px-3 py-1.5">
            {!hasSelection && (
              <div className="border border-dashed border-slate-200 bg-slate-50 px-3 py-4 text-center">
                <p className="text-[11px] font-semibold text-slate-600">Select a receipt from the trace list or click Trace in the transaction table.</p>
                <p className="mt-1 text-[10px] text-slate-400">This page stays read-heavy. Allocation editing still happens safely from the Receipts page.</p>
              </div>
            )}

            {hasSelection && allocationTraceTarget?.kind === "receipt" && selectedAllocationTrace && (
              <div className="space-y-1.5">
                <div className="grid gap-1.5 md:grid-cols-3">
                  <div className="border border-slate-200 bg-slate-50 px-2 py-1">
                    <p className="text-[8px] font-bold uppercase tracking-wider text-slate-400">Receipt</p>
                    <p className="text-[11px] font-black text-slate-900">{selectedAllocationTrace.receiptNumber}</p>
                    <p className="text-[10px] text-slate-500">{selectedAllocationTrace.paymentDate ? new Date(selectedAllocationTrace.paymentDate).toLocaleDateString() : "-"}</p>
                  </div>
                  <div className="border border-slate-200 bg-slate-50 px-2 py-1">
                    <p className="text-[8px] font-bold uppercase tracking-wider text-slate-400">Allocated</p>
                    <p className="text-[11px] font-black text-green-700">Ksh {selectedAllocationTrace.allocatedAmount.toLocaleString()}</p>
                    <p className="text-[10px] text-slate-400">Operational application</p>
                  </div>
                  <div className="border border-slate-200 bg-slate-50 px-2 py-1">
                    <p className="text-[8px] font-bold uppercase tracking-wider text-slate-400">Unapplied</p>
                    <p className="text-[11px] font-black text-amber-700">Ksh {selectedAllocationTrace.unappliedAmount.toLocaleString()}</p>
                    <p className="text-[10px] text-slate-400">{selectedAllocationTrace.unappliedAmount > 0 ? "Locked if already posted" : "Fully applied"}</p>
                  </div>
                </div>

                {selectedAllocationTrace.allocations.length === 0 ? (
                  <div className="border border-dashed border-slate-200 bg-slate-50 px-3 py-3 text-center text-[10px] text-slate-500">
                    No invoice allocations recorded for this receipt yet.
                  </div>
                ) : (
                  <div className="overflow-hidden border border-slate-200">
                    <table className="w-full border-collapse text-[10px]">
                      <thead className="bg-[#0B3B2E] text-white">
                        <tr>
                          <th className="border-r border-white/10 px-2 py-1 text-left font-bold">Invoice</th>
                          <th className="border-r border-white/10 px-2 py-1 text-left font-bold">Charge</th>
                          <th className="border-r border-white/10 px-2 py-1 text-right font-bold">Applied</th>
                          <th className="px-2 py-1 text-right font-bold">Invoice Balance</th>
                        </tr>
                      </thead>
                      <tbody>
                        {selectedAllocationTrace.allocations.map((row, i) => {
                          const resolvedNum = row.invoiceNumber !== "-"
                            ? row.invoiceNumber
                            : (allocationTraceData.invoiceMap.get(row.invoiceId)?.invoiceNumber || null);
                          const hasInvoice = Boolean(resolvedNum);
                          return (
                            <tr key={`${selectedAllocationTrace.receiptId}-${row.invoiceId}-${row.label}`} className={`border-b border-slate-100 ${i % 2 === 0 ? 'bg-white' : 'bg-slate-50/60'}`}>
                              <td className="border-r border-slate-100 px-2 py-1 font-semibold text-slate-900">
                                {hasInvoice ? resolvedNum : <span className="text-slate-300">—</span>}
                              </td>
                              <td className="border-r border-slate-100 px-2 py-1 text-slate-500">{row.label}</td>
                              <td className="border-r border-slate-100 px-2 py-1 text-right font-bold text-green-700">Ksh {row.appliedAmount.toLocaleString()}</td>
                              <td className="px-2 py-1 text-right text-slate-600">
                                {hasInvoice ? `Ksh ${row.afterOutstanding.toLocaleString()}` : <span className="text-slate-300">—</span>}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {hasSelection && allocationTraceTarget?.kind === "invoice" && selectedAllocationTrace && (
              <div className="space-y-1.5">
                <div className="grid gap-1.5 md:grid-cols-3">
                  <div className="border border-slate-200 bg-slate-50 px-2 py-1">
                    <p className="text-[8px] font-bold uppercase tracking-wider text-slate-400">Invoice</p>
                    <p className="text-[11px] font-black text-slate-900">{selectedAllocationTrace.invoiceNumber}</p>
                    <p className="text-[10px] text-slate-500">{selectedAllocationTrace.categoryLabel}</p>
                  </div>
                  <div className="border border-slate-200 bg-slate-50 px-2 py-1">
                    <p className="text-[8px] font-bold uppercase tracking-wider text-slate-400">Applied by receipts</p>
                    <p className="text-[11px] font-black text-green-700">Ksh {selectedAllocationTrace.appliedAmount.toLocaleString()}</p>
                    <p className="text-[10px] text-slate-400">Operational settlement to date</p>
                  </div>
                  <div className="border border-slate-200 bg-slate-50 px-2 py-1">
                    <p className="text-[8px] font-bold uppercase tracking-wider text-slate-400">Outstanding</p>
                    <p className="text-[11px] font-black text-red-700">Ksh {selectedAllocationTrace.outstandingAmount.toLocaleString()}</p>
                    <p className="text-[10px] text-slate-400">Current invoice balance</p>
                  </div>
                </div>

                {selectedAllocationTrace.receiptApplications.length === 0 ? (
                  <div className="border border-dashed border-slate-200 bg-slate-50 px-3 py-3 text-center text-[10px] text-slate-500">
                    No receipt has been applied to this invoice yet.
                  </div>
                ) : (
                  <div className="overflow-hidden border border-slate-200">
                    <table className="w-full border-collapse text-[10px]">
                      <thead className="bg-[#0B3B2E] text-white">
                        <tr>
                          <th className="border-r border-white/10 px-2 py-1 text-left font-bold">Receipt</th>
                          <th className="border-r border-white/10 px-2 py-1 text-left font-bold">Date</th>
                          <th className="border-r border-white/10 px-2 py-1 text-left font-bold">Charge</th>
                          <th className="border-r border-white/10 px-2 py-1 text-right font-bold">Applied</th>
                          <th className="px-2 py-1 text-center font-bold">Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {selectedAllocationTrace.receiptApplications.map((row, i) => (
                          <tr key={`${selectedAllocationTrace.invoiceId}-${row.receiptId}-${row.appliedAmount}`} className={`border-b border-slate-100 ${i % 2 === 0 ? 'bg-white' : 'bg-slate-50/60'}`}>
                            <td className="border-r border-slate-100 px-2 py-1 font-semibold text-slate-900">{row.receiptNumber}</td>
                            <td className="border-r border-slate-100 px-2 py-1 text-slate-500">{row.receiptDate ? new Date(row.receiptDate).toLocaleDateString() : "-"}</td>
                            <td className="border-r border-slate-100 px-2 py-1 text-slate-500">{row.label}</td>
                            <td className="border-r border-slate-100 px-2 py-1 text-right font-bold text-green-700">Ksh {row.appliedAmount.toLocaleString()}</td>
                            <td className="px-2 py-1 text-center">
                              <button
                                type="button"
                                onClick={() => openReceiptAllocationWorkspace(row.receiptId)}
                                className="inline-flex items-center gap-1 border border-slate-300 px-1.5 py-0.5 text-[9px] font-bold text-slate-700 hover:bg-slate-100"
                              >
                                <FaLink size={8} />
                                Open
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allocationTraceData, allocationTraceTarget, selectedAllocationTrace, openReceiptAllocationWorkspace, setAllocationTraceTarget]);

  // Calendar day the tenancy ended (termination, or a terminated lease's end), as local midnight.
  // Read through local date parts so UTC-midnight and EAT-midnight stored values land on the same day.
  const tenancyEndedOn = useMemo(() => {
    const terminated = String(tenant?.status || "").toLowerCase() === "terminated";
    const leaseTerminated = String(tenantLease?.status || "").toLowerCase() === "terminated";
    const raw = tenant?.terminationDate
      || (terminated ? tenant?.moveOutDate : null)
      || (leaseTerminated ? tenantLease?.endDate || tenantLease?.terminatedAt : null);
    if (!raw) return null;
    const d = new Date(raw);
    return Number.isNaN(d.getTime()) ? null : new Date(d.getFullYear(), d.getMonth(), d.getDate());
  }, [tenant?.status, tenant?.terminationDate, tenant?.moveOutDate, tenantLease?.status, tenantLease?.terminatedAt, tenantLease?.endDate]);

  // Generates the full schedule-row list for one lease. Pulled out of the useMemo below so
  // the "All Units" combined view can run it once per lease (tenantLeases) and merge the
  // results, while the default single-lease view calls it with exactly the same arguments
  // it always used — no change in behavior for the existing single-unit/single-lease path.
  const buildScheduleRows = useCallback((lease, adjustmentsByPeriod) => {
    const baseRent = lease?.rentAmount || tenant?.rent || 0;
    const companyBillingPeriods = normalizeBillingPeriods(companyTaxConfig);

    let tenantUtilities = [];
    let serviceCharge = 0;
    let tenantUtilityNames = [];

    if (tenant?.utilities && tenant.utilities.length > 0) {
      tenantUtilities = tenant.utilities;
    } else if (tenant?.unit?.utilities && tenant.unit.utilities.length > 0) {
      tenantUtilities = tenant.unit.utilities;
    } else if (tenantUnitRecord?.utilities?.length > 0) {
      tenantUtilities = tenantUnitRecord.utilities;
    }

    if (tenantUtilities.length > 0) {
      tenantUtilities.forEach((util) => {
        const charge = parseFloat(util.unitCharge) || 0;
        // a nameless or uncharged utility line used to print "Unknown" under every period
        const utilityName = String(util.utilityLabel || util.utility || util.name || "").trim();
        if (util.isIncluded || charge <= 0) return;
        serviceCharge += charge;
        if (utilityName && !tenantUtilityNames.includes(utilityName)) {
          tenantUtilityNames.push(utilityName);
        }
      });
    }

    const scheduleData = [];
    const tenantName = getTenantName(tenant) || "N/A";
    const propertyName = resolveTenantPropertyName(tenant);

    let scheduleStartDate;
    let scheduleEndDate;

    // Open leases: show DEFAULT_SCHEDULE_MONTHS from today + any user-requested extension.
    const now = new Date();
    const openLeaseEnd = new Date(now);
    openLeaseEnd.setMonth(openLeaseEnd.getMonth() + DEFAULT_SCHEDULE_MONTHS + scheduleExtensionMonths);

    if (tenancyEndedOn) {
      // A terminated tenancy bills nothing from the termination date on. A past end date used to fall
      // through to "open lease", extending the schedule 12 months past today.
      scheduleStartDate = new Date(lease?.startDate || tenant?.moveInDate || now);
      scheduleEndDate = tenancyEndedOn;
    } else if (lease) {
      scheduleStartDate = new Date(lease.startDate);
      const leaseEnd = lease.endDate ? new Date(lease.endDate) : null;
      const leaseHasEnded = ["terminated", "cancelled"].includes(String(lease.status || "").toLowerCase());
      // A future-dated endDate on a still-active lease caps the schedule same as before. But a
      // lease that has ALREADY ended (released/terminated, e.g. via the tenant edit form's unit
      // release) must also stop there even though that date is now in the past — otherwise this
      // falls through to the open-ended 12-months-from-today branch and keeps generating phantom
      // future rows for a unit the tenant no longer holds, which never get invoiced and show up
      // as permanently "unbooked". And it caps to the 1st of the end month rather than the exact
      // day — a unit held for only a few days into its final month isn't billed for that stub
      // (same no-charge-for-the-move-out-month policy used elsewhere for terminated tenants), so
      // that month never shows up as an unbooked period at all instead of a few-day sliver.
      const leaseEndCap = leaseHasEnded && leaseEnd
        ? new Date(leaseEnd.getFullYear(), leaseEnd.getMonth(), 1)
        : leaseEnd;
      scheduleEndDate = leaseEndCap && (leaseHasEnded || leaseEndCap > now) ? leaseEndCap : openLeaseEnd;
    } else if (tenant) {
      scheduleStartDate = tenant.moveInDate ? new Date(tenant.moveInDate) : now;
      const moveOut = tenant.moveOutDate ? new Date(tenant.moveOutDate) : null;
      scheduleEndDate = (moveOut && moveOut > now) ? moveOut : openLeaseEnd;
    } else {
      scheduleStartDate = now;
      scheduleEndDate = openLeaseEnd;
    }

    const matchedUnit = tenantUnitRecord;
    const selectedBillingPeriodKey = canonicalBillingPeriodKey(
      lease?.billingPeriodKey ||
        tenant?.billingPeriodKey ||
        tenant?.billingFrequency ||
        tenant?.unit?.billingPeriodKey ||
        tenant?.unit?.billingFrequency ||
        matchedUnit?.billingPeriodKey ||
        matchedUnit?.billingFrequency ||
        "monthly"
    );
    const selectedBillingPeriod =
      companyBillingPeriods.find((item) => item.key === selectedBillingPeriodKey) ||
      companyBillingPeriods.find((item) => item.key === "monthly") ||
      { key: "monthly", name: "Monthly", durationInMonths: 1 };
    const paymentDueDay = Math.max(1, Math.min(28, Number(lease?.paymentDueDay || 5)));

    // Pre-group invoices by periodKey/description to avoid O(n_periods × n_invoices) inside the loop.
    // A multi-unit tenant's invoices all share the same tenant + often the same periodKey, so
    // this must also be scoped to the specific unit this lease is for — otherwise every unit's
    // row ends up showing every OTHER unit's invoices too (confirmed live: a tenant with 4 units
    // showed all 4 units' invoice numbers under each individual unit's period row).
    const SCHEDULE_CATEGORIES = new Set(["RENT_CHARGE", "UTILITY_CHARGE"]);
    const leaseUnitId = safeId(lease?.unit?._id || lease?.unit) || safeId(tenant?.unit?._id || tenant?.unit);
    const invoicesByPeriodKey = new Map();
    const invoicesByPeriodDesc = new Map();
    tenantInvoices.forEach(inv => {
      const status = String(inv?.status || "").toLowerCase();
      if (["cancelled", "reversed"].includes(status)) return;
      if (!SCHEDULE_CATEGORIES.has(String(inv?.category || "").toUpperCase())) return;
      if (leaseUnitId && safeId(inv?.unit?._id || inv?.unit) !== leaseUnitId) return;
      const metaKey = String(inv?.metadata?.periodKey || "").trim();
      if (metaKey) {
        if (!invoicesByPeriodKey.has(metaKey)) invoicesByPeriodKey.set(metaKey, []);
        invoicesByPeriodKey.get(metaKey).push(inv);
      } else {
        const desc = formatPeriodLabel(inv?.invoiceDate || inv?.createdAt);
        if (!invoicesByPeriodDesc.has(desc)) invoicesByPeriodDesc.set(desc, []);
        invoicesByPeriodDesc.get(desc).push(inv);
      }
    });

    let currentDate = new Date(scheduleStartDate);
    currentDate.setHours(0, 0, 0, 0);

    while (currentDate < scheduleEndDate) {
      const nextDate = addMonthsPreservingDay(currentDate, selectedBillingPeriod.durationInMonths) || new Date(scheduleEndDate);
      const periodEnd = new Date(Math.min(nextDate.getTime() - 1, scheduleEndDate.getTime()));
      const periodKey = buildSchedulePeriodKey({ startDate: currentDate, billingPeriodKey: selectedBillingPeriod.key });
      const adjustment = adjustmentsByPeriod[periodKey] || adjustmentsByPeriod[buildPeriodKey(currentDate.getFullYear(), currentDate.getMonth())] || null;

      if (adjustment?.status === "deleted") {
        currentDate = nextDate;
        continue;
      }

      const resolvedFromDate = adjustment?.fromDate || currentDate;
      const resolvedToDate = adjustment?.toDate || periodEnd;
      const scheduleDesc = buildScheduleLabel({ startDate: resolvedFromDate, endDate: resolvedToDate, billingPeriod: selectedBillingPeriod });
      const periodInvoices = invoicesByPeriodKey.has(periodKey)
        ? invoicesByPeriodKey.get(periodKey)
        : (invoicesByPeriodDesc.get(scheduleDesc) || []);
      const createdInvoiceNumber = periodInvoices
        .map((item) => item.invoiceNumber)
        .filter(Boolean)
        .join(", ");
      const hasCreatedInvoice = periodInvoices.length > 0;

      const resolvedRent = Number(adjustment?.rentAmount ?? baseRent * selectedBillingPeriod.durationInMonths);
      const resolvedUtility = Number(adjustment?.utilityAmount ?? serviceCharge * selectedBillingPeriod.durationInMonths);
      const resolvedUtilityNames =
        Array.isArray(adjustment?.utilityNames) && adjustment.utilityNames.length > 0
          ? adjustment.utilityNames
          : tenantUtilityNames;
      const isFrozen = adjustment?.status === "frozen";
      const dueDate = new Date(resolvedFromDate);
      dueDate.setDate(Math.min(paymentDueDay, new Date(dueDate.getFullYear(), dueDate.getMonth() + 1, 0).getDate()));
      dueDate.setHours(23, 59, 59, 999);

      scheduleData.push({
        from: formatDisplayDate(resolvedFromDate),
        to: formatDisplayDate(resolvedToDate),
        fromRaw: formatInputDate(resolvedFromDate),
        toRaw: formatInputDate(resolvedToDate),
        dueDateRaw: formatInputDate(dueDate),
        description: scheduleDesc,
        rent: resolvedRent,
        utility: resolvedUtility,
        utilityNames: resolvedUtilityNames.length > 0 ? resolvedUtilityNames : [],
        booked: hasCreatedInvoice ? "Yes" : "No",
        frozen: isFrozen ? "Yes" : "No",
        invoice: hasCreatedInvoice ? createdInvoiceNumber : "-",
        tenantName,
        propertyName,
        periodMonth: currentDate.getMonth(),
        periodYear: currentDate.getFullYear(),
        periodKey,
        billingPeriodKey: selectedBillingPeriod.key,
        billingPeriodLabel: selectedBillingPeriod.name,
        intervalMonths: selectedBillingPeriod.durationInMonths,
      });

      currentDate = nextDate;
    }

    return scheduleData;
  }, [tenant, tenantUnitRecord, tenantInvoices, companyTaxConfig, scheduleExtensionMonths, tenancyEndedOn]);

  const billingScheduleData = useMemo(
    () => buildScheduleRows(tenantLease, billingScheduleAdjustmentsByPeriod),
    [buildScheduleRows, tenantLease, billingScheduleAdjustmentsByPeriod]
  );

  // "All Units" combined view: runs the same per-lease generator for every lease this
  // tenant holds, then merges same-calendar-month rows together (summing rent/utility,
  // combining invoice numbers per unit). Read-only — row selection/booking/freeze/delete
  // stay scoped to a single real lease, picked via the dropdown, since a merged row can
  // span leases that don't share one invoice/freeze state.
  const isCombinedScheduleView = selectedLeaseId === "ALL_UNITS";
  const combinedBillingScheduleData = useMemo(() => {
    if (!isCombinedScheduleView || tenantLeases.length === 0) return [];

    const merged = new Map();
    tenantLeases.forEach((lease) => {
      const adjustmentsByPeriod = (Array.isArray(lease?.billingScheduleAdjustments) ? lease.billingScheduleAdjustments : [])
        .reduce((acc, item) => {
          if (item?.periodKey) acc[item.periodKey] = item;
          return acc;
        }, {});
      const rows = buildScheduleRows(lease, adjustmentsByPeriod);

      rows.forEach((row) => {
        const mergeKey = `${row.periodYear}-${row.periodMonth}`;
        if (!merged.has(mergeKey)) {
          merged.set(mergeKey, {
            ...row,
            rent: 0,
            utility: 0,
            utilityNames: [],
            invoiceParts: [],
            bookedCount: 0,
            frozenCount: 0,
            unitCount: 0,
          });
        }
        const acc = merged.get(mergeKey);
        acc.rent += row.rent;
        acc.utility += row.utility;
        row.utilityNames.forEach((name) => {
          if (!acc.utilityNames.includes(name)) acc.utilityNames.push(name);
        });
        if (row.invoice && row.invoice !== "-") {
          row.invoice.split(",").map((n) => n.trim()).filter(Boolean).forEach((num) => {
            if (!acc.invoiceParts.includes(num)) acc.invoiceParts.push(num);
          });
        }
        if (row.booked === "Yes") acc.bookedCount += 1;
        if (row.frozen === "Yes") acc.frozenCount += 1;
        acc.unitCount += 1;
      });
    });

    return Array.from(merged.values())
      .map((row) => ({
        ...row,
        booked: row.bookedCount === 0 ? "No" : row.bookedCount === row.unitCount ? "Yes" : "Partial",
        frozen: row.frozenCount === 0 ? "No" : row.frozenCount === row.unitCount ? "Yes" : "Partial",
        invoice: row.invoiceParts.length ? row.invoiceParts.join(", ") : "-",
      }))
      .sort((a, b) => (a.periodYear - b.periodYear) || (a.periodMonth - b.periodMonth));
  }, [isCombinedScheduleView, tenantLeases, buildScheduleRows]);

  const billingScheduleByKey = useMemo(() => {
    const source = isCombinedScheduleView ? combinedBillingScheduleData : billingScheduleData;
    return new Map((source || []).map((row) => [row.periodKey, row]));
  }, [isCombinedScheduleView, combinedBillingScheduleData, billingScheduleData]);

  const depositBillingOption = useMemo(() => {
    const selectedRows = selectedSchedules
      .map((key) => billingScheduleByKey.get(key))
      .filter(Boolean)
      .sort((a, b) => {
        const aTime = new Date(a.periodYear, a.periodMonth, 1).getTime();
        const bTime = new Date(b.periodYear, b.periodMonth, 1).getTime();
        return aTime - bTime;
      });

    const selectedPeriodLabel = selectedRows[0]?.description || "";

    if (tenantDepositAmount <= 0) {
      return {
        amount: 0,
        holder: tenantDepositHolder,
        enabled: false,
        recommended: false,
        selectedPeriodLabel,
        reason: "This tenant has no deposit amount configured.",
      };
    }

    if (hasActiveDepositInvoice) {
      return {
        amount: tenantDepositAmount,
        holder: tenantDepositHolder,
        enabled: false,
        recommended: false,
        selectedPeriodLabel,
        reason: `Deposit has already been billed${depositInvoiceSummary?.invoiceNumber ? ` on invoice ${depositInvoiceSummary.invoiceNumber}` : ""}.`,
      };
    }

    if (selectedRows.length === 0) {
      return {
        amount: tenantDepositAmount,
        holder: tenantDepositHolder,
        enabled: false,
        recommended: false,
        selectedPeriodLabel,
        reason: "Select a billing period first to bill the deposit from the tenant statement.",
      };
    }

    return {
      amount: tenantDepositAmount,
      holder: tenantDepositHolder,
      enabled: true,
      recommended: selectedRows.length === 1,
      selectedPeriodLabel,
      reason: "",
    };
  }, [
    selectedSchedules,
    billingScheduleByKey,
    tenantDepositAmount,
    tenantDepositHolder,
    hasActiveDepositInvoice,
    depositInvoiceSummary,
  ]);

  const filteredBillingScheduleData = useMemo(() => {
    const normalizedSearch = String(scheduleSearchText || "").trim().toLowerCase();
    const filterFrom = scheduleFilterFrom ? new Date(`${scheduleFilterFrom}T00:00:00`) : null;
    const filterTo   = scheduleFilterTo   ? new Date(`${scheduleFilterTo}T23:59:59`)   : null;
    const source = isCombinedScheduleView ? combinedBillingScheduleData : billingScheduleData;
    return (source || []).filter((row) => {
      const rowFrom = row?.fromRaw ? new Date(`${row.fromRaw}T00:00:00`) : null;
      const rowTo = row?.toRaw ? new Date(`${row.toRaw}T23:59:59`) : null;
      const fromOk = filterFrom ? (rowTo ? rowTo >= filterFrom : false) : true;
      const toOk   = filterTo   ? (rowFrom ? rowFrom <= filterTo : false) : true;
      const searchOk = !normalizedSearch
        ? true
        : [row.description, row.invoice, row.tenantName, row.propertyName, row.booked, row.frozen]
            .filter(Boolean)
            .some((value) => String(value).toLowerCase().includes(normalizedSearch));
      return fromOk && toOk && searchOk;
    });
  }, [isCombinedScheduleView, combinedBillingScheduleData, billingScheduleData, scheduleFilterFrom, scheduleFilterTo, scheduleSearchText]);

  const allFrozen = useMemo(
    () => selectedSchedules.length > 0 && selectedSchedules.every((key) => billingScheduleByKey.get(key)?.frozen === "Yes"),
    [selectedSchedules, billingScheduleByKey]
  );

  const hasOpenLease = useMemo(() => {
    if (tenancyEndedOn) return false;
    const now = new Date();
    const leaseEnd = tenantLease?.endDate ? new Date(tenantLease.endDate) : null;
    const moveOut  = tenant?.moveOutDate  ? new Date(tenant.moveOutDate)  : null;
    return !((leaseEnd && leaseEnd > now) || (moveOut && moveOut > now));
  }, [tenantLease?.endDate, tenant?.moveOutDate, tenancyEndedOn]);

  const scheduleFooter = useMemo(() => {
    let totRent = 0, totUtil = 0, bookedCount = 0;
    for (const r of filteredBillingScheduleData) {
      totRent += r.rent || 0;
      totUtil += r.utility || 0;
      if (r.booked === "Yes") bookedCount++;
    }
    return { totRent, totUtil, totTotal: totRent + totUtil, bookedCount };
  }, [filteredBillingScheduleData]);

  // useMemo: icons are React elements — recreating them on every render creates new object references
  // that force any React.memo'd child that receives this array to re-render unnecessarily.
  const tabs = useMemo(
    () => [
      { id: "statement", label: `${termTenant} Statement`, icon: <FaFileInvoiceDollar /> },
      { id: "billing", label: "Billing Schedule", icon: <FaCalendarAlt /> },
      { id: "reviews", label: `${termRent} Reviews / Escalations`, icon: <FaChartBar /> },
    ],
    [termTenant, termRent]
  );

  // The tenant's security deposit, accounted for separately from the running balance (it never was part
  // of what the tenant owes): collected, then each application, refund and landlord refund, down to what
  // is still held. Shared by the on-screen statement and the printout.
  const depositAccount = useMemo(() => {
    const d = depositPosition;
    if (!d || d.collected <= 0.009) return null;
    const lines = [{ key: "collected", label: "Deposit collected", amount: d.collected }];
    const applications = (tenantPayments || []).filter((p) => p?.paymentMethod === "deposit_applied" && !p?.isReversed && !p?.isCancelled);
    applications.forEach((p) => lines.push({ key: `a${p._id}`, date: p.paymentDate, label: `Applied to charges · ${p.receiptNumber || ""}`, amount: -Number(p.amount || 0) }));
    const appliedByReceipts = applications.reduce((sum, p) => sum + Number(p.amount || 0), 0);
    if (d.applied - appliedByReceipts > 0.009) lines.push({ key: "applied-other", label: "Applied to charges (credit notes)", amount: -(d.applied - appliedByReceipts) });
    (d.refunds || []).forEach((r) => lines.push({ key: `r${r._id || r.voucherNo}`, date: r.paidDate, label: `Refunded to ${termTenant.toLowerCase()} · ${r.voucherNo}`, amount: -Number(r.amount || 0) }));
    if (d.landlordRefunded > 0.009) lines.push({ key: "landlord", label: "Refunded by landlord directly", amount: -d.landlordRefunded });
    return {
      holder: String(tenantDepositHolder || "").toLowerCase() === "landlord" ? "Landlord" : "Manager",
      lines,
      held: d.available,
    };
  }, [depositPosition, tenantPayments, tenantDepositHolder, termTenant]);

  const depositAccountJsx = depositAccount && (
    <div className="border-t border-slate-200 bg-white px-3 py-2.5">
      <p className="mb-1 text-[10px] font-black uppercase tracking-widest text-[#0B3B2E]">
        Security Deposit <span className="font-semibold normal-case tracking-normal text-slate-500">· held by {depositAccount.holder}</span>
      </p>
      <table className="w-full max-w-2xl text-[11px]">
        <tbody>
          {depositAccount.lines.map((line) => (
            <tr key={line.key} className="border-b border-slate-100">
              <td className="w-28 py-1 text-slate-500">{line.date ? fmtDate(line.date) : ""}</td>
              <td className="py-1 text-slate-800">{line.label}</td>
              <td className={`py-1 text-right tabular-nums font-semibold ${line.amount < 0 ? "text-slate-700" : "text-[#0B3B2E]"}`}>
                {line.amount < 0 ? "−" : ""}KES {Math.abs(line.amount).toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </td>
            </tr>
          ))}
          <tr>
            <td />
            <td className="py-1 font-black uppercase tracking-wide text-[#0B3B2E]">Still held</td>
            <td className={`py-1 text-right tabular-nums font-black ${depositAccount.held > 0.009 ? "text-amber-700" : "text-emerald-700"}`}>
              KES {depositAccount.held.toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </td>
          </tr>
        </tbody>
      </table>
      <p className="mt-1 text-[10px] text-slate-500">The deposit is held separately — it is not part of the balance above.</p>
    </div>
  );

  const handlePrint = useCallback(() => {
    const tenantName = tenant?.tenantName || tenant?.name || 'Tenant';
    const unit = (() => {
      const all = [tenant?.unit, ...(Array.isArray(tenant?.additionalUnits) ? tenant.additionalUnits : [])]
        .map((u) => u?.unitNumber).filter(Boolean);
      return all.length ? all.join(", ") : "—";
    })();
    const property = tenant?.unit?.property?.propertyName || tenant?.property?.propertyName || '—';
    const allTxns = statementData?.transactions || [];
    const printStart = stmtFrom ? new Date(`${stmtFrom}T00:00:00`) : null;
    const printEnd = stmtTo ? new Date(`${stmtTo}T23:59:59`) : null;
    const printBbf = printStart
      ? allTxns.filter((t) => new Date(t.date) < printStart).reduce((sum, t) => sum + t.amount, 0)
      : 0;
    const hasPrintBbf = printStart !== null && allTxns.some((t) => new Date(t.date) < printStart);
    const txns = allTxns
      .filter((t) => {
        if (stmtTypeFilter !== 'ALL' && t.type !== stmtTypeFilter) return false;
        const d = new Date(t.date);
        const fromOk = printStart ? d >= printStart : true;
        const toOk = printEnd ? d <= printEnd : true;
        return fromOk && toOk;
      })
      .map((t) => ({ ...t, balance: t.balance + printBbf }));
    const printBcfBalance = txns.length > 0 ? txns[txns.length - 1].balance : hasPrintBbf ? printBbf : null;

    // Compute totals from the date-filtered txns only (not full statement history)
    let printCharges = 0, printPayments = 0;
    txns.forEach((t) => {
      const abs = Math.abs(Number(t.amount || 0));
      if (t.type === 'CHARGE' || t.type === 'DEBIT_NOTE') printCharges += abs;
      else if (t.type === 'PAYMENT' || t.type === 'CREDIT_NOTE') printPayments += abs;
    });
    const printOutstanding = Math.max(0, printCharges - printPayments);
    const printBalance = printBcfBalance ?? 0;

    const allPrintRows = [
      ...(hasPrintBbf ? [{ id: 'BBF', type: 'BBF', description: 'Balance Brought Forward', amount: printBbf, balance: printBbf }] : []),
      ...txns,
      ...(printBcfBalance !== null ? [{ id: 'BCF', type: 'BCF', description: 'Balance Carried Forward', amount: printBcfBalance, balance: printBcfBalance }] : []),
    ];
    const money = (v) => `Ksh ${formatPrintMoney(v, { decimals: 0 })}`;
    const balLabel = (v) => `Ksh ${formatPrintMoney(Math.abs(v || 0), { decimals: 0 })}${v < 0 ? " CR" : v > 0 ? " DR" : ""}`;
    const isDebitRow = (t) => t.type === "CHARGE" || t.type === "DEBIT_NOTE";
    const rows = allPrintRows.map((t) => (t.type === "BBF" || t.type === "BCF"
      ? { __subtotal: ["—", t.description, "", "", "", balLabel(t.balance)] }
      : t));
    const printed = printTabularList({
      title: "Tenant Statement",
      kicker: "Statement",
      subtitle: `${tenantName}  ·  ${unit} · ${property}  ·  Period: ${stmtFrom || "All"} to ${stmtTo || "All"}`,
      company: currentCompany,
      orientation: "portrait",
      summaryItems: [
        ["Charges", money(printCharges)],
        ["Payments", money(printPayments)],
        ["Outstanding", money(printOutstanding)],
        ["Balance", money(Math.abs(printBalance))],
      ],
      columns: [
        { label: "Date", value: (t) => formatPrintDate(t.date) },
        { label: "Description", value: (t) => t.description || "—" },
        { label: "Type", value: (t) => t.type },
        { label: "Code", value: (t) => t.transactionCode || "—" },
        { label: "Amount", align: "right", bold: true, tone: (t) => (isDebitRow(t) ? "neg" : "pos"), value: (t) => `${isDebitRow(t) ? "+" : "-"}${money(Math.abs(t.amount || 0))}` },
        { label: "Balance", align: "right", tone: (t) => (t.balance > 0 ? "neg" : t.balance < 0 ? "pos" : "muted"), value: (t) => money(t.balance || 0) },
      ],
      rows,
      totalsRow: ["", `${txns.length} transaction${txns.length !== 1 ? "s" : ""}`, "", "", "", ""],
      sections: depositAccount ? [{
        heading: `Security Deposit — held by ${depositAccount.holder}`,
        columns: [
          { label: "Date", value: (l) => (l.date ? formatPrintDate(l.date) : "") },
          { label: "Description", value: (l) => l.label },
          { label: "Amount", align: "right", value: (l) => `${l.amount < 0 ? "-" : ""}${money(Math.abs(l.amount))}` },
        ],
        rows: depositAccount.lines,
        totalsRow: ["", "Still held", money(depositAccount.held)],
      }] : [],
      notes: [
        "Computer-generated statement. DR = amount owed by the tenant, CR = credit in the tenant's favour.",
        ...(depositAccount ? ["The security deposit is held separately and is not part of the statement balance."] : []),
      ],
    });
    if (!printed) toast.error("Pop-up blocked — allow pop-ups for this site to print");
  }, [currentCompany, tenant, statementData, stmtFrom, stmtTo, stmtTypeFilter, depositAccount]);

  const handleDownload = () => {
    handlePrint();
  };

  const handleSendStatementSms = async () => {
    if (!tenant?.phone) {
      toast.warning("This tenant has no phone number on record.");
      return;
    }
    const name = tenant?.tenantName || tenant?.name || "Tenant";
    const companyName = currentCompany?.companyName || "Management";
    const dateStr = new Date().toLocaleDateString("en-KE", { day: "2-digit", month: "short", year: "numeric" });
    const charges = statementData?.totalCharges || 0;
    const paid = statementData?.totalPayments || 0;
    const outstanding = Math.abs(statementData?.operationalOutstanding || 0);
    const customBody = `Dear ${name}, your rent statement as at ${dateStr}: Charges KES ${charges.toLocaleString()}, Paid KES ${paid.toLocaleString()}, Outstanding KES ${outstanding.toLocaleString()}. Contact ${companyName} for queries.`;

    setSendingStatementSms(true);
    try {
      await sendCommunicationMessage(dispatch, {
        contextType: "tenant_bulk",
        channel: "sms",
        templateKey: "tenant_notice_sms",
        recordIds: [tenantId],
        customBody,
      });
      toast.success("Statement summary sent via SMS");
    } catch {
      toast.error("Failed to send SMS — please try again");
    } finally {
      setSendingStatementSms(false);
    }
  };

  const handleSendStatementEmail = async () => {
    if (!tenant?.email) {
      toast.warning("This tenant has no email address on record.");
      return;
    }
    const name = tenant?.tenantName || tenant?.name || "Tenant";
    const companyName = currentCompany?.companyName || "Management";
    const unitNo = resolveTenantUnitNumber(tenant);
    const property = resolveTenantPropertyName(tenant);
    const dateStr = new Date().toLocaleDateString("en-KE", { day: "2-digit", month: "long", year: "numeric" });
    const charges = statementData?.totalCharges || 0;
    const paid = statementData?.totalPayments || 0;
    const outstanding = Math.abs(statementData?.operationalOutstanding || 0);
    const credits = statementData?.unappliedCredits || 0;
    const rent = tenantLease?.rentAmount || tenant?.rent || 0;

    // Include up to the last 15 visible transactions
    const recentTxns = (statementData?.transactions || []).slice(-15);
    const txnBlock = recentTxns.length > 0
      ? [
          `RECENT TRANSACTIONS`,
          `${"─".repeat(52)}`,
          ...recentTxns.map((t) => {
            const d = new Date(t.date).toLocaleDateString("en-KE", { day: "2-digit", month: "short", year: "numeric" });
            const sign = ["CHARGE", "DEBIT_NOTE"].includes(t.type) ? "+" : "-";
            const desc = (t.description || "—").substring(0, 32).padEnd(33);
            return `${d}  ${desc}  ${sign}KES ${Math.abs(t.amount || 0).toLocaleString()}`;
          }),
        ]
      : [];

    const lines = [
      `Dear ${name},`,
      ``,
      `Please find below your rent account statement from ${companyName} as at ${dateStr}.`,
      ``,
      `Tenant : ${name}`,
      `Unit   : ${unitNo}  |  Property: ${property}`,
      ``,
      `ACCOUNT SUMMARY`,
      `${"─".repeat(52)}`,
      `Monthly ${termRent.padEnd(12)}: KES ${rent.toLocaleString()}`,
      `Total Charges    : KES ${charges.toLocaleString()}`,
      `Total Paid       : KES ${paid.toLocaleString()}`,
      `Outstanding      : KES ${outstanding.toLocaleString()}`,
      ...(credits > 0 ? [`Unapplied Credits: KES ${credits.toLocaleString()}`] : []),
      ``,
      ...txnBlock,
      ``,
      `For queries or to make payment, please contact us directly.`,
      ``,
      `Regards,`,
      companyName,
      currentCompany?.companyPhone || "",
      currentCompany?.companyEmail || "",
    ].filter((l) => l !== undefined);

    const customBody = lines.join("\n");

    setSendingStatementEmail(true);
    try {
      await sendCommunicationMessage(dispatch, {
        contextType: "tenant_bulk",
        channel: "email",
        templateKey: "tenant_notice_email",
        recordIds: [tenantId],
        customBody,
      });
      toast.success("Statement emailed to tenant successfully");
    } catch {
      toast.error("Failed to send email — please try again");
    } finally {
      setSendingStatementEmail(false);
    }
  };

  const renderStatement = () => (
    <StatementLedgerTab
      statementData={statementData}
      tenant={tenant}
      tenantLease={tenantLease}
      onOpenAllocationTrace={(target) => setAllocationTraceTarget(target)}
      onOpenReceiptWorkspace={(receiptId) => openReceiptAllocationWorkspace(receiptId ?? "")}
      allocationTracePanel={allocationTracePanelJsx}
      belowTable={depositAccountJsx}
      from={stmtFrom}
      to={stmtTo}
      typeFilter={stmtTypeFilter}
      onFromChange={setStmtFrom}
      onToChange={setStmtTo}
      onTypeFilterChange={setStmtTypeFilter}
    />
  );


  const persistRentReviewRecords = async (nextReviewRecords, nextScheduleAdjustments = localBillingScheduleAdjustments, successMessage = "Rent review changes saved") => {
    try {
      const targetLeaseId = safeId(tenantLease?._id);
      if (!targetLeaseId) {
        toast.error("No lease record found for this tenant. Save or restore the tenant agreement first.");
        return false;
      }
      setReviewRecords(nextReviewRecords);
      if (Array.isArray(nextScheduleAdjustments)) {
        setLocalBillingScheduleAdjustments(nextScheduleAdjustments);
      }
      await updateLeaseReviews(targetLeaseId, {
        rentReviewRecords: nextReviewRecords,
        billingScheduleAdjustments: Array.isArray(nextScheduleAdjustments)
          ? nextScheduleAdjustments
          : localBillingScheduleAdjustments,
      });
      if (currentCompany?._id) {
        await getLeases(dispatch, currentCompany._id, null, tenantId);
      }
      toast.success(successMessage);
      return true;
    } catch (error) {
      toast.error(error?.response?.data?.message || error?.message || "Rent review action failed");
      return false;
    }
  };

  const renderBillingSchedule = () => {
    const handleSelectSchedule = (scheduleKey) => {
      setSelectedSchedules((prev) =>
        prev.includes(scheduleKey) ? prev.filter((k) => k !== scheduleKey) : [...prev, scheduleKey]
      );
    };

    const handleSelectAll = () => {
      if (selectedSchedules.length === filteredBillingScheduleData.length && filteredBillingScheduleData.length > 0) {
        setSelectedSchedules([]);
      } else {
        setSelectedSchedules(filteredBillingScheduleData.map((row) => row.periodKey));
      }
    };

    const persistScheduleAdjustments = async (updater, successMessage) => {
      const currentAdjustments = Array.isArray(localBillingScheduleAdjustments)
        ? localBillingScheduleAdjustments
        : [];

      try {
        setSavingScheduleAction(true);

        let targetLeaseId = safeId(tenantLease?._id);
        if (!targetLeaseId && currentCompany?._id) {
          const refreshedLeases = await getLeases(dispatch, currentCompany._id, null, tenantId);
          const refreshedLeaseList = Array.isArray(refreshedLeases)
            ? refreshedLeases
            : Array.isArray(refreshedLeases?.data)
            ? refreshedLeases.data
            : [];
          const tenantKey = safeId(tenantId);
          const tenantUnitKey = safeId(tenant?.unit?._id || tenant?.unit);
          // Prefer whatever lease was explicitly selected (multi-unit tenants) before
          // falling back to the generic tenant/primary-unit match.
          const matchedLease =
            (selectedLeaseId && refreshedLeaseList.find((lease) => safeId(lease?._id) === safeId(selectedLeaseId))) ||
            refreshedLeaseList.find((lease) => {
              const leaseTenantKey = safeId(lease?.tenant);
              const leaseUnitKey = safeId(lease?.unit);
              return (tenantKey && leaseTenantKey === tenantKey) || (tenantUnitKey && leaseUnitKey === tenantUnitKey);
            });
          targetLeaseId = safeId(matchedLease?._id);
        }

        if (!targetLeaseId) {
          toast.error("No lease record was found for this tenant. Save or restore the tenant agreement first.");
          return false;
        }

        const nextAdjustments = updater([...currentAdjustments]);
        setLocalBillingScheduleAdjustments(nextAdjustments);

        await updateLease(dispatch, targetLeaseId, {
          billingScheduleAdjustments: nextAdjustments,
        });

        if (currentCompany?._id) {
          await getLeases(dispatch, currentCompany._id, null, tenantId);
        }
        toast.success(successMessage);
        return true;
      } catch (error) {
        setLocalBillingScheduleAdjustments(currentAdjustments);
        toast.error(error?.response?.data?.message || error?.message || "Schedule action failed");
        return false;
      } finally {
        setSavingScheduleAction(false);
      }
    };

    // Combined-view counterpart of persistScheduleAdjustments above. A selected row in the
    // "All Units" view is a merged display aggregate (its periodKey is a synthetic
    // year-month, not a real lease period), so it can't be written back onto any one lease.
    // Instead this recomputes each lease's OWN schedule rows, finds whichever of THEM fall
    // in the selected calendar months, and applies applyRow to each independently — so a
    // freeze/delete issued from the combined view correctly becomes N real per-lease
    // adjustments, one per unit, each still skipping rows that are already booked.
    const persistScheduleAdjustmentsForAllLeases = async (selectedPeriods, applyRow, successMessage) => {
      try {
        setSavingScheduleAction(true);
        let touchedAny = false;
        let skippedBooked = false;

        await Promise.all(tenantLeases.map(async (lease) => {
          const leaseId = safeId(lease?._id);
          if (!leaseId) return;
          const existingAdjustments = Array.isArray(lease?.billingScheduleAdjustments) ? lease.billingScheduleAdjustments : [];
          const adjustmentsByPeriod = existingAdjustments.reduce((acc, item) => {
            if (item?.periodKey) acc[item.periodKey] = item;
            return acc;
          }, {});
          const rows = buildScheduleRows(lease, adjustmentsByPeriod);
          const matchingRows = rows.filter((row) => selectedPeriods.has(`${row.periodYear}-${row.periodMonth}`));
          if (matchingRows.length === 0) return;

          const byKey = new Map(existingAdjustments.map((item) => [item.periodKey, { ...item }]));
          let leaseChanged = false;
          matchingRows.forEach((row) => {
            if (row.booked === "Yes") { skippedBooked = true; return; }
            const existing = byKey.get(row.periodKey) || { periodKey: row.periodKey };
            const next = applyRow(existing, row);
            if (next) { byKey.set(row.periodKey, next); leaseChanged = true; }
          });
          if (!leaseChanged) return;

          await updateLease(dispatch, leaseId, { billingScheduleAdjustments: Array.from(byKey.values()) });
          touchedAny = true;
        }));

        if (currentCompany?._id) {
          await getLeases(dispatch, currentCompany._id, null, tenantId);
        }

        if (!touchedAny) {
          toast.warning(skippedBooked ? "Booked schedule rows cannot be changed." : "Nothing to update.");
          return false;
        }
        toast.success(skippedBooked ? `${successMessage} Booked rows were skipped.` : successMessage);
        return true;
      } catch (error) {
        toast.error(error?.response?.data?.message || error?.message || "Schedule action failed");
        return false;
      } finally {
        setSavingScheduleAction(false);
      }
    };

    const handleCreateInvoices = () => {
      if (selectedSchedules.length === 0) {
        toast.warning("Please select at least one billing period");
        return;
      }
      const selectedRows = selectedSchedules.map((key) => billingScheduleByKey.get(key)).filter(Boolean);
      const eligibleRows = selectedRows.filter((row) => row.invoice === "-" && row.frozen !== "Yes");
      if (eligibleRows.length === 0) {
        toast.warning("No uninvoiced, unfrozen periods selected");
        return;
      }
      const firstRow = eligibleRows[0];
      setSelectedSchedulePeriod({ month: Number(firstRow.periodMonth), year: Number(firstRow.periodYear) });
      setShowInvoiceModal(true);
    };

    const handleCancelInvoices = async () => {
      if (selectedSchedules.length === 0) {
        toast.warning("Please select at least one billing period");
        return;
      }

      const selectedRows = selectedSchedules.map((key) => billingScheduleByKey.get(key)).filter(Boolean);
      const invoicedPeriods = selectedRows.filter((row) => row.invoice !== "-");

      if (invoicedPeriods.length === 0) {
        toast.warning("No invoiced periods selected");
        return;
      }

      // Combined view: intentionally unscoped — cancel every unit's invoice for the
      // selected period(s). Single-unit view: scoped to the selected lease's own unit.
      const cancelUnitId = isCombinedScheduleView ? undefined : (tenantLease?.unit?._id || tenantLease?.unit);
      const matchingInvoices = invoicedPeriods.flatMap((row) =>
        getInvoicesForPeriod(row, ["RENT_CHARGE", "UTILITY_CHARGE"], cancelUnitId)
      );
      const uniqueInvoices = Array.from(new Map(matchingInvoices.map((invoice) => [safeId(invoice), invoice])).values());


      if (uniqueInvoices.length === 0) {
        toast.warning("No matching invoices were found to cancel.");
        return;
      }

      const nonDeletable = uniqueInvoices.filter((invoice) =>
        ["paid", "partially_paid"].includes(String(invoice?.status || "").toLowerCase())
      );

      if (nonDeletable.length > 0) {
        toast.warning("Paid or partially paid invoices cannot be cancelled from this screen.");
        return;
      }

      try {
        setSavingScheduleAction(true);
        const response = await deleteTenantInvoicesBatch(uniqueInvoices.map((invoice) => invoice._id));
        const succeededCount = response?.succeededCount ?? response?.succeeded?.length ?? 0;
        const failedCount = response?.failedCount ?? response?.failed?.length ?? 0;

        if (succeededCount > 0 && failedCount === 0) {
          toast.success("Selected invoice booking(s) cancelled successfully.");
        } else if (succeededCount > 0 && failedCount > 0) {
          const reasons = (response?.failed || []).slice(0, 3).map((f) => f.reason).filter(Boolean).join("; ");
          toast.warn(`${succeededCount} cancelled, ${failedCount} could not be cancelled.${reasons ? ` ${reasons}` : ""}`);
        } else {
          const reasons = (response?.failed || []).slice(0, 3).map((f) => f.reason).filter(Boolean).join("; ");
          toast.error(reasons || "Failed to cancel selected invoice bookings");
        }

        setSelectedSchedules([]);
        setInvoiceRefresh((v) => v + 1);
        window.dispatchEvent(new Event("invoicesUpdated"));
      } catch (error) {
        toast.error(error?.response?.data?.error || error?.message || "Failed to cancel selected invoice bookings");
      } finally {
        setSavingScheduleAction(false);
      }
    };

    const handleEditSchedules = () => {
      if (selectedSchedules.length === 0) {
        toast.warning("Please select at least one billing period");
        return;
      }

      if (selectedSchedules.length > 1) {
        toast.warning("Edit works one billing period at a time. Please select one row.");
        return;
      }

      const row = billingScheduleByKey.get(selectedSchedules[0]);
      if (!row) return;

      setEditingSchedule(selectedSchedules[0]);
      setScheduleForm({
        from: row.fromRaw || "",
        to: row.toRaw || "",
        rent: String(row.rent ?? ""),
        utility: String(row.utility ?? ""),
      });
      setShowEditScheduleModal(true);
    };

    const handleDeleteSchedules = () => {
      if (selectedSchedules.length === 0) {
        toast.warning("Please select at least one billing period");
        return;
      }

      setShowDeleteScheduleModal(true);
    };

    const handleFreezeSchedules = () => {
      if (selectedSchedules.length === 0) {
        toast.warning("Please select at least one billing period");
        return;
      }

      setShowFreezeScheduleModal(true);
    };

    return (
      <div className="flex h-full min-h-0 flex-col overflow-hidden border border-slate-200 bg-white shadow-sm">
        <div className="sticky top-0 z-20 flex-shrink-0 border-b border-slate-200 bg-white">
          {/* ── Deposit strip (single row) ── */}
          <div className="flex items-center gap-4 divide-x divide-slate-100 border-b border-slate-200 px-3 py-1">
            <div className="flex items-center gap-2 shrink-0">
              <span className="text-[8px] font-bold uppercase tracking-wider text-slate-400">Deposit</span>
              <span className="text-[11px] font-black text-[#0B3B2E]">KES {tenantDepositAmount.toLocaleString()}</span>
            </div>
            <div className="flex items-center gap-2 pl-4 shrink-0">
              <span className="text-[8px] font-bold uppercase tracking-wider text-slate-400">Holder</span>
              <span className="text-[11px] font-black text-slate-700">{String(tenantDepositHolder || "").toLowerCase() === "landlord" ? "Landlord" : "Manager"}</span>
            </div>
            {depositPosition && depositPosition.collected > 0 && (
              <>
                <div className="flex items-center gap-2 pl-4 shrink-0">
                  <span className="text-[8px] font-bold uppercase tracking-wider text-slate-400">Collected</span>
                  <span className="text-[11px] font-black text-slate-700">KES {depositPosition.collected.toLocaleString()}</span>
                </div>
                {depositPosition.applied > 0 && (
                  <div className="flex items-center gap-2 pl-4 shrink-0">
                    <span className="text-[8px] font-bold uppercase tracking-wider text-slate-400">Applied</span>
                    <span className="text-[11px] font-black text-slate-700">KES {depositPosition.applied.toLocaleString()}</span>
                  </div>
                )}
                {depositPosition.refunded + depositPosition.landlordRefunded > 0 && (
                  <div className="flex items-center gap-2 pl-4 shrink-0" title={(depositPosition.refunds || []).map((r) => `${r.voucherNo} · ${fmtDate(r.paidDate)} · KES ${Number(r.amount).toLocaleString()}`).join(", ")}>
                    <span className="text-[8px] font-bold uppercase tracking-wider text-slate-400">Refunded</span>
                    <span className="text-[11px] font-black text-slate-700">
                      KES {(depositPosition.refunded + depositPosition.landlordRefunded).toLocaleString()}
                      {depositPosition.refunds?.length ? <span className="ml-1 font-semibold text-slate-500">· {depositPosition.refunds.map((r) => r.voucherNo).join(", ")}</span> : null}
                    </span>
                  </div>
                )}
                <div className="flex items-center gap-2 pl-4 shrink-0">
                  <span className="text-[8px] font-bold uppercase tracking-wider text-slate-400">Still Held</span>
                  <span className={`text-[11px] font-black ${depositPosition.available > 0.009 ? "text-amber-700" : "text-emerald-700"}`}>KES {depositPosition.available.toLocaleString()}</span>
                </div>
              </>
            )}
            <div className="flex items-center gap-2 pl-4 shrink-0">
              <span className="text-[8px] font-bold uppercase tracking-wider text-slate-400">Invoice</span>
              {hasActiveDepositInvoice ? (
                <span className="text-[11px] font-black text-emerald-700">
                  Billed{depositInvoiceSummary?.invoiceNumber ? ` · ${depositInvoiceSummary.invoiceNumber}` : ""}
                </span>
              ) : (
                <span className="text-[11px] font-black text-amber-600">Not yet billed</span>
              )}
            </div>
          </div>

          {/* ── Filter + Actions (single row) ── */}
          {(() => {
            const dis = "inline-flex items-center gap-1 h-6 px-2 text-[10px] font-bold border border-slate-200 bg-slate-50 text-slate-300 cursor-not-allowed shrink-0";
            const act = (color) => `inline-flex items-center gap-1 h-6 px-2 text-[10px] font-bold border ${color} text-white transition-colors shrink-0`;
            const hasSel = selectedSchedules.length > 0;
            const hasOneSel = selectedSchedules.length === 1;
            // Combined-view rows can span several real leases with different invoice/freeze
            // states — booking/editing/freezing only makes sense against one real lease, so
            // these actions stay disabled until a specific unit is picked from the dropdown.
            // Create Invoice already books every one of the tenant's units independently
            // (SingleBookingModal loops its own unit contexts), and Cancel/Freeze/Delete now
            // branch per-lease above — so these stay enabled in combined view. Only Edit
            // (a single row's own From/To/Rent) has no coherent meaning across several
            // merged leases, so it alone stays combined-view-disabled, just below.
            const off = !hasSel || savingScheduleAction;
            return (
              <div className="flex items-center gap-1.5 overflow-x-auto border-b border-slate-100 px-2 py-1">
                {/* Filters */}
                <AppSelect
                  value={scheduleDefinedPeriod}
                  onChange={(v) => {
                    const value = v ?? "custom";
                    setScheduleDefinedPeriod(value);
                    const today = new Date();
                    if (value === "this_year") {
                      setScheduleFilterFrom(`${today.getFullYear()}-01-01`);
                      setScheduleFilterTo(`${today.getFullYear()}-12-31`);
                    } else if (value === "next_12_months") {
                      const from = new Date(today.getFullYear(), today.getMonth(), 1);
                      const to = new Date(today.getFullYear(), today.getMonth() + 12, 0);
                      setScheduleFilterFrom(formatInputDate(from));
                      setScheduleFilterTo(formatInputDate(to));
                    }
                  }}
                  options={[
                    { value: "this_year", label: "This Year" },
                    { value: "next_12_months", label: "Next 12 Months" },
                  ]}
                  placeholder="Period"
                  clearable
                  size="sm"
                />
                <input type="date" value={scheduleFilterFrom}
                  onChange={(e) => { setScheduleDefinedPeriod("custom"); setScheduleFilterFrom(e.target.value); }}
                  className="h-6 w-28 shrink-0 border border-slate-200 bg-white px-1.5 text-[10px] focus:outline-none focus:border-[#0B3B2E]"
                />
                <span className="shrink-0 text-[10px] text-slate-400">–</span>
                <input type="date" value={scheduleFilterTo}
                  onChange={(e) => { setScheduleDefinedPeriod("custom"); setScheduleFilterTo(e.target.value); }}
                  className="h-6 w-28 shrink-0 border border-slate-200 bg-white px-1.5 text-[10px] focus:outline-none focus:border-[#0B3B2E]"
                />
                <input type="text" value={scheduleSearchText}
                  onChange={(e) => setScheduleSearchText(e.target.value)}
                  placeholder="Search month, invoice no…"
                  className="h-6 w-40 shrink-0 border border-slate-200 bg-white px-1.5 text-[10px] focus:outline-none focus:border-[#0B3B2E]"
                />
                <button onClick={() => { setScheduleDefinedPeriod("custom"); setScheduleFilterFrom(""); setScheduleFilterTo(""); setScheduleSearchText(""); setSelectedSchedules([]); }}
                  className="h-6 shrink-0 border border-slate-200 bg-white px-2 text-[10px] font-bold text-slate-600 hover:bg-slate-50 transition-colors">
                  Reset
                </button>
                <button onClick={async () => {
                    if (currentCompany?._id) {
                      const bundle = await getTenantStatementBundle(tenantId);
                      if (Array.isArray(bundle.leases)) dispatch(getLeasesSuccess(bundle.leases));
                      if (Array.isArray(bundle.invoices)) setTenantInvoices(bundle.invoices);
                      if (Array.isArray(bundle.invoiceNotes)) setTenantInvoiceNotes(bundle.invoiceNotes);
                      setInvoiceRefresh((v) => v + 1); setSelectedSchedules([]);
                      toast.success("Billing schedule refreshed.");
                    }
                  }}
                  className="h-6 shrink-0 flex items-center gap-1 border border-slate-200 bg-white px-2 text-[10px] font-bold text-slate-600 hover:bg-slate-50 transition-colors">
                  <FaSync size={8} /> Refresh
                </button>

                {/* Divider */}
                <span className="shrink-0 h-4 w-px bg-slate-200 mx-0.5" />

                {/* Actions */}
                <button type="button" onClick={handleCreateInvoices} disabled={off} className={off ? dis : act("border-[#0B3B2E] bg-[#0B3B2E] hover:bg-[#0A3127]")}><FaFileInvoiceDollar size={9} /> Create Invoice</button>
                <button type="button" onClick={handleCancelInvoices} disabled={off} className={off ? dis : act("border-red-600 bg-red-600 hover:bg-red-700")}><FaBan size={9} /> Cancel</button>
                <button type="button" onClick={handleEditSchedules} disabled={!hasOneSel || savingScheduleAction || isCombinedScheduleView} className={!hasOneSel || savingScheduleAction || isCombinedScheduleView ? dis : act("border-amber-600 bg-amber-600 hover:bg-amber-700")}><FaCog size={9} /> Edit</button>
                <button type="button" onClick={handleDeleteSchedules} disabled={off} className={off ? dis : act("border-slate-600 bg-slate-600 hover:bg-slate-700")}><FaTrash size={9} /> Delete</button>
                <button type="button" onClick={handleFreezeSchedules} disabled={off} className={off ? dis : allFrozen ? act("border-sky-600 bg-sky-600 hover:bg-sky-700") : act("border-indigo-600 bg-indigo-600 hover:bg-indigo-700")}>
                  {allFrozen ? <FaSun size={9} /> : <FaSnowflake size={9} />} {allFrozen ? "Unfreeze" : "Freeze"}
                </button>

                {selectedSchedules.length > 0 && (
                  <span className="ml-auto shrink-0 border border-[#0B3B2E] bg-[#EDF5F1] px-2 py-0.5 text-[9px] font-black text-[#0B3B2E]">
                    {selectedSchedules.length} selected
                  </span>
                )}
              </div>
            );
          })()}
        </div>

        {showFreezeScheduleModal && selectedSchedules.length > 0 && (
              <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-2">
                <div className="bg-white shadow-xl border border-slate-200 w-full max-w-md">
                  <div className="px-3 py-2 border-b border-slate-200 flex items-center justify-between">
                    <h3 className="font-bold text-slate-900 flex items-center gap-2">
                      {allFrozen ? <FaSun className="text-sky-600" /> : <FaSnowflake className="text-indigo-600" />}
                      {allFrozen ? "Confirm Schedule Activation" : "Confirm Schedule Freeze"}
                    </h3>
                    <button
                      type="button"
                      onClick={() => setShowFreezeScheduleModal(false)}
                      className="text-slate-500 hover:text-slate-700"
                    >
                      <FaTimes />
                    </button>
                  </div>
                  <div className="p-2">
                    <p className="text-sm text-slate-700 mb-4">
                      {allFrozen
                        ? "Are you sure you want to activate the selected frozen schedule(s)?"
                        : "Are you sure you want to freeze the selected schedule(s)?"}
                    </p>
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setShowFreezeScheduleModal(false)}
                        className="px-3 py-1.5 text-xs border border-slate-300 font-semibold hover:bg-slate-50"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          const selectedRows = selectedSchedules.map((key) => billingScheduleByKey.get(key)).filter(Boolean);

                          if (isCombinedScheduleView) {
                            const selectedPeriods = new Set(selectedRows.map((row) => `${row.periodYear}-${row.periodMonth}`));
                            const ok = await persistScheduleAdjustmentsForAllLeases(selectedPeriods, (existing, row) => ({
                              ...existing,
                              fromDate: row.fromRaw,
                              toDate: row.toRaw,
                              rentAmount: Number(row.rent || 0),
                              utilityAmount: Number(row.utility || 0),
                              utilityNames: row.utilityNames || [],
                              status: allFrozen ? "active" : "frozen",
                              updatedAt: new Date().toISOString(),
                            }), allFrozen ? "Schedule(s) activated successfully." : "Schedule(s) frozen successfully.");
                            if (ok) { setShowFreezeScheduleModal(false); setSelectedSchedules([]); }
                            return;
                          }

                          const bookedRows = selectedRows.filter((row) => row.booked === "Yes");
                          const rowsToChange = selectedRows.filter((row) => row.booked !== "Yes");
                          const activating = rowsToChange.length > 0 && rowsToChange.every((row) => row.frozen === "Yes");

                          if (rowsToChange.length === 0) {
                            toast.warning(activating ? "Booked schedule rows cannot be activated." : "Booked schedule rows cannot be frozen.");
                            return;
                          }

                          const ok = await persistScheduleAdjustments((currentAdjustments) => {
                            const byKey = new Map(currentAdjustments.map((item) => [item.periodKey, { ...item }]));
                            rowsToChange.forEach((row) => {
                              const existing = byKey.get(row.periodKey) || { periodKey: row.periodKey };
                              byKey.set(row.periodKey, {
                                ...existing,
                                fromDate: row.fromRaw,
                                toDate: row.toRaw,
                                rentAmount: Number(row.rent || 0),
                                utilityAmount: Number(row.utility || 0),
                                utilityNames: row.utilityNames || [],
                                status: activating ? "active" : "frozen",
                                updatedAt: new Date().toISOString(),
                              });
                            });
                            return Array.from(byKey.values());
                          }, activating
                            ? (bookedRows.length > 0 ? "Unbooked frozen schedule(s) activated. Booked rows were skipped." : "Schedule(s) activated successfully.")
                            : (bookedRows.length > 0 ? "Unbooked schedule(s) frozen. Booked rows were skipped." : "Schedule(s) frozen successfully."));

                          if (ok) {
                            setShowFreezeScheduleModal(false);
                            setSelectedSchedules([]);
                          }
                        }}
                        className="px-3 py-1.5 text-xs text-white font-semibold bg-blue-600 hover:bg-blue-700"
                      >
                        Confirm
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {showDeleteScheduleModal && selectedSchedules.length > 0 && (
              <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-2">
                <div className="bg-white shadow-xl border border-slate-200 w-full max-w-md">
                  <div className="px-3 py-2 border-b border-slate-200 flex items-center justify-between">
                    <h3 className="font-bold text-slate-900 flex items-center gap-2">
                      <FaTrash className="text-red-600" />
                      Confirm Schedule Deletion
                    </h3>
                    <button
                      type="button"
                      onClick={() => setShowDeleteScheduleModal(false)}
                      className="text-slate-500 hover:text-slate-700"
                    >
                      <FaTimes />
                    </button>
                  </div>
                  <div className="p-2">
                    <p className="text-sm text-slate-700 mb-4">
                      Are you sure you want to delete the selected schedule(s)? This action cannot be undone.
                    </p>
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setShowDeleteScheduleModal(false)}
                        className="px-3 py-1.5 text-xs border border-slate-300 font-semibold hover:bg-slate-50"
                      >
                        Cancel
                      </button>
                      <button
                        onClick={async () => {
                          const selectedRows = selectedSchedules.map((key) => billingScheduleByKey.get(key)).filter(Boolean);

                          if (isCombinedScheduleView) {
                            const selectedPeriods = new Set(selectedRows.map((row) => `${row.periodYear}-${row.periodMonth}`));
                            const ok = await persistScheduleAdjustmentsForAllLeases(selectedPeriods, (existing) => ({
                              ...existing,
                              status: "deleted",
                              updatedAt: new Date().toISOString(),
                            }), "Schedule(s) deleted successfully.");
                            if (ok) { setShowDeleteScheduleModal(false); setSelectedSchedules([]); }
                            return;
                          }

                          const bookedRows = selectedRows.filter((row) => row.booked === "Yes");
                          const rowsToDelete = selectedRows.filter((row) => row.booked !== "Yes");

                          if (rowsToDelete.length === 0) {
                            toast.warning("Booked schedule rows cannot be deleted.");
                            return;
                          }

                          const ok = await persistScheduleAdjustments((currentAdjustments) => {
                            const byKey = new Map(currentAdjustments.map((item) => [item.periodKey, { ...item }]));
                            rowsToDelete.forEach((row) => {
                              const existing = byKey.get(row.periodKey) || { periodKey: row.periodKey };
                              byKey.set(row.periodKey, {
                                ...existing,
                                status: "deleted",
                                updatedAt: new Date().toISOString(),
                              });
                            });
                            return Array.from(byKey.values());
                          }, bookedRows.length > 0 ? "Unbooked schedule(s) deleted. Booked rows were skipped." : "Schedule(s) deleted successfully.");

                          if (ok) {
                            setShowDeleteScheduleModal(false);
                            setSelectedSchedules([]);
                          }
                        }}
                        className="px-3 py-1.5 text-xs text-white font-semibold bg-red-600 hover:bg-red-700"
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {showEditScheduleModal && editingSchedule !== null && (
              <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-2">
                <div className="bg-white shadow-xl border border-slate-200 w-full max-w-md">
                  <div className="px-3 py-2 border-b border-slate-200 flex items-center justify-between">
                    <h3 className="font-bold text-slate-900 flex items-center gap-2">
                      <FaCog className="text-green-600" />
                      Edit Schedule
                    </h3>
                    <button
                      type="button"
                      onClick={() => setShowEditScheduleModal(false)}
                      className="text-slate-500 hover:text-slate-700"
                    >
                      <FaTimes />
                    </button>
                  </div>
                  <div className="p-2 space-y-3">
                    <label className="text-xs font-semibold text-slate-700">From Date</label>
                    <input
                      type="date"
                      value={scheduleForm.from}
                      onChange={(e) => setScheduleForm((prev) => ({ ...prev, from: e.target.value }))}
                      className="mt-1 h-8 w-full border border-slate-200 bg-white px-2 text-[11px] font-semibold text-slate-800 focus:outline-none focus:border-[#0B3B2E]"
                    />
                    <label className="text-xs font-semibold text-slate-700">To Date</label>
                    <input
                      type="date"
                      value={scheduleForm.to}
                      onChange={(e) => setScheduleForm((prev) => ({ ...prev, to: e.target.value }))}
                      className="mt-1 h-8 w-full border border-slate-200 bg-white px-2 text-[11px] font-semibold text-slate-800 focus:outline-none focus:border-[#0B3B2E]"
                    />
                    <label className="text-xs font-semibold text-slate-700">{termRent}</label>
                    <input
                      type="number"
                      value={scheduleForm.rent}
                      onChange={(e) => setScheduleForm((prev) => ({ ...prev, rent: e.target.value }))}
                      className="mt-1 h-8 w-full border border-slate-200 bg-white px-2 text-[11px] font-semibold text-slate-800 focus:outline-none focus:border-[#0B3B2E]"
                    />
                    <label className="text-xs font-semibold text-slate-700">Utility</label>
                    <input
                      type="number"
                      value={scheduleForm.utility}
                      onChange={(e) => setScheduleForm((prev) => ({ ...prev, utility: e.target.value }))}
                      className="mt-1 h-8 w-full border border-slate-200 bg-white px-2 text-[11px] font-semibold text-slate-800 focus:outline-none focus:border-[#0B3B2E]"
                    />
                  </div>
                  <div className="px-3 py-2 border-t border-slate-200 flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowEditScheduleModal(false)}
                      className="px-3 py-1.5 text-xs border border-slate-300 font-semibold hover:bg-slate-50"
                    >
                      Cancel
                    </button>
                    <button
                      onClick={async () => {
                        const row = billingScheduleByKey.get(editingSchedule);
                        if (!row) {
                          setShowEditScheduleModal(false);
                          return;
                        }

                        if (row.booked === "Yes") {
                          toast.warning("Booked schedule rows cannot be edited from this screen.");
                          return;
                        }

                        const ok = await persistScheduleAdjustments((currentAdjustments) => {
                          const byKey = new Map(currentAdjustments.map((item) => [item.periodKey, { ...item }]));
                          const existing = byKey.get(row.periodKey) || { periodKey: row.periodKey };
                          byKey.set(row.periodKey, {
                            ...existing,
                            fromDate: scheduleForm.from || row.fromRaw,
                            toDate: scheduleForm.to || row.toRaw,
                            rentAmount: scheduleForm.rent === "" ? Number(row.rent || 0) : Number(scheduleForm.rent),
                            utilityAmount: scheduleForm.utility === "" ? Number(row.utility || 0) : Number(scheduleForm.utility),
                            utilityNames: row.utilityNames || [],
                            status: existing.status === "deleted" ? "active" : existing.status || "active",
                            updatedAt: new Date().toISOString(),
                          });
                          return Array.from(byKey.values());
                        }, "Schedule updated successfully.");

                        if (ok) {
                          setShowEditScheduleModal(false);
                          setEditingSchedule(null);
                          setSelectedSchedules([]);
                        }
                      }}
                      className={`px-3 py-1.5 text-xs text-white font-semibold ${MILIK_GREEN} hover:bg-[#0A3127]`}
                    >
                      Save Changes
                    </button>
                  </div>
                </div>
              </div>
            )}


        <div className="min-h-0 flex-1 overflow-auto">
          <table className="w-full min-w-[1200px] text-[11px]">
            <thead className="sticky top-0 z-10 shadow-sm">
              <tr className="bg-[#0B3B2E] text-white">
                <th className="px-2.5 py-1.5 text-center">
                  <input
                    type="checkbox"
                    checked={
                      selectedSchedules.length === filteredBillingScheduleData.length && filteredBillingScheduleData.length > 0
                    }
                    onChange={handleSelectAll}
                    className="cursor-pointer"
                  />
                </th>
                <th className="px-2.5 py-1.5 text-left font-semibold">From</th>
                <th className="px-2.5 py-1.5 text-left font-semibold">To</th>
                <th className="px-2.5 py-1.5 text-left font-semibold">Description</th>
                <th className="px-2.5 py-1.5 text-right font-semibold">{termRent} Amount</th>
                <th className="px-2.5 py-1.5 text-right font-semibold">S. Charge/Util.</th>
                <th className="px-2.5 py-1.5 text-right font-semibold">Total</th>
                <th className="px-3 py-2 text-center font-semibold">Frozen</th>
                <th className="px-3 py-2 text-center font-semibold">Booked</th>
                <th className="px-2.5 py-1.5 text-left font-semibold">Invoice #</th>
              </tr>
            </thead>
            <tbody>
              {filteredBillingScheduleData.length === 0 && (
                <tr>
                  <td colSpan={10} className="px-4 py-10 text-center text-[11px] text-slate-400">
                    {scheduleSearchText || scheduleFilterFrom || scheduleFilterTo
                      ? "No billing periods match the current filter."
                      : "No billing schedule generated yet. Check lease dates and rent amount."}
                  </td>
                </tr>
              )}
              {filteredBillingScheduleData.map((row, index) => {
                const total = row.rent + row.utility;
                const isSelected = selectedSchedules.includes(row.periodKey);

                return (
                  <tr
                    key={`${row.from}-${row.description}`}
                    className={`${
                      isSelected ? "bg-blue-50" : index % 2 === 0 ? "bg-white" : "bg-slate-50"
                    } border-b border-slate-200 hover:bg-emerald-50/40 cursor-pointer`}
                    onClick={() => handleSelectSchedule(row.periodKey)}
                  >
                    <td className="px-2.5 py-1.5 text-center" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => handleSelectSchedule(row.periodKey)}
                        className="cursor-pointer"
                      />
                    </td>
                    <td className="px-2.5 py-1 text-slate-800">{row.from}</td>
                    <td className="px-2.5 py-1 text-slate-800">{row.to}</td>
                    <td className="px-2.5 py-1 font-medium text-slate-900">{row.description}</td>
                    <td className="px-2.5 py-1 text-right text-slate-900">{row.rent.toLocaleString()}</td>
                    <td className="px-2.5 py-1 text-right text-slate-900">
                      <div>
                        <div className="font-bold">{row.utility ? row.utility.toLocaleString() : "-"}</div>
                        {row.utilityNames && row.utilityNames.length > 0 && (
                          <div className="text-[9px] text-slate-500 font-medium mt-0.5">
                            {row.utilityNames.join(", ")}
                          </div>
                        )}
                      </div>
                    </td>
                    <td className="px-2.5 py-1 text-right font-semibold text-slate-900">
                      {total.toLocaleString()}
                    </td>
                    <td className="px-2.5 py-1.5 text-center">
                      {row.frozen === "Yes" ? (
                        <span className="inline-flex items-center gap-1 border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 text-[10px] font-black text-indigo-700">
                          <FaSnowflake size={8} /> Frozen
                        </span>
                      ) : row.frozen === "Partial" ? (
                        <span className="inline-flex items-center gap-1 border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-black text-amber-700" title="Some units for this period are frozen, others aren't — pick a unit above to see which.">
                          <FaSnowflake size={8} /> Partial
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 border border-slate-100 bg-slate-50 px-1.5 py-0.5 text-[10px] font-semibold text-slate-400">
                          —
                        </span>
                      )}
                    </td>
                    <td className="px-2.5 py-1.5 text-center">
                      {row.booked === "Yes" ? (
                        <span className="inline-flex items-center gap-1 border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-black text-emerald-700">
                          <FaCheck size={8} /> Booked
                        </span>
                      ) : row.booked === "Partial" ? (
                        <span className="inline-flex items-center gap-1 border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-black text-amber-700" title="Some units for this period are invoiced, others aren't — pick a unit above to see which.">
                          <FaCheck size={8} /> Partial
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 border border-slate-100 bg-slate-50 px-1.5 py-0.5 text-[10px] font-semibold text-slate-400">
                          —
                        </span>
                      )}
                    </td>
                    <td
                      className={`px-3 py-2 ${
                        row.booked === "Yes" ? "text-emerald-700 font-semibold" : "text-slate-500"
                      }`}
                    >
                      {row.invoice}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            {filteredBillingScheduleData.length > 0 && (
              <tfoot>
                <tr className="border-t-2 border-[#0B3B2E] bg-[#EDF5F1]">
                  <td colSpan={4} className="px-2.5 py-1.5 text-[10px] font-black uppercase tracking-wider text-[#0B3B2E]">
                    {filteredBillingScheduleData.length} periods · {scheduleFooter.bookedCount} booked
                  </td>
                  <td className="px-2.5 py-1.5 text-right text-[11px] font-black text-[#0B3B2E]">{scheduleFooter.totRent.toLocaleString()}</td>
                  <td className="px-2.5 py-1.5 text-right text-[11px] font-black text-[#0B3B2E]">{scheduleFooter.totUtil > 0 ? scheduleFooter.totUtil.toLocaleString() : "—"}</td>
                  <td className="px-2.5 py-1.5 text-right text-[11px] font-black text-[#0B3B2E]">{scheduleFooter.totTotal.toLocaleString()}</td>
                  <td colSpan={3} />
                </tr>
              </tfoot>
            )}
          </table>
        </div>

        {hasOpenLease && (
          <div className="flex-shrink-0 border-t border-slate-200 bg-white px-3 py-2">
            <button
              type="button"
              onClick={() => setScheduleExtensionMonths((m) => m + DEFAULT_SCHEDULE_MONTHS)}
              className="flex items-center gap-1.5 border border-[#0B3B2E] px-3 py-1.5 text-xs font-bold text-[#0B3B2E] hover:bg-[#EDF5F1] transition-colors"
            >
              <FaPlus size={9} />
              Extend {DEFAULT_SCHEDULE_MONTHS} months
              {scheduleExtensionMonths > 0 && (
                <span className="ml-1 border border-[#0B3B2E] bg-[#EDF5F1] px-1.5 text-[10px] font-black">
                  +{scheduleExtensionMonths}mo
                </span>
              )}
            </button>
          </div>
        )}
      </div>
    );
  };

  const renderRentReviewsAndEscalations = () => {
    const baseRent = tenantLease?.rentAmount || tenant?.rent || 0;
    const sortedRecords = [...reviewRecords].sort(
      (a, b) => new Date(a.effectiveDate) - new Date(b.effectiveDate)
    );
    const today = new Date(); today.setHours(0, 0, 0, 0);


    const appliedOnly = sortedRecords.filter((record) => record.status === "Applied");
    const currentEffectiveRent = appliedOnly.reduce((rent, record) => {
      return computeNewRent(rent, record.type, record.value, record.direction || "increase");
    }, baseRent);

    const pendingRecords = sortedRecords.filter((record) => record.status !== "Applied");
    const nextPendingRecord = pendingRecords.length > 0 ? pendingRecords[0] : null;
    const projectedRent = nextPendingRecord
      ? computeNewRent(currentEffectiveRent, nextPendingRecord.type, nextPendingRecord.value, nextPendingRecord.direction || "increase")
      : currentEffectiveRent;

    const computedRows = sortedRecords.reduce(
      (acc, record) => {
        const previousRent = acc.runningRent;
        const resultingRent = computeNewRent(previousRent, record.type, record.value, record.direction || "increase");
        acc.rows.push({ ...record, previousRent, resultingRent });
        if (record.status === "Applied") {
          acc.runningRent = resultingRent;
        }
        return acc;
      },
      { runningRent: baseRent, rows: [] }
    ).rows;

    const resetReviewForm = () => {
      setReviewForm({ reviewType: "escalation", type: "percentage", direction: "increase", value: 5, frequency: "yearly", effectiveDate: new Date().toISOString().split("T")[0], note: "" });
      setEditingReviewId(null);
      setReviewFormOpen(false);
      setPendingNoticeReview(null);
    };

    const handleSaveReview = async () => {
      if (!tenantLease?._id) {
        toast.error("An active lease is required before saving rent reviews.");
        return;
      }
      if (!reviewForm.effectiveDate) {
        toast.error("Effective date is required");
        return;
      }
      if (!reviewForm.value || Number(reviewForm.value) <= 0) {
        toast.error("Value must be greater than zero");
        return;
      }

      const timestamp = new Date().toISOString();
      const prevRent = Number(currentEffectiveRent || baseRent);
      const newResultingRent = computeNewRent(prevRent, reviewForm.type, reviewForm.value, reviewForm.direction || "increase");
      const newRecord = {
        id: `REV-${Date.now()}`,
        ...reviewForm,
        status: "Scheduled",
        previousRent: prevRent,
        resultingRent: newResultingRent,
        createdAt: timestamp,
        updatedAt: timestamp,
      };

      const nextRecords = editingReviewId
        ? reviewRecords.map((record) =>
            record.id === editingReviewId
              ? {
                  ...record,
                  ...reviewForm,
                  updatedAt: timestamp,
                  previousRent: Number(record.previousRent || baseRent),
                  resultingRent: computeNewRent(Number(record.previousRent || baseRent), reviewForm.type, reviewForm.value, reviewForm.direction || "increase"),
                }
              : record
          )
        : [...reviewRecords, newRecord];

      setReviewSaving(true);
      const saved = await persistRentReviewRecords(nextRecords, localBillingScheduleAdjustments, editingReviewId ? "Review updated" : "Review scheduled");
      setReviewSaving(false);
      if (saved) {
        setReviewFormOpen(false);
        setEditingReviewId(null);
        setReviewForm({ reviewType: "escalation", type: "percentage", direction: "increase", value: 5, frequency: "yearly", effectiveDate: new Date().toISOString().split("T")[0], note: "" });
        if (!editingReviewId) setPendingNoticeReview(newRecord);
      }
    };

    const handleEditReview = (record) => {
      setEditingReviewId(record.id);
      setPendingNoticeReview(null);
      setReviewForm({
        reviewType: record.reviewType || "escalation",
        type: record.type,
        direction: record.direction || "increase",
        value: record.value,
        frequency: record.frequency,
        effectiveDate: record.effectiveDate,
        note: record.note || "",
      });
      setReviewFormOpen(true);
    };

    const handleDeleteReview = async (reviewId) => {
      const target = reviewRecords.find((record) => record.id === reviewId);
      if (String(target?.status || "") === "Applied") {
        toast.warning("Applied reviews are locked to preserve billing history.");
        return;
      }

      const nextRecords = reviewRecords.filter((record) => record.id !== reviewId);
      const saved = await persistRentReviewRecords(nextRecords, localBillingScheduleAdjustments, "Review deleted");
      if (saved && editingReviewId === reviewId) resetReviewForm();
    };

    const handleApplyReview = async (reviewId) => {
      const target = computedRows.find((record) => record.id === reviewId);
      if (!target) {
        toast.error("Review record not found");
        return;
      }
      if (String(target.status || "") === "Applied") {
        toast.info("This review has already been applied.");
        return;
      }

      const effectiveDate = new Date(target.effectiveDate);
      if (Number.isNaN(effectiveDate.getTime())) {
        toast.error("Review effective date is invalid.");
        return;
      }

      const nextRecords = reviewRecords.map((record) =>
        record.id === reviewId
          ? {
              ...record,
              status: "Applied",
              appliedAt: new Date().toISOString(),
              previousRent: Number(target.previousRent || baseRent),
              resultingRent: Number(target.resultingRent || baseRent),
              updatedAt: new Date().toISOString(),
            }
          : record
      );

      const nextAdjustments = [...(Array.isArray(localBillingScheduleAdjustments) ? localBillingScheduleAdjustments : [])];
      const adjustmentIndexByKey = new Map(nextAdjustments.map((item, index) => [String(item?.periodKey || ""), index]));

      (billingScheduleData || []).forEach((row) => {
        const rowPeriodStart = row?.fromRaw ? new Date(row.fromRaw) : null;
        if (!row?.periodKey || !rowPeriodStart || Number.isNaN(rowPeriodStart.getTime())) return;
        if (rowPeriodStart < effectiveDate) return;
        if (String(row?.booked || "").toLowerCase() === "yes") return;
        if (String(row?.frozen || "").toLowerCase() === "yes") return;

        const existingIndex = adjustmentIndexByKey.get(String(row.periodKey));
        const existing = existingIndex >= 0 ? nextAdjustments[existingIndex] : { periodKey: row.periodKey };
        const nextRow = {
          ...existing,
          periodKey: row.periodKey,
          fromDate: row.fromRaw,
          toDate: row.toRaw,
          rentAmount: Number(target.resultingRent || row.rent || 0),
          utilityAmount: Number(existing?.utilityAmount ?? row.utility ?? 0),
          utilityNames: Array.isArray(existing?.utilityNames) && existing.utilityNames.length > 0
            ? existing.utilityNames
            : Array.isArray(row?.utilityNames)
            ? row.utilityNames
            : [],
          status: String(existing?.status || "active") === "deleted" ? "active" : String(existing?.status || "active"),
          note: existing?.note || `Rent review applied effective ${row.from}`,
          updatedAt: new Date().toISOString(),
        };

        if (existingIndex >= 0) {
          nextAdjustments[existingIndex] = nextRow;
        } else {
          nextAdjustments.push(nextRow);
          adjustmentIndexByKey.set(String(row.periodKey), nextAdjustments.length - 1);
        }
      });

      // Auto-schedule next recurrence for recurring reviews
      let finalRecords = nextRecords;
      if (target.frequency && target.frequency !== "once") {
        const nextDate = computeNextDate(target.effectiveDate, target.frequency);
        const nextResultingRent = computeNewRent(target.resultingRent, target.type, target.value, target.direction || "increase");
        const alreadyExists = nextRecords.some((r) => r.effectiveDate === nextDate && r.type === target.type && r.value === target.value);
        if (!alreadyExists) {
          const ts = new Date().toISOString();
          finalRecords = [
            ...nextRecords,
            {
              id: `REV-${Date.now()}`,
              reviewType: target.reviewType || "escalation",
              type: target.type,
              direction: target.direction || "increase",
              value: target.value,
              frequency: target.frequency,
              effectiveDate: nextDate,
              note: `Auto-scheduled (${target.frequency}) from ${fmtDate(target.effectiveDate)}`,
              status: "Scheduled",
              previousRent: target.resultingRent,
              resultingRent: nextResultingRent,
              createdAt: ts,
              updatedAt: ts,
            },
          ];
        }
      }

      await persistRentReviewRecords(finalRecords, nextAdjustments,
        target.frequency && target.frequency !== "once"
          ? "Review applied — next recurrence scheduled"
          : "Review applied and future billing periods updated"
      );
    };

    const handleSendNotice = async (review) => {
      if (!tenant?.phone && !tenant?.email) {
        toast.warning("Tenant has no phone or email on record");
        return;
      }
      const dir = review.direction === "decrease" ? "reduced" : "increased";
      const changeLabel = review.type === "fixed_rent"
        ? `set to KES ${Number(review.resultingRent || 0).toLocaleString()}`
        : review.type === "percentage"
          ? `${dir} by ${Number(review.value)}%`
          : `${dir} by KES ${Number(review.value).toLocaleString()}`;
      const customBody = `Dear ${tenant?.name || "Tenant"}, your rent has been reviewed and will be ${changeLabel}. New rent: KES ${Number(review.resultingRent || 0).toLocaleString()} effective ${fmtDate(review.effectiveDate)}. For queries contact us.`;

      setSendingNotice(true);
      try {
        await sendCommunicationMessage({
          business: currentCompany?._id,
          contextType: "tenant_bulk",
          channel: "sms",
          templateKey: "tenant_notice_sms",
          recordIds: [tenantId],
          customBody,
        });
        toast.success("Rent review notice sent to tenant");
        setPendingNoticeReview(null);
      } catch {
        toast.error("Failed to send notice — please use SMS Tenants to send manually");
      } finally {
        setSendingNotice(false);
      }
    };


    const isEscalation = reviewForm.reviewType === "escalation";
    const isFormDecrease = reviewForm.direction === "decrease";
    const isFormFixed = reviewForm.type === "fixed_rent";
    const previewRent = computeNewRent(currentEffectiveRent, reviewForm.type, reviewForm.value, reviewForm.direction || "increase");

    return (
      <div className="flex flex-col gap-3">

        {/* ── KPI strip ───────────────────────────────────────────────── */}
        {(() => {
          const overdueCount = pendingRecords.filter((r) => new Date(r.effectiveDate) < today).length;
          const kpis = [
            { label: "Base Rent",             value: fmtMoney(baseRent),            border: "border-slate-200",  bg: "bg-white",         text: "text-slate-900"  },
            { label: "Current Effective Rent", value: fmtMoney(currentEffectiveRent),border: "border-[#0B3B2E]", bg: "bg-[#EDF5F1]",     text: "text-[#0B3B2E]" },
            {
              label: overdueCount > 0 ? `Pending (${overdueCount} Overdue)` : "Pending Reviews",
              value: pendingRecords.length,
              border: overdueCount > 0 ? "border-red-300" : "border-blue-200",
              bg: overdueCount > 0 ? "bg-red-50" : "bg-blue-50",
              text: overdueCount > 0 ? "text-red-700" : "text-blue-800",
            },
            { label: "Projected Next Rent", value: fmtMoney(projectedRent), border: "border-orange-200", bg: "bg-orange-50", text: "text-orange-800" },
          ];
          return (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {kpis.map(({ label, value, border, bg, text }) => (
                <div key={label} className={`border px-4 py-3 shadow-sm ${border} ${bg}`}>
                  <div className={`text-[10px] font-black uppercase tracking-widest opacity-70 ${text}`}>{label}</div>
                  <div className={`mt-0.5 text-sm font-extrabold ${text}`}>{value}</div>
                </div>
              ))}
            </div>
          );
        })()}

        {/* ── toolbar ─────────────────────────────────────────────────── */}
        <div className="flex items-center justify-between border border-slate-200 bg-white px-3 py-2 shadow-sm" style={{ borderLeftWidth: 3, borderLeftColor: "#0B3B2E" }}>
          <div className="flex items-center gap-2">
            <span className="text-[10px] font-black uppercase tracking-widest text-[#0B3B2E]">Rent Reviews & Escalations</span>
            <span className="hidden text-[10px] text-slate-400 sm:inline">— track and apply rent adjustments</span>
          </div>
          {!reviewFormOpen && (
            <button
              onClick={() => { setEditingReviewId(null); resetReviewForm(); setReviewFormOpen(true); }}
              className="inline-flex items-center gap-1.5 bg-[#0B3B2E] px-3 py-1.5 text-xs font-black text-white hover:bg-[#0A3127] transition-colors"
            >
              <FaPlus size={9} /> Add Review
            </button>
          )}
        </div>

        {/* ── post-save notice banner ──────────────────────────────────── */}
        {pendingNoticeReview && !reviewFormOpen && (
          <div className="flex items-center justify-between gap-3 border border-emerald-300 bg-emerald-50 px-4 py-3 shadow-sm">
            <div className="flex items-center gap-2.5">
              <FaCheck size={12} className="shrink-0 text-emerald-600" />
              <div>
                <p className="text-xs font-black text-emerald-800">Review scheduled for {fmtDate(pendingNoticeReview.effectiveDate)}</p>
                <p className="text-[10px] text-emerald-600">
                  New rent: <span className="font-black">{fmtMoney(pendingNoticeReview.resultingRent)}</span>
                  {pendingNoticeReview.frequency !== "once" && <span className="ml-2 italic">Next recurrence will be created on apply.</span>}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={() => handleSendNotice(pendingNoticeReview)}
                disabled={sendingNotice}
                className="inline-flex items-center gap-1.5 bg-emerald-700 px-3 py-1.5 text-[10px] font-black text-white hover:bg-emerald-800 disabled:opacity-60 transition-colors"
              >
                <FaSms size={9} /> {sendingNotice ? "Sending…" : "Notify Tenant via SMS"}
              </button>
              <button onClick={() => setPendingNoticeReview(null)} className="text-emerald-500 hover:text-emerald-700 transition-colors">
                <FaTimes size={11} />
              </button>
            </div>
          </div>
        )}

        {/* ── form panel ──────────────────────────────────────────────── */}
        {reviewFormOpen && (
            <div className="border border-slate-200 bg-white shadow-sm">
              {/* Header */}
              <div className="flex items-center justify-between border-b border-white/10 bg-[#0B3B2E] px-4 py-2.5">
                <div className="flex items-center gap-2 text-white">
                  {isEscalation ? <FaChartLine size={11} /> : <FaSearch size={11} />}
                  <span className="text-xs font-black uppercase tracking-widest">
                    {editingReviewId
                      ? `Edit ${isEscalation ? "Escalation" : "Review"}`
                      : `New ${isEscalation ? "Escalation" : "Review"}`}
                  </span>
                </div>
                <button onClick={resetReviewForm} className="text-white/60 hover:text-white transition-colors">
                  <FaTimes size={11} />
                </button>
              </div>

              <div className="p-2.5">
                {/* ── Category toggle ── */}
                <div className="mb-2.5">
                  <p className={reviewLabelCls}>Category</p>
                  <div className="flex overflow-hidden border border-slate-200">
                    <button type="button"
                      onClick={() => setReviewForm((p) => ({ ...p, reviewType: "escalation", direction: "increase", type: p.type === "fixed_rent" ? "percentage" : p.type, frequency: p.frequency === "once" ? "yearly" : p.frequency }))}
                      className={`flex flex-1 flex-col items-center justify-center gap-0.5 py-1.5 text-[10px] font-black transition-colors ${isEscalation ? "bg-blue-600 text-white" : "bg-white text-slate-500 hover:bg-blue-50"}`}>
                      <div className="flex items-center gap-1"><FaChartLine size={9} /> Escalation</div>
                      <span className={`font-normal ${isEscalation ? "text-blue-200" : "text-slate-400"}`}>Predetermined — lease clause</span>
                    </button>
                    <button type="button"
                      onClick={() => setReviewForm((p) => ({ ...p, reviewType: "review", frequency: "once" }))}
                      className={`flex flex-1 flex-col items-center justify-center gap-0.5 py-1.5 text-[10px] font-black transition-colors border-l border-slate-200 ${!isEscalation ? "bg-amber-500 text-white" : "bg-white text-slate-500 hover:bg-amber-50"}`}>
                      <div className="flex items-center gap-1"><FaSearch size={9} /> Review</div>
                      <span className={`font-normal ${!isEscalation ? "text-amber-100" : "text-slate-400"}`}>Discretionary — market assessed</span>
                    </button>
                  </div>
                  <p className={`mt-1 text-[10px] ${isEscalation ? "text-blue-600" : "text-amber-600"}`}>
                    {isEscalation
                      ? "Automatic increase on a fixed schedule. Recurs automatically when applied."
                      : "Negotiated adjustment — can increase, decrease, or set a new fixed rent."}
                  </p>
                </div>

                {/* ── Fields grid ── */}
                <div className="grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-3 lg:grid-cols-6">
                  {/* Adjustment Type */}
                  <div>
                    <label className={reviewLabelCls}>Adjustment Type</label>
                    <AppSelect
                      value={reviewForm.type}
                      onChange={(v) => setReviewForm((p) => ({ ...p, type: v ?? "percentage", direction: v === "fixed_rent" ? "increase" : p.direction }))}
                      options={[
                        { value: "percentage", label: "Percentage (%)" },
                        { value: "amount", label: "By Amount (KES)" },
                        ...(!isEscalation ? [{ value: "fixed_rent", label: "Set Fixed Rent" }] : []),
                      ]}
                      size="md"
                    />
                  </div>

                  {/* Direction — only for reviews and non-fixed-rent types */}
                  {!isEscalation && !isFormFixed ? (
                    <div>
                      <label className={reviewLabelCls}>Direction</label>
                      <div className="flex h-7 overflow-hidden border border-slate-300">
                        <button type="button"
                          onClick={() => setReviewForm((p) => ({ ...p, direction: "increase" }))}
                          className={`flex flex-1 items-center justify-center gap-1 text-[10px] font-black transition-colors ${!isFormDecrease ? "bg-emerald-600 text-white" : "bg-white text-slate-500 hover:bg-slate-50"}`}>
                          <FaArrowUp size={8} /> Increase
                        </button>
                        <button type="button"
                          onClick={() => setReviewForm((p) => ({ ...p, direction: "decrease" }))}
                          className={`flex flex-1 items-center justify-center gap-1 text-[10px] font-black transition-colors border-l border-slate-300 ${isFormDecrease ? "bg-red-500 text-white" : "bg-white text-slate-500 hover:bg-slate-50"}`}>
                          <FaArrowDown size={8} /> Decrease
                        </button>
                      </div>
                    </div>
                  ) : isEscalation ? (
                    <div>
                      <label className={reviewLabelCls}>Direction</label>
                      <div className="flex h-7 items-center gap-1.5 border border-blue-200 bg-blue-50 px-2 text-[10px] font-black text-blue-700">
                        <FaArrowUp size={8} /> Always Increase
                      </div>
                    </div>
                  ) : null}

                  {/* Value */}
                  <div>
                    <label className={reviewLabelCls}>
                      {reviewForm.type === "percentage" ? "Rate (%)" : reviewForm.type === "fixed_rent" ? "New Rent (KES)" : "Amount (KES)"}
                    </label>
                    <input type="number" min="0.01" step="0.01"
                      value={reviewForm.value}
                      onChange={(e) => setReviewForm((p) => ({ ...p, value: Math.max(0, Number(e.target.value)) }))}
                      className={reviewInputCls}
                    />
                  </div>

                  {/* Frequency */}
                  <div>
                    <label className={reviewLabelCls}>Frequency</label>
                    <AppSelect
                      value={reviewForm.frequency}
                      onChange={(v) => setReviewForm((p) => ({ ...p, frequency: v ?? (isEscalation ? "yearly" : "once") }))}
                      options={isEscalation
                        ? [{ value: "yearly", label: "Yearly" }, { value: "biannual", label: "Bi-Annual" }, { value: "quarterly", label: "Quarterly" }]
                        : [{ value: "once", label: "One-Off" }, { value: "yearly", label: "Yearly" }, { value: "biannual", label: "Bi-Annual" }, { value: "quarterly", label: "Quarterly" }]
                      }
                      size="md"
                    />
                  </div>

                  {/* Effective Date */}
                  <div>
                    <label className={reviewLabelCls}>Effective Date</label>
                    <input type="date" value={reviewForm.effectiveDate}
                      onChange={(e) => setReviewForm((p) => ({ ...p, effectiveDate: e.target.value }))}
                      className={reviewInputCls} />
                  </div>

                  {/* Preview */}
                  <div>
                    <label className={reviewLabelCls}>New Rent</label>
                    <div className={`flex h-7 items-center border px-2 text-xs font-black ${isFormDecrease && !isFormFixed ? "border-red-300 bg-red-50 text-red-700" : "border-[#0B3B2E] bg-[#EDF5F1] text-[#0B3B2E]"}`}>
                      {fmtMoney(previewRent)}
                    </div>
                  </div>

                  {/* Change */}
                  <div>
                    <label className={reviewLabelCls}>Change</label>
                    <div className={`flex h-7 items-center gap-1 border px-2 text-xs font-black ${isFormDecrease && !isFormFixed ? "border-red-200 bg-red-50 text-red-600" : "border-orange-200 bg-orange-50 text-orange-700"}`}>
                      {isFormFixed
                        ? <><FaLock size={8} /> Fixed</>
                        : isFormDecrease
                          ? <><FaArrowDown size={8} />{reviewForm.type === "percentage" ? `−${Number(reviewForm.value || 0)}%` : `−${fmtMoney(reviewForm.value || 0)}`}</>
                          : <><FaArrowUp size={8} />{reviewForm.type === "percentage" ? `+${Number(reviewForm.value || 0)}%` : `+${fmtMoney(reviewForm.value || 0)}`}</>}
                    </div>
                  </div>
                </div>

                {/* Notes */}
                <div className="mt-2.5">
                  <label className={reviewLabelCls}>Notes / Reason</label>
                  <input type="text" value={reviewForm.note}
                    onChange={(e) => setReviewForm((p) => ({ ...p, note: e.target.value }))}
                    placeholder={isEscalation ? "e.g. Annual CPI escalation — lease clause 8.2" : "e.g. Market review — negotiated down from current rate"}
                    className={reviewInputCls}
                  />
                </div>

                {/* Footer */}
                <div className="mt-3 flex items-center justify-end gap-2 border-t border-slate-100 pt-2.5">
                  <button onClick={resetReviewForm}
                    className="inline-flex h-8 items-center gap-1.5 border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50 transition-colors">
                    <FaTimes size={9} /> Cancel
                  </button>
                  <button onClick={handleSaveReview} disabled={reviewSaving}
                    className="inline-flex h-8 items-center gap-1.5 bg-[#0B3B2E] px-4 text-xs font-black text-white hover:bg-[#0A3127] disabled:opacity-60 transition-colors">
                    {reviewSaving ? "Saving…" : editingReviewId ? `Update ${isEscalation ? "Escalation" : "Review"}` : `Schedule ${isEscalation ? "Escalation" : "Review"}`}
                  </button>
                </div>
              </div>
            </div>
        )}

        {/* ── records table ────────────────────────────────────────────── */}
        <div className="border border-slate-200 bg-white shadow-sm">
          {computedRows.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-14 text-slate-400">
              <FaChartLine size={26} className="opacity-30" />
              <p className="text-xs font-semibold">No rent reviews or escalations recorded yet.</p>
              {!reviewFormOpen && (
                <button
                  onClick={() => { setEditingReviewId(null); resetReviewForm(); setReviewFormOpen(true); }}
                  className="mt-1 inline-flex items-center gap-1.5 border border-slate-300 px-3 py-1.5 text-xs font-bold text-slate-600 hover:border-[#0B3B2E] hover:text-[#0B3B2E] transition-colors"
                >
                  <FaPlus size={9} /> Add First Review
                </button>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[980px] border-collapse text-[11px]">
                <thead>
                  <tr className="bg-[#0B3B2E] text-white">
                    {["Effective Date", "Category", "Type", "Direction", "Frequency", "Change", "Previous Rent", "New Rent", "Status", "Notes", "Actions"].map((h, i, arr) => (
                      <th key={h} className={`px-3 py-1.5 text-left font-bold whitespace-nowrap ${i < arr.length - 1 ? "border-r border-white/10" : ""}`}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {computedRows.map((record, idx) => {
                    const isApplied = record.status === "Applied";
                    const isDecrease = (record.direction || "increase") === "decrease";
                    const isFixedRent = record.type === "fixed_rent";
                    const isOverdue = !isApplied && new Date(record.effectiveDate) < today;
                    const isEscalationRecord = (record.reviewType || "escalation") === "escalation";
                    const rowBg = isApplied
                      ? "bg-emerald-50/30"
                      : isOverdue
                        ? "bg-red-50/60 hover:bg-red-50"
                        : idx % 2 === 0
                          ? "bg-white hover:bg-blue-50/40"
                          : "bg-slate-50/60 hover:bg-blue-50/40";
                    return (
                      <tr key={record.id} className={`border-b border-gray-100 transition-colors ${rowBg}`}>
                        <td className="px-3 py-1.5 border-r border-gray-100 font-semibold text-slate-800 whitespace-nowrap">
                          {fmtDate(record.effectiveDate)}
                          {isOverdue && <span className="ml-1.5 text-[9px] font-black text-red-500 uppercase">overdue</span>}
                        </td>
                        <td className="px-3 py-1.5 border-r border-gray-100 whitespace-nowrap">
                          {isEscalationRecord
                            ? <span className="inline-flex items-center gap-1 border border-blue-200 bg-blue-50 px-2 py-0.5 text-[10px] font-black text-blue-700"><FaChartLine size={7} /> Escalation</span>
                            : <span className="inline-flex items-center gap-1 border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-black text-amber-700"><FaSearch size={7} /> Review</span>}
                        </td>
                        <td className="px-3 py-1.5 border-r border-gray-100 whitespace-nowrap">
                          <span className={`inline-flex border px-2 py-0.5 text-[10px] font-black ${
                            isFixedRent   ? "border-purple-200 bg-purple-50 text-purple-700" :
                            record.type === "percentage" ? "border-blue-200 bg-blue-50 text-blue-700" :
                                            "border-violet-200 bg-violet-50 text-violet-700"
                          }`}>
                            {isFixedRent ? "Fixed Rent" : record.type === "percentage" ? "%" : "Amount"}
                          </span>
                        </td>
                        <td className="px-3 py-1.5 border-r border-gray-100 whitespace-nowrap">
                          {isFixedRent
                            ? <span className="inline-flex items-center gap-1 text-[10px] font-black text-purple-600"><FaLock size={8} /> Set</span>
                            : isDecrease
                              ? <span className="inline-flex items-center gap-1 text-[10px] font-black text-red-600"><FaArrowDown size={8} /> Decrease</span>
                              : <span className="inline-flex items-center gap-1 text-[10px] font-black text-emerald-600"><FaArrowUp size={8} /> Increase</span>}
                        </td>
                        <td className="px-3 py-1.5 border-r border-gray-100 text-slate-600">{formatFrequency(record.frequency)}</td>
                        <td className={`px-3 py-1.5 border-r border-gray-100 font-black whitespace-nowrap ${isDecrease && !isFixedRent ? "text-red-600" : "text-orange-700"}`}>
                          {isFixedRent
                            ? fmtMoney(record.value)
                            : isDecrease
                              ? (record.type === "percentage" ? `−${Number(record.value)}%` : `−${fmtMoney(record.value)}`)
                              : (record.type === "percentage" ? `+${Number(record.value)}%` : `+${fmtMoney(record.value)}`)}
                        </td>
                        <td className="px-3 py-1.5 border-r border-gray-100 font-mono text-slate-500 whitespace-nowrap">{fmtMoney(record.previousRent)}</td>
                        <td className={`px-3 py-1.5 border-r border-gray-100 font-mono font-black whitespace-nowrap ${isDecrease && !isFixedRent ? "text-red-700" : "text-[#0B3B2E]"}`}>
                          {fmtMoney(record.resultingRent)}
                        </td>
                        <td className="px-3 py-1.5 border-r border-gray-100 whitespace-nowrap">
                          <span className={`inline-flex border px-2 py-0.5 text-[10px] font-black ${
                            isApplied  ? "border-emerald-200 bg-emerald-50 text-emerald-700" :
                            isOverdue  ? "border-red-300 bg-red-50 text-red-700" :
                                         "border-amber-200 bg-amber-50 text-amber-700"
                          }`}>
                            {isApplied ? "Applied" : isOverdue ? "Overdue" : "Scheduled"}
                          </span>
                        </td>
                        <td className="px-3 py-1.5 border-r border-gray-100 max-w-[160px] truncate text-slate-500" title={record.note || ""}>{record.note || "—"}</td>
                        <td className="px-3 py-1.5 whitespace-nowrap">
                          <div className="flex items-center gap-1">
                            {!isApplied && (
                              <button onClick={() => handleApplyReview(record.id)}
                                className={`inline-flex items-center gap-1 border px-2 py-1 text-[10px] font-black transition-colors ${isOverdue ? "border-red-300 bg-red-50 text-red-700 hover:bg-red-100" : "border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"}`}
                                title="Apply to billing schedule">
                                <FaCheck size={8} /> Apply
                              </button>
                            )}
                            {!isApplied && (
                              <button onClick={() => handleEditReview(record)}
                                className="border border-slate-200 bg-white px-2 py-1 text-[10px] font-black text-slate-600 hover:border-[#0B3B2E] hover:text-[#0B3B2E] transition-colors"
                                title="Edit">
                                <FaEdit size={9} />
                              </button>
                            )}
                            {isApplied && (
                              <button onClick={() => handleSendNotice(record)} disabled={sendingNotice}
                                className="inline-flex items-center gap-1 border border-slate-200 bg-white px-2 py-1 text-[10px] font-black text-slate-500 hover:border-emerald-400 hover:text-emerald-700 disabled:opacity-50 transition-colors"
                                title="Send rent notice to tenant">
                                <FaSms size={8} />
                              </button>
                            )}
                            <button
                              onClick={() => handleDeleteReview(record.id)}
                              disabled={isApplied}
                              className={`border px-2 py-1 text-[10px] font-black transition-colors ${isApplied ? "cursor-not-allowed border-slate-100 bg-slate-50 text-slate-300" : "border-rose-200 bg-rose-50 text-rose-600 hover:bg-rose-100"}`}
                              title={isApplied ? "Applied reviews are locked" : "Delete"}>
                              <FaTrash size={9} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    );
  };

  const handlePrintReceipt = (receipt) => {
    const amount = Number(receipt.amount || 0);
    const printed = printDocument({
      company: currentCompany,
      docType: "Rent Receipt",
      docNumber: receipt.receiptNumber || "",
      status: { label: receipt.isConfirmed ? "Confirmed" : "Pending", tone: receipt.isConfirmed ? "success" : "warning" },
      meta: [["Payment date", formatPrintDate(receipt.paymentDate)]],
      parties: [{ heading: "Received from", name: tenant?.name || tenant?.tenantName || "-" }],
      details: [
        ["Reference", receipt.referenceNumber || "-"],
        ["Payment method", receipt.paymentMethod || "-"],
        ["Payment type", receipt.paymentType || "-"],
      ],
      totals: [{ label: "Amount received", value: `Ksh ${formatPrintMoney(amount)}`, hero: true }],
      amountWords: { amount, currency: currentCompany?.baseCurrency || "KES" },
      footerNote: "Thank you for your payment",
    });
    if (!printed) toast.error("Pop-up blocked — allow pop-ups for this site to print");
  };

  const renderContent = () => {
    switch (activeTab) {
      case "statement":
        return renderStatement();
      case "billing":
        return renderBillingSchedule();
      case "reviews":
        return renderRentReviewsAndEscalations();
      default:
        return renderStatement();
    }
  };

  // No full-page blocking spinner: the page shell (header, toolbar, table) renders
  // immediately and backfills as getTenantStatementBundle resolves, matching the
  // "never blank already-structured content" convention used across the PMS pages —
  // every tenant-dependent value below is already null-safe via optional chaining.
  if (!tenantLoading && !tenant) {
    return (
      <DashboardLayout>
        <div className="flex items-center justify-center h-full">
          <div className="text-center">
            <h1 className="text-2xl font-bold text-gray-900 mb-2">Tenant Not Found</h1>
            <p className="text-gray-600 mb-4">The tenant you're looking for doesn't exist.</p>
            <button
              onClick={() => navigate("/tenants")}
              className={`${MILIK_GREEN} hover:bg-[#0A3127] text-white px-3 py-1.5 text-xs font-bold flex items-center gap-2 mx-auto`}
            >
              <FaArrowLeft size={11} />
              Back to Tenants
            </button>
          </div>
        </div>
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout lockContentScroll>
      <div className="flex h-full min-h-0 flex-col overflow-hidden bg-gradient-to-br from-slate-50 via-white to-slate-100 p-2">
        <div className="mx-auto flex h-full min-h-0 w-full flex-col overflow-hidden" style={{ maxWidth: "98%" }}>
          <div className="print-only-header" style={{ display: "none" }}>
            <div style={{ textAlign: "center", paddingBottom: "10px", marginBottom: "10px" }}>
              <h1
                style={{
                  fontSize: "26px",
                  fontWeight: "bold",
                  color: "#165946",
                  marginBottom: "12px",
                  letterSpacing: "1px",
                }}
              >
                {currentCompany?.companyName || currentCompany?.name || "System Admin"}
              </h1>
              {currentCompany?.companyEmail && (
                <p style={{ fontSize: "13px", color: "#4B5563", marginBottom: "3px" }}>
                  Email: {currentCompany.companyEmail}
                </p>
              )}
              {currentCompany?.companyPhone && (
                <p style={{ fontSize: "13px", color: "#4B5563", marginBottom: "3px" }}>
                  Phone: {currentCompany.companyPhone}
                </p>
              )}
              {currentCompany?.companyAddress && (
                <p style={{ fontSize: "13px", color: "#4B5563", marginBottom: "10px" }}>
                  Address: {currentCompany.companyAddress}
                </p>
              )}
              <div style={{ borderBottom: "3px solid #165946", margin: "10px auto", width: "100%" }}></div>
            </div>
            <h2
              style={{
                fontSize: "20px",
                fontWeight: "bold",
                color: "#1F2937",
                textAlign: "center",
                marginBottom: "15px",
                textTransform: "uppercase",
                letterSpacing: "0.5px",
              }}
            >
              Tenant Statement
            </h2>
            <div
              style={{
                backgroundColor: "#F9FAFB",
                border: "2px solid #E5E7EB",
                borderRadius: "8px",
                padding: "15px",
                marginBottom: "20px",
              }}
            >
              <h3
                style={{
                  fontSize: "14px",
                  fontWeight: "bold",
                  color: "#165946",
                  marginBottom: "12px",
                  borderBottom: "1px solid #D1D5DB",
                  paddingBottom: "6px",
                }}
              >
                TENANT INFORMATION
              </h3>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
                <div>
                  <p style={{ fontSize: "11px", fontWeight: "bold", color: "#6B7280", marginBottom: "3px" }}>
                    {termTenant} Name
                  </p>
                  <p style={{ fontSize: "13px", fontWeight: "600", color: "#1F2937" }}>
                    {tenant?.tenantName || tenant?.name || "-"}
                  </p>
                </div>
                <div>
                  <p style={{ fontSize: "11px", fontWeight: "bold", color: "#6B7280", marginBottom: "3px" }}>
                    {termUnit} Number
                  </p>
                  <p style={{ fontSize: "13px", fontWeight: "600", color: "#1F2937" }}>
                    {resolveTenantUnitNumber(tenant)}
                  </p>
                </div>
                <div>
                  <p style={{ fontSize: "11px", fontWeight: "bold", color: "#6B7280", marginBottom: "3px" }}>
                    Property
                  </p>
                  <p style={{ fontSize: "13px", fontWeight: "600", color: "#1F2937" }}>
                    {resolveTenantPropertyName(tenant)}
                  </p>
                </div>
                <div>
                  <p style={{ fontSize: "11px", fontWeight: "bold", color: "#6B7280", marginBottom: "3px" }}>
                    Monthly {termRent}
                  </p>
                  <p style={{ fontSize: "13px", fontWeight: "600", color: "#1F2937" }}>
                    Ksh {(tenantLease?.rentAmount || tenant?.rent || 0).toLocaleString()}
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div className="sticky top-0 z-30 flex-shrink-0 overflow-hidden border border-slate-200 bg-white shadow-sm no-print">
            {/* ── Tenant meta bar ── */}
            <div className="flex items-center gap-1.5 overflow-x-auto border-b border-slate-100 px-2 py-1 bg-[#0B3B2E]/[0.03]">
              <button onClick={() => navigate("/tenants")} className="h-6 shrink-0 flex items-center gap-1 border border-slate-200 bg-white px-2 text-[10px] font-bold text-slate-700 hover:bg-slate-50 transition-colors">
                <FaArrowLeft size={9} /> Back
              </button>
              <div className="mx-0.5 h-4 w-px shrink-0 bg-slate-200" />
              {/* Tenant name */}
              <span className="shrink-0 border border-orange-200 bg-orange-50 px-2 py-0.5 text-[10px] font-black text-orange-700">
                {tenant?.tenantName || tenant?.name || "Loading…"}
              </span>
              {/* Lease status */}
              {(() => {
                const status = String(tenantLease?.status || "").toLowerCase();
                const cfg = status === "active"
                  ? { cls: "border-emerald-200 bg-emerald-50 text-emerald-700", label: "Active Lease" }
                  : status === "terminated" || status === "cancelled"
                  ? { cls: "border-red-200 bg-red-50 text-red-700", label: status === "terminated" ? "Terminated" : "Cancelled" }
                  : status === "expired"
                  ? { cls: "border-amber-200 bg-amber-50 text-amber-700", label: "Expired" }
                  : status
                  ? { cls: "border-slate-200 bg-slate-50 text-slate-600", label: status.charAt(0).toUpperCase() + status.slice(1) }
                  : null;
                return cfg ? <span className={`shrink-0 border px-2 py-0.5 text-[10px] font-black ${cfg.cls}`}>{cfg.label}</span> : null;
              })()}
              <span className="shrink-0 border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                {termUnit} {resolveTenantUnitNumber(tenant)}
              </span>
              <span className="shrink-0 border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                {resolveTenantPropertyName(tenant)}
              </span>
              {/* Lease/unit picker — only shown for multi-unit tenants. Billing Schedule,
                  Rent Reviews/Escalations and the lease badge/dates above all operate on
                  whichever lease is picked here; single-unit tenants never see this and
                  nothing changes for them. */}
              {tenantLeases.length > 1 && (
                <div className="flex shrink-0 items-center gap-1">
                  <span className="text-[9px] font-bold uppercase tracking-wide text-slate-400">Lease:</span>
                  <AppSelect
                    value={isCombinedScheduleView ? "ALL_UNITS" : (safeId(tenantLease?._id) || null)}
                    onChange={(v) => setSelectedLeaseId(v || "")}
                    options={[
                      { value: "ALL_UNITS", label: `All ${termUnit}s (Combined)` },
                      ...tenantLeases.map((lease) => ({
                        value: safeId(lease?._id),
                        label: `${termUnit} ${lease?.unit?.unitNumber || lease?.unit?.unitName || lease?.unit?.name || "—"}`,
                      })),
                    ]}
                    compact
                  />
                </div>
              )}
              {tenant?.phone && (
                <span className="shrink-0 border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                  {tenant.phone}
                </span>
              )}
              {(tenantLease?.startDate || tenant?.moveInDate) && (
                <span className="shrink-0 border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-500">
                  Since {new Date(tenantLease?.startDate || tenant.moveInDate).toLocaleDateString("en-KE", { day: "2-digit", month: "short", year: "numeric" })}
                </span>
              )}
              <div className="mx-0.5 h-4 w-px shrink-0 bg-slate-200 ml-auto" />
              {/* Always-visible actions */}
              <button onClick={() => navigate(`/receipts/${tenantId}`)} className="h-6 shrink-0 flex items-center gap-1 border border-slate-200 bg-white px-2 text-[10px] font-bold text-slate-700 hover:bg-slate-50 transition-colors">
                <FaMoneyBillWave size={9} /> Receipts
              </button>
              <button onClick={handlePrint} className="h-6 shrink-0 flex items-center gap-1 border border-slate-200 bg-white px-2 text-[10px] font-bold text-slate-700 hover:bg-slate-50 transition-colors">
                <FaPrint size={9} /> Print
              </button>
              <button onClick={handleDownload} className="h-6 shrink-0 flex items-center gap-1 border border-slate-200 bg-white px-2 text-[10px] font-bold text-slate-700 hover:bg-slate-50 transition-colors">
                <FaDownload size={9} /> PDF
              </button>
              <div className="mx-0.5 h-3.5 w-px shrink-0 bg-slate-200" />
              <button
                onClick={handleSendStatementSms}
                disabled={sendingStatementSms || !tenant?.phone}
                title={!tenant?.phone ? "No phone number on record" : "Send statement summary via SMS"}
                className="h-6 shrink-0 flex items-center gap-1 border border-slate-200 bg-white px-2 text-[10px] font-bold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 transition-colors"
              >
                <FaSms size={9} /> {sendingStatementSms ? "Sending…" : "SMS"}
              </button>
              <button
                onClick={handleSendStatementEmail}
                disabled={sendingStatementEmail || !tenant?.email}
                title={!tenant?.email ? "No email address on record" : "Email statement to tenant"}
                className="h-6 shrink-0 flex items-center gap-1 border border-slate-200 bg-white px-2 text-[10px] font-bold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 transition-colors"
              >
                <FaEnvelope size={9} /> {sendingStatementEmail ? "Sending…" : "Email"}
              </button>
            </div>
            {/* ── Tab bar ── */}
            <div className="flex overflow-x-auto bg-slate-50 border-t border-slate-100">
              {tabs.map((tab) => (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex h-8 shrink-0 items-center justify-center gap-1.5 border-r border-slate-200 px-3 text-[10px] transition-colors ${
                    activeTab === tab.id
                      ? "border-b-[2px] border-b-[#0B3B2E] bg-white text-[#0B3B2E] font-black shadow-sm"
                      : "border-b-[2px] border-b-transparent font-semibold text-slate-400 hover:bg-white hover:text-slate-700"
                  }`}
                >
                  <span className={activeTab === tab.id ? "text-[#0B3B2E]" : "text-slate-400"}>{tab.icon}</span>
                  <span>{tab.label}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="mt-2 min-h-0 flex-1 overflow-hidden">{renderContent()}</div>
        </div>
      </div>

      <style>{`
        @media print {
          @page {
            margin: 0.75in;
            size: A4;
          }

          body {
            background: white !important;
            -webkit-print-color-adjust: exact;
            print-color-adjust: exact;
          }

          .fixed {
            display: none !important;
          }

          .pt-36 {
            padding-top: 0 !important;
          }

          .pt-4 {
            padding-top: 0 !important;
          }

          .pb-20 {
            padding-bottom: 0 !important;
          }

          .print-only-header {
            display: block !important;
            page-break-after: avoid;
          }

          button {
            display: none !important;
          }

          input[type="checkbox"] {
            display: none !important;
          }

          .no-print {
            display: none !important;
          }

          .tabs-container {
            display: none !important;
          }

          .tabs-container .flex {
            display: none !important;
          }

          .filter-section {
            display: none !important;
          }

          .tab-content {
            display: none !important;
          }

          .statement-tab {
            display: block !important;
            height: auto !important;
            min-height: 0 !important;
            overflow: visible !important;
            border: 0 !important;
            box-shadow: none !important;
          }

          .statement-tab > .transaction-scroll-area {
            height: auto !important;
            min-height: 0 !important;
            max-height: none !important;
            overflow: visible !important;
          }

          .statement-tab > .transaction-scroll-area table {
            width: 100% !important;
            font-size: 9px !important;
          }

          .statement-tab > .transaction-scroll-area thead tr {
            position: static !important;
            background: #0B3B2E !important;
            color: #fff !important;
          }

          .statement-tab > .transaction-scroll-area th,
          .statement-tab > .transaction-scroll-area td {
            padding: 4px 5px !important;
            border: 1px solid #D1D5DB !important;
          }

          .statement-tab > .transaction-scroll-area + div {
            display: block !important;
            border: 1px solid #E5E7EB !important;
            background: #fff !important;
            padding: 6px 8px !important;
            font-size: 9px !important;
          }

          .bg-gradient-to-br {
            background: white !important;
          }

          .shadow-sm, .shadow-md, .shadow-lg {
            box-shadow: none !important;
          }

          .print-tenant-info {
            background: white !important;
            border: 2px solid #E5E7EB !important;
            padding: 15px !important;
            margin-bottom: 20px !important;
            page-break-after: avoid;
          }

          .print-tenant-info p {
            font-size: 12px !important;
          }

          .transaction-table {
            height: auto !important;
            break-inside: avoid;
          }

          .transaction-table tbody {
            page-break-inside: avoid;
          }

          .transaction-table tr {
            page-break-inside: avoid;
            page-break-after: auto;
          }

          .bg-blue-600, .bg-green-600, .bg-orange-600, .bg-red-600 {
            background-color: white !important;
            border: 1px solid #000 !important;
          }

          .text-gray-600, .text-gray-700 {
            color: #000 !important;
          }

          .bg-white {
            border: 1px solid #E5E7EB !important;
          }

          .bg-blue-50, .bg-orange-50, .bg-green-50 {
            background: white !important;
            border: 2px solid #165946 !important;
          }

          .print-footer {
            display: block !important;
            margin-top: 40px;
            padding-top: 20px;
            border-top: 1px solid #E5E7EB;
            text-align: center;
            font-size: 11px;
            color: #6B7280;
          }
        }
      `}</style>

      <SingleBookingModal
        isOpen={showInvoiceModal}
        onClose={() => { setShowInvoiceModal(false); setSelectedSchedulePeriod(null); }}
        onSuccess={() => {
          setShowInvoiceModal(false);
          setSelectedSchedulePeriod(null);
          setSelectedSchedules([]);
          setInvoiceRefresh((v) => v + 1);
        }}
        tenants={tenant ? [tenant] : []}
        activeProperties={propertiesFromStore}
        leases={leasesFromStore}
        companyBillingPeriods={companyTaxConfig?.billingPeriods || []}
        companyTaxConfig={normalizedTaxConfig}
        existingInvoices={tenantInvoices}
        lockedTenant={tenant}
        lockedMonth={selectedSchedulePeriod?.month}
        lockedYear={selectedSchedulePeriod?.year}
      />
    </DashboardLayout>
  );
};

export default TenantStatement;