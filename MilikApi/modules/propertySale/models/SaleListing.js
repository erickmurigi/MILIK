import mongoose from "mongoose";
import { round2 } from "../../../utils/math.js";

const LISTING_STATUSES = ["available", "reserved", "blocked", "under_contract", "sold", "withdrawn"];
// propertyType is free-form: admins add their own types in Sale Settings
const SIZE_UNITS = ["sqm", "sqft", "acres", "hectares"];

const saleListingSchema = new mongoose.Schema(
  {
    business: { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true },
    listingNumber: { type: String, required: true, trim: true },
    title: { type: String, required: true, trim: true },
    propertyType: { type: String, trim: true, default: "plot" },
    description: { type: String, trim: true, default: "" },
    // Legacy single-figure size — still used by property types that hide the "areaBreakdown"
    // group (e.g. plots/land, where internal/balcony doesn't mean anything).
    size: { type: Number, min: 0, default: null },
    sizeUnit: { type: String, enum: SIZE_UNITS, default: "sqm" },
    // Net Area = internal area. Gross Area = net + balcony, derived in pre("validate") below —
    // stored (not computed on read) so it stays indexable/sortable/filterable/exportable like
    // every other field. balconyArea defaults to 0 (not null) so the sum never needs a null guard,
    // and a property type with no balcony concept just has grossArea === netArea.
    netArea: { type: Number, min: 0, default: null },
    balconyArea: { type: Number, min: 0, default: 0 },
    grossArea: { type: Number, min: 0, default: null },
    location: { type: String, trim: true, default: "" },
    town: { type: String, trim: true, default: "" },
    county: { type: String, trim: true, default: "" },
    country: { type: String, trim: true, default: "Kenya" },
    // Standard Selling Price (label only — field name kept to avoid a system-wide rename).
    askingPrice: { type: Number, required: true, min: 0 },
    // Recurring monthly service/management charge for this unit — used only as an input to a charge
    // type's "monthly_fee_multiple" calculation rule (see SaleSettings.js's chargeTypeSchema); has no
    // other effect anywhere in the system.
    monthlyServiceCharge: { type: Number, min: 0, default: null },
    // Approved Selling Price. null = no discount approved, i.e. the standard price is the
    // approved price (read everywhere as `approvedPrice ?? askingPrice`). Only ever written by
    // listingsController.approveListingPrice — never through the generic update body.
    approvedPrice: { type: Number, min: 0, default: null },
    approvedPriceBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    approvedPriceAt: { type: Date, default: null },
    approvedPriceReason: { type: String, trim: true, default: "" },
    negotiable: { type: Boolean, default: true },
    currency: { type: String, default: "KES" },
    status: { type: String, enum: LISTING_STATUSES, default: "available", index: true },
    titleDeedAvailable: { type: Boolean, default: false },
    titleDeedNumber: { type: String, trim: true, default: "" },
    amenities: [{ type: String, trim: true }],
    // Values of the custom fields defined by this listing's property type ({ fieldKey: value }); see services/listingAttributes.js
    attributes: { type: mongoose.Schema.Types.Mixed, default: {} },
    images: [{ type: String, trim: true }],
    assignedAgent: { type: mongoose.Schema.Types.ObjectId, ref: "SaleAgent", default: null },
    // Default conveyancing advocate for a standalone listing (no project) — mirrors assignedAgent's
    // role exactly. Ignored when this listing belongs to a project: the project's own assignedAdvocate
    // is the default in that case (see middleware/advocateScope.js), since conveyancing is normally
    // handled per-development, not per-unit.
    assignedAdvocate: { type: mongoose.Schema.Types.ObjectId, ref: "SaleAdvocate", default: null },
    // Optional: a unit sold independently inside a project (SaleProject). Standalone listings leave these empty.
    project: { type: mongoose.Schema.Types.ObjectId, ref: "SaleProject", default: null },
    unitNumber: { type: String, trim: true, default: "" },
    block: { type: String, trim: true, default: "" },
    // Free text, not numeric — real buildings label floors "Ground"/"Mezzanine"/"PH" as often as
    // a plain number, same reasoning as block/unitNumber above.
    floor: { type: String, trim: true, default: "" },
    // Offer that currently holds the exclusive "accepted" claim on this listing. Written only by
    // offersController.updateOfferStatus (atomic compare-and-set); never client-writable.
    acceptedOffer: { type: mongoose.Schema.Types.ObjectId, ref: "SaleOffer", default: null },
    // Set once, by closeDeal's PMS handoff (see services/pmsHandoffService.js), when the project's
    // PMS property is linked and the company has pmsHandoffEnabled — makes the handoff idempotent.
    pmsTenant: { type: mongoose.Schema.Types.ObjectId, ref: "Tenant", default: null },
    listedDate: { type: Date, default: Date.now },
    notes: { type: String, trim: true, default: "" },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

// Gross Area is always net + balcony — never set directly, always re-derived when either input changes.
saleListingSchema.pre("validate", function (next) {
  if (this.isModified("netArea") || this.isModified("balconyArea")) {
    this.grossArea = this.netArea == null ? null : round2(Number(this.netArea) + Number(this.balconyArea || 0));
  }
  next();
});

saleListingSchema.index({ business: 1, listingNumber: 1 }, { unique: true });
saleListingSchema.index({ business: 1, status: 1, createdAt: -1 });
saleListingSchema.index({ business: 1, createdAt: -1 });
saleListingSchema.index({ business: 1, assignedAgent: 1 });
saleListingSchema.index({ business: 1, assignedAdvocate: 1 });
saleListingSchema.index({ business: 1, project: 1, status: 1 });
saleListingSchema.index({ business: 1, project: 1, floor: 1 });
// A unit number is unique inside its project; standalone listings (project null) are exempt
saleListingSchema.index(
  { business: 1, project: 1, unitNumber: 1 },
  { unique: true, partialFilterExpression: { project: { $type: "objectId" } } }
);
saleListingSchema.index({ business: 1, title: "text", listingNumber: "text", location: "text", town: "text", titleDeedNumber: "text" }, { default_language: "none" });

export default mongoose.model("SaleListing", saleListingSchema);
