import mongoose from "mongoose";
import Unit from "../../models/Unit.js";
import SequenceCounter from "../../models/SequenceCounter.js";
import { getPmsBillingSettings } from "../../utils/sequenceService.js";
import { getPropertyScope, narrowToScope } from "../../utils/propertyScope.js";
import { slugifyWithSuffix } from "../../utils/slugify.js";
import Tenant from "../../models/Tenant.js";
import Property from "../../models/Property.js";
import CompanySettings from "../../models/CompanySettings.js";
import Lease from "../../models/Lease.js";
import TenantInvoice from "../../models/TenantInvoice.js";
import TenantInvoiceNote from "../../models/TenantInvoiceNote.js";
import RentPayment from "../../models/RentPayment.js";
import Receipt from "../../models/Receipts.js";
import FinancialLedgerEntry from "../../models/FinancialLedgerEntry.js";
import Maintenance from "../../models/Maintenance.js";
import Inspection from "../../models/Inspection.js";
import MeterReading from "../../models/MeterReading.js";
import LandlordStatementLine from "../../models/LandlordStatementLine.js";
import { resolveBusinessId } from "../../utils/requestContext.js";
import { createError } from "../../utils/error.js";
import {
  uploadBufferToCloudinary,
  destroyCloudinaryAsset,
  publicIdFromCloudinaryUrl,
} from "../../utils/cloudinaryUpload.js";

const MAX_UNIT_IMAGES = 12;

const OCCUPYING_TENANT_STATUSES = ["active", "overdue"];
const NON_OCCUPIABLE_UNIT_STATUSES = ["vacant", "owner_occupied", "maintenance", "reserved", "archived"];

// The 6 values Unit.unitType used to hard-code as a schema enum. Existing units still
// carry these, so they stay permanently valid alongside whatever a company configures
// under Operational Settings -> Unit Types.
const LEGACY_UNIT_TYPES = ["studio", "1bed", "2bed", "3bed", "4bed", "commercial"];

const unitTypeKey = (value) =>
  String(value || "").trim().toLowerCase().replace(/\s+/g, "");

const loadConfiguredUnitTypeNames = async (businessId) => {
  const settings = await CompanySettings.findOne({ company: businessId })
    .select("unitTypes")
    .lean();
  return (settings?.unitTypes || [])
    .filter((t) => t?.isActive !== false && t?.name)
    .map((t) => String(t.name).trim());
};

// Resolves a submitted unitType to its canonical stored form (the exact configured
// `name`, or the legacy string lower-cased), or throws a 400 if it is neither a
// configured type for this company nor a legacy value. Matching is case- and
// whitespace-insensitive so the frontend can send "Suit", "suit", or "SUIT" and the
// stored value still matches the Operational Settings list exactly.
const resolveUnitTypeAgainst = (rawValue, configuredNames = []) => {
  const submitted = String(rawValue || "").trim();
  if (!submitted) {
    throw createError(400, "Unit type is required.");
  }

  const key = unitTypeKey(submitted);
  if (LEGACY_UNIT_TYPES.includes(key)) return key;

  const match = configuredNames.find((name) => unitTypeKey(name) === key);
  if (match) return String(match).trim();

  throw createError(
    400,
    `'${submitted}' is not a configured unit type for this company. Add it under Operational Settings → Unit Types first.`
  );
};

const resolveUnitType = async (rawValue, businessId) =>
  resolveUnitTypeAgainst(rawValue, await loadConfiguredUnitTypeNames(businessId));

const normalizePropertyId = (propertyValue) => {
  if (!propertyValue) return null;
  if (typeof propertyValue === "string") return propertyValue;
  if (typeof propertyValue === "object" && propertyValue._id) {
    return String(propertyValue._id);
  }
  return String(propertyValue);
};

const sanitizeUtilities = (utilities = []) => {
  if (!Array.isArray(utilities)) return [];

  return utilities.map((item) => ({
    utility: typeof item?.utility === "string" ? item.utility.trim() : "",
    isIncluded: !!item?.isIncluded,
    unitCharge: Number(item?.unitCharge || 0),
  }));
};

const sanitizeDeposits = (deposits = []) => {
  if (!Array.isArray(deposits)) return [];

  return deposits
    .map((item) => ({
      depositType: typeof item?.depositType === "string" ? item.depositType.trim() : "",
      amount: Number(item?.amount || 0),
      chargeMode: item?.chargeMode === "Percentage" ? "Percentage" : "Fixed Amount",
      refundable: item?.refundable !== false,
      currency: item?.currency === "USD" ? "USD" : "KES",
    }))
    .filter((item) => item.depositType);
};

const sanitizeAmenities = (amenities = []) => {
  if (!Array.isArray(amenities)) return [];
  return amenities
    .map((item) => (typeof item === "string" ? item.trim() : ""))
    .filter(Boolean);
};

// Returns undefined (not an object) when no value was submitted at all, so callers can tell
// "leave whatever this unit already has" apart from "explicitly set/cleared" — see the comment
// on unitRentTaxSettingsSchema in models/Unit.js for why that distinction has to survive here.
const sanitizeRentTaxSettings = (value) => {
  if (value === null) return null;
  if (!value || typeof value !== "object") return undefined;
  return {
    enabled: !!value.enabled,
    taxCodeKey: typeof value.taxCodeKey === "string" && value.taxCodeKey.trim() ? value.taxCodeKey.trim() : "vat_standard",
    taxMode: ["company_default", "exclusive", "inclusive"].includes(value.taxMode) ? value.taxMode : "company_default",
    rateOverride:
      value.rateOverride === null || value.rateOverride === undefined || value.rateOverride === ""
        ? null
        : Number(value.rateOverride),
  };
};

const roundCurrency = (value) => Number(Number(value || 0).toFixed(2));

const calculateRentFromPropertyDefaults = (propertyDoc, areaValue, explicitRent) => {
  const providedRent = Number(explicitRent || 0);
  if (providedRent > 0) return roundCurrency(providedRent);

  const rate = Number(propertyDoc?.rentPerMeasure || 0);
  const area = Number(areaValue || 0);
  if (rate <= 0 || area <= 0) return 0;

  return roundCurrency(rate * area);
};

