// controllers/propertyController/lease.js
import mongoose from "mongoose";
import path from "path";
import { fileURLToPath } from "url";
import fs from "fs";
import Lease from "../../models/Lease.js";
import Company from "../../models/Company.js";
import { mapOperationPeriodToCycleKey } from "../../utils/companyModules.js";
import { getPmsBillingSettings } from "../../utils/sequenceService.js";
import Tenant from "../../models/Tenant.js";
import Unit from "../../models/Unit.js";
import Receipt from "../../models/Receipts.js";
import RentPayment from "../../models/RentPayment.js";
import { emitToCompany } from "../../utils/socketManager.js";
import { canonicalizeBillingPeriodKey } from "../../services/billingPeriodService.js";
import { generateLeasePdf } from "../../services/leasePdfService.js";
import { createError } from "../../utils/error.js";
import { resolveBusinessId } from "../../utils/requestContext.js";
import { applyUnitScope } from "../../utils/propertyScope.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const LEASE_UPLOADS_DIR = path.join(__dirname, "../../uploads/leases");

const ACTIVE_LEASE_STATUSES = ["draft", "pending_signature", "active"];
const TERMINAL_LEASE_STATUSES = ["expired", "terminated", "renewed", "cancelled"];

const normalizeObjectId = (value) => {
  if (!value) return null;
  const raw = typeof value === "object" && value._id ? value._id : value;
  return mongoose.Types.ObjectId.isValid(String(raw)) ? String(raw) : null;
};

const normalizeString = (value, fallback = "") => {
  if (value === undefined || value === null) return fallback;
  return String(value).trim();
};

const normalizeLeaseType = (value, fallback = "fixed") => {
  const raw = String(value || fallback).trim().toLowerCase();
  return raw === "at_will" ? "at_will" : "fixed";
};

const normalizeLeaseStatus = (value, fallback = "active") => {
  const raw = String(value || fallback).trim().toLowerCase();
  return [
    "draft",
    "pending_signature",
    "active",
    "expired",
    "terminated",
    "renewed",
    "cancelled",
  ].includes(raw)
    ? raw
    : fallback;
};

const normalizeDay = (value, fallback = 5) => {
  const numeric = Number(value || fallback);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.max(1, Math.min(28, Math.trunc(numeric)));
};

const normalizeMoney = (value, fallback = 0) => {
  const numeric = Number(value ?? fallback);
  return Number.isFinite(numeric) ? numeric : fallback;
};

const resolvePrimaryLandlordIdFromProperty = (property = null) => {
  const landlords = Array.isArray(property?.landlords) ? property.landlords : [];
  const primary = landlords.find((entry) => entry?.isPrimary && entry?.landlordId) || landlords[0] || null;
  return normalizeObjectId(primary?.landlordId || null);
};

const addDays = (dateValue, days) => {
  const date = new Date(dateValue);
  if (Number.isNaN(date.getTime())) return null;
  date.setDate(date.getDate() + Number(days || 0));
  return date;
};


