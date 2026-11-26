import mongoose from "mongoose";
import { getLastSentByRecord } from "../../utils/recordSendLookup.js";
import ProcessedStatement from "../../models/ProcessedStatement.js";
import Property from "../../models/Property.js";
import Landlord from "../../models/Landlord.js";
import ChartOfAccount from "../../models/ChartOfAccount.js";
import LandlordStatement from "../../models/LandlordStatement.js";
import SequenceCounter from "../../models/SequenceCounter.js";
import { aggregateChartOfAccountBalances } from "../../services/chartAccountAggregationService.js";
import FinancialLedgerEntry from "../../models/FinancialLedgerEntry.js";
import PaymentVoucher from "../../models/PaymentVoucher.js";
import { ensurePropertyControlAccount, resolveLandlordRemittancePayableAccount } from "../../services/propertyAccountingService.js";
import { ensureSystemChartOfAccounts, findSystemAccountByCode } from "../../services/chartOfAccountsService.js";
import { resolveConfiguredAccountingDefaultAccount } from "../../services/companyAccountingDefaultsService.js";
import { getCompanyTaxConfiguration, resolveOutputVatAccount } from "../../services/taxCalculationService.js";
import { generateLandlordStatement } from "../../services/landlordStatementService.js";
import { warmStatementPdf } from "../../services/statementPdfService.js";
import { writeStatementTenantBalanceSnapshots } from "../../services/statementSnapshotService.js";
import { generateManagementFeeInvoicePdf } from "../../services/managementFeeInvoicePdfService.js";
import { COMPANY_PRINT_FIELDS } from "../../utils/printCompanyFields.js";
import { resolveAuditActorUserId } from "../../utils/systemActor.js";
import { createError } from "../../utils/error.js";
import { parsePagination } from "../../utils/pagination.js";
import { round2 } from "../../utils/math.js";

const isValidObjectId = (value) => mongoose.Types.ObjectId.isValid(String(value || ""));
const toObjectId = (value) => (isValidObjectId(value) ? new mongoose.Types.ObjectId(String(value)) : null);

const generateManagementFeeInvoiceNumber = async (businessId, periodEnd) => {
  const date = periodEnd ? new Date(periodEnd) : new Date();
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const counterKey = `management_fee_invoice_number:${year}${month}`;
  const businessOid = toObjectId(String(businessId));
  const counter = await SequenceCounter.findOneAndUpdate(
    { business: businessOid, key: counterKey },
    { $setOnInsert: { business: businessOid, key: counterKey }, $inc: { sequence: 1 } },
    { new: true, upsert: true }
  ).lean();
  return `MF-${year}${month}-${String(counter.sequence).padStart(5, "0")}`;
};

const resolveAuthenticatedBusinessId = (req) =>
  req?.user?.company?._id || req?.user?.company || req?.user?.businessId || null;

const resolveScopedBusinessId = (req, explicitBusinessId = null) => {
  const requested = explicitBusinessId ? String(explicitBusinessId) : "";
  const authenticated = resolveAuthenticatedBusinessId(req);
  const authenticatedStr = authenticated ? String(authenticated) : "";
  const isPrivileged = Boolean(req?.user?.isSystemAdmin || req?.user?.superAdminAccess);

  if (requested) {
    if (authenticatedStr && requested !== authenticatedStr) {
      const error = new Error("Cross-company access to processed statements is not allowed in the current session.");
      error.statusCode = 403;
      throw error;
    }
    return requested;
  }

  if (authenticatedStr) return authenticatedStr;
  if (isPrivileged) return null;

  const error = new Error("No active company selected for this request.");
  error.statusCode = 403;
  throw error;
};

const findScopedProcessedStatementById = async (req, statementId, populate = null) => {
  if (!isValidObjectId(statementId)) {
    const error = new Error("Invalid processed statement id.");
    error.statusCode = 400;
    throw error;
  }

  const scopedBusinessId = resolveScopedBusinessId(req);
  const query = { _id: statementId };
  if (scopedBusinessId) query.business = scopedBusinessId;

  let statementQuery = ProcessedStatement.findOne(query);
  if (populate) {
    statementQuery = statementQuery.populate(populate);
  }

  return statementQuery;
};

const isDuplicateKeyError = (error) =>
  Boolean(error) &&
  (error?.code === 11000 || error?.name === "MongoServerError" || /E11000 duplicate key/i.test(String(error?.message || "")));

const processedStatementPopulate = [
  { path: "landlord", select: "landlordName firstName lastName email contact" },
  { path: "property", select: "propertyCode propertyName name commissionPaymentMode commissionFixedAmount commissionPercentage commissionRecognitionBasis" },
  { path: "business", select: "companyName name" },
  { path: "closedBy", select: "username email surname otherNames" },
  { path: "sourceStatement", select: "statementNumber status periodStart periodEnd approvedAt" },
  { path: "reversedSourceStatement", select: "statementNumber status periodStart periodEnd approvedAt" },
];

const hydrateProcessedStatementForResponse = async (statementOrId) => {
  const statementId =
    typeof statementOrId === "string" || statementOrId instanceof mongoose.Types.ObjectId
      ? String(statementOrId)
      : statementOrId?._id
      ? String(statementOrId._id)
      : null;

  if (!statementId) return null;

  return ProcessedStatement.findById(statementId).populate(processedStatementPopulate);
};

const resolveActorUserId = async (req, businessId) =>
  resolveAuditActorUserId({
    req,
    businessId,
    fallbackErrorMessage: "No valid company user could be resolved for processed statement attribution.",
  });

const resolvePropertyLandlord = async (propertyId) => {
  if (!isValidObjectId(propertyId)) return null;
  const property = await Property.findById(propertyId).select("business landlords").lean();
  if (!property) return null;
  const landlords = Array.isArray(property.landlords) ? property.landlords : [];
  const primary = landlords.find((item) => item?.isPrimary && item?.landlordId);
  const fallback = landlords.find((item) => item?.landlordId);
  return {
    property,
    businessId: property.business ? String(property.business) : null,
    landlordId: primary?.landlordId ? String(primary.landlordId) : fallback?.landlordId ? String(fallback.landlordId) : null,
  };
};

const startOfDay = (value) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  date.setHours(0, 0, 0, 0);
  return date;
};

const endOfDay = (value) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  date.setHours(23, 59, 59, 999);
  return date;
};

const numberOrZero = (value) => Number(value || 0);

const sumUtilityAmountsFromRow = (row = {}, phase = "invoiced") => {
  const utilities = Array.isArray(row?.utilities)
    ? row.utilities
    : row?.utilities && typeof row.utilities === "object"
    ? Object.values(row.utilities)
    : [];

  return utilities.reduce((sum, item) => {
    const fieldValue = phase === "paid" ? item?.paid : item?.invoiced;
    return sum + numberOrZero(fieldValue);
  }, 0);
};

const resolveRowUtilityTotal = (row = {}, phase = "invoiced") => {
  const explicitTotal = numberOrZero(
    phase === "paid" ? row?.totalUtilityPaid : row?.totalUtilityInvoiced
  );
  if (explicitTotal > 0) return explicitTotal;

  const summedUtilities = sumUtilityAmountsFromRow(row, phase);
  if (summedUtilities > 0) return summedUtilities;

  return phase === "paid"
    ? numberOrZero(row?.paidGarbage) + numberOrZero(row?.paidWater)
    : numberOrZero(row?.invoicedGarbage) + numberOrZero(row?.invoicedWater);
};

const startOfMonth = (value) => {
  const date = startOfDay(value);
  if (!date) return null;
  date.setDate(1);
  return date;
};

const endOfMonth = (value) => {
  const date = endOfDay(value);
  if (!date) return null;
  date.setMonth(date.getMonth() + 1, 0);
  return date;
};

const formatMonthYearLabel = (value) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "selected month";
  return date.toLocaleDateString("en-GB", {
    month: "long",
    year: "numeric",
  });
};

const resolveProcessedStatementCutoffAt = (periodEndValue, explicitCutoffAt = null) => {
  const selectedPeriodEnd = endOfDay(periodEndValue);
  if (!selectedPeriodEnd) return null;

  if (explicitCutoffAt) {
    const explicitDate = new Date(explicitCutoffAt);
    if (!Number.isNaN(explicitDate.getTime())) {
      return explicitDate.getTime() <= selectedPeriodEnd.getTime() ? explicitDate : selectedPeriodEnd;
    }
  }

  const now = new Date();
  return selectedPeriodEnd.getTime() > now.getTime() ? now : selectedPeriodEnd;
};


