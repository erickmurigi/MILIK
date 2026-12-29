// Buyer / owner / agent profile fields added with the full-page forms (Dec 2026): KRA PIN, next of kin,
// payout details, the buyer's purchase profile — and that only whitelisted fields are ever written.
import { describe, it, expect } from "vitest";
import mongoose from "mongoose";
import { callController } from "../../../test/callController.js";
import { createTestCompany, createTestUser } from "../../../test/factories.js";
import SaleBuyer from "../models/SaleBuyer.js";
import SaleOwner from "../models/SaleOwner.js";
import SaleAgent from "../models/SaleAgent.js";
import SaleProject from "../models/SaleProject.js";
import { createBuyer, updateBuyer } from "./buyersController.js";
import { createOwner, updateOwner } from "./ownersController.js";
import { createAgent, updateAgent } from "./agentsController.js";
import { cleanPartyFields } from "../services/partyFields.js";

const setup = async () => {
  const company = await createTestCompany({ modules: { propertySale: true } });
  const user = await createTestUser({ company });
  const call = (fn, opts = {}) => callController(fn, { user, ...opts });
  return { business: company._id, call };
};

describe("cleanPartyFields", () => {
  it("upper-cases a valid PIN, blanks '-', and rejects a malformed one", () => {
    const a = { kraPin: " a012345678x " };
    expect(cleanPartyFields(a)).toBeNull();
    expect(a.kraPin).toBe("A012345678X");
    const b = { kraPin: "-" };
    expect(cleanPartyFields(b)).toBeNull();
    expect(b.kraPin).toBe("");
    expect(cleanPartyFields({ kraPin: "12345" })).toMatch(/KRA PIN/);
  });

  it("keeps only the known payout and next-of-kin keys", () => {
    const out = { payeeBank: { bankName: "KCB", accountNumber: "123", evil: "x" }, nextOfKin: { name: "Ann", phone: "0711", extra: 1 } };
    cleanPartyFields(out);
    expect(Object.keys(out.payeeBank).sort()).toEqual(["accountName", "accountNumber", "bankName", "branchName", "mobileNumber"]);
    expect(out.nextOfKin).toEqual({ name: "Ann", relationship: "", phone: "0711" });
  });
});

describe("buyer profile fields", () => {
  it("saves KRA PIN, next of kin and the purchase profile on create and update", async () => {
    const { business, call } = await setup();
    const project = await SaleProject.create({ business, projectNumber: "PRJ-1", name: "Sabaki Green" });
    const res = await call(createBuyer, {
      body: {
        fullName: "Jane Buyer", phone: "0711000222", kraPin: "a012345678x",
        nextOfKin: { name: "John Buyer", relationship: "Spouse", phone: "0722000333" },
        customerType: "Diaspora", interestedProject: String(project._id), preferredUnitType: "2 Bedroom",
        purchaseRequirements: "Ground floor", buyerNumber: "HACK-1",
      },
    });
    expect(res.statusCode).toBe(201);
    const saved = await SaleBuyer.findById(res.payload._id).lean();
    expect(saved.kraPin).toBe("A012345678X");
    expect(saved.nextOfKin).toMatchObject({ name: "John Buyer", relationship: "Spouse", phone: "0722000333" });
    expect(String(saved.interestedProject)).toBe(String(project._id));
    expect(saved.customerType).toBe("Diaspora");
    expect(saved.buyerNumber).not.toBe("HACK-1");

    await call(updateBuyer, { params: { id: String(saved._id) }, body: { kraPin: "", interestedProject: "" } });
    const after = await SaleBuyer.findById(saved._id).lean();
    expect(after.kraPin).toBe("");
    expect(after.interestedProject).toBeNull();
  });

  it("refuses a bad PIN and another company's project", async () => {
    const { call } = await setup();
    await expect(call(createBuyer, { body: { fullName: "X", kraPin: "BAD" } })).rejects.toThrow(/KRA PIN/);
    const other = await createTestCompany({ modules: { propertySale: true } });
    const foreign = await SaleProject.create({ business: other._id, projectNumber: "PRJ-9", name: "Elsewhere" });
    await expect(call(createBuyer, { body: { fullName: "X", interestedProject: String(foreign._id) } })).rejects.toThrow(/doesn't belong/);
  });
});

describe("owner fields", () => {
  it("saves KRA PIN, address and payout details, ignoring fields outside the whitelist", async () => {
    const { business, call } = await setup();
    const res = await call(createOwner, {
      body: {
        fullName: "Land Owner", kraPin: "P051234567B", address: "Box 1, Kilifi",
        payeeBank: { bankName: "Equity", accountNumber: "0011", mobileNumber: "0711000444" },
        ownerNumber: "HACK", business: String(new mongoose.Types.ObjectId()),
      },
    });
    expect(res.statusCode).toBe(201);
    const saved = await SaleOwner.findById(res.payload._id).lean();
    expect(saved.kraPin).toBe("P051234567B");
    expect(saved.address).toBe("Box 1, Kilifi");
    expect(saved.payeeBank.bankName).toBe("Equity");
    expect(saved.ownerNumber).not.toBe("HACK");
    expect(String(saved.business)).toBe(String(business));

    await call(updateOwner, { params: { id: String(saved._id) }, body: { address: "Malindi", createdBy: String(new mongoose.Types.ObjectId()) } });
    const after = await SaleOwner.findById(saved._id).lean();
    expect(after.address).toBe("Malindi");
    expect(String(after.createdBy)).toBe(String(saved.createdBy));
    await expect(call(updateOwner, { params: { id: String(saved._id) }, body: { kraPin: "nope" } })).rejects.toThrow(/KRA PIN/);
  });
});

describe("agent fields", () => {
  it("saves KRA PIN and payout details", async () => {
    const { call } = await setup();
    const res = await call(createAgent, {
      body: { fullName: "Agent A", kraPin: "a000000001z", payeeBank: { mobileNumber: "0711000555", junk: "x" } },
    });
    expect(res.statusCode).toBe(201);
    const saved = await SaleAgent.findById(res.payload._id).lean();
    expect(saved.kraPin).toBe("A000000001Z");
    expect(saved.payeeBank.mobileNumber).toBe("0711000555");
    expect(saved.payeeBank.junk).toBeUndefined();
    await expect(call(updateAgent, { params: { id: String(saved._id) }, body: { kraPin: "1" } })).rejects.toThrow(/KRA PIN/);
  });
});
