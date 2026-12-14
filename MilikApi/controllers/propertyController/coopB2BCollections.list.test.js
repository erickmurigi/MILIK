// Regression: a Milik admin viewing a client company got "Valid business id is required" on the
// Co-op collections page. requireCompanyPermission skips system admins before attachResolvedCompany
// runs, so req.userCompany was never set and the admin's own token has no company. The list now
// falls back to resolveBusinessId, which honours ?business= only for users entitled to that company.
import { describe, it, expect } from "vitest";
import { listCoopCollections } from "./coopB2BCollections.js";
import { callController } from "../../test/callController.js";
import { createTestCompany } from "../../test/factories.js";
import CoopCollection from "../../models/CoopCollection.js";

const addRow = (company, ref) =>
  CoopCollection.create({ business: company._id, transactionReferenceCode: ref, amount: 1, transactionDate: new Date() });

describe("listCoopCollections company scope", () => {
  it("lets a Milik admin list the company they are viewing", async () => {
    const company = await createTestCompany();
    await addRow(company, "COOP-ADMIN-1");

    const result = await callController(listCoopCollections, {
      query: { business: String(company._id) },
      user: { isSystemAdmin: true },
    });

    expect(result.statusCode).toBe(200);
    expect(result.payload.data.map((r) => r.transactionReferenceCode)).toEqual(["COOP-ADMIN-1"]);
  });

  it("still ignores another company's id from an ordinary user", async () => {
    const own = await createTestCompany();
    const other = await createTestCompany();
    await addRow(own, "COOP-OWN-1");
    await addRow(other, "COOP-OTHER-1");

    const result = await callController(listCoopCollections, {
      query: { business: String(other._id) },
      user: { company: own._id },
    });

    expect(result.statusCode).toBe(200);
    expect(result.payload.data.map((r) => r.transactionReferenceCode)).toEqual(["COOP-OWN-1"]);
  });

  it("doesn't pass the account code or validated account name off as the payer", async () => {
    const company = await createTestCompany();
    await CoopCollection.create({
      business: company._id, transactionReferenceCode: "COOP-PAYER-1", amount: 1, transactionDate: new Date(),
      documentReferenceNumber: "TT0005", payerName: "TT0005", accountName: "AGNES WAIRIMU",
      rawPayload: { header: { connectionPassword: "s3cret" }, request: { AccountName: "AGNES WAIRIMU" } },
    });
    const result = await callController(listCoopCollections, { query: {}, user: { company: company._id } });
    const [row] = result.payload.data;
    expect(row.payerName).toBe("");
    expect(row.accountName).toBe("AGNES WAIRIMU");
    expect(row.rawPayload.header.connectionPassword).toBe("[hidden]");
  });
});