const resolveStoredStatementWindow = (statement = {}) => {
  const endAtRaw = statement?.cutoffAt || statement?.closedAt || statement?.periodEnd || null;
  const endAt = endAtRaw ? new Date(endAtRaw) : null;
  if (!endAt || Number.isNaN(endAt.getTime())) return null;

  const previousCutoff = statement?.previousCutoffAt ? new Date(statement.previousCutoffAt) : null;
  const periodStart = statement?.periodStart ? new Date(statement.periodStart) : null;
  const hasPreviousCutoff = previousCutoff && !Number.isNaN(previousCutoff.getTime());
  const hasPeriodStart = periodStart && !Number.isNaN(periodStart.getTime());

  const startAt = hasPreviousCutoff
    ? new Date(previousCutoff.getTime() + 1)
    : hasPeriodStart
    ? periodStart
    : new Date(endAt);

  if (startAt.getTime() > endAt.getTime()) return null;
  return { startAt, endAt };
};

const windowsOverlap = (left = null, right = null) => {
  if (!left || !right) return false;
  return left.startAt.getTime() <= right.endAt.getTime() && left.endAt.getTime() >= right.startAt.getTime();
};


const getStatementCursor = (statement = {}) => {
  const cutoffAt = statement?.cutoffAt ? new Date(statement.cutoffAt) : null;
  if (cutoffAt && !Number.isNaN(cutoffAt.getTime())) return cutoffAt;

  const closedAt = statement?.closedAt ? new Date(statement.closedAt) : null;
  if (closedAt && !Number.isNaN(closedAt.getTime())) return closedAt;

  return endOfDay(statement?.periodEnd);
};


const resolveCommissionIncomeAccount = async (businessId) => {
  await ensureSystemChartOfAccounts(businessId);

  const configured = await resolveConfiguredAccountingDefaultAccount({
    businessId,
    field: "managementCommissionIncomeAccount",
  });
  if (configured) return configured;

  const exact = await findSystemAccountByCode(businessId, "4210");
  if (exact) return exact;

  const fallback = await ChartOfAccount.findOne({
    business: businessId,
    isPosting: { $ne: false },
    isHeader: { $ne: true },
    type: "income",
    $or: [
      { name: { $regex: "^commission income$", $options: "i" } },
      { name: { $regex: "management fee income", $options: "i" } },
      { name: { $regex: "commission", $options: "i" } },
    ],
  }).lean();

  if (!fallback) {
    throw new Error("Commission Income account was not found for this business.");
  }

  return fallback;
};

export const postCommissionAccrualForProcessedStatement = async ({ processedStatement, approvedStatement, userId }) => {
  const commissionAmount = numberOrZero(processedStatement?.commissionAmount);
  const commissionTaxAmount = numberOrZero(processedStatement?.commissionTaxAmount);
  const commissionGrossAmount = numberOrZero(processedStatement?.commissionGrossAmount || commissionAmount + commissionTaxAmount);
  const netAmountDue = numberOrZero(processedStatement?.netAmountDue);
  if (!processedStatement?._id || !approvedStatement?._id || !userId || (commissionGrossAmount <= 0 && netAmountDue <= 0)) {
    return;
  }

  const existingCommission = await FinancialLedgerEntry.findOne({
    business: processedStatement.business,
    sourceTransactionType: "processed_statement",
    sourceTransactionId: String(processedStatement._id),
    category: "COMMISSION_CHARGE",
    status: { $ne: "reversed" },
  }).select("_id").lean();
  if (existingCommission && netAmountDue <= 0) return;
  const skipCommission = !!existingCommission || commissionGrossAmount <= 0;

  const { postEntry } = await import("../../services/ledgerPostingService.js");
  const transactionDate = processedStatement.cutoffAt || processedStatement.closedAt || new Date();
  const [propertyControlAccount, commissionIncomeAccount, companyTaxConfig] = await Promise.all([
    ensurePropertyControlAccount({ businessId: processedStatement.business, propertyId: processedStatement.property }),
    resolveCommissionIncomeAccount(processedStatement.business),
    getCompanyTaxConfiguration(processedStatement.business),
  ]);
  const outputVatAccount = !skipCommission && commissionTaxAmount > 0
    ? await resolveOutputVatAccount({ businessId: processedStatement.business, companyTaxConfig })
    : null;
  const journalGroupId = new mongoose.Types.ObjectId();
  const metadata = {
    commissionBasis: processedStatement.commissionBasis || "received",
    processedStatementId: String(processedStatement._id),
    sourceStatementNumber: processedStatement.sourceStatementNumber || approvedStatement.statementNumber || "",
    autoPostedOnProcessing: true,
    postingKind: "commission_accrual",
    commissionTaxMode: processedStatement.commissionTaxMode || "exclusive",
    commissionTaxRate: numberOrZero(processedStatement.commissionTaxRate),
    commissionTaxCodeKey: processedStatement.commissionTaxCodeKey || "no_tax",
  };

  const entries = [];
  const touchedAccounts = [String(propertyControlAccount._id)];
  // Declared here (not inside the block below) because the VAT leg further down
  // is a separate sibling `if` block that also needs to reference it as
  // metadata.offsetOfEntryId — a `const` scoped to the commission block only
  // made that a ReferenceError ("debitLeg is not defined") whenever a
  // landlord's commission actually had tax applied.
  let debitLeg;

  if (!skipCommission) {
    debitLeg = await postEntry({
      business: processedStatement.business,
      property: processedStatement.property,
      landlord: processedStatement.landlord,
      sourceTransactionType: "processed_statement",
      sourceTransactionId: processedStatement._id,
      transactionDate,
      statementPeriodStart: processedStatement.periodStart,
      statementPeriodEnd: processedStatement.periodEnd,
      category: "COMMISSION_CHARGE",
      amount: commissionGrossAmount,
      debit: commissionGrossAmount,
      credit: 0,
      direction: "debit",
      accountId: propertyControlAccount._id,
      journalGroupId,
      payer: "manager",
      receiver: "landlord",
      notes: `Commission accrued on statement processing ${processedStatement.sourceStatementNumber || approvedStatement.statementNumber || processedStatement._id}`,
      metadata: {
        ...metadata,
        postingRole: "property_control_charge",
      },
      createdBy: userId,
      approvedBy: userId,
      approvedAt: transactionDate,
      status: "approved",
    });

    const creditLeg = await postEntry({
      business: processedStatement.business,
      property: processedStatement.property,
      landlord: processedStatement.landlord,
      sourceTransactionType: "processed_statement",
      sourceTransactionId: processedStatement._id,
      transactionDate,
      statementPeriodStart: processedStatement.periodStart,
      statementPeriodEnd: processedStatement.periodEnd,
      category: "COMMISSION_CHARGE",
      amount: commissionAmount,
      debit: 0,
      credit: commissionAmount,
      direction: "credit",
      accountId: commissionIncomeAccount._id,
      journalGroupId,
      payer: "manager",
      receiver: "system",
      notes: `Commission income accrued on statement processing ${processedStatement.sourceStatementNumber || approvedStatement.statementNumber || processedStatement._id}`,
      metadata: {
        ...metadata,
        offsetOfEntryId: String(debitLeg._id),
        postingRole: "commission_income_accrual",
      },
      createdBy: userId,
      approvedBy: userId,
      approvedAt: transactionDate,
      status: "approved",
    });

    entries.push(debitLeg, creditLeg);
    touchedAccounts.push(String(commissionIncomeAccount._id));
  }

  if (!skipCommission && commissionTaxAmount > 0 && outputVatAccount?._id) {
    const taxLeg = await postEntry({
      business: processedStatement.business,
      property: processedStatement.property,
      landlord: processedStatement.landlord,
      sourceTransactionType: "processed_statement",
      sourceTransactionId: processedStatement._id,
      transactionDate,
      statementPeriodStart: processedStatement.periodStart,
      statementPeriodEnd: processedStatement.periodEnd,
      category: "COMMISSION_CHARGE",
      amount: commissionTaxAmount,
      debit: 0,
      credit: commissionTaxAmount,
      direction: "credit",
      accountId: outputVatAccount._id,
      journalGroupId,
      payer: "manager",
      receiver: "system",
      notes: `Commission VAT accrued on statement processing ${processedStatement.sourceStatementNumber || approvedStatement.statementNumber || processedStatement._id}`,
      metadata: {
        ...metadata,
        offsetOfEntryId: String(debitLeg._id),
        postingRole: "commission_output_vat",
      },
      createdBy: userId,
      approvedBy: userId,
      approvedAt: transactionDate,
      status: "approved",
    });
    entries.push(taxLeg);
    touchedAccounts.push(String(outputVatAccount._id));
  }

  // Post landlord remittance payable (CR 2110 / DR PCTRL) for the net amount due.
  // This creates the GL liability entry that matches what ProcessedStatement.balanceDue tracks.
  if (netAmountDue > 0) {
    const alreadyHasPayable = await FinancialLedgerEntry.findOne({
      business: processedStatement.business,
      sourceTransactionType: "processed_statement",
      sourceTransactionId: String(processedStatement._id),
      "metadata.postingKind": "landlord_payable_creation",
      status: { $ne: "reversed" },
    }).select("_id").lean();

    if (!alreadyHasPayable) {
      const landlordPayableAccount = await resolveLandlordRemittancePayableAccount(processedStatement.business);

      // netAmountDue is ALREADY net of (a) any future-recoverable advance recovered for this exact
      // period, and (b) any against-payable advance disbursed in this period — see
      // landlordStatementService.js's netRemittance formula (advanceRecoveriesTotal /
      // earlyPayoutsTotal), which subtracts both so the figure stays correct for its OTHER job:
      // capping how much payLandlord lets the company actually pay out. But BOTH kinds of advance
      // ALSO post their own real, immediate, fully balanced debit to 2110 the moment they're
      // processed (processLandlordAdvancementRecovery for future-recoverable — must run before this
      // period's statement can even be closed, see isPeriodClosedByProcessedStatement — and
      // postDisbursementIfMissing's against_payable branch for against-payable, immediately on
      // disbursement). Crediting 2110 for the already-net figure here would subtract the same
      // amount a second time, permanently understating the liability. The GL posting below is
      // grossed back up by whatever was already directly debited for this exact
      // property/landlord/period so the ledger ends up at the true remaining balance —
      // netAmountDue itself (and the payment cap it drives) is left untouched.
      const alreadyRecoveredAgg = await FinancialLedgerEntry.aggregate([
        {
          $match: {
            business: processedStatement.business,
            property: processedStatement.property,
            landlord: processedStatement.landlord,
            accountId: landlordPayableAccount._id,
            direction: "debit",
            status: "approved",
            "metadata.postingKind": { $in: ["landlord_advancement_recovery", "landlord_advance_against_payable"] },
            statementPeriodStart: { $gte: processedStatement.periodStart },
            statementPeriodEnd: { $lte: processedStatement.periodEnd },
          },
        },
        { $group: { _id: null, total: { $sum: "$debit" } } },
      ]);
      const alreadyRecoveredForPeriod = round2(alreadyRecoveredAgg[0]?.total || 0);
      const glAmountDue = round2(netAmountDue + alreadyRecoveredForPeriod);

      const payableJournalGroupId = new mongoose.Types.ObjectId();
      const payableMeta = {
        processedStatementId: String(processedStatement._id),
        postingKind: "landlord_payable_creation",
        autoPostedOnProcessing: true,
        ...(alreadyRecoveredForPeriod > 0 ? { grossedUpForAdvances: alreadyRecoveredForPeriod } : {}),
      };

      const payableDebit = await postEntry({
        business: processedStatement.business,
        property: processedStatement.property,
        landlord: processedStatement.landlord,
        sourceTransactionType: "processed_statement",
        sourceTransactionId: processedStatement._id,
        transactionDate,
        statementPeriodStart: processedStatement.periodStart,
        statementPeriodEnd: processedStatement.periodEnd,
        category: "LANDLORD_PAYABLE",
        amount: glAmountDue,
        debit: glAmountDue,
        credit: 0,
        direction: "debit",
        accountId: propertyControlAccount._id,
        journalGroupId: payableJournalGroupId,
        payer: "manager",
        receiver: "landlord",
        notes: `Landlord payable created for processed statement ${processedStatement._id}`,
        metadata: { ...payableMeta, postingRole: "property_control_payable_transfer" },
        createdBy: userId,
        approvedBy: userId,
        approvedAt: transactionDate,
        status: "approved",
      });

      const payableCredit = await postEntry({
        business: processedStatement.business,
        property: processedStatement.property,
        landlord: processedStatement.landlord,
        sourceTransactionType: "processed_statement",
        sourceTransactionId: processedStatement._id,
        transactionDate,
        statementPeriodStart: processedStatement.periodStart,
        statementPeriodEnd: processedStatement.periodEnd,
        category: "LANDLORD_PAYABLE",
        amount: glAmountDue,
        debit: 0,
        credit: glAmountDue,
        direction: "credit",
        accountId: landlordPayableAccount._id,
        journalGroupId: payableJournalGroupId,
        payer: "manager",
        receiver: "system",
        notes: `Landlord payable created for processed statement ${processedStatement._id}`,
        metadata: { ...payableMeta, postingRole: "landlord_remittance_payable", offsetOfEntryId: String(payableDebit._id) },
        createdBy: userId,
        approvedBy: userId,
        approvedAt: transactionDate,
        status: "approved",
      });

      entries.push(payableDebit, payableCredit);
      touchedAccounts.push(String(landlordPayableAccount._id));
    }
  }

  // Also refresh the PCTRL control account for this property so the CoA view
  // reflects the updated landlord payable balance.
  if (processedStatement.property) {
    const pctrlAcct = await ChartOfAccount.findOne({
      business: processedStatement.business,
      property: processedStatement.property,
      code: { $regex: /^PCTRL-/ },
    }).select("_id").lean();
    if (pctrlAcct) touchedAccounts.push(String(pctrlAcct._id));
  }

  await aggregateChartOfAccountBalances(processedStatement.business, touchedAccounts);

  return entries;
};

