import mongoose from "mongoose";
import { cleanPrefix } from "../../utils/sequenceService.js";
import { getInvoiceDueDateSettings } from "../../services/invoiceDueDateSettingsService.js";
import { getLastSentByRecord } from "../../utils/recordSendLookup.js";
import { getOverdueInvoiceMatch } from "../../services/pmsDashboardService.js";
import { getPropertyScope, propertyScopeMatch, unitScopeMatch, assertTenantInScope } from "../../utils/propertyScope.js";
import { resolveBusinessId } from "../../utils/requestContext.js";
import { getOpeningInvoicePlan, buildOpeningInvoices } from "../../services/tenantOpeningInvoices.js";
import { canAccessCompanyId, normalizeCompanyId } from "../verifyToken.js";
import TenantInvoice, { TENANT_INVOICE_CATEGORIES } from "../../models/TenantInvoice.js";
import TenantInvoiceNote, { TENANT_NOTE_TYPES } from "../../models/TenantInvoiceNote.js";
import Tenant from "../../models/Tenant.js";
import Unit from "../../models/Unit.js";
import Lease from "../../models/Lease.js";
import {
  buildSchedulePeriodKey,
  resolveOccurrencePeriodStart,
  buildRecurringChargeIdempotencyKey,
  resolveBillingPeriodFromSettings,
} from "../../services/billingPeriodService.js";
import CompanySettings from "../../models/CompanySettings.js";
import { isLandlordVat } from "../../services/landlordVatService.js";
import Property from "../../models/Property.js";
import { matchTenantIds, matchUnitIds } from "../../utils/listSearch.js";
import Company from "../../models/Company.js";
import ChartOfAccount from "../../models/ChartOfAccount.js";
import RentPayment from "../../models/RentPayment.js";
import MeterReading from "../../models/MeterReading.js";
import FinancialLedgerEntry from "../../models/FinancialLedgerEntry.js";
import SequenceCounter from "../../models/SequenceCounter.js";
import { postEntry, postReversal, resolveVoidDate } from "../../services/ledgerPostingService.js";

// A tenant invoice / note is voided on its own date while that accounting period is open (landlord
// statements read invoices from the documents, never from these ledger entries). One that carried
// VAT keeps today's date: its VAT month may already be filed.
const resolveDocumentVoidDate = async ({ businessId, entries = [], taxAmount = 0 }) => {
  if (Math.abs(Number(taxAmount || 0)) > 0.005 || !entries.length) return new Date();
  const earliest = entries.reduce((min, e) => (!min || new Date(e.transactionDate) < min ? new Date(e.transactionDate) : min), null);
  return resolveVoidDate({ businessId, originalDate: earliest });
};
import { aggregateChartOfAccountBalances } from "../../services/chartAccountAggregationService.js";
import { ensureSystemChartOfAccounts } from "../../services/chartOfAccountsService.js";
import {
  resolvePropertyAccountingContext,
  resolveTenantDepositPayableAccount,
} from "../../services/propertyAccountingService.js";
import {
  postPropertyLedgerEntry,
  resolvePropertyLedgerAccounts,
} from "../../services/propertyLedgerService.js";
import { resolveConfiguredAccountingDefaultAccount } from "../../services/companyAccountingDefaultsService.js";
import { buildInvoiceTaxSnapshot, getCompanyTaxConfiguration, resolveOutputVatAccount } from "../../services/taxCalculationService.js";
import { resolveAuditActorUserId } from "../../utils/systemActor.js";
import { COMPANY_OPERATING_MODES, normalizeCompanyOperatingMode } from "../../utils/companyModules.js";
import LatePenaltyBatch from "../../models/LatePenaltyBatch.js";
import { round2 } from "../../utils/math.js";
import { createError } from "../../utils/error.js";
import {
  resolveChargeTypeForRequest,
  buildChargeTypeMetadata,
  chargeTypeTaxPayload,
  isChargeTypeKey,
  getChargeTypes,
  findChargeTypeByKey,
} from "../../services/chargeTypeService.js";
import { enqueueJob, registerJob } from "../../services/jobQueue.js";

const TENANT_INVOICE_NOTE_SOURCE_TYPE = "invoice_note";

const SINGLE_INVOICE_ACCOUNT_CACHE_TTL_MS = 30 * 1000;
const singleInvoiceAccountCache = new Map();
export const clearInvoiceAccountCache = () => singleInvoiceAccountCache.clear();

// getReceiptPriorityRankMap is read on every snapshot recompute (every invoice create, every
// receipt allocation) but CompanySettings.receiptAllocationPriority almost never changes —
// same 30s TTL as the posting-account cache above.
const RECEIPT_PRIORITY_RANK_CACHE_TTL_MS = 30 * 1000;
const receiptPriorityRankCache = new Map();
export const clearReceiptPriorityRankCache = () => receiptPriorityRankCache.clear();

// billingPeriods is read on every single invoice creation to resolve the lease's period-key —
// same 30s TTL, same reasoning as the two caches above.
const BILLING_PERIODS_SETTINGS_CACHE_TTL_MS = 30 * 1000;
const billingPeriodsSettingsCache = new Map();
export const clearBillingPeriodsSettingsCache = () => billingPeriodsSettingsCache.clear();
const getCachedBillingPeriodsSettings = async (businessId) => {
  const cacheKey = String(businessId);
  const cached = billingPeriodsSettingsCache.get(cacheKey);
  if (cached && Date.now() - cached.cachedAt < BILLING_PERIODS_SETTINGS_CACHE_TTL_MS) {
    return cached.value;
  }
  const value = await CompanySettings.findOne({ company: businessId }).select("billingPeriods").lean();
  billingPeriodsSettingsCache.set(cacheKey, { value, cachedAt: Date.now() });
  return value;
};

// 10-second TTL cache for snapshot batch results — prevents duplicate DB trips
// when the same (business, tenantIds, asOfDate) set is requested multiple times
// during a single page load (e.g. dashboard + statement + report all in one session).
const SNAPSHOT_BATCH_CACHE_TTL_MS = 10 * 1000;
const snapshotBatchCache = new Map();
const _getSnapshotCache = (key) => {
  const entry = snapshotBatchCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) { snapshotBatchCache.delete(key); return null; }
  return entry.value;
};
const _setSnapshotCache = (key, value) => {
  snapshotBatchCache.set(key, { value, expiresAt: Date.now() + SNAPSHOT_BATCH_CACHE_TTL_MS });
  // Evict entries older than 2× TTL to avoid unbounded growth
  if (snapshotBatchCache.size > 200) {
    const cutoff = Date.now();
    for (const [k, v] of snapshotBatchCache) {
      if (v.expiresAt < cutoff) snapshotBatchCache.delete(k);
    }
  }
};
export const clearSnapshotBatchCache = () => snapshotBatchCache.clear();

const safeLower = (value = "") => String(value || "").trim().toLowerCase();
const normalizeUtilityMatch = (value = "") =>
  String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");

const resolveTenantOperationalStatus = ({ tenant = null, invoiceSnapshots = [], graceDaysBeforeOverdue = 0 }) => {
  const currentStatus = safeLower(tenant?.status || "active");
  if (["inactive", "terminated", "evicted", "moved_out"].includes(currentStatus)) {
    return currentStatus === "moved_out" ? "terminated" : currentStatus;
  }

  const today = new Date();
  // Grace days shift the "overdue" threshold back, not the dueDate itself — a graced invoice is
  // still due on its stored dueDate, it just doesn't count as overdue until the grace window lapses.
  const gracedTodayKey = new Date(
    today.getFullYear(), today.getMonth(), today.getDate() - Number(graceDaysBeforeOverdue || 0)
  ).getTime();
  const hasOverdueOutstanding = invoiceSnapshots.some((snapshot) => {
    const outstanding = Math.max(0, Number(snapshot?.outstanding || 0));
    if (outstanding <= 0) return false;
    const dueDate = snapshot?.dueDate ? new Date(snapshot.dueDate) : null;
    if (!dueDate || Number.isNaN(dueDate.getTime())) return false;
    const dueKey = new Date(dueDate.getFullYear(), dueDate.getMonth(), dueDate.getDate()).getTime();
    return dueKey < gracedTodayKey;
  });

  return hasOverdueOutstanding ? "overdue" : "active";
};

const escapeRegExp = (value = "") => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const isValidObjectId = (value) => mongoose.Types.ObjectId.isValid(String(value || ""));

const resolvePrimaryLandlordId = ({ sourceInvoice = null, property = null, tenant = null } = {}) => {
  const directCandidates = [
    sourceInvoice?.landlord,
    property?.landlord,
    property?.landlordId,
    tenant?.landlord,
    tenant?.landlordId,
  ];

  for (const candidate of directCandidates) {
    if (isValidObjectId(candidate)) return candidate;
  }

  const propertyLandlords = Array.isArray(property?.landlords) ? property.landlords : [];
  const primaryLandlord =
    propertyLandlords.find((entry) => entry?.isPrimary && isValidObjectId(entry?.landlordId)) ||
    propertyLandlords.find((entry) => isValidObjectId(entry?.landlordId));

  return primaryLandlord?.landlordId || null;
};

const isDuplicateKeyError = (error) =>
  Boolean(error) &&
  (error?.code === 11000 || error?.name === "MongoServerError" || /E11000 duplicate key/i.test(String(error?.message || "")));

const findExistingInvoiceByIdempotencyKey = async (businessId, idempotencyKey) => {
  const normalizedKey = String(idempotencyKey || "").trim();
  if (!normalizedKey) return null;

  return TenantInvoice.findOne({
    business: businessId,
    idempotencyKey: normalizedKey,
  })
    .populate("chartAccount", "code name type")
    .populate("ledgerEntries")
    .populate("createdBy", "surname otherNames email profile")
    .lean();
};

const isIdempotencyKeyDuplicateError = (error) => {
  if (!isDuplicateKeyError(error)) return false;

  const duplicateFields = Object.keys(error?.keyPattern || {});
  if (duplicateFields.includes("idempotencyKey")) return true;

  return /idempotencyKey/i.test(String(error?.message || ""));
};

const resolveDepositHolderLabel = ({ requestedValue = null, tenantValue = null, propertyValue = null, companyMode = "" } = {}) => {
  const normalizeHolder = (value = "") => {
    const normalized = String(value || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
    if (["landlord", "held_by_landlord"].includes(normalized)) return "Landlord";
    if (["management_company", "management", "property_manager", "propertymanager", "manager"].includes(normalized)) {
      return "Management Company";
    }
    return "";
  };

  return (
    normalizeHolder(requestedValue) ||
    normalizeHolder(tenantValue) ||
    normalizeHolder(propertyValue) ||
    (normalizeCompanyOperatingMode(companyMode) === COMPANY_OPERATING_MODES.SELF_MANAGING_LANDLORD
      ? "Landlord"
      : "Management Company")
  );
};

const resolveInvoiceLedgerMode = ({ category, depositHeldBy = null }) => {
  const normalizedCategory = String(category || "").toUpperCase();
  if (normalizedCategory !== "DEPOSIT_CHARGE") return "on_ledger";

  return String(depositHeldBy || "").trim().toLowerCase() === "landlord"
    ? "off_ledger"
    : "on_ledger";
};
// An explicit business id — whichever way it arrives (a caller-supplied override, the request body, the query string)
// — is only honoured when the caller may act as that company; otherwise the caller's own company is used. Previously,
// whenever the caller's own company was blank, an unverified client value was used outright with no check at all —
// several call sites below caught this again with ensureBusinessAccess, but 8 of the 13 did not. One rule now covers
// all of them at once. See utils/requestContext.js.
const resolveAuthorizedBusinessId = (req, explicitBusiness = null) => {
  const explicitId = normalizeCompanyId(explicitBusiness);
  if (explicitId && canAccessCompanyId(req?.user, explicitId)) return explicitId;
  return resolveBusinessId(req);
};

const ensureBusinessAccess = (req, businessId) => {
  const authenticated = String(req?.user?.company?._id || req?.user?.company || req?.user?.businessId || "");
  const requested = String(businessId || "");

  if (!requested) {
    const error = new Error("Business context is required.");
    error.statusCode = 400;
    throw error;
  }

  if (req?.user?.isSystemAdmin || req?.user?.superAdminAccess) {
    return requested;
  }

  if (!authenticated || authenticated !== requested) {
    const error = new Error("Not authorized to access records for this business.");
    error.statusCode = 403;
    throw error;
  }

  return requested;
};

const normalizeEntityId = (value) => {
  if (value && typeof value === "object" && value._id) return String(value._id);
  return String(value || "");
};


const normalizeDate = (value, fallback = new Date()) => {
  const date = value ? new Date(value) : new Date(fallback);
  return Number.isNaN(date.getTime()) ? new Date(fallback) : date;
};

const getMonthStart = (value = new Date()) => {
  const dt = normalizeDate(value, new Date());
  return new Date(dt.getFullYear(), dt.getMonth(), 1, 0, 0, 0, 0);
};

const getMonthDueDate = (value = new Date(), preferredDay = 5) => {
  const dt = normalizeDate(value, new Date());
  const maxDay = new Date(dt.getFullYear(), dt.getMonth() + 1, 0).getDate();
  const safePreferredDay = Number.isFinite(Number(preferredDay)) ? Math.trunc(Number(preferredDay)) : 5;
  const dueDay = Math.min(Math.max(safePreferredDay, 1), maxDay);
  return new Date(dt.getFullYear(), dt.getMonth(), dueDay, 23, 59, 59, 999);
};

const resolveMonthlyBillingDueDate = ({ invoiceDate, dueDate, defaultDueDay = 5 }) => {
  const monthStart = getMonthStart(invoiceDate);
  const defaultDueDate = getMonthDueDate(monthStart, defaultDueDay);
  if (!dueDate) return defaultDueDate;

  const requestedDueDate = normalizeDate(dueDate, defaultDueDate);
  return getMonthDueDate(monthStart, requestedDueDate.getDate());
};

const canonicalizeBillingPeriodKey = (value) => {
  const normalized = String(value || "monthly")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "_")
    .replace(/-/g, "_");

  if (!normalized) return "monthly";
  if (["monthly", "month", "1_month", "1m"].includes(normalized)) return "monthly";
  if (["quarterly", "quarter", "3_months", "3m"].includes(normalized)) return "quarterly";
  if (["semi_annual", "semiannual", "semi_annually", "semi_annually", "biannual", "half_yearly", "6_months", "6m"].includes(normalized)) return "semi_annual";
  if (["annual", "annually", "yearly", "12_months", "12m"].includes(normalized)) return "annual";
  return normalized;
};

const resolveInvoiceBillingPeriodKey = (metadata = {}) => canonicalizeBillingPeriodKey(
  metadata?.billingPeriodKey || metadata?.periodicityKey || metadata?.frequencyKey || metadata?.billingFrequency || "monthly"
);

const shouldUseRecurringBillingDateAlignment = ({ category, metadata }) => {
  const normalizedCategory = String(category || "").toUpperCase();
  // A company charge type booked for a billing period (auto billing / manual booking) is dated and
  // due exactly like the rent it is billed with; a one-off charge keeps the dates it was given.
  if (normalizedCategory === "OTHER_CHARGE") {
    return isChargeTypeKey(metadata?.billItemKey) && Boolean(String(metadata?.periodKey || "").trim());
  }
  if (!["RENT_CHARGE", "UTILITY_CHARGE"].includes(normalizedCategory)) return false;
  if (isRentReviewArrearsMetadata(metadata)) return false; // one-off: keeps the dates it was given

  const sourceTransactionType = String(metadata?.sourceTransactionType || metadata?.source || metadata?.bookingSource || "")
    .trim()
    .toLowerCase();

  return sourceTransactionType !== "meter_reading";
};

const resolveRecurringBillingDates = ({ category, invoiceDate, dueDate, metadata = {}, defaultDueDay = 5 }) => {
  const requestedInvoiceDate = normalizeDate(invoiceDate);
  const requestedDueDate = dueDate ? normalizeDate(dueDate, requestedInvoiceDate) : null;

  if (!shouldUseRecurringBillingDateAlignment({ category, metadata })) {
    return {
      invoiceDate: requestedInvoiceDate,
      dueDate: requestedDueDate || requestedInvoiceDate,
    };
  }

  const billingPeriodKey = resolveInvoiceBillingPeriodKey(metadata);
  const periodStartCandidate = metadata?.periodStartDate || metadata?.periodFromDate || null;
  const alignedInvoiceDate = periodStartCandidate
    ? normalizeDate(periodStartCandidate, requestedInvoiceDate)
    : billingPeriodKey === "monthly"
    ? getMonthStart(requestedInvoiceDate)
    : requestedInvoiceDate;

  const alignedDueDate = requestedDueDate
    ? normalizeDate(requestedDueDate, alignedInvoiceDate)
    : billingPeriodKey === "monthly"
    ? resolveMonthlyBillingDueDate({ invoiceDate: alignedInvoiceDate, dueDate: null, defaultDueDay })
    : alignedInvoiceDate;

  return {
    invoiceDate: alignedInvoiceDate,
    dueDate: alignedDueDate,
  };
};

const resolveRequestedBookingDate = (bookingDate, fallbackDate) =>
  bookingDate ? normalizeDate(bookingDate, fallbackDate) : null;

const buildStatementPeriod = (invoiceDate) => {
  const dt = normalizeDate(invoiceDate, new Date());
  const year = dt.getFullYear();
  const month = dt.getMonth();
  const start = new Date(year, month, 1, 0, 0, 0, 0);
  const end = new Date(year, month + 1, 0, 23, 59, 59, 999);
  return { start, end };
};

const isFutureInvoiceDate = (value) => {
  const date = normalizeDate(value, new Date());
  return date.getTime() > Date.now();
};

const isActiveInvoiceStatus = (status = "") => !["cancelled", "reversed"].includes(safeLower(status));

// A utility invoice raised from a meter reading (meterReadings.js performBillMeterReading).
// Returns the reading id and its billing month, or null for every other invoice.
const getMeterBillInfo = ({ category, metadata = {} } = {}) => {
  if (String(category || "").toUpperCase() !== "UTILITY_CHARGE") return null;
  if (safeLower(metadata?.sourceTransactionType) !== "meter_reading") return null;
  const meterReadingId = String(metadata?.meterReadingId || "").trim();
  if (!meterReadingId) return null;
  const match = /^(\d{4})-(\d{2})$/.exec(String(metadata?.billingPeriod || "").trim());
  return {
    meterReadingId,
    periodYear: match ? Number(match[1]) : null,
    periodMonth: match ? Number(match[2]) - 1 : null, // 0-based, like Date#getMonth
  };
};

const releaseMeterReadingLinkedToInvoice = async (invoice, actorUserId = null, reason = "") => {
  const meterReadingId =
    invoice?.metadata?.meterReadingId ||
    invoice?.metadata?.meterReading?._id ||
    invoice?.metadata?.meterReading ||
    null;

  if (!meterReadingId || !mongoose.Types.ObjectId.isValid(String(meterReadingId))) {
    return null;
  }

  const reading = await MeterReading.findById(meterReadingId);
  if (!reading) return null;

  const linkedInvoiceId = reading?.billedInvoice ? String(reading.billedInvoice) : null;
  if (linkedInvoiceId && linkedInvoiceId !== String(invoice?._id || "")) {
    return reading;
  }

  reading.status = "draft";
  reading.billedInvoice = null;
  reading.billedAt = null;
  if (actorUserId) {
    reading.updatedBy = actorUserId;
  }

  const auditNote = String(reason || "").trim() || `Released from invoice ${invoice?.invoiceNumber || invoice?._id || ""}`;
  const existingNotes = String(reading.notes || "").trim();
  reading.notes = existingNotes
    ? `${existingNotes}
[Rebill enabled] ${auditNote}`
    : `[Rebill enabled] ${auditNote}`;

  await reading.save();
  return reading;
};

const isLegacyCombinedInvoiceMetadata = (metadata = {}) =>
  safeLower(metadata?.billItemKey) === "rent_utility:combined";

export const RENT_REVIEW_ARREARS_KEY = "rent_review_arrears";
export const TURNOVER_RENT_KEY = "turnover_rent";
// One-off rent invoices (rent review arrears, turnover rent): rent money, but never a period's rent —
// they don't block or duplicate-check against the period's normal rent invoice, keep their own dates,
// and get no schedule period key.
const ONE_OFF_RENT_KEYS = new Set([RENT_REVIEW_ARREARS_KEY, TURNOVER_RENT_KEY]);
const isRentReviewArrearsMetadata = (metadata = {}) => ONE_OFF_RENT_KEYS.has(safeLower(metadata?.billItemKey));

const getInvoiceDuplicateBucket = ({ category, metadata = {} } = {}) => {
  const normalizedCategory = String(category || "").toUpperCase();

  if (normalizedCategory === "RENT_CHARGE") {
    // a rent review arrears invoice (rentReviewArrearsService.js) is a one-off top-up, never a period's rent
    if (isRentReviewArrearsMetadata(metadata)) return "";
    return isLegacyCombinedInvoiceMetadata(metadata) ? "combined" : "rent";
  }

  if (normalizedCategory === "UTILITY_CHARGE") {
    const utilityKey = normalizeUtilityMatch(
      metadata?.utilityType ||
        metadata?.meterUtilityType ||
        metadata?.statementUtilityType ||
        metadata?.utilityName ||
        metadata?.utility ||
        ""
    );

    return utilityKey ? `utility:${utilityKey}` : "utility";
  }

  return "";
};

const isUtilityDuplicateBucket = (bucket = "") => bucket === "utility" || String(bucket).startsWith("utility:");

const normalizeSchedulePeriodKey = (value = "") => String(value || "").trim();

const buildRecurringInvoiceCacheKey = ({ businessId, propertyId, tenantId, unitId, statementPeriod, periodKey = "" } = {}) => {
  const normalizedPeriodKey = normalizeSchedulePeriodKey(periodKey);
  return [
    String(businessId || ""),
    String(propertyId || ""),
    String(tenantId || ""),
    String(unitId || ""),
    normalizedPeriodKey || statementPeriod?.start?.toISOString?.() || "",
  ].join(":");
};

const buildRecurringInvoiceConflictFilter = ({
  businessId,
  propertyId,
  tenantId,
  unitId,
  statementPeriod,
  periodKey = "",
} = {}) => {
  const normalizedPeriodKey = normalizeSchedulePeriodKey(periodKey);
  const baseFilter = {
    business: businessId,
    property: propertyId,
    tenant: tenantId,
    unit: unitId,
    category: { $in: ["RENT_CHARGE", "UTILITY_CHARGE"] },
  };

  if (!normalizedPeriodKey) {
    return {
      ...baseFilter,
      invoiceDate: {
        $gte: statementPeriod.start,
        $lte: statementPeriod.end,
      },
    };
  }

  return {
    ...baseFilter,
    $or: [
      { "metadata.periodKey": normalizedPeriodKey },
      {
        $and: [
          { $or: [{ "metadata.periodKey": { $exists: false } }, { "metadata.periodKey": "" }, { metadata: { $exists: false } }] },
          {
            invoiceDate: {
              $gte: statementPeriod.start,
              $lte: statementPeriod.end,
            },
          },
        ],
      },
    ],
  };
};

const findConflictingMonthlyInvoice = ({ existingInvoices = [], category, metadata = {} } = {}) => {
  const requestedBucket = getInvoiceDuplicateBucket({ category, metadata });
  if (!requestedBucket) return null;

  return (
    existingInvoices.find((invoice) => {
      if (!isActiveInvoiceStatus(invoice?.status)) return false;
      // Take-on invoices count too. The lookup is already limited to the billing period being
      // booked, so a take-on dated in that period is the same charge as a recurring one.
      // (Take-ons dated before the period are outside the lookup and still carry as arrears.)

      const existingBucket = getInvoiceDuplicateBucket({
        category: invoice?.category,
        metadata: invoice?.metadata || {},
      });

      if (!existingBucket) return false;

      if (requestedBucket === "combined") {
        return existingBucket === "combined" || existingBucket === "rent" || isUtilityDuplicateBucket(existingBucket);
      }

      if (requestedBucket === "rent") {
        return existingBucket === "combined" || existingBucket === "rent";
      }

      if (isUtilityDuplicateBucket(requestedBucket)) {
        if (existingBucket === "combined") return true;
        if (!isUtilityDuplicateBucket(existingBucket)) return false;
        if (requestedBucket === "utility" || existingBucket === "utility") return true;
        return requestedBucket === existingBucket;
      }

      return false;
    }) || null
  );
};

const buildCandidateQuery = (businessId, candidate) => {
  const query = { business: businessId };
  if (candidate._id) {
    query._id = candidate._id;
  } else {
    const and = [];
    if (candidate.type) and.push({ type: candidate.type });
    if (candidate.code) and.push({ code: candidate.code });
    if (candidate.nameRegex) and.push({ name: { $regex: candidate.nameRegex, $options: "i" } });
    if (candidate.group) and.push({ group: candidate.group });
    if (and.length > 0) query.$and = and;
  }
  return query;
};

const findFirstAccount = async (businessId, candidates = []) => {
  if (!candidates.length) return null;
  const results = await Promise.all(
    candidates.map((c) => ChartOfAccount.findOne(buildCandidateQuery(businessId, c)).lean())
  );
  return results.find(Boolean) || null;
};

const resolveTenantReceivableAccount = async (businessId) => {
  const configured = await resolveConfiguredAccountingDefaultAccount({
    businessId,
    field: "tenantReceivableAccount",
  });
  if (configured) return configured;

  const account = await findFirstAccount(businessId, [
    { code: "1200", type: "asset" },
    { nameRegex: "^tenant receivable", type: "asset" },
    { nameRegex: "accounts receivable", type: "asset" },
    { nameRegex: "receivable", type: "asset" },
  ]);

  if (!account) {
    throw new Error(
      "Tenant receivable account not found. Create a Chart of Account such as 'Tenant Receivables' before posting invoices."
    );
  }

  return account;
};

const ensurePostingChartAccount = (account, { expectedTypes = [], purpose = "posting" } = {}) => {
  if (!account?._id) return null;

  if (account.isHeader === true || account.isPosting === false) {
    throw new Error(
      `${account.code || account.name || "Selected account"} is a header/non-posting account and cannot be used for ${purpose}.`
    );
  }

  const normalizedType = String(account.type || "").toLowerCase();
  const allowedTypes = Array.isArray(expectedTypes)
    ? expectedTypes.map((type) => String(type || "").toLowerCase()).filter(Boolean)
    : [];

  if (allowedTypes.length > 0 && !allowedTypes.includes(normalizedType)) {
    throw new Error(
      `${account.code || account.name || "Selected account"} is a ${account.type || "unknown"} account. Select a valid ${allowedTypes.join("/")} account for ${purpose}.`
    );
  }

  return account;
};

const findAnyChartAccount = async (businessId, rawValue, fallbackCandidates = []) => {
  const direct = String(rawValue || "").trim();

  if (direct) {
    const baseFilter = { business: businessId, isPosting: { $ne: false }, isHeader: { $ne: true } };
    const parallelQueries = [];
    if (isValidObjectId(direct)) {
      parallelQueries.push(ChartOfAccount.findOne({ ...baseFilter, _id: direct }).lean());
    }
    parallelQueries.push(
      ChartOfAccount.findOne({ ...baseFilter, code: direct }).lean(),
      ChartOfAccount.findOne({ ...baseFilter, name: { $regex: `^${escapeRegExp(direct)}$`, $options: "i" } }).lean()
    );
    const results = await Promise.all(parallelQueries);
    const account = results.find((r) => r != null) ?? null;
    if (account) return account;
  }

  return findFirstAccount(businessId, fallbackCandidates);
};

const reserveScopedSequenceNumber = async ({
  businessId,
  key,
  prefix,
  model,
  field,
  padding = 5,
}) => {
  const businessObjectId = new mongoose.Types.ObjectId(String(businessId));

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const counter = await SequenceCounter.findOneAndUpdate(
      { business: businessObjectId, key },
      {
        $setOnInsert: { business: businessObjectId, key },
        $inc: { sequence: 1 },
      },
      {
        new: true,
        upsert: true,
        setDefaultsOnInsert: true,
      }
    ).lean();

    const candidate = `${prefix}${String(Number(counter?.sequence || 0)).padStart(padding, "0")}`;
    const exists = await model.exists({
      business: businessId,
      [field]: {
        $regex: `^${escapeRegExp(candidate)}$`,
        $options: "i",
      },
    });

    if (!exists) {
      return candidate;
    }

    if (attempt === 0) {
      const latest = await model.findOne({ business: businessId })
        .sort({ createdAt: -1, _id: -1 })
        .select(field)
        .lean();
      const currentValue = String(latest?.[field] || "");
      const match = currentValue.match(/(\d+)(?!.*\d)/);
      const latestSequence = match ? Number(match[1]) : 0;

      if (latestSequence > Number(counter?.sequence || 0)) {
        await SequenceCounter.updateOne(
          {
            business: businessObjectId,
            key,
            sequence: { $lt: latestSequence },
          },
          {
            $set: { sequence: latestSequence },
          }
        );
      }
    }
  }

  throw new Error(`Could not reserve a unique ${field}. Please retry.`);
};

// Counter keys are purely numeric (the prefix is never stored in them), so changing a company's
// configured prefix never disturbs an in-progress counter or collides with past numbers.
const getPmsBillingPrefixes = async (businessId) => {
  const settings = await CompanySettings.findOne({ company: businessId }).select("pmsBilling").lean();
  const b = settings?.pmsBilling || {};
  return {
    invoicePrefix:         cleanPrefix(b.invoicePrefix, "INV"),
    depositInvoicePrefix:  cleanPrefix(b.depositInvoicePrefix, "DINV"),
    creditNotePrefix:      cleanPrefix(b.creditNotePrefix, "CN"),
    debitNotePrefix:       cleanPrefix(b.debitNotePrefix, "DN"),
  };
};

