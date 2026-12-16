import mongoose from "mongoose";
import { getChargeTypes, sanitizeRecurringCharges } from "../../services/chargeTypeService.js";
import { getLastSentByRecord } from "../../utils/recordSendLookup.js";
import { round2 } from "../../utils/math.js";
import { getPmsBillingSettings } from "../../utils/sequenceService.js";
import { getPropertyScope } from "../../utils/propertyScope.js";
import Tenant from "../../models/Tenant.js";
import Unit from "../../models/Unit.js";
import Property from "../../models/Property.js";
import { matchUnitIds, phoneSearchRegex } from "../../utils/listSearch.js";
import RentPayment from "../../models/RentPayment.js";
import TenantInvoice from "../../models/TenantInvoice.js";
import TenantInvoiceNote from "../../models/TenantInvoiceNote.js";
import PaymentVoucher from "../../models/PaymentVoucher.js";
import Lease from "../../models/Lease.js";
import Receipt from "../../models/Receipts.js";
import LatePenaltyBatch from "../../models/LatePenaltyBatch.js";
import MpesaCollection from "../../models/MpesaCollection.js";
import FinancialLedgerEntry from "../../models/FinancialLedgerEntry.js";
import SequenceCounter from "../../models/SequenceCounter.js";
import LandlordStatementLine from "../../models/LandlordStatementLine.js";
import LandlordStatementTenantBalance from "../../models/LandlordStatementTenantBalance.js";
import ProcessedStatement from "../../models/ProcessedStatement.js";
import Landlord from "../../models/Landlord.js";
import Maintenance from "../../models/Maintenance.js";
import Inspection from "../../models/Inspection.js";
import MeterReading from "../../models/MeterReading.js";
import { createTenantInvoiceRecord, resolveLeaseAgreementFeeIncomeAccount } from "./tenantInvoices.js";
import { isAgreementNumberDuplicateError, saveLeaseWithUniqueAgreementNumber } from "../../services/agreementNumberService.js";
import { logAuditEvent } from "../../utils/auditLogger.js";
import { resolveBusinessId } from "../../utils/requestContext.js";
import { createError } from "../../utils/error.js";
import { assertPeriodOpen } from "../../services/ledgerPostingService.js";
import { computeTenantDepositPositions, resolveTenantDepositAvailable, syncTenantDepositRefundState } from "../../services/tenantDepositService.js";
import { resolvePhone } from "../../utils/phone.js";


const ACTIVE_TENANT_STATUSES = ["active", "overdue"];
const VALID_PAYMENT_METHODS = ["bank_transfer", "mobile_money", "cash", "check", "credit_card"];

const normalizePropertyServiceMode = (value = "Managing") => {
  const normalized = String(value || "").trim().toLowerCase();
  if (normalized === "letting") return "Letting";
  if (normalized === "both") return "Both";
  return "Managing";
};

const hasLettingFee = (mode) => {
  const v = String(mode || "").trim().toLowerCase();
  return v === "letting" || v === "both";
};

const tenantLabel = (tenant = {}) => tenant?.name || tenant?.tenantCode || String(tenant?._id || "tenant");

const getPrimaryLandlordIdFromProperty = (propertyDoc = {}) => {
  const landlords = Array.isArray(propertyDoc?.landlords) ? propertyDoc.landlords : [];
  const primary = landlords.find((item) => item?.isPrimary && item?.landlordId);
  const fallback = landlords.find((item) => item?.landlordId);
  return String(primary?.landlordId || fallback?.landlordId || "");
};

const buildLeaseAgreementFeeIdempotencyKey = ({ businessId, tenantId, unitId, propertyId, moveInDate = null, amount = 0 }) => {
  const keyParts = [
    "lease_agreement_fee",
    String(businessId || "").trim(),
    String(tenantId || "").trim(),
    String(unitId || "").trim(),
    String(propertyId || "").trim(),
    String(moveInDate || "").trim(),
    Number(amount || 0).toFixed(2),
  ].filter(Boolean);

  return keyParts.join(":");
};

// Charges one or more tenants a utility ONCE, right now — the counterpart to a "recurring"
// utility row (which is just saved into tenant.utilities and picked up every cycle by
// autoRentInvoicingService.js alongside rent). A one-time charge is deliberately NOT persisted
// into tenant.utilities at all: that array is the recurring catalog shown back to the user next
// time they open the Add Utility modal, and a one-off charge sitting in that list forever would
// look like (and risk becoming) a recurring one.
export const chargeTenantUtilitiesNow = async (req, res, next) => {
  try {
    const businessId = resolveBusinessId(req);
    const tenantIds = Array.isArray(req.body?.tenantIds) ? req.body.tenantIds.filter(isValidObjectIdString) : [];
    const utility = String(req.body?.utility || "").trim();
    const utilityLabel = String(req.body?.utilityLabel || utility || "").trim();
    const unitCharge = Number(req.body?.unitCharge || 0);
    const note = String(req.body?.note || "").trim();

    if (!tenantIds.length) return next(createError(400, "At least one tenant is required."));
    if (!utility) return next(createError(400, "A utility type is required."));
    if (!(unitCharge > 0)) return next(createError(400, "Charge must be greater than zero."));

    const tenantFilter = { _id: { $in: tenantIds } };
    if (businessId) tenantFilter.business = businessId;
    const tenantDocs = await Tenant.find(tenantFilter)
      .populate({ path: "unit", select: "property unitNumber unitName name", populate: { path: "property", select: "landlords" } })
      .select("name tenantCode unit business");

    const invoiceDate = new Date();
    const results = await Promise.allSettled(
      tenantDocs.map(async (tenantDoc) => {
        const unitDoc = tenantDoc.unit;
        const propertyDoc = unitDoc?.property;
        if (!unitDoc || !propertyDoc) {
          throw new Error(`${tenantLabel(tenantDoc)} has no property/unit on record.`);
        }
        const unitLabel = unitDoc.unitNumber || unitDoc.unitName || unitDoc.name || "";
        const idempotencyKey = [
          "one_time_utility",
          String(tenantDoc.business),
          String(tenantDoc._id),
          String(unitDoc._id),
          utility.toLowerCase(),
          invoiceDate.toISOString().slice(0, 10),
          unitCharge.toFixed(2),
        ].join(":");

        return createTenantInvoiceRecord({
          req,
          payload: {
            business: String(tenantDoc.business),
            property: String(propertyDoc._id),
            landlord: getPrimaryLandlordIdFromProperty(propertyDoc),
            tenant: String(tenantDoc._id),
            unit: String(unitDoc._id),
            category: "UTILITY_CHARGE",
            amount: unitCharge,
            description: note || (unitLabel ? `${utilityLabel} — Unit ${unitLabel}` : utilityLabel),
            invoiceDate,
            dueDate: invoiceDate,
            idempotencyKey,
            metadata: { utilityType: utility, sourceTransactionType: "manual_one_time_utility" },
          },
        });
      })
    );

    const succeeded = results.filter((r) => r.status === "fulfilled").length;
    const failed = results
      .map((r, i) => (r.status === "rejected" ? { tenant: tenantLabel(tenantDocs[i]), message: r.reason?.message || String(r.reason) } : null))
      .filter(Boolean);

    return res.status(200).json({ charged: succeeded, failed });
  } catch (err) {
    next(err);
  }
};

const isValidObjectIdString = (value) =>
  typeof value === "string" && mongoose.Types.ObjectId.isValid(value);

const toObjectIdString = (value) => {
  if (!value) return "";
  if (typeof value === "string") return value;
  if (typeof value === "object" && value._id) return String(value._id);
  return String(value);
};

const uniqueUnitIds = (values = []) =>
  Array.from(
    new Set(
      (Array.isArray(values) ? values : [values])
        .map((item) => toObjectIdString(item))
        .filter((item) => isValidObjectIdString(item))
    )
  );

const getTenantAssignedUnitIds = (tenant = {}) => {
  const primary = toObjectIdString(tenant?.unit);
  const additional = uniqueUnitIds(tenant?.additionalUnits || []).filter((item) => item !== primary);
  return primary ? [primary, ...additional] : additional;
};

const buildRequestedTenantUnits = ({ primaryUnitId, additionalUnits = [] } = {}) => {
  const primary = toObjectIdString(primaryUnitId);
  const normalizedAdditional = uniqueUnitIds(additionalUnits).filter((item) => item !== primary);
  return {
    primary,
    additional: normalizedAdditional,
    all: primary ? [primary, ...normalizedAdditional] : normalizedAdditional,
  };
};

const PROPERTY_SELECT = "propertyName propertyCode address name propertyType depositHeldBy";
const UNIT_SELECT     = "unitNumber property rent status utilities";

const populateTenantQuery = (query) =>
  query
    .populate({ path: "unit",            select: UNIT_SELECT,     populate: { path: "property", select: PROPERTY_SELECT } })
    .populate({ path: "additionalUnits", select: UNIT_SELECT,     populate: { path: "property", select: PROPERTY_SELECT } });

const calculateTenantAssignedRent = (unitDocs = [], fallback = 0) => {
  const total = unitDocs.reduce((sum, unit) => sum + Number(unit?.rent || 0), 0);
  return total > 0 ? total : Number(fallback || 0);
};

const ensureUnitsBelongToBusiness = async ({ businessId, unitIds = [] } = {}) => {
  const normalizedIds = uniqueUnitIds(unitIds);
  const unitDocs = await Unit.find({
    _id: { $in: normalizedIds },
    business: businessId,
  }).populate("property", "depositHeldBy landlords letManage lettingFeeMode lettingFeeValue").lean();

  if (unitDocs.length !== normalizedIds.length) {
    const error = new Error("One or more selected units were not found for the selected company");
    error.statusCode = 404;
    throw error;
  }

  return unitDocs;
};

const ensureUnitsAvailableForTenant = async ({
  businessId,
  unitDocs = [],
  currentTenantId = null,
  currentlyAssignedUnitIds = [],
} = {}) => {
  const currentlyAssigned = new Set(uniqueUnitIds(currentlyAssignedUnitIds));

  const conflictingTenant = await Tenant.findOne({
    business: businessId,
    _id: currentTenantId ? { $ne: currentTenantId } : { $exists: true },
    status: { $in: ACTIVE_TENANT_STATUSES },
    $or: [
      { unit: { $in: unitDocs.map((unit) => unit._id) } },
      { additionalUnits: { $in: unitDocs.map((unit) => unit._id) } },
    ],
  })
    .select("name tenantCode unit additionalUnits")
    .lean();

  if (conflictingTenant) {
    const error = new Error("One or more selected units are already assigned to another active tenant");
    error.statusCode = 400;
    throw error;
  }

  for (const unit of unitDocs) {
    const unitId = String(unit._id);
    if (currentlyAssigned.has(unitId)) continue;

    const normalizedStatus = String(unit.status || "").trim().toLowerCase();
    const normalizedIsVacant = unit.isVacant !== false;
    if (normalizedStatus !== "vacant" || !normalizedIsVacant) {
      const error = new Error(`Unit ${unit.unitNumber || unitId} is not available`);
      error.statusCode = 400;
      throw error;
    }
  }
};

const syncTenantAssignedUnitOccupancy = async ({
  previousUnitIds = [],
  nextUnitIds = [],
  tenantId,
  effectiveDate = new Date(),
} = {}) => {
  const previous = new Set(uniqueUnitIds(previousUnitIds));
  const next = new Set(uniqueUnitIds(nextUnitIds));

  const toVacate = Array.from(previous).filter((unitId) => !next.has(unitId));
  const toOccupy = Array.from(next).filter((unitId) => !previous.has(unitId));

  const units = await Promise.all([
    ...toVacate.map((unitId) => setUnitVacant(unitId, tenantId, effectiveDate)),
    ...toOccupy.map((unitId) => setUnitOccupied(unitId, tenantId)),
  ]);

  // Update property counts once per unique property rather than once per unit.
  const propertyIds = new Set(units.filter(Boolean).map((u) => u.property && String(u.property)).filter(Boolean));
  await Promise.all([...propertyIds].map((id) => updatePropertyUnitCounts(id)));
};



const normalizeString = (value) => (typeof value === "string" ? value.trim() : value);


const isPlaceholder = (value) => {
  if (value === null || value === undefined) return true;
  const s = String(value).trim().toLowerCase();
  return s === "" || s === "-" || s === "--" || s === "n/a" || s === "na" || s === "none";
};
// Shared phone rule (utils/phone.js): 712345678 / 254… / +254… → 0712345678, "-" → no number.
// Tenants store "no number" as null.
const resolveTenantPhone = (raw) => {
  const result = resolvePhone(raw);
  return result.error ? result : { value: result.value || null };
};

const normalizeLower = (value) =>
  typeof value === "string" ? value.trim().toLowerCase() : value;


const normalizeTenantStatus = (value, fallback = "active") => {
  const normalized = normalizeLower(value || fallback) || fallback;

  if (normalized === "moved_out") {
    return "terminated";
  }

  if (["active", "inactive", "terminated", "evicted", "overdue"].includes(normalized)) {
    return normalized;
  }

  return normalizeLower(fallback || "active") || "active";
};

const normalizeDepositHolder = (value, propertyFallback = "propertyManager") => {
  const raw = String(value || "").trim().toLowerCase();

  if (raw === "management company" || raw === "propertymanager" || raw === "property_manager") {
    return "Management Company";
  }

  if (raw === "landlord") {
    return "Landlord";
  }

  return propertyFallback === "landlord" ? "Landlord" : "Management Company";
};

const computeOperationalTenantStatus = ({ tenant = {} }) => {
  const currentStatus = String(tenant?.status || "active").trim().toLowerCase();

  if (["terminated", "moved_out"].includes(currentStatus)) {
    return "terminated";
  }

  if (["inactive", "evicted"].includes(currentStatus)) {
    return currentStatus;
  }

  return "active";
};

const resolvePrimaryLandlordIdFromProperty = (property = null) => {
  const landlords = Array.isArray(property?.landlords) ? property.landlords : [];
  const primary = landlords.find((entry) => entry?.isPrimary && entry?.landlordId) || landlords[0] || null;
  return primary?.landlordId ? String(primary.landlordId) : null;
};

const shouldTenantOccupyUnits = (tenantOrStatus) => {
  const normalizedStatus = normalizeTenantStatus(
    typeof tenantOrStatus === "string" ? tenantOrStatus : tenantOrStatus?.status || "active"
  );
  return ACTIVE_TENANT_STATUSES.includes(normalizedStatus);
};


const addDays = (dateValue, days = 0) => {
  const date = new Date(dateValue);
  if (Number.isNaN(date.getTime())) return null;
  date.setDate(date.getDate() + Number(days || 0));
  return date;
};

