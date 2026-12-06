import { describe, it, expect } from "vitest";
import { callController } from "../test/callController.js";
import { createTestCompany, createTestUser } from "../test/factories.js";
import Company from "../models/Company.js";
import AdminSecurity from "../models/AdminSecurity.js";
import { stepUpSessionKey } from "../services/adminTwoFactorService.js";
import { updateCompany } from "./company.js";

const save = (company, user, paymentIntegration) => callController(updateCompany, {
  params: { id: String(company._id) }, user, body: { paymentIntegration },
  headers: { "x-active-company-id": String(company._id) },
});
const stored = async (id) => (await Company.collection.findOne({ _id: id })).paymentIntegration;

describe("payment config secrets stay encrypted", () => {
  it("editing one config never writes the other configs' (or its own untouched) secrets back as plaintext", async () => {
    const company = await createTestCompany();
    const created = await createTestUser({ company, isSystemAdmin: true, superAdminAccess: true, adminAccess: true });
    // a Milik admin changing payment settings must have confirmed an authenticator code in this session
    const user = { ...created, email: "pay.admin@milik.test", iat: 1700000000 };
    await AdminSecurity.create({ email: user.email, stepUpUntil: new Date(Date.now() + 60_000), stepUpSession: stepUpSessionKey(user) });

    for (const n of [1, 2]) {
      const res = await save(company, user, { kcbB2BConfigs: { action: "create", config: { name: `KCB ${n}`, tillNumber: `55${n}`, consumerKey: `key-${n}`, consumerSecret: `secret-${n}` } } });
      expect(res.statusCode, JSON.stringify(res.payload)).toBe(200);
    }
    const [first] = (await stored(company._id)).kcbB2BConfigs;
    const res = await save(company, user, { kcbB2BConfigs: { action: "update", configId: String(first._id), config: { name: "KCB renamed" } } });
    expect(res.statusCode, JSON.stringify(res.payload)).toBe(200);

    const after = (await stored(company._id)).kcbB2BConfigs;
    expect(after.map((c) => c.name)).toEqual(["KCB renamed", "KCB 2"]);
    for (const config of after) {
      expect(config.consumerKey).toMatch(/^enc:/);
      expect(config.consumerSecret).toMatch(/^enc:/);
    }
  });
});
