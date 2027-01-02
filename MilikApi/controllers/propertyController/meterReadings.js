import mongoose from "mongoose";
import { getLastSentByRecord } from "../../utils/recordSendLookup.js";
import { escapeRegex } from "../../utils/escapeRegex.js";
import { getPropertyScope } from "../../utils/propertyScope.js";
import MeterReading from "../../models/MeterReading.js";
import Property from "../../models/Property.js";
import Unit from "../../models/Unit.js";
import Tenant from "../../models/Tenant.js";
import Utility from "../../models/Utility.js";
import CompanySettings from "../../models/CompanySettings.js";
import { createTenantInvoiceRecord, BATCH_INVOICE_RECOMPUTE_JOB } from "./tenantInvoices.js";
import { resolvePropertyAccountingContext } from "../../services/propertyAccountingService.js";
import { ensureSystemChartOfAccounts } from "../../services/chartOfAccountsService.js";
import { enqueueJob } from "../../services/jobQueue.js";
import { resolveAuditActorUserId } from "../../utils/systemActor.js";
import { getAccessibleCompanyIds, hasCompanyActionPermission } from "../../utils/permissionControl.js";
import { attachResolvedCompany } from "../verifyToken.js";
import { createError } from "../../utils/error.js";
import { resolveBusinessId } from "../../utils/requestContext.js";

// "scheduled" is an unbilled reading waiting for its billing period, so it counts wherever a
// draft does.
const UNBILLED_STATUSES = ["draft", "scheduled"];
const PREVIOUS_READING_STATUSES = [...UNBILLED_STATUSES, "billed"];
const DUPLICATE_BLOCKING_STATUSES = [...UNBILLED_STATUSES, "billed"];
const ACTIVE_TENANT_STATUSES = ["active", "overdue"];

// Billing periods are Nairobi calendar months. Africa/Nairobi is UTC+3 all year (no daylight
// saving), so the month maths is done explicitly here and does not depend on the server's TZ.
const EAT_OFFSET_MS = 3 * 60 * 60 * 1000;
const BILL_CLAIM_TTL_MS = 5 * 60 * 1000;

/** Nairobi midnight on the 1st of a "YYYY-MM" billing period, or null if it isn't one. */
export const meterPeriodStart = (billingPeriod) => {
  const match = /^(\d{4})-(\d{2})$/.exec(String(billingPeriod || "").trim());
  if (!match) return null;
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 1) - EAT_OFFSET_MS);
};