// Syncs the ONE Lease record for a single tenant+unit pair. A tenant occupying
// several units needs one of these calls per unit (see
// syncTenantLeaseRecordsForUnits below) — every lookup here is scoped by
// {business, tenant, unit}, not just {business, tenant}, so syncing a second
// unit can never find and overwrite the first unit's lease.
const syncTenantLeaseRecord = async ({
  tenantDoc,
  unitDoc = null,
  action = "upsert",
  effectiveDate = null,
  terminationReason = "",
} = {}) => {
  if (!tenantDoc?._id || !tenantDoc?.business) return null;

  const tenantId = tenantDoc._id;
  const businessId = tenantDoc.business;
  const normalizedLeaseType = normalizeLower(tenantDoc.leaseType || "at_will");
  const normalizedTenantStatus = normalizeTenantStatus(tenantDoc.status || "active");

  const resolvedUnit =
    unitDoc ||
    (tenantDoc.unit ? await Unit.findById(toObjectIdString(tenantDoc.unit)).populate("property", "landlords").lean() : null);
  if (!resolvedUnit?._id) return null;

  const activeLease = await Lease.findOne({
    business: businessId,
    tenant: tenantId,
    unit: resolvedUnit._id,
    status: { $in: ["draft", "pending_signature", "active"] },
  }).sort({ createdAt: -1 });

  if (action === "terminate" || normalizedTenantStatus === "terminated") {
    if (!activeLease) return null;

    const terminationDate = effectiveDate
      ? new Date(effectiveDate)
      : tenantDoc.moveOutDate
        ? new Date(tenantDoc.moveOutDate)
        : new Date();

    activeLease.status = "terminated";
    activeLease.endDate = terminationDate;
    activeLease.terminatedAt = terminationDate;
    activeLease.terminationReason = terminationReason || tenantDoc.terminationReason || activeLease.terminationReason || "";
    return saveLeaseWithUniqueAgreementNumber(activeLease, { businessId });
  }

  const startDate = tenantDoc.moveInDate ? new Date(tenantDoc.moveInDate) : new Date(tenantDoc.createdAt || Date.now());
  if (Number.isNaN(startDate.getTime())) {
    return activeLease || null;
  }

  const endDate = normalizedLeaseType === "fixed"
    ? (tenantDoc.moveOutDate ? new Date(tenantDoc.moveOutDate) : addDays(startDate, 365))
    : null;

  if (normalizedLeaseType === "fixed") {
    if (!endDate || Number.isNaN(endDate.getTime()) || endDate <= startDate) {
      return activeLease || null;
    }
  }

  const payload = {
    tenant: tenantId,
    unit: resolvedUnit._id,
    landlord: resolvePrimaryLandlordIdFromProperty(resolvedUnit?.property) || null,
    business: businessId,
    leaseType: normalizedLeaseType === "fixed" ? "fixed" : "at_will",
    startDate,
    endDate,
    // This unit's own rent/deposit, NOT tenantDoc.rent/depositAmount — those are the
    // tenant's combined total across every unit they occupy. Using the combined total
    // here would make a multi-unit tenant's per-unit leases each bill the full
    // combined amount, over-invoicing them by a multiple of their unit count once
    // auto-invoicing sums every active lease.
    rentAmount: Number(resolvedUnit.rent ?? tenantDoc.rent ?? 0),
    depositAmount: Number(resolvedUnit.deposit ?? tenantDoc.depositAmount ?? 0),
    paymentDueDay: 5,
    noticePeriodDays: 30,
    lateFee: Number(activeLease?.lateFee || 0),
    terms: normalizeString(activeLease?.terms || ""),
    status: "active",
    activatedAt: activeLease?.activatedAt || new Date(),
    autoCreatedFromTenant: true,
  };

  if (activeLease) {
    Object.assign(activeLease, payload);
    return saveLeaseWithUniqueAgreementNumber(activeLease, { businessId });
  }

  // On restore, re-activate this unit's own terminated lease rather than creating
  // a duplicate record.
  if (action === "restore") {
    const terminatedLease = await Lease.findOne({
      business: businessId,
      tenant: tenantId,
      unit: resolvedUnit._id,
      status: "terminated",
    }).sort({ createdAt: -1 });
    if (terminatedLease) {
      Object.assign(terminatedLease, { ...payload, terminatedAt: null, terminationReason: "" });
      return saveLeaseWithUniqueAgreementNumber(terminatedLease, { businessId });
    }
  }

  const newLease = new Lease(payload);
  return saveLeaseWithUniqueAgreementNumber(newLease, { businessId, dateValue: startDate });
};

// Keeps one Lease per occupied unit in sync for a tenant with multiple units —
// a single syncTenantLeaseRecord call only ever covers one unit. `unitIds` get
// upserted/restored (action); `terminateUnitIds` get their lease terminated
// regardless of `action` (units the tenant no longer occupies, e.g. after a
// transfer or a partial unit removal). Pass `preloadedUnitDocs` when the caller
// already has the unit documents (avoids a redundant query).
const syncTenantLeaseRecordsForUnits = async ({
  tenantDoc,
  unitIds = [],
  terminateUnitIds = [],
  preloadedUnitDocs = [],
  action = "upsert",
  effectiveDate = null,
  terminationReason = "",
} = {}) => {
  if (!tenantDoc?._id || !tenantDoc?.business) return [];

  const targetIds = uniqueUnitIds(unitIds);
  const terminateIds = uniqueUnitIds(terminateUnitIds).filter((id) => !targetIds.includes(id));
  const allIds = uniqueUnitIds([...targetIds, ...terminateIds]);
  if (!allIds.length) return [];

  const unitById = new Map(
    (Array.isArray(preloadedUnitDocs) ? preloadedUnitDocs : [])
      .filter((u) => u && u._id)
      .map((u) => [String(u._id), u])
  );
  const missingIds = allIds.filter((id) => !unitById.has(id));
  if (missingIds.length) {
    const fetched = await Unit.find({ _id: { $in: missingIds } }).populate("property", "landlords").lean();
    fetched.forEach((u) => unitById.set(String(u._id), u));
  }

  const results = [];

  for (const unitId of terminateIds) {
    const unitDoc = unitById.get(unitId);
    if (!unitDoc) continue;
    try {
      results.push(await syncTenantLeaseRecord({ tenantDoc, unitDoc, action: "terminate", effectiveDate, terminationReason }));
    } catch (err) {
      console.error(`Lease termination failed for tenant ${tenantDoc._id} unit ${unitId}:`, err?.message);
    }
  }

  for (const unitId of targetIds) {
    const unitDoc = unitById.get(unitId);
    if (!unitDoc) continue;
    try {
      results.push(await syncTenantLeaseRecord({ tenantDoc, unitDoc, action, effectiveDate, terminationReason }));
    } catch (err) {
      console.error(`Lease sync failed for tenant ${tenantDoc._id} unit ${unitId}:`, err?.message);
    }
  }

  return results.filter(Boolean);
};

const sanitizeUtilities = (utilities = []) => {
  if (!Array.isArray(utilities)) return [];

  const mergedUtilities = new Map();

  utilities.forEach((item) => {
    const utility = normalizeString(item?.utility) || normalizeString(item?.utilityLabel) || "";
    const utilityLabel = normalizeString(item?.utilityLabel) || utility;
    const unitCharge = Number(item?.unitCharge || 0);
    const isIncluded = !!item?.isIncluded;

    if (!utility && !utilityLabel) {
      return;
    }

    const signature = [String(utility || "").toLowerCase(), String(utilityLabel || "").toLowerCase(), isIncluded ? "1" : "0"].join("|");
    const current = mergedUtilities.get(signature) || {
      utility,
      utilityLabel,
      unitCharge: 0,
      isIncluded,
    };

    current.unitCharge = Number(current.unitCharge || 0) + unitCharge;
    if (!current.utility && utility) current.utility = utility;
    if (!current.utilityLabel && utilityLabel) current.utilityLabel = utilityLabel;

    mergedUtilities.set(signature, current);
  });

  return Array.from(mergedUtilities.values()).map((item) => ({
    utility: item.utility || item.utilityLabel || "",
    utilityLabel: item.utilityLabel || item.utility || "",
    unitCharge: Number(item.unitCharge || 0),
    isIncluded: !!item.isIncluded,
  }));
};

const deriveAssignedUtilitiesFromUnitDocs = (unitDocs = []) =>
  sanitizeUtilities(
    (Array.isArray(unitDocs) ? unitDocs : []).flatMap((unit) =>
      (Array.isArray(unit?.utilities) ? unit.utilities : []).map((item) => ({
        utility: normalizeString(item?.utility) || "",
        utilityLabel: normalizeString(item?.utilityLabel) || normalizeString(item?.utility) || "",
        unitCharge: Number(item?.unitCharge || 0),
        isIncluded: !!item?.isIncluded,
      }))
    )
  );

const normalizePaymentMethod = (value) => {
  const normalized = normalizeLower(value || "bank_transfer") || "bank_transfer";
  return VALID_PAYMENT_METHODS.includes(normalized) ? normalized : "bank_transfer";
};

const normalizeImportedAdditionalUnitNumbers = (record = {}) => {
  if (Array.isArray(record?.additionalUnitNumbers)) {
    return Array.from(new Set(record.additionalUnitNumbers.map((item) => normalizeString(item)).filter(Boolean)));
  }

  const rawValue =
    record?.additionalUnits ||
    record?.additionalUnitNumbers ||
    record?.additionalUnitNumbersCsv ||
    "";

  return Array.from(
    new Set(
      String(rawValue || "")
        .split(/[;,|]/)
        .map((item) => normalizeString(item))
        .filter(Boolean)
    )
  );
};

const sanitizeDocuments = (documents = []) => {
  if (!Array.isArray(documents)) return [];
  return documents.map((doc) => ({
    name: normalizeString(doc?.name) || "",
    url: normalizeString(doc?.url) || "",
    uploadedAt: doc?.uploadedAt || new Date(),
  }));
};

const sanitizeEmergencyContact = (contact = {}) => ({
  name: normalizeString(contact?.name) || "",
  phone: normalizeString(contact?.phone) || "",
  relationship: normalizeString(contact?.relationship) || "",
});

// Mirrors sanitizeDeposits in controllers/propertyController/units.js — the unit's own version of
// this same shape (depositType/amount/chargeMode/refundable/currency).
const sanitizeOtherDeposits = (deposits = []) => {
  if (!Array.isArray(deposits)) return [];
  return deposits
    .map((item) => ({
      depositType: normalizeString(item?.depositType) || "",
      amount: Number(item?.amount || 0),
      chargeMode: item?.chargeMode === "Percentage" ? "Percentage" : "Fixed Amount",
      refundable: item?.refundable !== false,
      currency: item?.currency === "USD" ? "USD" : "KES",
    }))
    .filter((item) => item.depositType && item.amount > 0);
};

const authorizeTenantAccess = (req, tenant) => {
  if (!tenant) {
    return { allowed: false, status: 404, message: "Tenant not found" };
  }

  if (req.user?.isSystemAdmin) {
    return { allowed: true };
  }

  const businessId = resolveBusinessId(req);
  if (!businessId || String(tenant.business) !== String(businessId)) {
    return {
      allowed: false,
      status: 403,
      message: "Not authorized to access this tenant",
    };
  }

  return { allowed: true };
};

const generateNextTenantCode = async (businessId) => {
  const { tenantCodePrefix } = await getPmsBillingSettings(businessId);
  const counter = await SequenceCounter.findOneAndUpdate(
    { business: String(businessId), key: "tenant_code" },
    { $inc: { sequence: 1 } },
    { upsert: true, new: true }
  ).lean();
  return `${tenantCodePrefix}${String(counter.sequence).padStart(4, "0")}`;
};

// On a tenantCode E11000, resync the counter to the actual highest code in the
// DB so subsequent retries skip any gap left by imports or previously failed saves.
const resyncTenantCodeCounter = async (businessId) => {
  const { tenantCodePrefix } = await getPmsBillingSettings(businessId);
  const escapedPrefix = tenantCodePrefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const latest = await Tenant.findOne(
    { business: String(businessId), tenantCode: { $regex: new RegExp(`^${escapedPrefix}\\d+$`, "i") } },
    { tenantCode: 1 }
  ).sort({ tenantCode: -1 }).lean();

  const maxSeq = latest?.tenantCode
    ? parseInt(String(latest.tenantCode).replace(new RegExp(`^${escapedPrefix}`, "i"), ""), 10) || 0
    : 0;

  if (maxSeq > 0) {
    await SequenceCounter.updateOne(
      { business: String(businessId), key: "tenant_code", sequence: { $lt: maxSeq } },
      { $set: { sequence: maxSeq } }
    );
  }
};

const updatePropertyUnitCounts = async (propertyId) => {
  try {
    const [agg] = await Unit.aggregate([
      { $match: { property: new mongoose.Types.ObjectId(String(propertyId)) } },
      {
        $group: {
          _id: null,
          totalCount: { $sum: 1 },
          occupiedCount: { $sum: { $cond: [{ $eq: ["$status", "occupied"] }, 1, 0] } },
          vacantCount: { $sum: { $cond: [{ $eq: ["$status", "vacant"] }, 1, 0] } },
        },
      },
    ]);

    const totalCount = agg?.totalCount ?? 0;
    const occupiedCount = agg?.occupiedCount ?? 0;
    const vacantCount = agg?.vacantCount ?? 0;

    await Property.findByIdAndUpdate(propertyId, {
      totalUnits: totalCount,
      occupiedUnits: occupiedCount,
      vacantUnits: vacantCount,
    });

    return { totalCount, occupiedCount, vacantCount };
  } catch (error) {
    console.error("Error updating property unit counts:", error);
    throw error;
  }
};

const setUnitOccupied = async (unitId, tenantId) => {
  // Atomic: only update if the unit isn't already occupied, preventing double-occupancy races.
  const unit = await Unit.findOneAndUpdate(
    { _id: unitId, isVacant: { $ne: false } },
    { $set: { status: "occupied", isVacant: false, vacantSince: null, daysVacant: 0, lastTenant: tenantId } },
    { new: false, runValidators: false }
  );

  if (!unit) {
    // Pre-validation in ensureUnitsBelongToBusiness guarantees the unit exists and is vacant —
    // a null result here means a concurrent request already occupied it.
    const err = new Error(`Unit is already occupied and cannot be assigned to another tenant.`);
    err.statusCode = 409;
    throw err;
  }

  return unit;
};


const setUnitVacant = async (unitId, tenantId, effectiveDate = new Date()) => {
  const unit = await Unit.findById(unitId).lean();
  if (!unit) return null;

  const replacementOccupant = await Tenant.findOne({
    business: unit.business,
    _id: tenantId ? { $ne: tenantId } : { $exists: true },
    status: { $in: ACTIVE_TENANT_STATUSES },
    $or: [{ unit: unit._id }, { additionalUnits: unit._id }],
  })
    .select("_id")
    .lean();

  const resolvedVacantSince = effectiveDate ? new Date(effectiveDate) : new Date();
  const safeVacantSince = Number.isNaN(resolvedVacantSince.getTime()) ? new Date() : resolvedVacantSince;

  if (replacementOccupant?._id) {
    await Unit.findByIdAndUpdate(unitId, {
      status: "occupied",
      isVacant: false,
      vacantSince: null,
      daysVacant: 0,
      lastTenant: replacementOccupant._id,
    });
  } else {
    await Unit.findByIdAndUpdate(unitId, {
      status: "vacant",
      isVacant: true,
      vacantSince: safeVacantSince,
      daysVacant: 0,
      lastTenant: tenantId || unit.lastTenant || null,
    });
  }

  return unit;
};

const getTenantDependencySummary = async (tenant) => {
  if (!tenant?._id) {
    return { summary: {}, hasDependencies: false };
  }

  const tenantId = tenant._id;
  const businessId = tenant.business;

  const [
    rentPayments,
    receipts,
    invoices,
    invoiceNotes,
    leases,
    latePenaltyBatches,
    mpesaCollections,
    ledgerEntries,
    landlordStatementLines,
    maintenance,
    inspections,
    meterReadings,
  ] = await Promise.all([
    RentPayment.countDocuments({ tenant: tenantId, business: businessId }),
    Receipt.countDocuments({ tenant: tenantId, business: businessId }),
    TenantInvoice.countDocuments({ tenant: tenantId, business: businessId }),
    TenantInvoiceNote.countDocuments({ tenant: tenantId, business: businessId }),
    Lease.countDocuments({ tenant: tenantId, business: businessId }),
    LatePenaltyBatch.countDocuments({ tenant: tenantId, business: businessId }),
    MpesaCollection.countDocuments({ tenant: tenantId, business: businessId }),
    FinancialLedgerEntry.countDocuments({
      tenant: tenantId,
      business: businessId,
      status: { $nin: ["void", "draft"] },
    }),
    LandlordStatementLine.countDocuments({ tenant: tenantId, business: businessId }),
    Maintenance.countDocuments({ tenant: tenantId, business: businessId }),
    Inspection.countDocuments({ tenant: tenantId, business: businessId }),
    MeterReading.countDocuments({ tenant: tenantId, business: businessId }),
  ]);

  const summary = {
    rentPayments,
    receipts,
    invoices,
    invoiceNotes,
    leases,
    latePenaltyBatches,
    mpesaCollections,
    ledgerEntries,
    landlordStatementLines,
    maintenance,
    inspections,
    meterReadings,
  };

  // Leases are auto-created system records — not user-entered transaction data.
  // They are cleaned up automatically on delete, so they must not block deletion.
  const financialKeys = ["rentPayments", "receipts", "invoices", "invoiceNotes", "latePenaltyBatches", "mpesaCollections", "ledgerEntries", "landlordStatementLines"];

  return {
    summary,
    hasDependencies: financialKeys.some((key) => Number(summary[key] || 0) > 0),
  };
};

