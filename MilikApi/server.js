import chartOfAccountsRoutes from "./routes/chartOfAccounts.js";
import { Server } from "socket.io";
import { setIO } from "./utils/socketManager.js";
import { liveChangesMiddleware } from "./utils/liveChanges.js";
import express from "express";
import path from "path";
import { fileURLToPath } from "url";
import fs from "fs";
import dotenv from "dotenv";
import helmet from "helmet";
import morgan from "morgan";
import rateLimit from "express-rate-limit";
import { RedisStore } from "rate-limit-redis";
import getRedisClient from "./utils/redisClient.js";
import { startJobWorkers, stopJobWorkers } from "./services/jobQueue.js";
import mongoose from "mongoose";
import dns from "node:dns";
import jwt from "jsonwebtoken";
import authRoutes from "./routes/auth.js";
import pushTokenRoutes from "./routes/pushToken.js";
import userRoutes from "./routes/user.js";
import roleRoutes from "./routes/roles.js";
import printerRoute from "./routes/printers.js";
import landlordRoutes from "./routes/propertyRoutes/landlords.js";
import unitRoutes from "./routes/propertyRoutes/units.js";
import tenantRoutes from "./routes/propertyRoutes/tenants.js";
import rentPaymentRoutes from "./routes/propertyRoutes/rentPayments.js";
import maintenanceRoutes from "./routes/propertyRoutes/maintenance.js";
import inspectionRoutes from "./routes/propertyRoutes/inspections.js";
import leaseRoutes from "./routes/propertyRoutes/leases.js";
import expensePropertyRoutes from "./routes/propertyRoutes/expensesProperties.js";
import ledgerDiagnosticsRoutes from "./routes/propertyRoutes/ledgerDiagnostics.js";
import landlordPaymentRoutes from "./routes/propertyRoutes/landlordPayments.js";
import statementRoutes from "./routes/propertyRoutes/statements.js";
import processedStatementsRoutes from "./routes/propertyRoutes/processedStatements.js";
import notificationRoutes from "./routes/propertyRoutes/notifications.js";
import utilityRoutes from "./routes/propertyRoutes/utilities.js";
import meterReadingRoutes from "./routes/propertyRoutes/meterReadings.js";
import latePenaltyRoutes from "./routes/propertyRoutes/latePenalties.js";
import communicationRoutes from "./routes/propertyRoutes/communications.js";
import DashboardRoutes from "./controllers/propertyController/dashboard.js";
import propertyRoutes from "./routes/propertyRoutes/properties.js";
import zoneRoutes from "./routes/propertyRoutes/zones.js";
import tenantInvoicesRoutes from "./routes/propertyRoutes/tenantInvoices.js";
import paymentVoucherRoutes from "./routes/propertyRoutes/paymentVouchers.js";
import http from "http";
import cors from "cors";
import compression from "compression";
import { getPressureSnapshot, trackRequests } from "./utils/pressureMonitor.js";
import os from "os";
import { cacheReport, invalidateReportsOnWrite } from "./utils/reportCache.js";
import { requestScopeMiddleware } from "./utils/requestScope.js";
import companyRoutes from "./routes/companies.js";
import trialRoutes from "./routes/trial.js";
import companySettingsRoutes from "./routes/companySettings.js";
import journalEntriesRoutes from "./routes/propertyRoutes/journalEntries.js";
import financialReportsRoutes from "./routes/propertyRoutes/financialReports.js";
import propertyLedgerRoutes from "./routes/propertyRoutes/propertyLedger.js";
import vatRemittanceRoutes from "./routes/propertyRoutes/taxRemittance.js";
import whtRemittanceRoutes from "./routes/propertyRoutes/whtRemittance.js";
import accountingPeriodsRoutes from "./routes/propertyRoutes/accountingPeriods.js";
import bankReconciliationRoutes from "./routes/propertyRoutes/bankReconciliation.js";
import fixedAssetsRoutes from "./routes/propertyRoutes/fixedAssets.js";
import budgetRoutes from "./routes/propertyRoutes/budgets.js";
import mpesaCollectionsRoutes from "./routes/propertyRoutes/mpesaCollections.js";
import pmsPublicCallbacksRoutes from "./routes/propertyRoutes/pmsPublicCallbacks.js";
import coopB2BRoutes          from "./routes/propertyRoutes/coopB2B.js";
import coopCollectionsRoutes  from "./routes/propertyRoutes/coopCollections.js";
import kcbIpnRoutes           from "./routes/propertyRoutes/kcbIpn.js";
import kcbCollectionsRoutes   from "./routes/propertyRoutes/kcbCollections.js";
import equityIpnRoutes          from "./routes/propertyRoutes/equityIpn.js";
import equityPaymentLinksRoutes from "./routes/propertyRoutes/equityPaymentLinks.js";
import expenseRequisitionRoutes from "./routes/propertyRoutes/expenseRequisitions.js";
import serviceProvidersRoutes from "./routes/propertyRoutes/serviceProviders.js";
import costCentresRoutes from "./routes/propertyRoutes/costCentres.js";
import landlordStandingOrdersRoutes from "./routes/propertyRoutes/landlordStandingOrders.js";
import landlordAdvancementsRoutes from "./routes/propertyRoutes/landlordAdvancements.js";
import landlordReceiptsRoutes from "./routes/propertyRoutes/landlordReceipts.js";
import pettyCashRoutes from "./routes/propertyRoutes/pettyCash.js";
import auditLogRoutes from "./routes/auditLogs.js";
import licenceRoutes from "./routes/licences.js";
import adminSecurityRoutes from "./routes/adminSecurity.js";
import viewAsRoutes from "./routes/viewAs.js";
import platformHealthRoutes from "./routes/platformHealth.js";
import { blockViewAsWrites } from "./utils/viewAsGuard.js";
import { startWorkerHeartbeat, trackJob } from "./utils/jobHealth.js";
import { trackUsage, startUsageFlusher, flushUsage } from "./utils/usageTracker.js";
import usageAnalyticsRoutes from "./routes/usageAnalytics.js";
import { syncTrialRequestsToLeads } from "./services/trialLeadService.js";
import { refreshLicences, licenceRecheckOnWrite } from "./services/licenceService.js";
import statementAllocationsRoutes from "./routes/adminRoutes/statementAllocations.js";
import invLocationRoutes      from "./modules/inventory/routes/locations.js";
import invCategoryRoutes      from "./modules/inventory/routes/categories.js";
import invProductRoutes       from "./modules/inventory/routes/products.js";
import invSupplierRoutes      from "./modules/inventory/routes/suppliers.js";
import invStockMovementRoutes from "./modules/inventory/routes/stockMovements.js";
import invStockTransferRoutes from "./modules/inventory/routes/stockTransfers.js";
import invStockTakeRoutes     from "./modules/inventory/routes/stockTakes.js";
import invPurchaseOrderRoutes from "./modules/inventory/routes/purchaseOrders.js";
import posSessionRoutes       from "./modules/inventory/routes/posSessions.js";
import posSaleRoutes          from "./modules/inventory/routes/posSales.js";
import posReturnRoutes from "./modules/inventory/routes/posReturns.js";
import posPinRoutes from "./modules/inventory/routes/posPins.js";
import invTillRoutes          from "./modules/inventory/routes/tills.js";
import posTillMovementRoutes  from "./modules/inventory/routes/tillMovements.js";
import posMpesaRoutes        from "./modules/inventory/routes/posMpesa.js";
import posPayCallbackRoutes  from "./modules/inventory/routes/posPayCallbacks.js";
import invTaxGroupRoutes      from "./modules/inventory/routes/taxGroups.js";
import invUnitRoutes          from "./modules/inventory/routes/units.js";
import invCostTypeRoutes      from "./modules/inventory/routes/costTypes.js";
import invPaymentMethodRoutes from "./modules/inventory/routes/paymentMethods.js";
import invPOSSettingsRoutes      from "./modules/inventory/routes/posSettings.js";
import invSupplierPaymentRoutes  from "./modules/inventory/routes/supplierPayments.js";
import invCreditCustomerRoutes   from "./modules/inventory/routes/creditCustomers.js";
import invTillShortageRoutes     from "./modules/inventory/routes/tillShortages.js";
import invDashboardRoutes       from "./modules/inventory/routes/dashboard.js";
import carWashServiceRoutes from "./modules/carwash/routes/services.js";
import carWashJobRoutes from "./modules/carwash/routes/jobs.js";
import carWashPaymentRoutes from "./modules/carwash/routes/payments.js";
import carWashDepositRoutes from "./modules/carwash/routes/deposits.js";
import carWashExpenseRoutes from "./modules/carwash/routes/expenses.js";
import carWashStaffRoutes from "./modules/carwash/routes/staff.js";
import carWashReportRoutes from "./modules/carwash/routes/reports.js";
import carWashCommissionRoutes from "./modules/carwash/routes/commissions.js";
import carWashLoyaltyRoutes from "./modules/carwash/routes/loyalty.js";
import carWashMpesaRoutes from "./modules/carwash/routes/mpesa.js";
import carWashPayCallbackRoutes from "./modules/carwash/routes/mpesaPublicCallbacks.js";
import carWashBranchRoutes from "./modules/carwash/routes/branches.js";
import carWashCreditAccountRoutes from "./modules/carwash/routes/creditAccounts.js";
import carWashSettingsRoutes from "./modules/carwash/routes/settings.js";
import carWashDisplayRoutes from "./modules/carwash/routes/display.js";
import carWashCreditsRoutes from "./modules/carwash/routes/credits.js";
import { processDueBilling } from "./modules/carwash/controllers/creditAccountsController.js";
import { processAutoRentInvoices } from "./services/autoRentInvoicingService.js";
import { processScheduledMeterBills } from "./services/scheduledMeterBillingService.js";
import { applyDueRentReviews } from "./services/rentEscalationService.js";
import { createPage } from "./services/browserService.js";
import { processRenewalReminders } from "./modules/clients/services/renewalReminderService.js";
import { processLeaseExpiryPushReminders } from "./services/leaseExpiryPushService.js";
import { processLowStockPushDigest } from "./modules/inventory/services/lowStockPushService.js";
import hrDepartmentRoutes from "./modules/hr/routes/departments.js";
import hrDesignationRoutes from "./modules/hr/routes/designations.js";
import hrEmployeeRoutes from "./modules/hr/routes/employees.js";
import hrLeaveTypeRoutes from "./modules/hr/routes/leaveTypes.js";
import hrHolidayRoutes from "./modules/hr/routes/holidays.js";
import hrLeaveApplicationRoutes from "./modules/hr/routes/leaveApplications.js";
import hrPayrollRoutes from "./modules/hr/routes/payroll.js";
import hrReportRoutes from "./modules/hr/routes/reports.js";
import hrLeaveBalanceRoutes from "./modules/hr/routes/leaveBalances.js";
import hrStatutoryRoutes from "./modules/hr/routes/statutory.js";
import hrKpiRoutes from "./modules/hr/routes/kpis.js";
import hrAppraisalCycleRoutes from "./modules/hr/routes/appraisalCycles.js";
import hrAppraisalRoutes from "./modules/hr/routes/appraisals.js";
import hrLetterRoutes         from "./modules/hr/routes/letters.js";
import hrSignatoryRoutes      from "./modules/hr/routes/signatories.js";
import hrLetterTemplateRoutes from "./modules/hr/routes/letterTemplates.js";
import hrPayComponentRoutes   from "./modules/hr/routes/payComponents.js";
import hrEmailRoutes          from "./modules/hr/routes/hrEmails.js";
import hrAttendanceRoutes      from "./modules/hr/routes/attendance.js";
import hrEssAuthRoutes        from "./modules/hr/routes/essAuth.js";
import hrEssPortalRoutes      from "./modules/hr/routes/essPortal.js";
import landlordPortalAuthRoutes from "./routes/landlordPortalAuth.js";
import landlordPortalRoutes     from "./routes/landlordPortal.js";
import saleListingRoutes from "./modules/propertySale/routes/listings.js";
import saleProjectRoutes from "./modules/propertySale/routes/projects.js";
import saleBuyerRoutes from "./modules/propertySale/routes/buyers.js";
import saleAgentRoutes from "./modules/propertySale/routes/agents.js";
import saleOfferRoutes from "./modules/propertySale/routes/offers.js";
import saleDealRoutes from "./modules/propertySale/routes/deals.js";
import salePaymentRoutes from "./modules/propertySale/routes/payments.js";
import saleInvoiceRoutes from "./modules/propertySale/routes/invoices.js";
import saleCommissionRoutes from "./modules/propertySale/routes/commissions.js";
import saleOwnerCommissionRoutes from "./modules/propertySale/routes/ownerCommissions.js";
import saleCommissionReceiptRoutes from "./modules/propertySale/routes/commissionReceipts.js";
import saleReportRoutes     from "./modules/propertySale/routes/reports.js";
import saleLeadRoutes       from "./modules/propertySale/routes/leads.js";
import saleActivityRoutes   from "./modules/propertySale/routes/activities.js";
import saleScheduleRoutes   from "./modules/propertySale/routes/schedule.js";
import saleSettingsRoutes   from "./modules/propertySale/routes/settings.js";
import saleOwnerRoutes      from "./modules/propertySale/routes/owners.js";
import saleOwnerStatementRoutes from "./modules/propertySale/routes/ownerStatements.js";
import saleBuyerStatementRoutes from "./modules/propertySale/routes/buyerStatements.js";
import saleOwnerPayoutRoutes    from "./modules/propertySale/routes/ownerPayouts.js";
import saleAdvocateRoutes      from "./modules/propertySale/routes/advocates.js";
import saleAdvocateRemittanceRoutes from "./modules/propertySale/routes/advocateRemittances.js";
import saleRechargeRemittanceRoutes from "./modules/propertySale/routes/rechargeRemittances.js";
import saleAgencyCommissionPayoutRoutes from "./modules/propertySale/routes/agencyCommissionPayouts.js";
import clientRoutes         from "./modules/clients/routes/clients.js";
import clientContractRoutes from "./modules/clients/routes/contracts.js";
import clientInvoiceRoutes  from "./modules/clients/routes/invoices.js";
import clientInteractionRoutes from "./modules/clients/routes/interactions.js";
import clientCreditNoteRoutes from "./modules/clients/routes/creditNotes.js";
import clientBillingRoutes  from "./modules/clients/routes/billing.js";
import clientRevenueRoutes  from "./modules/clients/routes/revenue.js";
import clientQuoteRoutes    from "./modules/clients/routes/quotes.js";
import clientReceiptRoutes  from "./modules/clients/routes/receipts.js";
import clientCollectionRoutes from "./modules/clients/routes/collections.js";
import clientReportRoutes   from "./modules/clients/routes/reports.js";
import clientEtimsRoutes    from "./modules/clients/routes/etims.js";
import clientPortalRoutes   from "./modules/clients/routes/portal.js";
import legalSettingsRoutes  from "./modules/legal/routes/settings.js";
import legalMatterRoutes    from "./modules/legal/routes/matters.js";
import legalConflictRoutes  from "./modules/legal/routes/conflicts.js";
import publicListingsRoute  from "./routes/publicListings.js";
import rentalListingLeadsRoute from "./routes/rentalListingLeads.js";
import cookieParser from "cookie-parser";
import mongoSanitize from "mongo-sanitize";
import hpp from "hpp";
import {
  canAccessCompanyId,
  enforceRequestedCompanyScope,
  tryAttachUserFromToken,
  verifyToken,
} from "./controllers/verifyToken.js";
import { enforceRoutePermissions } from "./utils/routePermissionGuard.js";
import { warmBlacklistCache, isBlacklistedAsync } from "./utils/tokenBlacklist.js";
import { extractAuthTokenFromCookieHeader } from "./utils/authCookie.js";
import { syncCriticalIndexes } from "./utils/indexMaintenance.js";

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const UPLOADS_ROOT = path.join(__dirname, "uploads");
fs.mkdirSync(path.join(UPLOADS_ROOT, "leases"), { recursive: true });

