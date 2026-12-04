import { describe, it, expect } from "vitest";
import { createLease, renewLease, updateLease, applyLeaseReviewNow } from "./lease.js";
import { callController } from "../../test/callController.js";
import Lease from "../../models/Lease.js";
import {
  createTestTenant,
  createTestUser,
  createTestLease,
} from "../../test/factories.js";

describe("createLease", () => {
  it("creates a lease for a tenant/unit and auto-resolves the landlord from the property", async () => {
    const { tenant, unit, company, landlord } = await createTestTenant({});
    const user = await createTestUser({ company });

    const startDate = new Date(new Date().getFullYear(), 0, 1);
    const endDate = new Date(new Date().getFullYear() + 1, 0, 1);

    const { statusCode, payload } = await callController(createLease, {
      body: {
        tenant: String(tenant._id),
        unit: String(unit._id),
        startDate,
        endDate,
        rentAmount: unit.rent,
        depositAmount: unit.deposit,
        status: "active",
      },
      user,
    });

    expect(statusCode).toBe(201);
    expect(payload.agreementNumber).toMatch(/^AGR-\d{4}-\d{4}$/);
    expect(String(payload.landlord?._id || payload.landlord)).toBe(String(landlord._id));
    expect(payload.status).toBe("active");
  });
});

describe("renewLease", () => {
  it("renews an active lease: original becomes 'renewed', a new active lease is created", async () => {
    const { tenant, unit, company } = await createTestTenant({});
    const user = await createTestUser({ company });

    const startDate = new Date(new Date().getFullYear() - 1, 0, 1);
    const endDate = new Date(new Date().getFullYear(), 0, 1);

    const created = await callController(createLease, {
      body: {
        tenant: String(tenant._id),
        unit: String(unit._id),
        startDate,
        endDate,
        rentAmount: unit.rent,
        depositAmount: unit.deposit,
        status: "active",
      },
      user,
    });
    const originalLeaseId = created.payload._id;

    const { statusCode, payload } = await callController(renewLease, {
      params: { id: String(originalLeaseId) },
      body: {},
      user,
    });

    expect(statusCode).toBe(200);
    expect(payload.status).toBe("active");
    expect(String(payload.renewalOf)).toBe(String(originalLeaseId));
    expect(String(payload._id)).not.toBe(String(originalLeaseId));

    const originalLease = await Lease.findById(originalLeaseId).lean();
    expect(originalLease.status).toBe("renewed");
  });
});

describe("updateLease termination", () => {
  it("terminates an active lease via updateLease(status='terminated')", async () => {
    const { tenant, unit, company } = await createTestTenant({});
    const user = await createTestUser({ company });

    const startDate = new Date(new Date().getFullYear(), 0, 1);
    const endDate = new Date(new Date().getFullYear() + 1, 0, 1);

    const created = await callController(createLease, {
      body: {
        tenant: String(tenant._id),
        unit: String(unit._id),
        startDate,
        endDate,
        rentAmount: unit.rent,
        depositAmount: unit.deposit,
        status: "active",
      },
      user,
    });
    const leaseId = created.payload._id;

    const { statusCode, payload } = await callController(updateLease, {
      params: { id: String(leaseId) },
      body: { status: "terminated", terminationReason: "Tenant moved out" },
      user,
    });

    expect(statusCode).toBe(200);
    expect(payload.status).toBe("terminated");
    expect(payload.terminationReason).toBe("Tenant moved out");
    expect(payload.terminatedAt).toBeTruthy();
  });
});

describe("applyLeaseReviewNow", () => {
  it("applies a due review on demand instead of waiting for the nightly cron", async () => {
    const today = new Date();
    const dueDate = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
    const { lease, company } = await createTestLease({
      rentAmount: 12000,
      rentReviewRecords: [{
        id: "REV-NOW", reviewType: "review", type: "amount", direction: "increase",
        value: 500, frequency: "once", effectiveDate: dueDate, status: "Scheduled",
      }],
    });
    const user = await createTestUser({ company });

    const { statusCode, payload } = await callController(applyLeaseReviewNow, {
      params: { id: String(lease._id), reviewId: "REV-NOW" },
      user,
    });

    expect(statusCode).toBe(200);
    expect(payload.rentAmount).toBe(12500);
    expect(payload.rentReviewRecords.find((r) => r.id === "REV-NOW").status).toBe("Applied");
  });

  it("rejects applying a review before its own effective date", async () => {
    const today = new Date();
    const futureDate = new Date(today.getFullYear(), today.getMonth() + 1, 1);
    const { lease, company } = await createTestLease({
      rentAmount: 12000,
      rentReviewRecords: [{
        id: "REV-FUTURE", reviewType: "review", type: "amount", direction: "increase",
        value: 500, frequency: "once", effectiveDate: futureDate, status: "Scheduled",
      }],
    });
    const user = await createTestUser({ company });

    await expect(
      callController(applyLeaseReviewNow, { params: { id: String(lease._id), reviewId: "REV-FUTURE" }, user })
    ).rejects.toThrow(/not yet due/i);

    const unchanged = await Lease.findById(lease._id).lean();
    expect(unchanged.rentAmount).toBe(12000);
  });

  it("rejects re-applying an already-applied review", async () => {
    const { lease, company } = await createTestLease({
      rentAmount: 12000,
      rentReviewRecords: [{
        id: "REV-DONE", reviewType: "review", type: "amount", direction: "increase",
        value: 500, frequency: "once", effectiveDate: new Date(), status: "Applied",
        previousRent: 11500, resultingRent: 12000, appliedAt: new Date(),
      }],
    });
    const user = await createTestUser({ company });

    await expect(
      callController(applyLeaseReviewNow, { params: { id: String(lease._id), reviewId: "REV-DONE" }, user })
    ).rejects.toThrow(/applied/i);
  });
});
