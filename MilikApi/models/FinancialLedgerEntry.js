import mongoose from "mongoose";
import { OWNER_KEYS, ledgerOwnerKey } from "../services/ledgerOwnerKey.js";

const LEDGER_CATEGORIES = [
  "RENT_INVOICE",
  "UTILITY_INVOICE",
  "RENT_RECEIPT_MANAGER",
  "RENT_RECEIPT_LANDLORD",
  "UTILITY_RECEIPT_MANAGER",
  "UTILITY_RECEIPT_LANDLORD",
  "DEPOSIT_CHARGE",
  "DEPOSIT_RECEIVED",
  "DEPOSIT_REFUNDED",
  "DEPOSIT_APPLIED",
  "COMMISSION_CHARGE",
  "LANDLORD_PAYABLE",
  "EXPENSE_DEDUCTION",
  "RECURRING_DEDUCTION",
  "ADVANCE_TO_LANDLORD",
  "ADVANCE_RECOVERY",
  "LANDLORD_RECEIPT",
  "ADJUSTMENT",
  "WRITE_OFF",
  "REVERSAL",
  "PETTY_CASH_EXPENSE",
  "PETTY_CASH_REPLENISHMENT",
  "CARWASH_COMMISSION_ACCRUAL",
  "CARWASH_COMMISSION_PAYOUT",
  "CARWASH_PAYMENT",
  "CARWASH_EXPENSE",
  "CARWASH_PREPAID_TOPUP",
  "CARWASH_SAVINGS_DISBURSEMENT",
  "CARWASH_CUSTOMER_CREDIT",
  "CARWASH_CREDIT_APPLIED",
  "POS_SALE",
  "POS_PURCHASE",
  "POS_STOCK_ADJUSTMENT",
  "POS_SESSION_VARIANCE",
  "POS_RETURN",
  "POS_TILL_MOVEMENT",
  "INVENTORY_REVALUATION",
  "SUPPLIER_PAYMENT",
  "POS_CREDIT_PAYMENT",
  "POS_SHORTAGE_CHARGE",
  "POS_SHORTAGE_RECOVERY",
  "PROPERTY_SALE_PAYMENT",
  "PROPERTY_SALE_COMMISSION_ACCRUAL",
  "PROPERTY_SALE_COMMISSION_PAYOUT",
  "PROPERTY_SALE_DEPOSIT_TRANSFER",
  "PROPERTY_SALE_DEPOSIT_FORFEIT",
  "PROPERTY_SALE_STAMP_DUTY",
  "PROPERTY_SALE_COMMISSION_TIER_RELEASE",
  "PROPERTY_SALE_OWNER_COMMISSION_TIER_RELEASE",
  "PROPERTY_SALE_COMMISSION_CLAWBACK",
  "PROPERTY_SALE_OWNER_PAYOUT",
  "PROPERTY_SALE_ADVOCATE_RECHARGE_REMITTANCE",
  "PROPERTY_SALE_AGENCY_COMMISSION_PAYOUT",
  "PROPERTY_SALE_COMMISSION_RECEIPT",
  "PROPERTY_SALE_COMMISSION_WRITE_OFF",
  "PROPERTY_SALE_AGENCY_COMMISSION_RECOGNIZED",
  "PAYROLL_JOURNAL",
  "DEPRECIATION",
  "DISPOSAL",
  "JOURNAL_ENTRY",
  "TAX_REMITTANCE",
  "YEAR_END_CLOSE",
  "CLIENT_INVOICE",
  "CLIENT_PAYMENT",
  "CLIENT_CREDIT_NOTE",
  "CLIENT_DEBIT_NOTE",
  "CLIENT_REVENUE_RECOGNITION",
];

