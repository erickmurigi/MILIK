import { normalizeUppercaseInput } from "../../utils/listingPageUtils";
import { printTabularList, formatMoney as formatPrintMoney } from "../../utils/printKit";
import { buildInvoiceNarration } from "../../utils/invoiceNarrationUtils";
import PaginationBar from '../../components/PaginationBar';
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { useDispatch, useSelector } from "react-redux";
import { useEntityCache } from "../../hooks/useEntityCache";
import {
  selectCurrentUser,
  selectCurrentCompany,
  selectAllTenants,
  selectAllProperties,
  selectAllUnits,
} from "../../redux/selectors";
import {
  FaArrowLeft,
  FaFileInvoice,
  FaDownload,
  FaPrint,
  FaEye,
  FaArrowRight,
  FaSearch,
  FaRedoAlt,
  FaEdit,
  FaTrash,
  FaPlus,
  FaTimes,
  FaReceipt,
  FaMoneyBillWave,
  FaSms,
  FaEnvelope,
} from "react-icons/fa";
import CommunicationComposerModal from "../../components/Communications/CommunicationComposerModal";
import { toast } from "react-toastify";
import DashboardLayout from "../../components/Layout/DashboardLayout";
import ListToolbar from "../../components/common/ListToolbar";
import { fmtDate } from "../../utils/dates";
import { getTenants } from "../../redux/tenantsRedux";
import { getProperties } from "../../redux/propertyRedux";
import { getUnits } from "../../redux/unitRedux";
import { getChartOfAccounts, downloadInvoicePdf } from "../../redux/apiCalls";
import { fetchCompanySettings, selectCompanySettings } from "../../redux/companySettingsRedux";
import {
  createTenantInvoice,
  createTenantInvoicesBatch,
  getTenantInvoices,
  deleteTenantInvoice,
} from "../../redux/invoiceApi";
import { adminRequests } from "../../utils/requestMethods";
import {
  buildTaxPreviewForComponents,
  getActiveTaxCodes,
  getTaxCodeLabel,
  normalizeCompanyTaxConfig,
  resolveTaxSelectionPayload,
} from "./invoiceTaxUtils";
import { hasCompanyPermission } from "../../utils/permissions";
import { INV_STATUS_BADGE, INV_STATUS_BADGE_DEFAULT, fmtAmountKE } from "../../utils/invoiceStatus";
import { useTabState, getTabCache, setTabCache, useArrivalFilters } from "../../hooks/useTabState";
import { getDataVersion } from "../../utils/dataVersion";
import { useTerm } from "../../hooks/useTerm";
import AppSelect from "../../components/common/AppSelect";
import MilikTable from "../../components/common/MilikTable";
import SingleBookingModal from "./SingleBookingModal";
import { useInvoicePricing } from "./useInvoicePricing";
import {
  MONTH_OPTIONS,
  INVOICE_REVENUE_ACCOUNT_MAP,
  canonicalBillingPeriodKey,
  addMonthsPreservingDay,
  buildSchedulePeriodKey,
  formatScheduleLabel,
  formatPeriodLabel,
  formatDateDisplay,
  getDaysInMonth,
  normalizeDueDay,
  getStartOfPeriod,
  getDueDateForPeriod,
  clampBillingPeriod,
  isFutureBillingPeriod,
  normalizeBillingMode,
  getBillingModeLabel,
  createBookingGroupId,
  resolveBookingAmountsForMode,
  buildRecurringInvoiceDescription,
  buildUtilityChargeDescription,
  extractUtilityLabel,
  buildScaledBreakdown,
  buildCombinedInvoiceMetadata,
  buildUtilityInvoiceMetadata,
  buildBookingMetadata,
  hasBlockingInvoiceForRequest,
  getBookingTaxSelection,
  resolveBookingDateOverride,
  getTenantDisplayName,
  getOrdinal,
  getTenantRecurringChargeRows,
  hasChargeInvoiceForPeriod,
} from "./invoiceBookingUtils";

const MILIK_GREEN = "bg-[#0B3B2E]";
const MILIK_GREEN_HOVER = "hover:bg-[#0A3127]";
const MILIK_ORANGE = "bg-[#F85A00]";
const MILIK_ORANGE_HOVER = "hover:bg-[#D94E00]";








const emptyFilters = {
  status: "ACTIVE",
  fromDate: "",
  toDate: "",
  property: "any",
  tenantName: "",
  unit: "any",
  invoiceNo: "",
};


const getAdditionalUnitDisplayNames = (tenant) => {
  const units = Array.isArray(tenant?.additionalUnits) ? tenant.additionalUnits : [];
  return units
    .map((unit) => unit?.unitName || unit?.name || unit?.unitNumber || "")
    .filter(Boolean);
};

const getUnitDisplayName = (tenant) => {
  const primary = tenant?.unit?.unitName || tenant?.unit?.name || tenant?.unit?.unitNumber || tenant?.unitName || "";
  const additional = getAdditionalUnitDisplayNames(tenant);
  const names = [primary, ...additional].filter(Boolean);
  return names.length ? names.join(", ") : "N/A";
};




const formatCurrency = (value = 0) => `KES ${Number(value || 0).toLocaleString()}`;

const getInvoiceStatusBadgeClasses = (status = "") => {
  const normalized = String(status || "").trim().toLowerCase();

  if (normalized === "paid") return "bg-green-100 text-green-700";
  if (normalized === "partially paid" || normalized === "partially_paid") return "bg-amber-100 text-amber-700";
  if (normalized === "cancelled" || normalized === "reversed") return "bg-slate-100 text-slate-700";
  return "bg-orange-100 text-orange-700";
};


const getInvoiceDaysOverdue = ({ dueDate, outstandingAmount = 0, status = "" } = {}) => {
  if (!dueDate) return 0;
  if (Number(outstandingAmount || 0) <= 0) return 0;

  const normalizedStatus = String(status || "").trim().toLowerCase();
  if (["paid", "cancelled", "reversed"].includes(normalizedStatus)) return 0;

  const due = new Date(dueDate);
  if (Number.isNaN(due.getTime())) return 0;

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  due.setHours(0, 0, 0, 0);

  const diff = today.getTime() - due.getTime();
  if (diff <= 0) return 0;

  return Math.floor(diff / (1000 * 60 * 60 * 24));
};

const ensureArray = (value) => {
  if (Array.isArray(value)) return value;
  if (Array.isArray(value?.data)) return value.data;
  if (Array.isArray(value?.tenants)) return value.tenants;
  return [];
};
















const deriveInvoiceDescription = (invoice = {}) => {
  const description = String(invoice?.description || "").trim();
  const category = String(invoice?.category || "").toUpperCase();
  const metadata = invoice?.metadata && typeof invoice.metadata === "object" ? invoice.metadata : {};

  // For non-utility invoices, return the stored description if it looks meaningful
  // (i.e. is not a bare period label like "May 26" or just "Utility Charge")
  if (category !== "UTILITY_CHARGE") {
    if (description && !/^utility\s+charge\b/i.test(description)) return description;
    return description;
  }

  // For UTILITY_CHARGE: always try to build a descriptive label that includes
  // the utility type name so the user knows *which* utility was invoiced.
  const utilityLabel = String(
    metadata?.utilityType ||
      metadata?.meterUtilityType ||
      metadata?.statementUtilityType ||
      metadata?.utilityName ||
      metadata?.utility ||
      metadata?.billItemLabel ||
      (Array.isArray(metadata?.utilityBreakdown) && metadata.utilityBreakdown.length === 1
        ? metadata.utilityBreakdown[0]?.label
        : "") ||
      ""
  ).trim();

  const invoiceDate = invoice?.invoiceDate || invoice?.createdAt || null;
  const parsedDate = invoiceDate ? new Date(invoiceDate) : null;

  if (utilityLabel && parsedDate && !Number.isNaN(parsedDate.getTime())) {
    return buildUtilityChargeDescription({
      utilityLabel,
      month: parsedDate.getMonth(),
      year: parsedDate.getFullYear(),
    });
  }

  // No utility type in metadata — check if the stored description is just a bare
  // period label (e.g. "May 26") and enrich it with a "Utility" prefix
  if (
    description &&
    !/^utility\s+charge\b/i.test(description) &&
    !/^utility\b/i.test(description)
  ) {
    // If description looks like a bare period label (e.g. "May/26", "May 26"),
    // prepend "Utility -" so it reads "Utility - May/26"
    if (/^[A-Z][a-z]{2}[\s/]\d{2}$/.test(description)) {
      return `Utility - ${description}`;
    }
    return description;
  }

  // Final fallback: if we have a date, use a generic "Utility Charge" with period
  if (parsedDate && !Number.isNaN(parsedDate.getTime())) {
    return buildRecurringInvoiceDescription({
      month: parsedDate.getMonth(),
      year: parsedDate.getFullYear(),
      label: "Utility",
    });
  }

  return description || "Utility Charge";
};

const isLeaseAgreementFeeInvoice = ({ category, metadata = {} } = {}) => {
  const normalizedCategory = String(category || "").toUpperCase();
  if (normalizedCategory !== "OTHER_CHARGE") return false;

  const sourceType = String(metadata?.sourceTransactionType || metadata?.source || "").trim().toLowerCase();
  const billItemKey = String(metadata?.billItemKey || "").trim().toLowerCase();
  const billItemLabel = String(metadata?.billItemLabel || "").trim().toLowerCase();

  return (
    sourceType === "lease_agreement_fee" ||
    billItemKey === "lease_agreement_fee" ||
    billItemLabel === "lease / agreement fee"
  );
};

const getInvoiceChargeTypeKey = ({ category, metadata = {}, invoiceNumber = "", description = "" } = {}) => {
  const normalizedCategory = String(category || "").toUpperCase();

  if (isLeaseAgreementFeeInvoice({ category, metadata })) return "lease_agreement_fee";

  // Debit note TenantInvoice records (DN-prefix or "Debit Note" in description) may have
  // been stored with RENT_CHARGE category even when the actual charge was utility/penalty.
  // Derive the real type from the category first, then metadata signals.
  const isDebitNoteRecord =
    /^DN\d/i.test(String(invoiceNumber || "")) ||
    /debit\s*note/i.test(String(description || ""));

  if (isDebitNoteRecord) {
    if (normalizedCategory === "UTILITY_CHARGE") return "utility";
    if (normalizedCategory === "DEPOSIT_CHARGE") return "deposit";
    if (normalizedCategory === "LATE_PENALTY_CHARGE") return "late_penalty";
    const billItemKey = String(metadata?.billItemKey || "").toLowerCase();
    const utilityType = String(
      metadata?.utilityType || metadata?.meterUtilityType || metadata?.statementUtilityType || ""
    ).toLowerCase();
    if (utilityType || billItemKey.startsWith("utility:") || billItemKey === "utility") return "utility";
    if (billItemKey === "deposit") return "deposit";
    if (billItemKey === "late_payment" || billItemKey === "late_penalty") return "late_penalty";
    return "debit_note";
  }

  if (normalizedCategory === "RENT_CHARGE" && String(metadata?.billItemKey || "").toLowerCase() === "rent_utility:combined") return "combined";
  if (normalizedCategory === "DEPOSIT_CHARGE") return "deposit";
  if (normalizedCategory === "UTILITY_CHARGE") return "utility";
  if (normalizedCategory === "LATE_PENALTY_CHARGE") return "late_penalty";
  return "rent";
};

const getInvoiceChargeTypeLabel = (chargeType = "rent") => {
  const normalized = String(chargeType || "rent").toLowerCase();
  if (normalized === "combined") return "Combined Rent + Utility";
  if (normalized === "deposit") return "Deposit";
  if (normalized === "utility") return "Utility";
  if (normalized === "late_penalty") return "Late Penalty";
  if (normalized === "lease_agreement_fee") return "Lease / Agreement Fee";
  if (normalized === "debit_note") return "Debit Note";
  return "Rent";
};











const mapInvoiceStatusLabel = ({ rawStatus = "", outstanding = 0, appliedAmount = 0 }) => {
  const normalizedStatus = String(rawStatus || "").toLowerCase();

  if (normalizedStatus === "paid") return "Paid";
  if (normalizedStatus === "partially_paid") return "Partially Paid";
  if (normalizedStatus === "cancelled") return "Cancelled";
  if (normalizedStatus === "reversed") return "Reversed";
  if (normalizedStatus === "pending") {
    if (outstanding <= 0) return "Paid";
    return appliedAmount > 0 ? "Partially Paid" : "Unpaid";
  }

  if (outstanding <= 0) return "Paid";
  return appliedAmount > 0 ? "Partially Paid" : "Unpaid";
};


const resolveTenantPropertyName = (tenant, unitsFromStore = [], propertiesFromStore = []) => {
  const directPropertyName =
    tenant?.unit?.property?.propertyName ||
    tenant?.property?.propertyName ||
    tenant?.propertyName;
  if (directPropertyName) return directPropertyName;

  const tenantUnitId = tenant?.unit?._id || tenant?.unit;
  const tenantUnitIdStr = tenantUnitId ? String(tenantUnitId) : "";
  const matchedUnit = unitsFromStore.find((unit) => String(unit?._id || "") === tenantUnitIdStr);

  const propertyIdFromUnit = matchedUnit?.property?._id || matchedUnit?.property;
  const propertyIdFromTenant = tenant?.property?._id || tenant?.property;
  const resolvedPropertyId = propertyIdFromUnit || propertyIdFromTenant;
  const resolvedPropertyIdStr = resolvedPropertyId ? String(resolvedPropertyId) : "";

  const matchedProperty = propertiesFromStore.find(
    (property) => String(property?._id || "") === resolvedPropertyIdStr
  );

  return (
    matchedUnit?.property?.propertyName ||
    matchedProperty?.propertyName ||
    matchedProperty?.name ||
    "N/A"
  );
};

const buildJournalEntriesForInvoice = (invoice) => {
  const amount = Number(invoice?.amount || 0);
  const chargeType = String(invoice?.chargeType || "rent").toLowerCase();
  const sourceInvoice = invoice?.originalInvoice || {};
  const fallbackAccount =
    chargeType === "deposit"
      ? { code: "2100", name: "Tenant Deposit Payable" }
      : chargeType === "late_penalty"
      ? { code: sourceInvoice?.chartAccount?.code || "", name: sourceInvoice?.chartAccount?.name || "Late Penalty Income" }
      : INVOICE_REVENUE_ACCOUNT_MAP[chargeType] || INVOICE_REVENUE_ACCOUNT_MAP.combined;
  const revenueAccount = {
    code: sourceInvoice?.chartAccount?.code || fallbackAccount.code,
    name: sourceInvoice?.chartAccount?.name || fallbackAccount.name,
  };
  const narration = `Invoice ${invoice?.id || ""} ${getInvoiceChargeTypeLabel(chargeType)} charge for ${invoice?.period || "period"}`;

  return [
    {
      accountCode: "1200",
      accountName: "Tenant Receivables",
      debit: amount,
      credit: 0,
      narration,
    },
    {
      accountCode: revenueAccount.code,
      accountName: revenueAccount.name,
      debit: 0,
      credit: amount,
      narration,
    },
  ];
};

