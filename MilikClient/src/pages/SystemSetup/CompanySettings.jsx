import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useTabState } from "../../hooks/useTabState";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useSelector, useDispatch } from "react-redux";
import { useQueryClient } from "@tanstack/react-query";
import { settingsChanged, tellOtherTabs } from "../../utils/settingsSync";
import { selectCurrentCompany } from "../../redux/selectors";
import { selectCompanySettings, fetchCompanySettings, getSettingsSuccess } from "../../redux/companySettingsRedux";
import { SALE_PLURAL_OF, SALE_TERM_KEYS, TERM_DEFAULTS } from "../../hooks/useTerm";
import DashboardLayout from "../../components/Layout/DashboardLayout";
import AppSelect from "../../components/common/AppSelect";
import Modal from "../../components/common/Modal";
import SalePropertyTypeEditor from "./SalePropertyTypeEditor";
import RoleEditor from "./RoleEditor";
import TierListEditor from "../PropertySale/TierListEditor";
import { useConfirm } from "../../context/ConfirmContext";
import { adminRequests, getErrorMessage as extractErrorMessage } from "../../utils/requestMethods";
import { createLatePenaltyRule, getChartOfAccounts, getLatePenaltyRules, updateLatePenaltyRule } from "../../redux/apiCalls";
import { inputClass, labelClass } from "../../utils/formStyles";
import { hasCompanyModule, isSelfManagingLandlordCompany } from "../../utils/companyModules";
import { getProperties } from "../../redux/propertyRedux";
import { OFFER_LETTER_DEFAULTS, OFFER_LETTER_PLACEHOLDERS, CHARGES_TABLE_TOKEN, fillOfferLetterPlaceholders, splitOnChargesTable } from "../../utils/saleOfferLetterTemplate";
import { SALE_AGREEMENT_DEFAULTS, SALE_AGREEMENT_PLACEHOLDERS, PAYMENT_SCHEDULE_TOKEN, fillSaleAgreementPlaceholders, splitOnPaymentSchedule } from "../../utils/saleAgreementTemplate";
import { toast } from "react-toastify";
import { inventoryApi } from "../../services/inventoryApi";
import { carWashApi, normalizeListPayload } from "../../services/carWashApi";
import {
  FaArchive,
  FaCheck,
  FaClock,
  FaCog,
  FaEdit,
  FaExclamationCircle,
  FaLightbulb,
  FaPlus,
  FaReceipt,
  FaSave,
  FaTimes,
  FaArrowRight,
  FaPowerOff,
  FaCalendarAlt,
  FaPlay,
  FaBalanceScale,
  FaMoneyBillWave,
  FaPiggyBank,
  FaSms,
  FaTag,
  FaTools,
  FaTv,
  FaToggleOn,
  FaToggleOff,
  FaChevronDown,
  FaChevronUp,
  FaImage,
  FaTrash,
  FaEnvelope,
  FaShieldAlt,
} from "react-icons/fa";
import Spinner from "../../components/common/Spinner";
import { isSelectablePayable } from "../../utils/payableAccounts";
import MilikLoader from "../../components/common/MilikLoader";
import TextArea from "../../components/common/TextArea";

const MILIK_GREEN = "#0B3B2E";
const CW_METHODS = ["cash", "mpesa", "bank", "card", "other"];
const CW_METHOD_LABELS = { cash: "Cash", mpesa: "M-Pesa (manual)", bank: "Bank Transfer", card: "Card / POS", other: "Other" };
// Car Wash document-number prefixes — defaults match MilikApi modules/carwash/services/carwashNumbers.js
const CW_PREFIX_DEFAULTS = { job: "CWJ", deposit: "CWD", expense: "CWE", commissionPayout: "CWP", savingsPayout: "CWS", creditAccount: "CWA", statement: "CWT" };
const CW_NUMBERING_FIELDS = [
  { key: "job", label: "Job" },
  { key: "deposit", label: "Deposit" },
  { key: "expense", label: "Expense" },
  { key: "commissionPayout", label: "Commission Payout" },
  { key: "savingsPayout", label: "Savings Payout" },
  { key: "creditAccount", label: "Credit Account" },
  { key: "statement", label: "Account Statement" },
];

// requiredModules: OR semantics — tab visible if company has ANY of the listed modules.
const DEFAULT_RECEIPT_PRIORITY_ORDER = ["rent", "deposit", "utility", "late_penalty", "debit_note", "other"];

// Omit or set null to always show the tab. `module` files the item under a top-level MODULE_TABS
// entry for navigation — a separate concern from requiredModules (visibility gate).
const TAB_CONFIG = {
  utilities: {
    label: "Utility Types",
    icon: FaLightbulb,
    endpoint: "utilities",
    empty: "No utility types saved yet.",
    subtitle:
      "Maintain reusable utility and service charge labels for future tenant, unit and meter-reading flows.",
    requiredModules: ["propertyManagement"],
    module: "propertyManagement",
  },
  chargeTypes: {
    label: "Charge Types",
    icon: FaTag,
    endpoint: "charge-types",
    empty: "No charge types yet. Add service charge, parking, insurance or any other charge you bill tenants.",
    subtitle:
      "Charges you bill tenants besides rent, utilities and deposits. Each type decides who the money belongs to, whether late penalties apply, its tax and its income account — the same on every invoice, debit note and auto-billing run.",
    requiredModules: ["propertyManagement"],
    module: "propertyManagement",
  },
  periods: {
    label: "Billing Periods",
    icon: FaClock,
    endpoint: "periods",
    empty: "No billing periods saved yet.",
    subtitle:
      "Maintain reusable billing cycle defaults for future schedules and operational setup. Historical postings stay untouched.",
    requiredModules: ["propertyManagement"],
    module: "propertyManagement",
  },
  expenseCategories: {
    label: "Expense Categories",
    icon: FaReceipt,
    endpoint: "expense-categories",
    empty: "No expense categories configured yet.",
    subtitle: "Group expense items for easier lookup on vouchers and for reporting. Delete an unused category any time; items keep working if it's removed.",
    // No requiredModules — visible to all companies
    module: "financial",
  },
  expenses: {
    label: "Expense Items",
    icon: FaReceipt,
    endpoint: "expenses",
    empty: "No reusable expense items saved yet.",
    subtitle:
      "Maintain reusable deduction and expense labels for future voucher and operational workflows.",
    // No requiredModules — visible to all companies
    module: "financial",
  },
  deposits: {
    label: "Deposit Types",
    icon: FaArchive,
    endpoint: "deposits",
    empty: "No deposit types saved yet.",
    subtitle:
      "Maintain reusable tenant deposit invoice types for future security, utility and custom deposit charges.",
    requiredModules: ["propertyManagement"],
    module: "propertyManagement",
  },
  unitTypes: {
    label: "Unit Types",
    icon: FaCog,
    endpoint: "unit-types",
    empty: "No unit types configured yet.",
    subtitle: "Manage unit type labels used when creating and filtering units across the system.",
    requiredModules: ["propertyManagement"],
    module: "propertyManagement",
  },
  maintenanceCategories: {
    label: "Maintenance Categories",
    icon: FaCog,
    endpoint: "maintenance-categories",
    empty: "No maintenance categories configured yet.",
    subtitle: "Manage categories used when logging and tracking maintenance requests.",
    requiredModules: ["propertyManagement"],
    module: "propertyManagement",
  },
  tax: {
    label: "Tax Configuration",
    icon: FaCog,
    requiredModules: ["propertyManagement"],
    module: "propertyManagement",
  },
  accounting: {
    label: "Accounting Defaults",
    icon: FaCheck,
    // accountsPayableAccount here is the generic fallback payable used by ANY voucher line with no
    // payable of its own (paymentVoucher.js's resolveHeaderPayable) — not a propertyManagement-only
    // concept. A company running only propertySale/accounts/carwash had no way to reach this tab at
    // all, meaning no way to set that default; added so they can.
    requiredModules: ["propertyManagement", "hr", "inventory", "propertySale", "accounts", "carwash"],
    module: "financial",
  },
  autoInvoicing: {
    label: "Auto Invoicing",
    icon: FaCalendarAlt,
    requiredModules: ["propertyManagement"],
    module: "propertyManagement",
  },
  autoReceiptSms: {
    label: "Receipt SMS",
    icon: FaSms,
    requiredModules: ["propertyManagement"],
    module: "propertyManagement",
  },
  incomeRules: {
    label: "Income Rules",
    icon: FaBalanceScale,
    requiredModules: ["propertyManagement"],
    module: "propertyManagement",
  },
  penaltyRules: {
    label: "Late Payment Rules",
    icon: FaClock,
    requiredModules: ["propertyManagement"],
    module: "propertyManagement",
  },
  pmsNumbering: {
    label: "Document Numbering",
    icon: FaReceipt,
    custom: true,
    requiredModules: ["propertyManagement"],
    module: "propertyManagement",
  },
  invoiceDueDates: {
    label: "Invoice Due Dates",
    icon: FaCalendarAlt,
    custom: true,
    requiredModules: ["propertyManagement"],
    module: "propertyManagement",
  },
  depositHolder: {
    label: "Deposit Holder",
    icon: FaBalanceScale,
    custom: true,
    requiredModules: ["propertyManagement"],
    module: "propertyManagement",
  },
  receiptPriority: {
    label: "Receipt Allocation Priority",
    icon: FaBalanceScale,
    custom: true,
    requiredModules: ["propertyManagement"],
    module: "propertyManagement",
  },
  saleStages: {
    label: "Pipeline Stages",
    icon: FaCog,
    requiredModules: ["propertySale"],
    module: "propertySale",
  },
  saleSources: {
    label: "Lead Sources",
    icon: FaCog,
    requiredModules: ["propertySale"],
    module: "propertySale",
  },
  saleCustomerTypes: {
    label: "Customer Types",
    icon: FaCog,
    requiredModules: ["propertySale"],
    module: "propertySale",
  },
  salePropertyTypes: {
    label: "Property Types",
    icon: FaCog,
    requiredModules: ["propertySale"],
    module: "propertySale",
  },
  saleCommDefaults: {
    label: "Commission Defaults",
    icon: FaCog,
    requiredModules: ["propertySale"],
    module: "propertySale",
  },
  saleAgentVisibility: {
    label: "Agent Visibility",
    icon: FaCog,
    requiredModules: ["propertySale"],
    module: "propertySale",
  },
  saleSellingMode: {
    label: "Selling Mode",
    icon: FaCog,
    requiredModules: ["propertySale"],
    module: "propertySale",
  },
  saleOwnerMode: {
    label: "Property Owners",
    icon: FaCog,
    requiredModules: ["propertySale"],
    module: "propertySale",
  },
  saleAdvocateMode: {
    label: "Conveyancing Advocates",
    icon: FaCog,
    requiredModules: ["propertySale"],
    module: "propertySale",
  },
  saleOfferRules: {
    label: "Offers & Reservations",
    icon: FaCog,
    requiredModules: ["propertySale"],
    module: "propertySale",
  },
  salePmsHandoff: {
    label: "PMS Handoff",
    icon: FaCog,
    requiredModules: ["propertySale"],
    module: "propertySale",
  },
  saleOwnerCommDefaults: {
    label: "Owner Commission",
    icon: FaCog,
    requiredModules: ["propertySale"],
    module: "propertySale",
  },
  saleReleaseSchedule: {
    label: "Commission Release",
    icon: FaCog,
    requiredModules: ["propertySale"],
    module: "propertySale",
  },
  saleCommTemplates: {
    label: "Communication Templates",
    icon: FaCog,
    requiredModules: ["propertySale"],
    module: "propertySale",
  },
  saleOfferLetterTemplate: {
    label: "Offer Letter Template",
    icon: FaCog,
    requiredModules: ["propertySale"],
    module: "propertySale",
  },
  saleTargetsAndReminders: {
    label: "Targets & Reminders",
    icon: FaCog,
    requiredModules: ["propertySale"],
    module: "propertySale",
  },
  saleAgreementTemplate: {
    label: "Sale Agreement Template",
    icon: FaCog,
    requiredModules: ["propertySale"],
    module: "propertySale",
  },
  saleChargeTypes: {
    label: "Charge Types",
    icon: FaCog,
    requiredModules: ["propertySale"],
    module: "propertySale",
  },
  invPOSSettings: {
    label: "POS & Receipt",
    icon: FaReceipt,
    requiredModules: ["inventory"],
    module: "inventory",
  },
  cwOperations: {
    label: "Operations",
    icon: FaTv,
    requiredModules: ["carwash"],
    module: "carwash",
  },
  hrPayrollComponents: {
    label: "Payroll Components",
    icon: FaMoneyBillWave,
    custom: true,
    requiredModules: ["hr"],
    module: "hr",
  },
  hrStatutoryRates: {
    label: "Statutory Rates",
    icon: FaBalanceScale,
    custom: true,
    requiredModules: ["hr"],
    module: "hr",
  },
  hrLeaveTypes: {
    label: "Leave Types",
    icon: FaCalendarAlt,
    custom: true,
    requiredModules: ["hr"],
    module: "hr",
  },
  hrAppraisalCycles: {
    label: "Appraisal Cycles",
    icon: FaCalendarAlt,
    custom: true,
    requiredModules: ["hr"],
    module: "hr",
  },
  hrKpiLibrary: {
    label: "KPI Library",
    icon: FaBalanceScale,
    custom: true,
    requiredModules: ["hr"],
    module: "hr",
  },
  hrHolidays: {
    label: "Public Holidays",
    icon: FaCalendarAlt,
    custom: true,
    requiredModules: ["hr"],
    module: "hr",
  },
  terminology: {
    label: "Terminology",
    icon: FaTag,
    custom: true,
    module: "system",
  },
  communications: {
    label: "Communications",
    icon: FaEnvelope,
    custom: true,
    module: "system",
  },
  roles: {
    label: "Roles",
    icon: FaShieldAlt,
    custom: true,
    module: "system",
  },
};

// Sub-groups shown within a module's page — purely cosmetic grouping, same items as TAB_CONFIG's
// `module` field (kept in sync manually since re-deriving group labels from data isn't worth it here).
const SIDEBAR_GROUPS = [
  { label: "Property Setup",           items: ["unitTypes", "deposits", "depositHolder", "chargeTypes", "periods"] },
  { label: "Utilities & Maintenance",  items: ["utilities", "maintenanceCategories"] },
  { label: "Billing Rules",            items: ["tax", "incomeRules", "penaltyRules", "autoInvoicing", "autoReceiptSms", "pmsNumbering", "invoiceDueDates", "receiptPriority"] },
  { label: "Accounting Defaults",      items: ["accounting"] },
  { label: "Expense Setup",            items: ["expenseCategories", "expenses"] },
  { label: "Pipeline & Leads",         items: ["saleStages", "saleSources", "saleCustomerTypes"] },
  { label: "Listings & Commission",    items: ["salePropertyTypes", "saleChargeTypes", "saleCommDefaults", "saleOwnerCommDefaults", "saleReleaseSchedule", "saleCommTemplates", "saleOfferLetterTemplate", "saleAgreementTemplate", "saleTargetsAndReminders"] },
  { label: "Access & Mode",            items: ["saleAgentVisibility", "saleOfferRules", "saleSellingMode", "saleOwnerMode", "saleAdvocateMode", "salePmsHandoff"] },
  { label: "POS & Receipts",           items: ["invPOSSettings"] },
  { label: "Operations",               items: ["cwOperations"] },
  { label: "Payroll Setup",            items: ["hrPayrollComponents", "hrStatutoryRates"] },
  { label: "HR Policies",              items: ["hrLeaveTypes", "hrAppraisalCycles", "hrKpiLibrary", "hrHolidays"] },
  { label: "General",                  items: ["terminology", "communications", "roles"] },
];

// Top-level module tabs — order shown, gated by the real company modules (OR semantics, like
// requiredModules on individual items). null/omitted requiredModules = always visible (core tabs).
const MODULE_TABS = [
  { key: "propertyManagement", label: "Property Management", icon: FaCog,            requiredModules: ["propertyManagement"] },
  { key: "financial",          label: "Financial",            icon: FaBalanceScale,   requiredModules: null },
  { key: "carwash",            label: "Car Wash",             icon: FaTv,             requiredModules: ["carwash"] },
  { key: "inventory",          label: "Inventory",            icon: FaReceipt,        requiredModules: ["inventory"] },
  { key: "propertySale",       label: "Property Sales",       icon: FaCog,            requiredModules: ["propertySale"] },
  { key: "hr",                 label: "HR & Payroll",         icon: FaMoneyBillWave,  requiredModules: ["hr"] },
  { key: "system",             label: "System",               icon: FaTag,            requiredModules: null },
];

const emptyForms = {
  utilities: { name: "", description: "", category: "utility", isActive: true },
  periods: { name: "", durationInMonths: 1, durationInDays: 30, isActive: true },
  expenseCategories: { name: "", description: "", isActive: true },
  expenses: { name: "", description: "", code: "", category: "", defaultAmount: 0, expenseAccount: "", payableAccount: "", isActive: true },
  deposits: { name: "", description: "", code: "", defaultAmount: 0, refundable: true, isActive: true },
  chargeTypes: { name: "", description: "", owner: "manager", billing: "recurring", defaultAmount: 0, lateFeeApplies: false, taxCodeKey: "", incomeAccount: "", isActive: true },
  unitTypes: { name: "", description: "", category: "residential", isActive: true },
  maintenanceCategories: { name: "", description: "", priority: "medium", isActive: true },
  saleStages:        { name: "" },
  saleSources:       { name: "" },
  saleCustomerTypes: { name: "" },
  salePropertyTypes: { name: "", fields: [], hiddenFields: [] },
  saleCommTemplates: { name: "", channel: "sms", context: "lead", subject: "", body: "", isActive: true },
  saleChargeTypes:   { code: "", name: "", treatment: "deposit_liability", isActive: true, calcMethod: "fixed", calcValue: null, allowTBA: false },
};

const CHARGE_CALC_METHOD_OPTIONS = [
  { value: "fixed", label: "Fixed — staff types the amount" },
  { value: "percentage_of_price", label: "% of the offer/deal price" },
  { value: "per_area", label: "Rate × unit area" },
  { value: "monthly_fee_multiple", label: "Multiple of monthly service charge" },
];

const SALE_TAB_ENDPOINTS = {
  saleStages:        "pipeline-stages",
  saleSources:       "lead-sources",
  saleCustomerTypes: "customer-types",
  salePropertyTypes: "property-types",
  saleCommTemplates: "comm-templates",
  saleChargeTypes:   "charge-types",
};

// Subset of SALE_TAB_ENDPOINTS that also has a seed-from-defaults endpoint on the backend
// (loadDefaults' ENDPOINT_TO_KEY) — comm-templates has no defaults to seed, so it's excluded here
// to avoid showing a "Load Defaults" button that would always 400.
const SALE_SEEDABLE_TABS = new Set(["saleStages", "saleSources", "saleCustomerTypes", "salePropertyTypes", "saleChargeTypes"]);

const SALE_COMM_CHANNEL_OPTIONS = [
  { value: "sms", label: "SMS" },
  { value: "email", label: "Email" },
];

const SALE_COMM_CONTEXT_OPTIONS = [
  { value: "buyer", label: "Buyer" },
  { value: "deal", label: "Deal" },
  { value: "lead", label: "Lead" },
];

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
  mriRate: Number(settings?.mriRate ?? 0.075),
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
  taxCodes:
    Array.isArray(settings?.taxCodes) && settings.taxCodes.length > 0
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
          {
            _id: "tax-no-tax",
            key: "no_tax",
            name: "No Tax",
            type: "none",
            rate: 0,
            isDefault: false,
            isActive: true,
            description: "Non-taxable item",
          },
          {
            _id: "tax-vat-standard",
            key: "vat_standard",
            name: "VAT Standard",
            type: "vat",
            rate: 16,
            isDefault: true,
            isActive: true,
            description: "Standard output VAT",
          },
        ],
});

const buildTaxSavePayload = (taxConfig = {}) => ({
  mriRate: Number(taxConfig?.mriRate ?? 0.075),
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

const normalizeAccountingDefaults = (settings = {}) => ({
  tenantReceivableAccount: settings?.accountingDefaults?.tenantReceivableAccount || "",
  rentIncomeAccount: settings?.accountingDefaults?.rentIncomeAccount || "",
  utilityRechargeIncomeAccount: settings?.accountingDefaults?.utilityRechargeIncomeAccount || "",
  penaltyIncomeAccount: settings?.accountingDefaults?.penaltyIncomeAccount || "",
  depositLiabilityAccount: settings?.accountingDefaults?.depositLiabilityAccount || "",
  managementCommissionIncomeAccount:
    settings?.accountingDefaults?.managementCommissionIncomeAccount || "",
  leaseAgreementFeeIncomeAccount:
    settings?.accountingDefaults?.leaseAgreementFeeIncomeAccount || "",
  accountsPayableAccount: settings?.accountingDefaults?.accountsPayableAccount || "",
});

const normalizeInvAccountingDefaults = (settings = {}) => ({
  inventoryAssetAccount: settings?.inventoryAccountingDefaults?.inventoryAssetAccount || "",
  cogsAccount: settings?.inventoryAccountingDefaults?.cogsAccount || "",
  salesRevenueAccount: settings?.inventoryAccountingDefaults?.salesRevenueAccount || "",
  stockAdjustmentAccount: settings?.inventoryAccountingDefaults?.stockAdjustmentAccount || "",
  purchaseClearingAccount: settings?.inventoryAccountingDefaults?.purchaseClearingAccount || "",
});

const normalizeHrAccountingDefaults = (settings = {}) => ({
  salaryExpenseAccount: settings?.hrAccountingDefaults?.salaryExpenseAccount || "",
  netPayableAccount: settings?.hrAccountingDefaults?.netPayableAccount || "",
  payePayableAccount: settings?.hrAccountingDefaults?.payePayableAccount || "",
  nhifPayableAccount: settings?.hrAccountingDefaults?.nhifPayableAccount || "",
  nssfPayableAccount: settings?.hrAccountingDefaults?.nssfPayableAccount || "",
  ahlPayableAccount: settings?.hrAccountingDefaults?.ahlPayableAccount || "",
  otherDeductionsPayableAccount: settings?.hrAccountingDefaults?.otherDeductionsPayableAccount || "",
  employerNhifExpenseAccount: settings?.hrAccountingDefaults?.employerNhifExpenseAccount || "",
  employerNssfExpenseAccount: settings?.hrAccountingDefaults?.employerNssfExpenseAccount || "",
  employerAhlExpenseAccount: settings?.hrAccountingDefaults?.employerAhlExpenseAccount || "",
});

const HR_ACCOUNTING_DEFAULT_FIELDS = [
  {
    key: "salaryExpenseAccount",
    label: "Salaries & Wages Expense",
    description: "Gross payroll expense account. Debited on payslip approval.",
    type: "expense",
  },
  {
    key: "netPayableAccount",
    label: "Net Salaries Payable",
    description: "Liability account for net pay owed to employees after all deductions.",
    type: "liability",
  },
  {
    key: "payePayableAccount",
    label: "PAYE Tax Payable",
    description: "Liability account for employee PAYE withheld and payable to KRA.",
    type: "liability",
  },
  {
    key: "nhifPayableAccount",
    label: "NHIF / SHA Contributions Payable",
    description: "Liability account for employee NHIF/SHA deductions payable.",
    type: "liability",
  },
  {
    key: "nssfPayableAccount",
    label: "NSSF Contributions Payable",
    description: "Liability account for employee NSSF deductions payable.",
    type: "liability",
  },
  {
    key: "ahlPayableAccount",
    label: "AHL Levy Payable",
    description: "Liability account for Affordable Housing Levy withheld from employees.",
    type: "liability",
  },
  {
    key: "otherDeductionsPayableAccount",
    label: "Other Deductions Payable",
    description: "Liability account for HELB, SACCO, loan repayments and other payroll deductions.",
    type: "liability",
  },
  {
    key: "employerNhifExpenseAccount",
    label: "Employer NHIF/SHA Expense",
    description: "Expense account for employer-side NHIF/SHA contributions.",
    type: "expense",
  },
  {
    key: "employerNssfExpenseAccount",
    label: "Employer NSSF Expense",
    description: "Expense account for employer-side NSSF contributions.",
    type: "expense",
  },
  {
    key: "employerAhlExpenseAccount",
    label: "Employer AHL Expense",
    description: "Expense account for employer-side Affordable Housing Levy.",
    type: "expense",
  },
];

const INV_ACCOUNTING_DEFAULT_FIELDS = [
  {
    key: "inventoryAssetAccount",
    label: "Inventory Asset (Stock on Hand)",
    description: "Asset account credited when stock is purchased and debited on COGS entries. Represents the current value of inventory held.",
    type: "asset",
  },
  {
    key: "cogsAccount",
    label: "Cost of Goods Sold (COGS)",
    description: "Expense account debited when inventory items are sold or consumed. Offsets the inventory asset account on sales.",
    type: "expense",
  },
  {
    key: "salesRevenueAccount",
    label: "Sales Revenue / POS Revenue",
    description: "Income account credited when inventory sales or POS transactions are posted.",
    type: "income",
  },
  {
    key: "stockAdjustmentAccount",
    label: "Stock Adjustments & Write-offs",
    description: "Expense account used for inventory adjustments, write-downs and write-offs that do not correspond to a sale.",
    type: "expense",
  },
  {
    key: "purchaseClearingAccount",
    label: "Purchase Clearing / Accounts Payable",
    description: "Liability account credited when goods are received on credit from suppliers and cleared when supplier invoices are settled.",
    type: "liability",
  },
];

const ACCOUNTING_DEFAULT_FIELDS = [
  {
    key: "tenantReceivableAccount",
    label: "Tenant Receivable Account",
    description: "Default receivable account for future tenant invoices and receipt clearing.",
    type: "asset",
  },
  {
    key: "rentIncomeAccount",
    label: "Rent Income Account",
    description: "Default income account for future rent charge invoicing when no more specific account is supplied.",
    type: "income",
  },
  {
    key: "utilityRechargeIncomeAccount",
    label: "Utility Recharge Income Account",
    description: "Default income account for future utility recharge invoicing.",
    type: "income",
  },
  {
    key: "penaltyIncomeAccount",
    label: "Penalty Income Account",
    description: "Default income account for future late-penalty or similar charge posting.",
    type: "income",
  },
  {
    key: "depositLiabilityAccount",
    label: "Deposit Liability Account",
    description: "Default liability account used for manager-held tenant deposit charging and receipt allocation.",
    type: "liability",
  },
  {
    key: "managementCommissionIncomeAccount",
    label: "Management Commission Income Account",
    description: "Default commission income account used when processed statements or landlord payments post commission entries.",
    type: "income",
  },
  {
    key: "leaseAgreementFeeIncomeAccount",
    label: "Lease / Agreement Fee Income Account",
    description: "Default income account used when charging one-time tenant onboarding or lease/agreement fees.",
    type: "income",
  },
];

// Not property-management-specific like the array above — paymentVoucher.js's resolveHeaderPayable
// falls back to this for ANY module's draft/approved voucher whose lines carry no payable of their
// own (a paid-on-the-spot voucher never needs one at all, regardless of module). Kept as its own
// small array and its own always-visible card (see renderAccountingTab) so a company running only
// Property Sales / Financial Accounting — with no Property Management, HR or Inventory module — can
// still reach and set it; it used to be bundled inside the Property-Management-only card above, which
// such a company could never see.
const GENERAL_ACCOUNTING_DEFAULT_FIELDS = [
  {
    key: "accountsPayableAccount",
    label: "Accounts Payable (supplier vouchers)",
    description: "Liability credited when a draft or approved supplier/one-off voucher is accrued but not yet paid. Used by any voucher line whose expense item has no payable of its own. A voucher paid on the spot never needs this.",
    type: "liability",
  },
];

const INV_POS_DEFAULTS = {
  receiptHeader: "", receiptFooter: "Thank you for your business!",
  showVATBreakdown: true, showCashierName: true, showReceiptNumber: true,
  autoReceiptPrint: true, receiptPaper: "80", currency: "KES", currencySymbol: "Ksh",
  vatPIN: "", kraETIMSEnabled: false, decimalPlaces: 2, defaultMarkupPercent: 0, minMarginPercent: 10, pricesIncludeVat: true, maxDiscountPercent: 100, maxDiscountType: "percent", maxDiscountAmount: 0,
  blindClose: true, cashierPins: false, requirePinPerSale: false, pinIdleLockMinutes: 5, pinLength: "4",
  allowExpiredSale: false, cashDiffAllowed: 100,
  mpesaPromptEnabled: false, mpesaPromptShortCode: "",
};

const COLLECTION_COLUMNS = {
  utilities: ["Name", "Category", "Description", "Status", "Actions"],
  periods: ["Name", "Months", "Days", "Status", "Actions"],
  expenseCategories: ["Name", "Description", "Status", "Actions"],
  expenses: ["Name", "Code", "Category", "Default Amount", "Status", "Actions"],
  deposits: ["Name", "Code", "Default Amount", "Refundable", "Description", "Status", "Actions"],
  chargeTypes: ["Name", "Belongs To", "Billing", "Default Amount", "Late Penalty", "Tax", "Status", "Actions"],
  unitTypes: ["Name", "Category", "Description", "Status", "Actions"],
  maintenanceCategories: ["Name", "Priority", "Description", "Status", "Actions"],
  saleStages:        ["#", "Stage Name", "Status", "Actions"],
  saleSources:       ["Source Name", "Status", "Actions"],
  saleCustomerTypes: ["Type Name", "Status", "Actions"],
  salePropertyTypes: ["Type Name", "Extra Fields", "Status", "Actions"],
  saleCommTemplates: ["Name", "Channel", "Context", "Status", "Actions"],
  saleChargeTypes:   ["Name", "Code", "Treatment", "Status", "Actions"],
};

const DEFAULT_UNIT_TYPES_SEED = [
  { name: "Studio",     category: "residential", isActive: true },
  { name: "1 Bedroom",  category: "residential", isActive: true },
  { name: "2 Bedroom",  category: "residential", isActive: true },
  { name: "3 Bedroom",  category: "residential", isActive: true },
  { name: "4 Bedroom",  category: "residential", isActive: true },
  { name: "Commercial", category: "commercial",  isActive: true },
];

// Defaults whose name isn't already in the company's unit type list (case-insensitive)
const getMissingUnitTypeDefaults = (existing = []) => {
  const names = new Set(existing.map((item) => String(item?.name || "").trim().toLowerCase()));
  return DEFAULT_UNIT_TYPES_SEED.filter((ut) => !names.has(ut.name.toLowerCase()));
};

const BILLING_DAY_OPTIONS = Array.from({ length: 28 }, (_, i) => {
  const d = i + 1;
  return { value: d, label: d === 1 ? "1st (Start of month)" : `${d}${d === 2 ? "nd" : d === 3 ? "rd" : "th"}` };
});

const LATE_PENALTY_BENEFICIARY_OPTIONS = [
  { value: "manager", label: "Property Manager — keeps late fees as collection incentive" },
  { value: "landlord", label: "Landlord — late penalties flow to the landlord statement" },
];

const LEASE_FEE_BENEFICIARY_OPTIONS = [
  { value: "manager", label: "Property Manager — keeps lease/placement fees" },
  { value: "landlord", label: "Landlord — lease fees flow to the landlord statement" },
];

const MANUAL_RECEIPT_CONFIRMATION_OPTIONS = [
  { value: "on_review", label: "On review — save as draft, someone else confirms once the money is verified" },
  { value: "on_save", label: "On save — receipt posts to the ledger immediately, no separate confirm step" },
];

const TAX_MODE_OPTIONS = [
  { value: "exclusive", label: "Exclusive" },
  { value: "inclusive", label: "Inclusive" },
];

const ROUNDING_PRECISION_OPTIONS = [0, 1, 2, 3, 4].map((value) => ({
  value,
  label: `${value} decimal place${value === 1 ? "" : "s"}`,
}));

const TAX_CODE_TYPE_OPTIONS = [
  { value: "vat", label: "VAT" },
  { value: "zero_rated", label: "Zero Rated" },
  { value: "exempt", label: "Exempt" },
  { value: "none", label: "None" },
];

const NOTIFY_CHANNEL_OPTIONS = [
  { value: "sms", label: "SMS only" },
  { value: "email", label: "Email only" },
  { value: "both", label: "SMS + Email" },
];

const PENALIZE_ITEM_OPTIONS = [
  { value: "rent_only", label: "Rent only" },
  { value: "current_period_rent_only", label: "Current period rent only" },
  { value: "current_period_bill_balance_only", label: "Current period bill balance only" },
  { value: "all_arrears", label: "All arrears" },
  { value: "outstanding_invoice_balance", label: "Outstanding invoice balance" },
];

const CALCULATION_TYPE_OPTIONS = [
  { value: "flat_amount", label: "Flat amount" },
  { value: "percentage_overdue_balance", label: "Percentage of overdue balance" },
  { value: "daily_fixed_amount", label: "Daily fixed amount" },
  { value: "daily_percentage", label: "Daily percentage" },
];

const REPEAT_FREQUENCY_OPTIONS = [
  { value: "manual", label: "Manual" },
  { value: "monthly", label: "Monthly" },
];

const CW_DAMAGE_MODE_OPTIONS = [
  { value: "full", label: "Full — deduct entire remaining balance at next payout" },
  { value: "percent", label: "Installment % — deduct a percentage of original damage each payout" },
  { value: "fixed", label: "Fixed amount — deduct a fixed Ksh amount each payout" },
];

const SALE_COMMISSION_TYPE_OPTIONS = [
  { value: "percentage", label: "Percentage of sale price" },
  { value: "flat", label: "Flat Amount (KES)" },
];

const defaultPenaltyRuleForm = {
  ruleName: "", effectiveFrom: new Date().toISOString().slice(0, 10),
  active: true, postingAccount: "", graceDays: 0, minimumOverdueDays: 1,
  penalizeItem: "outstanding_invoice_balance",
  calculationType: "percentage_overdue_balance",
  rateOrAmount: 5, minimumBalance: 0, maximumBalance: 0,
  maximumPenaltyCap: 0, applyAutomatically: false,
  repeatFrequency: "manual", notes: "",
};

const mapPenaltyRuleToForm = (rule) => ({
  ruleName: rule?.ruleName || "",
  effectiveFrom: rule?.effectiveFrom ? new Date(rule.effectiveFrom).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10),
  active: rule?.active !== false,
  postingAccount: rule?.postingAccount?._id || rule?.postingAccount || "",
  graceDays: Number(rule?.graceDays || 0),
  minimumOverdueDays: Number(rule?.minimumOverdueDays || 0),
  penalizeItem: rule?.penalizeItem || "outstanding_invoice_balance",
  calculationType: rule?.calculationType || "percentage_overdue_balance",
  rateOrAmount: Number(rule?.rateOrAmount || 0),
  minimumBalance: Number(rule?.minimumBalance || 0),
  maximumBalance: Number(rule?.maximumBalance || 0),
  maximumPenaltyCap: Number(rule?.maximumPenaltyCap || 0),
  applyAutomatically: rule?.applyAutomatically === true,
  repeatFrequency: rule?.repeatFrequency || "manual",
  notes: rule?.notes || "",
});

// One settings section: a one-line header (title · short note · actions on the right) over its body.
// The note is truncated to keep the header to one line; the full text shows on hover.
const Card = ({ title, subtitle, action, children, flush = false }) => (
  <section className="border border-slate-200 bg-white">
    <div className="flex min-h-[34px] items-center justify-between gap-3 bg-[#0B3B2E] px-3 py-1">
      <div className="flex min-w-0 items-baseline gap-2">
        <span className="shrink-0 text-[11px] font-bold uppercase tracking-wide text-white">{title}</span>
        {subtitle ? (
          <span className="truncate text-[10px] text-[#B7C9C0]" title={typeof subtitle === "string" ? subtitle : undefined}>{subtitle}</span>
        ) : null}
      </div>
      {action ? <div className="flex shrink-0 items-center gap-1.5">{action}</div> : null}
    </div>
    <div className={flush ? "" : "p-3"}>{children}</div>
  </section>
);

// ── Standard settings table (same row standard as MilikTable lists) ──────────────────────────────
const SettingsTable = ({ columns, children, empty }) => (
  empty ? (
    <div className="px-3 py-4 text-center text-[11px] text-slate-400">{empty}</div>
  ) : (
    <table className="w-full border-collapse text-[11px]">
      <thead>
        <tr className="bg-[#0B3B2E]">
          {columns.map((c, i) => {
            const col = typeof c === "string" ? { label: c } : c;
            return (
              <th key={col.label || i} style={col.width ? { width: col.width } : undefined}
                className={`px-3 py-1.5 text-[10px] font-black uppercase tracking-widest text-white ${col.align === "right" ? "text-right" : col.align === "center" ? "text-center" : "text-left"} ${i < columns.length - 1 ? "border-r border-white/10" : ""}`}>
                {col.label}
              </th>
            );
          })}
        </tr>
      </thead>
      <tbody>{children}</tbody>
    </table>
  )
);
const settingsRowClass = (i) => `border-b border-gray-100 transition-colors hover:bg-[#EBF5EF] ${i % 2 ? "bg-slate-50/50" : "bg-white"}`;
const tdClass = "border-r border-gray-100 px-3 py-1.5";
const IconAction = ({ icon: Icon, title, onClick, danger = false, disabled = false }) => (
  <button type="button" title={title} aria-label={title} onClick={onClick} disabled={disabled}
    className={`p-1 disabled:opacity-40 ${danger ? "text-red-600 hover:bg-red-50 hover:text-red-800" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"}`}>
    <Icon size={12} />
  </button>
);
const StatusPill = ({ active, on = "Active", off = "Inactive" }) => (
  <span className={`inline-flex items-center border px-1.5 py-0.5 text-[9px] font-black uppercase ${active ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-slate-200 bg-slate-50 text-slate-500"}`}>
    {active ? on : off}
  </span>
);
// Small header button for a section (sits on the green header bar)
const HeaderButton = ({ children, onClick, disabled = false, variant = "solid" }) => (
  <button type="button" onClick={onClick} disabled={disabled}
    className={`inline-flex h-6 items-center gap-1 px-2.5 text-[10px] font-bold disabled:opacity-50 ${variant === "solid" ? "bg-[#F85A00] text-white hover:bg-[#D94E00]" : "border border-white/30 text-white hover:bg-white/10"}`}>
    {children}
  </button>
);


const Input = ({ className = "", ...props }) => (
  <input
    {...props}
    className={`h-7 w-full border border-slate-300 bg-white px-2.5 text-[12px] text-slate-800 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20 ${className}`}
  />
);


const ActionButton = ({ children, onClick, variant = "default", disabled = false }) => {
  const classes = {
    default: "border-slate-300 bg-white text-slate-700 hover:bg-slate-50",
    primary: "border-transparent bg-[#F85A00] text-white hover:bg-[#D94E00]",
    subtle: "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100",
    danger: "border-red-200 bg-red-50 text-red-700 hover:bg-red-100",
  };

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`inline-flex h-7 items-center gap-1.5 border px-3 text-[11px] font-bold disabled:cursor-not-allowed disabled:opacity-50 ${classes[variant]}`}
    >
      {children}
    </button>
  );
};