const preallocateInvoiceNumbers = async (businessId, items) => {
  const businessObjectId = new mongoose.Types.ObjectId(String(businessId));
  const regularIndices = [];
  const depositIndices = [];

  items.forEach((item, index) => {
    if (String(item.invoiceNumber || "").trim()) return;
    const cat = String(item.category || "").toUpperCase();
    (cat === "DEPOSIT_CHARGE" ? depositIndices : regularIndices).push(index);
  });

  const result = items.map((item) => ({ ...item }));
  const { invoicePrefix, depositInvoicePrefix } = await getPmsBillingPrefixes(businessId);

  const bumpCounter = async (key, count) => {
    const counter = await SequenceCounter.findOneAndUpdate(
      { business: businessObjectId, key },
      { $setOnInsert: { business: businessObjectId, key }, $inc: { sequence: count } },
      { new: true, upsert: true, setDefaultsOnInsert: true }
    ).lean();
    return Number(counter?.sequence || count);
  };

  await Promise.all([
    regularIndices.length > 0
      ? bumpCounter("tenant_invoice_number", regularIndices.length).then((endSeq) => {
          const startSeq = endSeq - regularIndices.length + 1;
          regularIndices.forEach((itemIndex, i) => {
            result[itemIndex] = { ...result[itemIndex], invoiceNumber: `${invoicePrefix}${String(startSeq + i).padStart(5, "0")}` };
          });
        })
      : Promise.resolve(),
    depositIndices.length > 0
      ? bumpCounter("tenant_deposit_invoice_number", depositIndices.length).then((endSeq) => {
          const startSeq = endSeq - depositIndices.length + 1;
          depositIndices.forEach((itemIndex, i) => {
            result[itemIndex] = { ...result[itemIndex], invoiceNumber: `${depositInvoicePrefix}${String(startSeq + i).padStart(5, "0")}` };
          });
        })
      : Promise.resolve(),
  ]);

  return result;
};

const resolveInvoiceNumber = async (businessId, providedInvoiceNumber, category = null) => {
  const normalized = String(providedInvoiceNumber || "").trim();
  if (normalized) return normalized;

  const normalizedCategory = String(category || "").toUpperCase();
  const isDepositInvoice = normalizedCategory === "DEPOSIT_CHARGE";
  const { invoicePrefix, depositInvoicePrefix } = await getPmsBillingPrefixes(businessId);

  return reserveScopedSequenceNumber({
    businessId,
    key: isDepositInvoice ? "tenant_deposit_invoice_number" : "tenant_invoice_number",
    prefix: isDepositInvoice ? depositInvoicePrefix : invoicePrefix,
    model: TenantInvoice,
    field: "invoiceNumber",
  });
};

const resolveNoteNumber = async (businessId, noteType, providedNoteNumber) => {
  const normalized = String(providedNoteNumber || "").trim();
  if (normalized) return normalized;

  const isCreditNote = String(noteType || "").toUpperCase() === "CREDIT_NOTE";
  const { creditNotePrefix, debitNotePrefix } = await getPmsBillingPrefixes(businessId);
  const prefix = isCreditNote ? creditNotePrefix : debitNotePrefix;
  const sequenceKey = isCreditNote ? "tenant_credit_note_number" : "tenant_debit_note_number";

  return reserveScopedSequenceNumber({
    businessId,
    key: sequenceKey,
    prefix,
    model: TenantInvoiceNote,
    field: "noteNumber",
  });
};

const mapInvoiceCategoryToLedgerCategory = (invoiceCategory) => {
  const normalizedCategory = String(invoiceCategory || "").toUpperCase();

  switch (normalizedCategory) {
    case "RENT_CHARGE":
      return "RENT_INVOICE";
    case "UTILITY_CHARGE":
      return "UTILITY_INVOICE";
    case "DEPOSIT_CHARGE":
      return "DEPOSIT_CHARGE";
    case "LATE_PENALTY_CHARGE":
    case "OTHER_CHARGE":
      return "ADJUSTMENT";
    default:
      throw new Error(`Unsupported invoice category for ledger posting: ${invoiceCategory}`);
  }
};

const resolveInvoiceIncomeAccount = async ({ businessId, category, chartAccountValue }) => {
  const normalizedCategory = String(category || "").toUpperCase();

  if (normalizedCategory === "DEPOSIT_CHARGE") {
    const depositAccount = await resolveTenantDepositPayableAccount(businessId);
    return ensurePostingChartAccount(depositAccount, {
      expectedTypes: ["liability"],
      purpose: "tenant deposit posting",
    });
  }

  if (normalizedCategory === "LATE_PENALTY_CHARGE") {
    if (!String(chartAccountValue || "").trim()) {
      const configuredPenaltyIncome = await resolveConfiguredAccountingDefaultAccount({
        businessId,
        field: "penaltyIncomeAccount",
      });
      if (configuredPenaltyIncome?._id) {
        return ensurePostingChartAccount(configuredPenaltyIncome, {
          expectedTypes: ["income"],
          purpose: "late penalty posting",
        });
      }
    }

    const account = await findAnyChartAccount(businessId, chartAccountValue, [
      { nameRegex: "late penalty", type: "income" },
      { nameRegex: "late fee", type: "income" },
      { nameRegex: "penalty income", type: "income" },
      { nameRegex: "other income", type: "income" },
    ]);

    if (!account?._id) {
      throw new Error(
        "Late penalty posting account not found. Create or select a penalty income chart account before processing late penalties."
      );
    }

    return ensurePostingChartAccount(account, {
      expectedTypes: ["income"],
      purpose: "late penalty posting",
    });
  }

  if (normalizedCategory === "OTHER_CHARGE") {
    if (!String(chartAccountValue || "").trim()) {
      const configuredLeaseAgreementIncome = await resolveConfiguredAccountingDefaultAccount({
        businessId,
        field: "leaseAgreementFeeIncomeAccount",
      });
      if (configuredLeaseAgreementIncome?._id) {
        return ensurePostingChartAccount(configuredLeaseAgreementIncome, {
          expectedTypes: ["income"],
          purpose: "lease/agreement fee posting",
        });
      }
    }

    const account = await findAnyChartAccount(businessId, chartAccountValue, [
      { code: "4101", type: "income" },
      { code: "4300", type: "income" },
      { nameRegex: "lease agreement", type: "income" },
      { nameRegex: "agreement fee", type: "income" },
      { nameRegex: "lease fee", type: "income" },
      { nameRegex: "^service charge income$", type: "income" },
      { nameRegex: "service charge", type: "income" },
      { nameRegex: "service income", type: "income" },
      { nameRegex: "^other property income$", type: "income" },
      { nameRegex: "other property income", type: "income" },
      { nameRegex: "other income", type: "income" },
    ]);

    if (!account?._id) {
      throw new Error(
        "Lease/agreement fee income account not found. Configure Lease / Agreement Fee Income Account under Accounting Defaults or create a suitable income chart account before charging lease fees."
      );
    }

    return ensurePostingChartAccount(account, {
      expectedTypes: ["income"],
      purpose: "lease/agreement fee posting",
    });
  }

  const candidates =
    normalizedCategory === "UTILITY_CHARGE"
      ? [
          { code: "4102", type: "income" },
          { nameRegex: "^utility recharge income$", type: "income" },
          { nameRegex: "^utility income$", type: "income" },
          { nameRegex: "utility", type: "income" },
        ]
      : [
          { code: "4100", type: "income" },
          { nameRegex: "^rent income$", type: "income" },
          { nameRegex: "^rental income$", type: "income" },
          { nameRegex: "rent", type: "income" },
        ];

  if (!String(chartAccountValue || "").trim()) {
    const configuredIncomeAccount = await resolveConfiguredAccountingDefaultAccount({
      businessId,
      field: normalizedCategory === "UTILITY_CHARGE" ? "utilityRechargeIncomeAccount" : "rentIncomeAccount",
    });
    if (configuredIncomeAccount?._id) {
      return ensurePostingChartAccount(configuredIncomeAccount, {
        expectedTypes: ["income"],
        purpose: normalizedCategory === "UTILITY_CHARGE" ? "utility invoice posting" : "rent invoice posting",
      });
    }
  }

  const account = await findAnyChartAccount(businessId, chartAccountValue, candidates);

  if (!account?._id) {
    throw new Error(
      normalizedCategory === "UTILITY_CHARGE"
        ? "Utility income chart account not found. Create or restore the Utility Recharge Income account before invoicing."
        : "Rent income chart account not found. Create or restore the Rent Income account before invoicing."
    );
  }

  return ensurePostingChartAccount(account, {
    expectedTypes: ["income"],
    purpose: normalizedCategory === "UTILITY_CHARGE" ? "utility invoice posting" : "rent invoice posting",
  });
};


export const resolveLeaseAgreementFeeIncomeAccount = async ({ businessId, chartAccountValue = null } = {}) =>
  resolveInvoiceIncomeAccount({
    businessId,
    category: "OTHER_CHARGE",
    chartAccountValue,
  });

const resolveActorUserId = async ({ req, business, bodyCreatedBy }) =>
  resolveAuditActorUserId({
    req,
    businessId: business,
    candidateUserIds: [bodyCreatedBy],
    fallbackErrorMessage:
      "No valid company user could be resolved for createdBy. Create at least one real user under this company, or submit a valid User ObjectId.",
  });

const endOfDay = (value) => {
  const d = normalizeDate(value);
  d.setHours(23, 59, 59, 999);
  return d;
};

const startOfDay = (value) => {
  const d = normalizeDate(value);
  d.setHours(0, 0, 0, 0);
  return d;
};

// Builds a combined $gte/$lte filter so both bounds share a single field key.
const buildDateRangeFilter = (field, fromDate, asOfDate) => {
  const bounds = {};
  if (fromDate) bounds.$gte = startOfDay(fromDate);
  if (asOfDate) bounds.$lte = endOfDay(asOfDate);
  return Object.keys(bounds).length > 0 ? { [field]: bounds } : {};
};

const buildAsOfDateFilter = (field, asOfDate) => buildDateRangeFilter(field, null, asOfDate);

const attachNoteTotalsToInvoices = (invoices = [], notes = []) => {
  const totalsByInvoice = new Map();

  const addTotal = (sourceInvoiceId, noteType, amount) => {
    if (!sourceInvoiceId) return;
    const current = totalsByInvoice.get(sourceInvoiceId) || { creditNoteTotal: 0, debitNoteTotal: 0 };
    if (noteType === "CREDIT_NOTE") current.creditNoteTotal += amount;
    if (noteType === "DEBIT_NOTE") current.debitNoteTotal += amount;
    totalsByInvoice.set(sourceInvoiceId, current);
  };

  notes.forEach((note) => {
    const noteType = String(note?.noteType || "").toUpperCase();
    if (Array.isArray(note?.lines) && note.lines.length) {
      note.lines.forEach((line) => {
        addTotal(String(line?.sourceInvoice || ""), noteType, round2(Math.abs(Number(line?.amount || 0))));
      });
      return;
    }
    addTotal(String(note?.sourceInvoice || ""), noteType, round2(Math.abs(Number(note?.amount || 0))));
  });

  return invoices.map((invoice) => {
    const sourceInvoiceId = String(invoice?._id || "");
    const totals = totalsByInvoice.get(sourceInvoiceId) || {
      creditNoteTotal: 0,
      debitNoteTotal: 0,
    };

    const baseAmount = round2(Math.abs(Number(invoice?.amount || 0)));
    // Credit notes reduce the source invoice balance. Debit notes are separate
    // receivable documents and are exposed as independent allocation targets
    // below, so they must not be merged into the older invoice balance.
    const adjustedAmount = round2(baseAmount - totals.creditNoteTotal);

    return {
      ...(typeof invoice?.toObject === "function" ? invoice.toObject() : invoice),
      creditNoteTotal: round2(totals.creditNoteTotal),
      debitNoteTotal: round2(totals.debitNoteTotal),
      adjustedAmount: Math.max(0, adjustedAmount),
    };
  });
};

const buildDebitNoteAllocationSnapshots = (notes = []) =>
  notes
    .filter((note) => String(note?.noteType || "").toUpperCase() === "DEBIT_NOTE")
    .flatMap((note) => {
      if (Array.isArray(note?.lines) && note.lines.length) {
        return note.lines.map((line) => ({
          ...note,
          _id: line?._id,
          noteId: note?._id,
          amount: line?.amount,
          category: line?.category || note?.category,
          description: [note?.noteNumber, line?.description].filter(Boolean).join(" · "),
          sourceInvoice: null,
        }));
      }
      return [note];
    })
    .map((note) => {
      const sourceInvoiceId = String(note?.sourceInvoice || "");
      const metadata = note?.metadata && typeof note.metadata === "object" ? note.metadata : {};
      const sourceInvoiceNumber =
        metadata?.sourceInvoiceNumber ||
        metadata?.sourceInvoiceRef ||
        metadata?.invoiceNumber ||
        "";
      const noteNumber = note?.noteNumber || `DN-${String(note?._id || "").slice(-6)}`;
      const description =
        note?.description ||
        (sourceInvoiceNumber
          ? `Debit note against ${sourceInvoiceNumber}`
          : "Debit note receivable");

      return {
        _id: note?._id,
        tenant: note?.tenant,
        unit: note?.unit || null,
        amount: round2(Math.abs(Number(note?.amount || 0))),
        invoiceNumber: noteNumber,
        category: note?.category || "DEBIT_NOTE",
        metadata: {
          ...metadata,
          sourceTransactionType: "invoice_note",
          invoicePriorityCategory: "debit_note",
          noteType: "DEBIT_NOTE",
          noteNumber,
          noteId: String(note?.noteId || note?._id || ""),
          sourceInvoice: sourceInvoiceId || null,
          sourceInvoiceNumber,
        },
        status: "pending",
        postingStatus: note?.postingStatus || "posted",
        invoiceDate: note?.noteDate || note?.createdAt || null,
        dueDate: note?.noteDate || note?.createdAt || null,
        createdAt: note?.createdAt || note?.noteDate || null,
        ledgerMode: "invoice_note",
        description,
        depositHeldBy: "",
      };
    })
    .filter((snapshot) => snapshot?._id && Number(snapshot?.amount || 0) > 0);

const buildNoteStatementRow = (noteDoc) => {
  const note = typeof noteDoc?.toObject === "function" ? noteDoc.toObject() : noteDoc || {};
  const amount = round2(Math.abs(Number(note.amount || 0)));
  const noteType = String(note.noteType || "").toUpperCase();

  // For utility debit notes, append the specific utility type to the description
  // so the statement shows e.g. "Debit Note DN00040 · Electricity" instead of just the number.
  let description = note.description || "";
  if (noteType === "DEBIT_NOTE" && note.category === "UTILITY_CHARGE") {
    const utilityType = String(note.metadata?.utilityType || note.metadata?.meterUtilityType || "").trim();
    if (utilityType && !description.toLowerCase().includes(utilityType.toLowerCase())) {
      const label = utilityType.charAt(0).toUpperCase() + utilityType.slice(1).toLowerCase();
      description = description ? `${description} · ${label}` : label;
    }
  }

  return {
    ...note,
    description,
    transactionType: noteType,
    debit: noteType === "DEBIT_NOTE" ? amount : 0,
    credit: noteType === "CREDIT_NOTE" ? amount : 0,
    signedAmount: noteType === "CREDIT_NOTE" ? -amount : amount,
    transactionDate: note.noteDate || note.createdAt || null,
  };
};

const summarizeTenantSnapshotState = ({ invoiceSnapshots = [], receiptAllocations = [] } = {}) => {
  const outstandingInvoices = invoiceSnapshots.reduce(
    (sum, snapshot) => sum + Math.max(0, Number(snapshot?.outstanding || 0)),
    0
  );

  const unappliedReceipts = receiptAllocations.reduce(
    (sum, allocation) => sum + Math.abs(Number(allocation?.unappliedAmount || 0)),
    0
  );

  return {
    outstandingInvoices: round2(outstandingInvoices),
    unappliedReceipts: round2(unappliedReceipts),
    balance: round2(outstandingInvoices - unappliedReceipts),
  };
};

// Debit note snapshots are identified by the sourceTransactionType written during build.
const isDebitNoteSnapshot = (snapshot) =>
  String(snapshot?.metadata?.sourceTransactionType || "").toLowerCase() === TENANT_INVOICE_NOTE_SOURCE_TYPE;

// Ops for TenantInvoice (regular invoices only — debit note _ids go to TenantInvoiceNote below).
const buildInvoiceStatusBulkOps = (invoiceSnapshots = []) =>
  invoiceSnapshots
    .filter((snapshot) => snapshot._id && !isDebitNoteSnapshot(snapshot))
    .map((snapshot) => ({
      updateOne: {
        filter: { _id: snapshot._id, status: { $nin: ["cancelled", "reversed"] } },
        update: {
          $set: {
            status: snapshot.computedStatus || snapshot.status,
            outstanding: round2(Math.max(0, snapshot.outstanding ?? 0)),
          },
        },
      },
    }));

// Ops for TenantInvoiceNote. Maps snapshot computedStatus to valid note enum values:
//   "pending" → "posted"  (a posted but unpaid note — "pending" isn't in the note enum)
//   "partially_paid" → "partially_paid"
//   "paid" → "paid"
// A note with charge lines has one snapshot per line (the snapshot's _id is the line's), so its
// lines are added up and written to the note itself.
const buildDebitNoteStatusBulkOps = (invoiceSnapshots = []) => {
  const byNote = new Map();
  invoiceSnapshots.filter((snapshot) => snapshot._id && isDebitNoteSnapshot(snapshot)).forEach((snapshot) => {
    const noteId = String(snapshot.metadata?.noteId || snapshot._id);
    byNote.set(noteId, [...(byNote.get(noteId) || []), snapshot]);
  });
  return [...byNote].map(([noteId, charges]) => {
    const statuses = charges.map((charge) => charge.computedStatus || charge.status);
    const noteStatus = statuses.every((status) => status === "paid")
      ? "paid"
      : statuses.some((status) => status === "paid" || status === "partially_paid") ? "partially_paid" : "posted";
    return {
      updateOne: {
        filter: { _id: noteId, status: { $nin: ["cancelled", "reversed"] } },
        update: {
          $set: {
            status: noteStatus,
            outstanding: round2(charges.reduce((sum, charge) => sum + Math.max(0, charge.outstanding ?? 0), 0)),
          },
        },
      },
    };
  });
};

const applyTenantBalanceAndStatus = async ({
  businessId,
  tenantId,
  invoiceSnapshots = [],
  receiptAllocations = [],
}) => {
  const summary = summarizeTenantSnapshotState({ invoiceSnapshots, receiptAllocations });

  if (!businessId || !tenantId) {
    return {
      tenant: null,
      resolvedStatus: "",
      ...summary,
    };
  }

  const tenant = await Tenant.findOne({ _id: tenantId, business: businessId })
    .select("status")
    .lean();
  if (!tenant) {
    return {
      tenant: null,
      resolvedStatus: "",
      ...summary,
    };
  }

  const { graceDaysBeforeOverdue } = await getInvoiceDueDateSettings(businessId);
  const resolvedStatus = resolveTenantOperationalStatus({ tenant, invoiceSnapshots, graceDaysBeforeOverdue });
  const updateFields = { balance: summary.balance };
  if (resolvedStatus && resolvedStatus !== safeLower(tenant.status || "")) {
    updateFields.status = resolvedStatus;
  }

  await Tenant.updateOne(
    { _id: tenantId, business: businessId },
    { $set: updateFields }
  );

  return {
    tenant,
    resolvedStatus,
    ...summary,
  };
};

const recomputeTenantBalance = async (tenantId, businessId, options = {}) => {
  if (!tenantId || !businessId) return;

  const snapshotBundle =
    options?.snapshotBundle ||
    (await computeTenantInvoiceSnapshots({
      businessId,
      tenantId,
    }));

  const { invoiceSnapshots = [], receiptAllocations = [] } = snapshotBundle;

  await applyTenantBalanceAndStatus({
    businessId,
    tenantId,
    invoiceSnapshots,
    receiptAllocations,
  });
};

// Incremental balance update — keeps Tenant.balance approximately correct
// between full recompute cycles. recomputeTenantFinancialState remains the
// authoritative reconciler and must still be called after batch operations
// and on any balance-sensitive page load.
export const applyIncrementalBalanceDelta = async ({
  tenantId,
  businessId,
  delta,
  session = null,
}) => {
  if (!tenantId || !businessId) return null;
  try {
    const opts = { new: true, runValidators: false };
    if (session !== null) opts.session = session;
    return await Tenant.findOneAndUpdate(
      { _id: tenantId, business: businessId },
      { $inc: { balance: delta } },
      opts
    ).lean();
  } catch (err) {
    console.error("applyIncrementalBalanceDelta error:", err);
    return null;
  }
};

const getInvoicePriorityGroup = (invoice = {}) => {
  const category = String(invoice?.category || "").toUpperCase();
  const explicitPriority = String(invoice?.metadata?.invoicePriorityCategory || "")
    .trim()
    .toLowerCase();

  if (explicitPriority) return explicitPriority;
  if (category === "RENT_CHARGE") return "rent";
  if (category === "DEPOSIT_CHARGE") return "deposit";
  if (category === "UTILITY_CHARGE") return "utility";
  if (category === "LATE_PENALTY_CHARGE") return "late_penalty";
  if (category === "OTHER_CHARGE") return "other";

  const description = String(invoice?.description || "").toLowerCase();
  if (/debit\s*note/.test(description)) return "debit_note";
  return "other";
};

const getInvoiceUtilityType = (invoice = {}) => {
  const metadata = invoice?.metadata || {};
  const explicit = String(
    metadata.utilityType || metadata.meterUtilityType || metadata.statementUtilityType || ""
  ).trim();

  if (explicit) return explicit;
  return "";
};

const buildInheritedInvoiceNoteMetadata = ({
  sourceInvoice = {},
  incomingMetadata = {},
} = {}) => {
  const sourceMetadata =
    sourceInvoice?.metadata && typeof sourceInvoice.metadata === "object"
      ? sourceInvoice.metadata
      : {};
  const requestedMetadata =
    incomingMetadata && typeof incomingMetadata === "object" ? incomingMetadata : {};

  const inherited = {
    ...requestedMetadata,
    sourceInvoiceNumber: sourceInvoice?.invoiceNumber || requestedMetadata?.sourceInvoiceNumber || "",
    sourceInvoiceCategory: sourceInvoice?.category || requestedMetadata?.sourceInvoiceCategory || "",
    sourceInvoiceAmount: Number(sourceInvoice?.amount || requestedMetadata?.sourceInvoiceAmount || 0),
  };

  const passthroughKeys = [
    "utilityType",
    "meterUtilityType",
    "statementUtilityType",
    "utilityName",
    "utility",
    "name",
    "billItemKey",
    "billItemLabel",
    "invoicePriorityCategory",
    "sourceTransactionType",
    "statementClassification",
    "includeInLandlordStatement",
    "includeInCategoryTotals",
  ];

  passthroughKeys.forEach((key) => {
    const requestedValue = requestedMetadata?.[key];
    const sourceValue = sourceMetadata?.[key];
    if (requestedValue !== undefined && requestedValue !== null && requestedValue !== "") {
      inherited[key] = requestedValue;
      return;
    }
    if (sourceValue !== undefined && sourceValue !== null && sourceValue !== "") {
      inherited[key] = sourceValue;
    }
  });

  if (!inherited.sourceTransactionType) {
    inherited.sourceTransactionType = "invoice_note";
  }

  // A note on a company charge type (service charge, parking...) belongs to whoever the invoice
  // belongs to — taken from the invoice itself, so a later settings change never splits the two.
  if (isChargeTypeKey(sourceMetadata?.billItemKey)) {
    ["billItemKey", "billItemLabel", "chargeTypeId", "chargeOwner", "lateFeeApplies", "includeInLandlordStatement", "includeInCategoryTotals"].forEach((key) => {
      if (sourceMetadata[key] !== undefined) inherited[key] = sourceMetadata[key];
    });
  }

  return inherited;
};

const isTakeOnBalanceInvoice = (invoice = {}) => {
  const metadata = invoice?.metadata || {};
  const explicitFlag =
    metadata?.isTakeOnBalance === true ||
    metadata?.takeOnBalance === true ||
    metadata?.openingBalance === true;

  if (explicitFlag) return true;

  const sourceType = String(
    metadata?.sourceTransactionType || metadata?.source || metadata?.entryType || ""
  )
    .trim()
    .toLowerCase();

  if (["tenant_take_on_balance", "tenant_opening_balance", "opening_balance"].includes(sourceType)) {
    return true;
  }

  const description = String(invoice?.description || "").toLowerCase();
  return /\bopening\b|take\s*-?\s*on/.test(description);
};

// Mongo-side equivalent of isTakeOnBalanceInvoice's predicate, for use directly in a query
// filter — getTakeOnBalances used to fetch every invoice for the business (capped at 5000)
// and run isTakeOnBalanceInvoice in JS afterward, which both wasted a full table fetch/
// populate on every load AND silently dropped real take-on-balance rows once a company's
// TOTAL invoice count (not just take-on ones) passed 5000. isTakeOnBalanceInvoice is kept
// as a defensive re-check after this (cheap now that the candidate set is already small),
// in case the two predicates ever drift.
const TAKE_ON_SOURCE_TYPES = ["tenant_take_on_balance", "tenant_opening_balance", "opening_balance"];
const buildTakeOnBalanceInvoiceMongoFilter = () => ({
  $or: [
    { "metadata.isTakeOnBalance": true },
    { "metadata.takeOnBalance": true },
    { "metadata.openingBalance": true },
    { "metadata.sourceTransactionType": { $in: TAKE_ON_SOURCE_TYPES } },
    { "metadata.source": { $in: TAKE_ON_SOURCE_TYPES } },
    { "metadata.entryType": { $in: TAKE_ON_SOURCE_TYPES } },
    { description: { $regex: /\bopening\b|take\s*-?\s*on/i } },
  ],
});

const getTakeOnBillItemInfo = (invoice = {}) => {
  const metadata = invoice?.metadata || {};
  const explicitLabel = String(metadata?.billItemLabel || "").trim();
  const explicitKey = String(metadata?.billItemKey || "").trim();

  if (explicitLabel || explicitKey) {
    return {
      billItemKey: explicitKey || explicitLabel.toLowerCase().replace(/\s+/g, "_"),
      billItemLabel: explicitLabel || explicitKey || "Bill Item",
    };
  }

  const category = String(invoice?.category || "").toUpperCase();
  if (category === "RENT_CHARGE") return { billItemKey: "rent", billItemLabel: "Rent" };
  if (category === "DEPOSIT_CHARGE") return { billItemKey: "deposit", billItemLabel: "Deposit" };
  if (category === "LATE_PENALTY_CHARGE") return { billItemKey: "late_penalty", billItemLabel: "Late Penalty" };
  if (category === "UTILITY_CHARGE") {
    const utilityType = getInvoiceUtilityType(invoice);
    const normalizedUtilityType = String(utilityType || "").trim();
    if (normalizedUtilityType) {
      return {
        billItemKey: `utility:${normalizedUtilityType.toLowerCase().replace(/\s+/g, "_")}`,
        billItemLabel: normalizedUtilityType,
      };
    }
    return { billItemKey: "utility", billItemLabel: "Utility" };
  }

  return {
    billItemKey: String(category || "other").toLowerCase(),
    billItemLabel: String(category || "Other")
      .toLowerCase()
      .replace(/_/g, " ")
      .replace(/\b\w/g, (char) => char.toUpperCase()),
  };
};

const getTakeOnType = (invoice = {}) => {
  const metadata = invoice?.metadata || {};
  const explicitType = String(metadata?.takeOnType || metadata?.entryDirection || "")
    .trim()
    .toLowerCase();
  if (["credit", "negative"].includes(explicitType)) return "Credit";
  return "Debit";
};

// Default order preserved exactly as it was before this became company-configurable.
const DEFAULT_PRIORITY_ORDER = ["rent", "deposit", "utility", "late_penalty", "debit_note", "other"];
const buildPriorityRankMap = (order = DEFAULT_PRIORITY_ORDER) =>
  Object.fromEntries(order.map((group, idx) => [group, idx + 1]));
const DEFAULT_PRIORITY_RANK_MAP = buildPriorityRankMap();

const getPriorityRank = (priorityGroup = "", rankMap = DEFAULT_PRIORITY_RANK_MAP) =>
  rankMap[String(priorityGroup || "").toLowerCase()] || 99;

// Company-configurable allocation order (CompanySettings.receiptAllocationPriority.order). Falls
// back to DEFAULT_PRIORITY_ORDER whenever unset, or when the stored value doesn't contain all six
// known categories exactly once (defensive — the controller validates this on write already).
const getReceiptPriorityRankMap = async (businessId) => {
  const cacheKey = String(businessId);
  const cached = receiptPriorityRankCache.get(cacheKey);
  if (cached && Date.now() - cached.cachedAt < RECEIPT_PRIORITY_RANK_CACHE_TTL_MS) {
    return cached.rankMap;
  }

  const settings = await CompanySettings.findOne({ company: businessId })
    .select("receiptAllocationPriority")
    .lean();
  const order = settings?.receiptAllocationPriority?.order;
  const isValidOrder =
    Array.isArray(order) &&
    order.length === DEFAULT_PRIORITY_ORDER.length &&
    new Set(order).size === DEFAULT_PRIORITY_ORDER.length &&
    DEFAULT_PRIORITY_ORDER.every((group) => order.includes(group));
  const rankMap = buildPriorityRankMap(isValidOrder ? order : DEFAULT_PRIORITY_ORDER);
  receiptPriorityRankCache.set(cacheKey, { rankMap, cachedAt: Date.now() });
  return rankMap;
};

const isInvoiceActiveForAllocation = (invoice = {}) =>
  !["cancelled", "reversed"].includes(String(invoice?.status || "").toLowerCase());