const formatTenantDependencySummary = (summary = {}) => {
  const labels = {
    rentPayments: "rent payments",
    receipts: "receipts",
    invoices: "invoices",
    invoiceNotes: "invoice notes",
    leases: "leases",
    latePenaltyBatches: "late penalty batches",
    mpesaCollections: "M-Pesa collections",
    ledgerEntries: "ledger entries",
    landlordStatementLines: "statement lines",
    maintenance: "maintenance records",
    inspections: "inspections",
    meterReadings: "meter readings",
  };

  return Object.entries(summary)
    .filter(([, count]) => Number(count || 0) > 0)
    .map(([key, count]) => `${count} ${labels[key] || key}`)
    .slice(0, 6)
    .join(", ");
};

// Create tenant
export const createTenant = async (req, res, next) => {
  try {
    const leaseType = normalizeLower(req.body.leaseType || "at_will");

    if (!["at_will", "fixed"].includes(leaseType)) {
      return next(createError(400, "Invalid lease type. Use at_will or fixed"));
    }

    if (leaseType === "fixed") {
      if (!req.body.moveOutDate) {
        return next(createError(400, "Move-out date is required for fixed leases"));
      }

      const moveInDate = new Date(req.body.moveInDate);
      const moveOutDate = new Date(req.body.moveOutDate);

      if (
        Number.isNaN(moveInDate.getTime()) ||
        Number.isNaN(moveOutDate.getTime()) ||
        moveOutDate <= moveInDate
      ) {
        return next(createError(400, "Move-out date must be after move-in date for fixed leases"));
      }
    }

    const businessId = resolveBusinessId(req);

    if (!businessId) {
      return next(createError(400, "Business context is required to create a tenant. Please ensure you are logged in with a company account."));
    }

    if (!req.body.unit || !mongoose.Types.ObjectId.isValid(req.body.unit)) {
      return next(createError(400, "A valid unit is required"));
    }

    const requestedUnits = buildRequestedTenantUnits({
      primaryUnitId: req.body.unit,
      additionalUnits: req.body.additionalUnits,
    });

    const unitDocs = await ensureUnitsBelongToBusiness({
      businessId,
      unitIds: requestedUnits.all,
    });

    await ensureUnitsAvailableForTenant({
      businessId,
      unitDocs,
    });

    const unit = unitDocs.find((item) => String(item._id) === requestedUnits.primary) || null;
    const propertyServiceMode = normalizePropertyServiceMode(unit?.property?.letManage);
    const isPropertyLettingOnly = propertyServiceMode === "Letting";
    const isPropertyWithLettingFee = hasLettingFee(propertyServiceMode);

    // Only pure Letting forces deposit to landlord — the agent steps away after placement.
    // Both and Managing use the property's own depositHeldBy setting.
    const effectivePropertyDepositHolder = isPropertyLettingOnly
      ? "landlord"
      : (unit?.property?.depositHeldBy || "propertyManager");

    const normalizedName = normalizeString(req.body.name);
    const phoneResult = resolveTenantPhone(req.body.phone);
    if (phoneResult.error) return next(createError(400, phoneResult.error));
    const normalizedPhone = phoneResult.value;
    const normalizedIdNumber = isPlaceholder(req.body.idNumber) ? null : normalizeString(req.body.idNumber);
    const normalizedPaymentMethod = normalizePaymentMethod(req.body.paymentMethod);
    const normalizedTenantCode = normalizeString(req.body.tenantCode);

    if (!normalizedName) {
      return next(createError(400, "Tenant name is required"));
    }

    const tenantDuplicateOr = [
      ...(normalizedIdNumber ? [{ idNumber: normalizedIdNumber }] : []),
      ...(normalizedTenantCode ? [{ tenantCode: normalizedTenantCode }] : []),
    ];
    const duplicateTenant = tenantDuplicateOr.length
      ? await Tenant.findOne({ business: businessId, $or: tenantDuplicateOr }).lean()
      : null;

    if (duplicateTenant) {
      if (duplicateTenant.idNumber === normalizedIdNumber) {
        return next(createError(400, "Tenant ID number already exists in this company"));
      }

      if (normalizedTenantCode && duplicateTenant.tenantCode === normalizedTenantCode) {
        return next(createError(400, "Tenant code already exists in this company"));
      }
    }

    const defaultDepositAmount = Number(
      req.body.depositAmount ?? unit.deposit ?? req.body.rent ?? unit.rent ?? 0
    );

    const createLeaseFeeInvoice = req.body.createLeaseFeeInvoice === true || String(req.body.createLeaseFeeInvoice || "").trim().toLowerCase() === "true";
    const leaseFeeAmount = Number(req.body.leaseFeeAmount || 0);
    const leaseFeeDescription = String(req.body.leaseFeeDescription || "").trim();

    if (createLeaseFeeInvoice && leaseFeeAmount > 0) {
      const landlordId = getPrimaryLandlordIdFromProperty(unit?.property);
      if (!landlordId) {
        return next(createError(400, "Cannot create lease/agreement fee because the property has no assigned landlord."));
      }

      const requestedChartAccountValue =
        req.body?.chartAccount ||
        req.body?.chartAccountCode ||
        req.body?.accountCode ||
        req.body?.account ||
        null;

      try {
        await resolveLeaseAgreementFeeIncomeAccount({
          businessId,
          chartAccountValue: requestedChartAccountValue,
        });
      } catch (accountError) {
        return next(createError(accountError?.statusCode || 400, accountError?.message || "Lease/agreement fee income account not found. Configure Lease / Agreement Fee Income Account under Accounting Defaults."));
      }
    }

    const assignedRent = calculateTenantAssignedRent(unitDocs, req.body.rent || unit.rent || 0);

    const computedLettingFeeAmount = (() => {
      if (!isPropertyWithLettingFee) return 0;
      const feeMode = unit?.property?.lettingFeeMode || "percentage";
      const feeValue = Math.max(0, parseFloat(unit?.property?.lettingFeeValue ?? 100) || 0);
      if (feeMode === "fixed") return feeValue;
      return Math.round((feeValue / 100) * assignedRent * 100) / 100;
    })();

    // Strip internal fields before spreading — prevents _id injection, portal credential bypass, etc.
    const { _id: _stripId, __v: _stripV, portalPassword: _stripPwd, portalAccessPasswordHash: _stripHash, balance: _stripBal, ...safeBody } = req.body || {};
    const tenantBase = {
      ...safeBody,
      name: normalizedName,
      phone: normalizedPhone,
      idNumber: normalizedIdNumber,
      paymentMethod: normalizedPaymentMethod,
      leaseType,
      moveOutDate: leaseType === "fixed" ? req.body.moveOutDate : null,
      business: businessId,
      unit: unit._id,
      additionalUnits: requestedUnits.additional,
      rent: assignedRent,
      depositAmount: defaultDepositAmount,
      otherDeposits: sanitizeOtherDeposits(req.body.otherDeposits),
      depositHeldBy: normalizeDepositHolder(req.body.depositHeldBy, effectivePropertyDepositHolder),
      depositForfeitTo: ["landlord", "propertyManager"].includes(req.body.depositForfeitTo) ? req.body.depositForfeitTo : null,
      status: normalizeTenantStatus(req.body.status || "active"),
      // refund state follows the deposit actually collected and refunded (tenantDepositService)
      depositRefundStatus: "not_applicable",
      depositRefundAmount: 0,
      lettingFeeAmount: computedLettingFeeAmount,
      documents: sanitizeDocuments(req.body.documents),
      utilities: sanitizeUtilities(
        Array.isArray(req.body.utilities) && req.body.utilities.length > 0
          ? req.body.utilities
          : deriveAssignedUtilitiesFromUnitDocs(unitDocs)
      ),
      emergencyContact: sanitizeEmergencyContact(req.body.emergencyContact),
      recurringCharges: Array.isArray(req.body.recurringCharges) && req.body.recurringCharges.length
        ? sanitizeRecurringCharges(req.body.recurringCharges, await getChargeTypes(businessId))
        : [],
    };

    let savedTenant;
    for (let attempt = 0; attempt < 10; attempt++) {
      const tenantCode = normalizedTenantCode || (await generateNextTenantCode(businessId));
      try {
        savedTenant = await new Tenant({ ...tenantBase, tenantCode }).save();
        break;
      } catch (err) {
        if (err.code === 11000 && err.keyPattern?.tenantCode && !normalizedTenantCode && attempt < 9) {
          // On the first collision resync the counter to the actual DB max so the
          // next increment lands above any gap left by imports or failed saves.
          if (attempt === 0) await resyncTenantCodeCounter(businessId);
          continue;
        }
        throw err;
      }
    }

    const [populatedTenant] = await Promise.all([
      populateTenantQuery(Tenant.findById(savedTenant._id).lean()),
      syncTenantAssignedUnitOccupancy({
        previousUnitIds: [],
        nextUnitIds: shouldTenantOccupyUnits(savedTenant) ? getTenantAssignedUnitIds(savedTenant) : [],
        tenantId: savedTenant._id,
        effectiveDate: new Date(),
      }),
    ]);

    // Lease sync is isolated: if it fails the tenant is already committed and must
    // not be rolled back. Return a warning instead of a 409 that misleads the caller
    // into thinking the tenant was never created (which causes a re-submit loop).
    let leaseWarning = null;
    try {
      await syncTenantLeaseRecordsForUnits({
        tenantDoc: populatedTenant,
        unitIds: requestedUnits.all,
        preloadedUnitDocs: unitDocs,
        action: "upsert",
      });
    } catch (leaseErr) {
      console.error(`Auto-lease creation failed for tenant ${savedTenant._id}:`, leaseErr);
      leaseWarning = "Tenant created but lease agreement could not be generated automatically. Please create it from the Agreements page.";
    }

    if (createLeaseFeeInvoice && leaseFeeAmount > 0) {
      const landlordId = getPrimaryLandlordIdFromProperty(unit?.property);

      const feeDate = req.body.moveInDate ? new Date(req.body.moveInDate) : new Date();
      const defaultDescription = `Lease / Agreement Fee for ${populatedTenant?.name || normalizedName}`;

      const leaseFeeMoveInDate = req.body.moveInDate
        ? new Date(req.body.moveInDate).toISOString().split("T")[0]
        : feeDate.toISOString().split("T")[0];
      const leaseFeeIdempotencyKey = buildLeaseAgreementFeeIdempotencyKey({
        businessId,
        tenantId: savedTenant._id,
        unitId: unit._id,
        propertyId: String(unit.property?._id || unit.property || ""),
        moveInDate: leaseFeeMoveInDate,
        amount: leaseFeeAmount,
      });

      await createTenantInvoiceRecord({
        req,
        payload: {
          business: businessId,
          property: String(unit.property?._id || unit.property || ""),
          landlord: landlordId,
          tenant: String(savedTenant._id),
          unit: String(unit._id),
          category: "OTHER_CHARGE",
          amount: leaseFeeAmount,
          description: leaseFeeDescription || defaultDescription,
          invoiceDate: feeDate,
          bookingDate: feeDate,
          dueDate: feeDate,
          createdBy: req.body?.createdBy,
          idempotencyKey: leaseFeeIdempotencyKey,
          metadata: {
            sourceTransactionType: "lease_agreement_fee",
            sourceKey: leaseFeeIdempotencyKey,
            statementClassification: "manager_service_income",
            includeInLandlordStatement: false,
            includeInCategoryTotals: false,
            billItemKey: "lease_agreement_fee",
            billItemLabel: "Lease / Agreement Fee",
            invoicePriorityCategory: "other",
            propertyServiceMode: propertyServiceMode.toLowerCase(),
          },
        },
      });
    }

    try {
      await logAuditEvent({
        req,
        company: businessId,
        action: "tenants.create",
        category: "property",
        severity: "important",
        targetType: "Tenant",
        targetId: savedTenant._id,
        targetName: tenantLabel(savedTenant),
        message: `Created tenant ${tenantLabel(savedTenant)}`,
        metadata: {
          tenantCode: savedTenant.tenantCode,
          unit: savedTenant.unit,
          additionalUnits: savedTenant.additionalUnits,
          rent: savedTenant.rent,
        },
      });
    } catch (err) {
      console.error("Audit log failed:", err);
    }

    return res.status(201).json({
      success: true,
      data: populatedTenant,
      message: leaseWarning || "Tenant created successfully",
      ...(leaseWarning ? { warning: leaseWarning } : {}),
    });
  } catch (err) {
    console.error("Create tenant error:", err);

    if (err?.code === 11000) {
      if (isAgreementNumberDuplicateError(err)) {
        return next(createError(409, "Tenant could not be created because the lease agreement number already exists. Please try again."));
      }

      const duplicateField = Object.keys(err.keyPattern || {})[0] || "field";

      if (duplicateField === "idNumber") {
        return next(createError(400, "Tenant ID number already exists in this company"));
      }

      if (duplicateField === "tenantCode") {
        return next(createError(400, "Tenant code already exists in this company"));
      }
    }

    if (err?.name === "ValidationError") {
      return next(createError(400, Object.values(err.errors || {}).map((error) => error?.message).filter(Boolean).join("; ") || "Tenant validation failed"));
    }

    next(err);
  }
};

// Phase 1 of getTenants below (full sorted id order for the current filter) scales with
// TOTAL matching tenants, not page size, and re-runs on every single page-flip — the
// dominant cost once a company has thousands of tenants. The sort itself (property name,
// then natural unit-number order, then tenant name) must stay exactly as-is (it replaced an
// earlier createdAt-based pagination that made page order look "random" to users — see the
// comment below), so this caches that sorted-id computation for a few seconds per
// business+filter instead of changing how/what gets sorted. Short TTL, no explicit
// invalidation plumbing needed: a tenant create/update is never visible more than ~10s late,
// which is a non-issue for a list page, while rapid page-flips (1→2→3) within that window
// skip straight to the cheap "fetch this page's docs" step.
const TENANT_SORT_CACHE_TTL_MS = 10_000;
const _tenantSortCache = new Map();
// Built once: identical results to a.localeCompare(b) / a.localeCompare(b, undefined, {numeric,
// sensitivity:"base"}), without constructing a collator per comparison.
const PLAIN_COLLATOR = new Intl.Collator(undefined);
const NATURAL_COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

