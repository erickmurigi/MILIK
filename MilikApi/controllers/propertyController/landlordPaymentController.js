import mongoose from "mongoose";
import ProcessedStatement from "../../models/ProcessedStatement.js";
import FinancialLedgerEntry from "../../models/FinancialLedgerEntry.js";
import ChartOfAccount from "../../models/ChartOfAccount.js";
import { createError } from "../../utils/error.js";
import { aggregateChartOfAccountBalances } from "../../services/chartAccountAggregationService.js";
import { postLandlordPayable } from "../../services/landlordPayableService.js";
import { syncProcessedStatementSettlementState } from "../../services/processedStatementSettlementService.js";
import { resolveAuditActorUserId } from "../../utils/systemActor.js";
import { ensureSystemChartOfAccounts, findSystemAccountByCode } from "../../services/chartOfAccountsService.js";
import { resolveConfiguredAccountingDefaultAccount } from "../../services/companyAccountingDefaultsService.js";
import { getCompanyTaxConfiguration, resolveOutputVatAccount } from "../../services/taxCalculationService.js";
import { ensurePropertyControlAccount, resolveLandlordRemittancePayableAccount } from "../../services/propertyAccountingService.js";
import { parsePagination } from "../../utils/pagination.js";
import { round2 } from "../../utils/math.js";
import { getPropertyScope, propertyScopeMatch } from "../../utils/propertyScope.js";
import { assertVoucherReferenceUnused } from "../../services/voucherReference.js";
import LandlordReceipt from "../../models/LandlordReceipt.js";
import { generateReceiptNumber as generateLandlordReceiptNumber } from "./landlordReceipts.js";
import { reverseStatementRecovery } from "../../services/landlordRecoveryService.js";

const isValidObjectId = (value) => mongoose.Types.ObjectId.isValid(String(value || ""));

const normalizePaymentMethod = (value) => {
  const raw = String(value || "").trim().toLowerCase();

  if (!raw) return null;
  if (["bank transfer", "bank_transfer", "transfer", "bank"].includes(raw)) return "bank_transfer";
  if (["cheque", "check"].includes(raw)) return "cheque";
  if (["cash"].includes(raw)) return "cash";
  if (["mpesa", "m-pesa", "mobile money", "mobile_money"].includes(raw)) return "mpesa";
  if (["paypal"].includes(raw)) return "paypal";
  if (["pesapal"].includes(raw)) return "pesapal";
  if (["other"].includes(raw)) return null;

  return null;
};

// PaymentVoucher.paymentMethod has its own, different enum (bank_transfer/mobile_money/cash/
// cheque/other — see models/PaymentVoucher.js) from normalizePaymentMethod's vocabulary above
// (mpesa/paypal/pesapal/...), which exists for resolveCashbookAccount's benefit. Storing
// normalizePaymentMethod's output directly on a voucher would throw a Mongoose validation error
// for "mpesa" — a very common real value here — since it isn't a valid enum member.
const toVoucherPaymentMethod = (normalized) => {
  if (normalized === "mpesa") return "mobile_money";
  if (["bank_transfer", "cash", "cheque"].includes(normalized)) return normalized;
  return "other";
};

// req.user.company is always trusted first — a client-supplied business/company
// value is only used as a fallback for requests with no authenticated company
// context (mirrors resolveBusinessId in controllers/propertyController/
// statementController.js). Previously the client-supplied value was checked
// FIRST, so any authenticated user could read/create/approve another company's
// landlord payments just by passing its id.
const resolveBusinessId = async (req, statementId = null) => {
  const direct =
    req?.user?.company?._id ||
    req?.user?.company ||
    req?.body?.business ||
    req?.body?.businessId ||
    req?.body?.company ||
    req?.query?.business ||
    req?.query?.businessId ||
    req?.query?.company ||
    null;

  if (isValidObjectId(direct)) {
    return String(direct);
  }

  if (statementId && isValidObjectId(statementId)) {
    const existing = await ProcessedStatement.findById(statementId).select("business").lean();
    if (existing?.business && isValidObjectId(existing.business)) {
      return String(existing.business);
    }
  }

  return null;
};

const resolveActorUserId = async (req, businessId) =>
  resolveAuditActorUserId({
    req,
    businessId,
    fallbackErrorMessage: "No valid company user could be resolved for processed statement posting.",
  });

