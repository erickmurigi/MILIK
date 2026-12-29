import mongoose from "mongoose";
import { WHT_MAX_RATE } from "../utils/withholdingTax.js";

const ServiceProviderSchema = new mongoose.Schema(
  {
    providerCode: { type: String, required: true, trim: true, uppercase: true },
    business: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Company",
      required: true,
      index: true,
    },
    name: { type: String, required: true, trim: true },
    contactPerson: { type: String, trim: true, default: "" },
    email: { type: String, trim: true, default: "" },
    phone: { type: String, trim: true, default: "" },
    category: { type: String, trim: true, default: "general" },
    kraPin: { type: String, trim: true, default: "" },
    // Printed under "Pay to" on the payment voucher.
    address: { type: String, trim: true, maxlength: 300, default: "" },
    // Credit days: a new voucher for this provider is due this many days after today, and AP aging
    // counts a bill as overdue only once its posting date plus these days has passed. 0 = due at once.
    paymentTermsDays: { type: Number, min: 0, max: 365, default: 0 },
    accountNumber: { type: String, trim: true, default: "" },
    paybillNumber: { type: String, trim: true, default: "" },
    bankName: { type: String, trim: true, default: "" },
    branchName: { type: String, trim: true, default: "" },
    accountName: { type: String, trim: true, default: "" },
    mobileNumber: { type: String, trim: true, default: "" }, // M-Pesa number, 0XXXXXXXXX
    // Pre-fills (never forces) the expense account on a new requisition/voucher line for this
    // provider, so a user doesn't have to re-pick the same GL account every time they pay this vendor.
    defaultExpenseAccount: { type: mongoose.Schema.Types.ObjectId, ref: "ChartOfAccount", default: null },
    subjectToWht: { type: Boolean, default: false },
    whtRate:      { type: Number, min: 0, max: WHT_MAX_RATE, default: 0 },
    whtCategory:  { type: String, trim: true, default: "" },
    isActive: { type: Boolean, default: true },
    notes: { type: String, trim: true, default: "" },
  },
  { timestamps: true }
);

ServiceProviderSchema.index({ business: 1, providerCode: 1 }, { unique: true });
ServiceProviderSchema.index({ business: 1, name: 1 });
// the list's default order (newest first): without it every page sorted all the company's providers in memory
ServiceProviderSchema.index({ business: 1, createdAt: -1 });

const ServiceProvider =
  mongoose.models.ServiceProvider ||
  mongoose.model("ServiceProvider", ServiceProviderSchema);

export default ServiceProvider;