const sanitizeRentReviewRecords = (rows = []) => {
  if (!Array.isArray(rows)) return [];

  return rows
    .filter((row) => row && row.id && row.effectiveDate)
    .map((row) => ({
      id: String(row.id),
      reviewType: ["review", "escalation"].includes(String(row.reviewType || "").trim().toLowerCase())
        ? String(row.reviewType || "").trim().toLowerCase()
        : "review",
      type: ["percentage", "amount", "fixed_rent"].includes(String(row.type || "").trim().toLowerCase())
        ? String(row.type || "").trim().toLowerCase()
        : "percentage",
      // Was dropped entirely before this fix — the frontend form tracks increase/decrease but
      // this whitelist-mapper never carried it through, so a saved "decrease" review silently
      // reverted to "increase" the moment anything re-read/recomputed the record server-side.
      direction: ["increase", "decrease"].includes(String(row.direction || "").trim().toLowerCase())
        ? String(row.direction || "").trim().toLowerCase()
        : "increase",
      value: Number(row.value || 0),
      frequency: String(row.frequency || "yearly").trim().toLowerCase() || "yearly",
      effectiveDate: new Date(row.effectiveDate),
      note: row.note ? String(row.note) : "",
      status: ["Draft", "Scheduled", "Applied"].includes(String(row.status || "Scheduled"))
        ? String(row.status || "Scheduled")
        : "Scheduled",
      previousRent: Number(row.previousRent || 0),
      resultingRent: Number(row.resultingRent || 0),
      appliedAt: row.appliedAt ? new Date(row.appliedAt) : null,
      // set only by rentReviewArrearsService.js — kept as-is through edits so arrears can't be billed twice
      arrearsBilledAt: row.arrearsBilledAt ? new Date(row.arrearsBilledAt) : null,
      arrearsTotal: Number(row.arrearsTotal || 0),
      arrearsDocuments: Array.isArray(row.arrearsDocuments) ? row.arrearsDocuments.map(String) : [],
      createdAt: row.createdAt ? new Date(row.createdAt) : new Date(),
      updatedAt: row.updatedAt ? new Date(row.updatedAt) : new Date(),
    }))
    .sort((a, b) => new Date(a.effectiveDate) - new Date(b.effectiveDate));
};

const sanitizeBillingScheduleAdjustments = (rows = []) => {
  if (!Array.isArray(rows)) return [];

  return rows
    .filter((row) => row && row.periodKey)
    .map((row) => ({
      periodKey: String(row.periodKey),
      fromDate: row.fromDate ? new Date(row.fromDate) : undefined,
      toDate: row.toDate ? new Date(row.toDate) : undefined,
      rentAmount: Number(row.rentAmount || 0),
      utilityAmount: Number(row.utilityAmount || 0),
      utilityNames: Array.isArray(row.utilityNames)
        ? row.utilityNames.filter(Boolean).map((item) => String(item))
        : [],
      status: ["active", "frozen", "deleted"].includes(String(row.status || "active"))
        ? String(row.status || "active")
        : "active",
      note: row.note ? String(row.note) : "",
      updatedAt: row.updatedAt ? new Date(row.updatedAt) : new Date(),
    }));
};

const populateLeaseQuery = (query) =>
  query
    .populate("tenant", "name tenantCode email phone idNumber leaseType moveInDate moveOutDate status")
    .populate({
      path: "unit",
      select: "unitNumber unitName property rent status",
      populate: { path: "property", select: "propertyName propertyCode name address landlords" },
    })
    .populate("landlord", "landlordName landlordCode phoneNumber email");

// NOTE: this is a second, independent agreement-number generator from
// services/agreementNumberService.js's generateAgreementNumber (used by tenants.js's lease
// flows) — a pre-existing duplication, not introduced here. Kept as its own year-only format
// (distinct from the other's year+month format) rather than unifying the two, since changing
// the number format itself is a separate decision; only the prefix is wired to settings here.
const buildAgreementNumber = async (businessId) => {
  const { agreementNumberPrefix } = await getPmsBillingSettings(businessId);
  const year = new Date().getFullYear();
  const prefix = `${agreementNumberPrefix}-${year}-`;
  const latest = await Lease.findOne({
    business: businessId,
    agreementNumber: { $regex: `^${prefix}` },
  })
    .sort({ createdAt: -1, agreementNumber: -1 })
    .select("agreementNumber")
    .lean();

  const lastSequence = latest?.agreementNumber
    ? Number(String(latest.agreementNumber).split("-").pop()) || 0
    : 0;

  return `${prefix}${String(lastSequence + 1).padStart(4, "0")}`;
};

const ensureTenantAndUnitMatchBusiness = async ({ businessId, tenantId, unitId } = {}) => {
  const [tenant, unit] = await Promise.all([
    Tenant.findOne({ _id: tenantId, business: businessId })
      .populate("unit", "_id property")
      .lean(),
    Unit.findOne({ _id: unitId, business: businessId })
      .populate("property", "landlords propertyName propertyCode name")
      .lean(),
  ]);
  if (!tenant) {
    return { error: "Tenant not found for the selected company." };
  }
  if (!unit) {
    return { error: "Unit not found for the selected company." };
  }

  return { tenant, unit };
};

