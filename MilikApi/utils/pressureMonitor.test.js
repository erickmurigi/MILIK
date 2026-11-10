import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";

process.env.SLOW_REQUEST_MS = "100";
const { trackRequests, getPressureSnapshot } = await import("./pressureMonitor.js");

const fakeRes = () => Object.assign(new EventEmitter(), { statusCode: 200, writableFinished: true });

describe("pressureMonitor", () => {
  it("counts in-flight requests once even when finish and close both fire", () => {
    const res = fakeRes();
    const before = getPressureSnapshot().inFlight;
    trackRequests({ method: "GET", originalUrl: "/api/x" }, res, () => {});
    expect(getPressureSnapshot().inFlight).toBe(before + 1);
    res.emit("finish");
    res.emit("close");
    expect(getPressureSnapshot().inFlight).toBe(before);
  });

  it("logs slow requests by path without the query string", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const res = fakeRes();
    trackRequests({ method: "GET", originalUrl: "/api/tenants?search=Jane%20Doe&phone=0712" }, res, () => {});
    await new Promise((r) => setTimeout(r, 120));
    res.emit("finish");
    const line = warn.mock.calls.map((c) => c[0]).find((l) => l.startsWith("[slow]"));
    expect(line).toMatch(/GET \/api\/tenants \d+ms status=200/);
    expect(line).not.toMatch(/Jane|0712|search/);
    warn.mockRestore();
  });

  it("reports a snapshot with the expected sections", () => {
    const snap = getPressureSnapshot();
    expect(snap).toHaveProperty("eventLoop.nowP99Ms");
    expect(snap).toHaveProperty("memoryMb.rss");
    expect(snap.pdfQueue).toMatchObject({ open: expect.any(Number), max: expect.any(Number) });
  });
});
