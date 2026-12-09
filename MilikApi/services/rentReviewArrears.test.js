// Backdated rent reviews bill the difference for periods already billed at the old rent — once.
import { describe, it, expect } from "vitest";
import { createTestCompany, createTestChartOfAccounts, createTestUser, createTestLease } from "../test/factories.js";
import { createTenantInvoiceRecord } from "../controllers/propertyController/tenantInvoices.js";
import { previewRentReviewArrears, billRentReviewArrears } from "./rentReviewArrearsService.js";
import Lease from "../models/Lease.js";
import TenantInvoice from "../models/TenantInvoice.js";
import TenantInvoiceNote from "../models/TenantInvoiceNote.js";
import Unit from "../models/Unit.js";

const setup = async ({ previousRent, resultingRent }) => {
  const company = await createTestCompany();
  await createTestChartOfAccounts(company._id);
  const user = await createTestUser({ company });
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth() - 3, 1);
  const { lease, tenant, unit } = await createTestLease({ company, rentAmount: previousRent, startDate: start });
  const unitDoc = await Unit.findById(unit._id).lean();
  // three monthly rent invoices at the old rent: 3, 2 and 1 months ago
  for (let back = 3; back >= 1; back -= 1) {
    const d = new Date(now.getFullYear(), now.getMonth() - back, 1);
    await createTenantInvoiceRecord({ req: { user, body: {} }, payload: {
      business: String(company._id), tenant: String(tenant._id), unit: String(unit._id), property: String(unitDoc.property),
      category: "RENT_CHARGE", amount: previousRent, invoiceDate: d, dueDate: new Date(d.getFullYear(), d.getMonth(), 5),
      description: `Rent ${d.getMonth() + 1}`,
    } });
  }
  // review effective 2 months ago, applied today (backdated)
  const effective = new Date(now.getFullYear(), now.getMonth() - 2, 1);
  await Lease.updateOne({ _id: lease._id }, { $set: {
    rentAmount: resultingRent,
    rentReviewRecords: [{ id: "REV-1", type: "fixed_rent", value: resultingRent, frequency: "once", effectiveDate: effective, status: "Applied", previousRent, resultingRent, appliedAt: now }],
  } });
  return { company, user, lease, tenant };
};

describe("rent review arrears", () => {
  it("bills one rent invoice for the shortfall of periods since the effective date, and never twice", async () => {
    const { company, user, lease, tenant } = await setup({ previousRent: 20000, resultingRent: 22000 });
    const preview = await previewRentReviewArrears({ businessId: company._id, leaseId: lease._id, reviewId: "REV-1" });
    expect(preview.lines).toHaveLength(2); // the period before the effective date is not touched
    expect(preview.lines.every((l) => l.difference === 2000)).toBe(true);
    expect(preview.total).toBe(4000);

    const req = { user, body: {}, params: {} };
    const result = await billRentReviewArrears({ req, businessId: company._id, leaseId: lease._id, reviewId: "REV-1" });
    expect(result.billedTotal).toBe(4000);
    const arrears = await TenantInvoice.find({ tenant: tenant._id, "metadata.billItemKey": "rent_review_arrears" }).lean();
    expect(arrears).toHaveLength(1);
    expect(arrears[0]).toMatchObject({ category: "RENT_CHARGE", amount: 4000 });

    await expect(billRentReviewArrears({ req, businessId: company._id, leaseId: lease._id, reviewId: "REV-1" })).rejects.toThrow(/already been billed/);
    const after = await previewRentReviewArrears({ businessId: company._id, leaseId: lease._id, reviewId: "REV-1" });
    expect(after.billed).toBe(true);
    expect(after.lines).toHaveLength(2); // the arrears invoice itself is never counted as a period's rent

    // even if the review's "billed" stamp were cleared, the fixed key stops a second invoice
    await Lease.updateOne({ _id: lease._id, "rentReviewRecords.id": "REV-1" }, { $set: { "rentReviewRecords.$.arrearsBilledAt": null } });
    await billRentReviewArrears({ req, businessId: company._id, leaseId: lease._id, reviewId: "REV-1" });
    expect(await TenantInvoice.countDocuments({ tenant: tenant._id, "metadata.billItemKey": "rent_review_arrears" })).toBe(1);
  }, 60000);

  it("credits over-billed periods for a decrease", async () => {
    const { company, user, lease, tenant } = await setup({ previousRent: 20000, resultingRent: 18000 });
    const result = await billRentReviewArrears({ req: { user, body: {}, params: {} }, businessId: company._id, leaseId: lease._id, reviewId: "REV-1" });
    expect(result.total).toBe(-4000);
    const notes = await TenantInvoiceNote.find({ tenant: tenant._id, noteType: "CREDIT_NOTE" }).lean();
    expect(notes).toHaveLength(2);
    expect(notes.every((n) => n.amount === 2000 && n.metadata?.rentReviewId === "REV-1")).toBe(true);
  }, 60000);

  it("refuses a review that has not been applied", async () => {
    const { company, lease } = await setup({ previousRent: 20000, resultingRent: 22000 });
    await Lease.updateOne({ _id: lease._id, "rentReviewRecords.id": "REV-1" }, { $set: { "rentReviewRecords.$.status": "Scheduled" } });
    await expect(previewRentReviewArrears({ businessId: company._id, leaseId: lease._id, reviewId: "REV-1" })).rejects.toThrow(/Apply the rent review first/);
  }, 60000);
});