const ToggleRow = ({ checked, onChange, title, description }) => (
  <label
    className={`flex items-start gap-2.5 border px-3 py-1.5 transition ${
 checked ? "border-[#0B3B2E]/30 bg-[#EDF5F1]" : "border-slate-200 bg-white"
    } cursor-pointer hover:border-slate-300`}
  >
    <input
      type="checkbox"
      checked={checked}
      onChange={onChange}
      className="mt-0.5 h-3.5 w-3.5 border-slate-300 text-[#0B3B2E] focus:ring-[#0B3B2E]"
    />
    <div>
      <div className="text-[12px] font-bold text-slate-900">{title}</div>
      <div className="text-[10px] leading-4 text-slate-500">{description}</div>
    </div>
  </label>
);

const SettingRow = ({ title, meta, status, children }) => (
  <div className="border border-slate-200 bg-slate-50 p-3">
    <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <div className="text-[12px] font-extrabold text-slate-900">{title}</div>
          {status}
        </div>
        {meta ? <div className="mt-1.5 text-[11px] leading-4 text-slate-600">{meta}</div> : null}
      </div>
      <div className="flex flex-wrap gap-2">{children}</div>
    </div>
  </div>
);


const TERM_PRESETS = {
  pms: {
    label: "Property Management",
    description: "Default PMS labels",
    values: {},
  },
  water: {
    label: "Water Vending",
    description: "Customers, Meters, Zones",
    values: {
      tenant: "Customer", tenants: "Customers",
      unit: "Meter", units: "Meters",
      property: "Zone", properties: "Zones",
      landlord: "Owner", landlords: "Owners",
      rent: "Water Charge", lease: "Contract",
      utility: "Consumption", utilities: "Consumptions",
    },
  },
  internet: {
    label: "Internet / ISP",
    description: "Subscribers, Connections, Sites",
    values: {
      tenant: "Subscriber", tenants: "Subscribers",
      unit: "Connection", units: "Connections",
      meter: "Router", meters: "Routers",
      property: "Site", properties: "Sites",
      landlord: "Owner", landlords: "Owners",
      rent: "Subscription Fee", lease: "Service Agreement",
      utility: "Add-on", utilities: "Add-ons",
      invoice: "Invoice", invoices: "Invoices",
      receipt: "Receipt", receipts: "Receipts",
    },
  },
  storage: {
    label: "Self-Storage",
    description: "Clients, Units, Facilities",
    values: {
      tenant: "Client", tenants: "Clients",
      unit: "Storage Unit", units: "Storage Units",
      meter: "Space", meters: "Spaces",
      property: "Facility", properties: "Facilities",
      landlord: "Owner", landlords: "Owners",
      rent: "Storage Fee", lease: "Rental Agreement",
      utility: "Service", utilities: "Services",
      invoice: "Invoice", invoices: "Invoices",
      receipt: "Receipt", receipts: "Receipts",
    },
  },
};

// Sales presets only touch the sales words (scope "sales"); the presets above only touch the property-management words.
const SALE_TERM_PRESETS = {
  saleRealEstate: {
    scope: "sales", label: "Sales: Real estate", description: "Listings, Projects, Units",
    values: {},
  },
  saleLand: {
    scope: "sales", label: "Sales: Land & plots", description: "Parcels, Estates, Plots",
    values: {
      saleModule: "Land Sales",
      saleListing: "Parcel", saleListings: "Parcels",
      saleProject: "Estate", saleProjects: "Estates",
      saleUnit: "Plot", saleUnits: "Plots",
    },
  },
  saleApartments: {
    scope: "sales", label: "Sales: Developments", description: "Properties, Developments, Units",
    values: {
      saleListing: "Property", saleListings: "Properties",
      saleProject: "Development", saleProjects: "Developments",
    },
  },
  saleVehicles: {
    scope: "sales", label: "Sales: Vehicles", description: "Vehicles, Customers, Salespeople",
    values: {
      saleModule: "Vehicle Sales",
      saleListing: "Vehicle", saleListings: "Vehicles",
      saleProject: "Showroom", saleProjects: "Showrooms",
      saleUnit: "Vehicle", saleUnits: "Vehicles",
      saleBuyer: "Customer", saleBuyers: "Customers",
      saleLead: "Enquiry", saleLeads: "Enquiries",
      saleDeal: "Sale", saleDeals: "Sales",
      saleAgent: "Salesperson", saleAgents: "Salespeople",
    },
  },
  saleGeneric: {
    scope: "sales", label: "Sales: Generic items", description: "Items, Customers, Salespeople",
    values: {
      saleModule: "Sales",
      saleListing: "Item", saleListings: "Items",
      saleProject: "Group", saleProjects: "Groups",
      saleBuyer: "Customer", saleBuyers: "Customers",
      saleDeal: "Sale", saleDeals: "Sales",
      saleAgent: "Salesperson", saleAgents: "Salespeople",
    },
  },
};
const ALL_TERM_PRESETS = { ...TERM_PRESETS, ...SALE_TERM_PRESETS };

const TERM_GROUPS = [
  {
    label: "People",
    keys: ["tenant", "tenants"],
    hint: "What do you call the people who pay for your services?",
  },
  {
    label: "Spaces / Resources",
    keys: ["unit", "units", "meter", "meters"],
    hint: "What are the individual billable items or spaces called?",
  },
  {
    label: "Organisation",
    keys: ["property", "properties", "landlord", "landlords"],
    hint: "What are the owning entities and their groupings called?",
  },
  {
    label: "Commercial",
    keys: ["rent", "lease"],
    hint: "What do you call the recurring charge and the agreement?",
  },
  {
    label: "Financial",
    keys: ["invoice", "invoices", "receipt", "receipts", "utility", "utilities"],
    hint: "Financial document and charge terminology.",
  },
  {
    label: "Sales: what you sell",
    keys: ["saleModule", "saleListing", "saleListings", "saleProject", "saleProjects", "saleUnit", "saleUnits"],
    hint: "Rename the Sales module and the things it sells (cars, plots, houses, anything sold one at a time).",
  },
  {
    label: "Sales: people",
    keys: ["saleBuyer", "saleBuyers", "saleLead", "saleLeads", "saleAgent", "saleAgents"],
    hint: "What do you call buyers, prospects and your sales staff?",
  },
  {
    label: "Sales: process",
    keys: ["saleOffer", "saleOffers", "saleDeal", "saleDeals"],
    hint: "What do you call a price proposal and an agreed sale?",
  },
];

// Plural word -> its singular, so a singular and plural word share one row on the Terminology screen
const TERM_PLURAL_OF = {
  ...SALE_PLURAL_OF,
  tenants: "tenant", units: "unit", properties: "property", landlords: "landlord",
  meters: "meter", utilities: "utility", invoices: "invoice", receipts: "receipt",
};

// [singular, plural | null] pairs for a group's keys
const pairTerms = (keys) => {
  const used = new Set();
  const out = [];
  keys.forEach((k) => {
    if (used.has(k)) return;
    const plural = keys.find((other) => TERM_PLURAL_OF[other] === k);
    if (plural) used.add(plural);
    out.push([k, plural || null]);
  });
  return out;
};

const TerminologyPanel = ({ currentCompany }) => {
  const dispatch = useDispatch();
  const companySettings = useSelector(selectCompanySettings);
  const savedTerminology = companySettings?.terminology ?? {};

  const readSaved = useCallback((src) => {
    const next = {};
    Object.keys(TERM_DEFAULTS).forEach((k) => {
      next[k] = src instanceof Map ? (src.get(k) || "") : (src[k] || "");
    });
    return next;
  }, []);

  const [form, setForm] = useState(() => readSaved(savedTerminology));
  const [saving, setSaving] = useState(false);
  const [activePreset, setActivePreset] = useState(null);

  // Property-management words and Sales words are shown one section at a time, each with its own presets, so a preset's
  // effect is visible right below it. A company with only one of the two modules sees only that section.
  const hasSale = hasCompanyModule(currentCompany, "propertySale");
  const hasPms = hasCompanyModule(currentCompany, "propertyManagement");
  const [section, setSection] = useState(hasSale && !hasPms ? "sales" : "pms");
  const showTabs = hasSale && hasPms;
  const activeSection = showTabs ? section : hasSale ? "sales" : "pms";
  const isSalesSection = activeSection === "sales";
  const isSaleGroup = (g) => g.keys.every((k) => SALE_TERM_KEYS.includes(k));
  const visibleGroups = TERM_GROUPS.filter((g) => isSaleGroup(g) === isSalesSection);
  const visiblePresets = Object.entries(ALL_TERM_PRESETS).filter(([, p]) => (p.scope === "sales") === isSalesSection);
  const savedWord = (k) => (savedTerminology instanceof Map ? (savedTerminology.get(k) || "") : (savedTerminology[k] || ""));
  const sectionChanged = (id) =>
    Object.keys(TERM_DEFAULTS).some((k) => (id === "sales") === SALE_TERM_KEYS.includes(k) && (form[k] ?? "") !== savedWord(k));

  // Re-sync the form only when the SAVED words change (after Save, or a refresh from the server), not on every unrelated
  // settings update, which would silently wipe edits that are not saved yet.
  const savedKey = JSON.stringify(companySettings?.terminology ?? {});
  useEffect(() => {
    setForm(readSaved(JSON.parse(savedKey)));
  }, [savedKey, readSaved]);

  const applyPreset = (presetKey) => {
    const preset = ALL_TERM_PRESETS[presetKey];
    if (!preset) return;
    // Only reset the words in the preset's own scope so a Sales preset never clears the property-management words
    const inScope = (k) => (preset.scope === "sales") === SALE_TERM_KEYS.includes(k);
    setForm((prev) => {
      const next = { ...prev };
      Object.keys(TERM_DEFAULTS).filter(inScope).forEach((k) => {
        next[k] = preset.values[k] ?? "";
      });
      return next;
    });
    setActivePreset(presetKey);
  };

  const handleChange = (key, value) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setActivePreset(null);
  };

  const handleReset = () => {
    setForm(readSaved(companySettings?.terminology ?? {}));
    setActivePreset(null);
  };

  const handleSave = async () => {
    if (!currentCompany?._id) return;
    setSaving(true);
    try {
      // Every word is sent, a blank one as "": the server only changes words it receives, and removes a blank one, which is
      // how a preset (or clearing a field) returns a word to its default.
      const payload = {};
      Object.keys(form).forEach((k) => { payload[k] = form[k].trim(); });
      const result = await adminRequests.patch(`/company-settings/${currentCompany._id}/terminology`, { terminology: payload });
      // Update Redux directly from the response — the fetchCompanySettings guard would return
      // stale cached data if settings are already in store, so we update the terminology field directly.
      const freshTerminology = result?.data?.terminology ?? {};
      if (companySettings) {
        dispatch(getSettingsSuccess({ ...companySettings, terminology: freshTerminology }));
        tellOtherTabs("companySettings");
      } else {
        dispatch(fetchCompanySettings(currentCompany._id));
      }
      toast.success("Terminology saved.");
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to save terminology.");
    } finally {
      setSaving(false);
    }
  };

  const isDirty = Object.keys(TERM_DEFAULTS).some((k) => {
    const saved = savedTerminology instanceof Map ? (savedTerminology.get(k) || "") : (savedTerminology[k] || "");
    return form[k] !== saved;
  });

  // What a word will read as: the typed word, else a regular plural of the typed singular, else the default
  const previewWord = (k) =>
    form[k] || (SALE_PLURAL_OF[k] && form[SALE_PLURAL_OF[k]] ? `${form[SALE_PLURAL_OF[k]]}s` : TERM_DEFAULTS[k]);

  const renderTermRow = ([single, plural]) => {
    const wordInput = (key, caption, placeholder) => (
      <div key={key}>
        <div className="mb-0.5 text-[10px] font-semibold text-slate-400">{caption}</div>
        <input
          type="text"
          className={`${inputClass} ${form[key] ? "border-[#0B3B2E]/50 bg-[#F1F6F3]" : ""}`}
          value={form[key]}
          placeholder={placeholder}
          maxLength={40}
          onChange={(e) => handleChange(key, e.target.value)}
        />
      </div>
    );
    const auto = plural && SALE_PLURAL_OF[plural] && form[single] ? `Auto: ${form[single]}s` : null;
    return (
      <div key={single}>
        <div className="mb-1 text-[11px] font-bold uppercase tracking-wide text-slate-600">{single === "saleModule" ? "Module name" : TERM_DEFAULTS[single]}</div>
        <div className={`grid gap-2 ${plural ? "grid-cols-2" : "grid-cols-1"}`}>
          {wordInput(single, plural ? "Singular" : "Name", `Default: ${TERM_DEFAULTS[single]}`)}
          {plural && wordInput(plural, "Plural", auto || `Default: ${TERM_DEFAULTS[plural]}`)}
        </div>
      </div>
    );
  };

  return (
    <div className="flex min-h-full flex-col">
      <div className="flex-1 space-y-3">
        {/* Title and section tabs */}
        <div className="flex flex-wrap items-end justify-between gap-3 border-b border-slate-200">
          <div />
          {showTabs && (
            <div className="flex gap-1">
              {[["pms", "Property Management"], ["sales", "Sales"]].map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setSection(id)}
                  className={`-mb-px border border-b-0 px-4 py-1.5 text-[11px] font-bold ${section === id ? "border-slate-200 bg-white text-[#0B3B2E]" : "border-transparent text-slate-500 hover:text-[#0B3B2E]"}`}
                >
                  {label}
                  {sectionChanged(id) && <span className="ml-1 text-amber-500" title="Unsaved changes">●</span>}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Presets */}
        <div>
          <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Quick presets</p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
            {visiblePresets.map(([key, preset]) => (
              <button
                key={key}
                type="button"
                onClick={() => applyPreset(key)}
                className={`flex w-full flex-col items-start border px-3 py-2 text-left transition-colors duration-150 ${
                  activePreset === key
                    ? "border-[#0B3B2E] bg-[#0B3B2E] text-white"
                    : "border-slate-200 bg-white text-slate-700 hover:border-slate-400"
                }`}
              >
                <span className="text-[11px] font-semibold">{preset.label}</span>
                <span className={`text-[10px] ${activePreset === key ? "text-slate-300" : "text-slate-400"}`}>{preset.description}</span>
              </button>
            ))}
          </div>
          <p className="mt-1.5 text-[10px] text-slate-400">A preset fills in the words below. Nothing changes until you press Save.</p>
        </div>

        {/* What the Sales menu will read */}
        {isSalesSection && (
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1 border border-slate-200 bg-slate-50 px-3 py-2 text-[11px]">
            <span className="font-bold uppercase tracking-wide text-slate-400">Preview</span>
            <span className="font-extrabold text-[#0B3B2E]">{previewWord("saleModule")}</span>
            {["saleListings", "saleProjects", "saleUnits", "saleLeads", "saleBuyers", "saleOffers", "saleDeals", "saleAgents"].map((k) => (
              <span key={k} className="font-semibold text-slate-700">{previewWord(k)}</span>
            ))}
          </div>
        )}

        {/* Words, grouped */}
        <div className="grid grid-cols-1 gap-3 xl:grid-cols-2 2xl:grid-cols-3">
          {visibleGroups.map((group) => (
            <section key={group.label} className="border border-slate-200 bg-white">
              <div className="border-b border-slate-100 bg-slate-50 px-3 py-2">
                <p className="text-[11px] font-black uppercase tracking-wide text-slate-700">{group.label}</p>
                <p className="text-[10px] text-slate-400">{group.hint}</p>
              </div>
              <div className="space-y-3 p-3">{pairTerms(group.keys).map(renderTermRow)}</div>
            </section>
          ))}
        </div>
      </div>

      {/* Actions stay in view while scrolling */}
      <div className="sticky bottom-0 -mx-3 mt-3 flex items-center justify-between gap-3 border-t border-slate-200 bg-white/95 px-3 py-2 backdrop-blur">
        <span className={`text-[11px] ${isDirty ? "font-semibold text-amber-600" : "text-slate-400"}`}>
          {isDirty ? "You have unsaved changes." : "All changes saved."}
        </span>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={handleReset}
            disabled={!isDirty}
            className="text-[11px] text-slate-500 underline underline-offset-2 hover:text-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Discard changes
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving || !isDirty}
            className="inline-flex items-center gap-2 border border-transparent px-5 py-2 text-[11px] font-bold text-white disabled:cursor-not-allowed disabled:opacity-50"
            style={{ backgroundColor: MILIK_GREEN }}
          >
            <FaSave size={11} />
            {saving ? "Saving..." : "Save Terminology"}
          </button>
        </div>
      </div>
    </div>
  );
};

