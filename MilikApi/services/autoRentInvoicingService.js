import CompanySettings from "../models/CompanySettings.js";
import Lease from "../models/Lease.js";
import Tenant from "../models/Tenant.js";
import Unit from "../models/Unit.js";
import { toObjectId } from "../utils/db.js";
import { createTenantInvoiceRecord, BATCH_INVOICE_RECOMPUTE_JOB } from "../controllers/propertyController/tenantInvoices.js";
import { ensureSystemChartOfAccounts } from "./chartOfAccountsService.js";
import { enqueueJob } from "./jobQueue.js";
import {
  resolveBillingPeriodFromSettings,
  resolveOccurrencePeriodStart,
  buildSchedulePeriodKey,
  buildRecurringChargeIdempotencyKey,
} from "./billingPeriodService.js";
import { sendAdHocSms, sendAdHocEmail } from "./communicationService.js";
import { getChargeTypes, chargeKeyForCode } from "./chargeTypeService.js";


// Returns true if today is the day invoices should be generated for a given config.
// effective trigger = billingDay - daysInAdvance (wraps into previous month when needed).
const isTriggerDay = (billingDay, daysInAdvance, today = new Date()) => {
  const bd = Math.max(1, Math.min(28, Number(billingDay) || 1));
  const adv = Math.max(0, Math.min(14, Number(daysInAdvance) || 0));
  const todayDay = today.getDate();
  const triggerDay = bd - adv;

  if (triggerDay >= 1) {
    return todayDay === triggerDay;
  }

  // triggerDay <= 0 means we roll into the previous month's tail
  const prevMonthDays = new Date(today.getFullYear(), today.getMonth(), 0).getDate();
  const effectivePrevDay = prevMonthDays + triggerDay;
  return todayDay === effectivePrevDay;
};

// Resolve the target invoice/due month from today + advance config.
// When daysInAdvance > 0 the target is next month (advance invoicing).
const resolveTargetMonth = (daysInAdvance, today = new Date()) => {
  const adv = Math.max(0, Math.min(14, Number(daysInAdvance) || 0));
  let year = today.getFullYear();
  let month = today.getMonth(); // 0-indexed
  if (adv > 0) {
    month += 1;
    if (month > 11) { month = 0; year += 1; }
  }
  return { year, month };
};

// Returns true when (targetYear, targetMonth) is a billing month for this lease.
// Monthly leases bill every month FROM the lease's start month onward.
// Non-monthly leases (quarterly = 3 months, semi-annual = 6, annual = 12) only bill
// in months that are a multiple of durationInMonths away from the lease start month.
// A target month before the lease's own start month is never a billing month for
// either case — a lease pre-registered for a future move-in (startDate in the future,
// but status already "active", which AddTenant.jsx's move-in date picker allows) must
// not be charged rent for a month before its tenancy actually begins.
const isBillingMonth = (leaseStartDate, durationInMonths, targetYear, targetMonth) => {
  const start = new Date(leaseStartDate);
  if (isNaN(start.getTime())) return true; // no usable start date — default to always bill
  const monthsElapsed =
    (targetYear - start.getFullYear()) * 12 + (targetMonth - start.getMonth());
  if (monthsElapsed < 0) return false; // lease hasn't started yet as of the target billing month
  if (!durationInMonths || durationInMonths <= 1) return true; // monthly
  return monthsElapsed % durationInMonths === 0;
};

// Build a human-readable period label based on target month and duration.
const buildPeriodLabel = (year, month, durationInMonths) => {
  const startDate = new Date(year, month, 1);
  if (!durationInMonths || durationInMonths <= 1) {
    return startDate.toLocaleDateString("en-GB", { month: "long", year: "numeric" });
  }
  const endMonth = month + durationInMonths - 1;
  const endYear = year + Math.floor(endMonth / 12);
  const endDate = new Date(endYear, endMonth % 12, 1);
  const startLabel = startDate.toLocaleDateString("en-GB", { month: "short", year: "numeric" });
  const endLabel = endDate.toLocaleDateString("en-GB", { month: "short", year: "numeric" });
  return `${startLabel} – ${endLabel}`;
};

