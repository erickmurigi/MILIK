import { describe, it, expect } from "vitest";
import mongoose from "mongoose";
import Company from "../models/Company.js";
import LandlordStatement from "../models/LandlordStatement.js";
import { createTestCompany } from "../test/factories.js";
import { getOrBuildDocument, readCachedDocument, documentEtag } from "./documentCache.js";
import { refreshLicences } from "../services/licenceService.js";
import { generateExcel } from "../controllers/propertyController/statementController.js";

describe("shared document cache", () => {
  it("builds once, then serves from disk; concurrent requests share one build", async () => {
    const key = `test-doc-${Date.now()}-${Math.random()}`;
    let builds = 0;
    const build = async () => { builds += 1; await new Promise((r) => setTimeout(r, 30)); return Buffer.from("hello"); };

    const [a, b, c] = await Promise.all([getOrBuildDocument(key, "bin", build), getOrBuildDocument(key, "bin", build), getOrBuildDocument(key, "bin", build)]);
    expect(builds).toBe(1);
    expect([a, b, c].map(String)).toEqual(["hello", "hello", "hello"]);
    expect(String(await readCachedDocument(key, "bin"))).toBe("hello");

    await getOrBuildDocument(key, "bin", build);
    expect(builds).toBe(1);
    expect(documentEtag(key, "bin")).toBe(documentEtag(key, "bin"));
    expect(documentEtag(key, "bin")).not.toBe(documentEtag(`${key}x`, "bin"));
  });
});

describe("statement Excel download caching", () => {
  it("answers a repeat request for an unchanged statement with 304, and a changed one with a new file", async () => {
    const company = await createTestCompany({ companyName: "Cache Test Co" });
    const _id = new mongoose.Types.ObjectId();
    await LandlordStatement.collection.insertOne({
      _id, business: company._id, statementNumber: "STMT-CACHE-1", status: "approved", updatedAt: new Date("2026-11-01"),
      metadata: { workspace: { propertyLabel: "Cache Court", rows: [{ unit: "A1", tenantName: "T", perMonth: 1000, invoicedRent: 1000, paidRent: 1000, closingBalance: 0 }], summary: { netPayableToLandlord: 1000 } } },
    });
    const user = { id: String(new mongoose.Types.ObjectId()), company: String(company._id), adminAccess: true };
    // a minimal Express response that records what the controller sends
    const run = (headers = {}) => new Promise((resolve, reject) => {
      const res = {
        statusCode: 200, headers: {}, body: null,
        setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
        status(code) { this.statusCode = code; return this; },
        end() { resolve(this); },
        send(b) { this.body = b; resolve(this); },
      };
      const req = { params: { statementId: String(_id) }, headers: { "x-company-id": String(company._id), ...headers }, user, query: {} };
      generateExcel(req, res, (err) => (err ? reject(err) : resolve(res)));
    });

    const first = await run();
    expect(first.statusCode).toBe(200);
    expect(first.body.length).toBeGreaterThan(1000);
    expect(first.headers["cache-control"]).toBe("private, no-cache");
    const etag = first.headers.etag;
    expect(etag).toBeTruthy();

    const repeat = await run({ "if-none-match": etag });
    expect(repeat.statusCode).toBe(304);
    expect(repeat.body).toBeNull();

    const { statementDocumentInfo } = await import("../services/statementExcelService.js");
    const v1 = await statementDocumentInfo(_id, company._id, "xlsx");
    const again = await statementDocumentInfo(_id, company._id, "xlsx");
    expect(again.etag).toBe(v1.etag);
    expect(v1.filename).toBe("Cache Court - Landlord Statement - STMT-CACHE-1.xlsx");
    await LandlordStatement.collection.updateOne({ _id }, { $set: { updatedAt: new Date("2026-11-02") } });
    const v2 = await statementDocumentInfo(_id, company._id, "xlsx");
    expect(v2.etag).not.toBe(v1.etag);
  });
});

describe("hourly licence check", () => {
  it("does not touch Company.updatedAt (documents key their caches on it)", async () => {
    await createTestCompany({ isLicenceProvider: true });
    const c = await createTestCompany();
    await Company.collection.updateOne({ _id: c._id }, { $set: { "licence.plan": "internal", updatedAt: new Date("2026-01-01") } });
    await refreshLicences({ now: new Date("2026-11-24T09:00:00Z") });
    const after = await Company.findById(c._id).select("updatedAt licence.checkedAt licence.status").lean();
    expect(after.licence.status).toBe("active");
    expect(after.licence.checkedAt).toBeTruthy();
    expect(new Date(after.updatedAt).toISOString()).toBe("2026-01-01T00:00:00.000Z");
  });
});