const buildLegacyReceiptAllocations = ({ receipt, invoiceSnapshots = [] }) => {
  const receiptAmount = Math.abs(Number(receipt?.amount || 0));
  if (receiptAmount <= 0) return [];

  const receiptMetadata = receipt?.metadata && typeof receipt.metadata === "object" ? receipt.metadata : {};
  const takeOnBillItemKey = String(receiptMetadata?.takeOnBillItemKey || receiptMetadata?.billItemKey || "")
    .trim()
    .toLowerCase();
  const takeOnUtilityType = normalizeUtilityMatch(
    receiptMetadata?.utilityType || receiptMetadata?.utilityName || receiptMetadata?.takeOnBillItemLabel || ""
  );

  const paymentType = String(receipt?.paymentType || "").toLowerCase();
  const eligiblePriorityGroups =
    takeOnBillItemKey.startsWith("utility:") || takeOnBillItemKey === "utility"
      ? ["utility"]
      : takeOnBillItemKey === "deposit"
      ? ["deposit"]
      : takeOnBillItemKey === "late_penalty"
      ? ["late_penalty"]
      : takeOnBillItemKey === "other"
      ? ["debit_note", "other"]
      : paymentType === "deposit"
      ? ["deposit"]
      : paymentType === "utility"
      ? ["utility"]
      : paymentType === "late_fee"
      ? ["late_penalty"]
      : paymentType === "other"
      ? ["debit_note", "other"]
      : ["rent"];

  let remaining = receiptAmount;
  const rows = [];

  for (const snapshot of invoiceSnapshots) {
    if (remaining <= 0) break;
    if (!eligiblePriorityGroups.includes(snapshot.priorityGroup)) continue;
    if (String(snapshot.priorityGroup || "").toLowerCase() === "utility" && takeOnUtilityType) {
      const snapshotUtility = normalizeUtilityMatch(snapshot.utilityType || "");
      if (!snapshotUtility || snapshotUtility !== takeOnUtilityType) continue;
    }

    const outstanding = Math.max(0, Number(snapshot.outstanding || 0));
    if (outstanding <= 0) continue;

    const appliedAmount = Math.min(outstanding, remaining);
    if (appliedAmount <= 0) continue;

    rows.push({
      invoice: String(snapshot._id),
      invoiceNumber: snapshot.invoiceNumber || "",
      category: snapshot.category,
      priorityGroup: snapshot.priorityGroup,
      utilityType: snapshot.utilityType || "",
      depositHeldBy: snapshot.depositHeldBy || snapshot?.metadata?.depositHeldBy || "",
      invoiceLedgerMode: snapshot.ledgerMode || snapshot?.metadata?.ledgerMode || "",
      appliedAmount,
      beforeOutstanding: outstanding,
      afterOutstanding: Math.max(0, outstanding - appliedAmount),
      invoiceDate: snapshot.invoiceDate || null,
      dueDate: snapshot.dueDate || null,
      description: snapshot.description || "",
      source: "legacy_payment_type",
    });

    snapshot.applied = Number(snapshot.applied || 0) + appliedAmount;
    snapshot.outstanding = Math.max(0, Number(snapshot.amount || 0) - snapshot.applied);
    remaining -= appliedAmount;
  }

  return rows;
};

const normalizeStoredAllocationRows = ({ receipt, invoiceMap = new Map() }) => {
  const rawRows = Array.isArray(receipt?.allocations) ? receipt.allocations : [];
  if (rawRows.length === 0) return [];

  let remainingReceipt = Math.abs(Number(receipt?.amount || 0));
  const rows = [];

  for (const raw of rawRows) {
    if (remainingReceipt <= 0) break;

    const invoiceId = String(raw?.invoice || "");
    if (!invoiceId || !invoiceMap.has(invoiceId)) continue;

    const snapshot = invoiceMap.get(invoiceId);
    const outstanding = Math.max(0, Number(snapshot.outstanding || 0));
    if (outstanding <= 0) continue;

    const requestedAmount = Math.abs(Number(raw?.appliedAmount || raw?.amount || 0));
    const appliedAmount = Math.min(requestedAmount, outstanding, remainingReceipt);

    if (appliedAmount <= 0) continue;

    rows.push({
      invoice: invoiceId,
      invoiceNumber: snapshot.invoiceNumber || raw?.invoiceNumber || "",
      category: snapshot.category,
      priorityGroup: snapshot.priorityGroup,
      utilityType: snapshot.utilityType || "",
      depositHeldBy:
        raw?.depositHeldBy ||
        snapshot.depositHeldBy ||
        snapshot?.metadata?.depositHeldBy ||
        "",
      invoiceLedgerMode:
        raw?.invoiceLedgerMode ||
        snapshot.ledgerMode ||
        snapshot?.metadata?.ledgerMode ||
        "",
      appliedAmount,
      beforeOutstanding: outstanding,
      afterOutstanding: Math.max(0, outstanding - appliedAmount),
      invoiceDate: snapshot.invoiceDate || null,
      dueDate: snapshot.dueDate || null,
      description: snapshot.description || "",
      source: "stored_allocation",
    });

    snapshot.applied = Number(snapshot.applied || 0) + appliedAmount;
    snapshot.outstanding = Math.max(0, Number(snapshot.amount || 0) - snapshot.applied);
    remainingReceipt -= appliedAmount;
  }

  return rows;
};

const buildSortedInvoiceSnapshots = (invoices = [], rankMap = DEFAULT_PRIORITY_RANK_MAP) => {
  const MAX_MS = Number.MAX_SAFE_INTEGER;
  return invoices
    .filter(isInvoiceActiveForAllocation)
    .map((invoice) => {
      const priorityGroup = getInvoicePriorityGroup(invoice);
      return {
        ...invoice,
        priorityGroup,
        priorityRank: getPriorityRank(priorityGroup, rankMap),
        utilityType: getInvoiceUtilityType(invoice),
        applied: 0,
        outstanding: Math.abs(Number(invoice?.amount || 0)),
        _dueDateMs: invoice.dueDate ? new Date(invoice.dueDate).getTime() : MAX_MS,
        _invoiceDateMs: invoice.invoiceDate ? new Date(invoice.invoiceDate).getTime() : MAX_MS,
        _createdAtMs: invoice.createdAt ? new Date(invoice.createdAt).getTime() : MAX_MS,
      };
    })
    .sort((a, b) => {
      if (a.priorityRank !== b.priorityRank) return a.priorityRank - b.priorityRank;
      if (a._dueDateMs !== b._dueDateMs) return a._dueDateMs - b._dueDateMs;
      if (a._invoiceDateMs !== b._invoiceDateMs) return a._invoiceDateMs - b._invoiceDateMs;
      if (a._createdAtMs !== b._createdAtMs) return a._createdAtMs - b._createdAtMs;
      return String(a._id).localeCompare(String(b._id));
    });
};

const TENANT_SNAPSHOT_INVOICE_FIELDS = [
  "_id",
  "tenant",
  // Every consumer of these snapshots (e.g. getCreditableTenantInvoices, which feeds the
  // Credit Note "Source Invoice" picker) returns the snapshot straight through to the
  // frontend. InvoiceNotes.jsx's resolvePropertyId() reads invoice.property (falling back
  // to invoice.unit.property, which is never populated here) to enforce the
  // property-scoped picker — without "property" selected, every snapshot resolves to an
  // empty property id and gets silently filtered out the moment a property is selected,
  // for every invoice category alike. Keep this selected.
  "property",
  "unit",
  "amount",
  "invoiceNumber",
  "category",
  "metadata",
  "status",
  "postingStatus",
  "invoiceDate",
  "dueDate",
  "createdAt",
  "ledgerMode",
  "description",
  "depositHeldBy",
].join(" ");

const TENANT_SNAPSHOT_RECEIPT_FIELDS = [
  "_id",
  "tenant",
  "amount",
  "receiptNumber",
  "referenceNumber",
  "paymentType",
  "paymentDate",
  "createdAt",
  "metadata",
  "allocations",
].join(" ");

const TENANT_SNAPSHOT_NOTE_FIELDS = [
  "_id",
  "tenant",
  "unit",
  "sourceInvoice",
  "lines",
  "noteNumber",
  "noteType",
  "category",
  "amount",
  "description",
  "noteDate",
  "createdAt",
  "postingStatus",
  "metadata",
].join(" ");

const getActiveInvoicesForTenants = async ({ businessId, tenantIds = [], asOfDate = null, extraQuery = {} }) => {
  const normalizedTenantIds = [...new Set((Array.isArray(tenantIds) ? tenantIds : []).filter(Boolean).map(String))];
  if (normalizedTenantIds.length === 0) return [];

  const tenantFilter = normalizedTenantIds.length === 1
    ? normalizedTenantIds[0]
    : { $in: normalizedTenantIds };

  return TenantInvoice.find({
    business: businessId,
    tenant: tenantFilter,
    status: { $in: ["pending", "paid", "partially_paid"] },
    ...buildAsOfDateFilter("invoiceDate", asOfDate),
    ...(extraQuery && typeof extraQuery === "object" ? extraQuery : {}),
  })
    .select(TENANT_SNAPSHOT_INVOICE_FIELDS)
    .sort({ tenant: 1, dueDate: 1, invoiceDate: 1, createdAt: 1, _id: 1 })
    .lean();
};

const getActiveReceiptsForTenants = async ({ businessId, tenantIds = [], asOfDate = null, extraQuery = {} }) => {
  const normalizedTenantIds = [...new Set((Array.isArray(tenantIds) ? tenantIds : []).filter(Boolean).map(String))];
  if (normalizedTenantIds.length === 0) return [];

  const tenantFilter = normalizedTenantIds.length === 1
    ? normalizedTenantIds[0]
    : { $in: normalizedTenantIds };

  return RentPayment.find({
    business: businessId,
    tenant: tenantFilter,
    ledgerType: "receipts",
    isConfirmed: true,
    isCancelled: { $ne: true },
    isReversed: { $ne: true },
    reversalOf: null,
    ...buildAsOfDateFilter("paymentDate", asOfDate),
    ...(extraQuery && typeof extraQuery === "object" ? extraQuery : {}),
  })
    .select(TENANT_SNAPSHOT_RECEIPT_FIELDS)
    .sort({ tenant: 1, paymentDate: 1, createdAt: 1, _id: 1 })
    .lean();
};

const getActiveNotesForTenants = async ({ businessId, tenantIds = [], asOfDate = null, extraQuery = {} }) => {
  const normalizedTenantIds = [...new Set((Array.isArray(tenantIds) ? tenantIds : []).filter(Boolean).map(String))];
  if (normalizedTenantIds.length === 0) return [];

  const tenantFilter = normalizedTenantIds.length === 1
    ? normalizedTenantIds[0]
    : { $in: normalizedTenantIds };

  return TenantInvoiceNote.find({
    business: businessId,
    tenant: tenantFilter,
    status: { $nin: ["cancelled", "reversed"] },
    postingStatus: { $in: ["posted", "not_applicable", undefined, null] },
    ...buildAsOfDateFilter("noteDate", asOfDate),
    ...(extraQuery && typeof extraQuery === "object" ? extraQuery : {}),
  })
    .select(TENANT_SNAPSHOT_NOTE_FIELDS)
    .sort({ tenant: 1, noteDate: 1, createdAt: 1, _id: 1 })
    .lean();
};

const groupDocsByTenantId = (docs = []) => {
  const grouped = new Map();

  docs.forEach((doc) => {
    const tenantId = normalizeEntityId(doc?.tenant);
    if (!tenantId) return;
    const bucket = grouped.get(tenantId) || [];
    bucket.push(doc);
    grouped.set(tenantId, bucket);
  });

  return grouped;
};

const buildTenantSnapshotBundle = ({ invoices = [], receipts = [], notes = [], rankMap = DEFAULT_PRIORITY_RANK_MAP }) => {
  const adjustedInvoices = attachNoteTotalsToInvoices(invoices, notes);
  const debitNoteSnapshots = buildDebitNoteAllocationSnapshots(notes);

  const invoiceSnapshots = buildSortedInvoiceSnapshots(
    [
      ...adjustedInvoices.map((invoice) => ({
        ...invoice,
        amount: Math.abs(Number(invoice.adjustedAmount ?? invoice.amount ?? 0)),
      })),
      ...debitNoteSnapshots,
    ],
    rankMap
  );

  const invoiceMap = new Map(invoiceSnapshots.map((snapshot) => [String(snapshot._id), snapshot]));
  const receiptAllocations = [];

  for (const receipt of receipts) {
    let rows = normalizeStoredAllocationRows({
      receipt,
      invoiceMap,
    });

    // Only fall back to implicit FIFO matching when there are genuinely NO formal
    // allocation records at all. If the receipt has formal records that are purely
    // unapplied (invoice: null — e.g. marked as prepayment), respect that intent
    // and do NOT re-apply the receipt via FIFO.
    const hasFormalAllocations = Array.isArray(receipt.allocations) && receipt.allocations.length > 0;
    if (rows.length === 0 && !hasFormalAllocations) {
      rows = buildLegacyReceiptAllocations({
        receipt,
        invoiceSnapshots,
      });
    }

    const allocatedAmount = rows.reduce((sum, row) => sum + Number(row.appliedAmount || 0), 0);
    receiptAllocations.push({
      receiptId: String(receipt._id),
      receiptNumber: receipt.receiptNumber || "",
      paymentType: receipt.paymentType || "rent",
      amount: Math.abs(Number(receipt.amount || 0)),
      allocatedAmount,
      unappliedAmount: Math.max(0, Math.abs(Number(receipt.amount || 0)) - allocatedAmount),
      paymentDate: receipt.paymentDate || receipt.createdAt || null,
      rows,
    });
  }

  invoiceSnapshots.forEach((snapshot) => {
    snapshot.originalAmount =
      Math.abs(Number(snapshot?.amount || 0)) -
      Number(snapshot.debitNoteTotal || 0) +
      Number(snapshot.creditNoteTotal || 0);
    snapshot.remainingCreditableAmount = Math.max(0, round2(Number(snapshot.outstanding || 0)));
    if (snapshot.outstanding <= 0) snapshot.computedStatus = "paid";
    else if (snapshot.applied > 0) snapshot.computedStatus = "partially_paid";
    else snapshot.computedStatus = "pending";
  });

  return {
    invoiceSnapshots,
    receiptAllocations,
    notes,
  };
};

export const computeTenantInvoiceSnapshotsBatch = async ({ businessId, tenantIds = [], asOfDate = null, invoiceQuery = {}, receiptQuery = {}, noteQuery = {} }) => {
  const normalizedTenantIds = [...new Set((Array.isArray(tenantIds) ? tenantIds : []).filter(Boolean).map(String))];
  if (!businessId || normalizedTenantIds.length === 0) return new Map();

  // Cache key: only effective when no extra query filters are supplied (the common hot path).
  const hasExtraFilters = Object.keys(invoiceQuery).length > 0 || Object.keys(receiptQuery).length > 0 || Object.keys(noteQuery).length > 0;
  const cacheKey = hasExtraFilters
    ? null
    : `${businessId}:${normalizedTenantIds.slice().sort().join(",")}:${asOfDate ?? "all"}`;

  if (cacheKey) {
    const cached = _getSnapshotCache(cacheKey);
    if (cached) return cached;
  }

  const [invoices, receipts, notes, rankMap] = await Promise.all([
    getActiveInvoicesForTenants({ businessId, tenantIds: normalizedTenantIds, asOfDate, extraQuery: invoiceQuery }),
    getActiveReceiptsForTenants({ businessId, tenantIds: normalizedTenantIds, asOfDate, extraQuery: receiptQuery }),
    getActiveNotesForTenants({ businessId, tenantIds: normalizedTenantIds, asOfDate, extraQuery: noteQuery }),
    getReceiptPriorityRankMap(businessId),
  ]);

  const invoicesByTenant = groupDocsByTenantId(invoices);
  const receiptsByTenant = groupDocsByTenantId(receipts);
  const notesByTenant = groupDocsByTenantId(notes);
  const bundles = new Map();

  normalizedTenantIds.forEach((tenantId) => {
    bundles.set(
      tenantId,
      buildTenantSnapshotBundle({
        invoices: invoicesByTenant.get(tenantId) || [],
        receipts: receiptsByTenant.get(tenantId) || [],
        notes: notesByTenant.get(tenantId) || [],
        rankMap,
      })
    );
  });

  if (cacheKey) _setSnapshotCache(cacheKey, bundles);
  return bundles;
};

// Deliberately NOT routed through computeTenantInvoiceSnapshotsBatch's 10s cache: this singular
// function is the one recomputeInvoiceStatusesForTenant/recomputeTenantFinancialState call right
// after mutating an invoice/receipt/note specifically to see that mutation's effect immediately —
// a cached bundle from moments earlier would make the "recompute" a no-op on stale data (this was
// tried and reverted after it broke reversal-status and receipt-allocation tests). Uses the same
// batch-shaped query builders as computeTenantInvoiceSnapshotsBatch (identical filter for a single
// tenantId) purely to avoid duplicating near-identical singular query functions, not for caching.
const computeTenantInvoiceSnapshots = async ({ businessId, tenantId, asOfDate = null }) => {
  if (!businessId || !tenantId) return { invoiceSnapshots: [], receiptAllocations: [], notes: [] };

  const [invoices, receipts, notes, rankMap] = await Promise.all([
    getActiveInvoicesForTenants({ businessId, tenantIds: [tenantId], asOfDate }),
    getActiveReceiptsForTenants({ businessId, tenantIds: [tenantId], asOfDate }),
    getActiveNotesForTenants({ businessId, tenantIds: [tenantId], asOfDate }),
    getReceiptPriorityRankMap(businessId),
  ]);

  return buildTenantSnapshotBundle({ invoices, receipts, notes, rankMap });
};

const recomputeInvoiceStatusesForTenant = async ({ businessId, tenantId, snapshotBundle = null }) => {
  if (!businessId || !tenantId) return [];

  const { invoiceSnapshots = [] } =
    snapshotBundle || (await computeTenantInvoiceSnapshots({ businessId, tenantId }));
  if (invoiceSnapshots.length === 0) return [];

  const invoiceOps = buildInvoiceStatusBulkOps(invoiceSnapshots);
  const debitNoteOps = buildDebitNoteStatusBulkOps(invoiceSnapshots);

  await Promise.all([
    invoiceOps.length > 0 ? TenantInvoice.bulkWrite(invoiceOps, { ordered: false }) : Promise.resolve(),
    debitNoteOps.length > 0 ? TenantInvoiceNote.bulkWrite(debitNoteOps, { ordered: false }) : Promise.resolve(),
  ]);

  return invoiceSnapshots;
};

const recomputeTenantFinancialState = async ({ businessId, tenantId }) => {
  if (!businessId || !tenantId) {
    return {
      invoiceSnapshots: [],
      receiptAllocations: [],
      notes: [],
      outstandingInvoices: 0,
      unappliedReceipts: 0,
      balance: 0,
      resolvedStatus: "",
      statusUpdateCount: 0,
    };
  }

  const snapshotBundle = await computeTenantInvoiceSnapshots({ businessId, tenantId });
  const { invoiceSnapshots = [], receiptAllocations = [] } = snapshotBundle;
  const invoiceOps = buildInvoiceStatusBulkOps(invoiceSnapshots);
  const debitNoteOps = buildDebitNoteStatusBulkOps(invoiceSnapshots);

  await Promise.all([
    invoiceOps.length > 0 ? TenantInvoice.bulkWrite(invoiceOps, { ordered: false }) : Promise.resolve(),
    debitNoteOps.length > 0 ? TenantInvoiceNote.bulkWrite(debitNoteOps, { ordered: false }) : Promise.resolve(),
  ]);

  const tenantState = await applyTenantBalanceAndStatus({
    businessId,
    tenantId,
    invoiceSnapshots,
    receiptAllocations,
  });

  return {
    ...snapshotBundle,
    ...tenantState,
    statusUpdateCount: invoiceOps.length + debitNoteOps.length,
  };
};

const postInvoiceJournal = async ({ invoice, createdBy, incomeAccount, receivableAccount: preResolvedReceivableAccount = null, session: externalSession = null }) => {
  const receivableAccount = preResolvedReceivableAccount || await resolveTenantReceivableAccount(invoice.business);
  const amount = Math.abs(Number(invoice.amount || 0));
  const taxSnapshot = invoice?.taxSnapshot || {};
  const outputTaxAmount = Math.abs(Number(taxSnapshot.taxAmount || 0));
  const netAmount = outputTaxAmount > 0
    ? (Number(taxSnapshot.netAmount) > 0 ? Math.abs(Number(taxSnapshot.netAmount)) : Math.max(0, amount - outputTaxAmount))
    : amount;
  const recognitionDate = normalizeDate(invoice.bookingDate || invoice.invoiceDate);
  const { start, end } = buildStatementPeriod(recognitionDate);
  const txDate = recognitionDate;
  const journalGroupId = new mongoose.Types.ObjectId();
  const ledgerCategory = mapInvoiceCategoryToLedgerCategory(invoice.category);

  let creditAccount = null;
  let postingRole = "income_or_charge";
  let includeInLandlordStatement = false;
  let includeInCategoryTotals = false;

  if (invoice.category === "DEPOSIT_CHARGE") {
    creditAccount = await resolveTenantDepositPayableAccount(invoice.business);
    postingRole = "tenant_deposit_liability";
    includeInLandlordStatement = false;
    includeInCategoryTotals = false;
  } else {
    creditAccount = incomeAccount;

    if (!creditAccount) {
      throw new Error("Selected invoice chart account was not found for this business.");
    }

    const invoiceMetadata = invoice?.metadata || {};
    const metadataIncludeInStatement =
      typeof invoiceMetadata.includeInLandlordStatement === "boolean"
        ? invoiceMetadata.includeInLandlordStatement
        : invoice.category !== "DEPOSIT_CHARGE" && invoice.category !== "LATE_PENALTY_CHARGE";
    const metadataIncludeInTotals =
      typeof invoiceMetadata.includeInCategoryTotals === "boolean"
        ? invoiceMetadata.includeInCategoryTotals
        : invoice.category !== "DEPOSIT_CHARGE" && invoice.category !== "LATE_PENALTY_CHARGE";

    postingRole =
      invoice.category === "LATE_PENALTY_CHARGE"
        ? "manager_penalty_income"
        : invoice.category === "OTHER_CHARGE"
          ? "manager_service_income"
          : "income_or_charge";
    includeInLandlordStatement = metadataIncludeInStatement;
    includeInCategoryTotals = metadataIncludeInTotals;
  }

  const commonMetadata = {
    includeInLandlordStatement,
    includeInCategoryTotals,
    invoiceNumber: invoice.invoiceNumber,
    invoiceCategory: invoice.category,
    depositHeldBy: invoice.depositHeldBy || null,
    ledgerMode: invoice.ledgerMode,
    taxSnapshot,
    ...(invoice.metadata || {}),
  };

  const _invCatLabel = {
    RENT_CHARGE: "Rent", UTILITY_CHARGE: "Utility", DEPOSIT_CHARGE: "Deposit",
    SERVICE_CHARGE: "Service charge", LEASE_FEE: "Lease fee",
    LATE_PENALTY_CHARGE: "Late penalty", OTHER_CHARGE: "Other charge",
    DEBIT_NOTE_CHARGE: "Debit note", METER_READING_CHARGE: "Meter reading",
  }[invoice.category] || "Invoice";
  const _invMonthYear = invoice.invoiceDate
    ? new Date(invoice.invoiceDate).toLocaleDateString("en-GB", { month: "short", year: "numeric" })
    : "";
  const _utilityLabel = (invoice.category === "UTILITY_CHARGE" && invoice.metadata?.utilityType)
    ? `${invoice.metadata.utilityType} Charge`
    : _invCatLabel;
  const invoiceNarration = (invoice.description || "").trim()
    || [_utilityLabel, _invMonthYear && `— ${_invMonthYear}`, `(${invoice.invoiceNumber})`]
        .filter(Boolean).join(" ");

  // Posts all three legs under one session. Called either with the caller's own externally
  // supplied session (joins their transaction) or with a session this function opens and
  // manages itself below — either way, every leg shares one real MongoDB transaction instead
  // of the old manual catch-based "reverse whatever legs we captured a committed id for"
  // cleanup, which could never see (let alone reverse) a leg whose postEntry ghost-wrote
  // (inserted successfully but the await still threw) — that leg's result was never assigned,
  // so it was permanently orphaned. A real transaction rolls back every write it contains,
  // ghost writes included, on any failure.
  const postLegs = async (session) => {
    const receivableLeg = await postEntry({
      business: invoice.business,
      property: invoice.property,
      landlord: invoice.landlord,
      tenant: invoice.tenant,
      unit: invoice.unit,
      sourceTransactionType: "invoice",
      sourceTransactionId: String(invoice._id),
      transactionDate: txDate,
      statementPeriodStart: start,
      statementPeriodEnd: end,
      category: ledgerCategory,
      amount,
      direction: "debit",
      debit: amount,
      credit: 0,
      accountId: receivableAccount._id,
      journalGroupId,
      payer: "tenant",
      receiver: "manager",
      notes: invoiceNarration,
      metadata: {
        ...commonMetadata,
        postingRole: "tenant_receivable",
      },
      createdBy,
      approvedBy: createdBy,
      approvedAt: new Date(),
      status: "approved",
      session,
    });

    const creditLeg = await postEntry({
      business: invoice.business,
      property: invoice.property,
      landlord: invoice.landlord,
      tenant: invoice.tenant,
      unit: invoice.unit,
      sourceTransactionType: "invoice",
      sourceTransactionId: String(invoice._id),
      transactionDate: txDate,
      statementPeriodStart: start,
      statementPeriodEnd: end,
      category: ledgerCategory,
      amount: netAmount,
      direction: "credit",
      debit: 0,
      credit: netAmount,
      accountId: creditAccount._id,
      journalGroupId,
      payer: "tenant",
      receiver: "manager",
      notes: invoiceNarration,
      metadata: {
        ...commonMetadata,
        postingRole,
        offsetOfEntryId: String(receivableLeg._id),
      },
      createdBy,
      approvedBy: createdBy,
      approvedAt: new Date(),
      status: "approved",
      session,
    });

    let taxLeg;
    if (outputTaxAmount > 0 && invoice.category !== "DEPOSIT_CHARGE") {
      // VAT on a landlord's rent is the landlord's to pay: it is passed on with the rent, never owed by the company
      const landlordVat = await isLandlordVat(invoice);
      const outputVatAccount = landlordVat
        ? creditAccount
        : await resolveOutputVatAccount({
            businessId: invoice.business,
            companyTaxConfig: await getCompanyTaxConfiguration(invoice.business),
          });

      taxLeg = await postEntry({
        business: invoice.business,
        property: invoice.property,
        landlord: invoice.landlord,
        tenant: invoice.tenant,
        unit: invoice.unit,
        sourceTransactionType: "invoice",
        sourceTransactionId: String(invoice._id),
        transactionDate: txDate,
        statementPeriodStart: start,
        statementPeriodEnd: end,
        category: ledgerCategory,
        amount: outputTaxAmount,
        direction: "credit",
        debit: 0,
        credit: outputTaxAmount,
        accountId: outputVatAccount._id,
        journalGroupId,
        payer: "tenant",
        receiver: "system",
        notes: `${landlordVat ? "Landlord's VAT" : "Output VAT"} — ${invoiceNarration}`,
        metadata: {
          ...commonMetadata,
          postingRole: landlordVat ? "landlord_vat" : "output_vat_payable",
          offsetOfEntryId: String(receivableLeg._id),
        },
        createdBy,
        approvedBy: createdBy,
        approvedAt: new Date(),
        status: "approved",
        session,
      });
    }

    const entries = [receivableLeg, creditLeg];
    if (taxLeg) entries.push(taxLeg);
    return { journalGroupId, entries };
  };

  if (externalSession) {
    return postLegs(externalSession);
  }

  const ownSession = await mongoose.startSession();
  try {
    let result;
    await ownSession.withTransaction(async () => {
      result = await postLegs(ownSession);
    });
    return result;
  } finally {
    await ownSession.endSession();
  }
};

