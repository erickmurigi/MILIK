import mongoose from "mongoose";

const utilityTypeSchema = new mongoose.Schema(
  {
    _id: mongoose.Schema.Types.ObjectId,
    name: { type: String, required: true },
    description: { type: String, default: "" },
    category: { type: String, enum: ["utility", "service_charge", "maintenance"], default: "utility" },
    isActive: { type: Boolean, default: true },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const unitTypeSchema = new mongoose.Schema(
  {
    _id: mongoose.Schema.Types.ObjectId,
    name: { type: String, required: true, trim: true },
    description: { type: String, default: "", trim: true },
    category: { type: String, enum: ["residential", "commercial", "mixed"], default: "residential" },
    isActive: { type: Boolean, default: true },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const maintenanceCategorySchema = new mongoose.Schema(
  {
    _id: mongoose.Schema.Types.ObjectId,
    name: { type: String, required: true, trim: true },
    description: { type: String, default: "", trim: true },
    priority: { type: String, enum: ["low", "medium", "high", "critical"], default: "medium" },
    isActive: { type: Boolean, default: true },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const billingPeriodSchema = new mongoose.Schema(
  {
    _id: mongoose.Schema.Types.ObjectId,
    key: {
      type: String,
      required: true,
      trim: true,
      default: function () {
        return String(this?.name || "monthly")
          .trim()
          .toLowerCase()
          .replace(/&/g, " and ")
          .replace(/[^a-z0-9]+/g, "_")
          .replace(/^_+|_+$/g, "")
          .replace(/_+/g, "_") || "monthly";
      },
    },
    name: { type: String, required: true, trim: true },
    durationInDays: { type: Number, required: true },
    durationInMonths: { type: Number, default: 0 },
    isActive: { type: Boolean, default: true },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

// Admin-configurable grouping for expense items (replaces the old fixed 5-value enum — see
// scripts/migrateExpenseItemCategories.js for the one-time backfill of existing string values into
// real category records). A bare ObjectId pointing into this same document's `expenseCategories`
// array, same "no `ref`, resolved manually" convention PaymentVoucher.lines[].expenseItem already uses.
const expenseCategorySchema = new mongoose.Schema(
  {
    _id: mongoose.Schema.Types.ObjectId,
    name: { type: String, required: true, trim: true },
    description: { type: String, default: "", trim: true },
    isActive: { type: Boolean, default: true },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const expenseItemSchema = new mongoose.Schema(
  {
    _id: mongoose.Schema.Types.ObjectId,
    name: { type: String, required: true },
    description: { type: String, default: "" },
    // NOTE: `unique` on an embedded subdocument field is NOT enforced by MongoDB without
    // a top-level compound index (e.g. { company: 1, "expenseItems.code": 1 }).
    // Uniqueness of expense item codes is enforced in the controller layer instead.
    code: { type: String, default: "" },
    // Points into this company's expenseCategories list (see above). null = uncategorized.
    category: { type: mongoose.Schema.Types.ObjectId, default: null },
    defaultAmount: { type: Number, default: 0 },
    // Expense ledger account a voucher line posts to when it picks this item
    expenseAccount: { type: mongoose.Schema.Types.ObjectId, ref: "ChartOfAccount", default: null },
    // Payable a voucher line credits when it uses this item; falls back to the company's accounts payable default
    payableAccount: { type: mongoose.Schema.Types.ObjectId, ref: "ChartOfAccount", default: null },
    isActive: { type: Boolean, default: true },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const depositTypeSchema = new mongoose.Schema(
  {
    _id: mongoose.Schema.Types.ObjectId,
    name: { type: String, required: true },
    description: { type: String, default: "" },
    code: { type: String, default: "", trim: true },
    defaultAmount: { type: Number, default: 0 },
    refundable: { type: Boolean, default: true },
    isActive: { type: Boolean, default: true },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

// Tenant charge types beyond rent, utilities and deposits (service charge, parking, insurance,
// admin fees...). Every one is billed as an OTHER_CHARGE invoice tagged billItemKey "charge:<code>";
// services/chargeTypeService.js turns this record into the invoice's owner, statement, penalty and
// tax behaviour so every billing path (auto billing, manual booking, debit notes) treats it the same.
const chargeTypeSchema = new mongoose.Schema(
  {
    _id: mongoose.Schema.Types.ObjectId,
    name: { type: String, required: true, trim: true },
    // stable key, set once from the name — invoices keep pointing at it even if the name changes
    code: { type: String, required: true, trim: true, lowercase: true },
    description: { type: String, default: "", trim: true },
    // whose money it is: "landlord" charges are passed on in the landlord statement when paid
    owner: { type: String, enum: ["landlord", "manager"], default: "manager" },
    // "recurring" charges can be put on a tenant and are billed every cycle with rent
    billing: { type: String, enum: ["recurring", "one_off"], default: "recurring" },
    defaultAmount: { type: Number, default: 0, min: 0 },
    // late penalty rules may charge on overdue balances of this type
    lateFeeApplies: { type: Boolean, default: false },
    // "" = company default, "no_tax" = never taxed, otherwise a tax code key (e.g. VAT)
    taxCodeKey: { type: String, default: "", trim: true },
    incomeAccount: { type: mongoose.Schema.Types.ObjectId, ref: "ChartOfAccount", default: null },
    isActive: { type: Boolean, default: true },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const taxCodeSchema = new mongoose.Schema(
  {
    _id: mongoose.Schema.Types.ObjectId,
    key: { type: String, required: true, trim: true },
    name: { type: String, required: true, trim: true },
    type: { type: String, enum: ["vat", "zero_rated", "exempt", "none"], default: "vat" },
    rate: { type: Number, default: 0, min: 0 },
    isDefault: { type: Boolean, default: false },
    isActive: { type: Boolean, default: true },
    description: { type: String, default: "", trim: true },
  },
  { _id: false }
);

const invoiceTaxabilitySchema = new mongoose.Schema(
  {
    rent: { type: Boolean, default: false },
    utility: { type: Boolean, default: false },
    penalty: { type: Boolean, default: false },
    deposit: { type: Boolean, default: false },
  },
  { _id: false }
);

const taxSettingsSchema = new mongoose.Schema(
  {
    enabled: { type: Boolean, default: false },
    defaultTaxMode: { type: String, enum: ["exclusive", "inclusive"], default: "exclusive" },
    defaultTaxCodeKey: { type: String, default: "vat_standard", trim: true },
    defaultVatRate: { type: Number, default: 16, min: 0 },
    roundingPrecision: { type: Number, default: 2, min: 0, max: 4 },
    outputVatAccountCode: { type: String, default: "2140", trim: true },
    invoiceTaxableByDefault: { type: Boolean, default: false },
    invoiceTaxabilityByCategory: { type: invoiceTaxabilitySchema, default: () => ({}) },
  },
  { _id: false }
);

const inventoryAccountingDefaultsSchema = new mongoose.Schema(
  {
    inventoryAssetAccount: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ChartOfAccount",
      default: null,
    },
    cogsAccount: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ChartOfAccount",
      default: null,
    },
    salesRevenueAccount: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ChartOfAccount",
      default: null,
    },
    stockAdjustmentAccount: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ChartOfAccount",
      default: null,
    },
    purchaseClearingAccount: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ChartOfAccount",
      default: null,
    },
  },
  { _id: false }
);

const hrAccountingDefaultsSchema = new mongoose.Schema(
  {
    salaryExpenseAccount: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ChartOfAccount",
      default: null,
    },
    netPayableAccount: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ChartOfAccount",
      default: null,
    },
    payePayableAccount: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ChartOfAccount",
      default: null,
    },
    nhifPayableAccount: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ChartOfAccount",
      default: null,
    },
    nssfPayableAccount: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ChartOfAccount",
      default: null,
    },
    ahlPayableAccount: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ChartOfAccount",
      default: null,
    },
    otherDeductionsPayableAccount: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ChartOfAccount",
      default: null,
    },
    employerNhifExpenseAccount: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ChartOfAccount",
      default: null,
    },
    employerNssfExpenseAccount: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ChartOfAccount",
      default: null,
    },
    employerAhlExpenseAccount: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ChartOfAccount",
      default: null,
    },
  },
  { _id: false }
);

const accountingDefaultsSchema = new mongoose.Schema(
  {
    tenantReceivableAccount: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ChartOfAccount",
      default: null,
    },
    rentIncomeAccount: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ChartOfAccount",
      default: null,
    },
    utilityRechargeIncomeAccount: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ChartOfAccount",
      default: null,
    },
    penaltyIncomeAccount: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ChartOfAccount",
      default: null,
    },
    depositLiabilityAccount: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ChartOfAccount",
      default: null,
    },
    managementCommissionIncomeAccount: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ChartOfAccount",
      default: null,
    },
    leaseAgreementFeeIncomeAccount: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ChartOfAccount",
      default: null,
    },
    // Fallback payable for supplier vouchers whose lines have no expense item payable
    accountsPayableAccount: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ChartOfAccount",
      default: null,
    },
  },
  { _id: false }
);

