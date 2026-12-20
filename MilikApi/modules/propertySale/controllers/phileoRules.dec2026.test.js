// Rules Phileo's acceptance tests check (agreement MSL-PHI-2026-006, Annex C): no double-booking of a
// reserved unit, no unapproved discount by any route, reservation cancellation only on a manager's
// approval, "signed" only with the lawyer's evidence, duplicate-phone check on manual entry, and a lead's
// history following the customer to the buyer record.
import { describe, it, expect } from "vitest";
import { callController } from "../../../test/callController.js";
import { createTestCompany, createTestUser } from "../../../test/factories.js";
import User from "../../../models/User.js";
import SaleListing from "../models/SaleListing.js";
import SaleBuyer from "../models/SaleBuyer.js";
import SaleDeal from "../models/SaleDeal.js";
import SaleOffer from "../models/SaleOffer.js";
import SaleActivity from "../models/SaleActivity.js";
import {
  approveOfferDiscount, createOffer, decideReservationCancellation, requestReservationCancellation, updateOffer, updateOfferStatus,
} from "./offersController.js";
import { createDeal, updateDeal, updateLegalStatus } from "./dealsController.js";
import { createLead, convertLead } from "./leadsController.js";
import { createBuyer } from "./buyersController.js";
import { createActivity, listActivities } from "./activitiesController.js";

let seq = 0;

const setup = async () => {
  const company = await createTestCompany({ modules: { propertySale: true } });
  const user = await createTestUser({ company });
  const business = company._id;
  const call = (fn, o = {}) => callController(fn, { user, ...o });
  const n = ++seq;
  const listing = await SaleListing.create({ business, listingNumber: `L-PR-${n}`, title: `Unit ${n}`, askingPrice: 1_000_000, unitNumber: `U${n}` });
  const mkBuyer = (k) => SaleBuyer.create({ business, buyerNumber: `B-PR-${n}-${k}`, fullName: `Buyer ${n}${k}`, phone: `07220${n}${k}`.slice(0, 10).padEnd(10, "1") });
  const [buyerA, buyerB] = await Promise.all([mkBuyer("a"), mkBuyer("b")]);
  const failMessage = async (promise) => { try { await promise; return null; } catch (e) { return e.message; } };
  return { company, business, user, call, listing, buyerA, buyerB, failMessage };
};

const acceptedOffer = async (ctx, body = {}) => {
  const offer = (await ctx.call(createOffer, { body: { listing: String(ctx.listing._id), buyer: String(ctx.buyerA._id), offerAmount: 1_000_000, ...body } })).payload;
  return (await ctx.call(updateOfferStatus, { params: { id: offer._id }, body: { status: "accepted" } })).payload;
};

describe("UAT 4 — a reserved unit cannot be sold to someone else", () => {
  it("refuses a direct sale to buyer B on a unit reserved for buyer A's accepted offer", async () => {
    const ctx = await setup();
    await acceptedOffer(ctx);
    const msg = await ctx.failMessage(ctx.call(createDeal, { body: { listing: String(ctx.listing._id), buyer: String(ctx.buyerB._id), agreedPrice: 1_000_000 } }));
    expect(msg).toMatch(/reserved for another buyer/);
    expect(await SaleDeal.countDocuments({ business: ctx.business })).toBe(0);
  });

  it("still allows the sale that comes from the reserving offer", async () => {
    const ctx = await setup();
    const offer = await acceptedOffer(ctx);
    const res = await ctx.call(createDeal, { body: { listing: String(ctx.listing._id), buyer: String(ctx.buyerA._id), offer: String(offer._id), agreedPrice: 1_000_000 } });
    expect(res.statusCode).toBe(201);
  });
});

describe("UAT 5 — no discount without approval, by any route", () => {
  it("refuses a direct sale below the approved price", async () => {
    const ctx = await setup();
    const msg = await ctx.failMessage(ctx.call(createDeal, { body: { listing: String(ctx.listing._id), buyer: String(ctx.buyerA._id), agreedPrice: 900_000 } }));
    expect(msg).toMatch(/needs management approval/);
  });

  it("lowering an offer below its approved price removes the approval", async () => {
    const ctx = await setup();
    const offer = (await ctx.call(createOffer, { body: { listing: String(ctx.listing._id), buyer: String(ctx.buyerA._id), offerAmount: 950_000 } })).payload;
    await ctx.call(approveOfferDiscount, { params: { id: offer._id }, body: { reason: "ok" } });
    const lowered = (await ctx.call(updateOffer, { params: { id: offer._id }, body: { offerAmount: 800_000 } })).payload;
    expect(lowered.discountApprovedAt).toBeNull();
    const msg = await ctx.failMessage(ctx.call(updateOfferStatus, { params: { id: offer._id }, body: { status: "accepted" } }));
    expect(msg).toMatch(/needs management approval/);
  });

  it("refuses lowering a sale's agreed price below the approved price", async () => {
    const ctx = await setup();
    const deal = (await ctx.call(createDeal, { body: { listing: String(ctx.listing._id), buyer: String(ctx.buyerA._id), agreedPrice: 1_000_000 } })).payload;
    const msg = await ctx.failMessage(ctx.call(updateDeal, { params: { id: String(deal._id) }, body: { agreedPrice: 850_000 } }));
    expect(msg).toMatch(/needs management approval/);
  });
});