const calculateDepositFromPropertyDefaults = (propertyDoc, rentAmount, explicitDeposit) => {
  const providedDeposit =
    explicitDeposit === "" || explicitDeposit === null || explicitDeposit === undefined
      ? Number.NaN
      : Number(explicitDeposit);

  if (Number.isFinite(providedDeposit) && providedDeposit >= 0) {
    return roundCurrency(providedDeposit);
  }

  const deposits = Array.isArray(propertyDoc?.securityDeposits) ? propertyDoc.securityDeposits : [];
  const rentDeposit =
    deposits.find(
      (item) => String(item?.depositType || "").trim().toLowerCase() === "rent security deposit"
    ) ||
    deposits.find((item) => String(item?.depositType || "").toLowerCase().includes("rent")) ||
    null;

  const normalizedRent = Number(rentAmount || 0);
  if (!rentDeposit) {
    return normalizedRent > 0 ? roundCurrency(normalizedRent) : 0;
  }

  const amount = Number(rentDeposit.amount || 0);
  if (String(rentDeposit.chargeMode || "Fixed Amount") === "Percentage") {
    return normalizedRent > 0 ? roundCurrency((normalizedRent * amount) / 100) : 0;
  }

  return roundCurrency(amount);
};

const normalizeUnitStatus = (value, fallback = "vacant") => {
  const normalized = String(value || fallback).trim().toLowerCase();
  return ["vacant", "occupied", "owner_occupied", "maintenance", "reserved", "archived"].includes(normalized)
    ? normalized
    : fallback;
};

const getUnitOccupants = async (unitId) => {
  if (!unitId) return [];

  return Tenant.find({
    $or: [{ unit: unitId }, { additionalUnits: unitId }],
    status: { $in: OCCUPYING_TENANT_STATUSES },
  })
    .select("name phone status unit additionalUnits")
    .sort({ updatedAt: -1 })
    .lean();
};

const pickPrimaryCurrentTenant = (unitId, tenants = []) => {
  if (!unitId || !Array.isArray(tenants) || !tenants.length) return null;

  const primary = tenants.find((tenant) => String(tenant?.unit || "") === String(unitId));
  return primary || tenants[0] || null;
};

const calculateTotalMonthlyAmount = async (unitOrId) => {
  try {
    const unit =
      unitOrId && typeof unitOrId === "object" && (unitOrId._id || unitOrId.rent !== undefined)
        ? unitOrId
        : await Unit.findById(unitOrId).select("rent utilities").lean();

    if (!unit) {
      return { rent: 0, utilities: [], total: 0 };
    }

    let total = Number(unit.rent || 0);
    const utilitiesBreakdown = (unit.utilities || []).map((item) => {
      const charge = Number(item.unitCharge || 0);
      total += charge;

      return {
        utility: item.utility || "",
        utilityLabel: item.utility || "Unknown Utility",
        amount: charge,
        isIncluded: !!item.isIncluded,
      };
    });

    return {
      rent: Number(unit.rent || 0),
      utilities: utilitiesBreakdown,
      total: Number(total.toFixed(2)),
    };
  } catch (error) {
    console.error("Error calculating total monthly amount:", error);
    return { rent: 0, utilities: [], total: 0 };
  }
};

const updatePropertyUnitCounts = async (propertyId) => {
  if (!propertyId) return;

  const [agg] = await Unit.aggregate([
    { $match: { property: new mongoose.Types.ObjectId(String(propertyId)) } },
    { $group: {
      _id: null,
      totalUnits:    { $sum: 1 },
      occupiedUnits: { $sum: { $cond: [{ $eq: ["$status", "occupied"] }, 1, 0] } },
      vacantUnits:   { $sum: { $cond: [{ $eq: ["$status", "vacant"]   }, 1, 0] } },
    }},
  ]);

  const totalUnits    = agg?.totalUnits    ?? 0;
  const occupiedUnits = agg?.occupiedUnits ?? 0;
  const vacantUnits   = agg?.vacantUnits   ?? 0;

  await Property.findByIdAndUpdate(propertyId, { totalUnits, occupiedUnits, vacantUnits });
};

const buildEffectiveUnitPayload = ({ unitDoc, currentTenant = null, totalMonthlyAmount = null } = {}) => {
  if (!unitDoc) return null;

  const base = typeof unitDoc?.toObject === "function" ? unitDoc.toObject() : { ...unitDoc };
  const rawStatus = normalizeUnitStatus(base?.status || "vacant", "vacant");
  const hasCurrentOccupant = Boolean(currentTenant?._id || currentTenant?.name);

  // Forward heal: has tenant but status says vacant/maintenance → force occupied
  // Reverse heal: no tenant but status says occupied → force vacant (stale data)
  const effectiveStatus = hasCurrentOccupant
    ? "occupied"
    : rawStatus === "occupied"
    ? "vacant"
    : rawStatus;
  const effectiveIsVacant = hasCurrentOccupant ? false : effectiveStatus === "vacant";
  const effectiveVacantSince = hasCurrentOccupant ? null : base?.vacantSince || null;
  const effectiveDaysVacant = hasCurrentOccupant ? 0 : Number(base?.daysVacant || 0);

  return {
    ...base,
    status: effectiveStatus,
    isVacant: effectiveIsVacant,
    vacantSince: effectiveVacantSince,
    daysVacant: effectiveDaysVacant,
    currentTenant: currentTenant || null,
    totalMonthlyAmount,
  };
};

const persistVacantUnitStateIfNeeded = async (unitDoc) => {
  if (!unitDoc?._id) return false;
  const rawStatus = normalizeUnitStatus(unitDoc?.status || "vacant", "vacant");
  if (rawStatus !== "occupied") return false;

  await Unit.updateOne(
    { _id: unitDoc._id },
    {
      $set: {
        status: "vacant",
        isVacant: true,
        vacantSince: unitDoc.vacantSince || new Date(),
        daysVacant: 0,
      },
    }
  );
  await updatePropertyUnitCounts(unitDoc.property?._id || unitDoc.property || null);
  return true;
};

const persistOccupiedUnitStateIfNeeded = async (unitDoc, currentTenant = null) => {
  if (!unitDoc?._id || !currentTenant?._id) return false;

  const rawStatus = normalizeUnitStatus(unitDoc?.status || "vacant", "vacant");
  const shouldPatch = rawStatus !== "occupied" || unitDoc?.isVacant !== false || unitDoc?.vacantSince;
  if (!shouldPatch) return false;

  await Unit.updateOne(
    { _id: unitDoc._id },
    {
      $set: {
        status: "occupied",
        isVacant: false,
        vacantSince: null,
        daysVacant: 0,
        lastTenant: currentTenant._id,
      },
    }
  );

  await updatePropertyUnitCounts(unitDoc.property?._id || unitDoc.property || null);
  return true;
};

const attachCurrentTenant = async (unitDoc) => {
  if (!unitDoc) return null;

  const [occupyingTenants, totalMonthlyAmount] = await Promise.all([
    getUnitOccupants(unitDoc._id),
    calculateTotalMonthlyAmount(unitDoc),
  ]);
  const currentTenant = pickPrimaryCurrentTenant(unitDoc._id, occupyingTenants);

  if (currentTenant?._id) {
    await persistOccupiedUnitStateIfNeeded(unitDoc, currentTenant);
  } else {
    await persistVacantUnitStateIfNeeded(unitDoc);
  }

  return buildEffectiveUnitPayload({
    unitDoc,
    currentTenant,
    totalMonthlyAmount,
  });
};