// PMS billing periods are monthly/quarterly/semi_annual/annual (services/billingPeriodService.js) —
// there is no "weekly" period defined, so a company whose Billing Cycle is "Weekly" still falls
// back to monthly here, same as it always has.
const resolveCompanyDefaultBillingPeriodKey = async (businessId) => {
  const company = await Company.findById(businessId).select("operationPeriodType").lean();
  return mapOperationPeriodToCycleKey(company?.operationPeriodType, ["monthly", "quarterly", "semi_annual", "annual"]);
};

const ensureNoConflictingAgreement = async ({
  businessId,
  tenantId,
  unitId,
  excludeLeaseId = null,
  desiredStatus = "active",
} = {}) => {
  if (!ACTIVE_LEASE_STATUSES.includes(String(desiredStatus || "").toLowerCase())) {
    return null;
  }

  const filter = {
    business: businessId,
    tenant: tenantId,
    unit: unitId,
    status: { $in: ACTIVE_LEASE_STATUSES },
  };

  if (excludeLeaseId) {
    filter._id = { $ne: excludeLeaseId };
  }

  return Lease.findOne(filter).select("_id agreementNumber status").lean();
};

const sanitizeLeasePayload = async ({ req, payload = {}, existingLease = null, excludeLeaseId = null } = {}) => {
  const businessId = resolveBusinessId(req);
  if (!businessId) {
    const error = new Error("Business context is required to manage agreements.");
    error.statusCode = 400;
    throw error;
  }

  const tenantId = normalizeObjectId(payload.tenant ?? existingLease?.tenant);
  const unitId = normalizeObjectId(payload.unit ?? existingLease?.unit);

  if (!tenantId || !unitId) {
    const error = new Error("Tenant and unit are required.");
    error.statusCode = 400;
    throw error;
  }

  const { tenant, unit, error: linkageError } = await ensureTenantAndUnitMatchBusiness({
    businessId,
    tenantId,
    unitId,
  });

  if (linkageError) {
    const error = new Error(linkageError);
    error.statusCode = 404;
    throw error;
  }

  const startDate = payload.startDate ? new Date(payload.startDate) : new Date(existingLease?.startDate || tenant?.moveInDate || Date.now());
  const endDate = payload.endDate ? new Date(payload.endDate) : new Date(existingLease?.endDate || tenant?.moveOutDate || addDays(startDate, 365));

  if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime()) || endDate <= startDate) {
    const error = new Error("Agreement end date must be after the start date.");
    error.statusCode = 400;
    throw error;
  }

  const status = normalizeLeaseStatus(payload.status, existingLease?.status || "active");
  const conflictingLease = await ensureNoConflictingAgreement({
    businessId,
    tenantId,
    unitId,
    excludeLeaseId: excludeLeaseId || existingLease?._id,
    desiredStatus: status,
  });

  if (conflictingLease) {
    const error = new Error(
      `Another active agreement already exists for this tenant and unit${
        conflictingLease.agreementNumber ? ` (${conflictingLease.agreementNumber})` : ""
      }.`
    );
    error.statusCode = 400;
    throw error;
  }

  const agreementNumber = normalizeString(payload.agreementNumber || existingLease?.agreementNumber);

  const explicitBillingPeriodKey =
    payload.billingPeriodKey ??
    payload.billingFrequency ??
    existingLease?.billingPeriodKey ??
    existingLease?.billingFrequency ??
    unit?.billingPeriodKey ??
    unit?.billingFrequency ??
    null;

  // Nothing set anywhere (new lease, unit never configured) — fall back to the company's own
  // Billing Cycle default (Company.operationPeriodType) instead of a hardcoded "monthly".
  const billingPeriodKey = canonicalizeBillingPeriodKey(
    explicitBillingPeriodKey || (await resolveCompanyDefaultBillingPeriodKey(businessId))
  );

  return {
    business: businessId,
    agreementNumber: agreementNumber || (existingLease?.agreementNumber || (await buildAgreementNumber(businessId))),
    tenant: tenantId,
    unit: unitId,
    landlord:
      normalizeObjectId(
        payload.landlord || existingLease?.landlord || resolvePrimaryLandlordIdFromProperty(unit?.property)
      ) || null,
    leaseType: normalizeLeaseType(payload.leaseType, existingLease?.leaseType || tenant?.leaseType || "fixed"),
    startDate,
    endDate,
    rentAmount: normalizeMoney(payload.rentAmount, existingLease?.rentAmount ?? tenant?.rent ?? unit?.rent ?? 0),
    depositAmount: normalizeMoney(payload.depositAmount, existingLease?.depositAmount ?? tenant?.depositAmount ?? 0),
    paymentDueDay: normalizeDay(payload.paymentDueDay, existingLease?.paymentDueDay || 5),
    billingPeriodKey,
    noticePeriodDays: Math.max(0, Number(payload.noticePeriodDays ?? existingLease?.noticePeriodDays ?? 30) || 0),
    lateFee: normalizeMoney(payload.lateFee, existingLease?.lateFee ?? 0),
    terms: normalizeString(payload.terms, existingLease?.terms || ""),
    status,
    documentUrl: normalizeString(payload.documentUrl, existingLease?.documentUrl || ""),
    documentName: normalizeString(payload.documentName, existingLease?.documentName || ""),
    signedByTenant: payload.signedByTenant !== undefined ? !!payload.signedByTenant : !!existingLease?.signedByTenant,
    signedByLandlord: payload.signedByLandlord !== undefined ? !!payload.signedByLandlord : !!existingLease?.signedByLandlord,
    signedDate:
      payload.signedDate !== undefined
        ? payload.signedDate
          ? new Date(payload.signedDate)
          : null
        : existingLease?.signedDate || null,
    terminationReason: normalizeString(payload.terminationReason, existingLease?.terminationReason || ""),
    terminatedAt:
      status === "terminated"
        ? payload.terminatedAt
          ? new Date(payload.terminatedAt)
          : existingLease?.terminatedAt || new Date()
        : null,
    activatedAt:
      status === "active"
        ? existingLease?.activatedAt || new Date()
        : existingLease?.activatedAt || null,
    version: Math.max(1, Number(payload.version ?? existingLease?.version ?? 1) || 1),
    renewalOf: normalizeObjectId(payload.renewalOf || existingLease?.renewalOf) || null,
    autoCreatedFromTenant:
      payload.autoCreatedFromTenant !== undefined
        ? !!payload.autoCreatedFromTenant
        : !!existingLease?.autoCreatedFromTenant,
    billingScheduleAdjustments:
      payload.billingScheduleAdjustments !== undefined
        ? sanitizeBillingScheduleAdjustments(payload.billingScheduleAdjustments)
        : existingLease?.billingScheduleAdjustments || [],
    rentReviewRecords:
      payload.rentReviewRecords !== undefined
        ? sanitizeRentReviewRecords(payload.rentReviewRecords)
        : existingLease?.rentReviewRecords || [],
  };
};