const app = express();
const server = http.createServer(app);
const isProduction = process.env.NODE_ENV === "production";
// Company/branch logo uploads ship as a base64 data URL inside the JSON body (see
// AddCompanyWizard.jsx's LOGO_MAX_BYTES). A 1MB image becomes ~1.37MB once base64-encoded,
// so the limit needs real headroom above the UI's own advertised "max 1 MB" or every upload
// at the top of that range 413s.
const JSON_BODY_LIMIT = process.env.JSON_BODY_LIMIT || "3mb";

mongoose.set("strictQuery", true);
app.disable("x-powered-by");
app.set("trust proxy", resolveTrustProxySetting());
app.set("etag", "strong");

const cacheShortLived = (req, res, next) => {
  if (req.method === "GET") {
    res.set("Cache-Control", "private, no-cache");
  }
  next();
};

if (!process.env.MONGO_URL) {
  console.error("Missing MONGO_URL in environment variables.");
  process.exit(1);
}

// JWT_SECRET was previously only checked lazily inside getJWTSecret(), which
// meant a deploy missing it would boot successfully and only fail the first
// time someone tried to log in or hit an authenticated route — surfacing as a
// confusing 500 in production instead of a clear boot-time failure.
if (!process.env.JWT_SECRET) {
  console.error("Missing JWT_SECRET in environment variables.");
  process.exit(1);
}

const PUBLIC_DNS_RESOLVERS = ["1.1.1.1", "8.8.8.8"];
const DEFAULT_DEV_ALLOWED_ORIGINS = ["http://localhost:5173"];