const reverseProcessedStatementLedgerEntries = async ({ statement, userId, reason }) => {
  if (!statement?._id || !userId) return [];

  const { postReversal } = await import("../../services/ledgerPostingService.js");
  const originalEntries = await FinancialLedgerEntry.find({
    business: statement.business,
    sourceTransactionType: "processed_statement",
    sourceTransactionId: String(statement._id),
    $or: [{ reversalOf: { $exists: false } }, { reversalOf: null }],
    status: "approved",
  }).select("_id accountId").lean();

  if (!originalEntries.length) return [];

  const results = await Promise.all(
    originalEntries.map((entry) =>
      postReversal({
        entryId: entry._id,
        reason: reason || `Processed statement ${statement._id} reversed`,
        userId,
      })
    )
  );

  const touchedAccountIds = new Set();
  originalEntries.forEach((entry) => {
    if (entry?.accountId) touchedAccountIds.add(String(entry.accountId));
  });
  results.forEach((result) => {
    if (result?.reversalEntry?.accountId) {
      touchedAccountIds.add(String(result.reversalEntry.accountId));
    }
  });

  if (touchedAccountIds.size > 0) {
    await aggregateChartOfAccountBalances(String(statement.business), Array.from(touchedAccountIds));
  }

  return results;
};

const hasActiveDownstreamPayments = async (statement) => {
  if (!statement?._id) return { blocked: false, count: 0, hasRecoveryActivity: false };

  const [paymentVoucherCount, recoveryEntryCount] = await Promise.all([
    PaymentVoucher.countDocuments({
      business: statement.business,
      $or: [
        { sourceProcessedStatement: statement._id },
        { reference: String(statement._id) },
      ],
      status: { $ne: "reversed" },
    }),
    FinancialLedgerEntry.countDocuments({
      business: statement.business,
      sourceTransactionType: "processed_statement_payment",
      status: "approved",
      reversalOf: null,
      "metadata.processedStatementId": String(statement._id),
      "metadata.postingKind": "landlord_recovery",
    }),
  ]);

  const paymentHistoryCount = Array.isArray(statement.paymentHistory)
    ? statement.paymentHistory.filter((row) => Number(row?.amount || 0) > 0).length
    : 0;

  const recoveryHistoryCount = Array.isArray(statement.recoveryHistory)
    ? statement.recoveryHistory.filter((row) => Number(row?.amount || 0) > 0).length
    : 0;

  const hasRecoveryActivity =
    recoveryHistoryCount > 0 || recoveryEntryCount > 0 || Number(statement.amountRecovered || 0) > 0;

  return {
    blocked:
      paymentVoucherCount > 0 ||
      paymentHistoryCount > 0 ||
      Number(statement.amountPaid || 0) > 0 ||
      hasRecoveryActivity,
    count: paymentVoucherCount + paymentHistoryCount + recoveryHistoryCount + recoveryEntryCount,
    hasRecoveryActivity,
  };
};

const hasLaterProcessedStatements = async (statement) => {
  if (!statement?._id) {
    return { blocked: false, count: 0, latestStatement: null };
  }

  const statementCursor = getStatementCursor(statement) || endOfDay(statement?.periodEnd) || endOfDay(statement?.closedAt);
  if (!statementCursor) {
    return { blocked: false, count: 0, latestStatement: null };
  }

  const candidates = await ProcessedStatement.find({
    business: statement.business,
    property: statement.property,
    landlord: statement.landlord,
    _id: { $ne: statement._id },
    status: { $ne: "reversed" },
    $or: [
      { cutoffAt: { $gt: statementCursor } },
      { cutoffAt: null, closedAt: { $gt: statementCursor } },
      { cutoffAt: null, closedAt: null, periodEnd: { $gt: statementCursor } },
    ],
  })
    .select("_id periodStart periodEnd cutoffAt closedAt status sourceStatement sourceStatementNumber")
    .sort({ cutoffAt: -1, closedAt: -1, periodEnd: -1 })
    .lean();

  const laterStatements = candidates.filter((candidate) => {
    const candidateCursor = getStatementCursor(candidate) || endOfDay(candidate?.periodEnd) || endOfDay(candidate?.closedAt);
    return candidateCursor && candidateCursor.getTime() > statementCursor.getTime();
  });

  return {
    blocked: laterStatements.length > 0,
    count: laterStatements.length,
    latestStatement: laterStatements[0] || null,
  };
};

