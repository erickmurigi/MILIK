import mongoose from "mongoose";
import { normalizePhoneForStorage } from "../../../utils/phone.js"; // 712345678 / +254… → 0712345678

const OWNER_STATUSES = ["active", "inactive"];

// A property/project owner the company sells on behalf of, as the owner's selling agent.
// No commission rate here — the company's own cut is business-wide config (SaleSettings), not per-owner.
const saleOwnerSchema = new mongoose.Schema(
  {
    business: { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true },
    ownerNumber: { type: String, required: true, trim: true },
    fullName: { type: String, required: true, trim: true },
    phone: { type: String, trim: true, set: normalizePhoneForStorage, default: "" },
    email: { type: String, trim: true, lowercase: true, default: "" },
    idNumber: { type: String, trim: true, default: "" },
    // KRA PIN (blank when the person has none, e.g. a foreign buyer). Printed on agreements / statements.
    kraPin: { type: String, trim: true, uppercase: true, default: "", validate: { validator: (v) => !v || /^[A-Z]\d{9}[A-Z]$/.test(v), message: "KRA PIN must be a letter, 9 digits and a letter (e.g. A012345678X)" } },
    address: { type: String, trim: true, default: "" },
    payeeBank: {
      bankName: { type: String, trim: true, default: "" },
      branchName: { type: String, trim: true, default: "" },
      accountName: { type: String, trim: true, default: "" },
      accountNumber: { type: String, trim: true, default: "" },
      mobileNumber: { type: String, trim: true, set: normalizePhoneForStorage, default: "" },
    },
    status: { type: String, enum: OWNER_STATUSES, default: "active", index: true },
    // How this owner pays the company's agency commission on deposit-only projects (they hold no buyer money
    // with us, so the commission is a receivable). VAT is charged on top unless vatInclusive; WHT is what the
    // owner deducts when paying; expectedPayment only drives how the receivables report ages the balance.
    commissionTerms: {
      vatApplies:          { type: Boolean, default: false },
      vatRate:             { type: Number, min: 0, max: 100, default: 16 },
      vatInclusive:        { type: Boolean, default: false },
      // null = use the company rate (Sale Settings → commissionReceiptDefaults.whtRate)
      whtRate:             { type: Number, min: 0, max: 100, default: null },
      expectedPayment:     { type: String, enum: ["none", "days", "on_buyer_completion"], default: "none" },
      expectedPaymentDays: { type: Number, min: 0, default: 30 },
    },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null, index: true },
    notes: { type: String, trim: true, default: "" },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

saleOwnerSchema.index({ business: 1, ownerNumber: 1 }, { unique: true });
saleOwnerSchema.index({ business: 1, status: 1 });
saleOwnerSchema.index({ business: 1, createdAt: -1 });
saleOwnerSchema.index({ business: 1, fullName: "text", ownerNumber: "text", phone: "text", email: "text" }, { default_language: "none" });

export default mongoose.model("SaleOwner", saleOwnerSchema);