function parseEnvList(value) {
  return String(value || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function env(name, fallback = "") {
  return String(process.env[name] || fallback).trim();
}

function normalizeBoolean(value, fallback = false) {
  if (typeof value === "boolean") return value;

  const normalized = String(value || "")
    .trim()
    .toLowerCase();

  if (["true", "1", "yes", "on"].includes(normalized)) return true;
  if (["false", "0", "no", "off"].includes(normalized)) return false;

  return fallback;
}

function normalizeOrigin(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";

  try {
    return new URL(raw).origin;
  } catch (_error) {
    return "";
  }
}

function resolveAllowedOrigins() {
  const configuredOrigins = [
    ...parseEnvList(process.env.ALLOWED_ORIGINS),
    env("FRONTEND_URL"),
    env("CLIENT_URL"),
    env("CLIENT_BASE_URL"),
    env("APP_BASE_URL"),
    env("PUBLIC_BASE_URL"),
  ]
    .map(normalizeOrigin)
    .filter(Boolean);

  const defaults = isProduction ? [] : DEFAULT_DEV_ALLOWED_ORIGINS;
  return [...new Set([...defaults, ...configuredOrigins])];
}

function usesSrvMongoUrl(url) {
  return typeof url === "string" && url.startsWith("mongodb+srv://");
}

function isMongoSrvDnsError(error) {
  if (!error) return false;

  const message = `${error.message || ""} ${error.cause?.message || ""}`;

  return (
    error.code === "ECONNREFUSED" &&
    (error.syscall === "querySrv" || /querySrv/i.test(message) || /_mongodb\._tcp/i.test(message))
  );
}

function configureMongoDnsResolvers() {
  if (!usesSrvMongoUrl(process.env.MONGO_URL)) return;

  try {
    if (typeof dns.setDefaultResultOrder === "function") {
      dns.setDefaultResultOrder("ipv4first");
    }
  } catch (error) {
    console.warn("Unable to set DNS default result order:", error.message);
  }

  const envResolvers = parseEnvList(process.env.MONGO_DNS_SERVERS);
  if (!envResolvers.length) {
    // Use system DNS — don't override. ipv4first (above) is sufficient in most environments.
    console.log("MongoDB DNS: using system resolvers (ipv4first)");
    return;
  }

  try {
    dns.setServers(envResolvers);
    console.log("MongoDB SRV DNS resolvers:", dns.getServers().join(", "));
  } catch (error) {
    console.warn("Unable to override DNS servers for MongoDB SRV lookups:", error.message);
  }
}

configureMongoDnsResolvers();

const allowedOrigins = resolveAllowedOrigins();
const allowLocalhostOrigins = !isProduction || normalizeBoolean(env("ALLOW_LOCALHOST_ORIGINS"), false);

function isAllowedLocalhostOrigin(origin) {
  return /^http:\/\/localhost:\d+$/.test(origin);
}

function isAllowedOrigin(origin) {
  // Null origin = same-origin browser request or server-to-server call.
  // In production allow it only when not a credentialed cross-site request;
  // browsers always send Origin for cross-site requests, so null here is safe.
  if (!origin) return !isProduction;
  if (allowedOrigins.includes(origin)) return true;
  if (allowLocalhostOrigins && isAllowedLocalhostOrigin(origin)) return true;
  return false;
}

function resolveTrustProxySetting() {
  const raw = env("TRUST_PROXY");
  if (!raw) {
    return isProduction ? 1 : false;
  }

  const normalized = raw.toLowerCase();
  if (["true", "1", "yes", "on"].includes(normalized)) return 1;
  if (["false", "0", "no", "off"].includes(normalized)) return false;
  if (/^\d+$/.test(raw)) return Number(raw);
  return raw;
}

function getJWTSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error("JWT_SECRET environment variable is required");
  }
  return secret;
}

app.use(express.json({ limit: JSON_BODY_LIMIT }));
app.use(express.urlencoded({ extended: true, limit: JSON_BODY_LIMIT }));
app.use(hpp());
app.use((req, _res, next) => {
  req.body = mongoSanitize(req.body);
  req.params = mongoSanitize(req.params);
  req.query = mongoSanitize(req.query);
  next();
});
app.use(
  cors({
    origin(origin, callback) {
      if (!origin) return callback(null, true);

      if (isAllowedOrigin(origin)) {
        return callback(null, true);
      }

      return callback(
        new Error(
          `The CORS policy for this site does not allow access from the specified Origin: ${origin}`
        ),
        false
      );
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS", "PATCH"],
    allowedHeaders: ["Content-Type", "Authorization", "X-Requested-With", "Accept", "Origin"],
    // lets the browser read a download's file name (statement Excel/PDF exports)
    exposedHeaders: ["Content-Disposition"],
    maxAge: 86400,
  })
);

const io = new Server(server, {
  cors: {
    origin: (origin, callback) => {
      if (!origin) return callback(null, true);
      if (isAllowedOrigin(origin)) return callback(null, true);
      return callback(new Error(`Socket.IO CORS blocked origin: ${origin}`));
    },
    methods: ["GET", "POST", "PUT", "DELETE", "PATCH"],
    credentials: true,
  },
});

io.use(async (socket, next) => {
  // A rejection here is what produces the client's "/socket.io/...?transport=polling" 400 — Engine.IO's
  // standard response when connection middleware calls next(err). Previously silent, so a rejected
  // reconnect storm left no trace to investigate after the fact; logged now (reason + remote address,
  // never the token itself) so a recurrence is diagnosable instead of just a wall of client-side 400s.
  const logReject = (reason) => {
    console.warn(`[Socket.IO] Connection rejected (${reason}) — ip=${socket.handshake?.address || "unknown"} origin=${socket.handshake?.headers?.origin || "unknown"}`);
  };
  try {
    // Prefer explicit auth.token (future clients), fall back to the HttpOnly cookie
    // that browsers send automatically with WebSocket upgrade requests.
    const token =
      socket.handshake?.auth?.token ||
      extractAuthTokenFromCookieHeader(socket.handshake?.headers?.cookie || "");
    if (!token) {
      logReject("no token");
      return next(new Error("Authentication required for websocket connection"));
    }
    const payload = jwt.verify(token, getJWTSecret(), { issuer: "milik-api", audience: "milik-client", algorithms: ["HS256"] });
    if (await isBlacklistedAsync(token)) {
      logReject("session revoked");
      return next(new Error("Session has been revoked"));
    }
    socket.data.user = payload;
    return next();
  } catch (error) {
    logReject(error?.name || "invalid token");
    return next(new Error("Invalid websocket token"));
  }
});

io.on("connection", (socket) => {
  const user = socket.data?.user || {};
  const companyId = user?.company ? String(user.company) : null;
  const userId = user?.id ? String(user.id) : null;

  if (!isProduction) {
    console.log("User connected:", socket.id);
  }

  if (companyId) {
    socket.join(`company-${companyId}`);
  }

  if (userId) {
    socket.join(`user-${userId}`);
  }

  socket.on("joinCompany", (data) => {
    const requestedCompanyId = data?.companyId ? String(data.companyId) : null;
    const requestedUserId = data?.userId ? String(data.userId) : null;

    if (requestedCompanyId && canAccessCompanyId(user, requestedCompanyId)) {
      socket.join(`company-${requestedCompanyId}`);
    }

    if (requestedUserId && requestedUserId === userId) {
      socket.join(`user-${requestedUserId}`);
    }
  });

  socket.on("disconnect", () => {
    if (!isProduction) {
      console.log("User disconnected:", socket.id);
    }
  });
});

setIO(io);

app.use(trackRequests);
// First, so payment callbacks mounted before the auth gate also invalidate cached reports.
app.use(invalidateReportsOnWrite);
app.use(compression());
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", "data:", "https:"],
        connectSrc: ["'self'"],
        fontSrc: ["'self'", "https://fonts.gstatic.com"],
        objectSrc: ["'none'"],
        frameSrc: ["'none'"],
        upgradeInsecureRequests: isProduction ? [] : null,
      },
    },
    crossOriginEmbedderPolicy: false,
  })
);
app.use(morgan(isProduction ? "combined" : "common"));

const buildStore = (prefix) => {
  const redis = getRedisClient();
  if (!redis) return undefined;
  return new RedisStore({
    sendCommand: (...args) => redis.call(...args),
    prefix: `rl:${prefix}:`,
  });
};


const trialLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: {
    success: false,
    message: "Too many requests, please try again later",
  },
  standardHeaders: true,
  legacyHeaders: false,
  store: buildStore("trial"),
});

const generalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 1000,
  message: {
    success: false,
    message: "Too many requests, please try again later",
  },
  standardHeaders: true,
  legacyHeaders: false,
  store: buildStore("general"),
});

// Dedicated limiter for company creation — tighter than the general limiter
// because each company creation triggers heavy seeding (CoA, workspace init).
const companyCreationLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: {
    success: false,
    message: "Too many company creation requests from this IP, please try again later",
  },
  standardHeaders: true,
  legacyHeaders: false,
  store: buildStore("company_create"),
});

const publicListingsLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 120,
  message: { success: false, message: "Too many requests, please try again later" },
  standardHeaders: true,
  legacyHeaders: false,
  store: buildStore("pub_listings"),
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  message: { success: false, message: "Too many login attempts, please try again in 15 minutes." },
  standardHeaders: true,
  legacyHeaders: false,
  store: buildStore("auth"),
  skipSuccessfulRequests: true,
});

const landlordPortalAuthLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  message: { success: false, message: "Too many login attempts, please try again in 15 minutes." },
  standardHeaders: true,
  legacyHeaders: false,
  store: buildStore("landlord_portal_auth"),
  skipSuccessfulRequests: true,
});

// Till PIN checks: wrong PINs per company + IP (a PIN is only 4-6 digits, so guessing must be slow).
// Per-person lockouts are in services/posPins.js; this catches guessing across everyone's PINs.
const posPinLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: { success: false, message: "Too many wrong PINs. Wait 15 minutes and try again." },
  standardHeaders: true,
  legacyHeaders: false,
  store: buildStore("pos_pin"),
  skipSuccessfulRequests: true,
  keyGenerator: (req) => `${req.ip}|${req.headers["x-active-company-id"] || req.headers["x-company-id"] || ""}`,
});

app.use(generalLimiter);
app.use(cookieParser());
// support view-as sessions are read-only on every route
app.use(blockViewAsWrites);
// who uses what (System Admin → Analytics); counts only, written in 60s batches
app.use(trackUsage);
startUsageFlusher();
// lets deep service code (the ledger period check) see who the request is for
app.use(requestScopeMiddleware);

app.get("/health", (req, res) => {
  const mongoReady = mongoose.connection.readyState === 1;
  const payload = {
    success: mongoReady,
    status: mongoReady ? "ok" : "degraded",
    message: mongoReady ? "MILIK API is running" : "MILIK API is running with degraded database connectivity",
    timestamp: new Date().toISOString(),
  };

  if (!isProduction) {
    payload.environment = process.env.NODE_ENV || "development";
    payload.version = "1.0.0";
    payload.mongoState = mongoose.connection.readyState;
    payload.allowedOrigins = allowedOrigins;
  }

  // Load/pressure detail for whoever runs the server: send `x-health-token: <HEALTH_TOKEN>`.
  // Never shown to the public. Each call reports the worker that answered it.
  const healthToken = process.env.HEALTH_TOKEN;
  if (!isProduction || (healthToken && req.get("x-health-token") === healthToken)) {
    payload.pressure = getPressureSnapshot();
  }

  res.status(mongoReady ? 200 : 503).json(payload);
});

app.get("/api", (req, res) => {
  res.status(200).json({
    success: true,
    name: "MILIK Property Management API",
    version: "1.0.0",
    description: "RESTful API for property, tenant, and landlord management",
    endpoints: {
      auth: "/api/auth",
      users: "/api/users",
      companies: "/api/companies",
      properties: "/api/properties",
      units: "/api/units",
      tenants: "/api/tenants",
      landlords: "/api/landlords",
      leases: "/api/leases",
      rentPayments: "/api/rent-payments",
      landlordReceipts: "/api/landlord-receipts",
      mpesaCollections: "/api/mpesa-collections",
      maintenance: "/api/maintenances",
      inspections: "/api/inspections",
      expenses: "/api/propertyexpenses",
      utilities: "/api/utilities",
      meterReadings: "/api/meter-readings",
      paymentVouchers: "/api/payment-vouchers",
      notifications: "/api/notifications",
      dashboard: "/api/dashboard",
      rentalLeads: "/api/rental-leads",
      tenantInvoices: "/api/tenant-invoices",
      communications: "/api/communications",
      carwashServices: "/api/carwash/services",
      carwashJobs: "/api/carwash/jobs",
      carwashPayments: "/api/carwash/payments",
      carwashExpenses: "/api/carwash/expenses",
      carwashStaff: "/api/carwash/staff",
      carwashReports: "/api/carwash/reports/daily-summary",
      documentation: "https://github.com/erickmurigi/MilikApi/blob/main/README.md",
    },
  });
});

// Authenticated file serving — requires a valid, non-revoked session.
app.use("/uploads", verifyToken, express.static(UPLOADS_ROOT));

// after any successful save, the company's other open screens are told to refresh (utils/liveChanges.js)
app.use(liveChangesMiddleware);

