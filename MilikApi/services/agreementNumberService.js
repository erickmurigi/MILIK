import Lease from "../models/Lease.js";
import SequenceCounter from "../models/SequenceCounter.js";
import { getPmsBillingSettings } from "../utils/sequenceService.js";

const AGREEMENT_NUMBER_PREFIX_DEFAULT = "AGR";

const escapeRegExp = (value = "") => String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const normalizeBusinessId = (businessId) => {
  if (!businessId) return "";
  if (typeof businessId === "object" && businessId._id) return String(businessId._id);
  return String(businessId);
};

const buildYearMonth = (dateValue = new Date()) => {
  const date = new Date(dateValue);
  const safeDate = Number.isNaN(date.getTime()) ? new Date() : date;
  return `${safeDate.getFullYear()}${String(safeDate.getMonth() + 1).padStart(2, "0")}`;
};

export const buildAgreementNumberPrefix = (dateValue = new Date(), prefix = AGREEMENT_NUMBER_PREFIX_DEFAULT) =>
  `${prefix}-${buildYearMonth(dateValue)}-`;

// Seeds this month's "lease_agreement:<yearMonth>" counter from the highest existing
// agreementNumber under the given prefix, the first time it's generated that month — so
// migrating off the old direct-collection-max lookup doesn't collide with historical numbers.
// A concurrent first call racing this exact seed is benign (E11000 means another call already
// seeded it), so it's deliberately swallowed, not retried.
const resyncAgreementCounter = async (businessId, counterKey, prefix) => {
  const prefixRegex = new RegExp(`^${escapeRegExp(prefix)}\\d+$`);
  const latestLease = await Lease.findOne({
    business: businessId,
    agreementNumber: { $regex: prefixRegex },
  })
    .sort({ agreementNumber: -1, createdAt: -1 })
    .select("agreementNumber")
    .lean();

  const maxSeq = latestLease?.agreementNumber
    ? Number(String(latestLease.agreementNumber).split("-").pop()) || 0
    : 0;

  if (maxSeq > 0) {
    try {
      await SequenceCounter.updateOne(
        { business: businessId, key: counterKey, sequence: { $lt: maxSeq } },
        { $set: { sequence: maxSeq } },
        { upsert: true }
      );
    } catch (err) {
      if (err?.code !== 11000) throw err;
    }
  }
};

export const generateAgreementNumber = async (businessId, { dateValue = new Date() } = {}) => {
  const normalizedBusinessId = normalizeBusinessId(businessId);
  if (!normalizedBusinessId) {
    const error = new Error("Business context is required to generate an agreement number.");
    error.statusCode = 400;
    throw error;
  }

  const { agreementNumberPrefix } = await getPmsBillingSettings(normalizedBusinessId);
  const prefix = buildAgreementNumberPrefix(dateValue, agreementNumberPrefix);
  // Counter is keyed per calendar month (prefix excluded from the key) so a company changing
  // its prefix mid-month doesn't reset the month's sequence back to 0001.
  const counterKey = `lease_agreement:${buildYearMonth(dateValue)}`;

  const existingCounter = await SequenceCounter.exists({ business: normalizedBusinessId, key: counterKey });
  if (!existingCounter) {
    await resyncAgreementCounter(normalizedBusinessId, counterKey, prefix);
  }

  const counter = await SequenceCounter.findOneAndUpdate(
    { business: normalizedBusinessId, key: counterKey },
    { $inc: { sequence: 1 } },
    { upsert: true, new: true }
  ).lean();

  return `${prefix}${String(counter.sequence).padStart(4, "0")}`;
};

export const isAgreementNumberDuplicateError = (error = {}) => {
  if (error?.code !== 11000) return false;

  const keyPattern = error.keyPattern || {};
  const keyValue = error.keyValue || {};

  return Boolean(
    Object.prototype.hasOwnProperty.call(keyPattern, "agreementNumber") ||
      Object.prototype.hasOwnProperty.call(keyValue, "agreementNumber") ||
      String(error.message || "").includes("agreementNumber")
  );
};

export const saveLeaseWithUniqueAgreementNumber = async (
  leaseDoc,
  { businessId = null, maxAttempts = 20, dateValue = new Date() } = {}
) => {
  if (!leaseDoc) {
    const error = new Error("Lease record is required before saving an agreement.");
    error.statusCode = 400;
    throw error;
  }

  const resolvedBusinessId = normalizeBusinessId(businessId || leaseDoc.business);
  if (!resolvedBusinessId) {
    const error = new Error("Business context is required before saving an agreement.");
    error.statusCode = 400;
    throw error;
  }

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (!String(leaseDoc.agreementNumber || "").trim()) {
      leaseDoc.agreementNumber = await generateAgreementNumber(resolvedBusinessId, { dateValue });
    }

    try {
      return await leaseDoc.save();
    } catch (error) {
      if (!isAgreementNumberDuplicateError(error) || attempt >= maxAttempts) {
        throw error;
      }
      // Clear so the next iteration generates a fresh number beyond all existing ones
      leaseDoc.agreementNumber = "";
    }
  }

  const error = new Error("Lease agreement number conflict could not be resolved after multiple attempts. Please try again.");
  error.statusCode = 409;
  throw error;
};
