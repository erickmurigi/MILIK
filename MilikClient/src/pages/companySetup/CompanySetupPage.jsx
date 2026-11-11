import React, { useEffect, useMemo, useRef, useState } from "react";
import { useTabState } from "../../hooks/useTabState";
import useDebounce from "../../hooks/useDebounce";
import { useDispatch, useSelector } from "react-redux";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { selectCurrentCompany, selectCurrentUser } from "../../redux/selectors";
import { toast } from "react-toastify";
import DashboardLayout from "../../components/Layout/DashboardLayout";
import AppSelect from "../../components/common/AppSelect";
import SharedModal from "../../components/common/Modal";
import ListToolbar from "../../components/common/ListToolbar";
import MilikTable from "../../components/common/MilikTable";
import {
  FaBuilding,
  FaMoneyCheckAlt,
  FaEnvelope,
  FaSms,
  FaUsers,
  FaUserClock,
  FaHistory,
  FaImage,
  FaSave,
  FaCheckCircle,
  FaExclamationTriangle,
  FaShieldAlt,
  FaSyncAlt,
  FaPlus,
  FaPen,
  FaTrashAlt,
  FaPowerOff,
  FaListAlt,
  FaPaperPlane,
  FaServer,
  FaPlug,
  FaArrowRight,
  FaSearch,
  FaRedoAlt,
  FaFileExport,
} from "react-icons/fa";
import { getChartOfAccounts, getCompany, getSmsLogs, updateCompany } from "../../redux/apiCalls";
import { adminRequests } from "../../utils/requestMethods";
import PaginationBar from "../../components/PaginationBar";
import TableProgressBar from "../../components/common/TableProgressBar";
import { useStaleRows, STALE_BODY_CLASS } from "../../hooks/useStaleRows";
import { COMPANY_OPERATING_MODES, LIVE_MODULE_KEYS, MODULE_LABELS, hasCompanyModule, normalizeCompanyModules, normalizeCompanyOperatingMode } from "../../utils/companyModules";
import { isCashbookAccount } from "../../utils/cashbookUtils";
import { useConfirm } from "../../context/ConfirmContext";

const PAYMENT_DRAFT_ID = "__new_mpesa_paybill__";
const EMAIL_DRAFT_ID = "__new_email_profile__";
const SMS_DRAFT_ID = "__new_sms_profile__";
const validSmsSections = new Set(["configuration", "templates", "sent", "failed", "pending"]);

const COMING_SOON_BANKS = ["NCBA Bank", "Absa Bank", "Family Bank", "I&M Bank"];

const PATH_TAB_MAP = {
  "/company-setup/structure": "structure",
  "/company-setup/payments": "payments",
  "/company-setup/email": "email",
  "/company-setup/sms": "sms",
  "/company-setup/activities": "activities",
};

const TEMPLATE_MODULE_MAP = {
  receipt_sms_tenant: "propertyManagement",
  invoice_sms_tenant: "propertyManagement",
  overdue_reminder_tenant: "propertyManagement",
  landlord_statement_ready: "propertyManagement",
  landlord_payment_sms: "propertyManagement",
  maintenance_update_tenant: "propertyManagement",
  maintenance_update_landlord: "propertyManagement",
  tenant_notice_sms: "propertyManagement",
  landlord_notice_sms: "propertyManagement",
  penalty_notice_sms: "propertyManagement",
  meter_usage_notification_sms: "propertyManagement",
  carwash_notice_sms: "carwash",
  carwash_payment_confirmed: "carwash",
  carwash_stamp_earned: "carwash",
  carwash_stamp_earned_standalone: "carwash",
  carwash_reward_ready: "carwash",
  carwash_statement: "carwash",
  carwash_payment_unmatched: "carwash",
  carwash_credit_created: "carwash",
  carwash_voucher_completed: "carwash",
  carwash_topup_confirmed: "carwash",
  hr_employee_notice_sms: "hr",
  sale_buyer_notice_sms: "propertySale",
  sale_agent_notice_sms: "propertySale",
  inv_supplier_notice_sms: "inventory",
};

const EMAIL_TEMPLATE_MODULE_MAP = {
  receipt_email_tenant: "propertyManagement",
  invoice_email_tenant: "propertyManagement",
  overdue_reminder_email: "propertyManagement",
  landlord_statement_ready_email: "propertyManagement",
  landlord_payment_email: "propertyManagement",
  management_fee_invoice_email: "propertyManagement",
  tenant_notice_email: "propertyManagement",
  landlord_notice_email: "propertyManagement",
  penalty_notice_email: "propertyManagement",
  meter_usage_notification_email: "propertyManagement",
  hr_employee_notice_email: "hr",
  sale_buyer_notice_email: "propertySale",
  sale_agent_notice_email: "propertySale",
  inv_supplier_notice_email: "inventory",
};

const companyOperatingModeOptions = [
  { value: COMPANY_OPERATING_MODES.PROPERTY_MANAGER,      label: "Property Manager",       description: "Manages properties on behalf of landlords. Full landlord statement and commission flows enabled." },
  { value: COMPANY_OPERATING_MODES.SELF_MANAGING_LANDLORD,label: "Self-Managing Landlord", description: "Landlord manages their own properties directly. Simplified workflow without commission structures." },
  { value: COMPANY_OPERATING_MODES.REAL_ESTATE_AGENCY,    label: "Real Estate Agency",     description: "Property sales focus — listings, buyers, offers, deals and commissions." },
  { value: COMPANY_OPERATING_MODES.HOSPITALITY,           label: "Hospitality / Hotel",    description: "Short-stay lodging, hotel rooms, front-office check-in/out and occupancy management." },
  { value: COMPANY_OPERATING_MODES.CARWASH,               label: "Car Wash Business",      description: "Service bays, wash packages, branch management and M-Pesa C2B payments." },
  { value: COMPANY_OPERATING_MODES.SACCO,                 label: "SACCO / Cooperative",   description: "Member shares, savings, loans and cooperative governance workflows." },
  { value: COMPANY_OPERATING_MODES.RETAIL,                label: "Retail / POS",           description: "Point-of-sale, stock management, inventory tracking and sales reporting." },
  { value: COMPANY_OPERATING_MODES.SECURITY_SERVICES,     label: "Security Services",      description: "Guard deployment, client contracts, incident reporting and patrol management." },
  { value: COMPANY_OPERATING_MODES.ACADEMIC,              label: "Academic Institution",   description: "Schools, colleges and universities — student records, fees and academic workflows." },
  { value: COMPANY_OPERATING_MODES.FACILITY_MANAGEMENT,   label: "Facility Management",    description: "Maintenance scheduling, asset tracking and facility service-level management." },
  { value: COMPANY_OPERATING_MODES.TELCO_DEALERSHIP,      label: "Telco Dealership",       description: "Telecom product sales, airtime, SIM activations and dealer commission tracking." },
  { value: COMPANY_OPERATING_MODES.HR_SERVICES,           label: "HR / Payroll Services",  description: "Employee records, leave management, payroll processing and HR reporting." },
  { value: COMPANY_OPERATING_MODES.PROJECT_MANAGEMENT,    label: "Project Management",     description: "Project planning, task tracking, milestones and resource allocation." },
  { value: COMPANY_OPERATING_MODES.ASSET_VALUATION,       label: "Asset Valuation",        description: "Property and asset valuations, valuation reports and client management." },
  { value: COMPANY_OPERATING_MODES.OTHER,                 label: "Other",                  description: "General business workspace for companies that do not fit a specific category above." },
];

const Card = ({ title, subtitle, children, action = null }) => (
  <div className="border border-slate-200 bg-white shadow-sm">
    <div
      className="flex items-center justify-between gap-3 border-b border-slate-100 bg-white px-4 py-3"
      style={{ borderLeftWidth: 3, borderLeftColor: "#0B3B2E", borderLeftStyle: "solid" }}
    >
      <div>
        <div className="text-[11px] font-black uppercase tracking-[0.12em] text-slate-700">{title}</div>
        {subtitle ? <div className="mt-0.5 text-[11px] leading-snug text-slate-400">{subtitle}</div> : null}
      </div>
      {action}
    </div>
    <div className="px-4 py-4">{children}</div>
  </div>
);

const Modal = ({ open, title, subtitle, onClose, children, footer = null, size = "wide" }) => {
  if (!open) return null;
  return (
    <SharedModal title={title} onClose={onClose} size={size} footer={footer}>
      {subtitle && <p className="mb-3 text-xs text-slate-500">{subtitle}</p>}
      {children}
    </SharedModal>
  );
};

const Required = () => <span className="ml-0.5 font-black text-red-600">*</span>;

// Integration credentials (e.g. Co-op B2B connection ID/password) are generated here and
// handed to the bank. Alphabets skip look-alikes (0/O, 1/l/I) so a value read out over the
// phone can't be mistyped; rejection sampling keeps every character equally likely.
const SECRET_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
const ID_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const generateSecret = (length, alphabet = SECRET_ALPHABET) => {
  const limit = 256 - (256 % alphabet.length);
  let out = "";
  while (out.length < length) {
    for (const b of crypto.getRandomValues(new Uint8Array(length))) {
      if (b < limit && out.length < length) out += alphabet[b % alphabet.length];
    }
  }
  return out;
};
const generateConnectionId = () => `MLK-${generateSecret(10, ID_ALPHABET)}`;
const generateConnectionPassword = () => generateSecret(24);

const copyToClipboard = async (text, label) => {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`${label} copied`);
  } catch {
    toast.error("Copy failed. Select the text and copy it manually.");
  }
};

// Public base URL that banks call back on: VITE_API_URL when absolute, else this origin + "/api".
const PUBLIC_API_BASE = (() => {
  const raw = String(import.meta.env.VITE_API_URL || "/api").trim().replace(/\/+$/, "");
  if (/^https?:\/\//i.test(raw)) return raw;
  return `${window.location.origin}${raw.startsWith("/") ? raw : `/${raw}`}`;
})();

const credentialButtonClass = "shrink-0 border border-slate-200 bg-white px-2.5 text-[11px] font-bold text-slate-700 transition hover:border-[#0B3B2E] hover:text-[#0B3B2E]";

const Section = ({ title, children, className = "" }) => (
  <div className={`border border-slate-200 bg-white ${className}`}>
    <div className="border-b border-slate-200 bg-slate-50 px-3 py-1.5">
      <h3 className="text-[11px] font-black uppercase tracking-wide text-slate-800">{title}</h3>
    </div>
    <div className="p-2.5">{children}</div>
  </div>
);

// Read-only by default, like a profile — `editing` swaps the label into its live input.
const FieldRow = ({ editing, label, value, className = "", children }) => (
  <div className={className}>
    <label className="text-xs font-bold text-slate-700">{label}</label>
    {editing ? children : (
      <div className="mt-1 min-h-[30px] border-b border-slate-100 pb-1.5 text-[13px] font-semibold text-slate-800">
        {value || <span className="font-normal text-slate-300">Not set</span>}
      </div>
    )}
  </div>
);

// Browsers (and password managers) autofill any text+password pair that resembles a login
// form — exactly the shape of Connection ID/Password, Consumer Key/Secret, etc. on this page.
// autoComplete="off" on plain fields and "new-password" on password fields (the one value
// Chrome actually respects for not re-suggesting a saved credential) stops that by default;
// a caller can still override it by passing its own autoComplete prop.
const Input = ({ className = "", type = "text", autoComplete, ...props }) => (
  <input
    type={type}
    autoComplete={autoComplete ?? (type === "password" ? "new-password" : "off")}
    {...props}
    className={`w-full border border-slate-200 bg-slate-50/70 px-3 py-2 text-[12px] text-slate-800 outline-none transition focus:border-[#0B3B2E] focus:bg-white focus:ring-1 focus:ring-[#0B3B2E]/20 ${className}`}
  />
);


const ToggleRow = ({ checked, onChange, title, description, disabled = false }) => (
  <label
    className={[
      "flex items-start gap-3 border px-3 py-2.5 transition",
      checked ? "border-[#0B3B2E]/30 bg-[#EDF5F1]" : "border-slate-200 bg-white",
      disabled ? "cursor-not-allowed opacity-70" : "cursor-pointer hover:border-slate-300",
    ].join(" ")}
  >
    <input type="checkbox" checked={checked} onChange={onChange} disabled={disabled} className="mt-0.5 h-3.5 w-3.5 border-slate-300 text-[#0B3B2E] focus:ring-[#0B3B2E]" />
    <div>
      <div className="text-[12px] font-bold text-slate-900">{title}</div>
      <div className="mt-0.5 text-[11px] leading-4 text-slate-600">{description}</div>
    </div>
  </label>
);

const statusTheme = {
  not_configured: {
    badge: "bg-slate-100 text-slate-700 border-slate-200",
    panel: "border-slate-200 bg-slate-50",
    icon: <FaShieldAlt className="text-slate-500" />,
  },
  partial: {
    badge: "bg-amber-50 text-amber-700 border-amber-200",
    panel: "border-amber-200 bg-amber-50/70",
    icon: <FaExclamationTriangle className="text-amber-500" />,
  },
  configured: {
    badge: "bg-blue-50 text-blue-700 border-blue-200",
    panel: "border-blue-200 bg-blue-50/70",
    icon: <FaSyncAlt className="text-blue-500" />,
  },
  active: {
    badge: "bg-emerald-50 text-emerald-700 border-emerald-200",
    panel: "border-emerald-200 bg-emerald-50/80",
    icon: <FaCheckCircle className="text-emerald-500" />,
  },
};

const months = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];


const buildPaymentStatus = (config = {}) => {
  const shortCode = String(config.shortCode || "").trim();
  const defaultCashbookAccountId = String(config.defaultCashbookAccountId || "").trim();
  const hasConsumerKey = Boolean(String(config.consumerKey || "").trim()) || Boolean(config.hasConsumerKey);
  const hasConsumerSecret = Boolean(String(config.consumerSecret || "").trim()) || Boolean(config.hasConsumerSecret);
  const hasPasskey = Boolean(String(config.passkey || "").trim()) || Boolean(config.hasPasskey);
  const hasAny = Boolean(shortCode) || Boolean(defaultCashbookAccountId) || hasConsumerKey || hasConsumerSecret || hasPasskey;
  const isConfigured = Boolean(shortCode) && Boolean(defaultCashbookAccountId) && hasConsumerKey && hasConsumerSecret && hasPasskey;

  if (!hasAny) {
    return {
      code: "not_configured",
      label: "Not configured",
      reason: "No M-Pesa Paybill setup has been saved for this configuration yet.",
    };
  }

  if (isConfigured && config.enabled && config.isActive) {
    return {
      code: "active",
      label: "Active",
      reason: "This Paybill configuration is complete and active for live use.",
    };
  }

  if (isConfigured) {
    return {
      code: "configured",
      label: "Configured",
      reason: "The Paybill configuration is complete. Activate it when you are ready for live payment processing.",
    };
  }

  return {
    code: "partial",
    label: "Partially configured",
    reason: "Some required Paybill settings are still missing.",
  };
};

const normalizeForm = (company = {}) => {
  const companyMode = normalizeCompanyOperatingMode(company.companyMode || company.operatingMode || company.mode);
  return {
    companyName: company.companyName || "",
    registrationNo: company.registrationNo || "",
    taxPIN: company.taxPIN || "",
    taxExemptCode: company.taxExemptCode || "",
    postalAddress: company.postalAddress || company.POBOX || "",
    country: company.country || "Kenya",
    town: company.town || company.City || "",
    roadStreet: company.roadStreet || company.Street || "",
    email: company.email || "",
    phoneNo: company.phoneNo || "",
    slogan: company.slogan || "",
    logo: company.logo || "",
    baseCurrency: company.baseCurrency || "KES",
    taxRegime: company.taxRegime || "VAT",
    fiscalStartMonth: company.fiscalStartMonth || "January",
    fiscalStartYear: company.fiscalStartYear || new Date().getFullYear(),
    operationPeriodType: company.operationPeriodType || "Monthly",
    companyMode,
    modules: normalizeCompanyModules(company),
  };
};


const toClientTaxCodeId = (value, fallback) => {
  if (!value) return fallback;
  if (typeof value === "string") return value;
  if (typeof value === "object" && value?.toString) return value.toString();
  return fallback;
};

const sanitizeTaxKey = (value, fallback = "") =>
  String(value || fallback)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_");

const normalizeTaxConfiguration = (settings = {}) => ({
  taxSettings: {
    enabled: Boolean(settings?.taxSettings?.enabled),
    defaultTaxMode: settings?.taxSettings?.defaultTaxMode || "exclusive",
    defaultTaxCodeKey: settings?.taxSettings?.defaultTaxCodeKey || "vat_standard",
    defaultVatRate: Number(settings?.taxSettings?.defaultVatRate || 16),
    roundingPrecision: Number(settings?.taxSettings?.roundingPrecision ?? 2),
    outputVatAccountCode: settings?.taxSettings?.outputVatAccountCode || "2140",
    invoiceTaxableByDefault: Boolean(settings?.taxSettings?.invoiceTaxableByDefault),
    invoiceTaxabilityByCategory: {
      rent: Boolean(settings?.taxSettings?.invoiceTaxabilityByCategory?.rent),
      utility: Boolean(settings?.taxSettings?.invoiceTaxabilityByCategory?.utility),
      penalty: Boolean(settings?.taxSettings?.invoiceTaxabilityByCategory?.penalty),
      deposit: Boolean(settings?.taxSettings?.invoiceTaxabilityByCategory?.deposit),
    },
  },
  taxCodes: Array.isArray(settings?.taxCodes) && settings.taxCodes.length > 0
    ? settings.taxCodes.map((code, index) => ({
        _id: toClientTaxCodeId(code?._id, `tax-code-${index + 1}`),
        key: sanitizeTaxKey(code?.key || code?.name, `tax_code_${index + 1}`),
        name: code?.name || `Tax Code ${index + 1}`,
        type: code?.type || "vat",
        rate: Number(code?.rate || 0),
        isDefault: Boolean(code?.isDefault),
        isActive: code?.isActive !== false,
        description: code?.description || "",
      }))
    : [
        { _id: "tax-no-tax", key: "no_tax", name: "No Tax", type: "none", rate: 0, isDefault: false, isActive: true, description: "Non-taxable item" },
        { _id: "tax-vat-standard", key: "vat_standard", name: "VAT Standard", type: "vat", rate: 16, isDefault: true, isActive: true, description: "Standard output VAT" },
      ],
});

const buildTaxSavePayload = (taxConfig = {}) => ({
  taxSettings: {
    enabled: Boolean(taxConfig?.taxSettings?.enabled),
    defaultTaxMode: String(taxConfig?.taxSettings?.defaultTaxMode || "exclusive").toLowerCase() === "inclusive" ? "inclusive" : "exclusive",
    defaultTaxCodeKey: sanitizeTaxKey(taxConfig?.taxSettings?.defaultTaxCodeKey, "vat_standard"),
    defaultVatRate: Number(taxConfig?.taxSettings?.defaultVatRate || 0),
    roundingPrecision: Number(taxConfig?.taxSettings?.roundingPrecision ?? 2),
    outputVatAccountCode: String(taxConfig?.taxSettings?.outputVatAccountCode || "").trim(),
    invoiceTaxableByDefault: Boolean(taxConfig?.taxSettings?.invoiceTaxableByDefault),
    invoiceTaxabilityByCategory: {
      rent: Boolean(taxConfig?.taxSettings?.invoiceTaxabilityByCategory?.rent),
      utility: Boolean(taxConfig?.taxSettings?.invoiceTaxabilityByCategory?.utility),
      penalty: Boolean(taxConfig?.taxSettings?.invoiceTaxabilityByCategory?.penalty),
      deposit: Boolean(taxConfig?.taxSettings?.invoiceTaxabilityByCategory?.deposit),
    },
  },
  taxCodes: (Array.isArray(taxConfig?.taxCodes) ? taxConfig.taxCodes : []).map((code, index) => {
    const rawId = toClientTaxCodeId(code?._id, "");
    const payload = {
      key: sanitizeTaxKey(code?.key || code?.name, `tax_code_${index + 1}`),
      name: String(code?.name || `Tax Code ${index + 1}`).trim(),
      type: String(code?.type || "vat").trim().toLowerCase(),
      rate: Number(code?.rate || 0),
      isDefault: Boolean(code?.isDefault),
      isActive: code?.isActive !== false,
      description: String(code?.description || "").trim(),
    };

    if (/^[a-f\d]{24}$/i.test(rawId)) {
      payload._id = rawId;
    }

    return payload;
  }),
});

const normalizePaymentConfigs = (company = {}) => {
  const configs = company?.paymentIntegration?.mpesaPaybills;
  return Array.isArray(configs) ? configs : [];
};

const createBlankPaymentForm = (sequence = 1) => ({
  _id: PAYMENT_DRAFT_ID,
  name: `Paybill Configuration ${sequence}`,
  enabled: false,
  isActive: false,
  shortCode: "",
  consumerKey: "",
  consumerSecret: "",
  passkey: "",
  defaultCashbookAccountId: "",
  defaultCashbookAccountName: "",
  unmatchedPaymentMode: "manual_review",
  postingMode: "manual_review",
  responseType: "Completed",
  hasConsumerKey: false,
  hasConsumerSecret: false,
  hasPasskey: false,
  consumerKeyMasked: "",
  consumerSecretMasked: "",
  passkeyMasked: "",
  initiatorName: "",
  initiatorPassword: "",
  hasInitiatorPassword: false,
  initiatorPasswordMasked: "",
  securityCredential: "",
  hasSecurityCredential: false,
  securityCredentialMasked: "",
  lastConfiguredAt: null,
  status: "not_configured",
  statusLabel: "Not configured",
  statusReason: "No M-Pesa Paybill setup has been saved for this configuration yet.",
});

const normalizePaymentEditor = (config = {}) => {
  const status = buildPaymentStatus(config);
  return {
    _id: config._id || "",
    name: config.name || "",
    enabled: Boolean(config.enabled),
    isActive: Boolean(config.isActive),
    shortCode: config.shortCode || "",
    consumerKey: "",
    consumerSecret: "",
    passkey: "",
    defaultCashbookAccountId: config.defaultCashbookAccountId || "",
    defaultCashbookAccountName: config.defaultCashbookAccountName || "",
    unmatchedPaymentMode: config.unmatchedPaymentMode || "manual_review",
    postingMode: config.postingMode || "manual_review",
    responseType: config.responseType || "Completed",
    hasConsumerKey: Boolean(config.hasConsumerKey),
    hasConsumerSecret: Boolean(config.hasConsumerSecret),
    hasPasskey: Boolean(config.hasPasskey),
    consumerKeyMasked: config.consumerKeyMasked || "",
    consumerSecretMasked: config.consumerSecretMasked || "",
    passkeyMasked: config.passkeyMasked || "",
    initiatorName: config.initiatorName || "",
    initiatorPassword: "",
    hasInitiatorPassword: Boolean(config.hasInitiatorPassword),
    initiatorPasswordMasked: config.initiatorPasswordMasked || "",
    securityCredential: "",
    hasSecurityCredential: Boolean(config.hasSecurityCredential),
    securityCredentialMasked: config.securityCredentialMasked || "",
    lastConfiguredAt: config.lastConfiguredAt || null,
    status: status.code,
    statusLabel: status.label,
    statusReason: status.reason,
  };
};


