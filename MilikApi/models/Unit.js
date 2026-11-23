import mongoose from "mongoose";
import { canonicalizeBillingPeriodKey } from "../services/billingPeriodService.js";
import { slugifyWithSuffix } from "../utils/slugify.js";

const unitUtilitySchema = new mongoose.Schema(
  {
    utility: { type: String, trim: true },
    isIncluded: { type: Boolean, default: false },
    unitCharge: { type: Number, default: 0, min: 0 },
  },
  { _id: true }
);

// Mirrors Property.commissionTaxSettings' shape. Deliberately has NO schema-level default object —
// an untouched unit must stay `undefined` here (not an auto-materialized {enabled:false,...}), because
// Mongoose applies subdocument defaults on every hydration (not just on create), and a default object
// would get silently persisted to pre-existing units the first time any OTHER field on them is saved,
// permanently losing the "never configured, fall back to the company-wide rent taxability switch" signal
// that resolveInvoiceTaxability() in taxCalculationService.js depends on.
const unitRentTaxSettingsSchema = new mongoose.Schema(
  {
    enabled: { type: Boolean, default: false },
    taxCodeKey: { type: String, default: "vat_standard", trim: true },
    taxMode: { type: String, enum: ["company_default", "exclusive", "inclusive"], default: "company_default" },
    rateOverride: { type: Number, default: null, min: 0 },
  },
  { _id: false }
);

// Mirrors Property.securityDeposits' sub-schema shape (depositType/chargeMode/amount/currency/refundable)
// so non-rent deposit types configured on the property can be propagated down to a unit and edited per-unit.
const unitDepositSchema = new mongoose.Schema(
  {
    depositType: { type: String, trim: true },
    amount: { type: Number, default: 0, min: 0 },
    chargeMode: {
      type: String,
      enum: ["Percentage", "Fixed Amount"],
      default: "Fixed Amount",
    },
    refundable: { type: Boolean, default: true },
    currency: {
      type: String,
      enum: ["KES", "USD"],
      default: "KES",
    },
  },
  { _id: true }
);

const UnitSchema = new mongoose.Schema(
  {
    unitNumber: {
      type: String,
      required: true,
      trim: true,
    },

    // Separate from unitNumber (which stays fully manual/user-typed, e.g. "501", "A1").
    // unitCode is an optional, auto-generated internal reference — mirrors
    // Property.propertyCode's "auto-generate unless the user supplies one" pattern, scoped
    // per-property (restarts at 1 for each property) rather than per-business. Deliberately
    // has NO schema-level default — Mongoose applies a field default on every hydration, and a
    // default of "" would get silently persisted onto every pre-existing unit the next time any
    // OTHER field on it is saved, colliding with the unique index below once two such units
    // share a property (see unitRentTaxSettingsSchema's identical caution above).
    unitCode: {
      type: String,
      trim: true,
    },

    property: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Property",
      required: true,
    },

    // No schema enum: valid unit types are whatever a company configures under
    // Operational Settings -> Unit Types (plus 6 legacy values still on existing units).
    // The controller validates against that list — see resolveUnitType in
    // controllers/propertyController/units.js.
    unitType: {
      type: String,
      required: true,
      trim: true,
    },

    rent: {
      type: Number,
      required: true,
      min: 0,
    },

    deposit: {
      type: Number,
      required: true,
      min: 0,
    },

    status: {
      type: String,
      enum: ["vacant", "occupied", "owner_occupied", "maintenance", "reserved", "archived"],
      default: "vacant",
    },

    amenities: [{ type: String, trim: true }],

    utilities: {
      type: [unitUtilitySchema],
      default: [],
    },

    deposits: {
      type: [unitDepositSchema],
      default: [],
    },

    // No `default` here on purpose — see unitRentTaxSettingsSchema comment above.
    rentTaxSettings: {
      type: unitRentTaxSettingsSchema,
      default: undefined,
    },

    billingFrequency: {
      type: String,
      trim: true,
      default: "monthly",
    },

    billingPeriodKey: {
      type: String,
      trim: true,
      default: "monthly",
    },

    isVacant: { type: Boolean, default: true },

    lastTenant: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Tenant",
      default: null,
    },

    vacantSince: { type: Date },
    daysVacant: { type: Number, default: 0, min: 0 },

    lastPaymentDate: { type: Date },
    nextPaymentDate: { type: Date },

    images: [{ type: String }],

    description: { type: String, trim: true },

    areaSqFt: { type: Number, default: 0, min: 0 },

    furnished: {
      type: String,
      enum: ["furnished", "semi-furnished", "unfurnished"],
      default: "unfurnished",
      trim: true,
    },

    listingEnabled: { type: Boolean, default: false },

    listingTitle: { type: String, trim: true, default: "" },
    slug: { type: String, trim: true, default: "" },
    featured: { type: Boolean, default: false },

    bedrooms: { type: Number, default: null, min: 0 },
    bathrooms: { type: Number, default: null, min: 0 },
    parkingSpaces: { type: Number, default: 0, min: 0 },
    floorNumber: { type: String, trim: true, default: "" },
    petsAllowed: { type: Boolean, default: false },

    rentNegotiable: { type: Boolean, default: false },
    minimumLeaseTermMonths: { type: Number, default: 0, min: 0 },

    videoUrl: { type: String, trim: true, default: "" },
    virtualTourUrl: { type: String, trim: true, default: "" },

    // Set when a tenant has given notice on an occupied unit, so it can be
    // marketed ("Available from <date>") before it actually turns vacant.
    availableFrom: { type: Date, default: null },


    business: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Company",
      required: true,
    },
  },
  { timestamps: true }
);

