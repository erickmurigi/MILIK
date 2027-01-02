import mongoose from "mongoose";

const MeterReadingSchema = new mongoose.Schema(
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
    unit: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Unit",
      required: true,
      index: true,
    },
    tenant: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Tenant",
      default: null,
      index: true,
    },
    utilityType: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    meterNumber: {
      type: String,
      default: "",
      trim: true,
    },
    billingPeriod: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    readingDate: {
      type: Date,
      required: true,
      index: true,
    },
    previousReading: {
      type: Number,
      required: true,
      min: 0,
      default: 0,
    },
    currentReading: {
      type: Number,
      required: true,
      min: 0,
    },
    unitsConsumed: {
      type: Number,
      required: true,
      min: 0,
      default: 0,
    },
    rate: {
      type: Number,
      required: true,
      min: 0,
      default: 0,
    },
    amount: {
      type: Number,
      required: true,
      min: 0,
      default: 0,
    },
    isMeterReset: {
      type: Boolean,
      default: false,
    },
    status: {
      type: String,
      // scheduled = unbilled, waiting for its billing period to start (the daily job bills it)
      enum: ["draft", "scheduled", "billed", "void", "deleted"],
      default: "draft",
      index: true,
    },
    billedInvoice: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "TenantInvoice",
      default: null,
      index: true,
    },
    billedAt: {
      type: Date,
      default: null,
    },
    // Set when billing was asked for before the billing period started: scheduledFor is the
    // period start (Nairobi midnight), when scheduledMeterBillingService.js bills it.
    scheduledFor: {
      type: Date,
      default: null,
    },
    scheduledAt: {
      type: Date,
      default: null,
    },
    scheduledBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    // Short-lived claim taken while an invoice is being created, so two Bill clicks (or the daily
    // job and a click) can never both bill the same reading. See meterReadings.js claimReadingForBilling.
    billingClaimedAt: {
      type: Date,
      default: null,
    },
    notes: {
      type: String,
      default: "",
      trim: true,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    voidedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    voidedAt: {
      type: Date,
      default: null,
    },
    deletedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    deletedAt: {
      type: Date,
      default: null,
    },
    deletionReason: {
      type: String,
      default: "",
      trim: true,
    },
    deletedInvoice: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "TenantInvoice",
      default: null,
    },
  },
  { timestamps: true }
);

MeterReadingSchema.index({ business: 1, property: 1, unit: 1, readingDate: -1 });
MeterReadingSchema.index({ business: 1, utilityType: 1, billingPeriod: 1 });
MeterReadingSchema.index({ business: 1, unit: 1, utilityType: 1, billingPeriod: 1 });

// getMeterReadings: business + status (always present) + readingDate sort
MeterReadingSchema.index({ business: 1, status: 1, readingDate: -1 });
// getMeterReadings: property-scoped filter with status + readingDate sort
MeterReadingSchema.index({ business: 1, property: 1, status: 1, readingDate: -1 });
// getPreviousReadingValue: covers business + property + unit + status filter and billingPeriod sort
MeterReadingSchema.index({ business: 1, property: 1, unit: 1, status: 1, billingPeriod: -1 });
// scheduledMeterBillingService.js: due scheduled readings across all companies
MeterReadingSchema.index({ status: 1, scheduledFor: 1 });

export default mongoose.model("MeterReading", MeterReadingSchema);