const getUnitDependencySummary = async (unit) => {
  if (!unit?._id) {
    return { summary: {}, hasDependencies: false };
  }

  const unitId = unit._id;
  const businessId = unit.business;

  const [
    directTenants,
    additionalUnitTenants,
    transferHistoryRefs,
    leases,
    invoices,
    invoiceNotes,
    rentPayments,
    receipts,
    ledgerEntries,
    maintenance,
    inspections,
    meterReadings,
    statementLines,
  ] = await Promise.all([
    Tenant.countDocuments({ unit: unitId, business: businessId }),
    Tenant.countDocuments({ additionalUnits: unitId, business: businessId }),
    Tenant.countDocuments({
      business: businessId,
      $or: [{ "unitTransferHistory.fromUnit": unitId }, { "unitTransferHistory.toUnit": unitId }],
    }),
    Lease.countDocuments({ unit: unitId, business: businessId }),
    TenantInvoice.countDocuments({ unit: unitId, business: businessId }),
    TenantInvoiceNote.countDocuments({ unit: unitId, business: businessId }),
    RentPayment.countDocuments({ unit: unitId, business: businessId }),
    Receipt.countDocuments({ unit: unitId, business: businessId }),
    FinancialLedgerEntry.countDocuments({
      unit: unitId,
      business: businessId,
      status: { $nin: ["void", "draft"] },
    }),
    Maintenance.countDocuments({ unit: unitId, business: businessId }),
    Inspection.countDocuments({ unit: unitId, business: businessId }),
    MeterReading.countDocuments({ unit: unitId, business: businessId }),
    LandlordStatementLine.countDocuments({ unit: unitId, business: businessId }),
  ]);

  const summary = {
    directTenants,
    additionalUnitTenants,
    transferHistoryRefs,
    leases,
    invoices,
    invoiceNotes,
    rentPayments,
    receipts,
    ledgerEntries,
    maintenance,
    inspections,
    meterReadings,
    statementLines,
  };

  return {
    summary,
    hasDependencies: Object.values(summary).some((count) => Number(count || 0) > 0),
  };
};

const formatUnitDependencySummary = (summary = {}) => {
  const labels = {
    directTenants: "direct tenant records",
    additionalUnitTenants: "additional-unit tenant records",
    transferHistoryRefs: "unit transfer history records",
    leases: "leases",
    invoices: "invoices",
    invoiceNotes: "invoice notes",
    rentPayments: "rent payments",
    receipts: "receipts",
    ledgerEntries: "ledger entries",
    maintenance: "maintenance records",
    inspections: "inspections",
    meterReadings: "meter readings",
    statementLines: "statement lines",
  };

  return Object.entries(summary)
    .filter(([, count]) => Number(count || 0) > 0)
    .map(([key, count]) => `${count} ${labels[key] || key}`)
    .slice(0, 6)
    .join(", ");
};

const validateUnitStatusChange = async ({ unit, requestedStatus, allowOccupiedWithoutTenant = false }) => {
  const normalizedStatus = normalizeUnitStatus(requestedStatus, unit?.status || "vacant");
  const occupyingTenants = unit?._id ? await getUnitOccupants(unit._id) : [];

  if (normalizedStatus === "occupied" && !allowOccupiedWithoutTenant && occupyingTenants.length === 0) {
    return {
      ok: false,
      message: "A unit cannot be marked occupied unless it is assigned to an active or overdue tenant.",
    };
  }

  if (NON_OCCUPIABLE_UNIT_STATUSES.includes(normalizedStatus) && occupyingTenants.length > 0) {
    const names = occupyingTenants
      .map((tenant) => tenant?.name)
      .filter(Boolean)
      .slice(0, 3)
      .join(", ");

    return {
      ok: false,
      message: names
        ? `Cannot set this unit to ${normalizedStatus} while it is occupied by ${names}.`
        : `Cannot set this unit to ${normalizedStatus} while it is occupied by an active tenant.`,
    };
  }

  return { ok: true, status: normalizedStatus, occupyingTenants };
};

const loadUnitWithAccessCheck = async (req, unitId) => {
  const unit = await Unit.findById(unitId);

  if (!unit) {
    return { error: { status: 404, message: "Unit not found" } };
  }

  if (!req.user?.isSystemAdmin) {
    const businessId = resolveBusinessId(req);
    if (!businessId || String(unit.business) !== String(businessId)) {
      return {
        error: { status: 403, message: "Not authorized to access this unit" },
      };
    }
  }

  return { unit };
};

// Auto-generates a unitCode when the manager leaves it blank — scoped per-property (restarts
// at 1 for each property), using the company's configured prefix (default "U"). unitNumber is
// never touched by this; it stays required and fully manual.
const generateNextUnitCode = async (businessId, propertyId) => {
  const { unitCodePrefix } = await getPmsBillingSettings(businessId);
  const counter = await SequenceCounter.findOneAndUpdate(
    { business: String(businessId), key: `unit_code:${String(propertyId)}` },
    { $inc: { sequence: 1 } },
    { upsert: true, new: true }
  ).lean();
  return `${unitCodePrefix}${String(counter.sequence).padStart(3, "0")}`;
};

