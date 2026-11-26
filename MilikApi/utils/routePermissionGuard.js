import Company from "../models/Company.js";
import { createError } from "./error.js";
import { serializeCompanyForClient } from "./companyModules.js";
import { hasCompanyActionPermission } from "./permissionControl.js";
import { getActiveCompanyIdFromRequest } from "../controllers/verifyToken.js";

const RULES = [
  { prefix: "/api/users", resource: "users", moduleKey: null },
  { prefix: "/api/roles", resource: "users", moduleKey: null },
  { prefix: "/api/companies", resource: "companies", moduleKey: null },
  { prefix: "/api/company-settings", resource: "companySettings", moduleKey: null },
  { prefix: "/api/chart-of-accounts", resource: "chartOfAccounts", moduleKey: "accounts" },
  { prefix: "/api/journals", resource: "journals", moduleKey: "accounts" },
  { prefix: "/api/financial-reports", resource: "financialReports", moduleKey: "accounts" },
  { prefix: "/api/payment-vouchers", resource: "paymentVouchers", moduleKey: "accounts" },
  { prefix: "/api/expense-requisitions", resource: "expenses", moduleKey: "accounts" },
  { prefix: "/api/landlord-standing-orders", resource: "standingOrders", moduleKey: "accounts" },
  { prefix: "/api/landlord-advancements", resource: "landlordAdvancements", moduleKey: "accounts" },
  { prefix: "/api/service-providers/creditors", resource: "creditorLedger", moduleKey: "accounts" },
  { prefix: "/api/service-providers", resource: "expenses", moduleKey: "accounts" },
  { prefix: "/api/ledger", resource: "ledger", moduleKey: "accounts" },
  { prefix: "/api/landlord-payments/post-commission", resource: "commissions", moduleKey: "propertyManagement", action: "process" },
  { prefix: "/api/landlord-payments", resource: "landlordPayments", moduleKey: "accounts" },
  { prefix: "/api/processed-statements", resource: "processedStatements", moduleKey: "accounts" },
  { prefix: "/api/statements", resource: "statements", moduleKey: "propertyManagement" },
  { prefix: "/api/properties", resource: "properties", moduleKey: "propertyManagement" },
  { prefix: "/api/units", resource: "units", moduleKey: "propertyManagement" },
  { prefix: "/api/tenants", resource: "tenants", moduleKey: "propertyManagement" },
  { prefix: "/api/tenant-invoices", resource: "tenantInvoices", moduleKey: "propertyManagement" },
  { prefix: "/api/rent-payments", resource: "receipts", moduleKey: "propertyManagement" },
  { prefix: "/api/landlord-receipts", resource: "landlordReceipts", moduleKey: "accounts" },
  { prefix: "/api/landlords", resource: "landlords", moduleKey: "propertyManagement" },
  { prefix: "/api/leases", resource: "leases", moduleKey: "propertyManagement" },
  { prefix: "/api/maintenances", resource: "maintenances", moduleKey: "propertyManagement" },
  { prefix: "/api/inspections", resource: "inspections", moduleKey: "propertyManagement" },
  { prefix: "/api/propertyexpenses", resource: "propertyExpenses", moduleKey: "propertyManagement" },
  { prefix: "/api/utilities", resource: "utilities", moduleKey: "propertyManagement" },
  { prefix: "/api/meter-readings", resource: "meterReadings", moduleKey: "propertyManagement" },
  { prefix: "/api/late-penalties", resource: "latePenalties", moduleKey: "propertyManagement" },
  { prefix: "/api/notifications", resource: "notifications", moduleKey: "propertyManagement" },
  { prefix: "/api/zones", resource: "zones", moduleKey: "propertyManagement" },
  { prefix: "/api/mpesa-collections", resource: "mpesaCollections", moduleKey: "propertyManagement" },
  { prefix: "/api/coop-collections", resource: "coopCollections", moduleKey: "propertyManagement" },
  { prefix: "/api/dashboard", resource: "dashboard", moduleKey: null },
  { prefix: "/api/petty-cash", resource: "pettyCash", moduleKey: "accounts" },
  { prefix: "/api/accounting-periods", resource: "accountingPeriods", moduleKey: "accounts" },
  { prefix: "/api/bank-reconciliation", resource: "bankReconciliation", moduleKey: "accounts" },
  { prefix: "/api/fixed-assets", resource: "fixedAssets", moduleKey: "accounts" },
  { prefix: "/api/budgets", resource: "budgets", moduleKey: "accounts" },
  { prefix: "/api/vat-remittance", resource: "taxRemittance", moduleKey: "accounts" },
  { prefix: "/api/wht-remittance", resource: "taxRemittance", moduleKey: "accounts" },
  { prefix: "/api/clients/contracts",    resource: "clientContracts",    moduleKey: "clients" },
  { prefix: "/api/clients/invoices",     resource: "clientInvoices",     moduleKey: "clients" },
  { prefix: "/api/clients/interactions", resource: "clientInteractions", moduleKey: "clients" },
  { prefix: "/api/clients",             resource: "clients",             moduleKey: "clients" },
  { prefix: "/api/printers", resource: "printers", moduleKey: null },
  // HR — resource keys mirror the frontend's own route guards exactly
  // (App.jsx Guard moduleKey="hr" resource="...") so a permission granted/denied
  // in Company Settings behaves identically on both sides. /api/hr/ess is
  // deliberately NOT listed here — see the exclusion in enforceRoutePermissions
  // below, since ESS employee sessions use a completely different auth model.
  { prefix: "/api/hr/employees",           resource: "hrEmployees",  moduleKey: "hr" },
  { prefix: "/api/hr/letters",             resource: "hrEmployees",  moduleKey: "hr" },
  { prefix: "/api/hr/attendance",          resource: "hrEmployees",  moduleKey: "hr" },
  { prefix: "/api/hr/emails",              resource: "hrEmployees",  moduleKey: "hr" },
  { prefix: "/api/hr/leave-types",         resource: "hrLeave",      moduleKey: "hr" },
  { prefix: "/api/hr/leave-applications",  resource: "hrLeave",      moduleKey: "hr" },
  { prefix: "/api/hr/leave-balances",      resource: "hrLeave",      moduleKey: "hr" },
  { prefix: "/api/hr/holidays",            resource: "hrLeave",      moduleKey: "hr" },
  { prefix: "/api/hr/payroll",             resource: "hrPayroll",    moduleKey: "hr" },
  { prefix: "/api/hr/pay-components",      resource: "hrPayroll",    moduleKey: "hr" },
  { prefix: "/api/hr/statutory-config",    resource: "hrStatutory",  moduleKey: "hr" },
  { prefix: "/api/hr/appraisal-cycles",    resource: "hrAppraisals", moduleKey: "hr" },
  { prefix: "/api/hr/appraisals",          resource: "hrAppraisals", moduleKey: "hr" },
  { prefix: "/api/hr/kpis",                resource: "hrAppraisals", moduleKey: "hr" },
  { prefix: "/api/hr/reports",             resource: "hrReports",    moduleKey: "hr" },
  { prefix: "/api/hr/departments",         resource: "hrSetup",      moduleKey: "hr" },
  { prefix: "/api/hr/designations",        resource: "hrSetup",      moduleKey: "hr" },
  { prefix: "/api/hr/signatories",         resource: "hrSetup",      moduleKey: "hr" },
  { prefix: "/api/hr/letter-templates",    resource: "hrSetup",      moduleKey: "hr" },
];

