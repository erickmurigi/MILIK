import mongoose from "mongoose";
import { normalizePhoneForStorage } from "../../../utils/phone.js"; // 712345678 / +254… → 0712345678

export const LEAD_STATUSES = ["new", "contacted", "qualified", "site_visited", "proposal_sent", "negotiating", "converted", "lost"];

const saleLeadSchema = new mongoose.Schema(
  {
    business:           { type: mongoose.Schema.Types.ObjectId, ref: "Company",    required: true },
    leadNumber:         { type: String,  required: true, trim: true },
    fullName:           { type: String,  required: true, trim: true },
    phone:              { type: String,  trim: true, set: normalizePhoneForStorage, default: "" },
    email:              { type: String,  trim: true, lowercase: true, default: "" },
    source:             { type: String,  trim: true,          default: "walk_in" }, // admin-configurable in Sale Settings
    status:             { type: String,  trim: true,          default: "new" }, // fixed set + the business's own Sale Settings pipeline stages (validated in leadsController)
    assignedAgent:      { type: mongoose.Schema.Types.ObjectId, ref: "SaleAgent",  default: null },
    interestedListings: [{ type: mongoose.Schema.Types.ObjectId, ref: "SaleListing" }],
    budgetMin:          { type: Number,  default: 0 },
    budgetMax:          { type: Number,  default: 0 },
    // Phileo's extra customer-profile fields (Sabaki Green Estate spec 1.2) — all optional, all carry
    // over to the buyer on conversion (see leadsController.js's convertLead). customerType is a free
    // string naming one of SaleSettings.customerTypes' admin-managed labels (not a ref, same reason
    // `source` below isn't a ref to leadSources: the label itself is what's stored/shown, so an
    // archived type never breaks an existing lead that already used it).
    nationality:        { type: String,  trim: true, default: "" },
    customerType:       { type: String,  trim: true, default: "" },
    // Only meaningful for a company with useProjects on — left unset otherwise, zero behavior change.
    interestedProject:  { type: mongoose.Schema.Types.ObjectId, ref: "SaleProject", default: null },
    preferredUnitType:  { type: String,  trim: true, default: "" },
    purchaseRequirements: { type: String, trim: true, default: "" },
    notes:              { type: String,  trim: true, default: "" },
    lostReason:         { type: String,  trim: true, default: "" },
    nextFollowUpDate:   { type: Date,    default: null },
    lastContactDate:    { type: Date,    default: null },
    convertedBuyer:     { type: mongoose.Schema.Types.ObjectId, ref: "SaleBuyer",  default: null },
    convertedAt:        { type: Date,    default: null },
    createdBy:          { type: mongoose.Schema.Types.ObjectId, ref: "User",       default: null },
    updatedBy:          { type: mongoose.Schema.Types.ObjectId, ref: "User",       default: null },
  },
  { timestamps: true }
);

saleLeadSchema.index({ business: 1, leadNumber: 1 }, { unique: true });
saleLeadSchema.index({ business: 1, status: 1, createdAt: -1 });
saleLeadSchema.index({ business: 1, createdAt: -1 });
// Agent-scoped lead list: filter by agent, newest first (supersedes the old { business, assignedAgent } prefix)
saleLeadSchema.index({ business: 1, assignedAgent: 1, createdAt: -1 });
saleLeadSchema.index({ business: 1, nextFollowUpDate: 1 });
// Reports filtered by project, and a customer's agent history (leads converted into that customer)
saleLeadSchema.index({ business: 1, interestedProject: 1 }, { partialFilterExpression: { interestedProject: { $type: "objectId" } } });
saleLeadSchema.index({ business: 1, convertedBuyer: 1 }, { partialFilterExpression: { convertedBuyer: { $type: "objectId" } } });
saleLeadSchema.index(
  { business: 1, fullName: "text", phone: "text", email: "text", leadNumber: "text" },
  { default_language: "none" }
);

export default mongoose.model("SaleLead", saleLeadSchema);