const SOURCE_TYPES = [
  "rent_payment",
  "invoice",
  "invoice_note",
  "expense",
  "payment_voucher",
  "deposit",
  "processed_statement",
  "processed_statement_payment",
  "landlord_payment",
  "landlord_receipt",
  "meter_reading",
  "manual_adjustment",
  "system_migration",
  "advance",
  "recurring_deduction",
  "petty_cash_disbursement",
  "petty_cash_replenishment",
  "carwash_commission",
  "carwash_commission_payout",
  "carwash_payment",
  "carwash_expense",
  "carwash_prepaid_topup",
  "carwash_savings_disbursement",
  "carwash_customer_credit_created",
  "carwash_credit_applied",
  "pos_sale",
  "pos_purchase_receipt",
  "pos_stock_adjustment",
  "pos_session_close",
  "inv_cost_revaluation",
  "inv_landed_cost",
  "inv_supplier_payment",
  "pos_credit_payment",
  "pos_shortage_charge",
  "pos_shortage_recovery",
  "pos_return",
  "pos_till_movement",
  "property_sale_payment",
  "property_sale_commission",
  "property_sale_commission_payout",
  "property_sale_deposit_transfer",
  "property_sale_deposit_forfeit",
  "property_sale_stamp_duty",
  "property_sale_commission_tier",
  "property_sale_owner_commission_tier",
  "property_sale_commission_clawback",
  "property_sale_commission_cancel_clawback",
  "property_sale_agency_commission_recognized",
  "property_sale_owner_payout",
  "property_sale_advocate_recharge_remittance",
  "property_sale_agency_commission_payout",
  "property_sale_commission_receipt",
  "property_sale_commission_write_off",
  "payroll_period",
  "fixed_asset_depreciation",
  "fixed_asset_disposal",
  "journal_entry",
  "tax_remittance",
  "year_end_close",
  "expense_requisition",
  "client_invoice",
  "client_payment",
  "client_invoice_note",
  "client_revenue_recognition",
  "other",
];

const ENTRY_STATUS = ["draft", "approved", "reversed", "void"];

const RECEIVER_TYPES = ["manager", "landlord", "tenant", "vendor", "staff", "system", "client", "n/a"];

const DIRECTION_TYPES = ["debit", "credit"];

const FinancialLedgerEntrySchema = new mongoose.Schema(
  {
    business: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Company",
      required: true,
    },
    property: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Property",
      default: null,
      index: true,
    },
    landlord: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Landlord",
      default: null,
      index: true,
    },
    tenant: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Tenant",
      default: null,
      index: true,
    },
    unit: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Unit",
      default: null,
      index: true,
    },
    serviceProvider: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ServiceProvider",
      default: null,
      index: true,
    },

    // Tags from a multi-line journal line (module / sale project / deal / listing / agent / cost centre), so reports can
    // slice the ledger by them. Empty for every entry the modules post themselves.
    dimensions: {
      module:      { type: String, default: null },
      saleProject: { type: mongoose.Schema.Types.ObjectId, ref: "SaleProject", default: null },
      saleDeal:    { type: mongoose.Schema.Types.ObjectId, ref: "SaleDeal", default: null },
      saleListing: { type: mongoose.Schema.Types.ObjectId, ref: "SaleListing", default: null },
      saleAgent:   { type: mongoose.Schema.Types.ObjectId, ref: "SaleAgent", default: null },
      // The specific charge-type code (e.g. "water_deposit") a property-sale payment allocation
      // leg was posted for — "purchase_price" for the deal's own price. Lets Profit by Tag break
      // down the two shared control accounts (2160/4440) per charge type without a dedicated
      // ChartOfAccount per type. Null for every entry outside that one posting path.
      saleChargeType: { type: String, default: null },
      costCentre:  { type: mongoose.Schema.Types.ObjectId, ref: "CostCentre", default: null },
    },
    sourceTransactionType: {
      type: String,
      enum: SOURCE_TYPES,
      required: true,
      default: "other",
    },
    sourceTransactionId: {
      type: String,
      required: true,
      index: true,
    },

    transactionDate: {
      type: Date,
      required: true,
      index: true,
    },

    statementPeriodStart: {
      type: Date,
      required: true,
      index: true,
    },
    statementPeriodEnd: {
      type: Date,
      required: true,
      index: true,
    },

    category: {
      type: String,
      enum: LEDGER_CATEGORIES,
      required: true,
      index: true,
    },

    accountId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ChartOfAccount",
      default: null,
      index: true,
    },
    debit: {
      type: Number,
      default: 0,
      min: 0,
    },
    credit: {
      type: Number,
      default: 0,
      min: 0,
    },
    journalGroupId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "JournalGroup",
      default: null,
    },
    amount: {
      type: Number,
      required: true,
      min: 0,
    },
    direction: {
      type: String,
      enum: DIRECTION_TYPES,
      required: true,
    },

    payer: {
      type: String,
      default: "n/a",
      trim: true,
    },
    receiver: {
      type: String,
      enum: RECEIVER_TYPES,
      default: "n/a",
      index: true,
    },

    notes: {
      type: String,
      default: "",
      trim: true,
    },

    status: {
      type: String,
      enum: ENTRY_STATUS,
      default: "approved",
    },

    reversalOf: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "FinancialLedgerEntry",
      default: null,
      index: true,
    },
    reversedByEntry: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "FinancialLedgerEntry",
      default: null,
      index: true,
    },

    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },

    // Whose money this is (company / landlord / ...), set when posted: see services/ledgerOwnerKey.js
    ownerKey: {
      type: String,
      enum: OWNER_KEYS,
    },

    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    approvedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    approvedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