const postInvoiceNoteJournal = async ({ note, createdBy, sourceInvoice = null, postingAccount }) => {
  const receivableAccount = await resolveTenantReceivableAccount(note.business);
  const { start, end } = buildStatementPeriod(note.noteDate);
  const txDate = normalizeDate(note.noteDate);
  const journalGroupId = new mongoose.Types.ObjectId();
  const isCreditNote = String(note.noteType || "").toUpperCase() === "CREDIT_NOTE";
  const _noteLabel = note.noteType === "CREDIT_NOTE" ? "Credit Note" : "Debit Note";
  const _srcRef = note.sourceInvoiceNumber ? ` — against ${note.sourceInvoiceNumber}` : "";
  const legs = note.lines?.length
    ? note.lines.map((line) => ({
        category: line.category,
        amount: Math.abs(Number(line.amount || 0)),
        accountId: line.chartAccount,
        description: line.description || "",
      }))
    : [{ category: note.category, amount: Math.abs(Number(note.amount || 0)), accountId: postingAccount._id, description: "" }];

  const entries = [];
  const receivableLegs = [];
  try {
    for (const leg of legs) {
      const ledgerCategory = mapInvoiceCategoryToLedgerCategory(leg.category);
      const receivableLeg = await postEntry({
        business: note.business,
        property: note.property,
        landlord: note.landlord,
        tenant: note.tenant,
        unit: note.unit,
        sourceTransactionType: TENANT_INVOICE_NOTE_SOURCE_TYPE,
        sourceTransactionId: String(note._id),
        transactionDate: txDate,
        statementPeriodStart: start,
        statementPeriodEnd: end,
        category: ledgerCategory,
        amount: leg.amount,
        direction: isCreditNote ? "credit" : "debit",
        debit: isCreditNote ? 0 : leg.amount,
        credit: isCreditNote ? leg.amount : 0,
        accountId: receivableAccount._id,
        journalGroupId,
        payer: "tenant",
        receiver: "manager",
        notes: `${_noteLabel}${_srcRef} (${note.noteNumber})`,
        metadata: {
          noteType: note.noteType,
          noteNumber: note.noteNumber,
          sourceInvoiceId: sourceInvoice?._id ? String(sourceInvoice._id) : null,
          sourceInvoiceNumber: sourceInvoice?.invoiceNumber || null,
          postingRole: "tenant_receivable",
          lineDescription: leg.description || null,
          ...(note.metadata || {}),
        },
        createdBy,
        approvedBy: createdBy,
        approvedAt: new Date(),
        status: "approved",
      });
      receivableLegs.push(receivableLeg);
      entries.push(receivableLeg);

      const offsetLeg = await postEntry({
        business: note.business,
        property: note.property,
        landlord: note.landlord,
        tenant: note.tenant,
        unit: note.unit,
        sourceTransactionType: TENANT_INVOICE_NOTE_SOURCE_TYPE,
        sourceTransactionId: String(note._id),
        transactionDate: txDate,
        statementPeriodStart: start,
        statementPeriodEnd: end,
        category: ledgerCategory,
        amount: leg.amount,
        direction: isCreditNote ? "debit" : "credit",
        debit: isCreditNote ? leg.amount : 0,
        credit: isCreditNote ? 0 : leg.amount,
        accountId: leg.accountId,
        journalGroupId,
        payer: "tenant",
        receiver: "manager",
        notes: `${_noteLabel} Offset${_srcRef} (${note.noteNumber})`,
        metadata: {
          noteType: note.noteType,
          noteNumber: note.noteNumber,
          sourceInvoiceId: sourceInvoice?._id ? String(sourceInvoice._id) : null,
          sourceInvoiceNumber: sourceInvoice?.invoiceNumber || null,
          postingRole: "income_or_charge",
          offsetOfEntryId: String(receivableLeg._id),
          lineDescription: leg.description || null,
          ...(note.metadata || {}),
        },
        createdBy,
        approvedBy: createdBy,
        approvedAt: new Date(),
        status: "approved",
      });
      entries.push(offsetLeg);
    }

    return { journalGroupId, entries };
  } catch (error) {
    for (const receivableLeg of receivableLegs) {
      await postReversal({ entryId: receivableLeg._id, reason: `Auto-reversal: GL balance protection for failed note journal ${note.noteNumber}`, userId: createdBy }).catch(() => null);
    }
    throw error;
  }
};

export const getTenantInvoiceNoteChargeTypes = async (req, res, next) => {
  return res.status(200).json({
    chargeTypes: TENANT_INVOICE_CATEGORIES.map((category) => ({
      value: category,
      label: category,
    })),
  });
};

export const getTenantInvoiceNotes = async (req, res, next) => {
  try {
    const { tenant, business } = req.query;
    const query = {};
    if (tenant) query.tenant = tenant;

    if (!tenant && !business) {
      return next(createError(400, "At least tenant or business query parameter is required"));
    }

    // Always scope to the caller's company (only system admins may pick another one). Previously a
    // bare ?tenant=<id> returned that tenant's notes whichever company owned them.
    const scopedBusiness = resolveAuthorizedBusinessId(req, business);
    if (scopedBusiness) query.business = scopedBusiness;

    if (req.query?.status) {
      query.status = req.query.status;
    } else if (req.query?.includeCancelled !== "true") {
      // cancelled/reversed notes are kept for the audit trail but stay out of the working list unless asked for
      query.status = { $nin: ["cancelled", "reversed"] };
    }
    Object.assign(query, propertyScopeMatch(await getPropertyScope(req)));

    // No pagination support on this endpoint yet — InvoiceNotes.jsx/LeaseFeeInvoices.jsx both
    // fetch the whole list and paginate client-side. Notes are a low-volume adjustment type
    // (debit/credit notes, lease fees), not core transactional volume, so a generous cap here
    // removes the near-term silent-truncation risk; true server pagination is a lower-priority
    // follow-up if note volume ever approaches this (see project_full_scale_optimization_nov2026).
    const notes = await TenantInvoiceNote.find(query)
      .sort({ noteDate: 1, createdAt: 1 })
      .limit(5000)
      .populate("tenant", "name tenantName firstName lastName")
      .populate("unit", "unitNumber name unitName")
      .populate("property", "propertyName name")
      .populate("chartAccount", "code name type")
      .populate("createdBy", "surname otherNames email profile")
      .populate("sourceInvoice", "invoiceNumber amount category invoiceDate dueDate status")
      .lean();

    return res.status(200).json(notes.map(buildNoteStatementRow));
  } catch (error) {
    next(error);
  }
};

export const getCreditableTenantInvoices = async (req, res, next) => {
  try {
    const { tenant } = req.query;
    // Was reading req.query.business directly with no ownership check at all — any
    // authenticated user could pass another company's id and see its tenants' open
    // invoices. resolveAuthorizedBusinessId (used throughout this file) prefers the
    // caller's own req.user.company and only honors an explicit override for system
    // admins.
    const businessId = resolveAuthorizedBusinessId(req);
    if (!businessId) return next(createError(400, "business query parameter is required"));

    if (tenant) await assertTenantInScope(req, tenant);
    const tenantIds = tenant
      ? [tenant]
      : await TenantInvoice.distinct("tenant", {
          business: businessId,
          status: { $nin: ["cancelled", "reversed"] },
          ...propertyScopeMatch(await getPropertyScope(req)),
        });

    const snapshotMap = await computeTenantInvoiceSnapshotsBatch({
      businessId,
      tenantIds,
      invoiceQuery: { postingStatus: "posted" },
    });

    const allResults = [];

    snapshotMap.forEach(({ invoiceSnapshots = [] }) => {
      invoiceSnapshots
        .filter((snapshot) => String(snapshot.postingStatus || "") === "posted")
        .filter((snapshot) =>
          ["pending", "partially_paid"].includes(
            String(snapshot.computedStatus || snapshot.status || "").toLowerCase()
          )
        )
        .filter((snapshot) => Number(snapshot.remainingCreditableAmount || 0) > 0)
        .forEach((snapshot) => {
          allResults.push({
            ...snapshot,
            sourceLineOptions: [
              {
                lineId: `invoice-line-${snapshot._id}`,
                sourceInvoiceId: snapshot._id,
                description: snapshot.description || snapshot.invoiceNumber || "Invoice line",
                category: snapshot.category,
                originalAmount: round2(Number(snapshot.originalAmount || 0)),
                netAmount: round2(Number(snapshot.amount || 0)),
                remainingCreditableAmount: round2(Number(snapshot.remainingCreditableAmount || 0)),
              },
            ],
          });
        });
    });

    return res.status(200).json(allResults);
  } catch (error) {
    return next(error);
  }
};

export const getTakeOnBalances = async (req, res, next) => {
  try {
    const businessId = ensureBusinessAccess(req, resolveAuthorizedBusinessId(req));
    const tenantId = req.query?.tenant ? String(req.query.tenant) : "";

    const invoiceQuery = { business: businessId, ...buildTakeOnBalanceInvoiceMongoFilter() };
    const receiptQuery = {
      business: businessId,
      ledgerType: "receipts",
      isConfirmed: true,
      isCancelled: { $ne: true },
      isReversed: { $ne: true },
      reversalOf: null,
      "metadata.isTakeOnBalance": true,
    };
    if (tenantId) {
      invoiceQuery.tenant = tenantId;
      receiptQuery.tenant = tenantId;
    }
    Object.assign(invoiceQuery, propertyScopeMatch(await getPropertyScope(req)));
    Object.assign(receiptQuery, await unitScopeMatch(req));

    const [invoices, takeOnReceipts] = await Promise.all([
      TenantInvoice.find(invoiceQuery)
        .sort({ invoiceDate: -1, createdAt: -1, _id: -1 })
        .limit(5000)
        .populate("tenant", "name tenantName firstName lastName")
        .populate("unit", "unitNumber name unitName")
        .populate("property", "propertyName name")
        .populate("chartAccount", "code name type")
        .lean(),
      RentPayment.find(receiptQuery)
        .sort({ paymentDate: -1, createdAt: -1, _id: -1 })
        .limit(5000)
        .populate("tenant", "name tenantName firstName lastName")
        .populate({ path: "unit", select: "unitNumber name unitName property", populate: { path: "property", select: "propertyName name" } })
        .lean(),
    ]);

    const candidateInvoices = invoices.filter(isTakeOnBalanceInvoice);
    const candidateIds = new Set(candidateInvoices.map((invoice) => String(invoice._id)));
    const invoicesById = new Map(candidateInvoices.map((invoice) => [String(invoice._id), invoice]));
    const tenantIds = [...new Set([
      ...candidateInvoices.map((invoice) => String(invoice.tenant?._id || invoice.tenant || "")).filter(Boolean),
      ...takeOnReceipts.map((receipt) => String(receipt.tenant?._id || receipt.tenant || "")).filter(Boolean),
    ])];

    const rows = [];
    const snapshotMap = await computeTenantInvoiceSnapshotsBatch({
      businessId,
      tenantIds,
    });
    const takeOnReceiptsById = new Map(takeOnReceipts.map((receipt) => [String(receipt._id), receipt]));

    for (const currentTenantId of tenantIds) {
      const { invoiceSnapshots = [], receiptAllocations = [] } = snapshotMap.get(String(currentTenantId)) || {
        invoiceSnapshots: [],
        receiptAllocations: [],
      };

      invoiceSnapshots
        .filter((snapshot) => candidateIds.has(String(snapshot._id)))
        .forEach((snapshot) => {
          const sourceInvoice = invoicesById.get(String(snapshot._id)) || snapshot;
          const { billItemKey, billItemLabel } = getTakeOnBillItemInfo(sourceInvoice);
          const amount = round2(Number(snapshot.originalAmount || snapshot.amount || 0));
          const allocated = round2(Number(snapshot.applied || 0));
          const balance = round2(Number(snapshot.outstanding || 0));

          const status =
            balance <= 0
              ? "fully_allocated"
              : allocated > 0
              ? "partially_allocated"
              : "unallocated";

          rows.push({
            _id: String(snapshot._id),
            entryModel: "invoice",
            invoiceId: String(snapshot._id),
            invoiceNumber: sourceInvoice?.invoiceNumber || snapshot?.invoiceNumber || "",
            tenant: sourceInvoice?.tenant || null,
            unit: sourceInvoice?.unit || null,
            property: sourceInvoice?.property || null,
            chartAccount: sourceInvoice?.chartAccount || null,
            category: sourceInvoice?.category || snapshot?.category || "",
            type: getTakeOnType(sourceInvoice),
            amount,
            allocated,
            balance,
            effectiveDate: sourceInvoice?.invoiceDate || snapshot?.invoiceDate || null,
            dueDate: sourceInvoice?.dueDate || snapshot?.dueDate || null,
            status,
            description: sourceInvoice?.description || snapshot?.description || "",
            billItemKey,
            billItemLabel,
            metadata: sourceInvoice?.metadata || {},
            canEdit: allocated <= 0 && balance > 0,
            canDelete: allocated <= 0 && balance > 0,
          });
        });

      receiptAllocations
        .filter((allocation) => takeOnReceiptsById.has(String(allocation.receiptId)))
        .forEach((allocation) => {
          const receipt = takeOnReceiptsById.get(String(allocation.receiptId));
          const metadata = receipt?.metadata && typeof receipt.metadata === "object" ? receipt.metadata : {};
          const paymentType = String(receipt?.paymentType || metadata?.paymentType || "rent").toLowerCase();
          const billItemKey = String(metadata?.takeOnBillItemKey || metadata?.billItemKey || (paymentType === "late_fee" ? "late_penalty" : paymentType) || "rent");
          const utilityLabel = metadata?.takeOnBillItemLabel || metadata?.utilityType || metadata?.utilityName || "Utility";
          const billItemLabel =
            billItemKey.startsWith("utility:") || billItemKey === "utility"
              ? utilityLabel
              : billItemKey === "late_penalty"
              ? "Late Penalty"
              : billItemKey.charAt(0).toUpperCase() + billItemKey.slice(1).replace(/_/g, " ");
          const amount = round2(Number(receipt?.amount || 0));
          const allocated = round2(Number(allocation.allocatedAmount || 0));
          const balance = round2(Number(allocation.unappliedAmount || 0));
          const status =
            balance <= 0
              ? "fully_allocated"
              : allocated > 0
              ? "partially_allocated"
              : "unallocated";

          rows.push({
            _id: String(receipt._id),
            entryModel: "receipt",
            receiptId: String(receipt._id),
            invoiceNumber: receipt?.receiptNumber || receipt?.referenceNumber || "",
            tenant: receipt?.tenant || null,
            unit: receipt?.unit || null,
            property: receipt?.property || receipt?.unit?.property || null,
            chartAccount: null,
            category: "OPENING_CREDIT",
            type: "Credit",
            amount,
            allocated,
            balance,
            effectiveDate: receipt?.paymentDate || receipt?.createdAt || null,
            dueDate: receipt?.paymentDate || receipt?.createdAt || null,
            status,
            description: receipt?.description || "Tenant opening credit take-on balance",
            billItemKey,
            billItemLabel,
            metadata,
            canEdit: false,
            canDelete: allocated <= 0,
          });
        });
    }

    return res.status(200).json({
      success: true,
      data: rows.sort((a, b) => new Date(b.effectiveDate || 0) - new Date(a.effectiveDate || 0)),
    });
  } catch (error) {
    return next(error);
  }
};

const normalizePositiveInteger = (value, fallback, { min = 1, max = 200 } = {}) => {
  const parsed = Number.parseInt(String(value ?? "").trim(), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(Math.max(parsed, min), max);
};

const buildInvoiceDateRangeQuery = ({ fromDate = null, toDate = null } = {}) => {
  const range = {};

  if (fromDate) {
    const start = new Date(`${String(fromDate).trim()}T00:00:00`);
    if (!Number.isNaN(start.getTime())) {
      range.$gte = start;
    }
  }

  if (toDate) {
    const end = new Date(`${String(toDate).trim()}T23:59:59.999`);
    if (!Number.isNaN(end.getTime())) {
      range.$lte = end;
    }
  }

  if (!Object.keys(range).length) return {};

  return {
    $or: [
      { bookingDate: range },
      { bookingDate: { $exists: false }, invoiceDate: range },
      { bookingDate: null, invoiceDate: range },
    ],
  };
};

const buildTenantInvoiceListQuery = async ({ businessId, requestQuery = {} }) => {
  const {
    tenant,
    status,
    category,
    propertyId,
    property,
    unitId,
    unit,
    invoiceNumber,
    invoiceNo,
    tenantName,
    fromDate,
    toDate,
  } = requestQuery || {};

  const query = { business: businessId };
  const explicitTenantId = isValidObjectId(tenant) ? String(tenant) : null;

  if (explicitTenantId) {
    query.tenant = explicitTenantId;
  }

  const normalizedStatus = String(status || "").trim();
  if (normalizedStatus) {
    if (normalizedStatus === "ACTIVE") {
      query.status = { $nin: ["cancelled", "reversed"] };
    } else if (normalizedStatus === "Issued") {
      query.status = { $in: ["pending", "partially_paid"] };
    } else if (normalizedStatus === "Overdue") {
      Object.assign(query, await getOverdueInvoiceMatch(businessId));
    } else {
      query.status = safeLower(normalizedStatus);
    }
  } else if (String(requestQuery?.includeCancelled || "").trim() !== "true") {
    // cancelled/reversed invoices are kept for the audit trail but stay out of the working list unless asked for
    query.status = { $nin: ["cancelled", "reversed"] };
  }

  if (category) {
    query.category = String(category).toUpperCase();
  }

  const resolvedPropertyId = isValidObjectId(propertyId) ? String(propertyId) : isValidObjectId(property) ? String(property) : null;
  if (resolvedPropertyId) {
    query.property = resolvedPropertyId;
  }

  const resolvedUnitId = isValidObjectId(unitId) ? String(unitId) : isValidObjectId(unit) ? String(unit) : null;
  if (resolvedUnitId) {
    query.unit = resolvedUnitId;
  }

  const invoiceSearchValue = String(invoiceNumber || invoiceNo || "").trim();
  if (invoiceSearchValue) {
    query.invoiceNumber = { $regex: escapeRegExp(invoiceSearchValue), $options: "i" };
  }

  const tenantSearchValue = String(tenantName || "").trim();
  if (tenantSearchValue) {
    const tenantRegex = new RegExp(escapeRegExp(tenantSearchValue), "i");
    const matchingTenants = await Tenant.find({
      business: businessId,
      $or: [
        { name: tenantRegex },
        { tenantName: tenantRegex },
        { firstName: tenantRegex },
        { lastName: tenantRegex },
      ],
    })
      .select("_id")
      .limit(1000)
      .lean();

    const matchingTenantIds = matchingTenants.map((doc) => String(doc?._id || "")).filter(Boolean);
    if (!matchingTenantIds.length) {
      return { query: null, empty: true };
    }

    if (explicitTenantId && !matchingTenantIds.includes(explicitTenantId)) {
      return { query: null, empty: true };
    }

    query.tenant = explicitTenantId || { $in: matchingTenantIds };
  }

  // One search box: an invoice is found by its number or description, by the tenant (name, code, phone), or by its unit / property.
  const freeText = String(requestQuery?.search || "").trim();
  if (freeText) {
    const re = new RegExp(escapeRegExp(freeText), "i");
    const [tenantIds, unitIds] = await Promise.all([matchTenantIds(businessId, freeText), matchUnitIds(businessId, freeText)]);
    query.$and = [
      ...(Array.isArray(query.$and) ? query.$and : []),
      {
        $or: [
          { invoiceNumber: re },
          { description: re },
          ...(tenantIds.length ? [{ tenant: { $in: tenantIds } }] : []),
          ...(unitIds.length ? [{ unit: { $in: unitIds } }] : []),
        ],
      },
    ];
  }

  Object.assign(query, buildInvoiceDateRangeQuery({ fromDate, toDate }));

  return { query, empty: false };
};

const buildTenantInvoiceListPayload = ({
  items = [],
  paginate = false,
  page = 1,
  limit = 50,
  totalItems = 0,
  summary = {},
}) => {
  if (!paginate) {
    return items;
  }

  return {
    data: items,
    pagination: {
      page,
      limit,
      totalItems,
      totalPages: Math.max(1, Math.ceil(Number(totalItems || 0) / Math.max(1, Number(limit || 1)))),
    },
    summary,
  };
};

export const getTenantInvoicesList = async (req, res, next) => {
  try {
    const { business } = req.query;
    const includeSnapshots = ["1", "true", "yes"].includes(String(req.query?.includeSnapshots || "").trim().toLowerCase());
    const paginate = ["1", "true", "yes"].includes(String(req.query?.paginate || "").trim().toLowerCase()) || Boolean(req.query?.page || req.query?.limit);
    const page = normalizePositiveInteger(req.query?.page, 1, { min: 1, max: 100000 });
    const limit = normalizePositiveInteger(req.query?.limit, 50, { min: 1, max: 200 });
    const skip = (page - 1) * limit;
    const businessId = ensureBusinessAccess(req, resolveAuthorizedBusinessId(req, business));

    // independent lookups: ask for both at once
    const [{ query, empty }, foPropertyIds] = await Promise.all([
      buildTenantInvoiceListQuery({ businessId, requestQuery: req.query || {} }),
      getPropertyScope(req),
    ]);
    if (!empty && query && foPropertyIds !== null) {
      if (query.property) {
        const foSet = new Set(foPropertyIds.map(String));
        if (!foSet.has(String(query.property))) {
          return res.status(200).json(buildTenantInvoiceListPayload({
            items: [], paginate, page, limit, totalItems: 0,
            summary: { pageItemCount: 0, pageTotalAmount: 0, pagePendingAmount: 0 },
          }));
        }
      } else {
        query.property = { $in: foPropertyIds };
      }
    }

    if (empty || !query) {
      return res.status(200).json(
        buildTenantInvoiceListPayload({
          items: [],
          paginate,
          page,
          limit,
          totalItems: 0,
          summary: {
            pageItemCount: 0,
            pageTotalAmount: 0,
            pagePendingAmount: 0,
          },
        })
      );
    }

    const invoiceQuery = TenantInvoice.find(query)
      .sort(paginate ? { bookingDate: -1, invoiceDate: -1, createdAt: -1, _id: -1 } : { invoiceDate: 1, createdAt: 1 })
      .populate("tenant", "name tenantName firstName lastName")
      .populate("unit", "unitNumber name unitName")
      .populate("property", "propertyName name")
      .populate("chartAccount", "code name type")
      .lean();

    if (paginate) {
      invoiceQuery.skip(skip).limit(limit);
    } else {
      // Used by TenantDeposits.jsx (fetches the whole DEPOSIT_CHARGE set, paginates
      // client-side) — cap raised for safety margin since deposit-charge count scales
      // roughly 1:1 with historical tenancy count, the most likely of these capped/
      // non-paginated lookups to actually approach its limit over time.
      invoiceQuery.limit(10000);
    }

    const [invoices, totalItems] = await Promise.all([
      invoiceQuery,
      paginate ? TenantInvoice.countDocuments(query) : Promise.resolve(0),
    ]);

    const invoiceIds = invoices.map((invoice) => invoice._id);

    // Tenant ids for the snapshot batch: from the fetched invoices (existing behaviour) PLUS
    // whatever tenant the request was actually scoped to. A tenant whose only charge so far
    // is a standalone debit note (no regular TenantInvoice yet — e.g. a brand-new customer
    // whose first-ever charge is a one-off connection/setup fee) has zero adjustedInvoices,
    // so relying on adjustedInvoices alone skipped the snapshot computation entirely and that
    // debit note was never offered as an open item on Add Receipt.
    const queriedTenantIds = query.tenant
      ? (typeof query.tenant === "object" && Array.isArray(query.tenant.$in)
          ? query.tenant.$in.map((id) => normalizeEntityId(id)).filter(Boolean)
          : [normalizeEntityId(query.tenant)].filter(Boolean))
      : [];

    // The page's credit/debit notes, the tenants' balance snapshots and the last SMS/email dates
    // all only need the fetched invoices (ids / tenant ids) — fetch them in one parallel round.
    const needSnapshots = includeSnapshots && (invoices.length > 0 || queriedTenantIds.length > 0);
    const [notes, snapshotMap, lastSmsByInvoice] = await Promise.all([
      invoiceIds.length > 0
        ? TenantInvoiceNote.find({
            business: businessId,
            sourceInvoice: { $in: invoiceIds },
            status: { $nin: ["cancelled", "reversed"] },
          })
            .select("sourceInvoice noteType amount")
            .lean()
        : [],
      needSnapshots
        ? computeTenantInvoiceSnapshotsBatch({
            businessId,
            tenantIds: [...new Set([
              ...invoices.map((invoice) => normalizeEntityId(invoice?.tenant)).filter(Boolean),
              ...queriedTenantIds,
            ])],
          })
        : null,
      getLastSentByRecord({ businessId, contextTypes: ["invoice", "penalty_invoice"], recordIds: invoiceIds }),
    ]);

    const adjustedInvoices = attachNoteTotalsToInvoices(invoices, notes);

    let hydratedInvoices = adjustedInvoices;

    if (needSnapshots) {

      const snapshotByInvoiceId = new Map();
      const receiptApplicationsByInvoiceId = new Map();

      snapshotMap.forEach(({ invoiceSnapshots = [], receiptAllocations = [] }) => {
        invoiceSnapshots.forEach((snapshot) => {
          snapshotByInvoiceId.set(String(snapshot._id), snapshot);
        });

        receiptAllocations.forEach((receiptAllocation) => {
          const receiptId = String(receiptAllocation?.receiptId || "");
          const receiptNumber =
            receiptAllocation?.receiptNumber ||
            receiptAllocation?.referenceNumber ||
            "";
          const receiptDate = receiptAllocation?.paymentDate || null;
          const paymentType = receiptAllocation?.paymentType || "rent";
          const rows = Array.isArray(receiptAllocation?.rows) ? receiptAllocation.rows : [];

          rows.forEach((row) => {
            const invoiceId = String(row?.invoice || row?.invoiceId || "");
            const appliedAmount = round2(Number(row?.appliedAmount || 0));
            if (!invoiceId || appliedAmount <= 0) return;

            const current = receiptApplicationsByInvoiceId.get(invoiceId) || [];
            current.push({
              receiptId,
              receiptNumber,
              receiptDate,
              paymentType,
              appliedAmount,
              afterOutstanding: round2(Number(row?.afterOutstanding || 0)),
              chargeLabel:
                row?.description ||
                row?.utilityType ||
                row?.invoiceNumber ||
                "",
            });
            receiptApplicationsByInvoiceId.set(invoiceId, current);
          });
        });
      });

      hydratedInvoices = adjustedInvoices.map((invoice) => {
        const snapshot = snapshotByInvoiceId.get(String(invoice._id));
        if (!snapshot) return invoice;

        const receiptApplications = (receiptApplicationsByInvoiceId.get(String(invoice._id)) || [])
          .slice()
          .sort((a, b) => {
            const aTime = a?.receiptDate ? new Date(a.receiptDate).getTime() : 0;
            const bTime = b?.receiptDate ? new Date(b.receiptDate).getTime() : 0;
            return aTime - bTime;
          });

        return {
          ...invoice,
          appliedAmount: round2(Number(snapshot.applied || 0)),
          outstanding: round2(Number(snapshot.outstanding || 0)),
          remainingCreditableAmount: round2(Number(snapshot.remainingCreditableAmount || 0)),
          computedStatus: snapshot.computedStatus || invoice.status,
          receiptApplications,
        };
      });

      // Append outstanding debit notes as separate selectable items.
      // The snapshot engine (computeTenantInvoiceSnapshotsBatch) already computed their
      // outstanding balances — we just need to surface them here.
      const matchedInvoiceIds = new Set(adjustedInvoices.map((inv) => String(inv._id)));
      const requestedCategory = String(req.query?.category || "").toUpperCase();
      // Open debit notes are unpaid items: they belong only in lists of unpaid items. A Paid,
      // Reversed or Cancelled list must not show them, and an Overdue list only once they are overdue.
      const statusFilter = String(req.query?.status || "").trim();
      const appendOpenNotes = !statusFilter || ["ACTIVE", "Issued", "Overdue", "pending", "partially_paid"].includes(statusFilter);
      const noteDueBefore = statusFilter === "Overdue" ? (await getOverdueInvoiceMatch(businessId)).dueDate.$lt : null;
      const numberSearch = String(req.query?.invoiceNumber || req.query?.invoiceNo || "").trim();
      const numberRegex = numberSearch ? new RegExp(escapeRegExp(numberSearch), "i") : null;
      snapshotByInvoiceId.forEach((snap) => {
        if (!appendOpenNotes) return;
        if (matchedInvoiceIds.has(String(snap._id))) return; // already a regular invoice
        if (String(snap?.metadata?.noteType || "").toUpperCase() !== "DEBIT_NOTE") return;
        if (requestedCategory && String(snap?.category || "").toUpperCase() !== requestedCategory) return;
        if (numberRegex && !numberRegex.test(String(snap.invoiceNumber || ""))) return;
        if (noteDueBefore && !(snap.dueDate && new Date(snap.dueDate) < noteDueBefore)) return;
        const amt = round2(Math.abs(Number(snap.amount || 0)));
        const outstanding = round2(Number(snap.outstanding || 0));
        if (amt <= 0 || outstanding <= 0) return; // skip zero-amount or fully-paid notes
        const applied = round2(Math.max(0, amt - outstanding));
        if (statusFilter === "pending" && applied > 0.009) return;
        if (statusFilter === "partially_paid" && applied <= 0.009) return;
        hydratedInvoices.push({
          _id: snap._id,
          noteType: "DEBIT_NOTE",
          tenant: snap.tenant,
          amount: amt,
          adjustedAmount: amt,
          appliedAmount: applied,
          outstanding,
          computedStatus: applied > 0.009 ? "partially_paid" : "pending",
          status: "pending",
          category: "DEBIT_NOTE",
          invoiceNumber: snap.invoiceNumber || "",
          description: snap.description || "Debit Note",
          invoiceDate: snap.invoiceDate || null,
          dueDate: snap.dueDate || null,
          createdAt: snap.createdAt || null,
          metadata: snap.metadata || {},
          ledgerMode: "invoice_note",
          receiptApplications: (receiptApplicationsByInvoiceId.get(String(snap._id)) || [])
            .slice()
            .sort((a, b) => (a.receiptDate ? new Date(a.receiptDate).getTime() : 0) - (b.receiptDate ? new Date(b.receiptDate).getTime() : 0)),
        });
      });
    }

    const summary = {
      pageItemCount: hydratedInvoices.length,
      pageTotalAmount: round2(
        hydratedInvoices.reduce((sum, invoice) => sum + Number(invoice?.adjustedAmount ?? invoice?.amount ?? 0), 0)
      ),
      pagePendingAmount: round2(
        hydratedInvoices.reduce((sum, invoice) => {
          const normalizedStatus = String(invoice?.computedStatus || invoice?.status || "").toLowerCase();
          if (!["pending", "partially_paid"].includes(normalizedStatus)) return sum;
          return sum + Number(invoice?.outstanding ?? invoice?.adjustedAmount ?? invoice?.amount ?? 0);
        }, 0)
      ),
    };

    // Debit-note rows appended from the snapshots weren't in the first SMS lookup — fetch theirs too
    // (only happens on open-item requests, e.g. Add Receipt).
    const fetchedIds = new Set(invoiceIds.map(String));
    const extraIds = hydratedInvoices.map((invoice) => invoice._id).filter((id) => !fetchedIds.has(String(id)));
    if (extraIds.length > 0) {
      const extraSms = await getLastSentByRecord({ businessId, contextTypes: ["invoice", "penalty_invoice"], recordIds: extraIds });
      extraSms.forEach((value, key) => lastSmsByInvoice.set(key, value));
    }
    const itemsWithSms = hydratedInvoices.map((invoice) => ({ ...invoice, lastSmsAt: lastSmsByInvoice.get(String(invoice._id))?.sms || null, lastEmailAt: lastSmsByInvoice.get(String(invoice._id))?.email || null }));

    return res.status(200).json(
      buildTenantInvoiceListPayload({
        items: itemsWithSms,
        paginate,
        page,
        limit,
        totalItems: paginate ? totalItems : hydratedInvoices.length,
        summary,
      })
    );
  } catch (err) {
    return next(err);
  }
};

// GET /tenant-invoices/:id — one invoice with the same hydrated fields the list returns
// (outstanding, appliedAmount, computedStatus, receiptApplications). Delegates to the list
// pipeline scoped to this invoice's tenant so the numbers can never drift from the list, and
// so business / field-officer scoping is enforced by the same code.
export const getTenantInvoiceById = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) return next(createError(400, "Invalid invoice id."));

    const businessId = ensureBusinessAccess(req, resolveAuthorizedBusinessId(req, req.query?.business));
    const base = await TenantInvoice.findOne({ _id: id, business: businessId })
      .select("tenant invoiceNumber")
      .lean();
    // Debit notes are listed alongside invoices (open items) but live in TenantInvoiceNote: an app
    // opening one by id used to get "Invoice not found".
    const note = base ? null : await TenantInvoiceNote.findOne({ _id: id, business: businessId, noteType: "DEBIT_NOTE" })
      .populate("tenant", "name tenantName firstName lastName")
      .populate("unit", "unitNumber name unitName")
      .populate("property", "propertyName name")
      .lean();
    if (!base && !note) return next(createError(404, "Invoice not found."));

    let captured = null;
    const innerRes = {
      status() { return this; },
      json(payload) { captured = payload; return this; },
    };
    // Express 5 exposes req.query as a getter without a setter, so shadow it on a child object.
    const innerReq = Object.create(req);
    Object.defineProperty(innerReq, "query", {
      value: {
        business: String(businessId),
        tenant: String(base ? base.tenant : note.tenant?._id || note.tenant),
        // a debit note is not matched by invoice number: it is appended from the tenant's open items
        ...(base ? { invoiceNumber: base.invoiceNumber } : {}),
        includeSnapshots: "1",
        // a reversed/cancelled invoice must still open (and show as reversed), not "not found"
        includeCancelled: "true",
      },
    });
    await getTenantInvoicesList(innerReq, innerRes, next);
    if (captured === null) return undefined; // the list already called next(err)

    const rows = Array.isArray(captured) ? captured : captured?.data || [];
    const invoice = rows.find((row) => String(row?._id) === String(id));
    if (invoice) return res.status(200).json(invoice);
    if (!note) return next(createError(404, "Invoice not found."));
    // A note with charge lines is listed line by line, unpaid lines only: what is still listed is what
    // is still owed. A settled or reversed note has nothing listed.
    const noteOwed = rows
      .filter((row) => String(row?.metadata?.noteId || "") === String(id))
      .reduce((sum, row) => sum + Number(row.outstanding || 0), 0);
    return res.status(200).json({
      _id: note._id,
      noteType: "DEBIT_NOTE",
      category: "DEBIT_NOTE",
      invoiceNumber: note.noteNumber || "",
      status: note.status,
      amount: round2(Number(note.amount || 0)),
      adjustedAmount: round2(Number(note.amount || 0)),
      outstanding: round2(noteOwed),
      description: note.description || "Debit Note",
      invoiceDate: note.noteDate || note.createdAt || null,
      bookingDate: note.bookingDate || null,
      dueDate: note.noteDate || null,
      tenant: note.tenant,
      unit: note.unit,
      property: note.property,
      metadata: note.metadata || {},
      ledgerMode: "invoice_note",
    });
  } catch (err) {
    return next(err);
  }
};

