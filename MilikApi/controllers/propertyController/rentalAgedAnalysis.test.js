import mongoose from "mongoose";
import { callController } from "../../test/callController.js";
import { createTestCompany, createTestUser } from "../../test/factories.js";
import TenantInvoice from "../../models/TenantInvoice.js";
import RentPayment from "../../models/RentPayment.js";
import Tenant from "../../models/Tenant.js";
import Property from "../../models/Property.js";
import Unit from "../../models/Unit.js";
import Landlord from "../../models/Landlord.js";
import { getRentalAgedAnalysisReport } from "./financialReports.js";

const oid = () => new mongoose.Types.ObjectId();
const daysAgo = (n) => new Date(Date.now() - n * 86400000);

describe("rental aged analysis", () => {
  it("shows only what is still owed, per tenant, in the right age buckets and with names", async () => {
    const company = await createTestCompany();
    const business = company._id;
    const user = await createTestUser({ company: business });

    const landlord = { _id: oid(), company: business, landlordCode: "L1", landlordType: "Individual", landlordName: "Lan Lord", name: "Lan Lord" };
    const property = { _id: oid(), business, propertyCode: "P1", propertyName: "Palm Court", slug: "palm-court", landlords: [{ landlordId: landlord._id, isPrimary: true }] };
    const unitA = { _id: oid(), business, property: property._id, unitNumber: "A1", slug: "a1" };
    const unitB = { _id: oid(), business, property: property._id, unitNumber: "B1", slug: "b1" };
    const ann = { _id: oid(), business, unit: unitA._id, name: "Ann Owing", tenantCode: "T1" };
    const ben = { _id: oid(), business, unit: unitB._id, name: "Ben Paid", tenantCode: "T2" };
    await Promise.all([
      Landlord.collection.insertOne(landlord), Property.collection.insertOne(property),
      Unit.collection.insertMany([unitA, unitB]), Tenant.collection.insertMany([ann, ben]),
    ]);

    const inv = (tenant, unit, amount, dueDaysAgo, extra = {}) => ({
      _id: oid(), business, property: property._id, landlord: landlord._id, tenant: tenant._id, unit: unit._id,
      invoiceNumber: `INV-${Math.random()}`, category: "RENT_CHARGE", amount, invoiceDate: daysAgo(dueDaysAgo + 5), dueDate: daysAgo(dueDaysAgo),
      status: "pending", ...extra,
    });
    const annRecent = inv(ann, unitA, 10000, 10);   // 4,000 paid → 6,000 in 1–30 days
    const annOld = inv(ann, unitA, 8000, 100);      // nothing paid → 8,000 in 90+ days
    const annReversedPay = inv(ann, unitA, 3000, 45); // paid by a receipt that was later reversed → 3,000 in 31–60
    const annCancelled = inv(ann, unitA, 9999, 45, { status: "cancelled" }); // never counted
    const benPaid = inv(ben, unitB, 12000, 20);     // fully paid → not shown
    await TenantInvoice.collection.insertMany([annRecent, annOld, annReversedPay, annCancelled, benPaid]);

    const pay = (tenant, invoice, amount, extra = {}) => ({
      _id: oid(), business, tenant: tenant._id, amount, paymentDate: new Date(), referenceNumber: `R-${Math.random()}`, ledgerType: "receipts",
      allocations: [{ invoice: invoice._id, appliedAmount: amount }], ...extra,
    });
    await RentPayment.collection.insertMany([
      pay(ann, annRecent, 4000),
      pay(ann, annReversedPay, 3000, { isReversed: true }),
      pay(ben, benPaid, 12000),
    ]);

    const { payload } = await callController(getRentalAgedAnalysisReport, {
      query: { business: String(business) }, user, headers: { "x-active-company-id": String(business) },
    });

    expect(payload.rows).toHaveLength(1);
    const [row] = payload.rows;
    expect(row).toMatchObject({
      tenantName: "Ann Owing", propertyName: "Palm Court", unitNumber: "A1", landlordName: "Lan Lord",
      days30: 6000, days60: 3000, days90Plus: 8000, total: 17000,
    });
    expect(payload.summary.totalOutstanding).toBe(17000);
  });
});