// Get all tenants
export const getTenants = async (req, res, next) => {
  try {
    const { status, unit, search: rawSearch, tenantName: rawTenantName, tenantCode: rawTenantCode, property: propertyId } = req.query;
    const businessId = resolveBusinessId(req);

    if (!businessId) {
      return next(createError(400, "Business context is required to fetch tenants"));
    }

    const filter = { business: businessId };

    if (status) {
      if (status === "active") {
        // "active" is a computed status — any tenant not explicitly terminated/inactive maps to active
        filter.status = { $nin: ["terminated", "moved_out", "inactive", "evicted"] };
      } else if (status === "terminated") {
        filter.status = { $in: ["terminated", "moved_out"] };
      } else {
        filter.status = status;
      }
    }

    const search = rawSearch ? rawSearch.trim() : "";
    const tenantName = rawTenantName ? rawTenantName.trim() : "";
    const tenantCode = rawTenantCode ? rawTenantCode.trim() : "";
    const byProperty = !unit && propertyId && mongoose.Types.ObjectId.isValid(String(propertyId));

    // The unit check / property's units, the field-officer scope and the search's unit matches don't
    // depend on each other: ask for them together (one round trip of waiting instead of up to four).
    const [unitDoc, propertyUnits, foPropertyIds, searchUnitIds] = await Promise.all([
      unit ? Unit.findOne({ _id: unit, business: businessId }).select("_id").lean() : null,
      byProperty ? Unit.find({ property: propertyId, business: businessId }).select("_id").limit(5000).lean() : null,
      getPropertyScope(req),
      search ? matchUnitIds(businessId, search) : null,
    ]);

    if (unit) {
      if (!unitDoc) {
        return next(createError(404, "Selected unit was not found"));
      }
      filter.unit = unit;
    } else if (byProperty) {
      filter.unit = { $in: propertyUnits.map((u) => u._id) };
    }

    if (foPropertyIds !== null) {
      const foUnits = foPropertyIds.length > 0
        ? await Unit.find({ property: { $in: foPropertyIds }, business: businessId }, { _id: 1 }).limit(5000).lean()
        : [];
      const foUnitSet = new Set(foUnits.map((u) => String(u._id)));

      if (filter.unit) {
        if (typeof filter.unit === 'string') {
          if (!foUnitSet.has(filter.unit)) filter.unit = { $in: [] };
        } else if (filter.unit.$in) {
          filter.unit = { $in: filter.unit.$in.filter((id) => foUnitSet.has(String(id))) };
        }
      } else {
        filter.unit = { $in: [...foUnitSet] };
      }
    }

    if (search) {
      const re = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      // also find a tenant by the unit they live in or its property (searchUnitIds, fetched above),
      // and by a phone number typed in any format
      // Only match the phone field when the term actually looks phone-like (phoneSearchRegex requires
      // 6+ digits) — otherwise a short numeric search (e.g. a receipt/unit fragment like "1105") becomes
      // a substring match against every tenant's raw phone digits and pulls in unrelated tenants.
      const phoneMatch = phoneSearchRegex(search);
      filter.$or = [
        { name: re },
        ...(phoneMatch ? [{ phone: phoneMatch }] : []),
        { email: re },
        { tenantCode: re },
        { idNumber: re },
        ...(searchUnitIds.length ? [{ unit: { $in: searchUnitIds } }] : []),
      ];
    } else if (tenantName) {
      filter.name = { $regex: tenantName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" };
    } else if (tenantCode) {
      filter.tenantCode = { $regex: tenantCode.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" };
    }

    if (req.query.hasBalance === "true") {
      // 0.009 guards against floating-point noise: smallest real balance after round2() is 0.01
      filter.balance = { $gt: 0.009 };
    }

    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(500, Math.max(1, parseInt(req.query.limit) || 100));
    const skip = (page - 1) * limit;

    // Sort/paginate by the SAME order the UI displays (property, then unit number
    // natural-sorted, then tenant name) — not createdAt. Unit number lives on the
    // Unit collection, so a true sort needs a join; we do it in two cheap steps
    // rather than an aggregation pipeline so populateTenantQuery's existing
    // population logic (unit + additionalUnits + nested property) stays untouched:
    //   1) fetch a lightweight id+name+unit list for every matching tenant, sort it
    //      in JS with the exact comparator the frontend used to use client-side,
    //      and slice out the requested page of ids.
    //   2) fetch the full populated documents for just that page of ids, then
    //      reorder them to match step 1 (Mongo's $in does not preserve order).
    // Previously this paginated with `.sort({ createdAt: -1 }).skip().limit()` while
    // the frontend re-sorted only the received page into property/unit order for
    // display — so different page sizes landed on different, non-overlapping
    // "most recently created" windows that didn't correspond to the unit order the
    // user saw, making pagination look inconsistent/random between page sizes.
    // Built from the raw inputs that determine `filter`, not `filter` itself — `filter` can
    // embed RegExp objects (from `search`/`tenantName`/`tenantCode`), and JSON.stringify
    // collapses every RegExp to "{}", which would collide different search terms onto the
    // same cache entry and return the wrong page/total to whichever request lost the race.
    const sortCacheKey = JSON.stringify([
      String(businessId), status || "", unit || "", propertyId || "",
      search, tenantName, tenantCode, req.query.hasBalance === "true",
      foPropertyIds === null ? null : foPropertyIds.map(String).sort(),
    ]);
    const cached = _tenantSortCache.get(sortCacheKey);
    let sortedIds;
    if (cached && Date.now() - cached.ts < TENANT_SORT_CACHE_TTL_MS) {
      sortedIds = cached.sortedIds;
    } else {
      // One aggregation (tenant → unit → property, only the three sort fields) instead of a
      // find + two-level populate (three round trips shipping whole sub-documents). Aggregation
      // doesn't cast like find() does, so the filter goes through Mongoose's own caster first —
      // the exact same filter semantics as before. Measured on real data (Nov 2026): ~3x faster
      // fetch, and the identical order for every company.
      const matchFilter = Tenant.find().cast(Tenant, { ...filter });
      const sortableTenants = await Tenant.aggregate([
        { $match: matchFilter },
        { $limit: 20000 },
        { $project: { name: 1, unit: 1 } },
        { $lookup: { from: "units", localField: "unit", foreignField: "_id", as: "u", pipeline: [{ $project: { unitNumber: 1, property: 1 } }] } },
        { $set: { u: { $first: "$u" } } },
        { $lookup: { from: "properties", localField: "u.property", foreignField: "_id", as: "p", pipeline: [{ $project: { propertyName: 1, name: 1 } }] } },
        { $project: { name: 1, unitNumber: "$u.unitNumber", propertyName: { $first: "$p.propertyName" }, propertyAltName: { $first: "$p.name" } } },
      ]);

      const keyed = sortableTenants.map((t) => ({
        _id: t._id,
        property: String(t.propertyName || t.propertyAltName || "").toLowerCase(),
        unit: String(t.unitNumber || ""),
        name: String(t.name || ""),
      }));
      // Same comparison as before (property, then natural unit order, then name), with the
      // collators built once — localeCompare(..., options) builds a new one on every comparison,
      // which was ~250ms of pure sorting for 578 tenants.
      keyed.sort((a, b) => {
        if (a.property !== b.property) return PLAIN_COLLATOR.compare(a.property, b.property);
        const unitCmp = NATURAL_COLLATOR.compare(a.unit, b.unit);
        if (unitCmp !== 0) return unitCmp;
        return PLAIN_COLLATOR.compare(a.name, b.name);
      });

      sortedIds = keyed.map((t) => t._id);
      _tenantSortCache.set(sortCacheKey, { sortedIds, ts: Date.now() });
      // Unbounded growth guard — this cache is keyed per distinct filter shape (status/
      // unit/property/search combinations), so a very active multi-user company could
      // otherwise accumulate entries forever. Cheap sweep, not on the hot path's return.
      if (_tenantSortCache.size > 500) {
        const cutoff = Date.now() - TENANT_SORT_CACHE_TTL_MS;
        for (const [key, value] of _tenantSortCache) {
          if (value.ts < cutoff) _tenantSortCache.delete(key);
        }
      }
    }

    const total = sortedIds.length;
    const sortedPageIds = sortedIds.slice(skip, skip + limit);
    const pageOrder = new Map(sortedPageIds.map((id, index) => [String(id), index]));

    // The page's full tenant docs, its invoice/payment/note counts, deposit positions and last
    // SMS/email dates all only need this page's ids — fetch them in one parallel round instead of
    // waiting for the tenant docs first and the extras after.
    const businessObjectId = new mongoose.Types.ObjectId(String(businessId));
    const hasPage = sortedPageIds.length > 0;
    const countBy = (Model, match) => Model.aggregate([
      { $match: { business: businessObjectId, tenant: { $in: sortedPageIds }, ...match } },
      { $group: { _id: "$tenant", count: { $sum: 1 } } },
    ]);
    const [rawTenants, invCounts, paymentCounts, noteCounts, depositPositions, lastSmsByTenant] = hasPage
      ? await Promise.all([
          populateTenantQuery(
            Tenant.find({ _id: { $in: sortedPageIds } })
              // Keep only the most recent transfer entry — enough for the list/menu to know
              // whether a "Rollback Transfer" action is available, without shipping the tenant's
              // full transfer history on every row.
              .select({ unitTransferHistory: { $slice: -1 } })
          ).lean(),
          countBy(TenantInvoice, { status: { $nin: ["cancelled", "reversed"] } }),
          countBy(RentPayment, { isReversed: { $ne: true }, isCancelled: { $ne: true } }),
          countBy(TenantInvoiceNote, { status: { $nin: ["cancelled", "reversed"] } }),
          computeTenantDepositPositions(businessId, sortedPageIds),
          getLastSentByRecord({ businessId, contextTypes: ["tenant_bulk"], recordIds: sortedPageIds }),
        ])
      : [[], [], [], [], new Map(), new Map()];

    const tenants = rawTenants.sort((a, b) => pageOrder.get(String(a._id)) - pageOrder.get(String(b._id)));
    const invCountMap = new Map(invCounts.map((r) => [String(r._id), r.count]));
    const payCountMap = new Map(paymentCounts.map((r) => [String(r._id), r.count]));
    const noteCountMap = new Map(noteCounts.map((r) => [String(r._id), r.count]));

    const enrichedTenants = tenants.map((tenantDoc) => {
      const id = String(tenantDoc._id);
      const deposit = depositPositions.get(id);
      const lastSent = lastSmsByTenant.get(id);
      return {
        ...tenantDoc,
        status: computeOperationalTenantStatus({ tenant: tenantDoc }),
        invoiceCount: invCountMap.get(id) || 0,
        paymentCount: payCountMap.get(id) || 0,
        invoiceNoteCount: noteCountMap.get(id) || 0,
        depositReceipted: deposit?.collected || 0,
        depositAvailable: deposit?.available || 0,
        lastSmsAt: lastSent?.sms || null,
        lastEmailAt: lastSent?.email || null,
      };
    });

    return res.status(200).json({
      success: true,
      data: enrichedTenants,
      count: enrichedTenants.length,
      total,
      page,
      pages: Math.ceil(total / limit),
    });
  } catch (err) {
    next(err);
  }
};

// Get single tenant
export const getTenant = async (req, res, next) => {
  try {
    const businessId = resolveBusinessId(req);
    const filter = req.user?.isSystemAdmin
      ? { _id: req.params.id }
      : { _id: req.params.id, business: businessId };

    const tenant = await Tenant.findOne(filter)
      .populate({ path: "unit",            select: "unitNumber property rent amenities status utilities", populate: { path: "property", select: PROPERTY_SELECT } })
      .populate({ path: "additionalUnits", select: UNIT_SELECT, populate: { path: "property", select: PROPERTY_SELECT } })
      .lean();

    if (!tenant) {
      return next(createError(404, "Tenant not found"));
    }

    const foPropertyIds = await getPropertyScope(req);
    if (foPropertyIds !== null) {
      const foSet = new Set(foPropertyIds.map(String));
      // unit.property is already populated in the query above — use it directly
      const propId = tenant.unit?.property?._id || tenant.unit?.property;
      if (!propId || !foSet.has(String(propId))) {
        return next(createError(403, "Not authorized to access this tenant"));
      }
    }

    return res.status(200).json({ success: true, data: tenant });
  } catch (err) {
    next(err);
  }
};

// Update tenant
export const updateTenant = async (req, res, next) => {
  try {
    const tenant = await Tenant.findById(req.params.id).lean();

    const access = authorizeTenantAccess(req, tenant);
    if (!access.allowed) {
      return next(createError(access.status, access.message.replace("access", "update")));
    }

    const normalizedPayload = { ...req.body };
    delete normalizedPayload.business;
    delete normalizedPayload._id;
    delete normalizedPayload.createdAt;
    delete normalizedPayload.updatedAt;

    // A terminated tenant is a historical record — plain data corrections (name, phone,
    // email, etc.) stay allowed here, but unit/status changes must go through the
    // dedicated Restore/Transfer flows instead, which correctly clear termination fields,
    // check the target unit's availability, and sync occupancy. Letting this generic edit
    // form touch unit/status directly is what let a terminated tenant's `unit` field drift
    // out of sync with reality — which the landlord statement (and other reports keyed off
    // tenant.unit) then trusted at face value.
    if (String(tenant.status || "").toLowerCase() === "terminated") {
      const blockedFields = ["unit", "additionalUnits", "status"].filter((field) =>
        Object.prototype.hasOwnProperty.call(normalizedPayload, field)
      );
      if (blockedFields.length > 0) {
        return next(
          createError(
            400,
            `Cannot change ${blockedFields.join("/")} on a terminated tenant from this form. Use "Restore" to reactivate them, or the Transfer flow to reassign their unit.`
          )
        );
      }
    }

    if (normalizedPayload.name !== undefined) {
      normalizedPayload.name = normalizeString(normalizedPayload.name);
    }

    if (normalizedPayload.phone !== undefined) {
      const phoneResult = resolveTenantPhone(normalizedPayload.phone);
      if (phoneResult.error) return next(createError(400, phoneResult.error));
      normalizedPayload.phone = phoneResult.value;
    }

    if (normalizedPayload.idNumber !== undefined) {
      normalizedPayload.idNumber = isPlaceholder(normalizedPayload.idNumber) ? null : normalizeString(normalizedPayload.idNumber);
    }

    if (normalizedPayload.email !== undefined) {
      const emailRaw = String(normalizedPayload.email || "").trim().toLowerCase();
      normalizedPayload.email = isPlaceholder(emailRaw) ? null : emailRaw;
    }

    if (normalizedPayload.tenantCode !== undefined) {
      normalizedPayload.tenantCode = normalizeString(normalizedPayload.tenantCode);
    }

    if (normalizedPayload.paymentMethod !== undefined) {
      normalizedPayload.paymentMethod = normalizePaymentMethod(normalizedPayload.paymentMethod);
    }

    if (normalizedPayload.leaseType !== undefined) {
      normalizedPayload.leaseType = normalizeLower(normalizedPayload.leaseType);
    }

    if (normalizedPayload.status !== undefined) {
      normalizedPayload.status = normalizeTenantStatus(normalizedPayload.status);
    }

    if (normalizedPayload.depositAmount !== undefined) {
      const depositAmount = Number(normalizedPayload.depositAmount || 0);
      if (depositAmount < 0) {
        return next(createError(400, "Deposit amount cannot be negative"));
      }
      normalizedPayload.depositAmount = depositAmount;
    }

    if (normalizedPayload.otherDeposits !== undefined) {
      normalizedPayload.otherDeposits = sanitizeOtherDeposits(normalizedPayload.otherDeposits);
    }

    // Refund state is derived from the actual refund vouchers / landlord refund records (see
    // tenantDepositService), and those records are only written by the deposit settlement flow.
    delete normalizedPayload.depositRefundAmount;
    delete normalizedPayload.depositRefundStatus;
    delete normalizedPayload.depositRefundReference;
    delete normalizedPayload.depositLandlordRefunds;

    if (normalizedPayload.depositForfeitTo !== undefined) {
      const forfeitTo = String(normalizedPayload.depositForfeitTo || "").trim();
      if (forfeitTo && !["landlord", "propertyManager"].includes(forfeitTo)) {
        return next(createError(400, "Forfeited deposit must go to the landlord or the property manager"));
      }
      normalizedPayload.depositForfeitTo = forfeitTo || null;
    }

    if (normalizedPayload.documents !== undefined) {
      normalizedPayload.documents = sanitizeDocuments(normalizedPayload.documents);
    }

    if (normalizedPayload.utilities !== undefined) {
      normalizedPayload.utilities = sanitizeUtilities(normalizedPayload.utilities);
    }

    if (normalizedPayload.recurringCharges !== undefined) {
      normalizedPayload.recurringCharges = sanitizeRecurringCharges(
        normalizedPayload.recurringCharges,
        await getChargeTypes(tenant.business)
      );
    }

    if (normalizedPayload.emergencyContact !== undefined) {
      normalizedPayload.emergencyContact = sanitizeEmergencyContact(
        normalizedPayload.emergencyContact
      );
    }

    const currentAssignedUnitIds = getTenantAssignedUnitIds(tenant);
    const currentUnitId = tenant.unit ? String(tenant.unit) : "";
    let targetUnit = null;
    const requestedUnitId =
      normalizedPayload.unit !== undefined && normalizedPayload.unit !== null
        ? String(normalizedPayload.unit)
        : currentUnitId;
    const requestedAdditionalUnits =
      normalizedPayload.additionalUnits !== undefined
        ? uniqueUnitIds(normalizedPayload.additionalUnits)
        : uniqueUnitIds(tenant.additionalUnits || []);
    const requestedUnits = buildRequestedTenantUnits({
      primaryUnitId: requestedUnitId,
      additionalUnits: requestedAdditionalUnits,
    });
    const isChangingUnit = !!requestedUnitId && requestedUnitId !== currentUnitId;
    const isChangingAdditionalUnits =
      requestedUnits.additional.join(",") !== uniqueUnitIds(tenant.additionalUnits || []).join(",");

    if (normalizedPayload.unit !== undefined || normalizedPayload.additionalUnits !== undefined) {
      if (!mongoose.Types.ObjectId.isValid(requestedUnitId)) {
        return next(createError(400, "A valid unit is required"));
      }

      const requestedUnitDocs = await ensureUnitsBelongToBusiness({
        businessId: tenant.business,
        unitIds: requestedUnits.all,
      });

      await ensureUnitsAvailableForTenant({
        businessId: tenant.business,
        unitDocs: requestedUnitDocs,
        currentTenantId: tenant._id,
        currentlyAssignedUnitIds: currentAssignedUnitIds,
      });

      targetUnit =
        requestedUnitDocs.find((item) => String(item._id) === requestedUnits.primary) || null;

      normalizedPayload.unit = requestedUnits.primary;
      normalizedPayload.additionalUnits = requestedUnits.additional;

      if (normalizedPayload.rent === undefined) {
        normalizedPayload.rent = calculateTenantAssignedRent(requestedUnitDocs, tenant.rent || 0);
      }

      if (normalizedPayload.utilities === undefined) {
        normalizedPayload.utilities = deriveAssignedUtilitiesFromUnitDocs(requestedUnitDocs);
      }

      if (isChangingUnit) {
        normalizedPayload.unitTransferHistory = [
          ...(Array.isArray(tenant.unitTransferHistory) ? tenant.unitTransferHistory : []),
          {
            fromUnit: tenant.unit || null,
            toUnit: requestedUnits.primary || null,
            effectiveDate: new Date(),
            reason: normalizedPayload.transferReason || "Unit reassigned from tenant profile update",
            transferredBy:
              req.user?.id && mongoose.Types.ObjectId.isValid(String(req.user.id))
                ? req.user.id
                : null,
            previousAdditionalUnits: uniqueUnitIds(tenant.additionalUnits || []),
            nextAdditionalUnits: requestedUnits.additional,
          },
        ];
      }
    }

    if (Object.prototype.hasOwnProperty.call(normalizedPayload, "depositHeldBy")) {
      const unit =
        targetUnit ||
        (tenant.unit ? await Unit.findById(tenant.unit).populate("property", "depositHeldBy").lean() : null);

      normalizedPayload.depositHeldBy = normalizeDepositHolder(
        normalizedPayload.depositHeldBy,
        unit?.property?.depositHeldBy
      );
    }

    const requestedStatus =
      normalizedPayload.status !== undefined
        ? normalizeTenantStatus(normalizedPayload.status)
        : normalizeTenantStatus(tenant.status || "active");
    const currentOccupiesUnits = shouldTenantOccupyUnits(tenant);
    const nextOccupiesUnits = shouldTenantOccupyUnits(requestedStatus);

    if (!isChangingUnit && !isChangingAdditionalUnits && nextOccupiesUnits && !currentOccupiesUnits) {
      const requestedUnitDocs = await ensureUnitsBelongToBusiness({
        businessId: tenant.business,
        unitIds: currentAssignedUnitIds,
      });

      await ensureUnitsAvailableForTenant({
        businessId: tenant.business,
        unitDocs: requestedUnitDocs,
        currentTenantId: tenant._id,
      });
    }

    const duplicateQuery = {
      business: tenant.business,
      _id: { $ne: tenant._id },
      $or: [],
    };

    if (normalizedPayload.idNumber) {
      duplicateQuery.$or.push({ idNumber: normalizedPayload.idNumber });
    }

    if (normalizedPayload.tenantCode) {
      duplicateQuery.$or.push({ tenantCode: normalizedPayload.tenantCode });
    }

    if (duplicateQuery.$or.length > 0) {
      const duplicateTenant = await Tenant.findOne(duplicateQuery).lean();

      if (duplicateTenant) {
        if (
          normalizedPayload.idNumber &&
          duplicateTenant.idNumber === normalizedPayload.idNumber
        ) {
          return next(createError(400, "Tenant ID number already exists in this company"));
        }

        if (
          normalizedPayload.tenantCode &&
          duplicateTenant.tenantCode === normalizedPayload.tenantCode
        ) {
          return next(createError(400, "Tenant code already exists in this company"));
        }
      }
    }

    delete normalizedPayload.transferReason;

    const updatedTenant = await populateTenantQuery(
      Tenant.findByIdAndUpdate(
        req.params.id,
        { $set: normalizedPayload },
        { new: true, runValidators: true }
      ).lean()
    );

    const nextAssignedUnitIds = nextOccupiesUnits ? getTenantAssignedUnitIds(updatedTenant) : [];

    if (isChangingUnit || isChangingAdditionalUnits || currentOccupiesUnits !== nextOccupiesUnits) {
      await syncTenantAssignedUnitOccupancy({
        previousUnitIds: currentOccupiesUnits ? currentAssignedUnitIds : [],
        nextUnitIds: nextAssignedUnitIds,
        tenantId: tenant._id,
        effectiveDate: new Date(),
      });
    }

    // One Lease per occupied unit: upsert every unit the tenant now occupies (new
    // or existing, in case rent/terms changed) and terminate any unit they no
    // longer occupy.
    await syncTenantLeaseRecordsForUnits({
      tenantDoc: updatedTenant,
      unitIds: nextAssignedUnitIds,
      terminateUnitIds: currentAssignedUnitIds.filter((id) => !nextAssignedUnitIds.includes(id)),
      action: "upsert",
    });

    const criticalFields = [
      "unit",
      "additionalUnits",
      "rent",
      "depositAmount",
      "depositHeldBy",
      "paymentMethod",
      "status",
      "moveInDate",
      "moveOutDate",
    ].filter((field) => Object.prototype.hasOwnProperty.call(normalizedPayload, field));

    if (criticalFields.length) {
      await logAuditEvent({
        req,
        company: tenant.business,
        action: "tenants.update",
        category: "property",
        severity: criticalFields.some((field) => ["unit", "additionalUnits", "status"].includes(field)) ? "critical" : "important",
        targetType: "Tenant",
        targetId: tenant._id,
        targetName: tenantLabel(updatedTenant),
        message: `Updated tenant ${tenantLabel(updatedTenant)}`,
        metadata: {
          fields: criticalFields,
          previousStatus: tenant.status,
          nextStatus: updatedTenant.status,
          previousUnit: tenant.unit,
          nextUnit: updatedTenant.unit?._id || updatedTenant.unit,
        },
      });
    }

    return res.status(200).json({
      success: true,
      data: updatedTenant,
    });
  } catch (err) {
    if (err?.code === 11000) {
      if (isAgreementNumberDuplicateError(err)) {
        return next(createError(409, "Tenant could not be updated because a lease agreement number conflict was detected. Please try again."));
      }

      const duplicateField = Object.keys(err.keyPattern || {})[0] || "field";

      if (duplicateField === "idNumber") {
        return next(createError(400, "Tenant ID number already exists in this company"));
      }

      if (duplicateField === "tenantCode") {
        return next(createError(400, "Tenant code already exists in this company"));
      }
    }

    if (err?.statusCode === 409 && String(err?.message || "").includes("agreement number")) {
      return next(createError(409, err.message));
    }

    next(err);
  }
};

// Delete tenant
export const deleteTenant = async (req, res, next) => {
  try {
    const tenant = await Tenant.findById(req.params.id).lean();

    const access = authorizeTenantAccess(req, tenant);
    if (!access.allowed) {
      return next(createError(access.status, access.message.replace("access", "delete")));
    }

    const { summary, hasDependencies } = await getTenantDependencySummary(tenant);

    if (hasDependencies) {
      return res.status(400).json({
        success: false,
        message: `Cannot delete tenant with historical records (${formatTenantDependencySummary(summary)}). Terminate or archive the tenant instead.`,
        data: {
          dependencySummary: summary,
        },
      });
    }

    await syncTenantAssignedUnitOccupancy({
      previousUnitIds: getTenantAssignedUnitIds(tenant),
      nextUnitIds: [],
      tenantId: tenant._id,
      effectiveDate: new Date(),
    });

    // Clean up auto-created lease records before deleting the tenant
    await Promise.all([
      Lease.deleteMany({ tenant: tenant._id, business: tenant.business }),
      Tenant.findByIdAndDelete(req.params.id),
    ]);
    await logAuditEvent({
      req,
      company: tenant.business,
      action: "tenants.delete",
      category: "property",
      severity: "critical",
      targetType: "Tenant",
      targetId: tenant._id,
      targetName: tenantLabel(tenant),
      message: `Deleted tenant ${tenantLabel(tenant)}`,
      metadata: {
        unit: tenant.unit,
        additionalUnits: tenant.additionalUnits,
      },
    });

    return res.status(200).json({
      success: true,
      message: "Tenant deleted successfully",
    });
  } catch (err) {
    next(err);
  }
};

const invokeDeleteForTenant = ({ req, tenantId }) => {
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
        reject(err || new Error("Failed to delete tenant."));
      }
    };

    Promise.resolve(
      deleteTenant({ ...req, params: { ...(req.params || {}), id: String(tenantId) } }, response, nextFn)
    ).catch((err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
  });
};