// CREATE UNIT
export const createUnit = async (req, res, next) => {
  try {
    const businessId = resolveBusinessId(req);

    if (!businessId) {
      return next(createError(400, "Business context is required to create a unit. Please ensure you are logged in with a company account."));
    }

    if (!req.body.property) {
      return next(createError(400, "Property is required."));
    }

    const property = await Property.findOne({
      _id: req.body.property,
      business: businessId,
    }).lean();

    if (!property) {
      return next(createError(404, "Selected property was not found."));
    }

    const normalizedUnitNumber =
      typeof req.body.unitNumber === "string" ? req.body.unitNumber.trim() : "";

    if (!normalizedUnitNumber) {
      return next(createError(400, "Unit number is required."));
    }

    const resolvedUnitType = await resolveUnitType(req.body.unitType, businessId);

    // New units must always start as vacant. Occupancy is controlled by tenant assignment,
    // not by the create-unit form payload. This keeps the Add Unit UI simple and prevents
    // orphan occupied/reserved/maintenance states during creation.
    // Owner-occupied units are the one exception: nobody rents them, so they are created without a vacancy.
    // Occupied needs a tenant, so it cannot be set at creation; every other status can.
    const chosenStatus = normalizeUnitStatus(req.body.status, "vacant");
    const requestedStatus = chosenStatus === "occupied" ? "vacant" : chosenStatus;
    const isVacant = requestedStatus === "vacant";

    const resolvedRent = calculateRentFromPropertyDefaults(
      property,
      req.body.areaSqFt,
      req.body.rent
    );
    const resolvedDeposit = calculateDepositFromPropertyDefaults(
      property,
      resolvedRent,
      req.body.deposit
    );

    const normalizedUnitCode = typeof req.body.unitCode === "string" ? req.body.unitCode.trim() : "";
    const resolvedUnitCode = normalizedUnitCode || (await generateNextUnitCode(businessId, property._id));

    const newUnit = new Unit({
      ...req.body,
      unitNumber: normalizedUnitNumber,
      unitCode: resolvedUnitCode,
      unitType: resolvedUnitType,
      property: property._id,
      business: businessId,
      rent: resolvedRent ?? 0,
      deposit: resolvedDeposit,
      areaSqFt: Number(req.body.areaSqFt || 0),
      amenities: sanitizeAmenities(req.body.amenities),
      utilities: sanitizeUtilities(req.body.utilities),
      deposits: sanitizeDeposits(req.body.deposits),
      rentTaxSettings: sanitizeRentTaxSettings(req.body.rentTaxSettings),
      status: requestedStatus,
      isVacant,
      vacantSince: isVacant ? new Date() : undefined,
      daysVacant: 0,
    });

    const savedUnit = await newUnit.save();

    const [, populatedUnit] = await Promise.all([
      updatePropertyUnitCounts(savedUnit.property),
      Unit.findById(savedUnit._id)
        .populate("property", "propertyName propertyCode address")
        .populate("lastTenant", "name phone status")
        .lean(),
    ]);

    const responsePayload = await attachCurrentTenant(populatedUnit);

    return res.status(201).json(responsePayload);
  } catch (err) {
    if (err.name === "ValidationError") {
      return next(createError(400, Object.values(err.errors).map((e) => e.message).join("; ")));
    }
    if (err.code === 11000) {
      return next(createError(400, "A unit with this number already exists for this property"));
    }
    next(err);
  }
};

