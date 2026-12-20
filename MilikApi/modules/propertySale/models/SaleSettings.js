import mongoose from "mongoose";
import { WHT_MAX_RATE } from "../../../utils/withholdingTax.js";

const stageSchema = new mongoose.Schema(
  { _id: mongoose.Schema.Types.ObjectId, name: { type: String, required: true, trim: true }, order: { type: Number, default: 0 }, isActive: { type: Boolean, default: true } }
);

const simpleSchema = new mongoose.Schema(
  { _id: mongoose.Schema.Types.ObjectId, name: { type: String, required: true, trim: true }, isActive: { type: Boolean, default: true } }
);

// Extra fields a property type asks for (a vehicle: registration, make, mileage). The key is stable, so stored
// listing values stay attached when the label is renamed. Validated by services/listingAttributes.js.
const customFieldSchema = new mongoose.Schema(
  {
    key:      { type: String, required: true, trim: true },
    label:    { type: String, required: true, trim: true },
    kind:     { type: String, enum: ["text", "number", "select", "date", "boolean"], default: "text" },
    options:  { type: [String], default: [] },
    required: { type: Boolean, default: false },
  },
  { _id: false }
);

// A company-defined extra financial obligation on a deal/offer beyond the purchase price itself
// (e.g. a Water Deposit, Survey Fee) — see models/SaleDeal.js's additionalCharges and
// models/SalePayment.js's allocations, which reference a charge type by its stable `code`.
// "purchase_price" is a reserved code (rejected in the controller) since that obligation is always
// the existing offerAmount/agreedPrice field, never a row in this collection.
const chargeTypeSchema = new mongoose.Schema({
  _id: mongoose.Schema.Types.ObjectId,
  code: { type: String, required: true, trim: true },
  name: { type: String, required: true, trim: true },
  // "deposit_liability": held on the buyer's behalf, not revenue (posts to 2160, see
  // propertySaleAccountingService.js). "fee_income": earned immediately on receipt (posts to 4440).
  treatment: { type: String, enum: ["deposit_liability", "fee_income"], default: "deposit_liability" },
  isActive: { type: Boolean, default: true },
  // Optional auto-fill rule for this charge type's amount on a new offer/deal (see
  // services/chargeTypes.js's calcChargeAmount) — "fixed" (the default) means no rule at all: staff
  // always types the amount by hand, byte-identical to this feature not existing. The other three
  // methods compute a suggested amount from the listing/offer's own price, area or monthly service
  // charge; staff can still override the computed amount before saving.
  calcMethod: { type: String, enum: ["fixed", "percentage_of_price", "per_area", "monthly_fee_multiple"], default: "fixed" },
  // The %, the rate-per-area-unit, or the multiplier — meaning depends on calcMethod. Unused (and
  // ignored) when calcMethod is "fixed".
  calcValue: { type: Number, default: null },
  // When true, this charge type's amount can be left blank ("To be advised") on a new offer instead
  // of being required — filled in later by editing the offer/deal's additionalCharges as normal.
  allowTBA: { type: Boolean, default: false },
});

const propertyTypeSchema = new mongoose.Schema({
  _id: mongoose.Schema.Types.ObjectId,
  name: { type: String, required: true, trim: true },
  isActive: { type: Boolean, default: true },
  fields: { type: [customFieldSchema], default: [] },
  // Standard listing fields this type does not use (size / location / titleDeed / amenities): not asked on the form
  hiddenFields: { type: [String], default: [] },
});

const commTemplateSchema = new mongoose.Schema({
  _id:     { type: mongoose.Schema.Types.ObjectId, default: () => new mongoose.Types.ObjectId() },
  name:    { type: String, required: true, trim: true },
  channel: { type: String, enum: ["sms", "email"], required: true },
  context: { type: String, enum: ["buyer", "deal", "lead"], required: true },
  subject: { type: String, trim: true, default: "" },
  body:    { type: String, required: true, trim: true },
  isActive:{ type: Boolean, default: true },
});

// One release step: once a deal's buyer has paid this cumulative % of the agreed price, this cumulative
// % of the relevant commission should have been recognized. Validated (sorted, <=100) in the controller,
// not here, so an in-progress/partial config can always be saved without a hard block.
const releaseTierSchema = new mongoose.Schema(
  { _id: false, thresholdPct: { type: Number, min: 0, max: 100, required: true }, releasePct: { type: Number, min: 0, max: 100, required: true } }
);