const nairobiMonthOf = (date) => {
  const shifted = new Date(new Date(date).getTime() + EAT_OFFSET_MS);
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, "0")}`;
};

/**
 * A meter bill is dated inside its billing period: the reading date when it falls in the period,
 * otherwise the period's first day (a January reading taken on 31 Dec is billed on 1 Jan).
 */
export const defaultMeterInvoiceDate = ({ readingDate, billingPeriod }) => {
  const start = meterPeriodStart(billingPeriod);
  const date = normalizeDate(readingDate);
  if (!start || nairobiMonthOf(date) === String(billingPeriod).trim()) return date;
  return start;
};

const formatNairobiDate = (date) =>
  new Date(date)
    .toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Africa/Nairobi" })
    .replace("Sept", "Sep");

const normalizeDate = (value, fallback = new Date()) => {
  const date = value ? new Date(value) : new Date(fallback);
  return Number.isNaN(date.getTime()) ? new Date(fallback) : date;
};

const normalizeAmount = (value, fallback = 0) => {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
};

const toPeriodKey = (value, fallbackDate = new Date()) => {
  if (value && /^\d{4}-\d{2}$/.test(String(value).trim())) {
    return String(value).trim();
  }

  const date = normalizeDate(value, fallbackDate);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  return `${year}-${month}`;
};

const ensureBusinessAccess = (req, businessId) => {
  const normalizedBusinessId = String(businessId || "").trim();
  if (!normalizedBusinessId) {
    const error = new Error("Business context is required.");
    error.statusCode = 400;
    throw error;
  }

  if (req.user?.isSystemAdmin || req.user?.superAdminAccess) {
    return normalizedBusinessId;
  }

  const accessibleCompanies = getAccessibleCompanyIds(req.user || {});
  const authenticatedCompanyId = String(req.user?.company?._id || req.user?.company || "").trim();

  if (
    normalizedBusinessId === authenticatedCompanyId ||
    accessibleCompanies.includes(normalizedBusinessId)
  ) {
    return normalizedBusinessId;
  }

  const error = new Error("Not authorized to access records for this company.");
  error.statusCode = 403;
  throw error;
};

const ensureReadingAccess = (req, reading) =>
  ensureBusinessAccess(req, String(reading?.business || ""));


const resolveActorUserId = async (req, options = {}) => {
  const {
    businessId: explicitBusinessId = null,
    candidateUserIds = [],
  } = options || {};

  return resolveAuditActorUserId({
    req,
    businessId: explicitBusinessId || resolveBusinessId(req),
    candidateUserIds: [...candidateUserIds, req.body?.createdBy || null],
    fallbackErrorMessage: "No valid company user could be resolved for meter reading attribution.",
  });
};

const populateReadingQuery = (query) =>
  query
    .populate("property", "propertyName propertyCode")
    .populate("unit", "unitNumber")
    .populate("tenant", "name tenantCode")
    .populate("billedInvoice", "_id invoiceNumber status amount dueDate")
    .lean();

const findActiveTenantForUnit = async ({ businessId, unitId }) => {
  if (!businessId || !unitId) return null;

  return Tenant.findOne({
    business: businessId,
    $or: [{ unit: unitId }, { additionalUnits: unitId }],
    status: { $in: ACTIVE_TENANT_STATUSES },
  })
    .sort({ moveInDate: -1, createdAt: -1 })
    .select("_id name unit business status")
    .lean();
};

const resolveUtilityRate = async ({ businessId, unitDoc, utilityType, providedRate }) => {
  const directRate = normalizeAmount(providedRate, NaN);
  if (Number.isFinite(directRate) && directRate >= 0) {
    return directRate;
  }

  const normalizedUtility = String(utilityType || "").trim().toLowerCase();

  const unitUtility = (unitDoc?.utilities || []).find(
    (item) => String(item?.utility || "").trim().toLowerCase() === normalizedUtility
  );

  if (unitUtility && Number.isFinite(Number(unitUtility.unitCharge))) {
    return Number(unitUtility.unitCharge || 0);
  }

  const [propertyDoc, utilityDoc, settings] = await Promise.all([
    Property.findById(unitDoc?.property).select("utilityRates").lean(),
    Utility.findOne({
      business: businessId,
      name: { $regex: `^${String(utilityType || "").trim()}$`, $options: "i" },
      isActive: true,
    }).select("unitCost").lean(),
    CompanySettings.findOne({ company: businessId }).select("utilityTypes").lean(),
  ]);

  const propertyRate = (propertyDoc?.utilityRates || []).find(
    (r) => String(r?.utilityType || "").trim().toLowerCase() === normalizedUtility && r?.isActive !== false
  );
  if (propertyRate && Number.isFinite(Number(propertyRate.unitCost))) {
    return Number(propertyRate.unitCost || 0);
  }

  if (utilityDoc && Number.isFinite(Number(utilityDoc.unitCost))) {
    return Number(utilityDoc.unitCost || 0);
  }

  return 0;
};

const getPreviousReadingValue = async ({
  businessId,
  propertyId,
  unitId,
  utilityType,
  billingPeriod = null,
  readingDate = null,
  excludeId = null,
}) => {
  const query = {
    business: businessId,
    property: propertyId,
    unit: unitId,
    utilityType: { $regex: `^${String(utilityType || "").trim()}$`, $options: "i" },
    status: { $in: PREVIOUS_READING_STATUSES },
  };

  if (billingPeriod && /^\d{4}-\d{2}$/.test(String(billingPeriod))) {
    query.billingPeriod = { $lt: String(billingPeriod) };
  } else if (readingDate) {
    query.readingDate = { $lte: normalizeDate(readingDate) };
  }

  if (excludeId && mongoose.Types.ObjectId.isValid(String(excludeId))) {
    query._id = { $ne: excludeId };
  }

  const previous = await MeterReading.findOne(query)
    .sort({ billingPeriod: -1, readingDate: -1, createdAt: -1 })
    .select("currentReading")
    .lean();

  return Number(previous?.currentReading || 0);
};

const computeConsumption = ({ previousReading, currentReading, isMeterReset }) => {
  const prev = normalizeAmount(previousReading, 0);
  const curr = normalizeAmount(currentReading, 0);

  if (curr < prev && !isMeterReset) {
    throw createError(400, "Current reading cannot be less than previous reading unless meter reset is enabled.");
  }

  const unitsConsumed = isMeterReset ? curr : curr - prev;
  if (unitsConsumed < 0) {
    throw createError(400, "Units consumed cannot be negative.");
  }

  return {
    previousReading: prev,
    currentReading: curr,
    unitsConsumed,
  };
};

const ensureReadingContext = async ({ businessId, propertyId, unitId, tenantId = null }) => {
  const [propertyDoc, unitDoc] = await Promise.all([
    Property.findOne({ _id: propertyId, business: businessId })
      .select("_id landlord business propertyName")
      .lean(),
    Unit.findOne({ _id: unitId, business: businessId })
      .select("_id property unitNumber utilities business")
      .lean(),
  ]);

  if (!propertyDoc) {
    throw createError(400, "Property not found for this business.");
  }

  if (!unitDoc) {
    throw createError(400, "Unit not found for this business.");
  }

  if (String(unitDoc.property) !== String(propertyDoc._id)) {
    throw createError(400, "Selected unit does not belong to the selected property.");
  }

  let tenantDoc = null;
  if (tenantId && mongoose.Types.ObjectId.isValid(String(tenantId))) {
    tenantDoc = await Tenant.findOne({
      _id: tenantId,
      business: businessId,
      $or: [{ unit: unitId }, { additionalUnits: unitId }],
    })
      .select("_id name unit business status")
      .lean();
  }

  if (!tenantDoc) {
    tenantDoc = await findActiveTenantForUnit({ businessId, unitId });
  }

  return { propertyDoc, unitDoc, tenantDoc };
};

const checkDuplicateReading = async ({ businessId, unitId, utilityType, billingPeriod, excludeId = null }) => {
  const query = {
    business: businessId,
    unit: unitId,
    utilityType: { $regex: `^${String(utilityType || "").trim()}$`, $options: "i" },
    billingPeriod,
    status: { $in: DUPLICATE_BLOCKING_STATUSES },
  };

  if (excludeId && mongoose.Types.ObjectId.isValid(String(excludeId))) {
    query._id = { $ne: excludeId };
  }

  const existing = await MeterReading.findOne(query).select("_id status billedInvoice").lean();
  if (existing) {
    throw createError(400, "A meter reading already exists for this unit, utility, and billing period.");
  }
};

const buildReadingPayload = async ({ req, existingReading = null }) => {
  const businessId = existingReading?.business ? String(existingReading.business) : resolveBusinessId(req);
  const scopedBusinessId = ensureBusinessAccess(req, businessId);

  const propertyId = req.body.property || existingReading?.property;
  const unitId = req.body.unit || existingReading?.unit;
  const utilityType = String(req.body.utilityType || existingReading?.utilityType || "").trim();
  const billingPeriod = toPeriodKey(
    req.body.billingPeriod || existingReading?.billingPeriod,
    req.body.readingDate || existingReading?.readingDate || new Date()
  );
  const readingDate = normalizeDate(req.body.readingDate || existingReading?.readingDate || new Date());
  const isMeterReset =
    req.body.isMeterReset !== undefined
      ? Boolean(req.body.isMeterReset)
      : Boolean(existingReading?.isMeterReset || false);

  if (!propertyId || !unitId || !utilityType) {
    throw createError(400, "Property, unit, and utility type are required.");
  }

  const { propertyDoc, unitDoc, tenantDoc } = await ensureReadingContext({
    businessId: scopedBusinessId,
    propertyId,
    unitId,
    tenantId: req.body.tenant || existingReading?.tenant || null,
  });

  const previousReadingRaw =
    req.body.previousReading !== undefined && req.body.previousReading !== null && req.body.previousReading !== ""
      ? req.body.previousReading
      : existingReading?.previousReading !== undefined && existingReading?.previousReading !== null
      ? existingReading.previousReading
      : await getPreviousReadingValue({
          businessId: scopedBusinessId,
          propertyId,
          unitId,
          utilityType,
          billingPeriod,
          readingDate,
          excludeId: existingReading?._id || null,
        });

  const { previousReading, currentReading, unitsConsumed } = computeConsumption({
    previousReading: previousReadingRaw,
    currentReading:
      req.body.currentReading !== undefined && req.body.currentReading !== null
        ? req.body.currentReading
        : existingReading?.currentReading,
    isMeterReset,
  });

  const rate = await resolveUtilityRate({
    businessId: scopedBusinessId,
    unitDoc,
    utilityType,
    providedRate: req.body.rate !== undefined ? req.body.rate : existingReading?.rate,
  });

  const calculatedAmount = Number((unitsConsumed * Number(rate || 0)).toFixed(2));
  const suppliedAmount =
    req.body.amount !== undefined && req.body.amount !== null && req.body.amount !== ""
      ? normalizeAmount(req.body.amount, calculatedAmount)
      : calculatedAmount;

  return {
    business: scopedBusinessId,
    property: propertyDoc._id,
    unit: unitDoc._id,
    tenant: tenantDoc?._id || null,
    utilityType,
    meterNumber: String(req.body.meterNumber ?? existingReading?.meterNumber ?? "").trim(),
    billingPeriod,
    readingDate,
    previousReading,
    currentReading,
    unitsConsumed,
    rate: Number(rate || 0),
    amount: Number(suppliedAmount.toFixed(2)),
    isMeterReset,
    notes: String(req.body.notes ?? existingReading?.notes ?? "").trim(),
    status: existingReading?.status || "draft",
  };
};

const invokeInvoiceDeletionForMeterReading = async ({ req, invoiceId }) => {
  const { deleteTenantInvoice } = await import("./tenantInvoices.js");

  return new Promise((resolve, reject) => {
    let resolved = false;
    const response = {
      statusCode: 200,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(payload) {
        resolved = true;
        resolve({ statusCode: this.statusCode || 200, payload });
        return this;
      },
    };

    Promise.resolve(
      deleteTenantInvoice(
        {
          ...req,
          params: { ...(req.params || {}), id: String(invoiceId) },
        },
        response
      )
    )
      .then(() => {
        if (!resolved) {
          resolve({ statusCode: response.statusCode || 200, payload: null });
        }
      })
      .catch(reject);
  });
};

const softDeleteReading = async ({ reading, actorUserId = null, reason = "", deletedInvoiceId = null }) => {
  const existingNotes = String(reading.notes || "").trim();
  const auditNote = String(reason || "Meter reading deleted.").trim();

  reading.status = "deleted";
  reading.deletedAt = new Date();
  reading.deletedBy = actorUserId || null;
  reading.deletionReason = auditNote;
  reading.deletedInvoice = deletedInvoiceId || reading.deletedInvoice || null;
  reading.billedInvoice = null;
  reading.billedAt = null;
  reading.updatedBy = actorUserId || reading.updatedBy || null;
  reading.notes = existingNotes ? `${existingNotes}\n[Deleted] ${auditNote}` : `[Deleted] ${auditNote}`;
  await reading.save();

  return populateReadingQuery(MeterReading.findById(reading._id));
};

const resolveBillableTenantForReading = async (reading) => {
  if (reading?.tenant) {
    const linkedTenant = await Tenant.findOne({
      _id: reading.tenant,
      business: reading.business,
      $or: [{ unit: reading.unit }, { additionalUnits: reading.unit }],
      status: { $in: ACTIVE_TENANT_STATUSES },
    })
      .select("_id name")
      .lean();

    if (linkedTenant?._id) {
      return linkedTenant;
    }

    throw createError(400,
      "The linked tenant on this draft meter reading is no longer active on the unit. Edit the draft reading and attach the correct current tenant before billing."
    );
  }

  const activeTenant = await findActiveTenantForUnit({
    businessId: reading.business,
    unitId: reading.unit,
  });

  if (activeTenant?._id) {
    return activeTenant;
  }

  throw createError(400,
    "No active tenant is linked to this meter reading's unit. Attach the correct tenant before billing."
  );
};

export const getMeterReadings = async (req, res, next) => {
  try {
    const businessId = ensureBusinessAccess(req, resolveBusinessId(req));

    const query = { business: businessId };
    if (req.query.property) query.property = req.query.property;
    if (req.query.unit) query.unit = req.query.unit;
    if (req.query.tenant) query.tenant = req.query.tenant;
    if (req.query.status) {
      query.status = req.query.status;
    } else {
      query.status = { $nin: ["deleted", "void"] };
    }
    if (req.query.billingPeriod) query.billingPeriod = toPeriodKey(req.query.billingPeriod);
    if (req.query.utilityType) {
      query.utilityType = { $regex: `^${escapeRegex(String(req.query.utilityType).trim())}$`, $options: "i" };
    }

    const foPropertyIds = await getPropertyScope(req);
    if (foPropertyIds !== null) {
      if (query.property) {
        const foSet = new Set(foPropertyIds.map(String));
        if (!foSet.has(String(query.property))) {
          return res.status(200).json({ success: true, data: [], total: 0, page: 1, pages: 1, scheduledCount: 0, scheduledAmount: 0 });
        }
      } else {
        query.property = { $in: foPropertyIds };
      }
    }

    const pageNum = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const limitNum = Math.min(Math.max(parseInt(req.query.limit, 10) || 5000, 1), 5000);

    // Readings waiting on the billing schedule, across the whole filter (not just this page).
    const scheduledOnly = !req.query.status || req.query.status === "scheduled";
    // (find, not aggregate, so mongoose casts the string ids in the filter; scheduled readings are few)
    const [readings, total, scheduledRows] = await Promise.all([
      populateReadingQuery(MeterReading.find(query))
        .sort({ readingDate: -1, createdAt: -1 })
        .skip((pageNum - 1) * limitNum)
        .limit(limitNum),
      MeterReading.countDocuments(query),
      scheduledOnly ? MeterReading.find({ ...query, status: "scheduled" }).select("amount -_id").lean() : [],
    ]);
    const scheduledCount = scheduledRows.length;
    const scheduledAmount = Number(scheduledRows.reduce((sum, row) => sum + Number(row.amount || 0), 0).toFixed(2));

    const lastSmsByReading = await getLastSentByRecord({ businessId, contextTypes: ["meter_reading"], recordIds: readings.map((r) => r._id) });
    const readingsWithSms = readings.map((r) => ({ ...(r.toObject ? r.toObject() : r), lastSmsAt: lastSmsByReading.get(String(r._id))?.sms || null, lastEmailAt: lastSmsByReading.get(String(r._id))?.email || null }));

    return res.status(200).json({
      success: true,
      data: readingsWithSms,
      total,
      page: pageNum,
      pages: Math.ceil(total / limitNum),
      scheduledCount,
      scheduledAmount,
    });
  } catch (err) {
    next(err);
  }
};

export const createMeterReading = async (req, res, next) => {
  try {
    const payload = await buildReadingPayload({ req });

    await checkDuplicateReading({
      businessId: payload.business,
      unitId: payload.unit,
      utilityType: payload.utilityType,
      billingPeriod: payload.billingPeriod,
    });

    const actorUserId = await resolveActorUserId(req, { businessId: payload.business });

    const reading = await MeterReading.create({
      ...payload,
      createdBy: actorUserId,
      updatedBy: actorUserId,
    });

    const populated = await populateReadingQuery(MeterReading.findById(reading._id));
    return res.status(201).json(populated);
  } catch (err) {
    if (
      err.message?.includes("already exists") ||
      err.message?.includes("cannot be less") ||
      err.message?.includes("cannot be negative")
    ) {
      return next(createError(400, err.message));
    }
    next(err);
  }
};

export const createMeterReadingsBatch = async (req, res, next) => {
  try {
    const businessId = ensureBusinessAccess(req, resolveBusinessId(req));

    const propertyId = req.body.property;
    const utilityType = String(req.body.utilityType || "").trim();
    const billingPeriod = toPeriodKey(req.body.billingPeriod, req.body.readingDate || new Date());
    const readingDate = normalizeDate(req.body.readingDate || new Date());
    const isMeterReset = Boolean(req.body.isMeterReset);
    const rows = Array.isArray(req.body.readings) ? req.body.readings : [];

    if (!propertyId || !utilityType || !billingPeriod) {
      return next(createError(400, "Property, utility type, and billing period are required."));
    }

    if (!rows.length) {
      return next(createError(400, "At least one reading row is required."));
    }

    const propertyDoc = await Property.findOne({ _id: propertyId, business: businessId })
      .select("_id landlord business propertyName utilityRates")
      .lean();

    if (!propertyDoc) {
      return next(createError(404, "Property not found for this business."));
    }

    const unitIds = Array.from(
      new Set(
        rows
          .map((row) => String(row?.unit || "").trim())
          .filter((id) => mongoose.Types.ObjectId.isValid(id))
      )
    );

    if (!unitIds.length) {
      return next(createError(400, "No valid unit rows were provided."));
    }

    const [unitDocs, activeTenants, previousReadings, duplicateReadings, utilityDoc] = await Promise.all([
      Unit.find({ _id: { $in: unitIds }, business: businessId, property: propertyId })
        .select("_id property unitNumber utilities business")
        .lean(),
      Tenant.find({
        business: businessId,
        $or: [{ unit: { $in: unitIds } }, { additionalUnits: { $in: unitIds } }],
        status: { $in: ACTIVE_TENANT_STATUSES },
      })
        .select("_id name unit additionalUnits status moveInDate createdAt")
        .sort({ moveInDate: -1, createdAt: -1 })
        .lean(),
      MeterReading.find({
        business: businessId,
        property: propertyId,
        unit: { $in: unitIds },
        utilityType: { $regex: `^${String(utilityType).trim()}$`, $options: "i" },
        status: { $in: PREVIOUS_READING_STATUSES },
        billingPeriod: { $lt: billingPeriod },
      })
        .select("unit currentReading billingPeriod readingDate createdAt")
        .sort({ billingPeriod: -1, readingDate: -1, createdAt: -1 })
        .lean(),
      MeterReading.find({
        business: businessId,
        unit: { $in: unitIds },
        utilityType: { $regex: `^${String(utilityType).trim()}$`, $options: "i" },
        billingPeriod,
        status: { $in: DUPLICATE_BLOCKING_STATUSES },
      })
        .select("unit")
        .lean(),
      Utility.findOne({
        business: businessId,
        name: { $regex: `^${String(utilityType).trim()}$`, $options: "i" },
        isActive: true,
      })
        .select("unitCost")
        .lean(),
    ]);

    const unitMap = new Map(unitDocs.map((unit) => [String(unit._id), unit]));

    const tenantByUnit = new Map();
    activeTenants.forEach((tenant) => {
      const candidateUnitIds = [String(tenant.unit || ""), ...(tenant.additionalUnits || []).map(String)];
      candidateUnitIds.forEach((uid) => {
        if (!tenantByUnit.has(uid)) {
          tenantByUnit.set(uid, tenant);
        }
      });
    });

    const previousByUnit = new Map();
    previousReadings.forEach((reading) => {
      const uid = String(reading.unit);
      if (!previousByUnit.has(uid)) {
        previousByUnit.set(uid, Number(reading.currentReading || 0));
      }
    });

    const duplicateUnitSet = new Set(duplicateReadings.map((reading) => String(reading.unit)));

    const propertyRate = (propertyDoc.utilityRates || []).find(
      (r) =>
        String(r?.utilityType || "").trim().toLowerCase() === utilityType.toLowerCase() &&
        r?.isActive !== false
    );

    const resolveRowRate = ({ unitDoc, providedRate }) => {
      const directRate = normalizeAmount(providedRate, NaN);
      if (Number.isFinite(directRate) && directRate >= 0) {
        return directRate;
      }

      const unitUtility = (unitDoc?.utilities || []).find(
        (item) => String(item?.utility || "").trim().toLowerCase() === utilityType.toLowerCase()
      );
      if (unitUtility && Number.isFinite(Number(unitUtility.unitCharge))) {
        return Number(unitUtility.unitCharge || 0);
      }

      if (propertyRate && Number.isFinite(Number(propertyRate.unitCost))) {
        return Number(propertyRate.unitCost || 0);
      }

      if (utilityDoc && Number.isFinite(Number(utilityDoc.unitCost))) {
        return Number(utilityDoc.unitCost || 0);
      }

      return 0;
    };

    const actorUserId = await resolveActorUserId(req, { businessId });

    const toCreate = [];
    const skipped = [];

    rows.forEach((row) => {
      const unitId = String(row?.unit || "").trim();
      const unitDoc = unitMap.get(unitId);

      if (!unitDoc) {
        skipped.push({ unit: unitId, reason: "Unit not found for this property." });
        return;
      }

      if (duplicateUnitSet.has(unitId)) {
        skipped.push({
          unit: unitId,
          unitNumber: unitDoc.unitNumber,
          reason: "A meter reading already exists for this unit, utility, and billing period.",
        });
        return;
      }

      const currentReadingRaw = row?.currentReading;
      if (currentReadingRaw === undefined || currentReadingRaw === null || currentReadingRaw === "") {
        skipped.push({ unit: unitId, unitNumber: unitDoc.unitNumber, reason: "Current reading is required." });
        return;
      }

      const previousReadingRaw =
        row?.previousReading !== undefined && row?.previousReading !== null && row?.previousReading !== ""
          ? row.previousReading
          : previousByUnit.get(unitId) || 0;

      let consumption;
      try {
        consumption = computeConsumption({
          previousReading: previousReadingRaw,
          currentReading: currentReadingRaw,
          isMeterReset,
        });
      } catch (err) {
        skipped.push({ unit: unitId, unitNumber: unitDoc.unitNumber, reason: err.message });
        return;
      }

      const rate = resolveRowRate({ unitDoc, providedRate: row?.rate });
      const amount = Number((consumption.unitsConsumed * rate).toFixed(2));

      const tenantId =
        row?.tenant && mongoose.Types.ObjectId.isValid(String(row.tenant))
          ? row.tenant
          : tenantByUnit.get(unitId)?._id || null;

      toCreate.push({
        business: businessId,
        property: propertyDoc._id,
        unit: unitDoc._id,
        tenant: tenantId,
        utilityType,
        meterNumber: String(row?.meterNumber ?? "").trim(),
        billingPeriod,
        readingDate,
        previousReading: consumption.previousReading,
        currentReading: consumption.currentReading,
        unitsConsumed: consumption.unitsConsumed,
        rate: Number(rate || 0),
        amount,
        isMeterReset,
        notes: String(row?.notes ?? "").trim(),
        status: "draft",
        createdBy: actorUserId,
        updatedBy: actorUserId,
      });
    });

    let createdReadings = [];
    if (toCreate.length) {
      const inserted = await MeterReading.insertMany(toCreate);
      const insertedIds = inserted.map((doc) => doc._id);
      createdReadings = await populateReadingQuery(MeterReading.find({ _id: { $in: insertedIds } })).sort({
        readingDate: -1,
        createdAt: -1,
      });
    }

    return res.status(201).json({
      created: createdReadings,
      skipped,
      createdCount: createdReadings.length,
      skippedCount: skipped.length,
    });
  } catch (err) {
    next(err);
  }
};

export const updateMeterReading = async (req, res, next) => {
  try {
    const reading = await MeterReading.findById(req.params.id);
    if (!reading) {
      return next(createError(404, "Meter reading not found."));
    }

    ensureReadingAccess(req, reading);

    if (!UNBILLED_STATUSES.includes(reading.status)) {
      return next(createError(400, "Only draft or scheduled meter readings can be edited."));
    }

    const payload = await buildReadingPayload({ req, existingReading: reading });

    await checkDuplicateReading({
      businessId: payload.business,
      unitId: payload.unit,
      utilityType: payload.utilityType,
      billingPeriod: payload.billingPeriod,
      excludeId: reading._id,
    });

    Object.assign(reading, payload, {
      updatedBy: await resolveActorUserId(req, { businessId: payload.business }),
    });
    // A scheduled reading stays scheduled and follows its (possibly new) billing period. If that
    // period has already started, the next daily run bills it.
    if (reading.status === "scheduled") {
      reading.scheduledFor = meterPeriodStart(reading.billingPeriod);
    }

    await reading.save();

    const populated = await populateReadingQuery(MeterReading.findById(reading._id));
    return res.status(200).json(populated);
  } catch (err) {
    if (
      err.message?.includes("already exists") ||
      err.message?.includes("cannot be less") ||
      err.message?.includes("cannot be negative")
    ) {
      return next(createError(400, err.message));
    }
    next(err);
  }
};

export const deleteMeterReading = async (req, res, next) => {
  try {
    const reading = await MeterReading.findById(req.params.id);
    if (!reading) {
      return next(createError(404, "Meter reading not found."));
    }

    ensureReadingAccess(req, reading);

    if (reading.status === "deleted") {
      return next(createError(400, "This meter reading has already been deleted."));
    }

    const actorUserId = await resolveActorUserId(req, { businessId: String(reading.business || "") }).catch(() => null);

    if (reading.status === "billed" && reading.billedInvoice) {
      const invoiceDeletion = await invokeInvoiceDeletionForMeterReading({
        req,
        invoiceId: reading.billedInvoice,
      });

      if (Number(invoiceDeletion?.statusCode || 500) >= 400) {
        const payload = invoiceDeletion?.payload || {};
        return res.status(invoiceDeletion.statusCode || 400).json({
          message:
            payload?.error ||
            payload?.message ||
            "Failed to reverse the linked utility invoice for this meter reading.",
        });
      }

      const refreshedReading = await MeterReading.findById(reading._id);
      if (!refreshedReading) {
        return res.status(200).json({
          success: true,
          message: "Linked invoice reversed and meter reading removed successfully.",
        });
      }

      const deletedReading = await softDeleteReading({
        reading: refreshedReading,
        actorUserId,
        reason: `Meter reading deleted after reversing linked invoice ${reading.billedInvoice}.`,
        deletedInvoiceId: reading.billedInvoice,
      });

      return res.status(200).json({
        success: true,
        message: "Meter reading deleted and linked invoice reversed successfully.",
        reading: deletedReading,
        deletedId: refreshedReading._id,
      });
    }

    const deletedReading = await softDeleteReading({
      reading,
      actorUserId,
      reason:
        reading.status === "void"
          ? "Voided meter reading deleted from register."
          : reading.status === "scheduled"
          ? "Scheduled meter reading deleted from register (taken off the billing schedule)."
          : "Draft meter reading deleted from register.",
      deletedInvoiceId: null,
    });

    return res.status(200).json({
      success: true,
      message: "Meter reading deleted successfully.",
      reading: deletedReading,
      deletedId: reading._id,
    });
  } catch (err) {
    next(err);
  }
};

export const voidMeterReading = async (req, res, next) => {
  try {
    const reading = await MeterReading.findById(req.params.id);
    if (!reading) {
      return next(createError(404, "Meter reading not found."));
    }

    ensureReadingAccess(req, reading);

    if (reading.status === "deleted") {
      return next(createError(400, "Deleted meter readings cannot be voided."));
    }

    if (reading.status === "billed") {
      return next(createError(400, "Billed meter readings cannot be voided here because they are already linked to an invoice. Delete the meter reading to reverse the linked invoice correctly."));
    }

    if (reading.status === "void") {
      return next(createError(400, "This meter reading is already voided."));
    }

    const actorUserId = await resolveActorUserId(req, { businessId: String(reading.business || "") });
    reading.status = "void";
    reading.voidedAt = new Date();
    reading.voidedBy = actorUserId;
    reading.updatedBy = actorUserId;
    if (req.body?.notes) {
      reading.notes = String(req.body.notes).trim();
    }
    await reading.save();

    const populated = await populateReadingQuery(MeterReading.findById(reading._id));
    return res.status(200).json(populated);
  } catch (err) {
    next(err);
  }
};

// Whether this user may bill a reading before its billing period starts ("Bill now").
const canBillEarly = async (req) => {
  if (req.user?.isSystemAdmin || req.user?.superAdminAccess) return true;
  const company = await attachResolvedCompany(req);
  return hasCompanyActionPermission({
    user: req.user,
    company,
    moduleKey: "propertyManagement",
    resource: "meterReadings",
    action: "billEarly",
  });
};

// Two Bill clicks, or a click racing the daily job, must never create two invoices for one
// reading. The TenantInvoice {business, idempotencyKey} unique index can't be used for this: it
// ignores status, and cancelling a meter invoice puts its reading back to draft so it can be billed
// again (releaseMeterReadingLinkedToInvoice) — a fixed "meter_reading:<id>" key would block that
// re-bill forever, or worse hand back the cancelled invoice. So the reading itself is claimed
// atomically instead: only one caller can move billingClaimedAt from empty to "now". A claim older
// than BILL_CLAIM_TTL_MS is treated as abandoned (e.g. the process died mid-bill) and can be retaken.
const claimReadingForBilling = async (readingId) => {
  const now = new Date();
  const claimed = await MeterReading.findOneAndUpdate(
    {
      _id: readingId,
      status: { $in: UNBILLED_STATUSES },
      billedInvoice: null,
      $or: [
        { billingClaimedAt: null },
        { billingClaimedAt: { $lt: new Date(now.getTime() - BILL_CLAIM_TTL_MS) } },
      ],
    },
    { $set: { billingClaimedAt: now } },
    { new: true }
  );
  if (!claimed) {
    throw createError(409, "This meter reading is already billed or is being billed right now.");
  }
  return claimed;
};

const releaseBillingClaim = (reading) =>
  MeterReading.updateOne(
    { _id: reading._id, billingClaimedAt: reading.billingClaimedAt },
    { $set: { billingClaimedAt: null } }
  ).catch(() => null);

// Puts a reading whose billing period hasn't started on the schedule instead of billing it.
const scheduleReading = async ({ req, reading, periodStart, actorUserId = null }) => {
  if (reading.status !== "scheduled" || String(reading.scheduledFor?.getTime?.()) !== String(periodStart.getTime())) {
    const actor = actorUserId || (await resolveActorUserId(req, { businessId: String(reading.business || "") }).catch(() => null));
    const updated = await MeterReading.findOneAndUpdate(
      { _id: reading._id, status: { $in: UNBILLED_STATUSES }, billedInvoice: null },
      {
        $set: {
          status: "scheduled",
          scheduledFor: periodStart,
          ...(reading.status === "scheduled" ? {} : { scheduledAt: new Date(), scheduledBy: actor }),
          updatedBy: actor || reading.updatedBy || null,
        },
      },
      { new: true }
    );
    if (!updated) throw createError(409, "This meter reading is already billed or is being billed right now.");
  }

  return {
    scheduled: true,
    reading: await populateReadingQuery(MeterReading.findById(reading._id)),
    message: `Scheduled: bills on ${formatNairobiDate(periodStart)}`,
  };
};

// Shared by the single-item route, the batch-bill loop below and the daily scheduled-billing job
// (scheduledMeterBillingService.js). The batch loop passes a `batchContext` so
// createTenantInvoiceRecord reuses one set of property/unit/tenant/account caches across the whole
// batch instead of every reading cold-resolving its own; see the identical pattern in
// latePenalties.js's processLatePenalties.
//
// A reading whose billing period hasn't started (period start after now, Nairobi time) is put on
// the schedule instead of billed — unless billNow is asked for by someone with meterReadings.billEarly.
// Returns { scheduled: true, reading, message } in that case.
export const performBillMeterReading = async ({
  req,
  readingId,
  invoiceDate: invoiceDateOverride,
  dueDate: dueDateOverride,
  description: descriptionOverride,
  chartAccountId: chartAccountIdOverride,
  actorUserId: actorUserIdOverride = null,
  batchContext = null,
  billNow = false,
  billEarlyAllowed = false,
  now = new Date(),
}) => {
  const reading = await MeterReading.findById(readingId);
  if (!reading) {
    throw createError(404, "Meter reading not found.");
  }

  ensureReadingAccess(req, reading);

  if (reading.status === "void") {
    throw createError(400, "Voided meter readings cannot be billed.");
  }

  if (reading.status === "deleted") {
    throw createError(400, "Deleted meter readings cannot be billed.");
  }

  if (reading.status === "billed" || reading.billedInvoice) {
    throw createError(409, "This meter reading has already been billed.");
  }

  const periodStart = meterPeriodStart(reading.billingPeriod);
  const periodNotStarted = Boolean(periodStart) && periodStart.getTime() > new Date(now).getTime();

  if (periodNotStarted) {
    if (!billNow) {
      return scheduleReading({ req, reading, periodStart, actorUserId: actorUserIdOverride });
    }
    if (!billEarlyAllowed) {
      throw createError(
        403,
        `You don't have the right to bill a meter reading before its billing period starts (${reading.billingPeriod}). Leave it scheduled, or ask an administrator for "Bill a meter reading before its period starts".`
      );
    }
  }

  const accountingContext = await resolvePropertyAccountingContext({
    propertyId: reading.property,
    landlordId: null,
    businessId: reading.business,
  });

  const activeTenant = await resolveBillableTenantForReading(reading);

  const invoiceDate = invoiceDateOverride
    ? normalizeDate(invoiceDateOverride)
    : defaultMeterInvoiceDate({ readingDate: reading.readingDate, billingPeriod: reading.billingPeriod });
  const dueDate = normalizeDate(dueDateOverride || invoiceDate, invoiceDate);

  const invoiceDescription =
    descriptionOverride ||
    `${reading.utilityType} meter reading for ${reading.billingPeriod} (${reading.previousReading} to ${reading.currentReading}, ${reading.unitsConsumed} units @ ${reading.rate})`;

  const claimedReading = await claimReadingForBilling(reading._id);

  let creationResult;
  try {
    creationResult = await createTenantInvoiceRecord({
      req,
      payload: {
        business: String(reading.business),
        property: String(accountingContext.propertyId),
        landlord: String(accountingContext.landlordId),
        tenant: String(activeTenant._id),
        unit: String(reading.unit),
        category: "UTILITY_CHARGE",
        amount: Number(reading.amount || 0),
        description: invoiceDescription,
        invoiceDate,
        dueDate,
        chartAccountId: chartAccountIdOverride || null,
        metadata: {
          includeInLandlordStatement: true,
          includeInCategoryTotals: true,
          sourceTransactionType: "meter_reading",
          meterReadingId: String(reading._id),
          utilityType: reading.utilityType,
          meterUtilityType: reading.utilityType,
          billingPeriod: reading.billingPeriod,
        },
      },
      options: {
        ...(batchContext ? { skipEnsureSystemAccounts: true, deferPostProcessing: true, batchContext } : {}),
        ...(actorUserIdOverride ? { actorUserId: actorUserIdOverride } : {}),
        // "Bill now" before the period starts: the invoice is still dated the period start.
        allowFutureInvoiceDate: periodNotStarted && billNow && billEarlyAllowed,
      },
    });
  } catch (err) {
    await releaseBillingClaim(claimedReading);
    throw err;
  }

  const invoice = batchContext ? creationResult.invoice : creationResult;
  const touchedAccountIds = batchContext ? creationResult.touchedAccountIds || [] : [];

  const actorUserId = actorUserIdOverride || (await resolveActorUserId(req, { businessId: String(reading.business || "") }));
  reading.tenant = activeTenant._id;
  reading.status = "billed";
  reading.billedInvoice = invoice._id;
  reading.billedAt = new Date();
  reading.billingClaimedAt = null;
  reading.markModified("billingClaimedAt"); // the claim was set in the DB, not on this doc
  reading.updatedBy = actorUserId;
  await reading.save();

  const populatedReading = await populateReadingQuery(MeterReading.findById(reading._id));

  return {
    scheduled: false,
    reading: populatedReading,
    invoice,
    tenantId: String(activeTenant._id),
    touchedAccountIds,
    actorUserId,
  };
};

