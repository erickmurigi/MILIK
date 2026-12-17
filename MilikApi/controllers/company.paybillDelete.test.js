import { describe, it, expect } from "vitest";
import { callController } from "../test/callController.js";
import { createTestCompany, createTestUser } from "../test/factories.js";
import Company from "../models/Company.js";
import AdminSecurity from "../models/AdminSecurity.js";
import { stepUpSessionKey } from "../services/adminTwoFactorService.js";
import { updateCompany } from "./company.js";

const setup = async () => {
  const company = await createTestCompany();
  const created = await createTestUser({ company, isSystemAdmin: true, superAdminAccess: true, adminAccess: true });
  const user = { ...created, email: `paybill.${company._id}@milik.test`, iat: 1700000000 };
  await AdminSecurity.create({ email: user.email, stepUpUntil: new Date(Date.now() + 60_000), stepUpSession: stepUpSessionKey(user) });
  const mutate = async (mpesaPaybills) => {
    const res = await callController(updateCompany, {
      params: { id: String(company._id) }, user, body: { paymentIntegration: { mpesaPaybills } },
      headers: { "x-active-company-id": String(company._id) },
    });
    expect(res.statusCode, JSON.stringify(res.payload)).toBe(200);
    return res.payload.company.paymentIntegration.mpesaPaybills;
  };
  const stored = async () => (await Company.collection.findOne({ _id: company._id })).paymentIntegration;
  return { company, mutate, stored };
};
const add = (shortCode) => ({ action: "create", config: { name: `Paybill ${shortCode}`, shortCode, consumerKey: `key-${shortCode}`, enabled: true } });

describe("deleting a paybill", () => {
  it("removes the only paybill for good, and frees its number", async () => {
    const { company, mutate, stored } = await setup();
    const [config] = await mutate(add("700101"));
    expect(await mutate({ action: "delete", configId: config._id })).toEqual([]);

    const after = await stored();
    expect(after.mpesaPaybills).toEqual([]);
    expect(after.mpesaPaybill?.shortCode || "").toBe("");
    expect(after.mpesaPaybill?.consumerKey || "").toBe("");

    // a later unrelated save must not bring it back
    await (await Company.findById(company._id)).save();
    expect((await stored()).mpesaPaybills).toEqual([]);

    const other = await setup();
    expect(await other.mutate(add("700101"))).toHaveLength(1);
  });

  it("keeps the other paybill, its id and its encrypted key", async () => {
    const { mutate, stored } = await setup();
    const [first] = await mutate(add("700201"));
    const second = (await mutate(add("700202"))).find((c) => c.shortCode === "700202");
    const left = await mutate({ action: "delete", configId: first._id });
    expect(left.map((c) => [c._id, c.shortCode])).toEqual([[second._id, "700202"]]);

    const after = await stored();
    expect(after.mpesaPaybills[0].consumerKey).toMatch(/^enc:/);
    expect(after.mpesaPaybill.shortCode).toBe("700202");
  });
});