export const createLease = async (req, res, next) => {
  try {
    const payload = await sanitizeLeasePayload({ req, payload: req.body || {} });
    const newLease = new Lease(payload);
    const savedDoc = await newLease.save();
    const savedLease = await populateLeaseQuery(Lease.findById(savedDoc._id)).lean();

    emitToCompany(payload.business, "lease:new", savedLease);
    return res.status(201).json(savedLease);
  } catch (err) {
    next(err);
  }
};

export const getLeases = async (req, res, next) => {
  try {
    const { status, tenant, unit, property } = req.query;
    const page  = Math.max(1, parseInt(req.query.page, 10)  || 1);
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 50));
    const business = resolveBusinessId(req);
    const filter = business ? { business } : {};

    if (status) filter.status = status;
    if (tenant) filter.tenant = tenant;
    if (unit) filter.unit = unit;
    if (property) {
      const propertyUnits = await Unit.find({ business, property }).select("_id").limit(5000).lean();
      filter.unit = { $in: propertyUnits.map((item) => item._id) };
    }
    await applyUnitScope(req, filter);

    const [leases, total] = await Promise.all([
      populateLeaseQuery(
        Lease.find(filter).sort({ startDate: -1, createdAt: -1 }).skip((page - 1) * limit).limit(limit)
      ).lean(),
      Lease.countDocuments(filter),
    ]);
    return res.status(200).json({ data: leases, total, page, pages: Math.ceil(total / limit) });
  } catch (err) {
    next(err);
  }
};

