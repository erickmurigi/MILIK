// Early-warning signals for load, per PM2 worker.
//
// - Event-loop delay: how long a ready callback waits before Node gets to it. When
//   this climbs, every request on the worker is slowing down — the first sign the
//   server is under pressure, before users notice.
// - Slow requests: anything over SLOW_REQUEST_MS is logged with its route, so the
//   endpoint that's struggling is named instead of guessed.
// - In-flight requests and memory.
// Exposed through /health (detail view) and logged as warnings when thresholds trip.
import { monitorEventLoopDelay } from "node:perf_hooks";
import { getPdfQueueStats } from "../services/browserService.js";

const SLOW_REQUEST_MS = Math.max(100, Number(process.env.SLOW_REQUEST_MS) || 2000);
const EVENT_LOOP_WARN_MS = Math.max(20, Number(process.env.EVENT_LOOP_WARN_MS) || 200);
const WINDOW_MS = 60_000;
const WORKER = process.env.NODE_APP_INSTANCE ?? "0";

const loop = monitorEventLoopDelay({ resolution: 20 });
loop.enable();

let inFlight = 0;
let current = { requests: 0, slow: 0, maxMs: 0 };
let lastWindow = { requests: 0, slow: 0, maxMs: 0, eventLoopP99Ms: 0, eventLoopMaxMs: 0 };

const nsToMs = (ns) => Math.round((Number(ns) || 0) / 1e6);

// Roll the one-minute window and warn when the loop was struggling.
const roller = setInterval(() => {
  const p99 = nsToMs(loop.percentile(99));
  const max = nsToMs(loop.max);
  lastWindow = { ...current, eventLoopP99Ms: p99, eventLoopMaxMs: max };
  current = { requests: 0, slow: 0, maxMs: 0 };
  loop.reset();
  if (p99 > EVENT_LOOP_WARN_MS) {
    console.warn(
      `[pressure] worker=${WORKER} event-loop p99=${p99}ms max=${max}ms over the last minute ` +
        `(${lastWindow.requests} requests, ${lastWindow.slow} slow, ${inFlight} in flight)`
    );
  }
}, WINDOW_MS);
roller.unref();

// Path only — query strings are never logged, they can carry names and phone numbers.
const routeLabel = (req) => (req.originalUrl || req.url || "").split("?")[0];

export const trackRequests = (req, res, next) => {
  const started = process.hrtime.bigint();
  inFlight++;
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    inFlight = Math.max(0, inFlight - 1);
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    current.requests++;
    if (ms > current.maxMs) current.maxMs = Math.round(ms);
    if (ms >= SLOW_REQUEST_MS) {
      current.slow++;
      console.warn(
        `[slow] worker=${WORKER} ${req.method} ${routeLabel(req)} ${Math.round(ms)}ms status=${res.statusCode}` +
          (res.writableFinished ? "" : " (client disconnected)")
      );
    }
  };
  res.once("finish", finish);
  res.once("close", finish);
  next();
};

export const getPressureSnapshot = () => {
  const mem = process.memoryUsage();
  return {
    worker: WORKER,
    pid: process.pid,
    uptimeSeconds: Math.round(process.uptime()),
    inFlight,
    eventLoop: {
      nowP99Ms: nsToMs(loop.percentile(99)),
      lastMinuteP99Ms: lastWindow.eventLoopP99Ms,
      lastMinuteMaxMs: lastWindow.eventLoopMaxMs,
      warnAtMs: EVENT_LOOP_WARN_MS,
    },
    requestsLastMinute: { total: lastWindow.requests, slow: lastWindow.slow, slowestMs: lastWindow.maxMs, slowAtMs: SLOW_REQUEST_MS },
    memoryMb: { rss: Math.round(mem.rss / 1048576), heapUsed: Math.round(mem.heapUsed / 1048576) },
    pdfQueue: getPdfQueueStats(),
  };
};