app.use("/api/auth", authRoutes);
app.use("/api/push", pushTokenRoutes);
app.use("/api/trial", trialLimiter, trialRoutes);
app.use("/api/public/listings", publicListingsLimiter, publicListingsRoute);
app.use("/api/rental-leads", rentalListingLeadsRoute);
app.use("/api/coop-b2b",       coopB2BRoutes);
app.use("/api/kcb-ipn",        kcbIpnRoutes);
app.use("/api/equity-ipn",     equityIpnRoutes);
app.use("/api/pms/pay",        pmsPublicCallbacksRoutes);
app.use("/api", tryAttachUserFromToken, enforceRequestedCompanyScope, enforceRoutePermissions);
app.use("/api/chart-of-accounts", chartOfAccountsRoutes);
app.use("/api/users", userRoutes);
app.use("/api/roles", roleRoutes);
app.use("/api/printers", printerRoute);
app.use("/api/landlords", cacheShortLived, landlordRoutes);
app.use("/api/properties", cacheShortLived, propertyRoutes);
app.use("/api/zones",      cacheShortLived, zoneRoutes);
app.use("/api/utilities", utilityRoutes);
app.use("/api/meter-readings", meterReadingRoutes);
app.use("/api/late-penalties", latePenaltyRoutes);
app.use("/api/units", cacheShortLived, unitRoutes);
app.use("/api/tenants", tenantRoutes);
app.use("/api/rent-payments", rentPaymentRoutes);
app.use("/api/mpesa-collections", mpesaCollectionsRoutes);
app.use("/api/coop-collections",  coopCollectionsRoutes);
app.use("/api/kcb-collections",   kcbCollectionsRoutes);
app.use("/api/equity-payment-links", equityPaymentLinksRoutes);
app.use("/api/expense-requisitions", expenseRequisitionRoutes);
app.use("/api/service-providers", cacheReport, serviceProvidersRoutes);
app.use("/api/cost-centres", costCentresRoutes);
app.use("/api/landlord-receipts", landlordReceiptsRoutes);
app.use("/api/landlord-standing-orders", landlordStandingOrdersRoutes);
app.use("/api/landlord-advancements", landlordAdvancementsRoutes);
app.use("/api/maintenances", maintenanceRoutes);
app.use("/api/inspections", inspectionRoutes);
app.use("/api/leases", leaseRoutes);
app.use("/api/propertyexpenses", expensePropertyRoutes);
app.use("/api/payment-vouchers", paymentVoucherRoutes);
app.use("/api/ledger", ledgerDiagnosticsRoutes);
app.use("/api/landlord-payments", landlordPaymentRoutes);
app.use("/api/statements", statementRoutes);
app.use("/api/processed-statements", processedStatementsRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/tenant-invoices", tenantInvoicesRoutes);
app.use("/api/communications", communicationRoutes);
app.use("/api/dashboard", DashboardRoutes);
app.post("/api/companies", companyCreationLimiter);
app.use("/api/companies", companyRoutes);
app.use("/api/company-settings", cacheShortLived, companySettingsRoutes);
app.use("/api/journals", journalEntriesRoutes);
app.use("/api/financial-reports", cacheReport, financialReportsRoutes);
app.use("/api/property-ledger",   cacheReport, propertyLedgerRoutes);
app.use("/api/vat-remittance", cacheReport, vatRemittanceRoutes);
app.use("/api/wht-remittance", cacheReport, whtRemittanceRoutes);
app.use("/api/accounting-periods", accountingPeriodsRoutes);
app.use("/api/bank-reconciliation", bankReconciliationRoutes);
app.use("/api/fixed-assets", fixedAssetsRoutes);
app.use("/api/budgets", budgetRoutes);
app.use("/api/petty-cash", pettyCashRoutes);
app.use("/api/audit-logs", auditLogRoutes);
app.use("/api/licences", licenceRoutes);
app.use("/api/admin-security", adminSecurityRoutes);
app.use("/api/view-as", viewAsRoutes);
app.use("/api/platform-health", platformHealthRoutes);
app.use("/api/usage-analytics", usageAnalyticsRoutes);
app.use("/api/admin/statement-allocations", statementAllocationsRoutes);
app.use("/api/carwash/services", carWashServiceRoutes);
app.use("/api/carwash/jobs", carWashJobRoutes);
app.use("/api/carwash/payments", carWashPaymentRoutes);
app.use("/api/carwash/deposits", carWashDepositRoutes);
app.use("/api/carwash/expenses", carWashExpenseRoutes);
app.use("/api/carwash/staff", carWashStaffRoutes);
app.use("/api/carwash/reports", cacheReport, carWashReportRoutes);
app.use("/api/carwash/commissions", carWashCommissionRoutes);
app.use("/api/carwash/loyalty", carWashLoyaltyRoutes);
app.use("/api/carwash/mpesa", carWashMpesaRoutes);
app.use("/api/carwash/pay", carWashPayCallbackRoutes);
app.use("/api/carwash/branches", carWashBranchRoutes);
app.use("/api/carwash/accounts", carWashCreditAccountRoutes);
app.use("/api/carwash/settings", carWashSettingsRoutes);
app.use("/api/carwash/display", carWashDisplayRoutes);
app.use("/api/carwash/credits", carWashCreditsRoutes);
app.use("/api/hr/departments", hrDepartmentRoutes);
app.use("/api/hr/designations", hrDesignationRoutes);
app.use("/api/hr/employees", hrEmployeeRoutes);
app.use("/api/hr/leave-types", hrLeaveTypeRoutes);
app.use("/api/hr/holidays", hrHolidayRoutes);
app.use("/api/hr/leave-applications", hrLeaveApplicationRoutes);
app.use("/api/hr/payroll", hrPayrollRoutes);
app.use("/api/hr/reports", hrReportRoutes);
app.use("/api/hr/leave-balances", hrLeaveBalanceRoutes);
app.use("/api/hr/statutory-config", hrStatutoryRoutes);
app.use("/api/hr/kpis", hrKpiRoutes);
app.use("/api/hr/appraisal-cycles", hrAppraisalCycleRoutes);
app.use("/api/hr/appraisals", hrAppraisalRoutes);
app.use("/api/hr/letters",           hrLetterRoutes);
app.use("/api/hr/signatories",       hrSignatoryRoutes);
app.use("/api/hr/letter-templates",  hrLetterTemplateRoutes);
app.use("/api/hr/pay-components",    hrPayComponentRoutes);
app.use("/api/hr/emails",            hrEmailRoutes);
app.use("/api/hr/attendance",        hrAttendanceRoutes);
app.use("/api/hr/ess/auth",          hrEssAuthRoutes);
app.use("/api/hr/ess",               hrEssPortalRoutes);
app.use("/api/landlord-portal/auth", landlordPortalAuthLimiter, landlordPortalAuthRoutes);
app.use("/api/landlord-portal",      landlordPortalRoutes);
app.use("/api/sale/listings", saleListingRoutes);
app.use("/api/sale/projects", saleProjectRoutes);
app.use("/api/sale/buyers", saleBuyerRoutes);
app.use("/api/sale/agents", saleAgentRoutes);
app.use("/api/sale/offers", saleOfferRoutes);
app.use("/api/sale/deals", saleDealRoutes);
app.use("/api/sale/payments", salePaymentRoutes);
app.use("/api/sale/invoices", saleInvoiceRoutes);
app.use("/api/sale/commissions",  saleCommissionRoutes);
app.use("/api/sale/owner-commissions", saleOwnerCommissionRoutes);
app.use("/api/sale/commission-receipts", saleCommissionReceiptRoutes);
app.use("/api/sale/reports",      cacheReport, saleReportRoutes);
app.use("/api/sale/leads",        saleLeadRoutes);
app.use("/api/sale/activities",   saleActivityRoutes);
app.use("/api/sale/schedule",     saleScheduleRoutes);
app.use("/api/sale/settings",    saleSettingsRoutes);
app.use("/api/sale/owners",      saleOwnerRoutes);
app.use("/api/sale/owner-statements", saleOwnerStatementRoutes);
app.use("/api/sale/buyer-statements", saleBuyerStatementRoutes);
app.use("/api/sale/owner-payouts", saleOwnerPayoutRoutes);
app.use("/api/sale/advocates",   saleAdvocateRoutes);
app.use("/api/sale/advocate-remittances", saleAdvocateRemittanceRoutes);
app.use("/api/sale/recharge-remittances", saleRechargeRemittanceRoutes);
app.use("/api/sale/agency-commission-payouts", saleAgencyCommissionPayoutRoutes);
app.use("/api/inventory/dashboard",       invDashboardRoutes);
app.use("/api/inventory/locations",       invLocationRoutes);
app.use("/api/inventory/categories",      invCategoryRoutes);
app.use("/api/inventory/products",        invProductRoutes);
app.use("/api/inventory/suppliers",       invSupplierRoutes);
app.use("/api/inventory/stock-movements", invStockMovementRoutes);
app.use("/api/inventory/transfers",       invStockTransferRoutes);
app.use("/api/inventory/stock-takes",     invStockTakeRoutes);
app.use("/api/inventory/purchase-orders", invPurchaseOrderRoutes);
app.use("/api/pos/sessions",              posSessionRoutes);
app.use("/api/pos/sales",                 posSaleRoutes);
app.use("/api/pos/returns",               posReturnRoutes);
app.use("/api/pos/pins/verify",           posPinLimiter);
app.use("/api/pos/pins",                  posPinRoutes);
app.use("/api/inventory/tills",           invTillRoutes);
app.use("/api/pos/till-movements",        posTillMovementRoutes);
app.use("/api/pos/mpesa",               posMpesaRoutes);
app.use("/api/pos/pay",                 posPayCallbackRoutes); // Safaricom STK callbacks (no login, IP-whitelisted)
app.use("/api/inventory/tax-groups",      invTaxGroupRoutes);
app.use("/api/inventory/units",           invUnitRoutes);
app.use("/api/inventory/cost-types",      invCostTypeRoutes);
app.use("/api/inventory/payment-methods", invPaymentMethodRoutes);
app.use("/api/inventory/pos-settings",     invPOSSettingsRoutes);
app.use("/api/inventory/supplier-payments", invSupplierPaymentRoutes);
app.use("/api/inventory/credit-customers", invCreditCustomerRoutes);
app.use("/api/inventory/till-shortages", invTillShortageRoutes);
// Client Management — sub-resource routes must be registered BEFORE the parent
// so that /api/clients/contracts is not caught by the /:id handler in clientRoutes
// A provider write that can actually change what a licence owes (new/edited contract or
// invoice, a credit note, a billing run, a receipt, or collections activity) rechecks licences
// straight away (services/licenceService.js) — scoped to just those sub-routers, not the whole
// /api/clients surface, since interactions/quotes/revenue/reports/etims/portal/plain client CRUD
// can never change an overdue amount. This only affects how fast a change is reflected: the
// hourly licence cron (see "Licence status cron" below) recomputes everything regardless, so a
// path left out here is never wrong, just not instantly refreshed.
app.use("/api/clients/contracts",         licenceRecheckOnWrite, clientContractRoutes);
app.use("/api/clients/invoices",          licenceRecheckOnWrite, clientInvoiceRoutes);
app.use("/api/clients/interactions",      clientInteractionRoutes);
app.use("/api/clients/notes",             licenceRecheckOnWrite, clientCreditNoteRoutes);
app.use("/api/clients/billing",           licenceRecheckOnWrite, clientBillingRoutes);
app.use("/api/clients/revenue",           clientRevenueRoutes);
app.use("/api/clients/quotes",            clientQuoteRoutes);
app.use("/api/clients/receipts",          licenceRecheckOnWrite, clientReceiptRoutes);
app.use("/api/clients/collections",       licenceRecheckOnWrite, clientCollectionRoutes);
app.use("/api/clients/reports",           clientReportRoutes);
app.use("/api/clients/etims",             clientEtimsRoutes);
app.use("/api/clients/portal",            clientPortalRoutes);
app.use("/api/clients",                   clientRoutes);

// Milik Legal (advocates / law firms)
app.use("/api/legal/settings",            licenceRecheckOnWrite, legalSettingsRoutes);
app.use("/api/legal/matters",             licenceRecheckOnWrite, legalMatterRoutes);
app.use("/api/legal/conflicts",           licenceRecheckOnWrite, legalConflictRoutes);

app.get("/privacy-policy", (req, res) => {
  res.sendFile(path.join(path.dirname(fileURLToPath(import.meta.url)), "public", "privacy-policy.html"));
});

app.use((err, req, res, next) => {
  const errorStatus = err.status || err.statusCode || 500;
  const errorMessage = err.message || "Something went wrong!";
  const clientMessage = errorStatus >= 500 && isProduction ? "Internal server error" : errorMessage;

  if (errorStatus >= 500 && err.name !== "MongoClientClosedError") {
    console.error("Unhandled server error:", err);
  }

  return res.status(errorStatus).json({
    success: false,
    status: errorStatus,
    message: clientMessage,
    // Lets a controller attach extra structured context to a thrown error (e.g. the budget
    // headroom snapshot behind an "approval override note required" 400) without changing this
    // response shape for every other error in the app.
    ...(err.data && typeof err.data === "object" ? err.data : {}),
    stack: !isProduction ? err.stack : undefined,
  });
});

async function connect() {
  const connectionCandidates = [
    { label: "MONGO_URL", value: process.env.MONGO_URL },
    { label: "MONGO_URL_DIRECT", value: process.env.MONGO_URL_DIRECT },
  ].filter((entry) => entry.value);

  let lastError = null;

  for (const candidate of connectionCandidates) {
    try {
      await mongoose.connect(candidate.value, {
        maxPoolSize: 50,
        minPoolSize: 10,
        socketTimeoutMS: 45000,
        serverSelectionTimeoutMS: 10000,
        heartbeatFrequencyMS: 30000,
      });

      console.log(`Connected to MongoDB using ${candidate.label}`);
      warmBlacklistCache().catch(() => {});
      return;
    } catch (error) {
      lastError = error;

      if (candidate.label === "MONGO_URL" && process.env.MONGO_URL_DIRECT) {
        console.warn(
          `MongoDB connection via ${candidate.label} failed. Falling back to MONGO_URL_DIRECT...`
        );
        continue;
      }

      console.error(`Error connecting to MongoDB using ${candidate.label}:`, error);
    }
  }

  if (isMongoSrvDnsError(lastError)) {
    console.error(
      [
        "MongoDB Atlas SRV lookup failed before authentication.",
        "Cause: the current DNS resolver refused or failed the _mongodb._tcp SRV lookup.",
        `Active Node DNS servers: ${dns.getServers().join(", ")}`,
        "Fix: keep the mongodb+srv URI and use working DNS resolvers, or add MONGO_URL_DIRECT as a standard mongodb:// URI.",
      ].join(" ")
    );
  }

  throw lastError;
}

mongoose.connection.on("connected", () => {
  console.log("Mongoose connection established");
});

mongoose.connection.on("error", (err) => {
  console.error("Mongoose connection error:", err);
});

mongoose.connection.on("disconnected", () => {
  console.warn("Mongoose disconnected");
});

const PORT = process.env.PORT || 8800;

async function startServer() {
  try {
    await connect();

    try {
      const indexMaintenance = await syncCriticalIndexes();
      if (indexMaintenance?.dropped?.length) {
        console.log("Index maintenance dropped stale indexes:", indexMaintenance.dropped.join(", "));
      }
      console.log("Index maintenance synced models:", (indexMaintenance?.synced || []).join(", "));
    } catch (indexError) {
      console.error("Index maintenance warning:", indexError);
    }

    // Sales-agent logins get their default rights (adding units to projects) unless a manager unticked them
    try {
      const { grantDefaultAgentRights } = await import("./modules/propertySale/services/agentDefaultRights.js");
      const granted = await grantDefaultAgentRights();
      if (granted) console.log(`Default sales-agent rights granted to ${granted} user(s) — they apply on next login`);
    } catch (rightsError) {
      console.error("Default sales-agent rights warning:", rightsError);
    }

    // ── One-time migration: clear applicableServices restrictions ──────────
    // The UI never exposed this field, so any non-empty value silently blocks
    // stamps for services not in the list. Clear it so all services qualify.
    try {
      const { default: CWLoyaltyProgram } = await import('./modules/carwash/models/CarWashLoyaltyProgram.js');
      const migResult = await CWLoyaltyProgram.updateMany(
        { 'applicableServices.0': { $exists: true } },
        { $set: { applicableServices: [] } }
      );
      if (migResult.modifiedCount > 0) {
        console.log(`[CW Loyalty] Cleared service restrictions from ${migResult.modifiedCount} program(s) — all services now eligible for stamps`);
      }
    } catch (migErr) {
      console.error('[CW Loyalty] Migration warning (non-fatal):', migErr?.message || migErr);
    }

    // ── Fix: unset phone:null on CarWashCustomers so the new partial index works ─
    try {
      const { default: CarWashCustomer } = await import('./modules/carwash/models/CarWashCustomer.js');
      const r = await CarWashCustomer.updateMany({ phone: null }, { $unset: { phone: 1 } });
      if (r.modifiedCount > 0) console.log(`[CW Customer] Unset phone:null on ${r.modifiedCount} customer(s) — partial phone index now correct`);
    } catch (e) {
      console.error('[CW Customer] phone cleanup warning (non-fatal):', e?.message || e);
    }

    // Cron jobs must only run on one worker. PM2 sets NODE_APP_INSTANCE per worker (0, 1, 2…).
    // Without this guard all workers fire simultaneously → duplicate invoices/emails.
    // Without PM2 they run only in production: a developer's own server usually points at the live
    // database, and would run the same billing, emails and SMS a second time. RUN_CRONS=true forces them on.
    const isPrimaryWorker = process.env.NODE_APP_INSTANCE
      ? process.env.NODE_APP_INSTANCE === "0"
      : isProduction || process.env.RUN_CRONS === "true";
    if (!isPrimaryWorker && !process.env.NODE_APP_INSTANCE) console.log("[Cron] Scheduled jobs are off on this machine (set RUN_CRONS=true to run them)");

    if (isPrimaryWorker) {
    // ── Monthly billing cron ────────────────────────────────────────────────
    // Runs at 08:00 EAT daily. Generates and SMS-sends statements for any
    // monthly account whose billingDay matches today. Idempotent — skips if a
    // statement for the current month already exists for that account.
    try {
      const cron = await import("node-cron");
      cron.default.schedule("0 8 * * *", trackJob("Car wash auto-billing", { schedule: "0 8 * * *", everyMinutes: 1440 }, async (job) => {
        console.log("[CW Billing Cron] Running auto-billing check for", new Date().toISOString().slice(0, 10));
        try {
          const results = await processDueBilling(null);
          if (results.length) console.log(`[CW Billing Cron] Generated ${results.length} statement(s)`);
        } catch (err) {
          console.error("[CW Billing Cron] Error:", err?.message || err);
          job.fail(err);
        }
      }), { timezone: "Africa/Nairobi" });
      console.log("[CW Billing Cron] Scheduled — daily at 08:00 EAT");
    } catch (cronErr) {
      console.error("[CW Billing Cron] Failed to schedule:", cronErr?.message || cronErr);
    }

    // ── Rent escalation / review cron ────────────────────────────────────────
    // Runs at 07:55 EAT daily, 5 minutes BEFORE rent auto-invoicing below — any escalation
    // effective today must land before that day's rent invoice is generated, not after.
    // Applies every lease's own due "Scheduled" rent review(s), in no particular order across
    // companies (not opt-in like autoInvoicing — only leases that actually have a scheduled
    // review are touched, everyone else is a no-op).
    try {
      const cron = await import("node-cron");
      cron.default.schedule("55 7 * * *", trackJob("Rent escalations", { schedule: "55 7 * * *", everyMinutes: 1440 }, async (job) => {
        console.log("[RentEscalations Cron] Running for", new Date().toISOString().slice(0, 10));
        try {
          const result = await applyDueRentReviews();
          if (result.applied) {
            console.log(`[RentEscalations Cron] Applied ${result.applied} review(s) across ${result.leasesTouched} lease(s)`);
          }
          if (result.errors.length) {
            console.error(`[RentEscalations Cron] ${result.errors.length} error(s):`, result.errors);
          }
        } catch (err) {
          console.error("[RentEscalations Cron] Error:", err?.message || err);
          job.fail(err);
        }
      }), { timezone: "Africa/Nairobi" });
      console.log("[RentEscalations Cron] Scheduled — daily at 07:55 EAT");
    } catch (cronErr) {
      console.error("[RentEscalations Cron] Failed to schedule:", cronErr?.message || cronErr);
    }

    // ── Auto rent invoicing cron ─────────────────────────────────────────────
    // Runs at 08:00 EAT daily. Creates rent invoices for companies with
    // autoInvoicing.enabled = true whose trigger day matches today.
    try {
      const cron = await import("node-cron");
      cron.default.schedule("0 8 * * *", trackJob("Rent auto-invoicing", { schedule: "0 8 * * *", everyMinutes: 1440 }, async (job) => {
        console.log("[AutoInvoicing Cron] Running for", new Date().toISOString().slice(0, 10));
        try {
          const results = await processAutoRentInvoices();
          if (results.length) {
            const total = results.reduce((s, r) => s + r.created, 0);
            console.log(`[AutoInvoicing Cron] Created ${total} invoice(s) across ${results.length} company(s)`);
          }
        } catch (err) {
          console.error("[AutoInvoicing Cron] Error:", err?.message || err);
          job.fail(err);
        }
      }), { timezone: "Africa/Nairobi" });
      console.log("[AutoInvoicing Cron] Scheduled — daily at 08:00 EAT");
    } catch (cronErr) {
      console.error("[AutoInvoicing Cron] Failed to schedule:", cronErr?.message || cronErr);
    }

    // ── Scheduled meter-reading bills ───────────────────────────────────────
    // Runs at 00:10 EAT daily. Bills meter readings that were scheduled because their billing
    // period hadn't started (e.g. a January reading taken 31 Dec), dated the period start.
    // Catches up anything overdue; safe to run twice (readings are claimed before billing).
    try {
      const cron = await import("node-cron");
      cron.default.schedule("10 0 * * *", trackJob("Scheduled meter bills", { schedule: "10 0 * * *", everyMinutes: 1440 }, async (job) => {
        try {
          const result = await processScheduledMeterBills();
          if (result.due) {
            console.log(`[MeterBilling Cron] Billed ${result.billed} of ${result.due} scheduled reading(s), ${result.failed} failed`);
          }
          if (result.errors.length) {
            console.error("[MeterBilling Cron] Failures:", result.errors.slice(0, 20));
          }
        } catch (err) {
          console.error("[MeterBilling Cron] Error:", err?.message || err);
          job.fail(err);
        }
      }), { timezone: "Africa/Nairobi" });
      console.log("[MeterBilling Cron] Scheduled — daily at 00:10 EAT");
    } catch (cronErr) {
      console.error("[MeterBilling Cron] Failed to schedule:", cronErr?.message || cronErr);
    }

    // ── Overdue invoice + pending_renewal contract cron ───────────────────────
    // Runs at 08:15 EAT daily.
    // Marks sent/partial client invoices as overdue when past their due date.
    // Marks active contracts expiring within 60 days as pending_renewal.
    try {
      const cron = await import("node-cron");
      const ClientInvoiceMod  = await import("./modules/clients/models/ClientInvoice.js");
      const ClientContractMod = await import("./modules/clients/models/ClientContract.js");
      const ClientInvoiceModel  = ClientInvoiceMod.default;
      const ClientContractModel = ClientContractMod.default;
      cron.default.schedule("15 8 * * *", trackJob("Overdue invoices & contract renewals", { schedule: "15 8 * * *", everyMinutes: 1440 }, async (job) => {
        const now = new Date();
        try {
          const ri = await ClientInvoiceModel.updateMany(
            { status: { $in: ["posted", "sent", "partial", "partially_paid"] }, dueDate: { $lt: now } },
            { $set: { status: "overdue" } }
          );
          if (ri.modifiedCount) console.log(`[Overdue Cron] Marked ${ri.modifiedCount} invoice(s) as overdue`);
        } catch (err) {
          console.error("[Overdue Cron] Invoice error:", err?.message || err);
          job.fail(err);
        }
        try {
          const cutoff = new Date(now.getTime() + 60 * 24 * 60 * 60 * 1000);
          const rc = await ClientContractModel.updateMany(
            { status: "active", openEnded: { $ne: true }, endDate: { $gt: now, $lte: cutoff } },
            { $set: { status: "pending_renewal" } }
          );
          if (rc.modifiedCount) console.log(`[PendingRenewal Cron] Set ${rc.modifiedCount} contract(s) to pending_renewal`);
        } catch (err) {
          console.error("[PendingRenewal Cron] Contract error:", err?.message || err);
          job.fail(err);
        }
      }), { timezone: "Africa/Nairobi" });
      console.log("[Overdue/PendingRenewal Cron] Scheduled — daily at 08:15 EAT");
    } catch (cronErr) {
      console.error("[Overdue/PendingRenewal Cron] Failed to schedule:", cronErr?.message || cronErr);
    }

    // ── Licence status cron ───────────────────────────────────────────────────
    // Hourly at :10. Rechecks every managed licence against its contract's unpaid invoices: grace,
    // suspend (locks the company) and — once paid — unlock. Payments also trigger a recheck at once.
    try {
      const cron = await import("node-cron");
      cron.default.schedule("10 * * * *", trackJob("Licence check & website leads", { schedule: "10 * * * *", everyMinutes: 60 }, async (job) => {
        try {
          const r = await refreshLicences();
          if (r.changed) console.log(`[Licence Cron] ${r.changed} licence(s) changed, ${r.locked} locked, ${r.unlocked} unlocked`);
        } catch (err) {
          console.error("[Licence Cron] Error:", err?.message || err);
          job.fail(err);
        }
        // safety net: any website trial request whose instant lead sync failed
        try {
          const t = await syncTrialRequestsToLeads();
          if (t.created || t.merged) console.log(`[Licence Cron] trial requests → leads: ${t.created} new, ${t.merged} merged`);
        } catch (err) {
          console.error("[Licence Cron] trial lead sync error:", err?.message || err);
          job.fail(err);
        }
      }), { timezone: "Africa/Nairobi" });
      console.log("[Licence Cron] Scheduled — hourly at :10");
    } catch (cronErr) {
      console.error("[Licence Cron] Failed to schedule:", cronErr?.message || cronErr);
    }

    // ── Contract renewal reminder cron ────────────────────────────────────────
    // Runs at 08:30 EAT daily. Sends email reminders at 90/60/30/7 days before expiry.
    try {
      const cron = await import("node-cron");
      cron.default.schedule("30 8 * * *", trackJob("Contract renewal reminders", { schedule: "30 8 * * *", everyMinutes: 1440 }, async (job) => {
        try {
          const sent = await processRenewalReminders();
          if (sent) console.log(`[RenewalReminder Cron] Sent ${sent} renewal reminder email(s)`);
        } catch (err) {
          console.error("[RenewalReminder Cron] Error:", err?.message || err);
          job.fail(err);
        }
      }), { timezone: "Africa/Nairobi" });
      console.log("[RenewalReminder Cron] Scheduled — daily at 08:30 EAT");
    } catch (cronErr) {
      console.error("[RenewalReminder Cron] Failed to schedule:", cronErr?.message || cronErr);
    }

    // ── Property Sale overdue schedule reminder cron ──────────────────────────
    // Runs at 08:20 EAT daily. Sends the same SMS/email reminder the manual "Send Reminders" button
    // sends, but automatically, and only for a business that has opted in (SaleSettings.
    // autoOverdueReminders.enabled: true) — off by default, since this sends real messages to buyers.
    // The channel actually attempted per business is resolved inside processAllOverdueReminders
    // itself (autoOverdueReminders.channel, "auto" by default — whatever's actually configured).
    try {
      const cron = await import("node-cron");
      const { processAllOverdueReminders } = await import("./modules/propertySale/services/overdueReminderService.js");
      cron.default.schedule("20 8 * * *", trackJob("Sales overdue reminders", { schedule: "20 8 * * *", everyMinutes: 1440 }, async (job) => {
        try {
          const results = await processAllOverdueReminders();
          const sent = results.reduce((s, r) => s + (r.sent || 0), 0);
          if (sent) console.log(`[PS OverdueReminder Cron] Sent ${sent} reminder(s) across ${results.length} company(s)`);
        } catch (err) {
          console.error("[PS OverdueReminder Cron] Error:", err?.message || err);
          job.fail(err);
        }
      }), { timezone: "Africa/Nairobi" });
      console.log("[PS OverdueReminder Cron] Scheduled — daily at 08:20 EAT");
    } catch (cronErr) {
      console.error("[PS OverdueReminder Cron] Failed to schedule:", cronErr?.message || cronErr);
    }

    // ── Property Sale offer / reservation expiry cron ─────────────────────────
    // 08:25 EAT daily. Only for companies that switched on SaleSettings.autoExpireOffers: accepted offers
    // past their reservation expiry and pending offers past their valid-until date become "expired" and
    // the unit is freed (modules/propertySale/services/offerExpiryService.js).
    try {
      const cron = await import("node-cron");
      const { processAllOfferExpiries } = await import("./modules/propertySale/services/offerExpiryService.js");
      cron.default.schedule("25 8 * * *", trackJob("Sales offer & reservation expiry", { schedule: "25 8 * * *", everyMinutes: 1440 }, async (job) => {
        try {
          const results = await processAllOfferExpiries();
          const n = results.reduce((s, r) => s + (r.reservations || 0) + (r.offers || 0), 0);
          if (n) console.log(`[PS OfferExpiry Cron] Expired ${n} offer(s)/reservation(s)`);
          if (results.some((r) => r.error)) job.fail(new Error(results.filter((r) => r.error).map((r) => r.error).join("; ")));
        } catch (err) {
          console.error("[PS OfferExpiry Cron] Error:", err?.message || err);
          job.fail(err);
        }
      }), { timezone: "Africa/Nairobi" });
      console.log("[PS OfferExpiry Cron] Scheduled — daily at 08:25 EAT");
    } catch (cronErr) {
      console.error("[PS OfferExpiry Cron] Failed to schedule:", cronErr?.message || cronErr);
    }

    // ── Contract billing crons (Contract Management) ─────────────────────────
    // 06:00 EAT daily: apply due price escalations, then expire / auto-renew ended contracts and
    //                  expire stale quotes.
    // 06:30 EAT daily: billing run for contracts flagged autoBill (idempotent per schedule period).
    // 06:45 EAT on the 1st: recognise deferred revenue through the month just ended.
    try {
      const cron = await import("node-cron");
      const { runContractEscalations, processContractLifecycle } = await import("./modules/clients/services/clientContractService.js");
      const { runAutoBillingForAllCompanies } = await import("./modules/clients/services/clientBillingService.js");
      const { runRevenueRecognitionForAllCompanies } = await import("./modules/clients/services/clientRevenueService.js");
      cron.default.schedule("0 6 * * *", trackJob("Contract escalations & lifecycle", { schedule: "0 6 * * *", everyMinutes: 1440 }, async (job) => {
        try {
          const esc = await runContractEscalations({});
          if (esc.escalated || esc.pendingApproval || esc.failures.length) console.log("[ContractEscalation Cron]", JSON.stringify(esc));
          const life = await processContractLifecycle({});
          if (life.expired || life.autoRenewed || life.quotesExpired || life.failures.length) console.log("[ContractLifecycle Cron]", JSON.stringify(life));
        } catch (err) {
          console.error("[ContractEscalation Cron] Error:", err?.message || err);
          job.fail(err);
        }
      }), { timezone: "Africa/Nairobi" });
      cron.default.schedule("30 6 * * *", trackJob("Contract auto-billing", { schedule: "30 6 * * *", everyMinutes: 1440 }, async (job) => {
        try {
          const results = await runAutoBillingForAllCompanies({});
          if (results.length) console.log("[ClientAutoBilling Cron]", JSON.stringify(results));
        } catch (err) {
          console.error("[ClientAutoBilling Cron] Error:", err?.message || err);
          job.fail(err);
        }
      }), { timezone: "Africa/Nairobi" });
      cron.default.schedule("45 6 1 * *", trackJob("Revenue recognition (monthly)", { schedule: "45 6 1 * *", everyMinutes: 44640 }, async (job) => {
        try {
          const results = await runRevenueRecognitionForAllCompanies({});
          if (results.length) console.log("[RevenueRecognition Cron]", JSON.stringify(results));
        } catch (err) {
          console.error("[RevenueRecognition Cron] Error:", err?.message || err);
          job.fail(err);
        }
      }), { timezone: "Africa/Nairobi" });
      const { processClientDunning } = await import("./modules/clients/services/dunningService.js");
      const { processEtimsRetries } = await import("./modules/clients/services/etimsService.js");
      // 09:00 EAT daily: client dunning reminders. Every 15 min: retry failed/pending eTIMS submissions.
      cron.default.schedule("0 9 * * *", trackJob("Client dunning reminders", { schedule: "0 9 * * *", everyMinutes: 1440 }, async (job) => {
        try {
          const result = await processClientDunning();
          if (result) console.log("[ClientDunning Cron]", JSON.stringify(result));
        } catch (err) {
          console.error("[ClientDunning Cron] Error:", err?.message || err);
          job.fail(err);
        }
      }), { timezone: "Africa/Nairobi" });
      cron.default.schedule("*/15 * * * *", trackJob("eTIMS retries", { schedule: "*/15 * * * *", everyMinutes: 15 }, async (job) => {
        try {
          await processEtimsRetries();
        } catch (err) {
          console.error("[EtimsRetry Cron] Error:", err?.message || err);
          job.fail(err);
        }
      }), { timezone: "Africa/Nairobi" });
      console.log("[ContractBilling Crons] Scheduled — escalation/lifecycle 06:00, auto-billing 06:30 daily; revenue recognition 06:45 on the 1st; dunning 09:00; eTIMS retries every 15 min (EAT)");
    } catch (cronErr) {
      console.error("[ContractBilling Crons] Failed to schedule:", cronErr?.message || cronErr);
    }
    // ── Lease expiry push reminder cron ──────────────────────────────────────
    // Runs at 08:45 EAT daily. Pushes to PMS-access users at 30/7/1 days before a lease's end date.
    try {
      const cron = await import("node-cron");
      cron.default.schedule("45 8 * * *", trackJob("Lease expiry push reminders", { schedule: "45 8 * * *", everyMinutes: 1440 }, async (job) => {
        try {
          const sent = await processLeaseExpiryPushReminders();
          if (sent) console.log(`[LeaseExpiryPush Cron] Notified for ${sent} lease(s)`);
        } catch (err) {
          console.error("[LeaseExpiryPush Cron] Error:", err?.message || err);
          job.fail(err);
        }
      }), { timezone: "Africa/Nairobi" });
      console.log("[LeaseExpiryPush Cron] Scheduled — daily at 08:45 EAT");
    } catch (cronErr) {
      console.error("[LeaseExpiryPush Cron] Failed to schedule:", cronErr?.message || cronErr);
    }

    // ── Low stock push digest cron ───────────────────────────────────────────
    // Runs at 09:00 EAT daily. Pushes to inventory-access users for products at/below reorder level.
    try {
      const cron = await import("node-cron");
      cron.default.schedule("0 9 * * *", trackJob("Low stock push digest", { schedule: "0 9 * * *", everyMinutes: 1440 }, async (job) => {
        try {
          const count = await processLowStockPushDigest();
          if (count) console.log(`[LowStockPush Cron] Notified for ${count} low-stock item(s)`);
        } catch (err) {
          console.error("[LowStockPush Cron] Error:", err?.message || err);
          job.fail(err);
        }
      }), { timezone: "Africa/Nairobi" });
      console.log("[LowStockPush Cron] Scheduled — daily at 09:00 EAT");
    } catch (cronErr) {
      console.error("[LowStockPush Cron] Failed to schedule:", cronErr?.message || cronErr);
    }
    } // end isPrimaryWorker

    // Pre-warm the shared Puppeteer browser + its next-page slot (invoices,
    // receipts, leases, statements, vouchers/payslips all render through it —
    // see services/browserService.js) so the first real print of this
    // process's lifetime doesn't pay Chromium's cold-launch cost (1-3s+) on
    // top of a newPage() round-trip. createPage() launches the browser, opens
    // a page, and queues the *next* page to warm — we only needed the launch
    // + queue side effects, so the throwaway page this call returns is closed
    // immediately. Runs on every worker, not just the primary — each process
    // has its own browser instance in memory, unlike the cron jobs above.
    // Fire-and-forget: a failed warmup just means the first print request
    // launches it lazily instead, same as before this existed.
    createPage()
      .then((page) => { page.close().catch(() => {}); console.log("[PDF] Puppeteer browser pre-warmed"); })
      .catch((err) => console.error("[PDF] Puppeteer pre-warm failed (will retry lazily on first print):", err?.message || err));

    // Socket.IO Redis adapter — required for cross-worker events in PM2 cluster mode.
    // emitToCompany/emitToUser would otherwise only reach clients on the same worker.
    if (process.env.REDIS_URL) {
      try {
        const { createAdapter } = await import("@socket.io/redis-adapter");
        const { default: Redis } = await import("ioredis");
        // lazyConnect + explicit connect() ensures both clients are fully
        // connected before createAdapter() calls subscribe() on subClient.
        const pubClient = new Redis(process.env.REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 1 });
        const subClient = pubClient.duplicate();
        await Promise.all([pubClient.connect(), subClient.connect()]);
        io.adapter(createAdapter(pubClient, subClient));
        console.log("[Socket.IO] Redis adapter active — cross-worker events enabled");
      } catch (adapterErr) {
        console.error("[Socket.IO] Redis adapter setup failed — events will be worker-local:", adapterErr.message);
      }
    }

    await startJobWorkers(); // background job queue (in-process fallback without REDIS_URL)
    startWorkerHeartbeat(getPressureSnapshot, { host: os.hostname() }); // System Admin → Health lists every process

    server.listen(PORT, () => {
      console.log(`Backend server is running on port ${PORT}`);
      console.log(`Trust proxy setting: ${JSON.stringify(app.get("trust proxy"))}`);
      console.log(
        `CORS origins: ${allowedOrigins.length ? allowedOrigins.join(", ") : "No explicit production origins configured"}`
      );
      // Start the shared Puppeteer browser launching now, not on the first PDF request —
      // shaves the ~5s cold-launch cost off whoever prints/downloads first.
      import("./services/browserService.js").then((m) => m.warmUp()).catch(() => {});
    });
  } catch (error) {
    console.error("Failed to start server:", error);
    process.exit(1);
  }
}