export const getLease = async (req, res, next) => {
  try {
    const business = resolveBusinessId(req);
    const filter = business ? { _id: req.params.id, business } : { _id: req.params.id };
    const lease = await populateLeaseQuery(Lease.findOne(filter)).lean();

    if (!lease) return next(createError(404, "Lease not found"));
    return res.status(200).json(lease);
  } catch (err) {
    next(err);
  }
};

export const updateLease = async (req, res, next) => {
  try {
    const business = resolveBusinessId(req);
    const existingLease = await Lease.findOne(business ? { _id: req.params.id, business } : { _id: req.params.id }).lean();

    if (!existingLease) {
      return next(createError(404, "Lease not found"));
    }

    const updateData = await sanitizeLeasePayload({ req, payload: req.body || {}, existingLease });
    const updatedLease = await populateLeaseQuery(
      Lease.findByIdAndUpdate(existingLease._id, { $set: updateData }, { new: true, runValidators: true })
    ).lean();

    emitToCompany(updatedLease.business, "lease:updated", updatedLease);
    return res.status(200).json(updatedLease);
  } catch (err) {
    next(err);
  }
};

export const updateLeaseReviews = async (req, res, next) => {
  try {
    const business = resolveBusinessId(req);
    const lease = await Lease.findOne(business ? { _id: req.params.id, business } : { _id: req.params.id }).lean();
    if (!lease) return next(createError(404, "Lease not found"));

    const updates = {};
    if (req.body.rentReviewRecords !== undefined) {
      updates.rentReviewRecords = sanitizeRentReviewRecords(req.body.rentReviewRecords);
    }
    if (req.body.billingScheduleAdjustments !== undefined) {
      updates.billingScheduleAdjustments = sanitizeBillingScheduleAdjustments(req.body.billingScheduleAdjustments);
    }
    if (Object.keys(updates).length === 0) {
      return next(createError(400, "No review fields provided"));
    }

    const updated = await populateLeaseQuery(
      Lease.findByIdAndUpdate(lease._id, { $set: updates }, { new: true, runValidators: true })
    ).lean();
    emitToCompany(updated.business, "lease:updated", updated);
    return res.status(200).json(updated);
  } catch (err) {
    next(err);
  }
};

// Manually apply ONE scheduled rent review/escalation right now instead of waiting for
// tonight's cron (services/rentEscalationService.js). Deliberately NOT an early-apply: still
// only valid once the record's own effectiveDate has arrived — this is a "don't make me wait
// for the cron" action, not a way to jump a scheduled rent change ahead of its stated date.
export const applyLeaseReviewNow = async (req, res, next) => {
  try {
    const business = resolveBusinessId(req);
    const lease = await Lease.findOne(business ? { _id: req.params.id, business } : { _id: req.params.id });
    if (!lease) return next(createError(404, "Lease not found"));

    const record = (lease.rentReviewRecords || []).find((r) => r.id === req.params.reviewId);
    if (!record) return next(createError(404, "Rent review record not found"));
    if (record.status !== "Scheduled") {
      return next(createError(400, `This review is ${record.status.toLowerCase()} and cannot be applied again.`));
    }
    const today = new Date();
    if (new Date(record.effectiveDate) > today) {
      return next(createError(400, `This review is not yet due — effective ${new Date(record.effectiveDate).toLocaleDateString("en-GB")}.`));
    }

    const { applyOneReviewRecord } = await import("../../services/rentEscalationService.js");
    const { applied, resultingRent, nextRecord } = applyOneReviewRecord(record.toObject(), lease.rentAmount, today);

    lease.rentReviewRecords = [
      ...lease.rentReviewRecords.map((r) => (r.id === record.id ? applied : r)),
      ...(nextRecord ? [nextRecord] : []),
    ];
    lease.rentAmount = resultingRent;
    await lease.save();

    const updated = await populateLeaseQuery(Lease.findById(lease._id)).lean();
    emitToCompany(updated.business, "lease:updated", updated);
    return res.status(200).json(updated);
  } catch (err) {
    next(err);
  }
};

