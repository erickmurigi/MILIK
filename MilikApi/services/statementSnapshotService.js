import mongoose from "mongoose";
import LandlordStatement from "../models/LandlordStatement.js";
import LandlordStatementLine from "../models/LandlordStatementLine.js";
import LandlordStatementTenantBalance from "../models/LandlordStatementTenantBalance.js";
import SequenceCounter from "../models/SequenceCounter.js";
import { generateLandlordStatement } from "./landlordStatementService.js";

const STATEMENT_NUMBER_PADDING = 5;
const STATEMENT_NUMBER_ATTEMPTS = 5;

const escapeRegExp = (value = "") => String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Helper: Reserve a unique statement number
 * Format: STMT-YYYYMM-XXXXX
 */
const reserveStatementNumber = async (businessId, periodStart) => {
  const date = new Date(periodStart);
  if (Number.isNaN(date.getTime())) {
    throw new Error("A valid period start date is required to reserve a statement number.");
  }

  const businessObjectId = mongoose.Types.ObjectId.isValid(String(businessId || ""))
    ? new mongoose.Types.ObjectId(String(businessId))
    : null;

  if (!businessObjectId) {
    throw new Error("A valid business id is required to reserve a statement number.");
  }

  const yearMonth = `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, "0")}`;
  const prefix = `STMT-${yearMonth}`;
  const counterKey = `landlord_statement_number:${yearMonth}`;

  const syncCounterFromExistingStatements = async (currentSequence = 0) => {
    const latestStatement = await LandlordStatement.findOne(
      {
        business: businessObjectId,
        statementNumber: { $regex: `^${escapeRegExp(prefix)}-\\d+$` },
      },
      { statementNumber: 1 }
    )
      .sort({ createdAt: -1, _id: -1 })
      .lean();

    const latestMatch = String(latestStatement?.statementNumber || "").match(/-(\d+)$/);
    const latestSequence = latestMatch ? Number(latestMatch[1]) : 0;

    if (latestSequence > Number(currentSequence || 0)) {
      await SequenceCounter.updateOne(
        {
          business: businessObjectId,
          key: counterKey,
          sequence: { $lt: latestSequence },
        },
        {
          $set: { sequence: latestSequence },
        }
      );
      return latestSequence;
    }

    return Number(currentSequence || 0);
  };

  for (let attempt = 0; attempt < STATEMENT_NUMBER_ATTEMPTS; attempt += 1) {
    const counter = await SequenceCounter.findOneAndUpdate(
      { business: businessObjectId, key: counterKey },
      {
        $setOnInsert: { business: businessObjectId, key: counterKey },
        $inc: { sequence: 1 },
      },
      {
        new: true,
        upsert: true,
        setDefaultsOnInsert: true,
      }
    ).lean();

    const candidateSequence = Number(counter?.sequence || 0);
    const candidate = `${prefix}-${String(candidateSequence).padStart(STATEMENT_NUMBER_PADDING, "0")}`;

    const existingStatement = await LandlordStatement.exists({
      business: businessObjectId,
      statementNumber: candidate,
    });

    if (!existingStatement) {
      return candidate;
    }

    await syncCounterFromExistingStatements(candidateSequence);
  }

  throw new Error("Could not reserve a unique statement number. Please retry.");
};

const isDuplicateKeyError = (error) =>
  Boolean(error) &&
  (error?.code === 11000 || error?.name === "MongoServerError" || /E11000 duplicate key/i.test(String(error?.message || "")));

const findExistingDraftStatement = async ({
  businessId,
  propertyId,
  landlordId,
  periodStart,
  periodEnd,
}) =>
  LandlordStatement.findOne({
    business: businessId,
    property: propertyId,
    landlord: landlordId,
    periodStart,
    periodEnd,
    status: "draft",
  }).sort({ createdAt: -1, _id: -1 }).lean();

