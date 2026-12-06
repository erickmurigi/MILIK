import { describe, it, expect } from "vitest";
import mongoose from "mongoose";
import Company from "../models/Company.js";
import Client from "../modules/clients/models/Client.js";
import ClientContract from "../modules/clients/models/ClientContract.js";
import ClientInvoice from "../modules/clients/models/ClientInvoice.js";
import { createTestCompany } from "../test/factories.js";
import { computeLicenceStatus, nextLockState, refreshLicences, assertSeatAvailable } from "./licenceService.js";

const DAY = 24 * 60 * 60 * 1000;
const now = new Date("2026-11-24T09:00:00Z");
const daysAgo = (n) => new Date(now.getTime() - n * DAY);

describe("computeLicenceStatus", () => {
  const active = { status: "active", contractNumber: "CON-1" };
  const sub = { plan: "subscription", graceDays: 7 };

  it("never manages plan none and always passes internal", () => {
    expect(computeLicenceStatus({ licence: { plan: "none" }, now }).status).toBe("unmanaged");
    expect(computeLicenceStatus({ licence: { plan: "internal" }, now }).status).toBe("active");
  });

  it("runs a trial until its end date, then suspends", () => {
    expect(computeLicenceStatus({ licence: { plan: "trial", trialEndsAt: daysAgo(-3) }, now }).status).toBe("trial");
    expect(computeLicenceStatus({ licence: { plan: "trial", trialEndsAt: daysAgo(1) }, now }).status).toBe("suspended");
  });

  it("runs a trial through the whole of its last day, Nairobi time", () => {
    const lastDay = new Date("2026-12-20T00:00:00.000Z");
    const at = (iso) => computeLicenceStatus({ licence: { plan: "trial", trialEndsAt: lastDay }, now: new Date(iso) }).status;
    expect(at("2026-12-20T03:30:00.000Z")).toBe("trial"); // 06:30 Nairobi on the last day
    expect(at("2026-12-20T20:59:00.000Z")).toBe("trial"); // 23:59 Nairobi
    expect(at("2026-12-20T21:00:01.000Z")).toBe("suspended"); // just after midnight Nairobi
  });

  it("never suspends a perpetual licence for unpaid or ended support", () => {
    const perpetual = { plan: "perpetual", graceDays: 7 };
    const overdue = { amount: 5000, oldestDue: daysAgo(60) };
    const late = computeLicenceStatus({ licence: perpetual, contract: active, overdue, now });
    expect(late.status).toBe("grace");
    expect(late.suspendsOn).toBeNull();
    expect(computeLicenceStatus({ licence: perpetual, contract: { status: "terminated", contractNumber: "C" }, now }).status).toBe("active");
    expect(computeLicenceStatus({ licence: perpetual, now }).status).toBe("active");
    expect(nextLockState({ company: { locked: false, licence: perpetual }, status: late.status })).toBeNull();
  });

  it("is setup (not enforced) without a live contract", () => {
    expect(computeLicenceStatus({ licence: sub, now }).status).toBe("setup");
    expect(computeLicenceStatus({ licence: sub, contract: { status: "draft" }, now }).status).toBe("setup");
  });

  it("goes active → grace → suspended as the oldest unpaid invoice ages past the grace days", () => {
    expect(computeLicenceStatus({ licence: sub, contract: active, overdue: null, now }).status).toBe("active");
    const grace = computeLicenceStatus({ licence: sub, contract: active, overdue: { amount: 5000, oldestDue: daysAgo(3) }, now });
    expect(grace.status).toBe("grace");
    expect(grace.suspendsOn.toISOString()).toBe(new Date(daysAgo(3).getTime() + 7 * DAY).toISOString());
    expect(computeLicenceStatus({ licence: sub, contract: active, overdue: { amount: 5000, oldestDue: daysAgo(8) }, now }).status).toBe("suspended");
  });

  it("suspends when the contract ends or is suspended", () => {
    expect(computeLicenceStatus({ licence: sub, contract: { status: "terminated" }, now }).status).toBe("suspended");
    expect(computeLicenceStatus({ licence: sub, contract: { status: "suspended" }, now }).status).toBe("suspended");
  });
});