const PUBLIC_PREFIXES = ["/api/auth/login", "/api/auth/super-admin", "/api/trial"];

// Matched by substring rather than prefix — a dynamic :id segment sits between
// the shared /api/tenant-invoices prefix and the "take-on-balance" keyword, so
// a plain startsWith prefix can't isolate PUT /:id/take-on-balance from the
// rest of the tenantInvoices resource. Checked before the prefix-based RULES.
const CONTAINS_RULES = [
  { contains: "/take-on-balance", resource: "takeOnBalances", moduleKey: "propertyManagement" },
];

const resolveAction = (method = "GET", path = "") => {
  const lowerPath = String(path || "").toLowerCase();
  if (lowerPath.includes("/pdf") || lowerPath.includes("/excel")) return "export";
  // Read-only POSTs: previewing or rendering a document changes nothing.
  if (lowerPath.includes("/preview")) return "view";
  if (lowerPath.includes("/generate-document")) return "export";
  if (lowerPath.includes("/approve")) return "approve";
  if (lowerPath.includes("/send")) return "send";
  if (lowerPath.includes("/reverse")) return "reverse";
  if (lowerPath.includes("/unconfirm")) return "reverse";
  if (lowerPath.includes("/confirm")) return "process";
  if (lowerPath.includes("/finalize")) return "process";
  if (lowerPath.includes("/process")) return "process";
  if (lowerPath.includes("/post") || lowerPath.includes("post-commission")) return "process";
  // "/pay" and "/bill" are substrings of plain read paths too ("/payments",
  // "/billing", "/payroll", "/payslips" all contain "/pay") — a GET against one
  // of those was being upgraded from "view" to "process", requiring a
  // stronger permission just to read (found via /api/clients/invoices/:id/payments,
  // and reproduces today on the pre-existing GET /api/tenants/payments/:id too).
  // Restricting these two to non-GET keeps the intended behavior (POST .../pay
  // still resolves to "process") without misclassifying reads.
  if (method !== "GET" && lowerPath.includes("/pay")) return "process";
  if (method !== "GET" && lowerPath.includes("/bill")) return "process";
  if (lowerPath.includes("/toggle-lock")) return "update";
  if (lowerPath.includes("/reclassify")) return "update";
  if (lowerPath.includes("/revise")) return "update";
  if (lowerPath.includes("/validate")) return "view";
  if (lowerPath.includes("/bulk-import")) return "create";
  if (lowerPath.includes("/batch-delete")) return "delete";
  if (lowerPath.includes("/repair")) return "repair";
  if (lowerPath.includes("/void")) return "reverse";
  if (lowerPath.includes("/remit")) return "process";
  if (lowerPath.includes("/reopen")) return "reverse";
  if (lowerPath.includes("/close") || lowerPath.includes("-close")) return "close";
  if (lowerPath.includes("/lock")) return "lock";
  if (lowerPath.includes("/reactivate")) return "update";
  if (lowerPath.includes("/submit")) return "update";
  // "/review" must not catch "/reviews" (lease reviews is an unrelated, plural
  // resource) — endsWith keeps it scoped to the .../:id/review approval step.
  if (lowerPath.endsWith("/review")) return "approve";
  if (lowerPath.includes("/reject")) return "approve";
  if (lowerPath.includes("/dispose")) return "dispose";
  if (method !== "GET" && lowerPath.includes("/depreciation")) return "depreciate";
  // Checked before "/recover" — "/recoveries/.../cancel" contains "recover" as a
  // substring, so cancel must win first or a cancellation would be misread as "process".
  if (lowerPath.includes("/cancel")) return "reverse";
  if (lowerPath.includes("/recover")) return "process";
  if (lowerPath.includes("/run") || lowerPath.includes("-run")) return "process";

  if (method === "GET") return lowerPath.includes("/summary") || lowerPath.includes("/stats") ? "view" : "view";
  if (method === "POST") return "create";
  if (method === "PUT" || method === "PATCH") return "update";
  if (method === "DELETE") return "delete";
  return "view";
};