const buildStatementLines = (statementData, { statementId, business, property, landlord }) => {
  let runningBalance = statementData.openingBalance;
  return (statementData.entries || statementData.lines || []).map((entry, i) => {
    const signedAmount = entry.direction === "debit" ? -Math.abs(entry.amount) : Math.abs(entry.amount);
    runningBalance += signedAmount;
    return {
      statement: statementId,
      business,
      property,
      landlord,
      tenant: entry.tenant || null,
      unit: entry.unit || null,
      transactionDate: entry.transactionDate,
      category: entry.category,
      description: entry.notes || entry.description || `${entry.category} entry`,
      amount: Math.abs(entry.amount),
      direction: entry.direction,
      runningBalance,
      sourceLedgerEntryId: entry._id,
      sourceTransactionType: entry.sourceTransactionType || null,
      sourceTransactionId: entry.sourceTransactionId || null,
      lineNumber: i + 1,
      metadata: entry.metadata || {},
    };
  });
};

/**
 * Create a draft statement from ledger data.
 * Statement remains mutable until approved.
 *
 * @param {Object} params - Statement creation parameters
 * @param {string} params.businessId - Business ID
 * @param {string} params.propertyId - Property ID
 * @param {string} params.landlordId - Landlord ID
 * @param {Date|string} params.statementPeriodStart - Period start
 * @param {Date|string} params.statementPeriodEnd - Period end
 * @param {string} params.userId - User creating the statement
 * @param {string} params.notes - Optional notes
 *
 * @returns {Promise<Object>} Created statement with { statement, lineCount }
 */
export const createDraftStatement = async ({
  businessId,
  propertyId,
  landlordId,
  statementPeriodStart,
  statementPeriodEnd,
  cutoffAt = null,
  statementType = "provisional",
  userId,
  notes = "",
}) => {
  if (!businessId || !propertyId || !landlordId || !statementPeriodStart || !statementPeriodEnd || !userId) {
    throw new Error("createDraftStatement requires businessId, propertyId, landlordId, period dates, and userId");
  }

  // Step 1: Generate statement data from ledger
  const statementData = await generateLandlordStatement({
    propertyId,
    landlordId,
    statementPeriodStart,
    statementPeriodEnd,
    cutoffAt,
  });

  // Step 2: Reuse an already-open draft for the same logical period before reserving a new statement number.
  const existingDraft = await findExistingDraftStatement({
    businessId,
    propertyId,
    landlordId,
    periodStart: statementData.periodStart,
    periodEnd: statementData.periodEnd,
  });

  if (existingDraft) {
    return {
      statement: existingDraft,
      lineCount: Number(existingDraft.lineCount || 0),
      isExisting: true,
    };
  }

  const buildStatementPayload = (statementNumber) => ({
    business: businessId,
    property: propertyId,
    landlord: landlordId,
    periodStart: statementData.periodStart,
    periodEnd: statementData.periodEnd,
    statementNumber,
    version: 1,
    status: "draft",
    openingBalance: statementData.openingBalance,
    periodNet: statementData.periodNet,
    closingBalance: statementData.closingBalance,
    currency: statementData.currency,
    totalsByCategory: statementData.totalsByCategory,
    entryCount: statementData.entries.length,
    lineCount: statementData.entries.length,
    ledgerEntryCount: statementData.entries.length,
    ledgerEntryIds: statementData.entries.map((entry) => entry._id),
    generatedAt: new Date(),
    notes: notes || "",
    metadata: {
      generatedBy: userId,
      entryCount: statementData.entries.length,
      statementType,
      workspace: {
        ...(statementData.metadata || {}),
        statementType,
      },
    },
  });

  let statement = null;
  let lastDuplicateError = null;

  for (let attempt = 0; attempt < STATEMENT_NUMBER_ATTEMPTS; attempt += 1) {
    const statementNumber = await reserveStatementNumber(businessId, statementData.periodStart);

    try {
      statement = await LandlordStatement.create(buildStatementPayload(statementNumber));
      lastDuplicateError = null;
      break;
    } catch (error) {
      if (!isDuplicateKeyError(error)) {
        throw error;
      }

      lastDuplicateError = error;

      const concurrentDraft = await findExistingDraftStatement({
        businessId,
        propertyId,
        landlordId,
        periodStart: statementData.periodStart,
        periodEnd: statementData.periodEnd,
      });

      if (concurrentDraft) {
        return {
          statement: concurrentDraft,
          lineCount: Number(concurrentDraft.lineCount || 0),
          isExisting: true,
        };
      }
    }
  }

  if (!statement) {
    const existingApproved = await LandlordStatement.findOne({
      business: businessId,
      property: propertyId,
      landlord: landlordId,
      periodStart: statementData.periodStart,
      periodEnd: statementData.periodEnd,
      status: { $in: ["approved", "sent"] },
    })
      .select("_id statementNumber status")
      .lean();

    if (existingApproved) {
      const err = new Error(
        `An approved statement (${existingApproved.statementNumber}) already exists for this exact period. ` +
          `Reverse the processed statement first, then use 'Create Revision' on the approved statement.`
      );
      err.statusCode = 409;
      err.code = "APPROVED_STATEMENT_EXISTS";
      err.existingStatementId = String(existingApproved._id);
      err.existingStatementNumber = existingApproved.statementNumber;
      throw err;
    }

    throw lastDuplicateError || new Error("Could not create a unique landlord statement draft. Please retry.");
  }

  // Step 5: Create statement lines (not yet frozen, can be regenerated)
  // Lines are only frozen when statement is approved
  const lines = buildStatementLines(statementData, {
    statementId: statement._id,
    business: businessId,
    property: propertyId,
    landlord: landlordId,
  });

  if (lines.length > 0) {
    await LandlordStatementLine.insertMany(lines);
  }

  return {
    statement,
    lineCount: lines.length,
  };
};