// Batch delete tenants: single client round trip, per-row processing preserved
export const batchDeleteTenants = async (req, res, next) => {
  try {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
    const validIds = Array.from(
      new Set(ids.map((id) => String(id || "").trim()).filter((id) => mongoose.Types.ObjectId.isValid(id)))
    );

    if (!validIds.length) {
      return next(createError(400, "At least one tenant id is required."));
    }

    const succeeded = [];
    const failed = [];

    for (const tenantId of validIds) {
      try {
        const { statusCode, payload } = await invokeDeleteForTenant({ req, tenantId });
        if (Number(statusCode || 200) >= 400) {
          failed.push({ id: tenantId, reason: payload?.message || payload?.error || "Failed to delete tenant." });
          continue;
        }
        succeeded.push({ id: tenantId, message: payload?.message || "Tenant deleted successfully" });
      } catch (error) {
        failed.push({ id: tenantId, reason: error?.message || "Failed to delete tenant." });
      }
    }

    return res.status(200).json({
      succeeded,
      failed,
      succeededCount: succeeded.length,
      failedCount: failed.length,
    });
  } catch (error) {
    next(error);
  }
};

// Update tenant status
export const updateTenantStatus = async (req, res, next) => {
  try {
    const tenant = await Tenant.findById(req.params.id).lean();

    const access = authorizeTenantAccess(req, tenant);
    if (!access.allowed) {
      return next(createError(access.status, access.message));
    }

    const requestedStatus = String(req.body?.status || "").toLowerCase();
    const status = requestedStatus === "moved_out" ? "terminated" : requestedStatus;
    const terminationDate = req.body?.terminationDate || req.body?.moveOutDate || null;
    const terminationReason = String(req.body?.terminationReason || "").trim();

    if (!status) {
      return next(createError(400, "Tenant status is required"));
    }

    const currentAssignedUnitIds = getTenantAssignedUnitIds(tenant);
    const previousOccupiedUnitIds = shouldTenantOccupyUnits(tenant) ? currentAssignedUnitIds : [];
    const nextOccupiedUnitIds = shouldTenantOccupyUnits(status) ? currentAssignedUnitIds : [];
    const updateData = { status };

    if (status === "terminated") {
      const effectiveTerminationDate = terminationDate ? new Date(terminationDate) : new Date();
      if (Number.isNaN(effectiveTerminationDate.getTime())) {
        return next(createError(400, "A valid termination date is required"));
      }

      const today = new Date();
      today.setHours(23, 59, 59, 999);
      if (effectiveTerminationDate.getTime() > today.getTime()) {
        return next(createError(400, "Future-dated termination is not supported. Use today or an earlier date."));
      }

      updateData.moveOutDate = effectiveTerminationDate;
      updateData.terminationDate = effectiveTerminationDate;
      updateData.terminationReason = terminationReason;
    } else if (
      shouldTenantOccupyUnits(status) &&
      !shouldTenantOccupyUnits(tenant)
    ) {
      if (!currentAssignedUnitIds.length) {
        return next(createError(400, "Cannot activate tenant because no unit is assigned"));
      }

      const requestedUnitDocs = await ensureUnitsBelongToBusiness({
        businessId: tenant.business,
        unitIds: currentAssignedUnitIds,
      });

      await ensureUnitsAvailableForTenant({
        businessId: tenant.business,
        unitDocs: requestedUnitDocs,
        currentTenantId: tenant._id,
      });

      updateData.terminationDate = null;
      updateData.terminationReason = "";
      updateData.moveOutDate = null;
    }

    const updatedTenantDoc = await populateTenantQuery(
      Tenant.findByIdAndUpdate(
        req.params.id,
        { $set: updateData },
        { new: true, runValidators: true }
      ).lean()
    );

    if (
      previousOccupiedUnitIds.join(",") !== nextOccupiedUnitIds.join(",") ||
      status === "terminated" ||
      (shouldTenantOccupyUnits(status) && !shouldTenantOccupyUnits(tenant))
    ) {
      await syncTenantAssignedUnitOccupancy({
        previousUnitIds: previousOccupiedUnitIds,
        nextUnitIds: nextOccupiedUnitIds,
        tenantId: tenant._id,
        effectiveDate: updateData.terminationDate || updateData.moveOutDate || new Date(),
      });
    }

    const isRestore = shouldTenantOccupyUnits(status) && !shouldTenantOccupyUnits(tenant);
    const isTerminate = status === "terminated";
    // Every unit this tenant occupies gets its lease terminated/restored together —
    // not just the primary unit's.
    await syncTenantLeaseRecordsForUnits({
      tenantDoc: updatedTenantDoc,
      unitIds: isTerminate ? [] : nextOccupiedUnitIds,
      terminateUnitIds: isTerminate ? previousOccupiedUnitIds : [],
      action: isRestore ? "restore" : "upsert",
      effectiveDate: updateData.terminationDate || updateData.moveOutDate || null,
      terminationReason,
    });

    const updatedTenant = updatedTenantDoc;
    const depositPosition = isTerminate ? await syncTenantDepositRefundState(tenant._id, tenant.business) : null;

    await logAuditEvent({
      req,
      company: tenant.business,
      action: status === "terminated" ? "tenants.terminate" : "tenants.status.update",
      category: "property",
      severity: "critical",
      targetType: "Tenant",
      targetId: tenant._id,
      targetName: tenantLabel(updatedTenant),
      message: status === "terminated"
        ? `Terminated tenant ${tenantLabel(updatedTenant)}`
        : `Changed tenant ${tenantLabel(updatedTenant)} status to ${status}`,
      metadata: {
        previousStatus: tenant.status,
        nextStatus: status,
        terminationDate: updateData.terminationDate || null,
        terminationReason,
        depositAvailable: depositPosition?.available ?? null,
        previousUnits: previousOccupiedUnitIds,
        nextUnits: nextOccupiedUnitIds,
      },
    });

    if (!updatedTenant) {
      return next(createError(404, "Tenant not found"));
    }

    // updatedTenant is a plain object (the findByIdAndUpdate query above is .lean()'d for
    // performance) — it has no .toObject() method, so calling it here threw a TypeError on
    // every single status change (terminate included), which surfaced to the user as a
    // generic 500 "Internal Server Error" even though the update itself had already
    // succeeded. The Tenant schema defines no virtuals, so there's nothing .toObject({
    // virtuals: true }) was actually adding — a plain shallow copy is equivalent.
    const tenantObj = { ...updatedTenant };
    tenantObj.status = computeOperationalTenantStatus({ tenant: updatedTenant });
    return res.status(200).json({ success: true, data: tenantObj, message: status === "terminated" ? "Tenant terminated successfully" : "Tenant status updated successfully" });
  } catch (err) {
    next(err);
  }
};