// Phase 1 below (sort-by-property-name stub fetch) scales with total matching units, not
// page size, and re-runs on every page-flip/filter-unchanged request — the dominant cost once
// a company has thousands of units (backs both Units and Vacants pages). Same fix as
// getTenants' identical pattern in tenants.js: cache the sorted-id computation briefly per
// business+filter-inputs instead of changing the sort itself. Cache key is built from the raw
// query inputs, not the derived Mongo `filter` object — JSON.stringify collapses a RegExp
// (from unitNumber/tenantName) to "{}", which would otherwise collide different filters onto
// one cache entry.
const UNIT_SORT_CACHE_TTL_MS = 10_000;
const _unitSortCache = new Map();
// Built once: identical results to localeCompare(..., options), without constructing a collator per
// comparison (that was ~240ms of pure sorting for 600 units).
const BASE_COLLATOR = new Intl.Collator(undefined, { sensitivity: "base" });
const NATURAL_COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
// Search text is matched literally — typed "(" or "[" must not become a regex (500s / slow patterns).
const escapeRegex = (value = "") => String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// GET ALL UNITS
export const getUnits = async (req, res, next) => {
  try {
    const { property, status, unitType, unitNumber, tenantName, page = 1, limit = 500 } = req.query;
    const businessId = resolveBusinessId(req);

    if (!businessId) {
      return next(createError(400, "Business context is required to fetch units"));
    }

    const filter = { business: businessId };

    // The property check, tenant-name lookup and field-officer scope don't depend on each other:
    // ask the database for all three at once (one round trip of waiting instead of three).
    const [propertyDoc, matchingTenants, foPropertyIds] = await Promise.all([
      property
        ? Property.findOne({ _id: property, business: businessId }).select("_id").lean()
        : null,
      tenantName
        ? Tenant.find({
            business: businessId,
            name: { $regex: escapeRegex(tenantName), $options: "i" },
            status: { $in: OCCUPYING_TENANT_STATUSES },
          })
            .select("unit additionalUnits")
            .lean()
        : null,
      getPropertyScope(req),
    ]);

    if (property) {
      if (!propertyDoc) {
        return next(createError(404, "Selected property was not found."));
      }
      filter.property = property;
    }

    // "active" = everything except archived units (the list's default view)
    if (status === "active") filter.status = { $ne: "archived" };
    else if (status) filter.status = status;
    if (unitType) filter.unitType = unitType;
    if (unitNumber) filter.unitNumber = { $regex: escapeRegex(unitNumber), $options: "i" };

    // tenant name search: only units those tenants occupy
    if (tenantName) {
      const unitIds = new Set();
      for (const t of matchingTenants) {
        if (t.unit) unitIds.add(String(t.unit));
        if (Array.isArray(t.additionalUnits)) {
          t.additionalUnits.forEach((u) => u && unitIds.add(String(u)));
        }
      }
      filter._id = { $in: [...unitIds] };
    }

    if (foPropertyIds !== null) {
      if (property) {
        const foSet = new Set(foPropertyIds.map(String));
        if (!foSet.has(String(property))) {
          return res.status(200).json({ success: true, data: [], total: 0, page: 1, pages: 1 });
        }
      } else {
        filter.property = { $in: foPropertyIds };
      }
    }

    const pageNum = Math.max(parseInt(page, 10) || 1, 1);
    const limitNum = Math.min(Math.max(parseInt(limit, 10) || 500, 1), 5000);

    // Phase 1: lightweight query to get all matching IDs + property refs for sort-by-name.
    // Sorting by property ObjectId groups same-ObjectId units but can split two properties
    // that share a name (e.g. duplicate property records). Sorting by name fixes this.
    // Cap at 10 000 stubs to prevent OOM on very large datasets. Cached briefly (see
    // _unitSortCache above) since this cost scales with total matching units, not page size.
    const unitSortCacheKey = JSON.stringify([
      String(businessId), property || "", status || "", unitType || "", unitNumber || "", tenantName || "",
      foPropertyIds === null ? null : foPropertyIds.map(String).sort(),
    ]);
    const cachedUnitSort = _unitSortCache.get(unitSortCacheKey);
    let sortedStubIds;
    if (cachedUnitSort && Date.now() - cachedUnitSort.ts < UNIT_SORT_CACHE_TTL_MS) {
      sortedStubIds = cachedUnitSort.sortedIds;
    } else {
      const allStubs = await Unit.find(filter).select("_id property unitNumber").limit(10000).lean();

      const stubPropIds = [...new Set(allStubs.map((u) => String(u.property)))];
      const stubProps = stubPropIds.length
        ? await Property.find({ _id: { $in: stubPropIds } }).select("propertyName").lean()
        : [];
      const stubPropNameMap = new Map(stubProps.map((p) => [String(p._id), String(p.propertyName || "")]));

      allStubs.sort((a, b) => {
        const nameA = stubPropNameMap.get(String(a.property)) || "";
        const nameB = stubPropNameMap.get(String(b.property)) || "";
        const nameCmp = BASE_COLLATOR.compare(nameA, nameB);
        if (nameCmp !== 0) return nameCmp;
        return NATURAL_COLLATOR.compare(String(a.unitNumber || ""), String(b.unitNumber || ""));
      });

      sortedStubIds = allStubs.map((u) => u._id);
      _unitSortCache.set(unitSortCacheKey, { sortedIds: sortedStubIds, ts: Date.now() });
      if (_unitSortCache.size > 500) {
        const cutoff = Date.now() - UNIT_SORT_CACHE_TTL_MS;
        for (const [key, value] of _unitSortCache) {
          if (value.ts < cutoff) _unitSortCache.delete(key);
        }
      }
    }

    const total = sortedStubIds.length;
    const pagedIds = sortedStubIds.slice((pageNum - 1) * limitNum, pageNum * limitNum);

    // Phase 2: this page's full unit docs and their occupying tenants, fetched together (both only
    // need the page's ids), then restore sort order.
    const [rawUnits, occupyingTenants] = pagedIds.length
      ? await Promise.all([
          Unit.find({ _id: { $in: pagedIds } })
            .select("-images")
            .populate("property", "propertyName propertyCode address")
            .populate("lastTenant", "name phone status")
            .lean(),
          Tenant.find({
            $or: [{ unit: { $in: pagedIds } }, { additionalUnits: { $in: pagedIds } }],
            status: { $in: OCCUPYING_TENANT_STATUSES },
          })
            .select("name phone status unit additionalUnits")
            .lean(),
        ])
      : [[], []];
    const unitById = new Map(rawUnits.map((u) => [String(u._id), u]));
    const units = pagedIds.map((id) => unitById.get(String(id))).filter(Boolean);

    const tenantMap = new Map();
    occupyingTenants.forEach((tenant) => {
      const linkedUnitIds = [tenant?.unit, ...(Array.isArray(tenant?.additionalUnits) ? tenant.additionalUnits : [])]
        .filter(Boolean)
        .map((value) => String(value));

      linkedUnitIds.forEach((unitId) => {
        const existing = tenantMap.get(unitId) || [];
        existing.push(tenant);
        tenantMap.set(unitId, existing);
      });
    });

    // First pass: resolve tenants + compute amounts (no DB writes yet)
    const unitPayloads = await Promise.all(
      units.map(async (unit) => {
        const totalMonthlyAmount = await calculateTotalMonthlyAmount(unit);
        const candidateTenants = tenantMap.get(String(unit._id)) || [];
        const currentTenant = pickPrimaryCurrentTenant(unit._id, candidateTenants) || null;
        return { unit, currentTenant, totalMonthlyAmount };
      })
    );

    // Second pass: batch stale-state corrections (bulkWrite + per-property count refresh)
    const bulkOps = [];
    const dirtyPropertyIds = new Set();

    for (const { unit, currentTenant } of unitPayloads) {
      const rawStatus = normalizeUnitStatus(unit?.status || "vacant", "vacant");
      const propertyId = String(unit.property?._id || unit.property || "");

      if (currentTenant?._id) {
        if (rawStatus !== "occupied" || unit?.isVacant !== false || unit?.vacantSince) {
          bulkOps.push({
            updateOne: {
              filter: { _id: unit._id },
              update: { $set: { status: "occupied", isVacant: false, vacantSince: null, daysVacant: 0, lastTenant: currentTenant._id } },
            },
          });
          if (propertyId) dirtyPropertyIds.add(propertyId);
        }
      } else if (rawStatus === "occupied") {
        bulkOps.push({
          updateOne: {
            filter: { _id: unit._id },
            update: { $set: { status: "vacant", isVacant: true, vacantSince: unit.vacantSince || new Date(), daysVacant: 0 } },
          },
        });
        if (propertyId) dirtyPropertyIds.add(propertyId);
      }
    }

    const unitsWithExtras = unitPayloads.map(({ unit, currentTenant, totalMonthlyAmount }) =>
      buildEffectiveUnitPayload({ unitDoc: unit, currentTenant, totalMonthlyAmount })
    );

    res.status(200).json({
      success: true,
      data: unitsWithExtras,
      total,
      page: pageNum,
      pages: Math.ceil(total / limitNum),
    });

    // The stale-status repair doesn't change this response (the payload above is already built from
    // the live tenant data), so it runs after the reply instead of making the user wait for it.
    if (bulkOps.length > 0) {
      Unit.bulkWrite(bulkOps, { ordered: false })
        .then(() => Promise.all([...dirtyPropertyIds].map((pid) => updatePropertyUnitCounts(pid))))
        .catch((repairErr) => console.error("[units] background status repair failed:", repairErr?.message || repairErr));
    }
    return undefined;
  } catch (err) {
    next(err);
  }
};

// GET SINGLE UNIT
export const getUnit = async (req, res, next) => {
  try {
    const unit = await Unit.findById(req.params.id)
      .populate("property", "propertyName propertyCode address")
      .populate("lastTenant", "name phone status")
      .lean();

    if (!unit) {
      return next(createError(404, "Unit not found"));
    }

    if (!req.user?.isSystemAdmin) {
      const businessId = resolveBusinessId(req);
      if (!businessId || String(unit.business) !== String(businessId)) {
        return next(createError(403, "Not authorized to access this unit"));
      }
    }

    const foPropertyIds = await getPropertyScope(req);
    if (foPropertyIds !== null) {
      const foSet = new Set(foPropertyIds.map(String));
      const propId = unit.property?._id || unit.property;
      if (!propId || !foSet.has(String(propId))) {
        return next(createError(403, "Not authorized to access this unit"));
      }
    }

    const payload = await attachCurrentTenant(unit);
    return res.status(200).json(payload);
  } catch (err) {
    next(err);
  }
};

