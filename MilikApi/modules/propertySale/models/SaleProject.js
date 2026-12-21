import mongoose from "mongoose";

const PROJECT_STATUSES = ["active", "archived"];
const COLLECTION_MODES = ["full_price", "deposit_only"];

// A project groups units that are sold independently (plots in an estate, flats in a development, ...).
// Each unit is an ordinary SaleListing with `project` + `unitNumber`, so offers, deals, payments, commissions
// and accounting need no changes. A project has no stored progress figures: those are always derived.
const saleProjectSchema = new mongoose.Schema(
  {
    business: { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true },
    projectNumber: { type: String, required: true, trim: true },
    name: { type: String, required: true, trim: true },
    description: { type: String, trim: true, default: "" },
    location: { type: String, trim: true, default: "" },
    town: { type: String, trim: true, default: "" },
    county: { type: String, trim: true, default: "" },
    country: { type: String, trim: true, default: "Kenya" },
    currency: { type: String, default: "KES" },
    // Default agent for the project's units: a unit with no agent of its own inherits this one
    assignedAgent: { type: mongoose.Schema.Types.ObjectId, ref: "SaleAgent", default: null },
    // The property/project owner the company sells on behalf of, as the owner's selling agent.
    // Null = the company isn't using the owner-commission feature for this project (legacy behavior).
    owner: { type: mongoose.Schema.Types.ObjectId, ref: "SaleOwner", default: null, index: true },
    // The conveyancing advocate assigned to this project's deals. This is what scopes an advocate-linked
    // user's visibility (middleware/advocateScope.js) — a payment-level tag alone can't do that, since
    // the advocate needs to already be able to see the deal before they can record anything against it.
    assignedAdvocate: { type: mongoose.Schema.Types.ObjectId, ref: "SaleAdvocate", default: null, index: true },
    // The PMS Property this project's units get linked to on deal close, when the company's
    // pmsHandoffEnabled is on (see services/pmsHandoffService.js). Set once, manually, by an admin —
    // null means the handoff has nothing to do for this project's deals.
    pmsProperty: { type: mongoose.Schema.Types.ObjectId, ref: "Property", default: null },
    launchDate: { type: Date, default: null },
    // Optional goals shown against actual sales on the project page
    targetUnits: { type: Number, min: 0, default: null },
    targetValue: { type: Number, min: 0, default: null },
    status: { type: String, enum: PROJECT_STATUSES, default: "active" },
    // How buyers in this project pay. "full_price" (default) = the company collects the whole price, today's
    // flow. "deposit_only" = the buyer pays a deposit to a programme / financier (e.g. Boma Yangu) and the rest
    // directly to them: the company only confirms the deposit, and earns its agency commission — owed by the
    // project's owner (the programme) — once the deposit is complete. See services/depositOnlyService.js.
    collectionMode: { type: String, enum: COLLECTION_MODES, default: "full_price" },
    // How the project sells and who takes buyers' money — see services/projectMode.js. Null on projects
    // saved before these existed (derived from collectionMode/owner instead). salesMode "deposit_only"
    // always keeps collectionMode "deposit_only" in step, since deal/payment code reads that one.
    salesMode: { type: String, enum: ["own", "agency", "deposit_only", null], default: null },
    moneyCollectedBy: { type: String, enum: ["company", "advocate", null], default: null },
    defaultDepositPct: { type: Number, min: 0, max: 100, default: 5 },
    // Agency commission for this project's deals. Null = the company-wide rate in Sale Settings.
    agencyCommissionRate: { type: Number, min: 0, default: null },
    agencyCommissionType: { type: String, enum: ["percentage", "flat"], default: null },
    // What a percentage rate applies to: the full price (default) or, for deposit-only projects, the deposit
    agencyCommissionBasis: { type: String, enum: ["price", "deposit"], default: "price" },
    notes: { type: String, trim: true, default: "" },
    // Photos are managed only through the upload/delete image endpoints (same storage as listing photos)
    images: [{ type: String, trim: true }],
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

saleProjectSchema.index({ business: 1, projectNumber: 1 }, { unique: true });
saleProjectSchema.index({ business: 1, status: 1, createdAt: -1 });
saleProjectSchema.index({ business: 1, owner: 1 });

export { PROJECT_STATUSES, COLLECTION_MODES };
export default mongoose.model("SaleProject", saleProjectSchema);