export const billMeterReading = async (req, res, next) => {
  try {
    const billNow = req.body?.billNow === true || req.body?.billNow === "true";
    const result = await performBillMeterReading({
      req,
      readingId: req.params.id,
      invoiceDate: req.body.invoiceDate,
      dueDate: req.body.dueDate,
      description: req.body.description,
      chartAccountId: req.body.chartAccountId,
      billNow,
      billEarlyAllowed: billNow ? await canBillEarly(req) : false,
    });

    if (result.scheduled) {
      return res.status(200).json({
        success: true,
        scheduled: true,
        data: result.reading,
        message: result.message,
      });
    }

    return res.status(200).json({
      message: "Meter reading billed successfully.",
      reading: result.reading,
      invoice: result.invoice,
      scheduled: false,
    });
  } catch (err) {
    next(err);
  }
};

// Takes a scheduled reading off the billing schedule: it goes back to an ordinary draft.
export const unscheduleMeterReading = async (req, res, next) => {
  try {
    const reading = await MeterReading.findById(req.params.id).select("business status").lean();
    if (!reading) {
      return next(createError(404, "Meter reading not found."));
    }

    ensureReadingAccess(req, reading);

    if (reading.status !== "scheduled") {
      return next(createError(400, "Only scheduled meter readings can be unscheduled."));
    }

    const actorUserId = await resolveActorUserId(req, { businessId: String(reading.business || "") }).catch(() => null);
    const updated = await MeterReading.findOneAndUpdate(
      { _id: reading._id, status: "scheduled", billedInvoice: null },
      {
        $set: { status: "draft", scheduledFor: null, scheduledAt: null, scheduledBy: null, ...(actorUserId ? { updatedBy: actorUserId } : {}) },
      },
      { new: true }
    );
    if (!updated) {
      return next(createError(409, "This meter reading was billed or changed just now. Refresh and try again."));
    }

    const populated = await populateReadingQuery(MeterReading.findById(reading._id));
    return res.status(200).json({ success: true, data: populated });
  } catch (err) {
    next(err);
  }
};

