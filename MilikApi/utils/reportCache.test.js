import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import { cacheReport, invalidateReportsOnWrite } from "./reportCache.js";
import { invalidate } from "./cacheBus.js";

// Minimal Express-like req/res pair around a "report" handler that counts its runs.
const runReport = async ({ user = "u1", company = "c1", url = "/api/financial-reports/trial-balance?asOf=2026-11-01" } = {}, state) => {
  const req = { method: "GET", originalUrl: url, user: { id: user }, userCompany: company, query: {}, get: () => undefined };
  const res = Object.assign(new EventEmitter(), {
    statusCode: 200, headers: {}, body: undefined,
    set(k, v) { this.headers[k] = v; return this; },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
  });
  await new Promise((resolve) => {
    cacheReport(req, res, () => {
      state.runs++;
      res.json({ success: true, total: state.value });
      resolve();
    });
    if (res.body !== undefined) resolve(); // served from cache, handler never ran
  });
  return res;
};

const write = (company, path = "/api/tenant-invoices", status = 200) => {
  const req = { method: "POST", originalUrl: path, userCompany: company, query: {}, get: () => undefined };
  const res = Object.assign(new EventEmitter(), { statusCode: status });
  invalidateReportsOnWrite(req, res, () => {});
  res.emit("finish");
};

describe("reportCache", () => {
  it("reuses a report for the same user, company and URL", async () => {
    const s = { runs: 0, value: 100 };
    await runReport({}, s);
    const second = await runReport({}, s);
    expect(s.runs).toBe(1);
    expect(second.headers["X-Report-Cache"]).toBe("hit");
    expect(second.body).toEqual({ success: true, total: 100 });
  });

  it("never shares across users or companies", async () => {
    const s = { runs: 0, value: 1 };
    const url = "/api/sale/reports/dashboard";
    await runReport({ user: "a", company: "c9", url }, s);
    await runReport({ user: "b", company: "c9", url }, s);
    await runReport({ user: "a", company: "c8", url }, s);
    expect(s.runs).toBe(3);
  });

  it("drops a company's reports after a successful write, but not after a failed one or another company's", async () => {
    const s = { runs: 0, value: 1 };
    const url = "/api/carwash/reports/daily-summary";
    await runReport({ company: "c2", url }, s);
    write("c2", "/api/carwash/jobs", 400); // failed write: keep
    write("c3", "/api/carwash/jobs");      // other company: keep
    await runReport({ company: "c2", url }, s);
    expect(s.runs).toBe(1);

    write("c2", "/api/carwash/jobs");
    s.value = 2;
    const fresh = await runReport({ company: "c2", url }, s);
    expect(s.runs).toBe(2);
    expect(fresh.body.total).toBe(2);
  });

  it("ignores logins and socket polling, but a company settings change clears that company", async () => {
    const s = { runs: 0, value: 1 };
    const url = "/api/financial-reports/balance-sheet";
    await runReport({ company: "c4", url }, s);
    write(null, "/api/auth/login");
    write(null, "/socket.io/?EIO=4&transport=polling");
    await runReport({ company: "c4", url }, s);
    expect(s.runs).toBe(1);

    invalidate("company", "c4");
    await runReport({ company: "c4", url }, s);
    expect(s.runs).toBe(2);
  });

  it("an unattributed write (e.g. a payment callback) clears every company", async () => {
    const s = { runs: 0, value: 1 };
    const url = "/api/financial-reports/ar-aging";
    await runReport({ company: "c5", url }, s);
    write(null, "/api/mpesa/c2b/confirmation");
    await runReport({ company: "c5", url }, s);
    expect(s.runs).toBe(2);
  });

  it("does not cache a report whose computation overlapped a write", async () => {
    const s = { runs: 0, value: 1 };
    const url = "/api/financial-reports/cash-flow";
    const req = { method: "GET", originalUrl: url, user: { id: "u1" }, userCompany: "c6", query: {}, get: () => undefined };
    const res = Object.assign(new EventEmitter(), { statusCode: 200, set() { return this; }, status() { return this; }, json(b) { this.body = b; return this; } });
    cacheReport(req, res, () => {});
    write("c6", "/api/journals");      // lands while the report is still computing
    res.json({ success: true, total: 1 });
    await runReport({ company: "c6", url }, s);
    expect(s.runs).toBe(1);             // recomputed, the overlapping result wasn't stored
  });
});