// Send an invoice notification to a tenant (best-effort; errors are swallowed).
const sendInvoiceNotification = async ({ businessId, notifyChannel, tenant, amount, dueDate, periodLabel }) => {
  if (!tenant) return;
  const dueDateStr = dueDate instanceof Date
    ? dueDate.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })
    : String(dueDate || "");
  const amountStr = `KES ${Number(amount || 0).toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const body = `Dear ${tenant.name || "Tenant"}, your rent invoice of ${amountStr} for ${periodLabel} is ready. Due date: ${dueDateStr}.`;
  const subject = `Rent Invoice — ${periodLabel}`;

  try {
    if (["sms", "both"].includes(notifyChannel) && tenant.phone) {
      await sendAdHocSms({ businessId, phone: tenant.phone, body, templateKey: "auto_invoice_rent", recipientName: tenant.name || "" });
    }
    if (["email", "both"].includes(notifyChannel) && tenant.email) {
      await sendAdHocEmail({ businessId, to: tenant.email, subject, bodyText: body });
    }
  } catch {
    // best-effort — never fail the run because of a notification error
  }
};

// Process one company. Returns { created, skipped, errors } or null if not trigger day.
const processCompany = async (businessId, settings, billingPeriods, today, forceRun, triggeredBy) => {
  const { billingDay, daysInAdvance, notifyTenants, notifyChannel } = settings;

  if (!forceRun && !isTriggerDay(billingDay, daysInAdvance, today)) {
    return null;
  }

  const { year: targetYear, month: targetMonth } = resolveTargetMonth(daysInAdvance, today);
  const invoiceDate = new Date(today.getFullYear(), today.getMonth(), today.getDate());

  await ensureSystemChartOfAccounts(businessId);

  const activeLeases = await Lease.find({
    business: toObjectId(String(businessId)),
    status: "active",
    autoInvoice: { $ne: false },
  })
    .select("tenant unit rentAmount description billingPeriodKey paymentDueDay startDate")
    .lean();

  // Lease has no `property` field of its own — it's only known via the unit,
  // so batch-load units for both their label and their property reference.
  const allUnitIds = activeLeases.map((l) => l.unit).filter(Boolean);
  let unitMap = new Map();
  if (allUnitIds.length) {
    const unitRecords = await Unit.find({ _id: { $in: allUnitIds } })
      .select("_id unitNumber unitName name property")
      .lean();
    unitMap = new Map(unitRecords.map((u) => [
      String(u._id),
      { label: u.unitNumber || u.unitName || u.name || "", property: u.property || null },
    ]));
  }

  // Batch-load tenant contact info + each tenant's recurring utility rows (the latter unconditionally
  // — utilities piggyback on the same billing-day run rent does, whether or not notifications
  // are on). One-time utility charges are a separate, immediate action (chargeTenantUtilitiesNow
  // in controllers/propertyController/tenants.js) and never land here at all.
  let tenantMap = new Map();
  {
    const tenantIds = activeLeases.filter((l) => l.tenant).map((l) => String(l.tenant));
    if (tenantIds.length) {
      const tenants = await Tenant.find({ _id: { $in: tenantIds }, business: toObjectId(String(businessId)) })
        .select("name phone email utilities recurringCharges")
        .lean();
      tenantMap = new Map(tenants.map((t) => [String(t._id), t]));
    }
  }

  // Company charge types (service charge, parking...) that tenants' recurring charges point at;
  // an archived type is no longer billed.
  const activeChargeTypes = new Map(
    (await getChargeTypes(businessId)).filter((t) => t?.isActive !== false).map((t) => [String(t.code), t])
  );

  let created = 0;
  let skipped = 0;
  // Breaks the one generic "skipped" counter down by cause, so a persistent data problem
  // (e.g. a unit with no property reference) is visible in the run summary instead of being
  // indistinguishable from the normal, expected "not this lease's billing month" skip every
  // other lease produces most months.
  const skipReasons = { missingData: 0, missingProperty: 0, notBillingMonth: 0, duplicate: 0 };
  const errors = [];
  const notificationQueue = [];
  const touchedTenantIds = new Set();
  const touchedAccountIds = new Set();

  const systemReq = { user: { isSystemAdmin: true, company: businessId } };

  // Shared across every lease in this company's run — the per-item fetches/lookups
  // createTenantInvoiceRecord would otherwise repeat (property/unit/tenant docs, posting
  // account resolution, monthly-conflict checks) are cached here instead, the same pattern
  // createTenantInvoicesBatch already uses for the manual/bulk invoicing paths.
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

  // Only 1-4 distinct durations exist per company (DEFAULT_BILLING_PERIODS); computed once
  // instead of per lease (each call does 2x Intl date formatting).
  const periodLabelCache = new Map();
  const periodLabelFor = (durationInMonths) => {
    if (!periodLabelCache.has(durationInMonths)) {
      periodLabelCache.set(durationInMonths, buildPeriodLabel(targetYear, targetMonth, durationInMonths));
    }
    return periodLabelCache.get(durationInMonths);
  };

  // Process in chunks of 50 to avoid saturating the MongoDB connection pool
  // when companies have hundreds or thousands of active leases.
  const CHUNK_SIZE = 50;
  for (let i = 0; i < activeLeases.length; i += CHUNK_SIZE) {
    await Promise.all(activeLeases.slice(i, i + CHUNK_SIZE).map(async (lease) => {
      if (!lease.tenant || !lease.unit) {
        skipped++;
        skipReasons.missingData++;
        return;
      }
      // A lease with no rent (e.g. an owner-occupier handed over from Property Sales) still gets its
      // recurring utility and service-charge bills; only the rent invoice itself is skipped.
      const billsRent = Number(lease.rentAmount || 0) > 0;
      const tenantRow = tenantMap.get(String(lease.tenant));
      if (!billsRent && !tenantRow?.utilities?.length && !tenantRow?.recurringCharges?.length) {
        skipped++;
        skipReasons.missingData++;
        return;
      }
      const unitInfo = unitMap.get(String(lease.unit));
      if (!unitInfo?.property) {
        skipped++;
        skipReasons.missingProperty++;
        console.error(`[AutoInvoicing] lease ${lease._id} skipped: unit ${lease.unit} has no linked property`);
        return;
      }

      // Resolve this lease's billing period duration
      const periodRecord = resolveBillingPeriodFromSettings(billingPeriods, lease.billingPeriodKey || "monthly");
      const durationInMonths = Math.max(1, Number(periodRecord?.durationInMonths || 1));

      // Skip if this month is not a billing month for this lease's cycle (includes a lease
      // pre-registered for a future move-in whose start month hasn't arrived yet).
      if (!isBillingMonth(lease.startDate, durationInMonths, targetYear, targetMonth)) {
        skipped++;
        skipReasons.notBillingMonth++;
        return;
      }

      // Per-lease due date uses lease.paymentDueDay; fall back to company billingDay
      const leaseDueDay = Math.max(1, Math.min(28, Number(lease.paymentDueDay || billingDay || 1)));
      const dueDate = new Date(targetYear, targetMonth, leaseDueDay);

      const periodLabel = periodLabelFor(durationInMonths);
      const unitNumber = unitInfo?.label || "";

      // periodKey identifies WHICH occurrence of the lease's schedule this is (e.g.
      // "monthly:2026-11-01" for November), walked forward from the lease's start date the same
      // way the booking UI computes it client-side — NOT the lease's raw startDate itself, which
      // is only correct for a lease's very first billing month. Deriving the idempotencyKey from
      // that same periodKey, via the SAME canonical builder tenantInvoices.js's manual-booking
      // path uses, is what makes the two paths produce an IDENTICAL key for the same
      // tenant/unit/period — the real fix for the GLR double-booking incident: previously cron's
      // own `auto_rent_<tenant>_<year>_<month>` format never matched the manual-booking path's
      // key, so the unique {business, idempotencyKey} index could never catch a cross-path
      // duplicate, only two calls racing on the exact same path.
      const occurrenceStart = resolveOccurrencePeriodStart({
        leaseStartDate: lease.startDate,
        billingPeriodKey: periodRecord?.key || "monthly",
        durationInMonths,
        targetYear,
        targetMonth,
      });
      const periodKey = occurrenceStart
        ? buildSchedulePeriodKey({ startDate: occurrenceStart, billingPeriodKey: periodRecord?.key || "monthly" })
        : "";
      if (!periodKey) {
        // Falls back to the older, looser key format below — this is the exact key mismatch
        // that caused the GLR double-booking incident, so it should never be silent when it
        // happens. Legitimate cause today: a lease with a missing/unparseable startDate.
        console.error(`[AutoInvoicing] lease ${lease._id} could not resolve a canonical period — falling back to legacy idempotency key (check lease.startDate)`);
      }
      const idempotencyKey = periodKey
        ? buildRecurringChargeIdempotencyKey({ tenantId: lease.tenant, unitId: lease.unit, category: "RENT_CHARGE", periodKey })
        : `auto_rent_${String(lease.tenant)}_${targetYear}_${String(targetMonth + 1).padStart(2, "0")}`;

      if (billsRent) {
        try {
          const result = await createTenantInvoiceRecord({
            req: systemReq,
            payload: {
              business: String(businessId),
              tenant: String(lease.tenant),
              unit: String(lease.unit),
              property: String(unitInfo.property),
              category: "RENT_CHARGE",
              amount: Number(lease.rentAmount),
              description: unitNumber ? `Rent — ${periodLabel} · Unit ${unitNumber}` : `Rent — ${periodLabel}`,
              invoiceDate: invoiceDate.toISOString(),
              dueDate: dueDate.toISOString(),
              idempotencyKey,
              metadata: { autoGenerated: true, billingDay, period: periodLabel, triggeredBy, ...(periodKey ? { periodKey, billingPeriodKey: periodRecord?.key || "monthly" } : {}) },
            },
            options: { skipEnsureSystemAccounts: true, deferPostProcessing: true, batchContext },
          });
          created++;
          if (result?.tenantId) touchedTenantIds.add(String(result.tenantId));
          for (const accountId of result?.touchedAccountIds || []) {
            if (accountId) touchedAccountIds.add(String(accountId));
          }

          // createTenantInvoiceRecord only auto-applies tagged prepayments (e.g. a "Rent
          // Prepayment" credit) on its own non-deferred path — deferPostProcessing above skips
          // it, so it must be re-run here explicitly, same as the manual single-invoice endpoint
          // does for the same reason (tenantInvoices.js's createTenantInvoice handler).
          if (result?.tenantId && result?.invoice) {
            try {
              const { autoApplyPrepayments } = await import("../controllers/propertyController/rentPayment.js");
              await autoApplyPrepayments({
                businessId: String(businessId),
                tenantId: String(result.tenantId),
                invoice: result.invoice,
                actorId: null,
              });
            } catch (prepErr) {
              console.error(`[AutoInvoicing] prepayment auto-apply failed for tenant ${result.tenantId}:`, prepErr?.message);
            }
          }
          if (notifyTenants && notifyChannel && notifyChannel !== "none") {
            notificationQueue.push({ tenantId: String(lease.tenant), amount: lease.rentAmount, dueDate, periodLabel });
          }
        } catch (err) {
          if (/idempotencyKey|duplicate key/i.test(String(err?.message || ""))) {
            skipped++;
            skipReasons.duplicate++;
          } else {
            errors.push({ leaseId: String(lease._id), message: err?.message || String(err) });
          }
        }
      }

      // Recurring utility charges — same billing-day/period/idempotency pattern as rent above,
      // one UTILITY_CHARGE invoice per configured row. Independent of whether the rent invoice
      // itself just succeeded or was skipped as a duplicate — a different idempotency key, so one
      // never blocks the other. Rows marked isIncluded are bundled into rent and never billed
      // separately; a one-time charge (chargeTenantUtilitiesNow) never reaches tenant.utilities at
      // all, so this loop only ever sees genuinely recurring rows.
      const tenantUtilities = tenantMap.get(String(lease.tenant))?.utilities || [];
      for (const row of tenantUtilities) {
        if (row.isIncluded) continue;
        const utilityCharge = Number(row.unitCharge || 0);
        if (utilityCharge <= 0) continue;
        const utilityLabel = row.utilityLabel || row.utility || "Utility";
        const utilityIdempotencyKey = periodKey
          ? buildRecurringChargeIdempotencyKey({ tenantId: lease.tenant, unitId: lease.unit, category: "UTILITY_CHARGE", utilityType: row.utility || utilityLabel, periodKey })
          : `auto_utility_${String(lease.tenant)}_${String(row.utility || utilityLabel)}_${targetYear}_${String(targetMonth + 1).padStart(2, "0")}`;
        try {
          const utilResult = await createTenantInvoiceRecord({
            req: systemReq,
            payload: {
              business: String(businessId),
              tenant: String(lease.tenant),
              unit: String(lease.unit),
              property: String(unitInfo.property),
              category: "UTILITY_CHARGE",
              amount: utilityCharge,
              description: unitNumber ? `${utilityLabel} — ${periodLabel} · Unit ${unitNumber}` : `${utilityLabel} — ${periodLabel}`,
              invoiceDate: invoiceDate.toISOString(),
              dueDate: dueDate.toISOString(),
              idempotencyKey: utilityIdempotencyKey,
              metadata: {
                autoGenerated: true,
                utilityType: row.utility || utilityLabel,
                sourceTransactionType: "recurring_tenant_utility",
                period: periodLabel,
                triggeredBy,
                ...(periodKey ? { periodKey, billingPeriodKey: periodRecord?.key || "monthly" } : {}),
              },
            },
            options: { skipEnsureSystemAccounts: true, deferPostProcessing: true, batchContext },
          });
          created++;
          if (utilResult?.tenantId) touchedTenantIds.add(String(utilResult.tenantId));
          for (const accountId of utilResult?.touchedAccountIds || []) {
            if (accountId) touchedAccountIds.add(String(accountId));
          }
        } catch (utilErr) {
          if (/idempotencyKey|duplicate key/i.test(String(utilErr?.message || ""))) {
            skipped++;
            skipReasons.duplicate++;
          } else {
            errors.push({ leaseId: String(lease._id), message: `Utility "${utilityLabel}": ${utilErr?.message || String(utilErr)}` });
          }
        }
      }

      // Recurring charges from the company's charge types (service charge, parking...) — same
      // billing day, period, due date and idempotency pattern as utilities above, one OTHER_CHARGE
      // invoice per row. Owner, statement, penalty and tax behaviour are applied by
      // createTenantInvoiceRecord from the charge type itself (chargeTypeService.js).
      const tenantCharges = tenantMap.get(String(lease.tenant))?.recurringCharges || [];
      for (const row of tenantCharges) {
        const chargeType = activeChargeTypes.get(String(row?.chargeType || ""));
        const chargeAmount = Number(row?.amount || 0);
        if (!chargeType || chargeAmount <= 0) continue;
        const billItemKey = chargeKeyForCode(chargeType.code);
        const chargeIdempotencyKey = periodKey
          ? buildRecurringChargeIdempotencyKey({ tenantId: lease.tenant, unitId: lease.unit, category: "OTHER_CHARGE", utilityType: billItemKey, periodKey })
          : `auto_charge_${String(lease.tenant)}_${chargeType.code}_${targetYear}_${String(targetMonth + 1).padStart(2, "0")}`;
        try {
          const chargeResult = await createTenantInvoiceRecord({
            req: systemReq,
            payload: {
              business: String(businessId),
              tenant: String(lease.tenant),
              unit: String(lease.unit),
              property: String(unitInfo.property),
              category: "OTHER_CHARGE",
              amount: chargeAmount,
              description: unitNumber ? `${chargeType.name} — ${periodLabel} · Unit ${unitNumber}` : `${chargeType.name} — ${periodLabel}`,
              invoiceDate: invoiceDate.toISOString(),
              dueDate: dueDate.toISOString(),
              idempotencyKey: chargeIdempotencyKey,
              metadata: {
                autoGenerated: true,
                billItemKey,
                sourceTransactionType: "recurring_tenant_charge",
                period: periodLabel,
                triggeredBy,
                ...(periodKey ? { periodKey, billingPeriodKey: periodRecord?.key || "monthly" } : {}),
              },
            },
            options: { skipEnsureSystemAccounts: true, deferPostProcessing: true, batchContext },
          });
          created++;
          if (chargeResult?.tenantId) touchedTenantIds.add(String(chargeResult.tenantId));
          for (const accountId of chargeResult?.touchedAccountIds || []) {
            if (accountId) touchedAccountIds.add(String(accountId));
          }
        } catch (chargeErr) {
          if (/idempotencyKey|duplicate key/i.test(String(chargeErr?.message || ""))) {
            skipped++;
            skipReasons.duplicate++;
          } else {
            errors.push({ leaseId: String(lease._id), message: `Charge "${chargeType.name}": ${chargeErr?.message || String(chargeErr)}` });
          }
        }
      }
    }));
  }

  // Send notifications after all invoices are created (best-effort)
  if (notificationQueue.length) {
    await Promise.allSettled(
      notificationQueue.map(({ tenantId, amount, dueDate, periodLabel }) => {
        const tenant = tenantMap.get(tenantId);
        return sendInvoiceNotification({ businessId, notifyChannel, tenant, amount, dueDate, periodLabel });
      })
    );
  }

  // Balances were only incrementally updated during creation (deferPostProcessing above) — the
  // same background full-recompute the manual/bulk batch endpoint uses, run once per company run
  // instead of once per lease.
  if (touchedTenantIds.size > 0 || touchedAccountIds.size > 0) {
    await enqueueJob(
      BATCH_INVOICE_RECOMPUTE_JOB,
      { businessId: String(businessId), tenantIds: Array.from(touchedTenantIds), accountIds: Array.from(touchedAccountIds) },
      { businessId }
    );
  }

  return { created, skipped, skipReasons, errors };
};

// Main entry point. Call with no args from cron (processes all enabled companies).
// Call with a businessId for manual trigger or testing.
// Set forceRun=true to bypass the enabled flag and the trigger-day check.
// Set triggeredBy='manual' when called from a user-initiated endpoint.
export const processAutoRentInvoices = async (
  businessId = null,
  today = new Date(),
  { forceRun = false, triggeredBy = "cron" } = {}
) => {
  const query = forceRun ? {} : { "autoInvoicing.enabled": true };
  if (businessId) query.company = toObjectId(String(businessId));

  const settingsDocs = await CompanySettings.find(query)
    .select("company autoInvoicing billingPeriods")
    .lean();

  const results = [];

  for (const doc of settingsDocs) {
    const companyId = String(doc.company);
    const billingPeriods = doc.billingPeriods || [];
    try {
      const result = await processCompany(companyId, doc.autoInvoicing, billingPeriods, today, forceRun, triggeredBy);
      if (result === null) continue;

      const reasons = result.skipReasons || {};
      const reasonBits = [
        reasons.missingProperty ? `${reasons.missingProperty} missing property` : null,
        reasons.missingData ? `${reasons.missingData} missing tenant/unit/rent` : null,
        reasons.notBillingMonth ? `${reasons.notBillingMonth} not billing month` : null,
        reasons.duplicate ? `${reasons.duplicate} already invoiced` : null,
      ].filter(Boolean).join(", ");
      const summary = `Created ${result.created}, skipped ${result.skipped}${reasonBits ? ` (${reasonBits})` : ""}, errors ${result.errors.length}`;

      await CompanySettings.updateOne(
        { company: doc.company },
        {
          $set: {
            "autoInvoicing.lastRunAt": new Date(),
            "autoInvoicing.lastRunSummary": summary,
          },
          $push: {
            "autoInvoicing.runHistory": {
              $each: [{
                runAt: new Date(),
                created: result.created,
                skipped: result.skipped,
                errors: result.errors.length,
                summary,
                triggeredBy,
              }],
              $position: 0,
              $slice: 20,
            },
          },
        }
      );

      results.push({ businessId: companyId, ...result, summary });

      if (result.errors.length) {
        console.error(`[AutoInvoicing] ${companyId} had ${result.errors.length} error(s):`, result.errors);
      }
    } catch (err) {
      console.error(`[AutoInvoicing] Failed for company ${companyId}:`, err?.message || err);
      results.push({ businessId: companyId, created: 0, skipped: 0, errors: [{ message: err?.message }] });
    }
  }

  return results;
};