const buildStatementSnapshotPayload = (statement, payload = {}) => {
  const workspace = statement?.metadata?.workspace || statement?.metadata || {};
  const summary = workspace?.summary || {};
  const totals = workspace?.totals || {};
  const expenseRows = workspace?.expenseRows || workspace?.deductionRows || [];
  const advanceRecoveryRows = workspace?.advanceRecoveryRows || [];
  const earlyPayoutRows = workspace?.earlyPayoutRows || [];
  const rows = workspace?.rows || [];
  const directToLandlordRows = workspace?.directToLandlordRows || [];

  return {
    statementType: payload.statementType || "final",
    totalRentInvoiced: numberOrZero(payload.totalRentInvoiced ?? summary.rentInvoiced ?? totals.invoicedRent),
    // Rent only — NOT rent + utilities (the old fallback here added utilityPaid/paidGarbage/paidWater
    // on top of paidRent, silently inflating this field above what landlordStatementService's own
    // `summary.totalRentReceived` says, which is the same rent-only figure the commission base, the
    // PDF, and every other correct reader of this statement use). summary.totalRentReceived is this
    // statement's authoritative rent-received figure; totals.paidRent is the last-resort fallback for a
    // payload that somehow carries neither.
    totalRentReceived: numberOrZero(
      payload.totalRentReceived ?? summary.totalRentReceived ?? totals.paidRent
    ),
    totalRentReceivedByManager: numberOrZero(payload.totalRentReceivedByManager ?? summary.managerCollections),
    totalRentReceivedByLandlord: numberOrZero(
      payload.totalRentReceivedByLandlord ?? summary.directToLandlordCollections
    ),
    totalUtilitiesCollected: numberOrZero(
      payload.totalUtilitiesCollected ??
        numberOrZero(totals.utilityPaid) +
        (numberOrZero(totals.utilityPaid) > 0
          ? 0
          : numberOrZero(totals.paidGarbage) + numberOrZero(totals.paidWater))
    ),
    depositsHeldByManager: numberOrZero(
      payload.depositsHeldByManager ?? summary.depositsHeldByManager
    ),
    depositsHeldByLandlord: numberOrZero(
      payload.depositsHeldByLandlord ?? summary.depositsHeldByLandlord
    ),
    unappliedPayments: numberOrZero(payload.unappliedPayments),
    commissionPercentage: numberOrZero(payload.commissionPercentage ?? summary.commissionPercentage),
    commissionBasis: payload.commissionBasis || summary.commissionBasis || "received",
    commissionAmount: numberOrZero(payload.commissionAmount ?? summary.commissionAmount),
    commissionTaxAmount: numberOrZero(payload.commissionTaxAmount ?? summary.commissionTaxAmount),
    commissionGrossAmount: numberOrZero(payload.commissionGrossAmount ?? summary.commissionGrossAmount ?? (summary.commissionAmount || 0) + (summary.commissionTaxAmount || 0)),
    commissionTaxMode: payload.commissionTaxMode || summary.commissionTaxMode || "exclusive",
    commissionTaxRate: numberOrZero(payload.commissionTaxRate ?? summary.commissionTaxRate),
    commissionTaxCodeKey: payload.commissionTaxCodeKey || summary.commissionTaxCodeKey || "no_tax",
    netAmountDue: numberOrZero(payload.netAmountDue ?? summary.amountPayableToLandlord ?? statement.closingBalance),
    totalExpenses: numberOrZero(payload.totalExpenses ?? summary.propertyExpenses),
    recurringDeductions: numberOrZero(payload.recurringDeductions),
    advanceRecoveries: numberOrZero(
      payload.advanceRecoveries ??
        summary.advanceRecoveries ??
        summary.totalAdvanceRecoveries ??
        advanceRecoveryRows.reduce((sum, item) => sum + numberOrZero(item?.amount), 0)
    ),
    earlyPayouts: numberOrZero(
      payload.earlyPayouts ??
        summary.alreadyPaidToLandlord ??
        summary.totalEarlyPayouts ??
        earlyPayoutRows.reduce((sum, item) => sum + numberOrZero(item?.amount), 0)
    ),
    expensesByCategory:
      payload.expensesByCategory ||
      expenseRows.reduce((acc, item) => {
        const key = item?.category || "other";
        acc[key] = numberOrZero(acc[key]) + numberOrZero(item?.amount);
        return acc;
      }, {}),
    netAfterExpenses: numberOrZero(payload.netAfterExpenses ?? summary.netStatement ?? statement.closingBalance),
    amountPayableByLandlordToManager: numberOrZero(
      payload.amountPayableByLandlordToManager ?? summary.amountPayableByLandlordToManager
    ),
    summaryBuckets: payload.summaryBuckets || summary,
    workspaceSnapshot: payload.workspaceSnapshot || workspace || {},
    financialEvents:
      payload.financialEvents ||
      expenseRows.map((item) => ({
        eventType: item?.category || "expense",
        bucket: "statement_deduction",
        amount: numberOrZero(item?.amount),
        date: item?.date || statement.periodEnd,
        reference: item?.sourceId || null,
        meta: { description: item?.description || item?.name || "Expense" },
      })),
    isNegativeStatement: Boolean(payload.isNegativeStatement ?? summary.isNegativeStatement),
    occupiedUnits: numberOrZero(payload.occupiedUnits ?? summary.occupiedUnits),
    vacantUnits: numberOrZero(payload.vacantUnits ?? summary.vacantUnits),
    tenantRows:
      payload.tenantRows ||
      rows.map((row) => ({
        unit: row?.unit || row?.unitNumber || "",
        tenantName: row?.tenantName || "",
        rentPerMonth: numberOrZero(row?.perMonth),
        openingBalance: numberOrZero(row?.openingBalance),
        totalInvoiced: numberOrZero(row?.invoicedRent) + resolveRowUtilityTotal(row, "invoiced"),
        txnNo: Array.isArray(row?.referenceNumbers) ? row.referenceNumbers.join(", ") : row?.txnNo || "",
        totalReceived: numberOrZero(row?.paidRent) + resolveRowUtilityTotal(row, "paid"),
        closingBalance: numberOrZero(row?.closingBalance),
      })),
    notes: payload.notes || `${payload.statementType || "final"} statement processed from live cut-off snapshot`,
    managerDirectReceiptsCount: directToLandlordRows.length,
  };
};

const normalizeProcessedStatementSnapshot = (snapshot = {}) => {
  const rawNetAmountDue = numberOrZero(snapshot.netAmountDue);
  const rawNetAfterExpenses =
    snapshot.netAfterExpenses !== undefined ? Number(snapshot.netAfterExpenses || 0) : rawNetAmountDue;
  const explicitNegativeRecovery = Math.max(numberOrZero(snapshot.amountPayableByLandlordToManager), 0);
  const isNegative =
    Boolean(snapshot.isNegativeStatement) ||
    explicitNegativeRecovery > 0 ||
    rawNetAmountDue < 0 ||
    rawNetAfterExpenses < 0;

  return {
    ...snapshot,
    netAmountDue: isNegative ? 0 : Math.max(rawNetAmountDue, 0),
    netAfterExpenses: rawNetAfterExpenses,
    isNegativeStatement: isNegative,
    amountPayableByLandlordToManager: isNegative
      ? explicitNegativeRecovery || Math.abs(Math.min(rawNetAmountDue, rawNetAfterExpenses, 0))
      : 0,
  };
};

