// "Blocked" listing status (Phileo acceptance test 2.6, "held by management") — a unit can be
// blocked from available/reserved and unblocked back, excluded from availability search by the
// frontend's default ["available","reserved"] filter (saleListingConstants.js), and the existing
// active/closed-deal guard must treat it exactly like available/reserved.
import { describe, it, expect } from "vitest";
import { callController } from "../../../test/callController.js";
import { createTestCompany, createTestUser } from "../../../test/factories.js";
import SaleListing from "../models/SaleListing.js";
import SaleBuyer from "../models/SaleBuyer.js";
import SaleDeal from "../models/SaleDeal.js";
import { updateListingStatus } from "./listingsController.js";

let seq = 0;

const setup = async () => {
  const company = await createTestCompany({ modules: { propertySale: true } });
  const user = await createTestUser({ company });
  const business = company._id;
  const call = (fn, opts = {}) => callController(fn, { user, ...opts });
  const n = ++seq;
  const listing = await SaleListing.create({ business, listingNumber: `L-BLK-${n}`, title: `Unit ${n}`, askingPrice: 1_000_000, unitNumber: `U${n}` });
  return { business, call, listing };
};

describe("Listing status — blocked", () => {
  it("blocks an available listing, then unblocks it back to available", async () => {
    const { call, listing } = await setup();

    const blocked = await call(updateListingStatus, { params: { id: String(listing._id) }, body: { status: "blocked" } });
    expect(blocked.payload.status).toBe("blocked");

    const unblocked = await call(updateListingStatus, { params: { id: String(listing._id) }, body: { status: "available" } });
    expect(unblocked.payload.status).toBe("available");
  });

  it("blocks a reserved listing too", async () => {
    const { call, listing } = await setup();
    await call(updateListingStatus, { params: { id: String(listing._id) }, body: { status: "reserved" } });
    const blocked = await call(updateListingStatus, { params: { id: String(listing._id) }, body: { status: "blocked" } });
    expect(blocked.payload.status).toBe("blocked");
  });

  it("refuses to block a listing that has an active deal — cancel the deal instead", async () => {
    const { business, call, listing } = await setup();
    const buyer = await SaleBuyer.create({ business, buyerNumber: "B-BLK-1", fullName: "Buyer Blk", phone: "0722000900" });
    await SaleDeal.create({ business, dealNumber: "D-BLK-1", listing: listing._id, buyer: buyer._id, agreedPrice: 1_000_000, status: "active" });
    await SaleListing.updateOne({ _id: listing._id }, { status: "under_contract" });

    await expect(
      call(updateListingStatus, { params: { id: String(listing._id) }, body: { status: "blocked" } })
    ).rejects.toThrow(/active or closed deal/i);
  });
});
