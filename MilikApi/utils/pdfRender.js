// Shared PDF rendering: a bounded queue of headless-browser renders with a timeout on each one.
// Print documents that don't need their own cache use this so they share the same limits.
import crypto from 'crypto';
import { createPage, resetBrowser } from '../services/browserService.js';
import { formatDateTime } from './printKitCore.js';
import { getOrBuildDocument } from './documentCache.js';

const MAX_CONCURRENT_PDF_RENDERS = 3;
const QUEUE_TIMEOUT_MS = 120_000;
const RENDER_TIMEOUT_MS = 90_000;
let activeRenderCount = 0;
const waitQueue = [];

const withTimeout = (promise, ms, message) =>
  Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(message)), ms)),
  ]);

const acquireSlot = async () => {
  if (activeRenderCount < MAX_CONCURRENT_PDF_RENDERS) {
    activeRenderCount += 1;
    return;
  }
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      const idx = waitQueue.indexOf(resolve);
      if (idx !== -1) waitQueue.splice(idx, 1);
      reject(new Error('PDF render queue timeout'));
    }, QUEUE_TIMEOUT_MS);
    waitQueue.push(() => {
      clearTimeout(timer);
      resolve();
    });
  });
  activeRenderCount += 1;
};

const releaseSlot = () => {
  activeRenderCount = Math.max(0, activeRenderCount - 1);
  const next = waitQueue.shift();
  if (next) next();
};

// ── content cache ─────────────────────────────────────────────────────────────────────────────────
// Turning HTML into a PDF (headless Chromium) is the expensive step — seconds — while loading the
// data and building the HTML takes milliseconds. So the PDF is cached on a fingerprint of the
// finished HTML, in the shared disk cache (every worker, survives restarts). Correct by
// construction: anything that changes what is printed changes the fingerprint.
//
// The one thing that changes on every build is the "printed <date time>" stamp the print kit adds.
// It is removed before fingerprinting — using the print kit's own formatter, for this minute and
// the previous one (the HTML was built moments ago) — and today's date is part of the key instead,
// so a same-day reprint is instant and the stamp is never more than a day out of date.
const nairobiDay = (ms) => new Date(ms + 3 * 60 * 60 * 1000).toISOString().slice(0, 10);

export const pdfContentKey = (html, now = Date.now()) => {
  let normalized = String(html || '');
  for (const at of [now, now - 60_000]) {
    const stamp = formatDateTime(new Date(at));
    if (stamp && stamp !== '-') normalized = normalized.split(stamp).join('');
  }
  return `html::${nairobiDay(now)}::${crypto.createHash('sha1').update(normalized).digest('hex')}`;
};

/** Renders a full HTML document (from documentPageHtml) to an A4 PDF buffer — cached by content. */
export const renderHtmlToPdf = (html, label = 'PDF') =>
  getOrBuildDocument(pdfContentKey(html), 'pdf', () => renderUncached(html, label));

const renderUncached = async (html, label = 'PDF') => {
  await acquireSlot();
  let page = null;
  try {
    page = await createPage();
    page.setDefaultNavigationTimeout(30_000);
    page.setDefaultTimeout(30_000);
    await page.setContent(html, { waitUntil: 'domcontentloaded' });
    const pdfBuffer = await withTimeout(
      page.pdf({
        format: 'A4',
        printBackground: true,
        margin: { top: '12mm', right: '12mm', bottom: '12mm', left: '12mm' },
      }),
      RENDER_TIMEOUT_MS,
      `${label} render timed out`
    );
    try { await page.close(); } catch { /* ignore */ }
    return Buffer.from(pdfBuffer);
  } catch (error) {
    await resetBrowser();
    throw error;
  } finally {
    releaseSlot();
  }
};