const invokeMeterReadingAction = ({ req, handler, readingId, body = {} }) => {
  return new Promise((resolve, reject) => {
    let settled = false;
    const response = {
      statusCode: 200,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(payload) {
        if (!settled) {
          settled = true;
          resolve({ statusCode: this.statusCode || 200, payload });
        }
        return this;
      },
    };
    const nextFn = (err) => {
      if (!settled) {
        settled = true;
        reject(err || new Error("Failed to process meter reading."));
      }
    };

    Promise.resolve(
      handler(
        {
          ...req,
          params: { ...(req.params || {}), id: String(readingId) },
          body: { ...(req.body || {}), ...body },
        },
        response,
        nextFn
      )
    ).catch((err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
  });
};

export const billMeterReadingsBatch = async (req, res, next) => {
  try {
    const ids = Array.isArray(req.body?.readingIds) ? req.body.readingIds : [];
    const validIds = Array.from(
      new Set(ids.map((id) => String(id || "").trim()).filter((id) => mongoose.Types.ObjectId.isValid(id)))
    );

    if (!validIds.length) {
      return next(createError(400, "At least one meter reading id is required."));
    }

    const billNow = req.body?.billNow === true || req.body?.billNow === "true";
    const billEarlyAllowed = billNow ? await canBillEarly(req) : false;

    const readings = await MeterReading.find({ _id: { $in: validIds } })
      .select("business property unit tenant readingDate")
      .lean();
    const readingById = new Map(readings.map((r) => [String(r._id), r]));

    const succeeded = [];
    const scheduled = [];
    const failed = [];

    // Group by business so one ensureSystemChartOfAccounts + one $in prefetch of property/unit/tenant
    // docs serves every reading in that company, instead of each reading in the batch cold-resolving
    // its own accounting context, posting account and tax config the way the single-item route does.
    const idsByBusiness = new Map();
    for (const readingId of validIds) {
      const readingDoc = readingById.get(readingId);
      if (!readingDoc) {
        failed.push({ id: readingId, reason: "Meter reading not found." });
        continue;
      }
      const businessKey = String(readingDoc.business);
      if (!idsByBusiness.has(businessKey)) idsByBusiness.set(businessKey, []);
      idsByBusiness.get(businessKey).push(readingId);
    }

    for (const [businessId, groupIds] of idsByBusiness) {
      const groupReadings = groupIds.map((id) => readingById.get(id));

      let batchContext = null;
      try {
        await ensureSystemChartOfAccounts(businessId);
        batchContext = {
          accountingContextCache: new Map(),
          propertyDocCache: new Map(),
          unitDocCache: new Map(),
          tenantDocCache: new Map(),
          postingAccountCache: new Map(),
          monthlyInvoiceCache: new Map(),
          companyTaxConfigCache: new Map(),
          receivableAccountCache: new Map(),
        };
        const uniquePropertyIds = [...new Set(groupReadings.map((r) => String(r.property || "")).filter(Boolean))];
        const uniqueUnitIds = [...new Set(groupReadings.map((r) => String(r.unit || "")).filter(Boolean))];
        const uniqueTenantIds = [...new Set(groupReadings.map((r) => String(r.tenant || "")).filter(Boolean))];
        const [prefetchedProperties, prefetchedUnits, prefetchedTenants] = await Promise.all([
          uniquePropertyIds.length ? Property.find({ _id: { $in: uniquePropertyIds }, business: businessId }).lean() : [],
          uniqueUnitIds.length ? Unit.find({ _id: { $in: uniqueUnitIds }, business: businessId }).lean() : [],
          uniqueTenantIds.length ? Tenant.find({ _id: { $in: uniqueTenantIds }, business: businessId }).lean() : [],
        ]);
        prefetchedProperties.forEach((doc) => batchContext.propertyDocCache.set([businessId, String(doc._id)].join(":"), Promise.resolve(doc)));
        prefetchedUnits.forEach((doc) => batchContext.unitDocCache.set([businessId, String(doc._id)].join(":"), Promise.resolve(doc)));
        prefetchedTenants.forEach((doc) => batchContext.tenantDocCache.set([businessId, String(doc._id)].join(":"), Promise.resolve(doc)));
      } catch {
        // A prefetch hiccup shouldn't fail the whole group — each reading just falls back to resolving cold.
        batchContext = null;
      }

      const actorUserId = await resolveActorUserId(req, { businessId }).catch(() => null);
      const touchedTenantIds = new Set();
      const touchedAccountIds = new Set();

      for (const readingId of groupIds) {
        try {
          // No invoiceDate here: each bill gets the same default as a single bill (the reading
          // date inside its billing period, else the period start).
          const result = await performBillMeterReading({
            req,
            readingId,
            actorUserId,
            batchContext,
            billNow,
            billEarlyAllowed,
          });

          if (result.scheduled) {
            scheduled.push({ id: readingId, reading: result.reading, scheduled: true, message: result.message });
            continue;
          }

          if (result.tenantId) touchedTenantIds.add(result.tenantId);
          for (const accountId of result.touchedAccountIds || []) {
            if (accountId) touchedAccountIds.add(accountId);
          }
          // Deferred creation skips createTenantInvoiceRecord's own tagged-prepayment auto-apply —
          // re-run it here, same as autoRentInvoicingService.js/latePenalties.js do for the same reason.
          if (batchContext && result.tenantId && result.invoice) {
            try {
              const { autoApplyPrepayments } = await import("./rentPayment.js");
              await autoApplyPrepayments({ businessId, tenantId: result.tenantId, invoice: result.invoice, actorId: actorUserId || null });
            } catch (prepErr) {
              console.error(`[MeterReadings] prepayment auto-apply failed for tenant ${result.tenantId}:`, prepErr?.message);
            }
          }

          succeeded.push({
            id: readingId,
            reading: result.reading,
            invoice: result.invoice,
            scheduled: false,
            message: "Meter reading billed successfully.",
          });
        } catch (error) {
          failed.push({ id: readingId, reason: error?.message || "Failed to bill meter reading." });
        }
      }

      if (batchContext && (touchedTenantIds.size > 0 || touchedAccountIds.size > 0)) {
        await enqueueJob(
          BATCH_INVOICE_RECOMPUTE_JOB,
          { businessId, tenantIds: Array.from(touchedTenantIds), accountIds: Array.from(touchedAccountIds) },
          { businessId }
        );
      }
    }

    return res.status(200).json({
      succeeded,
      failed,
      succeededCount: succeeded.length,
      failedCount: failed.length,
      // readings put on the billing schedule are not billed: they are kept out of succeeded
      scheduled,
      scheduledCount: scheduled.length,
    });
  } catch (err) {
    next(err);
  }
};

export const deleteMeterReadingsBatch = async (req, res, next) => {
  try {
    const ids = Array.isArray(req.body?.readingIds) ? req.body.readingIds : [];
    const validIds = Array.from(
      new Set(ids.map((id) => String(id || "").trim()).filter((id) => mongoose.Types.ObjectId.isValid(id)))
    );

    if (!validIds.length) {
      return next(createError(400, "At least one meter reading id is required."));
    }

    const succeeded = [];
    const failed = [];

    for (const readingId of validIds) {
      try {
        const { statusCode, payload } = await invokeMeterReadingAction({
          req,
          handler: deleteMeterReading,
          readingId,
        });

        if (Number(statusCode || 200) >= 400) {
          failed.push({ id: readingId, reason: payload?.message || payload?.error || "Failed to delete meter reading." });
          continue;
        }

        succeeded.push({
          id: readingId,
          message: payload?.message || "Meter reading deleted successfully.",
        });
      } catch (error) {
        failed.push({ id: readingId, reason: error?.message || "Failed to delete meter reading." });
      }
    }

    return res.status(200).json({
      succeeded,
      failed,
      succeededCount: succeeded.length,
      failedCount: failed.length,
    });
  } catch (err) {
    next(err);
  }
};