export const closeStatement = async (req, res, next) => {
  try {
    const payload = req.body || {};
    const statementId = payload.statementId || payload.sourceStatement || payload.sourceStatementId || null;

    let approvedStatement = null;
    let business = payload.business || payload.businessId || req.user?.company || null;
    let landlord = payload.landlord || payload.landlordId || null;
    let property = payload.property || payload.propertyId || null;
    let periodStart = payload.periodStart;
    let periodEnd = payload.periodEnd;

    let scopedBusinessId = null;
    try {
      scopedBusinessId = resolveScopedBusinessId(req, business || null);
      if (scopedBusinessId) {
        business = scopedBusinessId;
      }
    } catch (scopeError) {
      return res.status(scopeError.statusCode || 403).json({ message: scopeError.message });
    }

    if (statementId) {
      const scopedStatementQuery = { _id: statementId };
      if (scopedBusinessId) {
        scopedStatementQuery.business = scopedBusinessId;
      }

      approvedStatement = await LandlordStatement.findOne(scopedStatementQuery).lean();
      if (!approvedStatement) {
        return next(createError(404, "Approved statement snapshot not found"));
      }
      if (!["approved", "sent"].includes(String(approvedStatement.status || ""))) {
        return next(createError(400, "Only approved or sent statements can be processed"));
      }

      business = business || approvedStatement.business;

      try {
        const verifiedBusinessId = resolveScopedBusinessId(req, business || approvedStatement.business || null);
        if (verifiedBusinessId) {
          business = verifiedBusinessId;
        }
      } catch (scopeError) {
        return next(createError(scopeError.statusCode || 403, scopeError.message));
      }

      landlord = landlord || approvedStatement.landlord;
      property = property || approvedStatement.property;
      periodStart = periodStart || approvedStatement.periodStart;
      periodEnd = periodEnd || approvedStatement.periodEnd;
    }

    if ((!landlord || !business) && property) {
      const propertyContext = await resolvePropertyLandlord(property);
      if (propertyContext) {
        business = business || propertyContext.businessId;
        landlord = landlord || propertyContext.landlordId;
      }
    }

    const userId = await resolveActorUserId(req, business);

    if (!business || !landlord || !property || !periodStart || !periodEnd || !userId) {
      return next(createError(400, "Missing required fields"));
    }

    const start = startOfDay(periodStart);
    const end = endOfDay(periodEnd);
    if (!start || !end) {
      return next(createError(400, "Invalid periodStart or periodEnd"));
    }

    if (start.getTime() > end.getTime()) {
      return next(createError(400, "periodStart cannot be after periodEnd"));
    }

    // Fetch property mode check and last processed statement in parallel.
    const [propertyForModeCheck, lastProcessed] = await Promise.all([
      Property.findById(property).select("letManage propertyName").lean(),
      ProcessedStatement.findOne({
        business,
        landlord,
        property,
        status: { $ne: "reversed" },
      })
        .sort({ cutoffAt: -1, closedAt: -1, periodEnd: -1 })
        .select("cutoffAt closedAt periodEnd periodStart")
        .lean(),
    ]);

    // Block processed statement creation for pure Letting-mode properties only.
    if (propertyForModeCheck && String(propertyForModeCheck.letManage || "").trim().toLowerCase() === "letting") {
      return next(createError(400, `Processed statements are not available for Letting-only properties (${propertyForModeCheck.propertyName || property}). Switch the property to Managing or Both mode to generate landlord disbursements.`));
    }

    if (lastProcessed) {
      const lastCutoff = lastProcessed.cutoffAt || lastProcessed.closedAt || lastProcessed.periodEnd;
      if (lastCutoff) {
        const lastCutoffDate = new Date(lastCutoff);
        const expectedStart = new Date(lastCutoffDate.getTime() + 1);
        expectedStart.setHours(0, 0, 0, 0);

        if (start.getTime() < expectedStart.getTime()) {
          const fmt = (d) => d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
          return res.status(400).json({
            message: `Period start (${fmt(start)}) overlaps the previous statement which closed on ${fmt(lastCutoffDate)}. The next period must start on ${fmt(expectedStart)} or later.`,
            expectedPeriodStart: expectedStart.toISOString(),
          });
        }
      }
    }

    const processingCutoffAt = resolveProcessedStatementCutoffAt(
      end,
      payload.cutoffAt || payload.closedAt || null
    );

    if (!processingCutoffAt) {
      return next(createError(400, "Unable to resolve a valid statement cut-off time."));
    }

    const now = new Date();
    if (processingCutoffAt.getTime() > now.getTime()) {
      return next(createError(400, "Statement dates cannot be in the future. Process statements only up to the current moment."));
    }

    if (approvedStatement?._id) {
      await ProcessedStatement.updateMany(
        {
          business,
          sourceStatement: approvedStatement._id,
          status: "reversed",
        },
        {
          $set: {
            reversedSourceStatement: approvedStatement._id,
            reversedSourceStatementNumber:
              approvedStatement.statementNumber || approvedStatement.sourceStatementNumber || null,
            sourceStatement: null,
          },
        }
      );

      const duplicateBySource = await ProcessedStatement.findOne({
        business,
        sourceStatement: approvedStatement._id,
        status: { $ne: "reversed" },
      });

      if (duplicateBySource) {
        if (!duplicateBySource.managementFeeInvoiceNumber && numberOrZero(duplicateBySource.commissionAmount) > 0) {
          try {
            const invoiceNo = await generateManagementFeeInvoiceNumber(business, duplicateBySource.periodEnd);
            await ProcessedStatement.updateOne({ _id: duplicateBySource._id }, { $set: { managementFeeInvoiceNumber: invoiceNo } });
          } catch (_) {}
        }

        const hydratedExistingStatement =
          (await hydrateProcessedStatementForResponse(duplicateBySource)) || duplicateBySource;

        return res.status(200).json({
          success: true,
          message: "This approved statement had already been processed. Returning the existing processed record.",
          statement: hydratedExistingStatement,
          duplicate: true,
        });
      }
    }

    let generatedStatementData = null;
    if (approvedStatement?._id) {
      generatedStatementData = await generateLandlordStatement({
        propertyId: property,
        landlordId: landlord,
        statementPeriodStart: start,
        statementPeriodEnd: end,
        cutoffAt: processingCutoffAt,
      });
    }

    const actualPeriodStart = generatedStatementData?.periodStart || start;
    const actualPeriodEnd = generatedStatementData?.periodEnd || processingCutoffAt || end;

    if (
      !actualPeriodStart ||
      !actualPeriodEnd ||
      Number.isNaN(new Date(actualPeriodStart).getTime()) ||
      Number.isNaN(new Date(actualPeriodEnd).getTime())
    ) {
      return next(createError(400, "Resolved processed statement period is invalid."));
    }

    const requestedWindow = {
      startAt: new Date(actualPeriodStart),
      endAt: new Date(actualPeriodEnd),
    };

    if (requestedWindow.startAt.getTime() > requestedWindow.endAt.getTime()) {
      return next(createError(400, "Resolved processed statement period is invalid."));
    }

    const candidateStatements = await ProcessedStatement.find({
      business,
      landlord,
      property,
      status: { $ne: "reversed" },
      $or: [
        { cutoffAt: { $gte: startOfDay(actualPeriodStart) || actualPeriodStart } },
        { periodEnd: { $gte: startOfDay(actualPeriodStart) || actualPeriodStart } },
      ],
    })
      .select("_id periodStart periodEnd previousCutoffAt sourceStatement status cutoffAt closedAt")
      .sort({ cutoffAt: -1, closedAt: -1, periodEnd: -1 })
      .lean();

    const overlappingStatement = candidateStatements.find((item) =>
      windowsOverlap(resolveStoredStatementWindow(item), requestedWindow)
    );

    if (overlappingStatement) {
      return res.status(400).json({
        message: "A processed statement already exists that overlaps this cut-off period. Reverse the overlapping statement first.",
        statement: overlappingStatement,
      });
    }

    const snapshotData = normalizeProcessedStatementSnapshot(
      approvedStatement
        ? buildStatementSnapshotPayload(
            {
              ...approvedStatement,
              openingBalance: numberOrZero(
                generatedStatementData?.openingBalance ?? approvedStatement?.openingBalance
              ),
              closingBalance: numberOrZero(
                generatedStatementData?.closingBalance ?? approvedStatement?.closingBalance
              ),
              metadata: {
                ...(approvedStatement?.metadata || {}),
                workspace: generatedStatementData?.metadata || approvedStatement?.metadata?.workspace || {},
              },
            },
            payload
          )
        : {
            statementType: payload.statementType || "provisional",
            totalRentInvoiced: numberOrZero(payload.totalRentInvoiced),
            totalRentReceived: numberOrZero(payload.totalRentReceived),
            totalRentReceivedByManager: numberOrZero(payload.totalRentReceivedByManager),
            totalRentReceivedByLandlord: numberOrZero(payload.totalRentReceivedByLandlord),
            totalUtilitiesCollected: numberOrZero(payload.totalUtilitiesCollected),
            depositsHeldByManager: numberOrZero(payload.depositsHeldByManager),
            depositsHeldByLandlord: numberOrZero(payload.depositsHeldByLandlord),
            unappliedPayments: numberOrZero(payload.unappliedPayments),
            commissionPercentage: numberOrZero(payload.commissionPercentage),
            commissionBasis: payload.commissionBasis || "received",
            commissionAmount: numberOrZero(payload.commissionAmount),
            commissionTaxAmount: numberOrZero(payload.commissionTaxAmount),
            commissionGrossAmount: numberOrZero(payload.commissionGrossAmount ?? (payload.commissionAmount || 0) + (payload.commissionTaxAmount || 0)),
            commissionTaxMode: payload.commissionTaxMode || "exclusive",
            commissionTaxRate: numberOrZero(payload.commissionTaxRate),
            commissionTaxCodeKey: payload.commissionTaxCodeKey || "no_tax",
            netAmountDue: numberOrZero(payload.netAmountDue),
            totalExpenses: numberOrZero(payload.totalExpenses),
            recurringDeductions: numberOrZero(payload.recurringDeductions),
            advanceRecoveries: numberOrZero(payload.advanceRecoveries),
            earlyPayouts: numberOrZero(payload.earlyPayouts),
            expensesByCategory: payload.expensesByCategory || {},
            netAfterExpenses: numberOrZero(payload.netAfterExpenses ?? payload.netAmountDue),
            amountPayableByLandlordToManager: numberOrZero(payload.amountPayableByLandlordToManager),
            summaryBuckets: payload.summaryBuckets || {},
            financialEvents: Array.isArray(payload.financialEvents) ? payload.financialEvents : [],
            isNegativeStatement: Boolean(payload.isNegativeStatement),
            occupiedUnits: numberOrZero(payload.occupiedUnits),
            vacantUnits: numberOrZero(payload.vacantUnits),
            tenantRows: Array.isArray(payload.tenantRows) ? payload.tenantRows : [],
            notes: payload.notes || null,
          }
    );

    const newStatement = new ProcessedStatement({
      business,
      landlord,
      property,
      sourceStatement: approvedStatement?._id || null,
      sourceStatementNumber: approvedStatement?.statementNumber || null,
      periodStart: actualPeriodStart,
      periodEnd: actualPeriodEnd,
      cutoffAt: actualPeriodEnd,
      previousCutoffAt: generatedStatementData?.metadata?.previousCutoffAt || null,
      ...snapshotData,
      status: snapshotData.netAmountDue > 0 ? "unpaid" : "processed",
      amountPaid: 0,
      balanceDue: snapshotData.netAmountDue > 0 ? snapshotData.netAmountDue : 0,
      paymentHistory: [],
      closedBy: userId,
      closedAt: now,
    });

    if (numberOrZero(snapshotData.commissionAmount) > 0) {
      try {
        newStatement.managementFeeInvoiceNumber = await generateManagementFeeInvoiceNumber(business, actualPeriodEnd);
      } catch (_) {
        // non-fatal — statement still saves without an invoice number
      }
    }

    let savedStatement = null;

    try {
      savedStatement = await newStatement.save();
    } catch (error) {
      if (approvedStatement?._id && isDuplicateKeyError(error)) {
        const existingProcessedStatement = await ProcessedStatement.findOne({
          business,
          sourceStatement: approvedStatement._id,
          status: { $ne: "reversed" },
        });

        if (existingProcessedStatement) {
          if (!existingProcessedStatement.managementFeeInvoiceNumber && numberOrZero(existingProcessedStatement.commissionAmount) > 0) {
            try {
              const invoiceNo = await generateManagementFeeInvoiceNumber(business, existingProcessedStatement.periodEnd);
              await ProcessedStatement.updateOne({ _id: existingProcessedStatement._id }, { $set: { managementFeeInvoiceNumber: invoiceNo } });
            } catch (_) {}
          }

          if (numberOrZero(existingProcessedStatement.commissionAmount) > 0 || numberOrZero(existingProcessedStatement.netAmountDue) > 0) {
            await postCommissionAccrualForProcessedStatement({
              processedStatement: existingProcessedStatement,
              approvedStatement,
              userId,
            });
          }

          const hydratedExistingStatement =
            (await hydrateProcessedStatementForResponse(existingProcessedStatement)) || existingProcessedStatement;

          return res.status(200).json({
            success: true,
            message: "This approved statement had already been processed. Returning the existing processed record.",
            statement: hydratedExistingStatement,
            duplicate: true,
          });
        }
      }

      throw error;
    }

    if (approvedStatement?._id && (numberOrZero(snapshotData.commissionAmount) > 0 || numberOrZero(snapshotData.netAmountDue) > 0)) {
      try {
        await postCommissionAccrualForProcessedStatement({
          processedStatement: savedStatement,
          approvedStatement,
          userId,
        });
      } catch (glError) {
        // Roll back both the saved statement and any GL entries partially posted before the failure.
        await Promise.all([
          ProcessedStatement.deleteOne({ _id: savedStatement._id }).catch(() => {}),
          FinancialLedgerEntry.deleteMany({
            sourceTransactionType: "processed_statement",
            sourceTransactionId: String(savedStatement._id),
          }).catch(() => {}),
        ]);
        throw glError;
      }
    }

    // Freeze the per-tenant Bal B/F carry-forward NOW — at Process time, not Approve time
    // (see writeStatementTenantBalanceSnapshots) — using the FRESH regeneration computed
    // above (generatedStatementData) rather than whatever was on the statement back when
    // it was approved, since real receipts/invoices may have landed in the gap between
    // approval and processing. A failure here must roll back the same way a GL failure
    // does: a processed statement with no matching balance snapshot leaves every future
    // statement for this property silently unable to find where the tenant ledger left off.
    if (approvedStatement?._id) {
      try {
        await writeStatementTenantBalanceSnapshots(approvedStatement, {
          periodEndOverride: actualPeriodEnd,
          workspaceOverride: generatedStatementData?.metadata || approvedStatement?.metadata?.workspace || null,
        });
      } catch (snapshotError) {
        await Promise.all([
          ProcessedStatement.deleteOne({ _id: savedStatement._id }).catch(() => {}),
          FinancialLedgerEntry.deleteMany({
            sourceTransactionType: "processed_statement",
            sourceTransactionId: String(savedStatement._id),
          }).catch(() => {}),
        ]);
        throw snapshotError;
      }
    }

    savedStatement = (await hydrateProcessedStatementForResponse(savedStatement)) || savedStatement;
    // processing changes the source statement's status (a new document version): pre-render it
    if (approvedStatement?._id) warmStatementPdf(approvedStatement._id, approvedStatement.business || business);

    res.status(201).json({
      success: true,
      message: "Statement processed successfully",
      statement: savedStatement,
    });
  } catch (error) {
    console.error("Close statement error:", error?.message || error, error?.stack || "");
    const statusCode = error?.statusCode || error?.status || 500;
    res.status(statusCode).json({
      message: error?.message || "Error closing statement",
      error: error?.message,
      code: error?.code || undefined,
    });
  }
};