// Backdated rent review: what periods already billed at the old rent are short / over-billed
export const getLeaseReviewArrears = async (req, res, next) => {
  try {
    const { previewRentReviewArrears } = await import("../../services/rentReviewArrearsService.js");
    const preview = await previewRentReviewArrears({ businessId: resolveBusinessId(req), leaseId: req.params.id, reviewId: req.params.reviewId });
    return res.status(200).json(preview);
  } catch (err) {
    next(err.status ? createError(err.status, err.message) : err);
  }
};

// Bill that difference once: one rent invoice for an increase, credit notes for a decrease
export const billLeaseReviewArrears = async (req, res, next) => {
  try {
    const { billRentReviewArrears } = await import("../../services/rentReviewArrearsService.js");
    const result = await billRentReviewArrears({ req, businessId: resolveBusinessId(req), leaseId: req.params.id, reviewId: req.params.reviewId });
    const updated = await populateLeaseQuery(Lease.findById(req.params.id)).lean();
    emitToCompany(updated.business, "lease:updated", updated);
    return res.status(200).json({ ...result, lease: updated });
  } catch (err) {
    next(err.status ? createError(err.status, err.message) : err);
  }
};

// Turnover (percentage) rent — settings, and recording a month's reported sales (bills the turnover rent)
export const updateLeaseTurnoverSettings = async (req, res, next) => {
  try {
    const { sanitizeTurnoverSettings } = await import("../../services/turnoverRentService.js");
    const business = resolveBusinessId(req);
    const settings = sanitizeTurnoverSettings(req.body || {});
    const lease = await Lease.findOneAndUpdate(business ? { _id: req.params.id, business } : { _id: req.params.id }, { $set: { turnoverRent: settings } }, { new: true });
    if (!lease) return next(createError(404, "Lease not found"));
    const updated = await populateLeaseQuery(Lease.findById(lease._id)).lean();
    emitToCompany(updated.business, "lease:updated", updated);
    return res.status(200).json(updated);
  } catch (err) {
    next(err.status ? createError(err.status, err.message) : err);
  }
};

export const addLeaseTurnoverReport = async (req, res, next) => {
  try {
    const { recordTurnoverReport } = await import("../../services/turnoverRentService.js");
    const result = await recordTurnoverReport({
      req,
      businessId: resolveBusinessId(req),
      leaseId: req.params.id,
      periodStart: req.body?.periodStart,
      grossSales: req.body?.grossSales,
      note: req.body?.note,
    });
    const updated = await populateLeaseQuery(Lease.findById(req.params.id)).lean();
    emitToCompany(updated.business, "lease:updated", updated);
    return res.status(201).json({ lease: updated, report: result.report, invoiceNumber: result.invoiceNumber });
  } catch (err) {
    next(err.status ? createError(err.status, err.message) : err);
  }
};