/**
 * Refresh an existing draft statement from current ledger entries.
 * Used when users regenerate draft after new invoices/receipts are posted.
 *
 * @param {string} statementId - Draft statement ID
 * @param {string} userId - User refreshing the draft
 * @param {string} notes - Optional notes override
 *
 * @returns {Promise<Object>} Refreshed draft with latest lines
 */
export const refreshDraftStatement = async (
  statementId,
  userId,
  notes = "",
  statementType = null,
  cutoffAt = null,
  statementPeriodEndOverride = null
) => {
  if (!statementId || !userId) {
    throw new Error("refreshDraftStatement requires statementId and userId");
  }

  const draft = await LandlordStatement.findById(statementId);
  if (!draft) {
    throw new Error("Draft statement not found");
  }

  if (draft.status !== "draft") {
    throw new Error("Only draft statements can be refreshed");
  }

  const resolvedStatementType =
    statementType || draft?.metadata?.statementType || draft?.metadata?.workspace?.statementType || "provisional";

  const resolvedPeriodEnd = statementPeriodEndOverride || draft?.metadata?.workspace?.requestedStatementPeriodEnd || draft.periodEnd;

  const statementData = await generateLandlordStatement({
    propertyId: draft.property,
    landlordId: draft.landlord,
    statementPeriodStart: draft.periodStart,
    statementPeriodEnd: resolvedPeriodEnd,
    cutoffAt: cutoffAt || null,
  });

  // Replace all existing draft lines with refreshed lines.
  await LandlordStatementLine.deleteMany({ statement: draft._id });

  const lines = buildStatementLines(statementData, {
    statementId: draft._id,
    business: draft.business,
    property: draft.property,
    landlord: draft.landlord,
  });

  draft.openingBalance = statementData.openingBalance;
  draft.periodEnd = statementData.periodEnd;
  draft.periodNet = statementData.periodNet;
  draft.closingBalance = statementData.closingBalance;
  draft.currency = statementData.currency;
  draft.totalsByCategory = statementData.totalsByCategory;
  draft.entryCount = statementData.entries.length;
  draft.lineCount = statementData.entries.length;
  draft.ledgerEntryCount = statementData.entries.length;
  draft.ledgerEntryIds = statementData.entries.map((entry) => entry._id);
  draft.generatedAt = new Date();
  if (notes) {
    draft.notes = notes;
  }
  draft.metadata = {
    ...(draft.metadata || {}),
    refreshedBy: userId,
    refreshedAt: new Date(),
    entryCount: statementData.entries.length,
    statementType: resolvedStatementType,
    workspace: {
      ...(statementData.metadata || {}),
      statementType: resolvedStatementType,
      requestedStatementPeriodEnd: statementPeriodEndOverride || draft?.metadata?.workspace?.requestedStatementPeriodEnd || draft.periodEnd,
    },
  };

  // insertMany and draft.save write to different collections — run in parallel
  await Promise.all([
    lines.length > 0 ? LandlordStatementLine.insertMany(lines) : Promise.resolve(),
    draft.save(),
  ]);

  return {
    statement: draft,
    lineCount: lines.length,
  };
};