const incomeRulesSchema = new mongoose.Schema(
  {
    latePenaltyBeneficiary: {
      type: String,
      enum: ["landlord", "manager"],
      default: "manager",
    },
    // Lease/placement/admin fee invoices (OTHER_CHARGE, metadata.billItemKey: "lease_fee").
    // Same shape as latePenaltyBeneficiary above — decides who the money belongs to when
    // such a fee is settled through funds the landlord already holds (paidDirectToLandlord),
    // which must then be recovered from the landlord's remittance (see incomeOwnershipService.js).
    leaseFeeBeneficiary: {
      type: String,
      enum: ["landlord", "manager"],
      default: "manager",
    },
    // Governs manually-entered receipts only (the New Receipt / Add Receipt forms) —
    // automated feeds (M-Pesa, etc.) are unaffected. "on_save" posts a receipt to the
    // ledger the moment it's saved, no separate confirm step. "on_review" keeps the
    // existing draft-then-confirm workflow, for businesses where one person records a
    // receipt and someone else confirms it once they've verified the money actually
    // hit the bank account.
    manualReceiptConfirmation: {
      type: String,
      enum: ["on_save", "on_review"],
      default: "on_review",
    },
  },
  { _id: false }
);

const CompanySettingsSchema = new mongoose.Schema(
  {
    company: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Company",
      required: true,
      unique: true,
    },
    utilityTypes: {
      type: [utilityTypeSchema],
      default: [],
    },
    unitTypes: {
      type: [unitTypeSchema],
      default: [],
    },
    maintenanceCategories: {
      type: [maintenanceCategorySchema],
      default: [],
    },
    billingPeriods: {
      type: [billingPeriodSchema],
      default: [],
    },
    expenseCategories: {
      type: [expenseCategorySchema],
      default: [],
    },
    expenseItems: {
      type: [expenseItemSchema],
      default: [],
    },
    depositTypes: {
      type: [depositTypeSchema],
      default: [],
    },
    chargeTypes: {
      type: [chargeTypeSchema],
      default: [],
    },
    taxSettings: {
      type: taxSettingsSchema,
      default: () => ({}),
    },
    taxCodes: {
      type: [taxCodeSchema],
      default: [],
    },
    accountingDefaults: {
      type: accountingDefaultsSchema,
      default: () => ({}),
    },
    inventoryAccountingDefaults: {
      type: inventoryAccountingDefaultsSchema,
      default: () => ({}),
    },
    hrAccountingDefaults: {
      type: hrAccountingDefaultsSchema,
      default: () => ({}),
    },
    autoInvoicing: {
      type: new mongoose.Schema({
        enabled:          { type: Boolean, default: false },
        billingDay:       { type: Number, default: 1, min: 1, max: 28 },
        daysInAdvance:    { type: Number, default: 0, min: 0, max: 14 },
        notifyTenants:    { type: Boolean, default: false },
        notifyChannel:    { type: String, enum: ["sms", "email", "both", "none"], default: "none" },
        lastRunAt:        { type: Date, default: null },
        lastRunSummary:   { type: String, default: null },
        runHistory: {
          type: [new mongoose.Schema({
            runAt:       { type: Date, required: true },
            created:     { type: Number, default: 0 },
            skipped:     { type: Number, default: 0 },
            errors:      { type: Number, default: 0 },
            summary:     { type: String, default: "" },
            triggeredBy: { type: String, enum: ["cron", "manual"], default: "cron" },
          }, { _id: false })],
          default: [],
        },
      }, { _id: false }),
      default: () => ({}),
    },
    // Global switch: auto-text a tenant their receipt confirmation (incl. current balance) the
    // moment a genuine incoming payment is confirmed. Deliberately just one boolean — the
    // template's own content/wording lives in Company.communication.smsTemplates, this only
    // decides whether the existing "receipt_sms_tenant" template fires automatically.
    autoReceiptSms: {
      type: new mongoose.Schema({
        enabled: { type: Boolean, default: false },
      }, { _id: false }),
      default: () => ({}),
    },
    incomeRules: {
      type: incomeRulesSchema,
      default: () => ({}),
    },
    // Requisitions above this amount require the `expenses.approveHighValue` permission instead of
    // the base `expenses.approve` one. null/0 = tiering disabled — anyone who can approve, approves
    // any amount (today's behavior), which keeps this fully backward-compatible by default.
    expenseApprovalThreshold: { type: Number, default: null, min: 0 },
    // Maker-checker: the person who prepared a money document (voucher, requisition, journal,
    // payroll, statement…) cannot also approve it. ON by default; see utils/approvalControls.js.
    requireDifferentApprover: { type: Boolean, default: true },
    // Per-document override of requireDifferentApprover, keyed by utils/approvalControls.js APPROVAL_DOCUMENTS
    // key (e.g. { commission_payout: false }). A document without an entry follows requireDifferentApprover.
    differentApproverByDocument: { type: Map, of: Boolean, default: () => ({}) },
    // Journals must be approved (review → approve) before they can be posted. Off by default.
    requireJournalApproval: { type: Boolean, default: false },
    // Contract Management billing options. Every threshold is null/off by default so existing
    // companies keep today's behaviour (no approval step, invoices posted straight away).
    clientBilling: {
      type: new mongoose.Schema({
        approvalThreshold:            { type: Number, default: null, min: 0 }, // contract TCV above this needs approval
        maxDiscountWithoutApproval:   { type: Number, default: null, min: 0, max: 100 }, // line discount % above this needs approval
        escalationRequiresApproval:   { type: Boolean, default: false },
        billingRunPostsAsDraft:       { type: Boolean, default: false },
        emailScheduledInvoices:       { type: Boolean, default: false }, // email invoices right after scheduled (auto-bill) runs
        defaultPaymentTermsDays:      { type: Number, default: 30, min: 0 },
        // net = N days after invoice date · eom = N days after month end · day_next_month / day_this_month = day N
        defaultPaymentTermsType:      { type: String, enum: ["net", "eom", "day_next_month", "day_this_month"], default: "net" },
        invoicePrefix:                { type: String, default: "CINV", trim: true },
        creditNotePrefix:             { type: String, default: "CN", trim: true },
        debitNotePrefix:              { type: String, default: "DN", trim: true },
        quotePrefix:                  { type: String, default: "QUO", trim: true },
        invoiceTerms:                 { type: String, default: "", trim: true },
        mpesaPaybill:                 { type: String, default: "", trim: true },
        bankDetails: {
          type: new mongoose.Schema({
            bankName:      { type: String, default: "", trim: true },
            branch:        { type: String, default: "", trim: true },
            accountName:   { type: String, default: "", trim: true },
            accountNumber: { type: String, default: "", trim: true },
            swiftCode:     { type: String, default: "", trim: true },
          }, { _id: false }),
          default: () => ({}),
        },
      }, { _id: false }),
      default: () => ({}),
    },
    // PMS document numbering prefixes. Every default matches the literal that was hardcoded before
    // this existed (INV/DINV/CN/DN/REC/LRC/TT/PM/AGR/INSP/JRN/PRO/U) — a company that never touches
    // this keeps today's exact numbering, since the underlying sequence counters are keyed
    // independently of the prefix string.
    pmsBilling: {
      type: new mongoose.Schema({
        invoicePrefix:         { type: String, default: "INV",  trim: true },
        depositInvoicePrefix:  { type: String, default: "DINV", trim: true },
        creditNotePrefix:      { type: String, default: "CN",   trim: true },
        debitNotePrefix:       { type: String, default: "DN",   trim: true },
        receiptPrefix:         { type: String, default: "REC",  trim: true },
        landlordReceiptPrefix: { type: String, default: "LRC",  trim: true },
        tenantCodePrefix:      { type: String, default: "TT",   trim: true },
        voucherPrefix:         { type: String, default: "PM",   trim: true },
        agreementNumberPrefix: { type: String, default: "AGR",  trim: true },
        inspectionPrefix:      { type: String, default: "INSP", trim: true },
        journalPrefix:         { type: String, default: "JRN",  trim: true },
        propertyCodePrefix:    { type: String, default: "PRO",  trim: true },
        unitCodePrefix:        { type: String, default: "U",    trim: true },
      }, { _id: false }),
      default: () => ({}),
    },
    // Company-wide invoice due-date behaviour. Defaults (day 5, 0 grace days) exactly match what
    // was hardcoded before this existed — a company that never touches this keeps today's exact
    // due-date and overdue-threshold behaviour. graceDaysBeforeOverdue is independent of each late
    // penalty rule's own graceDays field (latePenalties.js) — the two must never be combined.
    invoiceDueDateSettings: {
      type: new mongoose.Schema({
        defaultDueDay:          { type: Number, default: 5, min: 1, max: 28 },
        graceDaysBeforeOverdue: { type: Number, default: 0, min: 0, max: 30 },
      }, { _id: false }),
      default: () => ({}),
    },
    // Reorderable priority order for receipt auto-allocation across invoice categories. Default is
    // identical to the previously-hardcoded priorityRankMap in tenantInvoices.js — a company that
    // never touches this gets today's exact allocation order.
    receiptAllocationPriority: {
      type: new mongoose.Schema({
        order: {
          type: [String],
          enum: ["rent", "deposit", "utility", "late_penalty", "debit_note", "other"],
          default: ["rent", "deposit", "utility", "late_penalty", "debit_note", "other"],
        },
      }, { _id: false }),
      default: () => ({}),
    },
    // Who holds tenant deposits by default. New properties start with it and the tenant form
    // falls back to it; pure Letting properties still force "landlord".
    depositHolderDefault: {
      type: String,
      enum: ["propertyManager", "landlord"],
      default: "propertyManager",
    },
    mriRate: { type: Number, default: 0.075, min: 0, max: 1 },
    isActive: { type: Boolean, default: true },
    terminology: {
      type: Map,
      of: String,
      default: () => new Map(),
    },
  },
  { timestamps: true }
);

CompanySettingsSchema.index({ "utilityTypes.isActive": 1 });
CompanySettingsSchema.index({ "unitTypes.isActive": 1 });
CompanySettingsSchema.index({ "maintenanceCategories.isActive": 1 });
CompanySettingsSchema.index({ "billingPeriods.isActive": 1 });
CompanySettingsSchema.index({ "billingPeriods.key": 1 });
CompanySettingsSchema.index({ "expenseCategories.isActive": 1 });
CompanySettingsSchema.index({ "expenseItems.isActive": 1 });
CompanySettingsSchema.index({ "depositTypes.isActive": 1 });
CompanySettingsSchema.index({ "taxCodes.key": 1 });

export default mongoose.model("CompanySettings", CompanySettingsSchema);