describe("nextLockState", () => {
  it("locks on suspension only when auto-suspend is on, and unlocks only its own lock", () => {
    expect(nextLockState({ company: { locked: false, licence: { autoSuspend: true } }, status: "suspended" })).toEqual({ locked: true, lockedByLicence: true });
    expect(nextLockState({ company: { locked: false, licence: { autoSuspend: false } }, status: "suspended" })).toBeNull();
    expect(nextLockState({ company: { locked: true, licence: { lockedByLicence: true } }, status: "active" })).toEqual({ locked: false, lockedByLicence: false });
    // a lock a Milik admin set by hand is never lifted by a paid-up licence
    expect(nextLockState({ company: { locked: true, licence: { lockedByLicence: false } }, status: "active" })).toBeNull();
  });
});

describe("refreshLicences", () => {
  const seed = async ({ dueDaysAgo, paid = 0 }) => {
    const provider = await createTestCompany({ isLicenceProvider: true });
    const customer = await createTestCompany();
    const client = await Client.create({ business: provider._id, name: "Customer Ltd", clientCode: "CLT-00001" });
    const contract = await ClientContract.create({
      business: provider._id, client: client._id, contractNumber: "CON-00001", status: "active", startDate: daysAgo(60), openEnded: true,
    });
    await ClientInvoice.create({
      business: provider._id, client: client._id, contract: contract._id, invoiceNumber: "CINV-1",
      dueDate: daysAgo(dueDaysAgo), status: "sent", total: 10000, adjustedTotal: 10000, paidAmount: paid,
      lineItems: [{ description: "Monthly subscription", quantity: 1, unitPrice: 10000 }],
    });
    await Company.updateOne({ _id: customer._id }, { $set: { licence: { plan: "subscription", client: client._id, contract: contract._id, graceDays: 7, autoSuspend: true } } });
    return { customer, contract };
  };

  it("locks a company whose invoice is past the grace days, and unlocks it once paid", async () => {
    const { customer } = await seed({ dueDaysAgo: 10 });
    const first = await refreshLicences({ now });
    expect(first.locked).toBe(1);
    let c = await Company.findById(customer._id).lean();
    expect(c.locked).toBe(true);
    expect(c.licence.status).toBe("suspended");
    const inv = await ClientInvoice.findOne({ invoiceNumber: "CINV-1" }).lean();
    expect(c.licence.overdueAmount).toBe(inv.adjustedTotal ?? inv.total);

    await ClientInvoice.updateOne({ _id: inv._id }, { $set: { paidAmount: inv.adjustedTotal ?? inv.total, status: "paid" } });
    const second = await refreshLicences({ now });
    expect(second.unlocked).toBe(1);
    c = await Company.findById(customer._id).lean();
    expect(c.locked).toBe(false);
    expect(c.licence.status).toBe("active");
  });

  it("keeps a company open during the grace days", async () => {
    const { customer } = await seed({ dueDaysAgo: 2 });
    await refreshLicences({ now });
    const c = await Company.findById(customer._id).lean();
    expect(c.locked).toBe(false);
    expect(c.licence.status).toBe("grace");
  });
});

describe("assertSeatAvailable", () => {
  it("allows unlimited by default and blocks past maxUsers", async () => {
    const company = await createTestCompany();
    await expect(assertSeatAvailable(company._id)).resolves.toBeUndefined();
    await Company.updateOne({ _id: company._id }, { $set: { "licence.maxUsers": 1 } });
    await mongoose.connection.db.collection("users").insertOne({ company: company._id, email: "a@x.com", isActive: true });
    await expect(assertSeatAvailable(company._id)).rejects.toThrow(/licensed for 1 user/);
  });
});
