// Milik load test — find how many concurrent users the system holds, and what breaks first.
//
// Install k6 (https://k6.io/docs/get-started/installation/), then, against a STAGING copy
// (never production — this generates real load):
//
//   k6 run -e BASE_URL=https://staging.milikproperty.com -e TOKEN=<staff JWT> \
//          -e BUSINESS=<company id> -e MODULES=pms,accounts,carwash,sales \
//          MilikApi/loadtest/k6-milik.js
//
// TOKEN: log in as a normal staff user in the browser and copy the access token, so the
// test doesn't hammer the login endpoint (which is rate limited by design).
// MODULES: only the modules that company actually has, or you'll measure 403s.
// PEAK_USERS (default 200) sets the top of the ramp.
//
// Read the result: the stage where p95 latency or the error rate crosses the thresholds
// is your current ceiling. While it runs, watch the server:
//   curl -H "x-health-token: $HEALTH_TOKEN" https://staging.milikproperty.com/health
// (event-loop p99, slow requests, in-flight, memory, PDF queue) and `pm2 monit`.
import http from "k6/http";
import { check, group, sleep } from "k6";
import { Trend } from "k6/metrics";

const BASE = (__ENV.BASE_URL || "http://localhost:8800").replace(/\/+$/, "");
const BUSINESS = __ENV.BUSINESS;
const MODULES = new Set((__ENV.MODULES || "pms,accounts").split(",").map((m) => m.trim()));
const PEAK = Number(__ENV.PEAK_USERS || 200);

if (!__ENV.TOKEN || !BUSINESS) throw new Error("Set TOKEN and BUSINESS (see header comment).");

export const options = {
  // Ramp in steps so the report shows where things degrade, not just whether they did.
  stages: [
    { duration: "1m", target: Math.round(PEAK * 0.1) },
    { duration: "2m", target: Math.round(PEAK * 0.25) },
    { duration: "2m", target: Math.round(PEAK * 0.5) },
    { duration: "3m", target: PEAK },
    { duration: "2m", target: PEAK },
    { duration: "1m", target: 0 },
  ],
  thresholds: {
    http_req_failed: ["rate<0.01"],          // under 1% errors
    http_req_duration: ["p(95)<1500"],       // 95% of requests under 1.5s
    "list_ms": ["p(95)<1000"],
    "report_ms": ["p(95)<3000"],
  },
};

const listMs = new Trend("list_ms", true);
const reportMs = new Trend("report_ms", true);

const params = {
  headers: { Authorization: `Bearer ${__ENV.TOKEN}`, "x-active-company-id": BUSINESS },
  tags: {},
};
const q = (path) => `${BASE}${path}${path.includes("?") ? "&" : "?"}business=${BUSINESS}`;

const get = (name, path, trend) => {
  const res = http.get(q(path), { ...params, tags: { name } });
  check(res, { [`${name} 2xx`]: (r) => r.status >= 200 && r.status < 300 });
  trend.add(res.timings.duration);
  return res;
};

const today = new Date().toISOString().slice(0, 10);
const monthStart = `${today.slice(0, 8)}01`;

// What a typical staff member does in a session: open lists, page, search, open a report.
const journeys = [];
if (MODULES.has("pms")) {
  journeys.push(() => group("PMS", () => {
    get("tenants p1", "/api/tenants?page=1&limit=50", listMs);
    sleep(1);
    get("tenants search", "/api/tenants?page=1&limit=50&search=jo", listMs);
    get("units p1", "/api/units?page=1&limit=50", listMs);
    get("invoices p1", "/api/tenant-invoices?page=1&limit=50", listMs);
    sleep(1);
    get("receipts p1", "/api/rent-payments?page=1&limit=50", listMs);
    get("rental collection", `/api/financial-reports/rental-collection?startDate=${monthStart}&endDate=${today}`, reportMs);
  }));
}
if (MODULES.has("accounts")) {
  journeys.push(() => group("Accounts", () => {
    get("journals p1", "/api/journals?page=1&limit=50", listMs);
    sleep(1);
    get("trial balance", `/api/financial-reports/trial-balance?asOf=${today}`, reportMs);
    get("balance sheet", `/api/financial-reports/balance-sheet?asOf=${today}`, reportMs);
    get("ar aging", "/api/financial-reports/ar-aging", reportMs);
  }));
}
if (MODULES.has("carwash")) {
  journeys.push(() => group("CarWash", () => {
    get("jobs today", `/api/carwash/jobs?page=1&limit=50&from=${today}&to=${today}`, listMs);
    sleep(1);
    get("daily summary", `/api/carwash/reports/daily-summary?date=${today}`, reportMs);
  }));
}
if (MODULES.has("sales")) {
  journeys.push(() => group("Property Sales", () => {
    get("listings p1", "/api/sale/listings?page=1&limit=50", listMs);
    get("deals p1", "/api/sale/deals?page=1&limit=50", listMs);
    sleep(1);
    get("sales dashboard", "/api/sale/reports/dashboard", reportMs);
  }));
}

export default function () {
  journeys[Math.floor(Math.random() * journeys.length)]();
  sleep(2 + Math.random() * 3); // think time between actions
}