export const deleteLease = async (req, res, next) => {
  try {
    const business = resolveBusinessId(req);
    const filter = business ? { _id: req.params.id, business } : { _id: req.params.id };

    const lease = await Lease.findOne(filter).lean();
    if (!lease) {
      return next(createError(404, "Lease not found"));
    }

    // Auto-created agreements (generated when a tenant is added) may be deleted to
    // correct a wrong tenant entry, provided no financial transactions have been recorded.
    if (lease.autoCreatedFromTenant) {
      const [receiptsCount, rentPaymentsCount] = await Promise.all([
        Receipt.countDocuments({ tenant: lease.tenant, business: lease.business }),
        RentPayment.countDocuments({ tenant: lease.tenant, business: lease.business }),
      ]);
      if (receiptsCount > 0 || rentPaymentsCount > 0) {
        return next(createError(400, "This agreement cannot be deleted because the tenant already has payment history. Use Terminate to close the agreement while preserving financial records."));
      }
      await Lease.findByIdAndDelete(lease._id);
      emitToCompany(lease.business, "lease:deleted", { _id: lease._id });
      return res.status(200).json({ message: "Agreement deleted successfully" });
    }

    if (!["draft", "cancelled"].includes(String(lease.status || "").toLowerCase())) {
      return next(createError(400, "Only draft or cancelled agreements can be deleted. Use terminate or renew to preserve agreement history."));
    }

    if (lease.signedByTenant || lease.signedByLandlord) {
      return next(createError(400, "Signed agreements cannot be deleted. Cancel the agreement instead to preserve audit history."));
    }

    if (lease.billingScheduleAdjustments?.some((item) => String(item?.status || "") === "active")) {
      return next(createError(400, "Delete or freeze billing adjustments before deleting the agreement."));
    }

    await Lease.findByIdAndDelete(lease._id);
    emitToCompany(lease.business, "lease:deleted", { _id: lease._id });
    return res.status(200).json({ message: "Lease deleted successfully" });
  } catch (err) {
    next(err);
  }
};

export const signLease = async (req, res, next) => {
  try {
    const business = resolveBusinessId(req);
    const lease = await Lease.findOne(business ? { _id: req.params.id, business } : { _id: req.params.id }).lean();

    if (!lease) return next(createError(404, "Lease not found"));

    const signedBy = String(req.body?.signedBy || "").trim().toLowerCase();
    const currentStatus = String(lease.status || "").toLowerCase();
    if (["renewed", "terminated", "cancelled"].includes(currentStatus)) {
      return next(createError(400, "This agreement can no longer be signed in its current status."));
    }
    const updateData = {};

    if (signedBy === "tenant") {
      updateData.signedByTenant = true;
    } else if (signedBy === "landlord") {
      updateData.signedByLandlord = true;
    } else {
      return next(createError(400, "signedBy must be tenant or landlord"));
    }

    const tenantSigned = signedBy === "tenant" ? true : lease.signedByTenant;
    const landlordSigned = signedBy === "landlord" ? true : lease.signedByLandlord;

    if (tenantSigned && landlordSigned) {
      updateData.signedDate = new Date();
      updateData.status = "active";
      updateData.activatedAt = lease.activatedAt || new Date();
    } else if (["draft", "pending_signature"].includes(String(lease.status || "").toLowerCase())) {
      updateData.status = "pending_signature";
    }

    const updatedLease = await populateLeaseQuery(
      Lease.findByIdAndUpdate(lease._id, { $set: updateData }, { new: true, runValidators: true })
    ).lean();

    emitToCompany(updatedLease.business, "lease:updated", updatedLease);
    return res.status(200).json(updatedLease);
  } catch (err) {
    next(err);
  }
};

export const getExpiringLeases = async (req, res, next) => {
  const { days = 30 } = req.query;
  try {
    const business = resolveBusinessId(req);
    const today = new Date();
    const futureDate = addDays(today, Number(days || 30));

    const filter = await applyUnitScope(req, {
      business,
      status: "active",
      endDate: { $gte: today, $lte: futureDate },
    });
    const leases = await populateLeaseQuery(
      Lease.find(filter).sort({ endDate: 1 }).limit(1000)
    ).lean();

    return res.status(200).json(leases);
  } catch (err) {
    next(err);
  }
};