const resolveCashbookAccount = async ({ businessId, cashbook, paymentMethod }) => {
  await ensureSystemChartOfAccounts(businessId);

  const baseQuery = {
    business: businessId,
    isPosting: { $ne: false },
    isHeader: { $ne: true },
    $or: [
      { type: "asset" },
      { type: "Asset" },
      { accountType: "asset" },
      { accountType: "Asset" },
      { nature: "asset" },
      { nature: "Asset" },
      { accountNature: "asset" },
      { accountNature: "Asset" },
    ],
  };

  if (isValidObjectId(cashbook)) {
    const byId = await ChartOfAccount.findOne({ ...baseQuery, _id: cashbook }).lean();
    if (byId) return byId;
  }

  const rawCashbook = String(cashbook || "").trim();
  if (rawCashbook) {
    const safePattern = rawCashbook.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const byText = await ChartOfAccount.findOne({
      ...baseQuery,
      $and: [
        { $or: baseQuery.$or },
        {
          $or: [
            { code: rawCashbook.toUpperCase() },
            { accountCode: rawCashbook.toUpperCase() },
            { name: { $regex: `^${safePattern}$`, $options: "i" } },
            { accountName: { $regex: `^${safePattern}$`, $options: "i" } },
          ],
        },
      ],
    }).lean();

    if (byText) return byText;
  }

  const fallbackCode =
    paymentMethod === "cash"
      ? "1100"
      : paymentMethod === "mpesa"
      ? "1130"
      : "1110";

  const systemFallback = await findSystemAccountByCode(businessId, fallbackCode);
  if (systemFallback) return systemFallback;

  return ChartOfAccount.findOne(baseQuery).sort({ createdAt: 1 }).lean();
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
    $or: [
      { type: "income" },
      { type: "Income" },
      { accountType: "income" },
      { accountType: "Income" },
      { nature: "income" },
      { nature: "Income" },
      { accountNature: "income" },
      { accountNature: "Income" },
    ],
    $and: [
      {
        $or: [
          { name: { $regex: "^commission income$", $options: "i" } },
          { name: { $regex: "management fee income", $options: "i" } },
          { accountName: { $regex: "commission income", $options: "i" } },
        ],
      },
    ],
  }).lean();

  if (!fallback) {
    throw new Error("Commission Income account was not found for this business.");
  }

  return fallback;
};


