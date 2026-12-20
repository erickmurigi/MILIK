// Co-op Bank calls one Milik-wide endpoint; the header connectionID picks the client company.
// Tenant codes like TT0023 repeat across companies, so routing must never cross companies.
import { describe, it, expect } from "vitest";
import Company from "../../models/Company.js";
import CoopCollection from "../../models/CoopCollection.js";
import AuditLog from "../../models/AuditLog.js";
import { createTestCompany, createTestTenant } from "../../test/factories.js";
import { handleCoopValidation, handleCoopAdvise } from "./coopB2BCollections.js";

let seq = 0;
const call = async (handler, { params = {}, body }) => {
  let payload;
  const res = { json: (b) => { payload = b; return res; }, status: () => res };
  await handler({ params, body, headers: {} }, res, (err) => { throw err; });
  return payload;
};

const mkClient = async (tenantName) => {
  const n = ++seq;
  const company = await createTestCompany();
  const cfg = {
    name: "Co-op", enabled: true,
    institutionCode: `INST${n}`, institutionName: `Client ${n}`,
    connectionID: `MLK-TEST${n}`, connectionPassword: `pw-${n}`,
  };
  await Company.updateOne({ _id: company._id }, { $set: { "paymentIntegration.coopB2BConfigs": [cfg] } });
  const { tenant } = await createTestTenant({ company, name: tenantName, tenantCode: "TT0023" });
  return { company, cfg, tenant };
};

const body = (cfg, request, password = cfg.connectionPassword) => ({
  header: { messageID: `M-${++seq}`, connectionID: cfg.connectionID, connectionPassword: password },
  request,
});

describe("Co-op B2B Milik-wide endpoint", () => {
  it("routes a bare tenant code to the company that owns the connection ID", async () => {
    const a = await mkClient("Alice A");
    const b = await mkClient("Bob B");

    const resA = await call(handleCoopValidation, { body: body(a.cfg, { AccountNumber: "TT0023" }) });
    const resB = await call(handleCoopValidation, { body: body(b.cfg, { AccountNumber: "tt0023" }) });

    expect(resA.header.statusCode).toBe("200");
    expect(resA.response.AccountName).toBe("Alice A");
    expect(resB.header.statusCode).toBe("200");
    expect(resB.response.AccountName).toBe("Bob B");
    expect(resB.response.InstitutionCode).toBe(b.cfg.institutionCode);
  });

  it("rejects an unknown connection ID or a wrong password with 400, and unknown tenants with 001", async () => {
    const a = await mkClient("Alice A");
    const unknown = await call(handleCoopValidation, { body: body({ ...a.cfg, connectionID: "MLK-NOPE" }, { AccountNumber: "TT0023" }) });
    const wrongPw = await call(handleCoopValidation, { body: body(a.cfg, { AccountNumber: "TT0023" }, "bad") });
    const missing = await call(handleCoopValidation, { body: body(a.cfg, { AccountNumber: "TT9999" }) });
    expect(unknown.header.statusCode).toBe("400");
    expect(wrongPw.header.statusCode).toBe("400");
    expect(missing.header.statusCode).toBe("001");
  });

  it("records a payment advice against the right company's tenant, once", async () => {
    await mkClient("Alice A");
    const b = await mkClient("Bob B");
    const advice = { TransactionReferenceCode: `FT${seq}XYZ`, AccountNumber: "TT0023", TotalAmount: 12500, PaymentDate: "2026-11-20" };

    const first = await call(handleCoopAdvise, { body: body(b.cfg, advice) });
    const again = await call(handleCoopAdvise, { body: body(b.cfg, advice) });

    expect(first.header.statusCode).toBe("200");
    expect(again.header.statusCode).toBe("200");
    const stored = await CoopCollection.find({ transactionReferenceCode: advice.TransactionReferenceCode }).lean();
    expect(stored).toHaveLength(1);
    expect(String(stored[0].business)).toBe(String(b.company._id));
    expect(String(stored[0].tenant)).toBe(String(b.tenant._id));
  });

  it("keeps the legacy /:institutionCode URL working", async () => {
    const a = await mkClient("Alice A");
    const res = await call(handleCoopValidation, { params: { institutionCode: a.cfg.institutionCode }, body: body(a.cfg, { AccountNumber: "TT0023" }) });
    expect(res.header.statusCode).toBe("200");
    expect(res.response.AccountName).toBe("Alice A");
  });

  it("logs every bank call, refused ones included, with a password match check but never the password", async () => {
    const a = await mkClient("Alice A");
    await call(handleCoopValidation, { body: body(a.cfg, { AccountNumber: "TT0023" }, "old-password") });
    await call(handleCoopValidation, { body: body(a.cfg, { AccountNumber: "TT0023" }) });
    // the log write is fire-and-forget, so wait for both lines
    let logs = [];
    for (let i = 0; i < 50 && logs.length < 2; i += 1) {
      logs = await AuditLog.find({ company: a.company._id, action: "coop.bank_call.account" }).sort({ _id: 1 }).lean();
      if (logs.length < 2) await new Promise((r) => setTimeout(r, 100));
    }
    expect(logs).toHaveLength(2);
    const [refused, accepted] = logs;
    expect(refused.metadata.statusCode).toBe("400");
    expect(refused.metadata.password.matches).toBe(false);
    expect(refused.metadata.password.sentLength).toBe("old-password".length);
    expect(refused.metadata.password.savedLength).toBe(a.cfg.connectionPassword.length);
    expect(refused.metadata.password.sentFingerprint).not.toBe(refused.metadata.password.savedFingerprint);
    expect(refused.metadata.connectionId.matches).toBe(true);
    expect(refused.message).toContain("password does NOT match");
    expect(accepted.metadata.statusCode).toBe("200");
    expect(accepted.message).toContain("password matches");
    expect(accepted.metadata.password.matches).toBe(true);
    const raw = JSON.stringify(logs);
    expect(raw).not.toContain("old-password");
    expect(raw).not.toContain(a.cfg.connectionPassword);
  });
});