// Get tenant payments
export const getTenantPayments = async (req, res, next) => {
  try {
    const tenant = await Tenant.findById(req.params.id).lean();

    const access = authorizeTenantAccess(req, tenant);
    if (!access.allowed) {
      return next(createError(access.status, access.message));
    }

    const foPropertyIds = await getPropertyScope(req);
    if (foPropertyIds !== null) {
      const foSet = new Set(foPropertyIds.map(String));
      const unitDoc = tenant.unit ? await Unit.findById(tenant.unit, { property: 1 }).lean() : null;
      if (!unitDoc || !foSet.has(String(unitDoc.property))) {
        return next(createError(403, "Not authorized to access this tenant"));
      }
    }

    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit) || 50));
    const skip = (page - 1) * limit;

    const [payments, total] = await Promise.all([
      RentPayment.find({ tenant: req.params.id, business: tenant.business })
        .sort({ paymentDate: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      RentPayment.countDocuments({ tenant: req.params.id, business: tenant.business }),
    ]);

    return res.status(200).json({
      success: true,
      data: payments,
      total,
      page,
      pages: Math.ceil(total / limit),
    });
  } catch (err) {
    next(err);
  }
};

// How much deposit is actually collected-and-not-yet-applied for a tenant — never the
// lease's configured/required depositAmount, which doesn't move. Shared by getTenantBalance
// and the "Deposit Applied" receipt flow (rentPayment.js), which validates against it.
// Collected - applied - refunded now lives in tenantDepositService; re-exported for existing importers.
export { resolveTenantDepositAvailable };

// Get tenant balance
export const getTenantBalance = async (req, res, next) => {
  try {
    const tenant = await Tenant.findById(req.params.id).lean();

    const access = authorizeTenantAccess(req, tenant);
    if (!access.allowed) {
      return next(createError(access.status, access.message));
    }

    const foPropertyIds = await getPropertyScope(req);
    if (foPropertyIds !== null) {
      const foSet = new Set(foPropertyIds.map(String));
      const unitDoc = tenant.unit ? await Unit.findById(tenant.unit, { property: 1 }).lean() : null;
      if (!unitDoc || !foSet.has(String(unitDoc.property))) {
        return next(createError(403, "Not authorized to access this tenant"));
      }
    }

    const confirmedActiveMatch = {
      tenant: tenant._id,
      business: tenant.business,
      isConfirmed: true,
      isCancelled: { $ne: true },
      isReversed: { $ne: true },
    };

    const [[totalAgg], { depositCollected, depositApplied, depositAvailable }] = await Promise.all([
      RentPayment.aggregate([
        { $match: { ...confirmedActiveMatch, paymentType: { $in: ["rent", "utility", "deposit"] } } },
        { $group: { _id: null, total: { $sum: "$amount" } } },
      ]),
      resolveTenantDepositAvailable(tenant._id, tenant.business),
    ]);
    const totalPaid = totalAgg?.total || 0;

    return res.status(200).json({
      success: true,
      data: {
        tenant: tenant.name,
        currentBalance: tenant.balance,
        totalPaid,
        unit: tenant.unit,
        depositHeldBy: tenant.depositHeldBy || "Management Company",
        depositAmount: Number(tenant.depositAmount || 0),
        depositCollected,
        depositApplied,
        depositAvailable,
      },
    });
  } catch (err) {
    next(err);
  }
};

// Statement bundle — returns tenant + leases + receipts + invoices + notes in one request,
// replacing 5 separate API calls with a single parallel fetch.
export const getTenantStatementBundle = async (req, res, next) => {
  try {
    const businessId = resolveBusinessId(req);
    const tenantId = req.params.id;
    const filter = req.user?.isSystemAdmin
      ? { _id: tenantId }
      : { _id: tenantId, business: businessId };

    // Auth check — fast lean query
    const tenantBase = await Tenant.findOne(filter).select("_id business unit").lean();
    if (!tenantBase) return next(createError(404, "Tenant not found"));

    const foPropertyIds = await getPropertyScope(req);
    if (foPropertyIds !== null) {
      const foSet = new Set(foPropertyIds.map(String));
      const unitDoc = tenantBase.unit ? await Unit.findById(tenantBase.unit, { property: 1 }).lean() : null;
      if (!unitDoc || !foSet.has(String(unitDoc.property))) {
        return next(createError(403, "Not authorized to access this tenant"));
      }
    }

    const bId = tenantBase.business;

    const [tenant, leases, receipts, invoices, invoiceNotes, depositPosition, depositRefunds] = await Promise.all([
      // Full tenant with unit/property populate
      Tenant.findOne(filter)
        .populate({ path: "unit",            select: "unitNumber property rent amenities status utilities", populate: { path: "property", select: PROPERTY_SELECT } })
        .populate({ path: "additionalUnits", select: UNIT_SELECT, populate: { path: "property", select: PROPERTY_SELECT } })
        .lean(),

      // Leases for this tenant
      Lease.find({ business: bId, tenant: tenantId })
        .sort({ startDate: -1, createdAt: -1 })
        .limit(50)
        .populate("tenant", "name tenantCode email phone idNumber leaseType moveInDate moveOutDate status")
        .populate({ path: "unit", select: "unitNumber unitName property rent status", populate: { path: "property", select: "propertyName propertyCode name address landlords" } })
        .populate("landlord", "landlordName landlordCode phoneNumber email")
        .lean(),

      // Active receipts (limit 500 — same as frontend calls)
      RentPayment.find({ business: bId, tenant: tenantId, ledgerType: "receipts", isConfirmed: true, isCancelled: { $ne: true }, isReversed: { $ne: true }, reversalOf: null })
        .sort({ paymentDate: -1, createdAt: -1 })
        .limit(500)
        .lean(),

      // Invoices (pending / paid / partially_paid)
      TenantInvoice.find({ business: bId, tenant: tenantId, status: { $in: ["pending", "paid", "partially_paid"] } })
        .sort({ invoiceDate: -1, createdAt: -1 })
        .lean(),

      // Invoice notes
      TenantInvoiceNote.find({ business: bId, tenant: tenantId, status: { $nin: ["cancelled", "reversed"] } })
        .sort({ noteDate: -1, createdAt: -1 })
        .lean(),

      // Deposit position + paid refunds for the statement's deposit strip
      computeTenantDepositPositions(bId, [tenantId]).then((positions) => positions.get(String(tenantId)) || null),
      PaymentVoucher.find({ business: bId, tenant: tenantId, category: "deposit_refund", status: "paid" })
        .select("voucherNo amount paidDate")
        .sort({ paidDate: 1 })
        .lean(),
    ]);

    return res.status(200).json({
      success: true,
      tenant,
      leases,
      receipts: { items: receipts, total: receipts.length },
      invoices,
      invoiceNotes,
      deposit: depositPosition ? { ...depositPosition, refunds: depositRefunds } : null,
    });
  } catch (err) {
    next(err);
  }
};

// Get tenant total due

export const getTenantTotalDue = async (tenantId) => {
  try {
    const tenant = await Tenant.findById(tenantId).select("unit additionalUnits rent balance").lean();
    if (!tenant) return { rent: 0, utilities: [], total: 0 };

    const assignedUnitIds = getTenantAssignedUnitIds(tenant);
    if (!assignedUnitIds.length) return { rent: 0, utilities: [], total: 0 };

    const units = await Unit.find({ _id: { $in: assignedUnitIds } })
      .populate("utilities.utility", "name unitCost billingCycle")
      .lean();

    if (!units.length) return { rent: 0, utilities: [], total: 0 };

    let totalRent = 0;
    let total = 0;
    const utilities = [];

    units.forEach((unit) => {
      const unitRent = Number(unit.rent || 0);
      totalRent += unitRent;
      total += unitRent;

      (unit.utilities || []).forEach((item) => {
        const utility = item.utility;
        if (!utility || item.isIncluded) return;

        let charge = 0;
        switch (utility.billingCycle) {
          case "monthly":
            charge = item.unitCharge || utility.unitCost || 0;
            break;
          case "quarterly":
            charge = (item.unitCharge || utility.unitCost || 0) / 3;
            break;
          case "yearly":
            charge = (item.unitCharge || utility.unitCost || 0) / 12;
            break;
          default:
            charge = item.unitCharge || utility.unitCost || 0;
        }

        utilities.push({
          unit: unit.unitNumber,
          utility: utility.name,
          amount: charge,
        });
        total += charge;
      });
    });

    return {
      rent: totalRent,
      utilities,
      total,
      tenantBalance: Number(tenant.balance || 0),
    };
  } catch (error) {
    console.error("Error calculating tenant total due:", error);
    return { rent: 0, utilities: [], total: 0, tenantBalance: 0 };
  }
};



