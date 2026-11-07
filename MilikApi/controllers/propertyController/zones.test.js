// Regression test for the Nov 2026 scalability fix: getZoneCollectionReport used to load EVERY
// Unit and EVERY RentPayment in the date range into Node memory (no `.limit()` at all) just to
// join payment -> unit -> property in JS. Both are now real Mongo aggregations (the RentPayment
// side via its own `$lookup` to Unit) — this verifies the aggregation produces the same correct
// per-zone expected/collected totals a human would get from the raw data.
import { describe, it, expect } from "vitest";
import { getZoneCollectionReport } from "./zones.js";
import { callController } from "../../test/callController.js";
import { createTestLease } from "../../test/factories.js";
import { createTestInvoice, createTestReceipt } from "../../test/factories.landlord.js";
import Zone from "../../models/Zone.js";
import Property from "../../models/Property.js";

describe("getZoneCollectionReport", () => {
  it("aggregates expected and collected amounts per zone from real invoice/receipt data", async () => {
    const leaseBundle = await createTestLease({ rentAmount: 10000 });
    const { property, company } = leaseBundle;

    await Property.findByIdAndUpdate(property._id, { zoneRegion: "Westlands" });
    const zone = await Zone.create({
      company: company._id,
      name: "Westlands",
      code: "WL",
      isActive: true,
    });

    const now = new Date();
    const periodStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const paymentDate = new Date(periodStart.getTime() + 60 * 1000);

    const invoice = await createTestInvoice({
      leaseBundle, category: "RENT_CHARGE", amount: 10000, invoiceDate: periodStart,
    });
    // Only partially paid — expected (invoiced) and collected (received) must differ.
    await createTestReceipt({ invoiceBundle: invoice, amount: 6000, paymentDate });

    const result = await callController(getZoneCollectionReport, {
      query: {
        business: String(company._id),
        startDate: periodStart.toISOString(),
        endDate: new Date().toISOString(),
      },
      user: { company: company._id },
    });

    expect(result.statusCode).toBe(200);
    const zoneRow = result.payload.rows.find((r) => String(r.zoneId) === String(zone._id));
    expect(zoneRow).toBeTruthy();
    expect(zoneRow.expected).toBe(10000);
    expect(zoneRow.collected).toBe(6000);
    expect(zoneRow.outstanding).toBe(4000);
    expect(result.payload.totals.expected).toBe(10000);
    expect(result.payload.totals.collected).toBe(6000);
  });
});