export const generateLeaseDocument = async (req, res, next) => {
  try {
    const business = resolveBusinessId(req);
    const filter = business ? { _id: req.params.id, business } : { _id: req.params.id };

    const lease = await Lease.findOne(filter)
      .populate("tenant", "name tenantCode email phone idNumber")
      .populate({
        path: "unit",
        select: "unitNumber unitName name property rent status",
        populate: { path: "property", select: "propertyName propertyCode name address" },
      })
      .populate("landlord", "landlordName phoneNumber email")
      .populate("business", "companyName name logo phoneNo phone email postalAddress POBOX roadStreet Street town City country slogan")
      .lean();

    if (!lease) return next(createError(404, "Lease not found"));

    const pdfBuffer = await generateLeasePdf(lease);

    fs.mkdirSync(LEASE_UPLOADS_DIR, { recursive: true });

    const safeAgreementNo = String(lease.agreementNumber || lease._id).replace(/[^a-zA-Z0-9\-_]/g, "_");
    const filename = `${safeAgreementNo}.pdf`;
    const filePath = path.join(LEASE_UPLOADS_DIR, filename);
    fs.writeFileSync(filePath, pdfBuffer);

    const protocol = req.protocol;
    const host = req.get("host");
    const documentUrl = `${protocol}://${host}/uploads/leases/${filename}`;
    const documentName = `Lease Agreement - ${lease.agreementNumber || "Document"}.pdf`;

    const updated = await populateLeaseQuery(
      Lease.findByIdAndUpdate(
        lease._id,
        { $set: { documentUrl, documentName } },
        { new: true, runValidators: true }
      )
    ).lean();

    emitToCompany(String(lease.business?._id || lease.business || ""), "lease:updated", updated);
    return res.status(200).json(updated);
  } catch (err) {
    next(err);
  }
};

export const renewLease = async (req, res, next) => {
  try {
    const business = resolveBusinessId(req);
    const lease = await Lease.findOne(business ? { _id: req.params.id, business } : { _id: req.params.id }).lean();

    if (!lease) return next(createError(404, "Lease not found"));

    if (["renewed", "terminated", "cancelled"].includes(String(lease.status || "").toLowerCase())) {
      return next(createError(400, "Only active or expired agreements can be renewed."));
    }

    const previousEnd = lease.endDate ? new Date(lease.endDate) : new Date();
    const defaultStart = addDays(previousEnd, 1) || new Date();
    const renewalPayload = await sanitizeLeasePayload({
      req,
      payload: {
        ...req.body,
        tenant: lease.tenant,
        unit: lease.unit,
        landlord: lease.landlord,
        startDate: req.body?.newStartDate || req.body?.startDate || defaultStart,
        endDate: req.body?.newEndDate || req.body?.endDate,
        rentAmount: req.body?.newRentAmount ?? req.body?.rentAmount ?? lease.rentAmount,
        depositAmount: req.body?.depositAmount ?? lease.depositAmount,
        paymentDueDay: req.body?.paymentDueDay ?? lease.paymentDueDay,
        lateFee: req.body?.lateFee ?? lease.lateFee,
        noticePeriodDays: req.body?.noticePeriodDays ?? lease.noticePeriodDays,
        terms: req.body?.terms ?? lease.terms,
        status: req.body?.status || "active",
        signedByTenant: false,
        signedByLandlord: false,
        signedDate: null,
        version: Number(lease.version || 1) + 1,
        renewalOf: lease._id,
        autoCreatedFromTenant: false,
        billingScheduleAdjustments: [],
      },
      // The lease being renewed is still "active" at this point (it is only
      // flipped to "renewed" further below) — without this, the conflicting-
      // agreement check matches the lease against itself and renewal always
      // fails with "Another active agreement already exists...".
      excludeLeaseId: lease._id,
    });

    await Lease.findByIdAndUpdate(lease._id, {
      $set: {
        status: "renewed",
        terminatedAt: lease.endDate || new Date(),
      },
    });

    const renewedLease = new Lease(renewalPayload);
    const savedDoc = await renewedLease.save();
    const savedLease = await populateLeaseQuery(Lease.findById(savedDoc._id)).lean();

    emitToCompany(savedLease.business, "lease:new", savedLease);
    return res.status(200).json(savedLease);
  } catch (err) {
    next(err);
  }
};
