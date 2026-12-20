// Reservations and offers expire on their own (Phileo UAT reservations), pending offers no longer
// reserve the unit, and an inactive sales agent's login is shut out of Property Sales.
import { describe, it, expect } from "vitest";
import { callController } from "../../../test/callController.js";
import { createTestCompany, createTestUser } from "../../../test/factories.js";
import SaleListing from "../models/SaleListing.js";
import SaleBuyer from "../models/SaleBuyer.js";
import SaleOffer from "../models/SaleOffer.js";
import SaleSettings from "../models/SaleSettings.js";
import SaleAgent from "../models/SaleAgent.js";
import AuditLog from "../../../models/AuditLog.js";
import { createOffer, updateOfferStatus, releaseReservation } from "./offersController.js";
import { expireOffersForBusiness, processAllOfferExpiries, startOfTodayNairobi } from "../services/offerExpiryService.js";
import { attachAgentScope } from "../middleware/agentScope.js";

let seq = 0;
const setup = async () => {
  const company = await createTestCompany();
  const user = await createTestUser({ company });
  const business = company._id;
  const call = (fn, o = {}) => callController(fn, { user, ...o });
  const n = ++seq;
  const listing = await SaleListing.create({ business, listingNumber: `L-EXP-${n}`, title: `Unit ${n}`, askingPrice: 1_000_000, unitNumber: `U${n}` });
  const buyer = await SaleBuyer.create({ business, buyerNumber: `B-EXP-${n}`, fullName: `Buyer ${n}`, phone: `0733${n}`, email: `exp${n}@example.com` });
  const offer = (await call(createOffer, { body: { listing: String(listing._id), buyer: String(buyer._id), offerAmount: 1_000_000 } })).payload;
  return { business, call, listing, buyer, offer, user, company };
};
const listingStatus = async (listing) => (await SaleListing.findById(listing._id).lean()).status;

describe("pending offers and the unit", () => {
  it("a pending offer leaves the unit available; accepting reserves it", async () => {
    const { call, listing, offer } = await setup();
    expect(await listingStatus(listing)).toBe("available");
    await call(updateOfferStatus, { params: { id: offer._id }, body: { status: "accepted" } });
    expect(await listingStatus(listing)).toBe("reserved");
  });
});

describe("offer expiry", () => {
  it("uses Nairobi days: an expiry of 31 Jan is good all of 31 Jan", () => {
    const at = (iso) => startOfTodayNairobi(new Date(iso)).toISOString();
    expect(at("2027-01-31T05:25:00Z")).toBe("2027-01-30T21:00:00.000Z"); // 08:25 EAT on 31 Jan
    expect(at("2027-01-31T22:00:00Z")).toBe("2027-01-31T21:00:00.000Z"); // 01:00 EAT on 1 Feb
  });

  it("expires a lapsed reservation, frees the unit, keeps the fee held and logs it", async () => {
    const { business, call, listing, offer } = await setup();
    await call(updateOfferStatus, { params: { id: offer._id }, body: { status: "accepted", reservationAmount: 50_000, reservationExpiryDate: "2027-01-31" } });

    expect((await expireOffersForBusiness(business, new Date("2027-01-31T05:25:00Z"))).reservations).toBe(0);
    const result = await expireOffersForBusiness(business, new Date("2027-02-01T05:25:00Z"));
    expect(result.reservations).toBe(1);

    const after = await SaleOffer.findById(offer._id).lean();
    expect(after.status).toBe("expired");
    expect(after.expiredAutomaticallyAt).toBeTruthy();
    expect(after.reservationReleaseStatus).toBe("held");
    const l = await SaleListing.findById(listing._id).lean();
    expect(l.status).toBe("available");
    expect(l.acceptedOffer).toBeNull();
    const log = await AuditLog.findOne({ company: business, action: "propertySale.offers.reservation_expired" }).lean();
    expect(log.message).toMatch(/fee still held/);

    // the manager still settles the fee afterwards
    const released = await call(releaseReservation, { params: { id: offer._id }, body: { outcome: "forfeited" } });
    expect(released.payload.reservationReleaseStatus).toBe("forfeited");
  });

  it("leaves a reservation with a cancellation waiting for a manager", async () => {
    const { business, call, offer } = await setup();
    await call(updateOfferStatus, { params: { id: offer._id }, body: { status: "accepted", reservationExpiryDate: "2027-01-31" } });
    await SaleOffer.updateOne({ _id: offer._id }, { $set: { "cancellationRequest.decision": "pending" } });
    expect((await expireOffersForBusiness(business, new Date("2027-03-01T05:25:00Z"))).reservations).toBe(0);
  });

  it("expires a pending offer past its valid-until date", async () => {
    const { business, offer } = await setup();
    await SaleOffer.updateOne({ _id: offer._id }, { $set: { validityDate: new Date("2027-01-10") } });
    const result = await expireOffersForBusiness(business, new Date("2027-01-12T05:25:00Z"));
    expect(result.offers).toBe(1);
    expect((await SaleOffer.findById(offer._id).lean()).status).toBe("expired");
  });

  it("only runs for companies that switched it on, and applies the default reservation length", async () => {
    const { business, call, offer } = await setup();
    await SaleSettings.updateOne({ business }, { $set: { reservationDays: 7 } }, { upsert: true });
    const accepted = await call(updateOfferStatus, { params: { id: offer._id }, body: { status: "accepted" } });
    const days = (new Date(accepted.payload.reservationExpiryDate) - startOfTodayNairobi()) / 86_400_000;
    expect(Math.round(days)).toBe(7);

    const far = new Date(Date.now() + 30 * 86_400_000);
    expect((await processAllOfferExpiries(far)).find((r) => r.business === String(business))).toBeUndefined();
    await SaleSettings.updateOne({ business }, { $set: { autoExpireOffers: true } });
    expect((await processAllOfferExpiries(far)).find((r) => r.business === String(business)).reservations).toBe(1);
  });
});

describe("inactive sales agent", () => {
  it("is shut out of Property Sales while their login is still valid", async () => {
    const company = await createTestCompany();
    const user = await createTestUser({ company, adminAccess: false });
    const agent = await SaleAgent.create({ business: company._id, agentNumber: `AG-EXP-${++seq}`, fullName: "Gone Agent", userId: user._id });
    const req = { user: { ...user.toObject?.() ?? user, id: String(user._id), company: company._id }, headers: {}, query: {}, body: {} };
    const run = () => new Promise((resolve) => attachAgentScope(req, {}, (err) => resolve(err || null)));
    expect(await run()).toBeNull();
    expect(req.saleAgentSelf).toBe(String(agent._id));
    await SaleAgent.updateOne({ _id: agent._id }, { $set: { status: "inactive" } });
    const err = await run();
    expect(err?.status).toBe(403);
    expect(err.message).toMatch(/inactive/);
  });
});