// ── Standalone debit note tags ──────────────────────────────────────────────────────────────
// The charge-type tags a standalone debit line may carry. Only these known keys are kept, and the
// billItemKey must make sense for the line's category, so nothing can be relabelled into someone
// else's money by a crafted request.
const DEBIT_LINE_META_KEYS = ["billItemKey", "billItemLabel", "utilityType", "statementUtilityType", "rentPeriod", "rentMonth"];
const BILL_ITEM_CATEGORY = {
  lease_fee: "OTHER_CHARGE",
  lease_agreement_fee: "OTHER_CHARGE",
  other_charge: "OTHER_CHARGE",
  late_payment: "LATE_PENALTY_CHARGE",
  deposit: "DEPOSIT_CHARGE",
  service_charge: "RENT_CHARGE",
};
const sanitizeDebitLineMetadata = (raw, category) => {
  const meta = {};
  if (!raw || typeof raw !== "object") return meta;
  DEBIT_LINE_META_KEYS.forEach((key) => {
    if (raw[key] !== undefined && raw[key] !== null && String(raw[key]).trim()) meta[key] = String(raw[key]).trim().slice(0, 120);
  });
  const bik = String(meta.billItemKey || "").toLowerCase();
  const expected = bik.startsWith("utility:") ? "UTILITY_CHARGE" : bik.startsWith("rent:") ? "RENT_CHARGE" : BILL_ITEM_CATEGORY[bik];
  if (bik && expected && expected !== category) {
    // a key that doesn't fit the category is ignored rather than trusted
    delete meta.billItemKey;
    delete meta.billItemLabel;
  }
  if (meta.billItemKey) meta.billItemKey = meta.billItemKey.toLowerCase();
  return meta;
};

// Whether a standalone debit note is landlord money comes from its charge type — never a blanket
// "true" (which used to put lease fees and other charges on the landlord statement).
const buildStandaloneDebitNoteMetadata = (meta = {}, category = "") => {
  const bik = String(meta.billItemKey || "").toLowerCase();
  const out = { noteSourceMode: "standalone", standaloneDebitNote: true, includeInCategoryTotals: true, ...meta };
  if (bik === "lease_fee" || bik === "lease_agreement_fee" || bik === "other_charge" || (!bik && category === "OTHER_CHARGE")) {
    out.includeInLandlordStatement = false;   // manager income (lease fee follows the company's lease-fee rule elsewhere)
    out.includeInCategoryTotals = false;
  } else if (bik === "late_payment" || category === "LATE_PENALTY_CHARGE") {
    // left unset: the statement follows the company's late-penalty rule
  } else {
    out.includeInLandlordStatement = true;    // rent, service charge, utilities, deposits
  }
  return out;
};

const createMultiLineNote = async (req, res, next) => {
  try {
    const scopedBusinessId = resolveAuthorizedBusinessId(req);
    const noteType = String(req.body.noteType || "").toUpperCase() === "CREDIT_NOTE" ? "CREDIT_NOTE" : "DEBIT_NOTE";
    const requestedTenantId = req.body.tenantId || req.body.tenant || null;
    const requestedPropertyId = req.body.propertyId || req.body.property || null;
    if (!isValidObjectId(requestedTenantId)) return next(createError(400, "A valid tenant is required."));
    if (!isValidObjectId(requestedPropertyId)) return next(createError(400, "A valid property is required."));

    const [tenant, property] = await Promise.all([
      Tenant.findOne({ _id: requestedTenantId, ...(scopedBusinessId ? { business: scopedBusinessId } : {}) }).lean(),
      Property.findOne({ _id: requestedPropertyId, ...(scopedBusinessId ? { business: scopedBusinessId } : {}) }).lean(),
    ]);
    if (!tenant) return next(createError(404, "Tenant not found."));
    if (!property) return next(createError(404, "Property not found."));

    const resolvedBusinessId = tenant.business || property.business || scopedBusinessId;
    const resolvedUnitId = tenant.unit || req.body.unitId || req.body.unit || null;
    if (!isValidObjectId(resolvedUnitId)) return next(createError(400, "A valid unit could not be resolved for this tenant."));

    const unit = await Unit.findOne({ _id: resolvedUnitId, ...(resolvedBusinessId ? { business: resolvedBusinessId } : {}) }).lean();
    if (!unit) return next(createError(404, "Tenant unit not found."));

    const resolvedLandlordId = resolvePrimaryLandlordId({ sourceInvoice: null, property, tenant });
    if (!isValidObjectId(resolvedLandlordId)) {
      return next(createError(400, "This property has no valid landlord linked. Open the property, add/select a landlord, mark one as primary, then save the debit note again."));
    }

    let actorUserId;
    try {
      actorUserId = await resolveActorUserId({ req, business: resolvedBusinessId, bodyCreatedBy: req.body.createdBy || tenant.createdBy });
    } catch (actorError) {
      return next(createError(400, actorError.message));
    }

    const creditInvoices = new Map();
    const snapshotsByInvoice = new Map();
    if (noteType === "CREDIT_NOTE") {
      const invoiceIds = req.body.lines.map((line) => String(line?.sourceInvoice || "")).filter((id) => isValidObjectId(id));
      const invoices = await TenantInvoice.find({
        _id: { $in: invoiceIds },
        business: resolvedBusinessId,
        tenant: requestedTenantId,
        postingStatus: "posted",
        status: { $nin: ["cancelled", "reversed"] },
      }).lean();
      invoices.forEach((invoice) => creditInvoices.set(String(invoice._id), invoice));
      const { invoiceSnapshots } = await computeTenantInvoiceSnapshots({ businessId: resolvedBusinessId, tenantId: requestedTenantId });
      invoiceSnapshots.forEach((snapshot) => snapshotsByInvoice.set(String(snapshot._id), snapshot));
    }

    const creditUsed = new Map();
    const lines = [];
    for (const raw of req.body.lines) {
      const amount = Math.abs(Number(raw?.amount || 0));
      if (amount <= 0) return next(createError(400, "Each note line needs a positive amount."));

      let category = String(raw?.category || "").toUpperCase();
      let sourceInvoiceId = null;
      let chartAccountValue = raw?.chartAccountId || raw?.chartAccount || null;

      if (noteType === "CREDIT_NOTE") {
        const invoiceId = String(raw?.sourceInvoice || "");
        const invoice = creditInvoices.get(invoiceId);
        if (!invoice) return next(createError(400, "Each credit line needs an open invoice for this tenant."));

        const snapshot = snapshotsByInvoice.get(invoiceId);
        const status = String(snapshot?.computedStatus || invoice.status || "").toLowerCase();
        if (!["pending", "partially_paid"].includes(status)) {
          return next(createError(400, `Invoice ${invoice.invoiceNumber} is not open for credit.`));
        }

        const used = round2((creditUsed.get(invoiceId) || 0) + amount);
        const remaining = round2(Number(snapshot?.remainingCreditableAmount || 0));
        if (used > remaining + 0.005) {
          return next(createError(400, `Credit for ${invoice.invoiceNumber} exceeds its remaining creditable amount of ${remaining}.`));
        }
        creditUsed.set(invoiceId, used);

        sourceInvoiceId = invoice._id;
        category = invoice.category;
        chartAccountValue = invoice.chartAccount;
      }

      if (!TENANT_INVOICE_CATEGORIES.includes(category)) {
        return next(createError(400, "Invalid charge type on a note line."));
      }

      // the charge type's own tags (lease fee, other charge, late payment, which utility / rent month);
      // a company charge type (service charge, parking...) takes its behaviour from Settings
      let lineMeta = noteType === "DEBIT_NOTE" ? sanitizeDebitLineMetadata(raw?.metadata, category) : {};
      const lineChargeType = noteType === "DEBIT_NOTE"
        ? await resolveChargeTypeForRequest({ businessId: resolvedBusinessId, category, metadata: lineMeta })
        : null;
      if (lineChargeType) {
        lineMeta = buildChargeTypeMetadata(lineChargeType, lineMeta);
        if (!chartAccountValue && lineChargeType.incomeAccount) chartAccountValue = String(lineChargeType.incomeAccount);
      }

      let chartAccount;
      try {
        chartAccount = await resolveInvoiceIncomeAccount({ businessId: resolvedBusinessId, category, chartAccountValue });
      } catch (accountError) {
        accountError.statusCode = accountError.statusCode || 400;
        throw accountError;
      }
      lines.push({
        category,
        description: String(raw?.description || "").trim(),
        amount,
        sourceInvoice: sourceInvoiceId,
        chartAccount: chartAccount._id,
        meta: lineMeta,
      });
    }

    // One note per charge type: every statement, report and receipt allocation treats a note as a
    // single charge, so a debit with (say) water + a lease fee becomes two notes, each tagged right.
    const groups = [];
    if (noteType === "DEBIT_NOTE") {
      const byKey = new Map();
      lines.forEach((line) => {
        const key = `${line.category}|${line.meta?.billItemKey || ""}`;
        if (!byKey.has(key)) { byKey.set(key, []); groups.push(byKey.get(key)); }
        byKey.get(key).push(line);
      });
    } else {
      groups.push(lines);
    }

    const createdNotes = [];
    for (let gi = 0; gi < groups.length; gi += 1) {
      const groupLines = groups[gi];
      const groupMeta = groupLines[0].meta || {};
      const total = round2(groupLines.reduce((sum, line) => sum + line.amount, 0));
      const noteNumber = await resolveNoteNumber(resolvedBusinessId, noteType, gi === 0 ? req.body.noteNumber : undefined);
      const duplicate = await TenantInvoiceNote.findOne({
        business: resolvedBusinessId,
        noteNumber: { $regex: `^${escapeRegExp(noteNumber)}$`, $options: "i" },
      }).lean();
      if (duplicate) return next(createError(409, "Note number already exists for this business."));

      const note = await TenantInvoiceNote.create({
        business: resolvedBusinessId,
        property: requestedPropertyId,
        landlord: resolvedLandlordId,
        tenant: requestedTenantId,
        unit: resolvedUnitId,
        sourceInvoice: null,
        noteNumber,
        noteType,
        category: groupLines[0].category,
        amount: total,
        lines: groupLines.map(({ meta, ...line }) => line),
        description: String(req.body.description || "").trim()
          || (groupLines.length === 1 && groupLines[0].description)
          || `${noteType === "CREDIT_NOTE" ? "Credit" : "Debit"} Note — ${noteNumber}`,
        noteDate: normalizeDate(req.body.noteDate || new Date()),
        status: "posted",
        createdBy: actorUserId,
        chartAccount: groupLines[0].chartAccount,
        ledgerEntries: [],
        postingStatus: "unposted",
        postingError: null,
        metadata: noteType === "CREDIT_NOTE"
          ? { noteSourceMode: "invoice", multiInvoiceCredit: true }
          : isChargeTypeKey(groupMeta.billItemKey)
          ? { noteSourceMode: "standalone", standaloneDebitNote: true, ...groupMeta }
          : buildStandaloneDebitNoteMetadata(groupMeta, groupLines[0].category),
      });

      const posting = await postInvoiceNoteJournal({
        note,
        createdBy: actorUserId,
        sourceInvoice: null,
        postingAccount: { _id: groupLines[0].chartAccount },
      });

      note.journalGroupId = posting.journalGroupId;
      note.ledgerEntries = posting.entries.map((entry) => entry._id);
      note.postingStatus = "posted";
      note.postingError = null;
      await note.save();

      await aggregateChartOfAccountBalances(
        note.business,
        posting.entries.map((entry) => entry.accountId)
      );
      createdNotes.push(note);
    }

    await recomputeTenantFinancialState({ businessId: resolvedBusinessId, tenantId: requestedTenantId });

    const populatedNotes = await TenantInvoiceNote.find({ _id: { $in: createdNotes.map((n) => n._id) } })
      .populate("chartAccount", "code name type")
      .populate("ledgerEntries")
      .populate("createdBy", "surname otherNames email profile")
      .lean();
    const rows = createdNotes.map((n) => buildNoteStatementRow(populatedNotes.find((p) => String(p._id) === String(n._id))));
    if (rows.length > 1) {
      return res.status(201).json({ ...rows[0], notes: rows, message: `Created ${rows.length} notes, one per charge type: ${rows.map((r) => r.noteNumber || r.transactionCode || "").filter(Boolean).join(", ")}` });
    }
    return res.status(201).json(rows[0]);
  } catch (error) {
    if (error?.code === 11000) {
      return next(createError(409, "Note number already exists for this business. Please retry so a new number can be reserved safely."));
    }
    return next(error);
  }
};

export const createTenantInvoiceNote = async (req, res, next) => {
  if (Array.isArray(req.body?.lines) && req.body.lines.length) {
    return createMultiLineNote(req, res, next);
  }
  try {
    const noteType = String(req.body.noteType || "").toUpperCase();
    if (!TENANT_NOTE_TYPES.includes(noteType)) {
      return next(createError(400, "Invalid note type."));
    }

    const scopedBusinessId = resolveAuthorizedBusinessId(req);
    const requestedMetadata =
      req.body.metadata && typeof req.body.metadata === "object" ? req.body.metadata : {};
    let sourceInvoiceId =
      req.body.sourceInvoiceId || req.body.sourceInvoice || req.body.anchorSourceInvoiceId || null;

    const requestedNoteSourceMode = String(
      req.body.noteSourceMode || requestedMetadata?.noteSourceMode || ""
    ).trim().toLowerCase();
    const shouldAutoAnchorDebitNote =
      noteType === "DEBIT_NOTE" &&
      !isValidObjectId(sourceInvoiceId) &&
      (req.body.allowAutoAnchor === true || requestedNoteSourceMode === "invoice");

    if (shouldAutoAnchorDebitNote) {
      const requestedTenantId = req.body.tenantId || req.body.tenant || null;
      const requestedPropertyId = req.body.propertyId || req.body.property || null;
      const requestedCategory = String(req.body.category || "").toUpperCase();
      const requestedBillItemKey = String(requestedMetadata?.billItemKey || "").trim();
      const requestedUtilityType = String(
        requestedMetadata?.utilityType ||
          requestedMetadata?.meterUtilityType ||
          requestedMetadata?.statementUtilityType ||
          ""
      )
        .trim()
        .toLowerCase();

      if (isValidObjectId(requestedTenantId) && TENANT_INVOICE_CATEGORIES.includes(requestedCategory)) {
        const anchorQuery = {
          tenant: requestedTenantId,
          category: requestedCategory,
          postingStatus: "posted",
          status: { $nin: ["cancelled", "reversed"] },
          ...(scopedBusinessId ? { business: scopedBusinessId } : {}),
          ...(isValidObjectId(requestedPropertyId) ? { property: requestedPropertyId } : {}),
        };

        const anchorCandidates = await TenantInvoice.find(anchorQuery)
          .sort({ invoiceDate: -1, createdAt: -1, _id: -1 })
          .limit(100)
          .lean();

        const matchedAnchor = anchorCandidates.find((invoice) => {
          const metadata = invoice?.metadata || {};
          const invoiceBillItemKey = String(metadata?.billItemKey || "").trim();
          const invoiceUtilityType = String(
            metadata?.utilityType || metadata?.meterUtilityType || metadata?.statementUtilityType || ""
          )
            .trim()
            .toLowerCase();

          if (requestedBillItemKey) {
            return invoiceBillItemKey === requestedBillItemKey;
          }

          if (requestedUtilityType) {
            return invoiceUtilityType === requestedUtilityType;
          }

          return true;
        });

        sourceInvoiceId = matchedAnchor?._id || null;
      }
    }

    const isInvoiceLinked = isValidObjectId(sourceInvoiceId);
    if (!isInvoiceLinked && noteType === "CREDIT_NOTE") {
      return next(createError(400, "A valid source invoice is required for a credit note."));
    }

    let sourceInvoice = null;
    if (isInvoiceLinked) {
      sourceInvoice = await TenantInvoice.findOne({
        _id: sourceInvoiceId,
        ...(scopedBusinessId ? { business: scopedBusinessId } : {}),
      }).lean();

      if (!sourceInvoice) {
        return next(createError(404, "Source invoice not found."));
      }

      if (String(sourceInvoice.postingStatus || "") !== "posted") {
        return next(createError(400, "Notes can only be created against posted invoices."));
      }

      if (["cancelled", "reversed"].includes(String(sourceInvoice.status || "").toLowerCase())) {
        return next(createError(400, "Source invoice is not active."));
      }
    }

    const requestedTenantId = req.body.tenantId || req.body.tenant || sourceInvoice?.tenant || null;
    const requestedPropertyId = req.body.propertyId || req.body.property || sourceInvoice?.property || null;

    if (!isValidObjectId(requestedTenantId)) {
      return next(createError(400, "A valid tenant is required."));
    }

    if (!isValidObjectId(requestedPropertyId)) {
      return next(createError(400, "A valid property is required."));
    }

    const [tenant, property] = await Promise.all([
      Tenant.findOne({ _id: requestedTenantId, ...(scopedBusinessId ? { business: scopedBusinessId } : {}) }).lean(),
      Property.findOne({ _id: requestedPropertyId, ...(scopedBusinessId ? { business: scopedBusinessId } : {}) }).lean(),
    ]);

    if (!tenant) {
      return next(createError(404, "Tenant not found."));
    }

    if (!property) {
      return next(createError(404, "Property not found."));
    }

    const resolvedBusinessId = sourceInvoice?.business || tenant.business || property.business || scopedBusinessId;
    const resolvedUnitId = sourceInvoice?.unit || tenant.unit || req.body.unitId || req.body.unit || null;

    if (!isValidObjectId(resolvedUnitId)) {
      return next(createError(400, "A valid unit could not be resolved for this tenant."));
    }

    const unit = await Unit.findOne({
      _id: resolvedUnitId,
      ...(resolvedBusinessId ? { business: resolvedBusinessId } : {}),
    }).lean();

    if (!unit) {
      return next(createError(404, "Tenant unit not found."));
    }

    const resolvedLandlordId = resolvePrimaryLandlordId({ sourceInvoice, property, tenant });
    if (!isValidObjectId(resolvedLandlordId)) {
      return next(createError(400, "This property has no valid landlord linked. Open the property, add/select a landlord, mark one as primary, then save the debit note again."));
    }

    let actorUserId;
    try {
      actorUserId = await resolveActorUserId({
        req,
        business: resolvedBusinessId,
        bodyCreatedBy: req.body.createdBy || sourceInvoice?.createdBy || tenant.createdBy,
      });
    } catch (actorError) {
      return next(createError(400, actorError.message));
    }

    const noteDate = normalizeDate(req.body.noteDate || req.body.invoiceDate || new Date());
    const amount = Math.abs(Number(req.body.amount || 0));
    if (amount <= 0) {
      return next(createError(400, "Amount must be positive."));
    }

    const requestedCategory = String(req.body.category || sourceInvoice?.category || "").toUpperCase();
    if (!TENANT_INVOICE_CATEGORIES.includes(requestedCategory)) {
      return next(createError(400, "Invalid charge type/category."));
    }

    let sourceSnapshot = null;
    if (sourceInvoice) {
      const { invoiceSnapshots } = await computeTenantInvoiceSnapshots({
        businessId: sourceInvoice.business,
        tenantId: sourceInvoice.tenant,
      });
      sourceSnapshot = invoiceSnapshots.find(
        (snapshot) => String(snapshot._id) === String(sourceInvoice._id)
      );

      if (!sourceSnapshot) {
        return next(createError(400, "Source invoice snapshot could not be resolved."));
      }
    }

    if (noteType === "CREDIT_NOTE") {
      const isOpen = ["pending", "partially_paid"].includes(
        String(sourceSnapshot?.computedStatus || sourceInvoice?.status || "").toLowerCase()
      );
      if (!isOpen) {
        return next(createError(400, "Credit notes can only be created against open invoices."));
      }

      const remainingCreditableAmount = round2(
        Number(sourceSnapshot?.remainingCreditableAmount || 0)
      );
      if (remainingCreditableAmount <= 0) {
        return next(createError(400, "This invoice has no remaining creditable amount."));
      }

      if (amount > remainingCreditableAmount) {
        return next(createError(400, `Credit amount cannot exceed remaining creditable amount of ${remainingCreditableAmount}.`));
      }
    }

    // A standalone debit note for a company charge type takes its behaviour from Settings
    const standaloneChargeType = !sourceInvoice && noteType === "DEBIT_NOTE"
      ? await resolveChargeTypeForRequest({ businessId: resolvedBusinessId, category: requestedCategory, metadata: requestedMetadata })
      : null;
    if (standaloneChargeType) Object.assign(requestedMetadata, buildChargeTypeMetadata(standaloneChargeType, requestedMetadata));

    let postingAccount;
    try {
      postingAccount = await resolveInvoiceIncomeAccount({
        businessId: resolvedBusinessId,
        category: requestedCategory,
        chartAccountValue:
          req.body.chartAccountId ||
          req.body.chartAccount ||
          req.body.chartAccountCode ||
          req.body.accountCode ||
          req.body.account ||
          sourceInvoice?.chartAccount ||
          (standaloneChargeType?.incomeAccount ? String(standaloneChargeType.incomeAccount) : null),
      });
    } catch (accountError) {
      accountError.statusCode = accountError.statusCode || 400;
      throw accountError;
    }

    const noteNumber = await resolveNoteNumber(resolvedBusinessId, noteType, req.body.noteNumber);
    const duplicate = await TenantInvoiceNote.findOne({
      business: resolvedBusinessId,
      noteNumber: { $regex: `^${escapeRegExp(noteNumber)}$`, $options: "i" },
    }).lean();

    if (duplicate) {
      return next(createError(409, "Note number already exists for this business."));
    }

    const noteMetadata = sourceInvoice
      ? buildInheritedInvoiceNoteMetadata({
          sourceInvoice,
          incomingMetadata: {
            ...requestedMetadata,
            noteSourceMode: "invoice",
          },
        })
      : {
          ...requestedMetadata,
          noteSourceMode: "standalone",
          standaloneDebitNote: noteType === "DEBIT_NOTE",
          includeInLandlordStatement:
            typeof requestedMetadata?.includeInLandlordStatement === "boolean"
              ? requestedMetadata.includeInLandlordStatement
              : true,
          includeInCategoryTotals:
            typeof requestedMetadata?.includeInCategoryTotals === "boolean"
              ? requestedMetadata.includeInCategoryTotals
              : true,
        };

    const note = await TenantInvoiceNote.create({
      business: resolvedBusinessId,
      property: requestedPropertyId,
      landlord: resolvedLandlordId,
      tenant: requestedTenantId,
      unit: resolvedUnitId,
      sourceInvoice: sourceInvoice?._id || null,
      noteNumber,
      noteType,
      category: requestedCategory,
      amount,
      description: (() => {
        if (req.body.description) return req.body.description;
        const noteLabel = noteType === "CREDIT_NOTE" ? "Credit Note" : "Debit Note";
        if (sourceInvoice) return `${noteLabel} — ${sourceInvoice.invoiceNumber}`;
        const rawLabel = String(requestedMetadata?.billItemLabel || requestedMetadata?.billItemKey || "").replace(/_/g, " ").trim();
        const chargeLabel = rawLabel ? rawLabel.replace(/\b\w/g, (c) => c.toUpperCase()) : "";
        return chargeLabel ? `${chargeLabel} ${noteLabel} — ${noteNumber}` : `${noteLabel} — ${noteNumber}`;
      })(),
      noteDate,
      status: "posted",
      createdBy: actorUserId,
      chartAccount: postingAccount._id,
      ledgerEntries: [],
      postingStatus: "unposted",
      postingError: null,
      metadata: noteMetadata,
    });

    const posting = await postInvoiceNoteJournal({
      note,
      createdBy: actorUserId,
      sourceInvoice,
      postingAccount,
    });

    note.journalGroupId = posting.journalGroupId;
    note.ledgerEntries = posting.entries.map((entry) => entry._id);
    note.postingStatus = "posted";
    note.postingError = null;
    await note.save();

    await aggregateChartOfAccountBalances(
      note.business,
      posting.entries.map((entry) => entry.accountId)
    );

    await recomputeTenantFinancialState({
      businessId: note.business,
      tenantId: note.tenant,
    });

    const populated = await TenantInvoiceNote.findById(note._id)
      .populate("chartAccount", "code name type")
      .populate("ledgerEntries")
      .populate("createdBy", "surname otherNames email profile")
      .populate("sourceInvoice", "invoiceNumber amount category invoiceDate dueDate status")
      .lean();

    return res.status(201).json(buildNoteStatementRow(populated));
  } catch (error) {
    if (error?.code === 11000) {
      return next(createError(409, "Note number already exists for this business. Please retry so a new number can be reserved safely."));
    }
    return next(error);
  }
};