export const getStatementsByBusiness = async (req, res, next) => {
  try {
    const { businessId } = req.params;
    const { status, landlord, property, month, tab, search, sortBy, monthFrom, monthTo, commissionStatus } = req.query;
    const scopedBusinessId = resolveScopedBusinessId(req, businessId);
    const query = { business: scopedBusinessId };

    if (status && ["paid", "unpaid", "processed", "part_paid", "reversed"].includes(status)) {
      query.status = status;
    }
    if (landlord) query.landlord = landlord;
    if (property) query.property = property;
    if (month) {
      const [year, monthNum] = String(month).split("-");
      query.periodEnd = {
        $gte: new Date(year, Number(monthNum) - 1, 1),
        $lte: new Date(year, Number(monthNum), 0, 23, 59, 59, 999),
      };
    }

    // Date-range filter on closedAt (used by commission report for monthFrom/monthTo ranges)
    if (monthFrom || monthTo) {
      const closedAtRange = {};
      if (monthFrom) {
        const [y, m] = String(monthFrom).split("-");
        closedAtRange.$gte = new Date(Number(y), Number(m) - 1, 1);
      }
      if (monthTo) {
        const [y, m] = String(monthTo).split("-");
        closedAtRange.$lte = new Date(Number(y), Number(m), 0, 23, 59, 59, 999);
      }
      if (Object.keys(closedAtRange).length) query.closedAt = closedAtRange;
    }

    // Tab-based filtering pushed to DB (overrides any status param)
    if (tab === "outstanding") {
      query.status = { $in: ["unpaid", "part_paid"] };
      query.isNegativeStatement = { $ne: true };
    } else if (tab === "recoveries") {
      query.isNegativeStatement = true;
      query.status = { $ne: "reversed" };
    } else if (tab === "paid") {
      query.status = "paid";
      query.isNegativeStatement = { $ne: true };
    } else if (tab === "processed") {
      // netAmountDue was already <= 0 when this statement was created, so nothing was
      // ever owed — distinct from "paid" (was owed, then settled by an actual landlord
      // payment). Previously had no tab at all: not unpaid/part_paid, not negative, not
      // literally "paid" — making it permanently unreachable in this list, including its
      // Reverse action, which only renders for rows this query returns.
      //
      // isNegativeStatement exclusion added: a NEGATIVE statement is ALSO born with
      // status "processed" (closeStatement sets status from netAmountDue, and
      // normalizeProcessedStatementSnapshot forces netAmountDue to 0 for every negative
      // statement — so this is the one status value every negative statement starts with,
      // and recordRecoveryFromLandlord never changes .status afterwards either, so it
      // STAYS "processed" even once fully recovered). Without this exclusion, every
      // negative statement — both still-owed and already-recovered — showed up here too,
      // duplicating the Recoveries tab's own rows under a tab whose whole point was meant
      // to be "nothing was ever owed, in either direction".
      query.status = "processed";
      query.isNegativeStatement = { $ne: true };
    } else if (tab === "management_fees") {
      query.commissionGrossAmount = { $gt: 0 };
      query.status = { $ne: "reversed" };
    }

    // Commission-report status semantics (applied only when no tab filter is active)
    if (!tab && commissionStatus) {
      if (commissionStatus === "recognized") {
        query.status = { $ne: "reversed" };
      } else if (commissionStatus === "reversed") {
        query.status = "reversed";
      }
    }

    // Nothing above set a status filter (no tab, no status, no commissionStatus) — reversed
    // statements are kept for the audit trail but stay out of the working list by default.
    if (!query.status) {
      query.status = { $ne: "reversed" };
    }

    // Resolve search into a DB-level filter BEFORE pagination — filtering the
    // already skip/limit'ed page in JS undercounted results and broke `total`/`pages`.
    if (search) {
      const term = String(search).trim();
      if (term) {
        const regex = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
        const [matchingLandlords, matchingProperties] = await Promise.all([
          Landlord.find({ company: scopedBusinessId, landlordName: regex }).select("_id").lean(),
          Property.find({ business: scopedBusinessId, $or: [{ propertyCode: regex }, { propertyName: regex }] }).select("_id").lean(),
        ]);
        query.$or = [
          { landlord: { $in: matchingLandlords.map((l) => l._id) } },
          { property: { $in: matchingProperties.map((p) => p._id) } },
          { managementFeeInvoiceNumber: regex },
          { sourceStatementNumber: regex },
        ];
      }
    }

    const { page: pageNum, limit: limitNum, skip } = parsePagination(req, { defaultLimit: 50, maxLimit: 500 });
    const sortOrder = sortBy === "date-asc" ? { closedAt: 1 } : { closedAt: -1 };

    const [statements, total] = await Promise.all([
      ProcessedStatement.find(query)
        .populate([
          { path: "landlord", select: "landlordName firstName lastName" },
          { path: "property", select: "propertyCode propertyName name commissionPaymentMode commissionFixedAmount commissionPercentage commissionRecognitionBasis" },
          { path: "business", select: "companyName name" },
          { path: "sourceStatement", select: "statementNumber status approvedAt" },
          { path: "reversedSourceStatement", select: "statementNumber status approvedAt" },
          { path: "reversedBy", select: "username email surname otherNames" },
        ])
        .sort(sortOrder)
        .skip(skip)
        .limit(limitNum)
        .lean(),
      ProcessedStatement.countDocuments(query),
    ]);

    // Lazy backfill: assign invoice numbers to any management_fees statements that are missing one
    if (tab === "management_fees") {
      const missing = statements.filter((s) => Number(s.commissionGrossAmount || 0) > 0 && !s.managementFeeInvoiceNumber);
      if (missing.length > 0) {
        await Promise.all(
          missing.map(async (s) => {
            try {
              const invoiceNo = await generateManagementFeeInvoiceNumber(String(s.business?._id || s.business), s.periodEnd);
              await ProcessedStatement.updateOne(
                { _id: s._id, $or: [{ managementFeeInvoiceNumber: { $exists: false } }, { managementFeeInvoiceNumber: null }, { managementFeeInvoiceNumber: "" }] },
                { $set: { managementFeeInvoiceNumber: invoiceNo } }
              );
              s.managementFeeInvoiceNumber = invoiceNo;
            } catch (backfillErr) {
              console.error("Management fee invoice backfill error for", String(s._id), ":", backfillErr?.message || backfillErr);
            }
          })
        );
      }
    }

    const lastSmsByStatement = await getLastSentByRecord({ businessId: scopedBusinessId, contextTypes: ["processed_statement", "management_fee_invoice", "landlord_payment"], recordIds: statements.map((st) => st._id) });
    const statementsWithSms = statements.map((st) => ({ ...st, lastSmsAt: lastSmsByStatement.get(String(st._id))?.sms || null, lastEmailAt: lastSmsByStatement.get(String(st._id))?.email || null }));

    res.status(200).json({
      success: true,
      statements: statementsWithSms,
      total,
      page: pageNum,
      pages: Math.ceil(total / limitNum),
      limit: limitNum,
    });
  } catch (error) {
    next(error);
  }
};