export const listLandlordPayments = async (req, res, next) => {
  try {
    const businessId = await resolveBusinessId(req);
    const { landlordId, landlord: landlordQ } = req.query;
    const { page, limit, skip } = parsePagination(req, { defaultLimit: 50, maxLimit: 200 });

    const PaymentVoucher = (await import("../../models/PaymentVoucher.js")).default;
    // "landlord_remittance" is what payLandlord actually tags its vouchers with now (previously
    // "landlord_other" — a leftover from before that category existed, which would have silently
    // emptied this list the moment payLandlord's category was corrected).
    const query = { category: "landlord_remittance" };
    if (businessId) query.business = new mongoose.Types.ObjectId(businessId);
    const lid = landlordId || landlordQ;
    if (isValidObjectId(lid)) query.landlord = new mongoose.Types.ObjectId(lid);
    if (req.query.status) {
      query.status = req.query.status;
    } else if (req.query.includeReversed !== "true") {
      // reversed vouchers are kept for the audit trail but stay out of the working list unless asked for
      query.status = { $ne: "reversed" };
    }
    // Property-level access: a limited user sees remittances of their properties only.
    Object.assign(query, propertyScopeMatch(await getPropertyScope(req)));

    const [data, total] = await Promise.all([
      PaymentVoucher.find(query)
        .populate("landlord", "landlordName landlordCode")
        .populate("property", "propertyName propertyCode")
        .populate("debitAccount", "name code")
        .sort({ paidDate: -1, createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      PaymentVoucher.countDocuments(query),
    ]);

    res.status(200).json({ success: true, data, count: total, total, page, pages: Math.ceil(total / limit) });
  } catch (err) {
    next(err);
  }
};

const findAccountLinkedCommissionAccrualEntries = async (statement) => {
  if (!statement?._id) return [];

  return FinancialLedgerEntry.find({
    business: statement.business,
    property: statement.property,
    landlord: statement.landlord,
    sourceTransactionType: "processed_statement",
    sourceTransactionId: String(statement._id),
    category: "COMMISSION_CHARGE",
    status: { $ne: "reversed" },
    accountId: { $ne: null },
    "metadata.postingKind": "commission_accrual",
  })
    .select("_id accountId")
    .limit(20)
    .lean();
};

const postCommissionAccrualIfMissing = async ({ statement, actorUserId, transactionDate, notes }) => {
  const commissionAmount = Number(statement?.commissionAmount || 0);
  const commissionTaxAmount = Number(statement?.commissionTaxAmount || 0);
  const commissionGrossAmount = Number(statement?.commissionGrossAmount || commissionAmount + commissionTaxAmount || 0);
  if (!statement?._id || !actorUserId || commissionGrossAmount <= 0) {
    return { alreadyPosted: false, entries: [] };
  }

  const stmtRef = statement.sourceStatementNumber
    || (statement.periodStart
        ? new Date(statement.periodStart).toLocaleDateString("en-GB", { month: "short", year: "numeric" })
        : null)
    || `Statement ${String(statement._id).slice(-6)}`;

  const existingEntries = await findAccountLinkedCommissionAccrualEntries(statement);
  const expectedEntryCount = commissionTaxAmount > 0 ? 3 : 2;
  if (existingEntries.length >= expectedEntryCount) {
    return { alreadyPosted: true, entries: existingEntries };
  }

  const { postEntry, postReversal } = await import("../../services/ledgerPostingService.js");
  const [propertyControlAccount, commissionIncomeAccount, companyTaxConfig] = await Promise.all([
    ensurePropertyControlAccount({ businessId: statement.business, propertyId: statement.property }),
    resolveCommissionIncomeAccount(statement.business),
    getCompanyTaxConfiguration(statement.business),
  ]);
  const outputVatAccount = commissionTaxAmount > 0
    ? await resolveOutputVatAccount({ businessId: statement.business, companyTaxConfig })
    : null;
  const journalGroupId = new mongoose.Types.ObjectId();

  const commonMetadata = {
    processedStatementId: String(statement._id),
    postingKind: "commission_accrual",
    commissionBasis: statement.commissionBasis || "received",
    commissionTaxMode: statement.commissionTaxMode || "exclusive",
    commissionTaxRate: Number(statement.commissionTaxRate || 0),
    commissionTaxCodeKey: statement.commissionTaxCodeKey || "no_tax",
  };

  let debitLeg, creditLeg;
  const entries = [];
  const touchedAccounts = [String(propertyControlAccount._id), String(commissionIncomeAccount._id)];
  try {
    debitLeg = await postEntry({
      business: statement.business,
      property: statement.property,
      landlord: statement.landlord,
      sourceTransactionType: "processed_statement",
      sourceTransactionId: String(statement._id),
      transactionDate,
      statementPeriodStart: statement.periodStart,
      statementPeriodEnd: statement.periodEnd,
      category: "COMMISSION_CHARGE",
      amount: commissionGrossAmount,
      debit: commissionGrossAmount,
      credit: 0,
      direction: "debit",
      accountId: propertyControlAccount._id,
      journalGroupId,
      payer: "manager",
      receiver: "landlord",
      notes: notes || `Management Commission — ${stmtRef}`,
      metadata: {
        ...commonMetadata,
        postingRole: "property_control_charge",
      },
      createdBy: actorUserId,
      approvedBy: actorUserId,
      approvedAt: transactionDate,
      status: "approved",
    });

    creditLeg = await postEntry({
      business: statement.business,
      property: statement.property,
      landlord: statement.landlord,
      sourceTransactionType: "processed_statement",
      sourceTransactionId: String(statement._id),
      transactionDate,
      statementPeriodStart: statement.periodStart,
      statementPeriodEnd: statement.periodEnd,
      category: "COMMISSION_CHARGE",
      amount: commissionAmount,
      debit: 0,
      credit: commissionAmount,
      direction: "credit",
      accountId: commissionIncomeAccount._id,
      journalGroupId,
      payer: "manager",
      receiver: "system",
      notes: notes || `Commission Income — ${stmtRef}`,
      metadata: {
        ...commonMetadata,
        postingRole: "commission_income_accrual",
        offsetOfEntryId: String(debitLeg._id),
      },
      createdBy: actorUserId,
      approvedBy: actorUserId,
      approvedAt: transactionDate,
      status: "approved",
    });

    entries.push(debitLeg, creditLeg);

    if (commissionTaxAmount > 0 && outputVatAccount?._id) {
      const taxLeg = await postEntry({
        business: statement.business,
        property: statement.property,
        landlord: statement.landlord,
        sourceTransactionType: "processed_statement",
        sourceTransactionId: String(statement._id),
        transactionDate,
        statementPeriodStart: statement.periodStart,
        statementPeriodEnd: statement.periodEnd,
        category: "COMMISSION_CHARGE",
        amount: commissionTaxAmount,
        debit: 0,
        credit: commissionTaxAmount,
        direction: "credit",
        accountId: outputVatAccount._id,
        journalGroupId,
        payer: "manager",
        receiver: "system",
        notes: notes || `Commission VAT — ${stmtRef}`,
        metadata: {
          ...commonMetadata,
          postingRole: "commission_output_vat",
          offsetOfEntryId: String(debitLeg._id),
        },
        createdBy: actorUserId,
        approvedBy: actorUserId,
        approvedAt: transactionDate,
        status: "approved",
      });
      entries.push(taxLeg);
      touchedAccounts.push(String(outputVatAccount._id));
    }
  } catch (error) {
    const rollbackIds = [debitLeg?._id, creditLeg?._id].filter(Boolean);
    for (const id of rollbackIds) {
      await postReversal({ entryId: id, reason: `Auto-reversal: GL balance protection for commission accrual — ${stmtRef}`, userId: actorUserId }).catch(() => null);
    }
    throw error;
  }

  await aggregateChartOfAccountBalances(statement.business, touchedAccounts);

  return { alreadyPosted: false, entries };
};

const buildStatementLookup = (statementId, businessId) => {
  const query = { _id: statementId };
  if (isValidObjectId(businessId)) {
    query.business = businessId;
  }
  return query;
};

// One payment at a time per statement, so a double click can't pay a landlord twice
const withStatementLock = (handler) => async (req, res, next) => {
  const id = req.body?.statementId;
  if (!isValidObjectId(id)) return handler(req, res, next);
  const claim = () => ProcessedStatement.updateOne(
    { _id: id, $or: [{ processingAt: null }, { processingAt: { $lt: new Date(Date.now() - 60 * 1000) } }] },
    { $set: { processingAt: new Date() } },
  );
  // A second click waits for the first to finish, then finds nothing left to pay
  let claimed = await claim();
  for (let tries = 0; !claimed.modifiedCount && tries < 40 && (await ProcessedStatement.exists({ _id: id })); tries += 1) {
    await new Promise((resolve) => { setTimeout(resolve, 250); });
    claimed = await claim();
  }
  if (!claimed.modifiedCount && (await ProcessedStatement.exists({ _id: id }))) {
    return next(createError(409, "A payment for this statement is already being recorded. Wait a moment, then refresh."));
  }
  try {
    return await handler(req, res, next);
  } finally {
    await ProcessedStatement.updateOne({ _id: id }, { $set: { processingAt: null } });
  }
};

const getOutstandingRecoveryBalance = (statement) => {
  const totalRecovery = Math.max(Number(statement?.amountPayableByLandlordToManager || 0), 0);
  const recovered = Math.max(Number(statement?.amountRecovered || 0), 0);
  return Math.max(round2(totalRecovery - recovered - Number(statement?.carriedForward || 0)), 0);
};

/**
 * Record payment to landlord for a processed statement
 * POST /api/landlord-payments/pay
 */
export const payLandlord = withStatementLock(async (req, res, next) => {
  try {
    const {
      statementId,
      paymentDate,
      amount,
      paymentMethod,
      cashbook,
      referenceNumber,
      notes,
    } = req.body;

    if (!statementId) {
      return next(createError(400, "statementId is required"));
    }

    const businessId = await resolveBusinessId(req, statementId);
    const paymentAmount = Number(amount || 0);
    if (!paymentAmount || paymentAmount <= 0) {
      return next(createError(400, "Valid payment amount is required"));
    }

    const normalizedPaymentMethod = normalizePaymentMethod(paymentMethod);
    const postingDate = paymentDate ? new Date(paymentDate) : new Date();

    if (Number.isNaN(postingDate.getTime())) {
      return next(createError(400, "Invalid paymentDate"));
    }

    const statement = await ProcessedStatement.findOne(buildStatementLookup(statementId, businessId));

    if (!statement) {
      return next(createError(404, "Processed statement not found or access denied"));
    }

    const stmtRef = statement.sourceStatementNumber
      || (statement.periodStart
          ? new Date(statement.periodStart).toLocaleDateString("en-GB", { month: "short", year: "numeric" })
          : null)
      || `Statement ${String(statement._id).slice(-6)}`;

    const isNegativeStatement =
      Boolean(statement.isNegativeStatement) || Number(statement.amountPayableByLandlordToManager || 0) > 0;

    if (isNegativeStatement) {
      return next(
        createError(
          400,
          `This processed statement is negative. The landlord owes the manager ${Number(
            statement.amountPayableByLandlordToManager || 0
          ).toFixed(2)}, so landlord payment is not allowed.`
        )
      );
    }

    const outstandingBalance = round2(statement.balanceDue || 0);
    if (round2(paymentAmount) > outstandingBalance) {
      const why = outstandingBalance > 0
        ? `Payment amount (${paymentAmount}) cannot exceed outstanding balance (${outstandingBalance})`
        : Number(statement.carriedForward || 0) > 0
          ? "The balance of this statement was moved to the next one. Pay the next statement instead."
          : "Nothing is left to pay on this statement.";
      return next(createError(400, why));
    }

    // checked before anything is posted: a payment voucher's reference can only be used once
    await assertVoucherReferenceUnused({ business: statement.business, reference: referenceNumber });

    const actorUserId = await resolveActorUserId(req, String(statement.business || businessId || ""));

    await postCommissionAccrualIfMissing({
      statement,
      actorUserId,
      transactionDate: postingDate,
      notes: `Management Commission — ${stmtRef}`,
    });

    await postLandlordPayable({ statement, userId: actorUserId, transactionDate: postingDate });


    // amountPaid/balanceDue/status are deliberately NOT written here — see the sync call near the
    // end of this function, after the voucher + GL posting have actually succeeded. Setting them
    // here used to mark the statement paid/part_paid before any voucher or GL entry existed to back
    // that claim: if postEntry below then failed, the catch block correctly rolled back the voucher
    // and the GL leg, but a premature save here had already committed — leaving the statement
    // permanently reporting an amountPaid/balanceDue that no real payment ever backed, with nothing
    // to self-correct it (syncProcessedStatementSettlementState, which recomputes these fields from
    // live, non-reversed vouchers, is only ever called from this function's own success path).
    // notes is harmless either way — set in memory now, persisted together with the correct
    // financial fields by that same end-of-function sync call, and simply never saved at all if
    // the payment fails, which is the right outcome for it too.
    statement.notes = notes || statement.notes || null;

    const PaymentVoucher = (await import("../../models/PaymentVoucher.js")).default;

    const generateVoucherNo = async (bizId) => {
      const prefix = "PV";
      const lastVoucher = await PaymentVoucher.findOne(
        { business: bizId, voucherNo: { $regex: `^${prefix}\\d+$` } },
        { voucherNo: 1 },
        { sort: { createdAt: -1 } }
      ).lean();

      let seq = 1;
      if (lastVoucher?.voucherNo) {
        seq = (parseInt(lastVoucher.voucherNo.replace(prefix, ""), 10) || 0) + 1;
      }

      return `${prefix}${String(seq).padStart(5, "0")}`;
    };

    const [voucherNo, landlordPayableAccount, cashbookAccount] = await Promise.all([
      generateVoucherNo(statement.business),
      resolveLandlordRemittancePayableAccount(statement.business),
      resolveCashbookAccount({ businessId: statement.business, cashbook, paymentMethod: normalizedPaymentMethod }),
    ]);

    if (!cashbookAccount?._id) {
      return next(createError(400, "A valid cashbook account could not be resolved for this payment."));
    }

    const voucher = await PaymentVoucher.create({
      voucherNo,
      // "landlord_remittance", not "landlord_other" — this voucher is the system's own record of an
      // already-completed statement payout (a staff member picking "landlord_other" from the New
      // Voucher form means something different: an ad-hoc landlord expense). Sharing one category
      // made every automatic statement payment indistinguishable from a manual miscellaneous payable
      // in the voucher list.
      category: "landlord_remittance",
      // This voucher has no separate accrual step of its own — the landlord payable it settles was
      // already posted earlier (postPayableCreationIfMissing/postCommissionAccrualIfMissing, above)
      // — and the GL legs just below post the real, complete, already-approved settlement
      // immediately. It is factually paid the moment this runs, matching paidBy/paidAt/paidDate
      // already being set below; leaving status "approved" meant it displayed as awaiting payment
      // (and the paid-vouchers workflow required settlementAccount to be set to mark it paid, which
      // this creation never set either) until someone went and manually marked it paid a second time.
      status: "paid",
      property: statement.property,
      landlord: statement.landlord,
      amount: paymentAmount,
      dueDate: postingDate,
      paidDate: postingDate,
      reference: referenceNumber || null,
      paymentMethod: toVoucherPaymentMethod(normalizedPaymentMethod),
      sourceProcessedStatement: statement._id,
      narration: `Landlord Payment — ${stmtRef}${cashbookAccount?.name ? ` via ${cashbookAccount.name}` : ""}`,
      liabilityAccount: landlordPayableAccount?._id || null,
      // No separate accrual debit account exists for this voucher (see status comment above) — left
      // null rather than the cashbook account, which belongs in settlementAccount, not here.
      debitAccount: null,
      settlementAccount: cashbookAccount?._id || null,
      approvedBy: actorUserId,
      approvedAt: postingDate,
      paidBy: actorUserId,
      paidAt: postingDate,
      business: statement.business,
    });

    const { postEntry, postReversal } = await import("../../services/ledgerPostingService.js");
    const journalGroupId = new mongoose.Types.ObjectId();

    let debitLeg, creditLeg;
    try {
      debitLeg = await postEntry({
        business: statement.business,
        property: statement.property,
        landlord: statement.landlord,
        sourceTransactionType: "payment_voucher",
        sourceTransactionId: String(voucher._id),
        transactionDate: postingDate,
        statementPeriodStart: statement.periodStart,
        statementPeriodEnd: statement.periodEnd,
        category: "EXPENSE_DEDUCTION",
        amount: paymentAmount,
        debit: paymentAmount,
        credit: 0,
        direction: "debit",
        accountId: landlordPayableAccount._id,
        journalGroupId,
        payer: "manager",
        receiver: "landlord",
        notes: `Landlord payment voucher ${voucherNo}${cashbookAccount?.name ? ` via ${cashbookAccount.name}` : ""}`,
        metadata: {
          processedStatementId: String(statement._id),
          paymentMethod: normalizedPaymentMethod,
          referenceNumber: referenceNumber || null,
          cashbook: cashbookAccount?.name || cashbook || null,
          cashbookAccountId: cashbookAccount?._id ? String(cashbookAccount._id) : null,
          postingRole: "landlord_payable_reduction",
        },
        createdBy: actorUserId,
        approvedBy: actorUserId,
        approvedAt: postingDate,
        status: "approved",
      });

      creditLeg = await postEntry({
        business: statement.business,
        property: statement.property,
        landlord: statement.landlord,
        sourceTransactionType: "payment_voucher",
        sourceTransactionId: String(voucher._id),
        transactionDate: postingDate,
        statementPeriodStart: statement.periodStart,
        statementPeriodEnd: statement.periodEnd,
        category: "EXPENSE_DEDUCTION",
        amount: paymentAmount,
        debit: 0,
        credit: paymentAmount,
        direction: "credit",
        accountId: cashbookAccount._id,
        journalGroupId,
        payer: "manager",
        receiver: "system",
        notes: `Landlord payment voucher ${voucherNo}${cashbookAccount?.name ? ` via ${cashbookAccount.name}` : ""}`,
        metadata: {
          processedStatementId: String(statement._id),
          paymentMethod: normalizedPaymentMethod,
          referenceNumber: referenceNumber || null,
          cashbook: cashbookAccount?.name || cashbook || null,
          cashbookAccountId: cashbookAccount?._id ? String(cashbookAccount._id) : null,
          offsetOfEntryId: String(debitLeg._id),
          postingRole: "cashbook_outflow",
        },
        createdBy: actorUserId,
        approvedBy: actorUserId,
        approvedAt: postingDate,
        status: "approved",
      });
    } catch (postError) {
      if (debitLeg?._id) {
        await postReversal({ entryId: debitLeg._id, reason: `Auto-reversal: GL balance protection for landlord payment ${voucherNo}`, userId: actorUserId }).catch(() => null);
      }
      await PaymentVoucher.findByIdAndDelete(voucher._id).catch(() => null);
      throw postError;
    }

    voucher.ledgerEntries = [debitLeg._id, creditLeg._id];
    voucher.journalGroupId = journalGroupId;
    await voucher.save();

    await aggregateChartOfAccountBalances(statement.business, [
      String(landlordPayableAccount._id),
      String(cashbookAccount._id),
    ]);

    // The payment is posted at this point. If refreshing the statement's paid status fails, say so
    // without reporting the payment itself as failed: an error here made users pay again, recording
    // the same landlord payment two or three times.
    let syncedStatement = statement;
    let warning = null;
    try {
      const syncResult = await syncProcessedStatementSettlementState({
        statementDocument: statement,
        statementId: statement._id,
        businessId: statement.business,
      });
      syncedStatement = syncResult?.statement || statement;
    } catch (syncError) {
      console.error(`[landlord-payment] ${voucherNo} posted, statement ${statement._id} status refresh failed:`, syncError?.message);
      warning = `Payment ${voucherNo} was recorded, but the statement's paid status could not be refreshed. Do not pay again; refresh the page.`;
    }

    res.status(200).json({
      success: true,
      message: warning || "Payment recorded successfully",
      warning,
      data: {
        statement: syncedStatement,
        voucher,
      },
    });
  } catch (err) {
    next(err);
  }
});


/**
 * Record recovery from landlord for a negative processed statement
 * POST /api/landlord-payments/record-recovery
 */
export const recordRecoveryFromLandlord = withStatementLock(async (req, res, next) => {
  try {
    const {
      statementId,
      recoveryDate,
      amount,
      paymentMethod,
      cashbook,
      referenceNumber,
      notes,
    } = req.body;

    if (!statementId) {
      return next(createError(400, "statementId is required"));
    }

    const businessId = await resolveBusinessId(req, statementId);
    const statement = await ProcessedStatement.findOne(buildStatementLookup(statementId, businessId));

    if (!statement) {
      return next(createError(404, "Processed statement not found or access denied"));
    }

    const stmtRef = statement.sourceStatementNumber
      || (statement.periodStart
          ? new Date(statement.periodStart).toLocaleDateString("en-GB", { month: "short", year: "numeric" })
          : null)
      || `Statement ${String(statement._id).slice(-6)}`;

    if (statement.status === "reversed") {
      return next(createError(400, "Reversed processed statements cannot accept recovery postings."));
    }

    const isNegativeStatement =
      Boolean(statement.isNegativeStatement) || Number(statement.amountPayableByLandlordToManager || 0) > 0;

    if (!isNegativeStatement) {
      return next(createError(400, "This processed statement is not a negative landlord recovery statement."));
    }

    const recoveryAmount = Number(amount || 0);
    if (!recoveryAmount || recoveryAmount <= 0) {
      return next(createError(400, "Valid recovery amount is required"));
    }

    const postingDate = recoveryDate ? new Date(recoveryDate) : new Date();
    if (Number.isNaN(postingDate.getTime())) {
      return next(createError(400, "Invalid recoveryDate"));
    }

    const outstandingRecovery = getOutstandingRecoveryBalance(statement);
    if (outstandingRecovery <= 0) {
      return next(createError(400, "This processed statement has already been fully recovered."));
    }

    if (recoveryAmount > outstandingRecovery) {
      return next(
        createError(
          400,
          `Recovery amount (${recoveryAmount}) cannot exceed outstanding recovery balance (${outstandingRecovery})`
        )
      );
    }

    const actorUserId = await resolveActorUserId(req, String(statement.business || businessId || ""));
    const normalizedPaymentMethod = normalizePaymentMethod(paymentMethod);
    const cashbookAccount = await resolveCashbookAccount({
      businessId: statement.business,
      cashbook,
      paymentMethod: normalizedPaymentMethod,
    });

    if (!cashbookAccount?._id) {
      return next(createError(400, "A valid cashbook account could not be resolved for this recovery."));
    }

    const propertyControlAccount = await ensurePropertyControlAccount({
      businessId: statement.business,
      propertyId: statement.property,
    });

    if (!propertyControlAccount?._id) {
      return next(createError(400, "A valid property control account could not be resolved for this recovery."));
    }

    const { postEntry, postReversal } = await import("../../services/ledgerPostingService.js");
    const journalGroupId = new mongoose.Types.ObjectId();
    const recoveryEntryId = new mongoose.Types.ObjectId();
    // the landlord receipt that records this recovery (created below); its number rides on the legs
    const landlordReceiptNumber = await generateLandlordReceiptNumber(statement.business);

    let debitLeg, creditLeg;
    try {
      debitLeg = await postEntry({
        business: statement.business,
        property: statement.property,
        landlord: statement.landlord,
        sourceTransactionType: "processed_statement_payment",
        sourceTransactionId: String(recoveryEntryId),
        transactionDate: postingDate,
        statementPeriodStart: statement.periodStart,
        statementPeriodEnd: statement.periodEnd,
        category: "ADJUSTMENT",
        amount: recoveryAmount,
        debit: recoveryAmount,
        credit: 0,
        direction: "debit",
        accountId: cashbookAccount._id,
        journalGroupId,
        payer: "landlord",
        receiver: "manager",
        notes: `Landlord Recovery — ${stmtRef}${cashbookAccount?.name ? ` via ${cashbookAccount.name}` : ""}`,
        metadata: {
          processedStatementId: String(statement._id),
          postingKind: "landlord_recovery",
          postingRole: "cashbook_inflow",
          landlordReceiptNumber,
          paymentMethod: normalizedPaymentMethod,
          referenceNumber: referenceNumber || null,
          cashbook: cashbookAccount?.name || cashbook || null,
          cashbookAccountId: cashbookAccount?._id ? String(cashbookAccount._id) : null,
        },
        createdBy: actorUserId,
        approvedBy: actorUserId,
        approvedAt: postingDate,
        status: "approved",
      });

      creditLeg = await postEntry({
        business: statement.business,
        property: statement.property,
        landlord: statement.landlord,
        sourceTransactionType: "processed_statement_payment",
        sourceTransactionId: String(recoveryEntryId),
        transactionDate: postingDate,
        statementPeriodStart: statement.periodStart,
        statementPeriodEnd: statement.periodEnd,
        category: "ADJUSTMENT",
        amount: recoveryAmount,
        debit: 0,
        credit: recoveryAmount,
        direction: "credit",
        accountId: propertyControlAccount._id,
        journalGroupId,
        payer: "landlord",
        receiver: "system",
        notes: `Recovery Cleared — ${stmtRef}`,
        metadata: {
          processedStatementId: String(statement._id),
          postingKind: "landlord_recovery",
          postingRole: "property_control_recovery",
          landlordReceiptNumber,
          paymentMethod: normalizedPaymentMethod,
          referenceNumber: referenceNumber || null,
          cashbook: cashbookAccount?.name || cashbook || null,
          cashbookAccountId: cashbookAccount?._id ? String(cashbookAccount._id) : null,
          offsetOfEntryId: String(debitLeg._id),
        },
        createdBy: actorUserId,
        approvedBy: actorUserId,
        approvedAt: postingDate,
        status: "approved",
      });
    } catch (postError) {
      if (debitLeg?._id) {
        await postReversal({ entryId: debitLeg._id, reason: `Auto-reversal: GL balance protection for landlord recovery — ${stmtRef}`, userId: actorUserId }).catch(() => null);
      }
      throw postError;
    }

    statement.amountRecovered = Number(statement.amountRecovered || 0) + recoveryAmount;
    statement.recoveryBalance = getOutstandingRecoveryBalance(statement);
    statement.recoveryDate = postingDate;
    statement.paymentMethod = normalizedPaymentMethod || statement.paymentMethod || null;
    statement.paymentReference = referenceNumber || statement.paymentReference || null;
    statement.recoveryHistory = Array.isArray(statement.recoveryHistory) ? statement.recoveryHistory : [];
    statement.recoveryHistory.push({
      amount: recoveryAmount,
      paymentDate: postingDate,
      paymentMethod: normalizedPaymentMethod,
      paymentReference: referenceNumber || null,
      notes: notes || null,
      createdBy: actorUserId,
      entryId: String(recoveryEntryId),
      receiptNumber: landlordReceiptNumber,
    });
    if (notes) {
      statement.notes = notes;
    }

    // Record the recovery as a posted landlord receipt (same two legs — nothing is posted twice) so it
    // shows in Landlord Receipts and can be reversed there. A failure here never undoes the recovery:
    // it can still be reversed from the statement's Recovery History.
    try {
      await LandlordReceipt.create({
        business: statement.business,
        landlord: statement.landlord,
        property: statement.property,
        receiptNumber: landlordReceiptNumber,
        receiptDate: postingDate,
        amount: recoveryAmount,
        category: "statement_recovery",
        paymentMethod: ["bank_transfer", "mobile_money", "cash", "check", "credit_card"].includes(normalizedPaymentMethod) ? normalizedPaymentMethod : "bank_transfer",
        cashbook: cashbookAccount?.name || cashbook || "Cashbook",
        referenceNumber: referenceNumber || landlordReceiptNumber, // required on receipts; a recovery may have none
        narration: `Landlord recovery — ${stmtRef}`,
        linkedDocumentType: "processed_statement",
        linkedDocumentId: String(statement._id),
        linkedDocumentRef: stmtRef,
        status: "posted",
        postedBy: actorUserId,
        postedAt: new Date(),
        journalGroupId,
        ledgerEntries: [debitLeg._id, creditLeg._id],
        metadata: { recoveryEntryId: String(recoveryEntryId), processedStatementId: String(statement._id) },
        createdBy: actorUserId,
      });
    } catch (receiptError) {
      console.error("Landlord recovery receipt not created:", receiptError?.message);
    }

    await statement.save();
    // captured before populate() below swaps statement.business for the company document
    const statementBusinessId = statement.business?._id || statement.business;
    const syncResult = await syncProcessedStatementSettlementState({
      statementDocument: statement,
      statementId: statement._id,
      businessId: statement.business,
    });
    const syncedStatement = syncResult?.statement || statement;
    await syncedStatement.populate([
      { path: "landlord", select: "landlordName firstName lastName" },
      { path: "property", select: "propertyCode propertyName name" },
      { path: "business", select: "companyName name" },
      { path: "sourceStatement", select: "statementNumber status approvedAt" },
      { path: "reversedBy", select: "username email surname otherNames" },
    ]);

    await aggregateChartOfAccountBalances(statementBusinessId, [
      String(cashbookAccount._id),
      String(propertyControlAccount._id),
    ]);

    res.status(200).json({
      success: true,
      message: "Recovery from landlord recorded successfully",
      data: {
        statement: syncedStatement,
        ledgerEntries: [debitLeg, creditLeg],
      },
    });
  } catch (err) {
    next(err);
  }
});

/**
 * Reverse one recorded recovery (from the statement's Recovery History; for recoveries recorded with a
 * landlord receipt, reversing that receipt does the same).
 * POST /api/landlord-payments/reverse-recovery  { statementId, entryId, reason }
 */
export const reverseRecoveryFromLandlord = withStatementLock(async (req, res, next) => {
  try {
    const { statementId, entryId, reason } = req.body || {};
    if (!statementId || !entryId) return next(createError(400, "statementId and entryId are required"));
    const businessId = await resolveBusinessId(req, statementId);
    const exists = await ProcessedStatement.exists(buildStatementLookup(statementId, businessId));
    if (!exists) return next(createError(404, "Processed statement not found or access denied"));
    const actorUserId = await resolveActorUserId(req, String(businessId || ""));
    const { statement } = await reverseStatementRecovery({
      businessId, statementId, recoveryEntryId: entryId, reason, userId: actorUserId,
    });
    await statement.populate([
      { path: "landlord", select: "landlordName firstName lastName" },
      { path: "property", select: "propertyCode propertyName name" },
      { path: "business", select: "companyName name" },
      { path: "sourceStatement", select: "statementNumber status approvedAt" },
      { path: "reversedBy", select: "username email surname otherNames" },
    ]);
    res.status(200).json({ success: true, message: "Recovery reversed. It shows as outstanding again.", data: { statement } });
  } catch (err) {
    if (err?.status) return next(createError(err.status, err.message));
    next(err);
  }
});

/**
 * Post commission income for a processed statement
 * POST /api/landlord-payments/post-commission
 */
export const postCommission = async (req, res, next) => {
  try {
    const { statementId, postingDate, amount, notes } = req.body;

    if (!statementId) {
      return next(createError(400, "statementId is required"));
    }

    const businessId = await resolveBusinessId(req, statementId);
    const statement = await ProcessedStatement.findOne(buildStatementLookup(statementId, businessId)).lean();

    if (!statement) {
      return next(createError(404, "Processed statement not found or access denied"));
    }

    const stmtRef = statement.sourceStatementNumber
      || (statement.periodStart
          ? new Date(statement.periodStart).toLocaleDateString("en-GB", { month: "short", year: "numeric" })
          : null)
      || `Statement ${String(statement._id).slice(-6)}`;

    const commissionAmount = Number(amount || statement.commissionAmount || 0);
    if (!commissionAmount || commissionAmount <= 0) {
      return next(createError(400, "Valid commission amount is required"));
    }

    const transactionDate = postingDate ? new Date(postingDate) : new Date();
    if (Number.isNaN(transactionDate.getTime())) {
      return next(createError(400, "Invalid postingDate"));
    }

    const [actorUserId, existingEntries] = await Promise.all([
      resolveActorUserId(req, String(statement.business || businessId || "")),
      findAccountLinkedCommissionAccrualEntries(statement),
    ]);

    if (existingEntries.length >= 2) {
      return res.status(200).json({
        success: true,
        message: "Commission had already been posted for this processed statement",
        data: {
          statement,
          alreadyPosted: true,
        },
      });
    }

    const { postEntry, postReversal } = await import("../../services/ledgerPostingService.js");
    const propertyControlAccount = await ensurePropertyControlAccount({
      businessId: statement.business,
      propertyId: statement.property,
    });
    const commissionIncomeAccount = await resolveCommissionIncomeAccount(statement.business);
    const journalGroupId = new mongoose.Types.ObjectId();

    let debitLeg, creditLeg;
    try {
      debitLeg = await postEntry({
        business: statement.business,
        property: statement.property,
        landlord: statement.landlord,
        sourceTransactionType: "processed_statement",
        sourceTransactionId: String(statement._id),
        transactionDate,
        statementPeriodStart: statement.periodStart,
        statementPeriodEnd: statement.periodEnd,
        category: "COMMISSION_CHARGE",
        amount: commissionAmount,
        debit: commissionAmount,
        credit: 0,
        direction: "debit",
        accountId: propertyControlAccount._id,
        journalGroupId,
        payer: "manager",
        receiver: "landlord",
        notes: `Management Commission — ${stmtRef}`,
        metadata: {
          processedStatementId: String(statement._id),
          postingKind: "commission_accrual",
          notes: notes || "",
          postingRole: "property_control_charge",
        },
        createdBy: actorUserId,
        approvedBy: actorUserId,
        approvedAt: transactionDate,
        status: "approved",
      });

      creditLeg = await postEntry({
        business: statement.business,
        property: statement.property,
        landlord: statement.landlord,
        sourceTransactionType: "processed_statement",
        sourceTransactionId: String(statement._id),
        transactionDate,
        statementPeriodStart: statement.periodStart,
        statementPeriodEnd: statement.periodEnd,
        category: "COMMISSION_CHARGE",
        amount: commissionAmount,
        debit: 0,
        credit: commissionAmount,
        direction: "credit",
        accountId: commissionIncomeAccount._id,
        journalGroupId,
        payer: "manager",
        receiver: "system",
        notes: `Management Commission — ${stmtRef}`,
        metadata: {
          processedStatementId: String(statement._id),
          postingKind: "commission_accrual",
          notes: notes || "",
          offsetOfEntryId: String(debitLeg._id),
          postingRole: "commission_income_accrual",
        },
        createdBy: actorUserId,
        approvedBy: actorUserId,
        approvedAt: transactionDate,
        status: "approved",
      });
    } catch (postError) {
      if (debitLeg?._id) {
        await postReversal({ entryId: debitLeg._id, reason: `Auto-reversal: GL balance protection for commission repost — ${stmtRef}`, userId: actorUserId }).catch(() => null);
      }
      throw postError;
    }

    await aggregateChartOfAccountBalances(statement.business, [
      String(propertyControlAccount._id),
      String(commissionIncomeAccount._id),
    ]);

    res.status(200).json({
      success: true,
      message: "Commission posted successfully",
      data: {
        statement,
        entries: [debitLeg, creditLeg],
      },
    });
  } catch (err) {
    next(err);
  }
};

export default {
  listLandlordPayments,
  payLandlord,
  recordRecoveryFromLandlord,
  postCommission,
};