/**
 * Approve a draft statement, freezing it as immutable.
 * Once approved, the statement and its lines cannot be modified.
 *
 * @param {string} statementId - Statement ID to approve
 * @param {string} userId - User approving the statement
 * @param {string} approvalNotes - Optional approval notes
 *
 * @returns {Promise<Object>} Approved statement with lines
 */
export const approveStatement = async (statementId, userId, approvalNotes = "") => {
  if (!statementId || !userId) {
    throw new Error("approveStatement requires statementId and userId");
  }

  const statement = await LandlordStatement.findById(statementId);
  if (!statement) {
    throw new Error("Statement not found");
  }

  if (statement.status === "approved" || statement.status === "sent") {
    throw new Error("Statement is already approved or sent");
  }

  if (statement.status === "revised") {
    throw new Error("Revised statements cannot be approved. Use the superseding statement instead.");
  }

  // Update statement status to approved. Approving no longer freezes the tenant balance
  // carry-forward by itself — see writeStatementTenantBalanceSnapshots below, now called
  // only when the statement is actually Processed. A statement can sit Approved for days
  // without being Processed; freezing Bal B/F at Approve time meant the NEXT statement
  // could silently seed its opening balance from a period nobody had actually closed out,
  // while a truly-processed period elsewhere kept using a completely separate cut-off for
  // period continuity — two trackers that could drift apart.
  statement.status = "approved";
  statement.approvedAt = new Date();
  // Approving is what makes a statement final; the draft before it was a provisional preview
  statement.metadata = {
    ...(statement.metadata || {}),
    statementType: "final",
    workspace: { ...(statement.metadata?.workspace || {}), statementType: "final" },
  };
  statement.markModified("metadata");
  statement.approvedBy = mongoose.Types.ObjectId.isValid(String(userId || "")) ? userId : null;
  if (approvalNotes) {
    statement.notes = statement.notes ? `${statement.notes}\n\nApproval: ${approvalNotes}` : approvalNotes;
  }
  await statement.save();

  const lines = await LandlordStatementLine.find({ statement: statementId }).sort({ lineNumber: 1 }).lean();

  return {
    statement,
    lines,
  };
};

/**
 * Persists per-tenant closing-balance snapshots for a statement, so the NEXT statement
 * for this property/landlord can skip a full-history scan and carry forward from these
 * values instead. Called when a statement is actually PROCESSED (closeStatement) — not
 * when it is merely Approved — since that's the event that also governs period-boundary
 * continuity (ProcessedStatement.cutoffAt / previousCutoffAt in landlordStatementService).
 * Keeping both keyed off the same event is what keeps Bal B/F chaining and period
 * continuity from ever disagreeing with each other.
 *
 * @param {Object} statement - The source LandlordStatement (approved), full document or
 *   a plain object with business/property/landlord/_id/version/metadata/periodEnd.
 * @param {Date} [periodEndOverride] - Use instead of statement.periodEnd when the actual
 *   processed cut-off differs from the statement's own periodEnd (closeStatement may
 *   regenerate with a different cutoffAt).
 * @param {Object} [workspaceOverride] - Use instead of statement.metadata.workspace when
 *   a fresher regeneration (done at process time) is available and should be trusted over
 *   whatever was computed back when the statement was approved.
 */