UnitSchema.index({ business: 1, status: 1 });
UnitSchema.index({ property: 1, status: 1 });
UnitSchema.index({ business: 1, property: 1, unitNumber: 1 }, { unique: true });
// A plain `sparse` index only skips documents where the field is genuinely missing — but
// unset fields here persist as explicit `null` (not omitted), which sparse does NOT skip,
// so a partial filter is required to actually exclude every unit without a real unitCode.
UnitSchema.index(
  { business: 1, property: 1, unitCode: 1 },
  { unique: true, partialFilterExpression: { unitCode: { $type: "string" } } }
);
UnitSchema.index({ isVacant: 1 });
UnitSchema.index({ listingEnabled: 1, status: 1 });
UnitSchema.index({ business: 1, createdAt: -1 });
UnitSchema.index({ business: 1, slug: 1 }, { unique: true, sparse: true });
UnitSchema.index({ listingEnabled: 1, status: 1, availableFrom: 1 });
UnitSchema.index({ listingEnabled: 1, featured: 1, status: 1 });
UnitSchema.index({ listingEnabled: 1, status: 1, rent: 1 });
UnitSchema.index({ listingEnabled: 1, status: 1, unitType: 1 });

UnitSchema.pre("validate", function (next) {
  if (typeof this.unitNumber === "string") {
    this.unitNumber = this.unitNumber.trim();
  }

  if (typeof this.unitType === "string") {
    this.unitType = this.unitType.trim();
  }

  if (typeof this.description === "string") {
    this.description = this.description.trim();
  }

  if (Array.isArray(this.amenities)) {
    this.amenities = this.amenities
      .map((item) => (typeof item === "string" ? item.trim() : item))
      .filter((item) => typeof item === "string" && item !== "");
  }

  if (Array.isArray(this.utilities)) {
    this.utilities = this.utilities.map((item) => ({
      ...item,
      utility: typeof item?.utility === "string" ? item.utility.trim() : item?.utility,
      unitCharge: Number(item?.unitCharge || 0),
      isIncluded: !!item?.isIncluded,
    }));
  }

  if (Array.isArray(this.deposits)) {
    this.deposits = this.deposits.map((item) => ({
      ...item,
      depositType: typeof item?.depositType === "string" ? item.depositType.trim() : item?.depositType,
      amount: Number(item?.amount || 0),
      chargeMode: item?.chargeMode === "Percentage" ? "Percentage" : "Fixed Amount",
      refundable: item?.refundable !== false,
      currency: item?.currency === "USD" ? "USD" : "KES",
    }));
  }

  const normalizedBillingPeriodKey = canonicalizeBillingPeriodKey(
    this.billingPeriodKey || this.billingFrequency || "monthly"
  );
  this.billingPeriodKey = normalizedBillingPeriodKey;
  this.billingFrequency = normalizedBillingPeriodKey;

  this.rent = Number(this.rent || 0);
  this.deposit = Number(this.deposit || 0);
  this.areaSqFt = Number(this.areaSqFt || 0);
  this.daysVacant = Number(this.daysVacant || 0);

  if (this.status === "vacant") {
    this.isVacant = true;
    if (!this.vacantSince) {
      this.vacantSince = new Date();
    }
    if (!this.availableFrom) {
      this.availableFrom = this.vacantSince;
    }
  } else {
    this.isVacant = false;
    this.vacantSince = null;
    this.daysVacant = 0;
    // availableFrom is intentionally left untouched here — an occupied unit
    // can carry a future availableFrom (tenant gave notice) so it can be
    // marketed ahead of actually turning vacant.
  }

  if (!this.slug || this.isModified("unitNumber")) {
    this.slug = slugifyWithSuffix(this.unitNumber, this._id);
  }

  next();
});

export default mongoose.model("Unit", UnitSchema);