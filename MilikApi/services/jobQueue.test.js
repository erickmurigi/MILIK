import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  registerJob,
  enqueueJob,
  getJobStatus,
  startJobWorkers,
  stopJobWorkers,
  __resetJobQueueForTests,
} from "./jobQueue.js";

const waitFor = async (check, timeoutMs = 5000) => {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const value = await check();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("timed out");
};

describe("jobQueue fallback (no Redis)", () => {
  const savedUrl = process.env.REDIS_URL;
  beforeEach(() => {
    delete process.env.REDIS_URL;
    __resetJobQueueForTests();
  });
  afterEach(async () => {
    await stopJobWorkers();
    if (savedUrl === undefined) delete process.env.REDIS_URL;
    else process.env.REDIS_URL = savedUrl;
  });

  it("starts workers as a no-op and runs the handler in-process after the caller returns", async () => {
    await expect(startJobWorkers()).resolves.toBeUndefined();
    const seen = [];
    registerJob("test.echo", async (payload, ctx) => {
      seen.push(payload);
      await ctx.updateProgress(50);
      return { doubled: payload.n * 2 };
    });

    const id = await enqueueJob("test.echo", { n: 21 }, { businessId: "biz-a" });
    expect(id).toMatch(/^local__test\.echo__/);
    expect(seen).toEqual([]); // deferred via setImmediate, not run inside the caller

    const status = await waitFor(async () => {
      const s = await getJobStatus(id, { businessId: "biz-a" });
      return s?.state === "completed" ? s : null;
    });
    expect(seen).toEqual([{ n: 21 }]);
    expect(status).toMatchObject({ name: "test.echo", result: { doubled: 42 }, progress: 50, mode: "in-process" });
    expect(status.businessId).toBeUndefined();
  });

  it("never throws at the caller when the handler fails, and records the failure", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    registerJob("test.boom", async () => { throw new Error("kaboom"); });

    const id = await enqueueJob("test.boom", {}, { businessId: "biz-a" });
    const status = await waitFor(async () => {
      const s = await getJobStatus(id, { businessId: "biz-a" });
      return s?.state === "failed" ? s : null;
    });
    expect(status.error).toBe("kaboom");
    errors.mockRestore();
  });

  it("scopes status to the enqueuing business", async () => {
    registerJob("test.noop", async () => "ok");
    const id = await enqueueJob("test.noop", {}, { businessId: "biz-a" });
    expect(await getJobStatus(id, { businessId: "biz-b" })).toBeNull();
    expect(await getJobStatus(id, {})).toBeNull();
    expect(await getJobStatus("test.noop__does-not-exist", { businessId: "biz-a" })).toBeNull();
  });

  it("returns null instead of throwing for an unregistered job", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(enqueueJob("test.unknown", {})).resolves.toBeNull();
    errors.mockRestore();
  });

  it("falls back in-process when REDIS_URL is set but Redis is unreachable", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    process.env.REDIS_URL = "redis://127.0.0.1:1";
    let ran = false;
    registerJob("test.unreachable", async () => { ran = true; });

    const id = await enqueueJob("test.unreachable", {}, { businessId: "biz-a" });
    expect(id).toMatch(/^local__/);
    await waitFor(() => ran);
    expect(warn.mock.calls.some(([msg]) => String(msg).includes("Fallback mode"))).toBe(true);
    warn.mockRestore();
  });
});