export const writeStatementTenantBalanceSnapshots = async (statement, { periodEndOverride, workspaceOverride } = {}) => {
  if (!statement?._id) return;

  const workspace = workspaceOverride || statement.metadata?.workspace || {};
  const workspaceRows = workspace.rows;
  const workspaceSummary = workspace.summary;
  const periodEnd = periodEndOverride || statement.periodEnd;

  const tenantSnapshots = Array.isArray(workspaceRows)
    ? workspaceRows
        .filter((row) => row && row.key)
        .map((row) => ({
          business: statement.business,
          property: statement.property,
          landlord: statement.landlord,
          statement: statement._id,
          periodEnd,
          tenant:
            row.tenantId && mongoose.Types.ObjectId.isValid(String(row.tenantId))
              ? new mongoose.Types.ObjectId(String(row.tenantId))
              : null,
          unit:
            row.unitId && mongoose.Types.ObjectId.isValid(String(row.unitId))
              ? new mongoose.Types.ObjectId(String(row.unitId))
              : null,
          tenantKey: String(row.key),
          // A moved-out line is shown blank but still carries its real balance
          balanceCF: Number(row.carriedBalanceCF ?? row.balanceCF ?? row.closingBalance ?? 0),
          version: statement.version,
        }))
    : [];

  // Always snapshot deposit bucket closing balances (even at zero) so the next statement
  // can restore the deposit memo opening balance without a full-history scan.
  const depositSnapshots = ["__deposit:manager__", "__deposit:landlord__"].map((key) => ({
    business: statement.business,
    property: statement.property,
    landlord: statement.landlord,
    statement: statement._id,
    periodEnd,
    tenant: null,
    unit: null,
    tenantKey: key,
    balanceCF: Number(
      key === "__deposit:manager__"
        ? (workspaceSummary?.depositsHeldByManager ?? 0)
        : (workspaceSummary?.depositsHeldByLandlord ?? 0)
    ),
    version: statement.version,
  }));

  const allSnapshots = [...tenantSnapshots, ...depositSnapshots];
  if (allSnapshots.length === 0) return;

  // $setOnInsert makes this idempotent: re-running process (double-click / retry) silently
  // skips rows that already exist instead of throwing E11000.
  await LandlordStatementTenantBalance.bulkWrite(
    allSnapshots.map((snap) => ({
      updateOne: {
        filter: { statement: snap.statement, tenantKey: snap.tenantKey },
        update: { $setOnInsert: snap },
        upsert: true,
      },
    })),
    { ordered: false }
  );
};

/**
 * Get a statement by ID with its lines.
 *
 * @param {string} statementId - Statement ID
 * @param {Object} options - Query options
 * @param {boolean} options.includeLines - Include statement lines (default: true)
 * @param {boolean} options.populateRefs - Populate landlord/property references (default: false)
 * @param {string} [options.businessId] - When supplied, scopes the lookup to this business in
 *   the same query (instead of the caller doing a separate existence check first) — pass it
 *   whenever statementId comes from untrusted input (a route param) so a statement belonging
 *   to another company can't be fetched by guessing its id.
 *
 * @returns {Promise<Object>} Statement with optional lines
 */
