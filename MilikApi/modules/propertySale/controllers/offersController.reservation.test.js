// Reservation fields added for Sabaki Green Estate Step 4 (Reservation & Booking): reservationDate
// (auto-stamped on first acceptance), reservationPaymentStatus, specialConditions.
import { describe, it, expect } from "vitest";
import { callController } from "../../../test/callController.js";
import { createTestCompany, createTestUser } from "../../../test/factories.js";
import SaleListing from "../models/SaleListing.js";
import SaleBuyer from "../models/SaleBuyer.js";
import { createOffer, updateOfferStatus, updateOfferReservation } from "./offersController.js";

let seq = 0;

const setup = async () => {
  const company = await createTestCompany();
  const user = await createTestUser({ company });
  const business = company._id;
  const call = (fn, o = {}) => callController(fn, { user, ...o });
  const n = ++seq;
  const listing = await SaleListing.create({ business, listingNumber: `L-RES-${n}`, title: `Unit ${n}`, askingPrice: 1_000_000, unitNumber: `U${n}` });
  const buyer = await SaleBuyer.create({ business, buyerNumber: `B-RES-${n}`, fullName: `Buyer ${n}`, phone: `0722${n}`, email: `res${n}@example.com` });
  return { business, call, listing, buyer };
};

describe("offersController — reservation fields", () => {
  it("stamps reservationDate the moment the offer is accepted, not before", async () => {
    const { call, listing, buyer } = await setup();
    const offer = (await call(createOffer, { body: { listing: String(listing._id), buyer: String(buyer._id), offerAmount: 1_000_000 } })).payload;
    expect(offer.reservationDate).toBeFalsy();

    const accepted = await call(updateOfferStatus, { params: { id: offer._id }, body: { status: "accepted", reservationAmount: 50_000 } });
    expect(accepted.payload.reservationDate).toBeTruthy();
  });

  it("validates and persists reservationPaymentStatus, and persists specialConditions", async () => {
    const { call, listing, buyer } = await setup();
    const offer = (await call(createOffer, { body: { listing: String(listing._id), buyer: String(buyer._id), offerAmount: 1_000_000 } })).payload;
    expect(offer.reservationPaymentStatus).toBe("pending");

    await expect(
      call(updateOfferStatus, { params: { id: offer._id }, body: { status: "accepted", reservationPaymentStatus: "bogus" } })
    ).rejects.toThrow(/pending.*paid/);

    const accepted = await call(updateOfferStatus, {
      params: { id: offer._id },
      body: { status: "accepted", reservationPaymentStatus: "paid", specialConditions: "Subject to buyer's mortgage approval by 30 Nov" },
    });
    expect(accepted.payload.reservationPaymentStatus).toBe("paid");
    expect(accepted.payload.specialConditions).toBe("Subject to buyer's mortgage approval by 30 Nov");
  });
});

describe("offersController — editing reservation details after acceptance", () => {
  it("rejects editing reservation details on an offer that isn't accepted yet", async () => {
    const { call, listing, buyer } = await setup();
    const offer = (await call(createOffer, { body: { listing: String(listing._id), buyer: String(buyer._id), offerAmount: 1_000_000 } })).payload;
    await expect(
      call(updateOfferReservation, { params: { id: offer._id }, body: { reservationPaymentStatus: "paid" } })
    ).rejects.toThrow(/can only be edited on an accepted offer/);
  });

  it("lets a sales exec mark the reservation payment as received after acceptance — frozen before this fix", async () => {
    const { call, listing, buyer } = await setup();
    const offer = (await call(createOffer, { body: { listing: String(listing._id), buyer: String(buyer._id), offerAmount: 1_000_000 } })).payload;
    await call(updateOfferStatus, { params: { id: offer._id }, body: { status: "accepted" } });
    expect((await call(updateOfferReservation, { params: { id: offer._id }, body: {} })).payload.reservationPaymentStatus).toBe("pending");

    const updated = await call(updateOfferReservation, {
      params: { id: offer._id },
      body: { reservationPaymentStatus: "paid", reservationExpiryDate: "2027-01-31", specialConditions: "Mortgage approved" },
    });
    expect(updated.payload.reservationPaymentStatus).toBe("paid");
    expect(updated.payload.specialConditions).toBe("Mortgage approved");
    expect(new Date(updated.payload.reservationExpiryDate).toISOString().slice(0, 10)).toBe("2027-01-31");
  });

  it("validates reservationPaymentStatus and never touches the offer's status", async () => {
    const { call, listing, buyer } = await setup();
    const offer = (await call(createOffer, { body: { listing: String(listing._id), buyer: String(buyer._id), offerAmount: 1_000_000 } })).payload;
    await call(updateOfferStatus, { params: { id: offer._id }, body: { status: "accepted" } });

    await expect(
      call(updateOfferReservation, { params: { id: offer._id }, body: { reservationPaymentStatus: "bogus" } })
    ).rejects.toThrow(/pending.*paid/);

    const updated = await call(updateOfferReservation, { params: { id: offer._id }, body: { reservationAmount: 75_000 } });
    expect(updated.payload.status).toBe("accepted");
    expect(updated.payload.reservationAmount).toBe(75_000);
  });
});