const buildInvoiceRows = ({ invoices = [], tenantLookup = {}, unitsFromStore = [], propertiesFromStore = [] }) => {
  return (Array.isArray(invoices) ? invoices : [])
    .map((invoice, idx) => {
      const invoiceTenantId = String(invoice?.tenant?._id || invoice?.tenant || "");
      const tenant = tenantLookup[invoiceTenantId] || invoice?.tenant || {};
      const invoiceAmount = Number((invoice?.adjustedAmount ?? invoice?.amount) || 0);
      const resolvedAppliedAmount = Math.max(0, Number(invoice?.appliedAmount ?? 0));
      const resolvedOutstanding = Math.max(
        0,
        Number(invoice?.outstanding ?? Math.max(0, invoiceAmount - resolvedAppliedAmount))
      );
      const rawStatus = String(invoice?.computedStatus || invoice?.status || "").toLowerCase();
      const derivedStatus = mapInvoiceStatusLabel({
        rawStatus,
        outstanding: resolvedOutstanding,
        appliedAmount: resolvedAppliedAmount,
      });

      const invoiceDate = invoice?.invoiceDate || invoice?.createdAt;
      const parsedDate = invoiceDate ? new Date(invoiceDate) : new Date();
      const month = parsedDate.getMonth();
      const year = parsedDate.getFullYear();

      const propertyName =
        invoice?.property?.propertyName ||
        invoice?.propertyName ||
        resolveTenantPropertyName(tenant, unitsFromStore, propertiesFromStore);

      const unitName =
        invoice?.unit?.unitNumber ||
        invoice?.unit?.unitName ||
        invoice?.unitName ||
        getUnitDisplayName(tenant);

      const chargeType = getInvoiceChargeTypeKey({
        category: invoice?.category,
        metadata: invoice?.metadata || {},
        invoiceNumber: invoice?.invoiceNumber,
        description: invoice?.description,
      });
      const invoiceDocumentDateValue = invoice?.invoiceDate || invoice?.createdAt || null;
      const invoiceDateValue = invoice?.bookingDate || invoiceDocumentDateValue || null;
      const dueDateValue = invoice?.dueDate || null;

      return {
        key: `${invoice?._id || idx}`,
        _id: invoice?._id,
        id: invoice?.invoiceNumber || invoice?._id,
        period: formatPeriodLabel(month, year),
        invoiceDescription: buildInvoiceNarration(invoice, unitName) || formatPeriodLabel(month, year),
        lastSmsAt: invoice?.lastSmsAt || null,
        lastEmailAt: invoice?.lastEmailAt || null,
        storagePeriodKey: formatPeriodLabel(month, year),
        chargeType,
        chargeTypeLabel: getInvoiceChargeTypeLabel(chargeType),
        tenantId: invoiceTenantId,
        tenantName: invoice?.tenant?.name || getTenantDisplayName(tenant),
        propertyName,
        unitName,
        amount: invoiceAmount,
        appliedAmount: resolvedAppliedAmount,
        outstandingAmount: resolvedOutstanding,
        status: derivedStatus,
        createdAt: invoice?.createdAt || invoice?.invoiceDate,
        createdDate: formatDateDisplay(invoice?.createdAt || invoice?.invoiceDate),
        invoiceDocumentDateValue,
        invoiceDateValue,
        invoiceDateLabel: formatDateDisplay(invoiceDateValue),
        dueDateValue,
        dueDateLabel: formatDateDisplay(dueDateValue),
        receiptApplications: Array.isArray(invoice?.receiptApplications) ? invoice.receiptApplications : [],
        originalInvoice: invoice,
      };
    })
    .sort((a, b) => {
      const aDate = a.invoiceDateValue ? new Date(a.invoiceDateValue).getTime() : a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const bDate = b.invoiceDateValue ? new Date(b.invoiceDateValue).getTime() : b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return bDate - aDate;
    });
};

const buildInvoiceServerFilters = ({ filters = emptyFilters, propertiesFromStore = [], unitsFromStore = [], tenantId = "" }) => {
  const selectedProperty =
    filters?.property && filters.property !== "any"
      ? propertiesFromStore.find((property) => property?.propertyName === filters.property)
      : null;
  const selectedPropertyId = selectedProperty?._id || "";

  let scopedUnits = Array.isArray(unitsFromStore) ? unitsFromStore : [];
  if (selectedPropertyId) {
    scopedUnits = scopedUnits.filter((unit) => {
      const unitPropertyId = unit?.property?._id || unit?.property || null;
      return String(unitPropertyId || "") === String(selectedPropertyId);
    });
  }

  const selectedUnit =
    filters?.unit && filters.unit !== "any"
      ? scopedUnits.find(
          (unit) =>
            (unit?.unitNumber || unit?.unitName || unit?.name || "") === filters.unit
        ) ||
        (Array.isArray(unitsFromStore) ? unitsFromStore : []).find(
          (unit) => (unit?.unitNumber || unit?.unitName || unit?.name || "") === filters.unit
        )
      : null;

  return {
    status: filters?.status || "ACTIVE",
    invoiceNumber: filters?.invoiceNo?.trim() || undefined,
    tenantName: tenantId ? undefined : filters?.tenantName?.trim() || undefined,
    propertyId: selectedPropertyId || undefined,
    unitId: selectedUnit?._id || undefined,
    fromDate: filters?.fromDate || undefined,
    toDate: filters?.toDate || undefined,
  };
};

