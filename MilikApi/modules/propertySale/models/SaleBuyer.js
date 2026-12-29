import mongoose from "mongoose";
import { normalizePhoneForStorage } from "../../../utils/phone.js"; // 712345678 / +254… → 0712345678

const KYC_STATUSES = ["pending", "verified", "rejected"];

const saleBuyerSchema = new mongoose.Schema(
  {
    business: { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true },
    buyerNumber: { type: String, required: true, trim: true },
    fullName: { type: String, required: true, trim: true },
    idNumber: { type: String, trim: true, default: "" },
    phone: { type: String, trim: true, set: normalizePhoneForStorage, default: "" },
    email: { type: String, trim: true, lowercase: true, default: "" },
    address: { type: String, trim: true, default: "" },
    // KRA PIN (blank when the person has none, e.g. a foreign buyer). Printed on agreements / statements.
    kraPin: { type: String, trim: true, uppercase: true, default: "", validate: { validator: (v) => !v || /^[A-Z]\d{9}[A-Z]$/.test(v), message: "KRA PIN must be a letter, 9 digits and a letter (e.g. A012345678X)" } },
    // Who to contact if the buyer can't be reached (standard on property purchase forms). Shown on the buyer
    // profile and printed on the buyer profile sheet.
    nextOfKin: {
      name: { type: String, trim: true, default: "" },
      relationship: { type: String, trim: true, default: "" },
      phone: { type: String, trim: true, set: normalizePhoneForStorage, default: "" },
    },
    nationality: { type: String, trim: true, default: "Kenyan" },
    // Free-form: lead sources are admin-configurable in Sale Settings and carry over on conversion
    source: { type: String, trim: true, default: "walk_in" },
    // Phileo's extra customer-profile fields (Sabaki Green Estate spec 1.2) — carried over from the
    // lead on conversion (see leadsController.js's convertLead); same shape as the lead's own fields.
    customerType: { type: String, trim: true, default: "" },
    interestedProject: { type: mongoose.Schema.Types.ObjectId, ref: "SaleProject", default: null },
    preferredUnitType: { type: String, trim: true, default: "" },
    purchaseRequirements: { type: String, trim: true, default: "" },
    kycStatus: { type: String, enum: KYC_STATUSES, default: "pending" },
    // Legacy: a free-text label with no file behind it (kept so existing buyers' entries keep showing).
    // New uploads go into kycFiles instead — an actual file on disk, retrievable in any session.
    kycDocuments: [{ type: String, trim: true }],
    kycFiles: [{
      url:        { type: String, required: true },
      name:       { type: String, required: true, trim: true },
      size:       { type: Number, default: 0 },
      uploadedAt: { type: Date, default: Date.now },
    }],
    notes: { type: String, trim: true, default: "" },
    // The sales agent responsible for this customer. Carried over from the lead on conversion, set to the
    // creator when a sales agent adds the buyer, and changed only by managers (audit-logged with a reason).
    // Drives "own records only" visibility (agentScope.ownBuyerFilter).
    assignedAgent: { type: mongoose.Schema.Types.ObjectId, ref: "SaleAgent", default: null },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

saleBuyerSchema.index({ business: 1, buyerNumber: 1 }, { unique: true });
saleBuyerSchema.index({ business: 1, createdAt: -1 });
saleBuyerSchema.index({ business: 1, assignedAgent: 1, createdAt: -1 });
saleBuyerSchema.index({ business: 1, fullName: "text", buyerNumber: "text", phone: "text", email: "text", idNumber: "text" }, { default_language: "none" });

// In the licence provider (MILIK SOFTWARE LIMITED) a buyer is a customer to bill, so a matching
// Contract Management client is kept for them (services/salesCrmClientLink.js): created for a new buyer,
// and found/filled in when an existing buyer's name, email or phone changes (e.g. a lead converted onto
// an existing buyer). Loaded lazily so this model stays free of service imports; a failure is logged
// and never blocks saving the buyer. Other companies return straight away (provider check is cached).
const linkProviderClient = (doc) => {
  if (!doc) return;
  import("../../../services/salesCrmClientLink.js")
    .then(({ ensureClientForProviderBuyer }) => ensureClientForProviderBuyer(doc))
    .catch((err) => console.error("[sales-crm] client link failed:", err?.message || err));
};
saleBuyerSchema.pre("save", function markContactChange() {
  this.$locals.contactChanged = this.isNew || this.isModified("fullName") || this.isModified("email") || this.isModified("phone");
});
saleBuyerSchema.post("save", function afterSave(doc) {
  if (doc.$locals?.contactChanged) linkProviderClient(doc);
});
saleBuyerSchema.post("findOneAndUpdate", function afterUpdate(doc) {
  const update = this.getUpdate() || {};
  const fields = { ...update, ...(update.$set || {}) };
  if (["fullName", "email", "phone"].some((key) => key in fields)) linkProviderClient(doc);
});

export default mongoose.model("SaleBuyer", saleBuyerSchema);