export const getStatementById = async (statementId, options = {}) => {
  const { includeLines = true, populateRefs = false, businessId = null } = options;

  if (!statementId) {
    throw new Error("statementId is required");
  }

  const findFilter = businessId ? { _id: statementId, business: businessId } : { _id: statementId };
  let query = LandlordStatement.findOne(findFilter);

  if (populateRefs) {
    query = query
      .populate("property", "name propertyName address city commissionPercentage commissionRecognitionBasis")
      .populate("landlord", "landlordName landlordType email phoneNumber")
      .populate("approvedBy", "surname otherNames email")
      .populate("sentBy", "surname otherNames email");
  }

  // Lines query only needs statementId — both can run in parallel
  const [statement, lines] = await Promise.all([
    query.lean(),
    includeLines
      ? LandlordStatementLine.find({ statement: statementId })
          .populate("tenant", "name paymentMethod phone idNumber")
          .populate("unit", "unitNumber name")
          .sort({ lineNumber: 1 })
          .lean()
      : Promise.resolve([]),
  ]);

  if (!statement) {
    const err = new Error("Statement not found or access denied");
    err.status = 404;
    throw err;
  }

  return {
    statement,
    lines,
  };
};

/**
 * Create a revision of an existing statement.
 * Marks the original as "revised" and creates a new version with incremented version number.
 *
 * @param {string} originalStatementId - ID of statement to revise
 * @param {string} userId - User creating the revision
 * @param {string} revisionReason - Reason for revision
 *
 * @returns {Promise<Object>} New statement version with lines
 */
export const createRevision = async (originalStatementId, userId, revisionReason) => {
  if (!originalStatementId || !userId || !revisionReason) {
    throw new Error("createRevision requires originalStatementId, userId, and revisionReason");
  }

  const originalStatement = await LandlordStatement.findById(originalStatementId);
  if (!originalStatement) {
    throw new Error("Original statement not found");
  }

  if (originalStatement.status !== "approved" && originalStatement.status !== "sent") {
    throw new Error("Only approved or sent statements can be revised. Drafts can be edited directly.");
  }

  if (originalStatement.supersededByStatementId) {
    throw new Error("This statement has already been superseded by a newer version.");
  }

  // Regenerate statement from current ledger data
  const statementData = await generateLandlordStatement({
    propertyId: originalStatement.property,
    landlordId: originalStatement.landlord,
    statementPeriodStart: originalStatement.periodStart,
    statementPeriodEnd: originalStatement.periodEnd,
  });

  // Create new statement version
  const newVersion = originalStatement.version + 1;
  const newStatementNumber = `${originalStatement.statementNumber}-R${newVersion}`;

  const revisedStatement = await LandlordStatement.create({
    business: originalStatement.business,
    property: originalStatement.property,
    landlord: originalStatement.landlord,
    periodStart: originalStatement.periodStart,
    periodEnd: originalStatement.periodEnd,
    statementNumber: newStatementNumber,
    version: newVersion,
    status: "draft",
    openingBalance: statementData.openingBalance,
    periodNet: statementData.periodNet,
    closingBalance: statementData.closingBalance,
    currency: statementData.currency,
    totalsByCategory: statementData.totalsByCategory,
    entryCount: statementData.entries.length,
    lineCount: statementData.entries.length,
    ledgerEntryCount: statementData.entries.length,
    ledgerEntryIds: statementData.entries.map((entry) => entry._id),
    generatedAt: new Date(),
    supersedesStatementId: originalStatement._id,
    revisionReason,
    notes: `Revision of ${originalStatement.statementNumber}. Reason: ${revisionReason}`,
    metadata: {
      generatedBy: userId,
      entryCount: statementData.entries.length,
      originalStatementId: String(originalStatement._id),
      originalVersion: originalStatement.version,
      workspace: statementData.metadata || {}, // the statement's totals: processing reads the amount payable from here
    },
  });

  // Create new lines
  const lines = buildStatementLines(statementData, {
    statementId: revisedStatement._id,
    business: originalStatement.business,
    property: originalStatement.property,
    landlord: originalStatement.landlord,
  });

  originalStatement.status = "revised";
  originalStatement.supersededByStatementId = revisedStatement._id;

  await Promise.all([
    lines.length > 0 ? LandlordStatementLine.insertMany(lines) : Promise.resolve(),
    // Straight to the collection: the model refuses any save of an approved statement, this one included
    LandlordStatement.collection.updateOne(
      { _id: originalStatement._id },
      { $set: { status: "revised", supersededByStatementId: revisedStatement._id, updatedAt: new Date() } },
    ),
  ]);

  return {
    statement: revisedStatement,
    lineCount: lines.length,
    originalStatement,
  };
};

