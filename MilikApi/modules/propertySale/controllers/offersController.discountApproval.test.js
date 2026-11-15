// Offer-level discount approval gate (Sabaki Green Estate Section 2 remediation): accepting an
// offer priced below the listing's approved/standard price needs a manager's sign-off first,
// unless the discount is within SaleSettings.maxUnapprovedDiscountPercent (default 0 — every
// discount needs approval until a company raises it).
import { describe, it, expect } from "vitest";
import { callController } from "../../../test/callController.js";
import { createTestCompany, createTestUser } from "../../../test/factories.js";
import AuditLog from "../../../models/AuditLog.js";
import SaleListing from "../models/SaleListing.js";
import SaleBuyer from "../models/SaleBuyer.js";
import SaleSettings from "../models/SaleSettings.js";
import { approveOfferDiscount, createOffer, updateOfferStatus } from "./offersController.js";

let seq = 0;

const setup = async (opts = {}) => {
  const company = await createTestCompany();
  const user = await createTestUser({ company });
  const business = company._id;
  const call = (fn, o = {}) => callController(fn, { user, ...o });
  const n = ++seq;

  if (opts.maxUnapprovedDiscountPercent != null) {
    await SaleSettings.create({ business, maxUnapprovedDiscountPercent: opts.maxUnapprovedDiscountPercent });
  }

  const listing = await SaleListing.create({
    business, listingNumber: `L-DA-${n}`, title: `Unit ${n}`, askingPrice: 1_000_000, unitNumber: `U${n}`,
  });
  const buyer = await SaleBuyer.create({ business, buyerNumber: `B-DA-${n}`, fullName: `Buyer ${n}`, phone: `0711${n}`, email: `da${n}@example.com` });

  return { business, call, listing, buyer };
};

describe("offersController — discount approval gate on accept", () => {
  it("accepting at full price needs no approval", async () => {
    const { call, listing, buyer } = await setup();
    const offer = (await call(createOffer, { body: { listing: String(listing._id), buyer: String(buyer._id), offerAmount: 1_000_000 } })).payload;
    const accepted = await call(updateOfferStatus, { params: { id: offer._id }, body: { status: "accepted" } });
    expect(accepted.payload.status).toBe("accepted");
  });

  it("rejects accepting a discounted offer until the discount is approved, then succeeds", async () => {
    const { call, listing, buyer } = await setup();
    const offer = (await call(createOffer, { body: { listing: String(listing._id), buyer: String(buyer._id), offerAmount: 900_000 } })).payload;

    await expect(
      call(updateOfferStatus, { params: { id: offer._id }, body: { status: "accepted" } })
    ).rejects.toThrow(/needs management approval/);

    const approved = await call(approveOfferDiscount, { params: { id: offer._id }, body: { reason: "Negotiated discount" } });
    expect(approved.payload.discountApprovedAt).toBeTruthy();
    expect(approved.payload.discountApprovedReason).toBe("Negotiated discount");

    const accepted = await call(updateOfferStatus, { params: { id: offer._id }, body: { status: "accepted" } });
    expect(accepted.payload.status).toBe("accepted");
  });

  it("gates on a counter-offer amount submitted in the same accept request, not just the stored one", async () => {
    const { call, listing, buyer } = await setup();
    const offer = (await call(createOffer, { body: { listing: String(listing._id), buyer: String(buyer._id), offerAmount: 1_000_000 } })).payload;
    await expect(
      call(updateOfferStatus, { params: { id: offer._id }, body: { status: "accepted", counterOfferAmount: 850_000 } })
    ).rejects.toThrow(/needs management approval/);
  });

  it("a discount within the company's configured threshold does not need approval", async () => {
    const { call, listing, buyer } = await setup({ maxUnapprovedDiscountPercent: 5 });
    const offer = (await call(createOffer, { body: { listing: String(listing._id), buyer: String(buyer._id), offerAmount: 970_000 } })).payload; // 3% off
    const accepted = await call(updateOfferStatus, { params: { id: offer._id }, body: { status: "accepted" } });
    expect(accepted.payload.status).toBe("accepted");
  });

  it("a discount beyond the configured threshold still needs approval", async () => {
    const { call, listing, buyer } = await setup({ maxUnapprovedDiscountPercent: 5 });
    const offer = (await call(createOffer, { body: { listing: String(listing._id), buyer: String(buyer._id), offerAmount: 900_000 } })).payload; // 10% off
    await expect(
      call(updateOfferStatus, { params: { id: offer._id }, body: { status: "accepted" } })
    ).rejects.toThrow(/needs management approval/);
  });

  it("respects an already-approved listing discount as the floor, not the standard price", async () => {
    const { call, listing, buyer } = await setup();
    await SaleListing.updateOne({ _id: listing._id }, { $set: { approvedPrice: 900_000 } });
    const offer = (await call(createOffer, { body: { listing: String(listing._id), buyer: String(buyer._id), offerAmount: 900_000 } })).payload;
    const accepted = await call(updateOfferStatus, { params: { id: offer._id }, body: { status: "accepted" } });
    expect(accepted.payload.status).toBe("accepted");
  });

  it("approveOfferDiscount refuses an offer that is not pending/negotiating", async () => {
    const { call, listing, buyer } = await setup();
    const offer = (await call(createOffer, { body: { listing: String(listing._id), buyer: String(buyer._id), offerAmount: 1_000_000 } })).payload;
    await call(updateOfferStatus, { params: { id: offer._id }, body: { status: "accepted" } });
    await expect(
      call(approveOfferDiscount, { params: { id: offer._id }, body: { reason: "x" } })
    ).rejects.toThrow(/already accepted/);
  });

  it("logs a critical audit event on approval", async () => {
    const { business, call, listing, buyer } = await setup();
    const offer = (await call(createOffer, { body: { listing: String(listing._id), buyer: String(buyer._id), offerAmount: 800_000 } })).payload;
    await call(approveOfferDiscount, { params: { id: offer._id }, body: { reason: "VIP buyer" } });
    const logged = await AuditLog.findOne({ company: business, action: "propertySale.offers.approve_discount" }).lean();
    expect(logged).toMatchObject({ severity: "critical", metadata: { reason: "VIP buyer" } });
  });
});
