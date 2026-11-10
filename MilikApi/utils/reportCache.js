// Short-lived cache for expensive read-only report endpoints.
//
// Reports (trial balance, aged analysis, sales dashboard…) recompute from scratch on
// every view, so refresh storms and several staff opening the same report multiply the
// heaviest work in the system. This reuses a result only when it is provably current:
//
//  - keyed per user + company + exact URL, so permission/field-officer scoping can never
//    leak one user's view to another;
//  - any successful write (POST/PUT/PATCH/DELETE) for a company drops that company's
//    cached reports on every PM2 worker at once (cacheBus), as does any company settings
//    change; a report computed while a write landed is never stored;
//  - REPORT_CACHE_TTL_MS (default 30s) caps staleness for writes that don't come through
//    HTTP (cron jobs, background jobs). Set it to 0 to switch caching off.
import { invalidate, onInvalidate } from "./cacheBus.js";
import { COMPANY_CACHE_TOPIC } from "../models/Company.js";

const TOPIC = "report-data";
const TTL_MS = Math.max(0, Number(process.env.REPORT_CACHE_TTL_MS ?? 30_000) || 0);
const MAX_ENTRIES = 500;

const entries = new Map(); // key -> { body, expires, business }
const versions = new Map(); // business -> write counter (guards in-flight computations)
let globalVersion = 0;

const clearBusiness = (business) => {
  if (business == null) {
    entries.clear();
    globalVersion++;
    return;
  }
  versions.set(business, (versions.get(business) || 0) + 1);
  for (const [key, entry] of entries) if (entry.business === business) entries.delete(key);
};
onInvalidate(TOPIC, clearBusiness);
onInvalidate(COMPANY_CACHE_TOPIC, clearBusiness);

const businessOf = (req) => {
  const raw = req.userCompany || req.get?.("x-active-company-id") || req.query?.business || req.query?.businessId;
  if (!raw) return null;
  return String(raw?._id ?? raw);
};
const versionOf = (business) => `${globalVersion}:${versions.get(business) || 0}`;

export const cacheReport = (req, res, next) => {
  if (TTL_MS === 0 || req.method !== "GET" || !req.user) return next();
  const userId = req.user.id || req.user._id;
  const business = businessOf(req);
  if (!userId || !business) return next();

  const key = `${userId}|${business}|${req.originalUrl}`;
  const hit = entries.get(key);
  if (hit && hit.expires > Date.now()) {
    res.set("X-Report-Cache", "hit");
    return res.status(200).json(hit.body);
  }
  if (hit) entries.delete(key);

  const startedAt = versionOf(business);
  const send = res.json.bind(res);
  res.json = (body) => {
    const ok = res.statusCode === 200 && body && body.success !== false;
    if (ok && versionOf(business) === startedAt) {
      if (entries.size >= MAX_ENTRIES) entries.delete(entries.keys().next().value);
      entries.set(key, { body, expires: Date.now() + TTL_MS, business });
    }
    return send(body);
  };
  next();
};

/** Mount once on /api: every successful write invalidates that company's cached reports. */
// Writes that never change report data: sessions/tokens, and Socket.IO's polling transport
// (which POSTs constantly and would otherwise wipe every cache several times a second).
const NON_DATA_WRITE = /^\/api\/(auth|landlord-portal\/auth|hr\/ess\/auth|push)(\/|$)/;

export const invalidateReportsOnWrite = (req, res, next) => {
  if (TTL_MS === 0 || req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return next();
  const path = (req.originalUrl || req.url || "").split("?")[0];
  if (!path.startsWith("/api/") || NON_DATA_WRITE.test(path)) return next();
  res.once("finish", () => {
    if (res.statusCode < 400) invalidate(TOPIC, businessOf(req));
  });
  next();
};