function InvoiceTableRowBase({
  invoice,
  isSelected,
  idx,
  showTenantColumns,
  canExportInvoice,
  canDeleteInvoice,
  onView,
  onPrint,
  onDownload,
  onDelete,
  onSelect,
  onViewStatement,
}) {
  return (
    <tr
      className={`cursor-pointer border-b border-gray-100 transition-colors ${
        isSelected
          ? "bg-emerald-50/85 shadow-[inset_4px_0_0_0_#0B3B2E] hover:bg-emerald-50"
          : idx % 2 === 0
          ? "bg-white hover:bg-blue-50/40"
          : "bg-slate-50/60 hover:bg-blue-50/40"
      }`}
      onClick={() => onSelect(invoice.key)}
    >
      <td className="px-3 py-1 border-r border-gray-100">
        <input
          type="checkbox"
          checked={isSelected}
          onChange={() => onSelect(invoice.key)}
          onClick={(e) => e.stopPropagation()}
        />
      </td>
      <td className="px-3 py-1 border-r border-gray-100">
        <button
          type="button"
          className="font-bold text-blue-700 hover:text-blue-900 hover:underline focus:outline-none"
          onClick={(e) => { e.stopPropagation(); onView(invoice); }}
        >
          {invoice.id}
        </button>
      </td>
      {showTenantColumns && (
        <td className="px-3 py-1 border-r border-gray-100 font-bold text-slate-900">{invoice.tenantName}</td>
      )}
      {showTenantColumns && (
        <td className="px-3 py-1 border-r border-gray-100 font-semibold text-slate-900">{invoice.propertyName}</td>
      )}
      <td className="px-3 py-1 border-r border-gray-100 font-semibold text-slate-900">{invoice.unitName}</td>
      <td className="px-3 py-1 border-r border-gray-100 font-semibold text-orange-700">{invoice.invoiceDescription || invoice.period}</td>
      <td className="px-3 py-1 border-r border-gray-100">
        <span className="inline-flex rounded-full border border-slate-200 bg-slate-100 px-2 py-0.5 text-[10px] font-semibold uppercase text-slate-700">
          {invoice.chargeTypeLabel || getInvoiceChargeTypeLabel(invoice.chargeType)}
        </span>
      </td>
      <td className="px-3 py-1 border-r border-gray-100 text-center text-gray-700">{invoice.invoiceDateLabel}</td>
      <td className="px-3 py-1 border-r border-gray-100 text-center text-gray-700">{invoice.dueDateLabel}</td>
      <td className="px-3 py-1 border-r border-gray-100 text-right font-bold text-slate-900">
        KES {Number(invoice.amount || 0).toLocaleString()}
      </td>
      <td className="px-3 py-1 border-r border-gray-100 text-right font-semibold text-emerald-700">
        {Number(invoice.appliedAmount || 0) > 0 ? `KES ${Number(invoice.appliedAmount).toLocaleString()}` : <span className="text-slate-400">—</span>}
      </td>
      <td className="px-3 py-1 border-r border-gray-100 text-center">
        <span className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-bold ${
            invoice.status === "Paid"
              ? "bg-emerald-50 text-emerald-700 border-emerald-200"
              : invoice.status === "Cancelled" || invoice.status === "Reversed"
              ? "bg-slate-100 text-slate-600 border-slate-200"
              : "bg-amber-50 text-amber-700 border-amber-200"
          }`}>
          {invoice.status}
        </span>
      </td>
      <td className="px-3 py-1 text-right">
        <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
          <button
            onClick={() => onView(invoice)}
            className="p-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
            title="View Invoice"
          >
            <FaEye size={12} />
          </button>
          {canExportInvoice && (
            <button
              onClick={() => onPrint(invoice)}
              className="p-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
              title="Print Invoice"
            >
              <FaPrint size={12} />
            </button>
          )}
          {canExportInvoice && (
            <button
              onClick={() => onDownload(invoice)}
              className="p-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
              title="Download Invoice"
            >
              <FaDownload size={12} />
            </button>
          )}
          {canDeleteInvoice && (
            <button
              onClick={() => onDelete(invoice)}
              className="p-1 text-red-600 hover:bg-red-50 hover:text-red-800"
              title="Delete Invoice"
            >
              <FaTrash size={12} />
            </button>
          )}
          {showTenantColumns && (
            <button
              onClick={() => onViewStatement(invoice.tenantId)}
              className="p-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
              title="View Tenant Statement"
            >
              <FaArrowRight size={12} />
            </button>
          )}
        </div>
      </td>
    </tr>
  );
}

function areEqual(prev, next) {
  return (
    prev.invoice._id === next.invoice._id &&
    prev.invoice.status === next.invoice.status &&
    prev.invoice.amount === next.invoice.amount &&
    prev.invoice.appliedAmount === next.invoice.appliedAmount &&
    prev.invoice.updatedAt === next.invoice.updatedAt &&
    prev.invoice.receiptApplications?.length === next.invoice.receiptApplications?.length &&
    prev.isSelected === next.isSelected &&
    prev.idx === next.idx &&
    prev.showTenantColumns === next.showTenantColumns &&
    prev.canExportInvoice === next.canExportInvoice &&
    prev.canDeleteInvoice === next.canDeleteInvoice
  );
}

const InvoiceTableRow = React.memo(InvoiceTableRowBase, areEqual);

const EMPTY_ARRAY = [];
const EMPTY_PAGE_SUMMARY = { pageItemCount: 0, pageTotalAmount: 0, pagePendingAmount: 0 };
const UNMATCHED_PAGINATION = { page: 1, limit: 50, totalItems: 0, totalPages: 1 };

const RentalInvoices = ({ initialOpenSingleBooking = false }) => {
  const termInvoices = useTerm("invoices");
  const termTenant = useTerm("tenant");
  const termTenants = useTerm("tenants");
  const termUnit = useTerm("unit");
  const termProperty = useTerm("property");
  const { id: tenantId } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const dispatch = useDispatch();
  // Rendered under /invoices/rental, /invoices/new and per-tenant /invoices/rental/:id — each tab
  // keeps its own filters/page.
  const tabRoute = location.pathname;
  useArrivalFilters(tabRoute, location.state?.listFilters, (f) => ({ appliedFilters: { ...emptyFilters, ...f } }));
  const [pageSize, setPageSize] = useTabState(`${tabRoute}:pageSize`, 50);

  const fromLedger     = location.state?.fromPropertyLedger;
  const ledgerProperty = location.state?.propertyName || "any";
  const initialFilters = fromLedger ? { ...emptyFilters, property: ledgerProperty } : emptyFilters;

  const [refreshTick, setRefreshTick] = useState(0);
  const [appliedFilters, setAppliedFilters] = useTabState(`${tabRoute}:appliedFilters`, initialFilters);
  const [draftFilters, setDraftFilters] = useState(appliedFilters);
  // useCallback: prevents new function identity on every render so filter inputs don't re-render
  const setFilter = useCallback(
    (key) => (e) => setDraftFilters((prev) => ({ ...prev, [key]: e.target.value })),
    []
  );
  const [selectedInvoices, setSelectedInvoices] = useState([]);
  const selectedInvoicesSet = useMemo(() => new Set(selectedInvoices), [selectedInvoices]);
  const [selectAll, setSelectAll] = useState(false);
  const [showSmsModal, setShowSmsModal] = useState(false);
  const [showEmailModal, setShowEmailModal] = useState(false);
  const [currentPage, setCurrentPage] = useTabState(`${tabRoute}:currentPage`, 1);
  const [bookingAction, setBookingAction] = useState("");
  const [bookingMenuOpen, setBookingMenuOpen] = useState(false);
  const bookingMenuBtnRef = useRef(null);
  const [showSingleBooking, setShowSingleBooking] = useState(false);
  const [showBatchBooking, setShowBatchBooking] = useState(false);
  const [invoiceDetailOpen, setInvoiceDetailOpen] = useState(false);
  const [activeInvoice, setActiveInvoice] = useState(null);
  // The last loaded page, tagged with the exact query it answers (key) and kept in the tab cache so a
  // tab revisit repaints it at once; rows are only shown while that key matches the current query.
  const invoiceListCacheKey = `${tabRoute}:invoiceList`;
  const [invoiceList, setInvoiceList] = useState(() => getTabCache(invoiceListCacheKey) || {
    key: null,
    data: EMPTY_ARRAY,
    pagination: { page: 1, limit: pageSize, totalItems: 0, totalPages: 1 },
    summary: EMPTY_PAGE_SUMMARY,
  });
  const [invoiceRevenueAccounts, setInvoiceRevenueAccounts] = useState([]);
  const [deletingInvoiceIds, setDeletingInvoiceIds] = useState([]);
  const [submittingBatchBooking, setSubmittingBatchBooking] = useState(false);
  const { currentBookingMonth, currentBookingYear } = useMemo(() => {
    const d = new Date();
    return { currentBookingMonth: d.getMonth(), currentBookingYear: d.getFullYear() };
  }, []);

  // dueDay below is only the pre-load placeholder — replaced once company settings finish
  // loading by the one-time effect further down, so it never actually settles on a bare 5.
  const [batchBookingForm, setBatchBookingForm] = useState({
    propertyId: "all",
    month: currentBookingMonth,
    year: currentBookingYear,
    dueDay: 5,
    billingMode: "separate",
    invoiceDate: getStartOfPeriod(currentBookingMonth, currentBookingYear),
    bookWithInvoiceDate: false,
    taxHandling: "company_default",
    taxCodeKey: "vat_standard",
    taxMode: "company_default",
  });

  const currentCompany = useSelector(selectCurrentCompany);
  const currentUser = useSelector(selectCurrentUser);
  const { canCreateInvoice, canUpdateInvoice, canDeleteInvoice, canExportInvoice } = useMemo(() => ({
    canCreateInvoice: hasCompanyPermission(currentUser || {}, currentCompany, "tenantInvoices", "create", "propertyManagement"),
    canUpdateInvoice: hasCompanyPermission(currentUser || {}, currentCompany, "tenantInvoices", "update", "propertyManagement"),
    canDeleteInvoice: hasCompanyPermission(currentUser || {}, currentCompany, "tenantInvoices", "delete", "propertyManagement"),
    canExportInvoice: hasCompanyPermission(currentUser || {}, currentCompany, "tenantInvoices", "export", "propertyManagement"),
  }), [currentUser, currentCompany]);
  const rawTenantsFromStore = useSelector(selectAllTenants);
  const propertiesFromStore = useSelector(selectAllProperties);
  const unitsFromStore = useSelector(selectAllUnits);
  const tenantsFromStore = useMemo(() => ensureArray(rawTenantsFromStore), [rawTenantsFromStore]);
  const { propertiesLoaded, unitsLoaded, tenantsLoaded } = useEntityCache(currentCompany?._id);
  const storedSettings = useSelector(selectCompanySettings);
  const companyTaxConfig = storedSettings || null;
  const companyBillingPeriods = Array.isArray(storedSettings?.billingPeriods) ? storedSettings.billingPeriods : EMPTY_ARRAY;
  const configuredDefaultDueDay = useMemo(() => {
    const day = Number(storedSettings?.invoiceDueDateSettings?.defaultDueDay);
    return Number.isFinite(day) && day >= 1 && day <= 28 ? day : 5;
  }, [storedSettings]);
  const [leases, setLeases] = useState([]);

  const normalizedTaxConfig = useMemo(
    () => normalizeCompanyTaxConfig(companyTaxConfig),
    [companyTaxConfig]
  );
  const activeTaxCodes = useMemo(
    () => getActiveTaxCodes(normalizedTaxConfig),
    [normalizedTaxConfig]
  );
  const taxCodeOptions = useMemo(
    () => activeTaxCodes.map((code) => ({ value: code.key, label: `${code.name} (${Number(code.rate || 0)}%)` })),
    [activeTaxCodes]
  );
  const companyTaxEnabled = Boolean(normalizedTaxConfig?.taxSettings?.enabled);
  const {
    getTenantPricing,
    getTenantPricingForBookingPeriod,
    getTenantPropertyId,
    getAssignedUnitContexts,
    resolveTenantBookingPeriod,
  } = useInvoicePricing({ units: unitsFromStore, leases, companyBillingPeriods });

  useEffect(() => {
    if (!currentCompany?._id) return;
    if (!tenantsLoaded) dispatch(getTenants({ business: currentCompany._id }));
    if (!propertiesLoaded) dispatch(getProperties({ business: currentCompany._id }));
    if (!unitsLoaded) dispatch(getUnits({ business: currentCompany._id }));
  }, [currentCompany?._id]);  // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!(initialOpenSingleBooking || location?.state?.openSingleBooking)) return;
    setShowSingleBooking(true);
    setBookingAction("single");
  }, [initialOpenSingleBooking, location?.state?.openSingleBooking]);

  useEffect(() => {
    if (!isFutureBillingPeriod(batchBookingForm.month, batchBookingForm.year)) return;

    setBatchBookingForm((prev) => ({
      ...prev,
      month: currentBookingMonth,
      year: currentBookingYear,
    }));
  }, [batchBookingForm.month, batchBookingForm.year, currentBookingMonth, currentBookingYear]);

  useEffect(() => {
    setBatchBookingForm((prev) => {
      const normalizedDueDay = normalizeDueDay(prev.dueDay, prev.month, prev.year);
      const nextInvoiceDate = prev.bookWithInvoiceDate ? prev.invoiceDate : getStartOfPeriod(prev.month, prev.year);
      if (normalizedDueDay === prev.dueDay && String(nextInvoiceDate) === String(prev.invoiceDate)) return prev;
      return { ...prev, dueDay: normalizedDueDay, invoiceDate: nextInvoiceDate };
    });
  }, [batchBookingForm.month, batchBookingForm.year]);

  // Applies the company's configured default due day exactly once, the moment settings finish
  // loading — never again afterward, so a user's own edit to the field is never overwritten.
  const defaultDueDayAppliedRef = useRef(false);
  useEffect(() => {
    if (defaultDueDayAppliedRef.current || !storedSettings) return;
    defaultDueDayAppliedRef.current = true;
    setBatchBookingForm((prev) => ({ ...prev, dueDay: configuredDefaultDueDay }));
  }, [storedSettings, configuredDefaultDueDay]);

  useEffect(() => {
    if (currentCompany?._id) dispatch(fetchCompanySettings(currentCompany._id));
  }, [currentCompany?._id, dispatch]);

  useEffect(() => {
    const defaultTaxCodeKey = storedSettings?.taxSettings?.defaultTaxCodeKey || "vat_standard";
setBatchBookingForm((prev) => ({ ...prev, taxCodeKey: prev.taxCodeKey || defaultTaxCodeKey }));
  }, [storedSettings]);

  useEffect(() => {
    if (!currentCompany?._id) {
      setLeases([]);
      return;
    }

    let isMounted = true;
    const loadLeases = async () => {
      try {
        const res = await adminRequests.get(`/leases?business=${currentCompany._id}`);
        if (!isMounted) return;
        const rows = Array.isArray(res?.data) ? res.data : Array.isArray(res?.data?.data) ? res.data.data : [];
        setLeases(rows);
      } catch {
        if (isMounted) setLeases([]);
      }
    };

    loadLeases();
    return () => {
      isMounted = false;
    };
  }, [currentCompany?._id]);

  useEffect(() => {
    if (!currentCompany?._id) return;

    const loadInvoiceSupportData = async () => {
      try {
        // Your backend chart-of-accounts endpoint appears to require a code.
        // So fetch the known revenue accounts one by one instead of trying to load all income accounts.
        const [account4100, account4102] = await Promise.all([
          getChartOfAccounts({ business: currentCompany._id, code: "4100" }),
          getChartOfAccounts({ business: currentCompany._id, code: "4102" }),
        ]);

        const normalized = [
          ...(Array.isArray(account4100) ? account4100 : []),
          ...(Array.isArray(account4102) ? account4102 : []),
        ];

        const deduped = normalized.filter(
          (acc, index, arr) =>
            acc?._id && arr.findIndex((x) => String(x?._id) === String(acc?._id)) === index
        );

        setInvoiceRevenueAccounts(deduped);
      } catch (error) {
        console.error("Failed to load chart of accounts:", error);
        setInvoiceRevenueAccounts([]);
      }
    };

    loadInvoiceSupportData();
  }, [currentCompany?._id]);

  // Keyed by the built filter VALUES, not the inputs: the properties/units store arrays get
  // replaced whenever any page refreshes them (including this page's own mount-time loads), which
  // re-created this object with identical contents and re-fetched the invoice page a second time.
  const appliedServerFiltersKey = JSON.stringify(
    buildInvoiceServerFilters({
      filters: appliedFilters,
      propertiesFromStore,
      unitsFromStore,
      tenantId,
    })
  );
  const appliedServerFilters = useMemo(() => JSON.parse(appliedServerFiltersKey), [appliedServerFiltersKey]);

  // Property/unit filters are stored by name: until the store can resolve them, hold the fetch rather
  // than send the query without them (unfiltered rows under a toolbar still showing the filter).
  // Hold only while the lookup list is genuinely still loading. Once it has loaded and the name still
  // doesn't resolve (renamed/removed property or unit), the filter matches nothing: show an empty
  // result instead of waiting forever (useEntityCache's flags go stale after 2 min with no refetch).
  const propertyFilterSet = Boolean(appliedFilters.property && appliedFilters.property !== "any");
  const unitFilterSet = Boolean(appliedFilters.unit && appliedFilters.unit !== "any");
  const propertyLookupLoading = useSelector((state) => Boolean(state.property?.loading));
  const unitLookupLoading = useSelector((state) => Boolean(state.unit?.isFetching));
  const propertyUnresolved = propertyFilterSet && !appliedServerFilters.propertyId;
  const unitUnresolved = unitFilterSet && !appliedServerFilters.unitId;
  const invoiceFilterPending = Boolean(
    (propertyUnresolved && !propertiesLoaded && (propertyLookupLoading || propertiesFromStore.length === 0)) ||
    (unitUnresolved && !unitsLoaded && (unitLookupLoading || unitsFromStore.length === 0))
  );
  const invoiceFilterUnmatched = !invoiceFilterPending && (propertyUnresolved || unitUnresolved);

  const invoiceQuery = useMemo(() => (
    currentCompany?._id && !invoiceFilterPending && !invoiceFilterUnmatched
      ? { tenantId, business: currentCompany._id, page: currentPage, limit: pageSize, ...appliedServerFilters }
      : null
  ), [currentCompany?._id, invoiceFilterPending, invoiceFilterUnmatched, tenantId, currentPage, pageSize, appliedServerFilters]);
  const invoiceQueryKey = invoiceQuery ? JSON.stringify(invoiceQuery) : "";

  // A remembered page for this exact query, fetched under the current data version less than 30s
  // ago, is reused as-is on a tab revisit (no request); any save in the app or a refresh forces a fetch.
  const lastRefreshTickRef = useRef(refreshTick);
  useEffect(() => {
    if (!invoiceQuery) return;
    const forced = lastRefreshTickRef.current !== refreshTick;
    lastRefreshTickRef.current = refreshTick;
    const cached = getTabCache(invoiceListCacheKey);
    if (!forced && cached?.key === invoiceQueryKey && cached.version === getDataVersion() && Date.now() - cached.at < 30_000) {
      return;
    }

    let active = true;
    const version = getDataVersion();
    const remember = (entry) => {
      const stamped = { ...entry, version, at: Date.now() };
      setTabCache(invoiceListCacheKey, stamped);
      setInvoiceList(stamped);
    };
    const loadInvoices = async () => {
      try {
        const payload = await getTenantInvoices({ ...invoiceQuery, includeSnapshots: true, paginate: true });
        // Ignore a slower, superseded response (fast page flips / filter changes).
        if (!active) return;

        remember({
          key: invoiceQueryKey,
          data: Array.isArray(payload?.data) ? payload.data : [],
          pagination: {
            page: Number(payload?.pagination?.page || invoiceQuery.page || 1),
            limit: Number(payload?.pagination?.limit || invoiceQuery.limit),
            totalItems: Number(payload?.pagination?.totalItems || 0),
            totalPages: Number(payload?.pagination?.totalPages || 1),
          },
          summary: {
            pageItemCount: Number(payload?.summary?.pageItemCount || 0),
            pageTotalAmount: Number(payload?.summary?.pageTotalAmount || 0),
            pagePendingAmount: Number(payload?.summary?.pagePendingAmount || 0),
          },
        });
      } catch (error) {
        if (!active) return;
        console.error("Failed to load tenant invoices:", error);
        remember({
          key: invoiceQueryKey,
          data: [],
          pagination: { page: 1, limit: invoiceQuery.limit, totalItems: 0, totalPages: 1 },
          summary: EMPTY_PAGE_SUMMARY,
        });
      }
    };

    loadInvoices();
    return () => { active = false; };
  }, [invoiceQuery, invoiceQueryKey, invoiceListCacheKey, refreshTick]);

  const invoiceListIsCurrent = invoiceFilterUnmatched || (invoiceQueryKey !== "" && invoiceList.key === invoiceQueryKey);
  const tenantInvoicesFromApi = invoiceListIsCurrent && !invoiceFilterUnmatched ? invoiceList.data : EMPTY_ARRAY;
  // the pager keeps the last known totals while the next page loads
  const invoiceListPagination = invoiceFilterUnmatched
    ? UNMATCHED_PAGINATION
    : invoiceList.pagination;
  const invoicePageSummary = invoiceListIsCurrent && !invoiceFilterUnmatched ? invoiceList.summary : EMPTY_PAGE_SUMMARY;

  const uniqueProperties = useMemo(() => {
    return [
      "any",
      ...Array.from(
        new Set(propertiesFromStore.map((property) => property?.propertyName).filter(Boolean))
      ).sort((a, b) => a.localeCompare(b)),
    ];
  }, [propertiesFromStore]);

  const unitsForSelectedProperty = useMemo(() => {
    let scopedUnits = unitsFromStore;

    if (draftFilters.property !== "any") {
      const selectedProperty = propertiesFromStore.find(
        (property) => property?.propertyName === draftFilters.property
      );
      const selectedPropertyId = selectedProperty?._id;

      scopedUnits = unitsFromStore.filter((unit) => {
        const unitPropertyId = unit?.property?._id || unit?.property;
        const unitPropertyName = unit?.property?.propertyName || unit?.propertyName;

        if (selectedPropertyId) {
          return String(unitPropertyId) === String(selectedPropertyId);
        }
        return unitPropertyName === draftFilters.property;
      });
    }

    return [
      "any",
      ...Array.from(
        new Set(
          scopedUnits
            .map((unit) => unit?.unitNumber || unit?.unitName || unit?.name)
            .filter(Boolean)
        )
      ).sort((a, b) => a.localeCompare(b)),
    ];
  }, [unitsFromStore, propertiesFromStore, draftFilters.property]);

  const tenantLookup = useMemo(() => {
    const lookup = {};
    tenantsFromStore.forEach((tenant) => {
      lookup[tenant._id] = tenant;
    });
    return lookup;
  }, [tenantsFromStore]);






  const activeProperties = useMemo(() => {
    return propertiesFromStore.filter((property) => {
      const propertyStatus = String(property?.status || "active").toLowerCase();
      return propertyStatus === "active";
    });
  }, [propertiesFromStore]);
  const activePropertyOptions = useMemo(
    () => [{ value: "all", label: "All active properties" }, ...activeProperties.map((property) => ({ value: property._id, label: property.propertyName || property.name }))],
    [activeProperties]
  );


  const batchBookingScopeTenants = useMemo(() => {
    return tenantsFromStore.filter((tenant) => {
      const tenantStatus = String(tenant?.status || "active").toLowerCase();
      if (tenantStatus !== "active") return false;

      const tenantPropertyId = getTenantPropertyId(tenant);
      if (!tenantPropertyId) return false;

      if (batchBookingForm.propertyId === "all") {
        return activeProperties.some((property) => String(property?._id) === String(tenantPropertyId));
      }

      return String(tenantPropertyId) === String(batchBookingForm.propertyId);
    });
  }, [tenantsFromStore, batchBookingForm.propertyId, activeProperties]);

  const batchBookingScopeCount = batchBookingScopeTenants.length;


  const batchBookingTaxPreview = useMemo(() => {
    const components = batchBookingScopeTenants.flatMap((tenant) => {
      const pricing = getTenantPricing(tenant);
      const bookingAmounts = resolveBookingAmountsForMode({
        rentAmount: pricing.rentAmount,
        utilityAmount: pricing.utilityAmount,
        billingMode: batchBookingForm.billingMode,
      });

      return [
        bookingAmounts.rentAmount > 0 ? { category: "RENT_CHARGE", amount: bookingAmounts.rentAmount } : null,
        bookingAmounts.utilityAmount > 0 ? { category: "UTILITY_CHARGE", amount: bookingAmounts.utilityAmount } : null,
      ].filter(Boolean);
    });

    return buildTaxPreviewForComponents({
      components,
      companyTaxConfig: normalizedTaxConfig,
      selection: getBookingTaxSelection(batchBookingForm),
    });
  }, [batchBookingForm, batchBookingScopeTenants, normalizedTaxConfig]);

  const invoiceRows = useMemo(
    () =>
      buildInvoiceRows({
        invoices: tenantInvoicesFromApi,
        tenantLookup,
        unitsFromStore,
        propertiesFromStore,
      }),
    [tenantInvoicesFromApi, tenantLookup, unitsFromStore, propertiesFromStore]
  );

  const filteredInvoices = useMemo(
    () => invoiceRows.filter((invoice) => !deletingInvoiceIds.includes(invoice._id)),
    [invoiceRows, deletingInvoiceIds]
  );

  const totalFilteredCount = Number(invoiceListPagination?.totalItems || 0);
  const totalPages = Math.max(1, Number(invoiceListPagination?.totalPages || 1));
  const safeCurrentPage = Math.min(currentPage, totalPages);
  const startIndex = totalFilteredCount === 0 ? 0 : (safeCurrentPage - 1) * pageSize;
  const endIndex = totalFilteredCount === 0 ? 0 : Math.min(startIndex + filteredInvoices.length, totalFilteredCount);
  const currentPageInvoices = filteredInvoices;

// only against totals for the current query — the placeholder totals before the first load would
// otherwise snap the remembered page back to 1 on every tab revisit
useEffect(() => {
  if (invoiceListIsCurrent && currentPage !== safeCurrentPage) setCurrentPage(safeCurrentPage);
}, [invoiceListIsCurrent, currentPage, safeCurrentPage, setCurrentPage]);

const visibleInvoiceKeys = useMemo(
  () => currentPageInvoices.map((invoice) => invoice.key),
  [currentPageInvoices]
);

  useEffect(() => {
    if (!invoiceDetailOpen || !activeInvoice?._id) return;

    const refreshedInvoice = invoiceRows.find(
      (invoice) => String(invoice?._id || "") === String(activeInvoice?._id || "")
    );

    if (!refreshedInvoice) {
      setInvoiceDetailOpen(false);
      setActiveInvoice(null);
      return;
    }

    if (refreshedInvoice !== activeInvoice) {
      setActiveInvoice(refreshedInvoice);
    }
  }, [invoiceDetailOpen, activeInvoice, invoiceRows]);

  useEffect(() => {
    if (filteredInvoices.length === 0) {
      setSelectAll(false);
      setSelectedInvoices([]);
      return;
    }

    const visibleKeys = new Set(filteredInvoices.map((inv) => inv.key));
    setSelectedInvoices((prev) => prev.filter((key) => visibleKeys.has(key)));
  }, [filteredInvoices]);

  const totalAmount = Number(invoicePageSummary?.pageTotalAmount || 0);
  const pendingAmount = Number(invoicePageSummary?.pagePendingAmount || 0);

  const selectedCount = selectedInvoices.length;
  const canEdit = selectedCount === 1;

  const {
    activeInvoiceSource,
    activeInvoiceUtilityBreakdown,
    activeInvoiceNetAmount,
    activeInvoiceTaxAmount,
    activeInvoiceGrossAmount,
    activeInvoiceDaysOverdue,
    activeInvoiceSettlementPercentage,
  } = useMemo(() => {
    const source = activeInvoice?.originalInvoice || {};
    const metadata = source?.metadata && typeof source.metadata === "object" ? source.metadata : {};
    const taxSnapshot = source?.taxSnapshot && typeof source.taxSnapshot === "object" ? source.taxSnapshot : {};
    const utilityBreakdown = Array.isArray(metadata?.utilityBreakdown) ? metadata.utilityBreakdown : [];
    const netAmount = Number(taxSnapshot?.netAmount ?? taxSnapshot?.enteredAmount ?? source?.amount ?? activeInvoice?.amount ?? 0);
    const taxAmount = Number(taxSnapshot?.taxAmount || 0);
    const grossAmount = Number(taxSnapshot?.grossAmount ?? source?.amount ?? activeInvoice?.amount ?? 0);
    const daysOverdue = getInvoiceDaysOverdue({
      dueDate: activeInvoice?.dueDateValue || source?.dueDate || null,
      outstandingAmount: activeInvoice?.outstandingAmount,
      status: activeInvoice?.status,
    });
    const settlementPercentage = grossAmount > 0
      ? Math.min(100, Math.max(0, (Number(activeInvoice?.appliedAmount || 0) / grossAmount) * 100))
      : 0;
    return {
      activeInvoiceSource: source,
      activeInvoiceMetadata: metadata,
      activeInvoiceTaxSnapshot: taxSnapshot,
      activeInvoiceUtilityBreakdown: utilityBreakdown,
      activeInvoiceNetAmount: netAmount,
      activeInvoiceTaxAmount: taxAmount,
      activeInvoiceGrossAmount: grossAmount,
      activeInvoiceDaysOverdue: daysOverdue,
      activeInvoiceSettlementPercentage: settlementPercentage,
    };
  }, [activeInvoice]);
  const activeInvoiceJournalLines = useMemo(
    () => (activeInvoice ? buildJournalEntriesForInvoice(activeInvoice) : []),
    [activeInvoice]
  );
  const activeInvoiceBreakdown = useMemo(() => {
    if (!activeInvoice) return [];

    const baseDescription =
      activeInvoice?.invoiceDescription ||
      deriveInvoiceDescription(activeInvoiceSource) ||
      `${activeInvoice?.chargeTypeLabel || getInvoiceChargeTypeLabel(activeInvoice?.chargeType)} charge`;

    if (activeInvoice?.chargeType === "combined" && activeInvoiceUtilityBreakdown.length > 0) {
      const utilityTotal = activeInvoiceUtilityBreakdown.reduce(
        (sum, item) => sum + Number(item?.amount || 0),
        0
      );
      const rentAmount = Math.max(0, activeInvoiceNetAmount - utilityTotal);

      return [
        ...(rentAmount > 0
          ? [
              {
                label: baseDescription,
                amount: rentAmount,
              },
            ]
          : []),
        ...activeInvoiceUtilityBreakdown.map((item) => ({
          label: `${item?.label || "Utility"}${item?.periodLabel ? ` (${item.periodLabel})` : ""}`,
          amount: Number(item?.amount || 0),
        })),
      ].filter((item) => Number(item?.amount || 0) > 0);
    }

    return [
      {
        label: baseDescription,
        amount: activeInvoiceNetAmount,
      },
    ];
  }, [activeInvoice, activeInvoiceSource, activeInvoiceUtilityBreakdown, activeInvoiceNetAmount]);

  const activeInvoiceReceiptApplications = useMemo(() => {
    const rows = Array.isArray(activeInvoice?.receiptApplications)
      ? activeInvoice.receiptApplications
      : Array.isArray(activeInvoiceSource?.receiptApplications)
      ? activeInvoiceSource.receiptApplications
      : [];

    return rows
      .filter((row) => Number(row?.appliedAmount || 0) > 0)
      .map((row, index) => ({
        key: `${row?.receiptId || row?.receiptNumber || "receipt"}-${index}`,
        receiptId: row?.receiptId || "",
        receiptNumber: row?.receiptNumber || row?.referenceNumber || "Receipt",
        receiptDate: row?.receiptDate || null,
        paymentType: row?.paymentType || "rent",
        chargeLabel: row?.chargeLabel || activeInvoice?.invoiceDescription || activeInvoice?.period || "Invoice application",
        appliedAmount: Number(row?.appliedAmount || 0),
        afterOutstanding: Number(row?.afterOutstanding || 0),
      }))
      .sort((a, b) => {
        const aTime = a?.receiptDate ? new Date(a.receiptDate).getTime() : 0;
        const bTime = b?.receiptDate ? new Date(b.receiptDate).getTime() : 0;
        return aTime - bTime;
      });
  }, [activeInvoice, activeInvoiceSource]);


  const canDeleteActiveInvoice =
    Boolean(activeInvoice?._id) &&
    canDeleteInvoice &&
    !["paid", "partially_paid"].includes(String(activeInvoice?.status || "").toLowerCase());

  // useCallback: stable reference so the keydown useEffect below doesn't re-register on every render
  const closeInvoiceDetail = useCallback(() => {
    setInvoiceDetailOpen(false);
    setActiveInvoice(null);
  }, []);

  useEffect(() => {
    if (!invoiceDetailOpen) return undefined;

    const handleKeyDown = (event) => {
      if (event.key === "Escape") {
        closeInvoiceDetail();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  // closeInvoiceDetail is now stable (useCallback), so adding it doesn't cause extra re-registers
  }, [invoiceDetailOpen, closeInvoiceDetail]);

  useEffect(() => {
    const previousBodyOverflow = document.body.style.overflow;
    const previousBodyHeight = document.body.style.height;
    const previousDocumentOverflow = document.documentElement.style.overflow;

    document.body.style.overflow = "hidden";
    document.body.style.height = "100vh";
    document.documentElement.style.overflow = "hidden";

    return () => {
      document.body.style.overflow = previousBodyOverflow;
      document.body.style.height = previousBodyHeight;
      document.documentElement.style.overflow = previousDocumentOverflow;
    };
  }, []);

  // useCallback: stable references so toolbar buttons don't trigger child re-renders
  const applySearch = useCallback(() => {
    setAppliedFilters({ ...draftFilters });
    setSelectedInvoices([]);
    setSelectAll(false);
    setCurrentPage(1);
  }, [draftFilters, setAppliedFilters, setCurrentPage]);

  const resetFilters = useCallback(() => {
    setDraftFilters(emptyFilters);
    setAppliedFilters(emptyFilters);
    setSelectedInvoices([]);
    setSelectAll(false);
    setCurrentPage(1);
  }, [setAppliedFilters, setCurrentPage]);

  const fetchAllFilteredInvoiceRows = async (filters = appliedFilters) => {
    if (!currentCompany?._id) return [];

    const invoices = await getTenantInvoices({
      tenantId,
      business: currentCompany._id,
      includeSnapshots: true,
      ...buildInvoiceServerFilters({
        filters,
        propertiesFromStore,
        unitsFromStore,
        tenantId,
      }),
    });

    return buildInvoiceRows({
      invoices,
      tenantLookup,
      unitsFromStore,
      propertiesFromStore,
    }).filter((invoice) => !deletingInvoiceIds.includes(invoice._id));
  };

  // useCallback: stable so the header checkbox doesn't cause table row re-renders via prop change
  const toggleSelectAll = useCallback(() => {
    if (selectAll) {
      setSelectedInvoices((prev) => prev.filter((id) => !visibleInvoiceKeys.includes(id)));
      setSelectAll(false);
      return;
    }

    setSelectedInvoices((prev) => Array.from(new Set([...prev, ...visibleInvoiceKeys])));
    setSelectAll(true);
  }, [selectAll, visibleInvoiceKeys]);

  const toggleRowSelection = useCallback((rowKey) => {
    setSelectedInvoices((prev) => {
      const hasRow = prev.includes(rowKey);
      if (hasRow) return prev.filter((id) => id !== rowKey);
      return [...prev, rowKey];
    });
  }, []);

  useEffect(() => {
    if (currentPageInvoices.length === 0) {
      setSelectAll(false);
      return;
    }
    setSelectAll(visibleInvoiceKeys.every((key) => selectedInvoicesSet.has(key)));
  }, [selectedInvoices, currentPageInvoices, visibleInvoiceKeys]);

  // The invoices register, printed with the shared report layout (single invoices print from the server PDF)
  const buildInvoiceListSpec = (rows) => {
    const total = rows.reduce((sum, inv) => sum + (Number(inv?.amount) || 0), 0);
    const totalPaid = rows.reduce((sum, inv) => sum + (Number(inv?.appliedAmount) || 0), 0);
    const totalBalance = rows.reduce((sum, inv) => sum + (Number(inv?.outstandingAmount) || 0), 0);
    const money = (v) => formatPrintMoney(v);
    return {
      title: `${termTenants} Invoices Register`,
      subtitle: `${rows.length} invoice${rows.length !== 1 ? "s" : ""}`,
      company: currentCompany,
      summaryItems: [["Invoices", String(rows.length)], ["Invoiced", money(total)], ["Paid", money(totalPaid)], ["Balance", money(totalBalance)]],
      columns: [
        { label: "Invoice #", value: (inv) => inv.id, bold: true },
        { label: termTenant, value: (inv) => inv.tenantName },
        { label: "Property", value: (inv) => inv.propertyName },
        { label: termUnit, value: (inv) => inv.unitName },
        { label: "Description", value: (inv) => inv.invoiceDescription || inv.period },
        { label: "Invoice Date", value: (inv) => inv.invoiceDateLabel || "-" },
        { label: "Due Date", value: (inv) => inv.dueDateLabel || "-" },
        { label: "Amount", align: "right", value: (inv) => money(inv.amount) },
        { label: "Paid", align: "right", value: (inv) => (Number(inv.appliedAmount || 0) > 0 ? money(inv.appliedAmount) : "—") },
        { label: "Balance", align: "right", tone: (inv) => (Number(inv.outstandingAmount || 0) > 0.005 ? "neg" : "muted"), value: (inv) => (Number(inv.outstandingAmount || 0) > 0.005 ? money(inv.outstandingAmount) : "—") },
        { label: "Status", value: (inv) => inv.status },
      ],
      rows,
      totalsRow: ["TOTAL", `${rows.length} invoices`, "", "", "", "", "", money(total), money(totalPaid), money(totalBalance), ""],
    };
  };

  const handleViewInvoice = useCallback((invoice) => {
    if (!invoice) return;
    setActiveInvoice(invoice);
    setInvoiceDetailOpen(true);
  }, []);

  const handlePrintInvoice = useCallback(async (invoice) => {
    if (!canExportInvoice) { toast.warning("You do not have permission to print invoices"); return; }
    if (!invoice?._id) return;
    try {
      await downloadInvoicePdf(invoice._id, { preview: true, filename: `Invoice-${invoice.id || invoice._id}.pdf` });
    } catch {
      toast.error("Failed to open invoice PDF. Try downloading instead.");
    }
  }, [canExportInvoice]);

  const handleDownloadInvoice = useCallback(async (invoice) => {
    if (!canExportInvoice) { toast.warning("You do not have permission to download invoices"); return; }
    if (!invoice?._id) return;
    try {
      await downloadInvoicePdf(invoice._id, { preview: false, filename: `Invoice-${invoice.id || invoice._id}.pdf` });
      toast.success(`Downloaded Invoice ${invoice.id || invoice._id}`);
    } catch {
      toast.error("Failed to download invoice PDF.");
    }
  }, [canExportInvoice]);

  const handlePrintList = async () => {
    if (!canExportInvoice) {
      toast.warning("You do not have permission to print invoice lists");
      return;
    }
    if (totalFilteredCount === 0) {
      toast.warn("No invoices to print");
      return;
    }

    // open the window now, inside the click, so the browser does not block it while the rows are fetched
    const win = window.open("", "_blank", "width=1200,height=800");
    if (!win) {
      toast.error("Pop-up blocked — allow pop-ups for this site to print");
      return;
    }
    try {
      const printableRows = await fetchAllFilteredInvoiceRows();
      if (printableRows.length === 0) {
        win.close();
        toast.warn("No invoices to print");
        return;
      }
      printTabularList({ ...buildInvoiceListSpec(printableRows), win });
    } catch (error) {
      console.error("Failed to prepare invoice list for printing:", error);
      win.close();
      toast.error("Failed to prepare invoice list");
    }
  };

  const findRevenueAccountId = (type) => {
    const typeLower = String(type || "rent").toLowerCase();

    const exactCode =
      typeLower === "utility"
        ? invoiceRevenueAccounts.find((acc) => String(acc?.code || "") === "4102")
        : invoiceRevenueAccounts.find((acc) => String(acc?.code || "") === "4100");

    if (exactCode?._id) return exactCode._id;

    const byName =
      typeLower === "utility"
        ? invoiceRevenueAccounts.find((acc) =>
            String(acc?.name || "").toLowerCase().includes("utility")
          )
        : invoiceRevenueAccounts.find((acc) =>
            String(acc?.name || "").toLowerCase().includes("rent")
          );

    return byName?._id || null;
  };
  const buildInvoicePayloadForTenant = ({
    targetTenant,
    amount,
    paymentType,
    categoryOverride = null,
    month,
    year,
    dueDay = configuredDefaultDueDay,
    description,
    metadata,
    taxSelection = null,
    bookingDateOverride = null,
    bookingGroupId = "",
    billingMode = "combined",
  }) => {
  const numericAmount = Number(amount || 0);

  if (!targetTenant?._id || !targetTenant?.unit || numericAmount <= 0) {
    throw new Error("Invalid invoice payload");
  }

  const isChargeType = paymentType === "charge"; // company charge type: the server picks its income account
  const revenueAccountId = isChargeType ? null : findRevenueAccountId(paymentType);
  if (!revenueAccountId && !isChargeType) {
    throw new Error(
      `No income Chart of Account found for ${paymentType}. Ensure account 4100 / 4102 exists.`
    );
  }

  const businessId =
    targetTenant?.business?._id ||
    targetTenant?.business ||
    currentCompany?._id ||
    currentUser?.company?._id ||
    currentUser?.company ||
    null;

  const unitId = targetTenant?.invoiceUnit?._id || targetTenant?.invoiceUnit || targetTenant?.unit?._id || targetTenant?.unit || null;

  const matchedUnit = unitsFromStore.find(
    (unit) => String(unit?._id || "") === String(unitId || "")
  );

  const propertyId =
    targetTenant?.property?._id ||
    targetTenant?.property ||
    matchedUnit?.property?._id ||
    matchedUnit?.property ||
    targetTenant?.unit?.property?._id ||
    targetTenant?.unit?.property ||
    null;

  const matchedProperty = propertiesFromStore.find(
    (property) => String(property?._id || "") === String(propertyId || "")
  );

  const landlordId =
    matchedProperty?.landlords?.[0]?.landlordId?._id ||
    matchedProperty?.landlords?.[0]?.landlordId ||
    matchedProperty?.landlords?.[0]?._id ||
    matchedProperty?.landlords?.[0] ||
    targetTenant?.landlord?._id ||
    targetTenant?.landlord ||
    null;

  const createdBy =
    currentUser?._id ||
    targetTenant?.createdBy?._id ||
    targetTenant?.createdBy ||
    null;

  if (!businessId) {
    throw new Error("Missing business context for invoice creation.");
  }

  if (!propertyId) {
    throw new Error("Missing property on selected tenant/unit.");
  }

  if (!landlordId) {
    throw new Error("Missing landlord on selected property's record.");
  }

  if (!unitId) {
    throw new Error("Missing unit on selected tenant.");
  }

  if (!createdBy) {
    throw new Error("Missing createdBy user context.");
  }

  const bookingPeriodContext =
    targetTenant?.bookingPeriodContext && typeof targetTenant.bookingPeriodContext === "object"
      ? targetTenant.bookingPeriodContext
      : null;

  const resolvedBillingPeriodDate =
    bookingPeriodContext?.fromDate ||
    targetTenant?.invoiceDateOverride ||
    getStartOfPeriod(month, year);
  const resolvedBookingDate =
    bookingDateOverride ||
    targetTenant?.bookingDateOverride ||
    bookingPeriodContext?.fromDate ||
    resolvedBillingPeriodDate;
  const resolvedDueDate =
    bookingPeriodContext?.dueDate ||
    getDueDateForPeriod(month, year, dueDay);

  const invoicePayload = {
    business: businessId,
    property: propertyId,
    landlord: landlordId,
    tenant: targetTenant._id,
    unit: unitId,
    category: categoryOverride || (isChargeType ? "OTHER_CHARGE" : paymentType === "utility" ? "UTILITY_CHARGE" : "RENT_CHARGE"),
    amount: numericAmount,
    description,
    invoiceDate: resolvedBillingPeriodDate,
    bookingDate: resolvedBookingDate,
    dueDate: resolvedDueDate,
    createdBy,
    ...(revenueAccountId ? { chartAccountId: revenueAccountId } : {}),
    metadata: buildBookingMetadata({
      metadata:
        metadata && typeof metadata === "object"
          ? {
              ...metadata,
              ...(bookingPeriodContext?.periodKey
                ? {
                    periodKey: bookingPeriodContext.periodKey,
                    billingPeriodKey: bookingPeriodContext.billingPeriodKey,
                    billingPeriodLabel: bookingPeriodContext.billingPeriodLabel,
                    periodStartDate: bookingPeriodContext.fromDate,
                    periodEndDate: bookingPeriodContext.toDate,
                  }
                : {}),
              ...(bookingDateOverride ? { bookWithBookingDate: true } : {}),
            }
          : bookingDateOverride || bookingPeriodContext?.periodKey
          ? {
              ...(bookingDateOverride ? { bookWithBookingDate: true } : {}),
              ...(bookingPeriodContext?.periodKey
                ? {
                    periodKey: bookingPeriodContext.periodKey,
                    billingPeriodKey: bookingPeriodContext.billingPeriodKey,
                    billingPeriodLabel: bookingPeriodContext.billingPeriodLabel,
                    periodStartDate: bookingPeriodContext.fromDate,
                    periodEndDate: bookingPeriodContext.toDate,
                  }
                : {}),
            }
          : undefined,
      bookingGroupId,
      billingMode,
    }),
    // a charge type's tax comes from its own settings (server), not the rent tax selection
    ...(isChargeType ? {} : resolveTaxSelectionPayload(taxSelection, normalizedTaxConfig)),
  };

  return invoicePayload;
};

  const createBackendInvoiceEntry = async ({
    targetTenant,
    amount,
    paymentType,
    categoryOverride,
    month,
    year,
    dueDay,
    description,
    metadata,
    taxSelection,
    bookingDateOverride = null,
    bookingGroupId = "",
    billingMode = "combined",
  }) => {
  const invoicePayload = buildInvoicePayloadForTenant({
    targetTenant,
    amount,
    paymentType,
    categoryOverride,
    month,
    year,
    dueDay,
    description,
    metadata,
    taxSelection,
    bookingDateOverride,
    bookingGroupId,
    billingMode,
  });


  return await createTenantInvoice(invoicePayload);
};

  

const createInvoiceForTenant = async (
  targetTenant,
  month,
  year,
  dueDay = configuredDefaultDueDay,
  billingMode = "combined",
  taxSelection = null,
  bookingDateOverride = null,
  bookingGroupId = ""
) => {
  if (!targetTenant?._id) {
    return { created: false, reason: "Invalid tenant" };
  }

  const normalizedBillingMode = normalizeBillingMode(billingMode);
  const effectiveBookingGroupId = bookingGroupId || createBookingGroupId();
  const periodLabel = formatPeriodLabel(month, year);
  const pricing = getTenantPricing(targetTenant);
  const unitContexts = pricing.unitContexts || [];
  const createdInvoiceIds = [];
  let encounteredBlockingInvoice = false;
  let encounteredOutOfCyclePeriod = false;

  if (!unitContexts.length) {
    return { created: false, reason: "No assigned unit was found for this tenant" };
  }

  for (const unitContext of unitContexts) {
    const bookingPeriodContext = resolveTenantBookingPeriod({
      tenant: targetTenant,
      unitContext,
      month,
      year,
    });

    if (!bookingPeriodContext?.allowed) {
      encounteredOutOfCyclePeriod = true;
      continue;
    }

    const bookingAmounts = resolveBookingAmountsForMode({
      rentAmount: bookingPeriodContext.rentAmount,
      utilityAmount: bookingPeriodContext.utilityAmount,
      billingMode: normalizedBillingMode,
    });
    const rentAmount = Number(bookingAmounts.rentAmount || 0);
    const utilityAmount = Number(bookingAmounts.utilityAmount || 0);
    const utilityLabel = Array.isArray(bookingPeriodContext?.utilityNames) && bookingPeriodContext.utilityNames.length === 1
      ? bookingPeriodContext.utilityNames[0]
      : unitContext.utilityLabel;
    const utilityMetadata = buildUtilityInvoiceMetadata(utilityLabel);
    const targetTenantForUnit = {
      ...targetTenant,
      invoiceUnit: unitContext.unit,
      bookingDateOverride: bookingDateOverride || bookingPeriodContext.fromDate || getStartOfPeriod(month, year),
      invoiceDateOverride: bookingPeriodContext.fromDate || getStartOfPeriod(month, year),
      bookingPeriodContext: {
        periodKey: bookingPeriodContext.periodKey,
        billingPeriodKey: bookingPeriodContext.billingPeriod.key,
        billingPeriodLabel: bookingPeriodContext.billingPeriod.name,
        fromDate: bookingPeriodContext.fromDate,
        toDate: bookingPeriodContext.toDate,
        dueDate: bookingPeriodContext.dueDate,
      },
    };

    // Recurring charges (service charge, parking...) — booked once per tenant, on the main unit, with rent
    if (unitContext === unitContexts[0] && normalizedBillingMode !== "utility") {
      for (const charge of getTenantRecurringChargeRows(targetTenant, storedSettings?.chargeTypes)) {
        if (hasChargeInvoiceForPeriod({ invoices: tenantInvoicesFromApi, tenantId: targetTenant._id, unitId: unitContext.unitId, billItemKey: charge.billItemKey, periodKey: bookingPeriodContext.periodKey })) {
          encounteredBlockingInvoice = true;
          continue;
        }
        const created = await createBackendInvoiceEntry({
          targetTenant: targetTenantForUnit, month, year, dueDay, bookingDateOverride, bookingGroupId: effectiveBookingGroupId, billingMode: normalizedBillingMode,
          amount: charge.amount, paymentType: "charge",
          description: buildUtilityChargeDescription({ utilityLabel: charge.label, month, year }),
          metadata: { billItemKey: charge.billItemKey, billItemLabel: charge.label },
        });
        createdInvoiceIds.push(created?.invoiceNumber || "AUTO");
      }
    }

    if (rentAmount <= 0 && utilityAmount <= 0) {
      continue;
    }

    const billableRows = unitContext.billableUtilityRows || [];
    const rentDesc = buildRecurringInvoiceDescription({ month, year, label: `Rent - ${unitContext.unitName}` });
    const sharedArgs = { targetTenant: targetTenantForUnit, month, year, dueDay, taxSelection, bookingDateOverride, bookingGroupId: effectiveBookingGroupId, billingMode: normalizedBillingMode };

    if (normalizedBillingMode === "combined" && rentAmount > 0 && utilityAmount > 0) {
      const combinedBlocked = hasBlockingInvoiceForRequest({
        invoices: tenantInvoicesFromApi, tenantId: targetTenant._id, unitId: unitContext.unitId,
        month, year, category: "RENT_CHARGE", periodKey: bookingPeriodContext.periodKey,
      });
      if (combinedBlocked) { encounteredBlockingInvoice = true; continue; }
      const created = await createBackendInvoiceEntry({
        ...sharedArgs, amount: rentAmount + utilityAmount, paymentType: "rent",
        description: rentDesc, metadata: buildCombinedInvoiceMetadata(billableRows, utilityAmount, utilityLabel),
      });
      createdInvoiceIds.push(created?.invoiceNumber || "AUTO");
      continue;
    }

    const rentBlocked = rentAmount > 0 && hasBlockingInvoiceForRequest({
      invoices: tenantInvoicesFromApi, tenantId: targetTenant._id, unitId: unitContext.unitId,
      month, year, category: "RENT_CHARGE", periodKey: bookingPeriodContext.periodKey,
    });

    if (billableRows.length > 1) {
      if (rentBlocked) encounteredBlockingInvoice = true;
      for (const row of buildScaledBreakdown(billableRows, utilityAmount)) {
        const rowMeta = buildUtilityInvoiceMetadata(row.label);
        const rowBlocked = hasBlockingInvoiceForRequest({
          invoices: tenantInvoicesFromApi, tenantId: targetTenant._id, unitId: unitContext.unitId,
          month, year, category: "UTILITY_CHARGE", metadata: rowMeta, periodKey: bookingPeriodContext.periodKey,
        });
        if (rowBlocked) { encounteredBlockingInvoice = true; continue; }
        const inv = await createBackendInvoiceEntry({
          ...sharedArgs, amount: row.amount, paymentType: "utility",
          description: buildUtilityChargeDescription({ utilityLabel: row.label, month, year }),
          metadata: rowMeta,
        });
        createdInvoiceIds.push(inv?.invoiceNumber || "AUTO");
      }
    } else {
      const utilityBlocked = utilityAmount > 0 && hasBlockingInvoiceForRequest({
        invoices: tenantInvoicesFromApi, tenantId: targetTenant._id, unitId: unitContext.unitId,
        month, year, category: "UTILITY_CHARGE", metadata: utilityMetadata, periodKey: bookingPeriodContext.periodKey,
      });
      if (rentBlocked || utilityBlocked) encounteredBlockingInvoice = true;
      if (utilityAmount > 0 && !utilityBlocked) {
        const inv = await createBackendInvoiceEntry({
          ...sharedArgs, amount: utilityAmount, paymentType: "utility",
          description: buildUtilityChargeDescription({ utilityLabel: utilityLabel || "Utility", month, year }),
          metadata: utilityMetadata,
        });
        createdInvoiceIds.push(inv?.invoiceNumber || "AUTO");
      }
    }

    if (rentAmount > 0 && !rentBlocked) {
      const inv = await createBackendInvoiceEntry({
        ...sharedArgs, amount: rentAmount, paymentType: "rent", description: rentDesc,
      });
      createdInvoiceIds.push(inv?.invoiceNumber || "AUTO");
    }
  }

  if (createdInvoiceIds.length === 0 && encounteredBlockingInvoice) {
    return { created: false, reason: "already_exists", periodLabel };
  }

  if (createdInvoiceIds.length === 0 && encounteredOutOfCyclePeriod) {
    return { created: false, reason: "Selected period is not a scheduled billing start for this tenant." };
  }

  return { created: createdInvoiceIds.length > 0, invoiceIds: createdInvoiceIds, periodLabel, ledgerSynced: true };
};

  const handleBookingActionChange = (value) => {
    if (!canCreateInvoice) {
      toast.warning("You do not have permission to create invoices");
      return;
    }
    setBookingAction(value);

    if (value === "single") {
      setShowSingleBooking(true);
    }

    if (value === "batch") {
      setShowBatchBooking(true);
    }
  };
  const handleBatchBooking = async () => {
    if (submittingBatchBooking) return;

    const selectedPropertyId = batchBookingForm.propertyId;
    const month = Number(batchBookingForm.month);
    const year = Number(batchBookingForm.year);
    const dueDay = Number(batchBookingForm.dueDay || configuredDefaultDueDay);
    const selectedTaxSelection = getBookingTaxSelection(batchBookingForm);
    const batchBookingDateOverride = resolveBookingDateOverride(batchBookingForm);
    const normalizedBatchBillingMode = normalizeBillingMode(batchBookingForm.billingMode);
    const batchBookingGroupId = createBookingGroupId();

    if (isFutureBillingPeriod(month, year)) {
      toast.error("Future invoicing is disabled. Select the current month or an earlier clean period.");
      return;
    }

    const eligibleTenants = tenantsFromStore.filter((tenant) => {
      const tenantStatus = String(tenant?.status || "active").toLowerCase();
      if (tenantStatus !== "active") return false;

      const tenantPropertyId = getTenantPropertyId(tenant);
      if (!tenantPropertyId) return false;

      if (selectedPropertyId === "all") {
        return activeProperties.some(
          (property) => String(property?._id) === String(tenantPropertyId)
        );
      }

      return String(tenantPropertyId) === String(selectedPropertyId);
    });

    if (eligibleTenants.length === 0) {
      toast.warn("No active tenants found for the selected scope");
      return;
    }

    let createdCount = 0;
    let skippedCount = 0;
    const batchItems = [];
    const tenantsToProcess = [];

    const finalizeBatchRefresh = () => {
      setShowBatchBooking(false);
      setBookingAction("");
      window.dispatchEvent(new Event("invoicesUpdated"));
      setRefreshTick((prev) => prev + 1);
    };

    const runLegacySequentialBatch = async (initialErrorMessage = "") => {
      let fallbackCreatedCount = 0;
      let fallbackSkippedCount = skippedCount;
      let fallbackErrorMessage = initialErrorMessage;

      for (const tenant of tenantsToProcess) {
        try {
          const result = await createInvoiceForTenant(
            tenant,
            month,
            year,
            dueDay,
            normalizedBatchBillingMode,
            selectedTaxSelection,
            batchBookingDateOverride,
            batchBookingGroupId
          );

          if (result?.created) {
            fallbackCreatedCount += 1;
          } else if (result?.reason === "already_exists") {
            fallbackSkippedCount += 1;
          } else if (!fallbackErrorMessage && result?.reason) {
            fallbackErrorMessage = result.reason;
          }
        } catch (fallbackError) {
          if (!fallbackErrorMessage) {
            fallbackErrorMessage =
              fallbackError?.response?.data?.error ||
              fallbackError?.response?.data?.message ||
              fallbackError?.message ||
              "Batch booking failed";
          }
        }
      }

      if (fallbackCreatedCount > 0) {
        toast.success(
          `Batch booking complete: ${fallbackCreatedCount} created${
            fallbackSkippedCount > 0 ? `, ${fallbackSkippedCount} skipped` : ""
          }`
        );
        finalizeBatchRefresh();
        return true;
      }

      if (fallbackSkippedCount > 0 && !fallbackErrorMessage) {
        toast.info(`No new invoices created. ${fallbackSkippedCount} already existed.`);
        return true;
      }

      return fallbackErrorMessage || "Batch booking failed";
    };

    setSubmittingBatchBooking(true);

    try {
      for (const tenant of eligibleTenants) {
        const pricing = getTenantPricing(tenant);
        const unitContexts = pricing.unitContexts || [];

        if (!unitContexts.length) {
          continue;
        }

        let tenantHasBatchItems = false;

        for (const unitContext of unitContexts) {
          const bookingPeriodContext = resolveTenantBookingPeriod({
            tenant,
            unitContext,
            month,
            year,
          });

          if (!bookingPeriodContext?.allowed) {
            continue;
          }

          const bookingAmounts = resolveBookingAmountsForMode({
            rentAmount: bookingPeriodContext.rentAmount,
            utilityAmount: bookingPeriodContext.utilityAmount,
            billingMode: normalizedBatchBillingMode,
          });
          const rentAmount = Number(bookingAmounts.rentAmount || 0);
          const utilityAmount = Number(bookingAmounts.utilityAmount || 0);
          const utilityLabel = Array.isArray(bookingPeriodContext?.utilityNames) && bookingPeriodContext.utilityNames.length === 1
            ? bookingPeriodContext.utilityNames[0]
            : unitContext.utilityLabel;
          const utilityMetadata = buildUtilityInvoiceMetadata(utilityLabel);
          const targetTenantForUnit = {
            ...tenant,
            invoiceUnit: unitContext.unit,
            bookingDateOverride: batchBookingDateOverride || bookingPeriodContext.fromDate || getStartOfPeriod(month, year),
            invoiceDateOverride: bookingPeriodContext.fromDate || getStartOfPeriod(month, year),
            bookingPeriodContext: {
              periodKey: bookingPeriodContext.periodKey,
              billingPeriodKey: bookingPeriodContext.billingPeriod.key,
              billingPeriodLabel: bookingPeriodContext.billingPeriod.name,
              fromDate: bookingPeriodContext.fromDate,
              toDate: bookingPeriodContext.toDate,
              dueDate: bookingPeriodContext.dueDate,
            },
          };

          // Recurring charges (service charge, parking...) — booked once per tenant, on the main unit, with rent
          if (unitContext === unitContexts[0] && normalizedBatchBillingMode !== "utility") {
            for (const charge of getTenantRecurringChargeRows(tenant, storedSettings?.chargeTypes)) {
              if (hasChargeInvoiceForPeriod({ invoices: tenantInvoicesFromApi, tenantId: tenant._id, unitId: unitContext.unitId, billItemKey: charge.billItemKey, periodKey: bookingPeriodContext.periodKey })) continue;
              batchItems.push(buildInvoicePayloadForTenant({
                targetTenant: targetTenantForUnit, month, year, dueDay, bookingDateOverride: batchBookingDateOverride, bookingGroupId: batchBookingGroupId, billingMode: normalizedBatchBillingMode,
                amount: charge.amount, paymentType: "charge",
                description: buildUtilityChargeDescription({ utilityLabel: charge.label, month, year }),
                metadata: { billItemKey: charge.billItemKey, billItemLabel: charge.label },
              }));
              tenantHasBatchItems = true;
            }
          }

          if (rentAmount <= 0 && utilityAmount <= 0) {
            continue;
          }

          const billableRows = unitContext.billableUtilityRows || [];
          const rentDesc = buildRecurringInvoiceDescription({ month, year, label: `Rent - ${unitContext.unitName}` });
          const batchArgs = { targetTenant: targetTenantForUnit, month, year, dueDay, taxSelection: selectedTaxSelection, bookingDateOverride: batchBookingDateOverride, bookingGroupId: batchBookingGroupId, billingMode: normalizedBatchBillingMode };

          if (normalizedBatchBillingMode === "combined" && rentAmount > 0 && utilityAmount > 0) {
            const combinedBlocked = hasBlockingInvoiceForRequest({
              invoices: tenantInvoicesFromApi, tenantId: tenant._id, unitId: unitContext.unitId,
              month, year, category: "RENT_CHARGE", periodKey: bookingPeriodContext.periodKey,
            });
            if (!combinedBlocked) {
              batchItems.push(buildInvoicePayloadForTenant({
                ...batchArgs, amount: rentAmount + utilityAmount, paymentType: "rent",
                description: rentDesc, metadata: buildCombinedInvoiceMetadata(billableRows, utilityAmount, utilityLabel),
              }));
              tenantHasBatchItems = true;
            }
            continue;
          }

          const shouldCreateRent = rentAmount > 0 && !hasBlockingInvoiceForRequest({
            invoices: tenantInvoicesFromApi, tenantId: tenant._id, unitId: unitContext.unitId,
            month, year, category: "RENT_CHARGE", periodKey: bookingPeriodContext.periodKey,
          });

          if (shouldCreateRent) {
            batchItems.push(buildInvoicePayloadForTenant({ ...batchArgs, amount: rentAmount, paymentType: "rent", description: rentDesc }));
            tenantHasBatchItems = true;
          }

          if (utilityAmount > 0 && billableRows.length > 1) {
            for (const row of buildScaledBreakdown(billableRows, utilityAmount)) {
              const rowMeta = buildUtilityInvoiceMetadata(row.label);
              const rowBlocked = hasBlockingInvoiceForRequest({
                invoices: tenantInvoicesFromApi, tenantId: tenant._id, unitId: unitContext.unitId,
                month, year, category: "UTILITY_CHARGE", metadata: rowMeta, periodKey: bookingPeriodContext.periodKey,
              });
              if (rowBlocked) continue;
              batchItems.push(buildInvoicePayloadForTenant({
                ...batchArgs, amount: row.amount, paymentType: "utility",
                description: buildUtilityChargeDescription({ utilityLabel: row.label, month, year }),
                metadata: rowMeta,
              }));
              tenantHasBatchItems = true;
            }
          } else if (utilityAmount > 0) {
            const shouldCreateUtility = !hasBlockingInvoiceForRequest({
              invoices: tenantInvoicesFromApi, tenantId: tenant._id, unitId: unitContext.unitId,
              month, year, category: "UTILITY_CHARGE", metadata: utilityMetadata, periodKey: bookingPeriodContext.periodKey,
            });
            if (shouldCreateUtility) {
              batchItems.push(buildInvoicePayloadForTenant({
                ...batchArgs, amount: utilityAmount, paymentType: "utility",
                description: buildUtilityChargeDescription({ utilityLabel: utilityLabel || "Utility", month, year }),
                metadata: utilityMetadata,
              }));
              tenantHasBatchItems = true;
            }
          }
        }

        if (!tenantHasBatchItems) {
          skippedCount += 1;
          continue;
        }

        tenantsToProcess.push(tenant);
      }

      if (batchItems.length === 0 && skippedCount > 0) {
        toast.info(`No new invoices created. ${skippedCount} already existed.`);
        return;
      }

      if (batchItems.length === 0) {
        toast.warn("No billable rent or utility entries found for the selected tenants.");
        return;
      }

      const BATCH_CHUNK_SIZE = 500;
      const batchBusinessId =
        batchItems[0]?.business ||
        currentCompany?._id ||
        currentUser?.company?._id ||
        currentUser?.company;

      const chunks = [];
      for (let start = 0; start < batchItems.length; start += BATCH_CHUNK_SIZE) {
        chunks.push(batchItems.slice(start, start + BATCH_CHUNK_SIZE));
      }

      const chunkResponses = await Promise.all(
        chunks.map((chunk) => createTenantInvoicesBatch({ business: batchBusinessId, items: chunk }))
      );
      const allBatchResults = chunkResponses.flatMap((r) => (Array.isArray(r?.results) ? r.results : []));

      const successfulRows = allBatchResults.filter((row) => row?.success);
      const failedRows = allBatchResults.filter((row) => !row?.success);

      createdCount = new Set(successfulRows.map((row) => String(row?.tenant || "")).filter(Boolean)).size;
      const failedCount = new Set(failedRows.map((row) => String(row?.tenant || "")).filter(Boolean)).size;

      if (createdCount === 0 && failedRows.length > 0) {
        const primaryError =
          failedRows.find((row) => String(row?.error || "").trim())?.error ||
          "Batch booking failed";

        const fallbackOutcome = await runLegacySequentialBatch(primaryError);
        if (fallbackOutcome === true) {
          return;
        }

        const previewErrors = failedRows
          .slice(0, 3)
          .map((row) => row?.error)
          .filter(Boolean)
          .join(" | ");

        toast.error(previewErrors || fallbackOutcome || primaryError);
        return;
      }

      if (createdCount === 0 && skippedCount > 0) {
        toast.info(`No new invoices created. ${skippedCount} already existed.`);
        return;
      }

      toast.success(
        `Batch booking complete: ${createdCount} created${
          skippedCount > 0 ? `, ${skippedCount} skipped` : ""
        }${failedCount > 0 ? `, ${failedCount} with errors` : ""}`
      );

      if (failedRows.length > 0) {
        const previewErrors = failedRows
          .slice(0, 2)
          .map((row) => row?.error)
          .filter(Boolean)
          .join(" | ");

        if (previewErrors) {
          toast.warn(previewErrors);
        }
      }

      finalizeBatchRefresh();
    } catch (error) {
      const batchData = error?.response?.data;

      if (Array.isArray(batchData?.results) && batchData.results.length > 0) {
        const failedRows = batchData.results.filter((row) => !row?.success);
        const primaryError =
          failedRows.find((row) => String(row?.error || "").trim())?.error ||
          batchData?.message ||
          batchData?.error ||
          "Batch booking failed";

        const fallbackOutcome = await runLegacySequentialBatch(primaryError);
        if (fallbackOutcome === true) {
          return;
        }

        const previewErrors = failedRows
          .slice(0, 3)
          .map((row) => row?.error)
          .filter(Boolean)
          .join(" | ");

        toast.error(previewErrors || fallbackOutcome || primaryError);
        return;
      }

      toast.error(
        error?.response?.data?.error ||
          error?.response?.data?.message ||
          error?.message ||
          "Batch booking failed"
      );
    } finally {
      setSubmittingBatchBooking(false);
    }
  };

  const handleEditSelected = () => {
    if (!canUpdateInvoice) {
      toast.warning("You do not have permission to edit invoices");
      return;
    }
    if (!canEdit) {
      toast.warn("Select exactly one invoice to edit");
      return;
    }

    const selectedInvoice = filteredInvoices.find((inv) => inv.key === selectedInvoices[0]);
    if (!selectedInvoice) return;

    navigate(`/tenant/${selectedInvoice.tenantId}/statement`);
    toast.info(`Open tenant statement to review ${selectedInvoice.id}`);
  };

  const handleDeleteSelected = async () => {
    if (!canDeleteInvoice) {
      toast.warning("You do not have permission to delete invoices");
      return;
    }
    if (selectedInvoices.length === 0) {
      toast.warn("Select at least one invoice to delete");
      return;
    }

    const selectedRows = filteredInvoices.filter((inv) => selectedInvoicesSet.has(inv.key));
    const undeletable = selectedRows.filter((invoice) =>
      ["paid", "partially_paid"].includes(String(invoice.status || "").toLowerCase())
    );

    if (undeletable.length > 0) {
      toast.warn("Paid invoices cannot be deleted from this screen.");
      return;
    }

    const idsToDelete = selectedRows.filter((inv) => inv?._id).map((inv) => inv._id);
    setDeletingInvoiceIds(idsToDelete);

    try {
      await Promise.all(idsToDelete.map((id) => deleteTenantInvoice(id)));
      toast.success(`${idsToDelete.length} invoice(s) deleted successfully`);
      window.dispatchEvent(new Event("invoicesUpdated"));
      setRefreshTick((prev) => prev + 1);
      setSelectedInvoices([]);
      setSelectAll(false);
      setDeletingInvoiceIds([]);
    } catch (error) {
      setDeletingInvoiceIds([]);
      toast.error(
        error?.response?.data?.error ||
          error?.response?.data?.message ||
          error.message ||
          "Failed to delete selected invoices"
      );
    }
  };

  const handleDeleteSingle = useCallback(async (invoice) => {
    if (!canDeleteInvoice) {
      toast.warning("You do not have permission to delete invoices");
      return;
    }
    if (["paid", "partially_paid"].includes(String(invoice?.status || "").toLowerCase())) {
      toast.warn("Paid invoices cannot be deleted from this screen.");
      return;
    }

    if (!invoice?._id) {
      toast.error("Invoice id is missing.");
      return;
    }

    setDeletingInvoiceIds((prev) => [...prev, invoice._id]);

    try {
      await deleteTenantInvoice(invoice._id);
      window.dispatchEvent(new Event("invoicesUpdated"));
      setRefreshTick((prev) => prev + 1);
      if (String(activeInvoice?._id || "") === String(invoice?._id || "")) {
        closeInvoiceDetail();
      }
      toast.success(`Invoice ${invoice.id} deleted successfully`);
    } catch (error) {
      toast.error(
        error?.response?.data?.error ||
          error?.response?.data?.message ||
          error.message ||
          `Failed to delete invoice ${invoice.id}`
      );
    } finally {
      setDeletingInvoiceIds((prev) => prev.filter((id) => String(id) !== String(invoice._id)));
    }
  }, [canDeleteInvoice, activeInvoice, closeInvoiceDetail]);

  const handleViewTenantStatement = useCallback((targetTenantId) => {
    navigate(`/tenant/${targetTenantId}/statement`);
  }, [navigate]);

  // useCallback-stabilized so it doesn't defeat MilikTable's own React.memo — every closed-over
  // value here is itself already stable (useCallback handlers, or a useMemo'd permission flag).
  const renderInvoiceRow = useCallback((invoice) => (
    <>
      <td className="px-3 py-1.5 border-r border-gray-100">
        <button type="button" className="font-bold text-blue-700 hover:text-blue-900 hover:underline focus:outline-none" onClick={(e) => { e.stopPropagation(); handleViewInvoice(invoice); }}>{invoice.id}</button>{invoice.lastSmsAt && <span className="ml-1.5 border border-slate-300 px-1 text-[9px] font-bold uppercase text-slate-500" title={`SMS sent ${fmtDate(invoice.lastSmsAt)}`}>SMS</span>}{invoice.lastEmailAt && <span className="ml-1.5 border border-slate-300 px-1 text-[9px] font-bold uppercase text-slate-500" title={`Emailed ${fmtDate(invoice.lastEmailAt)}`}>EMAIL</span>}
      </td>
      {!tenantId && <td className="px-3 py-1.5 border-r border-gray-100 font-bold text-slate-900">{invoice.tenantName}</td>}
      {!tenantId ? (
        <td className="px-3 py-1.5 border-r border-gray-100 whitespace-nowrap font-semibold text-slate-900">
          {invoice.propertyName}
          <span className="ml-1.5 font-normal text-slate-500">· {invoice.unitName}</span>
        </td>
      ) : (
        <td className="px-3 py-1.5 border-r border-gray-100 whitespace-nowrap font-semibold text-slate-900">{invoice.unitName}</td>
      )}
      <td className="max-w-0 px-3 py-1.5 border-r border-gray-100 font-semibold text-slate-800">
        <div className="truncate" title={invoice.invoiceDescription || invoice.period}>{invoice.invoiceDescription || invoice.period}</div>
      </td>
      <td className="px-3 py-1.5 border-r border-gray-100 text-center text-gray-700">{invoice.invoiceDateLabel}</td>
      <td className="px-3 py-1.5 border-r border-gray-100 text-center text-gray-700">{invoice.dueDateLabel}</td>
      <td className="px-3 py-1.5 border-r border-gray-100 text-right font-bold text-slate-900 tabular-nums">{fmtAmountKE(invoice.amount)}</td>
      <td className="px-3 py-1.5 border-r border-gray-100 text-right font-semibold tabular-nums">
        {Number(invoice.appliedAmount || 0) > 0.005 ? <span className="text-emerald-700">{fmtAmountKE(invoice.appliedAmount)}</span> : <span className="text-slate-400">—</span>}
      </td>
      <td className="px-3 py-1.5 border-r border-gray-100 text-right font-bold tabular-nums">
        {invoice.outstandingAmount > 0.005 ? <span className="text-red-600">{fmtAmountKE(invoice.outstandingAmount)}</span> : <span className="text-slate-400">—</span>}
      </td>
      <td className="px-3 py-1.5 border-r border-gray-100 text-center">
        <span className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold ${INV_STATUS_BADGE[invoice.status] || INV_STATUS_BADGE_DEFAULT}`}>{invoice.status}</span>
      </td>
    </>
  ), [tenantId, handleViewInvoice]);

  const renderInvoiceActions = useCallback((invoice) => (
    <div className="flex justify-end gap-1">
      <button onClick={() => handleViewInvoice(invoice)} className="p-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900" title="View Invoice"><FaEye size={12} /></button>
      {canExportInvoice && <button onClick={() => handlePrintInvoice(invoice)} className="p-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900" title="Print Invoice"><FaPrint size={12} /></button>}
      {canExportInvoice && <button onClick={() => handleDownloadInvoice(invoice)} className="p-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900" title="Download Invoice"><FaDownload size={12} /></button>}
      {canDeleteInvoice && <button onClick={() => handleDeleteSingle(invoice)} className="p-1 text-red-600 hover:bg-red-50 hover:text-red-800" title="Delete Invoice"><FaTrash size={12} /></button>}
      {!tenantId && <button onClick={() => handleViewTenantStatement(invoice.tenantId)} className="p-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900" title={`View ${termTenant} Statement`}><FaArrowRight size={12} /></button>}
    </div>
  ), [tenantId, canExportInvoice, canDeleteInvoice, termTenant, handleViewInvoice, handlePrintInvoice, handleDownloadInvoice, handleDeleteSingle, handleViewTenantStatement]);

  return (
    <DashboardLayout lockContentScroll>
      <div className="flex h-full min-h-0 flex-col overflow-hidden bg-gradient-to-br from-slate-50 via-white to-slate-100 p-1 sm:p-2">
        <div className="mx-auto flex h-full w-full max-w-none flex-col overflow-hidden">
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-slate-200 bg-white shadow-lg">
            <ListToolbar>
              {fromLedger && (
                <ListToolbar.Button icon={FaArrowLeft} variant="outline" onClick={() => navigate(`/properties/${location.state.propertyId}/ledger`)}>
                  {location.state.propertyName} Ledger
                </ListToolbar.Button>
              )}
              {!fromLedger && tenantId && (
                <ListToolbar.Button icon={FaArrowLeft} variant="outline" onClick={() => navigate("/tenants")}>
                  Back
                </ListToolbar.Button>
              )}
              <ListToolbar.Divider />
              <AppSelect
                value={draftFilters.status}
                onChange={(v) => setDraftFilters((prev) => ({ ...prev, status: v ?? "ACTIVE" }))}
                options={[{ value: "ACTIVE", label: "All" }, { value: "Issued", label: "Unpaid" }, { value: "Overdue", label: "Overdue" }, { value: "Paid", label: "Paid" }]}
                compact
              />
              <ListToolbar.Divider />
              <ListToolbar.Input width="w-20" type="text" value={draftFilters.invoiceNo} onChange={(e) => setDraftFilters((prev) => ({ ...prev, invoiceNo: normalizeUppercaseInput(e.target.value) }))} placeholder="Invoice #" />
              {!tenantId && <ListToolbar.Input width="w-20" type="text" value={draftFilters.tenantName} onChange={setFilter("tenantName")} placeholder={termTenant} />}
              <AppSelect
                value={draftFilters.property === "any" ? "" : draftFilters.property}
                onChange={(v) => setDraftFilters((prev) => ({ ...prev, property: v ?? "any", unit: "any" }))}
                options={uniqueProperties.filter((p) => p !== "any").map((p) => ({ value: p, label: p }))}
                placeholder={termProperty}
                searchable
                clearable
                compact
              />
              <AppSelect
                value={draftFilters.unit === "any" ? "" : draftFilters.unit}
                onChange={(v) => setDraftFilters((prev) => ({ ...prev, unit: v ?? "any" }))}
                options={unitsForSelectedProperty.filter((u) => u !== "any").map((u) => ({ value: u, label: u }))}
                placeholder={termUnit}
                searchable
                clearable
                compact
              />
              <span className="shrink-0 text-[10px] font-semibold text-slate-500">From</span>
              <ListToolbar.Input width="w-[5.5rem]" type="date" value={draftFilters.fromDate} onChange={setFilter("fromDate")} />
              <span className="shrink-0 text-[10px] font-semibold text-slate-500">To</span>
              <ListToolbar.Input width="w-[5.5rem]" type="date" value={draftFilters.toDate} onChange={setFilter("toDate")} />
              <ListToolbar.Divider />
              <ListToolbar.Button icon={FaSearch} variant="accent" onClick={applySearch}>Search</ListToolbar.Button>
              <ListToolbar.Button icon={FaRedoAlt} onClick={resetFilters}>Reset</ListToolbar.Button>
              <ListToolbar.Divider />
              {canUpdateInvoice && (
                <ListToolbar.Button icon={FaEdit} onClick={handleEditSelected} disabled={!canEdit}>Edit</ListToolbar.Button>
              )}
              {canDeleteInvoice && (
                <ListToolbar.Button icon={FaTrash} variant="danger" onClick={handleDeleteSelected} disabled={selectedCount === 0}>Delete</ListToolbar.Button>
              )}
              {canExportInvoice && (
                <ListToolbar.Button icon={FaPrint} variant="outline" onClick={handlePrintList} disabled={totalFilteredCount === 0}>Print</ListToolbar.Button>
              )}
              <ListToolbar.Button
                icon={FaSms}
                onClick={() => setShowSmsModal(true)}
                disabled={selectedCount === 0}
                title={selectedCount === 0 ? "Select invoices to SMS" : `SMS ${selectedCount} invoice${selectedCount !== 1 ? "s" : ""}`}
              >SMS</ListToolbar.Button>
              <ListToolbar.Button
                icon={FaEnvelope}
                onClick={() => setShowEmailModal(true)}
                disabled={selectedCount === 0}
                title={selectedCount === 0 ? "Select invoices to email" : `Email ${selectedCount} invoice${selectedCount !== 1 ? "s" : ""}`}
              >Email</ListToolbar.Button>
              <ListToolbar.Divider />
              {canCreateInvoice && (
                <ListToolbar.Button type="button" onClick={() => navigate("/tenants/deposits")}>Deposit</ListToolbar.Button>
              )}
              {canCreateInvoice && (
                <>
                  <ListToolbar.Button ref={bookingMenuBtnRef} icon={FaPlus} onClick={() => setBookingMenuOpen((open) => !open)}>New booking</ListToolbar.Button>
                  <ListToolbar.Menu open={bookingMenuOpen} onClose={() => setBookingMenuOpen(false)} anchorRef={bookingMenuBtnRef} width="w-48">
                    <ListToolbar.MenuItem onClick={() => { setBookingMenuOpen(false); handleBookingActionChange("single"); }}>Single tenant</ListToolbar.MenuItem>
                    <ListToolbar.MenuItem onClick={() => { setBookingMenuOpen(false); handleBookingActionChange("batch"); }}>Batch by property</ListToolbar.MenuItem>
                  </ListToolbar.Menu>
                </>
              )}
            </ListToolbar>

            <MilikTable
              columns={[
                { label: "Invoice #", width: "8%" },
                ...(!tenantId
                  ? [{ label: termTenant, width: "13%" }, { label: `${termProperty} / ${termUnit}`, width: "15%" }]
                  : [{ label: termUnit, width: "6%" }]),
                { label: "Description", width: !tenantId ? "20%" : "42%" },
                { label: "Invoice Date", align: "center", width: "7%" },
                { label: "Due Date", align: "center", width: "7%" },
                { label: "Amount", align: "right", width: "8%" },
                { label: "Paid", align: "right", width: "7%" },
                { label: "Balance", align: "right", width: "8%" },
                { label: "Status", align: "center", width: "7%" },
              ]}
              rows={currentPageInvoices}
              rowKey="key"
              loading={!invoiceListIsCurrent}
              empty={tenantId ? "Create invoices from billing schedule." : "Create invoices and apply filters to see results."}
              checkboxes
              allChecked={currentPageInvoices.length > 0 && selectAll}
              someChecked={selectedInvoices.length > 0 && !selectAll}
              onCheckAll={toggleSelectAll}
              isChecked={(invoice) => selectedInvoicesSet.has(invoice.key)}
              onCheckRow={(invoice) => toggleRowSelection(invoice.key)}
              onRowClick={(invoice) => toggleRowSelection(invoice.key)}
              isSelected={(invoice) => selectedInvoicesSet.has(invoice.key)}
              renderRow={renderInvoiceRow}
              renderActions={renderInvoiceActions}
            />

            <PaginationBar
              page={safeCurrentPage}
              pages={totalPages}
              total={totalFilteredCount}
              pageSize={pageSize}
              onPageChange={setCurrentPage}
              onPageSizeChange={(n) => { setPageSize(n); setCurrentPage(1); }}
              loading={false}
              label="invoices"
            />
          </div>
        </div>
      </div>

      <SingleBookingModal
        isOpen={showSingleBooking}
        onClose={() => { setShowSingleBooking(false); setBookingAction(""); }}
        onSuccess={() => { setShowSingleBooking(false); setBookingAction(""); setRefreshTick((prev) => prev + 1); }}
        tenants={tenantsFromStore}
        activeProperties={activeProperties}
        leases={leases}
        companyBillingPeriods={companyBillingPeriods}
        companyTaxConfig={normalizedTaxConfig}
        existingInvoices={tenantInvoicesFromApi}
        initialTenantId={tenantId}
      />

      {showBatchBooking && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-950/45 px-4 py-6 backdrop-blur-[2px] sm:items-center">
          <div className="flex w-full max-w-3xl flex-col overflow-hidden border border-slate-200 bg-white shadow-2xl">
            <div className="flex flex-shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-[#0B3B2E] px-4 py-3 text-white">
              <h3 className="flex items-center gap-2 text-sm font-black uppercase tracking-wide">Batch Booking</h3>
              <button
                onClick={() => {
                  setShowBatchBooking(false);
                  setBookingAction("");
                }}
                className="text-white/70 transition-colors hover:text-white"
              >
                Close
              </button>
            </div>

            <div className="flex-1 overflow-y-auto bg-white px-5 py-4 space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label className="mb-1.5 block text-[10px] font-black uppercase tracking-wide text-slate-500">
                    Property Scope
                  </label>
                  <AppSelect
                    value={batchBookingForm.propertyId}
                    onChange={(v) => {
                      setBatchBookingForm((prev) => ({ ...prev, propertyId: v ?? "all" }));
                    }}
                    options={activePropertyOptions}
                    searchable
                    size="md"
                  />
                </div>


                <div className="md:col-span-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] font-semibold text-slate-600">
                  Batch scope: {batchBookingScopeCount.toLocaleString()} active {batchBookingScopeCount === 1 ? termTenant.toLowerCase() : termTenants.toLowerCase()} match the current property filter.
                </div>

                <div>
                  <label className="mb-1.5 block text-[10px] font-black uppercase tracking-wide text-slate-500">Period</label>
                  <AppSelect
                    value={batchBookingForm.month}
                    onChange={(v) =>
                      setBatchBookingForm((prev) => {
                        const nextPeriod = clampBillingPeriod(Number(v), prev.year);
                        return { ...prev, month: nextPeriod.month, year: nextPeriod.year };
                      })
                    }
                    options={MONTH_OPTIONS.filter((o) => !isFutureBillingPeriod(o.value, Number(batchBookingForm.year))).map((o) => ({ value: o.value, label: o.label }))}
                    size="md"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-[10px] font-black uppercase tracking-wide text-slate-500">Year</label>
                  <input
                    type="number"
                    min="2000"
                    max={currentBookingYear}
                    value={batchBookingForm.year}
                    onChange={(e) =>
                      setBatchBookingForm((prev) => {
                        const nextYear = Math.min(Number(e.target.value) || currentBookingYear, currentBookingYear);
                        const nextPeriod = clampBillingPeriod(prev.month, nextYear);
                        return { ...prev, month: nextPeriod.month, year: nextPeriod.year };
                      })
                    }
                    className="w-full border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-[10px] font-black uppercase tracking-wide text-slate-500">Booking Date</label>
                  <input
                    type="date"
                    value={batchBookingForm.invoiceDate ? new Date(batchBookingForm.invoiceDate).toISOString().slice(0, 10) : ""}
                    onChange={(e) =>
                      setBatchBookingForm((prev) => ({ ...prev, invoiceDate: e.target.value ? new Date(e.target.value) : prev.invoiceDate, bookWithInvoiceDate: true }))
                    }
                    className="w-full border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20"
                  />
                  <label className="mt-2 flex items-center gap-2 text-xs font-semibold text-slate-700">
                    <input
                      type="checkbox"
                      checked={Boolean(batchBookingForm.bookWithInvoiceDate)}
                      onChange={(e) =>
                        setBatchBookingForm((prev) => ({
                          ...prev,
                          bookWithInvoiceDate: e.target.checked,
                          invoiceDate: e.target.checked ? prev.invoiceDate : getStartOfPeriod(prev.month, prev.year),
                        }))
                      }
                    />
                    Book with booking date
                  </label>
                </div>

                <div>
                  <label className="mb-1.5 block text-[10px] font-black uppercase tracking-wide text-slate-500">Due Day</label>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min="1"
                      max={getDaysInMonth(Number(batchBookingForm.month), Number(batchBookingForm.year))}
                      value={batchBookingForm.dueDay}
                      onChange={(e) =>
                        setBatchBookingForm((prev) => ({
                          ...prev,
                          dueDay: normalizeDueDay(e.target.value, prev.month, prev.year),
                        }))
                      }
                      className="w-full border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20"
                    />
                    <button
                      type="button"
                      onClick={() => setBatchBookingForm((prev) => ({ ...prev, dueDay: configuredDefaultDueDay }))}
                      className="shrink-0 rounded-lg border border-slate-300 px-2.5 py-2 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                    >
                      Default {getOrdinal(configuredDefaultDueDay)}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block text-[10px] font-black uppercase tracking-wide text-slate-500">Booking Option</label>
                  <AppSelect
                    value={batchBookingForm.billingMode}
                    onChange={(v) => setBatchBookingForm((prev) => ({ ...prev, billingMode: v ?? "separate" }))}
                    options={[
                      { value: "separate", label: "Rent + Utility (separate)" },
                      { value: "combined", label: "Rent + Utility (combined)" },
                      { value: "rent", label: "Rent only" },
                      { value: "utility", label: "Utility only" },
                    ]}
                    size="md"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-[10px] font-black uppercase tracking-wide text-slate-500">Tax Handling</label>
                  <AppSelect
                    value={batchBookingForm.taxHandling}
                    onChange={(v) => setBatchBookingForm((prev) => ({ ...prev, taxHandling: v ?? "company_default" }))}
                    options={[
                      { value: "company_default", label: "Use company default" },
                      ...(companyTaxEnabled ? [{ value: "taxable", label: "Force taxable" }] : []),
                      { value: "non_taxable", label: "Force non-taxable" },
                    ]}
                    size="md"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-[10px] font-black uppercase tracking-wide text-slate-500">Tax Code</label>
                  <AppSelect
                    value={batchBookingForm.taxCodeKey}
                    onChange={(v) => setBatchBookingForm((prev) => ({ ...prev, taxCodeKey: v ?? "vat_standard" }))}
                    options={taxCodeOptions}
                    disabled={batchBookingForm.taxHandling === "non_taxable"}
                    size="md"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-[10px] font-black uppercase tracking-wide text-slate-500">Tax Mode</label>
                  <AppSelect
                    value={batchBookingForm.taxMode}
                    onChange={(v) => setBatchBookingForm((prev) => ({ ...prev, taxMode: v ?? "company_default" }))}
                    options={[
                      { value: "company_default", label: "Use company default" },
                      { value: "exclusive", label: "Exclusive" },
                      { value: "inclusive", label: "Inclusive" },
                    ]}
                    disabled={batchBookingForm.taxHandling === "non_taxable"}
                    size="md"
                  />
                </div>
              </div>

              <div className="rounded-lg border border-orange-200 bg-orange-50 p-3">
                <p className="text-xs text-orange-800 font-semibold">
                  Scope preview: {batchBookingScopeCount} active {termTenant.toLowerCase()}(s) will be booked for{" "}
                  {formatPeriodLabel(Number(batchBookingForm.month), Number(batchBookingForm.year))}.
                </p>
                <p className="text-xs text-orange-800 font-semibold mt-1">
                  Mode: {getBillingModeLabel(batchBookingForm.billingMode)}
                </p>
                <p className="text-xs text-orange-800 font-semibold mt-1">
                  Booking date: {formatDateDisplay(batchBookingForm.bookWithInvoiceDate ? batchBookingForm.invoiceDate : getStartOfPeriod(Number(batchBookingForm.month), Number(batchBookingForm.year)))} · Due date: {formatDateDisplay(getDueDateForPeriod(Number(batchBookingForm.month), Number(batchBookingForm.year), Number(batchBookingForm.dueDay || configuredDefaultDueDay)))}
                </p>
                <p className="text-xs text-orange-800 font-semibold mt-1">
                  Estimated gross booking: KES {Number(batchBookingTaxPreview?.grossAmount || 0).toLocaleString()} (tax: KES {Number(batchBookingTaxPreview?.taxAmount || 0).toLocaleString()})
                </p>
                <p className="text-xs text-orange-800 font-semibold mt-1">
                  Tax: {batchBookingForm.taxHandling === "company_default" ? "Company default" : batchBookingForm.taxHandling === "non_taxable" ? "Forced non-taxable" : `${getTaxCodeLabel(batchBookingForm.taxCodeKey, normalizedTaxConfig)} (${batchBookingForm.taxMode === "company_default" ? "Company mode" : batchBookingForm.taxMode})`}
                </p>
                {!companyTaxEnabled && (
                  <p className="text-xs text-amber-700 font-semibold mt-1">
                    Company tax is disabled, so backend tax posting will remain non-taxable until enabled in Company Setup.
                  </p>
                )}
              </div>

            </div>
            <div className="flex flex-shrink-0 items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
              <button
                onClick={() => {
                  setShowBatchBooking(false);
                  setBookingAction("");
                }}
                className="px-4 py-2 text-xs font-semibold border border-slate-300 text-slate-700 hover:bg-slate-100"
              >
                Cancel
              </button>
              <button
                onClick={handleBatchBooking}
                disabled={submittingBatchBooking}
                className="bg-[#0B3B2E] px-4 py-2 text-xs font-black uppercase tracking-wide text-white hover:bg-[#0A3127] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {submittingBatchBooking ? "Running..." : "Run Batch Booking"}
              </button>
            </div>
          </div>
        </div>
      )}

      {invoiceDetailOpen && activeInvoice && (
        <div className="fixed inset-0 z-[80]" onClick={closeInvoiceDetail}>
          <button
            type="button"
            aria-label="Close invoice details"
            onClick={closeInvoiceDetail}
            className="absolute inset-0 bg-slate-950/45 backdrop-blur-[1px]"
          />
          <div className="absolute inset-y-0 right-0 flex w-full justify-end">
            <div
              className="relative flex h-full w-full max-w-[700px] flex-col bg-white shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              {/* ── HEADER ── */}
              <div className="shrink-0 bg-[#0B3B2E] px-6 py-5 text-white">
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <p className="text-[9px] font-black uppercase tracking-[0.35em] text-emerald-300/80">Rental Invoice</p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2.5">
                      <h2 className="font-mono text-[22px] font-black leading-none tracking-tight">{activeInvoice.id}</h2>
                      <span className={`inline-flex shrink-0 rounded px-2 py-0.5 text-[9px] font-black uppercase tracking-widest ${getInvoiceStatusBadgeClasses(activeInvoice.status)} bg-white/90`}>
                        {activeInvoice.status}
                      </span>
                    </div>
                    <p className="mt-1.5 text-[11px] font-semibold text-emerald-100/90">
                      {activeInvoice.invoiceDescription || activeInvoice.period}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={closeInvoiceDetail}
                    className="shrink-0 rounded border border-white/20 bg-white/10 p-1.5 text-white hover:bg-white/20"
                    title="Close"
                  >
                    <FaTimes size={13} />
                  </button>
                </div>

                {/* Meta strip */}
                <div className="mt-4 grid grid-cols-3 divide-x divide-white/10 rounded border border-white/10 bg-white/5 text-[11px]">
                  <div className="px-3 py-2">
                    <p className="text-[9px] font-black uppercase tracking-widest text-emerald-300/60">{termTenant}</p>
                    <p className="mt-0.5 truncate font-semibold text-white">{activeInvoice.tenantName}</p>
                  </div>
                  <div className="px-3 py-2">
                    <p className="text-[9px] font-black uppercase tracking-widest text-emerald-300/60">{termUnit}</p>
                    <p className="mt-0.5 truncate font-semibold text-white">{activeInvoice.propertyName} · {activeInvoice.unitName}</p>
                  </div>
                  <div className="px-3 py-2">
                    <p className="text-[9px] font-black uppercase tracking-widest text-emerald-300/60">Period</p>
                    <p className="mt-0.5 font-semibold text-white">{activeInvoice.period || "—"}</p>
                  </div>
                </div>
              </div>

              {/* ── FINANCIAL SUMMARY ── */}
              <div className="shrink-0 border-b border-slate-200 bg-white px-6 py-4">
                <div className="flex items-end justify-between gap-4">
                  <div>
                    <p className="text-[9px] font-black uppercase tracking-widest text-slate-400">Invoice Total</p>
                    <p className="mt-1 font-mono text-[28px] font-black leading-none tracking-tight text-slate-900">
                      {formatCurrency(activeInvoiceGrossAmount)}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-stretch divide-x divide-slate-200 rounded border border-slate-200 text-center text-[11px]">
                    <div className="px-4 py-2">
                      <p className="text-[9px] font-black uppercase tracking-widest text-emerald-600">Paid</p>
                      <p className="mt-1 font-mono font-black text-slate-900">{formatCurrency(activeInvoice?.appliedAmount || 0)}</p>
                    </div>
                    <div className="px-4 py-2">
                      <p className={`text-[9px] font-black uppercase tracking-widest ${activeInvoice?.outstandingAmount > 0 ? "text-rose-600" : "text-slate-400"}`}>
                        Outstanding
                      </p>
                      <p className={`mt-1 font-mono font-black ${activeInvoice?.outstandingAmount > 0 ? "text-rose-700" : "text-slate-400"}`}>
                        {formatCurrency(activeInvoice?.outstandingAmount || 0)}
                      </p>
                    </div>
                    <div className="px-4 py-2">
                      <p className={`text-[9px] font-black uppercase tracking-widest ${activeInvoiceDaysOverdue > 0 ? "text-rose-600" : "text-slate-400"}`}>
                        {activeInvoiceDaysOverdue > 0 ? "Overdue" : "Status"}
                      </p>
                      <p className={`mt-1 font-mono font-black ${activeInvoiceDaysOverdue > 0 ? "text-rose-700" : "text-emerald-600"}`}>
                        {activeInvoiceDaysOverdue > 0 ? `${activeInvoiceDaysOverdue}d` : "Current"}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Settlement bar */}
                <div className="mt-4">
                  <div className="mb-1.5 flex items-center justify-between">
                    <p className="text-[9px] font-black uppercase tracking-widest text-slate-400">Payment Progress</p>
                    <p className="text-[9px] font-black text-slate-600">{activeInvoiceSettlementPercentage.toFixed(0)}% settled</p>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                    <div
                      className={`h-full rounded-full transition-all duration-500 ${
                        activeInvoiceSettlementPercentage >= 100 ? "bg-emerald-500" :
                        activeInvoiceSettlementPercentage > 0 ? "bg-amber-400" : "bg-slate-200"
                      }`}
                      style={{ width: `${activeInvoiceSettlementPercentage}%` }}
                    />
                  </div>
                </div>
              </div>

              {/* ── ACTION BAR ── */}
              <div className="shrink-0 flex flex-wrap items-center gap-1.5 border-b border-slate-100 bg-slate-50 px-6 py-2.5">
                {canExportInvoice && (
                  <button type="button" onClick={() => handlePrintInvoice(activeInvoice)}
                    className="inline-flex items-center gap-1.5 rounded border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-bold text-slate-700 transition hover:bg-slate-50">
                    <FaPrint size={10} /> Print
                  </button>
                )}
                {canExportInvoice && (
                  <button type="button" onClick={() => handleDownloadInvoice(activeInvoice)}
                    className="inline-flex items-center gap-1.5 rounded border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-bold text-slate-700 transition hover:bg-slate-50">
                    <FaDownload size={10} /> Download
                  </button>
                )}
                <button type="button" onClick={() => handleViewTenantStatement(activeInvoice.tenantId)}
                  className="inline-flex items-center gap-1.5 rounded border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-bold text-slate-700 transition hover:bg-slate-50">
                  <FaArrowRight size={10} /> {termTenant} Statement
                </button>
                {canDeleteInvoice && (
                  <button type="button" onClick={() => handleDeleteSingle(activeInvoice)} disabled={!canDeleteActiveInvoice}
                    className="ml-auto inline-flex items-center gap-1.5 rounded border border-rose-200 bg-white px-3 py-1.5 text-[11px] font-bold text-rose-600 transition hover:bg-rose-50 disabled:opacity-40"
                    title={canDeleteActiveInvoice ? "Delete invoice" : "Paid invoices cannot be deleted"}>
                    <FaTrash size={10} /> Delete
                  </button>
                )}
              </div>

              {/* ── BODY ── */}
              <div className="min-h-0 flex-1 overflow-y-auto divide-y divide-slate-100">

                {/* Charge Breakdown */}
                <div className="bg-white">
                  <div className="flex items-center gap-2 border-b border-slate-100 bg-slate-50 px-6 py-2">
                    <FaMoneyBillWave size={10} className="text-slate-400" />
                    <span className="text-[9px] font-black uppercase tracking-widest text-slate-500">Charge Breakdown</span>
                  </div>
                  <table className="w-full text-[11px] border-collapse">
                    <thead className="bg-[#0B3B2E] text-white">
                      <tr>
                        <th className="px-4 py-1 text-left font-bold border-r border-white/10">Description</th>
                        <th className="px-4 py-1 text-right font-bold">Amount (KES)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {activeInvoiceBreakdown.map((item, i) => (
                        <tr key={`${item.label}-${i}`} className={`border-b border-gray-100 ${i % 2 === 0 ? 'bg-white hover:bg-blue-50/40' : 'bg-slate-50/60 hover:bg-blue-50/40'}`}>
                          <td className="px-4 py-1.5 border-r border-gray-100 text-slate-700">{item.label}</td>
                          <td className="px-4 py-1.5 text-right font-mono font-semibold text-slate-900">{formatCurrency(item.amount)}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="border-t border-slate-200 bg-slate-50/80">
                        <td className="px-4 py-1.5 text-[10px] font-black uppercase tracking-widest text-slate-400">Net Amount</td>
                        <td className="px-4 py-1.5 text-right font-mono font-bold text-slate-700">{formatCurrency(activeInvoiceNetAmount)}</td>
                      </tr>
                      {activeInvoiceTaxAmount > 0 && (
                        <tr className="bg-slate-50/80">
                          <td className="px-4 py-1.5 text-[10px] font-black uppercase tracking-widest text-slate-400">VAT / Tax</td>
                          <td className="px-4 py-1.5 text-right font-mono font-bold text-slate-700">{formatCurrency(activeInvoiceTaxAmount)}</td>
                        </tr>
                      )}
                      <tr className="border-t-2 border-[#0B3B2E]/20 bg-[#0B3B2E]/5">
                        <td className="px-4 py-2 text-[11px] font-black uppercase tracking-wider text-[#0B3B2E]">Total Payable</td>
                        <td className="px-4 py-2 text-right font-mono font-black text-[#0B3B2E]">{formatCurrency(activeInvoiceGrossAmount)}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>

                {/* Journal Entries */}
                <div className="bg-white">
                  <div className="flex items-center gap-2 border-b border-slate-100 bg-slate-50 px-6 py-2">
                    <FaFileInvoice size={10} className="text-slate-400" />
                    <span className="text-[9px] font-black uppercase tracking-widest text-slate-500">Journal Entries</span>
                  </div>
                  <table className="w-full text-[11px] border-collapse">
                    <thead>
                      <tr className="bg-slate-900 text-white">
                        <th className="px-4 py-1 text-left font-bold border-r border-white/10">Account</th>
                        <th className="px-4 py-1 text-right font-bold border-r border-white/10">Debit</th>
                        <th className="px-4 py-1 text-right font-bold">Credit</th>
                      </tr>
                    </thead>
                    <tbody>
                      {activeInvoiceJournalLines.map((line, i) => (
                        <tr key={`${line.accountCode}-${i}`} className={`border-b border-gray-100 ${i % 2 === 0 ? 'bg-white hover:bg-blue-50/40' : 'bg-slate-50/60 hover:bg-blue-50/40'}`}>
                          <td className="px-4 py-1.5 border-r border-gray-100">
                            <p className="font-mono font-bold text-slate-800">{line.accountCode} · {line.accountName}</p>
                            <p className="mt-0.5 text-[10px] text-slate-400">{line.narration}</p>
                          </td>
                          <td className="px-4 py-1.5 border-r border-gray-100 text-right font-mono font-semibold text-slate-700">
                            {line.debit ? formatCurrency(line.debit) : <span className="text-slate-300">—</span>}
                          </td>
                          <td className="px-4 py-1.5 text-right font-mono font-semibold text-slate-700">
                            {line.credit ? formatCurrency(line.credit) : <span className="text-slate-300">—</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Payment Applications */}
                <div className="bg-white">
                  <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50 px-6 py-2">
                    <div className="flex items-center gap-2">
                      <FaReceipt size={10} className="text-slate-400" />
                      <span className="text-[9px] font-black uppercase tracking-widest text-slate-500">Payment Applications</span>
                    </div>
                    <span className="text-[9px] font-bold text-slate-400">{activeInvoiceReceiptApplications.length} receipt(s)</span>
                  </div>
                  {activeInvoiceReceiptApplications.length === 0 ? (
                    <div className="px-6 py-8 text-center text-[11px] text-slate-400">
                      No payments have been applied to this invoice yet.
                    </div>
                  ) : (
                    <table className="w-full text-[11px] border-collapse">
                      <thead className="bg-[#0B3B2E] text-white">
                        <tr>
                          <th className="px-4 py-1 text-left font-bold border-r border-white/10">Receipt</th>
                          <th className="px-4 py-1 text-left font-bold border-r border-white/10">Date</th>
                          <th className="px-4 py-1 text-right font-bold border-r border-white/10">Applied</th>
                          <th className="px-4 py-1 text-right font-bold">Bal. After</th>
                        </tr>
                      </thead>
                      <tbody>
                        {activeInvoiceReceiptApplications.map((row, i) => (
                          <tr key={row.key} className={`border-b border-gray-100 ${i % 2 === 0 ? 'bg-white hover:bg-blue-50/40' : 'bg-slate-50/60 hover:bg-blue-50/40'}`}>
                            <td className="px-4 py-1.5 border-r border-gray-100">
                              <p className="font-mono font-bold text-slate-900">{row.receiptNumber}</p>
                              <p className="text-[10px] capitalize text-slate-400">{String(row.paymentType || "receipt").replace(/_/g, " ")}</p>
                            </td>
                            <td className="px-4 py-1.5 border-r border-gray-100 text-slate-500">{row.receiptDate ? formatDateDisplay(row.receiptDate) : "—"}</td>
                            <td className="px-4 py-1.5 border-r border-gray-100 text-right font-mono font-bold text-emerald-700">{formatCurrency(row.appliedAmount)}</td>
                            <td className="px-4 py-1.5 text-right font-mono font-semibold text-slate-500">{formatCurrency(row.afterOutstanding)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>

              </div>
            </div>
          </div>
        </div>
      )}
      <CommunicationComposerModal
        open={showSmsModal}
        onClose={() => setShowSmsModal(false)}
        businessId={currentCompany?._id || ""}
        contextType="invoice"
        recordIds={selectedInvoices}
        title={`SMS Invoice${selectedInvoices.length !== 1 ? "s" : ""} (${selectedInvoices.length})`}
        subtitle={`Send an SMS notification to the ${termTenants.toLowerCase()} for the selected ${termInvoices.toLowerCase()}.`}
        allowedChannels={["sms"]}
        defaultChannel="sms"
        onSent={() => setShowSmsModal(false)}
      />
      <CommunicationComposerModal
        open={showEmailModal}
        onClose={() => setShowEmailModal(false)}
        businessId={currentCompany?._id || ""}
        contextType="invoice"
        recordIds={selectedInvoices}
        title={`Email Invoice${selectedInvoices.length !== 1 ? "s" : ""} (${selectedInvoices.length})`}
        subtitle={`Send an email notification to the ${termTenants.toLowerCase()} for the selected ${termInvoices.toLowerCase()}.`}
        allowedChannels={["email"]}
        defaultChannel="email"
        onSent={() => setShowEmailModal(false)}
      />
    </DashboardLayout>
  );
};

export default RentalInvoices;