import { describe, it, expect } from "vitest";
import { applyDueRentReviews, computeNewRent, computeNextEffectiveDate } from "./rentEscalationService.js";
import Lease from "../models/Lease.js";
import { createTestLease } from "../test/factories.js";

describe("computeNewRent", () => {
  it("percentage increase/decrease, amount, and fixed_rent all match the frontend's own formula", () => {
    expect(computeNewRent(18000, "percentage", 5, "increase")).toBe(18900);
    expect(computeNewRent(18000, "percentage", 5, "decrease")).toBe(17100);
    expect(computeNewRent(18000, "amount", 2000, "increase")).toBe(20000);
    expect(computeNewRent(18000, "amount", 2000, "decrease")).toBe(16000);
    expect(computeNewRent(18000, "fixed_rent", 25000, "decrease")).toBe(25000); // direction ignored
  });
});

describe("computeNextEffectiveDate", () => {
  it("walks forward by the record's own cadence, anchored on the date that just applied", () => {
    const base = new Date(Date.UTC(2026, 11, 4)); // 4 Dec 2026
    expect(computeNextEffectiveDate(base, "quarterly").getUTCMonth()).toBe(2); // +3mo -> March 2027
    expect(computeNextEffectiveDate(base, "biannual").getUTCMonth()).toBe(5); // +6mo -> June 2027
    expect(computeNextEffectiveDate(base, "yearly").getUTCFullYear()).toBe(2027);
  });
});

describe("applyDueRentReviews", () => {
  it("applies a due percentage escalation, updates lease.rentAmount, and schedules the next recurrence", async () => {
    const today = new Date();
    const dueDate = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1); // due yesterday
    const { lease, company } = await createTestLease({
      rentAmount: 18000,
      rentReviewRecords: [{
        id: "REV-1",
        reviewType: "escalation",
        type: "percentage",
        direction: "increase",
        value: 5,
        frequency: "yearly",
        effectiveDate: dueDate,
        status: "Scheduled",
      }],
    });

    const result = await applyDueRentReviews(company._id, today, { triggeredBy: "manual" });
    expect(result.applied).toBe(1);
    expect(result.errors).toHaveLength(0);

    const updated = await Lease.findById(lease._id).lean();
    expect(updated.rentAmount).toBe(18900);

    const applied = updated.rentReviewRecords.find((r) => r.id === "REV-1");
    expect(applied.status).toBe("Applied");
    expect(applied.previousRent).toBe(18000);
    expect(applied.resultingRent).toBe(18900);
    expect(applied.appliedAt).toBeTruthy();

    // Recurring (yearly, not "once") — a next Scheduled record must be queued.
    const scheduled = updated.rentReviewRecords.find((r) => r.status === "Scheduled");
    expect(scheduled).toBeTruthy();
    expect(scheduled.value).toBe(5);
    expect(new Date(scheduled.effectiveDate).getFullYear()).toBe(new Date(dueDate).getFullYear() + 1);
  });

  it("does not create a next recurrence for a one-off review", async () => {
    const today = new Date();
    const dueDate = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
    const { lease, company } = await createTestLease({
      rentAmount: 15000,
      rentReviewRecords: [{
        id: "REV-ONCE",
        reviewType: "review",
        type: "amount",
        direction: "increase",
        value: 1000,
        frequency: "once",
        effectiveDate: dueDate,
        status: "Scheduled",
      }],
    });

    await applyDueRentReviews(company._id, today);

    const updated = await Lease.findById(lease._id).lean();
    expect(updated.rentAmount).toBe(16000);
    expect(updated.rentReviewRecords).toHaveLength(1);
    expect(updated.rentReviewRecords[0].status).toBe("Applied");
  });

  it("leaves a not-yet-due Scheduled record untouched", async () => {
    const today = new Date();
    const futureDate = new Date(today.getFullYear(), today.getMonth() + 2, 1);
    const { lease, company } = await createTestLease({
      rentAmount: 20000,
      rentReviewRecords: [{
        id: "REV-FUTURE",
        reviewType: "escalation",
        type: "percentage",
        direction: "increase",
        value: 10,
        frequency: "yearly",
        effectiveDate: futureDate,
        status: "Scheduled",
      }],
    });

    const result = await applyDueRentReviews(company._id, today);
    expect(result.applied).toBe(0);

    const updated = await Lease.findById(lease._id).lean();
    expect(updated.rentAmount).toBe(20000);
    expect(updated.rentReviewRecords[0].status).toBe("Scheduled");
  });

  it("chains two overdue records in effectiveDate order instead of basing both off the same stale rent", async () => {
    const today = new Date();
    const firstDue = new Date(today.getFullYear(), today.getMonth() - 2, 1);
    const secondDue = new Date(today.getFullYear(), today.getMonth() - 1, 1);
    const { lease, company } = await createTestLease({
      rentAmount: 10000,
      rentReviewRecords: [
        { id: "REV-A", reviewType: "escalation", type: "percentage", direction: "increase", value: 10, frequency: "once", effectiveDate: firstDue, status: "Scheduled" },
        { id: "REV-B", reviewType: "escalation", type: "percentage", direction: "increase", value: 10, frequency: "once", effectiveDate: secondDue, status: "Scheduled" },
      ],
    });

    const result = await applyDueRentReviews(company._id, today);
    expect(result.applied).toBe(2);

    const updated = await Lease.findById(lease._id).lean();
    // 10000 -> 11000 (REV-A) -> 12100 (REV-B), NOT 10000*1.1 + 10000*1.1 computed independently
    expect(updated.rentAmount).toBe(12100);
    const recA = updated.rentReviewRecords.find((r) => r.id === "REV-A");
    const recB = updated.rentReviewRecords.find((r) => r.id === "REV-B");
    expect(recA.resultingRent).toBe(11000);
    expect(recB.previousRent).toBe(11000);
    expect(recB.resultingRent).toBe(12100);
  });
});