startServer();

process.on("unhandledRejection", (reason, promise) => {
  console.error("Unhandled Promise Rejection at:", promise, "reason:", reason);
});

process.on("uncaughtException", (err) => {
  console.error("Uncaught Exception:", err);
  process.exit(1);
});

// Graceful shutdown — allows in-flight requests to complete before process exits.
// Required for zero-downtime restarts under PM2, Docker, and Kubernetes (SIGTERM).
let _shuttingDown = false;
const gracefulShutdown = (signal) => {
  if (_shuttingDown) return;
  _shuttingDown = true;
  console.log(`[Shutdown] ${signal} received — closing server gracefully…`);
  const jobWorkersStopped = stopJobWorkers(); // stop taking jobs now; active ones get ~10 s to finish
  server.close(() => {
    console.log("[Shutdown] HTTP server closed. Closing MongoDB connection…");
    jobWorkersStopped.finally(() => flushUsage()).finally(() => mongoose.connection.close(false)).then(() => {
      console.log("[Shutdown] MongoDB connection closed. Exiting.");
      process.exit(0);
    }).catch(() => process.exit(0));
  });
  // Force exit after 15 s if draining takes too long
  setTimeout(() => {
    console.error("[Shutdown] Drain timeout — forcing exit.");
    process.exit(1);
  }, 15_000).unref();
};

process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
process.on("SIGINT",  () => gracefulShutdown("SIGINT"));