// UPDATE UNIT
export const updateUnit = async (req, res, next) => {
  try {
    const result = await loadUnitWithAccessCheck(req, req.params.id);
    if (result.error) {
      return next(createError(result.error.status, result.error.message));
    }

    const unit = result.unit;
    const businessId = resolveBusinessId(req);
    const previousPropertyId = normalizePropertyId(unit.property);

    let resolvedProperty = null;
    const propertyChangeRequested =
      req.body.property && String(req.body.property) !== String(previousPropertyId);

    if (propertyChangeRequested) {
      const nextProperty = await Property.findOne({
        _id: req.body.property,
        business: businessId,
      }).lean();

      if (!nextProperty) {
        return next(createError(404, "Selected property was not found."));
      }

      const { summary, hasDependencies } = await getUnitDependencySummary(unit);
      if (hasDependencies) {
        return next(createError(400, `Cannot move this unit to another property because it already has historical records (${formatUnitDependencySummary(
          summary
        )}). Create a new unit under the target property instead.`));
      }

      resolvedProperty = nextProperty;
    } else {
      resolvedProperty = await Property.findOne({
        _id: previousPropertyId,
        business: businessId,
      }).lean();
    }

    const requestedStatus = normalizeUnitStatus(req.body.status || unit.status, unit.status);
    const statusValidation = await validateUnitStatusChange({
      unit,
      requestedStatus,
    });

    if (!statusValidation.ok) {
      return next(createError(400, statusValidation.message));
    }

    const protectedFields = ["business", "_id", "createdAt", "updatedAt", "unitCode"];
    const previousUnitCode = typeof unit.unitCode === "string" ? unit.unitCode.trim() : "";

    Object.keys(req.body).forEach((key) => {
      if (!protectedFields.includes(key) && req.body[key] !== undefined) {
        unit[key] = req.body[key];
      }
    });

    // A blank unit code never gets saved as "": every "" in a property counts as the same code under
    // the unique index, so the second unit edited with an empty box used to fail with a misleading
    // "unit number already exists". Blank keeps the existing code, or generates one like create does.
    if (req.body.unitCode !== undefined) {
      const requestedCode = typeof req.body.unitCode === "string" ? req.body.unitCode.trim() : "";
      if (requestedCode) {
        unit.unitCode = requestedCode;
      } else if (previousUnitCode && !propertyChangeRequested) {
        unit.unitCode = previousUnitCode;
      } else {
        const targetPropertyId = propertyChangeRequested ? resolvedProperty._id : previousPropertyId;
        let generated = "";
        // the per-property counter can lag behind codes typed by hand, so skip any already taken
        for (let attempt = 0; attempt < 25; attempt += 1) {
          generated = await generateNextUnitCode(businessId, targetPropertyId);
          const taken = await Unit.exists({ business: unit.business || businessId, property: targetPropertyId, unitCode: generated, _id: { $ne: unit._id } });
          if (!taken) break;
        }
        unit.unitCode = generated;
      }
    }

    if (typeof req.body.unitNumber === "string") {
      unit.unitNumber = req.body.unitNumber.trim();
    }

    if (req.body.unitType !== undefined) {
      unit.unitType = await resolveUnitType(req.body.unitType, businessId);
    }

    if (Array.isArray(req.body.amenities)) {
      unit.amenities = sanitizeAmenities(req.body.amenities);
    }

    if (Array.isArray(req.body.utilities)) {
      unit.utilities = sanitizeUtilities(req.body.utilities);
    }

    if (Array.isArray(req.body.deposits)) {
      unit.deposits = sanitizeDeposits(req.body.deposits);
    }

    if (req.body.rentTaxSettings !== undefined) {
      const sanitizedRentTaxSettings = sanitizeRentTaxSettings(req.body.rentTaxSettings);
      if (sanitizedRentTaxSettings !== undefined) {
        unit.rentTaxSettings = sanitizedRentTaxSettings;
      }
    }

    if (req.body.areaSqFt !== undefined) {
      unit.areaSqFt = Number(req.body.areaSqFt || 0);
    }

    if (propertyChangeRequested) {
      unit.property = resolvedProperty._id;
    }

    const nextRent = calculateRentFromPropertyDefaults(
      resolvedProperty,
      req.body.areaSqFt !== undefined ? req.body.areaSqFt : unit.areaSqFt,
      req.body.rent !== undefined ? req.body.rent : unit.rent
    );
    if (nextRent > 0) {
      unit.rent = nextRent;
    }

    if (
      req.body.deposit !== undefined ||
      req.body.areaSqFt !== undefined ||
      req.body.rent !== undefined ||
      propertyChangeRequested
    ) {
      unit.deposit = calculateDepositFromPropertyDefaults(
        resolvedProperty,
        unit.rent,
        req.body.deposit !== undefined ? req.body.deposit : unit.deposit
      );
    }

    unit.status = requestedStatus;
    if (requestedStatus === "vacant") {
      unit.isVacant = true;
      if (!unit.vacantSince) {
        unit.vacantSince = new Date();
      }
    } else {
      unit.isVacant = false;
      unit.vacantSince = null;
      unit.daysVacant = 0;
    }

    unit.business = unit.business || businessId;

    const updatedUnit = await unit.save();

    const newPropertyId = normalizePropertyId(updatedUnit.property);

    const countPromises = [];
    if (previousPropertyId) countPromises.push(updatePropertyUnitCounts(previousPropertyId));
    if (newPropertyId && newPropertyId !== previousPropertyId) countPromises.push(updatePropertyUnitCounts(newPropertyId));

    const [populatedUnit] = await Promise.all([
      Unit.findById(updatedUnit._id)
        .populate("property", "propertyName propertyCode address")
        .populate("lastTenant", "name phone status")
        .lean(),
      ...countPromises,
    ]);

    const payload = await attachCurrentTenant(populatedUnit);

    return res.status(200).json(payload);
  } catch (err) {
    console.error("Update unit error:", err);

    let errorMessage = err.message || "Failed to update unit";
    let statusCode = 400;

    if (err.name === "ValidationError") {
      errorMessage = Object.values(err.errors)
        .map((e) => e.message)
        .join("; ");
    } else if (err.code === 11000) {
      // say which value clashed instead of always blaming the unit number
      const clash = Object.keys(err.keyPattern || err.keyValue || {});
      errorMessage = clash.includes("unitCode")
        ? `Unit code "${err.keyValue?.unitCode ?? ""}" is already used by another unit in this property`
        : clash.includes("slug")
          ? "Another unit already uses this listing link. Change the unit number slightly and try again."
          : "A unit with this number already exists for this property";
    } else if (err.statusCode) {
      statusCode = err.statusCode;
    }

    return res.status(statusCode).json({
      success: false,
      message: errorMessage,
    });
  }
};

