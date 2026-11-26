import { describe, it, expect, vi, beforeEach } from "vitest";

// A fake browser: counts real renders and returns a "PDF" made from the page content.
const renders = { count: 0 };
vi.mock("../services/browserService.js", () => ({
  createPage: async () => {
    let content = "";
    return {
      setDefaultNavigationTimeout() {},
      setDefaultTimeout() {},
      setContent: async (html) => { content = html; },
      pdf: async () => {
        renders.count += 1;
        await new Promise((r) => setTimeout(r, 20));
        return Buffer.from(`%PDF ${content.length}`);
      },
      close: async () => {},
    };
  },
  resetBrowser: async () => {},
}));

const { renderHtmlToPdf, pdfContentKey } = await import("./pdfRender.js");
const { formatDateTime } = await import("./printKitCore.js");

const doc = (body, at = Date.now()) => `<html><body>${body}<div class="verify">printed ${formatDateTime(new Date(at))}</div></body></html>`;

describe("PDF content cache", () => {
  beforeEach(() => { renders.count = 0; });

  it("ignores the printed stamp, but any printed change or a new day is a new document", () => {
    const now = Date.parse("2026-11-26T09:30:20Z");
    const a = pdfContentKey(doc("Receipt RCT-1 · Jane Wanjiru · KES 5,000", now), now);
    // built a minute earlier (minute rolled over between building the HTML and rendering it)
    expect(pdfContentKey(doc("Receipt RCT-1 · Jane Wanjiru · KES 5,000", now - 60_000), now)).toBe(a);
    // a corrected tenant name is a different document
    expect(pdfContentKey(doc("Receipt RCT-1 · Jane Wanjiru Kamau · KES 5,000", now), now)).not.toBe(a);
    // next day: rendered fresh so the printed date stays right
    const tomorrow = now + 24 * 60 * 60 * 1000;
    expect(pdfContentKey(doc("Receipt RCT-1 · Jane Wanjiru · KES 5,000", tomorrow), tomorrow)).not.toBe(a);
  });

  it("renders once for identical content (concurrent and repeat requests), again when content changes", async () => {
    const unique = `Invoice INV-${Math.random()}`;
    const [x, y, z] = await Promise.all([renderHtmlToPdf(doc(unique)), renderHtmlToPdf(doc(unique)), renderHtmlToPdf(doc(unique))]);
    expect(renders.count).toBe(1);
    expect(String(x)).toBe(String(y));
    expect(String(y)).toBe(String(z));

    await renderHtmlToPdf(doc(unique));
    expect(renders.count).toBe(1); // reprint served from the shared cache

    await renderHtmlToPdf(doc(`${unique} · Overdue`));
    expect(renders.count).toBe(2); // status changed → fresh render
  });
});
