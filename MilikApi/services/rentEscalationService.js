import Lease from "../models/Lease.js";
import { toObjectId } from "../utils/db.js";
import { emitToCompany } from "../utils/socketManager.js";

// Single source of truth for "what does this adjustment do to the rent" — mirrors
// MilikClient/src/pages/Tenants/TenantStatement.jsx's computeNewRent exactly, so a review's
// previewed amount (shown to the user when scheduling it) and its actual applied amount
// (computed here, independently, at apply time) can never drift apart from duplicated logic.
export const computeNewRent = (current, type, value, direction = "increase") => {
  const v = Number(value) || 0;
  if (type === "fixed_rent") return Math.max(0, Math.round(v));
  const sign = direction === "decrease" ? -1 : 1;
  if (type === "percentage") return Math.max(0, Math.round(Number(current || 0) * (1 + (sign * v) / 100)));
  return Math.max(0, Math.round(Number(current || 0) + sign * v));
};

// Mirrors computeNextDate in the same frontend file — walks a recurring review's effective
// date forward by its own cadence, anchored on the date that just applied (not "today"), so a
// late cron run doesn't compress the next cycle.
export const computeNextEffectiveDate = (dateValue, frequency) => {
  const d = new Date(dateValue);
  if (frequency === "quarterly") d.setMonth(d.getMonth() + 3);
  else if (frequency === "biannual") d.setMonth(d.getMonth() + 6);
  else d.setFullYear(d.getFullYear() + 1);
  return d;
};

let applyIdCounter = 0;
const nextReviewId = () => `REV-${Date.now()}-${(++applyIdCounter).toString(36)}`;

// Applies ONE due "Scheduled" record against a lease's CURRENT rentAmount (not whatever
// previousRent/resultingRent preview was stored when it was first scheduled — rentAmount may
// have moved since, including from an earlier record in the same batch), recording the real
// previousRent/resultingRent actually used. Returns the mutated record and, for a recurring
// cadence, the next "Scheduled" record to append — caller is responsible for persisting both
// and for setting lease.rentAmount to the returned resultingRent.
export const applyOneReviewRecord = (record, currentRentAmount, now = new Date()) => {
  const previousRent = Number(currentRentAmount || 0);
  const resultingRent = computeNewRent(previousRent, record.type, record.value, record.direction || "increase");

  const applied = {
    ...record,
    status: "Applied",
    previousRent,
    resultingRent,
    appliedAt: now,
    updatedAt: now,
  };

  let nextRecord = null;
  if (String(record.frequency || "").toLowerCase() !== "once") {
    nextRecord = {
      id: nextReviewId(),
      reviewType: record.reviewType || "review",
      type: record.type,
      direction: record.direction || "increase",
      value: record.value,
      frequency: record.frequency,
      effectiveDate: computeNextEffectiveDate(record.effectiveDate, record.frequency),
      note: record.note || "",
      status: "Scheduled",
      previousRent: 0,
      resultingRent: 0,
      appliedAt: null,
      createdAt: now,
      updatedAt: now,
    };
  }

  return { applied, resultingRent, nextRecord };
};

// Main entry point — daily cron (no args) applies every due review across every company;
// pass businessId to scope to one company (manual trigger / testing). Processes a lease's own
// due records in effectiveDate order so a lease with more than one overdue record (e.g. the
// cron was down for a while) chains correctly instead of computing every one off the same
// stale base rent.
export const applyDueRentReviews = async (businessId = null, today = new Date(), { triggeredBy = "cron" } = {}) => {
  const filter = {
    status: "active",
    rentReviewRecords: { $elemMatch: { status: "Scheduled", effectiveDate: { $lte: today } } },
  };
  if (businessId) filter.business = toObjectId(String(businessId));

  const leases = await Lease.find(filter).select("business rentAmount rentReviewRecords");

  let applied = 0;
  const errors = [];

  for (const lease of leases) {
    try {
      const records = Array.isArray(lease.rentReviewRecords) ? lease.rentReviewRecords : [];
      const dueIds = records
        .filter((r) => r.status === "Scheduled" && new Date(r.effectiveDate) <= today)
        .sort((a, b) => new Date(a.effectiveDate) - new Date(b.effectiveDate))
        .map((r) => r.id);
      if (!dueIds.length) continue;

      let rentAmount = Number(lease.rentAmount || 0);
      const byId = new Map(records.map((r) => [r.id, r]));
      const additions = [];

      for (const id of dueIds) {
        const record = byId.get(id);
        if (!record || record.status !== "Scheduled") continue; // guard — shouldn't recur, but never double-apply
        const { applied: appliedRecord, resultingRent, nextRecord } = applyOneReviewRecord(record, rentAmount, today);
        byId.set(id, appliedRecord);
        rentAmount = resultingRent;
        if (nextRecord) additions.push(nextRecord);
      }

      const nextRecords = [...records.map((r) => byId.get(r.id) || r), ...additions];
      lease.rentReviewRecords = nextRecords;
      lease.rentAmount = rentAmount;
      await lease.save();
      emitToCompany(lease.business, "lease:updated", lease.toObject());
      applied += dueIds.length;
    } catch (err) {
      console.error(`[RentEscalations] lease ${lease._id} failed:`, err?.message || err);
      errors.push({ leaseId: String(lease._id), message: err?.message || String(err) });
    }
  }

  return { applied, leasesTouched: leases.length, errors, triggeredBy };
};
