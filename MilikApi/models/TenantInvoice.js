import mongoose from "mongoose";

export const TENANT_INVOICE_CATEGORIES = ["RENT_CHARGE", "UTILITY_CHARGE", "DEPOSIT_CHARGE", "LATE_PENALTY_CHARGE", "OTHER_CHARGE"];

const taxSnapshotSchema = new mongoose.Schema(
  {
    isTaxable: { type: Boolean, default: false },
    taxCodeKey: { type: String, default: "no_tax", trim: true },
    taxCodeName: { type: String, default: "No Tax", trim: true },
    taxType: { type: String, default: "none", trim: true },
    taxMode: { type: String, enum: ["exclusive", "inclusive"], default: "exclusive" },
    taxRate: { type: Number, default: 0 },
    enteredAmount: { type: Number, default: 0 },
    netAmount: { type: Number, default: 0 },
    taxAmount: { type: Number, default: 0 },
    grossAmount: { type: Number, default: 0 },
    outputAccountCode: { type: String, default: "2140", trim: true },
  },
  { _id: false }
);

const TenantInvoiceSchema = new mongoose.Schema(
  {
    business: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Company",
      required: true,
      index: true,
    },
    property: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Property",
      required: true,
      index: true,
    },
    landlord: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Landlord",
      required: true,
      index: true,
    },
    tenant: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Tenant",
      required: true,
      index: true,
    },
    unit: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Unit",
      required: true,
      index: true,
    },
    invoiceNumber: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    category: {
      type: String,
      enum: TENANT_INVOICE_CATEGORIES,
      required: true,
      index: true,
    },
    amount: {
      type: Number,
      required: true,
      min: [0.01, "Amount must be positive"],
    },
    description: {
      type: String,
      default: "",
      trim: true,
    },
    invoiceDate: {
      type: Date,
      required: true,
      index: true,
    },
    bookingDate: {
      type: Date,
      default() {
        return this && this.invoiceDate ? this.invoiceDate : new Date();
      },
      index: true,
    },
    dueDate: {
      type: Date,
      required: true,
      validate: {
        validator(value) {
          return value >= this.invoiceDate;
        },
        message: "Due date must be after invoice date",
      },
    },
    status: {
      type: String,
      enum: ["pending", "paid", "partially_paid", "cancelled", "reversed"],
      default: "pending",
      index: true,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    chartAccount: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ChartOfAccount",
      required: true,
      index: true,
    },

    depositHeldBy: {
      type: String,
      enum: ["Management Company", "Landlord", null],
      default: null,
    },

    ledgerMode: {
      type: String,
      enum: ["on_ledger", "off_ledger"],
      default: "on_ledger",
      index: true,
    },

    journalGroupId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
      index: true,
    },
    ledgerEntries: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "FinancialLedgerEntry",
      },
    ],
    postingStatus: {
      type: String,
      enum: ["unposted", "posted", "failed", "reversed", "not_applicable"],
      default: "unposted",
      index: true,
    },
    postingError: {
      type: String,
      default: null,
    },
    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    idempotencyKey: {
      type: String,
      default: null,
      trim: true,
      index: true,
    },
    taxSnapshot: {
      type: taxSnapshotSchema,
      default: () => ({}),
    },

    // Persisted snapshot of the outstanding balance — kept in sync by
    // recomputeTenantFinancialState / buildInvoiceStatusBulkOps on every
    // balance recomputation. Without this field in the schema, Mongoose strict
    // mode returns undefined for it on non-lean queries.
    outstanding: {
      type: Number,
      default: null,
    },

  },
  { timestamps: true }
);

TenantInvoiceSchema.index({ business: 1, tenant: 1, invoiceDate: -1 });
TenantInvoiceSchema.index({ business: 1, tenant: 1, bookingDate: -1 });
TenantInvoiceSchema.index({ business: 1, property: 1, landlord: 1, invoiceDate: -1 });
TenantInvoiceSchema.index({ business: 1, property: 1, landlord: 1, bookingDate: -1 });
TenantInvoiceSchema.index({ business: 1, invoiceNumber: 1 }, { unique: true });

// $ne/$not are NOT supported in a partial index filter expression — MongoDB rejects the index
// build outright if used (confirmed via a real production bug: this index silently never existed,
// so nothing ever actually enforced idempotencyKey uniqueness). $gt: "" is the supported way to
// express "non-empty string" (the empty string sorts first among strings in BSON comparison).
TenantInvoiceSchema.index(
  { business: 1, idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: {
      idempotencyKey: { $exists: true, $type: "string", $gt: "" },
    },
  }
);

// Performance index for tenant balance recomputation
TenantInvoiceSchema.index({ business: 1, tenant: 1, status: 1 });
TenantInvoiceSchema.index({ business: 1, tenant: 1, status: 1, invoiceDate: -1 });
// getActiveInvoicesForTenant: covers status filter and the actual sort order (dueDate first)
TenantInvoiceSchema.index({ business: 1, tenant: 1, status: 1, dueDate: 1, invoiceDate: 1 });
TenantInvoiceSchema.index({ business: 1, category: 1, status: 1, dueDate: 1, invoiceDate: 1 });
TenantInvoiceSchema.index({ business: 1, category: 1, status: 1, dueDate: 1, tenant: 1 });
TenantInvoiceSchema.index({ business: 1, unit: 1, status: 1 });
TenantInvoiceSchema.index({ business: 1, status: 1, dueDate: 1 });
// getARAgingReport's property-narrowed path (business+property+status+dueDate, all in one pass)
TenantInvoiceSchema.index({ business: 1, property: 1, status: 1, dueDate: 1 });
// The default RentalInvoices list view (no tenant/property/unit filter — the most common
// page load) filters business+status and sorts by bookingDate (falling back to invoiceDate/
// createdAt for ties) — nothing above covers that shape, forcing a full in-memory sort over
// every active invoice in the business once the collection grows past a few thousand rows.
TenantInvoiceSchema.index({ business: 1, status: 1, bookingDate: -1 });
// the Invoices list's exact order: without it every page sorted all the company's invoices in memory
TenantInvoiceSchema.index({ business: 1, bookingDate: -1, invoiceDate: -1, createdAt: -1, _id: -1 });

TenantInvoiceSchema.index({
  business: 1,
  property: 1,
  tenant: 1,
  unit: 1,
  category: 1,
  status: 1,
  "metadata.periodKey": 1,
  invoiceDate: 1,
});

TenantInvoiceSchema.index(
  {
    business: 1,
    category: 1,
    "metadata.penaltyRuleId": 1,
    "metadata.penaltySourceInvoiceId": 1,
    "metadata.penaltyPeriodKey": 1,
  },
  {
    unique: true,
    partialFilterExpression: {
      category: "LATE_PENALTY_CHARGE",
      "metadata.penaltyRuleId": { $exists: true },
      "metadata.penaltySourceInvoiceId": { $exists: true },
      "metadata.penaltyPeriodKey": { $exists: true },
    },
  }
);

export default mongoose.model("TenantInvoice", TenantInvoiceSchema);