describe("UAT 7 — cancelling a reservation needs approval and frees the unit", () => {
  it("request, then approval, withdraws the offer, frees the unit and keeps the history", async () => {
    const ctx = await setup();
    const offer = await acceptedOffer(ctx, { reservationAmount: 50_000 });
    await SaleOffer.updateOne({ _id: offer._id }, { $set: { reservationAmount: 50_000, reservationReleaseStatus: "held" } });
    expect((await SaleListing.findById(ctx.listing._id).lean()).status).toBe("reserved");

    const noFee = await ctx.failMessage(ctx.call(requestReservationCancellation, { params: { id: offer._id }, body: { reason: "Buyer withdrew" } }));
    expect(noFee).toMatch(/reservation fee/);

    const requested = (await ctx.call(requestReservationCancellation, { params: { id: offer._id }, body: { reason: "Buyer withdrew", feeOutcome: "released" } })).payload;
    expect(requested.status).toBe("accepted"); // nothing changes until approved
    expect((await SaleListing.findById(ctx.listing._id).lean()).status).toBe("reserved");

    const approved = (await ctx.call(decideReservationCancellation, { params: { id: offer._id }, body: { decision: "approved" } })).payload;
    expect(approved.status).toBe("withdrawn");
    expect(approved.reservationReleaseStatus).toBe("released");
    expect(approved.cancellationRequest.reason).toBe("Buyer withdrew");
    expect(approved.cancellationRequest.decision).toBe("approved");
    const unit = await SaleListing.findById(ctx.listing._id).lean();
    expect(unit.status).toBe("available");
    expect(unit.acceptedOffer).toBeNull();
  });

  it("someone without the approve right cannot withdraw an accepted offer directly", async () => {
    const ctx = await setup();
    const offer = await acceptedOffer(ctx);
    const clerk = await createTestUser({ company: ctx.company, adminAccess: false });
    const permissions = { "sale-offers": { view: true, create: true, update: true, approve: false } };
    await User.updateOne({ _id: clerk._id }, { $set: { permissions } });
    Object.assign(clerk, { permissions, moduleAccess: { propertySale: "Custom" } });
    const msg = await (async () => { try { await callController(updateOfferStatus, { user: clerk, params: { id: offer._id }, body: { status: "withdrawn" } }); return null; } catch (e) { return e.message; } })();
    expect(msg).toMatch(/manager's approval/);
  });
});

describe("UAT 8 — 'signed' only with the lawyer's evidence", () => {
  it("refuses signed until the agreement is uploaded, a lawyer named and a confirmation reference given", async () => {
    const ctx = await setup();
    const deal = (await ctx.call(createDeal, { body: { listing: String(ctx.listing._id), buyer: String(ctx.buyerA._id), agreedPrice: 1_000_000 } })).payload;
    const id = String(deal._id);
    const msg = await ctx.failMessage(ctx.call(updateLegalStatus, { params: { id }, body: { status: "signed_confirmed" } }));
    expect(msg).toMatch(/upload the signed sale agreement/);
    expect(msg).toMatch(/name the lawyer/);
    expect(msg).toMatch(/confirmation reference/);

    await SaleDeal.updateOne({ _id: id }, { $push: { documents: { label: "Signed agreement", originalName: "sa.pdf", filename: "sa.pdf", mimetype: "application/pdf", size: 10 } } });
    const ok = await ctx.call(updateLegalStatus, { params: { id }, body: { status: "signed_confirmed", lawFirm: "Kamau & Co", documentReference: "KC/2027/14" } });
    expect(ok.payload.legalStatus.status).toBe("signed_confirmed");
  });
});

describe("Duplicate-customer check on manual entry", () => {
  it("flags a lead whose phone matches an existing buyer in any format, and saves it when confirmed", async () => {
    const ctx = await setup();
    await SaleBuyer.create({ business: ctx.business, buyerNumber: "B-DUP-1", fullName: "Jane Wanjiru", phone: "0712345678" });
    const first = await ctx.call(createLead, { body: { fullName: "Jane W", phone: "+254 712 345 678" } });
    expect(first.statusCode).toBe(409);
    expect(first.payload.code).toBe("DUPLICATE_PHONE");
    expect(first.payload.message).toMatch(/B-DUP-1/);
    const forced = await ctx.call(createLead, { body: { fullName: "Jane W", phone: "+254 712 345 678", allowDuplicate: true } });
    expect(forced.statusCode).toBe(201);

    const buyerDup = await ctx.call(createBuyer, { body: { fullName: "Jane Again", phone: "712345678" } });
    expect(buyerDup.statusCode).toBe(409);
  });
});

describe("UAT 3 — the lead's history appears on the customer's record", () => {
  it("activities logged on a lead show on the buyer after conversion, and later ones too", async () => {
    const ctx = await setup();
    const lead = (await ctx.call(createLead, { body: { fullName: "Peter Otieno", phone: "0799111222" } })).payload;
    await ctx.call(createActivity, { body: { type: "site_visit", subject: "Visited Phase 1", relatedLead: String(lead._id), date: new Date().toISOString() } });
    const converted = (await ctx.call(convertLead, { params: { id: String(lead._id) } })).payload;
    const buyerId = String(converted.buyer._id);
    await ctx.call(createActivity, { body: { type: "call", subject: "Follow-up call", relatedLead: String(lead._id), date: new Date().toISOString() } });

    expect(await SaleActivity.countDocuments({ business: ctx.business, relatedBuyer: buyerId })).toBe(2);
    const listed = (await ctx.call(listActivities, { query: { relatedBuyer: buyerId } })).payload;
    const rows = listed.data || listed.activities || listed;
    expect(rows.length).toBe(2);
  });
});