export const reverseTenantInvoiceNote = async (req, res, next) => {
  try {
    const noteId = req.params?.id;
    if (!isValidObjectId(noteId)) {
      return next(createError(400, "A valid tenant invoice note id is required."));
    }

    const scopedBusinessId = resolveAuthorizedBusinessId(req);
    const note = await TenantInvoiceNote.findOne({
      _id: noteId,
      ...(scopedBusinessId ? { business: scopedBusinessId } : {}),
    });

    if (!note) {
      return next(createError(404, "Invoice note not found."));
    }

    const normalizedNoteType = String(note.noteType || "").toUpperCase();

    if (!["CREDIT_NOTE", "DEBIT_NOTE"].includes(normalizedNoteType)) {
      return next(createError(400, "Only debit and credit notes can be reversed from this workspace."));
    }

    if (["cancelled", "reversed"].includes(String(note.status || "").toLowerCase())) {
      return next(createError(400, "This debit note is already inactive."));
    }

    const sourceInvoiceId = String(note.sourceInvoice || "");
    let sourceInvoice = null;

    if (isValidObjectId(sourceInvoiceId)) {
      sourceInvoice = await TenantInvoice.findOne({
        _id: sourceInvoiceId,
        business: note.business,
      }).lean();

      if (!sourceInvoice) {
        return next(createError(404, "Source invoice not found for this debit note."));
      }
    }

    let actorUserId;
    try {
      actorUserId = await resolveActorUserId({
        req,
        business: note.business,
        bodyCreatedBy: req.body?.createdBy || note.createdBy,
      });
    } catch (actorError) {
      return next(createError(400, actorError.message));
    }

    const ledgerEntryIds = Array.isArray(note.ledgerEntries) ? note.ledgerEntries.map((entry) => String(entry)) : [];
    const originalEntries = ledgerEntryIds.length
      ? await FinancialLedgerEntry.find({ _id: { $in: ledgerEntryIds } }).lean().select("_id accountId status reversedByEntry transactionDate")
      : [];

    const reversalReason = req.body?.reason || `Reversal of ${normalizedNoteType === "CREDIT_NOTE" ? "credit" : "debit"} note ${note.noteNumber}`;
    const noteVoidDate = await resolveDocumentVoidDate({ businessId: note.business, entries: originalEntries, taxAmount: note?.taxSnapshot?.taxAmount });
    for (const entry of originalEntries.filter((e) => e?.status !== "reversed" && !e?.reversedByEntry)) {
      await postReversal({ entryId: entry._id, userId: actorUserId, reason: reversalReason, reversalDate: noteVoidDate });
    }

    note.status = "reversed";
    note.postingStatus = "reversed";
    note.postingError = null;
    // Same stale-snapshot risk as deleteTenantInvoice's outstanding reset above.
    note.outstanding = 0;
    note.metadata = {
      ...(note.metadata || {}),
      reversalReason: req.body?.reason || `${normalizedNoteType === "CREDIT_NOTE" ? "Credit" : "Debit"} note reversed from notes workspace`,
      reversedAt: new Date(),
      reversedBy: actorUserId,
    };
    await note.save();

    const touchedAccountIds = Array.from(
      new Set(
        originalEntries
          .map((entry) => String(entry?.accountId || ""))
          .filter(Boolean)
      )
    );

    if (touchedAccountIds.length) {
      await aggregateChartOfAccountBalances(note.business, touchedAccountIds);
    }

    await recomputeTenantFinancialState({
      businessId: note.business,
      tenantId: note.tenant,
    });

    const populated = await TenantInvoiceNote.findById(note._id)
      .populate("chartAccount", "code name type")
      .populate("ledgerEntries")
      .populate("createdBy", "surname otherNames email profile")
      .populate("sourceInvoice", "invoiceNumber amount category invoiceDate dueDate status")
      .populate("tenant", "name tenantCode")
      .populate("property", "propertyName propertyCode")
      .populate("unit", "unitNumber")
      .lean();

    return res.status(200).json({
      message: `${normalizedNoteType === "CREDIT_NOTE" ? "Credit" : "Debit"} note reversed successfully.`,
      note: buildNoteStatementRow(populated),
    });
  } catch (error) {
    return next(error);
  }
};

export const createTenantInvoiceRecord = async ({ req, payload, options = {} }) => {
  const {
    skipEnsureSystemAccounts = false,
    deferPostProcessing = false,
    actorUserId: preResolvedActorUserId = null,
    batchContext = null,
    // Only honoured for meter bills: "Bill now" on a reading whose billing period hasn't started
    // yet is dated the period start (meterReadings.js, needs meterReadings.billEarly).
    allowFutureInvoiceDate = false,
  } = options || {};
  const {
    business,
    property,
    landlord,
    tenant,
    unit,
    invoiceNumber,
    category,
    amount,
    description,
    invoiceDate,
    bookingDate,
    dueDate,
    createdBy,
    chartAccountId,
    metadata,
    idempotencyKey,
  } = payload || {};

  if (!business || !property || !tenant || !unit || !category || !invoiceDate || !dueDate) {
    const error = new Error("Missing required invoice fields.");
    error.statusCode = 400;
    throw error;
  }

  const businessId = ensureBusinessAccess(req, resolveAuthorizedBusinessId(req, business));

  if (!TENANT_INVOICE_CATEGORIES.includes(String(category || "").toUpperCase())) {
    const error = new Error("Invalid invoice category.");
    error.statusCode = 400;
    throw error;
  }

  if (Number(amount) <= 0) {
    const error = new Error("Amount must be positive.");
    error.statusCode = 400;
    throw error;
  }

  const requestedInvoiceDate = normalizeDate(invoiceDate);
  const requestedBookingDate = resolveRequestedBookingDate(bookingDate, requestedInvoiceDate);
  const { defaultDueDay } = await getInvoiceDueDateSettings(businessId);
  const recurringDates = resolveRecurringBillingDates({
    category,
    invoiceDate: requestedInvoiceDate,
    dueDate,
    metadata: metadata && typeof metadata === "object" ? metadata : {},
    defaultDueDay,
  });
  const normalizedInvoiceDate = recurringDates.invoiceDate;
  const normalizedBookingDate = requestedBookingDate || normalizedInvoiceDate;
  let normalizedDueDate = recurringDates.dueDate;

  if (normalizedDueDate < normalizedInvoiceDate) {
    normalizedDueDate = normalizedInvoiceDate;
  }

  // A meter bill is one reading's consumption: its duplicate guard is "this reading is already
  // billed", not the monthly rent/utility period guard (a January reading taken on 31 Dec must not
  // collide with December's water bill). Its period comes from the reading's billingPeriod.
  const meterBill = getMeterBillInfo({ category, metadata });

  if (
    !(allowFutureInvoiceDate && meterBill) &&
    (isFutureInvoiceDate(normalizedInvoiceDate) || isFutureInvoiceDate(normalizedBookingDate))
  ) {
    const error = new Error("Future invoicing is disabled. Use the current date or an earlier billing period.");
    error.statusCode = 400;
    throw error;
  }

  if (!skipEnsureSystemAccounts) {
    await ensureSystemChartOfAccounts(businessId);
  }

  const normalizedCategory = String(category).toUpperCase();
  let normalizedMetadata = metadata && typeof metadata === "object" ? metadata : {};
  let normalizedIdempotencyKey = String(idempotencyKey || "").trim();

  // A company charge type (service charge, parking...): owner, statement, penalty, tax and income
  // account come from Settings → Charge Types, never from the request (chargeTypeService.js).
  const chargeType = await resolveChargeTypeForRequest({ businessId, category: normalizedCategory, metadata: normalizedMetadata });
  const chargeTypeTax = chargeType ? chargeTypeTaxPayload(chargeType) : {};
  if (chargeType) {
    normalizedMetadata = buildChargeTypeMetadata(chargeType, normalizedMetadata);
    // One charge of a type per tenant, unit and billing period when it is booked as a recurring
    // charge — the same key auto billing uses, so cron and manual booking can never both bill it.
    const chargePeriodKey = normalizeSchedulePeriodKey(normalizedMetadata.periodKey);
    if (!normalizedIdempotencyKey && chargePeriodKey) {
      normalizedIdempotencyKey = buildRecurringChargeIdempotencyKey({
        tenantId: tenant,
        unitId: unit,
        category: "OTHER_CHARGE",
        utilityType: normalizedMetadata.billItemKey,
        periodKey: chargePeriodKey,
      });
    }
  }

  if (normalizedIdempotencyKey) {
    const existingInvoice = await findExistingInvoiceByIdempotencyKey(businessId, normalizedIdempotencyKey);
    if (existingInvoice) {
      return existingInvoice;
    }
  }

  const normalizedInvoiceNumber = await resolveInvoiceNumber(businessId, invoiceNumber, normalizedCategory);

  const hasManualInvoiceNumber = Boolean(String(invoiceNumber || "").trim());
  if (hasManualInvoiceNumber) {
    const duplicate = await TenantInvoice.findOne({
      business: businessId,
      invoiceNumber: {
        $regex: `^${escapeRegExp(normalizedInvoiceNumber)}$`,
        $options: "i",
      },
    }).lean();

    if (duplicate) {
      const error = new Error(
        "Invoice number already exists for this business. Please use a unique number."
      );
      error.statusCode = 409;
      throw error;
    }
  }

  let actorUserId;
  try {
    actorUserId =
      preResolvedActorUserId ||
      (await resolveActorUserId({
        req,
        business: businessId,
        bodyCreatedBy: createdBy,
      }));
  } catch (actorError) {
    actorError.statusCode = actorError.statusCode || 400;
    throw actorError;
  }

  let accountingContext;
  try {
    const accountingContextCacheKey = [String(businessId), String(property), String(landlord || "")].join(":");
    accountingContext = await getOrLoadCachedValue(
      batchContext?.accountingContextCache,
      accountingContextCacheKey,
      () =>
        resolvePropertyAccountingContext({
          propertyId: property,
          landlordId: landlord || null,
          businessId: businessId,
        })
    );
  } catch (contextError) {
    contextError.statusCode = contextError.statusCode || 400;
    throw contextError;
  }

  const [propertyDoc, unitDoc, tenantDoc, companyDoc] = await Promise.all([
    getOrLoadCachedValue(
      batchContext?.propertyDocCache,
      [String(businessId), String(property)].join(":"),
      () =>
        Property.findOne({ _id: property, business: businessId })
          .select("_id business landlords depositHeldBy")
          .lean()
    ),
    getOrLoadCachedValue(
      batchContext?.unitDocCache,
      [String(businessId), String(unit)].join(":"),
      () =>
        Unit.findOne({ _id: unit, business: businessId })
          .select("_id business property rentTaxSettings")
          .lean()
    ),
    getOrLoadCachedValue(
      batchContext?.tenantDocCache,
      [String(businessId), String(tenant)].join(":"),
      () =>
        Tenant.findOne({ _id: tenant, business: businessId })
          .select("_id business unit additionalUnits depositHeldBy")
          .lean()
    ),
    getOrLoadCachedValue(
      batchContext?.companyDocCache,
      ["company", String(businessId)].join(":"),
      () => Company.findById(businessId).select("_id companyMode").lean()
    ),
  ]);

  if (!propertyDoc) {
    const error = new Error("Property not found in this business.");
    error.statusCode = 404;
    throw error;
  }

  if (!unitDoc) {
    const error = new Error("Unit not found in this business.");
    error.statusCode = 404;
    throw error;
  }

  if (!tenantDoc) {
    const error = new Error("Tenant not found.");
    error.statusCode = 404;
    throw error;
  }

  if (String(unitDoc.property || "") !== String(propertyDoc._id)) {
    const error = new Error("Selected unit does not belong to the supplied property.");
    error.statusCode = 400;
    throw error;
  }

  const tenantAssignedUnitIds = [String(tenantDoc.unit || ""), ...(Array.isArray(tenantDoc.additionalUnits) ? tenantDoc.additionalUnits.map((item) => String(item)) : [])].filter(Boolean);
  if (!tenantAssignedUnitIds.includes(String(unitDoc._id))) {
    const error = new Error("Selected tenant does not belong to the supplied unit.");
    error.statusCode = 400;
    throw error;
  }

  const depositHeldBy =
    normalizedCategory === "DEPOSIT_CHARGE"
      ? resolveDepositHolderLabel({
          requestedValue: payload?.depositHeldBy || req?.body?.depositHeldBy,
          tenantValue: tenantDoc.depositHeldBy,
          propertyValue: propertyDoc?.depositHeldBy,
          companyMode: companyDoc?.companyMode,
        })
      : null;

  let ledgerMode = resolveInvoiceLedgerMode({
    category: normalizedCategory,
    depositHeldBy,
  });

  // Off-GL properties never post to the main GL — PM module tracks internally only
  if (accountingContext.isOffGL) ledgerMode = "off_ledger";

  const requestedChartAccountValue =
    chartAccountId ||
    (chargeType?.incomeAccount ? String(chargeType.incomeAccount) : null) ||
    payload?.chartAccount ||
    payload?.chartAccountCode ||
    payload?.accountCode ||
    payload?.account ||
    req?.body?.chartAccount ||
    req?.body?.chartAccountCode ||
    req?.body?.accountCode ||
    req?.body?.account;

  const statementPeriod = buildStatementPeriod(normalizedInvoiceDate);
  // The period key identifies WHICH occurrence of the lease's recurring schedule this charge is
  // for (e.g. "monthly:2026-11-01" for November's rent) — not the lease's own identity. Using the
  // lease's raw startDate as the anchor only gives the right answer for a lease's very first
  // billing month; every month after that the schedule must be walked forward to the invoiced
  // month via resolveOccurrencePeriodStart (same algorithm the booking UI already uses
  // client-side), or this silently drifts — which is exactly how a cron-generated November
  // invoice and a manually-booked November invoice for the same tenant ended up with two
  // different periodKey strings, defeating the duplicate guard that compares them (the GLR
  // double-booking incident). Callers that already send a key (e.g. the booking UI) keep theirs.
  if (
    !normalizeSchedulePeriodKey(normalizedMetadata?.periodKey) &&
    ["RENT_CHARGE", "UTILITY_CHARGE", "DEPOSIT_CHARGE"].includes(normalizedCategory) &&
    !isRentReviewArrearsMetadata(normalizedMetadata)
  ) {
    // invoiceMonth is read with LOCAL getters, not UTC — for RENT_CHARGE/UTILITY_CHARGE,
    // normalizedInvoiceDate was just built by getMonthStart() above the call chain (see
    // resolveRecurringBillingDates), which constructs a LOCAL-midnight Date. On a positive-UTC-
    // offset server (this company runs on Africa/Nairobi, UTC+3) that local midnight's UTC
    // representation falls on the PREVIOUS calendar day, so reading it back with UTC getters
    // silently resolves to the wrong month — the frontend's own period math (invoiceBookingUtils.js
    // addMonthsPreservingDay) is entirely local-calendar-based too, so staying in local time here is
    // what keeps this in agreement with it.
    // A meter bill belongs to its reading's billing period, whatever date it is invoiced on.
    const invoiceMonth =
      meterBill?.periodYear != null
        ? new Date(meterBill.periodYear, meterBill.periodMonth, 1)
        : new Date(normalizedInvoiceDate);
    const periodStart = new Date(invoiceMonth.getFullYear(), invoiceMonth.getMonth(), 1);
    const periodEnd = new Date(invoiceMonth.getFullYear(), invoiceMonth.getMonth() + 1, 0, 23, 59, 59, 999);
    const lease = await Lease.findOne({
      business: businessId,
      tenant,
      unit,
      status: { $ne: "deleted" },
      startDate: { $lte: periodEnd },
      $or: [{ endDate: null }, { endDate: { $exists: false } }, { endDate: { $gte: periodStart } }],
    })
      .sort({ startDate: -1 })
      .select("startDate billingPeriodKey")
      .lean();

    if (lease?.startDate) {
      normalizedMetadata.billingPeriodKey = canonicalizeBillingPeriodKey(lease.billingPeriodKey || "monthly");
      const companySettings = await getCachedBillingPeriodsSettings(businessId);
      const billingPeriodRecord = resolveBillingPeriodFromSettings(companySettings, normalizedMetadata.billingPeriodKey);
      const occurrenceStart = resolveOccurrencePeriodStart({
        leaseStartDate: lease.startDate,
        billingPeriodKey: normalizedMetadata.billingPeriodKey,
        durationInMonths: billingPeriodRecord?.durationInMonths || 1,
        targetYear: invoiceMonth.getFullYear(),
        targetMonth: invoiceMonth.getMonth(),
      });
      if (occurrenceStart) {
        normalizedMetadata.periodKey = buildSchedulePeriodKey({
          startDate: occurrenceStart,
          billingPeriodKey: normalizedMetadata.billingPeriodKey,
        });
      }
    }
  }

  const schedulePeriodKey = normalizeSchedulePeriodKey(normalizedMetadata?.periodKey);

  // The findConflictingMonthlyInvoice check below is a read-then-write guard with no database
  // backing — under concurrency (two batch-booking runs overlapping, or duplicate items within the
  // same batch racing against a per-batch query cache) both calls can see "no conflict" before
  // either has saved, and both succeed. Deriving a real idempotencyKey here — in the SAME canonical
  // format the cron-triggered auto-invoicing job now also uses (see autoRentInvoicingService.js) —
  // makes the unique {business, idempotencyKey} index (see models/TenantInvoice.js) the
  // authoritative backstop across every caller, cron included: a genuine race, or a manual booking
  // for a period cron already invoiced, now fails at the database with a duplicate-key error
  // instead of creating a second invoice for the same tenant/unit/period.
  // Not for meter bills: their period key is not unique per bill (a fixed water charge for the same
  // month shares it), and a key would silently hand back that other invoice. A meter bill's
  // database-level guard is the atomic claim on its reading (meterReadings.js claimReadingForBilling).
  if (!meterBill && !normalizedIdempotencyKey && schedulePeriodKey && ["RENT_CHARGE", "UTILITY_CHARGE", "DEPOSIT_CHARGE"].includes(normalizedCategory)) {
    // Reuses the utilityType slot as a generic per-category sub-key: for DEPOSIT_CHARGE this is the
    // invoice's own billItemKey (every deposit invoice already sets one — e.g. "deposit:security",
    // "deposit:key" — see tenants.js's lease/deposit items and TenantDeposits.jsx's deposit module),
    // so two different deposit types invoiced for the same tenant/unit/period get distinct idempotency
    // keys instead of the second one being silently treated as a duplicate of the first and skipped.
    normalizedIdempotencyKey = buildRecurringChargeIdempotencyKey({
      tenantId: tenant,
      unitId: unit,
      category: normalizedCategory,
      utilityType:
        normalizedCategory === "UTILITY_CHARGE"
          ? normalizedMetadata?.utilityType
          : normalizedCategory === "DEPOSIT_CHARGE"
          ? normalizedMetadata?.billItemKey
          : "",
      periodKey: schedulePeriodKey,
    });
  }

  const recurringInvoiceCacheKey = buildRecurringInvoiceCacheKey({
    businessId,
    propertyId: accountingContext.propertyId,
    tenantId: tenant,
    unitId: unit,
    statementPeriod,
    periodKey: schedulePeriodKey,
  });
  if (meterBill) {
    // Same unit is always on the reading's invoice, so {business, unit, status} serves this lookup.
    const billedBefore = await TenantInvoice.find({
      business: businessId,
      unit,
      "metadata.meterReadingId": meterBill.meterReadingId,
    })
      .select("_id invoiceNumber status")
      .lean();
    const activeBill = billedBefore.find((inv) => isActiveInvoiceStatus(inv?.status));
    if (activeBill) {
      const error = new Error(
        `This meter reading is already billed${activeBill.invoiceNumber ? ` on invoice ${activeBill.invoiceNumber}` : ""}.`
      );
      error.statusCode = 409;
      throw error;
    }
  }

  const activeMonthlyInvoices = !meterBill && ["RENT_CHARGE", "UTILITY_CHARGE"].includes(normalizedCategory)
    ? await getOrLoadCachedValue(
        batchContext?.monthlyInvoiceCache,
        recurringInvoiceCacheKey,
        () =>
          TenantInvoice.find(
            buildRecurringInvoiceConflictFilter({
              businessId,
              propertyId: accountingContext.propertyId,
              tenantId: tenant,
              unitId: unit,
              statementPeriod,
              periodKey: schedulePeriodKey,
            })
          )
            .select("_id invoiceNumber category status invoiceDate metadata")
            .lean()
      )
    : [];

  const conflictingMonthlyInvoice = findConflictingMonthlyInvoice({
    existingInvoices: activeMonthlyInvoices,
    category: normalizedCategory,
    metadata: normalizedMetadata,
  });

  if (conflictingMonthlyInvoice) {
    const error = new Error(
      `A ${normalizedCategory === "UTILITY_CHARGE" ? "utility" : "rent"} invoice already exists for this tenant in the selected billing period${conflictingMonthlyInvoice?.invoiceNumber ? ` (${conflictingMonthlyInvoice.invoiceNumber})` : ""}.`
    );
    error.statusCode = 409;
    throw error;
  }

  let postingAccount;
  try {
    const postingAccountCacheKey = [
      String(businessId),
      String(normalizedCategory),
      String(requestedChartAccountValue || "auto").trim().toLowerCase(),
    ].join(":");

    if (!batchContext && normalizedCategory !== "DEPOSIT_CHARGE") {
      const cached = singleInvoiceAccountCache.get(postingAccountCacheKey);
      if (cached?.account?._id && Date.now() - cached.cachedAt < SINGLE_INVOICE_ACCOUNT_CACHE_TTL_MS) {
        postingAccount = cached.account;
      } else {
        singleInvoiceAccountCache.delete(postingAccountCacheKey);
        postingAccount = await resolveInvoiceIncomeAccount({
          businessId,
          category: normalizedCategory,
          chartAccountValue: requestedChartAccountValue,
        });
        singleInvoiceAccountCache.set(postingAccountCacheKey, { account: postingAccount, cachedAt: Date.now() });
      }
    } else {
      postingAccount = await getOrLoadCachedValue(
        batchContext?.postingAccountCache,
        postingAccountCacheKey,
        () =>
          resolveInvoiceIncomeAccount({
            businessId: businessId,
            category: normalizedCategory,
            chartAccountValue: requestedChartAccountValue,
          })
      );
    }
  } catch (accountError) {
    accountError.statusCode = accountError.statusCode || 400;
    throw accountError;
  }

  const companyTaxConfig = await getOrLoadCachedValue(
    batchContext?.companyTaxConfigCache,
    String(businessId),
    () => getCompanyTaxConfiguration(businessId)
  );

  let cachedReceivableAccount = await getOrLoadCachedValue(
    batchContext?.receivableAccountCache,
    String(businessId),
    () => resolveTenantReceivableAccount(businessId)
  );

  // Override with property-specific GL accounts for In-GL properties
  if (!accountingContext.isOffGL) {
    if (accountingContext.receivablesAccountId) {
      cachedReceivableAccount = { _id: accountingContext.receivablesAccountId };
    }
    if (normalizedCategory !== "DEPOSIT_CHARGE") {
      const propIncomeId = {
        RENT_CHARGE:         accountingContext.rentIncomeAccountId,
        UTILITY_CHARGE:      accountingContext.utilityRechargeAccountId,
        SERVICE_CHARGE:      accountingContext.serviceChargeAccountId,
        LEASE_FEE:           accountingContext.serviceChargeAccountId,
        LATE_PENALTY_CHARGE: accountingContext.penaltyIncomeAccountId,
      }[normalizedCategory];
      if (propIncomeId) postingAccount = { _id: propIncomeId };
    }
  }

  const taxSnapshot = buildInvoiceTaxSnapshot({
    amount: Math.abs(Number(amount)),
    category: normalizedCategory,
    companyTaxConfig,
    requestedTaxCodeKey: chargeTypeTax.taxCodeKey || payload?.taxCodeKey || req?.body?.taxCodeKey || null,
    requestedTaxMode: payload?.taxMode || req?.body?.taxMode || null,
    unitTaxSettings: unitDoc?.rentTaxSettings || null,
    overrides: {
      isTaxable:
        typeof chargeTypeTax.isTaxable === "boolean"
          ? chargeTypeTax.isTaxable
          : typeof payload?.isTaxable === "boolean"
          ? payload.isTaxable
          : typeof req?.body?.isTaxable === "boolean"
          ? req.body.isTaxable
          : undefined,
      rateOverride:
        payload?.taxRate !== undefined
          ? payload.taxRate
          : req?.body?.taxRate !== undefined
          ? req.body.taxRate
          : null,
    },
  });

  let invoice;
  try {
    invoice = await TenantInvoice.create({
      business: businessId,
      property: accountingContext.propertyId,
      landlord: accountingContext.landlordId,
      tenant,
      unit,
      invoiceNumber: normalizedInvoiceNumber,
      category: normalizedCategory,
      amount: taxSnapshot.grossAmount,
      description: description || "",
      invoiceDate: normalizedInvoiceDate,
      bookingDate: normalizedBookingDate,
      dueDate: normalizedDueDate,
      status: "pending",
      createdBy: actorUserId,
      chartAccount: postingAccount._id,
      depositHeldBy,
      ledgerMode,
      postingStatus: "unposted",
      postingError: null,
      ledgerEntries: [],
      metadata: normalizedMetadata,
      idempotencyKey: normalizedIdempotencyKey || null,
      taxSnapshot,
    });
  } catch (createError) {
    if (isIdempotencyKeyDuplicateError(createError) && normalizedIdempotencyKey) {
      const existingInvoice = await findExistingInvoiceByIdempotencyKey(businessId, normalizedIdempotencyKey);
      if (existingInvoice) {
        return existingInvoice;
      }
    }

    if (isDuplicateKeyError(createError)) {
      const duplicateMessage =
        normalizedCategory === "LATE_PENALTY_CHARGE" &&
        normalizedMetadata?.penaltyRuleId &&
        normalizedMetadata?.penaltySourceInvoiceId &&
        normalizedMetadata?.penaltyPeriodKey
          ? "A late penalty invoice already exists for this source invoice in the selected billing period."
          : "Invoice number already exists for this business. Please retry or use a unique number.";

      const error = new Error(duplicateMessage);
      error.statusCode = 409;
      throw error;
    }

    throw createError;
  }

  // (skipped for meter bills: they never loaded the period's invoices, so writing the cache here
  // would replace it with just this one invoice)
  if (!meterBill && ["RENT_CHARGE", "UTILITY_CHARGE"].includes(normalizedCategory) && batchContext?.monthlyInvoiceCache) {
    const nextCachedInvoices = [
      ...activeMonthlyInvoices,
      {
        _id: invoice._id,
        invoiceNumber: invoice.invoiceNumber,
        category: invoice.category,
        status: invoice.status,
        invoiceDate: invoice.invoiceDate,
        metadata: invoice.metadata || {},
      },
    ];
    batchContext.monthlyInvoiceCache.set(recurringInvoiceCacheKey, Promise.resolve(nextCachedInvoices));
  }

  try {
    if (ledgerMode === "off_ledger") {
      // Property GL — active: post to the property's own isolated ledger.
      // Property GL — not yet enabled: no posting (not_applicable).
      if (accountingContext.isPropertyLedgerActive) {
        try {
          const plAccounts = await resolvePropertyLedgerAccounts(businessId);
          const creditAccountId = normalizedCategory === "DEPOSIT_CHARGE"
            ? plAccounts.depositsHeld
            : normalizedCategory === "UTILITY_CHARGE"   ? plAccounts.utilityIncome
            : normalizedCategory === "SERVICE_CHARGE" || normalizedCategory === "LEASE_FEE"
                                                         ? plAccounts.serviceCharge
            : normalizedCategory === "LATE_PENALTY_CHARGE" ? plAccounts.penaltyIncome
            : plAccounts.rentIncome;

          if (plAccounts.receivables && creditAccountId) {
            await postPropertyLedgerEntry({
              businessId,
              propertyId: accountingContext.propertyId,
              debitAccountId:  plAccounts.receivables,
              creditAccountId,
              amount:    Math.abs(Number(invoice.amount || 0)),
              date:      invoice.invoiceDate,
              narration: (() => {
              const _glCatLabel = {
                RENT_CHARGE: "Rent Charge",
                UTILITY_CHARGE: "Utility Charge",
                DEPOSIT_CHARGE: "Deposit Charge",
                LATE_PENALTY: "Late Penalty",
                OTHER_CHARGE: "Other Charge",
              }[normalizedCategory] || "Invoice Charge";
              const _glMonthYear = invoice.invoiceDate
                ? new Date(invoice.invoiceDate).toLocaleDateString("en-GB", { month: "short", year: "numeric" })
                : "";
              return [_glCatLabel, _glMonthYear && `— ${_glMonthYear}`, invoice.invoiceNumber && `(${invoice.invoiceNumber})`]
                .filter(Boolean).join(" ");
            })(),
              reference: invoice.invoiceNumber || "",
              category:  normalizedCategory.toLowerCase(),
              tenantId:  invoice.tenant,
              unitId:    invoice.unit,
              invoiceId: invoice._id,
              postedBy:  actorUserId,
            });
            invoice.postingStatus = "posted";
          } else {
            invoice.postingStatus = "not_applicable";
            invoice.postingError  = "Property ledger accounts not configured";
          }
        } catch (plErr) {
          invoice.postingStatus = "not_applicable";
          invoice.postingError  = `Property ledger posting failed: ${plErr.message}`;
        }
      } else {
        invoice.postingStatus = "not_applicable";
      }
      invoice.postingError = invoice.postingStatus === "posted" ? null : invoice.postingError;
      await invoice.save();

      if (deferPostProcessing) {
        // Apply the fast optimistic delta now so balance isn't literally untouched while the
        // full recompute (notes/prepayments/rounding) runs in the caller's background job —
        // without this, a tenant read between "batch responded" and "background job finished"
        // sees a balance that doesn't yet include this invoice at all, not an approximation.
        await applyIncrementalBalanceDelta({ tenantId: invoice.tenant, businessId: invoice.business, delta: Math.abs(Number(invoice.amount || 0)) });
        return {
          invoice,
          touchedAccountIds: [],
          tenantId: String(invoice.tenant),
          businessId: String(invoice.business),
        };
      }

      await applyIncrementalBalanceDelta({ tenantId: invoice.tenant, businessId: invoice.business, delta: 0 });
      await recomputeTenantFinancialState({
        businessId: invoice.business,
        tenantId: invoice.tenant,
      });

      const populated = await TenantInvoice.findById(invoice._id)
        .populate("chartAccount", "code name type")
        .populate("ledgerEntries")
        .populate("createdBy", "surname otherNames email profile");

      return populated;
    }

    let posting;
    const glSession = await mongoose.startSession();
    try {
      await glSession.withTransaction(async () => {
        posting = await postInvoiceJournal({
          invoice,
          createdBy: actorUserId,
          incomeAccount: postingAccount,
          receivableAccount: cachedReceivableAccount || null,
          session: glSession,
        });
        invoice.journalGroupId = posting.journalGroupId;
        invoice.ledgerEntries = posting.entries.map((entry) => entry._id);
        invoice.postingStatus = "posted";
        invoice.postingError = null;
        invoice.status = "pending";
        await invoice.save({ session: glSession });
      });
    } finally {
      await glSession.endSession();
    }

    const touchedAccountIds = posting.entries.map((entry) => String(entry.accountId)).filter(Boolean);

    if (deferPostProcessing) {
      // Same fast optimistic delta as the off-ledger branch above — see its comment.
      await applyIncrementalBalanceDelta({ tenantId: invoice.tenant, businessId: invoice.business, delta: Math.abs(Number(invoice.amount || 0)) });
      return {
        invoice,
        touchedAccountIds,
        tenantId: String(invoice.tenant),
        businessId: String(invoice.business),
      };
    }

    await aggregateChartOfAccountBalances(
      invoice.business,
      touchedAccountIds
    );

    await applyIncrementalBalanceDelta({ tenantId: invoice.tenant, businessId: invoice.business, delta: Math.abs(Number(invoice.amount || 0)) });

    // Auto-apply any tagged prepayments that match this invoice's type
    try {
      const { autoApplyPrepayments } = await import("./rentPayment.js");
      await autoApplyPrepayments({
        businessId: String(invoice.business),
        tenantId: String(invoice.tenant),
        invoice,
        actorId: actorUserId || null,
      });
    } catch (prepErr) {
      console.error("[createTenantInvoiceRecord] prepayment auto-apply failed:", prepErr.message);
    }

    await recomputeTenantFinancialState({
      businessId: invoice.business,
      tenantId: invoice.tenant,
    });

    const populated = await TenantInvoice.findById(invoice._id)
      .populate("chartAccount", "code name type")
      .populate("ledgerEntries")
      .populate("createdBy", "surname otherNames email profile");

    return populated;
  } catch (postingError) {
    invoice.postingStatus = "failed";
    invoice.postingError = postingError.message || "Ledger posting failed";
    await invoice.save();

    const error = new Error(`Invoice created but ledger posting failed: ${postingError.message}`);
    error.statusCode = 500;
    error.invoiceId = invoice._id;
    throw error;
  }
};