export const getStatementById = async (req, res, next) => {
  try {
    const { statementId } = req.params;
    const statement = await findScopedProcessedStatementById(req, statementId, [
      { path: "landlord" },
      { path: "property" },
      { path: "business", select: "companyName address phone email" },
      { path: "closedBy", select: "username email" },
      { path: "reversedBy", select: "username email surname otherNames" },
      { path: "sourceStatement", select: "statementNumber status periodStart periodEnd approvedAt" },
      { path: "reversedSourceStatement", select: "statementNumber status periodStart periodEnd approvedAt" },
    ]);
    if (!statement) return next(createError(404, "Statement not found"));
    res.status(200).json({ success: true, statement });
  } catch (error) {
    next(error);
  }
};

export const updateStatement = async (req, res, next) => {
  try {
    const { statementId } = req.params;
    const { status, amountPaid, paidDate, paymentMethod, paymentReference, notes } = req.body;
    const statement = await findScopedProcessedStatementById(req, statementId);
    if (!statement) return next(createError(404, "Statement not found"));

    if (statement.status === "reversed") {
      return next(createError(400, "Reversed statements cannot be edited"));
    }

    const nextAmountPaid = amountPaid !== undefined ? numberOrZero(amountPaid) : numberOrZero(statement.amountPaid);
    const due = numberOrZero(statement.netAmountDue);
    const actorUserId = await resolveActorUserId(req, String(statement.business || ""));
    const isNegativeStatement =
      Boolean(statement.isNegativeStatement) || numberOrZero(statement.amountPayableByLandlordToManager) > 0;

    if (isNegativeStatement && (amountPaid !== undefined || ["paid", "unpaid", "part_paid"].includes(status))) {
      return next(createError(400, "This processed statement is negative. The landlord owes the manager, so landlord payment status updates are not allowed here."));
    }

    if (status && ["paid", "unpaid", "processed", "part_paid"].includes(status)) {
      statement.status = isNegativeStatement ? "processed" : status;
    }

    if (amountPaid !== undefined) {
      statement.amountPaid = nextAmountPaid;

      if (nextAmountPaid > 0) {
        statement.paymentHistory = [
          ...(Array.isArray(statement.paymentHistory) ? statement.paymentHistory : []),
          {
            amount: nextAmountPaid,
            paymentDate: paidDate ? new Date(paidDate) : new Date(),
            paymentMethod: paymentMethod || statement.paymentMethod || null,
            paymentReference: paymentReference || null,
            notes: notes || null,
            createdBy: actorUserId || null,
          },
        ];
      }

      statement.balanceDue = Math.max(0, due - nextAmountPaid);

      if (due <= 0) {
        statement.status = "processed";
      } else if (nextAmountPaid <= 0) {
        statement.status = "unpaid";
      } else if (nextAmountPaid < due) {
        statement.status = "part_paid";
      } else {
        statement.status = "paid";
      }
    }

    if (paidDate) statement.paidDate = new Date(paidDate);
    if (paymentMethod) statement.paymentMethod = paymentMethod;
    if (paymentReference) statement.paymentReference = paymentReference;
    if (notes !== undefined) statement.notes = notes;

    const updatedStatement = await statement.save();
    await updatedStatement.populate([
      { path: "landlord", select: "landlordName firstName lastName" },
      { path: "property", select: "propertyCode propertyName name commissionPaymentMode commissionFixedAmount commissionPercentage commissionRecognitionBasis" },
      { path: "business", select: "companyName name" },
      { path: "sourceStatement", select: "statementNumber status approvedAt" },
      { path: "reversedSourceStatement", select: "statementNumber status approvedAt" },
      { path: "reversedBy", select: "username email surname otherNames" },
    ]);
    res.status(200).json({ success: true, message: "Statement updated successfully", statement: updatedStatement });
  } catch (error) {
    next(error);
  }
};