/**
 * Validate statement audit protection fields against actual lines.
 * Verifies that header counts match the frozen line records.
 *
 * @param {string} statementId - Statement ID to validate
 * @returns {Promise<Object>} Validation result with any discrepancies
 */
export const validateStatementAudit = async (statementId) => {
  if (!statementId) {
    throw new Error("statementId is required");
  }

  const [statement, lines] = await Promise.all([
    LandlordStatement.findById(statementId).lean(),
    LandlordStatementLine.find({ statement: statementId }).sort({ lineNumber: 1 }).lean(),
  ]);
  if (!statement) {
    throw new Error("Statement not found");
  }
  const actualLineCount = lines.length;

  const errors = [];

  // Validate lineCount matches actual lines
  if (statement.lineCount !== actualLineCount) {
    errors.push({
      field: "lineCount",
      expected: actualLineCount,
      actual: statement.lineCount,
      message: `Header lineCount (${statement.lineCount}) does not match actual line count (${actualLineCount})`,
    });
  }

  // Validate entryCount matches lineCount (should be same)
  if (statement.entryCount !== actualLineCount) {
    errors.push({
      field: "entryCount",
      expected: actualLineCount,
      actual: statement.entryCount,
      message: `Header entryCount (${statement.entryCount}) does not match actual line count (${actualLineCount})`,
    });
  }

  // Validate ledgerEntryCount
  if (statement.ledgerEntryCount !== actualLineCount) {
    errors.push({
      field: "ledgerEntryCount",
      expected: actualLineCount,
      actual: statement.ledgerEntryCount,
      message: `Header ledgerEntryCount (${statement.ledgerEntryCount}) does not match actual line count (${actualLineCount})`,
    });
  }

  // Validate ledgerEntryIds length
  const ledgerIdCount = Array.isArray(statement.ledgerEntryIds) ? statement.ledgerEntryIds.length : 0;
  if (ledgerIdCount !== actualLineCount) {
    errors.push({
      field: "ledgerEntryIds",
      expected: actualLineCount,
      actual: ledgerIdCount,
      message: `Header ledgerEntryIds length (${ledgerIdCount}) does not match actual line count (${actualLineCount})`,
    });
  }

  // Validate running balance calculation
  const lastLine = lines[lines.length - 1];
  if (lastLine && Math.abs(lastLine.runningBalance - statement.closingBalance) > 0.01) {
    errors.push({
      field: "closingBalance",
      expected: lastLine.runningBalance,
      actual: statement.closingBalance,
      message: `Header closingBalance (${statement.closingBalance}) does not match last line runningBalance (${lastLine.runningBalance})`,
    });
  }

  return {
    valid: errors.length === 0,
    errors,
    counts: {
      headerLineCount: statement.lineCount,
      headerEntryCount: statement.entryCount,
      headerLedgerEntryCount: statement.ledgerEntryCount,
      headerLedgerEntryIds: ledgerIdCount,
      actualLines: actualLineCount,
    },
    statement: {
      id: statement._id,
      statementNumber: statement.statementNumber,
      version: statement.version,
      status: statement.status,
    },
  };
};

export default {
  createDraftStatement,
  refreshDraftStatement,
  approveStatement,
  getStatementById,
  createRevision,
  validateStatementAudit,
};