FinancialLedgerEntrySchema.virtual("signedAmount").get(function signedAmount() {
  return this.direction === "debit" ? -Number(this.amount || 0) : Number(this.amount || 0);
});

FinancialLedgerEntrySchema.index({
  business: 1,
  property: 1,
  landlord: 1,
  statementPeriodStart: 1,
  statementPeriodEnd: 1,
});

FinancialLedgerEntrySchema.index({
  business: 1,
  sourceTransactionType: 1,
  sourceTransactionId: 1,
  category: 1,
});

FinancialLedgerEntrySchema.index({ business: 1, transactionDate: -1 });
FinancialLedgerEntrySchema.index({ business: 1, accountId: 1, status: 1 });
FinancialLedgerEntrySchema.index({ business: 1, tenant: 1, transactionDate: -1 });
FinancialLedgerEntrySchema.index({ business: 1, property: 1, status: 1, transactionDate: -1 });
FinancialLedgerEntrySchema.index({ business: 1, landlord: 1, status: 1, transactionDate: -1 });
FinancialLedgerEntrySchema.index({ business: 1, unit: 1, status: 1, transactionDate: -1 });
// Report aggregations (Trial Balance, Balance Sheet, Income Statement): $match on business+status+date,
// $group on accountId + owner. It also holds every field those sums read, so MongoDB answers them from the
// index alone without opening a single entry.
FinancialLedgerEntrySchema.index({ business: 1, status: 1, transactionDate: 1, accountId: 1, ownerKey: 1, debit: 1, credit: 1, direction: 1, amount: 1 });
// Finds a company's entries that have no owner key yet (none, once backfilled)
FinancialLedgerEntrySchema.index({ business: 1, ownerKey: 1 });
// Covers income-statement property filter: business+property+sourceTransactionType+status+date
FinancialLedgerEntrySchema.index({ business: 1, property: 1, sourceTransactionType: 1, status: 1, transactionDate: 1 });
// Optimized for ledger activity: accountId range scan + sort by date/createdAt
FinancialLedgerEntrySchema.index({ business: 1, accountId: 1, transactionDate: 1, createdAt: 1 });
// Optimized for liability subledger drill-down: account + status equality then date range
FinancialLedgerEntrySchema.index({ business: 1, accountId: 1, status: 1, transactionDate: 1 });
FinancialLedgerEntrySchema.index({ business: 1, journalGroupId: 1, status: 1 });
// Sale-project reports (income and tagged costs per project)
FinancialLedgerEntrySchema.index(
  { business: 1, "dimensions.saleProject": 1, transactionDate: 1 },
  { partialFilterExpression: { "dimensions.saleProject": { $type: "objectId" } } }
);
// Optimized for reversal/idempotency checks: business+sourceType+sourceId equality, then filter by status
FinancialLedgerEntrySchema.index({ business: 1, sourceTransactionType: 1, sourceTransactionId: 1, status: 1 });

// Every posting records whose money it is (runs for save and insertMany alike)
FinancialLedgerEntrySchema.pre("validate", function setOwnerKey(next) {
  if (this.isNew) this.ownerKey = ledgerOwnerKey(this);
  next();
});

FinancialLedgerEntrySchema.pre("findOneAndUpdate", function blockImmutableUpdate(next) {
  return next(new Error("FinancialLedgerEntry is immutable. Use reversal entries instead of updates."));
});

FinancialLedgerEntrySchema.pre("updateOne", function blockImmutableUpdate(next) {
  return next(new Error("FinancialLedgerEntry is immutable. Use reversal entries instead of updates."));
});

// updateMany is normally blocked — only internal service code may pass { _bypassImmutability: true }
FinancialLedgerEntrySchema.pre("updateMany", function blockImmutableUpdateMany(next) {
  if (this.getOptions()?._bypassImmutability === true) return next();
  return next(new Error("FinancialLedgerEntry is immutable. Use reversal entries instead of bulk status updates."));
});

FinancialLedgerEntrySchema.pre("deleteOne", function blockImmutableDelete(next) {
  return next(new Error("FinancialLedgerEntry is immutable. Use reversal entries instead of deletes."));
});

FinancialLedgerEntrySchema.pre("findOneAndDelete", function blockImmutableDelete(next) {
  return next(new Error("FinancialLedgerEntry is immutable. Use reversal entries instead of deletes."));
});

export { LEDGER_CATEGORIES, SOURCE_TYPES, ENTRY_STATUS };
export default mongoose.model("FinancialLedgerEntry", FinancialLedgerEntrySchema);