// Resolves via the same getActiveCompanyIdFromRequest the global enforceRequestedCompanyScope gate
// (which already ran, just before this middleware) uses — the client's asserted active-company
// header/body/query once canAccessCompanyId confirms this user may use it, else the JWT's own
// `company` claim. Using only `user.company` here (as before) checked a role/permission set against
// whichever company the JWT happened to still claim, even once the user had legitimately switched to
// a different one — a user with, say, setup rights in the new company but not the old one would get a
// false "Permission denied" for an action they're actually allowed.
const loadCompanyForRequest = async (req) => {
  const companyId = getActiveCompanyIdFromRequest(req);
  if (!companyId) return null;
  const company = await Company.findById(companyId).lean();
  return company ? serializeCompanyForClient(company, req.user) : null;
};

// Self-service: anyone may edit their own personal details (name, phone, password). The users route
// itself strips access fields (modules, permissions, rights, companies) from a self-edit by someone
// without the users.update right, so this cannot be used to grant yourself more access.
const isSelfProfileUpdate = (req, fullPath) => {
  const match = /^\/api\/users\/([a-f0-9]{24})\/?$/i.exec(fullPath);
  return Boolean(match) && req.method === "PUT" && String(req.user?.id || req.user?._id || "") === match[1];
};

export const enforceRoutePermissions = async (req, _res, next) => {
  try {
    // Mounted as app.use("/api", ...), so Express strips "/api" from req.path — rebuild the full path.
    // (Matching on req.path alone meant this guard never ran for any route until Nov 2026.)
    const fullPath = `${req.baseUrl || ""}${req.path || ""}`;
    if (!fullPath.startsWith("/api/")) return next();
    // Writes only for now: reads (GET/HEAD/OPTIONS) stay with each route's own checks until the
    // read-side mapping has been verified against real usage the way writes were (audit-log replay).
    if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
    if (PUBLIC_PREFIXES.some((prefix) => fullPath.startsWith(prefix))) return next();
    // ESS (Employee Self Service) and landlord-portal sessions are authenticated via
    // their own completely separate token shapes (role: "hrEmployee" / "landlordPortal",
    // no company/isSystemAdmin — see verifyESS in modules/hr/routes/essPortal.js and
    // verifyLandlordPortalToken in middleware/landlordPortalAuth.js) — not the staff
    // permission model this table enforces. Their own routes already gate access.
    if (
      fullPath.startsWith("/api/hr/ess") ||
      fullPath.startsWith("/api/landlord-portal") ||
      req.user?.role === "hrEmployee" ||
      req.user?.role === "landlordPortal"
    ) return next();
    if (!req.user) return next();
    if (req.user?.isSystemAdmin || req.user?.superAdminAccess) return next();
    if (isSelfProfileUpdate(req, fullPath)) return next();

    const lowerPathForRule = fullPath.toLowerCase();
    const rule =
      CONTAINS_RULES.find((item) => lowerPathForRule.includes(item.contains)) ||
      RULES.find((item) => fullPath.startsWith(item.prefix));
    if (!rule) return next();

    const company = await loadCompanyForRequest(req);
    // Read the action from the part AFTER the resource prefix — the prefix itself must never decide it
    // ("/api/payment-vouchers" contains "/pay", "/api/processed-statements" contains "/process").
    const subPath = rule.contains ? fullPath : fullPath.slice(rule.prefix.length);
    const action = rule.action || resolveAction(req.method, subPath);
    const allowed = hasCompanyActionPermission({
      user: req.user,
      company,
      moduleKey: rule.moduleKey,
      resource: rule.resource,
      action,
    });

    if (!allowed) {
      return next(createError(403, `Permission denied for ${rule.resource}.${action}`));
    }

    next();
  } catch (error) {
    next(error);
  }
};