// DELETE UNIT
export const deleteUnit = async (req, res, next) => {
  try {
    const result = await loadUnitWithAccessCheck(req, req.params.id);
    if (result.error) {
      return next(createError(result.error.status, result.error.message));
    }

    const unit = result.unit;
    const occupyingTenants = await getUnitOccupants(unit._id);
    if (occupyingTenants.length > 0) {
      return next(createError(400, "Cannot delete a unit that is still assigned to an active or overdue tenant."));
    }

    const { summary, hasDependencies } = await getUnitDependencySummary(unit);
    if (hasDependencies) {
      return next(createError(400, `Cannot delete this unit because it already has historical records (${formatUnitDependencySummary(
        summary
      )}). Archive the unit instead of deleting it.`));
    }

    const propertyId = normalizePropertyId(unit.property);

    await Unit.findByIdAndDelete(req.params.id);

    if (propertyId) {
      await updatePropertyUnitCounts(propertyId);
    }

    return res.status(200).json({
      success: true,
      message: "Unit deleted successfully",
    });
  } catch (err) {
    next(err);
  }
};

// UPDATE UNIT STATUS
export const updateUnitStatus = async (req, res, next) => {
  try {
    const { status } = req.body;

    const result = await loadUnitWithAccessCheck(req, req.params.id);
    if (result.error) {
      return next(createError(result.error.status, result.error.message));
    }

    const unit = result.unit;
    const requestedStatus = normalizeUnitStatus(status, unit.status);
    const statusValidation = await validateUnitStatusChange({
      unit,
      requestedStatus,
      allowOccupiedWithoutTenant: false,
    });

    if (!statusValidation.ok) {
      return next(createError(400, statusValidation.message));
    }

    unit.status = requestedStatus;

    if (requestedStatus === "vacant") {
      unit.isVacant = true;
      unit.vacantSince = new Date();
      unit.daysVacant = 0;
    } else {
      unit.isVacant = false;
      unit.vacantSince = null;
      unit.daysVacant = 0;
    }

    const updatedUnit = await unit.save();
    await updatePropertyUnitCounts(updatedUnit.property);

    return res.status(200).json(updatedUnit);
  } catch (err) {
    next(err);
  }
};

// Convenience bulk action: writes the same explicit rent-tax decision onto every unit under a
// property in one click. Not a parallel source of truth — invoicing always reads each unit's own
// stored `rentTaxSettings` (see resolveInvoiceTaxability in services/taxCalculationService.js),
// this just saves clicking into every unit individually.
export const bulkSetUnitRentTaxSettings = async (req, res, next) => {
  try {
    const businessId = resolveBusinessId(req);
    if (!businessId) {
      return next(createError(400, "Business context is required."));
    }

    const property = await Property.findOne({
      _id: req.params.propertyId,
      business: businessId,
    }).lean();
    if (!property) {
      return next(createError(404, "Selected property was not found."));
    }

    const sanitized = sanitizeRentTaxSettings(req.body.rentTaxSettings);
    if (sanitized === undefined) {
      return next(createError(400, "rentTaxSettings is required."));
    }

    const result = await Unit.updateMany(
      { property: property._id, business: businessId },
      { $set: { rentTaxSettings: sanitized } }
    );

    return res.status(200).json({ matched: result.matchedCount, modified: result.modifiedCount });
  } catch (err) {
    next(err);
  }
};

// GET AVAILABLE UNITS
export const getAvailableUnits = async (req, res, next) => {
  try {
    const { property } = req.query;
    const businessId = resolveBusinessId(req);

    if (!businessId) {
      return next(createError(400, "Business context is required to fetch available units"));
    }

    const filter = {
      business: businessId,
      status: "vacant",
      isVacant: true,
    };

    if (property) {
      const propertyDoc = await Property.findOne({ _id: property, business: businessId }).select(
        "_id"
      ).lean();

      if (!propertyDoc) {
        return next(createError(404, "Selected property was not found."));
      }

      filter.property = property;
    }
    const scopedProperty = narrowToScope(await getPropertyScope(req), filter.property);
    if (scopedProperty !== undefined) filter.property = scopedProperty;

    const limit = Math.min(500, Math.max(1, parseInt(req.query.limit) || 200));

    const units = await Unit.find(filter)
      .populate("property", "propertyName propertyCode address")
      .sort({ rent: 1 })
      .limit(limit)
      .lean();

    return res.status(200).json(units);
  } catch (err) {
    next(err);
  }
};

// GET UNIT UTILITIES
export const getUnitUtilities = async (req, res, next) => {
  try {
    const result = await loadUnitWithAccessCheck(req, req.params.id);
    if (result.error) {
      return next(createError(result.error.status, result.error.message));
    }

    const unit = result.unit;
    const totalMonthlyAmount = await calculateTotalMonthlyAmount(unit);

    return res.status(200).json({
      utilities: unit.utilities || [],
      totalMonthlyAmount,
    });
  } catch (err) {
    next(err);
  }
};

// ADD UTILITY TO UNIT
export const addUtilityToUnit = async (req, res, next) => {
  try {
    const { utility, isIncluded = false, unitCharge = 0 } = req.body;

    const result = await loadUnitWithAccessCheck(req, req.params.id);
    if (result.error) {
      return next(createError(result.error.status, result.error.message));
    }

    const unit = result.unit;
    const normalizedUtility = typeof utility === "string" ? utility.trim() : "";

    if (!normalizedUtility) {
      return next(createError(400, "Utility is required"));
    }

    const existingIndex = (unit.utilities || []).findIndex(
      (u) => String(u.utility).toLowerCase() === String(normalizedUtility).toLowerCase()
    );

    if (existingIndex >= 0) {
      unit.utilities[existingIndex] = {
        utility: normalizedUtility,
        isIncluded: !!isIncluded,
        unitCharge: Number(unitCharge || 0),
      };
    } else {
      unit.utilities.push({
        utility: normalizedUtility,
        isIncluded: !!isIncluded,
        unitCharge: Number(unitCharge || 0),
      });
    }

    const updatedUnit = await unit.save();
    return res.status(200).json(updatedUnit);
  } catch (err) {
    next(err);
  }
};

// REMOVE UTILITY FROM UNIT
export const removeUtilityFromUnit = async (req, res, next) => {
  try {
    const { unitId, utilityId } = req.params;

    const result = await loadUnitWithAccessCheck(req, unitId);
    if (result.error) {
      return next(createError(result.error.status, result.error.message));
    }

    const unit = result.unit;

    unit.utilities = (unit.utilities || []).filter(
      (u) =>
        String(u._id) !== String(utilityId) &&
        String(u.utility).toLowerCase() !== String(utilityId).toLowerCase()
    );

    const updatedUnit = await unit.save();
    return res.status(200).json(updatedUnit);
  } catch (err) {
    next(err);
  }
};