const formatDateTime = (value) => {
  if (!value) return "Not yet saved";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Not yet saved";
  return new Intl.DateTimeFormat("en-KE", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
};

const logStatusBadge = (status) => {
  if (status === "sent") return "border-emerald-200 bg-emerald-50 text-emerald-700";
  if (status === "failed") return "border-red-200 bg-red-50 text-red-700";
  return "border-slate-200 bg-slate-50 text-slate-600";
};

const buildEmailStatus = (config = {}) => {
  const senderName = String(config.senderName || "").trim();
  const senderEmail = String(config.senderEmail || "").trim();
  const smtpHost = String(config.smtpHost || "").trim();
  const smtpPort = Number(config.smtpPort || 0);
  const username = String(config.username || "").trim();
  const hasPassword = Boolean(String(config.password || "").trim()) || Boolean(config.hasPassword);
  const hasAny = Boolean(senderName || senderEmail || smtpHost || smtpPort || username || hasPassword);
  const isConfigured = Boolean(senderName && senderEmail && smtpHost && smtpPort > 0 && username && hasPassword);

  if (!hasAny) {
    return {
      code: "not_configured",
      label: "Not configured",
      reason: "No SMTP settings have been saved for this email profile yet.",
    };
  }

  if (isConfigured && config.enabled) {
    return {
      code: "active",
      label: "Active",
      reason: "This email profile is complete and enabled for sending.",
    };
  }

  if (isConfigured) {
    return {
      code: "configured",
      label: "Configured",
      reason: "This email profile is complete. Enable it when you are ready to use it for sending.",
    };
  }

  return {
    code: "partial",
    label: "Partially configured",
    reason: "Some SMTP details are still missing from this email profile.",
  };
};

const normalizeEmailConfigs = (company = {}) => {
  const configs = company?.communication?.emailProfiles;
  return Array.isArray(configs) ? configs : [];
};

const createBlankEmailForm = (sequence = 1, companyName = "") => ({
  _id: EMAIL_DRAFT_ID,
  name: `Email Profile ${sequence}`,
  senderName: companyName || "",
  senderEmail: "",
  replyTo: "",
  smtpHost: "",
  smtpPort: 465,
  encryption: "ssl",
  username: "",
  password: "",
  hasPassword: false,
  passwordMasked: "",
  internalCopyEmail: "",
  internalCopyMode: "bcc",
  usageTags: ["receipts", "invoices"],
  enabled: false,
  isDefault: false,
  lastTestStatus: "never",
  lastTestedAt: null,
  lastTestMessage: "",
  lastSuccessfulSendAt: null,
  lastUpdatedAt: null,
  testRecipient: "",
  status: "not_configured",
  statusLabel: "Not configured",
  statusReason: "No SMTP settings have been saved for this email profile yet.",
});

const normalizeEmailEditor = (config = {}) => {
  const status = buildEmailStatus(config);
  return {
    _id: config._id || "",
    name: config.name || "",
    senderName: config.senderName || "",
    senderEmail: config.senderEmail || "",
    replyTo: config.replyTo || "",
    smtpHost: config.smtpHost || "",
    smtpPort: config.smtpPort || 465,
    encryption: config.encryption || "ssl",
    username: config.username || "",
    password: "",
    hasPassword: Boolean(config.hasPassword),
    passwordMasked: config.passwordMasked || "",
    internalCopyEmail: config.internalCopyEmail || "",
    internalCopyMode: config.internalCopyMode || "bcc",
    usageTags: Array.isArray(config.usageTags) ? config.usageTags : [],
    enabled: Boolean(config.enabled),
    isDefault: Boolean(config.isDefault),
    lastTestStatus: config.lastTestStatus || "never",
    lastTestedAt: config.lastTestedAt || null,
    lastTestMessage: config.lastTestMessage || "",
    lastSuccessfulSendAt: config.lastSuccessfulSendAt || null,
    lastUpdatedAt: config.lastUpdatedAt || null,
    testRecipient: "",
    status: status.code,
    statusLabel: status.label,
    statusReason: status.reason,
  };
};

const resolveEmailTestBadge = (status = "never") => {
  if (status === "success") {
    return "border-emerald-200 bg-emerald-50 text-emerald-700";
  }
  if (status === "failed") {
    return "border-rose-200 bg-rose-50 text-rose-700";
  }
  return "border-slate-200 bg-slate-50 text-slate-600";
};

const smsProviderOptions = [
  { value: "africas_talking", label: "Africa's Talking", tagline: "Kenya & Africa — recommended", color: "border-emerald-400 bg-emerald-50 text-emerald-800", dot: "bg-emerald-500" },
  { value: "twilio",          label: "Twilio",           tagline: "Global leader, any country",  color: "border-red-300 bg-red-50 text-red-800",         dot: "bg-red-500" },
  { value: "mtech",           label: "MTech Africa",     tagline: "Local African provider",      color: "border-blue-300 bg-blue-50 text-blue-800",      dot: "bg-blue-500" },
  { value: "custom_http",     label: "Custom HTTP",      tagline: "Any REST SMS API",            color: "border-violet-300 bg-violet-50 text-violet-800",dot: "bg-violet-500" },
  { value: "generic",         label: "Generic API",      tagline: "Fallback / unknown provider", color: "border-slate-300 bg-slate-50 text-slate-700",   dot: "bg-slate-400" },
];

const smsProviderHints = {
  africas_talking: { username: "Africa's Talking username (e.g. sandbox)", apiKey: "Africa's Talking API key (required)", apiSecret: null, callback: null },
  twilio:          { username: "Twilio Account SID (required)",             apiKey: "Twilio Auth Token (required)",        apiSecret: null, callback: null },
  mtech:           { username: "MTech username (optional)",                 apiKey: "MTech API key (required)",            apiSecret: null, callback: "MTech endpoint URL — required" },
  custom_http:     { username: "Provider account username",                 apiKey: "API key / Bearer token",              apiSecret: "API secret (if required by provider)", callback: "Full provider endpoint URL (required)" },
  generic:         { username: "Account username",                          apiKey: "API key",                             apiSecret: "API secret or token", callback: "Provider endpoint URL (required)" },
};

// Which fields are visible per provider
const smsProviderFields = {
  africas_talking: { username: true, apiSecret: false, callback: false, sandbox: true },
  twilio:          { username: true, apiSecret: false, callback: false, sandbox: false },
  mtech:           { username: true, apiSecret: false, callback: true,  sandbox: false },
  custom_http:     { username: true, apiSecret: true,  callback: true,  sandbox: false },
  generic:         { username: true, apiSecret: true,  callback: true,  sandbox: false },
};

const smsRecipientLabels = {
  tenant: "Tenant",
  landlord: "Landlord",
  carwash_customer: "Customer",
  employee: "Employee",
  sale_buyer: "Buyer",
  sale_agent: "Agent",
  supplier: "Supplier",
  internal: "Internal",
};

const emailRecipientLabels = {
  tenant: "Tenant",
  landlord: "Landlord",
  employee: "Employee",
  sale_buyer: "Buyer",
  sale_agent: "Agent",
  supplier: "Supplier",
  internal: "Internal",
};

const defaultSmsTemplates = [
  {
    _id: "sms-template-receipt_sms_tenant",
    key: "receipt_sms_tenant",
    name: "Receipt SMS",
    description: "Sent to tenants after a receipt is posted successfully.",
    recipientType: "tenant",
    enabled: false,
    sendMode: "manual",
    profileId: "",
    messageBody: "Dear {tenantName}, we have received {amount} for {propertyName} Unit {unitNumber} via {paymentMethod}. Receipt: {receiptNumber} ({paymentDate}). Ref: {referenceNumber}. - {companyName}",
    placeholders: ["tenantName", "tenantCode", "amount", "propertyName", "unitNumber", "receiptNumber", "paymentDate", "paymentMethod", "paymentType", "referenceNumber", "dueDate", "bankingDate", "description", "companyName", "companyPhone"],
  },
  {
    _id: "sms-template-invoice_sms_tenant",
    key: "invoice_sms_tenant",
    name: "Invoice SMS",
    description: "Sent to tenants when a rental invoice is prepared.",
    recipientType: "tenant",
    enabled: false,
    sendMode: "manual",
    profileId: "",
    messageBody: "Dear {tenantName} ({tenantCode}), invoice {invoiceNumber} ({category}) for {propertyName} Unit {unitNumber}: {amountDue} due {dueDate}. - {companyName}",
    placeholders: ["tenantName", "tenantCode", "invoiceNumber", "category", "propertyName", "unitNumber", "amountDue", "dueDate", "invoiceDate", "invoiceStatus", "rentAmount", "description", "companyName", "companyPhone"],
  },
  {
    _id: "sms-template-overdue_reminder_tenant",
    key: "overdue_reminder_tenant",
    name: "Overdue Reminder",
    description: "Sent to tenants once a balance has genuinely moved into overdue state.",
    recipientType: "tenant",
    enabled: false,
    sendMode: "manual",
    profileId: "",
    messageBody: "Dear {tenantName}, your overdue balance for {propertyName} Unit {unitNumber} is {overdueAmount}. Monthly rent: {rent}. Please clear this immediately to avoid penalties. - {companyName}",
    placeholders: ["tenantName", "tenantCode", "propertyName", "unitNumber", "overdueAmount", "balance", "rent", "moveInDate", "companyName", "companyPhone"],
  },
  {
    _id: "sms-template-landlord_statement_ready",
    key: "landlord_statement_ready",
    name: "Landlord Statement Ready",
    description: "Sent when a landlord statement has been processed and is ready for review.",
    recipientType: "landlord",
    enabled: false,
    sendMode: "manual",
    profileId: "",
    messageBody: "Hello {landlordName}, your {statementType} statement for {propertyName} ({statementPeriod}) is ready. Net Due: {netAmountDue}. Commission: {commissionAmount}. - {companyName}",
    placeholders: ["landlordName", "landlordCode", "propertyName", "statementPeriod", "statementDate", "statementNumber", "statementType", "netAmountDue", "totalRentInvoiced", "totalRentReceived", "commissionAmount", "commissionPercentage", "totalExpenses", "companyName", "companyPhone"],
  },
  {
    _id: "sms-template-landlord_payment_sms",
    key: "landlord_payment_sms",
    name: "Landlord Payment SMS",
    description: "Sent after a landlord payment posts successfully.",
    recipientType: "landlord",
    enabled: false,
    sendMode: "manual",
    profileId: "",
    messageBody: "Hello {landlordName} ({landlordCode}), {amount} paid for {propertyName} on {paymentDate}. Ref: {referenceNumber}. Stmt: {statementNumber}. - {companyName}",
    placeholders: ["landlordName", "landlordCode", "amount", "propertyName", "paymentDate", "referenceNumber", "statementNumber", "statementPeriod", "companyName", "companyPhone"],
  },
  {
    _id: "sms-template-maintenance_update_tenant",
    key: "maintenance_update_tenant",
    name: "Maintenance Update - Tenant",
    description: "Used when a maintenance update should be shared with the affected tenant.",
    recipientType: "tenant",
    enabled: false,
    sendMode: "manual",
    profileId: "",
    messageBody: "Hello {recipientName}, maintenance update for {propertyName} Unit {unitNumber}: {issueTitle} is now {status}. - {companyName}",
    placeholders: ["recipientName", "propertyName", "unitNumber", "issueTitle", "status", "scheduledDate", "completionDate", "companyName", "companyPhone"],
  },
  {
    _id: "sms-template-maintenance_update_landlord",
    key: "maintenance_update_landlord",
    name: "Maintenance Update - Landlord",
    description: "Used when a maintenance update should be shared with the landlord.",
    recipientType: "landlord",
    enabled: false,
    sendMode: "manual",
    profileId: "",
    messageBody: "Hello {recipientName}, maintenance update for {propertyName} Unit {unitNumber}: {issueTitle} is now {status}. - {companyName}",
    placeholders: ["recipientName", "propertyName", "unitNumber", "issueTitle", "status", "scheduledDate", "completionDate", "companyName", "companyPhone"],
  },
  {
    _id: "sms-template-tenant_notice_sms",
    key: "tenant_notice_sms",
    name: "Tenant Notice SMS",
    description: "Manual tenant communication from tenant and meter-related pages.",
    recipientType: "tenant",
    enabled: false,
    sendMode: "manual",
    profileId: "",
    messageBody: "Hello {tenantName}, this is a notice from {companyName} regarding {propertyName} Unit {unitNumber}. Your current balance is {balance}. Monthly rent: {rent}. Kindly contact us for any queries.",
    placeholders: ["tenantName", "tenantCode", "companyName", "companyPhone", "propertyName", "unitNumber", "rent", "balance", "overdueAmount", "moveInDate", "leaseType", "depositAmount", "tenantStatus", "idNumber"],
  },
  {
    _id: "sms-template-landlord_notice_sms",
    key: "landlord_notice_sms",
    name: "Landlord Notice SMS",
    description: "Manual landlord communication from the landlords page.",
    recipientType: "landlord",
    enabled: false,
    sendMode: "manual",
    profileId: "",
    messageBody: "Hello {landlordName} ({landlordCode}), this is a notice from {companyName}. Kindly contact us for any clarification regarding your account.",
    placeholders: ["landlordName", "landlordCode", "landlordType", "taxPin", "companyName", "companyPhone", "companyEmail"],
  },
  {
    _id: "sms-template-penalty_notice_sms",
    key: "penalty_notice_sms",
    name: "Penalty Notice SMS",
    description: "Sent to tenants after a late penalty invoice has been created.",
    recipientType: "tenant",
    enabled: false,
    sendMode: "manual",
    profileId: "",
    messageBody: "Dear {tenantName} ({tenantCode}), penalty invoice {invoiceNumber} of {amountDue} raised for {propertyName} Unit {unitNumber}. Due: {dueDate}. Orig. Invoice: {sourceInvoiceNumber}. - {companyName}",
    placeholders: ["tenantName", "tenantCode", "invoiceNumber", "amountDue", "propertyName", "unitNumber", "dueDate", "invoiceDate", "sourceInvoiceNumber", "description", "companyName", "companyPhone"],
  },
  {
    _id: "sms-template-meter_usage_notification_sms",
    key: "meter_usage_notification_sms",
    name: "Meter / Usage Notification SMS",
    description: "Notify an affected tenant after a meter reading or utility usage update.",
    recipientType: "tenant",
    enabled: false,
    sendMode: "manual",
    profileId: "",
    messageBody: "Hello {tenantName}, your {utilityType} reading for {propertyName} Unit {unitNumber} ({billingPeriod}): {previousReading}→{currentReading} ({unitsConsumed} units). Charge: {amount}. - {companyName}",
    placeholders: ["tenantName", "tenantCode", "utilityType", "meterNumber", "propertyName", "unitNumber", "billingPeriod", "readingDate", "previousReading", "currentReading", "unitsConsumed", "rate", "amount", "companyName", "companyPhone"],
  },
  {
    _id: "sms-template-carwash_notice_sms",
    key: "carwash_notice_sms",
    name: "Customer Notice SMS",
    description: "General-purpose SMS notice to a car wash customer.",
    recipientType: "carwash_customer",
    enabled: false,
    sendMode: "manual",
    profileId: "",
    messageBody: "Hello {customerName}, {companyName} has a message for you.",
    placeholders: ["customerName", "companyName", "companyPhone"],
  },
  {
    _id: "sms-template-carwash_payment_confirmed",
    key: "carwash_payment_confirmed",
    name: "CarWash: Payment Confirmed",
    description: "Sent automatically when a payment is received for a car wash job.",
    recipientType: "carwash_customer",
    enabled: true,
    sendMode: "automatic",
    profileId: "",
    messageBody: "Hi {customerName}, KES {amount} received for {plate}. {balanceLine} Thank you.",
    placeholders: ["customerName", "plate", "amount", "balanceLine"],
  },
  {
    _id: "sms-template-carwash_stamp_earned",
    key: "carwash_stamp_earned",
    name: "CarWash: Loyalty Stamp Earned",
    description: "Sent automatically each time a loyalty stamp is added (combined with a payment).",
    recipientType: "carwash_customer",
    enabled: true,
    sendMode: "automatic",
    profileId: "",
    messageBody: "Hi {customerName}, stamp {currentStamps}/{stampsRequired} earned for {plate}. {remaining} more {washesWord} to your reward. Thank you.",
    placeholders: ["customerName", "plate", "currentStamps", "stampsRequired", "remaining", "washesWord"],
  },
  {
    _id: "sms-template-carwash_stamp_earned_standalone",
    key: "carwash_stamp_earned_standalone",
    name: "CarWash: Loyalty Stamp Earned (No Payment)",
    description: "Sent when a job is manually marked done without recording a payment.",
    recipientType: "carwash_customer",
    enabled: true,
    sendMode: "automatic",
    profileId: "",
    messageBody: "Hi {customerName}, stamp earned for {plate}. {currentStamps}/{stampsRequired} — {remaining} more {washesWord} to your reward. Thank you.",
    placeholders: ["customerName", "plate", "currentStamps", "stampsRequired", "remaining", "washesWord"],
  },
  {
    _id: "sms-template-carwash_reward_ready",
    key: "carwash_reward_ready",
    name: "CarWash: Reward Earned",
    description: "Sent automatically when a customer completes a stamp card and earns a reward.",
    recipientType: "carwash_customer",
    enabled: true,
    sendMode: "automatic",
    profileId: "",
    messageBody: "Hi {customerName}, you have earned {rewardDesc} for {plate}. Redeem on your next visit. Thank you.",
    placeholders: ["customerName", "plate", "rewardDesc"],
  },
  {
    _id: "sms-template-carwash_statement",
    key: "carwash_statement",
    name: "CarWash: Account Statement",
    description: "Sent when a credit/monthly account statement is generated or auto-billed.",
    recipientType: "carwash_customer",
    enabled: true,
    sendMode: "automatic",
    profileId: "",
    messageBody: "Hi {customerName}, your car wash statement for {period} is KES {outstanding} for {totalJobs} wash(es). Ref: {statementNumber}. Thank you!",
    placeholders: ["customerName", "period", "outstanding", "totalJobs", "statementNumber"],
  },
  {
    _id: "sms-template-carwash_payment_unmatched",
    key: "carwash_payment_unmatched",
    name: "CarWash: Unmatched Payment Acknowledgement",
    description: "Sent when an M-Pesa payment arrives but no open job is found for the plate/reference.",
    recipientType: "carwash_customer",
    enabled: true,
    sendMode: "automatic",
    profileId: "",
    messageBody: "Hi {payerName}, KES {amount} received at {businessName}. Your payment has been noted and will be applied to your job. Thank you.",
    placeholders: ["payerName", "amount", "businessName"],
  },
  {
    _id: "sms-template-carwash_credit_created",
    key: "carwash_credit_created",
    name: "CarWash: Customer Credit Created",
    description: "Sent when a customer overpays and a credit balance is added to their account.",
    recipientType: "carwash_customer",
    enabled: true,
    sendMode: "automatic",
    profileId: "",
    messageBody: "Hi {customerName}, KES {creditAmount} credit has been added to your account for {plate}. It will be applied on your next visit or you can request a refund. Thank you.",
    placeholders: ["customerName", "plate", "creditAmount"],
  },
  {
    _id: "sms-template-carwash_voucher_completed",
    key: "carwash_voucher_completed",
    name: "CarWash: Voucher Job Completed",
    description: "Sent to the customer when a voucher job is marked done. No payment is collected.",
    recipientType: "carwash_customer",
    enabled: true,
    sendMode: "automatic",
    profileId: "",
    messageBody: "Hi {customerName}, your {plate} has been washed. Compliments of {voucherCompanyName}. Thank you!",
    placeholders: ["customerName", "plate", "voucherCompanyName"],
  },
  {
    _id: "sms-template-carwash_topup_confirmed",
    key: "carwash_topup_confirmed",
    name: "CarWash: Prepaid Wallet Top-Up Confirmation",
    description: "Sent when an M-Pesa payment is automatically credited to a prepaid wallet.",
    recipientType: "carwash_customer",
    enabled: true,
    sendMode: "automatic",
    profileId: "",
    messageBody: "Hi {payerName}, KES {amount} has been added to your {businessName} prepaid wallet. New balance: KES {balance}. Thank you!",
    placeholders: ["payerName", "amount", "balance", "businessName"],
  },
];

const defaultEmailTemplates = [
  {
    _id: "email-template-receipt_email_tenant",
    key: "receipt_email_tenant",
    name: "Receipt Email",
    description: "Sent to tenants after a receipt is posted successfully.",
    recipientType: "tenant",
    enabled: false,
    sendMode: "manual",
    profileId: "",
    subject: "Receipt {receiptNumber} – {propertyName} Unit {unitNumber}",
    messageBody: "Hello {tenantName},\n\nWe have received your payment for {propertyName} Unit {unitNumber}. Please find the details below.\n\nReceipt Number: {receiptNumber}\nPayment Date: {paymentDate}\nAmount Received: {amount}\nPayment Type: {paymentType}\nPayment Method: {paymentMethod}\nReference Number: {referenceNumber}\n\nKindly retain this confirmation as proof of payment. If you have any questions, please do not hesitate to contact us.\n\nRegards,\n{companyName}\n{companyPhone}",
    placeholders: ["tenantName", "tenantCode", "amount", "propertyName", "unitNumber", "receiptNumber", "paymentDate", "paymentMethod", "paymentType", "referenceNumber", "dueDate", "bankingDate", "description", "balance", "balanceLine", "companyName", "companyPhone"],
  },
  {
    _id: "email-template-invoice_email_tenant",
    key: "invoice_email_tenant",
    name: "Invoice Email",
    description: "Sent to tenants when a rental invoice is prepared.",
    recipientType: "tenant",
    enabled: false,
    sendMode: "manual",
    profileId: "",
    subject: "Invoice {invoiceNumber} – {category} for {propertyName} Unit {unitNumber}",
    messageBody: "Hello {tenantName} ({tenantCode}),\n\nPlease find below your invoice details for {propertyName} Unit {unitNumber}.\n\nInvoice Number: {invoiceNumber}\nInvoice Type: {category}\nInvoice Date: {invoiceDate}\nDue Date: {dueDate}\nAmount Due: {amountDue}\nParticulars: {particulars}\nStatus: {invoiceStatus}\n\nPlease ensure payment is made by {dueDate} to avoid late penalties.\n\nRegards,\n{companyName}\n{companyPhone}",
    placeholders: ["tenantName", "tenantCode", "invoiceNumber", "category", "propertyName", "unitNumber", "amountDue", "dueDate", "invoiceDate", "invoiceStatus", "particulars", "rentAmount", "description", "companyName", "companyPhone"],
  },
  {
    _id: "email-template-overdue_reminder_email",
    key: "overdue_reminder_email",
    name: "Overdue Reminder Email",
    description: "Sent to tenants once a balance has genuinely moved into overdue state.",
    recipientType: "tenant",
    enabled: false,
    sendMode: "manual",
    profileId: "",
    subject: "Overdue Balance Notice – {propertyName} Unit {unitNumber}",
    messageBody: "Dear {tenantName},\n\nYour overdue balance for {propertyName} Unit {unitNumber} is {overdueAmount}. Monthly rent: {rent}.\n\nPlease clear this balance immediately to avoid penalties.\n\nRegards,\n{companyName}\n{companyPhone}",
    placeholders: ["tenantName", "tenantCode", "propertyName", "unitNumber", "overdueAmount", "balance", "rent", "moveInDate", "companyName", "companyPhone"],
  },
  {
    _id: "email-template-landlord_statement_ready_email",
    key: "landlord_statement_ready_email",
    name: "Landlord Statement Ready Email",
    description: "Notify the landlord that a processed statement is ready.",
    recipientType: "landlord",
    enabled: false,
    sendMode: "manual",
    profileId: "",
    subject: "{statementType} Statement – {propertyName} ({statementPeriod})",
    messageBody: "Hello {landlordName} ({landlordCode}),\n\nYour {statementType} statement for {propertyName} covering {statementPeriod} is ready for review.\n\nStatement Reference: {statementNumber}\nStatement Date: {statementDate}\n\nFinancial Summary:\nTotal Rent Invoiced: {totalRentInvoiced}\nTotal Rent Received: {totalRentReceived}\nManagement Commission ({commissionPercentage}): {commissionAmount}{commissionVatLine}{totalExpensesLine}\nManager will transfer to you: {netAmountDue}\n\nPlease review and contact us if you have any questions.\n\nRegards,\n{companyName}\n{companyPhone}",
    placeholders: ["landlordName", "landlordCode", "propertyName", "statementPeriod", "statementDate", "statementNumber", "statementType", "netAmountDue", "totalRentInvoiced", "totalRentReceived", "commissionAmount", "commissionPercentage", "commissionVatLine", "totalExpenses", "totalExpensesLine", "companyName", "companyPhone"],
  },
  {
    _id: "email-template-landlord_payment_email",
    key: "landlord_payment_email",
    name: "Landlord Payment Email",
    description: "Confirm a landlord payment by email.",
    recipientType: "landlord",
    enabled: false,
    sendMode: "manual",
    profileId: "",
    subject: "Payment Confirmation – {propertyName} ({paymentDate})",
    messageBody: "Hello {landlordName} ({landlordCode}),\n\nA payment has been processed for your account. Please find the details below.\n\nProperty: {propertyName}\nStatement Period: {statementPeriod}\nStatement Reference: {statementNumber}\nAmount Paid: {amount}\nPayment Date: {paymentDate}\nPayment Reference: {referenceNumber}\n\nRegards,\n{companyName}\n{companyPhone}",
    placeholders: ["landlordName", "landlordCode", "propertyName", "statementPeriod", "statementNumber", "amount", "paymentDate", "referenceNumber", "companyName", "companyPhone"],
  },
  {
    _id: "email-template-management_fee_invoice_email",
    key: "management_fee_invoice_email",
    name: "Management Fee Invoice Email",
    description: "Send a management fee invoice to the landlord with the PDF attached.",
    recipientType: "landlord",
    enabled: false,
    sendMode: "manual",
    profileId: "",
    subject: "Management Fee Invoice {invoiceNumber} – {propertyName} ({billingPeriod})",
    messageBody: "Hello {landlordName},\n\nPlease find attached your management fee invoice for {propertyName} covering {billingPeriod}.\n\nInvoice Number: {invoiceNumber}\nStatement Reference: {statementNumber}\nManagement Fee: {commissionAmount}\n{vatLine}Total Due: {totalDue}\n\nThis fee has been deducted from your landlord disbursement for the above period. No separate payment is required.\n\nRegards,\n{companyName}\n{companyPhone}",
    placeholders: ["landlordName", "landlordCode", "propertyName", "billingPeriod", "invoiceNumber", "statementNumber", "commissionAmount", "vatLine", "totalDue", "companyName", "companyPhone"],
  },
  {
    _id: "email-template-tenant_notice_email",
    key: "tenant_notice_email",
    name: "Tenant Notice Email",
    description: "General-purpose email notice to a tenant.",
    recipientType: "tenant",
    enabled: false,
    sendMode: "manual",
    profileId: "",
    subject: "Notice from {companyName}",
    messageBody: "Hello {tenantName},\n\n{customBody}\n\nRegards,\n{companyName}\n{companyPhone}",
    placeholders: ["tenantName", "customBody", "companyName", "companyPhone"],
  },
  {
    _id: "email-template-landlord_notice_email",
    key: "landlord_notice_email",
    name: "Landlord Notice Email",
    description: "General-purpose email notice to a landlord.",
    recipientType: "landlord",
    enabled: false,
    sendMode: "manual",
    profileId: "",
    subject: "Notice from {companyName}",
    messageBody: "Hello {landlordName},\n\n{customBody}\n\nRegards,\n{companyName}\n{companyPhone}",
    placeholders: ["landlordName", "customBody", "companyName", "companyPhone"],
  },
  {
    _id: "email-template-penalty_notice_email",
    key: "penalty_notice_email",
    name: "Penalty Notice Email",
    description: "Send a late penalty invoice notice to the tenant.",
    recipientType: "tenant",
    enabled: false,
    sendMode: "manual",
    profileId: "",
    subject: "Late Penalty Notice – Invoice {invoiceNumber}",
    messageBody: "Hello {tenantName} ({tenantCode}),\n\nA late payment penalty has been raised on your account for {propertyName} Unit {unitNumber}.\n\nPenalty Invoice Number: {invoiceNumber}\nAmount Due: {amountDue}\nDue Date: {dueDate}\nOriginal Invoice: {sourceInvoiceNumber}\n\nPlease settle this outstanding amount by {dueDate} to prevent further penalties.\n\nRegards,\n{companyName}\n{companyPhone}",
    placeholders: ["tenantName", "tenantCode", "invoiceNumber", "amountDue", "propertyName", "unitNumber", "dueDate", "invoiceDate", "sourceInvoiceNumber", "description", "companyName", "companyPhone"],
  },
  {
    _id: "email-template-meter_usage_notification_email",
    key: "meter_usage_notification_email",
    name: "Meter / Usage Notification Email",
    description: "Send a utility usage notification to the affected tenant.",
    recipientType: "tenant",
    enabled: false,
    sendMode: "manual",
    profileId: "",
    subject: "{utilityType} Reading – {propertyName} Unit {unitNumber} ({billingPeriod})",
    messageBody: "Hello {tenantName} ({tenantCode}),\n\nYour {utilityType} meter reading for {propertyName} Unit {unitNumber} has been recorded for {billingPeriod}.\n\nMeter Number: {meterNumber}\nReading Date: {readingDate}\nPrevious Reading: {previousReading}\nCurrent Reading: {currentReading}\nUnits Consumed: {unitsConsumed}\nRate per Unit: {rate}\nCharge Amount: {amount}\n\nRegards,\n{companyName}\n{companyPhone}",
    placeholders: ["tenantName", "tenantCode", "utilityType", "meterNumber", "propertyName", "unitNumber", "billingPeriod", "readingDate", "previousReading", "currentReading", "unitsConsumed", "rate", "amount", "companyName", "companyPhone"],
  },
  {
    _id: "email-template-hr_employee_notice_email",
    key: "hr_employee_notice_email",
    name: "Employee Notice Email",
    description: "General-purpose email notice to an employee.",
    recipientType: "employee",
    enabled: false,
    sendMode: "manual",
    profileId: "",
    subject: "Notice from {companyName}",
    messageBody: "Hello {employeeName},\n\n{customBody}\n\nRegards,\n{companyName}\n{companyPhone}",
    placeholders: ["employeeName", "customBody", "companyName", "companyPhone"],
  },
  {
    _id: "email-template-sale_buyer_notice_email",
    key: "sale_buyer_notice_email",
    name: "Buyer Notice Email",
    description: "General-purpose email notice to a property buyer.",
    recipientType: "sale_buyer",
    enabled: false,
    sendMode: "manual",
    profileId: "",
    subject: "Notice from {companyName}",
    messageBody: "Hello {buyerName},\n\n{customBody}\n\nRegards,\n{companyName}\n{companyPhone}",
    placeholders: ["buyerName", "customBody", "companyName", "companyPhone"],
  },
  {
    _id: "email-template-sale_agent_notice_email",
    key: "sale_agent_notice_email",
    name: "Agent Notice Email",
    description: "General-purpose email notice to a sales agent.",
    recipientType: "sale_agent",
    enabled: false,
    sendMode: "manual",
    profileId: "",
    subject: "Notice from {companyName}",
    messageBody: "Hello {agentName},\n\n{customBody}\n\nRegards,\n{companyName}\n{companyPhone}",
    placeholders: ["agentName", "customBody", "companyName", "companyPhone"],
  },
  {
    _id: "email-template-inv_supplier_notice_email",
    key: "inv_supplier_notice_email",
    name: "Supplier Notice Email",
    description: "General-purpose email notice to an inventory supplier.",
    recipientType: "supplier",
    enabled: false,
    sendMode: "manual",
    profileId: "",
    subject: "Notice from {companyName}",
    messageBody: "Hello {supplierName},\n\n{customBody}\n\nRegards,\n{companyName}\n{companyPhone}",
    placeholders: ["supplierName", "customBody", "companyName", "companyPhone"],
  },
];

const countSmsInfo = (text = "") => {
  if (!text) return { chars: 0, segments: 0, remaining: 160, encoding: "GSM-7" };
  // \x00-\x7F is the full ASCII range, deliberately — anything outside it needs Unicode SMS encoding.
  // eslint-disable-next-line no-control-regex
  const isUnicode = /[^\x00-\x7F]/.test(text);
  const maxSingle = isUnicode ? 70 : 160;
  const maxMulti = isUnicode ? 67 : 153;
  const len = text.length;
  const segments = len <= maxSingle ? 1 : Math.ceil(len / maxMulti);
  const remaining = segments === 1 ? maxSingle - len : segments * maxMulti - len;
  return { chars: len, segments, remaining, encoding: isUnicode ? "Unicode" : "GSM-7" };
};

const renderMessageWithPlaceholders = (body = "") => {
  const parts = String(body || "").split(/(\{[a-zA-Z0-9_]+\})/g);
  return parts.map((part, i) =>
    /^\{[a-zA-Z0-9_]+\}$/.test(part) ? (
      <mark key={i} className="rounded bg-emerald-100 px-0.5 font-bold text-emerald-800 not-italic">{part}</mark>
    ) : (
      <span key={i}>{part}</span>
    )
  );
};

const buildSmsStatus = (config = {}) => {
  const provider = String(config.provider || "").trim();
  const senderId = String(config.senderId || "").trim();
  const accountUsername = String(config.accountUsername || "").trim();
  const hasApiKey = Boolean(String(config.apiKey || "").trim()) || Boolean(config.hasApiKey);
  const hasAny = Boolean(provider || senderId || accountUsername || hasApiKey || String(config.name || "").trim());
  const isConfigured = Boolean(provider && senderId && accountUsername && hasApiKey);

  if (!hasAny) {
    return {
      code: "not_configured",
      label: "Not configured",
      reason: "No SMS provider details have been saved for this profile yet.",
    };
  }

  if (isConfigured && config.enabled) {
    return {
      code: "active",
      label: "Active",
      reason: "This SMS configuration is complete and enabled for the active company.",
    };
  }

  if (isConfigured) {
    return {
      code: "configured",
      label: "Configured",
      reason: "This SMS configuration is complete. Enable it when you are ready to use it.",
    };
  }

  return {
    code: "partial",
    label: "Partially configured",
    reason: "Some SMS provider details are still missing from this profile.",
  };
};

const normalizeSmsConfigs = (company = {}) => {
  const configs = company?.communication?.smsProfiles;
  return Array.isArray(configs) ? configs : [];
};

const normalizeSmsTemplates = (company = {}) => {
  const stored = company?.communication?.smsTemplates;
  if (!Array.isArray(stored) || stored.length === 0) return defaultSmsTemplates;

  const storedKeys = new Set(stored.map((t) => t.key));
  const missing = defaultSmsTemplates.filter((t) => !storedKeys.has(t.key));
  return missing.length > 0 ? [...stored, ...missing] : stored;
};

const normalizeEmailTemplates = (company = {}) => {
  const stored = company?.communication?.emailTemplates;
  if (!Array.isArray(stored) || stored.length === 0) return defaultEmailTemplates;

  const storedKeys = new Set(stored.map((t) => t.key));
  const missing = defaultEmailTemplates.filter((t) => !storedKeys.has(t.key));
  return missing.length > 0 ? [...stored, ...missing] : stored;
};

const createBlankSmsForm = (sequence = 1) => ({
  _id: SMS_DRAFT_ID,
  name: `SMS Profile ${sequence}`,
  provider: "generic",
  senderId: "",
  accountUsername: "",
  apiKey: "",
  apiSecret: "",
  hasApiKey: false,
  apiKeyMasked: "",
  hasApiSecret: false,
  apiSecretMasked: "",
  defaultCountryCode: "+254",
  callbackUrl: "",
  enabled: false,
  isDefault: false,
  useSandbox: false,
  lastUpdatedAt: null,
  status: "not_configured",
  statusLabel: "Not configured",
  statusReason: "No SMS provider details have been saved for this profile yet.",
});

const normalizeSmsEditor = (config = {}) => {
  const status = buildSmsStatus(config);
  return {
    _id: config._id || "",
    name: config.name || "",
    provider: config.provider || "generic",
    senderId: config.senderId || "",
    accountUsername: config.accountUsername || "",
    apiKey: "",
    apiSecret: "",
    hasApiKey: Boolean(config.hasApiKey),
    apiKeyMasked: config.apiKeyMasked || "",
    hasApiSecret: Boolean(config.hasApiSecret),
    apiSecretMasked: config.apiSecretMasked || "",
    defaultCountryCode: config.defaultCountryCode || "+254",
    callbackUrl: config.callbackUrl || "",
    enabled: Boolean(config.enabled),
    isDefault: Boolean(config.isDefault),
    useSandbox: Boolean(config.useSandbox),
    lastUpdatedAt: config.lastUpdatedAt || null,
    status: status.code,
    statusLabel: status.label,
    statusReason: status.reason,
  };
};

const getSessionStatus = (user = {}) => {
  if (user.locked) return { label: "Locked", className: "border-amber-200 bg-amber-50 text-amber-700" };
  if (user.isActive === false) return { label: "Inactive", className: "border-slate-200 bg-slate-50 text-slate-600" };
  if (!user.lastLogin) return { label: "Never signed in", className: "border-rose-200 bg-rose-50 text-rose-700" };
  const ageDays = Math.floor((Date.now() - new Date(user.lastLogin).getTime()) / (1000 * 60 * 60 * 24));
  if (ageDays <= 1) return { label: "Recently active", className: "border-emerald-200 bg-emerald-50 text-emerald-700" };
  if (ageDays <= 30) return { label: "Active", className: "border-blue-200 bg-blue-50 text-blue-700" };
  return { label: "Dormant", className: "border-orange-200 bg-orange-50 text-orange-700" };
};

export default function CompanySetupPage() {
  const confirm = useConfirm();
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const location = useLocation();
  // The page is mounted under several /company-setup/* routes (one tab each): key tab state by the real
  // route so tabs don't share it and closing one clears only its own.
  const tabRoute = location.pathname;
  const currentCompany = useSelector(selectCurrentCompany);
  const currentUser = useSelector(selectCurrentUser);
  const isSystemAdmin = Boolean(currentUser?.isSystemAdmin || currentUser?.superAdminAccess);
  const [searchParams, setSearchParams] = useSearchParams();
  const [savingDetails, setSavingDetails] = useState(false);
  const [savingPayments, setSavingPayments] = useState(false);
  const [registeringUrls, setRegisteringUrls] = useState(false);
  const [savingEmails, setSavingEmails] = useState(false);
  const [savingSmsProfiles, setSavingSmsProfiles] = useState(false);
  const [savingSmsTemplates, setSavingSmsTemplates] = useState(false);
  const [testingEmail, setTestingEmail] = useState(false);
  const [loadingCashbooks, setLoadingCashbooks] = useState(false);
  const [cashbookOptions, setCashbookOptions] = useState([]);
  const [company, setCompany] = useState(normalizeForm(currentCompany));
  const [isEditingProfile, setIsEditingProfile] = useState(false);
  const [selectedPaymentConfigId, setSelectedPaymentConfigId] = useTabState(`${tabRoute}:selectedPaymentConfigId`, PAYMENT_DRAFT_ID);
  const [paymentForm, setPaymentForm] = useState(createBlankPaymentForm(1));
  const [selectedEmailProfileId, setSelectedEmailProfileId] = useTabState(`${tabRoute}:selectedEmailProfileId`, EMAIL_DRAFT_ID);
  const [emailForm, setEmailForm] = useState(createBlankEmailForm(1, currentCompany?.companyName || ""));
  const [selectedSmsProfileId, setSelectedSmsProfileId] = useTabState(`${tabRoute}:selectedSmsProfileId`, SMS_DRAFT_ID);
  const [smsForm, setSmsForm] = useState(createBlankSmsForm(1));
  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const [emailModalOpen, setEmailModalOpen] = useState(false);
  const [smsConfigModalOpen, setSmsConfigModalOpen] = useState(false);
  const [smsTemplateModalOpen, setSmsTemplateModalOpen] = useState(false);
  const [smsTemplateForm, setSmsTemplateForm] = useState(null);
  const smsBodyRef = useRef(null);
  const [smsTemplateSearch, setSmsTemplateSearch] = useState("");
  const [smsTemplateRecipientFilter, setSmsTemplateRecipientFilter] = useState("all");
  const [smsTemplateStatusFilter, setSmsTemplateStatusFilter] = useState("all");
  const [smsTemplatesModeFilter, setSmsTemplatesModeFilter] = useState("all");
  const [emailTemplateModalOpen, setEmailTemplateModalOpen] = useState(false);
  const [emailTemplateForm, setEmailTemplateForm] = useState(null);
  const [savingEmailTemplates, setSavingEmailTemplates] = useState(false);
  const emailBodyRef = useRef(null);
  const [emailTemplateSearch, setEmailTemplateSearch] = useState("");
  const [emailTemplateRecipientFilter, setEmailTemplateRecipientFilter] = useState("all");
  const [emailTemplateStatusFilter, setEmailTemplateStatusFilter] = useState("all");
  const [emailTemplatesModeFilter, setEmailTemplatesModeFilter] = useState("all");
  const [emailProfileSearch, setEmailProfileSearch] = useState("");
  const [smsProfileSearch, setSmsProfileSearch] = useTabState(`${tabRoute}:smsProfileSearch`, "");
  const [emailSubTab, setEmailSubTab] = useTabState(`${tabRoute}:emailSubTab`, "profiles");
  const [emailLogs, setEmailLogs] = useState([]);
  const [emailLogsLoading, setEmailLogsLoading] = useState(false);
  const [emailLogsSearch, setEmailLogsSearch] = useTabState(`${tabRoute}:emailLogsSearch`, "");
  const [emailLogsPage, setEmailLogsPage] = useTabState(`${tabRoute}:emailLogsPage`, 1);
  const [EMAIL_LOGS_PAGE_SIZE, setEmailLogsPageSize] = useTabState(`${tabRoute}:emailLogsPageSize`, 50);
  const [smsLogs, setSmsLogs] = useState([]);
  const [smsLogsLoading, setSmsLogsLoading] = useState(false);
  const [smsLogsSearch, setSmsLogsSearch] = useTabState(`${tabRoute}:smsLogsSearch`, "");
  const [smsLogsPage, setSmsLogsPage] = useTabState(`${tabRoute}:smsLogsPage`, 1);
  const [SMS_LOGS_PAGE_SIZE, setSmsLogsPageSize] = useTabState(`${tabRoute}:smsLogsPageSize`, 50);
  const [paymentSearch, setPaymentSearch] = useTabState(`${tabRoute}:paymentSearch`, "");
  const [paymentSubTab, setPaymentSubTab] = useTabState(`${tabRoute}:paymentSubTab`, "paybill");
  const [coopModalOpen, setCoopModalOpen] = useState(false);
  const [selectedCoopConfigId, setSelectedCoopConfigId] = useTabState(`${tabRoute}:selectedCoopConfigId`, "__new_coop__");
  const [savingCoop, setSavingCoop] = useState(false);
  const COOP_DRAFT_ID = "__new_coop__";
  const [coopForm, setCoopForm] = useState({
    _id: COOP_DRAFT_ID, name: "", enabled: false, institutionCode: "", institutionName: "",
    connectionID: "", connectionPassword: "", coopBankAccountNumber: "", paybillNumber: "400222",
    defaultCashbookAccountId: "", defaultCashbookAccountName: "", postingMode: "manual_review",
    hasConnectionPassword: false, connectionPasswordMasked: "",
  });
  const [kcbModalOpen, setKcbModalOpen] = useState(false);
  const [selectedKcbConfigId, setSelectedKcbConfigId] = useTabState(`${tabRoute}:selectedKcbConfigId`, "__new_kcb__");
  const [savingKcb, setSavingKcb] = useState(false);
  const KCB_DRAFT_ID = "__new_kcb__";
  const [kcbForm, setKcbForm] = useState({
    _id: KCB_DRAFT_ID, name: "", enabled: false, tillNumber: "", organizationShortCode: "",
    consumerKey: "", consumerSecret: "",
    defaultCashbookAccountId: "", defaultCashbookAccountName: "", postingMode: "manual_review",
    hasConsumerKey: false, consumerKeyMasked: "", hasConsumerSecret: false, consumerSecretMasked: "",
  });
  const [equityModalOpen, setEquityModalOpen] = useState(false);
  const [selectedEquityConfigId, setSelectedEquityConfigId] = useTabState(`${tabRoute}:selectedEquityConfigId`, "__new_equity__");
  const [savingEquity, setSavingEquity] = useState(false);
  const EQUITY_DRAFT_ID = "__new_equity__";
  const [equityForm, setEquityForm] = useState({
    _id: EQUITY_DRAFT_ID, name: "", enabled: false, merchantCode: "",
    apiKey: "", consumerSecret: "", privateKeyPem: "", ipnUsername: "", ipnPassword: "",
    defaultCashbookAccountId: "", defaultCashbookAccountName: "", postingMode: "manual_review",
    hasApiKey: false, apiKeyMasked: "", hasConsumerSecret: false, consumerSecretMasked: "",
    hasPrivateKey: false, hasIpnPassword: false, ipnPasswordMasked: "",
  });
  const [taxConfig, setTaxConfig] = useState(normalizeTaxConfiguration());
  const [activityView, setActivityView] = useTabState(`${tabRoute}:activityView`, "activities");
  const [activityCategory, setActivityCategory] = useTabState(`${tabRoute}:activityCategory`, "all");
  const [activitySeverity, setActivitySeverity] = useTabState(`${tabRoute}:activitySeverity`, "all");
  const [activityActor, setActivityActor] = useTabState(`${tabRoute}:activityActor`, "");
  const [activityDateFrom, setActivityDateFrom] = useTabState(`${tabRoute}:activityDateFrom`, "");
  const [activityDateTo, setActivityDateTo] = useTabState(`${tabRoute}:activityDateTo`, "");
  const [activitySearch, setActivitySearch] = useTabState(`${tabRoute}:activitySearch`, "");
  const [auditLogs, setAuditLogs] = useState([]);
  const [userSessions, setUserSessions] = useState([]);
  const [loadingAudit, setLoadingAudit] = useState(false);
  const [exportingActivity, setExportingActivity] = useState(false);
  const [activityRefreshKey, setActivityRefreshKey] = useState(0);
  const [activitiesPage, setActivitiesPage] = useTabState(`${tabRoute}:activitiesPage`, 1);
  const [sessionsPage, setSessionsPage] = useTabState(`${tabRoute}:sessionsPage`, 1);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [ACTIVITIES_PAGE_SIZE, setActivitiesPageSize] = useTabState(`${tabRoute}:activitiesPageSize`, 50);
  const [SESSIONS_PAGE_SIZE, setSessionsPageSize] = useTabState(`${tabRoute}:sessionsPageSize`, 50);

  const activeTab = PATH_TAB_MAP[location.pathname] || "details";
  // ?smsTab= is dropped when the tab bar navigates back (pathname only) — fall back to the last one shown
  const [savedSmsSection, setSavedSmsSection] = useTabState(`${tabRoute}:smsTab`, "configuration");
  const smsTabParam = searchParams.get("smsTab");
  const fallbackSmsSection = validSmsSections.has(savedSmsSection) ? savedSmsSection : "configuration";
  const activeSmsSection = validSmsSections.has(smsTabParam) ? smsTabParam : fallbackSmsSection;
  useEffect(() => {
    if (validSmsSections.has(smsTabParam)) setSavedSmsSection(smsTabParam);
  }, [smsTabParam, setSavedSmsSection]);
  const paymentConfigs = useMemo(() => normalizePaymentConfigs(currentCompany), [currentCompany]);
  const coopConfigs    = useMemo(() => Array.isArray(currentCompany?.paymentIntegration?.coopB2BConfigs) ? currentCompany.paymentIntegration.coopB2BConfigs : [], [currentCompany]);
  const kcbConfigs     = useMemo(() => Array.isArray(currentCompany?.paymentIntegration?.kcbB2BConfigs) ? currentCompany.paymentIntegration.kcbB2BConfigs : [], [currentCompany]);
  const equityConfigs  = useMemo(() => Array.isArray(currentCompany?.paymentIntegration?.equityB2BConfigs) ? currentCompany.paymentIntegration.equityB2BConfigs : [], [currentCompany]);
  const emailProfiles = useMemo(() => normalizeEmailConfigs(currentCompany), [currentCompany]);
  const smsProfiles = useMemo(() => normalizeSmsConfigs(currentCompany), [currentCompany]);
  const smsTemplates = useMemo(() => normalizeSmsTemplates(currentCompany), [currentCompany]);
  const emailTemplates = useMemo(() => normalizeEmailTemplates(currentCompany), [currentCompany]);
  const emailEnabled = currentCompany?.communication?.emailEnabled !== false;
  const [togglingEmail, setTogglingEmail] = useState(false);

  const handleToggleEmailEnabled = async () => {
    if (!currentCompany?._id) return;
    setTogglingEmail(true);
    try {
      await dispatch(updateCompany(currentCompany._id, { communication: { emailEnabled: !emailEnabled } }));
      toast.success(emailEnabled ? "Email sending disabled" : "Email sending enabled");
    } catch {
      toast.error("Failed to update email setting");
    } finally {
      setTogglingEmail(false);
    }
  };

  // Deep-link sub-views from the top menu (e.g. "Sessions" -> /company-setup/activities?activityView=sessions).
  // Applied once on arrival, then stripped from the URL so it doesn't fight the in-page toggle.
  useEffect(() => {
    const emailSubTabParam = searchParams.get("emailSubTab");
    const activityViewParam = searchParams.get("activityView");
    const paymentSubTabParam = searchParams.get("paymentSubTab");
    if (!emailSubTabParam && !activityViewParam && !paymentSubTabParam) return;

    if (emailSubTabParam) setEmailSubTab(emailSubTabParam);
    if (activityViewParam) setActivityView(activityViewParam);
    if (paymentSubTabParam) setPaymentSubTab(paymentSubTabParam);

    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete("emailSubTab");
    nextParams.delete("activityView");
    nextParams.delete("paymentSubTab");
    setSearchParams(nextParams, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.pathname, location.search]);

  useEffect(() => {
    if (activeTab !== "sms") return;
    if (!validSmsSections.has(searchParams.get("smsTab"))) {
      const nextParams = new URLSearchParams(searchParams);
      nextParams.set("smsTab", fallbackSmsSection);
      setSearchParams(nextParams, { replace: true });
    }
  }, [activeTab, searchParams, setSearchParams, fallbackSmsSection]);

  useEffect(() => {
    setCompany(normalizeForm(currentCompany));
  }, [currentCompany]);

  // Audit logs — re-run on category/severity/actor/date filter change and explicit refresh
  const activityActorDebounced = useDebounce(activityActor.trim(), 400);
  useEffect(() => {
    if (activeTab !== "activities" || !currentCompany?._id) return undefined;
    let cancelled = false;
    const load = async () => {
      setLoadingAudit(true);
      try {
        const logRes = await adminRequests.get("/audit-logs", {
          params: {
            companyId: currentCompany._id,
            category: activityCategory,
            severity: activitySeverity,
            actor: activityActorDebounced || undefined,
            from: activityDateFrom || undefined,
            to: activityDateTo || undefined,
            limit: 200,
          },
        });
        if (!cancelled) setAuditLogs(Array.isArray(logRes?.data?.logs) ? logRes.data.logs : []);
      } catch (error) {
        if (!cancelled) toast.error(error?.response?.data?.message || "Failed to load company activities");
      } finally {
        if (!cancelled) setLoadingAudit(false);
      }
    };
    load();
    return () => { cancelled = true; };
  }, [activeTab, activityCategory, activitySeverity, activityActorDebounced, activityDateFrom, activityDateTo, activityRefreshKey, currentCompany?._id]);

  // User sessions — independent of category filter; only re-run on refresh or company change
  useEffect(() => {
    if (activeTab !== "activities" || !currentCompany?._id) return undefined;
    let cancelled = false;
    adminRequests.get("/audit-logs/sessions", { params: { companyId: currentCompany._id } })
      .then((res) => { if (!cancelled) setUserSessions(Array.isArray(res?.data?.sessions) ? res.data.sessions : []); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [activeTab, activityRefreshKey, currentCompany?._id]);

  useEffect(() => {
    if (activeTab !== "activities") return undefined;
    const intervalId = window.setInterval(() => {
      setActivityRefreshKey((key) => key + 1);
    }, 30000);
    return () => window.clearInterval(intervalId);
  }, [activeTab]);

  useEffect(() => {
    if (currentCompany?._id) {
      dispatch(getCompany(currentCompany._id));
    }
  }, [dispatch, currentCompany?._id]);


  useEffect(() => {
    let cancelled = false;

    const loadTaxConfiguration = async () => {
      if (!currentCompany?._id) {
        if (!cancelled) setTaxConfig(normalizeTaxConfiguration());
        return;
      }

      try {
        const response = await adminRequests.get(`/company-settings/${currentCompany._id}`);
        if (!cancelled) {
          setTaxConfig(normalizeTaxConfiguration(response?.data || {}));
        }
      } catch {
        if (!cancelled) {
          setTaxConfig(normalizeTaxConfiguration());
        }
      }
    };

    loadTaxConfiguration();

    return () => {
      cancelled = true;
    };
  }, [currentCompany?._id]);

  useEffect(() => {
    if (paymentConfigs.length === 0) {
      setSelectedPaymentConfigId(PAYMENT_DRAFT_ID);
      setPaymentForm(createBlankPaymentForm(1));
      return;
    }

    setSelectedPaymentConfigId((prev) => {
      if (prev === PAYMENT_DRAFT_ID) {
        return prev;
      }
      const exists = paymentConfigs.some((config) => String(config._id) === String(prev));
      return exists ? prev : String(paymentConfigs[0]._id);
    });
  }, [paymentConfigs]);

  useEffect(() => {
    if (selectedPaymentConfigId === PAYMENT_DRAFT_ID) {
      return;
    }

    const selected = paymentConfigs.find((config) => String(config._id) === String(selectedPaymentConfigId));
    if (selected) {
      setPaymentForm(normalizePaymentEditor(selected));
    }
  }, [paymentConfigs, selectedPaymentConfigId]);

  useEffect(() => {
    if (emailProfiles.length === 0) {
      setSelectedEmailProfileId(EMAIL_DRAFT_ID);
      setEmailForm(createBlankEmailForm(1, currentCompany?.companyName || ""));
      return;
    }

    setSelectedEmailProfileId((prev) => {
      if (prev === EMAIL_DRAFT_ID) {
        return prev;
      }
      const exists = emailProfiles.some((profile) => String(profile._id) === String(prev));
      return exists ? prev : String(emailProfiles[0]._id);
    });
  }, [emailProfiles, currentCompany?.companyName]);

  useEffect(() => {
    if (selectedEmailProfileId === EMAIL_DRAFT_ID) {
      return;
    }

    const selected = emailProfiles.find((profile) => String(profile._id) === String(selectedEmailProfileId));
    if (selected) {
      setEmailForm(normalizeEmailEditor(selected));
    }
  }, [emailProfiles, selectedEmailProfileId]);

  useEffect(() => {
    if (!["sent", "failed", "pending"].includes(emailSubTab)) return;
    if (!currentCompany?._id) return;
    setEmailLogsLoading(true);
    getSmsLogs(currentCompany._id, { channel: "email", limit: 200, status: emailSubTab === "pending" ? "pending" : emailSubTab })
      .then((data) => setEmailLogs(data?.logs || []))
      .catch(() => setEmailLogs([]))
      .finally(() => setEmailLogsLoading(false));
    setEmailLogsPage(1);
    setEmailLogsSearch("");
  }, [emailSubTab, currentCompany?._id]);

  useEffect(() => {
    if (!["sent", "failed", "pending"].includes(activeSmsSection)) return;
    if (!currentCompany?._id) return;
    setSmsLogsLoading(true);
    getSmsLogs(currentCompany._id, { channel: "sms", limit: 200, status: activeSmsSection })
      .then((data) => setSmsLogs(Array.isArray(data) ? data : []))
      .catch(() => setSmsLogs([]))
      .finally(() => setSmsLogsLoading(false));
    setSmsLogsPage(1);
    setSmsLogsSearch("");
  }, [activeSmsSection, currentCompany?._id]);

  useEffect(() => {
    if (smsProfiles.length === 0) {
      setSelectedSmsProfileId(SMS_DRAFT_ID);
      setSmsForm(createBlankSmsForm(1));
      return;
    }

    setSelectedSmsProfileId((prev) => {
      if (prev === SMS_DRAFT_ID) {
        return prev;
      }
      const exists = smsProfiles.some((profile) => String(profile._id) === String(prev));
      return exists ? prev : String(smsProfiles[0]._id);
    });
  }, [smsProfiles]);

  useEffect(() => {
    if (selectedSmsProfileId === SMS_DRAFT_ID) {
      return;
    }

    const selected = smsProfiles.find((profile) => String(profile._id) === String(selectedSmsProfileId));
    if (selected) {
      setSmsForm(normalizeSmsEditor(selected));
    }
  }, [smsProfiles, selectedSmsProfileId]);

  useEffect(() => {
    if (activeTab !== "payments" || !currentCompany?._id) return undefined;

    let cancelled = false;

    const loadCashbooks = async () => {
      setLoadingCashbooks(true);
      try {
        const accounts = await getChartOfAccounts({ business: currentCompany._id, type: "asset" });
        if (cancelled) return;
        const liveCashbooks = (Array.isArray(accounts) ? accounts : []).filter(isCashbookAccount);
        setCashbookOptions(liveCashbooks);
      } catch {
        if (!cancelled) {
          setCashbookOptions([]);
          toast.error("Failed to load company cashbooks");
        }
      } finally {
        if (!cancelled) {
          setLoadingCashbooks(false);
        }
      }
    };

    loadCashbooks();

    return () => {
      cancelled = true;
    };
  }, [activeTab, currentCompany?._id]);

  const selectedExistingConfig = useMemo(
    () => paymentConfigs.find((config) => String(config._id) === String(selectedPaymentConfigId)) || null,
    [paymentConfigs, selectedPaymentConfigId]
  );


  const paymentSummary = useMemo(() => {
    const total = paymentConfigs.length;
    const active = paymentConfigs.filter((config) => config.isActive).length;
    const enabled = paymentConfigs.filter((config) => config.enabled).length;
    const configured = paymentConfigs.filter((config) => ["configured", "active"].includes(buildPaymentStatus(config).code)).length;
    return { total, active, enabled, configured };
  }, [paymentConfigs]);

  const handleCompanyFieldChange = (field, value) => {
    setCompany((prev) => ({
      ...prev,
      [field]: value,
    }));
  };

  const handleCompanyModeChange = (value) => {
    const normalizedMode = normalizeCompanyOperatingMode(value);
    setCompany((prev) => ({
      ...prev,
      companyMode: normalizedMode,
    }));
  };


  const buildCompanySetupPayload = () => ({
    companyName: company.companyName,
    registrationNo: company.registrationNo,
    taxPIN: company.taxPIN,
    taxExemptCode: company.taxExemptCode,
    postalAddress: company.postalAddress,
    country: company.country,
    town: company.town,
    roadStreet: company.roadStreet,
    email: company.email,
    phoneNo: company.phoneNo,
    slogan: company.slogan,
    logo: company.logo,
    baseCurrency: company.baseCurrency,
    taxRegime: company.taxRegime,
    fiscalStartMonth: company.fiscalStartMonth,
    fiscalStartYear: company.fiscalStartYear,
    operationPeriodType: company.operationPeriodType,
    companyMode: normalizeCompanyOperatingMode(company.companyMode),
    modules: normalizeCompanyModules(company.modules),
  });

  const beginCreatePaymentConfig = () => {
    setSelectedPaymentConfigId(PAYMENT_DRAFT_ID);
    setPaymentForm(createBlankPaymentForm(paymentConfigs.length + 1));
    setPaymentModalOpen(true);
  };

  const beginEditPaymentConfig = (config) => {
    setSelectedPaymentConfigId(String(config._id));
    setPaymentForm(normalizePaymentEditor(config));
    setPaymentModalOpen(true);
  };

  const resetPaymentEditor = () => {
    if (selectedPaymentConfigId === PAYMENT_DRAFT_ID) {
      setPaymentForm(createBlankPaymentForm(paymentConfigs.length + 1));
      return;
    }

    if (selectedExistingConfig) {
      setPaymentForm(normalizePaymentEditor(selectedExistingConfig));
    }
  };


  const handleSaveDetails = async () => {
    if (!currentCompany?._id) {
      toast.error("No active company selected");
      return false;
    }

    setSavingDetails(true);
    try {
      await dispatch(updateCompany(currentCompany._id, buildCompanySetupPayload()));
      toast.success("Company profile saved");
      return true;
    } catch (error) {
      toast.error(error?.response?.data?.message || error?.message || "Failed to save company details");
      return false;
    } finally {
      setSavingDetails(false);
    }
  };

  const mutatePaymentConfig = async ({ action, configId = "", config = null, successMessage, onSuccess = null }) => {
    if (!currentCompany?._id) {
      toast.error("No active company selected");
      return null;
    }

    setSavingPayments(true);
    try {
      const response = await dispatch(
        updateCompany(currentCompany._id, {
          paymentIntegration: {
            mpesaPaybills: {
              action,
              configId,
              config,
            },
          },
        })
      );

      const updatedCompany = response?.company || null;
      if (onSuccess) {
        onSuccess(updatedCompany);
      }
      toast.success(successMessage);
      return updatedCompany;
    } catch (error) {
      toast.error(error?.response?.data?.message || error?.message || "Failed to update Paybill configuration");
      return null;
    } finally {
      setSavingPayments(false);
    }
  };

  const handleSavePaymentConfig = async () => {
    const trimmedName = paymentForm.name.trim();
    if (!trimmedName) {
      toast.error("Enter a configuration name before saving");
      return;
    }

    if (paymentForm.enabled && !paymentForm.shortCode.trim()) {
      toast.error("Enter the Paybill number before saving an enabled configuration");
      return;
    }

    if (paymentForm.isActive) {
      const missing = [];
      if (!paymentForm.shortCode.trim()) missing.push("Paybill number");
      if (!(paymentForm.hasConsumerKey || paymentForm.consumerKey.trim())) missing.push("Consumer key");
      if (!(paymentForm.hasConsumerSecret || paymentForm.consumerSecret.trim())) missing.push("Consumer secret");
      if (!(paymentForm.hasPasskey || paymentForm.passkey.trim())) missing.push("Passkey");
      if (!String(paymentForm.defaultCashbookAccountId || "").trim()) missing.push("Default receiving cashbook");

      if (missing.length > 0) {
        toast.error(`Complete these fields before activation: ${missing.join(", ")}`);
        return;
      }
    }

    const payload = {
      name: trimmedName,
      enabled: Boolean(paymentForm.enabled),
      isActive: Boolean(paymentForm.enabled && paymentForm.isActive),
      shortCode: paymentForm.shortCode.trim(),
      defaultCashbookAccountId: paymentForm.defaultCashbookAccountId || "",
      unmatchedPaymentMode: paymentForm.unmatchedPaymentMode,
      postingMode: paymentForm.postingMode,
      responseType: paymentForm.responseType,
    };

    if (paymentForm.consumerKey.trim()) payload.consumerKey = paymentForm.consumerKey.trim();
    if (paymentForm.consumerSecret.trim()) payload.consumerSecret = paymentForm.consumerSecret.trim();
    if (paymentForm.passkey.trim()) payload.passkey = paymentForm.passkey.trim();
    payload.initiatorName = paymentForm.initiatorName.trim();
    if (paymentForm.initiatorPassword.trim()) payload.initiatorPassword = paymentForm.initiatorPassword.trim();
    if (paymentForm.securityCredential.trim()) payload.securityCredential = paymentForm.securityCredential.trim();

    const isCreate = selectedPaymentConfigId === PAYMENT_DRAFT_ID;
    await mutatePaymentConfig({
      action: isCreate ? "create" : "update",
      configId: isCreate ? "" : selectedPaymentConfigId,
      config: payload,
      successMessage: isCreate ? "Paybill configuration added successfully" : "Paybill configuration updated successfully",
      onSuccess: (updatedCompany) => {
        const nextConfigs = normalizePaymentConfigs(updatedCompany || {});
        const matchedConfig = isCreate
          ? nextConfigs.find(
              (config) =>
                String(config.name || "").trim() === trimmedName &&
                String(config.shortCode || "").trim() === payload.shortCode
            ) || nextConfigs[nextConfigs.length - 1]
          : nextConfigs.find((config) => String(config._id) === String(selectedPaymentConfigId));

        if (matchedConfig?._id) {
          setSelectedPaymentConfigId(String(matchedConfig._id));
          setPaymentForm(normalizePaymentEditor(matchedConfig));
        }
        setPaymentModalOpen(false);
      },
    });
  };

  const handleRegisterUrls = async () => {
    const shortCode = paymentForm.shortCode.trim();
    if (!shortCode) { toast.error("Save the Paybill configuration first, then register the URLs."); return; }
    setRegisteringUrls(true);
    try {
      const result = await adminRequests.post("/mpesa-collections/register-urls", { shortCode }).then((r) => r.data);
      if (result?.alreadyRegistered) {
        toast.warning(result.message, { autoClose: 12000 });
      } else {
        toast.success(result?.message || "URLs registered with Safaricom. Payments will now flow through.");
      }
    } catch (err) {
      toast.error(err?.response?.data?.message || err?.message || "URL registration failed. Check your Consumer Key and Secret.");
    } finally {
      setRegisteringUrls(false);
    }
  };

  const handleDeletePaymentConfig = async (config) => {
    if (!await confirm({ title: "Delete Paybill Config", message: `Delete ${config.name}? This only removes the saved Paybill configuration.`, confirmText: "Delete", isDangerous: true })) {
      return;
    }

    await mutatePaymentConfig({
      action: "delete",
      configId: String(config._id),
      successMessage: "Paybill configuration deleted successfully",
      onSuccess: (updatedCompany) => {
        const nextConfigs = normalizePaymentConfigs(updatedCompany || {});
        if (nextConfigs.length > 0) {
          setSelectedPaymentConfigId(String(nextConfigs[0]._id));
          setPaymentForm(normalizePaymentEditor(nextConfigs[0]));
        } else {
          setSelectedPaymentConfigId(PAYMENT_DRAFT_ID);
          setPaymentForm(createBlankPaymentForm(1));
        }
      },
    });
  };

  const handleQuickUpdate = async (config, patch, successMessage) => {
    await mutatePaymentConfig({
      action: "update",
      configId: String(config._id),
      config: patch,
      successMessage,
      onSuccess: (updatedCompany) => {
        const nextConfig = normalizePaymentConfigs(updatedCompany || {}).find(
          (item) => String(item._id) === String(config._id)
        );
        if (nextConfig && String(selectedPaymentConfigId) === String(config._id)) {
          setPaymentForm(normalizePaymentEditor(nextConfig));
        }
      },
    });
  };

  const mutateCoopConfig = async ({ action, configId = "", config = null, successMessage }) => {
    if (!currentCompany?._id) { toast.error("No active company selected"); return null; }
    setSavingCoop(true);
    try {
      const response = await dispatch(updateCompany(currentCompany._id, {
        paymentIntegration: { coopB2BConfigs: { action, configId, config } },
      }));
      toast.success(successMessage);
      return response?.company || null;
    } catch (err) {
      toast.error(err?.response?.data?.message || err?.message || "Failed to update Co-op B2B configuration");
      return null;
    } finally {
      setSavingCoop(false);
    }
  };

  const handleSaveCoopConfig = async () => {
    if (!coopForm.name.trim()) { toast.error("Enter a configuration name"); return; }
    if (!coopForm.institutionCode.trim()) { toast.error("Enter the Institution Code"); return; }
    if (!coopForm.connectionID.trim()) { toast.error("Enter the Connection ID"); return; }
    const isNew = selectedCoopConfigId === COOP_DRAFT_ID;
    await mutateCoopConfig({
      action: isNew ? "create" : "update",
      configId: isNew ? "" : selectedCoopConfigId,
      config: {
        name:                     coopForm.name.trim(),
        enabled:                  coopForm.enabled,
        institutionCode:          coopForm.institutionCode.trim(),
        institutionName:          coopForm.institutionName.trim(),
        connectionID:             coopForm.connectionID.trim(),
        connectionPassword:       coopForm.connectionPassword?.trim() || "",
        coopBankAccountNumber:    coopForm.coopBankAccountNumber.trim(),
        paybillNumber:            coopForm.paybillNumber.trim(),
        defaultCashbookAccountId: coopForm.defaultCashbookAccountId || null,
        defaultCashbookAccountName: coopForm.defaultCashbookAccountName,
        postingMode:              coopForm.postingMode,
      },
      successMessage: isNew ? "Co-op B2B configuration saved" : "Co-op B2B configuration updated",
    });
    setCoopModalOpen(false);
  };

  const handleDeleteCoopConfig = async (cfg) => {
    if (!await confirm({ title: "Delete Co-op B2B Config", message: `Delete "${cfg.name}"?`, confirmText: "Delete", isDangerous: true })) return;
    await mutateCoopConfig({ action: "delete", configId: String(cfg._id), successMessage: "Co-op B2B configuration deleted" });
  };

  const beginCreateCoopConfig = () => {
    setSelectedCoopConfigId(COOP_DRAFT_ID);
    setCoopForm({
      _id: COOP_DRAFT_ID, name: `Co-op B2B ${coopConfigs.length + 1}`, enabled: false,
      institutionCode: "", institutionName: "",
      connectionID: generateConnectionId(), connectionPassword: generateConnectionPassword(),
      coopBankAccountNumber: "", paybillNumber: "400222", defaultCashbookAccountId: "",
      defaultCashbookAccountName: "", postingMode: "manual_review", hasConnectionPassword: false, connectionPasswordMasked: "",
    });
    setCoopModalOpen(true);
  };

  // Replacing a credential Co-op already holds breaks their calls until they get the new one.
  const regenerateCoopCredential = async (field) => {
    const isId = field === "connectionID";
    const alreadyShared = isId
      ? selectedCoopConfigId !== COOP_DRAFT_ID && Boolean(coopForm.connectionID)
      : Boolean(coopForm.hasConnectionPassword);
    if (alreadyShared && !await confirm({
      title: `Generate new ${isId ? "Connection ID" : "password"}`,
      message: `Co-op Bank's calls will be rejected once you save, until they are given the new ${isId ? "Connection ID" : "password"}. Continue?`,
      confirmText: "Generate",
    })) return;
    setCoopForm((p) => ({ ...p, [field]: isId ? generateConnectionId() : generateConnectionPassword() }));
  };

  const beginEditCoopConfig = (cfg) => {
    setSelectedCoopConfigId(String(cfg._id));
    setCoopForm({
      ...cfg, connectionPassword: "", _id: String(cfg._id),
    });
    setCoopModalOpen(true);
  };

  const mutateKcbConfig = async ({ action, configId = "", config = null, successMessage }) => {
    if (!currentCompany?._id) { toast.error("No active company selected"); return null; }
    setSavingKcb(true);
    try {
      const response = await dispatch(updateCompany(currentCompany._id, {
        paymentIntegration: { kcbB2BConfigs: { action, configId, config } },
      }));
      toast.success(successMessage);
      return response?.company || null;
    } catch (err) {
      toast.error(err?.response?.data?.message || err?.message || "Failed to update KCB Bank configuration");
      return null;
    } finally {
      setSavingKcb(false);
    }
  };

  const handleSaveKcbConfig = async () => {
    if (!kcbForm.name.trim()) { toast.error("Enter a configuration name"); return; }
    if (!kcbForm.tillNumber.trim()) { toast.error("Enter the Till Number"); return; }
    const isNew = selectedKcbConfigId === KCB_DRAFT_ID;
    await mutateKcbConfig({
      action: isNew ? "create" : "update",
      configId: isNew ? "" : selectedKcbConfigId,
      config: {
        name:                     kcbForm.name.trim(),
        enabled:                  kcbForm.enabled,
        tillNumber:               kcbForm.tillNumber.trim(),
        organizationShortCode:    kcbForm.organizationShortCode.trim(),
        consumerKey:              kcbForm.consumerKey?.trim() || "",
        consumerSecret:           kcbForm.consumerSecret?.trim() || "",
        defaultCashbookAccountId: kcbForm.defaultCashbookAccountId || null,
        defaultCashbookAccountName: kcbForm.defaultCashbookAccountName,
        postingMode:              kcbForm.postingMode,
      },
      successMessage: isNew ? "KCB Bank configuration saved" : "KCB Bank configuration updated",
    });
    setKcbModalOpen(false);
  };

  const handleDeleteKcbConfig = async (cfg) => {
    if (!await confirm({ title: "Delete KCB Bank Config", message: `Delete "${cfg.name}"?`, confirmText: "Delete", isDangerous: true })) return;
    await mutateKcbConfig({ action: "delete", configId: String(cfg._id), successMessage: "KCB Bank configuration deleted" });
  };

  const beginCreateKcbConfig = () => {
    setSelectedKcbConfigId(KCB_DRAFT_ID);
    setKcbForm({
      _id: KCB_DRAFT_ID, name: `KCB Bank ${kcbConfigs.length + 1}`, enabled: false,
      tillNumber: "", organizationShortCode: "", consumerKey: "", consumerSecret: "",
      defaultCashbookAccountId: "", defaultCashbookAccountName: "", postingMode: "manual_review",
      hasConsumerKey: false, consumerKeyMasked: "", hasConsumerSecret: false, consumerSecretMasked: "",
    });
    setKcbModalOpen(true);
  };

  const beginEditKcbConfig = (cfg) => {
    setSelectedKcbConfigId(String(cfg._id));
    setKcbForm({
      ...cfg, consumerKey: "", consumerSecret: "", _id: String(cfg._id),
    });
    setKcbModalOpen(true);
  };

  const mutateEquityConfig = async ({ action, configId = "", config = null, successMessage }) => {
    if (!currentCompany?._id) { toast.error("No active company selected"); return null; }
    setSavingEquity(true);
    try {
      const response = await dispatch(updateCompany(currentCompany._id, {
        paymentIntegration: { equityB2BConfigs: { action, configId, config } },
      }));
      toast.success(successMessage);
      return response?.company || null;
    } catch (err) {
      toast.error(err?.response?.data?.message || err?.message || "Failed to update Equity Bank configuration");
      return null;
    } finally {
      setSavingEquity(false);
    }
  };

  const handleSaveEquityConfig = async () => {
    if (!equityForm.name.trim()) { toast.error("Enter a configuration name"); return; }
    if (!equityForm.merchantCode.trim()) { toast.error("Enter the Merchant Code"); return; }
    const isNew = selectedEquityConfigId === EQUITY_DRAFT_ID;
    await mutateEquityConfig({
      action: isNew ? "create" : "update",
      configId: isNew ? "" : selectedEquityConfigId,
      config: {
        name:                     equityForm.name.trim(),
        enabled:                  equityForm.enabled,
        merchantCode:             equityForm.merchantCode.trim(),
        apiKey:                   equityForm.apiKey?.trim() || "",
        consumerSecret:           equityForm.consumerSecret?.trim() || "",
        privateKeyPem:            equityForm.privateKeyPem?.trim() || "",
        ipnUsername:              equityForm.ipnUsername.trim(),
        ipnPassword:              equityForm.ipnPassword?.trim() || "",
        defaultCashbookAccountId: equityForm.defaultCashbookAccountId || null,
        defaultCashbookAccountName: equityForm.defaultCashbookAccountName,
        postingMode:              equityForm.postingMode,
      },
      successMessage: isNew ? "Equity Bank configuration saved" : "Equity Bank configuration updated",
    });
    setEquityModalOpen(false);
  };

  const handleDeleteEquityConfig = async (cfg) => {
    if (!await confirm({ title: "Delete Equity Bank Config", message: `Delete "${cfg.name}"?`, confirmText: "Delete", isDangerous: true })) return;
    await mutateEquityConfig({ action: "delete", configId: String(cfg._id), successMessage: "Equity Bank configuration deleted" });
  };

  const beginCreateEquityConfig = () => {
    setSelectedEquityConfigId(EQUITY_DRAFT_ID);
    setEquityForm({
      _id: EQUITY_DRAFT_ID, name: `Equity Bank ${equityConfigs.length + 1}`, enabled: false,
      merchantCode: "", apiKey: "", consumerSecret: "", privateKeyPem: "", ipnUsername: "", ipnPassword: "",
      defaultCashbookAccountId: "", defaultCashbookAccountName: "", postingMode: "manual_review",
      hasApiKey: false, apiKeyMasked: "", hasConsumerSecret: false, consumerSecretMasked: "",
      hasPrivateKey: false, hasIpnPassword: false, ipnPasswordMasked: "",
    });
    setEquityModalOpen(true);
  };

  const beginEditEquityConfig = (cfg) => {
    setSelectedEquityConfigId(String(cfg._id));
    setEquityForm({
      ...cfg, apiKey: "", consumerSecret: "", privateKeyPem: "", ipnPassword: "", _id: String(cfg._id),
    });
    setEquityModalOpen(true);
  };

  const selectedExistingEmailProfile = useMemo(
    () => emailProfiles.find((profile) => String(profile._id) === String(selectedEmailProfileId)) || null,
    [emailProfiles, selectedEmailProfileId]
  );

  const emailSummary = useMemo(() => {
    const total = emailProfiles.length;
    const active = emailProfiles.filter((profile) => profile.enabled).length;
    const configured = emailProfiles.filter((profile) => ["configured", "active"].includes(buildEmailStatus(profile).code)).length;
    const defaults = emailProfiles.filter((profile) => profile.isDefault).length;
    return { total, active, configured, defaults };
  }, [emailProfiles]);

  const selectedExistingSmsProfile = useMemo(
    () => smsProfiles.find((profile) => String(profile._id) === String(selectedSmsProfileId)) || null,
    [smsProfiles, selectedSmsProfileId]
  );

  const hasPM   = useMemo(() => hasCompanyModule(currentCompany, "propertyManagement"), [currentCompany]);
  const hasHR   = useMemo(() => hasCompanyModule(currentCompany, "hr"), [currentCompany]);
  const hasCW   = useMemo(() => hasCompanyModule(currentCompany, "carwash"), [currentCompany]);
  const hasSale = useMemo(() => hasCompanyModule(currentCompany, "propertySale"), [currentCompany]);
  const hasInventory = useMemo(() => hasCompanyModule(currentCompany, "inventory"), [currentCompany]);
  const hasClients = useMemo(() => hasCompanyModule(currentCompany, "clients"), [currentCompany]);

  const smsSummary = useMemo(() => {
    const total = smsProfiles.length;
    const active = smsProfiles.filter((profile) => profile.enabled).length;
    const configured = smsProfiles.filter((profile) => ["configured", "active"].includes(buildSmsStatus(profile).code)).length;
    const defaults = smsProfiles.filter((profile) => profile.isDefault).length;
    const automatedTemplates = smsTemplates.filter((template) => {
      const moduleKey = TEMPLATE_MODULE_MAP[template.key];
      if (moduleKey === "propertyManagement" && !hasPM) return false;
      if (moduleKey === "carwash" && !hasCW) return false;
      return template.enabled && template.sendMode === "automatic";
    }).length;
    return { total, active, configured, defaults, automatedTemplates };
  }, [smsProfiles, smsTemplates, hasPM, hasCW]);

  const taxSetupSummary = useMemo(() => {
    const taxableCategoryCount = Object.values(taxConfig?.taxSettings?.invoiceTaxabilityByCategory || {}).filter(Boolean).length;
    const defaultCode = (taxConfig?.taxCodes || []).find((code) => code.key === taxConfig?.taxSettings?.defaultTaxCodeKey) ||
      (taxConfig?.taxCodes || []).find((code) => code.isDefault) ||
      null;

    return {
      enabled: Boolean(taxConfig?.taxSettings?.enabled),
      defaultMode: taxConfig?.taxSettings?.defaultTaxMode === "inclusive" ? "Inclusive" : "Exclusive",
      defaultCodeLabel: defaultCode?.name || "Not set",
      taxableCategoryCount,
    };
  }, [taxConfig]);

  const emailUsageOptions = useMemo(() => [
    { value: "receipts",           label: "Receipts" },
    { value: "invoices",           label: "Invoices" },
    ...(hasPM ? [{ value: "landlord_statements", label: "Landlord Statements" }] : []),
    { value: "system_alerts",      label: "System Alerts" },
    { value: "demo_requests",      label: "Demo Requests" },
    { value: "onboarding",         label: "Onboarding" },
  ], [hasPM]);

  const filteredPaymentConfigs = useMemo(() => {
    if (!paymentSearch.trim()) return paymentConfigs;
    const q = paymentSearch.trim().toLowerCase();
    return paymentConfigs.filter((c) => `${c.name} ${c.shortCode}`.toLowerCase().includes(q));
  }, [paymentConfigs, paymentSearch]);

  const filteredEmailProfiles = useMemo(() => {
    if (!emailProfileSearch) return emailProfiles;
    const q = emailProfileSearch.toLowerCase();
    return emailProfiles.filter((p) => `${p.name} ${p.senderEmail} ${p.smtpHost}`.toLowerCase().includes(q));
  }, [emailProfiles, emailProfileSearch]);

  const filteredEmailLogs = useMemo(() => {
    if (!emailLogsSearch) return emailLogs;
    const q = emailLogsSearch.toLowerCase();
    return emailLogs.filter((log) =>
      String(log.to || "").toLowerCase().includes(q) ||
      String(log.recipientName || "").toLowerCase().includes(q) ||
      String(log.subject || "").toLowerCase().includes(q) ||
      String(log.templateKey || "").toLowerCase().includes(q) ||
      String(log.profileName || "").toLowerCase().includes(q) ||
      String(log.contextType || "").toLowerCase().includes(q)
    );
  }, [emailLogs, emailLogsSearch]);
  // logs aren't cleared while a sub-tab reloads, so only the stale/spinner flags are needed
  const { stale: emailLogsStale, showSpinner: emailLogsSpinner, spinnerVisible: emailLogsSpinnerVisible } = useStaleRows(emailLogs, emailLogsLoading);

  const filteredSmsProfiles = useMemo(() => {
    if (!smsProfileSearch.trim()) return smsProfiles;
    const q = smsProfileSearch.trim().toLowerCase();
    return smsProfiles.filter((p) => `${p.name} ${p.provider} ${p.senderId}`.toLowerCase().includes(q));
  }, [smsProfiles, smsProfileSearch]);

  const smsNavItems = useMemo(() => [
    { key: "configuration", label: "Configuration", icon: <FaServer className="text-[9px]" /> },
    ...(hasPM || hasCW ? [{ key: "templates", label: "SMS Templates", icon: <FaListAlt className="text-[9px]" /> }] : []),
    { key: "sent", label: "Sent", icon: <FaPaperPlane className="text-[9px]" /> },
    { key: "failed", label: "Failed", icon: <FaExclamationTriangle className="text-[9px]" /> },
    { key: "pending", label: "Inbox / Pending", icon: <FaHistory className="text-[9px]" /> },
  ], [hasPM, hasCW]);

  const filteredSmsLogs = useMemo(() => {
    if (!smsLogsSearch) return smsLogs;
    const q = smsLogsSearch.toLowerCase();
    return smsLogs.filter((log) =>
      String(log.to || "").toLowerCase().includes(q) ||
      String(log.recipientName || "").toLowerCase().includes(q) ||
      String(log.body || "").toLowerCase().includes(q) ||
      String(log.templateKey || "").toLowerCase().includes(q) ||
      String(log.profileName || "").toLowerCase().includes(q) ||
      String(log.provider || "").toLowerCase().includes(q) ||
      String(log.contextType || "").toLowerCase().includes(q)
    );
  }, [smsLogs, smsLogsSearch]);
  const { stale: smsLogsStale, showSpinner: smsLogsSpinner, spinnerVisible: smsLogsSpinnerVisible } = useStaleRows(smsLogs, smsLogsLoading);

  const smsTemplatesMemo = useMemo(() => {
    const moduleVisibleTemplates = smsTemplates.filter((t) => {
      const moduleKey = TEMPLATE_MODULE_MAP[t.key];
      if (!moduleKey) return true;
      if (moduleKey === "propertyManagement") return hasPM;
      if (moduleKey === "carwash") return hasCW;
      if (moduleKey === "hr") return hasHR;
      if (moduleKey === "propertySale") return hasSale;
      if (moduleKey === "inventory") return hasInventory;
      return true;
    });
    const tplSearch = smsTemplateSearch.trim().toLowerCase();
    const filteredTemplates = moduleVisibleTemplates.filter((t) => {
      if (smsTemplateRecipientFilter !== "all" && t.recipientType !== smsTemplateRecipientFilter) return false;
      if (smsTemplateStatusFilter === "enabled" && !t.enabled) return false;
      if (smsTemplateStatusFilter === "disabled" && t.enabled) return false;
      if (smsTemplatesModeFilter !== "all" && t.sendMode !== smsTemplatesModeFilter) return false;
      if (tplSearch && !`${t.name} ${t.description} ${t.key}`.toLowerCase().includes(tplSearch)) return false;
      return true;
    });
    return {
      moduleVisibleTemplates,
      filteredTemplates,
      enabledCount: moduleVisibleTemplates.filter((t) => t.enabled).length,
      autoCount: moduleVisibleTemplates.filter((t) => t.sendMode === "automatic").length,
    };
  }, [smsTemplates, hasPM, hasCW, hasHR, hasSale, hasInventory, smsTemplateSearch, smsTemplateRecipientFilter, smsTemplateStatusFilter, smsTemplatesModeFilter]);

  const emailTemplatesMemo = useMemo(() => {
    const moduleVisibleTemplates = emailTemplates.filter((t) => {
      const moduleKey = EMAIL_TEMPLATE_MODULE_MAP[t.key];
      if (!moduleKey) return true;
      if (moduleKey === "propertyManagement") return hasPM;
      if (moduleKey === "hr") return hasHR;
      if (moduleKey === "propertySale") return hasSale;
      if (moduleKey === "inventory") return hasInventory;
      return true;
    });
    const tplSearch = emailTemplateSearch.trim().toLowerCase();
    const filteredTemplates = moduleVisibleTemplates.filter((t) => {
      if (emailTemplateRecipientFilter !== "all" && t.recipientType !== emailTemplateRecipientFilter) return false;
      if (emailTemplateStatusFilter === "enabled" && !t.enabled) return false;
      if (emailTemplateStatusFilter === "disabled" && t.enabled) return false;
      if (emailTemplatesModeFilter !== "all" && t.sendMode !== emailTemplatesModeFilter) return false;
      if (tplSearch && !`${t.name} ${t.description} ${t.key}`.toLowerCase().includes(tplSearch)) return false;
      return true;
    });
    return {
      moduleVisibleTemplates,
      filteredTemplates,
      enabledCount: moduleVisibleTemplates.filter((t) => t.enabled).length,
      autoCount: moduleVisibleTemplates.filter((t) => t.sendMode === "automatic").length,
    };
  }, [emailTemplates, hasPM, hasHR, hasSale, hasInventory, emailTemplateSearch, emailTemplateRecipientFilter, emailTemplateStatusFilter, emailTemplatesModeFilter]);

  const activityLogsMemo = useMemo(() => {
    const searchLower = activitySearch.trim().toLowerCase();
    const filteredLogs = auditLogs.filter((log) => {
      if (!searchLower) return true;
      return (
        (log.message || "").toLowerCase().includes(searchLower) ||
        (log.actorName || "").toLowerCase().includes(searchLower) ||
        (log.actorEmail || "").toLowerCase().includes(searchLower) ||
        (log.category || "").toLowerCase().includes(searchLower) ||
        (log.targetName || "").toLowerCase().includes(searchLower) ||
        (log.action || "").toLowerCase().includes(searchLower)
      );
    });
    return {
      filteredLogs,
      searchLower,
      criticalCount: auditLogs.filter((log) => log.severity === "critical").length,
      signedInCount: userSessions.filter((user) => Boolean(user.lastLogin)).length,
      lockedCount: userSessions.filter((user) => user.locked || user.isActive === false).length,
    };
  }, [auditLogs, userSessions, activitySearch]);

  const handleExportActivityLog = async () => {
    if (!currentCompany?._id || exportingActivity) return;
    setExportingActivity(true);
    try {
      const res = await adminRequests.get("/audit-logs/export", {
        params: {
          companyId: currentCompany._id,
          category: activityCategory,
          severity: activitySeverity,
          actor: activityActorDebounced || undefined,
          from: activityDateFrom || undefined,
          to: activityDateTo || undefined,
        },
        responseType: "blob",
      });
      const url = URL.createObjectURL(res.data);
      const a = Object.assign(document.createElement("a"), { href: url, download: `Activity_Log_${currentCompany?.companyName || "Company"}_${new Date().toISOString().slice(0, 10)}.csv` });
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (error) {
      toast.error(error?.response?.data?.message || "Failed to export the activity log");
    } finally {
      setExportingActivity(false);
    }
  };

  const handleRefreshSetup = async () => {
    if (!currentCompany?._id || isRefreshing) return;
    setIsRefreshing(true);
    try {
      await dispatch(getCompany(currentCompany._id));
      const response = await adminRequests.get(`/company-settings/${currentCompany._id}`);
      setTaxConfig(normalizeTaxConfiguration(response?.data || {}));
      toast.success("Company setup refreshed");
    } catch {
      toast.error("Failed to refresh company setup");
    } finally {
      setIsRefreshing(false);
    }
  };

  const beginCreateEmailProfile = () => {
    setSelectedEmailProfileId(EMAIL_DRAFT_ID);
    setEmailForm(createBlankEmailForm(emailProfiles.length + 1, currentCompany?.companyName || ""));
    setEmailModalOpen(true);
  };

  const beginEditEmailProfile = (profile) => {
    setSelectedEmailProfileId(String(profile._id));
    setEmailForm(normalizeEmailEditor(profile));
    setEmailModalOpen(true);
  };

  const resetEmailEditor = () => {
    if (selectedEmailProfileId === EMAIL_DRAFT_ID) {
      setEmailForm(createBlankEmailForm(emailProfiles.length + 1, currentCompany?.companyName || ""));
      return;
    }

    if (selectedExistingEmailProfile) {
      setEmailForm(normalizeEmailEditor(selectedExistingEmailProfile));
    }
  };

  const mutateEmailProfile = async ({ action, profileId = "", profile = null, successMessage, onSuccess = null }) => {
    if (!currentCompany?._id) {
      toast.error("No active company selected");
      return null;
    }

    setSavingEmails(true);
    try {
      const response = await dispatch(
        updateCompany(currentCompany._id, {
          communication: {
            emailProfiles: {
              action,
              profileId,
              profile,
            },
          },
        })
      );

      const updatedCompany = response?.company || null;
      if (onSuccess) {
        onSuccess(updatedCompany);
      }
      toast.success(successMessage);
      return updatedCompany;
    } catch (error) {
      toast.error(error?.response?.data?.message || error?.message || "Failed to update email profile");
      return null;
    } finally {
      setSavingEmails(false);
    }
  };

  const handleSaveEmailProfile = async () => {
    const trimmedName = emailForm.name.trim();
    if (!trimmedName) {
      toast.error("Enter a profile name before saving");
      return;
    }

    const enabling = Boolean(emailForm.enabled || emailForm.isDefault);
    if (enabling) {
      const missing = [];
      if (!emailForm.senderName.trim()) missing.push("Sender name");
      if (!emailForm.senderEmail.trim()) missing.push("Sender email");
      if (!emailForm.smtpHost.trim()) missing.push("SMTP host");
      if (!String(emailForm.smtpPort || "").trim()) missing.push("SMTP port");
      if (!emailForm.username.trim()) missing.push("SMTP username");
      if (!(emailForm.hasPassword || emailForm.password.trim())) missing.push("SMTP password");
      if (missing.length > 0) {
        toast.error(`Complete these fields before enabling this profile: ${missing.join(", ")}`);
        return;
      }
    }

    const payload = {
      name: trimmedName,
      senderName: emailForm.senderName.trim(),
      senderEmail: emailForm.senderEmail.trim().toLowerCase(),
      replyTo: emailForm.replyTo.trim().toLowerCase(),
      smtpHost: emailForm.smtpHost.trim().toLowerCase(),
      smtpPort: emailForm.smtpPort,
      encryption: emailForm.encryption,
      username: emailForm.username.trim(),
      internalCopyEmail: emailForm.internalCopyEmail.trim().toLowerCase(),
      internalCopyMode: emailForm.internalCopyMode,
      usageTags: emailForm.usageTags,
      enabled: Boolean(emailForm.enabled || emailForm.isDefault),
      isDefault: Boolean(emailForm.isDefault),
    };

    if (emailForm.password.trim()) {
      payload.password = emailForm.password.trim();
    }

    const isCreate = selectedEmailProfileId === EMAIL_DRAFT_ID;
    await mutateEmailProfile({
      action: isCreate ? "create" : "update",
      profileId: isCreate ? "" : selectedEmailProfileId,
      profile: payload,
      successMessage: isCreate ? "Email profile added successfully" : "Email profile updated successfully",
      onSuccess: (updatedCompany) => {
        const nextProfiles = normalizeEmailConfigs(updatedCompany || {});
        const matchedProfile = isCreate
          ? nextProfiles.find(
              (profile) =>
                String(profile.name || "").trim() === trimmedName &&
                String(profile.senderEmail || "").trim() === payload.senderEmail
            ) || nextProfiles[nextProfiles.length - 1]
          : nextProfiles.find((profile) => String(profile._id) === String(selectedEmailProfileId));

        if (matchedProfile?._id) {
          setSelectedEmailProfileId(String(matchedProfile._id));
          setEmailForm(normalizeEmailEditor(matchedProfile));
        }
        setEmailModalOpen(false);
      },
    });
  };

  const handleDeleteEmailProfile = async (profile) => {
    if (!await confirm({ title: "Delete Email Profile", message: `Delete ${profile.name}? This only removes the saved email profile.`, confirmText: "Delete", isDangerous: true })) {
      return;
    }

    await mutateEmailProfile({
      action: "delete",
      profileId: String(profile._id),
      successMessage: "Email profile deleted successfully",
      onSuccess: (updatedCompany) => {
        const nextProfiles = normalizeEmailConfigs(updatedCompany || {});
        if (nextProfiles.length > 0) {
          setSelectedEmailProfileId(String(nextProfiles[0]._id));
          setEmailForm(normalizeEmailEditor(nextProfiles[0]));
        } else {
          setSelectedEmailProfileId(EMAIL_DRAFT_ID);
          setEmailForm(createBlankEmailForm(1, currentCompany?.companyName || ""));
        }
      },
    });
  };

  const handleQuickEmailUpdate = async (profile, patch, successMessage) => {
    await mutateEmailProfile({
      action: "update",
      profileId: String(profile._id),
      profile: patch,
      successMessage,
      onSuccess: (updatedCompany) => {
        const nextProfile = normalizeEmailConfigs(updatedCompany || {}).find(
          (item) => String(item._id) === String(profile._id)
        );
        if (nextProfile && String(selectedEmailProfileId) === String(profile._id)) {
          setEmailForm(normalizeEmailEditor(nextProfile));
        }
      },
    });
  };

  const toggleUsageTag = (tag) => {
    setEmailForm((prev) => ({
      ...prev,
      usageTags: prev.usageTags.includes(tag)
        ? prev.usageTags.filter((item) => item !== tag)
        : [...prev.usageTags, tag],
    }));
  };

  const handleSendTestEmail = async (profile = null) => {
    const targetProfileId = profile?._id || (selectedEmailProfileId !== EMAIL_DRAFT_ID ? selectedEmailProfileId : "");
    if (!currentCompany?._id) {
      toast.error("No active company selected");
      return;
    }
    if (!targetProfileId) {
      toast.error("Save the email profile first before sending a test email");
      return;
    }

    const testRecipient = (emailForm.testRecipient || currentCompany?.email || "").trim().toLowerCase();
    if (!testRecipient) {
      toast.error("Enter a test recipient email or set a company email first");
      return;
    }

    setTestingEmail(true);
    try {
      const response = await adminRequests.post(`/companies/${currentCompany._id}/email-profiles/test`, {
        profileId: targetProfileId,
        toEmail: testRecipient,
      });
      await dispatch(getCompany(currentCompany._id));
      toast.success(response?.data?.message || "Test email sent successfully");
    } catch (error) {
      toast.error(error?.response?.data?.message || error?.message || "Failed to send test email");
    } finally {
      setTestingEmail(false);
    }
  };

  const switchSmsSection = (sectionKey) => {
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set("smsTab", sectionKey);
    setSearchParams(nextParams);
  };

  const beginCreateSmsProfile = () => {
    setSelectedSmsProfileId(SMS_DRAFT_ID);
    setSmsForm(createBlankSmsForm(smsProfiles.length + 1));
    setSmsConfigModalOpen(true);
  };

  const beginEditSmsProfile = (profile) => {
    setSelectedSmsProfileId(String(profile._id));
    setSmsForm(normalizeSmsEditor(profile));
    setSmsConfigModalOpen(true);
  };

  const resetSmsEditor = () => {
    if (selectedSmsProfileId === SMS_DRAFT_ID) {
      setSmsForm(createBlankSmsForm(smsProfiles.length + 1));
      return;
    }

    if (selectedExistingSmsProfile) {
      setSmsForm(normalizeSmsEditor(selectedExistingSmsProfile));
    }
  };

  const closeSmsConfigModal = () => {
    setSmsConfigModalOpen(false);
    resetSmsEditor();
  };

  const mutateSmsProfile = async ({ action, profileId = "", profile = null, successMessage, onSuccess = null }) => {
    if (!currentCompany?._id) {
      toast.error("No active company selected");
      return null;
    }

    setSavingSmsProfiles(true);
    try {
      const response = await dispatch(
        updateCompany(currentCompany._id, {
          communication: {
            smsProfiles: {
              action,
              profileId,
              profile,
            },
          },
        })
      );

      const updatedCompany = response?.company || null;
      if (onSuccess) {
        onSuccess(updatedCompany);
      }
      toast.success(successMessage);
      return updatedCompany;
    } catch (error) {
      toast.error(error?.response?.data?.message || error?.message || "Failed to update SMS configuration");
      return null;
    } finally {
      setSavingSmsProfiles(false);
    }
  };

  const handleSaveSmsProfile = async () => {
    const trimmedName = smsForm.name.trim();
    if (!trimmedName) {
      toast.error("Enter an SMS configuration name before saving");
      return;
    }

    const enabling = Boolean(smsForm.enabled || smsForm.isDefault);
    if (enabling) {
      const missing = [];
      if (!smsForm.provider.trim()) missing.push("Provider");
      if (!smsForm.senderId.trim()) missing.push("Sender ID");
      if (!smsForm.accountUsername.trim()) missing.push("Account username");
      if (!(smsForm.hasApiKey || smsForm.apiKey.trim())) missing.push("API key");
      if (missing.length > 0) {
        toast.error(`Complete these fields before enabling this SMS configuration: ${missing.join(", ")}`);
        return;
      }
    }

    const payload = {
      name: trimmedName,
      provider: smsForm.provider,
      senderId: smsForm.senderId.trim(),
      accountUsername: smsForm.accountUsername.trim(),
      defaultCountryCode: smsForm.defaultCountryCode.trim() || "+254",
      callbackUrl: smsForm.callbackUrl.trim(),
      enabled: Boolean(smsForm.enabled || smsForm.isDefault),
      isDefault: Boolean(smsForm.isDefault),
    };

    if (smsForm.apiKey.trim()) payload.apiKey = smsForm.apiKey.trim();
    if (smsForm.apiSecret.trim()) payload.apiSecret = smsForm.apiSecret.trim();

    const isCreate = selectedSmsProfileId === SMS_DRAFT_ID;
    await mutateSmsProfile({
      action: isCreate ? "create" : "update",
      profileId: isCreate ? "" : selectedSmsProfileId,
      profile: payload,
      successMessage: isCreate ? "SMS configuration added successfully" : "SMS configuration updated successfully",
      onSuccess: (updatedCompany) => {
        const nextProfiles = normalizeSmsConfigs(updatedCompany || {});
        const matchedProfile = isCreate
          ? nextProfiles.find(
              (profile) =>
                String(profile.name || "").trim() === trimmedName &&
                String(profile.senderId || "").trim() === payload.senderId
            ) || nextProfiles[nextProfiles.length - 1]
          : nextProfiles.find((profile) => String(profile._id) === String(selectedSmsProfileId));

        if (matchedProfile?._id) {
          setSelectedSmsProfileId(String(matchedProfile._id));
          setSmsForm(normalizeSmsEditor(matchedProfile));
        }
        setSmsConfigModalOpen(false);
      },
    });
  };

  const handleDeleteSmsProfile = async (profile) => {
    if (!await confirm({ title: "Delete SMS Config", message: `Delete ${profile.name}? This only removes the saved SMS configuration.`, confirmText: "Delete", isDangerous: true })) {
      return;
    }

    await mutateSmsProfile({
      action: "delete",
      profileId: String(profile._id),
      successMessage: "SMS configuration deleted successfully",
      onSuccess: (updatedCompany) => {
        const nextProfiles = normalizeSmsConfigs(updatedCompany || {});
        if (nextProfiles.length > 0) {
          setSelectedSmsProfileId(String(nextProfiles[0]._id));
          setSmsForm(normalizeSmsEditor(nextProfiles[0]));
        } else {
          setSelectedSmsProfileId(SMS_DRAFT_ID);
          setSmsForm(createBlankSmsForm(1));
        }
      },
    });
  };

  const handleQuickSmsProfileUpdate = async (profile, patch, successMessage) => {
    await mutateSmsProfile({
      action: "update",
      profileId: String(profile._id),
      profile: patch,
      successMessage,
      onSuccess: (updatedCompany) => {
        const nextProfile = normalizeSmsConfigs(updatedCompany || {}).find(
          (item) => String(item._id) === String(profile._id)
        );
        if (nextProfile && String(selectedSmsProfileId) === String(profile._id)) {
          setSmsForm(normalizeSmsEditor(nextProfile));
        }
      },
    });
  };

  const insertPlaceholderAtCursor = (placeholder) => {
    const tag = `{${placeholder}}`;
    const textarea = smsBodyRef.current;
    const current = smsTemplateForm?.messageBody || "";
    if (!textarea) {
      setSmsTemplateForm((prev) => ({ ...prev, messageBody: current + tag }));
      return;
    }
    const start = textarea.selectionStart ?? current.length;
    const end = textarea.selectionEnd ?? current.length;
    const newBody = current.slice(0, start) + tag + current.slice(end);
    setSmsTemplateForm((prev) => ({ ...prev, messageBody: newBody }));
    requestAnimationFrame(() => {
      textarea.focus();
      textarea.setSelectionRange(start + tag.length, start + tag.length);
    });
  };

  const openSmsTemplateEditor = (template) => {
    setSmsTemplateForm({
      _id: template._id,
      key: template.key,
      name: template.name,
      description: template.description,
      recipientType: template.recipientType,
      enabled: Boolean(template.enabled),
      sendMode: template.sendMode || "manual",
      profileId: template.profileId || "",
      messageBody: template.messageBody || "",
      placeholders: Array.isArray(template.placeholders) ? template.placeholders : [],
    });
    setSmsTemplateModalOpen(true);
  };

  const closeSmsTemplateModal = () => {
    setSmsTemplateModalOpen(false);
    setSmsTemplateForm(null);
  };

  const mutateSmsTemplate = async ({ templateId = "", templateKey = "", template = {}, action = "update", successMessage }) => {
    if (!currentCompany?._id) {
      toast.error("No active company selected");
      return null;
    }

    setSavingSmsTemplates(true);
    try {
      const response = await dispatch(
        updateCompany(currentCompany._id, {
          communication: {
            smsTemplates: {
              action,
              templateId,
              templateKey,
              template,
            },
          },
        })
      );
      toast.success(successMessage);
      return response?.company || null;
    } catch (error) {
      toast.error(error?.response?.data?.message || error?.message || "Failed to update SMS template");
      return null;
    } finally {
      setSavingSmsTemplates(false);
    }
  };

  const handleSaveSmsTemplate = async () => {
    if (!smsTemplateForm) return;
    if (!smsTemplateForm.messageBody.trim()) {
      toast.error("Enter the SMS body before saving this template");
      return;
    }

    const updatedCompany = await mutateSmsTemplate({
      templateId: smsTemplateForm._id,
      templateKey: smsTemplateForm.key,
      template: {
        enabled: Boolean(smsTemplateForm.enabled),
        sendMode: smsTemplateForm.sendMode,
        profileId: smsTemplateForm.profileId || "",
        messageBody: smsTemplateForm.messageBody.trim(),
      },
      successMessage: "SMS template updated successfully",
    });

    if (updatedCompany) {
      const nextTemplate = normalizeSmsTemplates(updatedCompany || {}).find(
        (item) => String(item._id) === String(smsTemplateForm._id) || String(item.key) === String(smsTemplateForm.key)
      );
      if (nextTemplate) {
        setSmsTemplateForm({
          _id: nextTemplate._id,
          key: nextTemplate.key,
          name: nextTemplate.name,
          description: nextTemplate.description,
          recipientType: nextTemplate.recipientType,
          enabled: Boolean(nextTemplate.enabled),
          sendMode: nextTemplate.sendMode || "manual",
          profileId: nextTemplate.profileId || "",
          messageBody: nextTemplate.messageBody || "",
          placeholders: Array.isArray(nextTemplate.placeholders) ? nextTemplate.placeholders : [],
        });
      }
      setSmsTemplateModalOpen(false);
    }
  };

  const handleQuickSmsTemplateUpdate = async (template, patch, successMessage) => {
    await mutateSmsTemplate({
      templateId: String(template._id),
      templateKey: template.key,
      template: patch,
      successMessage,
    });
  };

  const handleResetSmsTemplates = async () => {
    if (!await confirm({ title: "Reset SMS Templates", message: "Reset SMS templates back to the MILIK defaults for this company? Your custom templates will be replaced.", confirmText: "Reset" })) {
      return;
    }

    await mutateSmsTemplate({
      action: "reset_defaults",
      successMessage: "SMS templates reset to defaults",
    });
  };

  const insertEmailPlaceholderAtCursor = (placeholder) => {
    const tag = `{${placeholder}}`;
    const textarea = emailBodyRef.current;
    const current = emailTemplateForm?.messageBody || "";
    if (!textarea) {
      setEmailTemplateForm((prev) => ({ ...prev, messageBody: current + tag }));
      return;
    }
    const start = textarea.selectionStart ?? current.length;
    const end = textarea.selectionEnd ?? current.length;
    const newBody = current.slice(0, start) + tag + current.slice(end);
    setEmailTemplateForm((prev) => ({ ...prev, messageBody: newBody }));
    requestAnimationFrame(() => {
      textarea.focus();
      textarea.setSelectionRange(start + tag.length, start + tag.length);
    });
  };

  const openEmailTemplateEditor = (template) => {
    setEmailTemplateForm({
      _id: template._id,
      key: template.key,
      name: template.name,
      description: template.description,
      recipientType: template.recipientType,
      enabled: Boolean(template.enabled),
      sendMode: template.sendMode || "manual",
      profileId: template.profileId || "",
      subject: template.subject || "",
      messageBody: template.messageBody || "",
      placeholders: Array.isArray(template.placeholders) ? template.placeholders : [],
    });
    setEmailTemplateModalOpen(true);
  };

  const closeEmailTemplateModal = () => {
    setEmailTemplateModalOpen(false);
    setEmailTemplateForm(null);
  };

  const mutateEmailTemplate = async ({ templateId = "", templateKey = "", template = {}, action = "update", successMessage }) => {
    if (!currentCompany?._id) {
      toast.error("No active company selected");
      return null;
    }

    setSavingEmailTemplates(true);
    try {
      const response = await dispatch(
        updateCompany(currentCompany._id, {
          communication: {
            emailTemplates: {
              action,
              templateId,
              templateKey,
              template,
            },
          },
        })
      );
      toast.success(successMessage);
      return response?.company || null;
    } catch (error) {
      toast.error(error?.response?.data?.message || error?.message || "Failed to update email template");
      return null;
    } finally {
      setSavingEmailTemplates(false);
    }
  };

  const handleSaveEmailTemplate = async () => {
    if (!emailTemplateForm) return;
    if (!emailTemplateForm.subject.trim()) {
      toast.error("Enter the email subject before saving this template");
      return;
    }
    if (!emailTemplateForm.messageBody.trim()) {
      toast.error("Enter the email body before saving this template");
      return;
    }

    const updatedCompany = await mutateEmailTemplate({
      templateId: emailTemplateForm._id,
      templateKey: emailTemplateForm.key,
      template: {
        enabled: Boolean(emailTemplateForm.enabled),
        sendMode: emailTemplateForm.sendMode,
        profileId: emailTemplateForm.profileId || "",
        subject: emailTemplateForm.subject.trim(),
        messageBody: emailTemplateForm.messageBody.trim(),
      },
      successMessage: "Email template updated successfully",
    });

    if (updatedCompany) {
      const nextTemplate = normalizeEmailTemplates(updatedCompany || {}).find(
        (item) => String(item._id) === String(emailTemplateForm._id) || String(item.key) === String(emailTemplateForm.key)
      );
      if (nextTemplate) {
        setEmailTemplateForm({
          _id: nextTemplate._id,
          key: nextTemplate.key,
          name: nextTemplate.name,
          description: nextTemplate.description,
          recipientType: nextTemplate.recipientType,
          enabled: Boolean(nextTemplate.enabled),
          sendMode: nextTemplate.sendMode || "manual",
          profileId: nextTemplate.profileId || "",
          subject: nextTemplate.subject || "",
          messageBody: nextTemplate.messageBody || "",
          placeholders: Array.isArray(nextTemplate.placeholders) ? nextTemplate.placeholders : [],
        });
      }
      setEmailTemplateModalOpen(false);
    }
  };

  const handleQuickEmailTemplateUpdate = async (template, patch, successMessage) => {
    await mutateEmailTemplate({
      templateId: String(template._id),
      templateKey: template.key,
      template: patch,
      successMessage,
    });
  };

  const handleResetEmailTemplates = async () => {
    if (!await confirm({ title: "Reset Email Templates", message: "Reset email templates back to the MILIK defaults for this company? Your custom templates will be replaced.", confirmText: "Reset" })) {
      return;
    }

    await mutateEmailTemplate({
      action: "reset_defaults",
      successMessage: "Email templates reset to defaults",
    });
  };

  const renderDetailsTab = () => (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-[11px] text-slate-400">
          {isEditingProfile
            ? "Editing — Identity, Profile and Fiscal Defaults save together."
            : "Company identity, statutory details and fiscal defaults for the active company."}
        </p>
        <div className="flex shrink-0 items-center gap-2">
          {isEditingProfile ? (
            <>
              <button
                type="button"
                onClick={() => { setCompany(normalizeForm(currentCompany)); setIsEditingProfile(false); }}
                className="border border-slate-300 bg-white px-3 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingDetails}
                onClick={async () => { if (await handleSaveDetails()) setIsEditingProfile(false); }}
                className="inline-flex items-center gap-1.5 bg-[#FF8C00] px-3 py-1.5 text-[11px] font-bold text-white hover:bg-[#E67E00] disabled:opacity-50"
              >
                <FaSave className="text-[10px]" /> {savingDetails ? "Saving..." : "Save"}
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => setIsEditingProfile(true)}
              className="inline-flex items-center gap-1.5 border border-slate-300 bg-white px-3 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-50"
            >
              <FaPen className="text-[10px]" /> Edit
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
      <Card title="Company Identity" subtitle="Used in reports, statements, receipts and printed documents">
        <div className="space-y-4">
          {/* Logo preview card */}
          <div className="border border-slate-200 bg-[#EDF5F1] p-4">
            <div className="flex items-center gap-4">
              <div className="flex h-16 w-16 flex-shrink-0 items-center justify-center overflow-hidden border-2 border-[#0B3B2E] bg-white">
                {company.logo ? (
                  <img src={company.logo} alt={company.companyName || "Company"} className="h-full w-full object-contain p-1" />
                ) : (
                  <FaImage className="text-2xl text-slate-300" />
                )}
              </div>
              <div className="min-w-0">
                <div className="truncate text-sm font-extrabold text-[#0B3B2E]">{company.companyName || "Company Name"}</div>
                {company.slogan ? <div className="mt-0.5 truncate text-xs italic text-slate-500">{company.slogan}</div> : null}
                <div className="mt-1.5 flex flex-wrap gap-2">
                  {company.town ? <span className="border border-slate-300 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">{company.town}</span> : null}
                  {company.country ? <span className="border border-slate-300 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">{company.country}</span> : null}
                  {company.taxRegime ? <span className="border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700">{company.taxRegime}</span> : null}
                </div>
              </div>
            </div>
            {(company.registrationNo || company.taxPIN) && (
              <div className="mt-3 grid grid-cols-2 gap-2 border-t border-slate-200 pt-3">
                {company.registrationNo && (
                  <div>
                    <div className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Reg No</div>
                    <div className="mt-0.5 text-[11px] font-bold text-slate-800">{company.registrationNo}</div>
                  </div>
                )}
                {company.taxPIN && (
                  <div>
                    <div className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Tax PIN</div>
                    <div className="mt-0.5 text-[11px] font-bold text-slate-800">{company.taxPIN}</div>
                  </div>
                )}
              </div>
            )}
          </div>

          <FieldRow editing={isEditingProfile} label="Logo URL" value={company.logo}>
            <Input value={company.logo} onChange={(e) => handleCompanyFieldChange("logo", e.target.value)} placeholder="https://.../logo.png" />
          </FieldRow>

          <FieldRow editing={isEditingProfile} label="Slogan" value={company.slogan}>
            <Input value={company.slogan} onChange={(e) => handleCompanyFieldChange("slogan", e.target.value)} placeholder="Reliable property management" />
          </FieldRow>

          <FieldRow editing={isEditingProfile} label="Contact Email" value={company.email}>
            <Input type="email" value={company.email} onChange={(e) => handleCompanyFieldChange("email", e.target.value)} placeholder="info@company.com" />
          </FieldRow>

          <FieldRow editing={isEditingProfile} label="Phone Number" value={company.phoneNo}>
            <Input value={company.phoneNo} onChange={(e) => handleCompanyFieldChange("phoneNo", e.target.value)} placeholder="0700 000 000" />
          </FieldRow>
        </div>
      </Card>

      <div className="space-y-3 xl:col-span-2">
        <Card title="Company Profile" subtitle="Maintain the operational and statutory details for the active company">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <FieldRow editing={isEditingProfile} label="Company Name" value={company.companyName}>
              <Input value={company.companyName} onChange={(e) => handleCompanyFieldChange("companyName", e.target.value)} placeholder="Milik Property Management" />
            </FieldRow>
            <FieldRow editing={isEditingProfile} label="Registration No" value={company.registrationNo}>
              <Input value={company.registrationNo} onChange={(e) => handleCompanyFieldChange("registrationNo", e.target.value)} placeholder="PVT-001" />
            </FieldRow>
            <FieldRow editing={isEditingProfile} label="Tax PIN" value={company.taxPIN}>
              <Input value={company.taxPIN} onChange={(e) => handleCompanyFieldChange("taxPIN", e.target.value)} placeholder="A123456789X" />
            </FieldRow>
            <FieldRow editing={isEditingProfile} label="Tax Exempt Code" value={company.taxExemptCode}>
              <Input value={company.taxExemptCode} onChange={(e) => handleCompanyFieldChange("taxExemptCode", e.target.value)} placeholder="Optional" />
            </FieldRow>
            <FieldRow editing={isEditingProfile} label="Country" value={company.country}>
              <Input value={company.country} onChange={(e) => handleCompanyFieldChange("country", e.target.value)} placeholder="Kenya" />
            </FieldRow>
            <FieldRow editing={isEditingProfile} label="Town / City" value={company.town}>
              <Input value={company.town} onChange={(e) => handleCompanyFieldChange("town", e.target.value)} placeholder="Nairobi" />
            </FieldRow>
            <FieldRow editing={isEditingProfile} label="Postal Address" value={company.postalAddress}>
              <Input value={company.postalAddress} onChange={(e) => handleCompanyFieldChange("postalAddress", e.target.value)} placeholder="P.O. Box 12345 - 00100" />
            </FieldRow>
            <FieldRow editing={isEditingProfile} label="Road / Street" value={company.roadStreet}>
              <Input value={company.roadStreet} onChange={(e) => handleCompanyFieldChange("roadStreet", e.target.value)} placeholder="Westlands Road" />
            </FieldRow>
          </div>
        </Card>

        <Card title="Defaults & Fiscal Period" subtitle="These defaults influence financial and property reports across the system">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <FieldRow editing={isEditingProfile} label="Currency" value={company.baseCurrency}>
              <AppSelect
                value={company.baseCurrency}
                onChange={(v) => handleCompanyFieldChange("baseCurrency", v ?? "")}
                options={[{ value:"KES", label:"KES" }, { value:"USD", label:"USD" }, { value:"UGX", label:"UGX" }, { value:"TZS", label:"TZS" }]}
                size="md"
              />
            </FieldRow>
            <FieldRow editing={isEditingProfile} label="Tax Regime" value={company.taxRegime}>
              <AppSelect
                value={company.taxRegime}
                onChange={(v) => handleCompanyFieldChange("taxRegime", v ?? "")}
                options={[{ value:"VAT", label:"VAT" }, { value:"No Tax", label:"No Tax" }, { value:"GST", label:"GST" }]}
                size="md"
              />
            </FieldRow>
            <FieldRow editing={isEditingProfile} label="Fiscal Start Month" value={company.fiscalStartMonth}>
              <AppSelect
                value={company.fiscalStartMonth}
                onChange={(v) => handleCompanyFieldChange("fiscalStartMonth", v ?? "")}
                options={months.map((month) => ({ value: month, label: month }))}
                size="md"
              />
            </FieldRow>
            <FieldRow editing={isEditingProfile} label="Fiscal Start Year" value={company.fiscalStartYear}>
              <Input
                type="number"
                value={company.fiscalStartYear}
                onChange={(e) => handleCompanyFieldChange("fiscalStartYear", Number(e.target.value) || new Date().getFullYear())}
              />
            </FieldRow>
            <FieldRow editing={isEditingProfile} label="Operation Period Type" value={company.operationPeriodType}>
              <AppSelect
                value={company.operationPeriodType}
                onChange={(v) => handleCompanyFieldChange("operationPeriodType", v ?? "")}
                options={[{ value:"Monthly", label:"Monthly" }, { value:"Quarterly", label:"Quarterly" }, { value:"Semi Annual", label:"Semi Annual" }, { value:"Annual", label:"Annual" }]}
                size="md"
              />
            </FieldRow>
          </div>
        </Card>

      </div>
      </div>
    </div>
  );


  const renderStructureTab = () => {
    const selectedMode = normalizeCompanyOperatingMode(company.companyMode);
    const enabledModuleCount = Object.values(company.modules || {}).filter(Boolean).length;

    return (
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card
          title="Operating Mode"
          subtitle="Choose how the active company should be treated across MILIK. This changes workspace wording and defaults, but it must not rewrite posted history."
        >
          <div>
            <AppSelect
              value={selectedMode}
              onChange={(v) => v && handleCompanyModeChange(v)}
              options={companyOperatingModeOptions.map(({ value, label }) => ({ value, label }))}
              searchable
              size="md"
            />
            {selectedMode && (
              <p className="mt-1.5 text-[11px] leading-relaxed text-slate-500">
                {companyOperatingModeOptions.find((o) => o.value === selectedMode)?.description}
              </p>
            )}
          </div>

          <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
            <div className="text-xs font-extrabold uppercase tracking-wide text-slate-700">Current Structure Snapshot</div>
            <div className="mt-3 space-y-2 text-sm text-slate-700">
              <div className="flex items-center justify-between gap-3">
                <span>Operating mode</span>
                <span className="font-bold text-slate-900">
                  {companyOperatingModeOptions.find((option) => option.value === selectedMode)?.label || "Other"}
                </span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span>Enabled modules</span>
                <span className="font-bold text-slate-900">{enabledModuleCount}</span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span>Fiscal start</span>
                <span className="font-bold text-slate-900">{company.fiscalStartMonth} {company.fiscalStartYear}</span>
              </div>
            </div>
          </div>
        </Card>

        <div className="space-y-3 xl:col-span-2">
          <Card
            title="Enabled Modules"
            subtitle={isSystemAdmin
              ? "Turn modules on or off for this company. Disabled modules hide their navigation and features workspace-wide."
              : "The modules contracted for this company. Only MILIK can change this — it reflects your plan."}
          >
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {LIVE_MODULE_KEYS.map((key) => {
                const label = MODULE_LABELS[key];
                const enabled = Boolean(company.modules?.[key]);
                return (
                  <label
                    key={key}
                    className={[
                      "flex items-center justify-between gap-3 border px-3 py-2.5 transition select-none",
                      enabled ? "border-[#0B3B2E]/25 bg-[#EDF5F1]" : "border-slate-200 bg-white",
                      isSystemAdmin ? "cursor-pointer hover:border-slate-300" : "cursor-not-allowed opacity-80",
                    ].join(" ")}
                  >
                    <div>
                      <div className="text-[12px] font-bold text-slate-900">{label}</div>
                      <div className="text-[10px] text-slate-500">{key}</div>
                    </div>
                    <div className="relative flex-shrink-0">
                      <input
                        type="checkbox"
                        className="peer sr-only"
                        checked={enabled}
                        disabled={!isSystemAdmin}
                        onChange={() =>
                          handleCompanyFieldChange("modules", { ...company.modules, [key]: !enabled })
                        }
                      />
                      <div className={`h-5 w-9 rounded-full transition-colors ${enabled ? "bg-[#0B3B2E]" : "bg-slate-200"}`} />
                      <div className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform ${enabled ? "translate-x-4 left-0.5" : "left-0.5"}`} />
                    </div>
                  </label>
                );
              })}
            </div>

            {!isSystemAdmin && (
              <div className="mt-4 border border-slate-200 bg-slate-50 px-3 py-2.5 text-[11px] text-slate-600">
                <FaShieldAlt className="mr-1.5 inline text-slate-400" />
                Module access is part of your MILIK contract. To add or remove a module, contact your MILIK account manager.
              </div>
            )}
            <div className="mt-2 border border-amber-200 bg-amber-50 px-3 py-2.5 text-[11px] text-amber-800">
              Module changes are future-facing. They do not alter any posted history, transactions, or ledger entries.
            </div>

            <div className="mt-4 flex justify-end gap-2">
              <button className="border border-slate-300 bg-white px-4 py-2 text-[11px] font-bold text-slate-700 hover:bg-slate-50" onClick={() => setCompany(normalizeForm(currentCompany))}>
                Reset
              </button>
              <button disabled={savingDetails} onClick={handleSaveDetails} className="inline-flex items-center gap-2 bg-[#FF8C00] px-4 py-2 text-[11px] font-bold text-white hover:bg-[#E67E00] disabled:opacity-50">
                <FaSave /> {savingDetails ? "Saving..." : "Save Structure"}
              </button>
            </div>
          </Card>
        </div>
      </div>
    );
  };


  const renderPaymentsTab = () => (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="shrink-0 flex flex-wrap items-center gap-1.5">
        <button onClick={() => setPaymentSubTab("paybill")} className={`rounded border px-3 py-1.5 text-xs font-bold transition ${paymentSubTab === "paybill" ? "border-[#0B3B2E] bg-[#0B3B2E] text-white" : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"}`}>M-Pesa Paybill</button>
        <button onClick={() => setPaymentSubTab("banks")} className={`rounded border px-3 py-1.5 text-xs font-bold transition ${paymentSubTab === "banks" ? "border-[#0B3B2E] bg-[#0B3B2E] text-white" : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"}`}>Co-operative Bank</button>
        <button onClick={() => setPaymentSubTab("kcb")} className={`rounded border px-3 py-1.5 text-xs font-bold transition ${paymentSubTab === "kcb" ? "border-[#0B3B2E] bg-[#0B3B2E] text-white" : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"}`}>KCB Bank</button>
        <button onClick={() => setPaymentSubTab("equity")} className={`rounded border px-3 py-1.5 text-xs font-bold transition ${paymentSubTab === "equity" ? "border-[#0B3B2E] bg-[#0B3B2E] text-white" : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"}`}>Equity Bank</button>
        <span className="mx-1 h-5 w-px bg-slate-200" />
        {COMING_SOON_BANKS.map((bank) => (
          <button
            key={bank}
            onClick={() => toast.info(`${bank} integration is coming soon.`, { autoClose: 2500 })}
            className="inline-flex items-center gap-1.5 rounded border border-dashed border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-400 transition hover:border-slate-300 hover:text-slate-500"
          >
            {bank} <span className="rounded bg-slate-200 px-1 py-px text-[9px] font-black uppercase tracking-wide text-slate-500">Soon</span>
          </button>
        ))}
      </div>

      {paymentSubTab === "paybill" && (
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden border border-slate-200 bg-white shadow-sm">
        <ListToolbar>
          <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">Total: {paymentSummary.total}</span>
          <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">Active: {paymentSummary.active}</span>
          <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">Enabled: {paymentSummary.enabled}</span>
          <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">Configured: {paymentSummary.configured}</span>
          <ListToolbar.Divider />
          <ListToolbar.Input
            value={paymentSearch}
            onChange={(e) => setPaymentSearch(e.target.value)}
            placeholder="Search paybills…"
            width="w-48"
          />
          <div className="flex-1" />
          <ListToolbar.Button icon={FaPlus} onClick={beginCreatePaymentConfig} variant="primary">
            Add Paybill
          </ListToolbar.Button>
        </ListToolbar>

        <MilikTable
          columns={[
            { label: "#", width: "36px" },
            { label: "Configuration" },
            { label: "Cashbook" },
            { label: "Status", align: "center", width: "150px" },
          ]}
          rows={filteredPaymentConfigs}
          rowKey="_id"
          onRowClick={(config) => beginEditPaymentConfig(config)}
          renderRow={(config, idx) => {
            const status = buildPaymentStatus(config);
            const theme = statusTheme[status.code] || statusTheme.not_configured;
            return (
              <>
                <td className="border-r border-gray-100 px-3 py-1.5 font-semibold text-slate-500">{idx + 1}</td>
                <td className="border-r border-gray-100 px-3 py-1.5 normal-case">
                  <span className="font-semibold text-slate-900">{config.name}</span>
                  {config.shortCode && <span className="ml-1.5 font-normal text-slate-500">· {config.shortCode}</span>}
                  {!config.isActive && <span className="block text-[10px] text-slate-400">Inactive</span>}
                </td>
                <td className="border-r border-gray-100 px-3 py-1.5 normal-case text-slate-700">
                  {config.defaultCashbookAccountName || <span className="text-slate-400">—</span>}
                </td>
                <td className="px-3 py-1.5 text-center normal-case">
                  <span className={`inline-flex items-center gap-1 border px-2 py-0.5 text-[10px] font-bold ${theme.badge}`}>
                    {theme.icon} {status.label}
                  </span>
                </td>
              </>
            );
          }}
          renderActions={(config) => (
            <div className="flex items-center justify-end gap-0.5">
              <button title="Edit" onClick={() => beginEditPaymentConfig(config)} className="p-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900"><FaPen size={12} /></button>
              <button title={config.enabled ? "Disable" : "Enable"} onClick={() => handleQuickUpdate(config, { enabled: !config.enabled, isActive: config.enabled ? false : config.isActive }, config.enabled ? "Paybill disabled" : "Paybill enabled")} className="p-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900"><FaPowerOff size={12} className={config.enabled ? "text-emerald-600" : "text-slate-400"} /></button>
              <button title={config.isActive ? "Set inactive" : "Activate"} onClick={() => handleQuickUpdate(config, { enabled: true, isActive: !config.isActive }, config.isActive ? "Paybill set inactive" : "Paybill activated")} className="p-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900"><FaCheckCircle size={12} className={config.isActive ? "text-blue-500" : "text-slate-400"} /></button>
              <button title="Delete" onClick={() => handleDeletePaymentConfig(config)} className="p-1 text-red-600 hover:bg-red-50"><FaTrashAlt size={12} /></button>
            </div>
          )}
          empty='No paybill configuration added yet — click "Add Paybill" to get started.'
        />
      </div>
      )}

      {paymentSubTab === "banks" && (
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden border border-slate-200 bg-white shadow-sm">
        <ListToolbar>
          <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">Total: {coopConfigs.length}</span>
          <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">Enabled: {coopConfigs.filter((c) => c.enabled).length}</span>
          <ListToolbar.Divider />
          <span className="shrink-0 truncate text-[10px] text-slate-400">
            Tenants pay via M-Pesa to Co-op Paybill using format: <span className="font-mono font-bold text-slate-600">[AccountNo]#[TenantCode]</span>
          </span>
          <div className="flex-1" />
          <ListToolbar.Button icon={FaPlus} onClick={beginCreateCoopConfig} variant="primary">
            Add Co-op Config
          </ListToolbar.Button>
        </ListToolbar>

        <MilikTable
          columns={[
            { label: "#", width: "36px" },
            { label: "Configuration" },
            { label: "Account · Paybill" },
            { label: "Status", align: "center", width: "120px" },
          ]}
          rows={coopConfigs}
          rowKey="_id"
          onRowClick={(cfg) => beginEditCoopConfig(cfg)}
          renderRow={(cfg, idx) => (
            <>
              <td className="border-r border-gray-100 px-3 py-1.5 font-semibold text-slate-500">{idx + 1}</td>
              <td className="border-r border-gray-100 px-3 py-1.5 normal-case">
                <span className="font-semibold text-slate-900">{cfg.name}</span>
                {cfg.institutionCode && <span className="ml-1.5 font-normal text-slate-500">· {cfg.institutionCode}</span>}
              </td>
              <td className="border-r border-gray-100 px-3 py-1.5 normal-case text-slate-700">
                {cfg.coopBankAccountNumber || <span className="text-slate-400">—</span>}
                {cfg.paybillNumber && <span className="ml-1.5 font-normal text-slate-500">· {cfg.paybillNumber}</span>}
              </td>
              <td className="px-3 py-1.5 text-center normal-case">
                {cfg.enabled
                  ? <span className="inline-flex items-center gap-1 border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">Enabled</span>
                  : <span className="inline-flex items-center gap-1 border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-bold text-slate-500">Disabled</span>}
              </td>
            </>
          )}
          renderActions={(cfg) => (
            <div className="flex items-center justify-end gap-0.5">
              <button title="Edit" onClick={() => beginEditCoopConfig(cfg)} className="p-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900"><FaPen size={12} /></button>
              <button title="Delete" onClick={() => handleDeleteCoopConfig(cfg)} className="p-1 text-red-600 hover:bg-red-50"><FaTrashAlt size={12} /></button>
            </div>
          )}
          empty='No Co-op Bank B2B configuration yet — click "Add Co-op Config" to set up.'
        />
      </div>
      )}

      {paymentSubTab === "kcb" && (
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden border border-slate-200 bg-white shadow-sm">
        <ListToolbar>
          <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">Total: {kcbConfigs.length}</span>
          <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">Enabled: {kcbConfigs.filter((c) => c.enabled).length}</span>
          <ListToolbar.Divider />
          <span className="shrink-0 truncate text-[10px] text-slate-400">
            Tenants pay via M-Pesa or KCB to your Till Number; KCB sends an IPN for each successful payment.
          </span>
          <div className="flex-1" />
          <ListToolbar.Button icon={FaPlus} onClick={beginCreateKcbConfig} variant="primary">
            Add KCB Config
          </ListToolbar.Button>
        </ListToolbar>

        <MilikTable
          columns={[
            { label: "#", width: "36px" },
            { label: "Configuration" },
            { label: "Till · Short Code" },
            { label: "Status", align: "center", width: "120px" },
          ]}
          rows={kcbConfigs}
          rowKey="_id"
          onRowClick={(cfg) => beginEditKcbConfig(cfg)}
          renderRow={(cfg, idx) => (
            <>
              <td className="border-r border-gray-100 px-3 py-1.5 font-semibold text-slate-500">{idx + 1}</td>
              <td className="border-r border-gray-100 px-3 py-1.5 normal-case">
                <span className="font-semibold text-slate-900">{cfg.name}</span>
              </td>
              <td className="border-r border-gray-100 px-3 py-1.5 normal-case text-slate-700">
                {cfg.tillNumber || <span className="text-slate-400">—</span>}
                {cfg.organizationShortCode && <span className="ml-1.5 font-normal text-slate-500">· {cfg.organizationShortCode}</span>}
              </td>
              <td className="px-3 py-1.5 text-center normal-case">
                {cfg.enabled
                  ? <span className="inline-flex items-center gap-1 border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">Enabled</span>
                  : <span className="inline-flex items-center gap-1 border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-bold text-slate-500">Disabled</span>}
              </td>
            </>
          )}
          renderActions={(cfg) => (
            <div className="flex items-center justify-end gap-0.5">
              <button title="Edit" onClick={() => beginEditKcbConfig(cfg)} className="p-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900"><FaPen size={12} /></button>
              <button title="Delete" onClick={() => handleDeleteKcbConfig(cfg)} className="p-1 text-red-600 hover:bg-red-50"><FaTrashAlt size={12} /></button>
            </div>
          )}
          empty='No KCB Bank configuration yet — click "Add KCB Config" to set up.'
        />
      </div>
      )}

      {paymentSubTab === "equity" && (
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden border border-slate-200 bg-white shadow-sm">
        <ListToolbar>
          <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">Total: {equityConfigs.length}</span>
          <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">Enabled: {equityConfigs.filter((c) => c.enabled).length}</span>
          <ListToolbar.Divider />
          <span className="shrink-0 truncate text-[10px] text-slate-400">
            Equity has no fixed till to pay anytime — send tenants a Payment Link from the Receipts &gt; Equity Payment Links page.
          </span>
          <div className="flex-1" />
          <ListToolbar.Button icon={FaPlus} onClick={beginCreateEquityConfig} variant="primary">
            Add Equity Config
          </ListToolbar.Button>
        </ListToolbar>

        <MilikTable
          columns={[
            { label: "#", width: "36px" },
            { label: "Configuration" },
            { label: "Merchant Code" },
            { label: "Status", align: "center", width: "120px" },
          ]}
          rows={equityConfigs}
          rowKey="_id"
          onRowClick={(cfg) => beginEditEquityConfig(cfg)}
          renderRow={(cfg, idx) => (
            <>
              <td className="border-r border-gray-100 px-3 py-1.5 font-semibold text-slate-500">{idx + 1}</td>
              <td className="border-r border-gray-100 px-3 py-1.5 normal-case">
                <span className="font-semibold text-slate-900">{cfg.name}</span>
              </td>
              <td className="border-r border-gray-100 px-3 py-1.5 normal-case text-slate-700">
                {cfg.merchantCode || <span className="text-slate-400">—</span>}
              </td>
              <td className="px-3 py-1.5 text-center normal-case">
                {cfg.enabled
                  ? <span className="inline-flex items-center gap-1 border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">Enabled</span>
                  : <span className="inline-flex items-center gap-1 border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-bold text-slate-500">Disabled</span>}
              </td>
            </>
          )}
          renderActions={(cfg) => (
            <div className="flex items-center justify-end gap-0.5">
              <button title="Edit" onClick={() => beginEditEquityConfig(cfg)} className="p-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900"><FaPen size={12} /></button>
              <button title="Delete" onClick={() => handleDeleteEquityConfig(cfg)} className="p-1 text-red-600 hover:bg-red-50"><FaTrashAlt size={12} /></button>
            </div>
          )}
          empty='No Equity Bank configuration yet — click "Add Equity Config" to set up.'
        />
      </div>
      )}
    </div>
  );


  const renderEmailTab = () => {
    const emailLogSubTabs = [
      { key: "profiles", label: "Profiles", count: emailSummary.total },
      ...(hasPM || hasHR || hasSale || hasInventory ? [{ key: "templates", label: "Email Templates", count: null }] : []),
      { key: "sent", label: "Sent", count: null },
      { key: "failed", label: "Failed", count: null },
      { key: "pending", label: "Inbox / Pending", count: null },
    ];

    const emailLogsTotalPages = Math.max(1, Math.ceil(filteredEmailLogs.length / EMAIL_LOGS_PAGE_SIZE));
    const emailLogsSafePage = Math.min(emailLogsPage, emailLogsTotalPages);
    const emailLogsStart = filteredEmailLogs.length === 0 ? 0 : (emailLogsSafePage - 1) * EMAIL_LOGS_PAGE_SIZE;
    const emailLogsEnd = emailLogsStart + EMAIL_LOGS_PAGE_SIZE;
    const emailLogsPaged = filteredEmailLogs.slice(emailLogsStart, emailLogsEnd);

    return (
      <div className="flex h-full min-h-0 flex-col gap-3">
        {/* Sub-tab bar */}
        <div className="shrink-0 flex flex-wrap gap-1 border border-slate-200 bg-[#EDF5F1] p-1">
          {emailLogSubTabs.map((t) => (
            <button
              key={t.key}
              onClick={() => setEmailSubTab(t.key)}
              className={`inline-flex h-7 items-center gap-1.5 rounded px-3 text-xs font-bold transition ${emailSubTab === t.key ? "bg-[#0B3B2E] text-white shadow-sm" : "text-slate-600 hover:bg-slate-100"}`}
            >
              {t.key === "profiles" && <FaPlug className="text-[9px]" />}
              {t.key === "templates" && <FaListAlt className="text-[9px]" />}
              {t.key === "sent" && <FaPaperPlane className="text-[9px]" />}
              {t.key === "failed" && <FaExclamationTriangle className="text-[9px]" />}
              {t.key === "pending" && <FaHistory className="text-[9px]" />}
              {t.label}
              {t.count !== null && <span className="ml-0.5 rounded-full bg-white/20 px-1.5 py-0.5 text-[9px] font-bold leading-none">{t.count}</span>}
            </button>
          ))}
        </div>

        {/* ── Profiles sub-tab ── */}
        {emailSubTab === "profiles" && (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden border border-slate-200 bg-white shadow-sm">
            <ListToolbar>
              <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">Total: {emailSummary.total}</span>
              <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">Enabled: {emailSummary.active}</span>
              <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">Configured: {emailSummary.configured}</span>
              <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">Default: {emailSummary.defaults}</span>
              <ListToolbar.Divider />
              <ListToolbar.Input
                value={emailProfileSearch}
                onChange={(e) => setEmailProfileSearch(e.target.value)}
                placeholder="Search email profiles…"
                width="w-48"
              />
              <div className="flex-1" />
              <ListToolbar.Button
                icon={FaPowerOff}
                onClick={handleToggleEmailEnabled}
                disabled={togglingEmail}
                variant={emailEnabled ? "danger" : "outlineOk"}
              >
                {emailEnabled ? "Disable Email Sending" : "Enable Email Sending"}
              </ListToolbar.Button>
              <ListToolbar.Button icon={FaPlus} onClick={beginCreateEmailProfile} variant="primary">
                Add Email Profile
              </ListToolbar.Button>
            </ListToolbar>

            {!emailEnabled && (
              <div className="border-b border-red-200 bg-red-50 px-3 py-1.5 text-[11px] font-semibold text-red-700">
                Email sending is paused for this company — no outgoing emails will be sent until re-enabled.
              </div>
            )}

            <MilikTable
              columns={[
                { label: "#", width: "32px" },
                { label: "Name" },
                { label: "Sender Email" },
                { label: "SMTP Host" },
                { label: "Test", align: "center", width: "90px" },
                { label: "Status", align: "center", width: "130px" },
              ]}
              rows={filteredEmailProfiles}
              rowKey="_id"
              onRowClick={(profile) => beginEditEmailProfile(profile)}
              renderRow={(profile, idx) => {
                const status = buildEmailStatus(profile);
                const theme = statusTheme[status.code] || statusTheme.not_configured;
                return (
                  <>
                    <td className="border-r border-gray-100 px-3 py-1.5 font-semibold text-slate-500">{idx + 1}</td>
                    <td className="border-r border-gray-100 px-3 py-1.5 normal-case">
                      <span className="font-semibold text-slate-900">{profile.name}</span>
                      {profile.isDefault && <span className="ml-1.5 border border-blue-200 bg-blue-50 px-1.5 py-0.5 text-[9px] font-bold text-blue-700">Default</span>}
                    </td>
                    <td className="border-r border-gray-100 px-3 py-1.5 normal-case text-slate-700">
                      {profile.senderEmail || <span className="text-slate-400">Not set</span>}
                    </td>
                    <td className="border-r border-gray-100 px-3 py-1.5 normal-case font-mono text-slate-600">
                      {profile.smtpHost || <span className="text-slate-400">Not set</span>}
                    </td>
                    <td className="border-r border-gray-100 px-3 py-1.5 text-center normal-case">
                      <span className={`inline-flex border px-2 py-0.5 text-[10px] font-bold ${resolveEmailTestBadge(profile.lastTestStatus)}`}>
                        {profile.lastTestStatus || "never"}
                      </span>
                    </td>
                    <td className="px-3 py-1.5 text-center normal-case">
                      <span className={`inline-flex items-center gap-1 border px-2 py-0.5 text-[10px] font-bold ${theme.badge}`}>
                        {status.label}
                      </span>
                    </td>
                  </>
                );
              }}
              renderActions={(profile) => (
                <div className="flex items-center justify-end gap-0.5">
                  <button title="Edit" onClick={() => beginEditEmailProfile(profile)} className="p-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900"><FaPen size={12} /></button>
                  <button
                    title={profile.enabled ? "Disable" : "Enable"}
                    onClick={() => handleQuickEmailUpdate(profile, { enabled: !profile.enabled, isDefault: profile.enabled ? false : profile.isDefault }, profile.enabled ? "Profile disabled" : "Profile enabled")}
                    className={`p-1 ${profile.enabled ? "text-red-600 hover:bg-red-50" : "text-emerald-600 hover:bg-emerald-50"}`}
                  >
                    <FaPowerOff size={12} />
                  </button>
                  <button title="Set as default" onClick={() => handleQuickEmailUpdate(profile, { isDefault: true, enabled: true }, "Set as default")} className="p-1 text-blue-600 hover:bg-blue-50"><FaCheckCircle size={12} /></button>
                  <button title="Send test email" onClick={() => handleSendTestEmail(profile)} className="p-1 text-emerald-600 hover:bg-emerald-50"><FaPaperPlane size={12} /></button>
                  <button title="Delete" onClick={() => handleDeleteEmailProfile(profile)} className="p-1 text-red-600 hover:bg-red-50"><FaTrashAlt size={12} /></button>
                </div>
              )}
              empty='No email profiles configured yet — click "Add Email Profile" to get started.'
            />
          </div>
        )}

        {/* ── Templates sub-tab ── */}
        {emailSubTab === "templates" && renderEmailTemplatesTab()}

        {/* ── Logs sub-tabs (sent / failed / pending) ── */}
        {["sent", "failed", "pending"].includes(emailSubTab) && (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden border border-slate-200 bg-white shadow-sm">
            {/* compact header */}
            <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-[#0B3B2E] px-3 py-2">
              <div className="flex items-center gap-2">
                {emailSubTab === "sent" && <FaPaperPlane className="text-emerald-400 text-xs" />}
                {emailSubTab === "failed" && <FaExclamationTriangle className="text-red-400 text-xs" />}
                {emailSubTab === "pending" && <FaHistory className="text-slate-300 text-xs" />}
                <span className="text-xs font-bold text-white capitalize">{emailSubTab === "pending" ? "Inbox / Pending" : emailSubTab} Emails</span>
                <span className="rounded-full bg-white/15 px-2 py-0.5 text-[10px] font-bold text-white">{filteredEmailLogs.length}</span>
              </div>
              <div className="flex items-center gap-2">
                <div className="relative">
                  <FaSearch className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[9px] text-slate-400" />
                  <input
                    value={emailLogsSearch}
                    onChange={(e) => { setEmailLogsSearch(e.target.value); setEmailLogsPage(1); }}
                    placeholder="Search logs…"
                    className="h-7 w-44 rounded border border-slate-600 bg-[#0B3B2E] pl-7 pr-2 text-xs text-white placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-[#0B3B2E]/20"
                  />
                </div>
                <button
                  onClick={() => {
                    setEmailLogsLoading(true);
                    getSmsLogs(currentCompany._id, { channel: "email", limit: 200, status: emailSubTab === "pending" ? "pending" : emailSubTab })
                      .then((data) => setEmailLogs(data?.logs || []))
                      .catch(() => setEmailLogs([]))
                      .finally(() => setEmailLogsLoading(false));
                  }}
                  className="inline-flex h-7 items-center gap-1 rounded border border-slate-600 bg-[#0B3B2E] px-2 text-xs font-bold text-white transition hover:bg-[#0A3127]"
                >
                  <FaSyncAlt className="text-[9px]" /> Refresh
                </button>
              </div>
            </div>

            {/* table body */}
            {emailLogsSpinner ? (
              <div className={`flex items-center justify-center py-12 text-sm text-slate-500 ${emailLogsSpinnerVisible ? "" : "invisible"}`}>Loading email logs…</div>
            ) : filteredEmailLogs.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 py-12 text-slate-400">
                <FaEnvelope className="text-3xl opacity-30" />
                <p className="text-sm font-semibold">No {emailSubTab} emails found</p>
                <p className="text-xs">Emails sent through the system will appear here once they are logged.</p>
              </div>
            ) : (
              <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                <div className="min-h-0 flex-1 overflow-auto">
                  <table className="w-full min-w-[860px] text-xs">
                    <thead className="sticky top-0 z-10 bg-slate-100 text-slate-700">
                      <tr>
                        <th className="px-3 py-2 text-left font-bold">#</th>
                        <th className="px-3 py-2 text-left font-bold">To</th>
                        <th className="px-3 py-2 text-left font-bold">Subject</th>
                        <th className="px-3 py-2 text-left font-bold">Template</th>
                        <th className="px-3 py-2 text-left font-bold">Profile</th>
                        <th className="px-3 py-2 text-left font-bold">Context</th>
                        <th className="px-3 py-2 text-center font-bold">Status</th>
                        <th className="px-3 py-2 text-right font-bold">Date</th>
                      </tr>
                      {emailLogsStale && <TableProgressBar colSpan={8} />}
                    </thead>
                    <tbody className={emailLogsStale ? STALE_BODY_CLASS : undefined}>
                      {emailLogsPaged.map((log, idx) => (
                        <tr key={log._id || idx} className="border-b border-slate-100 transition hover:bg-slate-50">
                          <td className="px-3 py-2 font-mono text-slate-400">{emailLogsStart + idx + 1}</td>
                          <td className="px-3 py-2">
                            <div className="font-semibold text-slate-900">{log.to || "—"}</div>
                            {log.recipientName ? <div className="text-[10px] text-slate-500">{log.recipientName}</div> : null}
                          </td>
                          <td className="max-w-[200px] truncate px-3 py-2 text-slate-700" title={log.subject}>{log.subject || "—"}</td>
                          <td className="px-3 py-2 font-mono text-slate-600">{log.templateKey || "—"}</td>
                          <td className="px-3 py-2 text-slate-700">{log.profileName || "—"}</td>
                          <td className="px-3 py-2 text-slate-600 capitalize">{log.contextType ? String(log.contextType).replace(/_/g, " ") : "—"}</td>
                          <td className="px-3 py-2 text-center">
                            <span className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-bold ${logStatusBadge(log.status)}`}>
                              {log.status || "—"}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-right text-slate-500 whitespace-nowrap">
                            {log.sentAt ? new Date(log.sentAt).toLocaleString("en-KE", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {/* pagination footer */}
                <PaginationBar
                  page={emailLogsSafePage}
                  pages={emailLogsTotalPages}
                  total={filteredEmailLogs.length}
                  pageSize={EMAIL_LOGS_PAGE_SIZE}
                  onPageChange={setEmailLogsPage}
                  onPageSizeChange={(n) => { setEmailLogsPageSize(n); setEmailLogsPage(1); }}
                  label="email logs"
                />
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  const renderSmsConfiguration = () => (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden border border-slate-200 bg-white shadow-sm">
      <ListToolbar>
        <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">Total: {smsSummary.total}</span>
        <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">Enabled: {smsSummary.active}</span>
        <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">Configured: {smsSummary.configured}</span>
        <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">Default: {smsSummary.defaults}</span>
        <ListToolbar.Divider />
        <ListToolbar.Input
          value={smsProfileSearch}
          onChange={(e) => setSmsProfileSearch(e.target.value)}
          placeholder="Search SMS profiles…"
          width="w-48"
        />
        <div className="flex-1" />
        <ListToolbar.Button icon={FaPlus} onClick={beginCreateSmsProfile} variant="primary">
          Add Configuration
        </ListToolbar.Button>
      </ListToolbar>

      <MilikTable
        columns={[
          { label: "#", width: "32px" },
          { label: "Name" },
          { label: "Provider" },
          { label: "Sender ID" },
          { label: "Country", align: "center", width: "90px" },
          { label: "Status", align: "center", width: "130px" },
        ]}
        rows={filteredSmsProfiles}
        rowKey="_id"
        onRowClick={(profile) => beginEditSmsProfile(profile)}
        renderRow={(profile, idx) => {
          const status = buildSmsStatus(profile);
          const theme = statusTheme[status.code] || statusTheme.not_configured;
          const providerLabel = smsProviderOptions.find((o) => o.value === profile.provider)?.label || profile.provider;
          return (
            <>
              <td className="border-r border-gray-100 px-3 py-1.5 font-semibold text-slate-500">{idx + 1}</td>
              <td className="border-r border-gray-100 px-3 py-1.5 normal-case">
                <span className="font-semibold text-slate-900">{profile.name}</span>
                {profile.isDefault && <span className="ml-1.5 border border-blue-200 bg-blue-50 px-1.5 py-0.5 text-[9px] font-bold text-blue-700">Default</span>}
                {profile.useSandbox && <span className="ml-1.5 border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[9px] font-bold text-amber-700">Sandbox</span>}
              </td>
              <td className="border-r border-gray-100 px-3 py-1.5 normal-case text-slate-700">{providerLabel}</td>
              <td className="border-r border-gray-100 px-3 py-1.5 normal-case text-slate-700">{profile.senderId || <span className="text-slate-400">—</span>}</td>
              <td className="border-r border-gray-100 px-3 py-1.5 text-center normal-case text-slate-600">{profile.defaultCountryCode || "+254"}</td>
              <td className="px-3 py-1.5 text-center normal-case">
                <span className={`inline-flex items-center gap-1 border px-2 py-0.5 text-[10px] font-bold ${theme.badge}`}>
                  {status.label}
                </span>
              </td>
            </>
          );
        }}
        renderActions={(profile) => (
          <div className="flex items-center justify-end gap-0.5">
            <button title="Edit" onClick={() => beginEditSmsProfile(profile)} className="p-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900"><FaPen size={12} /></button>
            <button
              title={profile.enabled ? "Disable" : "Enable"}
              onClick={() => handleQuickSmsProfileUpdate(profile, { enabled: !profile.enabled, isDefault: profile.enabled ? false : profile.isDefault }, profile.enabled ? "SMS profile disabled" : "SMS profile enabled")}
              className={`p-1 ${profile.enabled ? "text-red-600 hover:bg-red-50" : "text-emerald-600 hover:bg-emerald-50"}`}
            >
              <FaPowerOff size={12} />
            </button>
            <button title="Set as default" onClick={() => handleQuickSmsProfileUpdate(profile, { isDefault: true, enabled: true }, "SMS profile set as default")} className="p-1 text-blue-600 hover:bg-blue-50"><FaCheckCircle size={12} /></button>
            <button title="Delete" onClick={() => handleDeleteSmsProfile(profile)} className="p-1 text-red-600 hover:bg-red-50"><FaTrashAlt size={12} /></button>
          </div>
        )}
        empty='No SMS configuration added yet — click "Add Configuration" to get started.'
      />
    </div>
  );

  const renderSmsTemplatesTab = () => {
    const { moduleVisibleTemplates, filteredTemplates, enabledCount, autoCount } = smsTemplatesMemo;

    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden border border-slate-200 bg-white shadow-sm">
        <ListToolbar>
          <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">Total: {moduleVisibleTemplates.length}</span>
          <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">Enabled: {enabledCount}</span>
          <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">Automatic: {autoCount}</span>
          <ListToolbar.Divider />
          <ListToolbar.Input
            value={smsTemplateSearch}
            onChange={(e) => setSmsTemplateSearch(e.target.value)}
            placeholder="Search templates…"
            width="w-48"
          />
          <AppSelect
            value={smsTemplateRecipientFilter}
            onChange={(v) => setSmsTemplateRecipientFilter(v ?? "all")}
            options={[
              ...(hasPM ? [{ value: "tenant", label: "Tenant" }, { value: "landlord", label: "Landlord" }] : []),
              ...(hasCW ? [{ value: "carwash_customer", label: "Customer" }] : []),
              ...(hasHR ? [{ value: "employee", label: "Employee" }] : []),
              ...(hasSale ? [{ value: "sale_buyer", label: "Buyer" }, { value: "sale_agent", label: "Agent" }] : []),
              ...(hasInventory ? [{ value: "supplier", label: "Supplier" }] : []),
              ...(!hasPM && !hasCW && !hasHR && !hasSale && !hasInventory ? [{ value: "internal", label: "Internal" }] : []),
            ]}
            placeholder="All Recipients"
            clearable
            size="sm"
          />
          <AppSelect
            value={smsTemplateStatusFilter}
            onChange={(v) => setSmsTemplateStatusFilter(v ?? "all")}
            options={[
              { value: "enabled", label: "Enabled" },
              { value: "disabled", label: "Disabled" },
            ]}
            placeholder="All Status"
            clearable
            size="sm"
          />
          <AppSelect
            value={smsTemplatesModeFilter}
            onChange={(v) => setSmsTemplatesModeFilter(v ?? "all")}
            options={[
              { value: "manual", label: "Manual" },
              { value: "automatic", label: "Automatic" },
            ]}
            placeholder="All Modes"
            clearable
            size="sm"
          />
          <div className="flex-1" />
          <ListToolbar.Button icon={FaSyncAlt} onClick={handleResetSmsTemplates} variant="outline">
            Reset Defaults
          </ListToolbar.Button>
        </ListToolbar>

        <MilikTable
          columns={[
            { label: "#", width: "32px" },
            { label: "Template" },
            { label: "Recipient", align: "center", width: "100px" },
            { label: "Status", align: "center", width: "90px" },
            { label: "Mode", align: "center", width: "80px" },
            { label: "Chars / SMS", align: "center", width: "90px" },
            { label: "Message Preview & Placeholders" },
          ]}
          rows={filteredTemplates}
          rowKey="_id"
          onRowClick={(template) => openSmsTemplateEditor(template)}
          renderRow={(template, idx) => {
            const smsInfo = countSmsInfo(template.messageBody || "");
            return (
              <>
                <td className="border-r border-gray-100 px-3 py-1.5 font-semibold text-slate-500">{idx + 1}</td>
                <td className="border-r border-gray-100 px-3 py-1.5 normal-case">
                  <span className="font-semibold text-slate-900">{template.name}</span>
                  <div className="mt-0.5 text-[10px] text-slate-500">{template.description}</div>
                  <div className="mt-0.5 text-[10px] text-slate-400">Profile: {template.usesDefaultProfile ? "Company default" : (template.profileName || "Specific profile")}</div>
                </td>
                <td className="border-r border-gray-100 px-3 py-1.5 text-center normal-case">
                  <span className="inline-flex items-center gap-1 border border-violet-200 bg-violet-50 px-2 py-0.5 text-[10px] font-bold text-violet-700">
                    {smsRecipientLabels[template.recipientType] || template.recipientType}
                  </span>
                </td>
                <td className="border-r border-gray-100 px-3 py-1.5 text-center normal-case">
                  <span className={`inline-flex items-center gap-1 border px-2 py-0.5 text-[10px] font-bold ${template.enabled ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-slate-200 bg-slate-50 text-slate-500"}`}>
                    {template.enabled ? "Enabled" : "Disabled"}
                  </span>
                </td>
                <td className="border-r border-gray-100 px-3 py-1.5 text-center normal-case">
                  <span className={`inline-flex items-center gap-1 border px-2 py-0.5 text-[10px] font-bold ${template.sendMode === "automatic" ? "border-blue-200 bg-blue-50 text-blue-700" : "border-amber-200 bg-amber-50 text-amber-700"}`}>
                    {template.sendMode === "automatic" ? "Auto" : "Manual"}
                  </span>
                </td>
                <td className="border-r border-gray-100 px-3 py-1.5 text-center normal-case">
                  <div className={`font-semibold ${smsInfo.segments > 1 ? "text-amber-700" : "text-slate-800"}`}>{smsInfo.chars} ch</div>
                  <div className="text-[10px] text-slate-400">{smsInfo.segments} SMS · {smsInfo.encoding}</div>
                </td>
                <td className="px-3 py-1.5 normal-case">
                  <div className="font-mono text-[11px] leading-relaxed text-slate-700 line-clamp-2">
                    {renderMessageWithPlaceholders(template.messageBody)}
                  </div>
                  {Array.isArray(template.placeholders) && template.placeholders.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {template.placeholders.slice(0, 7).map((p) => (
                        <span key={p} className="border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[9px] font-bold text-emerald-700">{`{${p}}`}</span>
                      ))}
                      {template.placeholders.length > 7 && (
                        <span className="border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[9px] font-semibold text-slate-500">+{template.placeholders.length - 7} more</span>
                      )}
                    </div>
                  )}
                </td>
              </>
            );
          }}
          renderActions={(template) => (
            <div className="flex items-center justify-end gap-0.5">
              <button title="Edit" onClick={() => openSmsTemplateEditor(template)} className="p-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900"><FaPen size={12} /></button>
              <button
                title={template.enabled ? "Disable" : "Enable"}
                onClick={() => handleQuickSmsTemplateUpdate(template, { enabled: !template.enabled }, template.enabled ? "Template disabled" : "Template enabled")}
                className={`p-1 ${template.enabled ? "text-red-600 hover:bg-red-50" : "text-emerald-600 hover:bg-emerald-50"}`}
              >
                <FaPowerOff size={12} />
              </button>
            </div>
          )}
          empty="No templates match the current filters."
        />
      </div>
    );
  };

  const renderEmailTemplatesTab = () => {
    const { moduleVisibleTemplates, filteredTemplates, enabledCount, autoCount } = emailTemplatesMemo;

    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden border border-slate-200 bg-white shadow-sm">
        <ListToolbar>
          <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">Total: {moduleVisibleTemplates.length}</span>
          <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">Enabled: {enabledCount}</span>
          <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">Automatic: {autoCount}</span>
          <ListToolbar.Divider />
          <ListToolbar.Input
            value={emailTemplateSearch}
            onChange={(e) => setEmailTemplateSearch(e.target.value)}
            placeholder="Search templates…"
            width="w-48"
          />
          <AppSelect
            value={emailTemplateRecipientFilter}
            onChange={(v) => setEmailTemplateRecipientFilter(v ?? "all")}
            options={[
              ...(hasPM ? [{ value: "tenant", label: "Tenant" }, { value: "landlord", label: "Landlord" }] : []),
              ...(hasHR ? [{ value: "employee", label: "Employee" }] : []),
              ...(hasSale ? [{ value: "sale_buyer", label: "Buyer" }, { value: "sale_agent", label: "Agent" }] : []),
              ...(hasInventory ? [{ value: "supplier", label: "Supplier" }] : []),
            ]}
            placeholder="All Recipients"
            clearable
            size="sm"
          />
          <AppSelect
            value={emailTemplateStatusFilter}
            onChange={(v) => setEmailTemplateStatusFilter(v ?? "all")}
            options={[
              { value: "enabled", label: "Enabled" },
              { value: "disabled", label: "Disabled" },
            ]}
            placeholder="All Status"
            clearable
            size="sm"
          />
          <AppSelect
            value={emailTemplatesModeFilter}
            onChange={(v) => setEmailTemplatesModeFilter(v ?? "all")}
            options={[
              { value: "manual", label: "Manual" },
              { value: "automatic", label: "Automatic" },
            ]}
            placeholder="All Modes"
            clearable
            size="sm"
          />
          <div className="flex-1" />
          <ListToolbar.Button icon={FaSyncAlt} onClick={handleResetEmailTemplates} variant="outline">
            Reset Defaults
          </ListToolbar.Button>
        </ListToolbar>

        <MilikTable
          columns={[
            { label: "#", width: "32px" },
            { label: "Template" },
            { label: "Recipient", align: "center", width: "100px" },
            { label: "Status", align: "center", width: "90px" },
            { label: "Mode", align: "center", width: "80px" },
            { label: "Subject & Body Preview" },
          ]}
          rows={filteredTemplates}
          rowKey="_id"
          onRowClick={(template) => openEmailTemplateEditor(template)}
          renderRow={(template, idx) => (
            <>
              <td className="border-r border-gray-100 px-3 py-1.5 font-semibold text-slate-500">{idx + 1}</td>
              <td className="border-r border-gray-100 px-3 py-1.5 normal-case">
                <span className="font-semibold text-slate-900">{template.name}</span>
                <div className="mt-0.5 text-[10px] text-slate-500">{template.description}</div>
                <div className="mt-0.5 text-[10px] text-slate-400">Profile: {template.usesDefaultProfile ? "Company default" : (template.profileName || "Specific profile")}</div>
              </td>
              <td className="border-r border-gray-100 px-3 py-1.5 text-center normal-case">
                <span className="inline-flex items-center gap-1 border border-violet-200 bg-violet-50 px-2 py-0.5 text-[10px] font-bold text-violet-700">
                  {emailRecipientLabels[template.recipientType] || template.recipientType}
                </span>
              </td>
              <td className="border-r border-gray-100 px-3 py-1.5 text-center normal-case">
                <span className={`inline-flex items-center gap-1 border px-2 py-0.5 text-[10px] font-bold ${template.enabled ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-slate-200 bg-slate-50 text-slate-500"}`}>
                  {template.enabled ? "Enabled" : "Disabled"}
                </span>
              </td>
              <td className="border-r border-gray-100 px-3 py-1.5 text-center normal-case">
                <span className={`inline-flex items-center gap-1 border px-2 py-0.5 text-[10px] font-bold ${template.sendMode === "automatic" ? "border-blue-200 bg-blue-50 text-blue-700" : "border-amber-200 bg-amber-50 text-amber-700"}`}>
                  {template.sendMode === "automatic" ? "Auto" : "Manual"}
                </span>
              </td>
              <td className="px-3 py-1.5 normal-case">
                <div className="font-semibold text-slate-800 truncate">{template.subject}</div>
                <div className="mt-0.5 font-mono text-[11px] leading-relaxed text-slate-700 line-clamp-2">
                  {renderMessageWithPlaceholders(template.messageBody)}
                </div>
                {Array.isArray(template.placeholders) && template.placeholders.length > 0 && (
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {template.placeholders.slice(0, 7).map((p) => (
                      <span key={p} className="border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[9px] font-bold text-emerald-700">{`{${p}}`}</span>
                    ))}
                    {template.placeholders.length > 7 && (
                      <span className="border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[9px] font-semibold text-slate-500">+{template.placeholders.length - 7} more</span>
                    )}
                  </div>
                )}
              </td>
            </>
          )}
          renderActions={(template) => (
            <div className="flex items-center justify-end gap-0.5">
              <button title="Edit" onClick={() => openEmailTemplateEditor(template)} className="p-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900"><FaPen size={12} /></button>
              <button
                title={template.enabled ? "Disable" : "Enable"}
                onClick={() => handleQuickEmailTemplateUpdate(template, { enabled: !template.enabled }, template.enabled ? "Template disabled" : "Template enabled")}
                className={`p-1 ${template.enabled ? "text-red-600 hover:bg-red-50" : "text-emerald-600 hover:bg-emerald-50"}`}
              >
                <FaPowerOff size={12} />
              </button>
            </div>
          )}
          empty="No templates match the current filters."
        />
      </div>
    );
  };

  const renderSmsTab = () => {
    const smsLogsTotalPages = Math.max(1, Math.ceil(filteredSmsLogs.length / SMS_LOGS_PAGE_SIZE));
    const smsLogsSafePage = Math.min(smsLogsPage, smsLogsTotalPages);
    const smsLogsStart = filteredSmsLogs.length === 0 ? 0 : (smsLogsSafePage - 1) * SMS_LOGS_PAGE_SIZE;
    const smsLogsEnd = smsLogsStart + SMS_LOGS_PAGE_SIZE;
    const smsLogsPaged = filteredSmsLogs.slice(smsLogsStart, smsLogsEnd);

    return (
      <div className="flex h-full min-h-0 flex-col gap-3">
        {/* Sub-tab bar */}
        <div className="shrink-0 flex flex-wrap gap-1 border border-slate-200 bg-[#EDF5F1] p-1">
          {smsNavItems.map((item) => {
            const isActive = activeSmsSection === item.key;
            return (
              <button
                key={item.key}
                onClick={() => switchSmsSection(item.key)}
                className={`inline-flex h-7 items-center gap-1.5 rounded px-3 text-xs font-bold transition ${isActive ? "bg-[#0B3B2E] text-white shadow-sm" : "text-slate-600 hover:bg-slate-100"}`}
              >
                {item.icon}
                {item.label}
              </button>
            );
          })}
        </div>

        {/* Configuration / Templates sub-views */}
        {activeSmsSection === "templates" && renderSmsTemplatesTab()}
        {activeSmsSection === "configuration" && renderSmsConfiguration()}

        {/* ── Logs sub-tabs (sent / failed / pending) ── */}
        {["sent", "failed", "pending"].includes(activeSmsSection) && (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden border border-slate-200 bg-white shadow-sm">
            {/* compact header */}
            <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-[#0B3B2E] px-3 py-2">
              <div className="flex items-center gap-2">
                {activeSmsSection === "sent" && <FaPaperPlane className="text-emerald-400 text-xs" />}
                {activeSmsSection === "failed" && <FaExclamationTriangle className="text-red-400 text-xs" />}
                {activeSmsSection === "pending" && <FaHistory className="text-slate-300 text-xs" />}
                <span className="text-xs font-bold text-white capitalize">{activeSmsSection === "pending" ? "Inbox / Pending" : activeSmsSection} SMS</span>
                <span className="rounded-full bg-white/15 px-2 py-0.5 text-[10px] font-bold text-white">{filteredSmsLogs.length}</span>
              </div>
              <div className="flex items-center gap-2">
                <div className="relative">
                  <FaSearch className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[9px] text-slate-400" />
                  <input
                    value={smsLogsSearch}
                    onChange={(e) => { setSmsLogsSearch(e.target.value); setSmsLogsPage(1); }}
                    placeholder="Search logs…"
                    className="h-7 w-44 rounded border border-slate-600 bg-[#0B3B2E] pl-7 pr-2 text-xs text-white placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-[#0B3B2E]/20"
                  />
                </div>
                <button
                  onClick={() => {
                    setSmsLogsLoading(true);
                    getSmsLogs(currentCompany._id, { channel: "sms", limit: 200, status: activeSmsSection })
                      .then((data) => setSmsLogs(Array.isArray(data) ? data : []))
                      .catch(() => setSmsLogs([]))
                      .finally(() => setSmsLogsLoading(false));
                  }}
                  className="inline-flex h-7 items-center gap-1 rounded border border-slate-600 bg-[#0B3B2E] px-2 text-xs font-bold text-white transition hover:bg-[#0A3127]"
                >
                  <FaSyncAlt className="text-[9px]" /> Refresh
                </button>
              </div>
            </div>

            {/* table body */}
            {smsLogsSpinner ? (
              <div className={`flex items-center justify-center py-12 text-sm text-slate-500 ${smsLogsSpinnerVisible ? "" : "invisible"}`}>Loading SMS logs…</div>
            ) : filteredSmsLogs.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 py-12 text-slate-400">
                <FaSms className="text-3xl opacity-30" />
                <p className="text-sm font-semibold">No {activeSmsSection} SMS found</p>
                <p className="text-xs">SMS messages sent through the system will appear here once they are logged.</p>
              </div>
            ) : (
              <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                <div className="min-h-0 flex-1 overflow-auto">
                  <table className="w-full min-w-[860px] text-xs">
                    <thead className="sticky top-0 z-10 bg-slate-100 text-slate-700">
                      <tr>
                        <th className="px-3 py-2 text-left font-bold">#</th>
                        <th className="px-3 py-2 text-left font-bold">To</th>
                        <th className="px-3 py-2 text-left font-bold">Message</th>
                        <th className="px-3 py-2 text-left font-bold">Template</th>
                        <th className="px-3 py-2 text-left font-bold">Provider</th>
                        <th className="px-3 py-2 text-left font-bold">Context</th>
                        <th className="px-3 py-2 text-center font-bold">Status</th>
                        <th className="px-3 py-2 text-right font-bold">Date</th>
                      </tr>
                      {smsLogsStale && <TableProgressBar colSpan={8} />}
                    </thead>
                    <tbody className={smsLogsStale ? STALE_BODY_CLASS : undefined}>
                      {smsLogsPaged.map((log, idx) => (
                        <tr key={log._id || idx} className="border-b border-slate-100 transition hover:bg-slate-50">
                          <td className="px-3 py-2 font-mono text-slate-400">{smsLogsStart + idx + 1}</td>
                          <td className="px-3 py-2">
                            <div className="font-semibold text-slate-900">{log.to || "—"}</div>
                            {log.recipientName ? <div className="text-[10px] text-slate-500">{log.recipientName}</div> : null}
                          </td>
                          <td className="max-w-[220px] truncate px-3 py-2 text-slate-700" title={log.body}>{log.body || "—"}</td>
                          <td className="px-3 py-2 font-mono text-slate-600">{log.templateKey || "—"}</td>
                          <td className="px-3 py-2 text-slate-700 capitalize">{log.provider || log.profileName || "—"}</td>
                          <td className="px-3 py-2 text-slate-600 capitalize">{log.contextType ? String(log.contextType).replace(/_/g, " ") : "—"}</td>
                          <td className="px-3 py-2 text-center">
                            <span className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-bold ${logStatusBadge(log.status)}`}>
                              {log.status || "—"}
                            </span>
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-right text-slate-500">
                            {log.sentAt ? new Date(log.sentAt).toLocaleString("en-KE", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {/* pagination footer */}
                <PaginationBar
                  page={smsLogsSafePage}
                  pages={smsLogsTotalPages}
                  total={filteredSmsLogs.length}
                  pageSize={SMS_LOGS_PAGE_SIZE}
                  onPageChange={setSmsLogsPage}
                  onPageSizeChange={(n) => { setSmsLogsPageSize(n); setSmsLogsPage(1); }}
                  label="SMS logs"
                />
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  const renderActivitiesTab = () => {
    const { filteredLogs, criticalCount, signedInCount, lockedCount, searchLower } = activityLogsMemo;

    const actTotalPages = Math.max(1, Math.ceil(filteredLogs.length / ACTIVITIES_PAGE_SIZE));
    const actPage = Math.min(activitiesPage, actTotalPages);
    const actSlice = filteredLogs.slice((actPage - 1) * ACTIVITIES_PAGE_SIZE, actPage * ACTIVITIES_PAGE_SIZE);

    const sesTotalPages = Math.max(1, Math.ceil(userSessions.length / SESSIONS_PAGE_SIZE));
    const sesPage = Math.min(sessionsPage, sesTotalPages);
    const sesSlice = userSessions.slice((sesPage - 1) * SESSIONS_PAGE_SIZE, sesPage * SESSIONS_PAGE_SIZE);

    const hasActivityFilters = activityCategory !== "all" || activitySeverity !== "all" || activityActor.trim() || activityDateFrom || activityDateTo || activitySearch.trim();
    const clearActivityFilters = () => {
      setActivityCategory("all"); setActivitySeverity("all"); setActivityActor("");
      setActivityDateFrom(""); setActivityDateTo(""); setActivitySearch(""); setActivitiesPage(1);
    };

    return (
      <div className="flex h-full min-h-0 flex-col gap-2">
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden border border-slate-200 bg-white shadow-sm">
          <ListToolbar>
            <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">Events: {auditLogs.length}</span>
            <span className="shrink-0 border border-rose-200 bg-rose-50 px-1.5 py-0.5 text-[10px] font-bold text-rose-700">Critical: {criticalCount}</span>
            <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">Users: {signedInCount}/{userSessions.length}</span>
            {lockedCount > 0 && (
              <span className="shrink-0 border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold text-amber-700">Locked: {lockedCount}</span>
            )}
            <ListToolbar.Divider />
            <ListToolbar.Button icon={FaHistory} onClick={() => setActivityView("activities")} variant={activityView === "activities" ? "primary" : "outline"}>Activities</ListToolbar.Button>
            <ListToolbar.Button icon={FaUsers} onClick={() => { setActivityView("sessions"); setSessionsPage(1); }} variant={activityView === "sessions" ? "primary" : "outline"}>Sessions</ListToolbar.Button>
            {activityView === "activities" && (
              <>
                <ListToolbar.Divider />
                <ListToolbar.Input
                  value={activitySearch}
                  onChange={(e) => { setActivitySearch(e.target.value); setActivitiesPage(1); }}
                  placeholder="Search events…"
                  width="w-40"
                />
                <AppSelect
                  value={activityCategory}
                  onChange={(v) => { setActivityCategory(v ?? "all"); setActivitiesPage(1); }}
                  options={[
                    { value: "auth", label: "Sign-ins" },
                    { value: "users", label: "User access" },
                    { value: "company", label: "Company setup" },
                    { value: "settings", label: "Operational settings" },
                    { value: "finance", label: "Finance & accounting" },
                    ...(hasPM ? [{ value: "property", label: "Tenants & property" }] : []),
                    ...(hasCW ? [{ value: "carwash", label: "Car wash" }] : []),
                    ...(hasHR ? [{ value: "hr", label: "HR & payroll" }] : []),
                    ...(hasSale ? [{ value: "propertySale", label: "Property sales" }] : []),
                    ...(hasInventory ? [{ value: "inventory", label: "Inventory & POS" }] : []),
                    ...(hasClients ? [{ value: "clients", label: "Client contracts" }] : []),
                  ]}
                  placeholder="All categories"
                  clearable
                  size="sm"
                />
                <AppSelect
                  value={activitySeverity}
                  onChange={(v) => { setActivitySeverity(v ?? "all"); setActivitiesPage(1); }}
                  options={[
                    { value: "critical", label: "Critical" },
                    { value: "important", label: "Important" },
                    { value: "info", label: "Info" },
                  ]}
                  placeholder="All severities"
                  clearable
                  size="sm"
                />
                <ListToolbar.Input
                  value={activityActor}
                  onChange={(e) => { setActivityActor(e.target.value); setActivitiesPage(1); }}
                  placeholder="Actor name/email…"
                  width="w-36"
                />
                <input type="date" value={activityDateFrom} onChange={(e) => { setActivityDateFrom(e.target.value); setActivitiesPage(1); }} className="h-[22px] shrink-0 border border-slate-200 bg-white px-1.5 text-[10px] focus:outline-none focus:ring-1 focus:ring-[#0B3B2E]" title="From date" />
                <span className="shrink-0 text-[10px] text-slate-400">to</span>
                <input type="date" value={activityDateTo} onChange={(e) => { setActivityDateTo(e.target.value); setActivitiesPage(1); }} className="h-[22px] shrink-0 border border-slate-200 bg-white px-1.5 text-[10px] focus:outline-none focus:ring-1 focus:ring-[#0B3B2E]" title="To date" />
                {hasActivityFilters && (
                  <ListToolbar.Button icon={FaRedoAlt} onClick={clearActivityFilters} variant="outline">Clear</ListToolbar.Button>
                )}
              </>
            )}
            <div className="flex-1" />
            {activityView === "activities" && (
              <ListToolbar.Button icon={FaFileExport} onClick={handleExportActivityLog} disabled={exportingActivity} variant="outline">
                {exportingActivity ? "Exporting…" : "Export CSV"}
              </ListToolbar.Button>
            )}
            <ListToolbar.Button icon={FaSyncAlt} onClick={() => setActivityRefreshKey((k) => k + 1)} variant="outline">Refresh</ListToolbar.Button>
          </ListToolbar>

          {activityView === "activities" ? (
            <>
              <MilikTable
                columns={[
                  { label: "#", width: "32px" },
                  { label: "When", width: "130px" },
                  { label: "Who", width: "160px" },
                  { label: "Activity" },
                  { label: "Area", align: "center", width: "100px" },
                  { label: "Target", width: "160px" },
                ]}
                rows={actSlice}
                rowKey="_id"
                loading={loadingAudit && actSlice.length === 0}
                renderRow={(log, idx) => (
                  <>
                    <td className="border-r border-gray-100 px-3 py-1.5 font-semibold text-slate-500">{(actPage - 1) * ACTIVITIES_PAGE_SIZE + idx + 1}</td>
                    <td className="border-r border-gray-100 px-3 py-1.5 whitespace-nowrap normal-case text-slate-500">{formatDateTime(log.createdAt)}</td>
                    <td className="border-r border-gray-100 px-3 py-1.5 normal-case">
                      <div className="font-semibold text-slate-900">{log.actorName || log.actorEmail || "System"}</div>
                      {log.actorEmail && log.actorName ? <div className="text-[10px] text-slate-400">{log.actorEmail}</div> : null}
                    </td>
                    <td className="border-r border-gray-100 px-3 py-1.5 normal-case">
                      <div className="font-semibold text-slate-800">{log.message}</div>
                      {log.action ? <div className="text-[10px] text-slate-400">{log.action}</div> : null}
                      {Array.isArray(log.changes) && log.changes.length > 0 && (
                        <div className="mt-0.5 text-[10px] text-slate-500">
                          {log.changes.slice(0, 3).map((c) => `${c.field}: ${c.from ?? "—"} → ${c.to ?? "—"}`).join(" · ")}
                          {log.changes.length > 3 ? ` +${log.changes.length - 3} more` : ""}
                        </div>
                      )}
                    </td>
                    <td className="border-r border-gray-100 px-3 py-1.5 text-center normal-case">
                      <span className={`inline-flex items-center gap-1 border px-2 py-0.5 text-[10px] font-bold ${log.severity === "critical" ? "border-rose-200 bg-rose-50 text-rose-700" : log.severity === "info" ? "border-slate-200 bg-slate-50 text-slate-500" : "border-blue-200 bg-blue-50 text-blue-700"}`}>
                        {log.category}
                      </span>
                    </td>
                    <td className="px-3 py-1.5 normal-case text-slate-500">{log.targetName || log.targetType || "—"}</td>
                  </>
                )}
                empty={searchLower ? "No events match your search." : "No activity has been logged yet."}
              />
              <PaginationBar page={actPage} pages={actTotalPages} total={filteredLogs.length} pageSize={ACTIVITIES_PAGE_SIZE} onPageChange={setActivitiesPage} onPageSizeChange={(n) => { setActivitiesPageSize(n); setActivitiesPage(1); }} label="events" />
            </>
          ) : (
            <>
              <MilikTable
                columns={[
                  { label: "#", width: "32px" },
                  { label: "User" },
                  { label: "Role", width: "140px" },
                  { label: "Last Sign-In", width: "160px" },
                  { label: "Status", align: "center", width: "100px" },
                ]}
                rows={sesSlice}
                rowKey="_id"
                loading={loadingAudit && sesSlice.length === 0}
                renderRow={(user, idx) => {
                  const status = getSessionStatus(user);
                  const name = `${user.surname || ""} ${user.otherNames || ""}`.trim() || user.email || "User";
                  return (
                    <>
                      <td className="border-r border-gray-100 px-3 py-1.5 font-semibold text-slate-500">{(sesPage - 1) * SESSIONS_PAGE_SIZE + idx + 1}</td>
                      <td className="border-r border-gray-100 px-3 py-1.5 normal-case">
                        <div className="font-semibold text-slate-900">{name}</div>
                        <div className="text-[10px] text-slate-400">{user.email}</div>
                      </td>
                      <td className="border-r border-gray-100 px-3 py-1.5 normal-case text-slate-600">{user.adminAccess ? "Company Admin" : (user.setupAccess || user.companySetupAccess) ? "Setup Admin" : user.profile || "User"}</td>
                      <td className="border-r border-gray-100 px-3 py-1.5 normal-case text-slate-500">{user.lastLogin ? formatDateTime(user.lastLogin) : "Never"}</td>
                      <td className="px-3 py-1.5 text-center normal-case">
                        <span className={`inline-flex items-center gap-1 border px-2 py-0.5 text-[10px] font-bold ${status.className}`}>{status.label}</span>
                      </td>
                    </>
                  );
                }}
                empty="No users found for this company."
              />
              <PaginationBar page={sesPage} pages={sesTotalPages} total={userSessions.length} pageSize={SESSIONS_PAGE_SIZE} onPageChange={setSessionsPage} onPageSizeChange={(n) => { setSessionsPageSize(n); setSessionsPage(1); }} label="users" />
            </>
          )}
        </div>
      </div>
    );
  };

  const renderTab = () => {
    switch (activeTab) {
      case "details":
        return renderDetailsTab();
      case "structure":
        return renderStructureTab();
      case "payments":
        return renderPaymentsTab();
      case "email":
        return renderEmailTab();
      case "sms":
        return renderSmsTab();
      case "activities":
        return renderActivitiesTab();
      default:
        return (
          <Card title="Coming Soon" subtitle="This tab is preserved and ready for the next implementation pass.">
            <div className="text-sm text-slate-700">This section is ready for wiring. The current pass focused on the live company details flow and the multi-Paybill payment configuration foundation.</div>
          </Card>
        );
    }
  };

  return (
    <DashboardLayout lockContentScroll>
      <div className="flex h-full flex-col overflow-hidden bg-slate-50">

        {/* ── Slim info strip ── */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-2">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-[13px] font-black text-slate-900 leading-tight">{company?.companyName || "—"}</h1>
            <span className="text-slate-300">·</span>
            <div className="flex flex-wrap items-center gap-1.5">
              {hasPM && (
                <span className="inline-flex items-center gap-1 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">
                  <FaBuilding size={8} className="text-slate-400" />
                  {companyOperatingModeOptions.find((o) => o.value === normalizeCompanyOperatingMode(company.companyMode))?.label || "Property Manager"}
                </span>
              )}
              <span className="inline-flex items-center gap-1 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">
                <FaServer size={8} className="text-slate-400" />
                {Object.values(normalizeCompanyModules(company.modules || {})).filter(Boolean).length} modules
              </span>
              <span className={`inline-flex items-center gap-1 border px-1.5 py-0.5 text-[10px] font-bold ${paymentSummary.active > 0 ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-slate-200 bg-white text-slate-700"}`}>
                <FaMoneyCheckAlt size={8} />
                {paymentSummary.active} / {paymentSummary.total} payments
              </span>
              <span className={`inline-flex items-center gap-1 border px-1.5 py-0.5 text-[10px] font-bold ${emailSummary.active > 0 ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-slate-200 bg-white text-slate-700"}`}>
                <FaEnvelope size={8} />
                {emailSummary.active} / {emailSummary.total} email
              </span>
              {hasPM && (
                <span className={`inline-flex items-center gap-1 border px-1.5 py-0.5 text-[10px] font-bold ${taxSetupSummary.enabled ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-amber-200 bg-amber-50 text-amber-700"}`}>
                  <FaShieldAlt size={8} />
                  Tax {taxSetupSummary.enabled ? "enabled" : "disabled"}
                </span>
              )}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button type="button" onClick={handleRefreshSetup} disabled={isRefreshing}
              className="inline-flex h-7 items-center gap-1.5 border border-slate-200 bg-white px-2.5 text-[10px] font-bold text-slate-700 hover:bg-slate-50 transition disabled:opacity-60">
              <FaSyncAlt size={9} className={isRefreshing ? "animate-spin" : ""} />
              {isRefreshing ? "Refreshing…" : "Refresh"}
            </button>
            <button type="button" onClick={() => navigate('/settings')}
              className="inline-flex h-7 items-center gap-1.5 border border-[#0B3B2E] bg-[#0B3B2E] px-2.5 text-[10px] font-bold text-white hover:bg-[#0A3127] transition">
              Operational Settings <FaArrowRight size={9} />
            </button>
          </div>
        </div>

        {/* ── Full-page dashboard content ── */}
        <div className="flex-1 overflow-auto p-4">
          {renderTab()}
        </div>
      </div>

      <Modal
        open={smsConfigModalOpen}
        onClose={closeSmsConfigModal}
        title={selectedSmsProfileId === SMS_DRAFT_ID ? "New SMS Configuration" : "SMS Configuration Details"}
        subtitle=""
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <button className="border border-slate-300 bg-white px-4 py-2 text-[11px] font-bold text-slate-700 hover:bg-slate-50" onClick={resetSmsEditor}>
              Reset
            </button>
            <button className="border border-slate-300 bg-white px-4 py-2 text-[11px] font-bold text-slate-700 hover:bg-slate-50" onClick={closeSmsConfigModal}>
              Cancel
            </button>
            <button disabled={savingSmsProfiles} onClick={handleSaveSmsProfile} className="inline-flex items-center gap-2 bg-[#FF8C00] px-4 py-2 text-[11px] font-bold text-white hover:bg-[#E67E00] disabled:opacity-50">
              <FaSave /> {savingSmsProfiles ? "Saving..." : selectedSmsProfileId === SMS_DRAFT_ID ? "Save Configuration" : "Update Configuration"}
            </button>
          </div>
        }
      >
        {/* ── Profile name + activation ── */}
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          <div className="lg:col-span-2">
            <label className="text-xs font-bold text-slate-700">Configuration Name<Required /></label>
            <Input value={smsForm.name} onChange={(e) => setSmsForm((prev) => ({ ...prev, name: e.target.value }))} placeholder="e.g. Main Tenant SMS" />
          </div>
          <ToggleRow
            checked={smsForm.enabled}
            onChange={(e) => setSmsForm((prev) => ({ ...prev, enabled: e.target.checked, isDefault: e.target.checked ? prev.isDefault : false }))}
            title="Enable this profile"
            description="Make this profile available for SMS sending."
          />
          <ToggleRow
            checked={smsForm.isDefault}
            onChange={(e) => setSmsForm((prev) => ({ ...prev, isDefault: e.target.checked, enabled: e.target.checked ? true : prev.enabled }))}
            title="Set as default"
            description="Templates with no specific profile assigned will use this one."
          />
        </div>

        {/* ── Provider selection cards ── */}
        <div className="mt-5">
          <label className="text-xs font-bold text-slate-700">SMS Provider</label>
          <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
            {smsProviderOptions.map((opt) => {
              const active = smsForm.provider === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setSmsForm((prev) => ({ ...prev, provider: opt.value }))}
                  className={`flex flex-col items-start gap-1 border-2 p-3 text-left transition-all ${
                    active
                      ? `${opt.color} shadow-sm ring-2 ring-offset-1 ring-current`
                      : "border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50"
                  }`}
                >
                  <div className="flex w-full items-center justify-between">
                    <span className={`h-2 w-2 rounded-full ${active ? opt.dot : "bg-slate-300"}`} />
                    {active && <span className="text-[8px] font-bold uppercase tracking-widest opacity-70">Selected</span>}
                  </div>
                  <div className="text-[11px] font-bold leading-tight">{opt.label}</div>
                  <div className="text-[9px] leading-tight opacity-70">{opt.tagline}</div>
                </button>
              );
            })}
          </div>
        </div>

        {/* ── Credentials ── */}
        {(() => {
          const fields = smsProviderFields[smsForm.provider] || smsProviderFields.generic;
          const hints   = smsProviderHints[smsForm.provider]  || smsProviderHints.generic;
          return (
            <div className="mt-5 space-y-4">
              <div className="border-t border-slate-100 pt-4">
                <p className="mb-3 text-[10px] font-bold uppercase tracking-widest text-slate-400">Credentials</p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {/* Sender ID — always shown */}
                  <div>
                    <label className="text-xs font-bold text-slate-700">Sender ID / Shortcode<Required /></label>
                    <Input value={smsForm.senderId} onChange={(e) => setSmsForm((prev) => ({ ...prev, senderId: e.target.value }))} placeholder="e.g. MILIK" />
                    <p className="mt-1 text-[10px] text-slate-400">Alphanumeric sender name or shortcode registered with your provider.</p>
                  </div>

                  {/* Country code — always shown */}
                  <div>
                    <label className="text-xs font-bold text-slate-700">Default Country Code</label>
                    <Input value={smsForm.defaultCountryCode} onChange={(e) => setSmsForm((prev) => ({ ...prev, defaultCountryCode: e.target.value }))} placeholder="+254" />
                    <p className="mt-1 text-[10px] text-slate-400">Normalises local numbers — 0712345678 → +254712345678.</p>
                  </div>

                  {/* Username — conditional */}
                  {fields.username && (
                    <div>
                      <label className="text-xs font-bold text-slate-700">
                        {smsForm.provider === "twilio" ? "Account SID" : "Account Username"}<Required />
                      </label>
                      <Input
                        value={smsForm.accountUsername}
                        onChange={(e) => setSmsForm((prev) => ({ ...prev, accountUsername: e.target.value }))}
                        placeholder={hints.username}
                      />
                      <p className="mt-1 text-[10px] text-slate-400">{hints.username}</p>
                    </div>
                  )}

                  {/* API Key — always shown */}
                  <div>
                    <label className="text-xs font-bold text-slate-700">
                      {smsForm.provider === "twilio" ? "Auth Token" : "API Key"}<Required />
                    </label>
                    <Input
                      type="password"
                      value={smsForm.apiKey}
                      onChange={(e) => setSmsForm((prev) => ({ ...prev, apiKey: e.target.value }))}
                      placeholder={smsForm.hasApiKey ? "Leave blank to keep existing key" : hints.apiKey}
                    />
                    <p className="mt-1 text-[10px] text-slate-400">
                      {smsForm.hasApiKey ? (smsForm.apiKeyMasked || "Saved — masked for security") : hints.apiKey}
                    </p>
                  </div>

                  {/* API Secret — conditional */}
                  {fields.apiSecret && (
                    <div>
                      <label className="text-xs font-bold text-slate-700">API Secret / Token</label>
                      <Input
                        type="password"
                        value={smsForm.apiSecret}
                        onChange={(e) => setSmsForm((prev) => ({ ...prev, apiSecret: e.target.value }))}
                        placeholder={smsForm.hasApiSecret ? "Leave blank to keep existing secret" : "Optional"}
                      />
                      <p className="mt-1 text-[10px] text-slate-400">
                        {smsForm.hasApiSecret ? (smsForm.apiSecretMasked || "Saved — masked for security") : (hints.apiSecret || "Leave blank if not required.")}
                      </p>
                    </div>
                  )}

                  {/* Callback URL — conditional */}
                  {fields.callback && (
                    <div className="sm:col-span-2">
                      <label className="text-xs font-bold text-slate-700">Endpoint / Callback URL</label>
                      <Input
                        value={smsForm.callbackUrl}
                        onChange={(e) => setSmsForm((prev) => ({ ...prev, callbackUrl: e.target.value }))}
                        placeholder={hints.callback || "https://provider.example.com/api/sms/send"}
                      />
                      <p className="mt-1 text-[10px] text-slate-400">{hints.callback}</p>
                    </div>
                  )}
                </div>
              </div>

              {/* Sandbox toggle — AT only */}
              {fields.sandbox && (
                <div className="border border-amber-200 bg-amber-50 p-3">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <p className="text-xs font-bold text-amber-800">Sandbox / Test Mode</p>
                      <p className="mt-0.5 text-[10px] text-amber-700">
                        Routes messages to the Africa&apos;s Talking sandbox endpoint. Use username <strong>sandbox</strong> and your sandbox API key. Turn off before going live.
                      </p>
                    </div>
                    <label className="relative mt-0.5 flex-shrink-0 cursor-pointer">
                      <input
                        type="checkbox"
                        className="peer sr-only"
                        checked={smsForm.useSandbox}
                        onChange={(e) => setSmsForm((prev) => ({ ...prev, useSandbox: e.target.checked }))}
                      />
                      <div className="h-5 w-9 rounded-full bg-slate-200 transition-colors peer-checked:bg-amber-500" />
                      <div className="absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform peer-checked:translate-x-4" />
                    </label>
                  </div>
                  {smsForm.useSandbox && (
                    <p className="mt-2 text-[10px] font-semibold text-amber-700">
                      ⚠️ Sandbox active — messages will NOT be delivered to real phones.
                    </p>
                  )}
                </div>
              )}
            </div>
          );
        })()}
      </Modal>

      <Modal
        open={smsTemplateModalOpen}
        onClose={closeSmsTemplateModal}
        title={smsTemplateForm?.name || "SMS Template"}
        subtitle={smsTemplateForm?.description || "Adjust the message text, send mode and SMS profile for this operation."}
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <button className="border border-slate-300 bg-white px-4 py-2 text-[11px] font-bold text-slate-700 hover:bg-slate-50" onClick={closeSmsTemplateModal}>
              Cancel
            </button>
            <button
              disabled={savingSmsTemplates}
              onClick={handleSaveSmsTemplate}
              className="inline-flex items-center gap-2 bg-[#0B3B2E] px-4 py-2 text-[11px] font-bold text-white hover:bg-[#0A3127] disabled:opacity-50"
            >
              <FaSave /> {savingSmsTemplates ? "Saving…" : "Save Template"}
            </button>
          </div>
        }
      >
        {smsTemplateForm ? (() => {
          const smsInfo = countSmsInfo(smsTemplateForm.messageBody || "");
          return (
            <div className="space-y-5">
              {/* meta row */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Recipient</label>
                  <div className="mt-1.5 border border-slate-200 bg-slate-50 px-3 py-2.5 text-[11px] font-semibold text-slate-800">
                    {smsRecipientLabels[smsTemplateForm.recipientType] || smsTemplateForm.recipientType}
                  </div>
                </div>
                <div>
                  <label className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Send Mode</label>
                  <AppSelect
                    value={smsTemplateForm.sendMode}
                    onChange={(v) => setSmsTemplateForm((prev) => ({ ...prev, sendMode: v ?? "" }))}
                    options={[{ value:"manual", label:"Manual" }, { value:"automatic", label:"Automatic" }]}
                    size="md"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold uppercase tracking-wide text-slate-500">SMS Profile</label>
                  <AppSelect
                    value={smsTemplateForm.profileId}
                    onChange={(v) => setSmsTemplateForm((prev) => ({ ...prev, profileId: v ?? "" }))}
                    options={smsProfiles.map((profile) => ({ value: profile._id, label: profile.name + (profile.enabled ? "" : " (disabled)") }))}
                    placeholder="Company default"
                    clearable
                    searchable
                    size="md"
                  />
                </div>
              </div>

              <ToggleRow
                checked={smsTemplateForm.enabled}
                onChange={(e) => setSmsTemplateForm((prev) => ({ ...prev, enabled: e.target.checked }))}
                title="Enable this SMS template"
                description="Keep the template available for this company. Disable it when that operation should never trigger SMS."
              />

              {/* message body */}
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Message Body</label>
                  <div className="flex items-center gap-2 text-[11px]">
                    <span className={`font-semibold ${smsInfo.segments > 1 ? "text-amber-600" : "text-slate-400"}`}>
                      {smsInfo.chars} ch · {smsInfo.segments} SMS · {smsInfo.encoding}
                    </span>
                    <span className="text-slate-400">{smsInfo.remaining} remaining</span>
                  </div>
                </div>
                <textarea
                  ref={smsBodyRef}
                  value={smsTemplateForm.messageBody}
                  onChange={(e) => setSmsTemplateForm((prev) => ({ ...prev, messageBody: e.target.value }))}
                  rows={5}
                  className="w-full resize-none border border-slate-300 bg-white px-3 py-2.5 font-mono text-[12px] text-slate-800 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20"
                  placeholder="Write the SMS message here. Click any placeholder below to insert it at the cursor."
                />
              </div>

              {/* clickable placeholders */}
              {smsTemplateForm.placeholders.length > 0 && (
                <div className="border border-slate-200 bg-slate-50 p-4">
                  <div className="mb-1 flex items-center justify-between">
                    <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Available Placeholders</span>
                    <span className="text-[10px] text-slate-400">Click to insert at cursor</span>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {smsTemplateForm.placeholders.map((placeholder) => (
                      <button
                        key={placeholder}
                        type="button"
                        onClick={() => insertPlaceholderAtCursor(placeholder)}
                        title={`Insert {${placeholder}}`}
                        className="rounded-full border border-emerald-200 bg-white px-3 py-1 text-[11px] font-bold text-emerald-700 transition hover:border-[#0B3B2E] hover:bg-[#0B3B2E] hover:text-white"
                      >
                        {`{${placeholder}}`}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          );
        })() : null}
      </Modal>

      <Modal
        open={emailTemplateModalOpen}
        onClose={closeEmailTemplateModal}
        title={emailTemplateForm?.name || "Email Template"}
        subtitle={emailTemplateForm?.description || "Adjust the subject, body, send mode and email profile for this operation."}
        size="wide"
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <button className="border border-slate-300 bg-white px-4 py-2 text-[11px] font-bold text-slate-700 hover:bg-slate-50" onClick={closeEmailTemplateModal}>
              Cancel
            </button>
            <button
              disabled={savingEmailTemplates}
              onClick={handleSaveEmailTemplate}
              className="inline-flex items-center gap-2 bg-[#0B3B2E] px-4 py-2 text-[11px] font-bold text-white hover:bg-[#0A3127] disabled:opacity-50"
            >
              <FaSave /> {savingEmailTemplates ? "Saving…" : "Save Template"}
            </button>
          </div>
        }
      >
        {emailTemplateForm ? (
          <div className="space-y-5">
            {/* meta row */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Recipient</label>
                <div className="mt-1.5 border border-slate-200 bg-slate-50 px-3 py-2.5 text-[11px] font-semibold text-slate-800">
                  {emailRecipientLabels[emailTemplateForm.recipientType] || emailTemplateForm.recipientType}
                </div>
              </div>
              <div>
                <label className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Send Mode</label>
                <AppSelect
                  value={emailTemplateForm.sendMode}
                  onChange={(v) => setEmailTemplateForm((prev) => ({ ...prev, sendMode: v ?? "" }))}
                  options={[{ value:"manual", label:"Manual" }, { value:"automatic", label:"Automatic" }]}
                  size="md"
                />
              </div>
              <div>
                <label className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Email Profile</label>
                <AppSelect
                  value={emailTemplateForm.profileId}
                  onChange={(v) => setEmailTemplateForm((prev) => ({ ...prev, profileId: v ?? "" }))}
                  options={emailProfiles.map((profile) => ({ value: profile._id, label: profile.name + (profile.enabled ? "" : " (disabled)") }))}
                  placeholder="Company default"
                  clearable
                  searchable
                  size="md"
                />
              </div>
            </div>

            <ToggleRow
              checked={emailTemplateForm.enabled}
              onChange={(e) => setEmailTemplateForm((prev) => ({ ...prev, enabled: e.target.checked }))}
              title="Enable this email template"
              description="Keep the template available for this company. Disable it when that operation should never trigger an email."
            />

            {/* subject */}
            <div>
              <label className="mb-1.5 block text-[11px] font-bold uppercase tracking-wide text-slate-500">Subject</label>
              <input
                value={emailTemplateForm.subject}
                onChange={(e) => setEmailTemplateForm((prev) => ({ ...prev, subject: e.target.value }))}
                className="h-9 w-full border border-slate-300 bg-white px-3 text-[12px] text-slate-800 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20"
                placeholder="Email subject line. Click any placeholder below to insert it at the cursor in the body."
              />
            </div>

            {/* message body */}
            <div>
              <label className="mb-1.5 block text-[11px] font-bold uppercase tracking-wide text-slate-500">Message Body</label>
              <textarea
                ref={emailBodyRef}
                value={emailTemplateForm.messageBody}
                onChange={(e) => setEmailTemplateForm((prev) => ({ ...prev, messageBody: e.target.value }))}
                rows={8}
                className="w-full resize-none border border-slate-300 bg-white px-3 py-2.5 font-mono text-[12px] text-slate-800 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20"
                placeholder="Write the email body here. Click any placeholder below to insert it at the cursor."
              />
            </div>

            {/* clickable placeholders */}
            {emailTemplateForm.placeholders.length > 0 && (
              <div className="border border-slate-200 bg-slate-50 p-4">
                <div className="mb-1 flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Available Placeholders</span>
                  <span className="text-[10px] text-slate-400">Click to insert at cursor</span>
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  {emailTemplateForm.placeholders.map((placeholder) => (
                    <button
                      key={placeholder}
                      type="button"
                      onClick={() => insertEmailPlaceholderAtCursor(placeholder)}
                      title={`Insert {${placeholder}}`}
                      className="rounded-full border border-emerald-200 bg-white px-3 py-1 text-[11px] font-bold text-emerald-700 transition hover:border-[#0B3B2E] hover:bg-[#0B3B2E] hover:text-white"
                    >
                      {`{${placeholder}}`}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : null}
      </Modal>

      {/* ── Payment Config Modal ── */}
      <Modal
        open={paymentModalOpen}
        onClose={() => setPaymentModalOpen(false)}
        title={selectedPaymentConfigId === PAYMENT_DRAFT_ID ? "New Paybill Configuration" : "Edit Paybill Configuration"}
        subtitle="Enter the Paybill credentials, cashbook mapping and processing rules."
        size="extraWide"
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <button className="border border-slate-300 bg-white px-4 py-2 text-[11px] font-bold text-slate-700 hover:bg-slate-50" onClick={resetPaymentEditor}>
              Reset
            </button>
            {selectedPaymentConfigId !== PAYMENT_DRAFT_ID && paymentForm.shortCode && (
              <button
                disabled={registeringUrls || savingPayments}
                onClick={handleRegisterUrls}
                className="inline-flex items-center gap-2 border border-emerald-300 bg-emerald-50 px-4 py-2 text-[11px] font-bold text-emerald-700 hover:bg-emerald-100 disabled:opacity-50"
              >
                <FaSyncAlt className={registeringUrls ? "animate-spin" : ""} />
                {registeringUrls ? "Registering..." : "Register with Safaricom"}
              </button>
            )}
            <button className="border border-slate-300 bg-white px-4 py-2 text-[11px] font-bold text-slate-700 hover:bg-slate-50" onClick={() => setPaymentModalOpen(false)}>
              Cancel
            </button>
            <button disabled={savingPayments} onClick={handleSavePaymentConfig} className="inline-flex items-center gap-2 bg-[#FF8C00] px-4 py-2 text-[11px] font-bold text-white hover:bg-[#E67E00] disabled:opacity-50">
              <FaSave /> {savingPayments ? "Saving..." : selectedPaymentConfigId === PAYMENT_DRAFT_ID ? "Save Config" : "Update Config"}
            </button>
          </div>
        }
      >
        <div className="space-y-3">
          <Section title="Basics">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
              <div className="sm:col-span-2">
                <label className="text-xs font-bold text-slate-700">Configuration Name<Required /></label>
                <Input value={paymentForm.name} onChange={(e) => setPaymentForm((prev) => ({ ...prev, name: e.target.value }))} placeholder="Example: Main Residential Paybill" />
              </div>
              <div>
                <label className="text-xs font-bold text-slate-700">Paybill Number<Required /></label>
                <Input value={paymentForm.shortCode} onChange={(e) => setPaymentForm((prev) => ({ ...prev, shortCode: e.target.value.replace(/[^\d]/g, "") }))} placeholder="Example: 522522" maxLength={7} />
              </div>
              <div>
                <label className="text-xs font-bold text-slate-700">Default Receiving Cashbook<Required /></label>
                <AppSelect
                  value={paymentForm.defaultCashbookAccountId}
                  onChange={(v) => {
                    const selected = cashbookOptions.find((item) => String(item._id) === String(v));
                    setPaymentForm((prev) => ({ ...prev, defaultCashbookAccountId: v ?? "", defaultCashbookAccountName: selected?.name || prev.defaultCashbookAccountName || "" }));
                  }}
                  options={cashbookOptions.map((account) => ({ value: account._id, label: account.name + (account.code ? ` (${account.code})` : "") }))}
                  placeholder={loadingCashbooks ? "Loading cashbooks..." : "Select receiving cashbook"}
                  searchable
                  size="md"
                  disabled={loadingCashbooks}
                />
              </div>
            </div>
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <ToggleRow
                checked={paymentForm.enabled}
                onChange={(e) => setPaymentForm((prev) => ({ ...prev, enabled: e.target.checked, isActive: e.target.checked ? prev.isActive : false }))}
                title="Enable this Paybill configuration"
                description="Turn this on when this configuration should remain available for the active company."
              />
              <ToggleRow
                checked={paymentForm.enabled && paymentForm.isActive}
                disabled={!paymentForm.enabled}
                onChange={(e) => setPaymentForm((prev) => ({ ...prev, isActive: e.target.checked }))}
                title="Mark this configuration active"
                description="Only activate after the Paybill number, credentials and receiving cashbook are complete."
              />
            </div>
          </Section>

          <Section title="API Credentials">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="text-xs font-bold text-slate-700">Consumer Key<Required /></label>
                <Input type="password" value={paymentForm.consumerKey} onChange={(e) => setPaymentForm((prev) => ({ ...prev, consumerKey: e.target.value }))} placeholder={paymentForm.hasConsumerKey ? "Leave blank to keep saved key" : "Enter consumer key"} />
                <div className="mt-1 text-[10px] text-slate-400">{paymentForm.hasConsumerKey ? `Saved: ${paymentForm.consumerKeyMasked || "Yes"}` : "No saved consumer key yet."}</div>
              </div>
              <div>
                <label className="text-xs font-bold text-slate-700">Consumer Secret<Required /></label>
                <Input type="password" value={paymentForm.consumerSecret} onChange={(e) => setPaymentForm((prev) => ({ ...prev, consumerSecret: e.target.value }))} placeholder={paymentForm.hasConsumerSecret ? "Leave blank to keep saved secret" : "Enter consumer secret"} />
                <div className="mt-1 text-[10px] text-slate-400">{paymentForm.hasConsumerSecret ? `Saved: ${paymentForm.consumerSecretMasked || "Yes"}` : "No saved consumer secret yet."}</div>
              </div>
              <div>
                <label className="text-xs font-bold text-slate-700">Passkey<Required /></label>
                <Input type="password" value={paymentForm.passkey} onChange={(e) => setPaymentForm((prev) => ({ ...prev, passkey: e.target.value }))} placeholder={paymentForm.hasPasskey ? "Leave blank to keep saved passkey" : "Enter passkey"} />
                <div className="mt-1 text-[10px] text-slate-400">{paymentForm.hasPasskey ? `Saved: ${paymentForm.passkeyMasked || "Yes"}` : "No saved passkey yet."}</div>
              </div>
            </div>
          </Section>

          <Section title="Transaction Status Query — optional, for payer phone retrieval">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="text-xs font-bold text-slate-700">Initiator Name</label>
                <Input type="text" value={paymentForm.initiatorName} onChange={(e) => setPaymentForm((prev) => ({ ...prev, initiatorName: e.target.value }))} placeholder="API operator username from Daraja portal" />
              </div>
              <div>
                <label className="text-xs font-bold text-slate-700">Initiator Password</label>
                <Input type="password" value={paymentForm.initiatorPassword} onChange={(e) => setPaymentForm((prev) => ({ ...prev, initiatorPassword: e.target.value }))} placeholder={paymentForm.hasInitiatorPassword ? "Leave blank to keep saved password" : "Operator password"} />
                <div className="mt-1 text-[10px] text-slate-400">{paymentForm.hasInitiatorPassword ? `Saved: ${paymentForm.initiatorPasswordMasked || "Yes"}` : ""}</div>
              </div>
              <div>
                <label className="text-xs font-bold text-slate-700">Security Credential <span className="font-normal text-slate-400">(alternative)</span></label>
                <Input type="password" value={paymentForm.securityCredential} onChange={(e) => setPaymentForm((prev) => ({ ...prev, securityCredential: e.target.value }))} placeholder={paymentForm.hasSecurityCredential ? "Leave blank to keep saved credential" : "Base64 RSA-encrypted password"} />
                <div className="mt-1 text-[10px] text-slate-400">{paymentForm.hasSecurityCredential ? `Saved: ${paymentForm.securityCredentialMasked || "Yes"}` : ""}</div>
              </div>
            </div>
          </Section>

          <Section title="Processing Rules">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="text-xs font-bold text-slate-700">M-Pesa Response Mode</label>
                <AppSelect
                  value={paymentForm.responseType}
                  onChange={(v) => setPaymentForm((prev) => ({ ...prev, responseType: v ?? "" }))}
                  options={[{ value:"Completed", label:"Completed" }, { value:"Cancelled", label:"Cancelled" }]}
                  size="md"
                />
              </div>
              <div>
                <label className="text-xs font-bold text-slate-700">Unmatched Payment Handling</label>
                <AppSelect
                  value={paymentForm.unmatchedPaymentMode}
                  onChange={(v) => setPaymentForm((prev) => ({ ...prev, unmatchedPaymentMode: v ?? "" }))}
                  options={[{ value:"manual_review", label:"Send to manual review" }, { value:"hold_unallocated", label:"Hold as unallocated payment" }]}
                  size="md"
                />
              </div>
              <div>
                <label className="text-xs font-bold text-slate-700">Matched Payment Processing</label>
                <AppSelect
                  value={paymentForm.postingMode}
                  onChange={(v) => setPaymentForm((prev) => ({ ...prev, postingMode: v ?? "" }))}
                  options={[{ value:"manual_review", label:"Manual review before posting" }, { value:"auto_post_matched", label:"Auto-post matched payments" }]}
                  size="md"
                />
              </div>
            </div>
          </Section>
        </div>
      </Modal>

      {/* ── Co-op B2B Config Modal ── */}
      <Modal
        open={coopModalOpen}
        onClose={() => setCoopModalOpen(false)}
        title={selectedCoopConfigId === COOP_DRAFT_ID ? "New Co-op Bank B2B Configuration" : "Edit Co-op Bank B2B Configuration"}
        subtitle="Configure the Co-operative Bank B2B integration so tenants can pay via M-Pesa using your Co-op account number."
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <button className="border border-slate-300 bg-white px-4 py-2 text-[11px] font-bold text-slate-700 hover:bg-slate-50" onClick={() => setCoopModalOpen(false)}>
              Cancel
            </button>
            <button disabled={savingCoop} onClick={handleSaveCoopConfig} className="inline-flex items-center gap-2 bg-[#FF8C00] px-4 py-2 text-[11px] font-bold text-white hover:bg-[#E67E00] disabled:opacity-50">
              <FaSave /> {savingCoop ? "Saving..." : selectedCoopConfigId === COOP_DRAFT_ID ? "Save Config" : "Update Config"}
            </button>
          </div>
        }
      >
        <div className="space-y-4">
          {/* How-it-works banner */}
          <div className="border-l-4 border-[#0B3B2E] bg-[#EDF5F1] px-3 py-2.5 text-[11px] leading-5 text-slate-700">
            <span className="font-bold">How it works:</span> Co-op Bank calls your system when a tenant makes a payment.
            Tenants pay to Paybill <span className="font-mono font-bold">{coopForm.paybillNumber || "400222"}</span> with account format{" "}
            <span className="font-mono font-bold">{coopForm.coopBankAccountNumber || "[CoopAccountNo]"}#[TenantCode]</span>.
            Co-op Bank will validate the account with your endpoint before accepting payment.
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div className="md:col-span-2">
              <label className="text-xs font-bold text-slate-700">Configuration Name<Required /></label>
              <Input value={coopForm.name} onChange={(e) => setCoopForm((p) => ({ ...p, name: e.target.value }))} placeholder="Co-op B2B Main" />
            </div>

            <div className="flex items-center justify-between gap-3 border border-slate-200 bg-slate-50/80 px-3 py-2.5 md:col-span-2">
              <div>
                <div className="text-xs font-bold text-slate-700">Enable this configuration</div>
                <div className="text-[10px] text-slate-500">Only enable after the Institution Code and credentials are confirmed with Co-op Bank.</div>
              </div>
              <label className="relative inline-flex cursor-pointer items-center">
                <input type="checkbox" className="peer sr-only" checked={Boolean(coopForm.enabled)} onChange={(e) => setCoopForm((p) => ({ ...p, enabled: e.target.checked }))} />
                <div className="peer h-5 w-9 rounded-full bg-slate-300 after:absolute after:left-[2px] after:top-[2px] after:h-4 after:w-4 after:rounded-full after:bg-white after:transition-all peer-checked:bg-[#0B3B2E] peer-checked:after:translate-x-4" />
              </label>
            </div>

            <div>
              <label className="text-xs font-bold text-slate-700">Institution Code<Required /></label>
              <Input value={coopForm.institutionCode} onChange={(e) => setCoopForm((p) => ({ ...p, institutionCode: e.target.value.replace(/\s/g,"") }))} placeholder="e.g. MILIK001" />
              <p className="mt-1 text-[10px] text-slate-400">Unique code Co-op Bank uses to route callbacks to your endpoint.</p>
            </div>

            <div>
              <label className="text-xs font-bold text-slate-700">Institution Name</label>
              <Input value={coopForm.institutionName} onChange={(e) => setCoopForm((p) => ({ ...p, institutionName: e.target.value }))} placeholder="e.g. Milik Property Systems" />
            </div>

            <div>
              <label className="text-xs font-bold text-slate-700">Connection ID<Required /></label>
              <div className="flex gap-1">
                <Input className="font-mono" value={coopForm.connectionID} onChange={(e) => setCoopForm((p) => ({ ...p, connectionID: e.target.value }))} placeholder="Given to Co-op Bank for authentication" />
                <button type="button" className={credentialButtonClass} onClick={() => regenerateCoopCredential("connectionID")}>Generate</button>
                <button type="button" className={credentialButtonClass} disabled={!coopForm.connectionID} onClick={() => copyToClipboard(coopForm.connectionID, "Connection ID")}>Copy</button>
              </div>
            </div>

            <div>
              <label className="text-xs font-bold text-slate-700">Connection Password</label>
              <div className="flex gap-1">
                {/* Shown in plain text while unsaved so it can be copied; after saving it is never shown again. */}
                <Input type={coopForm.connectionPassword ? "text" : "password"} className="font-mono" value={coopForm.connectionPassword} onChange={(e) => setCoopForm((p) => ({ ...p, connectionPassword: e.target.value }))} placeholder={coopForm.hasConnectionPassword ? "Leave blank to keep saved password" : "Set a shared secret with Co-op Bank"} />
                <button type="button" className={credentialButtonClass} onClick={() => regenerateCoopCredential("connectionPassword")}>Generate</button>
                <button type="button" className={credentialButtonClass} disabled={!coopForm.connectionPassword} onClick={() => copyToClipboard(coopForm.connectionPassword, "Password")}>Copy</button>
              </div>
              {coopForm.connectionPassword
                ? <p className="mt-1 text-[10px] font-semibold text-[#FF8C00]">Copy this password before saving. It is hidden once saved.</p>
                : coopForm.hasConnectionPassword && <p className="mt-1 text-[10px] text-slate-400">Saved: {coopForm.connectionPasswordMasked || "Yes"}</p>}
            </div>

            {coopForm.institutionCode && (
              <div className="border border-slate-200 border-l-[3px] border-l-[#FF8C00] bg-slate-50 p-3 md:col-span-2">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-[#0B3B2E]">Share with Co-op Bank</span>
                  <button
                    type="button"
                    className={`${credentialButtonClass} py-1`}
                    onClick={() => copyToClipboard(
                      [
                        `Account validation URL: ${PUBLIC_API_BASE}/coop-b2b/${coopForm.institutionCode}/account`,
                        `Payment advice URL: ${PUBLIC_API_BASE}/coop-b2b/${coopForm.institutionCode}/advise`,
                        `Institution code: ${coopForm.institutionCode}`,
                        `Connection ID: ${coopForm.connectionID}`,
                      ].join("\n"),
                      "Endpoint details",
                    )}
                  >Copy details</button>
                </div>
                <div className="space-y-1 font-mono text-[11px] text-slate-700 break-all">
                  <div><span className="font-sans text-slate-400">Validation: </span>{PUBLIC_API_BASE}/coop-b2b/{coopForm.institutionCode}/account</div>
                  <div><span className="font-sans text-slate-400">Advice: </span>{PUBLIC_API_BASE}/coop-b2b/{coopForm.institutionCode}/advise</div>
                </div>
                <p className="mt-2 text-[10px] text-slate-400">Send the password separately (phone or SMS), not in the same email.</p>
              </div>
            )}

            <div className="border-t border-slate-200 pt-3 md:col-span-2">
              <div className="mb-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">M-Pesa Payment Details</div>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div>
                  <label className="text-xs font-bold text-slate-700">Co-op Bank Account Number</label>
                  <Input value={coopForm.coopBankAccountNumber} onChange={(e) => setCoopForm((p) => ({ ...p, coopBankAccountNumber: e.target.value.replace(/\D/g,"") }))} placeholder="e.g. 1234567" maxLength={20} />
                  <p className="mt-1 text-[10px] text-slate-400">Client's Co-op Bank account. Tenant pays as: <span className="font-mono">{coopForm.coopBankAccountNumber || "[AccountNo]"}#[TenantCode]</span></p>
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-700">M-Pesa Paybill Number</label>
                  <Input value={coopForm.paybillNumber} onChange={(e) => setCoopForm((p) => ({ ...p, paybillNumber: e.target.value.replace(/\D/g,"") }))} placeholder="400222" maxLength={10} />
                </div>
              </div>
            </div>

            <div>
              <label className="text-xs font-bold text-slate-700">Default Receiving Cashbook</label>
              <AppSelect
                value={coopForm.defaultCashbookAccountId}
                onChange={(v) => {
                  const sel = cashbookOptions.find((a) => String(a._id) === String(v));
                  setCoopForm((p) => ({ ...p, defaultCashbookAccountId: v ?? "", defaultCashbookAccountName: sel?.name || p.defaultCashbookAccountName || "" }));
                }}
                options={cashbookOptions.map((a) => ({ value: a._id, label: a.name + (a.code ? ` (${a.code})` : "") }))}
                placeholder={loadingCashbooks ? "Loading..." : "Select receiving cashbook"}
                searchable
                size="md"
                disabled={loadingCashbooks}
              />
            </div>

            <div>
              <label className="text-xs font-bold text-slate-700">Matched Payment Processing</label>
              <AppSelect
                value={coopForm.postingMode}
                onChange={(v) => setCoopForm((p) => ({ ...p, postingMode: v ?? "" }))}
                options={[{ value:"manual_review", label:"Manual review before posting" }, { value:"auto_post_matched", label:"Auto-post matched payments" }]}
                size="md"
              />
            </div>

            {selectedCoopConfigId !== COOP_DRAFT_ID && coopForm.institutionCode && (
              <div className="border border-slate-200 bg-slate-50 p-3 md:col-span-2">
                <div className="mb-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">Co-op Bank Callback URLs (provide to Co-op Bank)</div>
                <div className="space-y-2 text-[11px]">
                  <div>
                    <span className="font-bold text-slate-600">Validation URL:</span>{" "}
                    <span className="break-all font-mono text-slate-700">{`${window.location.protocol}//${window.location.host.replace("3000","5000")}/api/coop-b2b/${coopForm.institutionCode}/account`}</span>
                  </div>
                  <div>
                    <span className="font-bold text-slate-600">Payment Advice URL:</span>{" "}
                    <span className="break-all font-mono text-slate-700">{`${window.location.protocol}//${window.location.host.replace("3000","5000")}/api/coop-b2b/${coopForm.institutionCode}/advise`}</span>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </Modal>

      {/* ── KCB Bank B2B Config Modal ── */}
      <Modal
        open={kcbModalOpen}
        onClose={() => setKcbModalOpen(false)}
        title={selectedKcbConfigId === KCB_DRAFT_ID ? "New KCB Bank Configuration" : "Edit KCB Bank Configuration"}
        subtitle="Configure the KCB Buni integration so tenants can pay via M-Pesa or KCB directly to your Till Number."
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <button className="border border-slate-300 bg-white px-4 py-2 text-[11px] font-bold text-slate-700 hover:bg-slate-50" onClick={() => setKcbModalOpen(false)}>
              Cancel
            </button>
            <button disabled={savingKcb} onClick={handleSaveKcbConfig} className="inline-flex items-center gap-2 bg-[#FF8C00] px-4 py-2 text-[11px] font-bold text-white hover:bg-[#E67E00] disabled:opacity-50">
              <FaSave /> {savingKcb ? "Saving..." : selectedKcbConfigId === KCB_DRAFT_ID ? "Save Config" : "Update Config"}
            </button>
          </div>
        }
      >
        <div className="space-y-4">
          {/* How-it-works banner */}
          <div className="border-l-4 border-[#0B3B2E] bg-[#EDF5F1] px-3 py-2.5 text-[11px] leading-5 text-slate-700">
            <span className="font-bold">How it works:</span> KCB Buni sends an Instant Payment Notification (IPN) to your system
            the moment a payment lands on Till Number <span className="font-mono font-bold">{kcbForm.tillNumber || "[TillNumber]"}</span>.
            Tenants reference their tenant code in the payment narration so the collection can be matched automatically.
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div className="md:col-span-2">
              <label className="text-xs font-bold text-slate-700">Configuration Name<Required /></label>
              <Input value={kcbForm.name} onChange={(e) => setKcbForm((p) => ({ ...p, name: e.target.value }))} placeholder="KCB Buni Main" />
            </div>

            <div className="flex items-center justify-between gap-3 border border-slate-200 bg-slate-50/80 px-3 py-2.5 md:col-span-2">
              <div>
                <div className="text-xs font-bold text-slate-700">Enable this configuration</div>
                <div className="text-[10px] text-slate-500">Only enable after the Till Number and KCB Buni credentials are confirmed with KCB.</div>
              </div>
              <label className="relative inline-flex cursor-pointer items-center">
                <input type="checkbox" className="peer sr-only" checked={Boolean(kcbForm.enabled)} onChange={(e) => setKcbForm((p) => ({ ...p, enabled: e.target.checked }))} />
                <div className="peer h-5 w-9 rounded-full bg-slate-300 after:absolute after:left-[2px] after:top-[2px] after:h-4 after:w-4 after:rounded-full after:bg-white after:transition-all peer-checked:bg-[#0B3B2E] peer-checked:after:translate-x-4" />
              </label>
            </div>

            <div>
              <label className="text-xs font-bold text-slate-700">Till Number<Required /></label>
              <Input value={kcbForm.tillNumber} onChange={(e) => setKcbForm((p) => ({ ...p, tillNumber: e.target.value.replace(/\D/g,"") }))} placeholder="e.g. 123456" maxLength={10} />
              <p className="mt-1 text-[10px] text-slate-400">The KCB Till Number tenants pay to.</p>
            </div>

            <div>
              <label className="text-xs font-bold text-slate-700">Organization Short Code</label>
              <Input value={kcbForm.organizationShortCode} onChange={(e) => setKcbForm((p) => ({ ...p, organizationShortCode: e.target.value }))} placeholder="Given to you by KCB Buni" />
            </div>

            <div className="border-t border-slate-200 pt-3 md:col-span-2">
              <div className="mb-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">KCB Buni API Credentials</div>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div>
                  <label className="text-xs font-bold text-slate-700">Consumer Key</label>
                  <Input value={kcbForm.consumerKey} onChange={(e) => setKcbForm((p) => ({ ...p, consumerKey: e.target.value }))} placeholder={kcbForm.hasConsumerKey ? "Leave blank to keep saved key" : "From the KCB Buni developer portal"} />
                  {kcbForm.hasConsumerKey && <p className="mt-1 text-[10px] text-slate-400">Saved: {kcbForm.consumerKeyMasked || "Yes"}</p>}
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-700">Consumer Secret</label>
                  <Input type="password" value={kcbForm.consumerSecret} onChange={(e) => setKcbForm((p) => ({ ...p, consumerSecret: e.target.value }))} placeholder={kcbForm.hasConsumerSecret ? "Leave blank to keep saved secret" : "From the KCB Buni developer portal"} />
                  {kcbForm.hasConsumerSecret && <p className="mt-1 text-[10px] text-slate-400">Saved: {kcbForm.consumerSecretMasked || "Yes"}</p>}
                </div>
              </div>
            </div>

            <div>
              <label className="text-xs font-bold text-slate-700">Default Receiving Cashbook</label>
              <AppSelect
                value={kcbForm.defaultCashbookAccountId}
                onChange={(v) => {
                  const sel = cashbookOptions.find((a) => String(a._id) === String(v));
                  setKcbForm((p) => ({ ...p, defaultCashbookAccountId: v ?? "", defaultCashbookAccountName: sel?.name || p.defaultCashbookAccountName || "" }));
                }}
                options={cashbookOptions.map((a) => ({ value: a._id, label: a.name + (a.code ? ` (${a.code})` : "") }))}
                placeholder={loadingCashbooks ? "Loading..." : "Select receiving cashbook"}
                searchable
                size="md"
                disabled={loadingCashbooks}
              />
            </div>

            <div>
              <label className="text-xs font-bold text-slate-700">Matched Payment Processing</label>
              <AppSelect
                value={kcbForm.postingMode}
                onChange={(v) => setKcbForm((p) => ({ ...p, postingMode: v ?? "" }))}
                options={[{ value:"manual_review", label:"Manual review before posting" }, { value:"auto_post_matched", label:"Auto-post matched payments" }]}
                size="md"
              />
            </div>

            {selectedKcbConfigId !== KCB_DRAFT_ID && kcbForm.tillNumber && (
              <div className="border border-slate-200 bg-slate-50 p-3 md:col-span-2">
                <div className="mb-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">KCB Buni IPN URL (provide to KCB)</div>
                <div className="space-y-2 text-[11px]">
                  <div>
                    <span className="font-bold text-slate-600">IPN URL:</span>{" "}
                    <span className="break-all font-mono text-slate-700">{`${window.location.protocol}//${window.location.host.replace("3000","5000")}/api/kcb-ipn`}</span>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </Modal>

      {/* ── Equity Bank Config Modal ── */}
      <Modal
        open={equityModalOpen}
        onClose={() => setEquityModalOpen(false)}
        title={selectedEquityConfigId === EQUITY_DRAFT_ID ? "New Equity Bank Configuration" : "Edit Equity Bank Configuration"}
        subtitle="Configure Equity's Jenga API so you can send tenants a Payment Link (SMS/email) and get notified automatically once it's paid."
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <button className="border border-slate-300 bg-white px-4 py-2 text-[11px] font-bold text-slate-700 hover:bg-slate-50" onClick={() => setEquityModalOpen(false)}>
              Cancel
            </button>
            <button disabled={savingEquity} onClick={handleSaveEquityConfig} className="inline-flex items-center gap-2 bg-[#FF8C00] px-4 py-2 text-[11px] font-bold text-white hover:bg-[#E67E00] disabled:opacity-50">
              <FaSave /> {savingEquity ? "Saving..." : selectedEquityConfigId === EQUITY_DRAFT_ID ? "Save Config" : "Update Config"}
            </button>
          </div>
        }
      >
        <div className="space-y-4">
          <div className="border-l-4 border-[#0B3B2E] bg-[#EDF5F1] px-3 py-2.5 text-[11px] leading-5 text-slate-700">
            <span className="font-bold">How it works:</span> Equity has no fixed till tenants can pay anytime — instead, you send a
            Payment Link to a tenant (from Receipts &gt; Equity Payment Links), Jenga delivers it by SMS/email, and once paid, Jenga
            calls the IPN URL below with the result.
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div className="md:col-span-2">
              <label className="text-xs font-bold text-slate-700">Configuration Name<Required /></label>
              <Input value={equityForm.name} onChange={(e) => setEquityForm((p) => ({ ...p, name: e.target.value }))} placeholder="Equity Jenga Main" />
            </div>

            <div className="flex items-center justify-between gap-3 border border-slate-200 bg-slate-50/80 px-3 py-2.5 md:col-span-2">
              <div>
                <div className="text-xs font-bold text-slate-700">Enable this configuration</div>
                <div className="text-[10px] text-slate-500">Only enable after credentials are confirmed and the IPN URL below is registered with Jenga HQ.</div>
              </div>
              <label className="relative inline-flex cursor-pointer items-center">
                <input type="checkbox" className="peer sr-only" checked={Boolean(equityForm.enabled)} onChange={(e) => setEquityForm((p) => ({ ...p, enabled: e.target.checked }))} />
                <div className="peer h-5 w-9 rounded-full bg-slate-300 after:absolute after:left-[2px] after:top-[2px] after:h-4 after:w-4 after:rounded-full after:bg-white after:transition-all peer-checked:bg-[#0B3B2E] peer-checked:after:translate-x-4" />
              </label>
            </div>

            <div className="md:col-span-2">
              <label className="text-xs font-bold text-slate-700">Merchant Code<Required /></label>
              <Input value={equityForm.merchantCode} onChange={(e) => setEquityForm((p) => ({ ...p, merchantCode: e.target.value }))} placeholder="From the JengaHQ portal" />
            </div>

            <div className="border-t border-slate-200 pt-3 md:col-span-2">
              <div className="mb-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">Jenga API Credentials</div>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div>
                  <label className="text-xs font-bold text-slate-700">API Key</label>
                  <Input value={equityForm.apiKey} onChange={(e) => setEquityForm((p) => ({ ...p, apiKey: e.target.value }))} placeholder={equityForm.hasApiKey ? "Leave blank to keep saved key" : "From the JengaHQ portal"} />
                  {equityForm.hasApiKey && <p className="mt-1 text-[10px] text-slate-400">Saved: {equityForm.apiKeyMasked || "Yes"}</p>}
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-700">Consumer Secret</label>
                  <Input type="password" value={equityForm.consumerSecret} onChange={(e) => setEquityForm((p) => ({ ...p, consumerSecret: e.target.value }))} placeholder={equityForm.hasConsumerSecret ? "Leave blank to keep saved secret" : "From the JengaHQ portal"} />
                  {equityForm.hasConsumerSecret && <p className="mt-1 text-[10px] text-slate-400">Saved: {equityForm.consumerSecretMasked || "Yes"}</p>}
                </div>
                <div className="md:col-span-2">
                  <label className="text-xs font-bold text-slate-700">Private Key (PEM)</label>
                  <textarea
                    className="mt-1 h-20 w-full border border-slate-300 px-3 py-2 text-[11px] font-mono placeholder:font-sans placeholder:text-xs focus:border-[#0B3B2E] focus:outline-none"
                    value={equityForm.privateKeyPem}
                    onChange={(e) => setEquityForm((p) => ({ ...p, privateKeyPem: e.target.value }))}
                    placeholder={equityForm.hasPrivateKey ? "Leave blank to keep saved private key" : "-----BEGIN RSA PRIVATE KEY-----\n...\n-----END RSA PRIVATE KEY-----"}
                  />
                  <p className="mt-1 text-[10px] text-slate-400">Generated per Jenga's Security Guide; its matching public key must be uploaded to the JengaHQ portal. {equityForm.hasPrivateKey && "A private key is already saved."}</p>
                </div>
              </div>
            </div>

            <div className="border-t border-slate-200 pt-3 md:col-span-2">
              <div className="mb-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">IPN Credentials (choose your own — register these with Jenga HQ)</div>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div>
                  <label className="text-xs font-bold text-slate-700">IPN Username</label>
                  <Input value={equityForm.ipnUsername} onChange={(e) => setEquityForm((p) => ({ ...p, ipnUsername: e.target.value }))} placeholder="e.g. milik_ipn_user" />
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-700">IPN Password</label>
                  <Input type="password" value={equityForm.ipnPassword} onChange={(e) => setEquityForm((p) => ({ ...p, ipnPassword: e.target.value }))} placeholder={equityForm.hasIpnPassword ? "Leave blank to keep saved password" : "Set a password for Jenga to use"} />
                  {equityForm.hasIpnPassword && <p className="mt-1 text-[10px] text-slate-400">Saved: {equityForm.ipnPasswordMasked || "Yes"}</p>}
                </div>
              </div>
            </div>

            <div>
              <label className="text-xs font-bold text-slate-700">Default Receiving Cashbook</label>
              <AppSelect
                value={equityForm.defaultCashbookAccountId}
                onChange={(v) => {
                  const sel = cashbookOptions.find((a) => String(a._id) === String(v));
                  setEquityForm((p) => ({ ...p, defaultCashbookAccountId: v ?? "", defaultCashbookAccountName: sel?.name || p.defaultCashbookAccountName || "" }));
                }}
                options={cashbookOptions.map((a) => ({ value: a._id, label: a.name + (a.code ? ` (${a.code})` : "") }))}
                placeholder={loadingCashbooks ? "Loading..." : "Select receiving cashbook"}
                searchable
                size="md"
                disabled={loadingCashbooks}
              />
            </div>

            <div>
              <label className="text-xs font-bold text-slate-700">Matched Payment Processing</label>
              <AppSelect
                value={equityForm.postingMode}
                onChange={(v) => setEquityForm((p) => ({ ...p, postingMode: v ?? "" }))}
                options={[{ value:"manual_review", label:"Manual review before posting" }, { value:"auto_post_matched", label:"Auto-post matched payments" }]}
                size="md"
              />
            </div>

            {selectedEquityConfigId !== EQUITY_DRAFT_ID && (
              <div className="border border-slate-200 bg-slate-50 p-3 md:col-span-2">
                <div className="mb-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">Equity IPN URL (register this with Jenga HQ, with the username/password above)</div>
                <div className="space-y-2 text-[11px]">
                  <div>
                    <span className="font-bold text-slate-600">IPN URL:</span>{" "}
                    <span className="break-all font-mono text-slate-700">{`${window.location.protocol}//${window.location.host.replace("3000","5000")}/api/equity-ipn/${equityForm._id}`}</span>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </Modal>

      {/* ── Email Profile Modal ── */}
      <Modal
        open={emailModalOpen}
        onClose={() => setEmailModalOpen(false)}
        title={selectedEmailProfileId === EMAIL_DRAFT_ID ? "New Email Profile" : "Edit Email Profile"}
        subtitle="Save the sender details, SMTP server settings, internal copy preferences and purpose tags."
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <button className="border border-slate-300 bg-white px-4 py-2 text-[11px] font-bold text-slate-700 hover:bg-slate-50" onClick={resetEmailEditor}>
              Reset
            </button>
            <button className="border border-slate-300 bg-white px-4 py-2 text-[11px] font-bold text-slate-700 hover:bg-slate-50" onClick={() => setEmailModalOpen(false)}>
              Cancel
            </button>
            <button disabled={savingEmails} onClick={handleSaveEmailProfile} className="inline-flex items-center gap-2 bg-[#FF8C00] px-4 py-2 text-[11px] font-bold text-white hover:bg-[#E67E00] disabled:opacity-50">
              <FaSave /> {savingEmails ? "Saving..." : selectedEmailProfileId === EMAIL_DRAFT_ID ? "Save Profile" : "Update Profile"}
            </button>
          </div>
        }
      >
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div className="md:col-span-2">
            <label className="text-xs font-bold text-slate-700">Profile Name<Required /></label>
            <Input value={emailForm.name} onChange={(e) => setEmailForm((prev) => ({ ...prev, name: e.target.value }))} placeholder="Example: Main Business Email" />
          </div>

          <ToggleRow
            checked={emailForm.enabled}
            onChange={(e) => setEmailForm((prev) => ({ ...prev, enabled: e.target.checked, isDefault: e.target.checked ? prev.isDefault : false }))}
            title="Enable this email profile"
            description="Turn this on when this profile is ready to send operational emails."
          />
          <ToggleRow
            checked={emailForm.isDefault}
            onChange={(e) => setEmailForm((prev) => ({ ...prev, isDefault: e.target.checked, enabled: e.target.checked ? true : prev.enabled }))}
            title="Set as default sender"
            description="The default profile is used by receipts, invoices, statements and system notices."
          />

          <div>
            <label className="text-xs font-bold text-slate-700">Sender Name<Required /></label>
            <Input value={emailForm.senderName} onChange={(e) => setEmailForm((prev) => ({ ...prev, senderName: e.target.value }))} placeholder="ABRI REALTORS" />
          </div>
          <div>
            <label className="text-xs font-bold text-slate-700">Sender Email<Required /></label>
            <Input type="email" value={emailForm.senderEmail} onChange={(e) => setEmailForm((prev) => ({ ...prev, senderEmail: e.target.value }))} placeholder="info@company.com" />
          </div>
          <div>
            <label className="text-xs font-bold text-slate-700">Reply-To Email</label>
            <Input type="email" value={emailForm.replyTo} onChange={(e) => setEmailForm((prev) => ({ ...prev, replyTo: e.target.value }))} placeholder="support@company.com" />
          </div>
          <div>
            <label className="text-xs font-bold text-slate-700">SMTP Host<Required /></label>
            <Input value={emailForm.smtpHost} onChange={(e) => setEmailForm((prev) => ({ ...prev, smtpHost: e.target.value }))} placeholder="smtp.gmail.com" />
          </div>
          <div>
            <label className="text-xs font-bold text-slate-700">SMTP Port<Required /></label>
            <Input type="number" value={emailForm.smtpPort} onChange={(e) => setEmailForm((prev) => ({ ...prev, smtpPort: e.target.value }))} placeholder="465" />
          </div>
          <div>
            <label className="text-xs font-bold text-slate-700">Encryption</label>
            <AppSelect
              value={emailForm.encryption}
              onChange={(v) => setEmailForm((prev) => ({ ...prev, encryption: v ?? "" }))}
              options={[{ value:"ssl", label:"SSL" }, { value:"tls", label:"TLS" }, { value:"none", label:"None" }]}
              size="md"
            />
          </div>
          <div>
            <label className="text-xs font-bold text-slate-700">SMTP Username<Required /></label>
            <Input value={emailForm.username} onChange={(e) => setEmailForm((prev) => ({ ...prev, username: e.target.value }))} placeholder="your-smtp-username" />
          </div>
          <div>
            <label className="text-xs font-bold text-slate-700">SMTP Password / App Password<Required /></label>
            <Input type="password" value={emailForm.password} onChange={(e) => setEmailForm((prev) => ({ ...prev, password: e.target.value }))} placeholder={emailForm.hasPassword ? "Leave blank to keep saved password" : "Enter SMTP password"} />
            <div className="mt-1 text-[10px] text-slate-400">{emailForm.hasPassword ? emailForm.passwordMasked || "Saved and masked" : "No saved password yet."}</div>
          </div>

          <div className="md:col-span-2 border-t border-slate-200 pt-3">
            <div className="mb-3 text-[10px] font-bold uppercase tracking-wide text-slate-400">Internal Copy & Usage</div>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div>
                <label className="text-xs font-bold text-slate-700">Internal Copy Email</label>
                <Input type="email" value={emailForm.internalCopyEmail} onChange={(e) => setEmailForm((prev) => ({ ...prev, internalCopyEmail: e.target.value }))} placeholder="backoffice@company.com" />
              </div>
              <div>
                <label className="text-xs font-bold text-slate-700">Internal Copy Mode</label>
                <AppSelect
                  value={emailForm.internalCopyMode}
                  onChange={(v) => setEmailForm((prev) => ({ ...prev, internalCopyMode: v ?? "" }))}
                  options={[{ value:"none", label:"No internal copy" }, { value:"bcc", label:"BCC internal copy" }, { value:"cc", label:"CC internal copy" }]}
                  size="md"
                />
              </div>
            </div>

            <div className="mt-3">
              <div className="text-xs font-bold text-slate-700">Usage Tags</div>
              <div className="mt-2 grid grid-cols-2 gap-2 md:grid-cols-3">
                {emailUsageOptions.map((option) => {
                  const checked = emailForm.usageTags.includes(option.value);
                  return (
                    <label key={option.value} className={["flex items-center gap-2 border px-3 py-2 text-xs transition cursor-pointer", checked ? "border-emerald-200 bg-emerald-50/80" : "border-slate-200 bg-white hover:border-slate-300"].join(" ")}>
                      <input type="checkbox" checked={checked} onChange={() => toggleUsageTag(option.value)} className="h-3.5 w-3.5 border-slate-300 text-emerald-600 focus:ring-[#0B3B2E]/20" />
                      <span className="font-semibold text-slate-800">{option.label}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="md:col-span-2 border-t border-slate-200 pt-3">
            <div className="mb-3 text-[10px] font-bold uppercase tracking-wide text-slate-400">Test This Profile</div>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-[1fr_auto] md:items-end">
              <div>
                <label className="text-xs font-bold text-slate-700">Test Recipient Email</label>
                <Input type="email" value={emailForm.testRecipient} onChange={(e) => setEmailForm((prev) => ({ ...prev, testRecipient: e.target.value }))} placeholder={currentCompany?.email || "company@example.com"} />
              </div>
              <button disabled={testingEmail || selectedEmailProfileId === EMAIL_DRAFT_ID} onClick={() => handleSendTestEmail()} className="inline-flex items-center justify-center gap-2 border border-emerald-200 bg-emerald-50 px-4 py-2 text-[11px] font-bold text-emerald-700 hover:bg-emerald-100 disabled:opacity-50">
                <FaPaperPlane /> {testingEmail ? "Sending..." : "Send Test"}
              </button>
            </div>
            {emailForm.lastTestStatus && (
              <div className="mt-2 flex items-center gap-2">
                <span className={`inline-flex border px-2 py-0.5 text-[10px] font-bold ${resolveEmailTestBadge(emailForm.lastTestStatus)}`}>{emailForm.lastTestStatus}</span>
                {emailForm.lastTestMessage ? <span className="text-xs text-slate-500">{emailForm.lastTestMessage}</span> : null}
              </div>
            )}
          </div>
        </div>
      </Modal>
    </DashboardLayout>
  );
}
