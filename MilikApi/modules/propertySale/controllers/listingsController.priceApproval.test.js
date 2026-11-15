// Standard vs Approved Selling Price (Sabaki Green Estate Section 2 remediation): askingPrice
// edits get audited, and approveListingPrice is the only way approvedPrice ever changes.
import { describe, it, expect } from "vitest";
import { callController } from "../../../test/callController.js";
import { createTestCompany, createTestUser } from "../../../test/factories.js";
import AuditLog from "../../../models/AuditLog.js";
import SaleListing from "../models/SaleListing.js";
import { approveListingPrice, createListing, updateListing } from "./listingsController.js";

let seq = 0;

const setup = async () => {
  const company = await createTestCompany();
  const user = await createTestUser({ company });
  const business = company._id;
  const call = (fn, opts = {}) => callController(fn, { user, ...opts });
  const n = ++seq;
  const listing = await call(createListing, { body: { title: `Unit ${n}`, askingPrice: 1_000_000 } });
  return { business, call, listing: listing.payload };
};

describe("listingsController — standard price audit trail", () => {
  it("logs an audit event when askingPrice changes, with no entry for an unrelated edit", async () => {
    const { business, call, listing } = await setup();

    await call(updateListing, { params: { id: listing._id }, body: { description: "Nice view" } });
    const noPriceChange = await AuditLog.findOne({ company: business, action: "propertySale.listings.update_price" }).lean();
    expect(noPriceChange).toBeNull();

    await call(updateListing, { params: { id: listing._id }, body: { askingPrice: 1_200_000 } });
    const logged = await AuditLog.findOne({ company: business, action: "propertySale.listings.update_price" }).lean();
    expect(logged).toMatchObject({ targetType: "SaleListing", severity: "important" });
    expect(logged.changes).toMatchObject([{ field: "askingPrice", from: 1_000_000, to: 1_200_000 }]);
  });

  it("strips approvedPrice/grossArea from a generic update — only approveListingPrice can set them", async () => {
    const { call, listing } = await setup();
    const res = await call(updateListing, { params: { id: listing._id }, body: { approvedPrice: 1, grossArea: 999 } });
    expect(res.payload.approvedPrice).toBeNull();
    expect(res.payload.grossArea).toBeNull();
  });
});

describe("listingsController.approveListingPrice", () => {
  it("rejects an approved price above the standard selling price", async () => {
    const { call, listing } = await setup();
    await expect(
      call(approveListingPrice, { params: { id: listing._id }, body: { approvedPrice: 1_100_000, reason: "x" } })
    ).rejects.toThrow(/cannot exceed/);
  });

  it("approves a discount, stamping who/when/why, and logs a critical audit event", async () => {
    const { business, call, listing } = await setup();
    const res = await call(approveListingPrice, { params: { id: listing._id }, body: { approvedPrice: 900_000, reason: "Early bird discount" } });
    expect(res.payload.approvedPrice).toBe(900_000);
    expect(res.payload.approvedPriceBy).toBeTruthy();
    expect(res.payload.approvedPriceAt).toBeTruthy();
    expect(res.payload.approvedPriceReason).toBe("Early bird discount");

    const logged = await AuditLog.findOne({ company: business, action: "propertySale.listings.approve_price" }).lean();
    expect(logged).toMatchObject({ severity: "critical", metadata: { reason: "Early bird discount" } });
  });

  it("accepting a price equal to the standard price clears a previously-approved discount", async () => {
    const { call, listing } = await setup();
    await call(approveListingPrice, { params: { id: listing._id }, body: { approvedPrice: 900_000, reason: "Discount" } });
    const cleared = await call(approveListingPrice, { params: { id: listing._id }, body: { approvedPrice: 1_000_000, reason: "" } });
    expect(cleared.payload.approvedPrice).toBe(1_000_000);
  });

  it("rejects an invalid or negative price", async () => {
    const { call, listing } = await setup();
    await expect(
      call(approveListingPrice, { params: { id: listing._id }, body: { approvedPrice: -5, reason: "x" } })
    ).rejects.toThrow(/valid approved price/);
  });
});

describe("listingsController — area breakdown", () => {
  it("derives grossArea as netArea + balconyArea, defaulting balconyArea to 0", async () => {
    const { call } = await setup();
    const n = ++seq;
    const withBalcony = await call(createListing, { body: { title: `Area ${n}a`, askingPrice: 1, netArea: 45, balconyArea: 5 } });
    expect(withBalcony.payload.grossArea).toBe(50);

    const noBalcony = await call(createListing, { body: { title: `Area ${n}b`, askingPrice: 1, netArea: 45 } });
    expect(noBalcony.payload.balconyArea).toBe(0);
    expect(noBalcony.payload.grossArea).toBe(45);

    const noArea = await call(createListing, { body: { title: `Area ${n}c`, askingPrice: 1 } });
    expect(noArea.payload.grossArea).toBeNull();
  });

  it("re-derives grossArea when netArea or balconyArea is edited", async () => {
    const { call } = await setup();
    const n = ++seq;
    const created = (await call(createListing, { body: { title: `Area edit ${n}`, askingPrice: 1, netArea: 40, balconyArea: 0 } })).payload;
    const updated = await call(updateListing, { params: { id: created._id }, body: { balconyArea: 10 } });
    expect(updated.payload.grossArea).toBe(50);
  });
});
