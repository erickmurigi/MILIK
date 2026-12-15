import React, { useCallback, useState, useEffect, useMemo } from "react";
import { fmtDate } from "../../utils/dates";
import { useTerms } from "../../hooks/useTerm";
import StatementLedgerTab from "../../components/common/StatementLedgerTab";
import PortalMenu from "../../components/common/PortalMenu";
import ReceiptAllocationWorkspace from "../../components/Receipts/ReceiptAllocationWorkspace";
import { billTargetIds, buildBillTrace, isCreditNote, sumAppliedToBills } from "../../utils/allocationTrace";
import { hasCompanyPermission } from "../../utils/permissions";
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
  selectCurrentUser,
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
  applyLeaseReviewNow,
  getLeaseReviewArrears,
  billLeaseReviewArrears,
  sendCommunicationMessage,
} from "../../redux/apiCalls";
import { deleteTenantInvoicesBatch } from "../../redux/invoiceApi";
import DashboardLayout from "../../components/Layout/DashboardLayout";
import SingleBookingModal from "./SingleBookingModal";
import TurnoverRentPanel from "./TurnoverRentPanel";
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

// Thin-row text for a receipt; the full allocation list moves into the expandable row.
const buildTenantStatementReceiptShort = (payment = {}) => {
  const reference = cleanStatementPart(payment?.referenceNumber || "");
  return reference ? `Payment received · Ref ${reference}` : "Payment received";
};