const saleSettingsSchema = new mongoose.Schema(
  {
    business:     { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true, unique: true },
    pipelineStages: { type: [stageSchema],        default: [] },
    leadSources:    { type: [simpleSchema],        default: [] },
    // Admin-managed labels for a lead/buyer's "Customer Type" (Investor / End User / Agent, etc.) —
    // same shape and lifecycle as leadSources (archive via isActive, never hard-delete).
    customerTypes:  { type: [simpleSchema],        default: [] },
    propertyTypes:  { type: [propertyTypeSchema],  default: [] },
    saleChargeTypes:{ type: [chargeTypeSchema],    default: [] },
    commTemplates:  { type: [commTemplateSchema],  default: [] },
    // Whether agent-linked users see only their own records ("own") or the whole business ("all")
    agentVisibility: { type: String, enum: ["own", "all"], default: "own" },
    // Whether this company sells in projects/units: shows the Projects and Units pages
    useProjects: { type: Boolean, default: false },
    // Whether this company sells on behalf of outside property/project owners: shows the Owners page
    // and the owner-commission/statement features. Default false — byte-identical behavior for everyone else.
    useOwners: { type: Boolean, default: false },
    // Whether this company routes buyer payments through conveyancing advocates' trust accounts: shows
    // the Advocates page and the advocate-trust/remittance features. Default false — no behavior change.
    useAdvocates: { type: Boolean, default: false },
    // Whether closing a deal links the buyer into PMS as a billable (rent-free) tenant of the
    // project's linked PMS property — see services/pmsHandoffService.js. Default false — no
    // behavior change until a company opts in and links a PMS property on the project.
    pmsHandoffEnabled: { type: Boolean, default: false },
    // A listing's effective price is approvedPrice ?? askingPrice. An offer whose offerAmount/
    // counterOfferAmount undercuts that effective price by more than this % cannot be accepted
    // until a sale-offers:approve user calls approveOfferDiscount. Default 0 = every discount
    // needs approval until the company explicitly raises this — safe-by-default, same idiom as
    // this module's other financial ceilings (see WHT_MAX_RATE).
    maxUnapprovedDiscountPercent: { type: Number, min: 0, max: 100, default: 0 },
    // Days a reservation runs when an offer is accepted without its own expiry date. 0 = no default.
    reservationDays: { type: Number, min: 0, max: 365, default: 0 },
    // Daily job (services/offerExpiryService.js): accepted offers past their reservation expiry, and
    // pending offers past their valid-until date, become "expired" and the unit is freed. Off by default so
    // switching it on is a deliberate choice: old reservations with past dates would otherwise lapse at once.
    autoExpireOffers: { type: Boolean, default: false },
    // Default days between a sale invoice's issue date and its due date (when no instalment sets it).
    invoiceDueDays: { type: Number, min: 0, max: 365, default: 14 },
    commissionDefaults: {
      rate:           { type: Number, default: 3,           min: 0 },
      commissionType: { type: String, enum: ["percentage", "flat"], default: "percentage" },
      whtRate:        { type: Number, default: 5,           min: 0, max: WHT_MAX_RATE },
    },
    // The company's own agency commission for selling on an owner's behalf. Only meaningful when a deal's
    // project has an owner — independent of commissionDefaults, which is the broker/SaleAgent rate.
    ownerCommissionDefaults: {
      rate:           { type: Number, default: 3, min: 0 },
      commissionType: { type: String, enum: ["percentage", "flat"], default: "percentage" },
    },
    // Staged/tiered release of owner commission and broker commission, keyed off the buyer's cumulative %
    // of agreedPrice paid on a deal. enabled:false (default) = full amount released immediately on
    // approval, today's exact behavior, for every company that doesn't touch this.
    commissionReleaseSchedule: {
      enabled: { type: Boolean, default: false },
      ownerCommissionTiers:  { type: [releaseTierSchema], default: [] },
      brokerCommissionTiers: { type: [releaseTierSchema], default: [] },
    },
    // Agency commission the company RECEIVES from payers (programmes / developers on deposit-only deals):
    // the withholding tax % they usually deduct. Fills the commission receipt form; a payer can override it
    // (SaleOwner.commissionTerms.whtRate) and each receipt can still be changed.
    commissionReceiptDefaults: {
      whtRate: { type: Number, default: 0, min: 0, max: 100 },
    },
    // Company-editable wording for the printed Offer Letter (Step 3's "standard company template"
    // requirement) — ONE continuous document template, plain text with {placeholder} tokens (same
    // convention as commTemplates), read top to bottom like a real letter. The one special token,
    // {chargesTable}, marks where the itemized charges table and total payable are inserted — those,
    // and the signature block, always stay system-generated/structured (see SaleOffers.jsx's printOffer
    // — the doc's own "Critical System Requirement" that charges are never combined into free text).
    // Empty (the default for every company until they visit Settings) means "use the built-in wording".
    offerLetterTemplate: {
      body: { type: String, trim: true, default: "", maxlength: 8000 },
    },
    // Same design as offerLetterTemplate, for the Sale Agreement (see SaleDeals.jsx's
    // printSaleAgreement). The {paymentScheduleTable} token stands in for {chargesTable} here.
    saleAgreementTemplate: {
      body: { type: String, trim: true, default: "", maxlength: 12000 },
    },
    // Company-wide default for who withholds/remits WHT when an advocate pays a broker's commission
    // out of trust funds. Overridable per-advocate (SaleAdvocate.whtHandledBy). "agent" (default) is
    // today's exact behavior: the advocate forwards the withheld amount and the company remits it.
    advocateDefaults: {
      whtHandledBy: { type: String, enum: ["advocate", "agent"], default: "agent" },
    },
    // Per-business override of which real ChartOfAccount backs each of the module's fixed system
    // accounts (see PS_ACCOUNT_TEMPLATES in services/propertySaleAccountingService.js) — keyed by the
    // same code string (e.g. "4430"), so a template added later needs no schema change here. Empty/unset
    // for a code keeps today's exact behavior: resolvePSAccount auto-creates its own system account.
    accountingDefaults: {
      type: Map,
      of: { type: mongoose.Schema.Types.ObjectId, ref: "ChartOfAccount" },
      default: () => new Map(),
    },
    // Company-wide revenue goals, compared against reportsController.getSalesReport's actual figures
    // on the dashboard — same nullable/optional shape as SaleProject.targetUnits/targetValue, just at
    // company scope instead of per-project. null/unset (every company until they set one) renders no
    // widget at all, zero visual change.
    salesTargets: {
      monthlyRevenue: { type: Number, min: 0, default: null },
      annualRevenue:  { type: Number, min: 0, default: null },
    },
    // Off by default — automatic SMS/email to real buyers is a visible, costed action that must not
    // start firing for an existing company until they explicitly turn it on (see
    // services/overdueReminderService.js and the daily cron in server.js). `channel: "auto"` (the
    // default) sends through whatever channel(s) the company actually has configured (SMS profile
    // enabled, email enabled) rather than blindly attempting both — a company with only email set up
    // never wastes a cycle on an SMS send that was always going to no-op/fail. "sms"/"email"/"both"
    // pin it to that channel regardless of what's configured (still a no-op per-item if that one
    // specific channel isn't reachable for a given buyer, e.g. no phone on file).
    autoOverdueReminders: {
      enabled: { type: Boolean, default: false },
      channel: { type: String, enum: ["auto", "sms", "email", "both"], default: "auto" },
    },
    // "on_save" (default — every existing company's exact current behavior): a recorded payment is
    // immediately confirmed and posted to the books. "on_review" (Phileo acceptance tests 6.4/6.6/6.7):
    // it's recorded as "pending" instead — real money already received, but nothing posts to the GL and
    // no receipt is valid until someone with the separate sale-payments.process permission confirms it
    // (paymentsController.js's confirmPayment). Same name/shape as PMS's own
    // incomeRules.manualReceiptConfirmation, deliberately — same idea, same two values.
    paymentConfirmation: { type: String, enum: ["on_save", "on_review"], default: "on_save" },
  },
  { timestamps: true }
);

// Older records stored autoOverdueReminders as a bare boolean (or with a non-enum channel). Since every
// save validates the whole document, one such legacy value made EVERY settings change on that company
// fail ("autoOverdueReminders.channel: `false` is not a valid enum value"). Normalise it before
// validation so the record heals itself on its next save, whatever setting is being changed.
const REMINDER_CHANNELS = ["auto", "sms", "email", "both"];
saleSettingsSchema.pre("validate", function normaliseAutoOverdueReminders() {
  const raw = this.toObject({ depopulate: true }).autoOverdueReminders;
  const legacyBool = typeof raw === "boolean" ? raw : null;
  const enabled = legacyBool ?? (typeof raw?.enabled === "boolean" ? raw.enabled : false);
  const channel = REMINDER_CHANNELS.includes(raw?.channel) ? raw.channel : "auto";
  if (legacyBool !== null || raw?.enabled !== enabled || raw?.channel !== channel) {
    this.set("autoOverdueReminders", { enabled, channel });
  }
});

export default mongoose.model("SaleSettings", saleSettingsSchema);