export const reverseStatement = async (req, res, next) => {
  try {
    const { statementId } = req.params;
    const reason = String(req.body?.reason || "Processed statement reversed").trim();
    const statement = await findScopedProcessedStatementById(req, statementId);

    if (!statement) return next(createError(404, "Statement not found"));
    if (statement.status === "reversed") {
      return next(createError(400, "Statement is already reversed"));
    }

    const { blocked, hasRecoveryActivity } = await hasActiveDownstreamPayments(statement);
    if (blocked) {
      return next(createError(400, hasRecoveryActivity
        ? "This processed statement already has landlord recovery activity. Reverse the related recovery posting(s) first."
        : "This processed statement already has landlord payment activity. Reverse the related payment voucher(s) first."));
    }

    const laterProcessedContext = await hasLaterProcessedStatements(statement);
    if (laterProcessedContext.blocked) {
      const laterStatement = laterProcessedContext.latestStatement;
      return next(createError(400, laterStatement
        ? `A newer processed statement already exists for this property/landlord window (${laterStatement.sourceStatementNumber || laterStatement._id}). Reverse the newer processed statement first to keep settlement cut-offs consistent.`
        : "A newer processed statement already exists for this property/landlord window. Reverse the newer processed statement first to keep settlement cut-offs consistent."));
    }

    const actorUserId = await resolveActorUserId(req, String(statement.business || ""));
    const reversals = await reverseProcessedStatementLedgerEntries({
      statement,
      userId: actorUserId,
      reason,
    });

    const reversalTimestamp = new Date();

    statement.status = "reversed";
    statement.reversedAt = reversalTimestamp;
    statement.reversedBy = actorUserId;
    statement.reversalReason = reason || "Processed statement reversed";
    if (!statement.reversedSourceStatement && statement.sourceStatement) {
      statement.reversedSourceStatement = statement.sourceStatement;
    }
    if (!statement.reversedSourceStatementNumber && statement.sourceStatementNumber) {
      statement.reversedSourceStatementNumber = statement.sourceStatementNumber;
    }
    statement.sourceStatement = null;
    await statement.save();

    await statement.populate([
      { path: "landlord", select: "landlordName firstName lastName" },
      { path: "property", select: "propertyCode propertyName name commissionPaymentMode commissionFixedAmount commissionPercentage commissionRecognitionBasis" },
      { path: "business", select: "companyName name" },
      { path: "sourceStatement", select: "statementNumber status approvedAt" },
      { path: "reversedSourceStatement", select: "statementNumber status approvedAt" },
      { path: "reversedBy", select: "username email surname otherNames" },
    ]);

    res.status(200).json({
      success: true,
      message: "Processed statement reversed successfully",
      statement,
      reversedLedgerEntries: reversals.map((row) => row?.reversalEntry?._id).filter(Boolean),
      reopenDraftContext: {
        propertyId: statement?.property?._id || statement?.property || null,
        landlordId: statement?.landlord?._id || statement?.landlord || null,
        statementType: statement?.statementType || "provisional",
        periodStart: statement?.periodStart || null,
        periodEnd: reversalTimestamp,
        statementStartAt: statement?.periodStart || null,
        statementEndAt: reversalTimestamp,
        cutoffAt: reversalTimestamp,
        sourceStatementId:
          statement?.reversedSourceStatement?._id || statement?.reversedSourceStatement || null,
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * Admin-only force-reverse: bypasses hasLaterProcessedStatements so an operator can
 * reverse an out-of-order PS (e.g. triple-posted commission cleanup). Still blocks on
 * active downstream payments/recoveries.
 */
export const adminForceReverseStatement = async (req, res, next) => {
  try {
    const { statementId } = req.params;
    const reason = String(req.body?.reason || "Admin force-reverse: correcting data error").trim();
    const statement = await findScopedProcessedStatementById(req, statementId);

    if (!statement) return next(createError(404, "Statement not found"));
    if (statement.status === "reversed") {
      return next(createError(400, "Statement is already reversed"));
    }

    const { blocked, hasRecoveryActivity } = await hasActiveDownstreamPayments(statement);
    if (blocked) {
      return next(createError(400, hasRecoveryActivity
        ? "This processed statement already has landlord recovery activity. Reverse the related recovery posting(s) first."
        : "This processed statement already has landlord payment activity. Reverse the related payment voucher(s) first."));
    }

    const actorUserId = await resolveActorUserId(req, String(statement.business || ""));
    const reversals = await reverseProcessedStatementLedgerEntries({
      statement,
      userId: actorUserId,
      reason,
    });

    const reversalTimestamp = new Date();

    statement.status = "reversed";
    statement.reversedAt = reversalTimestamp;
    statement.reversedBy = actorUserId;
    statement.reversalReason = reason;
    if (!statement.reversedSourceStatement && statement.sourceStatement) {
      statement.reversedSourceStatement = statement.sourceStatement;
    }
    if (!statement.reversedSourceStatementNumber && statement.sourceStatementNumber) {
      statement.reversedSourceStatementNumber = statement.sourceStatementNumber;
    }
    statement.sourceStatement = null;
    await statement.save();

    await statement.populate([
      { path: "landlord", select: "landlordName firstName lastName" },
      { path: "property", select: "propertyCode propertyName name commissionPaymentMode commissionFixedAmount commissionPercentage commissionRecognitionBasis" },
      { path: "business", select: "companyName name" },
      { path: "reversedSourceStatement", select: "statementNumber status approvedAt" },
      { path: "reversedBy", select: "username email surname otherNames" },
    ]);

    res.status(200).json({
      success: true,
      message: "Processed statement force-reversed successfully",
      statement,
      reversedLedgerEntries: reversals.map((row) => row?.reversalEntry?._id).filter(Boolean),
    });
  } catch (error) {
    console.error("Admin force-reverse error:", error);
    next(error);
  }
};

/**
 * Admin: find and hard-delete GL entries that reference a ProcessedStatement that no longer
 * exists (orphaned by a failed processing attempt). Scoped to a single business.
 * Returns the count and account IDs so balances can be recalculated.
 */
export const adminCleanupOrphanedGLEntries = async (req, res, next) => {
  try {
    const { businessId } = req.params;
    const scopedBusinessId = resolveScopedBusinessId(req, businessId);

    // distinct() returns unique sourceTransactionIds without loading full entry docs
    const referencedPsIds = await FinancialLedgerEntry.distinct("sourceTransactionId", {
      business: scopedBusinessId,
      sourceTransactionType: "processed_statement",
    });

    if (!referencedPsIds.length) {
      return res.status(200).json({ success: true, message: "No processed-statement GL entries found.", deleted: 0 });
    }

    // Which of those PS ids actually exist?
    const validIds = referencedPsIds.filter((id) => isValidObjectId(String(id)));
    const existingPs = await ProcessedStatement.find(
      { _id: { $in: validIds.map((id) => toObjectId(String(id))) } },
      { _id: 1 }
    ).lean();
    const existingPsIds = new Set(existingPs.map((ps) => String(ps._id)));

    const orphanedPsIds = validIds.filter((id) => !existingPsIds.has(String(id)));
    if (!orphanedPsIds.length) {
      return res.status(200).json({ success: true, message: "No orphaned GL entries found. DB is clean.", deleted: 0 });
    }

    // Load only the orphaned entries (far smaller than the full set)
    const orphanedEntries = await FinancialLedgerEntry.find(
      { business: scopedBusinessId, sourceTransactionType: "processed_statement", sourceTransactionId: { $in: orphanedPsIds.map(String) } },
      { _id: 1, accountId: 1 }
    ).lean();

    const orphanedIds = orphanedEntries.map((e) => e._id);
    const affectedAccountIds = [...new Set(orphanedEntries.map((e) => String(e.accountId)).filter(Boolean))];

    await FinancialLedgerEntry.deleteMany({ _id: { $in: orphanedIds } });

    // Recalculate balances for all affected accounts
    if (affectedAccountIds.length) {
      await aggregateChartOfAccountBalances(scopedBusinessId, affectedAccountIds);
    }

    res.status(200).json({
      success: true,
      message: `Deleted ${orphanedIds.length} orphaned GL entries linked to ${referencedPsIds.length - existingPsIds.size} non-existent processed statement(s). Account balances recalculated.`,
      deleted: orphanedIds.length,
      affectedAccounts: affectedAccountIds.length,
    });
  } catch (error) {
    console.error("Cleanup orphaned GL error:", error);
    res.status(error?.statusCode || 500).json({ message: error.message || "Cleanup failed", error: error.message });
  }
};

export const getManagementFeeInvoicePdf = async (req, res, next) => {
  try {
    const { statementId } = req.params;
    const statement = await findScopedProcessedStatementById(req, statementId, [
      { path: "landlord", select: "landlordName firstName lastName email contact taxPin" },
      { path: "property", select: "propertyCode propertyName name commissionPaymentMode commissionPercentage" },
      { path: "business", select: COMPANY_PRINT_FIELDS },
    ]);

    if (!statement) return next(createError(404, "Statement not found"));
    if (!(numberOrZero(statement.commissionAmount) > 0)) {
      return next(createError(400, "No management fee on this statement."));
    }

    const pdfBuffer = await generateManagementFeeInvoicePdf(statement);
    const invoiceNo = statement.managementFeeInvoiceNumber || statement._id;
    res.set({
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="management-fee-${invoiceNo}.pdf"`,
    });
    res.send(pdfBuffer);
  } catch (error) {
    next(error);
  }
};

export const deleteStatement = async (req, res, next) => {
  try {
    return next(createError(400, "Processed statements cannot be deleted. Reverse the statement instead to preserve the audit trail."));
  } catch (error) {
    next(error);
  }
};

export const getStatementStats = async (req, res, next) => {
  try {
    const { businessId } = req.params;
    const scopedBusinessId = resolveScopedBusinessId(req, businessId);
    const stats = await ProcessedStatement.aggregate([
      { $match: { business: toObjectId(scopedBusinessId) } },
      {
        $group: {
          _id: "$status",
          count: { $sum: 1 },
          totalAmount: { $sum: "$netAmountDue" },
          totalPaid: { $sum: "$amountPaid" },
          totalBalanceDue: { $sum: "$balanceDue" },
        },
      },
    ]);
    res.status(200).json({ success: true, stats });
  } catch (error) {
    console.error("Get stats error:", error);
    next(error);
  }
};