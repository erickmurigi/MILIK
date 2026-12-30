// Live refresh notices: one per company per second, only for successful saves by a signed-in user,
// never for reads, logins or previews, and with no record data in them.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { EventEmitter } from "node:events";

const emitted = [];
vi.mock("./socketManager.js", () => ({ emitToCompany: (company, event, data) => emitted.push({ company, event, data }) }));
const { liveChangesMiddleware, noteCompanyChange } = await import("./liveChanges.js");

const run = (method, url, { status = 200, company = "c1", user = "u1" } = {}) => {
  const req = { method, originalUrl: url, headers: { "x-active-company-id": company }, user: user ? { id: user } : undefined };
  const res = new EventEmitter();
  res.statusCode = status;
  liveChangesMiddleware(req, res, () => {});
  res.emit("finish");
};

describe("live refresh notices", () => {
  beforeEach(() => { emitted.length = 0; vi.useFakeTimers(); });
  afterEach(() => vi.useRealTimers());

  it("a burst of saves is one notice per company, naming the areas, with no data", () => {
    run("POST", "/api/tenants");
    run("PUT", "/api/tenants/64b7f0c2a1b2c3d4e5f60718");
    run("DELETE", "/api/inventory/products/64b7f0c2a1b2c3d4e5f60718?x=1", { user: "u2" });
    run("POST", "/api/units", { company: "c2" });
    expect(emitted).toHaveLength(0);
    vi.advanceTimersByTime(1000);
    expect(emitted).toHaveLength(2);
    const c1 = emitted.find((e) => e.company === "c1");
    expect(c1.event).toBe("data:changed");
    expect(c1.data.areas.sort()).toEqual(["inventory/products", "tenants"]);
    expect(c1.data.by.sort()).toEqual(["u1", "u2"]);
    expect(Object.keys(c1.data).sort()).toEqual(["areas", "at", "by", "company"]);
  });

  it("reads, failures, logins, previews and anonymous calls send nothing", () => {
    run("GET", "/api/tenants");
    run("POST", "/api/tenants", { status: 400 });
    run("POST", "/api/auth/login");
    run("POST", "/api/statements/preview");
    run("POST", "/api/coop-b2b/210078/advise", { user: null });
    vi.advanceTimersByTime(1500);
    expect(emitted).toHaveLength(0);
  });

  it("writes outside HTTP (bank payments) can announce themselves", () => {
    noteCompanyChange("c9", "rent-payments");
    vi.advanceTimersByTime(1000);
    expect(emitted[0]).toMatchObject({ company: "c9", data: { areas: ["rent-payments"], by: ["system"] } });
  });
});