// What one receipt paid, line by line, for the expanded statement row.
const buildTenantStatementReceiptDetails = (payment = {}, invoiceMap = new Map()) => {
  const lines = getReceiptAllocationRows(payment).map((row) => {
    const invoiceId = String(row?.invoice || row?.invoiceId || "");
    const invoice = invoiceMap.get(invoiceId) || null;
    const period = formatStatementLongPeriod(invoice?.invoiceDate || invoice?.createdAt || row?.invoiceDate);
    const label = cleanStatementPart(getReceiptAllocationLabel(row)).replace(/\s*·\s*/g, " ");
    return {
      label: [label, period].filter(Boolean).join(" · "),
      ref: row?.invoiceNumber || invoice?.invoiceNumber || invoice?.noteNumber || "",
      amount: Math.abs(Number(row?.appliedAmount || 0)),
    };
  }).filter((line) => line.amount > 0.004);
  const unapplied = Math.abs(Number(payment?.allocationSummary?.unapplied || 0));
  if (unapplied > 0.004) lines.push({ label: "Not yet allocated (credit)", ref: "", amount: unapplied });
  return lines;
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
  // Backdated review: { leaseId, review, preview, loading, billing } for the arrears panel
  const [arrearsPanel, setArrearsPanel] = useState(null);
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
  const currentUser = useSelector(selectCurrentUser);
  // the receipt open in the allocation workspace, right here on the statement (no navigation)
  const [workspaceReceipt, setWorkspaceReceipt] = useState(null);
  const canReallocateReceipt = Boolean(currentUser?.isSystemAdmin) || hasCompanyPermission(currentUser || {}, currentCompany, "receipts", "reallocate", "propertyManagement");
  const canMoveReceiptToPrepayment = Boolean(currentUser?.isSystemAdmin) || hasCompanyPermission(currentUser || {}, currentCompany, "receipts", "movePrepayment", "propertyManagement");
  const { tenant: termTenant, rent: termRent, landlord: termLandlord, unit: termUnit } = useTerms("tenant", "rent", "landlord", "unit");
  const { propertiesLoaded, unitsLoaded, utilitiesLoaded } = useEntityCache(currentCompany?._id);
  const [tenantData, setTenantData] = useState(null);
  const [tenantLoading, setTenantLoading] = useState(true);
  const leasesFromStore = useSelector(selectAllLeases);
  const [tenantPayments, setTenantPayments] = useState([]);
  const unitsFromStore = useSelector(selectAllUnits);
  const unitLookupForWorkspace = useMemo(() => new Map((unitsFromStore || []).map((u) => [String(u._id), u])), [unitsFromStore]);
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
        shortDescription: buildTenantStatementReceiptShort(payment),
        details: buildTenantStatementReceiptDetails(payment, invoiceMap),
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
      const allocatedAmount = sumAppliedToBills(allocations);
      const unappliedAmount = round2(Math.max(0, Math.abs(Number(
        receipt?.allocationSummary?.unapplied ?? Math.abs(Number(receipt?.amount || 0)) - allocatedAmount
      ))));
      return {
        receiptId: safeId(receipt),
        receiptNumber: receipt?.receiptNumber || receipt?.referenceNumber || "-",
        paymentDate: receipt?.paymentDate || receipt?.createdAt || null,
        paymentType: receipt?.paymentType || "rent",
        paymentMethod: String(receipt?.paymentMethod || "").replaceAll("_", " "),
        referenceNumber: receipt?.referenceNumber || "",
        cashbookLabel: receipt?.paidDirectToLandlord ? "Direct to landlord" : receipt?.cashbook || "",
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
    const buildRow = (doc, numField) => ({
      invoiceId: safeId(doc),
      targetIds: billTargetIds(doc),
      kind: !doc?.noteType ? "invoice" : isCreditNote(doc) ? "credit note" : "debit note",
      invoiceNumber: doc?.[numField] || doc?.invoiceNumber || "-",
      invoiceDate: doc?.invoiceDate || doc?.noteDate || doc?.createdAt || null,
      categoryLabel: getInvoiceCategoryLabel(doc),
      ...buildBillTrace(doc, appliedByInvoice),
    });

    const invoiceRows = validTenantInvoices.map((inv) => buildRow(inv, "invoiceNumber"));
    const noteRows = tenantInvoiceNotes
      .filter((n) => !["cancelled", "reversed"].includes(String(n?.status || "").toLowerCase()))
      .map((n) => buildRow(n, "noteNumber"));
    const allRows = [...invoiceRows, ...noteRows];

    return {
      receipts: allocationReceiptRows,
      invoices: allRows,
      receiptMap: new Map(allocationReceiptRows.map((item) => [item.receiptId, item])),
      invoiceMap: new Map(allRows.flatMap((item) => item.targetIds.map((id) => [id, item]))),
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

  // The tenant's invoice list, filtered to one invoice (its route takes the tenant's id).
  const openInvoice = useCallback((invoiceNo) => {
    navigate(`/invoices/rental/${tenantId}`, { state: { listFilters: { invoiceNo } } });
  }, [navigate, tenantId]);

  // Opens the allocation workspace over the statement. With no receipt given (e.g. "Allocate now"),
  // it opens the oldest receipt that still has money not allocated; failing that, the Receipts page.
  const openReceiptAllocationWorkspace = useCallback((receiptId = "") => {
    const find = (id) => activeTenantReceipts.find((item) => safeId(item) === String(id)) || tenantPayments.find((item) => safeId(item) === String(id)) || null;
    let receipt = receiptId ? find(receiptId) : null;
    if (!receipt && !receiptId) {
      const firstUnapplied = allocationReceiptRows.find((row) => row.unappliedAmount > 0.004);
      receipt = firstUnapplied ? find(firstUnapplied.receiptId) : null;
    }
    if (receipt) { setWorkspaceReceipt(receipt); return; }
    navigate(`/receipts/${tenantId}`, { state: { ...(location.state || {}), tabTitle: "Receipts" } });
  }, [activeTenantReceipts, tenantPayments, allocationReceiptRows, navigate, tenantId, location.state]);

  // After an allocation is saved: refresh receipts, invoices, notes and deposit in place, so the
  // statement, trace drawer and balance reflect the change straight away.
  const refreshAfterAllocation = useCallback(async () => {
    try {
      const bundle = await getTenantStatementBundle(tenantId);
      setTenantPayments(bundle.receipts?.items ?? []);
      setTenantInvoices(Array.isArray(bundle.invoices) ? bundle.invoices : []);
      setTenantInvoiceNotes(Array.isArray(bundle.invoiceNotes) ? bundle.invoiceNotes : []);
      setDepositPosition(bundle.deposit || null);
    } catch {
      toast.warning("Saved. Refresh the page to see the updated statement.");
    }
  }, [tenantId]);

  const openArrearsPanel = useCallback(async (leaseId, review, { quietIfNone = false } = {}) => {
    if (!leaseId || !review?.id) return;
    if (!quietIfNone) setArrearsPanel({ leaseId, review, preview: null, loading: true });
    try {
      const preview = await getLeaseReviewArrears(leaseId, review.id);
      if (quietIfNone && (!preview?.lines?.length || preview.billed)) return;
      setArrearsPanel({ leaseId, review, preview, loading: false });
    } catch (error) {
      if (!quietIfNone) {
        setArrearsPanel(null);
        toast.error(error?.response?.data?.message || "Could not work out the arrears");
      }
    }
  }, []);

  const confirmBillArrears = useCallback(async () => {
    if (!arrearsPanel?.preview || arrearsPanel.billing) return;
    setArrearsPanel((prev) => ({ ...prev, billing: true }));
    try {
      const result = await billLeaseReviewArrears(arrearsPanel.leaseId, arrearsPanel.review.id);
      toast.success(`${result.total >= 0 ? "Arrears billed" : "Credit raised"}: ${(result.documents || []).join(", ")}`);
      if (result.skipped?.length) toast.warning(`${result.skipped.length} paid invoice(s) had nothing left to credit — the tenant keeps that as credit.`);
      setArrearsPanel(null);
      if (currentCompany?._id) await getLeases(dispatch, currentCompany._id, null, tenantId);
      await refreshAfterAllocation();
    } catch (error) {
      toast.error(error?.response?.data?.message || "Could not bill the arrears");
      setArrearsPanel((prev) => (prev ? { ...prev, billing: false } : prev));
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [arrearsPanel, currentCompany?._id, dispatch, tenantId]);


  // useMemo: this panel builds ~200 lines of JSX from already-memoized trace data.
  // Previously rebuilt on every render; now only recomputed when trace data or selection changes.
  const allocationTracePanelJsx = useMemo(() => {
    if (!allocationTraceTarget?.kind) return null;
    const trace = selectedAllocationTrace;
    const isReceipt = allocationTraceTarget.kind === "receipt";
    const kes = (n) => `KES ${Number(n || 0).toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const openBill = (bill) => {
      if (bill.kind === "invoice") openInvoice(bill.invoiceNumber);
      else navigate(`/invoices/notes?type=${bill.kind === "credit note" ? "credit" : "debit"}`);
    };
    const chip = (label, value, cls = "border-slate-200 bg-white text-slate-800") => (
      <span key={label} className={`flex items-baseline gap-1.5 border px-1.5 py-0.5 ${cls}`}>
        <span className="text-[9px] font-bold uppercase tracking-wide text-slate-500">{label}</span>
        <span className="text-[11px] font-black tabular-nums">{value}</span>
      </span>
    );
    const th = "px-3 py-1.5 text-[10px] font-black uppercase tracking-widest";

    return (
      <div className="fixed inset-0 z-[60] flex justify-end no-print" role="dialog" aria-modal="true" aria-label="Allocation trace">
        <button type="button" aria-label="Close trace" onClick={() => setAllocationTraceTarget(null)} className="absolute inset-0 bg-slate-900/25" />
        <div className="relative flex h-full w-full max-w-[560px] flex-col border-l border-slate-200 bg-white shadow-xl">
          {/* header */}
          <div className="flex items-center gap-2 border-b border-slate-200 px-3 py-2">
            <div className="min-w-0 flex-1">
              <p className="text-[9px] font-bold uppercase tracking-widest text-slate-500">{isReceipt ? "Receipt" : trace?.kind || "Invoice"} · allocation</p>
              <p className="truncate text-[14px] font-black text-slate-900">{trace ? (isReceipt ? trace.receiptNumber : trace.invoiceNumber) : "Not found"}</p>
            </div>
            {isReceipt && trace && canReallocateReceipt && (
              <button
                type="button"
                onClick={() => setWorkspaceReceipt(activeTenantReceipts.find((r) => safeId(r) === trace.receiptId) || null)}
                className="inline-flex h-7 items-center gap-1.5 bg-[#0B3B2E] px-3 text-[11px] font-black text-white hover:bg-[#0A3127]"
              >
                Reallocate
              </button>
            )}
            <button type="button" onClick={() => setAllocationTraceTarget(null)} aria-label="Close" className="flex h-7 w-7 items-center justify-center border border-slate-300 bg-white text-slate-600 hover:bg-slate-100">
              <FaTimes size={11} />
            </button>
          </div>

          <div className="min-h-0 flex-1 space-y-3 overflow-auto p-3">
            {!trace && (
              <p className="border border-dashed border-slate-200 bg-slate-50 px-3 py-4 text-center text-[11px] text-slate-600">
                This record is no longer on the statement.
              </p>
            )}

            {isReceipt && trace && (
              <>
                <p className="text-[11px] text-slate-600">
                  {[trace.paymentDate ? fmtDate(trace.paymentDate) : "", trace.paymentMethod, trace.referenceNumber ? `Ref ${trace.referenceNumber}` : "", trace.cashbookLabel].filter(Boolean).join(" · ")}
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {chip("Amount", kes(trace.amount))}
                  {chip("Applied to bills", kes(trace.allocatedAmount))}
                  {trace.unappliedAmount > 0.004
                    ? chip("Not allocated", kes(trace.unappliedAmount), "border-amber-200 bg-amber-50 text-amber-800")
                    : chip("Status", "Fully applied", "border-emerald-200 bg-emerald-50 text-emerald-700")}
                </div>
                {trace.allocations.length === 0 ? (
                  <p className="border border-dashed border-slate-200 bg-slate-50 px-3 py-3 text-center text-[11px] text-slate-500">This receipt isn't applied to any bill yet.</p>
                ) : (
                  <table className="w-full border border-slate-200 text-[11px]">
                    <thead className="bg-[#0B3B2E] text-white">
                      <tr>
                        <th className={`${th} text-left`}>Bill</th>
                        <th className={`${th} text-right`}>Amount</th>
                        <th className={`${th} text-right`}>Bill balance</th>
                      </tr>
                    </thead>
                    <tbody>
                      {trace.allocations.map((row) => {
                        const bill = allocationTraceData.invoiceMap.get(row.invoiceId);
                        const num = row.invoiceNumber !== "-" ? row.invoiceNumber : bill?.invoiceNumber || "";
                        return (
                          <tr key={`${trace.receiptId}-${row.invoiceId}-${row.label}`} className="border-b border-slate-100 last:border-0">
                            <td className="px-3 py-1.5">
                              {num && bill
                                ? <button type="button" onClick={() => openBill(bill)} className="font-bold text-[#0B3B2E] hover:underline">{num}</button>
                                : <span className="font-bold text-slate-700">{num || (row.invoiceId ? "—" : "Not allocated")}</span>}
                              <span className="text-slate-500"> · {row.label}</span>
                            </td>
                            <td className="whitespace-nowrap px-3 py-1.5 text-right font-semibold tabular-nums text-slate-900">{kes(row.appliedAmount)}</td>
                            <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums text-slate-600">{num ? kes(row.afterOutstanding) : "—"}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </>
            )}

            {!isReceipt && trace && (
              <>
                <p className="text-[11px] text-slate-600">
                  {[trace.categoryLabel, trace.invoiceDate ? fmtDate(trace.invoiceDate) : ""].filter(Boolean).join(" · ")}
                  {" · "}
                  <button type="button" onClick={() => openBill(trace)} className="font-bold text-[#0B3B2E] hover:underline">Open {trace.kind}</button>
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {chip("Amount", kes(trace.amount))}
                  {trace.kind !== "credit note" && chip("Paid by receipts", kes(trace.appliedAmount))}
                  {trace.kind === "credit note"
                    ? chip("Status", "Credited to tenant", "border-emerald-200 bg-emerald-50 text-emerald-700")
                    : trace.outstandingAmount > 0.004
                    ? chip("Still owed", kes(trace.outstandingAmount), "border-red-200 bg-red-50 text-red-700")
                    : chip("Status", "Paid", "border-emerald-200 bg-emerald-50 text-emerald-700")}
                </div>
                {trace.receiptApplications.length === 0 ? (
                  <p className="border border-dashed border-slate-200 bg-slate-50 px-3 py-3 text-center text-[11px] text-slate-500">{trace.kind === "credit note" ? "A credit note lowers what the tenant owes, so no receipt pays it." : `No receipt has paid this ${trace.kind} yet.`}</p>
                ) : (
                  <table className="w-full border border-slate-200 text-[11px]">
                    <thead className="bg-[#0B3B2E] text-white">
                      <tr>
                        <th className={`${th} text-left`}>Paid by</th>
                        <th className={`${th} text-right`}>Applied</th>
                        <th className="w-24" />
                      </tr>
                    </thead>
                    <tbody>
                      {trace.receiptApplications.map((row) => (
                        <tr key={`${trace.invoiceId}-${row.receiptId}-${row.appliedAmount}`} className="border-b border-slate-100 last:border-0">
                          <td className="px-3 py-1.5">
                            <span className="font-bold text-slate-900">{row.receiptNumber}</span>
                            <span className="text-slate-500"> · {row.receiptDate ? fmtDate(row.receiptDate) : "—"} · {row.label}</span>
                          </td>
                          <td className="whitespace-nowrap px-3 py-1.5 text-right font-semibold tabular-nums text-slate-900">{kes(row.appliedAmount)}</td>
                          <td className="px-2 py-1 text-right">
                            {canReallocateReceipt && (
                              <button
                                type="button"
                                onClick={() => openReceiptAllocationWorkspace(row.receiptId)}
                                className="h-6 border border-slate-300 bg-white px-2 text-[10px] font-bold text-slate-700 hover:bg-slate-50"
                              >
                                Reallocate
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    );
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allocationTraceData, allocationTraceTarget, selectedAllocationTrace, openReceiptAllocationWorkspace, canReallocateReceipt, activeTenantReceipts]);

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
    // Recurring charges from the company's charge types (service charge, parking...) are billed once
    // per tenant with the main unit's rent
    const isMainUnitLease = !leaseUnitId || leaseUnitId === safeId(tenant?.unit?._id || tenant?.unit);
    const activeChargeCodes = new Set((companyTaxConfig?.chargeTypes || []).filter((t) => t?.isActive !== false).map((t) => String(t.code)));
    const tenantChargeRows = isMainUnitLease
      ? (Array.isArray(tenant?.recurringCharges) ? tenant.recurringCharges : []).filter((r) => Number(r?.amount) > 0 && activeChargeCodes.has(String(r?.chargeType)))
      : [];
    const chargesPerCycle = tenantChargeRows.reduce((sum, r) => sum + Number(r.amount || 0), 0);
    const chargeNames = tenantChargeRows.map((r) => r.label || r.chargeType);
    const invoicesByPeriodKey = new Map();
    const invoicesByPeriodDesc = new Map();
    tenantInvoices.forEach(inv => {
      const status = String(inv?.status || "").toLowerCase();
      if (["cancelled", "reversed"].includes(status)) return;
      const isChargeTypeInvoice = String(inv?.category || "").toUpperCase() === "OTHER_CHARGE" && String(inv?.metadata?.billItemKey || "").startsWith("charge:");
      if (!SCHEDULE_CATEGORIES.has(String(inv?.category || "").toUpperCase()) && !isChargeTypeInvoice) return;
      if (["rent_review_arrears", "turnover_rent"].includes(String(inv?.metadata?.billItemKey || ""))) return; // a top-up, not a period's rent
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
        charges: chargesPerCycle * selectedBillingPeriod.durationInMonths,
        chargeNames,
        booked: hasCreatedInvoice ? "Yes" : "No",
        frozen: isFrozen ? "Yes" : "No",
        invoice: hasCreatedInvoice ? createdInvoiceNumber : "-",
        invoiceLinks: periodInvoices.filter((item) => item?.invoiceNumber).map((item) => ({ id: safeId(item), number: item.invoiceNumber })),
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
            charges: 0,
            chargeNames: [],
            invoiceParts: [],
            invoiceLinks: [],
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
        acc.charges += row.charges || 0;
        (row.chargeNames || []).forEach((name) => {
          if (!acc.chargeNames.includes(name)) acc.chargeNames.push(name);
        });
        if (row.invoice && row.invoice !== "-") {
          row.invoice.split(",").map((n) => n.trim()).filter(Boolean).forEach((num) => {
            if (!acc.invoiceParts.includes(num)) acc.invoiceParts.push(num);
          });
        }
        (row.invoiceLinks || []).forEach((link) => {
          if (!acc.invoiceLinks.some((l) => l.id === link.id)) acc.invoiceLinks.push(link);
        });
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
      totUtil += (r.utility || 0) + (r.charges || 0);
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
    // What was collected, by deposit invoice (e.g. Security deposit 11,000 + Water deposit 500), when
    // the invoices add up to the collected figure; otherwise one "Deposit collected" line.
    const depositInvoices = validTenantInvoices.filter((inv) => String(inv?.category || "").toUpperCase() === "DEPOSIT_CHARGE");
    const invoicedDeposits = depositInvoices.reduce((sum, inv) => sum + Number(inv.amount || 0), 0);
    const depositLabel = (inv) => {
      const meta = inv?.metadata || {};
      const fromDescription = String(inv?.description || "").split(/\s[–—-]\s/)[0].trim();
      return String(meta.depositType || meta.billItemLabel || fromDescription || "Deposit").trim();
    };
    const lines = depositInvoices.length > 1 && Math.abs(invoicedDeposits - d.collected) < 0.01
      ? depositInvoices.map((inv) => ({ key: `c${safeId(inv)}`, date: inv.invoiceDate, label: `${depositLabel(inv)} collected · ${inv.invoiceNumber || ""}`, amount: Number(inv.amount || 0) }))
      : [{ key: "collected", label: "Deposit collected", amount: d.collected }];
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
  }, [depositPosition, tenantPayments, tenantDepositHolder, termTenant, validTenantInvoices]);

  const depositAccountJsx = depositAccount && (
    <div className="m-3 max-w-3xl border border-slate-200 bg-white">
      <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-3 py-1.5">
        <h3 className="text-[11px] font-black uppercase tracking-wide text-slate-800">
          Security deposit <span className="ml-1 font-semibold normal-case tracking-normal text-slate-500">· held by {depositAccount.holder}</span>
        </h3>
        <span className="text-[10px] text-slate-500">Separate from the balance above</span>
      </div>
      <table className="w-full text-[11px]">
        <tbody>
          {depositAccount.lines.map((line) => (
            <tr key={line.key} className="border-b border-slate-100">
              <td className="w-28 px-3 py-1.5 text-slate-500">{line.date ? fmtDate(line.date) : ""}</td>
              <td className="px-3 py-1.5 text-slate-800">{line.label}</td>
              <td className="px-3 py-1.5 text-right font-semibold tabular-nums text-slate-800">
                {line.amount < 0 ? "−" : ""}{Math.abs(line.amount).toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </td>
            </tr>
          ))}
          <tr className="bg-slate-50">
            <td />
            <td className="px-3 py-1.5 font-black text-slate-800">Still held</td>
            <td className="px-3 py-1.5 text-right font-black tabular-nums text-slate-900">
              KES {depositAccount.held.toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </td>
          </tr>
        </tbody>
      </table>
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
    const balLabel = (v) => `Ksh ${formatPrintMoney(Math.abs(v || 0), { decimals: 0 })}${v < -0.005 ? " Credit" : v > 0.005 ? " Owing" : ""}`;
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
        ["Balance", balLabel(printBalance)],
      ],
      columns: [
        { label: "Date", value: (t) => formatPrintDate(t.date) },
        { label: "Description", value: (t) => t.description || "—" },
        { label: "Type", value: (t) => t.type },
        { label: "Code", value: (t) => t.transactionCode || "—" },
        { label: "Amount", align: "right", bold: true, tone: (t) => (isDebitRow(t) ? "neg" : "pos"), value: (t) => `${isDebitRow(t) ? "+" : "-"}${money(Math.abs(t.amount || 0))}` },
        { label: "Balance", align: "right", tone: (t) => (t.balance > 0 ? "neg" : t.balance < 0 ? "pos" : "muted"), value: (t) => balLabel(t.balance || 0) },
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
        "Computer-generated statement. Owing = amount the tenant owes; Credit = amount in the tenant's favour.",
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
      extraChips={depositAccount ? [{ label: "Deposit held", value: `KES ${Number(depositAccount.held || 0).toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` }] : []}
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
      <div className="flex h-full min-h-0 flex-col overflow-hidden border border-slate-200 bg-white">
        <div className="sticky top-0 z-20 flex-shrink-0 border-b border-slate-200 bg-white">
          {/* ── Toolbar: deposit figures → filters → actions (one line) ── */}
          {(() => {
            const hasSel = selectedSchedules.length > 0;
            const hasOneSel = selectedSchedules.length === 1;
            const busy = savingScheduleAction;
            const chip = (label, value, cls = "border-slate-200 bg-white text-slate-800") => (
              <span key={label} className={`flex shrink-0 items-baseline gap-1.5 border px-1.5 py-0.5 ${cls}`}>
                <span className="text-[9px] font-bold uppercase tracking-wide text-slate-500">{label}</span>
                <span className="text-[11px] font-black tabular-nums">{value}</span>
              </span>
            );
            const holder = String(tenantDepositHolder || "").toLowerCase() === "landlord" ? "Landlord" : "Manager";
            const refundedTotal = depositPosition ? depositPosition.refunded + depositPosition.landlordRefunded : 0;
            // Actions only exist for a selection; Edit is one real row at a time (never the combined view).
            const actions = [
              { key: "create", label: "Create invoice", icon: <FaFileInvoiceDollar size={10} />, onClick: handleCreateInvoices, disabled: busy },
              { key: "cancel", label: "Cancel invoice", icon: <FaBan size={10} />, onClick: handleCancelInvoices, disabled: busy, danger: true },
              { key: "edit", label: "Edit period", icon: <FaCog size={10} />, onClick: handleEditSchedules, disabled: busy || !hasOneSel || isCombinedScheduleView, reason: isCombinedScheduleView ? "Pick one unit to edit" : !hasOneSel ? "Select one period" : "" },
              { key: "freeze", label: allFrozen ? "Unfreeze" : "Freeze", icon: allFrozen ? <FaSun size={10} /> : <FaSnowflake size={10} />, onClick: handleFreezeSchedules, disabled: busy },
              { key: "delete", label: "Delete period", icon: <FaTrash size={10} />, onClick: handleDeleteSchedules, disabled: busy, danger: true },
            ];
            return (
              <>
                <div className="flex flex-nowrap items-center gap-1.5 overflow-x-auto overflow-y-hidden px-3 py-1.5">
                  {chip("Rent deposit", `KES ${Number(tenantDepositAmount || 0).toLocaleString()}`)}
                  {depositPosition && depositPosition.collected > 0 && chip("Collected", `KES ${depositPosition.collected.toLocaleString()}`)}
                  {depositPosition && depositPosition.applied > 0 && chip("Applied", `KES ${depositPosition.applied.toLocaleString()}`)}
                  {refundedTotal > 0 && chip("Refunded", `KES ${refundedTotal.toLocaleString()}`)}
                  {depositPosition && depositPosition.collected > 0 && chip(`Held by ${holder}`, `KES ${depositPosition.available.toLocaleString()}`)}
                  {hasActiveDepositInvoice
                    ? chip("Deposit invoice", depositInvoiceSummary?.invoiceNumber || "Billed")
                    : chip("Deposit invoice", "Not billed", "border-amber-200 bg-amber-50 text-amber-700")}

                  <span className="mx-0.5 h-4 w-px shrink-0 bg-slate-200" />

                  <div className="w-36 shrink-0">
                    <AppSelect
                      value={scheduleDefinedPeriod === "custom" ? null : scheduleDefinedPeriod}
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
                        { value: "this_year", label: "This year" },
                        { value: "next_12_months", label: "Next 12 months" },
                      ]}
                      placeholder="Any period"
                      clearable
                      size="sm"
                    />
                  </div>
                  <input type="date" value={scheduleFilterFrom} aria-label="From"
                    onChange={(e) => { setScheduleDefinedPeriod("custom"); setScheduleFilterFrom(e.target.value); }}
                    className="h-7 w-[118px] shrink-0 border border-slate-300 bg-white px-2 text-xs focus:border-[#0B3B2E] focus:outline-none"
                  />
                  <span className="shrink-0 text-[10px] font-bold text-slate-400">to</span>
                  <input type="date" value={scheduleFilterTo} aria-label="To"
                    onChange={(e) => { setScheduleDefinedPeriod("custom"); setScheduleFilterTo(e.target.value); }}
                    className="h-7 w-[118px] shrink-0 border border-slate-300 bg-white px-2 text-xs focus:border-[#0B3B2E] focus:outline-none"
                  />
                  <input type="text" value={scheduleSearchText}
                    onChange={(e) => setScheduleSearchText(e.target.value)}
                    placeholder="Search month or invoice no."
                    className="h-7 w-44 shrink-0 border border-slate-300 bg-white px-2 text-xs focus:border-[#0B3B2E] focus:outline-none"
                  />
                  {(scheduleSearchText || scheduleFilterFrom || scheduleFilterTo) && (
                    <button onClick={() => { setScheduleDefinedPeriod("custom"); setScheduleFilterFrom(""); setScheduleFilterTo(""); setScheduleSearchText(""); setSelectedSchedules([]); }}
                      className="h-7 shrink-0 border border-slate-300 bg-white px-2.5 text-[10px] font-bold text-slate-600 hover:bg-slate-50">
                      Reset
                    </button>
                  )}
                  <button
                    title="Refresh"
                    aria-label="Refresh billing schedule"
                    onClick={async () => {
                      if (currentCompany?._id) {
                        const bundle = await getTenantStatementBundle(tenantId);
                        if (Array.isArray(bundle.leases)) dispatch(getLeasesSuccess(bundle.leases));
                        if (Array.isArray(bundle.invoices)) setTenantInvoices(bundle.invoices);
                        if (Array.isArray(bundle.invoiceNotes)) setTenantInvoiceNotes(bundle.invoiceNotes);
                        setInvoiceRefresh((v) => v + 1); setSelectedSchedules([]);
                        toast.success("Billing schedule refreshed.");
                      }
                    }}
                    className="flex h-7 w-7 shrink-0 items-center justify-center border border-slate-300 bg-white text-slate-600 hover:bg-slate-50"
                  >
                    <FaSync size={10} />
                  </button>

                  {hasSel && (
                    <>
                      <span className="mx-0.5 h-4 w-px shrink-0 bg-slate-200" />
                      <span className="shrink-0 border border-[#0B3B2E] bg-[#EDF5F1] px-1.5 py-0.5 text-[10px] font-black text-[#0B3B2E]">
                        {selectedSchedules.length} selected
                      </span>
                      <PortalMenu
                        width={208}
                        items={actions}
                        trigger={({ open, toggle, ref }) => (
                          <button
                            ref={ref}
                            type="button"
                            onClick={toggle}
                            aria-haspopup="menu"
                            aria-expanded={open}
                            className="flex h-7 shrink-0 items-center gap-1 bg-[#0B3B2E] px-3 text-[11px] font-black text-white hover:bg-[#0A3127]"
                          >
                            Actions ▾
                          </button>
                        )}
                      />
                    </>
                  )}
                </div>
                <p className="border-t border-slate-100 px-3 py-1 text-[10px] text-slate-500">
                  Shows {termRent.toLowerCase()} and recurring charges only. Metered utilities (e.g. water) are billed from meter readings and appear on the statement.
                </p>
              </>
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
          <table className="w-full min-w-[980px] border-collapse text-[11px]">
            <colgroup>
              <col style={{ width: "4%" }} />
              <col style={{ width: "28%" }} />
              <col style={{ width: "12%" }} />
              <col style={{ width: "17%" }} />
              <col style={{ width: "12%" }} />
              <col style={{ width: "11%" }} />
              <col style={{ width: "16%" }} />
            </colgroup>
            <thead className="sticky top-0 z-10">
              <tr className="bg-[#0B3B2E] text-white">
                <th className="px-3 py-1.5 text-center">
                  <input
                    type="checkbox"
                    aria-label="Select all periods"
                    checked={selectedSchedules.length === filteredBillingScheduleData.length && filteredBillingScheduleData.length > 0}
                    onChange={handleSelectAll}
                    className="cursor-pointer"
                  />
                </th>
                {[["Period", "left"], [termRent, "right"], ["Recurring charges", "right"], ["Total", "right"], ["Status", "left"], ["Invoices", "left"]].map(([label, align]) => (
                  <th key={label} className={`whitespace-nowrap px-3 py-1.5 text-[10px] font-black uppercase tracking-widest text-${align}`}>{label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filteredBillingScheduleData.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-12 text-center">
                    <p className="text-sm font-bold text-slate-600">
                      {scheduleSearchText || scheduleFilterFrom || scheduleFilterTo ? "No periods match this filter" : "No billing schedule yet"}
                    </p>
                    <p className="mt-1 text-[12px] text-slate-500">
                      {scheduleSearchText || scheduleFilterFrom || scheduleFilterTo ? "Clear the filter to see every period." : "Check the lease dates and rent amount."}
                    </p>
                  </td>
                </tr>
              )}
              {filteredBillingScheduleData.map((row, index) => {
                const recurring = (row.utility || 0) + (row.charges || 0);
                const recurringNames = [...(row.utility ? row.utilityNames || [] : []), ...(row.charges ? row.chargeNames || [] : [])];
                const total = row.rent + recurring;
                const isSelected = selectedSchedules.includes(row.periodKey);
                const status = row.booked === "Yes"
                  ? { label: "Booked", cls: "border-emerald-200 bg-emerald-50 text-emerald-700" }
                  : row.booked === "Partial"
                  ? { label: "Part booked", cls: "border-amber-200 bg-amber-50 text-amber-700", title: "Some units for this period are invoiced — pick a unit above to see which." }
                  : row.frozen === "Yes"
                  ? { label: "Frozen", cls: "border-sky-200 bg-sky-50 text-sky-700" }
                  : row.frozen === "Partial"
                  ? { label: "Part frozen", cls: "border-sky-200 bg-sky-50 text-sky-700", title: "Some units for this period are frozen — pick a unit above to see which." }
                  : { label: "Upcoming", cls: "border-slate-200 bg-slate-50 text-slate-600" };
                const links = Array.isArray(row.invoiceLinks) ? row.invoiceLinks : [];

                return (
                  <tr
                    key={`${row.from}-${row.description}`}
                    className={`cursor-pointer border-b border-slate-100 ${isSelected ? "bg-[#C8E6D4] shadow-[inset_3px_0_0_#0B3B2E]" : index % 2 === 0 ? "bg-white" : "bg-slate-50/50"} hover:bg-[#EBF5EF]`}
                    onClick={() => handleSelectSchedule(row.periodKey)}
                  >
                    <td className="px-3 py-1.5 text-center" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        aria-label={`Select ${row.description}`}
                        checked={isSelected}
                        onChange={() => handleSelectSchedule(row.periodKey)}
                        className="cursor-pointer"
                      />
                    </td>
                    <td className="whitespace-nowrap px-3 py-1.5">
                      <span className="font-semibold text-slate-900">{row.description}</span>
                      <span className="ml-1.5 text-slate-500">· {fmtDate(row.fromRaw)} – {fmtDate(row.toRaw)}</span>
                    </td>
                    <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums text-slate-900">{row.rent.toLocaleString()}</td>
                    <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums text-slate-900">
                      {recurring ? recurring.toLocaleString() : <span className="text-slate-300">—</span>}
                      {recurring && recurringNames.length ? <span className="ml-1 text-slate-500">· {recurringNames.join(", ")}</span> : null}
                    </td>
                    <td className="whitespace-nowrap px-3 py-1.5 text-right font-bold tabular-nums text-slate-900">{total.toLocaleString()}</td>
                    <td className="px-3 py-1.5">
                      <span title={status.title} className={`inline-flex items-center border px-1.5 py-px text-[9.5px] font-bold ${status.cls}`}>{status.label}</span>
                    </td>
                    <td className="max-w-0 truncate px-3 py-1.5" onClick={(e) => e.stopPropagation()}>
                      {links.length
                        ? links.map((link, i) => (
                            <React.Fragment key={link.id || link.number}>
                              {i > 0 ? <span className="text-slate-400">, </span> : null}
                              <button
                                type="button"
                                onClick={() => openInvoice(link.number)}
                                className="font-semibold text-[#0B3B2E] hover:underline"
                                title={`Open ${link.number}`}
                              >{link.number}</button>
                            </React.Fragment>
                          ))
                        : <span className="text-slate-300">—</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            {filteredBillingScheduleData.length > 0 && (
              <tfoot>
                <tr className="border-t-2 border-slate-300 bg-slate-50">
                  <td />
                  <td className="px-3 py-1.5 font-bold text-slate-700">
                    {filteredBillingScheduleData.length} periods · {scheduleFooter.bookedCount} booked
                  </td>
                  <td className="px-3 py-1.5 text-right font-black tabular-nums text-slate-900">{scheduleFooter.totRent.toLocaleString()}</td>
                  <td className="px-3 py-1.5 text-right font-black tabular-nums text-slate-900">{scheduleFooter.totUtil > 0 ? scheduleFooter.totUtil.toLocaleString() : "—"}</td>
                  <td className="px-3 py-1.5 text-right font-black tabular-nums text-slate-900">{scheduleFooter.totTotal.toLocaleString()}</td>
                  <td colSpan={2} />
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
              className="flex h-7 items-center gap-1.5 border border-slate-300 bg-white px-3 text-[11px] font-bold text-slate-700 hover:bg-slate-50"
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

    // Calls the real backend endpoint (services/rentEscalationService.js), which recomputes the
    // adjustment off the lease's actual CURRENT rentAmount and updates rentAmount itself — the
    // field auto-invoicing and the billing schedule both read. The previous version of this
    // function only flipped the record's own status to "Applied" locally and wrote a per-period
    // override into billingScheduleAdjustments, a field nothing in the invoicing engine ever
    // reads back — it looked like it worked but never actually changed what a tenant got billed.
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
      const targetLeaseId = safeId(tenantLease?._id);
      if (!targetLeaseId) {
        toast.error("No lease record found for this tenant.");
        return;
      }

      setReviewSaving(true);
      try {
        await applyLeaseReviewNow(targetLeaseId, reviewId);
        if (currentCompany?._id) await getLeases(dispatch, currentCompany._id, null, tenantId);
        toast.success(
          target.frequency && target.frequency !== "once"
            ? "Review applied — next recurrence scheduled"
            : "Review applied — rent updated"
        );
        setPendingNoticeReview({ ...target, status: "Applied" });
        // A backdated review leaves periods already billed at the old rent: offer to bill the difference
        openArrearsPanel(targetLeaseId, target, { quietIfNone: true });
      } catch (error) {
        toast.error(error?.response?.data?.message || error?.message || "Failed to apply review");
      } finally {
        setReviewSaving(false);
      }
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

    const openNewReview = () => { setEditingReviewId(null); resetReviewForm(); setReviewFormOpen(true); };

    return (
      <div className="flex h-full min-h-0 flex-col overflow-hidden border border-slate-200 bg-white">

        {/* ── Toolbar: figures → New review (one line) ─────────────────── */}
        {(() => {
          const overdueCount = pendingRecords.filter((r) => new Date(r.effectiveDate) < today).length;
          const chip = (label, value, cls = "border-slate-200 bg-white text-slate-800") => (
            <span key={label} className={`flex shrink-0 items-baseline gap-1.5 border px-1.5 py-0.5 ${cls}`}>
              <span className="text-[9px] font-bold uppercase tracking-wide text-slate-500">{label}</span>
              <span className="text-[11px] font-black tabular-nums">{value}</span>
            </span>
          );
          return (
            <div className="flex flex-none flex-nowrap items-center gap-1.5 overflow-x-auto overflow-y-hidden border-b border-slate-200 px-3 py-1.5">
              {chip(`Base ${termRent.toLowerCase()}`, fmtMoney(baseRent))}
              {chip(`Current ${termRent.toLowerCase()}`, fmtMoney(currentEffectiveRent))}
              {chip("Pending reviews", overdueCount > 0 ? `${pendingRecords.length} · ${overdueCount} overdue` : pendingRecords.length,
                overdueCount > 0 ? "border-red-200 bg-red-50 text-red-700" : undefined)}
              {chip(`Next ${termRent.toLowerCase()}`, fmtMoney(projectedRent))}
              {!reviewFormOpen && (
                <button
                  onClick={openNewReview}
                  className="ml-auto inline-flex h-7 shrink-0 items-center gap-1.5 bg-[#0B3B2E] px-3 text-[11px] font-black text-white hover:bg-[#0A3127]"
                >
                  <FaPlus size={9} /> New review
                </button>
              )}
            </div>
          );
        })()}

        <div className="min-h-0 flex-1 overflow-auto">
        {/* ── post-save notice (a real success state, so it keeps its green) ── */}
        {pendingNoticeReview && !reviewFormOpen && (
          <div className="m-3 flex items-center justify-between gap-3 border border-emerald-200 bg-emerald-50 px-3 py-2">
            <div className="flex items-center gap-2.5">
              <FaCheck size={12} className="shrink-0 text-emerald-700" />
              <p className="text-[11px] text-emerald-900">
                <strong>Review scheduled for {fmtDate(pendingNoticeReview.effectiveDate)}</strong> · new {termRent.toLowerCase()} {fmtMoney(pendingNoticeReview.resultingRent)}
                {pendingNoticeReview.frequency !== "once" && <span className="ml-1 text-emerald-700">· the next one is created when this is applied</span>}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                onClick={() => handleSendNotice(pendingNoticeReview)}
                disabled={sendingNotice}
                className="inline-flex h-7 items-center gap-1.5 border border-emerald-300 bg-white px-2.5 text-[10px] font-black text-emerald-800 hover:bg-emerald-100 disabled:opacity-60"
              >
                <FaSms size={9} /> {sendingNotice ? "Sending…" : "Notify tenant by SMS"}
              </button>
              <button onClick={() => setPendingNoticeReview(null)} aria-label="Dismiss" className="p-1 text-emerald-700 hover:text-emerald-900">
                <FaTimes size={11} />
              </button>
            </div>
          </div>
        )}

        {/* ── backdated review: bill the difference ── */}
        {arrearsPanel && (
          <div className="m-3 border border-amber-200 bg-white">
            <div className="flex items-center justify-between border-b border-amber-200 bg-amber-50 px-3 py-1.5">
              <span className="text-[11px] font-black uppercase tracking-wide text-amber-900">
                Backdated review · {termRent.toLowerCase()} {fmtMoney(arrearsPanel.review.resultingRent)} from {fmtDate(arrearsPanel.review.effectiveDate)}
              </span>
              <button onClick={() => setArrearsPanel(null)} aria-label="Close" className="p-1 text-amber-800 hover:text-amber-950"><FaTimes size={11} /></button>
            </div>
            {arrearsPanel.loading ? (
              <p className="px-3 py-3 text-[11px] text-slate-500">Working out the periods already billed…</p>
            ) : !arrearsPanel.preview?.lines?.length ? (
              <p className="px-3 py-3 text-[11px] text-slate-600">Nothing to bill — every period since {fmtDate(arrearsPanel.review.effectiveDate)} is already at the new {termRent.toLowerCase()}.</p>
            ) : (
              <>
                <p className="px-3 pt-2 text-[11px] text-slate-600">
                  These periods were billed at the old {termRent.toLowerCase()}.{" "}
                  {arrearsPanel.preview.total >= 0
                    ? "The shortfall is billed as one rent invoice (same tax and landlord treatment as rent)."
                    : "Each over-billed invoice gets a credit note, up to what is still open on it."}
                </p>
                <table className="m-3 w-[calc(100%-1.5rem)] border border-slate-200 text-[11px]">
                  <thead className="bg-slate-50 text-[10px] font-black uppercase tracking-widest text-slate-600">
                    <tr>
                      <th className="px-2 py-1 text-left">Period</th>
                      <th className="px-2 py-1 text-left">Invoice</th>
                      <th className="px-2 py-1 text-right">Billed</th>
                      <th className="px-2 py-1 text-right">At new {termRent.toLowerCase()}</th>
                      <th className="px-2 py-1 text-right">Difference</th>
                    </tr>
                  </thead>
                  <tbody>
                    {arrearsPanel.preview.lines.map((line) => (
                      <tr key={line.invoiceId} className="border-t border-slate-100">
                        <td className="px-2 py-1 text-slate-900">{line.period}{line.months > 1 ? ` (${line.months} months)` : ""}</td>
                        <td className="px-2 py-1 text-slate-600">{line.invoiceNumber}</td>
                        <td className="px-2 py-1 text-right tabular-nums text-slate-600">{fmtMoney(line.billedRent)}</td>
                        <td className="px-2 py-1 text-right tabular-nums text-slate-900">{fmtMoney(line.expectedRent)}</td>
                        <td className={`px-2 py-1 text-right font-bold tabular-nums ${line.difference < 0 ? "text-red-700" : "text-slate-900"}`}>{fmtMoney(line.difference)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-slate-300 bg-slate-50">
                      <td colSpan={4} className="px-2 py-1 font-bold text-slate-700">Total</td>
                      <td className="px-2 py-1 text-right font-black tabular-nums text-slate-900">{fmtMoney(arrearsPanel.preview.total)}</td>
                    </tr>
                  </tfoot>
                </table>
                <div className="flex justify-end gap-2 border-t border-slate-200 px-3 py-2">
                  <button onClick={() => setArrearsPanel(null)} className="h-7 border border-slate-300 bg-white px-3 text-[11px] font-bold text-slate-700 hover:bg-slate-50">Not now</button>
                  <button onClick={confirmBillArrears} disabled={arrearsPanel.billing} className="h-7 bg-[#0B3B2E] px-3 text-[11px] font-black text-white hover:bg-[#0B3B2E]/90 disabled:opacity-60">
                    {arrearsPanel.billing ? "Billing…" : arrearsPanel.preview.total >= 0 ? `Bill ${fmtMoney(arrearsPanel.preview.total)}` : `Credit ${fmtMoney(Math.abs(arrearsPanel.preview.total))}`}
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {/* ── form panel ──────────────────────────────────────────────── */}
        {reviewFormOpen && (
            <div className="m-3 border border-slate-200 bg-white">
              {/* Header — standard Section bar */}
              <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-3 py-1.5">
                <div className="flex items-center gap-2 text-slate-800">
                  {isEscalation ? <FaChartLine size={10} /> : <FaSearch size={10} />}
                  <span className="text-[11px] font-black uppercase tracking-wide">
                    {editingReviewId
                      ? `Edit ${isEscalation ? "Escalation" : "Review"}`
                      : `New ${isEscalation ? "Escalation" : "Review"}`}
                  </span>
                </div>
                <button onClick={resetReviewForm} aria-label="Close" className="p-1 text-slate-500 hover:text-slate-800">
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
                      className={`flex flex-1 flex-col items-center justify-center gap-0.5 py-1.5 text-[10px] font-black transition-colors ${isEscalation ? "bg-[#0B3B2E] text-white" : "bg-white text-slate-500 hover:bg-slate-50"}`}>
                      <div className="flex items-center gap-1"><FaChartLine size={9} /> Escalation</div>
                      <span className={`font-normal ${isEscalation ? "text-white/70" : "text-slate-400"}`}>Predetermined — lease clause</span>
                    </button>
                    <button type="button"
                      onClick={() => setReviewForm((p) => ({ ...p, reviewType: "review", frequency: "once" }))}
                      className={`flex flex-1 flex-col items-center justify-center gap-0.5 py-1.5 text-[10px] font-black transition-colors border-l border-slate-200 ${!isEscalation ? "bg-[#0B3B2E] text-white" : "bg-white text-slate-500 hover:bg-slate-50"}`}>
                      <div className="flex items-center gap-1"><FaSearch size={9} /> Review</div>
                      <span className={`font-normal ${!isEscalation ? "text-white/70" : "text-slate-400"}`}>Discretionary — market assessed</span>
                    </button>
                  </div>
                  <p className="mt-1 text-[10px] text-slate-500">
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
                      size="sm"
                    />
                  </div>

                  {/* Direction — only for reviews and non-fixed-rent types */}
                  {!isEscalation && !isFormFixed ? (
                    <div>
                      <label className={reviewLabelCls}>Direction</label>
                      <div className="flex h-7 overflow-hidden border border-slate-300">
                        <button type="button"
                          onClick={() => setReviewForm((p) => ({ ...p, direction: "increase" }))}
                          className={`flex flex-1 items-center justify-center gap-1 text-[10px] font-black transition-colors ${!isFormDecrease ? "bg-[#0B3B2E] text-white" : "bg-white text-slate-500 hover:bg-slate-50"}`}>
                          <FaArrowUp size={8} /> Increase
                        </button>
                        <button type="button"
                          onClick={() => setReviewForm((p) => ({ ...p, direction: "decrease" }))}
                          className={`flex flex-1 items-center justify-center gap-1 text-[10px] font-black transition-colors border-l border-slate-300 ${isFormDecrease ? "bg-[#0B3B2E] text-white" : "bg-white text-slate-500 hover:bg-slate-50"}`}>
                          <FaArrowDown size={8} /> Decrease
                        </button>
                      </div>
                    </div>
                  ) : isEscalation ? (
                    <div>
                      <label className={reviewLabelCls}>Direction</label>
                      <div className="flex h-7 items-center gap-1.5 border border-slate-200 bg-slate-50 px-2 text-[10px] font-black text-slate-600">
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
                      size="sm"
                    />
                  </div>

                  {/* Effective Date */}
                  <div>
                    <label className={reviewLabelCls}>Effective Date</label>
                    <input type="date" value={reviewForm.effectiveDate}
                      onChange={(e) => setReviewForm((p) => ({ ...p, effectiveDate: e.target.value }))}
                      className={reviewInputCls} />
                  </div>

                  {/* Preview — plain, not a colored box: a computed value, not a blocking warning */}
                  <div>
                    <label className={reviewLabelCls}>New Rent</label>
                    <div className={`flex h-7 items-center border border-slate-300 bg-white px-2 text-xs font-black ${isFormDecrease && !isFormFixed ? "text-red-700" : "text-slate-900"}`}>
                      {fmtMoney(previewRent)}
                    </div>
                  </div>

                  {/* Change */}
                  <div>
                    <label className={reviewLabelCls}>Change</label>
                    <div className={`flex h-7 items-center gap-1 border border-slate-300 bg-white px-2 text-xs font-black ${isFormDecrease && !isFormFixed ? "text-red-600" : "text-slate-700"}`}>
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
        {computedRows.length === 0 ? (
          !reviewFormOpen && (
            <div className="flex flex-col items-center gap-1.5 px-4 py-12 text-center">
              <p className="text-sm font-bold text-slate-600">No {termRent.toLowerCase()} reviews yet</p>
              <p className="text-[12px] text-slate-500">Schedule a lease escalation or a one-off review; it is applied to the billing schedule when due.</p>
              <button
                onClick={openNewReview}
                className="mt-2 inline-flex h-7 items-center gap-1.5 border border-slate-300 bg-white px-3 text-[11px] font-bold text-slate-700 hover:bg-slate-50"
              >
                <FaPlus size={9} /> Schedule first review
              </button>
            </div>
          )
        ) : (
          <table className="w-full min-w-[900px] border-collapse text-[11px]">
            <colgroup>
              <col style={{ width: "13%" }} />
              <col style={{ width: "24%" }} />
              <col style={{ width: "10%" }} />
              <col style={{ width: "20%" }} />
              <col style={{ width: "10%" }} />
              <col style={{ width: "15%" }} />
              <col style={{ width: "8%" }} />
            </colgroup>
            <thead className="sticky top-0 z-10">
              <tr className="bg-[#0B3B2E] text-white">
                {[["Effective", "left"], ["Adjustment", "left"], ["Frequency", "left"], [termRent, "right"], ["Status", "left"], ["Notes", "left"], ["", "right"]].map(([h, align], i) => (
                  <th key={h || `a${i}`} className={`whitespace-nowrap px-3 py-1.5 text-[10px] font-black uppercase tracking-widest text-${align}`}>{h}</th>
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
                const change = isFixedRent
                  ? `set to ${fmtMoney(record.value)}`
                  : record.type === "percentage"
                    ? `${isDecrease ? "−" : "+"}${Number(record.value)}%`
                    : `${isDecrease ? "−" : "+"}${fmtMoney(record.value)}`;
                const status = isApplied
                  ? { label: "Applied", cls: "border-emerald-200 bg-emerald-50 text-emerald-700" }
                  : isOverdue
                  ? { label: "Overdue", cls: "border-red-200 bg-red-50 text-red-700" }
                  : { label: "Scheduled", cls: "border-slate-200 bg-slate-50 text-slate-600" };
                const iconBtn = "p-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-30";
                return (
                  <tr key={record.id} className={`border-b border-slate-100 ${idx % 2 === 0 ? "bg-white" : "bg-slate-50/50"} hover:bg-[#EBF5EF]`}>
                    <td className="whitespace-nowrap px-3 py-1.5 font-semibold text-slate-900">{fmtDate(record.effectiveDate)}</td>
                    <td className="whitespace-nowrap px-3 py-1.5">
                      <span className="font-semibold text-slate-900">{isEscalationRecord ? "Escalation" : "Review"}</span>
                      <span className={`ml-1.5 font-semibold ${isDecrease && !isFixedRent ? "text-red-700" : "text-slate-600"}`}>· {change}</span>
                    </td>
                    <td className="whitespace-nowrap px-3 py-1.5 text-slate-600">{formatFrequency(record.frequency)}</td>
                    <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums">
                      <span className="text-slate-500">{fmtMoney(record.previousRent)}</span>
                      <span className="mx-1 text-slate-400">→</span>
                      <span className="font-bold text-slate-900">{fmtMoney(record.resultingRent)}</span>
                    </td>
                    <td className="whitespace-nowrap px-3 py-1.5">
                      <span className={`inline-flex border px-1.5 py-px text-[9.5px] font-bold ${status.cls}`}>{status.label}</span>
                      {record.arrearsBilledAt && (
                        <span className="ml-1 inline-flex border border-amber-200 bg-amber-50 px-1.5 py-px text-[9.5px] font-bold text-amber-800" title={`Billed ${fmtDate(record.arrearsBilledAt)}: ${(record.arrearsDocuments || []).join(", ")}`}>
                          Arrears {fmtMoney(record.arrearsTotal)}
                        </span>
                      )}
                    </td>
                    <td className="max-w-0 truncate px-3 py-1.5 text-slate-500" title={record.note || ""}>{record.note || "—"}</td>
                    <td className="whitespace-nowrap px-2 py-1 text-right">
                      <div className="inline-flex items-center gap-0.5">
                        {!isApplied && (
                          <button onClick={() => handleApplyReview(record.id)} className={iconBtn} title="Apply to billing schedule" aria-label="Apply to billing schedule">
                            <FaCheck size={12} />
                          </button>
                        )}
                        {!isApplied && (
                          <button onClick={() => handleEditReview(record)} className={iconBtn} title="Edit" aria-label="Edit">
                            <FaEdit size={12} />
                          </button>
                        )}
                        {isApplied && !record.arrearsBilledAt && record.appliedAt && new Date(record.effectiveDate) < new Date(new Date(record.appliedAt).getFullYear(), new Date(record.appliedAt).getMonth(), 1) && (
                          <button onClick={() => openArrearsPanel(safeId(tenantLease?._id), record)} className={iconBtn} title="Backdated — bill the difference for periods already billed" aria-label="Bill arrears">
                            <FaFileInvoiceDollar size={12} />
                          </button>
                        )}
                        {isApplied && (
                          <button onClick={() => handleSendNotice(record)} disabled={sendingNotice} className={iconBtn} title="Send rent notice to tenant" aria-label="Send rent notice">
                            <FaSms size={12} />
                          </button>
                        )}
                        <button
                          onClick={() => handleDeleteReview(record.id)}
                          disabled={isApplied}
                          className="p-1 text-red-600 hover:bg-red-50 hover:text-red-800 disabled:cursor-not-allowed disabled:opacity-30"
                          title={isApplied ? "Applied reviews are locked" : "Delete"}
                          aria-label="Delete"
                        >
                          <FaTrash size={12} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {tenantLease?._id && (
          <TurnoverRentPanel
            key={safeId(tenantLease._id)}
            lease={tenantLease}
            onChanged={async () => {
              if (currentCompany?._id) await getLeases(dispatch, currentCompany._id, null, tenantId);
              await refreshAfterAllocation();
            }}
          />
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

          <div className="sticky top-0 z-30 flex-shrink-0 border border-slate-200 bg-white no-print">
            {/* ── One header row: back · who · tabs · actions ── */}
            <div className="flex items-stretch gap-1.5 overflow-x-auto overflow-y-hidden px-2">
              <div className="flex shrink-0 items-center gap-1.5 py-1">
                <button onClick={() => navigate("/tenants")} className="flex h-7 shrink-0 items-center gap-1 border border-slate-300 bg-white px-2 text-[11px] font-bold text-slate-700 hover:bg-slate-50">
                  <FaArrowLeft size={9} /> Back
                </button>
                <span className="ml-1 shrink-0 text-[13px] font-black text-slate-900">{tenant?.tenantName || tenant?.name || "Loading…"}</span>
                {(() => {
                  const status = String(tenantLease?.status || "").toLowerCase();
                  const cfg = status === "active"
                    ? { cls: "border-emerald-200 bg-emerald-50 text-emerald-700", label: "Active lease" }
                    : status === "terminated" || status === "cancelled"
                    ? { cls: "border-red-200 bg-red-50 text-red-700", label: status === "terminated" ? "Terminated" : "Cancelled" }
                    : status === "expired"
                    ? { cls: "border-amber-200 bg-amber-50 text-amber-700", label: "Expired" }
                    : status
                    ? { cls: "border-slate-200 bg-slate-50 text-slate-600", label: status.charAt(0).toUpperCase() + status.slice(1) }
                    : null;
                  return cfg ? <span className={`shrink-0 border px-1.5 py-0.5 text-[10px] font-bold ${cfg.cls}`}>{cfg.label}</span> : null;
                })()}
                <span className="shrink-0 whitespace-nowrap text-[11px] text-slate-500">
                  {termUnit} {resolveTenantUnitNumber(tenant)} · {resolveTenantPropertyName(tenant)}
                  {tenant?.phone ? ` · ${tenant.phone}` : ""}
                  {(tenantLease?.startDate || tenant?.moveInDate)
                    ? ` · since ${new Date(tenantLease?.startDate || tenant.moveInDate).toLocaleDateString("en-KE", { day: "2-digit", month: "short", year: "numeric" })}`
                    : ""}
                </span>
                {/* Lease/unit picker — multi-unit tenants only; Billing Schedule and Rent Reviews follow it. */}
                {tenantLeases.length > 1 && (
                  <div className="w-40 shrink-0">
                    <AppSelect
                      value={isCombinedScheduleView ? "ALL_UNITS" : (safeId(tenantLease?._id) || null)}
                      onChange={(v) => setSelectedLeaseId(v || "")}
                      options={[
                        { value: "ALL_UNITS", label: `All ${termUnit}s (combined)` },
                        ...tenantLeases.map((lease) => ({
                          value: safeId(lease?._id),
                          label: `${termUnit} ${lease?.unit?.unitNumber || lease?.unit?.unitName || lease?.unit?.name || "—"}`,
                        })),
                      ]}
                      compact
                    />
                  </div>
                )}
              </div>

              <div className="my-2 w-px shrink-0 bg-slate-200" />

              {/* Tabs */}
              <div className="flex shrink-0 items-stretch" role="tablist">
                {tabs.map((tab) => (
                  <button
                    key={tab.id}
                    role="tab"
                    aria-selected={activeTab === tab.id}
                    onClick={() => setActiveTab(tab.id)}
                    className={`inline-flex shrink-0 items-center gap-1.5 border-b-2 px-3 text-[11px] transition-colors ${
                      activeTab === tab.id
                        ? "border-b-[#F85A00] font-black text-[#0B3B2E]"
                        : "border-b-transparent font-semibold text-slate-500 hover:text-slate-800"
                    }`}
                  >
                    <span className={activeTab === tab.id ? "text-[#0B3B2E]" : "text-slate-400"}>{tab.icon}</span>
                    <span>{tab.label}</span>
                  </button>
                ))}
              </div>

              {/* Actions */}
              <div className="ml-auto flex shrink-0 items-center gap-1.5 py-1">
                <button onClick={() => navigate(`/receipts/${tenantId}`)} className="flex h-7 shrink-0 items-center gap-1 border border-slate-300 bg-white px-2.5 text-[11px] font-bold text-slate-700 hover:bg-slate-50">
                  <FaMoneyBillWave size={10} /> Receipts
                </button>
                <PortalMenu
                  width={232}
                  items={[
                    { key: "print", icon: <FaPrint size={10} />, label: "Print statement", onClick: handlePrint },
                    { key: "pdf", icon: <FaDownload size={10} />, label: "Download PDF", onClick: handleDownload },
                    { key: "sms", icon: <FaSms size={10} />, label: sendingStatementSms ? "Sending SMS…" : "Send summary by SMS", onClick: handleSendStatementSms, disabled: sendingStatementSms || !tenant?.phone, reason: !tenant?.phone ? "No phone number on record" : "" },
                    { key: "email", icon: <FaEnvelope size={10} />, label: sendingStatementEmail ? "Sending email…" : "Email statement", onClick: handleSendStatementEmail, disabled: sendingStatementEmail || !tenant?.email, reason: !tenant?.email ? "No email address on record" : "" },
                  ]}
                  trigger={({ open, toggle, ref }) => (
                    <button
                      ref={ref}
                      type="button"
                      onClick={toggle}
                      aria-haspopup="menu"
                      aria-expanded={open}
                      className="flex h-7 shrink-0 items-center gap-1 border border-slate-300 bg-white px-2.5 text-[11px] font-bold text-slate-700 hover:bg-slate-50"
                    >
                      <FaPrint size={10} /> Share ▾
                    </button>
                  )}
                />
              </div>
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

      <ReceiptAllocationWorkspace
        receipt={workspaceReceipt}
        onClose={() => setWorkspaceReceipt(null)}
        onSaved={refreshAfterAllocation}
        tenantName={tenant?.tenantName || tenant?.name || ""}
        locationLabel={`${termUnit} ${resolveTenantUnitNumber(tenant)} · ${resolveTenantPropertyName(tenant)}`}
        unitLookup={unitLookupForWorkspace}
        canReallocate={canReallocateReceipt}
        canMoveToPrepayment={canMoveReceiptToPrepayment}
      />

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