export const transferTenantUnit = async (req, res, next) => {
  try {
    const tenant = await Tenant.findById(req.params.id).lean();

    const access = authorizeTenantAccess(req, tenant);
    if (!access.allowed) {
      return next(createError(access.status, access.message.replace("access", "transfer")));
    }

    const nextPrimaryUnitId = toObjectIdString(req.body?.newUnit || req.body?.unit);
    if (!isValidObjectIdString(nextPrimaryUnitId)) {
      return next(createError(400, "A valid destination unit is required"));
    }

    const keepPreviousUnitAssigned = Boolean(req.body?.keepPreviousUnitAssigned);
    const reason = normalizeString(req.body?.reason) || "Tenant transferred to a new unit";
    const effectiveDate = req.body?.effectiveDate ? new Date(req.body.effectiveDate) : new Date();
    const depositTopUpAmount = Math.max(0, Number(req.body?.depositTopUpAmount || 0));
    const reduceDepositToNewUnit = Boolean(req.body?.reduceDepositToNewUnit);
    const previousPrimaryUnitId = toObjectIdString(tenant.unit);
    const previousAdditionalUnitIds = uniqueUnitIds(tenant.additionalUnits || []);

    // The transfer's effective date must not be backdated into a statement period that's
    // already closed/locked — otherwise it rewrites which unit a prior, already-reported
    // period's occupancy belonged to.
    await assertPeriodOpen(tenant.business, effectiveDate);

    // A transfer must not leave an unpaid invoice sitting against a unit the tenant no
    // longer occupies — that invoice keeps showing up on the landlord statement for a
    // unit that's now someone else's, misleadingly merged into the moved tenant's row.
    // Require the manager to cancel/resolve it first, so the statement stays clean.
    if (previousPrimaryUnitId && previousPrimaryUnitId !== nextPrimaryUnitId && !keepPreviousUnitAssigned) {
      const effectiveDayStart = new Date(effectiveDate);
      effectiveDayStart.setHours(0, 0, 0, 0);

      const openInvoicesAtPreviousUnit = await TenantInvoice.find({
        tenant: tenant._id,
        unit: previousPrimaryUnitId,
        business: tenant.business,
        status: { $in: ["pending", "partially_paid"] },
        invoiceDate: { $gte: effectiveDayStart },
      })
        .select("_id invoiceNumber amount invoiceDate category")
        .limit(20)
        .lean();

      if (openInvoicesAtPreviousUnit.length > 0) {
        const err = new Error(
          `This tenant has ${openInvoicesAtPreviousUnit.length} unpaid invoice(s) at their current unit dated on or after the transfer date (e.g. ${openInvoicesAtPreviousUnit[0].invoiceNumber || openInvoicesAtPreviousUnit[0]._id}). Cancel or resolve them before transferring, so the landlord statement doesn't keep showing charges for a unit they no longer occupy.`
        );
        err.statusCode = 409;
        err.code = "OPEN_INVOICES_AT_PREVIOUS_UNIT";
        err.openInvoiceIds = openInvoicesAtPreviousUnit.map((inv) => String(inv._id));
        return next(err);
      }
    }

    const nextAdditionalUnits = keepPreviousUnitAssigned && previousPrimaryUnitId && previousPrimaryUnitId !== nextPrimaryUnitId
      ? uniqueUnitIds([...previousAdditionalUnitIds, previousPrimaryUnitId]).filter((item) => item !== nextPrimaryUnitId)
      : previousAdditionalUnitIds.filter((item) => item !== nextPrimaryUnitId);

    const requestedUnits = buildRequestedTenantUnits({
      primaryUnitId: nextPrimaryUnitId,
      additionalUnits: nextAdditionalUnits,
    });

    const requestedUnitDocs = await ensureUnitsBelongToBusiness({
      businessId: tenant.business,
      unitIds: requestedUnits.all,
    });

    await ensureUnitsAvailableForTenant({
      businessId: tenant.business,
      unitDocs: requestedUnitDocs,
      currentTenantId: tenant._id,
      currentlyAssignedUnitIds: getTenantAssignedUnitIds(tenant),
    });

    // A genuine move (not "keep previous unit assigned") must also carry forward any frozen
    // Bal B/F snapshot still keyed to the unit the tenant is leaving. That snapshot
    // (LandlordStatementTenantBalance) is written once when a statement is processed and
    // never revisited afterward — so without this, it keeps resurrecting a stale balance at
    // the old (now vacated) unit on every future statement, forever, no matter what's done
    // to the tenant's invoices. The row already carries its own `tenant`/`unit` ObjectId
    // fields independent of its cache-key string, so no guessing is needed: find the most
    // recent row for this tenant still sitting at the unit they're leaving, and move it.
    if (previousPrimaryUnitId && previousPrimaryUnitId !== nextPrimaryUnitId && !keepPreviousUnitAssigned) {
      try {
        const propertyId = requestedUnitDocs.find((u) => String(u._id) === nextPrimaryUnitId)?.property?._id;
        if (propertyId) {
          const staleRow = await LandlordStatementTenantBalance.findOne({
            tenant: tenant._id,
            property: propertyId,
            unit: previousPrimaryUnitId,
          }).sort({ periodEnd: -1 });

          if (staleRow) {
            const newTenantKey = `${nextPrimaryUnitId}:${String(tenant._id)}`;
            const destinationRow = await LandlordStatementTenantBalance.findOne({
              statement: staleRow.statement,
              tenantKey: newTenantKey,
            });

            if (destinationRow && String(destinationRow._id) !== String(staleRow._id)) {
              // The new unit already has its own row for this exact statement (e.g. the
              // tenant briefly occupied both units in the same period) — merge, don't clobber.
              destinationRow.balanceCF = round2(Number(destinationRow.balanceCF || 0) + Number(staleRow.balanceCF || 0));
              await destinationRow.save();
              await LandlordStatementTenantBalance.deleteOne({ _id: staleRow._id });
            } else {
              staleRow.unit = nextPrimaryUnitId;
              staleRow.tenantKey = newTenantKey;
              await staleRow.save();
            }
          }

          // Anything else for this tenant still sitting at the old unit — invoices, debit/
          // credit notes, receipts — that was NOT already baked into a closed statement's
          // frozen numbers should move with the tenant too: it's still mutable, unreported
          // data, not locked history. "Already closed" means its own recognition date falls
          // on/before the last PROCESSED statement's cutoff for this property; only that
          // boundary is treated as immutable. (The unpaid-invoice guard above already blocks
          // genuinely open invoices dated on/after the effective date from reaching this
          // point at all — this covers everything else: paid invoices, notes, receipts.)
          const lastProcessed = await ProcessedStatement.findOne({
            property: propertyId,
            status: { $ne: "reversed" },
          })
            .sort({ cutoffAt: -1, closedAt: -1, periodEnd: -1 })
            .select("cutoffAt periodEnd")
            .lean();
          const lockCutoff = lastProcessed?.cutoffAt || lastProcessed?.periodEnd || null;

          const notYetLocked = (primaryField, fallbackField) =>
            lockCutoff
              ? {
                  $or: [
                    { [primaryField]: { $gt: lockCutoff } },
                    {
                      $and: [
                        { $or: [{ [primaryField]: { $exists: false } }, { [primaryField]: null }] },
                        { [fallbackField]: { $gt: lockCutoff } },
                      ],
                    },
                  ],
                }
              : {};

          await Promise.all([
            TenantInvoice.updateMany(
              {
                tenant: tenant._id,
                unit: previousPrimaryUnitId,
                status: { $nin: ["cancelled", "reversed"] },
                ...notYetLocked("bookingDate", "invoiceDate"),
              },
              { $set: { unit: nextPrimaryUnitId } }
            ),
            TenantInvoiceNote.updateMany(
              {
                tenant: tenant._id,
                unit: previousPrimaryUnitId,
                status: { $nin: ["cancelled", "reversed"] },
                postingStatus: { $nin: ["failed", "reversed"] },
                ...(lockCutoff ? { noteDate: { $gt: lockCutoff } } : {}),
              },
              { $set: { unit: nextPrimaryUnitId } }
            ),
            RentPayment.updateMany(
              {
                tenant: tenant._id,
                unit: previousPrimaryUnitId,
                isCancelled: { $ne: true },
                isReversed: { $ne: true },
                ...notYetLocked("bookingDate", "paymentDate"),
              },
              { $set: { unit: nextPrimaryUnitId } }
            ),
          ]);
        }
      } catch (rekeyErr) {
        console.error("Failed to re-key landlord statement records after unit transfer:", rekeyErr?.message);
      }
    }

    const newUnitDeposit = Number(requestedUnitDocs.find((u) => String(u._id) === nextPrimaryUnitId)?.deposit || 0);
    const currentDepositAmount = Number(tenant.depositAmount || 0);

    let resolvedDepositAmount;
    if (depositTopUpAmount > 0) {
      resolvedDepositAmount = currentDepositAmount + depositTopUpAmount;
    } else if (reduceDepositToNewUnit && newUnitDeposit < currentDepositAmount) {
      resolvedDepositAmount = newUnitDeposit;
    }

    const updatedTenant = await populateTenantQuery(
      Tenant.findByIdAndUpdate(
        tenant._id,
        {
          $set: {
            unit: requestedUnits.primary,
            additionalUnits: requestedUnits.additional,
            rent: calculateTenantAssignedRent(requestedUnitDocs, tenant.rent || 0),
            utilities: deriveAssignedUtilitiesFromUnitDocs(requestedUnitDocs),
            ...(resolvedDepositAmount !== undefined && { depositAmount: resolvedDepositAmount }),
          },
          $push: {
            unitTransferHistory: {
              fromUnit: tenant.unit || null,
              toUnit: requestedUnits.primary || null,
              effectiveDate,
              reason,
              transferredBy:
                req.user?.id && mongoose.Types.ObjectId.isValid(String(req.user.id))
                  ? req.user.id
                  : null,
              previousAdditionalUnits: previousAdditionalUnitIds,
              nextAdditionalUnits: requestedUnits.additional,
            },
          },
        },
        { new: true, runValidators: true }
      ).lean()
    );

    // Sync leases to reflect the new unit set: upsert a lease for every unit the
    // tenant now occupies, terminate the lease for any unit they moved out of.
    await syncTenantLeaseRecordsForUnits({
      tenantDoc: updatedTenant,
      unitIds: requestedUnits.all,
      terminateUnitIds: getTenantAssignedUnitIds(tenant).filter((id) => !requestedUnits.all.includes(id)),
      preloadedUnitDocs: requestedUnitDocs,
      action: "upsert",
      effectiveDate,
    }).catch((err) =>
      console.error("Lease sync after unit transfer failed:", err?.message)
    );

    await syncTenantAssignedUnitOccupancy({
      previousUnitIds: getTenantAssignedUnitIds(tenant),
      nextUnitIds: getTenantAssignedUnitIds(updatedTenant),
      tenantId: tenant._id,
      effectiveDate,
    });

    await logAuditEvent({
      req,
      company: tenant.business,
      action: "tenants.transfer_unit",
      category: "property",
      severity: "critical",
      targetType: "Tenant",
      targetId: tenant._id,
      targetName: tenantLabel(updatedTenant),
      message: `Transferred tenant ${tenantLabel(updatedTenant)} to another unit`,
      metadata: {
        fromUnit: previousPrimaryUnitId,
        toUnit: nextPrimaryUnitId,
        previousAdditionalUnits: previousAdditionalUnitIds,
        nextAdditionalUnits: getTenantAssignedUnitIds(updatedTenant).filter((id) => id !== nextPrimaryUnitId),
        effectiveDate,
        reason,
        depositTopUpAmount: depositTopUpAmount || 0,
        depositReduced: reduceDepositToNewUnit && resolvedDepositAmount !== undefined && resolvedDepositAmount < currentDepositAmount,
        newDepositAmount: resolvedDepositAmount ?? currentDepositAmount,
      },
    });

    return res.status(200).json({
      success: true,
      data: updatedTenant,
      message: "Tenant unit transferred successfully",
    });
  } catch (err) {
    next(err);
  }
};

// Undo the tenant's most recent unit transfer, moving them back to the unit they occupied
// before it. Only the single most recent, not-already-rolled-back transfer is eligible —
// and only while the tenant's current unit still matches where that transfer moved them to,
// so this never silently clobbers a later transfer or manual edit.
export const rollbackTenantTransfer = async (req, res, next) => {
  try {
    const tenant = await Tenant.findById(req.params.id).lean();

    const access = authorizeTenantAccess(req, tenant);
    if (!access.allowed) {
      return next(createError(access.status, access.message.replace("access", "roll back a transfer for")));
    }

    const history = Array.isArray(tenant.unitTransferHistory) ? tenant.unitTransferHistory : [];
    const lastIndex = history.length - 1;
    const lastEntry = lastIndex >= 0 ? history[lastIndex] : null;

    if (!lastEntry || lastEntry.rolledBack) {
      return next(createError(400, "There is no recent unit transfer to roll back for this tenant."));
    }

    const targetUnitId = toObjectIdString(lastEntry.fromUnit);
    if (!targetUnitId) {
      return next(createError(400, "This transfer has no previous unit on record to roll back to."));
    }

    const currentPrimaryUnitId = toObjectIdString(tenant.unit);
    if (currentPrimaryUnitId !== toObjectIdString(lastEntry.toUnit)) {
      // Something has moved this tenant again since — another transfer or a manual edit.
      // Refuse rather than guess which state to restore.
      return next(
        createError(409, "This tenant's unit has changed since that transfer — rollback is no longer safe. Use Transfer Unit instead.")
      );
    }

    const previousAdditionalUnitIds = uniqueUnitIds(lastEntry.previousAdditionalUnits || []);
    const requestedUnits = buildRequestedTenantUnits({
      primaryUnitId: targetUnitId,
      additionalUnits: previousAdditionalUnitIds,
    });

    const requestedUnitDocs = await ensureUnitsBelongToBusiness({
      businessId: tenant.business,
      unitIds: requestedUnits.all,
    });

    await ensureUnitsAvailableForTenant({
      businessId: tenant.business,
      unitDocs: requestedUnitDocs,
      currentTenantId: tenant._id,
      currentlyAssignedUnitIds: getTenantAssignedUnitIds(tenant),
    });

    const rolledBackByUserId =
      req.user?.id && mongoose.Types.ObjectId.isValid(String(req.user.id)) ? req.user.id : null;

    const updatedTenant = await populateTenantQuery(
      Tenant.findByIdAndUpdate(
        tenant._id,
        {
          $set: {
            unit: requestedUnits.primary,
            additionalUnits: requestedUnits.additional,
            rent: calculateTenantAssignedRent(requestedUnitDocs, tenant.rent || 0),
            utilities: deriveAssignedUtilitiesFromUnitDocs(requestedUnitDocs),
            [`unitTransferHistory.${lastIndex}.rolledBack`]: true,
            [`unitTransferHistory.${lastIndex}.rolledBackAt`]: new Date(),
            [`unitTransferHistory.${lastIndex}.rolledBackBy`]: rolledBackByUserId,
          },
        },
        { new: true, runValidators: true }
      ).lean()
    );

    await syncTenantLeaseRecordsForUnits({
      tenantDoc: updatedTenant,
      unitIds: requestedUnits.all,
      terminateUnitIds: getTenantAssignedUnitIds(tenant).filter((id) => !requestedUnits.all.includes(id)),
      preloadedUnitDocs: requestedUnitDocs,
      action: "upsert",
    }).catch((err) =>
      console.error("Lease sync after transfer rollback failed:", err?.message)
    );

    await syncTenantAssignedUnitOccupancy({
      previousUnitIds: getTenantAssignedUnitIds(tenant),
      nextUnitIds: getTenantAssignedUnitIds(updatedTenant),
      tenantId: tenant._id,
      effectiveDate: new Date(),
    });

    await logAuditEvent({
      req,
      company: tenant.business,
      action: "tenants.rollback_transfer",
      category: "property",
      severity: "critical",
      targetType: "Tenant",
      targetId: tenant._id,
      targetName: tenantLabel(updatedTenant),
      message: `Rolled back unit transfer for ${tenantLabel(updatedTenant)} to their previous unit`,
      metadata: {
        rolledBackFromUnit: toObjectIdString(lastEntry.toUnit),
        rolledBackToUnit: targetUnitId,
        previousAdditionalUnits: previousAdditionalUnitIds,
      },
    });

    return res.status(200).json({
      success: true,
      data: updatedTenant,
      message: "Unit transfer rolled back successfully",
    });
  } catch (err) {
    next(err);
  }
};