export const updateTakeOnBalance = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(String(id || ""))) {
      return next(createError(400, "Invalid take-on balance id."));
    }

    const businessId = ensureBusinessAccess(req, resolveAuthorizedBusinessId(req));
    const invoice = await TenantInvoice.findOne({ _id: id, business: businessId });
    if (!invoice) {
      return next(createError(404, "Take-on balance not found."));
    }

    if (!isTakeOnBalanceInvoice(invoice)) {
      return next(createError(400, "Only take-on balances can be edited here."));
    }

    const { invoiceSnapshots } = await computeTenantInvoiceSnapshots({
      businessId: invoice.business,
      tenantId: invoice.tenant,
    });
    const snapshot = invoiceSnapshots.find((row) => String(row._id) === String(invoice._id));
    if (!snapshot) {
      return next(createError(400, "Take-on balance snapshot could not be resolved."));
    }

    if (Number(snapshot.applied || 0) > 0 || ["paid", "partially_paid"].includes(String(snapshot.computedStatus || invoice.status || "").toLowerCase())) {
      return next(createError(400, "Allocated or paid take-on balances cannot be edited. Reverse allocations first."));
    }

    let actorUserId;
    try {
      actorUserId = await resolveActorUserId({
        req,
        business: invoice.business,
        bodyCreatedBy: req.body.createdBy || invoice.createdBy,
      });
    } catch (actorError) {
      return next(createError(400, actorError.message));
    }

    const normalizedCategory = String(req.body.category || invoice.category || "").toUpperCase();
    if (!TENANT_INVOICE_CATEGORIES.includes(normalizedCategory)) {
      return next(createError(400, "Invalid take-on balance category."));
    }

    const amount = Math.abs(Number(req.body.amount || invoice.amount || 0));
    if (amount <= 0) {
      return next(createError(400, "Amount must be positive."));
    }

    const requestedInvoiceDate = normalizeDate(req.body.invoiceDate || invoice.invoiceDate || new Date());
    const shouldForceMonthlyDates = shouldUseRecurringBillingDateAlignment({
      category: normalizedCategory,
      metadata: req.body.metadata || invoice.metadata || {},
    });
    const normalizedInvoiceDate = shouldForceMonthlyDates
      ? getMonthStart(requestedInvoiceDate)
      : requestedInvoiceDate;
    let normalizedDueDate = shouldForceMonthlyDates
      ? resolveMonthlyBillingDueDate({
          invoiceDate: normalizedInvoiceDate,
          dueDate: req.body.dueDate || invoice.dueDate || null,
          defaultDueDay: (await getInvoiceDueDateSettings(businessId)).defaultDueDay,
        })
      : normalizeDate(req.body.dueDate || invoice.dueDate || normalizedInvoiceDate, normalizedInvoiceDate);

    if (normalizedDueDate < normalizedInvoiceDate) {
      normalizedDueDate = normalizedInvoiceDate;
    }

    const [propertyDoc, unitDoc, tenantDoc, companyDoc] = await Promise.all([
      Property.findOne({ _id: invoice.property, business: businessId }).select("_id business landlords depositHeldBy").lean(),
      Unit.findOne({ _id: invoice.unit, business: businessId }).select("_id business property rentTaxSettings").lean(),
      Tenant.findOne({ _id: invoice.tenant, business: businessId }).select("_id business unit additionalUnits depositHeldBy").lean(),
      Company.findById(businessId).select("_id companyMode").lean(),
    ]);

    if (!propertyDoc || !unitDoc || !tenantDoc) {
      return next(createError(400, "Take-on balance property, unit, or tenant context is invalid."));
    }

    let postingAccount;
    try {
      postingAccount = await resolveInvoiceIncomeAccount({
        businessId,
        category: normalizedCategory,
        chartAccountValue:
          req.body.chartAccountId ||
          req.body.chartAccount ||
          req.body.chartAccountCode ||
          req.body.accountCode ||
          req.body.account ||
          invoice.chartAccount,
      });
    } catch (accountError) {
      return res.status(accountError.statusCode || 400).json({ success: false, message: accountError.message });
    }

    const depositHeldBy =
      normalizedCategory === "DEPOSIT_CHARGE"
        ? resolveDepositHolderLabel({
            requestedValue: req.body.depositHeldBy || invoice.depositHeldBy,
            tenantValue: tenantDoc.depositHeldBy,
            propertyValue: propertyDoc?.depositHeldBy,
            companyMode: companyDoc?.companyMode,
          })
        : null;

    const nextLedgerMode = resolveInvoiceLedgerMode({
      category: normalizedCategory,
      depositHeldBy,
    });

    const companyTaxConfig = await getCompanyTaxConfiguration(businessId);
    const nextTaxSnapshot = buildInvoiceTaxSnapshot({
      amount,
      category: normalizedCategory,
      companyTaxConfig,
      unitTaxSettings: unitDoc?.rentTaxSettings || null,
      requestedTaxCodeKey:
        req.body.taxCodeKey ||
        invoice.taxSnapshot?.taxCodeKey ||
        null,
      requestedTaxMode:
        req.body.taxMode ||
        invoice.taxSnapshot?.taxMode ||
        null,
      overrides: {
        isTaxable:
          typeof req.body.isTaxable === "boolean"
            ? req.body.isTaxable
            : typeof invoice.taxSnapshot?.isTaxable === "boolean"
            ? invoice.taxSnapshot.isTaxable
            : undefined,
        rateOverride:
          req.body.taxRate !== undefined
            ? req.body.taxRate
            : invoice.taxSnapshot?.taxRate !== undefined
            ? invoice.taxSnapshot.taxRate
            : null,
      },
    });

    const touchedAccountIds = new Set();
    if (invoice.ledgerMode !== "off_ledger") {
      const originalEntries = await FinancialLedgerEntry.find({
        business: invoice.business,
        sourceTransactionType: "invoice",
        sourceTransactionId: String(invoice._id),
        status: "approved",
        category: { $ne: "REVERSAL" },
      }).lean().select("_id accountId status reversedByEntry");

      for (const entry of originalEntries) {
        if (entry?.accountId) touchedAccountIds.add(String(entry.accountId));
      }
      const takeOnReversals = await Promise.all(
        originalEntries
          .filter((entry) => !entry.reversedByEntry && entry.status !== "reversed")
          .map((entry) => postReversal({
            entryId: entry._id,
            reason: `Take-on balance ${invoice.invoiceNumber} updated`,
            userId: actorUserId,
          }))
      );
      for (const reversal of takeOnReversals) {
        if (reversal?.reversalEntry?.accountId) touchedAccountIds.add(String(reversal.reversalEntry.accountId));
      }
    }

    const mergedMetadata = {
      ...(invoice.metadata && typeof invoice.metadata === "object" ? invoice.metadata : {}),
      ...(req.body.metadata && typeof req.body.metadata === "object" ? req.body.metadata : {}),
      isTakeOnBalance: true,
      sourceTransactionType: "tenant_take_on_balance",
    };

    invoice.category = normalizedCategory;
    invoice.amount = nextTaxSnapshot.grossAmount;
    invoice.description = req.body.description || invoice.description || "";
    invoice.invoiceDate = normalizedInvoiceDate;
    invoice.dueDate = normalizedDueDate;
    invoice.chartAccount = postingAccount._id;
    invoice.depositHeldBy = depositHeldBy;
    invoice.ledgerMode = nextLedgerMode;
    invoice.metadata = mergedMetadata;
    invoice.taxSnapshot = nextTaxSnapshot;
    invoice.status = "pending";
    invoice.journalGroupId = null;
    invoice.ledgerEntries = [];
    invoice.postingStatus = nextLedgerMode === "off_ledger" ? "not_applicable" : "unposted";
    invoice.postingError = null;
    await invoice.save();

    if (nextLedgerMode !== "off_ledger") {
      try {
        let reposting;
        const repostSession = await mongoose.startSession();
        try {
          await repostSession.withTransaction(async () => {
            reposting = await postInvoiceJournal({
              invoice,
              createdBy: actorUserId,
              incomeAccount: postingAccount,
              session: repostSession,
            });
            invoice.journalGroupId = reposting.journalGroupId;
            invoice.ledgerEntries = reposting.entries.map((entry) => entry._id);
            invoice.postingStatus = "posted";
            invoice.postingError = null;
            await invoice.save({ session: repostSession });
          });
        } finally {
          await repostSession.endSession();
        }

        reposting.entries.forEach((entry) => {
          if (entry?.accountId) touchedAccountIds.add(String(entry.accountId));
        });
      } catch (postingError) {
        invoice.postingStatus = "failed";
        invoice.postingError = postingError.message || "Ledger reposting failed";
        await invoice.save();
        throw postingError;
      }
    }

    await recomputeTenantFinancialState({
      businessId: invoice.business,
      tenantId: invoice.tenant,
    });

    if (touchedAccountIds.size > 0) {
      await aggregateChartOfAccountBalances(invoice.business, Array.from(touchedAccountIds));
    }

    const populated = await TenantInvoice.findById(invoice._id)
      .populate("tenant", "name tenantName firstName lastName")
      .populate("unit", "unitNumber name unitName")
      .populate("property", "propertyName name")
      .populate("chartAccount", "code name type")
      .populate("createdBy", "surname otherNames email profile");

    return res.status(200).json({ success: true, data: populated, message: "Take-on balance updated successfully." });
  } catch (error) {
    return next(error);
  }
};

export const createTenantInvoice = async (req, res, next) => {
  try {
    const result = await createTenantInvoiceRecord({
      req,
      payload: {
        business: resolveAuthorizedBusinessId(req, req.body.business),
        property: req.body.property,
        landlord: req.body.landlord,
        tenant: req.body.tenant,
        unit: req.body.unit,
        invoiceNumber: req.body.invoiceNumber,
        category: req.body.category,
        amount: req.body.amount,
        description: req.body.description,
        invoiceDate: req.body.invoiceDate,
        bookingDate: req.body.bookingDate,
        dueDate: req.body.dueDate,
        createdBy: req.body.createdBy,
        chartAccountId: req.body.chartAccountId || null,
        metadata: req.body.metadata,
        chartAccount: req.body.chartAccount,
        chartAccountCode: req.body.chartAccountCode,
        accountCode: req.body.accountCode,
        account: req.body.account,
      },
      options: { deferPostProcessing: true },
    });

    let invoice;
    let availableCredits = 0;
    if (result?.tenantId) {
      const { invoice: deferredInvoice, touchedAccountIds, tenantId, businessId } = result;
      if (touchedAccountIds.length > 0) {
        await aggregateChartOfAccountBalances(businessId, touchedAccountIds);
      }

      // Auto-apply any tagged prepayments that match this invoice's type — mirrors what
      // createTenantInvoiceRecord already does for its own non-deferred path. This
      // endpoint defers that internal call (deferPostProcessing: true) to control ordering
      // itself, but was never re-running it here, so a tenant's tagged "Rent Prepayment"/
      // "Water Prepayment" credit only ever auto-consumed when their NEXT invoice happened
      // to come from the scheduled auto-invoicing job — never from a manually created one.
      try {
        const { autoApplyPrepayments } = await import("./rentPayment.js");
        await autoApplyPrepayments({
          businessId: String(businessId),
          tenantId: String(tenantId),
          invoice: deferredInvoice,
          actorId: req.body.createdBy || req.user?._id || req.user?.id || null,
        });
      } catch (prepErr) {
        console.error("[createTenantInvoice] prepayment auto-apply failed:", prepErr.message);
      }

      await recomputeTenantFinancialState({ businessId, tenantId });
      invoice = await TenantInvoice.findById(deferredInvoice._id)
        .populate("chartAccount", "code name type")
        .populate("ledgerEntries")
        .populate("createdBy", "surname otherNames email profile");

      // Check if this tenant has unallocated receipts (credits on account).
      // We include the total in the response so the frontend can prompt the PM
      // to apply available credits to the new invoice immediately.
      const RentPayment = (await import("../../models/RentPayment.js")).default;
      const creditTotals = await RentPayment.aggregate([
        {
          $match: {
            tenant: new mongoose.Types.ObjectId(String(tenantId)),
            business: new mongoose.Types.ObjectId(String(businessId)),
            isConfirmed: true,
            isCancelled: { $ne: true },
            isReversed: { $ne: true },
            reversalOf: null,
            "allocationSummary.unapplied": { $gt: 0 },
          },
        },
        { $group: { _id: null, total: { $sum: "$allocationSummary.unapplied" } } },
      ]);
      availableCredits = creditTotals[0]?.total || 0;
    } else {
      invoice = result;
    }

    return res.status(201).json({
      ...(invoice?.toObject ? invoice.toObject() : invoice),
      availableCredits: Math.round(availableCredits * 100) / 100,
    });
  } catch (error) {
    if (error?.invoiceId) {
      return res.status(error.statusCode || 500).json({
        success: false,
        message: error.message,
        invoiceId: error.invoiceId,
      });
    }
    return next(error);
  }
};

const runTasksInChunks = async (items = [], worker, chunkSize = 10) => {
  for (let index = 0; index < items.length; index += chunkSize) {
    const slice = items.slice(index, index + chunkSize);
    await Promise.all(slice.map((item) => worker(item)));
  }
};

const getOrLoadCachedValue = async (cache, key, loader) => {
  if (!cache || !key) {
    return loader();
  }

  if (!cache.has(key)) {
    const pending = Promise.resolve()
      .then(loader)
      .catch((error) => {
        cache.delete(key);
        throw error;
      });
    cache.set(key, pending);
  }

  return cache.get(key);
};

export const createTenantInvoicesBatch = async (req, res, next) => {
  try {
    const items = Array.isArray(req.body?.items) ? req.body.items : [];

    if (items.length === 0) {
      return next(createError(400, "At least one invoice payload is required."));
    }

    if (items.length > 1000) {
      return next(createError(400, "Batch size too large. Maximum 1000 invoices per batch."));
    }

    const requestedBusinessId = resolveAuthorizedBusinessId(req, req.body.business || items[0]?.business);
    const businessId = ensureBusinessAccess(req, requestedBusinessId);

    const invalidBusinessItem = items.find(
      (item) => normalizeEntityId(item?.business || businessId) !== String(businessId)
    );

    if (invalidBusinessItem) {
      return next(createError(400, "All batched invoices must belong to the same business."));
    }

    await ensureSystemChartOfAccounts(businessId);

    const actorUserId = await resolveActorUserId({
      req,
      business: businessId,
      bodyCreatedBy: items.find((item) => item?.createdBy)?.createdBy || req.body?.createdBy,
    });

    const batchContext = {
      accountingContextCache: new Map(),
      propertyDocCache: new Map(),
      unitDocCache: new Map(),
      tenantDocCache: new Map(),
      postingAccountCache: new Map(),
      monthlyInvoiceCache: new Map(),
      companyTaxConfigCache: new Map(),
      receivableAccountCache: new Map(),
    };

    // Pre-allocate all invoice numbers in one counter bump instead of N individual bumps
    const numberedItems = await preallocateInvoiceNumbers(businessId, items);

    // Pre-fetch all unique entity docs in 3 bulk queries and warm the caches
    const uniquePropertyIds = [...new Set(numberedItems.map((item) => String(item.property || "")).filter(Boolean))];
    const uniqueUnitIds = [...new Set(numberedItems.map((item) => String(item.unit || "")).filter(Boolean))];
    const uniqueTenantIds = [...new Set(numberedItems.map((item) => String(item.tenant || "")).filter(Boolean))];

    const [propertyDocs, unitDocs, tenantDocs] = await Promise.all([
      Property.find({ _id: { $in: uniquePropertyIds }, business: businessId })
        .select("_id business landlords depositHeldBy")
        .lean(),
      Unit.find({ _id: { $in: uniqueUnitIds }, business: businessId })
        .select("_id business property")
        .lean(),
      Tenant.find({ _id: { $in: uniqueTenantIds }, business: businessId })
        .select("_id business unit additionalUnits depositHeldBy")
        .lean(),
    ]);

    propertyDocs.forEach((doc) => {
      batchContext.propertyDocCache.set([String(businessId), String(doc._id)].join(":"), Promise.resolve(doc));
    });
    unitDocs.forEach((doc) => {
      batchContext.unitDocCache.set([String(businessId), String(doc._id)].join(":"), Promise.resolve(doc));
    });
    tenantDocs.forEach((doc) => {
      batchContext.tenantDocCache.set([String(businessId), String(doc._id)].join(":"), Promise.resolve(doc));
    });

    const touchedTenantIds = new Set();
    const touchedAccountIds = new Set();
    const results = new Array(numberedItems.length);
    const indexedItems = numberedItems.map((item, index) => ({ item, index }));
    const groupsByTenant = new Map();

    indexedItems.forEach(({ item, index }) => {
      const tenantKey = String(item?.tenant || `__missing_tenant__:${index}`);
      if (!groupsByTenant.has(tenantKey)) {
        groupsByTenant.set(tenantKey, []);
      }
      groupsByTenant.get(tenantKey).push({ item, index });
    });

    const groupedItems = Array.from(groupsByTenant.values());

    await runTasksInChunks(
      groupedItems,
      async (group) => {
        for (const { item, index } of group) {
          try {
            const created = await createTenantInvoiceRecord({
              req,
              payload: {
                business: businessId,
                property: item.property,
                landlord: item.landlord,
                tenant: item.tenant,
                unit: item.unit,
                invoiceNumber: item.invoiceNumber,
                category: item.category,
                amount: item.amount,
                description: item.description,
                invoiceDate: item.invoiceDate,
                bookingDate: item.bookingDate,
                dueDate: item.dueDate,
                createdBy: item.createdBy,
                chartAccountId: item.chartAccountId || null,
                metadata: item.metadata,
                chartAccount: item.chartAccount,
                chartAccountCode: item.chartAccountCode,
                accountCode: item.accountCode,
                account: item.account,
              },
              options: {
                skipEnsureSystemAccounts: true,
                deferPostProcessing: true,
                actorUserId,
                batchContext,
              },
            });

            if (created?.tenantId) touchedTenantIds.add(String(created.tenantId));
            for (const accountId of created?.touchedAccountIds || []) {
              if (accountId) touchedAccountIds.add(String(accountId));
            }

            results[index] = {
              success: true,
              invoiceId: created?.invoice?._id || null,
              invoiceNumber: created?.invoice?.invoiceNumber || null,
              tenant: item.tenant,
              category: item.category,
            };
          } catch (error) {
            results[index] = {
              success: false,
              tenant: item?.tenant || null,
              category: item?.category || null,
              error: error?.message || "Failed to create invoice.",
              statusCode: error?.statusCode || 500,
            };
          }
        }
      },
      20
    );

    const finalizedResults = results.filter(Boolean);
    const createdCount = finalizedResults.filter((row) => row.success).length;
    const failedCount = finalizedResults.length - createdCount;

    // Send response immediately — balances are already approximately correct from
    // the incremental deltas applied during creation. Full recomputes run in the
    // background so they never block the HTTP response at scale.
    res.status(createdCount > 0 ? 201 : 200).json({
      success: createdCount > 0,
      business: businessId,
      summary: {
        total: finalizedResults.length,
        created: createdCount,
        failed: failedCount,
      },
      results: finalizedResults,
    });

    const tenantRecomputeIds = Array.from(touchedTenantIds);
    const accountRecomputeIds = Array.from(touchedAccountIds);
    if (tenantRecomputeIds.length > 0 || accountRecomputeIds.length > 0) {
      enqueueJob(
        BATCH_INVOICE_RECOMPUTE_JOB,
        { businessId: String(businessId), tenantIds: tenantRecomputeIds, accountIds: accountRecomputeIds },
        { businessId }
      );
    }
  } catch (error) {
    return next(error);
  }
};

// Full balance recompute after a batch invoice run (also used by the take-on bulk import, which
// delegates to createTenantInvoicesBatch). Recomputes are derived from stored records, so a retry
// simply recomputes again — safe with the default 3 attempts.
export const BATCH_INVOICE_RECOMPUTE_JOB = "tenantInvoices.batchRecompute";
export const runBatchInvoiceRecompute = async ({ businessId, tenantIds = [], accountIds = [] }) => {
  const accountRecomputeIds = accountIds;
  const tenantRecomputeIds = tenantIds;
  await Promise.all([
      accountRecomputeIds.length > 0
        ? aggregateChartOfAccountBalances(businessId, accountRecomputeIds)
        : Promise.resolve(),
      tenantRecomputeIds.length > 0
        ? runTasksInChunks(
            tenantRecomputeIds,
            async (tenantId) => {
              // One tenant's recompute failing (bad data, transient DB error, etc.)
              // must never abort the rest of the batch — runTasksInChunks awaits
              // Promise.all per chunk, so an uncaught error here would silently
              // skip every remaining chunk's tenants, leaving their balance
              // permanently stale even though their invoice was created fine.
              try {
                await recomputeTenantFinancialState({ businessId, tenantId });
              } catch (err) {
                console.error(`Batch invoice recompute failed for tenant=${tenantId}:`, err?.message);
              }
            },
            12
          )
        : Promise.resolve(),
    ]);
};
registerJob(BATCH_INVOICE_RECOMPUTE_JOB, runBatchInvoiceRecompute, { concurrency: 2 });


const syncLatePenaltyBatchItemsForInvoiceDeletion = async ({
  invoice,
  actorUserId = null,
  itemStatus = "deleted",
  reason = "",
}) => {
  if (!invoice?._id || String(invoice?.category || "").toUpperCase() !== "LATE_PENALTY_CHARGE") {
    return;
  }

  const normalizedStatus = String(itemStatus || "").toLowerCase();
  const now = new Date();
  const arrayFilters = [{ "elem.penaltyInvoice": invoice._id }];

  const setFields = {
    "items.$[elem].invoiced": false,
    "items.$[elem].reason": reason || (normalizedStatus === "reversed" ? "Late penalty invoice reversed." : "Late penalty invoice deleted."),
  };

  if (normalizedStatus === "reversed") {
    setFields["items.$[elem].status"] = "reversed";
    setFields["items.$[elem].reversedAt"] = now;
    setFields["items.$[elem].reversedBy"] = actorUserId || null;
    setFields["items.$[elem].reversalReason"] = reason || "Late penalty invoice reversed.";
  } else {
    setFields["items.$[elem].status"] = "deleted";
    setFields["items.$[elem].isDeleted"] = true;
    setFields["items.$[elem].deletedAt"] = now;
    setFields["items.$[elem].deletedBy"] = actorUserId || null;
    setFields["items.$[elem].deletionReason"] = reason || "Late penalty invoice deleted.";
  }

  await LatePenaltyBatch.updateMany(
    {
      business: invoice.business,
      "items.penaltyInvoice": invoice._id,
    },
    { $set: setFields },
    { arrayFilters }
  );
};


export const deleteTenantInvoice = async (req, res, next) => {
  try {
    const { id } = req.params;
    const isPrivilegedUser = Boolean(req?.user?.isSystemAdmin || req?.user?.superAdminAccess);

    if (!mongoose.Types.ObjectId.isValid(String(id || ""))) {
      return next(createError(400, "Invalid invoice id."));
    }
    const requestedBusinessId = resolveAuthorizedBusinessId(req);
    let businessId = null;

    if (requestedBusinessId) {
      businessId = ensureBusinessAccess(req, requestedBusinessId);
    }

    const invoice = businessId
      ? await TenantInvoice.findOne({
          _id: id,
          business: businessId,
        })
      : isPrivilegedUser
      ? await TenantInvoice.findById(id)
      : null;

    if (!invoice) {
      return next(createError(404, "Invoice not found."));
    }

    const invoiceBusinessId = String(invoice?.business || "");

    if (!invoiceBusinessId) {
      return next(createError(400, "Business context is required."));
    }

    if (businessId && invoiceBusinessId !== String(businessId)) {
      return next(createError(404, "Invoice not found."));
    }

    if (!isPrivilegedUser) {
      ensureBusinessAccess(req, invoiceBusinessId);
    }

    businessId = invoiceBusinessId;

    if (["cancelled", "reversed"].includes(String(invoice.status || "").toLowerCase())) {
      return next(createError(400, "This invoice has already been cancelled or reversed."));
    }

    if (["paid", "partially_paid"].includes(String(invoice.status || "").toLowerCase())) {
      return next(createError(400, "Paid or partially paid invoices cannot be deleted. Reverse receipts first."));
    }

    const activeNotesCount = await TenantInvoiceNote.countDocuments({
      business: invoice.business,
      sourceInvoice: invoice._id,
      status: { $nin: ["cancelled", "reversed"] },
    });

    if (activeNotesCount > 0) {
      return next(createError(400, "This invoice has active debit or credit notes. Reverse or cancel those notes first."));
    }

    // A receipt's allocations array keeps its own appliedAmount/unapplied split independent of this
    // invoice's own ledger entries — deleting the invoice out from under it (especially via the hard-delete
    // branch below, which fully removes the document) leaves the receipt pointing at a phantom invoice,
    // claiming the money is applied while nothing in the GL ever moves. Block instead of silently orphaning it.
    const blockingAllocation = await RentPayment.findOne({
      business: invoice.business,
      "allocations.invoice": invoice._id,
      "allocations.appliedAmount": { $gt: 0 },
      isCancelled: { $ne: true },
      isReversed: { $ne: true },
      // a reversal entry repeats the reversed receipt's allocations; it isn't money on the invoice
      reversalOf: null,
    }).select("_id referenceNumber receiptNumber isConfirmed tenant").populate("tenant", "name").lean();

    if (blockingAllocation) {
      const label = blockingAllocation.receiptNumber || blockingAllocation.referenceNumber || blockingAllocation._id;
      const who = blockingAllocation.tenant?.name ? ` (${blockingAllocation.tenant.name})` : "";
      // a pending receipt isn't in the Receipts list's default Active view — say so, or nobody can find it
      return next(
        createError(
          400,
          blockingAllocation.isConfirmed
            ? `Receipt ${label}${who} has allocated money to this invoice. Reallocate or reverse that receipt before deleting it.`
            : `Pending receipt ${label}${who} is allocated to this invoice. Find it under Receipts → Pending, then remove the allocation or delete the receipt before deleting this invoice.`
        )
      );
    }

    const canHardDeleteWithoutAuditReversal =
      invoice.ledgerMode === "off_ledger" ||
      (["unposted", "failed", "not_applicable"].includes(String(invoice.postingStatus || "").toLowerCase()) &&
        Array.isArray(invoice.ledgerEntries) &&
        invoice.ledgerEntries.length === 0);

    if (canHardDeleteWithoutAuditReversal) {
      await TenantInvoice.deleteOne({ _id: invoice._id });
      await syncLatePenaltyBatchItemsForInvoiceDeletion({
        invoice,
        actorUserId: null,
        itemStatus: "deleted",
        reason: `Late penalty invoice ${invoice.invoiceNumber || invoice._id} deleted without ledger posting.`,
      });
      await releaseMeterReadingLinkedToInvoice(
        invoice,
        null,
        `Invoice ${invoice.invoiceNumber || invoice._id} was permanently deleted`
      );
      await applyIncrementalBalanceDelta({ tenantId: invoice.tenant, businessId: invoice.business, delta: -Math.abs(Number(invoice.amount || 0)) });
      await recomputeTenantFinancialState({
        businessId: invoice.business,
        tenantId: invoice.tenant,
      });

      return res.status(200).json({
        success: true,
        message: "Invoice deleted permanently.",
        deletedInvoiceId: invoice._id,
        invoiceNumber: invoice.invoiceNumber,
        auditStatus: "hard_deleted",
      });
    }

    let actorUserId;
    try {
      actorUserId = await resolveActorUserId({
        req,
        business: invoice.business,
        bodyCreatedBy: invoice.createdBy,
      });
    } catch (actorError) {
      return next(createError(400, actorError.message));
    }

    const touchedAccountIds = new Set();

    if (invoice.ledgerMode !== "off_ledger") {
      const originalEntries = await FinancialLedgerEntry.find({
        business: invoice.business,
        sourceTransactionType: "invoice",
        sourceTransactionId: String(invoice._id),
        status: "approved",
        category: { $ne: "REVERSAL" },
      }).lean().select("_id accountId status reversedByEntry transactionDate");

      for (const entry of originalEntries) {
        if (entry?.accountId) touchedAccountIds.add(String(entry.accountId));
      }
      const pendingEntries = originalEntries.filter(
        (entry) => !entry.reversedByEntry && entry.status !== "reversed"
      );
      const invoiceVoidDate = await resolveDocumentVoidDate({ businessId: invoice.business, entries: pendingEntries, taxAmount: invoice?.taxSnapshot?.taxAmount });

      if (pendingEntries.length > 0) {
        // Reverse every leg inside one Mongo transaction. Without it, postEntry's save() can
        // commit a reversal document on the server and still reject the promise (a lost write
        // acknowledgment, a replica election mid-request, etc) — postReversal correctly un-claims
        // the original when that happens, but has no way to undo the insert that already landed,
        // leaving a real, orphaned REVERSAL entry behind. Retrying then repeats the exact same
        // thing: the original never actually reverses, and a fresh orphaned entry piles up on
        // every attempt. Wrapping the loop in a transaction means any failure on any leg rolls
        // back every write from this attempt, insert included — either all legs reverse cleanly
        // or nothing is left behind at all.
        const reversalSession = await mongoose.startSession();
        try {
          await reversalSession.withTransaction(async () => {
            for (const entry of pendingEntries) {
              const reversal = await postReversal({
                entryId: entry._id,
                reason: `Invoice ${invoice.invoiceNumber} deleted`,
                userId: actorUserId,
                session: reversalSession,
                reversalDate: invoiceVoidDate,
              });
              if (reversal?.reversalEntry?.accountId) touchedAccountIds.add(String(reversal.reversalEntry.accountId));
            }
          });
        } finally {
          await reversalSession.endSession();
        }
      }
    }

    const cancellationStatus = invoice.ledgerMode === "off_ledger" ? "cancelled" : "reversed";
    const nextMetadata = {
      ...(invoice.metadata && typeof invoice.metadata === "object" ? invoice.metadata : {}),
      deletedAt: new Date(),
      deletedBy: actorUserId,
      deletionMode: "soft_delete",
      auditPreserved: true,
    };

    invoice.status = cancellationStatus;
    invoice.postingStatus = invoice.ledgerMode === "off_ledger" ? "not_applicable" : "reversed";
    invoice.postingError = null;
    invoice.metadata = nextMetadata;
    // recomputeTenantFinancialState only recomputes active invoices, so this snapshot would
    // otherwise keep showing its pre-reversal balance forever — e.g. mobile's invoice detail
    // screen rendering "Outstanding: KES 5,000" in red under its own "reversed" banner.
    invoice.outstanding = 0;
    await invoice.save();

    await syncLatePenaltyBatchItemsForInvoiceDeletion({
      invoice,
      actorUserId,
      itemStatus: cancellationStatus === "reversed" ? "reversed" : "deleted",
      reason: `Late penalty invoice ${invoice.invoiceNumber || invoice._id} ${cancellationStatus}.`,
    });

    await releaseMeterReadingLinkedToInvoice(
      invoice,
      actorUserId,
      `Invoice ${invoice.invoiceNumber || invoice._id} was ${cancellationStatus}`
    );

    await applyIncrementalBalanceDelta({ tenantId: invoice.tenant, businessId: invoice.business, delta: -Math.abs(Number(invoice.amount || 0)) });
    await recomputeTenantFinancialState({
      businessId: invoice.business,
      tenantId: invoice.tenant,
    });

    if (touchedAccountIds.size > 0) {
      await aggregateChartOfAccountBalances(invoice.business, Array.from(touchedAccountIds));
    }

    return res.status(200).json({
      success: true,
      message: "Invoice deleted successfully.",
      deletedInvoiceId: invoice._id,
      invoiceNumber: invoice.invoiceNumber,
      auditStatus: cancellationStatus,
    });
  } catch (error) {
    return next(error);
  }
};