const CompanySettings = () => {
  const confirm = useConfirm();
  const navigate = useNavigate();
  const dispatch = useDispatch();
  const [searchParams, setSearchParams] = useSearchParams();
  const currentCompany = useSelector(selectCurrentCompany);
  const reduxCompanySettings = useSelector(selectCompanySettings);

  // ── Module flags ──────────────────────────────────────────────────────────
  const hasPM   = hasCompanyModule(currentCompany, "propertyManagement");
  const hasHR   = hasCompanyModule(currentCompany, "hr");
  const hasSale = hasCompanyModule(currentCompany, "propertySale");
  const hasInv  = hasCompanyModule(currentCompany, "inventory");

  const visibleTabEntries = useMemo(() =>
    Object.entries(TAB_CONFIG).filter(([, cfg]) => {
      if (!cfg.requiredModules) return true;
      return cfg.requiredModules.some((mod) => hasCompanyModule(currentCompany, mod));
    }),
    [currentCompany]
  );

  const visibleTabKeys = useMemo(
    () => new Set(visibleTabEntries.map(([k]) => k)),
    [visibleTabEntries]
  );

  const firstVisibleTab = visibleTabEntries[0]?.[0] || "expenses";

  // Module tabs — gated the same way as individual settings items (OR semantics; null = always on).
  const visibleModuleTabs = useMemo(
    () => MODULE_TABS.filter((m) => !m.requiredModules || m.requiredModules.some((mod) => hasCompanyModule(currentCompany, mod))),
    [currentCompany]
  );

  // First visible item within a given module — used when switching module tabs, so landing on a
  // module always shows its own first setting rather than whatever tab happened to be active before.
  const firstVisibleTabInModule = useCallback(
    (moduleKey) => visibleTabEntries.find(([k]) => TAB_CONFIG[k]?.module === moduleKey)?.[0],
    [visibleTabEntries]
  );

  const hasCW  = hasCompanyModule(currentCompany, "carwash");

  const [settings, setSettings] = useState(null);
  const [saleSettings, setSaleSettings] = useState(null);
  const [saleCommForm, setSaleCommForm] = useState({ rate: 3, commissionType: "percentage", whtRate: 5 });
  const [savingSaleComm, setSavingSaleComm] = useState(false);
  const [saleOwnerCommForm, setSaleOwnerCommForm] = useState({ rate: 3, commissionType: "percentage" });
  const [savingSaleOwnerComm, setSavingSaleOwnerComm] = useState(false);
  const [releaseScheduleForm, setReleaseScheduleForm] = useState({ enabled: false, ownerCommissionTiers: [], brokerCommissionTiers: [] });
  const [savingReleaseSchedule, setSavingReleaseSchedule] = useState(false);
  // WHT % payers deduct from agency commission they pay the company (fills the commission receipt form)
  const [receiptWhtRate, setReceiptWhtRate] = useState(0);
  const [savingReceiptWht, setSavingReceiptWht] = useState(false);
  const [offerLetterForm, setOfferLetterForm] = useState({ body: "" });
  const [savingOfferLetterTemplate, setSavingOfferLetterTemplate] = useState(false);
  const [salesTargetsForm, setSalesTargetsForm] = useState({ monthlyRevenue: "", annualRevenue: "" });
  const [savingSalesTargets, setSavingSalesTargets] = useState(false);
  const [saleAgreementForm, setSaleAgreementForm] = useState({ body: "" });
  const [savingSaleAgreementTemplate, setSavingSaleAgreementTemplate] = useState(false);
  const [saleAccountTemplates, setSaleAccountTemplates] = useState([]);
  const [saleAccountingDefaults, setSaleAccountingDefaults] = useState({});
  const [loadingSaleAccountTemplates, setLoadingSaleAccountTemplates] = useState(false);
  const [savingSaleAccounting, setSavingSaleAccounting] = useState(false);
  const [savingSaleSwitch, setSavingSaleSwitch] = useState(false);
  const [saleOfferRulesForm, setSaleOfferRulesForm] = useState({}); // unsaved edits only; blanks fall back to saved values
  const queryClient = useQueryClient();

  const [invPOSForm, setInvPOSForm] = useState(INV_POS_DEFAULTS);
  const [invMpesaAccounts, setInvMpesaAccounts] = useState([]); // M-Pesa accounts from Company Setup (read-only here)
  const [invEtimsCompany, setInvEtimsCompany] = useState(null); // company KRA eTIMS status (read-only here)
  const [loadingInvPOS, setLoadingInvPOS] = useState(false);
  const [savingInvPOS, setSavingInvPOS] = useState(false);
  const [dirtyInvPOS, setDirtyInvPOS] = useState(false);

  // HR tab — summary cards that link out to the full HR Setup page (/hr/setup) for the actual CRUD;
  // the payroll-components and statutory-rates records themselves live there, not duplicated here.
  const [hrPayComponents, setHrPayComponents] = useState([]);
  const [hrStatutory, setHrStatutory] = useState(null);
  const [hrLeaveTypes, setHrLeaveTypes] = useState([]);
  const [hrAppraisalCycles, setHrAppraisalCycles] = useState([]);
  const [hrKpis, setHrKpis] = useState([]);
  const [loadingHr, setLoadingHr] = useState(false);

  const [cwCashbooks, setCwCashbooks] = useState([]);
  const [cwDefaults, setCwDefaults] = useState(CW_METHODS.reduce((a, m) => { a[m] = ""; return a; }, {}));
  const [cwSavingsEnabled, setCwSavingsEnabled] = useState(true);
  const [cwSavingsAmount, setCwSavingsAmount] = useState(100);
  const [cwQueueDisplayName, setCwQueueDisplayName] = useState("");
  const [cwQueueBgImage, setCwQueueBgImage] = useState("");
  const [cwBgUploading, setCwBgUploading] = useState(false);
  const [cwDiscountMinJobPrice, setCwDiscountMinJobPrice] = useState("");
  const [cwDiscountMaxPercent, setCwDiscountMaxPercent] = useState("");
  const [cwNumberPrefixes, setCwNumberPrefixes] = useState(CW_PREFIX_DEFAULTS);
  const [cwDmgMode, setCwDmgMode] = useState("full");
  const [cwDmgValue, setCwDmgValue] = useState("");
  const [loadingCW, setLoadingCW] = useState(false);
  const [savingCW, setSavingCW] = useState(false);
  const [dirtyCW, setDirtyCW] = useState(false);
  const [cwAccountTemplates, setCwAccountTemplates] = useState([]);
  const [cwAccountingDefaults, setCwAccountingDefaults] = useState({});
  const [loadingCwAccountTemplates, setLoadingCwAccountTemplates] = useState(false);
  const [savingCwAccounting, setSavingCwAccounting] = useState(false);
  const [taxConfig, setTaxConfig] = useState(normalizeTaxConfiguration());
  const [accountingDefaults, setAccountingDefaults] = useState(normalizeAccountingDefaults());
  const [hrAccountingDefaults, setHrAccountingDefaults] = useState(normalizeHrAccountingDefaults());
  const [invAccountingDefaults, setInvAccountingDefaults] = useState(normalizeInvAccountingDefaults());
  const [savingHrAccounting, setSavingHrAccounting] = useState(false);
  const [savingInvAccounting, setSavingInvAccounting] = useState(false);
  const [autoInvoicing, setAutoInvoicing] = useState({
    enabled: false,
    billingDay: 1,
    daysInAdvance: 0,
    notifyTenants: false,
    notifyChannel: "none",
    lastRunAt: null,
    lastRunSummary: null,
    runHistory: [],
  });
  const [savingAutoInvoicing, setSavingAutoInvoicing] = useState(false);
  const [triggeringAutoInvoicing, setTriggeringAutoInvoicing] = useState(false);
  const [autoReceiptSms, setAutoReceiptSms] = useState({ enabled: false });
  const [savingAutoReceiptSms, setSavingAutoReceiptSms] = useState(false);
  const [incomeRules, setIncomeRules] = useState({ latePenaltyBeneficiary: "manager", leaseFeeBeneficiary: "manager", manualReceiptConfirmation: "on_review" });
  const [pmsBillingForm, setPmsBillingForm] = useState({
    invoicePrefix: "INV", depositInvoicePrefix: "DINV", creditNotePrefix: "CN",
    debitNotePrefix: "DN", receiptPrefix: "REC", landlordReceiptPrefix: "LRC",
    tenantCodePrefix: "TT", voucherPrefix: "PM", agreementNumberPrefix: "AGR",
    inspectionPrefix: "INSP", journalPrefix: "JRN", propertyCodePrefix: "PRO", unitCodePrefix: "U",
  });
  const [savingPmsBilling, setSavingPmsBilling] = useState(false);
  const [savingIncomeRules, setSavingIncomeRules] = useState(false);
  const [invoiceDueDateSettings, setInvoiceDueDateSettings] = useState({ defaultDueDay: 5, graceDaysBeforeOverdue: 0 });
  const [savingInvoiceDueDateSettings, setSavingInvoiceDueDateSettings] = useState(false);
  const [depositHolder, setDepositHolder] = useState({ saved: "propertyManager", value: "propertyManager" });
  const [depositHolderPreview, setDepositHolderPreview] = useState(null); // { holder, propertiesToUpdate, tenantsToUpdate, lockedTenants }
  const [depositHolderBusy, setDepositHolderBusy] = useState("");
  const [receiptPriorityOrder, setReceiptPriorityOrder] = useState(DEFAULT_RECEIPT_PRIORITY_ORDER);
  const [savingReceiptPriority, setSavingReceiptPriority] = useState(false);
  const [expenseApprovalThreshold, setExpenseApprovalThreshold] = useState("");
  const [savingExpenseApproval, setSavingExpenseApproval] = useState(false);
  const [requireDifferentApprover, setRequireDifferentApprover] = useState(true);
  const [approvalDocs, setApprovalDocs] = useState([]); // [{ key, module, label, differentApprover }]
  const [requireJournalApproval, setRequireJournalApproval] = useState(false);
  const [savingApprovalControls, setSavingApprovalControls] = useState(false);
  const [chartAccounts, setChartAccounts] = useState([]);
  // Track which company's chart of accounts is loaded via a ref so the guard
  // does NOT recreate loadChartAccounts on every successful load.
  const loadedChartAccountCompanyIdRef = React.useRef("");
  const requestedTab = searchParams.get("tab");
  // The tab bar restores only the pathname, so ?tab= is gone on a revisit — fall back to the tab
  // this page last showed rather than the first one.
  const [lastTab, setLastTab] = useTabState("/settings:tab", "");
  const fallbackTab = (lastTab && visibleTabKeys.has(lastTab)) ? lastTab : firstVisibleTab;
  const activeTab = (requestedTab && visibleTabKeys.has(requestedTab)) ? requestedTab : fallbackTab;
  useEffect(() => {
    if (requestedTab && visibleTabKeys.has(requestedTab)) setLastTab(requestedTab);
  }, [requestedTab, visibleTabKeys, setLastTab]);
  const activeModule = TAB_CONFIG[activeTab]?.module || visibleModuleTabs[0]?.key;
  const [showInactive, setShowInactive] = useTabState("/settings:showInactive", false);
  const [loading, setLoading] = useState(false);
  const [loadingAccounts, setLoadingAccounts] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savingTax, setSavingTax] = useState(false);
  const [savingAccounting, setSavingAccounting] = useState(false);
  const [showModal, setShowModal] = useState(false);
  const [modalTab, setModalTab] = useState("utilities");
  const [editingItem, setEditingItem] = useState(null);
  const [formData, setFormData] = useState(emptyForms.utilities);
  const [penaltyRules, setPenaltyRules] = useState([]);
  const [penaltyAccounts, setPenaltyAccounts] = useState([]);
  const [penaltyRuleForm, setPenaltyRuleForm] = useState(defaultPenaltyRuleForm);
  const [editingPenaltyRuleId, setEditingPenaltyRuleId] = useState("");
  const [showPenaltyRuleModal, setShowPenaltyRuleModal] = useState(false);
  const [savingPenaltyRule, setSavingPenaltyRule] = useState(false);

  const [holidays, setHolidays] = useState([]);
  const [loadingHolidays, setLoadingHolidays] = useState(false);
  const [showHolidayModal, setShowHolidayModal] = useState(false);
  const [editingHolidayId, setEditingHolidayId] = useState("");
  const [holidayForm, setHolidayForm] = useState({ name: "", date: "", recurringYearly: false, isActive: true });
  const [savingHoliday, setSavingHoliday] = useState(false);

  const [rolesList, setRolesList] = useState([]);
  const [loadingRoles, setLoadingRoles] = useState(false);
  const [showRoleEditor, setShowRoleEditor] = useState(false);
  const [editingRole, setEditingRole] = useState(null);

  useEffect(() => {
    if (!visibleTabKeys.size) return;
    const requested = searchParams.get("tab");
    if (!requested || !visibleTabKeys.has(requested)) {
      const nextParams = new URLSearchParams(searchParams);
      nextParams.set("tab", fallbackTab);
      setSearchParams(nextParams, { replace: true });
    }
  }, [visibleTabKeys, fallbackTab, searchParams, setSearchParams]);

  const switchTab = useCallback((tabKey) => {
    if (!Object.prototype.hasOwnProperty.call(TAB_CONFIG, tabKey)) return;
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set("tab", tabKey);
    setSearchParams(nextParams);
  }, [searchParams, setSearchParams]);

  const loadSettings = useCallback(async ({ silent = false } = {}) => {
    if (!currentCompany?._id) {
      setSettings(null);
      setTaxConfig(normalizeTaxConfiguration());
      setAccountingDefaults(normalizeAccountingDefaults());
      setHrAccountingDefaults(normalizeHrAccountingDefaults());
      setInvAccountingDefaults(normalizeInvAccountingDefaults());
      return;
    }

    if (!silent) setLoading(true);
    try {
      const response = await adminRequests.get(`/company-settings/${currentCompany._id}`);
      setSettings(response.data);
      // Keep the shared Redux companySettings cache (AddProperties.jsx, AddUnit.jsx,
      // PropertyCommissionSettings.jsx, TakeOnBalances.jsx) in sync with this page's own copy —
      // this page edits deposit types, utility types, billing periods etc. entirely through its
      // own local `settings` state and never otherwise touches that cache, so without this an
      // edit made here wouldn't show up on those pages until something else happened to refetch it.
      dispatch(getSettingsSuccess(response.data));
      tellOtherTabs("companySettings");
      setTaxConfig(normalizeTaxConfiguration(response.data || {}));
      setAccountingDefaults(normalizeAccountingDefaults(response.data || {}));
      setHrAccountingDefaults(normalizeHrAccountingDefaults(response.data || {}));
      setInvAccountingDefaults(normalizeInvAccountingDefaults(response.data || {}));
      const ai = response.data?.autoInvoicing || {};
      setAutoInvoicing({
        enabled: Boolean(ai.enabled),
        billingDay: Number(ai.billingDay || 1),
        daysInAdvance: Number(ai.daysInAdvance || 0),
        notifyTenants: Boolean(ai.notifyTenants),
        notifyChannel: ai.notifyChannel || "none",
        lastRunAt: ai.lastRunAt || null,
        lastRunSummary: ai.lastRunSummary || null,
        runHistory: Array.isArray(ai.runHistory) ? ai.runHistory : [],
      });
      const ars = response.data?.autoReceiptSms || {};
      setAutoReceiptSms({ enabled: Boolean(ars.enabled) });
      const dh = response.data?.depositHolderDefault === "landlord" ? "landlord" : "propertyManager";
      setDepositHolder({ saved: dh, value: dh });
      setDepositHolderPreview(null);
      const ir = response.data?.incomeRules || {};
      setIncomeRules({
        latePenaltyBeneficiary: ir.latePenaltyBeneficiary || "manager",
        leaseFeeBeneficiary: ir.leaseFeeBeneficiary || "manager",
        manualReceiptConfirmation: ir.manualReceiptConfirmation || "on_review",
      });
      setExpenseApprovalThreshold(
        response.data?.expenseApprovalThreshold != null ? String(response.data.expenseApprovalThreshold) : ""
      );
      setRequireDifferentApprover(response.data?.requireDifferentApprover !== false);
      setApprovalDocs(Array.isArray(response.data?.approvalDocuments) ? response.data.approvalDocuments : []);
      setRequireJournalApproval(response.data?.requireJournalApproval === true);
      const pb = response.data?.pmsBilling || {};
      setPmsBillingForm({
        invoicePrefix:         pb.invoicePrefix         || "INV",
        depositInvoicePrefix:  pb.depositInvoicePrefix  || "DINV",
        creditNotePrefix:      pb.creditNotePrefix      || "CN",
        debitNotePrefix:       pb.debitNotePrefix       || "DN",
        receiptPrefix:         pb.receiptPrefix         || "REC",
        landlordReceiptPrefix: pb.landlordReceiptPrefix || "LRC",
        tenantCodePrefix:      pb.tenantCodePrefix      || "TT",
        voucherPrefix:         pb.voucherPrefix         || "PM",
        agreementNumberPrefix: pb.agreementNumberPrefix || "AGR",
        inspectionPrefix:      pb.inspectionPrefix      || "INSP",
        journalPrefix:         pb.journalPrefix         || "JRN",
        propertyCodePrefix:    pb.propertyCodePrefix    || "PRO",
        unitCodePrefix:        pb.unitCodePrefix         || "U",
      });
      const dd = response.data?.invoiceDueDateSettings || {};
      setInvoiceDueDateSettings({
        defaultDueDay: Number(dd.defaultDueDay) || 5,
        graceDaysBeforeOverdue: Number.isFinite(Number(dd.graceDaysBeforeOverdue)) ? Number(dd.graceDaysBeforeOverdue) : 0,
      });
      const rap = response.data?.receiptAllocationPriority?.order;
      setReceiptPriorityOrder(
        Array.isArray(rap) && rap.length === DEFAULT_RECEIPT_PRIORITY_ORDER.length
          ? rap
          : DEFAULT_RECEIPT_PRIORITY_ORDER
      );
    } catch (error) {
      toast.error(extractErrorMessage(error));
    } finally {
      if (!silent) setLoading(false);
    }
  }, [currentCompany?._id, dispatch]);

  const loadChartAccounts = useCallback(async () => {
    if (!currentCompany?._id) {
      setChartAccounts([]);
      loadedChartAccountCompanyIdRef.current = "";
      return;
    }

    const companyId = String(currentCompany._id);
    if (loadedChartAccountCompanyIdRef.current === companyId) {
      return;
    }

    setLoadingAccounts(true);
    try {
      const query = new URLSearchParams({ business: currentCompany._id }).toString();
      const response = await adminRequests.get(`/chart-of-accounts?${query}`);
      const rows = Array.isArray(response?.data) ? response.data : [];
      setChartAccounts(rows.filter((account) => account?.isPosting !== false && account?.isHeader !== true));
      loadedChartAccountCompanyIdRef.current = companyId;
    } catch (error) {
      setChartAccounts([]);
      loadedChartAccountCompanyIdRef.current = "";
      toast.error(extractErrorMessage(error));
    } finally {
      setLoadingAccounts(false);
    }
  }, [currentCompany?._id]);

  const loadSaleSettings = useCallback(async () => {
    if (!hasSale || !currentCompany?._id) return;
    try {
      const res = await adminRequests.get("/sale/settings");
      const s = res.data?.settings;
      setSaleSettings(s || null);
      if (s?.commissionDefaults) {
        setSaleCommForm({
          rate:           s.commissionDefaults.rate           ?? 3,
          commissionType: s.commissionDefaults.commissionType ?? "percentage",
          whtRate:        s.commissionDefaults.whtRate        ?? 5,
        });
      }
      if (s?.ownerCommissionDefaults) {
        setSaleOwnerCommForm({
          rate:           s.ownerCommissionDefaults.rate           ?? 3,
          commissionType: s.ownerCommissionDefaults.commissionType ?? "percentage",
        });
      }
      setReceiptWhtRate(Number(s?.commissionReceiptDefaults?.whtRate ?? 0));
      setOfferLetterForm({ body: s?.offerLetterTemplate?.body ?? "" });
      setSalesTargetsForm({
        monthlyRevenue: s?.salesTargets?.monthlyRevenue ?? "",
        annualRevenue:  s?.salesTargets?.annualRevenue  ?? "",
      });
      setSaleAgreementForm({ body: s?.saleAgreementTemplate?.body ?? "" });
      if (s?.commissionReleaseSchedule) {
        setReleaseScheduleForm({
          enabled:               Boolean(s.commissionReleaseSchedule.enabled),
          ownerCommissionTiers:  s.commissionReleaseSchedule.ownerCommissionTiers  ?? [],
          brokerCommissionTiers: s.commissionReleaseSchedule.brokerCommissionTiers ?? [],
        });
      }
      // A Mongoose Map serializes to a plain {code: accountId} object over JSON — already exactly the
      // shape setSaleAccountingDefaultField reads/writes, no extra normalization needed.
      setSaleAccountingDefaults(s?.accountingDefaults || {});
    } catch { /* noop */ }
  }, [hasSale, currentCompany?._id]);

  // One row per PS_ACCOUNT_TEMPLATES entry (code, label, allowed type, and what would be used
  // automatically) — fetched from the backend's own registry so a new account code added there shows
  // up here with no frontend change needed.
  const loadSaleAccountTemplates = useCallback(async () => {
    if (!hasSale || !currentCompany?._id) return;
    setLoadingSaleAccountTemplates(true);
    try {
      const res = await adminRequests.get("/sale/settings/accounting-defaults/templates");
      setSaleAccountTemplates(Array.isArray(res.data?.templates) ? res.data.templates : []);
    } catch { setSaleAccountTemplates([]); }
    finally { setLoadingSaleAccountTemplates(false); }
  }, [hasSale, currentCompany?._id]);

  const loadInvPOSSettings = useCallback(async () => {
    if (!hasInv || !currentCompany?._id) return;
    setLoadingInvPOS(true);
    try {
      const d = await inventoryApi.getPOSSettings();
      if (d) {
        setInvPOSForm({
          receiptHeader:     d.receiptHeader     ?? "",
          receiptFooter:     d.receiptFooter     ?? "Thank you for your business!",
          showVATBreakdown:  d.showVATBreakdown  ?? true,
          showCashierName:   d.showCashierName   ?? true,
          showReceiptNumber: d.showReceiptNumber ?? true,
          autoReceiptPrint:  d.autoReceiptPrint  ?? true,
          receiptPaper:      d.receiptPaper      ?? "80",
          currency:          d.currency          ?? "KES",
          currencySymbol:    d.currencySymbol    ?? "Ksh",
          vatPIN:            d.vatPIN            ?? "",
          kraETIMSEnabled:   d.kraETIMSEnabled   ?? false,
          decimalPlaces:     d.decimalPlaces     ?? 2,
          defaultMarkupPercent: d.defaultMarkupPercent ?? 0,
          minMarginPercent:  d.minMarginPercent  ?? 10,
          pricesIncludeVat:  d.pricesIncludeVat  ?? false,
          maxDiscountPercent: d.maxDiscountPercent ?? 100,
          maxDiscountType:   d.maxDiscountType === "amount" ? "amount" : "percent",
          maxDiscountAmount: d.maxDiscountAmount ?? 0,
          blindClose:        d.blindClose        ?? true,
          cashierPins:       d.cashierPins       ?? false,
          requirePinPerSale: d.requirePinPerSale ?? false,
          pinIdleLockMinutes: d.pinIdleLockMinutes ?? 5,
          pinLength: String(d.pinLength ?? 4),
          allowExpiredSale:  d.allowExpiredSale  ?? false,
          cashDiffAllowed:   d.cashDiffAllowed   ?? 100,
          mpesaPromptEnabled: d.mpesaPromptEnabled ?? false,
          mpesaPromptShortCode: d.mpesaPromptShortCode ?? "",
        });
        setInvMpesaAccounts(Array.isArray(d.mpesaAccounts) ? d.mpesaAccounts : []);
        setInvEtimsCompany(d.etimsCompany || null);
        setDirtyInvPOS(false);
      }
    } catch { /* noop */ }
    finally { setLoadingInvPOS(false); }
  }, [hasInv, currentCompany?._id]);

  const loadCWSettings = useCallback(async () => {
    if (!hasCW || !currentCompany?._id) return;
    setLoadingCW(true);
    try {
      const [cbRes, s] = await Promise.all([
        carWashApi.listCashbooks(),
        carWashApi.getCarWashSettings(),
      ]);
      setCwCashbooks(normalizeListPayload(cbRes, "accounts"));
      const saved = s?.defaultCashbooks || {};
      setCwDefaults(CW_METHODS.reduce((a, m) => { a[m] = saved[m]?._id || saved[m] || ""; return a; }, {}));
      setCwSavingsEnabled(s?.savingsEnabled !== false);
      setCwSavingsAmount(Number(s?.savingsDeductionPerJob ?? 100));
      setCwQueueDisplayName(s?.queueDisplayName || "");
      setCwQueueBgImage(s?.queueBgImage || "");
      setCwDiscountMinJobPrice(String(s?.discountMinJobPrice ?? 0));
      setCwDiscountMaxPercent(String(s?.discountMaxPercent  ?? 0));
      setCwDmgMode(s?.damageDeductionMode || "full");
      setCwDmgValue(s?.damageDeductionValue != null ? String(s.damageDeductionValue) : "");
      setCwAccountingDefaults(s?.accountingDefaults || {});
      setCwNumberPrefixes({ ...CW_PREFIX_DEFAULTS, ...(s?.numberPrefixes || {}) });
      setDirtyCW(false);
    } catch { toast.error("Failed to load Car Wash settings"); }
    finally { setLoadingCW(false); }
  }, [hasCW, currentCompany?._id]);

  // One row per CW_ACCOUNT_TEMPLATES entry (code, label, allowed type, and what would be used
  // automatically) — fetched from the backend's own registry, mirroring the Property Sales tab exactly.
  const loadCwAccountTemplates = useCallback(async () => {
    if (!hasCW || !currentCompany?._id) return;
    setLoadingCwAccountTemplates(true);
    try {
      const res = await carWashApi.listAccountingDefaultTemplates();
      setCwAccountTemplates(Array.isArray(res?.templates) ? res.templates : []);
    } catch { setCwAccountTemplates([]); }
    finally { setLoadingCwAccountTemplates(false); }
  }, [hasCW, currentCompany?._id]);

  const saveCWSettings = async () => {
    setSavingCW(true);
    try {
      await carWashApi.updateCarWashSettings({
        defaultCashbooks: cwDefaults,
        savingsEnabled: cwSavingsEnabled,
        savingsDeductionPerJob: Number(cwSavingsAmount),
        queueDisplayName: cwQueueDisplayName,
        queueBgImage: cwQueueBgImage,
        discountMinJobPrice: Number(cwDiscountMinJobPrice) || 0,
        discountMaxPercent:  Number(cwDiscountMaxPercent)  || 0,
        damageDeductionMode:  cwDmgMode,
        damageDeductionValue: cwDmgMode !== "full" ? Number(cwDmgValue) || null : null,
        numberPrefixes: cwNumberPrefixes,
      });
      toast.success("Car Wash settings saved.");
      settingsChanged("carWash");
      setDirtyCW(false);
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to save Car Wash settings");
    } finally { setSavingCW(false); }
  };

  const saveInvPOSSettings = async () => {
    setSavingInvPOS(true);
    try {
      await inventoryApi.updatePOSSettings({
        ...invPOSForm,
        decimalPlaces: Number(invPOSForm.decimalPlaces),
        defaultMarkupPercent: Number(invPOSForm.defaultMarkupPercent) || 0,
        minMarginPercent: Math.min(100, Math.max(0, Number(invPOSForm.minMarginPercent) || 0)),
        maxDiscountPercent: Math.min(100, Math.max(0, Number(invPOSForm.maxDiscountPercent) || 0)),
        maxDiscountType: invPOSForm.maxDiscountType === "amount" ? "amount" : "percent",
        maxDiscountAmount: Math.max(0, Number(invPOSForm.maxDiscountAmount) || 0),
        pinIdleLockMinutes: Math.min(240, Math.max(0, Math.round(Number(invPOSForm.pinIdleLockMinutes) || 0))),
        pinLength: Number(invPOSForm.pinLength) === 6 ? 6 : 4,
        cashDiffAllowed: Math.max(0, Number(invPOSForm.cashDiffAllowed) || 0),
      });
      toast.success("POS settings saved.");
      setDirtyInvPOS(false);
      // every screen holding a copy (product form, till, receipts) picks up the new rules at once
      settingsChanged("inventoryPos");
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to save POS settings");
    } finally { setSavingInvPOS(false); }
  };

  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  useEffect(() => {
    loadSaleSettings();
  }, [loadSaleSettings]);

  useEffect(() => { loadInvPOSSettings(); }, [loadInvPOSSettings]);
  useEffect(() => { loadCWSettings(); }, [loadCWSettings]);

  const loadHrSummary = useCallback(async () => {
    if (!hasCompanyModule(currentCompany, "hr") || !currentCompany?._id) return;
    setLoadingHr(true);
    try {
      const [componentsRes, statutoryRes, leaveTypesRes, cyclesRes, kpisRes] = await Promise.all([
        adminRequests.get("/hr/pay-components"),
        adminRequests.get("/hr/statutory-config"),
        adminRequests.get("/hr/leave-types"),
        adminRequests.get("/hr/appraisal-cycles"),
        adminRequests.get("/hr/kpis"),
      ]);
      setHrPayComponents(Array.isArray(componentsRes?.data) ? componentsRes.data : []);
      setHrStatutory(statutoryRes?.data || null);
      setHrLeaveTypes(Array.isArray(leaveTypesRes?.data) ? leaveTypesRes.data : []);
      setHrAppraisalCycles(Array.isArray(cyclesRes?.data) ? cyclesRes.data : []);
      setHrKpis(Array.isArray(kpisRes?.data) ? kpisRes.data : []);
    } catch { /* summary cards degrade to "—" on failure; not worth a toast for a read-only summary */ }
    finally { setLoadingHr(false); }
  }, [currentCompany]);
  useEffect(() => { loadHrSummary(); }, [loadHrSummary]);

  const loadPenaltyRules = useCallback(async () => {
    if (!currentCompany?._id) return;
    try {
      const res = await getLatePenaltyRules(currentCompany._id);
      setPenaltyRules(Array.isArray(res?.rules) ? res.rules : []);
    } catch { setPenaltyRules([]); }
  }, [currentCompany?._id]);

  const loadPenaltyAccounts = useCallback(async () => {
    if (!currentCompany?._id) return;
    try {
      const res = await getChartOfAccounts({ business: currentCompany._id, type: "income" });
      setPenaltyAccounts(Array.isArray(res) ? res : []);
    } catch { setPenaltyAccounts([]); }
  }, [currentCompany?._id]);

  const loadHolidays = useCallback(async () => {
    if (!currentCompany?._id) return;
    setLoadingHolidays(true);
    try {
      const res = await adminRequests.get("/hr/holidays", { params: { includeInactive: "true" } });
      setHolidays(Array.isArray(res?.data) ? res.data : []);
    } catch { setHolidays([]); }
    finally { setLoadingHolidays(false); }
  }, [currentCompany?._id]);

  const loadRolesList = useCallback(async () => {
    if (!currentCompany?._id) return;
    setLoadingRoles(true);
    try {
      const res = await adminRequests.get("/roles", { params: { includeInactive: "true" } });
      setRolesList(Array.isArray(res?.data) ? res.data : []);
    } catch { setRolesList([]); }
    finally { setLoadingRoles(false); }
  }, [currentCompany?._id]);

  // Every section of the open module is on screen at once, so load what any of them needs
  const moduleSectionKeys = useMemo(
    () => new Set([...visibleTabKeys].filter((k) => TAB_CONFIG[k]?.module === activeModule)),
    [visibleTabKeys, activeModule]
  );
  useEffect(() => {
    const has = (k) => moduleSectionKeys.has(k);
    if (has("chargeTypes")) loadChartAccounts();
    if (has("accounting") || has("hrAccounting") || has("expenses")) {
      loadChartAccounts();
      // Property Sales and Car Wash accounting defaults are now cards on this same combined tab
      // (alongside General/PMS/HR/Inventory) rather than their own separate tabs.
      loadSaleAccountTemplates();
      loadCwAccountTemplates();
    }
    if (has("penaltyRules")) {
      loadPenaltyRules();
      loadPenaltyAccounts();
    }
    if (has("hrHolidays")) {
      loadHolidays();
    }
    if (has("roles")) {
      loadRolesList();
    }
  }, [loadChartAccounts, loadPenaltyRules, loadPenaltyAccounts, loadHolidays, loadRolesList, loadSaleAccountTemplates, loadCwAccountTemplates, moduleSectionKeys]);

  const activeCounts = useMemo(
    () => ({
      utilities: (settings?.utilityTypes || []).filter((item) => item?.isActive !== false).length,
      periods: (settings?.billingPeriods || []).filter((item) => item?.isActive !== false).length,
      expenseCategories: (settings?.expenseCategories || []).filter((item) => item?.isActive !== false).length,
      expenses: (settings?.expenseItems || []).filter((item) => item?.isActive !== false).length,
      deposits: (settings?.depositTypes || []).filter((item) => item?.isActive !== false).length,
      chargeTypes: (settings?.chargeTypes || []).filter((item) => item?.isActive !== false).length,
      unitTypes: (settings?.unitTypes || []).filter((item) => item?.isActive !== false).length,
      maintenanceCategories: (settings?.maintenanceCategories || []).filter((item) => item?.isActive !== false).length,
      saleStages:        (saleSettings?.pipelineStages || []).filter((i) => i.isActive !== false).length,
      saleSources:       (saleSettings?.leadSources    || []).filter((i) => i.isActive !== false).length,
      saleCustomerTypes: (saleSettings?.customerTypes  || []).filter((i) => i.isActive !== false).length,
      salePropertyTypes: (saleSettings?.propertyTypes  || []).filter((i) => i.isActive !== false).length,
      saleCommTemplates: (saleSettings?.commTemplates  || []).filter((i) => i.isActive !== false).length,
      saleChargeTypes:   (saleSettings?.saleChargeTypes || []).filter((i) => i.isActive !== false).length,
    }),
    [settings, saleSettings]
  );

  // Groups chart accounts by type. Each bucket stores both the raw account (for
  // the "Selected:" display) and a pre-mapped { value, label } option array so
  // the inline .map() in renderAccountingDefaultsGrid doesn't recreate arrays on
  // every render.
  const chartAccountOptionsByType = useMemo(() => {
    const raw = chartAccounts.reduce((acc, account) => {
      const type = String(account?.type || "").trim().toLowerCase();
      if (!type) return acc;
      if (!acc[type]) acc[type] = [];
      acc[type].push(account);
      return acc;
    }, {});
    // Pre-compute the option arrays so JSX props are stable across renders
    const mapped = {};
    for (const [type, accounts] of Object.entries(raw)) {
      mapped[type] = {
        accounts,
        options: accounts.map((a) => ({
          value: a._id,
          label: a.code ? `${a.code} — ${a.name}` : a.name,
        })),
      };
    }
    return mapped;
  }, [chartAccounts]);

  const penaltyAccountOptions = useMemo(
    () => penaltyAccounts.map((a) => ({ value: a._id, label: `${a.code ? a.code + " · " : ""}${a.name}` })),
    [penaltyAccounts]
  );

  const cwCashbookOptions = useMemo(
    () => cwCashbooks.map((cb) => ({ value: cb._id, label: `${cb.code} – ${cb.name}` })),
    [cwCashbooks]
  );

  const setAccountingDefaultField = useCallback((field, value) => {
    setAccountingDefaults((prev) => ({ ...prev, [field]: value }));
  }, []);

  const setHrAccountingDefaultField = useCallback((field, value) => {
    setHrAccountingDefaults((prev) => ({ ...prev, [field]: value }));
  }, []);

  const setInvAccountingDefaultField = useCallback((field, value) => {
    setInvAccountingDefaults((prev) => ({ ...prev, [field]: value }));
  }, []);

  const setSaleAccountingDefaultField = useCallback((code, value) => {
    setSaleAccountingDefaults((prev) => ({ ...prev, [code]: value }));
  }, []);

  const setCwAccountingDefaultField = useCallback((code, value) => {
    setCwAccountingDefaults((prev) => ({ ...prev, [code]: value }));
  }, []);

  const openCreateModal = useCallback((tabKey) => {
    setModalTab(tabKey);
    setEditingItem(null);
    setFormData({ ...emptyForms[tabKey] });
    setShowModal(true);
  }, []);

  const openEditModal = useCallback((tabKey, item) => {
    setModalTab(tabKey);
    setEditingItem(item);
    setFormData({ ...item });
    setShowModal(true);
  }, []);

  const closeModal = useCallback(() => {
    setShowModal(false);
    setEditingItem(null);
    setFormData({ ...emptyForms[modalTab] });
  }, [modalTab]);

  const collectionMap = useMemo(() => ({
    utilities: settings?.utilityTypes || [],
    periods: settings?.billingPeriods || [],
    expenseCategories: settings?.expenseCategories || [],
    expenses: settings?.expenseItems || [],
    deposits: settings?.depositTypes || [],
    chargeTypes: settings?.chargeTypes || [],
    unitTypes: settings?.unitTypes || [],
    maintenanceCategories: settings?.maintenanceCategories || [],
    saleStages:        [...(saleSettings?.pipelineStages || [])].sort((a, b) => (a.order ?? 0) - (b.order ?? 0)),
    saleSources:       saleSettings?.leadSources    || [],
    saleCustomerTypes: saleSettings?.customerTypes  || [],
    salePropertyTypes: saleSettings?.propertyTypes  || [],
    saleCommTemplates: saleSettings?.commTemplates  || [],
    saleChargeTypes:   saleSettings?.saleChargeTypes || [],
  }), [settings, saleSettings]);

  const expenseCategoryNameById = useMemo(
    () => new Map((settings?.expenseCategories || []).map((c) => [String(c._id), c.name])),
    [settings]
  );


  const saveItem = async () => {
    if (!currentCompany?._id) return;

    if (SALE_TAB_ENDPOINTS[modalTab]) {
      const endpoint = SALE_TAB_ENDPOINTS[modalTab];
      const name = String(formData?.name || "").trim();
      if (!name) { toast.error("Name is required before saving."); return; }
      // A property type also carries its extra fields and the standard fields it leaves out
      let body = { name };
      if (modalTab === "salePropertyTypes") {
        body = { name, fields: formData.fields || [], hiddenFields: formData.hiddenFields || [] };
      } else if (modalTab === "saleCommTemplates") {
        if (!formData.channel || !formData.context) { toast.error("Channel and context are required."); return; }
        if (!String(formData.body || "").trim()) { toast.error("Template body is required."); return; }
        body = {
          name,
          channel: formData.channel,
          context: formData.context,
          subject: formData.channel === "email" ? String(formData.subject || "").trim() : "",
          body: String(formData.body || "").trim(),
          isActive: formData.isActive !== false,
        };
      } else if (modalTab === "saleChargeTypes") {
        const code = String(formData.code || "").trim().toLowerCase();
        if (!editingItem?._id && !code) { toast.error("Code is required."); return; }
        const calcMethod = CHARGE_CALC_METHOD_OPTIONS.some((o) => o.value === formData.calcMethod) ? formData.calcMethod : "fixed";
        if (calcMethod !== "fixed" && !String(formData.calcValue ?? "").trim()) { toast.error("A value is required for this calculation method."); return; }
        body = {
          name,
          // Code is immutable once created (see settingsController.js's addChargeType comment) —
          // only sent when creating a new row, never on an edit.
          ...(editingItem?._id ? {} : { code }),
          treatment: formData.treatment === "fee_income" ? "fee_income" : "deposit_liability",
          isActive: formData.isActive !== false,
          calcMethod,
          calcValue: calcMethod === "fixed" ? null : Number(formData.calcValue),
          allowTBA: Boolean(formData.allowTBA),
        };
      }
      if (body.fields?.some((f) => !String(f.label || "").trim())) { toast.error("Every extra field needs a name."); return; }
      if (body.fields?.some((f) => f.kind === "select" && !(f.options || []).length)) { toast.error("A list field needs at least one choice."); return; }
      setSaving(true);
      try {
        if (editingItem?._id) {
          await adminRequests.put(`/sale/settings/${endpoint}/${editingItem._id}`, body);
        } else {
          await adminRequests.post(`/sale/settings/${endpoint}`, body);
        }
        toast.success(editingItem?._id ? "Setting updated successfully" : "Setting added successfully");
        closeModal();
        await loadSaleSettings();
      } catch (err) { toast.error(extractErrorMessage(err)); }
      finally { setSaving(false); }
      return;
    }

    const endpoint = TAB_CONFIG[modalTab]?.endpoint;
    if (!endpoint) return;

    if (!String(formData?.name || "").trim()) {
      toast.error("Name is required before saving.");
      return;
    }

    if (modalTab === "periods" && Number(formData?.durationInMonths || 0) <= 0) {
      toast.error("Duration in months must be greater than zero.");
      return;
    }

    setSaving(true);
    try {
      const payload = { ...formData };
      if (modalTab === "periods") {
        payload.durationInMonths = Number(payload.durationInMonths || 0);
        payload.durationInDays = Number(payload.durationInDays || payload.durationInMonths * 30 || 0);
      }
      if (modalTab === "expenses") {
        payload.defaultAmount = Number(payload.defaultAmount || 0);
      }
      if (modalTab === "deposits") {
        payload.defaultAmount = Number(payload.defaultAmount || 0);
        payload.refundable = payload.refundable !== false;
      }
      if (modalTab === "chargeTypes") {
        payload.defaultAmount = Number(payload.defaultAmount || 0);
        payload.lateFeeApplies = payload.lateFeeApplies === true;
        payload.incomeAccount = payload.incomeAccount || "";
        delete payload.code; // fixed once created
        delete payload.createdAt;
      }

      if (editingItem?._id) {
        await adminRequests.put(`/company-settings/${currentCompany._id}/${endpoint}/${editingItem._id}`, payload);
      } else {
        await adminRequests.post(`/company-settings/${currentCompany._id}/${endpoint}`, payload);
      }

      toast.success(editingItem?._id ? "Setting updated successfully" : "Setting added successfully");
      closeModal();
      await loadSettings({ silent: true });
    } catch (error) {
      toast.error(extractErrorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  const toggleItemStatus = async (tabKey, item, nextActive) => {
    if (!currentCompany?._id || !item?._id) return;

    if (SALE_TAB_ENDPOINTS[tabKey]) {
      const endpoint = SALE_TAB_ENDPOINTS[tabKey];
      try {
        await adminRequests.put(`/sale/settings/${endpoint}/${item._id}`, { isActive: nextActive });
        toast.success(nextActive ? "Setting reactivated successfully" : "Setting disabled successfully");
        await loadSaleSettings();
      } catch (err) { toast.error(extractErrorMessage(err)); }
      return;
    }

    const endpoint = TAB_CONFIG[tabKey]?.endpoint;
    if (!endpoint) return;
    try {
      await adminRequests.put(`/company-settings/${currentCompany._id}/${endpoint}/${item._id}`, { ...item, isActive: nextActive });
      toast.success(nextActive ? "Setting reactivated successfully" : "Setting disabled successfully");
      await loadSettings({ silent: true });
    } catch (error) {
      toast.error(extractErrorMessage(error));
    }
  };

  const archiveItem = async (tabKey, item) => {
    if (!currentCompany?._id || !item?._id) return;

    const confirmed = await confirm({
      title: "Archive Setting",
      message: `Archive ${item?.name || "this setting"}? It will stay in history but stop being available for future use.`,
      confirmText: "Archive",
    });
    if (!confirmed) return;

    if (SALE_TAB_ENDPOINTS[tabKey]) {
      const endpoint = SALE_TAB_ENDPOINTS[tabKey];
      try {
        await adminRequests.delete(`/sale/settings/${endpoint}/${item._id}`);
        toast.success("Setting archived successfully");
        await loadSaleSettings();
      } catch (err) { toast.error(extractErrorMessage(err)); }
      return;
    }

    const endpoint = TAB_CONFIG[tabKey]?.endpoint;
    if (!endpoint) return;
    try {
      const response = await adminRequests.delete(`/company-settings/${currentCompany._id}/${endpoint}/${item._id}`);
      toast.success(response?.data?.message || "Setting archived successfully");
      await loadSettings({ silent: true });
    } catch (error) {
      toast.error(extractErrorMessage(error));
    }
  };

  const handleTaxSettingChange = (key, value) => {
    setTaxConfig((prev) => ({
      ...prev,
      taxSettings: {
        ...prev.taxSettings,
        [key]: value,
      },
    }));
  };

  const handleTaxCategoryChange = (category, value) => {
    setTaxConfig((prev) => ({
      ...prev,
      taxSettings: {
        ...prev.taxSettings,
        invoiceTaxabilityByCategory: {
          ...prev.taxSettings.invoiceTaxabilityByCategory,
          [category]: value,
        },
      },
    }));
  };

  const handleTaxCodeChange = (index, key, value) => {
    setTaxConfig((prev) => ({
      ...prev,
      taxCodes: prev.taxCodes.map((code, codeIndex) =>
        codeIndex === index
          ? {
              ...code,
              [key]: key === "rate" ? Number(value || 0) : key === "isDefault" || key === "isActive" ? value : value,
            }
          : key === "isDefault" && value === true
          ? { ...code, isDefault: false }
          : code
      ),
    }));
  };

  const handleAddTaxCode = () => {
    setTaxConfig((prev) => ({
      ...prev,
      taxCodes: [
        ...prev.taxCodes,
        {
          _id: `tax-code-${Date.now()}`,
          key: `tax_code_${prev.taxCodes.length + 1}`,
          name: `Tax Code ${prev.taxCodes.length + 1}`,
          type: "vat",
          rate: Number(prev.taxSettings.defaultVatRate || 16),
          isDefault: false,
          isActive: true,
          description: "",
        },
      ],
    }));
  };

  const handleRemoveTaxCode = (index) => {
    setTaxConfig((prev) => ({
      ...prev,
      taxCodes: prev.taxCodes.filter((_, codeIndex) => codeIndex !== index),
    }));
  };

  const saveTaxConfiguration = async () => {
    if (!currentCompany?._id) return;

    const payload = buildTaxSavePayload(taxConfig);

    setSavingTax(true);
    try {
      const response = await adminRequests.put(`/company-settings/${currentCompany._id}/tax-configuration`, payload);
      const refreshedSettings = response?.data?.settings || response?.data || null;
      if (refreshedSettings) {
        setSettings(refreshedSettings);
        setTaxConfig(normalizeTaxConfiguration(refreshedSettings));
      } else {
        await loadSettings({ silent: true });
      }
      toast.success("Tax configuration saved successfully. New rules apply going forward only.");
    } catch (error) {
      toast.error(extractErrorMessage(error));
    } finally {
      setSavingTax(false);
    }
  };

  const saveAccountingDefaults = async () => {
    if (!currentCompany?._id) return;

    setSavingAccounting(true);
    try {
      await adminRequests.put(`/company-settings/${currentCompany._id}/accounting-defaults`, {
        accountingDefaults,
      });
      toast.success("Accounting defaults saved successfully. New posting flows will use these defaults going forward.");
      await loadSettings({ silent: true });
    } catch (error) {
      toast.error(extractErrorMessage(error));
    } finally {
      setSavingAccounting(false);
    }
  };

  const saveHrAccountingDefaults = async () => {
    if (!currentCompany?._id) return;

    setSavingHrAccounting(true);
    try {
      await adminRequests.put(`/company-settings/${currentCompany._id}/hr-accounting-defaults`, {
        hrAccountingDefaults,
      });
      toast.success("HR accounting defaults saved. New payroll posting flows will use these accounts.");
      await loadSettings({ silent: true });
    } catch (error) {
      toast.error(extractErrorMessage(error));
    } finally {
      setSavingHrAccounting(false);
    }
  };

  const saveInvAccountingDefaults = async () => {
    if (!currentCompany?._id) return;

    setSavingInvAccounting(true);
    try {
      await adminRequests.put(`/company-settings/${currentCompany._id}/inventory-accounting-defaults`, {
        inventoryAccountingDefaults: invAccountingDefaults,
      });
      toast.success("Inventory accounting defaults saved. New inventory and POS posting flows will use these accounts.");
      await loadSettings({ silent: true });
    } catch (error) {
      toast.error(extractErrorMessage(error));
    } finally {
      setSavingInvAccounting(false);
    }
  };

  const saveSaleAccountingDefaults = async () => {
    if (!currentCompany?._id) return;
    setSavingSaleAccounting(true);
    try {
      await adminRequests.put("/sale/settings/accounting-defaults", { accountingDefaults: saleAccountingDefaults });
      toast.success("Property Sales accounting defaults saved. New postings will use these accounts.");
      await Promise.all([loadSaleSettings(), loadSaleAccountTemplates()]);
    } catch (error) {
      toast.error(extractErrorMessage(error));
    } finally {
      setSavingSaleAccounting(false);
    }
  };

  const saveCwAccountingDefaults = async () => {
    if (!currentCompany?._id) return;
    setSavingCwAccounting(true);
    try {
      await carWashApi.updateAccountingDefaults({ accountingDefaults: cwAccountingDefaults });
      toast.success("Car Wash accounting defaults saved. New postings will use these accounts.");
      await Promise.all([loadCWSettings(), loadCwAccountTemplates()]);
    } catch (error) {
      toast.error(extractErrorMessage(error));
    } finally {
      setSavingCwAccounting(false);
    }
  };

  const renderCollectionRow = (tabKey, item, idx = 0) => {
    const isActive = item?.isActive !== false;
    return (
      <tr key={item._id} className={settingsRowClass(idx)}>
        {tabKey === "saleStages" && (
          <td className="w-8 px-3 py-1.5 border-r border-gray-100 text-center text-slate-400 font-bold">{(item.order ?? idx) + 1}</td>
        )}
        <td className="px-3 py-1.5 border-r border-gray-100 font-medium text-slate-900">{item.name || "—"}</td>
        {tabKey === "salePropertyTypes" && (
          <td className="px-3 py-1.5 border-r border-gray-100 text-slate-600">
            {(item.fields || []).length ? `${item.fields.length} extra field${item.fields.length > 1 ? "s" : ""}` : "—"}
            {(item.hiddenFields || []).length > 0 && <span className="text-slate-400">{` · ${item.hiddenFields.length} standard hidden`}</span>}
          </td>
        )}
        {tabKey === "utilities" && (
          <>
            <td className="px-3 py-1.5 border-r border-gray-100 capitalize text-slate-600">{String(item.category || "").replace(/_/g, " ") || "—"}</td>
            <td className="max-w-[200px] truncate px-3 py-1.5 border-r border-gray-100 text-slate-500">{item.description || "—"}</td>
          </>
        )}
        {tabKey === "periods" && (
          <>
            <td className="px-3 py-1.5 border-r border-gray-100 text-center text-slate-600">{item.durationInMonths ?? "—"}</td>
            <td className="px-3 py-1.5 border-r border-gray-100 text-center text-slate-600">{item.durationInDays ?? "—"}</td>
          </>
        )}
        {tabKey === "expenseCategories" && (
          <td className="max-w-[260px] truncate px-3 py-1.5 border-r border-gray-100 text-slate-500">{item.description || "—"}</td>
        )}
        {tabKey === "expenses" && (
          <>
            <td className="px-3 py-1.5 border-r border-gray-100 text-slate-600">{item.code || "—"}</td>
            <td className="px-3 py-1.5 border-r border-gray-100 text-slate-600">{expenseCategoryNameById.get(String(item.category)) || "—"}</td>
            <td className="px-3 py-1.5 border-r border-gray-100 text-right text-slate-600">{Number(item.defaultAmount || 0).toLocaleString()}</td>
          </>
        )}
        {tabKey === "deposits" && (
          <>
            <td className="px-3 py-1.5 border-r border-gray-100 text-slate-600">{item.code || "—"}</td>
            <td className="px-3 py-1.5 border-r border-gray-100 text-right text-slate-600">{Number(item.defaultAmount || 0).toLocaleString()}</td>
            <td className="px-3 py-1.5 border-r border-gray-100 text-slate-600">{item.refundable === false ? "No" : "Yes"}</td>
            <td className="max-w-[180px] truncate px-3 py-1.5 border-r border-gray-100 text-slate-500">{item.description || "—"}</td>
          </>
        )}
        {tabKey === "chargeTypes" && (
          <>
            <td className="px-3 py-1.5 border-r border-gray-100">
              <span className={`inline-flex items-center border px-1.5 py-0.5 text-[9px] font-black uppercase ${item.owner === "landlord" ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-blue-200 bg-blue-50 text-blue-700"}`}>
                {item.owner === "landlord" ? "Landlord" : "Manager"}
              </span>
            </td>
            <td className="px-3 py-1.5 border-r border-gray-100 text-slate-600">{item.billing === "one_off" ? "One-off" : "Recurring"}</td>
            <td className="px-3 py-1.5 border-r border-gray-100 text-right tabular-nums text-slate-600">{Number(item.defaultAmount || 0).toLocaleString()}</td>
            <td className="px-3 py-1.5 border-r border-gray-100 text-slate-600">{item.lateFeeApplies ? "Applies" : "—"}</td>
            <td className="px-3 py-1.5 border-r border-gray-100 text-slate-600">
              {!item.taxCodeKey ? "Company default" : item.taxCodeKey === "no_tax" ? "No tax" : (taxConfig.taxCodes.find((c) => c.key === item.taxCodeKey)?.name || item.taxCodeKey)}
            </td>
          </>
        )}
        {tabKey === "unitTypes" && (
          <>
            <td className="px-3 py-1.5 border-r border-gray-100 capitalize text-slate-600">{String(item.category || "").replace(/_/g, " ") || "—"}</td>
            <td className="max-w-[200px] truncate px-3 py-1.5 border-r border-gray-100 text-slate-500">{item.description || "—"}</td>
          </>
        )}
        {tabKey === "maintenanceCategories" && (
          <>
            <td className="px-3 py-1.5 border-r border-gray-100 capitalize text-slate-600">{item.priority || "medium"}</td>
            <td className="max-w-[200px] truncate px-3 py-1.5 border-r border-gray-100 text-slate-500">{item.description || "—"}</td>
          </>
        )}
        {tabKey === "saleCommTemplates" && (
          <>
            <td className="px-3 py-1.5 border-r border-gray-100 uppercase text-slate-600">{item.channel || "—"}</td>
            <td className="px-3 py-1.5 border-r border-gray-100 capitalize text-slate-600">{item.context || "—"}</td>
          </>
        )}
        {tabKey === "saleChargeTypes" && (
          <>
            <td className="px-3 py-1.5 border-r border-gray-100 font-mono text-slate-600">{item.code || "—"}</td>
            <td className="px-3 py-1.5 border-r border-gray-100">
              <span className={`inline-flex items-center border px-1.5 py-0.5 text-[9px] font-black uppercase ${item.treatment === "fee_income" ? "border-blue-200 bg-blue-50 text-blue-700" : "border-amber-200 bg-amber-50 text-amber-700"}`}>
                {item.treatment === "fee_income" ? "Fee Income" : "Deposit Held"}
              </span>
            </td>
          </>
        )}
        <td className={tdClass}><StatusPill active={isActive} off="Archived" /></td>
        <td className="px-2 py-1">
          <div className="flex items-center gap-0.5">
            <IconAction icon={FaEdit} title="Edit" onClick={() => openEditModal(tabKey, item)} />
            <IconAction icon={isActive ? FaToggleOn : FaToggleOff} title={isActive ? "Disable" : "Reactivate"} onClick={() => toggleItemStatus(tabKey, item, !isActive)} />
            {isActive && <IconAction icon={FaArchive} title="Archive" danger onClick={() => archiveItem(tabKey, item)} />}
          </div>
        </td>
      </tr>
    );
  };

  const [loadingDefaults, setLoadingDefaults] = React.useState(false);

  const handleLoadDefaultUnitTypes = async () => {
    if (!currentCompany?._id || loadingDefaults) return;
    setLoadingDefaults(true);
    try {
      // One at a time: each add is a separate request, and running them together made some fail
      // while others succeeded. Failures are collected so the user sees exactly what is missing.
      const missing = getMissingUnitTypeDefaults(collectionMap.unitTypes || []);
      if (missing.length === 0) {
        toast.success("All default unit types are already present.");
        return;
      }
      const failed = [];
      for (const ut of missing) {
        try {
          await adminRequests.post(`/company-settings/${currentCompany._id}/unit-types`, ut);
        } catch (err) {
          failed.push(`${ut.name} (${extractErrorMessage(err)})`);
        }
      }
      if (failed.length === 0) {
        toast.success("Default unit types loaded.");
      } else {
        toast.error(`Could not add: ${failed.join("; ")}`);
      }
      await loadSettings({ silent: true });
    } finally {
      setLoadingDefaults(false);
    }
  };

  const renderCollectionTab = (tabKey) => {
    const tab = TAB_CONFIG[tabKey];
    const list = collectionMap[tabKey] || [];
    const active = list.filter((item) => item?.isActive !== false).length;
    const archived = list.length - active;
    const rows = showInactive ? list : list.filter((item) => item?.isActive !== false);
    const singular = tab.singularLabel || tab.label.replace(/ies$/, "y").replace(/s$/, "");
    const loadSaleDefaults = async () => {
      setLoadingDefaults(true);
      try {
        await adminRequests.post(`/sale/settings/load-defaults/${SALE_TAB_ENDPOINTS[tabKey]}`);
        toast.success("Defaults loaded.");
        await loadSaleSettings();
      } catch (err) { toast.error(extractErrorMessage(err)); }
      finally { setLoadingDefaults(false); }
    };
    const columns = (COLLECTION_COLUMNS[tabKey] || []).map((h) => (h === "#" ? { label: "#", width: "40px", align: "center" } : h === "Actions" ? { label: "Actions", width: "96px" } : h === "Status" ? { label: "Status", width: "110px" } : h));

    return (
      <Card
        flush
        title={tab.label}
        subtitle={`${active} active${archived ? ` · ${archived} archived` : ""}${tab.description ? ` — ${tab.description}` : ""}`}
        action={
          <>
            {tabKey === "unitTypes" && getMissingUnitTypeDefaults(list).length > 0 && (
              <HeaderButton variant="outline" onClick={handleLoadDefaultUnitTypes} disabled={loadingDefaults}>Load defaults</HeaderButton>
            )}
            {SALE_SEEDABLE_TABS.has(tabKey) && list.length === 0 && (
              <HeaderButton variant="outline" onClick={loadSaleDefaults} disabled={loadingDefaults}>Load defaults</HeaderButton>
            )}
            <HeaderButton onClick={() => openCreateModal(tabKey)}><FaPlus size={8} /> Add {singular}</HeaderButton>
          </>
        }
      >
        <SettingsTable columns={columns} empty={rows.length === 0 ? (tab.empty || `No ${tab.label.toLowerCase()} configured yet.`) : null}>
          {rows.map((item, i) => renderCollectionRow(tabKey, item, i))}
        </SettingsTable>
      </Card>
    );
  };

  const saveIncomeRules = async () => {
    if (!currentCompany?._id) return;
    setSavingIncomeRules(true);
    try {
      const result = await adminRequests.put(`/company-settings/${currentCompany._id}/income-rules`, incomeRules);
      // Update Redux directly from the response — the fetchCompanySettings guard would return
      // stale cached data if settings are already in store, so we update the incomeRules field directly.
      const freshIncomeRules = result?.data?.incomeRules ?? incomeRules;
      if (reduxCompanySettings) {
        dispatch(getSettingsSuccess({ ...reduxCompanySettings, incomeRules: freshIncomeRules }));
        tellOtherTabs("companySettings");
      }
      toast.success("Income rules saved.");
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setSavingIncomeRules(false);
    }
  };

  const savePmsBillingPrefixes = async () => {
    if (!currentCompany?._id) return;
    setSavingPmsBilling(true);
    try {
      const result = await adminRequests.put(`/company-settings/${currentCompany._id}/pms-billing-prefixes`, pmsBillingForm);
      const fresh = result?.data?.pmsBilling ?? pmsBillingForm;
      setPmsBillingForm(fresh);
      if (reduxCompanySettings) {
        dispatch(getSettingsSuccess({ ...reduxCompanySettings, pmsBilling: fresh }));
        tellOtherTabs("companySettings");
      }
      toast.success("Document numbering prefixes saved.");
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setSavingPmsBilling(false);
    }
  };

  const saveInvoiceDueDateSettings = async () => {
    if (!currentCompany?._id) return;
    setSavingInvoiceDueDateSettings(true);
    try {
      const result = await adminRequests.put(`/company-settings/${currentCompany._id}/invoice-due-date-settings`, invoiceDueDateSettings);
      const fresh = result?.data?.invoiceDueDateSettings ?? invoiceDueDateSettings;
      setInvoiceDueDateSettings(fresh);
      if (reduxCompanySettings) {
        dispatch(getSettingsSuccess({ ...reduxCompanySettings, invoiceDueDateSettings: fresh }));
        tellOtherTabs("companySettings");
      }
      toast.success("Invoice due-date settings saved.");
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setSavingInvoiceDueDateSettings(false);
    }
  };

  const saveReceiptPriority = async () => {
    if (!currentCompany?._id) return;
    setSavingReceiptPriority(true);
    try {
      const result = await adminRequests.put(`/company-settings/${currentCompany._id}/receipt-allocation-priority`, { order: receiptPriorityOrder });
      const fresh = result?.data?.receiptAllocationPriority?.order ?? receiptPriorityOrder;
      setReceiptPriorityOrder(fresh);
      if (reduxCompanySettings) {
        dispatch(getSettingsSuccess({ ...reduxCompanySettings, receiptAllocationPriority: { order: fresh } }));
        tellOtherTabs("companySettings");
      }
      toast.success("Receipt allocation priority saved.");
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setSavingReceiptPriority(false);
    }
  };

  const moveReceiptPriorityItem = (index, direction) => {
    setReceiptPriorityOrder((order) => {
      const next = [...order];
      const target = index + direction;
      if (target < 0 || target >= next.length) return order;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  const saveExpenseApproval = async () => {
    if (!currentCompany?._id) return;
    setSavingExpenseApproval(true);
    try {
      const result = await adminRequests.put(`/company-settings/${currentCompany._id}/expense-approval-settings`, {
        expenseApprovalThreshold: expenseApprovalThreshold === "" ? null : Number(expenseApprovalThreshold),
      });
      const freshThreshold = result?.data?.expenseApprovalThreshold;
      if (reduxCompanySettings) {
        dispatch(getSettingsSuccess({ ...reduxCompanySettings, expenseApprovalThreshold: freshThreshold ?? null }));
        tellOtherTabs("companySettings");
      }
      toast.success("Expense approval settings saved.");
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setSavingExpenseApproval(false);
    }
  };

  const saveApprovalControls = async () => {
    if (!currentCompany?._id) return;
    setSavingApprovalControls(true);
    try {
      const result = await adminRequests.put(`/company-settings/${currentCompany._id}/expense-approval-settings`, {
        requireDifferentApprover,
        requireJournalApproval,
        ...(approvalDocs.length && { differentApproverByDocument: Object.fromEntries(approvalDocs.map((d) => [d.key, d.differentApprover])) }),
      });
      const fresh = result?.data?.requireDifferentApprover !== false;
      setRequireDifferentApprover(fresh);
      if (Array.isArray(result?.data?.approvalDocuments)) setApprovalDocs(result.data.approvalDocuments);
      setRequireJournalApproval(result?.data?.requireJournalApproval === true);
      if (reduxCompanySettings) {
        dispatch(getSettingsSuccess({
          ...reduxCompanySettings,
          requireDifferentApprover: fresh,
          requireJournalApproval: result?.data?.requireJournalApproval === true,
          differentApproverEnforced: Boolean(result?.data?.differentApproverEnforced),
          approvalDocuments: result?.data?.approvalDocuments ?? reduxCompanySettings.approvalDocuments,
          differentApproverEnforcedFor: result?.data?.differentApproverEnforcedFor ?? reduxCompanySettings.differentApproverEnforcedFor,
        }));
        tellOtherTabs("companySettings");
      }
      toast.success("Approval controls saved.");
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setSavingApprovalControls(false);
    }
  };

  const renderIncomeRulesTab = () => (
    <div className="space-y-3">
      <Card
        title="Expense Requisition — Approval Tier"
        subtitle="Requisitions above this amount require the separate 'Approve high-value expense requisitions' permission, in addition to the normal approve permission. Grant it per user under System Setup → Rights. Leave blank to disable tiering — every approver can approve any amount, as before."
        action={
          <ActionButton variant="primary" onClick={saveExpenseApproval} disabled={savingExpenseApproval}>
            {savingExpenseApproval ? <Spinner size="sm" /> : <FaSave />} Save
          </ActionButton>
        }
      >
        <div className="max-w-xs">
          <label className="mb-1 block text-xs font-bold text-slate-900">High-Value Approval Threshold (KES)</label>
          <input
            type="number"
            min="0"
            value={expenseApprovalThreshold}
            onChange={(e) => setExpenseApprovalThreshold(e.target.value)}
            placeholder="Leave blank to disable"
            className="h-7 w-full border border-slate-300 bg-white px-2.5 text-sm text-slate-900 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20"
          />
        </div>
      </Card>
      <Card
        title="Landlord Statement — Income Rules"
        subtitle="Control which charge types flow to the landlord's statement and which are retained as property manager income. These rules apply when generating landlord statements."
        action={
          <ActionButton variant="primary" onClick={saveIncomeRules} disabled={savingIncomeRules}>
            {savingIncomeRules ? <Spinner size="sm" /> : <FaSave />} Save Rules
          </ActionButton>
        }
      >
        <div className="space-y-3">
          {/* Fixed rules info */}
          <div className="border border-slate-200 bg-slate-50 p-3">
            <p className="mb-3 text-xs font-bold uppercase tracking-wide text-slate-500">Fixed rules (not configurable)</p>
            <div className="space-y-2">
              {[
                { label: "Rent", goes: "Landlord", color: "text-emerald-700 bg-emerald-50 border-emerald-200" },
                { label: "Utilities (water, electricity, garbage, etc.)", goes: "Landlord", color: "text-emerald-700 bg-emerald-50 border-emerald-200" },
                { label: "Service Charge", goes: "Landlord", color: "text-emerald-700 bg-emerald-50 border-emerald-200" },
                { label: "Security / Utility Deposits", goes: "Landlord (deposit section)", color: "text-blue-700 bg-blue-50 border-blue-200" },
                { label: "Management Commission", goes: "Property Manager", color: "text-rose-700 bg-rose-50 border-rose-200" },
                { label: "Other Charge (generic)", goes: "Property Manager", color: "text-rose-700 bg-rose-50 border-rose-200" },
              ].map(({ label, goes, color }) => (
                <div key={label} className="flex items-center justify-between gap-2 text-sm">
                  <span className="font-medium text-slate-700">{label}</span>
                  <span className={`rounded-full border px-2.5 py-0.5 text-xs font-bold ${color}`}>{goes}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Configurable: Late Penalties */}
          <div>
            <p className="mb-1 text-xs font-bold uppercase tracking-wide text-slate-500">Configurable</p>
            <AppSelect
              label="Late Penalty Income"
              hint="Who receives late payment penalties charged to tenants?"
              value={incomeRules.latePenaltyBeneficiary}
              onChange={(v) => setIncomeRules((p) => ({ ...p, latePenaltyBeneficiary: v }))}
              options={LATE_PENALTY_BENEFICIARY_OPTIONS}
              getLabel={(o) => o.label}
              getValue={(o) => o.value}
            />
          </div>

          {/* Configurable: Lease Fee */}
          <div>
            <AppSelect
              label="Lease Fee Income"
              hint="Who receives lease/placement fees charged to tenants? Either way, a lease fee settled through funds the landlord already holds (e.g. a landlord-held deposit) is automatically recovered from that landlord's remittance."
              value={incomeRules.leaseFeeBeneficiary}
              onChange={(v) => setIncomeRules((p) => ({ ...p, leaseFeeBeneficiary: v }))}
              options={LEASE_FEE_BENEFICIARY_OPTIONS}
              getLabel={(o) => o.label}
              getValue={(o) => o.value}
            />
          </div>

          {/* Configurable: Manual Receipt Confirmation */}
          <div>
            <AppSelect
              label="Manual Receipt Confirmation"
              hint="Applies to receipts entered by hand (New Receipt / Add Receipt). Automated feeds like M-Pesa are unaffected."
              value={incomeRules.manualReceiptConfirmation}
              onChange={(v) => setIncomeRules((p) => ({ ...p, manualReceiptConfirmation: v }))}
              options={MANUAL_RECEIPT_CONFIRMATION_OPTIONS}
              getLabel={(o) => o.label}
              getValue={(o) => o.value}
            />
          </div>
        </div>
      </Card>
    </div>
  );

  const PMS_NUMBERING_FIELDS = [
    { key: "invoicePrefix", label: "Rent Invoice Prefix", placeholder: "INV" },
    { key: "depositInvoicePrefix", label: "Deposit Invoice Prefix", placeholder: "DINV" },
    { key: "creditNotePrefix", label: "Credit Note Prefix", placeholder: "CN" },
    { key: "debitNotePrefix", label: "Debit Note Prefix", placeholder: "DN" },
    { key: "receiptPrefix", label: "Rent Receipt Prefix", placeholder: "REC" },
    { key: "landlordReceiptPrefix", label: "Landlord Receipt Prefix", placeholder: "LRC" },
    { key: "tenantCodePrefix", label: "Tenant Code Prefix", placeholder: "TT" },
    { key: "voucherPrefix", label: "Payment Voucher Prefix", placeholder: "PM" },
    { key: "agreementNumberPrefix", label: "Lease Agreement Prefix", placeholder: "AGR" },
    { key: "inspectionPrefix", label: "Inspection Number Prefix", placeholder: "INSP" },
    { key: "journalPrefix", label: "Journal Entry Prefix", placeholder: "JRN" },
    { key: "propertyCodePrefix", label: "Property Code Prefix", placeholder: "PRO" },
    { key: "unitCodePrefix", label: "Unit Code Prefix", placeholder: "U" },
  ];

  const renderPmsNumberingTab = () => (
    <Card
      title="Document Numbering"
      subtitle="Prefixes used when generating the next invoice/receipt/note number. Changing a prefix does not renumber past documents, and numbering continues from where it left off."
      action={
        <ActionButton variant="primary" onClick={savePmsBillingPrefixes} disabled={savingPmsBilling}>
          {savingPmsBilling ? <Spinner size="sm" /> : <FaSave />} Save
        </ActionButton>
      }
    >
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        {PMS_NUMBERING_FIELDS.map(({ key, label, placeholder }) => (
          <div key={key}>
            <label className="mb-1 block text-xs font-bold text-slate-700">{label}</label>
            <Input
              value={pmsBillingForm[key]}
              onChange={(e) => setPmsBillingForm((f) => ({ ...f, [key]: e.target.value }))}
              placeholder={placeholder}
            />
          </div>
        ))}
      </div>
    </Card>
  );

  const RECEIPT_PRIORITY_LABELS = {
    rent: "Rent",
    deposit: "Deposit",
    utility: "Utility",
    late_penalty: "Late Penalty",
    debit_note: "Debit Note",
    other: "Other (fallback)",
  };

  const renderInvoiceDueDatesTab = () => (
    <Card
      title="Invoice Due Dates"
      subtitle="Controls when newly created invoices fall due, and how many days after the due date an invoice is counted as overdue on the dashboard and aging reports. Changing this does not alter already-created invoices, and is independent of each late payment rule's own grace period."
      action={
        <ActionButton variant="primary" onClick={saveInvoiceDueDateSettings} disabled={savingInvoiceDueDateSettings}>
          {savingInvoiceDueDateSettings ? <Spinner size="sm" /> : <FaSave />} Save
        </ActionButton>
      }
    >
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <div>
          <label className="mb-1 block text-xs font-bold text-slate-700">Default Due Day (1–28)</label>
          <Input
            type="number"
            min={1}
            max={28}
            value={invoiceDueDateSettings.defaultDueDay}
            onChange={(e) => setInvoiceDueDateSettings((s) => ({ ...s, defaultDueDay: Number(e.target.value) }))}
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-bold text-slate-700">Grace Days Before Overdue (0–30)</label>
          <Input
            type="number"
            min={0}
            max={30}
            value={invoiceDueDateSettings.graceDaysBeforeOverdue}
            onChange={(e) => setInvoiceDueDateSettings((s) => ({ ...s, graceDaysBeforeOverdue: Number(e.target.value) }))}
          />
        </div>
      </div>
    </Card>
  );

  const DEPOSIT_HOLDER_LABEL = { propertyManager: "Management Company", landlord: "Landlord" };

  // Picking a holder shows what saving would change before anything is written.
  const chooseDepositHolder = async (value) => {
    if (!currentCompany?._id || !value) return;
    setDepositHolder((prev) => ({ ...prev, value }));
    setDepositHolderPreview(null);
    if (value === depositHolder.saved) return;
    setDepositHolderBusy("preview");
    try {
      const res = await adminRequests.get(`/company-settings/${currentCompany._id}/deposit-holder/preview`, { params: { holder: value } });
      setDepositHolderPreview(res?.data || null);
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setDepositHolderBusy("");
    }
  };

  const saveDepositHolder = async () => {
    if (!currentCompany?._id || depositHolder.value === depositHolder.saved) return;
    const label = DEPOSIT_HOLDER_LABEL[depositHolder.value];
    const p = depositHolderPreview;
    const ok = await confirm({
      title: `Deposits held by ${label}?`,
      message: p
        ? `New properties and tenants will default to ${label}. ${p.propertiesToUpdate} existing ${p.propertiesToUpdate === 1 ? "property" : "properties"} and ${p.tenantsToUpdate} ${p.tenantsToUpdate === 1 ? "tenant" : "tenants"} will change to ${label}.${p.lockedTenants?.length ? ` ${p.lockedTenants.length} ${p.lockedTenants.length === 1 ? "tenant keeps its" : "tenants keep their"} current holder because deposit money is already held or invoiced.` : ""} Posted invoices and receipts do not change.`
        : `New properties and tenants will default to ${label}, and existing ones will change to match.`,
      confirmText: "Save",
    });
    if (!ok) return;
    setDepositHolderBusy("save");
    try {
      const res = await adminRequests.put(`/company-settings/${currentCompany._id}/deposit-holder`, { holder: depositHolder.value });
      const saved = res?.data?.depositHolderDefault || depositHolder.value;
      setDepositHolder({ saved, value: saved });
      setDepositHolderPreview(res?.data?.lockedTenants?.length ? { holder: saved, propertiesToUpdate: 0, tenantsToUpdate: 0, lockedTenants: res.data.lockedTenants, applied: true } : null);
      if (reduxCompanySettings) dispatch(getSettingsSuccess({ ...reduxCompanySettings, depositHolderDefault: saved }));
      tellOtherTabs("companySettings");
      dispatch(getProperties({ business: currentCompany._id })); // tenant forms read each property's holder
      toast.success(`Deposit holder saved. ${res?.data?.propertiesUpdated || 0} properties and ${res?.data?.tenantsUpdated || 0} tenants updated.`);
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setDepositHolderBusy("");
    }
  };

  const renderDepositHolderTab = () => {
    if (isSelfManagingLandlordCompany(currentCompany || {})) {
      return (
        <Card title="Deposit Holder" subtitle="In self-managing mode the landlord always holds tenant deposits." />
      );
    }
    const p = depositHolderPreview;
    const changed = depositHolder.value !== depositHolder.saved;
    return (
      <Card
        flush
        title="Deposit Holder"
        subtitle="Who holds tenant deposits by default. New properties start with it, Add Tenant picks it up from the property, and saving brings existing properties and tenants in line. Pure Letting properties always stay with the landlord. Posted invoices and receipts never change."
        action={
          <ActionButton variant="primary" onClick={saveDepositHolder} disabled={!changed || Boolean(depositHolderBusy)}>
            {depositHolderBusy === "save" ? <Spinner size="sm" /> : <FaSave />} Save
          </ActionButton>
        }
      >
        <div className="flex flex-wrap items-end gap-3 px-3 py-2">
          <div className="w-64">
            <label className="mb-1 block text-xs font-bold text-slate-700">Deposits held by</label>
            <AppSelect
              value={depositHolder.value}
              onChange={(v) => chooseDepositHolder(v)}
              options={[
                { value: "propertyManager", label: "Management Company" },
                { value: "landlord", label: "Landlord" },
              ]}
            />
          </div>
          {depositHolderBusy === "preview" && <span className="pb-1.5 text-xs text-slate-500"><Spinner size="sm" /> Checking existing records…</span>}
          {p && !p.applied && (
            <span className="pb-1.5 text-xs font-semibold text-slate-700">
              Saving changes {p.propertiesToUpdate} {p.propertiesToUpdate === 1 ? "property" : "properties"} and {p.tenantsToUpdate} {p.tenantsToUpdate === 1 ? "tenant" : "tenants"} to {DEPOSIT_HOLDER_LABEL[p.holder]}.
            </span>
          )}
        </div>
        {p?.lockedTenants?.length > 0 && (
          <>
            <div className="border-t border-slate-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800">
              {p.lockedTenants.length} {p.lockedTenants.length === 1 ? "tenant keeps its" : "tenants keep their"} current holder: deposit money is already held or invoiced under it. Change them one by one after their deposit is refunded or applied.
            </div>
            <SettingsTable columns={["Tenant", "Unit", "Current holder", { label: "Deposit held", align: "right" }, "Why"]}>
              {p.lockedTenants.map((t, i) => (
                <tr key={t._id} className={settingsRowClass(i)}>
                  <td className="px-3 py-1.5 border-r border-gray-100 font-medium text-slate-900">{t.name || "—"}{t.tenantCode ? <span className="text-slate-400"> · {t.tenantCode}</span> : null}</td>
                  <td className="px-3 py-1.5 border-r border-gray-100 text-slate-600">{t.unitNumber || "—"}</td>
                  <td className="px-3 py-1.5 border-r border-gray-100 text-slate-600">{t.currentHolder}</td>
                  <td className="px-3 py-1.5 border-r border-gray-100 text-right tabular-nums text-slate-600">{Number(t.depositHeld || 0).toLocaleString()}</td>
                  <td className="px-3 py-1.5 text-slate-500">{t.reason === "deposit_held" ? "Deposit held" : "Deposit invoice unpaid"}</td>
                </tr>
              ))}
            </SettingsTable>
          </>
        )}
      </Card>
    );
  };

  const renderReceiptPriorityTab = () => (
    <Card
      title="Receipt Allocation Priority"
      subtitle="The order in which a tenant payment settles outstanding charges when it's auto-allocated. A single invoice's own priority override (if set) still wins over this order, and the admin's manual payment-reallocation tool is unaffected."
      action={
        <ActionButton variant="primary" onClick={saveReceiptPriority} disabled={savingReceiptPriority}>
          {savingReceiptPriority ? <Spinner size="sm" /> : <FaSave />} Save
        </ActionButton>
      }
    >
      <div className="max-w-sm space-y-2">
        {receiptPriorityOrder.map((group, index) => (
          <div key={group} className="flex items-center justify-between border border-slate-200 bg-white px-3 py-2">
            <span className="text-sm font-semibold text-slate-800">{index + 1}. {RECEIPT_PRIORITY_LABELS[group] || group}</span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => moveReceiptPriorityItem(index, -1)}
                disabled={index === 0}
                className="p-1 text-slate-500 hover:bg-slate-100 disabled:opacity-30"
              >
                <FaChevronUp size={12} />
              </button>
              <button
                type="button"
                onClick={() => moveReceiptPriorityItem(index, 1)}
                disabled={index === receiptPriorityOrder.length - 1}
                className="p-1 text-slate-500 hover:bg-slate-100 disabled:opacity-30"
              >
                <FaChevronDown size={12} />
              </button>
            </div>
          </div>
        ))}
        <button
          type="button"
          onClick={() => setReceiptPriorityOrder(DEFAULT_RECEIPT_PRIORITY_ORDER)}
          className="text-xs font-semibold text-[#0B3B2E] underline hover:no-underline"
        >
          Reset to default order
        </button>
      </div>
    </Card>
  );

  const saveAutoInvoicing = async () => {
    if (!currentCompany?._id) return;
    setSavingAutoInvoicing(true);
    try {
      const res = await adminRequests.put(`/company-settings/${currentCompany._id}/auto-invoicing`, {
        enabled: autoInvoicing.enabled,
        billingDay: autoInvoicing.billingDay,
        daysInAdvance: autoInvoicing.daysInAdvance,
        notifyTenants: autoInvoicing.notifyTenants,
        notifyChannel: autoInvoicing.notifyChannel,
      });
      const ai = res?.data?.autoInvoicing || {};
      setAutoInvoicing((prev) => ({
        ...prev,
        ...ai,
        runHistory: Array.isArray(ai.runHistory) ? ai.runHistory : prev.runHistory,
      }));
      toast.success("Auto invoicing settings saved.");
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setSavingAutoInvoicing(false);
    }
  };

  const triggerAutoInvoicing = async () => {
    if (!currentCompany?._id) return;
    setTriggeringAutoInvoicing(true);
    try {
      const res = await adminRequests.post(`/company-settings/${currentCompany._id}/auto-invoicing/trigger`);
      toast.success(res?.data?.message || "Auto invoicing run complete.");
      await loadSettings({ silent: true });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setTriggeringAutoInvoicing(false);
    }
  };

  const saveAutoReceiptSms = async () => {
    if (!currentCompany?._id) return;
    setSavingAutoReceiptSms(true);
    try {
      const res = await adminRequests.put(`/company-settings/${currentCompany._id}/auto-receipt-sms`, {
        enabled: autoReceiptSms.enabled,
      });
      const ars = res?.data?.autoReceiptSms || {};
      setAutoReceiptSms({ enabled: Boolean(ars.enabled) });
      toast.success("Auto receipt SMS setting saved.");
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setSavingAutoReceiptSms(false);
    }
  };

  const renderAutoReceiptSmsTab = () => (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 border border-slate-200 bg-slate-50 px-3 py-2">
        <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold ${autoReceiptSms.enabled ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-slate-200 bg-white text-slate-500"}`}>
          <span className={`h-1.5 w-1.5 rounded-full ${autoReceiptSms.enabled ? "bg-emerald-500" : "bg-slate-400"}`} />
          {autoReceiptSms.enabled ? "Enabled" : "Disabled"}
        </span>
      </div>

      <Card
        title="Automatic Receipt SMS"
        subtitle="Text a tenant their receipt confirmation — amount, receipt number and current balance — the moment a genuine payment is confirmed. Uses the Receipt SMS template under SMS Templates; wording there can still be customized."
        action={
          <ActionButton variant="primary" onClick={saveAutoReceiptSms} disabled={savingAutoReceiptSms}>
            {savingAutoReceiptSms ? <Spinner size="sm" /> : <FaSave />} Save Settings
          </ActionButton>
        }
      >
        <ToggleRow
          checked={autoReceiptSms.enabled}
          onChange={(e) => setAutoReceiptSms({ enabled: e.target.checked })}
          title="Enable automatic receipt SMS"
          description="Sends automatically for cash, bank, M-Pesa and other genuine incoming payments. Deposit-settlement payments (charges settled from a landlord-held deposit, not new tenant money) are never auto-texted."
        />
      </Card>
    </div>
  );

  const autoInvoicingNextTrigger = useMemo(() => {
    if (!autoInvoicing.enabled) return null;
    const bd = Math.max(1, Math.min(28, Number(autoInvoicing.billingDay) || 1));
    const adv = Math.max(0, Math.min(14, Number(autoInvoicing.daysInAdvance) || 0));
    const triggerDay = bd - adv;
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth();
    let candidate;
    if (triggerDay >= 1) {
      candidate = new Date(year, month, triggerDay);
      if (candidate <= now) candidate = new Date(year, month + 1, triggerDay);
    } else {
      const prevLastDay = new Date(year, month, 0).getDate();
      candidate = new Date(year, month - 1, prevLastDay + triggerDay);
      if (candidate <= now) {
        const nextPrevLastDay = new Date(year, month + 1, 0).getDate();
        candidate = new Date(year, month, nextPrevLastDay + triggerDay);
      }
    }
    return candidate;
  }, [autoInvoicing.enabled, autoInvoicing.billingDay, autoInvoicing.daysInAdvance]);

  const renderAutoInvoicingTab = () => (
    <div className="space-y-3">
      {/* Status summary strip */}
      <div className="flex flex-wrap items-center gap-2 border border-slate-200 bg-slate-50 px-3 py-2">
        <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold ${autoInvoicing.enabled ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-slate-200 bg-white text-slate-500"}`}>
          <span className={`h-1.5 w-1.5 rounded-full ${autoInvoicing.enabled ? "bg-emerald-500" : "bg-slate-400"}`} />
          {autoInvoicing.enabled ? "Enabled" : "Disabled"}
        </span>
        {autoInvoicing.enabled && autoInvoicingNextTrigger && (
          <span className="text-[11px] text-slate-600">
            Next run: <strong className="text-slate-800">
              {autoInvoicingNextTrigger.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" })}
            </strong>
            {" "}(billing day {autoInvoicing.billingDay}{autoInvoicing.daysInAdvance > 0 ? `, ${autoInvoicing.daysInAdvance}d advance` : ""})
          </span>
        )}
        {autoInvoicing.notifyTenants && autoInvoicing.notifyChannel !== "none" && (
          <span className="inline-flex items-center gap-1 rounded-full border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-bold text-blue-700">
            Notify: {autoInvoicing.notifyChannel === "both" ? "SMS + Email" : String(autoInvoicing.notifyChannel).toUpperCase()}
          </span>
        )}
        {autoInvoicing.runHistory?.length > 0 && (
          <span className="ml-auto text-[11px] text-slate-400">{autoInvoicing.runHistory.length} run{autoInvoicing.runHistory.length !== 1 ? "s" : ""} recorded</span>
        )}
      </div>

      <Card
        title="Automatic Rent Invoicing"
        subtitle="Configure when rent invoices are automatically generated each month for active tenants. Invoices are created with an idempotency key — running twice in a month is safe."
        action={
          <ActionButton variant="primary" onClick={saveAutoInvoicing} disabled={savingAutoInvoicing}>
            {savingAutoInvoicing ? <Spinner size="sm" /> : <FaSave />} Save Settings
          </ActionButton>
        }
      >
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <ToggleRow
            checked={autoInvoicing.enabled}
            onChange={(e) => setAutoInvoicing((p) => ({ ...p, enabled: e.target.checked }))}
            title="Enable automatic invoicing"
            description="When enabled, rent invoices are generated daily at 08:00 EAT on the configured trigger day."
          />
          <ToggleRow
            checked={autoInvoicing.notifyTenants}
            onChange={(e) => setAutoInvoicing((p) => ({ ...p, notifyTenants: e.target.checked }))}
            title="Notify tenants on invoice creation"
            description="Send a notification to tenants when their monthly rent invoice is auto-generated."
          />

          <div>
            <AppSelect
              label="Billing Day"
              hint="1–28, day of month rent is due"
              value={autoInvoicing.billingDay}
              onChange={(v) => setAutoInvoicing((p) => ({ ...p, billingDay: Number(v ?? 1) }))}
              options={BILLING_DAY_OPTIONS}
              size="sm"
            />
            <p className="mt-1 text-[11px] text-slate-500">
              Invoices for billing day {autoInvoicing.billingDay} will be generated{" "}
              {autoInvoicing.daysInAdvance > 0
                ? `${autoInvoicing.daysInAdvance} day(s) in advance (on the ${Math.max(1, autoInvoicing.billingDay - autoInvoicing.daysInAdvance)}${autoInvoicing.billingDay - autoInvoicing.daysInAdvance === 1 ? "st" : autoInvoicing.billingDay - autoInvoicing.daysInAdvance === 2 ? "nd" : autoInvoicing.billingDay - autoInvoicing.daysInAdvance === 3 ? "rd" : "th"})`
                : "on the billing day itself"}.
            </p>
          </div>

          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700">
              Days in Advance <span className="font-normal text-slate-500">(0 = same day, max 14)</span>
            </label>
            <div className="flex items-center gap-3">
              <input
                type="range"
                min={0}
                max={14}
                step={1}
                value={autoInvoicing.daysInAdvance}
                onChange={(e) => setAutoInvoicing((p) => ({ ...p, daysInAdvance: Number(e.target.value) }))}
                className="h-2 w-full cursor-pointer accent-emerald-700"
              />
              <span className="w-8 text-center text-sm font-bold text-slate-700">{autoInvoicing.daysInAdvance}</span>
            </div>
            <p className="mt-1 text-[11px] text-slate-500">
              Generate invoices this many days before the billing day so tenants have advance notice.
            </p>
          </div>

          {autoInvoicing.notifyTenants && (
            <AppSelect
              label="Notification Channel"
              hint="Requires configured SMS / email profile"
              value={autoInvoicing.notifyChannel}
              onChange={(v) => setAutoInvoicing((p) => ({ ...p, notifyChannel: v ?? "none" }))}
              options={NOTIFY_CHANNEL_OPTIONS}
              size="sm"
            />
          )}
        </div>

        <div className="mt-3 border border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px] leading-4 text-slate-600">
          <strong className="text-slate-800">How it works:</strong> Daily at 08:00 EAT the system checks all active leases.
          Monthly leases are invoiced every month; quarterly/semi-annual/annual leases only in their billing cycle months (calculated from lease start date).
          Each lease uses its own <strong>Payment Due Day</strong> for the invoice due date.
          To exclude a single lease from auto-invoicing, disable the <strong>Auto Invoice</strong> toggle on that lease — no need to change settings here.
        </div>
      </Card>

      <Card title="Manual Trigger & Run History" subtitle="Run the auto invoicing process right now for this company. Safe to run multiple times — duplicate invoices are skipped automatically.">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="text-xs text-slate-600">
            {autoInvoicing.lastRunAt ? (
              <>
                <span className="font-semibold">Last run:</span>{" "}
                {new Date(autoInvoicing.lastRunAt).toLocaleString("en-GB", {
                  day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
                })}{" "}
                {autoInvoicing.lastRunSummary && (
                  <span className="text-slate-500">— {autoInvoicing.lastRunSummary}</span>
                )}
              </>
            ) : (
              <span className="text-slate-400 italic">No runs recorded yet.</span>
            )}
          </div>
          <ActionButton variant="primary" onClick={triggerAutoInvoicing} disabled={triggeringAutoInvoicing}>
            {triggeringAutoInvoicing ? <Spinner size="sm" /> : <FaPlay />}
            {triggeringAutoInvoicing ? "Running..." : "Run Now"}
          </ActionButton>
        </div>

        {autoInvoicing.runHistory?.length > 0 && (
          <div className="mt-3 border-t border-slate-100 pt-3">
            <div className="mb-2 text-[11px] font-bold uppercase tracking-wide text-slate-400">
              Recent Runs (last {autoInvoicing.runHistory.length})
            </div>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-[11px]">
                <thead>
                  <tr className="bg-[#0B3B2E] text-white">
                    <th className="border-r border-white/10 px-3 py-1.5 text-left font-bold">Run At</th>
                    <th className="border-r border-white/10 px-3 py-1.5 text-center font-bold">Created</th>
                    <th className="border-r border-white/10 px-3 py-1.5 text-center font-bold">Skipped</th>
                    <th className="border-r border-white/10 px-3 py-1.5 text-center font-bold">Errors</th>
                    <th className="px-3 py-1.5 text-left font-bold">Source</th>
                  </tr>
                </thead>
                <tbody>
                  {autoInvoicing.runHistory.map((run, i) => (
                    <tr
                      key={i}
                      className={`border-b border-slate-100 ${i % 2 === 0 ? "bg-white" : "bg-slate-50"}`}
                    >
                      <td className="border-r border-slate-100 px-3 py-1.5 text-slate-700">
                        {run.runAt
                          ? new Date(run.runAt).toLocaleString("en-GB", {
                              day: "2-digit", month: "short", year: "numeric",
                              hour: "2-digit", minute: "2-digit",
                            })
                          : "—"}
                      </td>
                      <td className="border-r border-slate-100 px-3 py-1.5 text-center font-bold text-emerald-700">
                        {run.created ?? 0}
                      </td>
                      <td className="border-r border-slate-100 px-3 py-1.5 text-center text-slate-500">
                        {run.skipped ?? 0}
                      </td>
                      <td className={`border-r border-slate-100 px-3 py-1.5 text-center font-bold ${Number(run.errors) > 0 ? "text-rose-600" : "text-slate-400"}`}>
                        {run.errors ?? 0}
                      </td>
                      <td className="px-3 py-1.5 capitalize text-slate-500">
                        {run.triggeredBy || "cron"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Card>
    </div>
  );

  const renderTaxTab = () => (
    <div className="space-y-3">
      <Card
        title="Tax Configuration"
        subtitle="These are company-wide future-facing defaults for invoices and commission tax handling. Saving here does not restate posted invoices or processed statements."
        action={
          <ActionButton variant="primary" onClick={saveTaxConfiguration} disabled={savingTax}>
            {savingTax ? <Spinner size="sm" /> : <FaSave />} Save Tax Configuration
          </ActionButton>
        }
      >
        <div className="border border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] leading-4 text-amber-800">
          Use this screen to define future default tax behavior. Historical financial truth remains intact.
        </div>

        <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
          <ToggleRow
            checked={taxConfig.taxSettings.enabled}
            onChange={(e) => handleTaxSettingChange("enabled", e.target.checked)}
            title="Enable tax engine"
            description="Turns on structured VAT / tax handling for future invoice and statement calculations."
          />
          <ToggleRow
            checked={taxConfig.taxSettings.invoiceTaxableByDefault}
            onChange={(e) => handleTaxSettingChange("invoiceTaxableByDefault", e.target.checked)}
            title="Invoices taxable by default"
            description="Used as the fallback taxability rule when category-specific rules are not stricter."
          />
          <AppSelect
            label="Default Tax Mode"
            value={taxConfig.taxSettings.defaultTaxMode}
            onChange={(v) => handleTaxSettingChange("defaultTaxMode", v ?? "exclusive")}
            options={TAX_MODE_OPTIONS}
            size="sm"
          />
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700">Default VAT Rate (%)</label>
            <Input
              type="number"
              min="0"
              step="0.01"
              value={taxConfig.taxSettings.defaultVatRate}
              onChange={(e) => handleTaxSettingChange("defaultVatRate", Number(e.target.value || 0))}
            />
          </div>
          <AppSelect
            label="Default Tax Code"
            value={taxConfig.taxSettings.defaultTaxCodeKey}
            onChange={(v) => handleTaxSettingChange("defaultTaxCodeKey", v ?? "")}
            options={taxConfig.taxCodes.map((code) => ({
              value: code.key,
              label: `${code.name} (${code.key})`,
            }))}
            size="sm"
          />
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700">Output VAT Account Code</label>
            <Input
              value={taxConfig.taxSettings.outputVatAccountCode}
              onChange={(e) => handleTaxSettingChange("outputVatAccountCode", e.target.value)}
              placeholder="2140"
            />
          </div>
          <AppSelect
            label="Rounding Precision"
            value={taxConfig.taxSettings.roundingPrecision}
            onChange={(v) => handleTaxSettingChange("roundingPrecision", Number(v ?? 2))}
            options={ROUNDING_PRECISION_OPTIONS}
            size="sm"
          />
        </div>

        <div className="mt-5 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
          {[
            ["rent", "Rent invoices"],
            ["utility", "Utility invoices"],
            ["penalty", "Penalty invoices"],
            ["deposit", "Deposit invoices"],
          ].map(([key, label]) => (
            <ToggleRow
              key={key}
              checked={taxConfig.taxSettings.invoiceTaxabilityByCategory[key]}
              onChange={(e) => handleTaxCategoryChange(key, e.target.checked)}
              title={label}
              description={`Future default taxability for ${label.toLowerCase()}.`}
            />
          ))}
        </div>

        <div className="mt-5 border-t border-slate-100 pt-4">
          <p className="mb-3 text-xs font-bold text-slate-700">KRA Statutory Tax Rates</p>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700">
                Monthly Rental Income (MRI) Tax Rate (%)
              </label>
              <Input
                type="number"
                min="0"
                max="100"
                step="0.1"
                value={Number(((taxConfig.mriRate ?? 0.075) * 100).toFixed(4)).toString()}
                onChange={(e) => setTaxConfig((prev) => ({ ...prev, mriRate: Number(e.target.value || 0) / 100 }))}
                placeholder="7.5"
              />
              <p className="mt-1 text-[11px] text-slate-500">
                Applied to gross residential rent on the MRI Tax Summary Report. KRA rate effective Jan 2024: 7.5%. Update here when KRA revises it.
              </p>
            </div>
          </div>
        </div>
      </Card>

      <Card
        title="Tax Codes"
        subtitle="Maintain reusable tax codes. Keep one default active code for future transactions."
        action={
          <ActionButton variant="subtle" onClick={handleAddTaxCode}>
            <FaPlus /> Add Tax Code
          </ActionButton>
        }
      >
        <div className="space-y-3">
          {taxConfig.taxCodes.map((code, index) => (
            <div key={code._id || index} className="border border-slate-200 bg-slate-50 p-3">
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-bold text-slate-700">Key</label>
                  <Input value={code.key} onChange={(e) => handleTaxCodeChange(index, "key", e.target.value)} />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold text-slate-700">Name</label>
                  <Input value={code.name} onChange={(e) => handleTaxCodeChange(index, "name", e.target.value)} />
                </div>
                <AppSelect
                  label="Type"
                  value={code.type}
                  onChange={(v) => handleTaxCodeChange(index, "type", v ?? "vat")}
                  options={TAX_CODE_TYPE_OPTIONS}
                  size="sm"
                />
                <div>
                  <label className="mb-1 block text-xs font-bold text-slate-700">Rate (%)</label>
                  <Input type="number" min="0" step="0.01" value={code.rate} onChange={(e) => handleTaxCodeChange(index, "rate", e.target.value)} />
                </div>
                <div className="md:col-span-2">
                  <label className="mb-1 block text-xs font-bold text-slate-700">Description</label>
                  <Input value={code.description} onChange={(e) => handleTaxCodeChange(index, "description", e.target.value)} />
                </div>
              </div>

              <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap gap-3">
                  <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-700">
                    <input
                      type="checkbox"
                      checked={Boolean(code.isDefault)}
                      onChange={(e) => handleTaxCodeChange(index, "isDefault", e.target.checked)}
                      className="h-4 w-4 border-slate-300 text-emerald-600 focus:ring-[#0B3B2E]/20"
                    />
                    Default tax code
                  </label>
                  <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-700">
                    <input
                      type="checkbox"
                      checked={code.isActive !== false}
                      onChange={(e) => handleTaxCodeChange(index, "isActive", e.target.checked)}
                      className="h-4 w-4 border-slate-300 text-emerald-600 focus:ring-[#0B3B2E]/20"
                    />
                    Active
                  </label>
                </div>
                <ActionButton variant="danger" onClick={() => handleRemoveTaxCode(index)} disabled={taxConfig.taxCodes.length <= 1}>
                  <FaTimes /> Remove
                </ActionButton>
              </div>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );

  const renderAccountingDefaultsGrid = (fields, defaults, setField) => (
    <div className="mt-3 grid grid-cols-1 gap-3 xl:grid-cols-2">
      {fields.map((field) => {
        const bucket = chartAccountOptionsByType[field.type];
        const options = bucket?.options || [];
        const selectedAccount = (bucket?.accounts || []).find((account) => String(account?._id || "") === String(defaults[field.key] || ""));
        const fallback = settings?.accountingDefaultsResolved?.[field.key] || null;
        const fallbackLabel = fallback ? `${fallback.code ? `${fallback.code} – ` : ""}${fallback.name}` : "";

        return (
          <div key={field.key} className="border border-slate-200 bg-slate-50 p-3">
            <div className="text-sm font-extrabold text-slate-900">{field.label}</div>
            <div className="mt-1 text-xs leading-5 text-slate-600">{field.description}</div>

            <div className="mt-3">
              <AppSelect
                value={defaults[field.key] || ""}
                onChange={(v) => setField(field.key, v ?? "")}
                options={options}
                placeholder={fallbackLabel ? `${fallbackLabel} (automatic)` : "No account available — choose one"}
                clearable
                searchable
                size="sm"
              />
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Allowed type: {field.type}</div>
              <ActionButton variant="subtle" onClick={() => setField(field.key, "")}>Clear</ActionButton>
            </div>

            <div className="mt-2 text-xs leading-5 text-slate-600">
              {selectedAccount
                ? `Selected: ${selectedAccount.code ? `${selectedAccount.code} • ` : ""}${selectedAccount.name}`
                : fallbackLabel
                  ? `Used until you choose one: ${fallbackLabel}`
                  : "No account available. Choose one, or create it in Chart of Accounts."}
            </div>
          </div>
        );
      })}
    </div>
  );

  // Same visual shape as renderAccountingDefaultsGrid above, but for a module whose accounts are a
  // dynamic, backend-fetched registry ({code, name, type, resolvedAccount}) instead of a hardcoded
  // FIELDS array — PropertySale and Car Wash both resolve every account through a single choke-point
  // function keyed by code, so their rows come from the backend's own registry rather than a second,
  // hand-maintained copy here.
  const renderDynamicAccountingDefaultsGrid = (templates, defaults, setField) => (
    <div className="mt-3 grid grid-cols-1 gap-3 xl:grid-cols-2">
      {templates.map((tpl) => {
        const bucket = chartAccountOptionsByType[tpl.type];
        const options = bucket?.options || [];
        const selectedAccount = (bucket?.accounts || []).find((account) => String(account?._id || "") === String(defaults[tpl.code] || ""));
        const fallback = tpl.resolvedAccount || null;
        const fallbackLabel = fallback ? `${fallback.code ? `${fallback.code} – ` : ""}${fallback.name}` : "";

        return (
          <div key={tpl.code} className="border border-slate-200 bg-slate-50 p-3">
            <div className="text-sm font-extrabold text-slate-900">
              {tpl.name} <span className="ml-1 font-mono text-[10px] font-normal text-slate-400">{tpl.code}</span>
            </div>

            <div className="mt-3">
              <AppSelect
                value={defaults[tpl.code] || ""}
                onChange={(v) => setField(tpl.code, v ?? "")}
                options={options}
                placeholder={fallbackLabel ? `${fallbackLabel} (automatic)` : "No account available — choose one"}
                clearable
                searchable
                size="sm"
              />
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Allowed type: {tpl.type}</div>
              <ActionButton variant="subtle" onClick={() => setField(tpl.code, "")}>Clear</ActionButton>
            </div>

            <div className="mt-2 text-xs leading-5 text-slate-600">
              {selectedAccount
                ? `Selected: ${selectedAccount.code ? `${selectedAccount.code} • ` : ""}${selectedAccount.name}`
                : fallbackLabel
                  ? `Used until you choose one: ${fallbackLabel}`
                  : "No account available. Choose one, or create it in Chart of Accounts."}
            </div>
          </div>
        );
      })}
    </div>
  );

  const renderAccountingTab = () => (
    <div className="space-y-3">
      <Card
        title="Approval Controls"
        subtitle="Who may approve documents in every module. Each document can have its own rule."
        action={
          <ActionButton variant="primary" onClick={saveApprovalControls} disabled={savingApprovalControls}>
            {savingApprovalControls ? <Spinner size="sm" /> : <FaSave />} Save
          </ActionButton>
        }
      >
        <ToggleRow
          checked={requireDifferentApprover}
          onChange={(e) => setRequireDifferentApprover(e.target.checked)}
          title="Approver must be a different person from the preparer"
          description="Nobody, admins included, can approve a document they prepared. A company with only one active user is exempt, and each such self-approval is recorded in the audit log."
        />
        {requireDifferentApprover && approvalDocs.length > 0 && (
            <div className="border border-slate-200">
              <div className="flex items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3 py-1.5">
                <div className="text-[10px] leading-4 text-slate-500">Documents this rule applies to. Untick one to let its preparer approve it.</div>
                <div className="flex shrink-0 gap-1">
                  {[["Tick all", true], ["Untick all", false]].map(([text, value]) => (
                    <button key={text} type="button" onClick={() => setApprovalDocs((docs) => docs.map((d) => ({ ...d, differentApprover: value })))}
                      className="border border-slate-300 bg-white px-2 py-0.5 text-[10px] font-bold text-slate-700 hover:bg-slate-100">{text}</button>
                  ))}
                </div>
              </div>
              <table className="w-full text-[11px]">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-[10px] font-bold uppercase text-slate-500">
                    <th className="px-3 py-1">Document</th>
                    <th className="px-3 py-1">Module</th>
                    <th className="w-36 px-3 py-1 text-center">Different approver</th>
                  </tr>
                </thead>
                <tbody>
                  {approvalDocs.map((d) => (
                    <tr key={d.key} className="border-b border-slate-100 last:border-0 hover:bg-slate-50">
                      <td className="px-3 py-1 font-semibold text-slate-800">{d.label}</td>
                      <td className="px-3 py-1 text-slate-500">{d.module}</td>
                      <td className="px-3 py-1 text-center">
                        <input type="checkbox" checked={d.differentApprover}
                          onChange={(e) => setApprovalDocs((docs) => docs.map((x) => (x.key === d.key ? { ...x, differentApprover: e.target.checked } : x)))}
                          className="h-3.5 w-3.5 border-slate-300 text-[#0B3B2E] focus:ring-[#0B3B2E]" aria-label={`${d.label}: different approver`} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
        )}
        <ToggleRow
          checked={requireJournalApproval}
          onChange={(e) => setRequireJournalApproval(e.target.checked)}
          title="Journals must be approved before posting"
          description="A manual journal can only be posted after someone approves it. Editing an approved journal sends it back for approval."
        />
      </Card>

      <Card
        title="General Accounting Defaults"
        subtitle="Fallback posting accounts used across every module, not just one. Leaving a field blank keeps the built-in MILIK fallback behavior. Historical entries remain untouched."
        action={
          <ActionButton variant="primary" onClick={saveAccountingDefaults} disabled={savingAccounting || loadingAccounts}>
            {savingAccounting ? <Spinner size="sm" /> : <FaSave />} Save General Defaults
          </ActionButton>
        }
      >
        <div className="border border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] leading-4 text-amber-800">
          Choose real Chart of Accounts rows. These defaults only guide future posting where no more specific account has been selected.
        </div>

        {loadingAccounts ? (
          <div className="mt-3 flex items-center gap-3 text-sm text-slate-600">
            <Spinner size="sm" /> Loading Chart of Accounts...
          </div>
        ) : (
          renderAccountingDefaultsGrid(GENERAL_ACCOUNTING_DEFAULT_FIELDS, accountingDefaults, setAccountingDefaultField)
        )}
      </Card>

      {hasPM && (
        <Card
          title="Property Management Accounting Defaults"
          subtitle="Default posting accounts for rent, utilities, deposits and commissions. Leaving a field blank keeps the built-in MILIK fallback behavior. Historical entries remain untouched."
          action={
            <ActionButton variant="primary" onClick={saveAccountingDefaults} disabled={savingAccounting || loadingAccounts}>
              {savingAccounting ? <Spinner size="sm" /> : <FaSave />} Save PMS Defaults
            </ActionButton>
          }
        >
          <div className="border border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] leading-4 text-amber-800">
            Choose real Chart of Accounts rows. These defaults only guide future posting where no more specific account has been selected.
          </div>

          {loadingAccounts ? (
            <div className="mt-3 flex items-center gap-3 text-sm text-slate-600">
              <Spinner size="sm" /> Loading Chart of Accounts...
            </div>
          ) : (
            renderAccountingDefaultsGrid(ACCOUNTING_DEFAULT_FIELDS, accountingDefaults, setAccountingDefaultField)
          )}
        </Card>
      )}

      {hasHR && (
        <Card
          title="HR & Payroll Accounting Defaults"
          subtitle="Default posting accounts for payroll journals. When a payslip is approved these accounts determine where gross pay, statutory deductions and employer contributions are posted."
          action={
            <ActionButton variant="primary" onClick={saveHrAccountingDefaults} disabled={savingHrAccounting || loadingAccounts}>
              {savingHrAccounting ? <Spinner size="sm" /> : <FaSave />} Save HR Defaults
            </ActionButton>
          }
        >
          <div className="border border-blue-200 bg-blue-50 px-3 py-1.5 text-[11px] leading-4 text-blue-800">
            These accounts are used when the HR module posts payroll journals. PAYE, NHIF/SHA, NSSF, AHL and net pay each post to their respective liability accounts. Gross salary expense is debited to the salary expense account.
          </div>

          {loadingAccounts ? (
            <div className="mt-3 flex items-center gap-3 text-sm text-slate-600">
              <Spinner size="sm" /> Loading Chart of Accounts...
            </div>
          ) : (
            renderAccountingDefaultsGrid(HR_ACCOUNTING_DEFAULT_FIELDS, hrAccountingDefaults, setHrAccountingDefaultField)
          )}
        </Card>
      )}

      {hasInv && (
        <Card
          title="Inventory & POS Accounting Defaults"
          subtitle="Default posting accounts for inventory movements, sales revenue, COGS, and purchase clearing. These accounts drive journal entries when stock is bought, sold, or adjusted."
          action={
            <ActionButton variant="primary" onClick={saveInvAccountingDefaults} disabled={savingInvAccounting || loadingAccounts}>
              {savingInvAccounting ? <Spinner size="sm" /> : <FaSave />} Save Inventory Defaults
            </ActionButton>
          }
        >
          <div className="border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-[11px] leading-4 text-emerald-800">
            These accounts are used when inventory and POS transactions post journal entries. Inventory Asset is debited on purchase and credited on sale (offset by COGS). Sales Revenue is credited on every POS sale.
          </div>

          {loadingAccounts ? (
            <div className="mt-3 flex items-center gap-3 text-sm text-slate-600">
              <Spinner size="sm" /> Loading Chart of Accounts...
            </div>
          ) : (
            renderAccountingDefaultsGrid(INV_ACCOUNTING_DEFAULT_FIELDS, invAccountingDefaults, setInvAccountingDefaultField)
          )}
        </Card>
      )}

      {hasSale && (
        <Card
          title="Property Sales Accounting Defaults"
          subtitle="Redirect any of the module's fixed system accounts (deal/commission/trust postings) to your own Chart of Accounts numbering. Leaving a row blank keeps the auto-created MILIK default."
          action={
            <ActionButton variant="primary" onClick={saveSaleAccountingDefaults} disabled={savingSaleAccounting || loadingAccounts || loadingSaleAccountTemplates}>
              {savingSaleAccounting ? <Spinner size="sm" /> : <FaSave />} Save Property Sales Defaults
            </ActionButton>
          }
        >
          <div className="border border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] leading-4 text-amber-800">
            Choose real Chart of Accounts rows. Each account's role stays fixed — only which real account backs that role is configurable, and only an account of the matching allowed type can be chosen.
          </div>

          {loadingAccounts || loadingSaleAccountTemplates ? (
            <div className="mt-3 flex items-center gap-3 text-sm text-slate-600">
              <Spinner size="sm" /> Loading Chart of Accounts...
            </div>
          ) : (
            renderDynamicAccountingDefaultsGrid(saleAccountTemplates, saleAccountingDefaults, setSaleAccountingDefaultField)
          )}
        </Card>
      )}

      {hasCW && (
        <Card
          title="Car Wash Accounting Defaults"
          subtitle="Redirect any of the module's fixed system accounts (service income, commissions, savings, damage recovery) to your own Chart of Accounts numbering. Leaving a row blank keeps the auto-created MILIK default."
          action={
            <ActionButton variant="primary" onClick={saveCwAccountingDefaults} disabled={savingCwAccounting || loadingAccounts || loadingCwAccountTemplates}>
              {savingCwAccounting ? <Spinner size="sm" /> : <FaSave />} Save Car Wash Defaults
            </ActionButton>
          }
        >
          <div className="border border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] leading-4 text-amber-800">
            Choose real Chart of Accounts rows. Each account's role stays fixed — only which real account backs that role is configurable, and only an account of the matching allowed type can be chosen.
          </div>

          {loadingAccounts || loadingCwAccountTemplates ? (
            <div className="mt-3 flex items-center gap-3 text-sm text-slate-600">
              <Spinner size="sm" /> Loading Chart of Accounts...
            </div>
          ) : (
            renderDynamicAccountingDefaultsGrid(cwAccountTemplates, cwAccountingDefaults, setCwAccountingDefaultField)
          )}
        </Card>
      )}

    </div>
  );

  const handleSavePenaltyRule = async () => {
    if (!currentCompany?._id) return;
    if (!String(penaltyRuleForm.ruleName || "").trim()) { toast.error("Rule name is required."); return; }
    if (!penaltyRuleForm.postingAccount) { toast.error("Posting account is required."); return; }
    try {
      setSavingPenaltyRule(true);
      if (editingPenaltyRuleId) {
        const res = await updateLatePenaltyRule(editingPenaltyRuleId, { business: currentCompany._id, ...penaltyRuleForm });
        toast.success(res?.message || "Rule updated.");
      } else {
        const res = await createLatePenaltyRule({ business: currentCompany._id, ...penaltyRuleForm });
        toast.success(res?.message || "Rule created.");
      }
      await loadPenaltyRules();
      setShowPenaltyRuleModal(false);
    } catch (err) { toast.error(extractErrorMessage(err)); }
    finally { setSavingPenaltyRule(false); }
  };

  const renderSaleCommDefaultsTab = () => (
    <div className="space-y-3">
      <Card
        title="Commission Defaults"
        subtitle="Pre-fill values when registering a new agent. Each agent can override these individually."
        action={
          <ActionButton variant="primary" onClick={async () => {
            setSavingSaleComm(true);
            try {
              await adminRequests.put("/sale/settings/commission-defaults", saleCommForm);
              toast.success("Commission defaults saved.");
              await loadSaleSettings();
            } catch (err) { toast.error(extractErrorMessage(err)); }
            finally { setSavingSaleComm(false); }
          }} disabled={savingSaleComm}>
            {savingSaleComm ? <Spinner size="sm" /> : <FaSave />} Save Defaults
          </ActionButton>
        }
      >
        <p className="mb-3 text-[11px] leading-5 text-slate-500">These defaults pre-fill when creating a new agent. Each agent can be overridden individually.</p>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700">Default Commission Rate (%)</label>
            <Input type="number" min="0" step="0.1" value={saleCommForm.rate}
              onChange={(e) => setSaleCommForm((p) => ({ ...p, rate: Number(e.target.value || 0) }))} />
          </div>
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700">Default Commission Type</label>
            <AppSelect value={saleCommForm.commissionType}
              onChange={(v) => setSaleCommForm((p) => ({ ...p, commissionType: v ?? "percentage" }))}
              options={SALE_COMMISSION_TYPE_OPTIONS}
              size="sm" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700">Default WHT Rate (%)</label>
            <Input type="number" min="0" max="30" step="0.1" value={saleCommForm.whtRate}
              onChange={(e) => setSaleCommForm((p) => ({ ...p, whtRate: Number(e.target.value || 0) }))} />
            <p className="mt-1 text-[10px] text-slate-400">Withholding tax deducted from commission payouts (0–30%; Kenya rate for agent commission is 5%). It is posted to 2141 Withholding Tax Payable when a commission is paid. New deals start with this rate.</p>
          </div>
        </div>
      </Card>
    </div>
  );

  // Company-wide Sales switches. Each saves immediately, then refreshes the Sales module's cached settings
  // (the sidebar reads them) so the change shows without a reload.
  const saveSaleSwitch = async (url, body, message) => {
    if (savingSaleSwitch) return;
    setSavingSaleSwitch(true);
    try {
      await adminRequests.put(url, body);
      toast.success(message);
      tellOtherTabs("propertySales");
      await Promise.all([
        loadSaleSettings(),
        queryClient.invalidateQueries({ queryKey: ["sale-settings", currentCompany?._id] }),
      ]);
    } catch (err) { toast.error(extractErrorMessage(err)); }
    finally { setSavingSaleSwitch(false); }
  };

  // A one-of-N setting as compact radio rows (title + one-line explanation), not tall cards
  const renderSaleChoiceCards = (options, selectedValue, onPick) => (
    <div className="divide-y divide-gray-100 border border-slate-200">
      {options.map((o) => {
        const selected = selectedValue === o.value;
        return (
          <button
            key={String(o.value)}
            type="button"
            disabled={savingSaleSwitch}
            onClick={() => !selected && onPick(o.value)}
            className={`flex w-full items-start gap-2 px-3 py-1.5 text-left transition disabled:opacity-60 ${selected ? "bg-[#EDF5F1]" : "bg-white hover:bg-slate-50"}`}
          >
            <span className={`mt-0.5 inline-block h-3 w-3 shrink-0 rounded-full border ${selected ? "border-[#0B3B2E] bg-[#0B3B2E]" : "border-slate-300"}`} />
            <span className="min-w-0">
              <span className="block text-[12px] font-bold text-slate-800">{o.title}</span>
              <span className="block text-[10px] leading-4 text-slate-500">{o.body}</span>
            </span>
          </button>
        );
      })}
    </div>
  );

  const SALE_VISIBILITY_OPTIONS = [
    { value: "own", title: "Only their own records", body: "Agents see just the leads, offers, deals, payments, schedules, activities, commissions and report figures that belong to them. Listings and buyers stay shared." },
    { value: "all", title: "Whole business", body: "Agents see every record in the company, like a manager would. They still cannot approve or pay their own commission, and they cannot reassign deals or leads." },
  ];
  const SALE_PAYMENT_CONFIRMATION_OPTIONS = [
    { value: "on_save", title: "Confirm immediately on save", body: "Every recorded payment is treated as confirmed right away and posts straight to the books. This is today's behavior." },
    { value: "on_review", title: "Hold for review before confirming", body: "A newly recorded payment is saved as Pending — money already received, but nothing posts to the books and no valid receipt prints until someone with payment-confirmation rights reviews and confirms it." },
  ];
  const renderSaleAgentVisibilityTab = () => (
    <div className="space-y-3">
      <Card
        title="Agent Visibility"
        subtitle="Controls what users who are linked to an agent profile can see. Managers and admins always see everything."
      >
        {renderSaleChoiceCards(
          SALE_VISIBILITY_OPTIONS,
          saleSettings?.agentVisibility === "all" ? "all" : "own",
          (mode) => saveSaleSwitch("/sale/settings/agent-visibility", { mode }, "Agent visibility updated."),
        )}
        <p className="mt-3 text-[10px] text-slate-400">Changes apply within about 30 seconds for users who are already signed in.</p>
      </Card>
      <Card
        title="Payment Confirmation"
        subtitle="Whether a recorded payment posts to the books right away, or waits for a separate confirmation step."
      >
        {renderSaleChoiceCards(
          SALE_PAYMENT_CONFIRMATION_OPTIONS,
          saleSettings?.paymentConfirmation === "on_review" ? "on_review" : "on_save",
          (mode) => saveSaleSwitch("/sale/settings/payment-confirmation", { mode }, "Payment confirmation setting updated."),
        )}
      </Card>
    </div>
  );

  const SALE_EXPIRY_OPTIONS = [
    { value: false, title: "Staff expire offers by hand", body: "Offers and reservations stay open until someone changes them, even after their dates pass." },
    { value: true, title: "Expire automatically each morning", body: "An accepted offer past its reservation expiry date, or a pending offer past its valid-until date, becomes Expired and the unit is available again. A held reservation fee stays held until a manager refunds or keeps it. Reservations already waiting on a cancellation decision, or already turned into a sale, are never touched." },
  ];
  const saleOfferRule = (key, fallback) => saleOfferRulesForm[key] ?? String(saleSettings?.[key] ?? fallback);
  const saleOfferRulesDirty = Object.keys(saleOfferRulesForm).length > 0;
  const renderSaleOfferRulesTab = () => (
    <div className="space-y-3">
      <Card
        title="Offer Rules"
        subtitle="Limits and default dates used when offers are accepted and sales are invoiced."
        action={
          <ActionButton variant="primary" disabled={!saleOfferRulesDirty || savingSaleSwitch} onClick={async () => {
            const body = Object.fromEntries(Object.entries(saleOfferRulesForm).map(([k, v]) => [k, Number(v || 0)]));
            await saveSaleSwitch("/sale/settings/offer-rules", body, "Offer rules saved.");
            setSaleOfferRulesForm({});
          }}>
            {savingSaleSwitch ? <Spinner size="sm" /> : <FaSave />} Save
          </ActionButton>
        }
      >
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          {[
            { key: "maxUnapprovedDiscountPercent", label: "Discount allowed without approval (%)", hint: "Offers further below the unit's price need a manager's approval before they can be accepted. 0 = every discount needs approval.", fallback: 0, max: 100 },
            { key: "reservationDays", label: "Reservation length (days)", hint: "Expiry date set when an offer is accepted without one. 0 = no default.", fallback: 0, max: 365 },
            { key: "invoiceDueDays", label: "Invoice payment days", hint: "Due date of a whole-sale invoice, counted from its issue date. Instalment invoices use the instalment's own due date.", fallback: 14, max: 365 },
          ].map((f) => (
            <div key={f.key}>
              <label className="mb-1 block text-xs font-bold text-slate-700">{f.label}</label>
              <Input type="number" min="0" max={f.max} step="1" value={saleOfferRule(f.key, f.fallback)}
                onChange={(e) => setSaleOfferRulesForm((p) => ({ ...p, [f.key]: e.target.value }))} />
              <p className="mt-1 text-[10px] leading-4 text-slate-400">{f.hint}</p>
            </div>
          ))}
        </div>
      </Card>
      <Card
        title="Offer & Reservation Expiry"
        subtitle="What happens when an offer's valid-until date or a reservation's expiry date passes."
      >
        {renderSaleChoiceCards(
          SALE_EXPIRY_OPTIONS,
          Boolean(saleSettings?.autoExpireOffers),
          (enabled) => saveSaleSwitch("/sale/settings/offer-rules", { autoExpireOffers: enabled }, enabled ? "Offers will now expire automatically." : "Automatic expiry turned off."),
        )}
      </Card>
    </div>
  );

  const SALE_MODE_OPTIONS = [
    { value: false, title: "Single items", body: "Everything you sell is a standalone listing (a house, a car, one plot). The Projects and Units pages stay hidden." },
    { value: true, title: "Projects with units", body: "You also sell items grouped into projects (plots in an estate, flats in a development). Adds Projects and Units pages, with a sell-through view for each project. Standalone listings keep working." },
  ];
  const renderSaleSellingModeTab = () => (
    <div className="space-y-3">
      <Card
        title="Selling Mode"
        subtitle="Choose how this company sells. You can switch at any time: turning it off only hides the pages, and no data is removed."
      >
        {renderSaleChoiceCards(
          SALE_MODE_OPTIONS,
          Boolean(saleSettings?.useProjects),
          (enabled) => saveSaleSwitch("/sale/settings/use-projects", { enabled }, enabled ? "Projects and units enabled." : "Projects and units hidden."),
        )}
      </Card>
    </div>
  );

  const SALE_OWNER_MODE_OPTIONS = [
    { value: false, title: "Not using owners", body: "Projects/listings have no owner. Nothing changes from today's behavior." },
    { value: true, title: "Selling on behalf of owners", body: "You sell property on behalf of outside owners and need to track the company's own agency commission, recharge expenses to them, and produce an owner statement. Adds the Owners page." },
  ];
  const renderSaleOwnerModeTab = () => (
    <div className="space-y-3">
      <Card
        title="Property Owners"
        subtitle="Choose whether this company sells on behalf of outside owners. You can switch at any time: turning it off only hides the page, no data is removed."
      >
        {renderSaleChoiceCards(
          SALE_OWNER_MODE_OPTIONS,
          Boolean(saleSettings?.useOwners),
          (enabled) => saveSaleSwitch("/sale/settings/use-owners", { enabled }, enabled ? "Property owners enabled." : "Property owners hidden."),
        )}
      </Card>
    </div>
  );

  const SALE_ADVOCATE_MODE_OPTIONS = [
    { value: false, title: "Not using advocates", body: "Buyer payments are received directly by the company. Nothing changes from today's behavior." },
    { value: true, title: "Routing payments through advocates", body: "Your conveyancing advocates physically collect buyer payments into their own trust account before remitting to the company. Tracks the trust receivable until it's remitted and scopes advocate-linked users to their own assigned project(s). Adds the Advocates page." },
  ];
  const SALE_ADVOCATE_WHT_OPTIONS = [
    { value: "agent", label: "Agent / company handles WHT" },
    { value: "advocate", label: "Advocate handles WHT" },
  ];
  const renderSaleAdvocateModeTab = () => (
    <div className="space-y-3">
      <Card
        title="Conveyancing Advocates"
        subtitle="Choose whether your advocates collect buyer payments into their own trust account before remitting to the company. You can switch at any time: turning it off only hides the page, no data is removed."
      >
        {renderSaleChoiceCards(
          SALE_ADVOCATE_MODE_OPTIONS,
          Boolean(saleSettings?.useAdvocates),
          (enabled) => saveSaleSwitch("/sale/settings/use-advocates", { enabled }, enabled ? "Conveyancing advocates enabled." : "Conveyancing advocates hidden."),
        )}
      </Card>
      {Boolean(saleSettings?.useAdvocates) && (
        <Card
          title="Withholding Tax Default"
          subtitle="Who remits WHT on a commission paid out through an advocate's trust account, when an advocate has no override of their own set on their own record."
        >
          <AppSelect
            value={saleSettings?.advocateDefaults?.whtHandledBy || "agent"}
            onChange={(v) => saveSaleSwitch("/sale/settings/advocate-defaults", { whtHandledBy: v ?? "agent" }, "Advocate WHT default saved.")}
            options={SALE_ADVOCATE_WHT_OPTIONS}
            size="sm"
            className="w-full max-w-sm"
            disabled={savingSaleSwitch}
          />
        </Card>
      )}
    </div>
  );

  const SALE_PMS_HANDOFF_OPTIONS = [
    { value: false, title: "Not linked to PMS", body: "Closing a deal only updates Property Sales. Nothing changes from today's behavior." },
    { value: true, title: "Link buyers into PMS on deal close", body: "When a deal closes, the buyer is added to Milik's Property Management module as a rent-free tenant of the matching unit, so service charge, water, electricity and maintenance billing can run through PMS afterward. Requires each project's PMS property to be linked once, by an admin." },
  ];
  const renderSalePmsHandoffTab = () => (
    <div className="space-y-3">
      <Card
        title="PMS Handoff"
        subtitle="Choose whether a closed deal's buyer gets linked into Property Management for post-sale billing. You can switch at any time: turning it off only stops new links, existing ones are kept."
      >
        {renderSaleChoiceCards(
          SALE_PMS_HANDOFF_OPTIONS,
          Boolean(saleSettings?.pmsHandoffEnabled),
          (enabled) => saveSaleSwitch("/sale/settings/pms-handoff", { enabled }, enabled ? "PMS handoff enabled." : "PMS handoff disabled."),
        )}
      </Card>
    </div>
  );

  const renderSaleOwnerCommDefaultsTab = () => (
    <div className="space-y-3">
      <Card
        title="Owner Commission Defaults"
        subtitle="The company's own agency commission for selling on an owner's behalf — independent of the broker commission rate. Only meaningful once a project has an owner assigned."
        action={
          <ActionButton variant="primary" onClick={async () => {
            setSavingSaleOwnerComm(true);
            try {
              await adminRequests.put("/sale/settings/owner-commission-defaults", saleOwnerCommForm);
              toast.success("Owner commission defaults saved.");
              // Same as the release-schedule save above: the backend already resynced every open agency
              // commission (recalculateOwnerCommissionsForBusiness) before responding — this just tells
              // the Commissions pages to refetch so the change is visible without a manual reload.
              await Promise.all([
                loadSaleSettings(),
                queryClient.invalidateQueries({ queryKey: ["sale-owner-commissions", currentCompany?._id] }),
                queryClient.invalidateQueries({ queryKey: ["sale-dashboard"] }),
              ]);
            } catch (err) { toast.error(extractErrorMessage(err)); }
            finally { setSavingSaleOwnerComm(false); }
          }} disabled={savingSaleOwnerComm}>
            {savingSaleOwnerComm ? <Spinner size="sm" /> : <FaSave />} Save Defaults
          </ActionButton>
        }
      >
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700">Commission Rate (%)</label>
            <Input type="number" min="0" step="0.1" value={saleOwnerCommForm.rate}
              onChange={(e) => setSaleOwnerCommForm((p) => ({ ...p, rate: Number(e.target.value || 0) }))} />
          </div>
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700">Commission Type</label>
            <AppSelect value={saleOwnerCommForm.commissionType}
              onChange={(v) => setSaleOwnerCommForm((p) => ({ ...p, commissionType: v ?? "percentage" }))}
              options={SALE_COMMISSION_TYPE_OPTIONS}
              size="sm" />
          </div>
        </div>
      </Card>
    </div>
  );

  // Shared editor for one payee's tier list (owner or broker) — add/remove rows, no save button of its own
  // (the parent tab saves both lists together).
  const RELEASE_MODE_OPTIONS = [
    { value: false, title: "Immediate", body: "Commission releases in full as soon as it's approved." },
    { value: true, title: "Staged by payment progress", body: "Commission releases in tiers, as the buyer pays off the deal. Configure the tiers below." },
  ];
  const setTierList = (key) => (updater) =>
    setReleaseScheduleForm((p) => ({ ...p, [key]: typeof updater === "function" ? updater(p[key]) : updater }));
  const renderSaleReleaseScheduleTab = () => (
    <div className="space-y-3">
      <Card
        title="Commission Received from Payers"
        subtitle="Deposit-only projects: the agency commission a programme or developer pays the company."
        action={
          <ActionButton variant="primary" onClick={async () => {
            setSavingReceiptWht(true);
            try {
              await adminRequests.put("/sale/settings/commission-receipt-defaults", { whtRate: receiptWhtRate });
              toast.success("Tax withheld rate saved.");
              await loadSaleSettings();
            } catch (err) { toast.error(extractErrorMessage(err)); }
            finally { setSavingReceiptWht(false); }
          }} disabled={savingReceiptWht}>
            {savingReceiptWht ? <Spinner size="sm" /> : <FaSave />} Save
          </ActionButton>
        }
      >
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <label htmlFor="receipt-wht-rate" className="text-xs font-bold text-slate-900">Tax withheld by payers</label>
          <div className="flex items-center gap-1">
            <input id="receipt-wht-rate" type="number" min="0" max="99" step="0.1" value={receiptWhtRate}
              onChange={(e) => setReceiptWhtRate(Number(e.target.value || 0))}
              className="h-7 w-20 border border-slate-300 bg-white px-2 text-right text-sm font-semibold tabular-nums text-slate-900 outline-none focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20" />
            <span className="text-xs font-bold text-slate-500">%</span>
          </div>
          <p className="basis-full text-[10px] text-slate-400">Fills the commission receipt form; a payer can have its own rate (Owners → Commission terms) and each receipt can still be changed. Posted to WHT Recoverable.</p>
        </div>
      </Card>
      <Card
        title="Commission Release"
        subtitle="When commission is recognized as a deal's buyer pays."
        action={
          <ActionButton variant="primary" onClick={async () => {
            setSavingReleaseSchedule(true);
            try {
              await adminRequests.put("/sale/settings/commission-release-schedule", releaseScheduleForm);
              toast.success("Commission release schedule saved.");
              // The backend resyncs every open (pending/approved) staged commission's releaseSchedule
              // synchronously before responding (resyncOpenCommissionReleaseSchedules) — the DB is already
              // correct by the time this resolves. What was missing was telling the Commissions pages'
              // own React Query caches to refetch, so a tier edit here shows up there without a manual
              // page reload.
              await Promise.all([
                loadSaleSettings(),
                queryClient.invalidateQueries({ queryKey: ["sale-commissions", currentCompany?._id] }),
                queryClient.invalidateQueries({ queryKey: ["sale-owner-commissions", currentCompany?._id] }),
                queryClient.invalidateQueries({ queryKey: ["sale-commission-payouts", currentCompany?._id] }),
                queryClient.invalidateQueries({ queryKey: ["sale-dashboard"] }),
              ]);
            } catch (err) { toast.error(extractErrorMessage(err)); }
            finally { setSavingReleaseSchedule(false); }
          }} disabled={savingReleaseSchedule}>
            {savingReleaseSchedule ? <Spinner size="sm" /> : <FaSave />} Save
          </ActionButton>
        }
      >
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          {RELEASE_MODE_OPTIONS.map((o) => (
            <label key={String(o.value)} className="flex cursor-pointer items-center gap-1.5 text-xs font-bold text-slate-800">
              <input type="radio" name="release-mode" checked={releaseScheduleForm.enabled === o.value}
                onChange={() => setReleaseScheduleForm((p) => ({ ...p, enabled: o.value }))}
                className="h-3.5 w-3.5 accent-[#0B3B2E]" />
              {o.title}
            </label>
          ))}
          <p className="basis-full text-[10px] text-slate-400">{RELEASE_MODE_OPTIONS.find((o) => o.value === releaseScheduleForm.enabled)?.body}</p>
        </div>
        {releaseScheduleForm.enabled && (
          <>
            <p className="mt-3 mb-2 text-[10px] text-slate-500">Each tier fires once a deal's cumulative payment crosses its threshold. Thresholds must go up; a payee's releases can't total more than 100%.</p>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <TierListEditor tiers={releaseScheduleForm.ownerCommissionTiers} setTiers={setTierList("ownerCommissionTiers")} label="Company (owner) commission" />
              <TierListEditor tiers={releaseScheduleForm.brokerCommissionTiers} setTiers={setTierList("brokerCommissionTiers")} label="Broker (agent) commission" />
            </div>
          </>
        )}
      </Card>
    </div>
  );

  const offerLetterPreviewVars = {
    buyerName: "Jane Buyer", listingTitle: "Sabaki Green Estate — Unit A-101", unitNumber: "A-101",
    propertyType: "Apartment", companyName: currentCompany?.companyName || currentCompany?.name || "Your Company",
    today: new Date().toLocaleDateString("en-KE", { day: "numeric", month: "long", year: "numeric" }),
    offerNumber: "OFR-0001", validUntil: "30 days from issue", purchasePrice: "4,600,000.00", totalPayable: "4,643,500.00",
  };

  const offerLetterBody = offerLetterForm.body || OFFER_LETTER_DEFAULTS.body;
  const offerLetterMissingToken = offerLetterForm.body.trim() !== "" && !offerLetterForm.body.includes(CHARGES_TABLE_TOKEN);
  const offerLetterPreviewSplit = splitOnChargesTable(offerLetterBody);

  const renderSaleOfferLetterTemplateTab = () => (
    <div className="space-y-3">
      <Card
        title="Offer Letter Template"
        subtitle="One continuous document, read top to bottom like a real letter. The itemized charges and total payable are always system-generated — the {chargesTable} marker just says where they go; move it anywhere, but don't delete it."
        action={
          <ActionButton variant="primary" onClick={async () => {
            setSavingOfferLetterTemplate(true);
            try {
              await adminRequests.put("/sale/settings/offer-letter-template", offerLetterForm);
              toast.success("Offer Letter template saved.");
              await loadSaleSettings();
            } catch (err) { toast.error(extractErrorMessage(err)); }
            finally { setSavingOfferLetterTemplate(false); }
          }} disabled={savingOfferLetterTemplate || offerLetterMissingToken}>
            {savingOfferLetterTemplate ? <Spinner size="sm" /> : <FaSave />} Save
          </ActionButton>
        }
      >
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-slate-700">Document Body</label>
              <button type="button" className="text-[10px] font-bold text-[#0B3B2E] hover:underline"
                onClick={() => setOfferLetterForm({ body: OFFER_LETTER_DEFAULTS.body })}>
                Reset to default
              </button>
            </div>
            <TextArea minRows={20} maxRows={40} value={offerLetterForm.body}
              onChange={(e) => setOfferLetterForm({ body: e.target.value })}
              placeholder={OFFER_LETTER_DEFAULTS.body}
              style={{ minHeight: 420 }} />
            {offerLetterMissingToken && (
              <p className="text-[10px] font-bold text-rose-600">
                This template is missing the {CHARGES_TABLE_TOKEN} marker — add it somewhere, or the itemized charges will never print.
              </p>
            )}
            <p className="text-[10px] text-slate-400">Blank uses the built-in document shown as the placeholder above. The letterhead, buyer/property details, signatures and "computer-generated" footer are always added automatically around this body.</p>
            <div>
              <div className="mb-1 text-[10px] font-black uppercase tracking-widest text-slate-400">Placeholders</div>
              <div className="flex flex-wrap gap-1">
                {OFFER_LETTER_PLACEHOLDERS.map((p) => (
                  <span key={p.key} title={p.desc} className="cursor-default border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[9px] font-bold text-slate-600">
                    {p.key}
                  </span>
                ))}
              </div>
            </div>
          </div>
          <div>
            <div className="mb-1 text-[10px] font-black uppercase tracking-widest text-slate-400">Preview (sample data)</div>
            <div className="border border-slate-200 bg-slate-50 p-3 text-[11px] leading-relaxed text-slate-700" style={{ minHeight: 420 }}>
              <div style={{ whiteSpace: "pre-line" }}>{fillOfferLetterPlaceholders(offerLetterPreviewSplit.before, offerLetterPreviewVars)}</div>
              <div className="my-2 border border-dashed border-[#B7C9C0] bg-[#F1F6F3] px-2 py-3 text-center text-[9px] font-black uppercase tracking-widest text-[#0B3B2E]">
                Itemized charges &amp; total payable (system-generated)
              </div>
              <div style={{ whiteSpace: "pre-line" }}>{fillOfferLetterPlaceholders(offerLetterPreviewSplit.after, offerLetterPreviewVars)}</div>
            </div>
          </div>
        </div>
      </Card>
    </div>
  );

  const saleAgreementPreviewVars = {
    buyerName: "Jane Buyer", companyName: currentCompany?.companyName || currentCompany?.name || "Your Company",
    listingTitle: "Sabaki Green Estate — Unit A-101", unitNumber: "A-101", propertyType: "Apartment",
    location: "Sabaki, Malindi",
    today: new Date().toLocaleDateString("en-KE", { day: "numeric", month: "long", year: "numeric" }),
    dealNumber: "DEAL-0001", dealDate: "1 January 2026", expectedClosingDate: "1 July 2026",
    purchasePrice: "4,600,000.00", totalPayable: "4,643,500.00",
  };

  const saleAgreementBody = saleAgreementForm.body || SALE_AGREEMENT_DEFAULTS.body;
  const saleAgreementMissingToken = saleAgreementForm.body.trim() !== "" && !saleAgreementForm.body.includes(PAYMENT_SCHEDULE_TOKEN);
  const saleAgreementPreviewSplit = splitOnPaymentSchedule(saleAgreementBody);

  const renderSaleAgreementTemplateTab = () => (
    <div className="space-y-3">
      <div className="border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-semibold text-amber-800">
        This default wording is a starting draft, not legal advice. Have your own advocate review and approve this
        template before relying on it for a real signed Sale Agreement.
      </div>
      <Card
        title="Sale Agreement Template"
        subtitle="One continuous document, read top to bottom like a real contract. The itemized purchase price, charges and total payable are always system-generated — the {paymentScheduleTable} marker just says where they go; move it anywhere, but don't delete it."
        action={
          <ActionButton variant="primary" onClick={async () => {
            setSavingSaleAgreementTemplate(true);
            try {
              await adminRequests.put("/sale/settings/sale-agreement-template", saleAgreementForm);
              toast.success("Sale Agreement template saved.");
              await loadSaleSettings();
            } catch (err) { toast.error(extractErrorMessage(err)); }
            finally { setSavingSaleAgreementTemplate(false); }
          }} disabled={savingSaleAgreementTemplate || saleAgreementMissingToken}>
            {savingSaleAgreementTemplate ? <Spinner size="sm" /> : <FaSave />} Save
          </ActionButton>
        }
      >
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-slate-700">Document Body</label>
              <button type="button" className="text-[10px] font-bold text-[#0B3B2E] hover:underline"
                onClick={() => setSaleAgreementForm({ body: SALE_AGREEMENT_DEFAULTS.body })}>
                Reset to default
              </button>
            </div>
            <TextArea minRows={20} maxRows={40} value={saleAgreementForm.body}
              onChange={(e) => setSaleAgreementForm({ body: e.target.value })}
              placeholder={SALE_AGREEMENT_DEFAULTS.body}
              style={{ minHeight: 420 }} />
            {saleAgreementMissingToken && (
              <p className="text-[10px] font-bold text-rose-600">
                This template is missing the {PAYMENT_SCHEDULE_TOKEN} marker — add it somewhere, or the purchase price and charges will never print.
              </p>
            )}
            <p className="text-[10px] text-slate-400">Blank uses the built-in document shown as the placeholder above. The letterhead, parties, signatures and "computer-generated" footer are always added automatically around this body.</p>
            <div>
              <div className="mb-1 text-[10px] font-black uppercase tracking-widest text-slate-400">Placeholders</div>
              <div className="flex flex-wrap gap-1">
                {SALE_AGREEMENT_PLACEHOLDERS.map((p) => (
                  <span key={p.key} title={p.desc} className="cursor-default border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[9px] font-bold text-slate-600">
                    {p.key}
                  </span>
                ))}
              </div>
            </div>
          </div>
          <div>
            <div className="mb-1 text-[10px] font-black uppercase tracking-widest text-slate-400">Preview (sample data)</div>
            <div className="border border-slate-200 bg-slate-50 p-3 text-[11px] leading-relaxed text-slate-700" style={{ minHeight: 420 }}>
              <div style={{ whiteSpace: "pre-line" }}>{fillSaleAgreementPlaceholders(saleAgreementPreviewSplit.before, saleAgreementPreviewVars)}</div>
              <div className="my-2 border border-dashed border-[#B7C9C0] bg-[#F1F6F3] px-2 py-3 text-center text-[9px] font-black uppercase tracking-widest text-[#0B3B2E]">
                Purchase price, charges &amp; total payable (system-generated)
              </div>
              <div style={{ whiteSpace: "pre-line" }}>{fillSaleAgreementPlaceholders(saleAgreementPreviewSplit.after, saleAgreementPreviewVars)}</div>
            </div>
          </div>
        </div>
      </Card>
    </div>
  );

  const SALE_REMINDER_OPTIONS = [
    { value: false, title: "Manual only", body: "Staff send overdue-installment reminders by hand from the Schedule page, whenever they choose. Nothing changes from today's behavior." },
    { value: true, title: "Automatic daily reminder", body: "Every day, buyers with an overdue schedule installment are sent an SMS/email automatically, using the same wording as the manual \"Send Reminders\" action." },
  ];
  const SALE_REMINDER_CHANNEL_OPTIONS = [
    { value: "auto",  label: "Auto — send through whatever's configured (recommended)" },
    { value: "sms",   label: "SMS only" },
    { value: "email", label: "Email only" },
    { value: "both",  label: "Both SMS and Email" },
  ];
  const renderSaleTargetsAndRemindersTab = () => (
    <div className="space-y-3">
      <Card
        title="Sales Targets"
        subtitle="Revenue goals shown against actual collections on the Property Sales dashboard. Leave either blank to hide that comparison."
        action={
          <ActionButton variant="primary" onClick={async () => {
            setSavingSalesTargets(true);
            try {
              await adminRequests.put("/sale/settings/sales-targets", salesTargetsForm);
              toast.success("Sales targets saved.");
              await loadSaleSettings();
            } catch (err) { toast.error(extractErrorMessage(err)); }
            finally { setSavingSalesTargets(false); }
          }} disabled={savingSalesTargets}>
            {savingSalesTargets ? <Spinner size="sm" /> : <FaSave />} Save
          </ActionButton>
        }
      >
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700">Monthly Revenue Target (KES)</label>
            <Input type="number" min="0" step="1" placeholder="Leave blank for none" value={salesTargetsForm.monthlyRevenue}
              onChange={(e) => setSalesTargetsForm((p) => ({ ...p, monthlyRevenue: e.target.value }))} />
          </div>
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700">Annual Revenue Target (KES)</label>
            <Input type="number" min="0" step="1" placeholder="Leave blank for none" value={salesTargetsForm.annualRevenue}
              onChange={(e) => setSalesTargetsForm((p) => ({ ...p, annualRevenue: e.target.value }))} />
          </div>
        </div>
      </Card>

      <Card
        title="Overdue Schedule Reminders"
        subtitle="Choose whether overdue-installment reminders go out automatically, or only when staff trigger them."
      >
        {renderSaleChoiceCards(
          SALE_REMINDER_OPTIONS,
          Boolean(saleSettings?.autoOverdueReminders?.enabled),
          (enabled) => saveSaleSwitch(
            "/sale/settings/auto-overdue-reminders",
            { enabled, channel: saleSettings?.autoOverdueReminders?.channel || "auto" },
            enabled ? "Automatic overdue reminders enabled." : "Automatic overdue reminders turned off.",
          ),
        )}
        <div className={saleSettings?.autoOverdueReminders?.enabled ? "mt-3" : "mt-3 opacity-50"}>
          <AppSelect
            label="Reminder channel"
            hint="&quot;Auto&quot; only sends through a channel this company has actually configured (an enabled SMS profile and/or email) — it never wastes a cycle attempting one that isn't set up yet."
            value={saleSettings?.autoOverdueReminders?.channel || "auto"}
            onChange={(v) => saveSaleSwitch(
              "/sale/settings/auto-overdue-reminders",
              { enabled: Boolean(saleSettings?.autoOverdueReminders?.enabled), channel: v || "auto" },
              "Reminder channel saved.",
            )}
            options={SALE_REMINDER_CHANNEL_OPTIONS}
            getLabel={(o) => o.label}
            disabled={!saleSettings?.autoOverdueReminders?.enabled || savingSaleSwitch}
          />
        </div>
      </Card>
    </div>
  );

  const setInvPOS = (key) => (val) => { setInvPOSForm((f) => ({ ...f, [key]: val })); setDirtyInvPOS(true); };
  const setInvPOSVal = (key) => (e) => setInvPOS(key)(e.target.type === "checkbox" ? e.target.checked : e.target.value);

  const renderInvPOSTab = () => (
    <div className="space-y-3">
      {dirtyInvPOS && (
        <div className="flex items-center justify-between gap-3 border border-amber-200 bg-amber-50 px-3 py-2">
          <span className="text-[11px] font-semibold text-amber-700">You have unsaved changes</span>
          <button onClick={saveInvPOSSettings} disabled={savingInvPOS}
            className="inline-flex items-center gap-1.5 bg-[#F85A00] px-3 py-1.5 text-[11px] font-bold text-white hover:bg-[#D94E00] disabled:opacity-60">
            {savingInvPOS ? <Spinner size="sm" /> : <FaSave />} Save Changes
          </button>
        </div>
      )}

      {loadingInvPOS ? (
        <div className="flex h-32 items-center justify-center text-sm text-slate-400"><MilikLoader size="md" /></div>
      ) : (
        <>
          <Card title="Pricing" subtitle="How the till prices a sale, and the selling price suggested for new products."
            action={
              <ActionButton variant="primary" onClick={saveInvPOSSettings} disabled={savingInvPOS}>
                {savingInvPOS ? <Spinner size="sm" /> : <FaSave />} Save
              </ActionButton>
            }
          >
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700">Most a cashier can discount</label>
                <div className="flex gap-1.5">
                  <select className="h-7 w-[150px] shrink-0 border border-slate-300 bg-white px-2 text-[12px] text-slate-800 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20"
                    value={invPOSForm.maxDiscountType} onChange={setInvPOSVal("maxDiscountType")}>
                    <option value="percent">% of the item's price</option>
                    <option value="amount">Fixed KES per item</option>
                  </select>
                  {invPOSForm.maxDiscountType === "amount" ? (
                    <Input type="number" min="0" step="1"
                      value={invPOSForm.maxDiscountAmount} onChange={setInvPOSVal("maxDiscountAmount")} placeholder="e.g. 50" />
                  ) : (
                    <Input type="number" min="0" max="100" step="1"
                      value={invPOSForm.maxDiscountPercent} onChange={setInvPOSVal("maxDiscountPercent")} placeholder="e.g. 10" />
                  )}
                </div>
                <p className="mt-0.5 text-[10px] text-slate-400">
                  {invPOSForm.maxDiscountType === "amount"
                    ? `Up to KES ${Number(invPOSForm.maxDiscountAmount) || 0} off each item, whatever its price.`
                    : `Up to ${Number(invPOSForm.maxDiscountPercent) || 0}% off each item's price.`}
                  {" "}More, or changing a price, needs the "Change prices / discount above the limit" permission or a manager's PIN.
                </p>
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700">Default markup (%)</label>
                <Input type="number" min="0" max="1000" step="1"
                  value={invPOSForm.defaultMarkupPercent} onChange={setInvPOSVal("defaultMarkupPercent")} placeholder="e.g. 30" />
                <p className="mt-0.5 text-[10px] text-slate-400">Selling price suggestion = cost price × (1 + markup / 100).</p>
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700">Warn when margin is below (%)</label>
                <Input type="number" min="0" max="100" step="1"
                  value={invPOSForm.minMarginPercent} onChange={setInvPOSVal("minMarginPercent")} placeholder="e.g. 10" />
                <p className="mt-0.5 text-[10px] text-slate-400">Products under this margin (price before VAT vs cost) are flagged "Low margin". Below cost is always flagged. 0 = only below cost.</p>
              </div>
            </div>
            <div className="mt-3">
              <ToggleRow checked={invPOSForm.pricesIncludeVat}
                onChange={(e) => { setInvPOSForm((f) => ({ ...f, pricesIncludeVat: e.target.checked })); setDirtyInvPOS(true); }}
                title="Selling prices include VAT"
                description="On: a KES 116 shelf price is what the customer pays, with KES 16 VAT inside it. Off: VAT is added on top at the till." />
            </div>
          </Card>

          <Card title="Till security" subtitle="Cash counts, cashier PINs and manager approvals at the till.">
            <div className="space-y-3">
              <ToggleRow checked={invPOSForm.blindClose}
                onChange={(e) => { setInvPOSForm((f) => ({ ...f, blindClose: e.target.checked })); setDirtyInvPOS(true); }}
                title="Blind close — cashiers count the drawer without seeing the expected cash"
                description='Only staff with "See expected cash before counting" see it before they close.' />
              <ToggleRow checked={invPOSForm.cashierPins}
                onChange={(e) => { setInvPOSForm((f) => ({ ...f, cashierPins: e.target.checked })); setDirtyInvPOS(true); }}
                title="Cashiers sign in at the till with their PIN"
                description="The till opens locked and each sale is under the person who typed their PIN. Set PINs under Inventory → Tills & Sessions → Till PINs." />
              <ToggleRow checked={invPOSForm.requirePinPerSale}
                onChange={(e) => { setInvPOSForm((f) => ({ ...f, requirePinPerSale: e.target.checked })); setDirtyInvPOS(true); }}
                title="Ask for the cashier's PIN after every sale"
                description="The till locks after each sale, for counters where several people share one till." />
              <ToggleRow checked={invPOSForm.allowExpiredSale}
                onChange={(e) => { setInvPOSForm((f) => ({ ...f, allowExpiredSale: e.target.checked })); setDirtyInvPOS(true); }}
                title="Allow selling expired batches"
                description="Off: the till refuses a batch past its expiry date. Only for products with Batches & expiry on." />
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-bold text-slate-700">Allowed cash difference (KES)</label>
                  <Input type="number" min="0" step="1"
                    value={invPOSForm.cashDiffAllowed} onChange={setInvPOSVal("cashDiffAllowed")} placeholder="e.g. 100" />
                  <p className="mt-0.5 text-[10px] text-slate-400">A count off by up to this closes as normal. More: the cashier counts again, then gives a reason and a manager approves.</p>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold text-slate-700">Lock the till after (minutes idle)</label>
                  <Input type="number" min="0" max="240" step="1" disabled={!invPOSForm.cashierPins}
                    value={invPOSForm.pinIdleLockMinutes} onChange={setInvPOSVal("pinIdleLockMinutes")} placeholder="e.g. 5" />
                  <p className="mt-0.5 text-[10px] text-slate-400">0 = never lock by time. The cashier types their PIN to carry on.</p>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold text-slate-700">Till PIN length</label>
                  <select className="h-7 w-full border border-slate-300 bg-white px-2.5 text-[12px] text-slate-800 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20"
                    value={invPOSForm.pinLength} onChange={setInvPOSVal("pinLength")}>
                    <option value="4">4 digits</option>
                    <option value="6">6 digits (harder to guess)</option>
                  </select>
                  <p className="mt-0.5 text-[10px] text-slate-400">The till signs in on the last digit. Changing it means everyone resets their PIN.</p>
                </div>
              </div>
            </div>
          </Card>

          <Card title="M-Pesa at the till" subtitle="Send an M-Pesa PIN prompt to the customer's phone from checkout.">
            <div className="space-y-3">
              <ToggleRow checked={invPOSForm.mpesaPromptEnabled}
                onChange={(e) => { setInvPOSForm((f) => ({ ...f, mpesaPromptEnabled: e.target.checked })); setDirtyInvPOS(true); }}
                title="Send M-Pesa prompts from the till"
                description="The cashier types the customer's number, the customer enters their PIN, and the sale takes the amount and M-Pesa code from Safaricom — no typing codes. Typing a code by hand still works." />
              {(() => {
                const accounts = invMpesaAccounts;
                const picked = accounts.find((a) => a.shortCode === invPOSForm.mpesaPromptShortCode);
                const inUse = picked || accounts.find((a) => a.primary) || accounts[0];
                return (
                  <div className="grid grid-cols-3 gap-3">
                    <div>
                      <label className="mb-1 block text-xs font-bold text-slate-700">Prompt from</label>
                      <AppSelect
                        value={invPOSForm.mpesaPromptShortCode || ""}
                        onChange={(v) => { setInvPOSForm((f) => ({ ...f, mpesaPromptShortCode: v ?? "" })); setDirtyInvPOS(true); }}
                        options={[{ value: "", label: "Company's main M-Pesa account" }, ...accounts.map((a) => ({
                          value: a.shortCode,
                          label: `${a.name || a.shortCode} · ${a.kind === "buygoods" ? `Till ${a.tillNumber || "?"}` : `Paybill ${a.shortCode}`}${a.ready ? "" : " (not ready)"}`,
                        }))]}
                        size="md"
                        disabled={!invPOSForm.mpesaPromptEnabled}
                      />
                    </div>
                    <div className="col-span-2 self-end">
                      <div className={`border px-3 py-2 text-[11px] ${inUse?.ready ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-amber-200 bg-amber-50 text-amber-800"}`}>
                        {!accounts.length
                          ? <>No M-Pesa account is set up yet. Add one under Company Setup → Payment Integrations.</>
                          : inUse?.ready
                            ? <>Customers pay to {inUse.kind === "buygoods" ? `till ${inUse.tillNumber}` : `paybill ${inUse.shortCode}`} ({inUse.name || inUse.shortCode}).</>
                            : <>{inUse?.name || inUse?.shortCode} is missing its Daraja keys or passkey{inUse?.kind === "buygoods" ? " or till number" : ""}. Finish it under Company Setup → Payment Integrations.</>}
                      </div>
                    </div>
                  </div>
                );
              })()}
            </div>
          </Card>

          <Card title="Receipt Printing" subtitle="For thermal receipt printers. Company name, address, phone and PIN print from Company Details.">
            <div className="space-y-3">
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-bold text-slate-700">Receipt paper</label>
                  <select className="h-7 w-full border border-slate-300 bg-white px-2.5 text-[12px] text-slate-800 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20"
                    value={invPOSForm.receiptPaper} onChange={setInvPOSVal("receiptPaper")}>
                    <option value="80">80mm roll (most counter printers)</option>
                    <option value="58">58mm roll (small / portable printers)</option>
                  </select>
                  <p className="mt-0.5 text-[10px] text-slate-400">Match the paper in the printer, and pick the same size in the printer's settings.</p>
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700">Receipt Header</label>
                <TextArea
                  value={invPOSForm.receiptHeader} onChange={setInvPOSVal("receiptHeader")}
                  placeholder="e.g. Open Mon–Sat 8am–8pm · Till no. 123456" />
                <p className="mt-0.5 text-[10px] text-slate-400">Extra lines printed under your company details. One line per row.</p>
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700">Receipt Footer</label>
                <TextArea
                  value={invPOSForm.receiptFooter} onChange={setInvPOSVal("receiptFooter")}
                  placeholder="e.g. Thank you for your business!" />
              </div>
              <div className="space-y-3 pt-1">
                {[
                  ["showVATBreakdown", "Show VAT per rate on receipt", "Off: one VAT total line"],
                  ["showCashierName", "Show cashier name on receipt", null],
                  ["autoReceiptPrint", "Print the receipt after every sale", "Off: the cashier taps Print on the last sale when the customer wants one"],
                ].map(([key, label, hint]) => (
                  <ToggleRow key={key} checked={invPOSForm[key]}
                    onChange={(e) => { setInvPOSForm((f) => ({ ...f, [key]: e.target.checked })); setDirtyInvPOS(true); }}
                    title={label} description={hint || ""} />
                ))}
              </div>
            </div>
          </Card>

          <Card title="Tax / Fiscal Compliance">
            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700">VAT Registration PIN</label>
                <Input value={invPOSForm.vatPIN} onChange={setInvPOSVal("vatPIN")} placeholder="e.g. P051234567B" />
                <p className="mt-0.5 text-[10px] text-slate-400">Printed on receipts and invoices as required by KRA.</p>
              </div>
              <ToggleRow checked={invPOSForm.kraETIMSEnabled}
                onChange={(e) => { setInvPOSForm((f) => ({ ...f, kraETIMSEnabled: e.target.checked })); setDirtyInvPOS(true); }}
                title="Send till sales to KRA eTIMS"
                description="Off by default. When on, KRA signs each sale and the receipt shows the KRA invoice number and QR code. Refunds and voids go as credit notes." />
              {(() => {
                const e = invEtimsCompany;
                const live = e?.enabled && e?.configured;
                return (
                  <div className={`border px-3 py-2 text-[11px] ${live ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-amber-200 bg-amber-50 text-amber-800"}`}>
                    {live
                      ? <>Company eTIMS is on · PIN {e.kraPin} · branch {e.branchId || "00"} · {e.environment === "production" ? "live" : "sandbox (testing)"}.</>
                      : <>This needs the company's KRA eTIMS device details first (KRA PIN, branch ID and device serial from KRA). {e?.configured ? "They are saved but company eTIMS is switched off" : "They are not set up yet"}, so nothing is sent to KRA and the till works as normal.</>}
                    <button type="button" onClick={() => navigate("/inventory/etims")} className="ml-1 font-bold underline">{e?.configured ? "KRA eTIMS settings" : "Set up KRA eTIMS"}</button>
                  </div>
                );
              })()}
            </div>
          </Card>
        </>
      )}
    </div>
  );

  const renderCWOperationsTab = () => (
    <div className="space-y-3">
      {dirtyCW && (
        <div className="flex items-center justify-between gap-3 border border-amber-200 bg-amber-50 px-3 py-2">
          <span className="text-[11px] font-semibold text-amber-700">You have unsaved changes</span>
          <button onClick={saveCWSettings} disabled={savingCW}
            className="inline-flex items-center gap-1.5 bg-[#0B3B2E] px-3 py-1.5 text-[11px] font-bold text-white hover:bg-[#0A3127] disabled:opacity-60">
            {savingCW ? <Spinner size="sm" /> : <FaSave />} Save Changes
          </button>
        </div>
      )}

      {loadingCW ? (
        <div className="flex h-32 items-center justify-center text-sm text-slate-400"><MilikLoader size="md" /></div>
      ) : (
        <>
          <Card title="Queue Display" subtitle="Name shown on the customer-facing TV screen."
            action={<ActionButton variant="primary" onClick={saveCWSettings} disabled={savingCW}>{savingCW ? <Spinner size="sm" /> : <FaSave />} Save</ActionButton>}
          >
            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700">Display name (max 60 chars)</label>
                <Input value={cwQueueDisplayName} maxLength={60}
                  onChange={(e) => { setCwQueueDisplayName(e.target.value.slice(0, 60)); setDirtyCW(true); }}
                  placeholder="e.g. ABC CAR WASH" />
                <p className="mt-0.5 text-[10px] text-slate-400">{cwQueueDisplayName.length}/60 · Shown as heading on the queue display screen.</p>
              </div>

              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700">Queue screen background image</label>
                {cwQueueBgImage ? (
                  <div className="relative mt-1 h-28 w-full overflow-hidden border border-slate-200 bg-slate-900">
                    <img src={`${(import.meta.env.VITE_API_URL || "").replace(/\/api\/?$/, "")}${cwQueueBgImage}`}
                      alt="Queue background" className="h-full w-full object-cover"
                      onError={(e) => { e.currentTarget.style.opacity = "0.3"; }} />
                    <div className="absolute inset-0" style={{ background: "linear-gradient(to bottom,rgba(0,0,0,0.55),rgba(0,0,0,0.42) 50%,rgba(0,0,0,0.58))" }} />
                    <div className="absolute bottom-2 right-2 flex items-center gap-1.5">
                      <label className="cursor-pointer border border-white/30 bg-black/50 px-2 py-1 text-[9px] font-bold text-white hover:bg-white/20 transition">
                        <input type="file" accept="image/jpeg,image/jpg,image/png,image/webp" className="hidden" disabled={cwBgUploading}
                          onChange={async (e) => {
                            const file = e.target.files?.[0]; if (!file) return;
                            setCwBgUploading(true);
                            try { const r = await carWashApi.uploadQueueBgImage(file); setCwQueueBgImage(r.url); setDirtyCW(true); toast.success("Background uploaded"); }
                            catch (err) { toast.error(err?.response?.data?.message || "Upload failed"); }
                            finally { setCwBgUploading(false); e.target.value = ""; }
                          }} />
                        {cwBgUploading ? "Uploading…" : "Replace"}
                      </label>
                      <button type="button" onClick={() => { setCwQueueBgImage(""); setDirtyCW(true); }}
                        className="border border-red-400/40 bg-red-600/60 px-2 py-1 text-[9px] font-bold text-white hover:bg-red-600/80 transition">
                        <FaTrash size={8} className="inline" /> Remove
                      </button>
                    </div>
                  </div>
                ) : (
                  <label className={`mt-1 flex h-24 w-full cursor-pointer flex-col items-center justify-center gap-1.5 border-2 border-dashed transition ${cwBgUploading ? "border-blue-400 bg-blue-50/60" : "border-slate-300 bg-slate-50 hover:border-[#0B3B2E]/50"}`}>
                    <input type="file" accept="image/jpeg,image/jpg,image/png,image/webp" className="hidden" disabled={cwBgUploading}
                      onChange={async (e) => {
                        const file = e.target.files?.[0]; if (!file) return;
                        setCwBgUploading(true);
                        try { const r = await carWashApi.uploadQueueBgImage(file); setCwQueueBgImage(r.url); setDirtyCW(true); toast.success("Background uploaded"); }
                        catch (err) { toast.error(err?.response?.data?.message || "Upload failed"); }
                        finally { setCwBgUploading(false); e.target.value = ""; }
                      }} />
                    {cwBgUploading ? <><MilikLoader size="md" /><span className="text-[11px] text-blue-600">Uploading…</span></> : <><FaImage size={18} className="text-slate-300" /><span className="text-[11px] text-slate-500">Click to upload (JPG · PNG · WebP)</span></>}
                  </label>
                )}
              </div>
            </div>
          </Card>

          <Card title="Discount Policy" subtitle="Controls when and how much discount staff can apply on a job.">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700">Minimum job price for discount (KES)</label>
                <Input type="number" min="0" step="1" value={cwDiscountMinJobPrice}
                  onChange={(e) => { setCwDiscountMinJobPrice(e.target.value); setDirtyCW(true); }} placeholder="0" />
                <p className="mt-0.5 text-[10px] text-slate-400">Set to 0 to always allow discounts.</p>
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700">Maximum discount allowed (%)</label>
                <Input type="number" min="0" max="100" step="1" value={cwDiscountMaxPercent}
                  onChange={(e) => { setCwDiscountMaxPercent(e.target.value); setDirtyCW(true); }} placeholder="0" />
                <p className="mt-0.5 text-[10px] text-slate-400">Staff can reduce it but not exceed this cap. Set to 0 for no cap.</p>
              </div>
            </div>
          </Card>

          <Card title="Document Numbering" subtitle="Prefixes for new Car Wash numbers (e.g. CWJ00001). Changing one does not renumber past records; numbering continues from where it left off.">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {CW_NUMBERING_FIELDS.map(({ key, label }) => (
                <div key={key}>
                  <label className="mb-1 block text-xs font-bold text-slate-700">{label}</label>
                  <Input value={cwNumberPrefixes[key] || ""} placeholder={CW_PREFIX_DEFAULTS[key]} maxLength={10}
                    onChange={(e) => { setCwNumberPrefixes((p) => ({ ...p, [key]: e.target.value.toUpperCase() })); setDirtyCW(true); }} />
                </div>
              ))}
            </div>
          </Card>

          <Card title="Default Cashbooks by Payment Method" subtitle="Auto-selected when recording a payment.">
            <div className="grid gap-3 sm:grid-cols-2">
              {CW_METHODS.map((method) => (
                <AppSelect key={method} label={CW_METHOD_LABELS[method]}
                  value={cwDefaults[method]}
                  onChange={(v) => { setCwDefaults((p) => ({ ...p, [method]: v ?? "" })); setDirtyCW(true); }}
                  options={cwCashbookOptions}
                  placeholder="— No default —" clearable searchable size="sm" />
              ))}
            </div>
          </Card>

          <Card title="Damage Recovery" subtitle="Default mode for recovering staff damages through commission payouts.">
            <div className="space-y-3">
              <AppSelect label="Default recovery mode" value={cwDmgMode}
                onChange={(v) => { setCwDmgMode(v ?? "full"); setCwDmgValue(""); setDirtyCW(true); }}
                options={CW_DAMAGE_MODE_OPTIONS} size="sm" />
              {cwDmgMode === "percent" && (
                <div>
                  <label className="mb-1 block text-xs font-bold text-slate-700">Default deduction rate (%)</label>
                  <Input type="number" min="1" max="100" step="1" value={cwDmgValue}
                    onChange={(e) => { setCwDmgValue(e.target.value); setDirtyCW(true); }} placeholder="e.g. 10" />
                </div>
              )}
              {cwDmgMode === "fixed" && (
                <div>
                  <label className="mb-1 block text-xs font-bold text-slate-700">Default deduction amount (Ksh)</label>
                  <Input type="number" min="1" step="1" value={cwDmgValue}
                    onChange={(e) => { setCwDmgValue(e.target.value); setDirtyCW(true); }} placeholder="e.g. 50" />
                </div>
              )}
              {cwDmgMode === "full" && <p className="text-[10px] text-slate-400">Entire outstanding balance deducted at next commission payout.</p>}
            </div>
          </Card>

          <Card title="Staff Savings Scheme" subtitle="A daily rate accrued per staff member and deducted from their next commission payout.">
            <div className="space-y-3">
              <div className="flex items-center justify-between border border-slate-200 bg-slate-50 px-3 py-2">
                <div>
                  <p className="text-xs font-bold text-slate-800">Savings scheme</p>
                  <p className="text-[10px] text-slate-400">{cwSavingsEnabled ? "Active — accrues daily, deducted at next payout" : "Disabled — no accrual or deductions will be made"}</p>
                </div>
                <button type="button" onClick={() => { setCwSavingsEnabled((v) => !v); setDirtyCW(true); }}>
                  {cwSavingsEnabled ? <FaToggleOn size={28} className="text-emerald-500" /> : <FaToggleOff size={28} className="text-slate-300" />}
                </button>
              </div>
              {cwSavingsEnabled && (
                <div>
                  <label className="mb-1 block text-xs font-bold text-slate-700">Daily rate (Ksh per staff member)</label>
                  <Input type="number" min="0" step="10" value={cwSavingsAmount}
                    onChange={(e) => { setCwSavingsAmount(e.target.value); setDirtyCW(true); }} />
                  <p className="mt-0.5 text-[10px] text-slate-400">Accrues once per staff member per calendar day, then deducted from their next commission payout.</p>
                </div>
              )}
            </div>
          </Card>
        </>
      )}
    </div>
  );

  // Real payroll-component records live on the full HR Setup page — this is a read-only summary
  // with a deep link there, not a duplicate CRUD surface (same reasoning as removing the old
  // Car Wash SMS Templates tab in favour of the one unified Company Setup → SMS Templates page).
  // Read-only HR summaries (managed on their own HR pages): one standard table, first 8 rows, deep link
  const renderHrPreview = ({ title, subtitle, manageLabel, to, rows, columns, cells, emptyText, moreText }) => (
    <Card
      flush
      title={title}
      subtitle={subtitle}
      action={<HeaderButton variant="outline" onClick={() => navigate(to)}>{manageLabel} <FaArrowRight size={8} /></HeaderButton>}
    >
      {loadingHr && rows.length === 0 ? (
        <div className="px-3 py-4 text-center text-[11px] text-slate-400"><MilikLoader size="md" /></div>
      ) : (
        <SettingsTable columns={columns} empty={rows.length === 0 ? emptyText : null}>
          {rows.slice(0, 8).map((r, i) => <tr key={r._id || i} className={settingsRowClass(i)}>{cells(r)}</tr>)}
        </SettingsTable>
      )}
      {rows.length > 8 && <p className="border-t border-gray-100 px-3 py-1.5 text-[10px] text-slate-400">+{rows.length - 8} more — {moreText}</p>}
    </Card>
  );

  const renderHrPayrollComponentsTab = () => {
    const allowances = hrPayComponents.filter((c) => c.type === "allowance").length;
    const activeCount = hrPayComponents.filter((c) => c.isActive).length;
    return renderHrPreview({
      title: "Payroll Components",
      subtitle: `${hrPayComponents.length} total · ${allowances} allowances · ${hrPayComponents.length - allowances} deductions · ${activeCount} active`,
      manageLabel: "Manage in HR Setup", to: "/hr/setup?tab=payroll",
      rows: hrPayComponents, emptyText: "No payroll components configured yet.", moreText: "manage the full list in HR Setup.",
      columns: ["Name", { label: "Code", width: "20%" }, { label: "Type", width: "20%" }, { label: "Status", width: "100px" }],
      cells: (c) => (
        <>
          <td className={`${tdClass} font-semibold text-slate-900`}>{c.name}</td>
          <td className={`${tdClass} font-mono text-slate-600`}>{c.code || "—"}</td>
          <td className={`${tdClass} text-slate-600`}>{c.type === "allowance" ? "Allowance" : "Deduction"}</td>
          <td className="px-3 py-1.5"><StatusPill active={!!c.isActive} /></td>
        </>
      ),
    });
  };

  const renderHrStatutoryTab = () => {
    const s = hrStatutory;
    const rows = s ? [
      { label: "Personal Relief (monthly)", value: `KES ${Number(s.personalRelief || 0).toLocaleString()}` },
      { label: "PAYE Bands", value: `${(s.payeBands || []).length} configured` },
      { label: "SHA Rate / Minimum", value: `${((s.shaRate || 0) * 100).toFixed(2)}% / KES ${Number(s.shaMin || 0).toLocaleString()}` },
      { label: "NSSF Lower / Upper Limit", value: `KES ${Number(s.nssfLower || 0).toLocaleString()} / ${Number(s.nssfUpper || 0).toLocaleString()}` },
      { label: "NSSF Rate", value: `${((s.nssfRate || 0) * 100).toFixed(2)}%` },
      { label: "AHL (Housing Levy) Rate", value: `${((s.ahlRate || 0) * 100).toFixed(2)}%` },
    ] : [];
    return (
      <Card
        flush
        title="Statutory Rates"
        subtitle="PAYE, SHA, NSSF and Housing Levy rates used in payroll calculations."
        action={
          <HeaderButton variant="outline" onClick={() => navigate("/hr/setup?tab=statutory")}>Manage in HR Setup <FaArrowRight size={8} /></HeaderButton>
        }
      >
        {loadingHr && !s ? (
          <div className="px-3 py-4 text-center text-[11px] text-slate-400"><MilikLoader size="md" /></div>
        ) : !s ? (
          <div className="px-3 py-4 text-center text-[11px] text-slate-400">No statutory configuration saved yet.</div>
        ) : (
          <>
            {s._isDefault && (
              <div className="border-b border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] font-semibold text-amber-700">
                Using system default rates — nothing has been customised for this company yet.
              </div>
            )}
            <SettingsTable columns={["Rate", { label: "Value", align: "right" }]}>
              {rows.map((r, i) => (
                <tr key={r.label} className={settingsRowClass(i)}>
                  <td className={`${tdClass} text-slate-700`}>{r.label}</td>
                  <td className="px-3 py-1.5 text-right font-bold tabular-nums text-slate-900">{r.value}</td>
                </tr>
              ))}
            </SettingsTable>
          </>
        )}
      </Card>
    );
  };

  // Same read-only-summary-with-deep-link pattern as Payroll Components/Statutory Rates above —
  // these three already have full CRUD pages under HR, just weren't discoverable from Settings.
  const renderHrLeaveTypesTab = () => renderHrPreview({
    title: "Leave Types",
    subtitle: `${hrLeaveTypes.length} types — allowance, carryover and eligibility used across HR`,
    manageLabel: "Manage Leave Types", to: "/hr/leave/types",
    rows: hrLeaveTypes, emptyText: "No leave types configured yet.", moreText: "manage the full list under Leave Types.",
    columns: ["Name", { label: "Days / year", align: "right", width: "15%" }, { label: "Pay", width: "15%" }, { label: "Status", width: "100px" }],
    cells: (lt) => (
      <>
        <td className={`${tdClass} font-semibold text-slate-900`}>{lt.name}</td>
        <td className={`${tdClass} text-right tabular-nums text-slate-700`}>{lt.daysPerYear ?? 0}</td>
        <td className={`${tdClass} text-slate-600`}>{lt.isPaid ? "Paid" : "Unpaid"}</td>
        <td className="px-3 py-1.5"><StatusPill active={lt.isActive !== false} /></td>
      </>
    ),
  });

  const renderHrAppraisalCyclesTab = () => renderHrPreview({
    title: "Appraisal Cycles",
    subtitle: `${hrAppraisalCycles.length} cycles — performance review periods and their status`,
    manageLabel: "Manage Appraisal Cycles", to: "/hr/appraisals/cycles",
    rows: hrAppraisalCycles, emptyText: "No appraisal cycles configured yet.", moreText: "manage the full list under Appraisal Cycles.",
    columns: ["Name", { label: "Year", width: "15%" }, { label: "Status", width: "120px" }],
    cells: (c) => (
      <>
        <td className={`${tdClass} font-semibold text-slate-900`}>{c.name || `${c.year || ""}`}</td>
        <td className={`${tdClass} tabular-nums text-slate-600`}>{c.year ?? "—"}</td>
        <td className="px-3 py-1.5"><span className="border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[9px] font-black uppercase text-slate-600">{c.status || "—"}</span></td>
      </>
    ),
  });

  const renderHrKpiLibraryTab = () => renderHrPreview({
    title: "KPI Library",
    subtitle: `${hrKpis.length} KPIs · ${hrKpis.filter((k) => k.isActive !== false).length} active — reusable in staff appraisals`,
    manageLabel: "Manage KPI Library", to: "/hr/appraisals/kpis",
    rows: hrKpis, emptyText: "No KPIs configured yet.", moreText: "manage the full list in the KPI Library.",
    columns: ["KPI", { label: "Status", width: "100px" }],
    cells: (k) => (
      <>
        <td className={`${tdClass} font-semibold text-slate-900`}>{k.name}</td>
        <td className="px-3 py-1.5"><StatusPill active={k.isActive !== false} /></td>
      </>
    ),
  });

  const openAddHoliday = () => {
    setEditingHolidayId("");
    setHolidayForm({ name: "", date: "", recurringYearly: false, isActive: true });
    setShowHolidayModal(true);
  };
  const openEditHoliday = (h) => {
    setEditingHolidayId(h._id);
    setHolidayForm({
      name: h.name || "",
      date: h.date ? new Date(h.date).toISOString().slice(0, 10) : "",
      recurringYearly: h.recurringYearly === true,
      isActive: h.isActive !== false,
    });
    setShowHolidayModal(true);
  };
  const closeHolidayModal = () => { setShowHolidayModal(false); setEditingHolidayId(""); };

  const saveHoliday = async () => {
    if (!String(holidayForm.name || "").trim()) { toast.error("Holiday name is required."); return; }
    if (!holidayForm.date) { toast.error("Date is required."); return; }
    setSavingHoliday(true);
    try {
      const body = { ...holidayForm, name: holidayForm.name.trim() };
      if (editingHolidayId) await adminRequests.put(`/hr/holidays/${editingHolidayId}`, body);
      else await adminRequests.post("/hr/holidays", body);
      toast.success(editingHolidayId ? "Holiday updated." : "Holiday added.");
      closeHolidayModal();
      await loadHolidays();
    } catch (err) { toast.error(extractErrorMessage(err)); }
    finally { setSavingHoliday(false); }
  };

  const toggleHolidayActive = async (h) => {
    try {
      await adminRequests.put(`/hr/holidays/${h._id}`, { isActive: h.isActive === false });
      await loadHolidays();
    } catch (err) { toast.error(extractErrorMessage(err)); }
  };

  const deleteHoliday = async (h) => {
    const confirmed = await confirm({
      title: "Delete Holiday",
      message: `Delete "${h.name}"? This cannot be undone.`,
      confirmText: "Delete",
    });
    if (!confirmed) return;
    try {
      await adminRequests.delete(`/hr/holidays/${h._id}`);
      toast.success("Holiday deleted.");
      await loadHolidays();
    } catch (err) { toast.error(extractErrorMessage(err)); }
  };

  const renderHrHolidaysTab = () => {
    const active = holidays.filter((h) => h.isActive !== false).length;
    return (
      <Card
        flush
        title="Public Holidays"
        subtitle={`${active} active${holidays.length - active ? ` · ${holidays.length - active} inactive` : ""} — excluded from leave day counts`}
        action={<HeaderButton onClick={openAddHoliday}><FaPlus size={8} /> Add Holiday</HeaderButton>}
      >
        {loadingHolidays && holidays.length === 0 ? (
          <div className="px-3 py-4 text-center text-[11px] text-slate-400"><MilikLoader size="md" /></div>
        ) : (
          <SettingsTable
            columns={["Name", "Date", "Recurring", { label: "Status", width: "100px" }, { label: "Actions", width: "96px" }]}
            empty={holidays.length === 0 ? "No public holidays configured yet." : null}
          >
            {holidays.map((h, idx) => (
              <tr key={h._id} className={settingsRowClass(idx)}>
                <td className={`${tdClass} font-semibold text-slate-900`}>{h.name}</td>
                <td className={`${tdClass} tabular-nums text-slate-600`}>{h.date ? new Date(h.date).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }) : "—"}</td>
                <td className={`${tdClass} text-slate-600`}>{h.recurringYearly ? "Every year" : "This date only"}</td>
                <td className={tdClass}><StatusPill active={h.isActive !== false} /></td>
                <td className="px-2 py-1">
                  <div className="flex items-center gap-0.5">
                    <IconAction icon={FaEdit} title="Edit" onClick={() => openEditHoliday(h)} />
                    <IconAction icon={h.isActive !== false ? FaToggleOn : FaToggleOff} title={h.isActive !== false ? "Disable" : "Reactivate"} onClick={() => toggleHolidayActive(h)} />
                    <IconAction icon={FaTrash} title="Delete" danger onClick={() => deleteHoliday(h)} />
                  </div>
                </td>
              </tr>
            ))}
          </SettingsTable>
        )}
      </Card>
    );
  };

  const openAddRole = () => { setEditingRole(null); setShowRoleEditor(true); };
  const openEditRole = (role) => { setEditingRole(role); setShowRoleEditor(true); };
  const closeRoleEditor = () => { setShowRoleEditor(false); setEditingRole(null); };
  const handleRoleSaved = async () => { closeRoleEditor(); await loadRolesList(); };

  const toggleRoleActive = async (role) => {
    try {
      await adminRequests.put(`/roles/${role._id}`, { isActive: role.isActive === false });
      await loadRolesList();
    } catch (err) { toast.error(extractErrorMessage(err)); }
  };

  const deleteRole = async (role) => {
    const confirmed = await confirm({
      title: "Delete Role",
      message: `Delete "${role.name}"? Users who already have this role's permissions keep them — this only removes the saved preset.`,
      confirmText: "Delete",
    });
    if (!confirmed) return;
    try {
      await adminRequests.delete(`/roles/${role._id}`);
      toast.success("Role deleted.");
      await loadRolesList();
    } catch (err) { toast.error(extractErrorMessage(err)); }
  };

  const renderRolesTab = () => {
    const active = rolesList.filter((r) => r.isActive !== false).length;
    return (
      <Card
        flush
        title="Roles"
        subtitle={`${active} active${rolesList.length - active ? ` · ${rolesList.length - active} inactive` : ""} — a named set of permissions you apply to users (Users → Add/Edit User); editing a role doesn't change users who already have it`}
        action={<HeaderButton onClick={openAddRole}><FaPlus size={8} /> Add Role</HeaderButton>}
      >
        {loadingRoles && rolesList.length === 0 ? (
          <div className="px-3 py-4 text-center text-[11px] text-slate-400"><MilikLoader size="md" /></div>
        ) : (
          <SettingsTable
            columns={[{ label: "Name", width: "25%" }, "Description", { label: "Status", width: "100px" }, { label: "Actions", width: "96px" }]}
            empty={rolesList.length === 0 ? "No roles configured yet." : null}
          >
            {rolesList.map((r, idx) => (
              <tr key={r._id} className={settingsRowClass(idx)}>
                <td className={`${tdClass} font-semibold text-slate-900`}>{r.name}</td>
                <td className={`${tdClass} max-w-[420px] truncate text-slate-500`}>{r.description || "—"}</td>
                <td className={tdClass}><StatusPill active={r.isActive !== false} /></td>
                <td className="px-2 py-1">
                  <div className="flex items-center gap-0.5">
                    <IconAction icon={FaEdit} title="Edit" onClick={() => openEditRole(r)} />
                    <IconAction icon={r.isActive !== false ? FaToggleOn : FaToggleOff} title={r.isActive !== false ? "Disable" : "Reactivate"} onClick={() => toggleRoleActive(r)} />
                    <IconAction icon={FaTrash} title="Delete" danger onClick={() => deleteRole(r)} />
                  </div>
                </td>
              </tr>
            ))}
          </SettingsTable>
        )}
      </Card>
    );
  };

  // Email/SMS provider profiles and per-recipient templates are edited on their own dedicated
  // pages — this is a lightweight entry point so they're reachable from Operational Settings too.
  const renderCommunicationsTab = () => (
    <div className="space-y-3">
      <Card title="Email Settings" subtitle="SMTP profiles and per-recipient email templates.">
        <ActionButton variant="primary" onClick={() => navigate("/communications/email")}>
          Manage Email Settings <FaArrowRight size={10} />
        </ActionButton>
      </Card>
      <Card title="SMS Settings" subtitle="SMS provider profiles and per-recipient SMS templates.">
        <ActionButton variant="primary" onClick={() => navigate("/communications/sms")}>
          Manage SMS Settings <FaArrowRight size={10} />
        </ActionButton>
      </Card>
    </div>
  );

  const renderPenaltyRulesTab = () => {
    const active = penaltyRules.filter((r) => r.active !== false).length;
    return (
      <Card
        flush
        title="Late Penalty Rules"
        subtitle={`${active} active${penaltyRules.length - active ? ` · ${penaltyRules.length - active} inactive` : ""} — charged on overdue rent after the grace days`}
        action={
          <HeaderButton onClick={() => { setEditingPenaltyRuleId(""); setPenaltyRuleForm(defaultPenaltyRuleForm); setShowPenaltyRuleModal(true); }}>
            <FaPlus size={8} /> Add Rule
          </HeaderButton>
        }
      >
        <SettingsTable
          columns={["Rule Name", "Calc Type", { label: "Rate", align: "right" }, { label: "Grace Days", align: "right" }, "Frequency", "Posting Account", { label: "Status", width: "100px" }, { label: "Actions", width: "64px" }]}
          empty={penaltyRules.length === 0 ? "No late payment rules configured yet." : null}
        >
          {penaltyRules.map((rule, idx) => (
            <tr key={rule._id} className={settingsRowClass(idx)}>
              <td className={`${tdClass} font-semibold text-slate-900`}>{rule.ruleName || "—"}</td>
              <td className={`${tdClass} capitalize text-slate-600`}>{String(rule.calculationType || "").replace(/_/g, " ")}</td>
              <td className={`${tdClass} text-right tabular-nums text-slate-700`}>{rule.rateOrAmount ?? "—"}</td>
              <td className={`${tdClass} text-right tabular-nums text-slate-700`}>{rule.graceDays ?? 0}</td>
              <td className={`${tdClass} capitalize text-slate-600`}>{rule.repeatFrequency || "manual"}</td>
              <td className={`${tdClass} text-slate-600`}>{rule.postingAccount?.name || "—"}</td>
              <td className={tdClass}><StatusPill active={rule.active !== false} /></td>
              <td className="px-2 py-1">
                <IconAction icon={FaEdit} title="Edit" onClick={() => { setEditingPenaltyRuleId(rule._id); setPenaltyRuleForm(mapPenaltyRuleToForm(rule)); setShowPenaltyRuleModal(true); }} />
              </td>
            </tr>
          ))}
        </SettingsTable>
      </Card>
    );
  };

  const renderModalBody = () => {
    const tabKey = modalTab;

    if (tabKey === "utilities") {
      return (
        <div className="space-y-3">
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700">Name *</label>
            <Input value={formData.name || ""} onChange={(e) => setFormData((prev) => ({ ...prev, name: e.target.value }))} placeholder="Electricity" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700">Description</label>
            <Input value={formData.description || ""} onChange={(e) => setFormData((prev) => ({ ...prev, description: e.target.value }))} placeholder="Optional description" />
          </div>
          <AppSelect
            label="Category"
            value={formData.category || "utility"}
            onChange={(v) => setFormData((prev) => ({ ...prev, category: v ?? "utility" }))}
            options={[
              { value: "utility", label: "Utility" },
              { value: "service_charge", label: "Service charge" },
              { value: "maintenance", label: "Maintenance" },
            ]}
            size="sm"
          />
        </div>
      );
    }

    if (tabKey === "periods") {
      return (
        <div className="space-y-3">
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700">Name *</label>
            <Input value={formData.name || ""} onChange={(e) => setFormData((prev) => ({ ...prev, name: e.target.value }))} placeholder="Monthly" />
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700">Duration in Months *</label>
              <Input type="number" min="1" value={formData.durationInMonths || 1} onChange={(e) => setFormData((prev) => ({ ...prev, durationInMonths: Number(e.target.value || 0) }))} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700">Duration in Days</label>
              <Input type="number" min="0" value={formData.durationInDays || 0} onChange={(e) => setFormData((prev) => ({ ...prev, durationInDays: Number(e.target.value || 0) }))} />
            </div>
          </div>
        </div>
      );
    }

    if (tabKey === "deposits") {
      return (
        <div className="space-y-3">
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700">Name *</label>
            <Input value={formData.name || ""} onChange={(e) => setFormData((prev) => ({ ...prev, name: e.target.value }))} placeholder="Security Deposit" />
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700">Code</label>
              <Input value={formData.code || ""} onChange={(e) => setFormData((prev) => ({ ...prev, code: e.target.value.toUpperCase() }))} placeholder="SECURITY" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700">Default Amount</label>
              <Input type="number" min="0" step="0.01" value={formData.defaultAmount || 0} onChange={(e) => setFormData((prev) => ({ ...prev, defaultAmount: e.target.value }))} />
            </div>
          </div>
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-700">
            <input
              type="checkbox"
              checked={formData.refundable !== false}
              onChange={(e) => setFormData((prev) => ({ ...prev, refundable: e.target.checked }))}
              className="h-4 w-4 border-slate-300"
            />
            Refundable deposit
          </label>
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700">Description</label>
            <Input value={formData.description || ""} onChange={(e) => setFormData((prev) => ({ ...prev, description: e.target.value }))} placeholder="Optional guidance" />
          </div>
        </div>
      );
    }

    if (tabKey === "chargeTypes") {
      const incomeAccounts = chartAccounts.filter((a) => String(a?.type || "").toLowerCase() === "income");
      return (
        <div className="space-y-3">
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700">Name *</label>
            <Input value={formData.name || ""} onChange={(e) => setFormData((prev) => ({ ...prev, name: e.target.value }))} placeholder="Service Charge, Parking, Insurance..." />
            {editingItem?.code && <p className="mt-1 text-[11px] text-slate-500">Code <span className="font-mono">{editingItem.code}</span> stays the same if you rename it.</p>}
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <AppSelect
              label="Money belongs to"
              value={formData.owner || "manager"}
              onChange={(v) => setFormData((prev) => ({ ...prev, owner: v || "manager" }))}
              options={[
                { value: "landlord", label: "Landlord — passed on in the statement when paid" },
                { value: "manager", label: "Manager — the company's own income" },
              ]}
              size="sm"
            />
            <AppSelect
              label="Billing"
              value={formData.billing || "recurring"}
              onChange={(v) => setFormData((prev) => ({ ...prev, billing: v || "recurring" }))}
              options={[
                { value: "recurring", label: "Recurring — billed every cycle with rent" },
                { value: "one_off", label: "One-off — charged when needed" },
              ]}
              size="sm"
            />
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700">Default Amount</label>
              <Input type="number" min="0" step="0.01" value={formData.defaultAmount || 0} onChange={(e) => setFormData((prev) => ({ ...prev, defaultAmount: e.target.value }))} />
            </div>
            <AppSelect
              label="Tax"
              value={formData.taxCodeKey || ""}
              onChange={(v) => setFormData((prev) => ({ ...prev, taxCodeKey: v || "" }))}
              options={[
                { value: "", label: "Company default" },
                { value: "no_tax", label: "No tax" },
                ...taxConfig.taxCodes.filter((c) => c.key && c.key !== "no_tax").map((c) => ({ value: c.key, label: `${c.name} (${c.rate}%)` })),
              ]}
              size="sm"
            />
          </div>
          <AppSelect
            label="Income account"
            value={formData.incomeAccount ? String(formData.incomeAccount) : ""}
            onChange={(v) => setFormData((prev) => ({ ...prev, incomeAccount: v || "" }))}
            options={[
              { value: "", label: "Default (other income)" },
              ...incomeAccounts.map((a) => ({ value: String(a._id), label: `${a.code ? `${a.code} · ` : ""}${a.name}` })),
            ]}
            size="sm"
          />
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-700">
            <input
              type="checkbox"
              checked={formData.lateFeeApplies === true}
              onChange={(e) => setFormData((prev) => ({ ...prev, lateFeeApplies: e.target.checked }))}
              className="h-4 w-4 border-slate-300"
            />
            Late penalty rules can charge on overdue balances of this type
          </label>
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700">Description</label>
            <Input value={formData.description || ""} onChange={(e) => setFormData((prev) => ({ ...prev, description: e.target.value }))} placeholder="Optional guidance" />
          </div>
        </div>
      );
    }

    if (tabKey === "unitTypes") {
      return (
        <div className="space-y-3">
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700">Name *</label>
            <Input value={formData.name || ""} onChange={(e) => setFormData((prev) => ({ ...prev, name: e.target.value }))} placeholder="Studio" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700">Description</label>
            <Input value={formData.description || ""} onChange={(e) => setFormData((prev) => ({ ...prev, description: e.target.value }))} placeholder="Optional description" />
          </div>
          <AppSelect
            label="Category"
            value={formData.category || "residential"}
            onChange={(v) => setFormData((prev) => ({ ...prev, category: v ?? "residential" }))}
            options={[
              { value: "residential", label: "Residential" },
              { value: "commercial", label: "Commercial" },
              { value: "mixed", label: "Mixed" },
            ]}
            size="sm"
          />
        </div>
      );
    }

    if (tabKey === "maintenanceCategories") {
      return (
        <div className="space-y-3">
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700">Name *</label>
            <Input value={formData.name || ""} onChange={(e) => setFormData((prev) => ({ ...prev, name: e.target.value }))} placeholder="Plumbing" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700">Description</label>
            <Input value={formData.description || ""} onChange={(e) => setFormData((prev) => ({ ...prev, description: e.target.value }))} placeholder="Optional description" />
          </div>
          <AppSelect
            label="Priority"
            value={formData.priority || "medium"}
            onChange={(v) => setFormData((prev) => ({ ...prev, priority: v ?? "medium" }))}
            options={[
              { value: "low", label: "Low" },
              { value: "medium", label: "Medium" },
              { value: "high", label: "High" },
              { value: "critical", label: "Critical" },
            ]}
            size="sm"
          />
        </div>
      );
    }

    if (tabKey === "saleStages") {
      return (
        <div className="space-y-3">
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700">Stage Name *</label>
            <Input value={formData.name || ""} onChange={(e) => setFormData((prev) => ({ ...prev, name: e.target.value }))} placeholder="e.g. Qualified" />
          </div>
        </div>
      );
    }

    if (tabKey === "saleSources") {
      return (
        <div className="space-y-3">
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700">Source Name *</label>
            <Input value={formData.name || ""} onChange={(e) => setFormData((prev) => ({ ...prev, name: e.target.value }))} placeholder="e.g. Walk In" />
          </div>
        </div>
      );
    }

    if (tabKey === "saleCustomerTypes") {
      return (
        <div className="space-y-3">
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700">Type Name *</label>
            <Input value={formData.name || ""} onChange={(e) => setFormData((prev) => ({ ...prev, name: e.target.value }))} placeholder="e.g. Investor" />
          </div>
        </div>
      );
    }

    if (tabKey === "salePropertyTypes") {
      return <SalePropertyTypeEditor formData={formData} setFormData={setFormData} />;
    }

    if (tabKey === "saleCommTemplates") {
      return (
        <div className="space-y-3">
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700">Name *</label>
            <Input value={formData.name || ""} onChange={(e) => setFormData((prev) => ({ ...prev, name: e.target.value }))} placeholder="e.g. New lead welcome SMS" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <AppSelect
              label="Channel"
              value={formData.channel || "sms"}
              onChange={(v) => setFormData((prev) => ({ ...prev, channel: v ?? "sms" }))}
              options={SALE_COMM_CHANNEL_OPTIONS}
              size="sm"
            />
            <AppSelect
              label="Context"
              value={formData.context || "lead"}
              onChange={(v) => setFormData((prev) => ({ ...prev, context: v ?? "lead" }))}
              options={SALE_COMM_CONTEXT_OPTIONS}
              size="sm"
            />
          </div>
          {formData.channel === "email" && (
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700">Subject</label>
              <Input value={formData.subject || ""} onChange={(e) => setFormData((prev) => ({ ...prev, subject: e.target.value }))} placeholder="Email subject line" />
            </div>
          )}
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700">Body *</label>
            <TextArea minRows={6} maxRows={12}
              value={formData.body || ""}
              onChange={(e) => setFormData((prev) => ({ ...prev, body: e.target.value }))}
              placeholder="Message text. Use placeholders the way your other SMS/email templates do." />
          </div>
          <ToggleRow
            checked={formData.isActive !== false}
            onChange={(e) => setFormData((prev) => ({ ...prev, isActive: e.target.checked }))}
            title="Active"
            description="Inactive templates are kept for history but not offered when sending."
          />
        </div>
      );
    }

    if (tabKey === "saleChargeTypes") {
      return (
        <div className="space-y-3">
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700">Name *</label>
            <Input value={formData.name || ""} onChange={(e) => setFormData((prev) => ({ ...prev, name: e.target.value }))} placeholder="e.g. Water Deposit" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700">Code *</label>
            <Input
              value={formData.code || ""}
              onChange={(e) => setFormData((prev) => ({ ...prev, code: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "_") }))}
              placeholder="e.g. water_deposit"
              disabled={Boolean(editingItem?._id)}
            />
            <p className="mt-1 text-[10px] text-slate-400">
              {editingItem?._id
                ? "Code can't be changed once created — deals and payments already reference it."
                : "Stored permanently on any deal/payment that uses this charge — can't be changed later."}
            </p>
          </div>
          <AppSelect
            label="Treatment"
            value={formData.treatment || "deposit_liability"}
            onChange={(v) => setFormData((prev) => ({ ...prev, treatment: v ?? "deposit_liability" }))}
            options={[
              { value: "deposit_liability", label: "Deposit Held (refundable, not revenue)" },
              { value: "fee_income", label: "Fee Income (earned immediately)" },
            ]}
            size="sm"
          />
          <AppSelect
            label="Amount"
            value={formData.calcMethod || "fixed"}
            onChange={(v) => setFormData((prev) => ({ ...prev, calcMethod: v ?? "fixed" }))}
            options={CHARGE_CALC_METHOD_OPTIONS}
            size="sm"
          />
          {formData.calcMethod && formData.calcMethod !== "fixed" && (
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700">
                {formData.calcMethod === "percentage_of_price" ? "Percentage of Price (%) *"
                  : formData.calcMethod === "per_area" ? "Rate per Area Unit (KES) *"
                  : "Multiple of Monthly Service Charge *"}
              </label>
              <Input
                type="number" value={formData.calcValue ?? ""}
                onChange={(e) => setFormData((prev) => ({ ...prev, calcValue: e.target.value }))}
                placeholder={formData.calcMethod === "percentage_of_price" ? "e.g. 2" : formData.calcMethod === "per_area" ? "e.g. 150" : "e.g. 3"}
              />
              <p className="mt-1 text-[10px] text-slate-400">
                {formData.calcMethod === "percentage_of_price" && "Suggests this % of the offer/deal's own price — staff can still override it."}
                {formData.calcMethod === "per_area" && "Suggests this rate × the unit's area (gross area, or size for a plot) — staff can still override it."}
                {formData.calcMethod === "monthly_fee_multiple" && "Suggests this × the unit's monthly service charge — staff can still override it."}
              </p>
            </div>
          )}
          <ToggleRow
            checked={Boolean(formData.allowTBA)}
            onChange={(e) => setFormData((prev) => ({ ...prev, allowTBA: e.target.checked }))}
            title='Allow "To Be Advised"'
            description="Staff can leave this charge's amount blank on a new offer and fill it in later, instead of being required to enter it right away."
          />
          <ToggleRow
            checked={formData.isActive !== false}
            onChange={(e) => setFormData((prev) => ({ ...prev, isActive: e.target.checked }))}
            title="Active"
            description="Inactive charge types are kept for history but not offered on new offers/deals."
          />
        </div>
      );
    }

    if (tabKey === "expenseCategories") {
      return (
        <div className="space-y-3">
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700">Category Name *</label>
            <Input value={formData.name || ""} onChange={(e) => setFormData((prev) => ({ ...prev, name: e.target.value }))} placeholder="e.g. Marketing" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700">Description</label>
            <Input value={formData.description || ""} onChange={(e) => setFormData((prev) => ({ ...prev, description: e.target.value }))} placeholder="Optional guidance" />
          </div>
        </div>
      );
    }

    // expenses and any other future tabs
    return (
      <div className="space-y-3">
        <div>
          <label className="mb-1 block text-xs font-bold text-slate-700">Name *</label>
          <Input value={formData.name || ""} onChange={(e) => setFormData((prev) => ({ ...prev, name: e.target.value }))} placeholder="Maintenance" />
        </div>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700">Code</label>
            <Input value={formData.code || ""} onChange={(e) => setFormData((prev) => ({ ...prev, code: e.target.value }))} placeholder="Optional code" />
          </div>
          <AppSelect
            label="Category"
            value={formData.category || ""}
            onChange={(v) => setFormData((prev) => ({ ...prev, category: v ?? "" }))}
            options={(collectionMap.expenseCategories || []).filter((c) => c.isActive !== false).map((c) => ({ value: String(c._id), label: c.name }))}
            placeholder="Uncategorized"
            searchable
            clearable
            size="sm"
            hint={!(collectionMap.expenseCategories || []).length ? "No expense categories yet — add one in the Expense Categories tab." : undefined}
          />
        </div>
        <AppSelect
          label="Expense account"
          value={formData.expenseAccount || ""}
          onChange={(v) => setFormData((prev) => ({ ...prev, expenseAccount: v ?? "" }))}
          options={chartAccounts.filter((a) => a.type === "expense").map((a) => ({ value: String(a._id), label: `${a.code} – ${a.name}` }))}
          placeholder="Select expense account"
          searchable
          clearable
          hint="Voucher lines that use this item post to this account."
        />
        <AppSelect
          label="Payable account"
          value={formData.payableAccount || ""}
          onChange={(v) => setFormData((prev) => ({ ...prev, payableAccount: v ?? "" }))}
          options={chartAccounts.filter((a) => a.type === "liability" && isSelectablePayable(a)).map((a) => ({ value: String(a._id), label: `${a.code} – ${a.name}` }))}
          placeholder="Use the company's Accounts Payable default"
          searchable
          clearable
          hint="The liability this item's payments are owed to, e.g. Utilities Payable or Staff Payable."
        />
        <div>
          <label className="mb-1 block text-xs font-bold text-slate-700">Default Amount</label>
          <Input type="number" min="0" step="0.01" value={formData.defaultAmount || 0} onChange={(e) => setFormData((prev) => ({ ...prev, defaultAmount: e.target.value }))} />
        </div>
        <div>
          <label className="mb-1 block text-xs font-bold text-slate-700">Description</label>
          <Input value={formData.description || ""} onChange={(e) => setFormData((prev) => ({ ...prev, description: e.target.value }))} placeholder="Optional guidance" />
        </div>
      </div>
    );
  };

  // Which renderer draws each section. Anything not listed is a configurable list (renderCollectionTab).
  const SECTION_RENDERERS = {
    accounting: renderAccountingTab,
    tax: renderTaxTab,
    autoInvoicing: renderAutoInvoicingTab,
    autoReceiptSms: renderAutoReceiptSmsTab,
    incomeRules: renderIncomeRulesTab,
    pmsNumbering: renderPmsNumberingTab,
    invoiceDueDates: renderInvoiceDueDatesTab,
    depositHolder: renderDepositHolderTab,
    receiptPriority: renderReceiptPriorityTab,
    penaltyRules: renderPenaltyRulesTab,
    saleCommDefaults: renderSaleCommDefaultsTab,
    saleAgentVisibility: renderSaleAgentVisibilityTab,
    saleOfferRules: renderSaleOfferRulesTab,
    saleSellingMode: renderSaleSellingModeTab,
    saleOwnerMode: renderSaleOwnerModeTab,
    saleAdvocateMode: renderSaleAdvocateModeTab,
    salePmsHandoff: renderSalePmsHandoffTab,
    saleOwnerCommDefaults: renderSaleOwnerCommDefaultsTab,
    saleReleaseSchedule: renderSaleReleaseScheduleTab,
    saleOfferLetterTemplate: renderSaleOfferLetterTemplateTab,
    saleAgreementTemplate: renderSaleAgreementTemplateTab,
    saleTargetsAndReminders: renderSaleTargetsAndRemindersTab,
    invPOSSettings: renderInvPOSTab,
    cwOperations: renderCWOperationsTab,
    hrPayrollComponents: renderHrPayrollComponentsTab,
    hrStatutoryRates: renderHrStatutoryTab,
    hrLeaveTypes: renderHrLeaveTypesTab,
    hrAppraisalCycles: renderHrAppraisalCyclesTab,
    hrKpiLibrary: renderHrKpiLibraryTab,
    hrHolidays: renderHrHolidaysTab,
    communications: renderCommunicationsTab,
    roles: renderRolesTab,
    terminology: () => (
      <Card title="Terminology" subtitle="Rename the words Milik uses for this company — only on-screen wording changes; records, reports and permissions are unaffected.">
        <TerminologyPanel currentCompany={currentCompany} />
      </Card>
    ),
  };
  const renderSection = (key) => (SECTION_RENDERERS[key] || (() => renderCollectionTab(key)))();

  // The open module's sections, in their usual groups (empty groups dropped)
  const moduleGroups = SIDEBAR_GROUPS
    .map((g) => ({ label: g.label, items: g.items.filter((k) => moduleSectionKeys.has(k)) }))
    .filter((g) => g.items.length);

  return (
    <DashboardLayout lockContentScroll>
      <div className="flex h-full min-h-0 flex-col overflow-hidden p-2">
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden border border-slate-200 bg-white shadow-sm">

          {/* Module tabs — each is a full settings page for that module */}
          <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-slate-200 bg-[#EDF5F1] p-1">
            {visibleModuleTabs.map((m) => {
              const Icon = m.icon;
              const isActiveModule = m.key === activeModule;
              return (
                <button
                  key={m.key}
                  onClick={() => {
                    if (m.key === activeModule) return;
                    const next = firstVisibleTabInModule(m.key);
                    if (next) switchTab(next);
                  }}
                  className={`inline-flex h-7 items-center gap-1.5 px-3 text-xs font-bold transition ${
                    isActiveModule ? "bg-[#0B3B2E] text-white shadow-sm" : "text-slate-600 hover:bg-slate-100"
                  }`}
                >
                  <Icon size={11} /> {m.label}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => navigate("/company-setup")}
              title="Company profile, payments, email and SMS"
              className="ml-auto inline-flex h-7 items-center gap-1.5 border border-[#0B3B2E]/30 bg-white px-3 text-xs font-bold text-[#0B3B2E] hover:bg-[#0B3B2E] hover:text-white"
            >
              Company Setup <FaArrowRight size={10} />
            </button>
          </div>

          {/* Body: left sidebar lists every section of the open module, grouped; the right pane shows
              only the active one. */}
          <div className="flex min-h-0 flex-1 overflow-hidden">
            <div className="w-56 shrink-0 space-y-3 overflow-y-auto border-r border-slate-200 bg-white p-2">
              {moduleGroups.map((group) => (
                <div key={group.label}>
                  <div className="px-2 pb-1 text-[9px] font-black uppercase tracking-widest text-slate-400">{group.label}</div>
                  <div className="space-y-0.5">
                    {group.items.map((key) => {
                      const Icon = TAB_CONFIG[key].icon;
                      const isActive = key === activeTab;
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => switchTab(key)}
                          className={`flex w-full items-center justify-between gap-2 px-2 py-1.5 text-xs font-bold transition ${isActive ? "bg-[#0B3B2E] text-white" : "text-slate-600 hover:bg-slate-100"}`}
                        >
                          <span className="flex min-w-0 items-center gap-1.5 truncate">
                            {Icon && <Icon size={11} className={isActive ? "text-white" : "text-slate-400"} />}
                            <span className="truncate">{TAB_CONFIG[key].label}</span>
                          </span>
                          {activeCounts[key] != null && (
                            <span className={`shrink-0 rounded-full px-1.5 text-[10px] font-black ${isActive ? "bg-white/20 text-white" : "bg-slate-200 text-slate-600"}`}>
                              {activeCounts[key]}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto bg-slate-50/60 p-3">
              <div className="mb-2 flex justify-end">
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-[10px] font-bold text-slate-600">
                  <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} className="h-3 w-3 accent-[#0B3B2E]" />
                  Show archived
                </label>
              </div>
              {loading ? (
                <div className="flex h-40 items-center justify-center gap-2 text-sm text-slate-500">
                  <Spinner size="sm" /> Loading...
                </div>
              ) : (
                <div className="space-y-2">{renderSection(activeTab)}</div>
              )}
            </div>
          </div>

        </div>
      </div>

      {showModal && (
        <Modal
          onClose={closeModal}
          wide={modalTab === "salePropertyTypes"}
          title={editingItem?._id ? `Edit ${TAB_CONFIG[modalTab]?.singularLabel || TAB_CONFIG[modalTab].label.replace(/ies$/, "y").replace(/s$/, "")}` : `Add ${TAB_CONFIG[modalTab]?.singularLabel || TAB_CONFIG[modalTab].label.replace(/ies$/, "y").replace(/s$/, "")}`}
          footer={
            <div className="flex flex-wrap justify-end gap-2">
              <ActionButton onClick={closeModal}>
                <FaTimes /> Cancel
              </ActionButton>
              <ActionButton variant="primary" onClick={saveItem} disabled={saving}>
                {saving ? <Spinner size="sm" /> : <FaSave />}
                {saving ? "Saving..." : editingItem?._id ? "Update" : "Save"}
              </ActionButton>
            </div>
          }
        >
          {renderModalBody()}
        </Modal>
      )}

      {showPenaltyRuleModal ? (
        <div className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto bg-slate-950/45 px-4 py-6 backdrop-blur-[2px] sm:items-center">
          <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden border border-slate-200 bg-white shadow-2xl">
            <div className="flex flex-shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-[#0B3B2E] px-4 py-3 text-white">
              <h2 className="text-sm font-black uppercase tracking-wide">
                {editingPenaltyRuleId ? "Edit late penalty rule" : "Add late penalty rule"}
              </h2>
              <button
                onClick={() => !savingPenaltyRule && setShowPenaltyRuleModal(false)}
                className="text-white/70 transition-colors hover:text-white"
                type="button"
              >
                <FaTimes />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto bg-white px-5 py-4">
              <div className="mb-5 grid grid-cols-1 gap-3 lg:grid-cols-3">
                <div className="border border-orange-100 bg-orange-50 px-4 py-2 text-xs text-slate-700">
                  <p className="font-semibold text-slate-900">Grace days</p>
                  <p className="mt-1">Days allowed after due date before penalty counting begins.</p>
                </div>
                <div className="border border-emerald-100 bg-emerald-50 px-4 py-2 text-xs text-slate-700">
                  <p className="font-semibold text-slate-900">Minimum overdue days</p>
                  <p className="mt-1">Extra threshold after grace. The row must still reach this number to qualify.</p>
                </div>
                <div className="border border-slate-200 bg-slate-50 px-4 py-2 text-xs text-slate-700">
                  <p className="font-semibold text-slate-900">Posting account</p>
                  <p className="mt-1">This is the income ledger the late penalty invoice will credit.</p>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                <div className="space-y-3">
                  <div>
                    <label className={labelClass}>Rule name</label>
                    <input
                      className={inputClass}
                      value={penaltyRuleForm.ruleName}
                      onChange={(e) => setPenaltyRuleForm((prev) => ({ ...prev, ruleName: e.target.value }))}
                      placeholder="Example: Standard monthly arrears penalty"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className={labelClass}>Effective from</label>
                      <input
                        type="date"
                        className={inputClass}
                        value={penaltyRuleForm.effectiveFrom}
                        onChange={(e) => setPenaltyRuleForm((prev) => ({ ...prev, effectiveFrom: e.target.value }))}
                      />
                    </div>
                    <div>
                      <label className={labelClass}>Posting account</label>
                      <AppSelect
                        value={penaltyRuleForm.postingAccount}
                        onChange={(v) => setPenaltyRuleForm((prev) => ({ ...prev, postingAccount: v ?? "" }))}
                        options={penaltyAccountOptions}
                        placeholder="Select account"
                        searchable
                        clearable
                        size="sm"
                        className="w-full"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className={labelClass}>Grace days</label>
                      <input
                        type="number"
                        min="0"
                        className={inputClass}
                        value={penaltyRuleForm.graceDays}
                        onChange={(e) => setPenaltyRuleForm((prev) => ({ ...prev, graceDays: Number(e.target.value || 0) }))}
                      />
                    </div>
                    <div>
                      <label className={labelClass}>Min overdue days</label>
                      <input
                        type="number"
                        min="0"
                        className={inputClass}
                        value={penaltyRuleForm.minimumOverdueDays}
                        onChange={(e) => setPenaltyRuleForm((prev) => ({ ...prev, minimumOverdueDays: Number(e.target.value || 0) }))}
                      />
                    </div>
                  </div>

                  <div>
                    <label className={labelClass}>Penalize item</label>
                    <AppSelect
                      value={penaltyRuleForm.penalizeItem}
                      onChange={(v) => setPenaltyRuleForm((prev) => ({ ...prev, penalizeItem: v ?? "outstanding_invoice_balance" }))}
                      options={PENALIZE_ITEM_OPTIONS}
                      size="sm"
                      className="w-full"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className={labelClass}>Calculation type</label>
                      <AppSelect
                        value={penaltyRuleForm.calculationType}
                        onChange={(v) => setPenaltyRuleForm((prev) => ({ ...prev, calculationType: v ?? "percentage_overdue_balance" }))}
                        options={CALCULATION_TYPE_OPTIONS}
                        size="sm"
                        className="w-full"
                      />
                    </div>
                    <div>
                      <label className={labelClass}>Rate / amount</label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        className={inputClass}
                        value={penaltyRuleForm.rateOrAmount}
                        onChange={(e) => setPenaltyRuleForm((prev) => ({ ...prev, rateOrAmount: Number(e.target.value || 0) }))}
                      />
                    </div>
                  </div>
                </div>

                <div className="space-y-3">
                  <div className="grid grid-cols-3 gap-3">
                    <div>
                      <label className={labelClass}>Min balance</label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        className={inputClass}
                        value={penaltyRuleForm.minimumBalance}
                        onChange={(e) => setPenaltyRuleForm((prev) => ({ ...prev, minimumBalance: Number(e.target.value || 0) }))}
                      />
                    </div>
                    <div>
                      <label className={labelClass}>Max balance</label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        className={inputClass}
                        value={penaltyRuleForm.maximumBalance}
                        onChange={(e) => setPenaltyRuleForm((prev) => ({ ...prev, maximumBalance: Number(e.target.value || 0) }))}
                      />
                    </div>
                    <div>
                      <label className={labelClass}>Penalty cap</label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        className={inputClass}
                        value={penaltyRuleForm.maximumPenaltyCap}
                        onChange={(e) => setPenaltyRuleForm((prev) => ({ ...prev, maximumPenaltyCap: Number(e.target.value || 0) }))}
                      />
                    </div>
                  </div>

                  <div>
                    <label className={labelClass}>Repeat frequency</label>
                    <AppSelect
                      value={penaltyRuleForm.repeatFrequency}
                      onChange={(v) => setPenaltyRuleForm((prev) => ({ ...prev, repeatFrequency: v ?? "manual" }))}
                      options={REPEAT_FREQUENCY_OPTIONS}
                      size="sm"
                      className="w-full"
                    />
                  </div>

                  <div className="space-y-2">
                    <ToggleRow
                      checked={penaltyRuleForm.applyAutomatically}
                      onChange={(e) => setPenaltyRuleForm((prev) => ({ ...prev, applyAutomatically: e.target.checked }))}
                      title="Apply automatically"
                      description="Process this rule on its repeat schedule without manual confirmation each time."
                    />
                    <ToggleRow
                      checked={penaltyRuleForm.active}
                      onChange={(e) => setPenaltyRuleForm((prev) => ({ ...prev, active: e.target.checked }))}
                      title="Active"
                      description="Inactive rules are kept for history but are skipped by preview/processing."
                    />
                  </div>

                  <div className="border border-slate-200 bg-slate-50 px-3 py-2">
                    <label className={labelClass}>Notes</label>
                    <TextArea minRows={8} maxRows={16}
                      value={penaltyRuleForm.notes}
                      onChange={(e) => setPenaltyRuleForm((prev) => ({ ...prev, notes: e.target.value }))}
                      placeholder="Optional internal guidance for the team." />
                  </div>
                </div>
              </div>
            </div>

            <div className="flex flex-shrink-0 items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
              <button
                type="button"
                onClick={() => setShowPenaltyRuleModal(false)}
                className="inline-flex items-center gap-2 border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
              >
                <FaTimes /> Cancel
              </button>
              <button
                type="button"
                onClick={handleSavePenaltyRule}
                disabled={savingPenaltyRule}
                className="inline-flex items-center gap-2 bg-[#0B3B2E] px-4 py-2 text-xs font-black uppercase tracking-wide text-white hover:bg-[#0A3127] disabled:cursor-not-allowed disabled:opacity-60"
              >
                <FaSave /> {savingPenaltyRule ? "Saving..." : editingPenaltyRuleId ? "Update Rule" : "Save Rule"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {showHolidayModal && (
        <Modal
          onClose={closeHolidayModal}
          title={editingHolidayId ? "Edit Holiday" : "Add Holiday"}
          footer={
            <div className="flex flex-wrap justify-end gap-2">
              <ActionButton onClick={closeHolidayModal}>
                <FaTimes /> Cancel
              </ActionButton>
              <ActionButton variant="primary" onClick={saveHoliday} disabled={savingHoliday}>
                {savingHoliday ? <Spinner size="sm" /> : <FaSave />}
                {savingHoliday ? "Saving..." : editingHolidayId ? "Update" : "Save"}
              </ActionButton>
            </div>
          }
        >
          <div className="space-y-3">
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700">Name *</label>
              <Input value={holidayForm.name} onChange={(e) => setHolidayForm((f) => ({ ...f, name: e.target.value }))} placeholder="e.g. New Year's Day" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700">Date *</label>
              <Input type="date" value={holidayForm.date} onChange={(e) => setHolidayForm((f) => ({ ...f, date: e.target.value }))} />
            </div>
            <ToggleRow
              checked={holidayForm.recurringYearly}
              onChange={(e) => setHolidayForm((f) => ({ ...f, recurringYearly: e.target.checked }))}
              title="Recurring every year"
              description="Applies on this month/day every year, not just the year above."
            />
            <ToggleRow
              checked={holidayForm.isActive}
              onChange={(e) => setHolidayForm((f) => ({ ...f, isActive: e.target.checked }))}
              title="Active"
              description="Inactive holidays are kept for history but are not excluded from leave day counts."
            />
          </div>
        </Modal>
      )}

      {showRoleEditor && (
        <RoleEditor
          role={editingRole}
          currentCompany={currentCompany}
          onClose={closeRoleEditor}
          onSaved={handleRoleSaved}
        />
      )}
    </DashboardLayout>
  );
};

export default CompanySettings;
