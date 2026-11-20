// Shared Puppeteer browser — one instance for all PDF services.
// Uses a launch Promise so concurrent callers share the same init rather than polling.
// Keeps one pre-warmed page ready so the next PDF render skips newPage() latency.
import puppeteer from "puppeteer";

// Standard headless-Chromium flags for server-side PDF rendering: none of these change
// rendered output (no GPU compositing, extensions, translate UI, or audio are ever visible
// in a printed PDF) — they only cut the background work Chromium otherwise does by default,
// shaving time off both browser launch and each page's render.
const LAUNCH_ARGS = [
  "--no-sandbox",
  "--disable-setuid-sandbox",
  "--disable-dev-shm-usage",
  "--disable-gpu",
  "--disable-extensions",
  "--disable-default-apps",
  "--disable-background-networking",
  "--disable-background-timer-throttling",
  "--disable-backgrounding-occluded-windows",
  "--disable-renderer-backgrounding",
  "--disable-breakpad",
  "--disable-component-extensions-with-background-pages",
  "--disable-ipc-flooding-protection",
  "--disable-features=TranslateUI,BlinkGenPropertyTrees",
  "--force-color-profile=srgb",
  "--metrics-recording-only",
  "--mute-audio",
  "--no-first-run",
  "--no-default-browser-check",
];

let browser = null;
let launchPromise = null;
let warmPagePromise = null; // pre-warmed page for next render

const isBrowserUsable = (b) =>
  b != null && (typeof b.isConnected !== "function" || b.isConnected());

export const getBrowser = async () => {
  if (isBrowserUsable(browser)) return browser;
  if (launchPromise) return launchPromise;

  launchPromise = puppeteer
    .launch({ headless: true, args: LAUNCH_ARGS })
    .then((b) => {
      browser = b;
      launchPromise = null;
      b.on("disconnected", () => {
        browser = null;
        launchPromise = null;
        warmPagePromise = null;
        releaseAllLivePages(); // pages of a dead browser never emit "close"
      });
      return b;
    })
    .catch((err) => {
      launchPromise = null;
      throw err;
    });

  return launchPromise;
};

export const resetBrowser = async () => {
  warmPagePromise = null;
  const b = browser;
  browser = null;
  launchPromise = null;
  if (b) {
    try { await b.close(); } catch { /* ignore */ }
  }
  releaseAllLivePages();
};

const startWarmingPage = () => {
  if (warmPagePromise) return;
  warmPagePromise = getBrowser()
    .then((b) => openPage(b))
    .catch(() => null);
};

// ── Process-wide render cap ─────────────────────────────────────────────────
// Every PDF in the system goes through createPage(). Individual services have
// their own small limits, but those add up (and htmlToPdf had none), so a
// month-end print rush could open dozens of Chromium tabs per worker and
// exhaust server memory for everyone. This caps open pages per process; extra
// requests wait in line and give up with a 503 rather than piling up forever.
const MAX_OPEN_PAGES = Math.max(1, Number(process.env.PDF_MAX_CONCURRENT) || 3);
const MAX_WAIT_MS = Math.max(1000, Number(process.env.PDF_QUEUE_TIMEOUT_MS) || 60_000);
let openPages = 0;
const waiting = [];

const acquirePageSlot = () => {
  if (openPages < MAX_OPEN_PAGES) { openPages++; return Promise.resolve(); }
  return new Promise((resolve, reject) => {
    const entry = {
      grant: () => { clearTimeout(entry.timer); openPages++; resolve(); },
      timer: setTimeout(() => {
        const i = waiting.indexOf(entry);
        if (i !== -1) waiting.splice(i, 1);
        const err = new Error("Printing is busy right now. Please try again in a moment.");
        err.status = 503;
        reject(err);
      }, MAX_WAIT_MS),
    };
    waiting.push(entry);
  });
};

const releasePageSlot = () => {
  openPages = Math.max(0, openPages - 1);
  const next = waiting.shift();
  if (next) next.grant();
};

// Frees the slot exactly once, whether the caller closes the page or the
// browser dies underneath it.
const liveReleases = new Set();
const releaseAllLivePages = () => { for (const release of [...liveReleases]) release(); };

const bindSlotToPage = (page) => {
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    liveReleases.delete(release);
    releasePageSlot();
  };
  liveReleases.add(release);
  const originalClose = page.close.bind(page);
  page.close = async (...args) => { try { return await originalClose(...args); } finally { release(); } };
  page.once("close", release);
  return page;
};

export const getPdfQueueStats = () => ({ open: openPages, waiting: waiting.length, max: MAX_OPEN_PAGES });

// Starts the browser launching immediately at server boot instead of waiting for the first PDF
// request to pay that cold-start cost. Fire-and-forget: a failure here just means the first real
// request launches it the normal way, same as before this existed.
export const warmUp = () => { startWarmingPage(); };

const obtainPage = async () => {
  // Use the pre-warmed page if available — skips newPage() round-trip
  if (warmPagePromise) {
    const warm = warmPagePromise;
    warmPagePromise = null;
    try {
      const page = await warm;
      if (page && !page.isClosed()) {
        startWarmingPage();
        return page;
      }
    } catch { /* fall through to fresh page */ }
  }

  let b = await getBrowser();
  try {
    const page = await openPage(b);
    startWarmingPage();
    return page;
  } catch {
    await resetBrowser();
    b = await getBrowser();
    return openPage(b);
  }
};

export const createPage = async () => {
  await acquirePageSlot();
  try {
    return bindSlotToPage(await obtainPage());
  } catch (err) {
    releasePageSlot();
    throw err;
  }
};

async function openPage(b) {
  const page = await b.newPage();
  page.on("error", () => {});
  page.on("pageerror", () => {});
  return page;
}