const invokeDeleteForTenantInvoice = ({ req, invoiceId }) => {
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
        reject(err || new Error("Failed to delete invoice."));
      }
    };

    Promise.resolve(
      deleteTenantInvoice({ ...req, params: { ...(req.params || {}), id: String(invoiceId) } }, response, nextFn)
    ).catch((err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
  });
};

export const deleteTenantInvoicesBatch = async (req, res, next) => {
  try {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
    const validIds = Array.from(
      new Set(ids.map((id) => String(id || "").trim()).filter((id) => mongoose.Types.ObjectId.isValid(id)))
    );

    if (!validIds.length) {
      return next(createError(400, "At least one invoice id is required."));
    }

    const succeeded = [];
    const failed = [];

    // Bounded concurrency (chunks of 10) rather than one-at-a-time — each item still
    // goes through the full single-invoice delete handler (its own GL reversal + save),
    // but they no longer wait on each other serially. Matches the pattern
    // createTenantInvoicesBatch already uses via the same runTasksInChunks helper.
    await runTasksInChunks(validIds, async (invoiceId) => {
      try {
        const { statusCode, payload } = await invokeDeleteForTenantInvoice({ req, invoiceId });
        if (Number(statusCode || 200) >= 400) {
          failed.push({ id: invoiceId, reason: payload?.message || payload?.error || "Failed to delete invoice." });
          return;
        }
        succeeded.push({
          id: invoiceId,
          invoiceNumber: payload?.invoiceNumber,
          message: payload?.message || "Invoice deleted successfully.",
        });
      } catch (error) {
        failed.push({ id: invoiceId, reason: error?.message || "Failed to delete invoice." });
      }
    });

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

export const bulkImportInvoiceNotes = async (req, res, next) => {
  try {
    const rows = Array.isArray(req.body.notes) ? req.body.notes : [];
    if (rows.length === 0) return next(createError(400, "No note rows provided."));
    if (rows.length > 500) return next(createError(400, "Maximum 500 notes per import."));

    const scopedBusinessId = resolveAuthorizedBusinessId(req);
    // resolveAuthorizedBusinessId only returns null for a system-admin caller with no
    // explicit business and no req.user.company — an empty filter here would silently
    // query every tenant/invoice across every company in the system. Reject instead.
    if (!scopedBusinessId) {
      return next(createError(400, "A business context is required to import invoice notes."));
    }

    const allTenants = await Tenant.find({ business: scopedBusinessId })
      .select("_id name tenantCode unit business")
      .populate({ path: "unit", select: "property unitNumber _id" })
      .limit(5000)
      .lean();

    // Tenant Code is the only key for note imports — names are not unique enough to post against.
    const tenantByCode = new Map();
    allTenants.forEach((t) => {
      const code = String(t.tenantCode || "").toLowerCase().trim();
      if (code) tenantByCode.set(code, t);
    });

    const uniquePropertyIds = [
      ...new Set(allTenants.map((t) => String(t.unit?.property || "")).filter(Boolean)),
    ];
    const allProperties = await Property.find({ _id: { $in: uniquePropertyIds } }).lean();
    const propertyById = new Map(allProperties.map((p) => [String(p._id), p]));

    let actorUserId;
    try {
      actorUserId = await resolveActorUserId({ req, business: scopedBusinessId, bodyCreatedBy: req.body.createdBy });
    } catch (actorError) {
      return next(createError(400, actorError.message));
    }

    // Batch-prefetch source invoices to eliminate N+1
    const uniqueSourceNos = [
      ...new Set(
        rows.map((r) => String(r.sourceInvoiceNo || r.sourceInvoiceNumber || "").trim().toUpperCase()).filter(Boolean)
      ),
    ];
    const sourceInvoicesByNo = new Map();
    if (uniqueSourceNos.length > 0) {
      const fetched = await TenantInvoice.find({
        invoiceNumber: { $in: uniqueSourceNos },
        business: scopedBusinessId,
      })
        .select("_id invoiceNumber business tenant category amount outstanding status postingStatus")
        .limit(500)
        .lean();
      fetched.forEach((inv) => sourceInvoicesByNo.set(String(inv.invoiceNumber).toUpperCase(), inv));
    }

    // Batch-prefetch units for all tenants
    const uniqueUnitIds = [
      ...new Set(allTenants.map((t) => String(t.unit?._id || t.unit || "")).filter(Boolean)),
    ];
    const unitById = new Map();
    if (uniqueUnitIds.length > 0) {
      const units = await Unit.find({ _id: { $in: uniqueUnitIds } }).lean();
      units.forEach((u) => unitById.set(String(u._id), u));
    }

    // Cache account resolution to avoid repeated lookups for same (business, category, chartAccount) combos
    const accountCache = new Map();
    const resolveAccountCached = async ({ businessId, category, chartAccountValue }) => {
      const key = `${businessId}|${category}|${String(chartAccountValue || "")}`;
      if (accountCache.has(key)) return accountCache.get(key);
      const acc = await resolveInvoiceIncomeAccount({ businessId, category, chartAccountValue });
      accountCache.set(key, acc);
      return acc;
    };

    const successful = [];
    const failed = [];
    const createdNoteIds = [];
    const affectedAccountIds = new Set();
    const affectedTenants = new Map(); // tenantId → businessId

    for (const [i, row] of rows.entries()) {
      const rowNum = i + 2;
      try {
        const noteType = String(row.noteType || "").toUpperCase();
        if (!TENANT_NOTE_TYPES.includes(noteType)) {
          failed.push({ row: rowNum, data: row, error: "Invalid noteType. Must be DEBIT_NOTE or CREDIT_NOTE." });
          continue;
        }

        const codeKey = String(row.tenantCode || "").toLowerCase().trim();
        if (!codeKey) {
          failed.push({ row: rowNum, data: row, error: "Tenant Code is required." });
          continue;
        }
        const tenant = tenantByCode.get(codeKey) || null;
        if (!tenant) {
          failed.push({ row: rowNum, data: row, error: `Tenant not found: "${row.tenantCode}"` });
          continue;
        }

        const amount = Math.abs(Number(row.amount || 0));
        if (amount <= 0) {
          failed.push({ row: rowNum, data: row, error: "Amount must be positive." });
          continue;
        }

        const requestedCategory = String(row.category || "").toUpperCase();
        if (!TENANT_INVOICE_CATEGORIES.includes(requestedCategory)) {
          failed.push({ row: rowNum, data: row, error: `Invalid category: "${row.category}". Valid: ${TENANT_INVOICE_CATEGORIES.join(", ")}` });
          continue;
        }

        const noteDate = normalizeDate(row.noteDate || new Date());

        const resolvedPropertyId = String(tenant.unit?.property || "");
        const property = propertyById.get(resolvedPropertyId) || null;
        if (!property) {
          failed.push({ row: rowNum, data: row, error: "Could not resolve property for tenant." });
          continue;
        }

        let sourceInvoice = null;
        const sourceInvoiceNo = String(row.sourceInvoiceNo || row.sourceInvoiceNumber || "").trim();
        if (sourceInvoiceNo) {
          sourceInvoice = sourceInvoicesByNo.get(sourceInvoiceNo.toUpperCase()) || null;
          if (!sourceInvoice) {
            failed.push({ row: rowNum, data: row, error: `Source invoice not found: "${sourceInvoiceNo}"` });
            continue;
          }
          if (String(sourceInvoice.postingStatus || "") !== "posted") {
            failed.push({ row: rowNum, data: row, error: `Source invoice "${sourceInvoiceNo}" is not posted.` });
            continue;
          }
          if (["cancelled", "reversed"].includes(String(sourceInvoice.status || "").toLowerCase())) {
            failed.push({ row: rowNum, data: row, error: `Source invoice "${sourceInvoiceNo}" is not active.` });
            continue;
          }
        }

        if (noteType === "CREDIT_NOTE" && !sourceInvoice) {
          failed.push({ row: rowNum, data: row, error: "Source Invoice No is required for CREDIT_NOTE." });
          continue;
        }

        let sourceSnapshot = null;
        if (sourceInvoice) {
          const { invoiceSnapshots } = await computeTenantInvoiceSnapshots({
            businessId: sourceInvoice.business,
            tenantId: String(sourceInvoice.tenant),
          });
          sourceSnapshot = invoiceSnapshots.find((s) => String(s._id) === String(sourceInvoice._id));
          if (!sourceSnapshot) {
            failed.push({ row: rowNum, data: row, error: "Source invoice snapshot could not be resolved." });
            continue;
          }
          if (noteType === "CREDIT_NOTE") {
            const isOpen = ["pending", "partially_paid"].includes(
              String(sourceSnapshot?.computedStatus || sourceInvoice?.status || "").toLowerCase()
            );
            if (!isOpen) {
              failed.push({ row: rowNum, data: row, error: "Credit notes can only be created against open invoices." });
              continue;
            }
            const remainingCreditableAmount = round2(Number(sourceSnapshot?.remainingCreditableAmount || 0));
            if (remainingCreditableAmount <= 0) {
              failed.push({ row: rowNum, data: row, error: "Source invoice has no remaining creditable amount." });
              continue;
            }
            if (amount > remainingCreditableAmount) {
              failed.push({ row: rowNum, data: row, error: `Amount (${amount}) exceeds remaining creditable amount (${remainingCreditableAmount}).` });
              continue;
            }
          }
        }

        const resolvedBusinessId = sourceInvoice?.business || tenant.business || property.business || scopedBusinessId;
        const resolvedUnitId = sourceInvoice?.unit || tenant.unit?._id || tenant.unit || null;
        if (!isValidObjectId(resolvedUnitId)) {
          failed.push({ row: rowNum, data: row, error: "Could not resolve unit for tenant." });
          continue;
        }

        const unit = unitById.get(String(resolvedUnitId)) || null;
        if (!unit) {
          failed.push({ row: rowNum, data: row, error: "Tenant unit not found." });
          continue;
        }

        const resolvedLandlordId = resolvePrimaryLandlordId({ sourceInvoice, property, tenant });
        if (!isValidObjectId(resolvedLandlordId)) {
          failed.push({ row: rowNum, data: row, error: "Property has no primary landlord linked." });
          continue;
        }

        let postingAccount;
        try {
          postingAccount = await resolveAccountCached({
            businessId: resolvedBusinessId,
            category: requestedCategory,
            chartAccountValue: sourceInvoice?.chartAccount,
          });
        } catch (accError) {
          failed.push({ row: rowNum, data: row, error: `Account resolution failed: ${accError.message}` });
          continue;
        }

        const noteNumber = await resolveNoteNumber(resolvedBusinessId, noteType, undefined);
        const duplicate = await TenantInvoiceNote.findOne({
          business: resolvedBusinessId,
          noteNumber: { $regex: `^${escapeRegExp(noteNumber)}$`, $options: "i" },
        }).lean();
        if (duplicate) {
          failed.push({ row: rowNum, data: row, error: "Generated note number already exists. Please retry." });
          continue;
        }

        const noteMetadata = sourceInvoice
          ? buildInheritedInvoiceNoteMetadata({ sourceInvoice, incomingMetadata: { noteSourceMode: "invoice" } })
          : { noteSourceMode: "standalone", standaloneDebitNote: noteType === "DEBIT_NOTE", includeInLandlordStatement: true, includeInCategoryTotals: true };

        const note = await TenantInvoiceNote.create({
          business: resolvedBusinessId,
          property: property._id,
          landlord: resolvedLandlordId,
          tenant: tenant._id,
          unit: resolvedUnitId,
          sourceInvoice: sourceInvoice?._id || null,
          noteNumber,
          noteType,
          category: requestedCategory,
          amount,
          description:
            row.narration ||
            row.description ||
            (sourceInvoice
              ? `${noteType === "CREDIT_NOTE" ? "Credit" : "Debit"} note against ${sourceInvoice.invoiceNumber}`
              : `${noteType === "CREDIT_NOTE" ? "Credit" : "Debit"} note - standalone charge`),
          noteDate,
          status: "posted",
          createdBy: actorUserId,
          chartAccount: postingAccount._id,
          ledgerEntries: [],
          postingStatus: "unposted",
          postingError: null,
          metadata: noteMetadata,
        });

        const posting = await postInvoiceNoteJournal({ note, createdBy: actorUserId, sourceInvoice, postingAccount });
        note.journalGroupId = posting.journalGroupId;
        note.ledgerEntries = posting.entries.map((e) => e._id);
        note.postingStatus = "posted";
        note.postingError = null;
        await note.save();

        posting.entries.forEach((e) => affectedAccountIds.add(String(e.accountId)));
        affectedTenants.set(String(note.tenant), note.business);
        createdNoteIds.push(note._id);
      } catch (rowError) {
        console.error(`Bulk note import row ${rowNum} error:`, rowError);
        failed.push({ row: rowNum, data: row, error: rowError.message || "Unexpected error." });
      }
    }

    // Batch post-loop aggregation instead of per-note calls
    await Promise.all([
      affectedAccountIds.size > 0
        ? aggregateChartOfAccountBalances(scopedBusinessId, [...affectedAccountIds])
        : Promise.resolve(),
      ...[...affectedTenants.entries()].map(([tenantId, businessId]) =>
        recomputeTenantFinancialState({ businessId, tenantId })
      ),
    ]);

    // Batch populate all created notes in one query
    const populatedNotes = await TenantInvoiceNote.find({ _id: { $in: createdNoteIds } })
      .populate("chartAccount", "code name type")
      .populate("ledgerEntries")
      .populate("createdBy", "surname otherNames email profile")
      .populate("sourceInvoice", "invoiceNumber amount category invoiceDate dueDate status")
      .lean();
    const noteRowById = new Map(populatedNotes.map((n) => [String(n._id), buildNoteStatementRow(n)]));
    const successfulRows = createdNoteIds.map((id) => noteRowById.get(String(id))).filter(Boolean);

    return res.status(200).json({ successful: successfulRows, failed, total: rows.length });
  } catch (error) {
    return next(error);
  }
};

// Take-on balance bill items. Keys match the Take-On Balances modal's bill item values.
const TAKE_ON_BILL_ITEMS = {
  rent: { category: "RENT_CHARGE", label: "Rent" },
  utility: { category: "UTILITY_CHARGE", label: "Utility" },
  deposit: { category: "DEPOSIT_CHARGE", label: "Deposit" },
  late_penalty: { category: "LATE_PENALTY_CHARGE", label: "Late Penalty" },
};
const TAKE_ON_PAYMENT_TYPES = { rent: "rent", utility: "utility", deposit: "deposit", late_penalty: "late_fee" };
const TAKE_ON_INACTIVE_TENANT_STATUSES = ["inactive", "moved_out", "evicted", "terminated"];
const TAKE_ON_MAX_AMOUNT = 10_000_000;

// Imports opening debit take-on balances. Each row is validated against the same rules as
// the single Add Take-On form, then created through createTenantInvoicesBatch so the
// invoice numbering, journal posting and tenant recompute match the one-by-one path.
export const bulkImportTakeOnBalances = async (req, res, next) => {
  try {
    const rows = Array.isArray(req.body.rows) ? req.body.rows : [];
    if (rows.length === 0) return next(createError(400, "No take-on rows provided."));
    if (rows.length > 500) return next(createError(400, "Maximum 500 take-on balances per import."));

    const businessId = resolveAuthorizedBusinessId(req, req.body.business);
    if (!businessId) {
      return next(createError(400, "A business context is required to import take-on balances."));
    }

    const tenants = await Tenant.find({ business: businessId })
      .select("_id name tenantCode unit status")
      .populate({ path: "unit", select: "property unitNumber _id" })
      .limit(5000)
      .lean();

    const tenantByCode = new Map();
    tenants.forEach((tenant) => {
      const code = String(tenant.tenantCode || "").toLowerCase().trim();
      if (code) tenantByCode.set(code, tenant);
    });

    const propertyIds = [...new Set(tenants.map((t) => String(t.unit?.property || "")).filter(Boolean))];
    const properties = await Property.find({ _id: { $in: propertyIds }, business: businessId })
      .select("_id propertyName")
      .lean();
    const propertyById = new Map(properties.map((p) => [String(p._id), p]));

    // Existing debit take-ons, so a re-import or a duplicate in the sheet is rejected.
    const existingTakeOns = await TenantInvoice.find({
      business: businessId,
      "metadata.isTakeOnBalance": true,
      status: { $nin: ["cancelled", "reversed"] },
    })
      .select("tenant metadata")
      .lean();
    const takenKeys = new Set(
      existingTakeOns
        .filter((inv) => String(inv.metadata?.takeOnType || "debit") !== "credit")
        .map((inv) => `${String(inv.tenant)}|${inv.metadata?.billItemKey}`)
    );

    // Negative amounts are prepayments (take-on credits), posted to the account named in the row.
    const accountDocs = await ChartOfAccount.find({ business: businessId }).select("_id code").lean();
    const accountByCode = new Map(accountDocs.map((a) => [String(a.code || "").toLowerCase().trim(), a]));

    const failed = [];
    const items = [];
    const itemMeta = [];
    const creditItems = [];

    for (const [i, row] of rows.entries()) {
      const rowNum = Number(row.rowNumber) || i + 2;
      const fail = (error) => failed.push({ row: rowNum, data: row, error });
      try {
        const billItemKey = String(row.billItem || "").toLowerCase().trim();
        const option = TAKE_ON_BILL_ITEMS[billItemKey];
        if (!option) {
          fail("Bill Item must be rent, utility, deposit or late_penalty.");
          continue;
        }

        const utilityType = String(row.utilityType || "").trim();
        if (billItemKey === "utility" && !utilityType) {
          fail("Utility Type is required for utility take-on balances.");
          continue;
        }

        const signedAmount = Number(row.amount);
        if (!Number.isFinite(signedAmount) || signedAmount === 0) {
          fail("Amount must be a non-zero number. Negative amounts are prepayments (credits).");
          continue;
        }
        const isCredit = signedAmount < 0;
        const amount = Math.abs(signedAmount);
        if (amount > TAKE_ON_MAX_AMOUNT) {
          fail(`Amount exceeds KES ${TAKE_ON_MAX_AMOUNT.toLocaleString("en-KE")} — please verify for any typos.`);
          continue;
        }

        const effectiveRaw = String(row.effectiveDate || "").trim();
        const effectiveDate = /^\d{4}-\d{2}-\d{2}$/.test(effectiveRaw) ? new Date(`${effectiveRaw}T00:00:00Z`) : null;
        if (!effectiveDate || Number.isNaN(effectiveDate.getTime())) {
          fail("Effective Date must be a valid date (YYYY-MM-DD).");
          continue;
        }
        if (effectiveDate.getTime() > Date.now()) {
          fail("Effective date cannot be in the future. Take-on balances are historical migration entries.");
          continue;
        }

        const codeKey = String(row.tenantCode || "").toLowerCase().trim();
        if (!codeKey) {
          fail("Tenant Code is required.");
          continue;
        }
        const tenant = tenantByCode.get(codeKey) || null;
        if (!tenant) {
          fail(`Tenant not found: "${row.tenantCode}"`);
          continue;
        }
        if (TAKE_ON_INACTIVE_TENANT_STATUSES.includes(String(tenant.status || "").toLowerCase())) {
          fail(`Tenant "${tenant.name}" is not active.`);
          continue;
        }

        const propertyId = String(tenant.unit?.property || "");
        const property = propertyById.get(propertyId) || null;
        if (!property || !tenant.unit?._id) {
          fail(`Tenant "${tenant.name}" has no valid unit or property.`);
          continue;
        }

        const propertyName = String(row.propertyName || "").trim();
        if (propertyName && propertyName.toLowerCase() !== String(property.propertyName || "").toLowerCase()) {
          fail(`Tenant "${tenant.name}" is in ${property.propertyName}, not ${propertyName}.`);
          continue;
        }

        const billItemLabel = billItemKey === "utility" ? utilityType : option.label;
        const takeOnKey = billItemKey === "utility" ? `utility:${utilityType.toLowerCase().replace(/\s+/g, "_")}` : billItemKey;
        if (isCredit) {
          const accountCodeKey = String(row.postingAccountCode || "").toLowerCase().trim();
          if (!accountCodeKey) {
            fail("Posting Account Code is required for negative (prepayment) amounts.");
            continue;
          }
          const account = accountByCode.get(accountCodeKey);
          if (!account) {
            fail(`Posting account not found: "${row.postingAccountCode}"`);
            continue;
          }
          const narrationText = String(row.narration || "").trim();
          creditItems.push({
            rowNum,
            row,
            payload: {
              business: businessId,
              property: property._id,
              tenant: tenant._id,
              unit: tenant.unit._id,
              amount,
              paymentType: TAKE_ON_PAYMENT_TYPES[billItemKey],
              paymentDate: effectiveRaw,
              bankingDate: effectiveRaw,
              recordDate: effectiveRaw,
              dueDate: effectiveRaw,
              month: effectiveDate.getUTCMonth() + 1,
              year: effectiveDate.getUTCFullYear(),
              referenceNumber: `TOB-CR-${rowNum}-${Date.now()}`,
              description: narrationText || `Opening ${billItemLabel.toLowerCase()} take-on credit for ${tenant.name}`,
              isConfirmed: true,
              paymentMethod: "bank_transfer",
              cashbook: "",
              paidDirectToLandlord: false,
              metadata: {
                isTakeOnBalance: true,
                sourceTransactionType: "tenant_take_on_balance",
                takeOnType: "credit",
                takeOnBillItemKey: takeOnKey,
                takeOnBillItemLabel: billItemLabel,
                paymentType: TAKE_ON_PAYMENT_TYPES[billItemKey],
                openingBalanceAccountId: String(account._id),
                ...(billItemKey === "utility" ? { utilityType: billItemLabel, utilityName: billItemLabel } : {}),
              },
            },
          });
          continue;
        }

        const duplicateKey = `${String(tenant._id)}|${takeOnKey}`;
        if (takenKeys.has(duplicateKey)) {
          fail(`A debit take-on for "${billItemLabel}" already exists for "${tenant.name}". Edit or delete the existing entry.`);
          continue;
        }
        takenKeys.add(duplicateKey);

        const narration = String(row.narration || "").trim();
        items.push({
          business: businessId,
          property: property._id,
          landlord: null,
          tenant: tenant._id,
          unit: tenant.unit._id,
          category: option.category,
          amount,
          description: narration || `Opening ${billItemLabel.toLowerCase()} take-on balance for ${tenant.name}`,
          invoiceDate: effectiveRaw,
          dueDate: effectiveRaw,
          metadata: {
            isTakeOnBalance: true,
            sourceTransactionType: "tenant_take_on_balance",
            billItemKey: takeOnKey,
            billItemLabel,
            takeOnType: "debit",
            ...(billItemKey === "utility" ? { utilityType } : {}),
          },
        });
        itemMeta.push({ rowNum, row });
      } catch (rowError) {
        console.error(`Take-on import row ${rowNum} error:`, rowError);
        fail(rowError.message || "Unexpected error.");
      }
    }

    const successful = [];
    if (items.length > 0) {
      // createTenantInvoicesBatch writes its own JSON response; capture it instead of sending.
      let batchPayload = null;
      const batchRes = {
        status() {
          return this;
        },
        json(payload) {
          batchPayload = payload;
          return this;
        },
      };
      await createTenantInvoicesBatch({ ...req, body: { business: businessId, items } }, batchRes, next);
      // createTenantInvoicesBatch already called next(error) on failure.
      if (!batchPayload) return;

      (batchPayload.results || []).forEach((result, idx) => {
        const { rowNum, row } = itemMeta[idx];
        if (result?.success) {
          successful.push({ row: rowNum, invoiceId: result.invoiceId, invoiceNumber: result.invoiceNumber, tenant: result.tenant, category: result.category });
        } else {
          failed.push({ row: rowNum, data: row, error: result?.error || "Failed to create take-on balance." });
        }
      });
    }

    // Credits go through the same receipt path as the single Add Take-On form, one at a time,
    // so their posting, allocation and tenant balance match exactly.
    if (creditItems.length > 0) {
      const { createPayment } = await import("./rentPayment.js");
      for (const { rowNum, row, payload } of creditItems) {
        let result = null;
        let creditError = null;
        await createPayment(
          { ...req, body: payload },
          {
            status() {
              return this;
            },
            json(body) {
              result = body;
              return this;
            },
          },
          (err) => {
            creditError = err || new Error("Failed to create take-on credit.");
          }
        );
        if (!creditError && result?._id) {
          successful.push({ row: rowNum, receiptId: result._id, receiptNumber: result.receiptNumber, tenant: payload.tenant, category: "CREDIT" });
        } else {
          failed.push({ row: rowNum, data: row, error: creditError?.message || result?.message || "Failed to create take-on credit." });
        }
      }
    }

    return res.status(200).json({ successful, failed, total: rows.length });
  } catch (error) {
    return next(error);
  }
};

export {
  normalizeDate,
  buildStatementPeriod,
  resolveInvoiceNumber,
  resolveInvoiceIncomeAccount,
  resolveActorUserId,
  resolveTenantOperationalStatus,
  recomputeTenantBalance,
  recomputeTenantFinancialState,
  getInvoicePriorityGroup,
  getInvoiceUtilityType,
  computeTenantInvoiceSnapshots,
  recomputeInvoiceStatusesForTenant,
  postInvoiceJournal,
};

// ─── A new tenant's opening invoices (rent, utilities, deposits) ─────────────
// Built on the server from the saved tenant (services/tenantOpeningInvoices.js) so the web and the
// mobile app post identical invoices; posting goes through createTenantInvoicesBatch like any batch.
const openingPlanForClient = (plan) => ({
  tenant: { _id: plan.tenant._id, name: plan.tenant.name, tenantCode: plan.tenant.tenantCode },
  unitName: plan.unitName,
  prorated: plan.prorated,
  items: plan.items,
});

export const getTenantOpeningInvoices = async (req, res, next) => {
  try {
    const businessId = ensureBusinessAccess(req, resolveBusinessId(req));
    await assertTenantInScope(req, req.params.tenantId);
    const plan = await getOpeningInvoicePlan({ businessId, tenantId: req.params.tenantId, firstMonthRent: req.query.firstMonthRent });
    res.json({ success: true, data: openingPlanForClient(plan) });
  } catch (err) {
    next(err);
  }
};

export const postTenantOpeningInvoices = async (req, res, next) => {
  try {
    const businessId = ensureBusinessAccess(req, resolveBusinessId(req));
    await assertTenantInScope(req, req.params.tenantId);
    const actorId = await resolveActorUserId({ req, business: businessId, bodyCreatedBy: null });
    const { items } = await buildOpeningInvoices({
      businessId, tenantId: req.params.tenantId, keys: req.body?.keys, firstMonthRent: req.body?.firstMonthRent, actorId,
    });
    req.body = { business: String(businessId), items };
    return createTenantInvoicesBatch(req, res, next);
  } catch (err) {
    next(err);
  }
};