// UPLOAD UNIT IMAGES (public listing photos)
export const uploadUnitImages = async (req, res, next) => {
  try {
    const result = await loadUnitWithAccessCheck(req, req.params.id);
    if (result.error) {
      return next(createError(result.error.status, result.error.message));
    }
    const unit = result.unit;

    const files = req.files || [];
    if (files.length === 0) {
      return next(createError(400, "No image files provided"));
    }

    const existingCount = (unit.images || []).length;
    if (existingCount + files.length > MAX_UNIT_IMAGES) {
      return next(
        createError(
          400,
          `A unit can have at most ${MAX_UNIT_IMAGES} images (${existingCount} already uploaded).`
        )
      );
    }

    const uploaded = await Promise.all(
      files.map((file) =>
        uploadBufferToCloudinary(file.buffer, {
          folder: `listings/units/${unit._id}`,
          resource_type: "image",
        })
      )
    );

    unit.images = [...(unit.images || []), ...uploaded.map((r) => r.secure_url)];
    const updatedUnit = await unit.save();

    return res.status(200).json({ success: true, images: updatedUnit.images });
  } catch (err) {
    next(err);
  }
};

// DELETE A SINGLE UNIT IMAGE
export const deleteUnitImage = async (req, res, next) => {
  try {
    const result = await loadUnitWithAccessCheck(req, req.params.id);
    if (result.error) {
      return next(createError(result.error.status, result.error.message));
    }
    const unit = result.unit;

    const { url } = req.body || {};
    if (!url || !(unit.images || []).includes(url)) {
      return next(createError(400, "Image not found on this unit"));
    }

    unit.images = (unit.images || []).filter((img) => img !== url);
    const updatedUnit = await unit.save();

    const publicId = publicIdFromCloudinaryUrl(url);
    if (publicId) await destroyCloudinaryAsset(publicId);

    return res.status(200).json({ success: true, images: updatedUnit.images });
  } catch (err) {
    next(err);
  }
};

// BULK IMPORT UNITS
export const bulkImportUnits = async (req, res, next) => {
  try {
    const { units: unitsData } = req.body;
    const businessId = resolveBusinessId(req);

    if (!businessId) {
      return next(createError(400, "Business context is required"));
    }
    if (!Array.isArray(unitsData) || unitsData.length === 0) {
      return next(createError(400, "No units data provided"));
    }

    const properties = await Property.find({ business: businessId }).select("_id propertyCode rentPerMeasure securityDeposits").limit(500).lean();
    const propertyCodeMap = new Map(
      properties.map((p) => [String(p.propertyCode || "").toLowerCase(), p])
    );

    // Loaded once, not per row — every imported unit's type is validated against this.
    const configuredUnitTypeNames = await loadConfiguredUnitTypeNames(businessId);

    // Phase 1: validate rows and build unit documents in memory (no DB writes)
    const validUnits = []; // each entry includes _importRow for error mapping
    const failed = [];

    for (let i = 0; i < unitsData.length; i++) {
      const row = unitsData[i];
      const property = propertyCodeMap.get(String(row.propertyCode || "").trim().toLowerCase());

      if (!property?._id) {
        failed.push({ row: i + 2, unitNumber: row.unitNumber, error: `Property code "${row.propertyCode}" not found` });
        continue;
      }

      const normalizedUnitNumber = typeof row.unitNumber === "string" ? row.unitNumber.trim() : String(row.unitNumber || "").trim();
      if (!normalizedUnitNumber) {
        failed.push({ row: i + 2, unitNumber: row.unitNumber, error: "Unit number is required" });
        continue;
      }

      let normalizedUnitType;
      try {
        normalizedUnitType = resolveUnitTypeAgainst(row.unitType, configuredUnitTypeNames);
      } catch (err) {
        failed.push({ row: i + 2, unitNumber: normalizedUnitNumber, error: err.message });
        continue;
      }

      const requestedStatus = normalizeUnitStatus(row.status || "vacant", "vacant");
      if (requestedStatus === "occupied") {
        failed.push({ row: i + 2, unitNumber: row.unitNumber, error: "Occupied units cannot be imported without a linked tenant. Import the unit as vacant, reserved, maintenance, or archived first." });
        continue;
      }

      const resolvedRent = calculateRentFromPropertyDefaults(property, row.areaSqFt, row.rent);
      const resolvedDeposit = calculateDepositFromPropertyDefaults(property, resolvedRent, row.deposit);

      validUnits.push({
        _importRow: i + 2,
        unitNumber: normalizedUnitNumber,
        property: property._id,
        unitType: normalizedUnitType,
        rent: resolvedRent,
        deposit: resolvedDeposit,
        status: requestedStatus,
        isVacant: requestedStatus === "vacant",
        vacantSince: requestedStatus === "vacant" ? new Date() : null,
        daysVacant: 0,
        amenities: sanitizeAmenities(row.amenities),
        utilities: sanitizeUtilities(row.utilities),
        billingFrequency: row.billingFrequency || row.billingPeriodKey || "monthly",
        billingPeriodKey: row.billingPeriodKey || row.billingFrequency || "monthly",
        description: row.description || "",
        areaSqFt: Number(row.areaSqFt || 0),
        business: businessId,
      });
    }

    // Phase 2: batch insert all valid units in a single DB round-trip
    const successful = [];
    const touchedPropertyIds = new Set();

    if (validUnits.length > 0) {
      const docsToInsert = validUnits.map(({ _importRow, ...doc }) => {
        const _id = new mongoose.Types.ObjectId();
        return { _id, ...doc, slug: slugifyWithSuffix(doc.unitNumber, _id) };
      });

      let insertedDocs = [];
      let writeErrors = [];

      try {
        insertedDocs = await Unit.insertMany(docsToInsert, { ordered: false });
      } catch (bulkErr) {
        if (bulkErr.name === "MongoBulkWriteError" || bulkErr.writeErrors) {
          insertedDocs = bulkErr.insertedDocs || [];
          writeErrors = bulkErr.writeErrors || [];
        } else {
          throw bulkErr;
        }
      }

      for (const u of insertedDocs) {
        successful.push({ _id: u._id, unitNumber: u.unitNumber });
        touchedPropertyIds.add(String(u.property));
      }

      for (const writeError of writeErrors) {
        const failedUnit = validUnits[writeError.index];
        let errorMessage = writeError.errmsg || "Failed to import unit";
        if (writeError.code === 11000) {
          errorMessage = "A unit with this number already exists for this property";
        }
        failed.push({ row: failedUnit._importRow, unitNumber: failedUnit.unitNumber, error: errorMessage });
      }
    }

    // Phase 3: update property unit counts in parallel
    await Promise.all([...touchedPropertyIds].map((propertyId) => updatePropertyUnitCounts(propertyId)));

    const allFailed = successful.length === 0 && failed.length > 0;
    return res.status(200).json({
      success: !allFailed,
      data: {
        successful,
        failed,
        totalProcessed: unitsData.length,
        successCount: successful.length,
        failureCount: failed.length,
      },
    });
  } catch (err) {
    next(err);
  }
};
