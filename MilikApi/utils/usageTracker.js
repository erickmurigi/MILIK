// Counts who uses Milik, how much, and in which module — for System Administration → Analytics.
//
// Mounted once before the routes. When a response finishes (by then the route's verifyToken has set
// req.user) it adds one to an in-memory counter; every 60 seconds each worker writes its counters in
// one bulk upsert. A request never waits on this, and a user costs at most one write a minute.
//
// Not counted: signed-out requests, failed requests (4xx/5xx), Milik admins, and support view-as
// sessions — so support work never makes a client look busier than it is.
import mongoose from "mongoose";
import UsageDaily from "../models/UsageDaily.js";

const FLUSH_MS = 60 * 1000;
const MAX_KEYS = 5000; // flush early rather than grow without bound
const RETAIN_DAYS = 400; // ~13 months
const READ_METHODS = new Set(["GET", "HEAD"]);

// First matching /api/<segment> → module key (the Company.modules keys).
const MODULE_BY_SEGMENT = {
  sale: "propertySale",
  carwash: "carwash",
  hr: "hr",
  inventory: "inventory",
  pos: "pos",
  clients: "clients",
  legal: "legal",
  // Accounts
  "chart-of-accounts": "accounts", journals: "accounts", "financial-reports": "accounts", "payment-vouchers": "accounts",
  "expense-requisitions": "accounts", "landlord-standing-orders": "accounts", "landlord-advancements": "accounts",
  "service-providers": "accounts", ledger: "accounts", "landlord-payments": "accounts", "processed-statements": "accounts",
  "landlord-receipts": "accounts", "petty-cash": "accounts", "accounting-periods": "accounts", "bank-reconciliation": "accounts",
  "fixed-assets": "accounts", budgets: "accounts", "vat-remittance": "accounts", "wht-remittance": "accounts",
  "cost-centres": "accounts", "property-ledger": "accounts",
  // Property Management
  statements: "propertyManagement", properties: "propertyManagement", units: "propertyManagement", tenants: "propertyManagement",
  "tenant-invoices": "propertyManagement", "rent-payments": "propertyManagement", landlords: "propertyManagement",
  leases: "propertyManagement", maintenances: "propertyManagement", inspections: "propertyManagement",
  propertyexpenses: "propertyManagement", utilities: "propertyManagement", "meter-readings": "propertyManagement",
  "late-penalties": "propertyManagement", zones: "propertyManagement", "mpesa-collections": "propertyManagement",
  "coop-collections": "propertyManagement", "kcb-collections": "propertyManagement", pms: "propertyManagement",
  "rental-leads": "propertyManagement",
};

export const moduleForPath = (path = "") => {
  const segment = String(path).split("?")[0].split("/")[2] || "";
  return MODULE_BY_SEGMENT[segment] || "general";
};

// Africa/Nairobi is UTC+3 all year (no daylight saving)
export const nairobiDay = (ms = Date.now()) => new Date(ms + 3 * 60 * 60 * 1000).toISOString().slice(0, 10);

const isObjectId = (v) => typeof v === "string" && /^[a-f\d]{24}$/i.test(v);

// The company the request worked in: the active-company header when the user really has access to it.
const companyOf = (req) => {
  const user = req.user || {};
  const home = String(user.company?._id || user.company || "");
  const header = String(req.headers?.["x-company-id"] || req.headers?.["x-active-company-id"] || "");
  if (isObjectId(header) && header !== home) {
    const allowed = new Set([
      ...(user.accessibleCompanies || []).map(String),
      ...(user.companyAssignments || []).map((a) => String(a?.company || "")),
    ]);
    if (allowed.has(header)) return header;
  }
  return isObjectId(home) ? home : null;
};

let buffer = new Map();
let flushing = null;

export const recordUsage = ({ company, user, method, path, at = Date.now() }) => {
  if (!isObjectId(String(company)) || !isObjectId(String(user))) return;
  const day = nairobiDay(at);
  const key = `${company}|${user}|${day}`;
  let row = buffer.get(key);
  if (!row) {
    row = { company: String(company), user: String(user), day, requests: 0, actions: 0, modules: {}, firstAt: at, lastAt: at };
    buffer.set(key, row);
  }
  row.requests += 1;
  if (!READ_METHODS.has(method)) row.actions += 1;
  const mod = moduleForPath(path);
  row.modules[mod] = (row.modules[mod] || 0) + 1;
  row.lastAt = at;
  if (buffer.size >= MAX_KEYS) flushUsage();
};

export const flushUsage = async () => {
  if (flushing) return flushing;
  if (!buffer.size || mongoose.connection.readyState !== 1) return null;
  const rows = [...buffer.values()];
  buffer = new Map();
  flushing = UsageDaily.bulkWrite(
    rows.map((r) => ({
      updateOne: {
        filter: { company: r.company, user: r.user, day: r.day },
        update: {
          $inc: { requests: r.requests, actions: r.actions, ...Object.fromEntries(Object.entries(r.modules).map(([k, n]) => [`modules.${k}`, n])) },
          $min: { firstAt: new Date(r.firstAt) },
          $max: { lastAt: new Date(r.lastAt) },
          $setOnInsert: { expireAt: new Date(Date.parse(`${r.day}T00:00:00Z`) + RETAIN_DAYS * 86400000) },
        },
        upsert: true,
      },
    })),
    { ordered: false }
  )
    .catch((err) => console.error("[usage] flush failed:", err?.message || err))
    .finally(() => { flushing = null; });
  return flushing;
};

export const trackUsage = (req, res, next) => {
  res.once("finish", () => {
    try {
      const user = req.user;
      if (!user || res.statusCode >= 400) return;
      if (user.isSystemAdmin || user.superAdminAccess || user.viewAs) return;
      const path = String(req.originalUrl || req.url || "");
      if (!path.startsWith("/api/")) return;
      recordUsage({ company: companyOf(req), user: String(user.id || user._id || ""), method: req.method, path });
    } catch {
      // analytics must never affect a request
    }
  });
  next();
};

let timer = null;
export const startUsageFlusher = () => {
  if (timer) return;
  timer = setInterval(flushUsage, FLUSH_MS);
  timer.unref?.();
  // the last minute's counters are written by server.js's gracefulShutdown (flushUsage)
};

/** test helper */
export const resetUsageBuffer = () => { buffer = new Map(); };