// Bulk import tenants from Excel
export const bulkImportTenants = async (req, res, next) => {
  try {
    const { tenants: tenantsData } = req.body;
    const businessId = resolveBusinessId(req);

    if (!businessId) {
      return next(createError(400, "Business context is required"));
    }

    if (!Array.isArray(tenantsData) || tenantsData.length === 0) {
      return next(createError(400, "No tenant data provided"));
    }

    if (tenantsData.length > 1000) {
      return next(createError(400, "Maximum 1000 tenants per import"));
    }

    const units = await Unit.find({ business: businessId }).lean().limit(10000).select("_id unitNumber property status isVacant rent deposit utilities").populate("property", "propertyCode landlords depositHeldBy letManage lettingFeeMode lettingFeeValue");
    const unitMap = new Map();

    units.forEach((unit) => {
      const propertyCode = unit.property?.propertyCode?.toLowerCase();
      const unitNumber = unit.unitNumber?.toLowerCase();
      if (propertyCode && unitNumber) {
        unitMap.set(`${propertyCode}|${unitNumber}`, unit);
      }
    });

    const existingTenants = await Tenant.find({ business: businessId }).select("_id idNumber tenantCode").limit(10000).lean();
    const existingIds = new Set(
      existingTenants.map((t) => String(t.idNumber || "").toLowerCase()).filter(Boolean)
    );
    const existingCodes = new Set(
      existingTenants.map((t) => String(t.tenantCode || "").toLowerCase()).filter(Boolean)
    );

    // Pre-compute max tenant code once — avoids one aggregation per tenant row
    const { tenantCodePrefix: bulkImportTenantCodePrefix } = await getPmsBillingSettings(businessId);
    const escapedTenantCodePrefix = bulkImportTenantCodePrefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const maxCodeResult = await Tenant.aggregate([
      { $match: { business: new mongoose.Types.ObjectId(String(businessId)), tenantCode: { $regex: new RegExp(`^${escapedTenantCodePrefix}\\d+$`) } } },
      { $project: { num: { $toInt: { $substr: ["$tenantCode", bulkImportTenantCodePrefix.length, -1] } } } },
      { $group: { _id: null, maxNum: { $max: "$num" } } },
    ]);
    let nextTenantCodeNum = (maxCodeResult[0]?.maxNum ?? 0) + 1;

    const successful = [];
    const failed = [];
    const docsToInsert = [];

    for (let i = 0; i < tenantsData.length; i++) {
      const record = tenantsData[i];
      const rowIndex = Number(record?.rowNumber || i + 2);

      try {
        const normalizedTenantName = normalizeString(record.tenantName);
        const phoneResult = resolveTenantPhone(record.phoneNumber);
        if (phoneResult.error) {
          failed.push({ tenantName: record.tenantName, error: phoneResult.error, row: rowIndex });
          continue;
        }
        const normalizedPhoneNumber = phoneResult.value;
        const normalizedIdNumber = isPlaceholder(record.idNumber) ? null : normalizeString(record.idNumber);

        if (!normalizedTenantName) {
          failed.push({
            tenantName: record.tenantName,
            error: "Tenant Name is required",
            row: rowIndex,
          });
          continue;
        }

        if (!record.propertyCode) {
          failed.push({
            tenantName: record.tenantName,
            error: "Property Code is required",
            row: rowIndex,
          });
          continue;
        }

        const propertyCode = String(record.propertyCode || "").trim().toLowerCase();
        const primaryUnitNumber = String(record.unitNumber || "").trim().toLowerCase();
        const unitLookupKey = `${propertyCode}|${primaryUnitNumber}`;
        const primaryUnitDoc = unitMap.get(unitLookupKey);

        if (!primaryUnitDoc) {
          failed.push({
            tenantName: record.tenantName,
            error: `Combination not found: Property "${record.propertyCode}" + Unit "${record.unitNumber}"`,
            row: rowIndex,
          });
          continue;
        }

        const additionalUnitNumbers = normalizeImportedAdditionalUnitNumbers(record).filter(
          (unitNumber) => unitNumber.toLowerCase() !== primaryUnitNumber
        );
        const requestedUnitDocs = [primaryUnitDoc];
        let missingAdditionalUnit = null;

        for (const additionalUnitNumber of additionalUnitNumbers) {
          const additionalUnitDoc = unitMap.get(`${propertyCode}|${String(additionalUnitNumber).trim().toLowerCase()}`);
          if (!additionalUnitDoc) {
            missingAdditionalUnit = additionalUnitNumber;
            break;
          }
          requestedUnitDocs.push(additionalUnitDoc);
        }

        if (missingAdditionalUnit) {
          failed.push({
            tenantName: record.tenantName,
            error: `Additional unit "${missingAdditionalUnit}" was not found under property "${record.propertyCode}"`,
            row: rowIndex,
          });
          continue;
        }

        const requestedUnits = buildRequestedTenantUnits({
          primaryUnitId: primaryUnitDoc._id,
          additionalUnits: requestedUnitDocs.slice(1).map((unit) => unit._id),
        });

        const importedTenantStatus = normalizeTenantStatus(record.status || "active");
        const importedTenantOccupiesUnits = shouldTenantOccupyUnits(importedTenantStatus);

        if (importedTenantOccupiesUnits) {
          // In-memory check: unitMap tracks occupancy from initial fetch + within-batch updates
          const unavailableUnit = requestedUnitDocs.find((u) => u.status !== "vacant" || u.isVacant === false);
          if (unavailableUnit) {
            failed.push({
              tenantName: record.tenantName,
              error: `Unit ${unavailableUnit.unitNumber || unavailableUnit._id} is not available`,
              row: rowIndex,
            });
            continue;
          }
        }

        const normalizedIdNumberKey = String(normalizedIdNumber || "").trim().toLowerCase();
        if (normalizedIdNumberKey && existingIds.has(normalizedIdNumberKey)) {
          failed.push({
            tenantName: record.tenantName,
            error: `Duplicate ID number: ${record.idNumber}`,
            row: rowIndex,
          });
          continue;
        }

        const leaseType = normalizeLower(record.leaseType || "at_will");
        if (!["at_will", "fixed"].includes(leaseType)) {
          failed.push({
            tenantName: record.tenantName,
            error: `Invalid lease type: ${record.leaseType}. Must be at_will or fixed`,
            row: rowIndex,
          });
          continue;
        }

        const moveInDate = record.moveInDate ? new Date(record.moveInDate) : null;
        const moveOutDate = record.moveOutDate ? new Date(record.moveOutDate) : null;

        if (!moveInDate || Number.isNaN(moveInDate.getTime())) {
          failed.push({
            tenantName: record.tenantName,
            error: `Invalid move-in date for tenant ${record.tenantName}`,
            row: rowIndex,
          });
          continue;
        }

        if (leaseType === "fixed") {
          if (!moveOutDate || Number.isNaN(moveOutDate.getTime())) {
            failed.push({
              tenantName: record.tenantName,
              error: "Move-out date is required for fixed lease type",
              row: rowIndex,
            });
            continue;
          }

          if (moveOutDate <= moveInDate) {
            failed.push({
              tenantName: record.tenantName,
              error: "Move-out date must be after move-in date for fixed lease type",
              row: rowIndex,
            });
            continue;
          }
        }

        let tenantCode = normalizeString(record.tenantCode);
        if (!tenantCode) {
          tenantCode = `${bulkImportTenantCodePrefix}${String(nextTenantCodeNum++).padStart(4, "0")}`;
        } else if (existingCodes.has(tenantCode.toLowerCase())) {
          failed.push({
            tenantName: record.tenantName,
            error: `Duplicate tenant code: ${tenantCode}`,
            row: rowIndex,
          });
          continue;
        }

        const propertyServiceMode = normalizePropertyServiceMode(primaryUnitDoc?.property?.letManage);
        const isPropertyLettingOnly = propertyServiceMode === "Letting";
        const isPropertyWithLettingFee = hasLettingFee(propertyServiceMode);
        const propertyDepositHeldBy = isPropertyLettingOnly
          ? "landlord"
          : (primaryUnitDoc?.property?.depositHeldBy || "propertyManager");
        const hasExplicitRent = record.rent !== undefined && record.rent !== null && String(record.rent).trim() !== "";
        const requestedRent = hasExplicitRent ? Number(record.rent || 0) : 0;
        const computedRent = calculateTenantAssignedRent(requestedUnitDocs, primaryUnitDoc.rent || 0);
        const hasExplicitDeposit = record.depositAmount !== undefined && record.depositAmount !== null && String(record.depositAmount).trim() !== "";
        const depositAmount = Number(
          hasExplicitDeposit
            ? record.depositAmount
            : (primaryUnitDoc.deposit ?? (requestedRent > 0 ? requestedRent : computedRent))
        );
        const assignedRent = requestedRent > 0 ? requestedRent : computedRent;
        const computedLettingFeeAmount = (() => {
          if (!isPropertyWithLettingFee) return 0;
          const feeMode = primaryUnitDoc?.property?.lettingFeeMode || "percentage";
          const feeValue = Math.max(0, parseFloat(primaryUnitDoc?.property?.lettingFeeValue ?? 100) || 0);
          if (feeMode === "fixed") return feeValue;
          return Math.round((feeValue / 100) * assignedRent * 100) / 100;
        })();
        const importedUtilities = Array.isArray(record.utilities)
          ? record.utilities
          : Array.isArray(record.additionalUtilities)
          ? record.additionalUtilities
          : [];

        const newTenant = new Tenant({
          name: normalizedTenantName,
          phone: normalizedPhoneNumber,
          idNumber: normalizedIdNumber,
          unit: primaryUnitDoc._id,
          additionalUnits: requestedUnits.additional,
          rent: assignedRent,
          balance: 0,
          status: importedTenantStatus,
          depositAmount,
          depositHeldBy: normalizeDepositHolder(record.depositHeldBy, propertyDepositHeldBy),
          depositRefundStatus: "not_applicable",
          depositRefundAmount: 0,
          lettingFeeAmount: computedLettingFeeAmount,
          paymentMethod: normalizePaymentMethod(record.paymentMethod),
          leaseType,
          moveInDate,
          moveOutDate: leaseType === "fixed" ? moveOutDate : null,
          tenantCode,
          business: businessId,
          utilities: sanitizeUtilities(importedUtilities.length > 0 ? importedUtilities : deriveAssignedUtilitiesFromUnitDocs(requestedUnitDocs)),
          emergencyContact: {
            name: normalizeString(record.emergencyContactName) || "",
            phone: normalizeString(record.emergencyContactPhone) || "",
            relationship: normalizeString(record.emergencyContactRelationship) || "",
          },
        });

        docsToInsert.push({ doc: newTenant, primaryUnitDoc, requestedUnitDocs, importedTenantOccupiesUnits, rowIndex, record });

        if (normalizedIdNumberKey) existingIds.add(normalizedIdNumberKey);
        existingCodes.add(String(tenantCode).toLowerCase());
        if (importedTenantOccupiesUnits) {
          requestedUnitDocs.forEach((unitDoc) => {
            const code = unitDoc.property?.propertyCode?.toLowerCase();
            const number = unitDoc.unitNumber?.toLowerCase();
            if (code && number) {
              unitMap.set(`${code}|${number}`, { ...unitDoc, status: "occupied", isVacant: false });
            }
          });
        }
      } catch (error) {
        failed.push({
          tenantName: record.tenantName,
          error: error.message || "Unknown error occurred",
          row: rowIndex,
        });
      }
    }

    // Parallel saves — all tenants at once instead of sequential
    if (docsToInsert.length > 0) {
      const saveResults = await Promise.allSettled(docsToInsert.map(item => item.doc.save()));

      const unitBulkOps = [];
      const affectedPropertyIds = new Set();
      // Deferred functions — NOT started yet. Lease syncs must run sequentially to avoid
      // generateAgreementNumber race: parallel calls read the same max sequence and all
      // generate the same AGR-YYYYMM-XXXX, causing 11000 duplicate key collisions.
      const leaseSyncFns = [];

      for (let i = 0; i < docsToInsert.length; i++) {
        const item = docsToInsert[i];
        const result = saveResults[i];

        if (result.status === "rejected") {
          failed.push({
            tenantName: item.record.tenantName,
            error: result.reason?.message || "Failed to save tenant",
            row: item.rowIndex,
          });
          continue;
        }

        const savedTenant = result.value;
        const successEntry = { tenantName: item.record.tenantName, _id: savedTenant._id, tenantCode: savedTenant.tenantCode, agreementNumber: "" };
        successful.push(successEntry);

        if (item.importedTenantOccupiesUnits) {
          for (const unitDoc of item.requestedUnitDocs) {
            unitBulkOps.push({
              updateOne: {
                filter: { _id: unitDoc._id, isVacant: { $ne: false } },
                update: { $set: { status: "occupied", isVacant: false, vacantSince: null, daysVacant: 0, lastTenant: savedTenant._id } },
              },
            });
            const propId = String(unitDoc.property?._id || unitDoc.property || "");
            if (propId && mongoose.Types.ObjectId.isValid(propId)) affectedPropertyIds.add(propId);
          }
        }

        // Capture closure values now; execution is deferred until after unit writes.
        const capturedTenant = savedTenant;
        const capturedEntry = successEntry;
        const capturedUnitDocs = item.requestedUnitDocs;
        const capturedPrimaryUnitId = item.primaryUnitDoc?._id ? String(item.primaryUnitDoc._id) : "";
        leaseSyncFns.push(async () => {
          try {
            const leases = await syncTenantLeaseRecordsForUnits({
              tenantDoc: capturedTenant,
              unitIds: capturedUnitDocs.map((u) => String(u._id)),
              preloadedUnitDocs: capturedUnitDocs,
              action: "upsert",
            });
            const primaryLease = leases.find((l) => String(l.unit) === capturedPrimaryUnitId) || leases[0];
            capturedEntry.agreementNumber = primaryLease?.agreementNumber || "";
          } catch (err) {
            console.error(`Lease sync failed for ${capturedTenant.tenantCode || capturedTenant._id}:`, err);
          }
        });
      }

      // Unit updates and property counts run first, then lease syncs run one-by-one
      // so each generateAgreementNumber call sees the previous lease already committed.
      if (unitBulkOps.length > 0) await Unit.bulkWrite(unitBulkOps, { ordered: false });
      if (affectedPropertyIds.size > 0) {
        await Promise.all([...affectedPropertyIds].map(id => updatePropertyUnitCounts(id)));
      }
      for (const fn of leaseSyncFns) await fn();
    }

    return res.status(200).json({
      success: true,
      data: {
        successful,
        failed,
        totalProcessed: tenantsData.length,
        successCount: successful.length,
        failureCount: failed.length,
      },
    });
  } catch (error) {
    console.error("Bulk import error:", error);
    next(error);
  }
};

// Backfill endpoint: Create lease agreements for tenants that don't have one
export const backfillMissingLeases = async (req, res, next) => {
  try {
    const businessId = resolveBusinessId(req);
    if (!businessId) {
      return next(createError(400, "Business context is required"));
    }

    // Find every (tenant, unit) assignment that doesn't have its own active/pending
    // lease yet — not just tenants with zero leases. A multi-unit tenant who already
    // has a lease for their primary unit but none for their additional units would
    // never surface under a tenant-only check, which is exactly the gap that let
    // auto-invoicing silently skip every unit but one for multi-unit tenants.
    const [existingLeases, tenants] = await Promise.all([
      Lease.find({
        business: businessId,
        status: { $in: ["draft", "pending_signature", "active"] },
      })
        .select("tenant unit")
        .lean(),
      Tenant.find({
        business: businessId,
        status: { $in: ACTIVE_TENANT_STATUSES },
      })
        .populate({ path: "unit", populate: { path: "property", select: "landlords depositHeldBy letManage propertyCode" } })
        .populate({ path: "additionalUnits", populate: { path: "property", select: "landlords depositHeldBy letManage propertyCode" } })
        .lean(),
    ]);

    const existingLeaseKeys = new Set(
      existingLeases.map((l) => `${String(l.tenant)}|${String(l.unit)}`)
    );

    const missing = [];
    for (const tenant of tenants) {
      const assignedUnitDocs = [
        tenant.unit,
        ...(Array.isArray(tenant.additionalUnits) ? tenant.additionalUnits : []),
      ].filter((u) => u && u._id);

      for (const unitDoc of assignedUnitDocs) {
        if (!existingLeaseKeys.has(`${String(tenant._id)}|${String(unitDoc._id)}`)) {
          missing.push({ tenant, unitDoc });
        }
      }
    }

    if (missing.length === 0) {
      return res.status(200).json({
        success: true,
        message: "Every active tenant already has a lease for each of their units",
        created: 0,
        failed: 0,
        details: [],
      });
    }

    const results = [];

    // Sequential — avoids generateAgreementNumber race condition
    for (const { tenant, unitDoc } of missing) {
      try {
        const lease = await syncTenantLeaseRecord({
          tenantDoc: tenant,
          unitDoc,
          action: "upsert",
        });
        results.push({
          tenantCode: tenant.tenantCode,
          name: tenant.name,
          unit: unitDoc.unitNumber || unitDoc.unitName || unitDoc.name || "",
          agreementNumber: lease?.agreementNumber || "",
          status: "created",
        });
      } catch (err) {
        results.push({
          tenantCode: tenant.tenantCode,
          name: tenant.name,
          unit: unitDoc.unitNumber || unitDoc.unitName || unitDoc.name || "",
          error: err.message,
          status: "failed",
        });
      }
    }

    const created = results.filter((r) => r.status === "created").length;
    const failed = results.filter((r) => r.status === "failed").length;

    return res.status(200).json({
      success: true,
      message: `Backfill complete: ${created} created, ${failed} failed`,
      created,
      failed,
      details: results,
    });
  } catch (err) {
    next(err);
  }
};

// Migration endpoint: Assign tenant codes to existing tenants without codes
export const migrateTenantCodes = async (req, res, next) => {
  try {
    const business = resolveBusinessId(req);

    if (!business) {
      return next(createError(400, "Business context is required"));
    }

    const { tenantCodePrefix: migrateTenantCodePrefix } = await getPmsBillingSettings(business);
    const escapedMigrateTenantCodePrefix = migrateTenantCodePrefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

    const [tenantsWithoutCodes, tenantsWithCodes] = await Promise.all([
      Tenant.find({
        business,
        $or: [{ tenantCode: { $exists: false } }, { tenantCode: null }, { tenantCode: "" }],
      }).sort({ createdAt: 1 }).lean(),
      Tenant.find({
        business,
        tenantCode: { $regex: new RegExp(`^${escapedMigrateTenantCodePrefix}\\d+$`) },
      })
        .select("tenantCode")
        .lean(),
    ]);

    if (tenantsWithoutCodes.length === 0) {
      return res.status(200).json({
        success: true,
        message: "No tenants found without codes",
        updated: 0,
      });
    }

    const existingNumbers = tenantsWithCodes
      .map((t) => parseInt(String(t.tenantCode || "").replace(migrateTenantCodePrefix, ""), 10))
      .filter((n) => !Number.isNaN(n));

    let nextNumber = existingNumbers.length ? Math.max(...existingNumbers) + 1 : 1;
    const updates = [];
    const bulkOps = [];

    for (const tenant of tenantsWithoutCodes) {
      const tenantCode = `${migrateTenantCodePrefix}${String(nextNumber).padStart(4, "0")}`;
      nextNumber += 1;
      bulkOps.push({ updateOne: { filter: { _id: tenant._id }, update: { $set: { tenantCode } } } });
      updates.push({ tenantId: tenant._id, tenantName: tenant.name, assignedCode: tenantCode });
    }

    let updatedCount = 0;
    if (bulkOps.length > 0) {
      const result = await Tenant.bulkWrite(bulkOps, { ordered: false });
      updatedCount = result.modifiedCount ?? bulkOps.length;
    }

    return res.status(200).json({
      success: true,
      message: `Successfully assigned codes to ${updatedCount} tenants`,
      updated: updatedCount,
      details: updates,
    });
  } catch (err) {
    next(err);
  }
};

