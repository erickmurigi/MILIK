import { EventEmitter } from "node:events";
import { beforeAll, describe, expect, it, vi } from "vitest";

// Fake Chromium: enough of the puppeteer surface browserService touches.
const makePage = () => {
  const page = new EventEmitter();
  let closed = false;
  page.isClosed = () => closed;
  page.close = async () => { closed = true; page.emit("close"); };
  return page;
};
const makeBrowser = () => {
  const b = new EventEmitter();
  b.isConnected = () => true;
  b.newPage = async () => makePage();
  b.close = async () => { b.isConnected = () => false; b.emit("disconnected"); };
  return b;
};

vi.mock("puppeteer", () => ({ default: { launch: vi.fn(async () => makeBrowser()) } }));

let svc;
beforeAll(async () => {
  process.env.PDF_MAX_CONCURRENT = "2";
  process.env.PDF_QUEUE_TIMEOUT_MS = "1000";
  svc = await import("./browserService.js");
});

const tick = () => new Promise((r) => setTimeout(r, 20));

describe("browserService render cap", () => {
  it("caps open pages and hands a freed slot to the next waiter", async () => {
    const p1 = await svc.createPage();
    const p2 = await svc.createPage();
    expect(svc.getPdfQueueStats()).toMatchObject({ open: 2, waiting: 0, max: 2 });

    let third = null;
    const pending = svc.createPage().then((p) => { third = p; });
    await tick();
    expect(third).toBeNull();
    expect(svc.getPdfQueueStats().waiting).toBe(1);

    await p1.close();
    await pending;
    expect(third).not.toBeNull();
    expect(svc.getPdfQueueStats()).toMatchObject({ open: 2, waiting: 0 });

    await p2.close();
    await third.close();
    await third.close(); // double close must not free a second slot
    expect(svc.getPdfQueueStats().open).toBe(0);
  });

  it("rejects with 503 when the wait exceeds the queue timeout", async () => {
    const a = await svc.createPage();
    const b = await svc.createPage();
    await expect(svc.createPage()).rejects.toMatchObject({ status: 503 });
    expect(svc.getPdfQueueStats().waiting).toBe(0);
    await a.close();
    await b.close();
    expect(svc.getPdfQueueStats().open).toBe(0);
  });

  it("frees slots held by pages of a browser that was reset without closing them", async () => {
    await svc.createPage();
    await svc.createPage();
    expect(svc.getPdfQueueStats().open).toBe(2);
    await svc.resetBrowser();
    expect(svc.getPdfQueueStats().open).toBe(0);
    const fresh = await svc.createPage();
    expect(svc.getPdfQueueStats().open).toBe(1);
    await fresh.close();
  });
});
