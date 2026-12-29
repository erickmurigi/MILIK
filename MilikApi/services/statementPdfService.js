import https from "https";
import http from "http";
import { createPage, resetBrowser } from "./browserService.js";
import { COMPANY_PRINT_FIELDS } from "../utils/printCompanyFields.js";
import { BASE_CSS, footerHtml, letterheadHtml } from "../utils/printKitCore.js";
import LandlordStatement from "../models/LandlordStatement.js";
import LandlordStatementLine from "../models/LandlordStatementLine.js";
import Company from "../models/Company.js";
import { readCachedDocument, writeCachedDocument, hasCachedDocument } from "../utils/documentCache.js";
import { statementTypeOf, statementTypeTitle } from "./statementType.js";

// Module-level logo cache: URL → Base64 data URI.
// Pre-fetching eliminates the outbound HTTP call Puppeteer would otherwise make per render.
const _logoDataUriCache = new Map();

const _fetchBuffer = (url, redirectsLeft = 3) =>
  new Promise((resolve, reject) => {
    const mod = url.startsWith("https") ? https : http;
    const req = mod.get(url, (res) => {
      if ([301, 302, 307, 308].includes(res.statusCode) && res.headers.location && redirectsLeft > 0) {
        return _fetchBuffer(res.headers.location, redirectsLeft - 1).then(resolve, reject);
      }
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve(Buffer.concat(chunks)));
      res.on("error", reject);
    });
    req.on("error", reject);
    req.setTimeout(8000, () => { req.destroy(); reject(new Error("logo fetch timeout")); });
  });

const fetchLogoDataUri = async (url) => {
  if (!url || typeof url !== "string" || !url.startsWith("http")) return url;
  if (_logoDataUriCache.has(url)) {
    const cached = _logoDataUriCache.get(url);
    _logoDataUriCache.delete(url);
    _logoDataUriCache.set(url, cached);
    return cached;
  }
  try {
    const buffer = await _fetchBuffer(url);
    const ext = url.split("?")[0].split(".").pop().toLowerCase();
    const mime = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml" }[ext] || "image/png";
    const dataUri = `data:${mime};base64,${buffer.toString("base64")}`;
    if (_logoDataUriCache.size >= 50) _logoDataUriCache.delete(_logoDataUriCache.keys().next().value);
    _logoDataUriCache.set(url, dataUri);
    return dataUri;
  } catch {
    return url;
  }
};

const pdfBufferCache = new Map();
const pdfRenderPromises = new Map();
const MAX_PDF_CACHE_ENTRIES = 24;
const MAX_CONCURRENT_PDF_RENDERS = 5;
const QUEUE_TIMEOUT_MS = 120_000;
const RENDER_TIMEOUT_MS = 90_000;
let activePdfRenderCount = 0;
const pdfRenderWaitQueue = [];

const formatCurrency = (value) =>
  new Intl.NumberFormat("en-KE", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(value || 0));


const formatDate = (value) => (value ? new Date(value).toLocaleDateString("en-GB") : "");
const formatDateTime = (value) => {
  if (!value) return "";
  const d = new Date(value);
  return `${d.toLocaleDateString("en-GB")} ${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
};
// Bump when the printed layout changes, so PDFs already rendered to the disk cache are redrawn
// bump whenever the printed layout changes, so cached PDFs from the old layout are not served again
const PDF_LAYOUT_VERSION = "4";

const buildStatementPeriodLabel = (workspace = {}, statement = {}) => {
  const explicit =
    workspace?.statementPeriodLabel ||
    workspace?.periodLabel ||
    "";

  if (String(explicit || "").trim()) {
    return String(explicit).trim();
  }

  const start = workspace?.statementPeriodStart || statement?.periodStart || null;
  const end = workspace?.statementPeriodEnd || statement?.periodEnd || null;
  const startLabel = formatDate(start);
  const endLabel = formatDate(end);

  if (startLabel && endLabel) return `${startLabel} - ${endLabel}`;
  return startLabel || endLabel || "-";
};

const esc = (value = "") =>
  String(value || "").replace(/[&<>"']/g, (m) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[m]));

const safeName = (value = "") => String(value || "").trim().toLowerCase();

const titleCase = (value = "") =>
  String(value || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");

const normalizeUtilityKey = (value = "") => {
  const normalized = safeName(value)
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return normalized || "other_utility";
};

const resolveUtilityIdentity = (text = "", metadata = {}) => {
  const explicit =
    metadata?.utilityType ||
    metadata?.meterUtilityType ||
    metadata?.statementUtilityType ||
    metadata?.utilityName ||
    metadata?.utility ||
    metadata?.name ||
    "";

  if (safeName(explicit)) {
    return {
      key: normalizeUtilityKey(explicit),
      label: titleCase(explicit) || "Other Utility",
    };
  }

  const combined = safeName(text);
  if (/water/.test(combined)) return { key: "water", label: "Water" };
  if (/garbage|refuse|trash|waste/.test(combined)) {
    return { key: "garbage", label: "Garbage" };
  }

  return { key: "other_utility", label: "Other Utility" };
};

const normalizeRowUtilities = (row = {}) => {
  const map = {};

  if (row?.utilities && typeof row.utilities === "object") {
    Object.values(row.utilities).forEach((item) => {
      const key = normalizeUtilityKey(item?.key || item?.label || "");
      map[key] = {
        key,
        label: item?.label || titleCase(key.replace(/_/g, " ")) || "Other Utility",
        invoiced: Number(item?.invoiced || 0),
        paid: Number(item?.paid || 0),
      };
    });
  }

  const ensureLegacy = (key, label, invoiced, paid) => {
    if (Number(invoiced || 0) === 0 && Number(paid || 0) === 0) return;
    if (map[key]) return;
    map[key] = {
      key,
      label,
      invoiced: Number(invoiced || 0),
      paid: Number(paid || 0),
    };
  };

  ensureLegacy("garbage", "Garbage", row?.invoicedGarbage, row?.paidGarbage);
  ensureLegacy("water", "Water", row?.invoicedWater, row?.paidWater);

  return map;
};

const buildUtilityColumnsFromRows = (rows = []) => {
  const map = new Map();

  rows.forEach((row) => {
    Object.values(normalizeRowUtilities(row)).forEach((item) => {
      const key = normalizeUtilityKey(item?.key || item?.label || "");
      if (!map.has(key)) {
        map.set(key, {
          key,
          label: item?.label || titleCase(key.replace(/_/g, " ")) || "Other Utility",
          invoiced: 0,
          paid: 0,
        });
      }
      const column = map.get(key);
      column.invoiced += Number(item?.invoiced || 0);
      column.paid += Number(item?.paid || 0);
    });
  });

  return Array.from(map.values())
    .filter((item) => Number(item.invoiced || 0) !== 0 || Number(item.paid || 0) !== 0)
    .sort((a, b) => String(a.label).localeCompare(String(b.label)));
};

const normalizeRowDeposits = (row = {}) => {
  const map = {};

  if (row?.deposits && typeof row.deposits === "object") {
    Object.values(row.deposits).forEach((item) => {
      const key = normalizeUtilityKey(item?.key || "deposit") || "deposit";
      map[key] = {
        key,
        label: item?.label || "Deposit",
        invoiced: Number(item?.invoiced || 0),
        paid: Number(item?.paid || 0),
      };
    });
  }

  return map;
};

const buildDepositColumnsFromRows = (rows = []) => {
  const map = new Map();

  rows.forEach((row) => {
    Object.values(normalizeRowDeposits(row)).forEach((item) => {
      const key = item.key;
      if (!map.has(key)) {
        map.set(key, { key, label: item?.label || "Deposit", invoiced: 0, paid: 0 });
      }
      const column = map.get(key);
      column.invoiced += Number(item?.invoiced || 0);
      column.paid += Number(item?.paid || 0);
    });
  });

  return Array.from(map.values())
    .filter((item) => Number(item.invoiced || 0) !== 0 || Number(item.paid || 0) !== 0)
    .sort((a, b) => String(a.label).localeCompare(String(b.label)));
};

const buildStatementColumns = (workspace = {}, utilityColumns = [], depositColumns = []) => {
  if (Array.isArray(workspace?.statementColumns) && workspace.statementColumns.length > 0) {
    return workspace.statementColumns.map((item) => ({
      key: String(item?.key || ""),
      label: item?.label || titleCase(String(item?.key || "").replace(/_/g, " ")),
      sourceKeys:
        Array.isArray(item?.sourceKeys) && item.sourceKeys.length > 0
          ? item.sourceKeys.map((value) => normalizeUtilityKey(value))
          : [normalizeUtilityKey(item?.key || item?.label || "")],
      invoiced: Number(item?.invoiced || 0),
      paid: Number(item?.paid || 0),
      isGrouped: Boolean(item?.isGrouped),
    }));
  }

  const utilityPart = utilityColumns.length <= 4
    ? utilityColumns.map((item) => ({
      key: item.key,
      label: item.label,
      sourceKeys: [item.key],
      invoiced: Number(item?.invoiced || 0),
      paid: Number(item?.paid || 0),
      isGrouped: false,
    }))
    : (() => {
      const visible = utilityColumns.slice(0, 3).map((item) => ({
        key: item.key,
        label: item.label,
        sourceKeys: [item.key],
        invoiced: Number(item?.invoiced || 0),
        paid: Number(item?.paid || 0),
        isGrouped: false,
      }));
      const overflow = utilityColumns.slice(3);
      visible.push({
        key: "other_charges",
        label: "Other Charges",
        sourceKeys: overflow.map((item) => item.key),
        invoiced: overflow.reduce((sum, item) => sum + Number(item?.invoiced || 0), 0),
        paid: overflow.reduce((sum, item) => sum + Number(item?.paid || 0), 0),
        isGrouped: true,
      });
      return visible;
    })();

  // Deposit is a memo-only column, kept separate from utility grouping/overflow so it
  // always stays clearly labeled "Deposit" instead of disappearing into "Other Charges".
  const depositPart = depositColumns.map((item) => ({
    key: item.key,
    label: item.label,
    sourceKeys: [item.key],
    invoiced: Number(item?.invoiced || 0),
    paid: Number(item?.paid || 0),
    isGrouped: false,
    categoryType: "deposit",
  }));

  return [...utilityPart, ...depositPart];
};

const buildRowStatementColumnMap = (row = {}, statementColumns = []) => {
  if (row?.statementColumns && typeof row.statementColumns === "object") {
    return row.statementColumns;
  }

  const utilityMap = normalizeRowUtilities(row);
  const depositMap = normalizeRowDeposits(row);
  return (Array.isArray(statementColumns) ? statementColumns : []).reduce((acc, column) => {
    const sourceKeys = Array.isArray(column?.sourceKeys) && column.sourceKeys.length > 0 ? column.sourceKeys : [column?.key];
    const sourceMap = column?.categoryType === "deposit" ? depositMap : utilityMap;
    acc[column.key] = sourceKeys.reduce(
      (totals, sourceKey) => {
        totals.invoiced += Number(sourceMap?.[sourceKey]?.invoiced || 0);
        totals.paid += Number(sourceMap?.[sourceKey]?.paid || 0);
        return totals;
      },
      { invoiced: 0, paid: 0 }
    );
    return acc;
  }, {});
};

export const getRowStatementColumnAmount = (row = {}, key = "", phase = "invoiced") =>
  Number(
    (row.__statementColumnMap ?? buildRowStatementColumnMap(row, row?.__statementColumns || []))?.[key]?.[phase] || 0
  );

const buildBusinessLocation = (business = {}) =>
  [
    business?.roadStreet,
    business?.Street,
    business?.town,
    business?.City,
    business?.country,
  ]
    .filter(Boolean)
    .join(", ");

const buildBusinessPostalAddress = (business = {}) =>
  business?.postalAddress || business?.POBOX || business?.address || "";

// The letterhead prints the company's own name/logo/address/PIN, so its update time is
// part of the key too — editing company settings must not leave a cached statement PDF
// with the old name. `companyUpdatedAt` is passed in explicitly (rather than read off
// statement.business) so the cheap isPdfCached() pre-check below, which never populates
// business, can still compute the same key a full, populated render would.
export const buildStatementPdfCacheKey = (statement = {}, companyUpdatedAt = null) => {
  const updatedAt = statement?.updatedAt
    ? new Date(statement.updatedAt).getTime()
    : statement?.generatedAt
    ? new Date(statement.generatedAt).getTime()
    : 0;
  const companyStamp = companyUpdatedAt ? new Date(companyUpdatedAt).getTime() : 0;
  return `${String(statement?._id || "")}::${String(statement?.status || "")}::${updatedAt}::${companyStamp}::v${PDF_LAYOUT_VERSION}`;
};

const rememberPdfBuffer = (cacheKey, buffer) => {
  if (!cacheKey || !buffer) return;
  pdfBufferCache.set(cacheKey, Buffer.from(buffer));
  while (pdfBufferCache.size > MAX_PDF_CACHE_ENTRIES) {
    const oldestKey = pdfBufferCache.keys().next().value;
    if (!oldestKey) break;
    pdfBufferCache.delete(oldestKey);
  }
};

const getCachedPdfBuffer = (cacheKey) => {
  if (!cacheKey || !pdfBufferCache.has(cacheKey)) return null;
  const cached = pdfBufferCache.get(cacheKey);
  pdfBufferCache.delete(cacheKey);
  pdfBufferCache.set(cacheKey, cached);
  return Buffer.from(cached);
};

// Lets a caller check for a cached PDF using only cheap, unpopulated fields (_id/status/
// updatedAt/generatedAt plus the company's own updatedAt — the same fields
// buildStatementPdfCacheKey reads) so it can skip the property/landlord/business populate
// joins entirely on the common "already rendered, print/preview/download it again" path.
// Safe by construction: the cache key depends only on these fields, so a lean document
// produces the exact same key a fully populated one would, and generateStatementPdf()
// re-checks the cache itself regardless — this is purely an opportunity for the caller to
// avoid an unnecessary fetch, never a correctness risk.
export const isPdfCached = (leanStatement = {}, companyUpdatedAt = null) =>
  pdfBufferCache.has(buildStatementPdfCacheKey(leanStatement, companyUpdatedAt));

// Same check, also looking in the shared disk cache (another worker, or before a restart, may have
// rendered it).
export const isPdfCachedAnywhere = async (leanStatement = {}, companyUpdatedAt = null) => {
  const key = buildStatementPdfCacheKey(leanStatement, companyUpdatedAt);
  return pdfBufferCache.has(key) || hasCachedDocument(key, "pdf");
};

const withTimeout = (promise, ms, message) =>
  Promise.race([
    promise,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error(message)), ms)
    ),
  ]);

const acquirePdfRenderSlot = async () => {
  if (activePdfRenderCount < MAX_CONCURRENT_PDF_RENDERS) {
    activePdfRenderCount += 1;
    return;
  }

  await new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      const idx = pdfRenderWaitQueue.indexOf(doResolve);
      if (idx !== -1) pdfRenderWaitQueue.splice(idx, 1);
      reject(new Error("PDF render queue timeout — server is busy, please retry shortly"));
    }, QUEUE_TIMEOUT_MS);
    const doResolve = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };
    pdfRenderWaitQueue.push(doResolve);
  });
  activePdfRenderCount += 1;
};

const releasePdfRenderSlot = () => {
  activePdfRenderCount = Math.max(0, activePdfRenderCount - 1);
  const next = pdfRenderWaitQueue.shift();
  if (next) next();
};

// A vacant unit with nothing on it: prints "-" instead of a row of zeros (the screen shows "—").
// A vacant row that does carry money keeps its figures, so nothing is ever hidden from the totals.
const isEmptyVacantRow = (row = {}) => {
  if (row.amountsHidden) return true; // a moved-out line: who and when, no figures
  const vacant = !row.tenantId && String(row.tenantName || "VACANT").toUpperCase() === "VACANT";
  if (!vacant) return false;
  const amounts = [
    row.openingBalance ?? row.balanceBF, row.invoicedRent, row.invoicedTax, row.paidRent ?? row.rentPaid, row.paidTax,
    row.closingBalance ?? row.balanceCF, row.totalUtilityInvoiced, row.totalUtilityPaid, row.totalDepositInvoiced, row.totalDepositPaid,
  ];
  return amounts.every((value) => Math.abs(Number(value || 0)) < 0.005);
};

const buildRowsFromLines = (lines = []) => {
  const map = new Map();

  for (const line of lines) {
    const tenant = line.tenant || {};
    const unit = line.unit || {};
    const key = `${unit._id || line.unit || ""}:${tenant._id || line.tenant || "vacant"}`;

    if (!map.has(key)) {
      map.set(key, {
        unit: unit.unitNumber || unit.name || line?.metadata?.unit || "-",
        accountNo: tenant.tenantCode || line?.metadata?.tenantCode || "-",
        tenantName: tenant.name || line?.metadata?.tenantName || "VACANT",
        perMonth: Number(line?.metadata?.perMonth || 0),
        openingBalance: 0,
        invoicedRent: 0,
        paidRent: 0,
        utilities: {},
        closingBalance: 0,
      });
    }

    const row = map.get(key);
    const amt = Number(line.amount || 0);
    const cat = String(line.category || "").toUpperCase();
    const hint = `${line.description || ""} ${line?.metadata?.expenseCategory || ""}`.trim();

    if (cat === "RENT_CHARGE") {
      row.invoicedRent += amt;
    } else if (cat === "UTILITY_CHARGE") {
      const utilityIdentity = resolveUtilityIdentity(hint, line?.metadata || {});
      if (!row.utilities[utilityIdentity.key]) {
        row.utilities[utilityIdentity.key] = {
          key: utilityIdentity.key,
          label: utilityIdentity.label,
          invoiced: 0,
          paid: 0,
        };
      }
      row.utilities[utilityIdentity.key].invoiced += amt;
    } else if (["RENT_RECEIPT_MANAGER", "RENT_RECEIPT_LANDLORD"].includes(cat)) {
      row.paidRent += amt;
    } else if (["UTILITY_RECEIPT_MANAGER", "UTILITY_RECEIPT_LANDLORD"].includes(cat)) {
      const utilityIdentity = resolveUtilityIdentity(hint, line?.metadata || {});
      if (!row.utilities[utilityIdentity.key]) {
        row.utilities[utilityIdentity.key] = {
          key: utilityIdentity.key,
          label: utilityIdentity.label,
          invoiced: 0,
          paid: 0,
        };
      }
      row.utilities[utilityIdentity.key].paid += amt;
    }
  }

  return Array.from(map.values()).map((row) => {
    const normalizedUtilities = normalizeRowUtilities(row);
    const totalUtilityInvoiced = Object.values(normalizedUtilities).reduce(
      (sum, item) => sum + Number(item?.invoiced || 0),
      0
    );
    const totalUtilityPaid = Object.values(normalizedUtilities).reduce(
      (sum, item) => sum + Number(item?.paid || 0),
      0
    );

    return {
      ...row,
      utilities: normalizedUtilities,
      invoicedGarbage: Number(normalizedUtilities.garbage?.invoiced || 0),
      invoicedWater: Number(normalizedUtilities.water?.invoiced || 0),
      paidGarbage: Number(normalizedUtilities.garbage?.paid || 0),
      paidWater: Number(normalizedUtilities.water?.paid || 0),
      closingBalance:
        Number(row.openingBalance || 0) +
        Number(row.invoicedRent || 0) +
        totalUtilityInvoiced -
        Number(row.paidRent || 0) -
        totalUtilityPaid,
    };
  });
};

const renderSimpleRows = (items, emptyText) => {
  if (!items.length) {
    return `<tr><td colspan="3" class="center muted">${esc(emptyText)}</td></tr>`;
  }

  return items.map((item) => `
    <tr>
      <td>${formatDate(item.date)}</td>
      <td>${esc(item.description)}</td>
      <td class="num">${formatCurrency(item.amount)}</td>
    </tr>
  `).join("");
};

const normalizePrintableRow = (item = {}) => ({
  date: item.date || item.transactionDate || null,
  description: String(item.description || item.notes || "").trim(),
  amount: Number(item.amount || 0),
  category: String(item.category || "").trim(),
  sourceId: String(item.sourceId || item.sourceTransactionId || item._id || "").trim(),
});

// Direct-to-landlord rows print a per-tenant table (Unit / Tenant / Type / Reference),
// not just a date+description+amount line like the other sections below — normalizePrintableRow
// stripped those extra fields, which is why the printed PDF showed "-" for Unit/Tenant/Reference
// even though the on-screen workspace (reading the same generateLandlordStatement() rows before
// this normalizer runs) displayed them correctly.
const normalizeDirectToLandlordRow = (item = {}) => ({
  ...normalizePrintableRow(item),
  unit: String(item.unit || "").trim(),
  tenantName: String(item.tenantName || item.description || "").trim(),
  paymentType: String(item.paymentType || "").trim(),
  typeLabel: String(item.typeLabel || "").trim(),
  receiptRef: String(item.receiptRef || "").trim(),
});

// Exported so its field-preservation behaviour (see normalizeDirectToLandlordRow above) can
// be regression-tested directly, without rendering an actual PDF via Puppeteer.
export const sanitizePrintableSections = ({
  additionRows = [],
  expenseRows = [],
  directToLandlordRows = [],
  advanceRecoveryRows = [],
  earlyPayoutRows = [],
}) => ({
  additionRows: additionRows
    .map(normalizePrintableRow)
    .filter((row) => row.amount > 0 && String(row.category || "") !== "deposit_remittance"),
  // "deposit_direct_offset" rows exist purely to cancel out the matching addition above
  // (a landlord-direct deposit receipt was never held by the manager, so it can't be a
  // real expense/deduction) — they're already shown once, correctly, in the Deposit
  // Remittance section below. Printing them here as an "expense" was misleading the
  // landlord into thinking money was being taken from them.
  expenseRows: expenseRows
    .map(normalizePrintableRow)
    .filter((row) => row.amount > 0 && String(row.category || "") !== "deposit_direct_offset"),
  directToLandlordRows: directToLandlordRows
    .map(normalizeDirectToLandlordRow)
    .filter((row) => row.amount > 0),
  advanceRecoveryRows: advanceRecoveryRows
    .map(normalizePrintableRow)
    .filter((row) => row.amount > 0),
  earlyPayoutRows: earlyPayoutRows
    .map(normalizePrintableRow)
    .filter((row) => row.amount > 0),
});

const sumPrintableAmounts = (rows = []) =>
  rows.reduce((sum, row) => sum + Number(row?.amount || 0), 0);

const resolveSettlementDisplay = (summary = {}) => {
  const netStatement = Number(summary?.netStatement || 0);
  const explicitRecovery = Math.max(
    Number(summary?.amountPayableByLandlordToManager || 0),
    0
  );
  const isNegative =
    Boolean(summary?.isNegativeStatement) || explicitRecovery > 0 || netStatement < 0;

  if (isNegative) {
    return {
      isNegative: true,
      label: summary?.settlementLabel || "Landlord owes manager",
      amount:
        explicitRecovery > 0 ? explicitRecovery : Math.abs(netStatement),
    };
  }

  const positiveAmount = Number(
    summary?.amountPayableToLandlord ??
      summary?.netPayableToLandlord ??
      (netStatement > 0 ? netStatement : 0)
  );

  return {
    isNegative: false,
    label: summary?.settlementLabel || "Net payable to landlord",
    amount: positiveAmount,
  };
};

// Everything a statement document shows — schedule rows and columns, totals, the side sections and
// the settlement summary — built once from the statement's immutable snapshot. The PDF and the Excel
// export (services/statementExcelService.js) both read this, so the two can never disagree.
export const buildStatementPrintModel = async (statement, statementId, businessId) => {
  const workspace = statement.metadata?.workspace || {};
  const statementPeriodLabel = buildStatementPeriodLabel(workspace, statement);
  const workspaceHasRows = Array.isArray(workspace.rows) && workspace.rows.length > 0;

  const lines = workspaceHasRows
    ? []
    : await LandlordStatementLine.find({
        statement: statementId,
        business: businessId,
      })
        .populate("tenant", "name tenantCode")
        .populate("unit", "unitNumber name")
        .sort({ lineNumber: 1 })
        .limit(5000)
        .lean();

  const rows = workspaceHasRows
    ? workspace.rows.map((row) => ({ ...row }))
    : buildRowsFromLines(lines);

  const utilityColumns =
    Array.isArray(workspace.utilityColumns) && workspace.utilityColumns.length > 0
      ? workspace.utilityColumns.map((item) => ({
          key: normalizeUtilityKey(item?.key || item?.label || ""),
          label: item?.label || titleCase(String(item?.key || item?.label || "").replace(/_/g, " ")) || "Other Utility",
          invoiced: Number(item?.invoiced || 0),
          paid: Number(item?.paid || 0),
        }))
      : buildUtilityColumnsFromRows(rows);
  const depositColumns =
    Array.isArray(workspace.depositColumns) && workspace.depositColumns.length > 0
      ? workspace.depositColumns.map((item) => ({
          key: normalizeUtilityKey(item?.key || "deposit") || "deposit",
          label: item?.label || "Deposit",
          invoiced: Number(item?.invoiced || 0),
          paid: Number(item?.paid || 0),
        }))
      : buildDepositColumnsFromRows(rows);
  const statementColumns = buildStatementColumns(workspace, utilityColumns, depositColumns);
  rows.forEach((row) => {
    row.__statementColumns = statementColumns;
    row.__statementColumnMap = buildRowStatementColumnMap(row, statementColumns);
  });

  const utilityTotalsMap = utilityColumns.reduce((acc, item) => {
    acc[item.key] = item;
    return acc;
  }, {});

  const totals = workspace.totals
    ? {
        ...workspace.totals,
        utilities: Array.isArray(workspace.totals?.utilities)
          ? workspace.totals.utilities.map((item) => ({
              key: normalizeUtilityKey(item?.key || item?.label || ""),
              label: item?.label || titleCase(String(item?.key || item?.label || "").replace(/_/g, " ")) || "Other Utility",
              invoiced: Number(item?.invoiced || 0),
              paid: Number(item?.paid || 0),
            }))
          : utilityColumns,
        statementColumns,
      }
    : {
        perMonth: rows.reduce((sum, row) => sum + Number(row.perMonth || 0), 0),
        openingBalance: rows.reduce(
          (sum, row) => sum + Number(row.openingBalance || row.balanceBF || 0),
          0
        ),
        invoicedRent: rows.reduce((sum, row) => sum + Number(row.invoicedRent || 0), 0),
        invoicedGarbage: Number(utilityTotalsMap.garbage?.invoiced || 0),
        invoicedWater: Number(utilityTotalsMap.water?.invoiced || 0),
        invoicedTax: rows.reduce((sum, row) => sum + Number(row.invoicedTax || 0), 0),
        paidRent: rows.reduce((sum, row) => sum + Number(row.paidRent || 0), 0),
        paidGarbage: Number(utilityTotalsMap.garbage?.paid || 0),
        paidWater: Number(utilityTotalsMap.water?.paid || 0),
        paidTax: rows.reduce((sum, row) => sum + Number(row.paidTax || 0), 0),
        utilityInvoiced: utilityColumns.reduce(
          (sum, row) => sum + Number(row.invoiced || 0),
          0
        ),
        utilityPaid: utilityColumns.reduce((sum, row) => sum + Number(row.paid || 0), 0),
        utilities: utilityColumns,
        statementColumns,
        closingBalance: rows.reduce(
          (sum, row) => sum + Number(row.closingBalance || row.balanceCF || 0),
          0
        ),
      };

  const rawExpenseRows = Array.isArray(workspace.expenseRows)
    ? workspace.expenseRows
    : [];
  const rawAdditionRows = Array.isArray(workspace.additionRows)
    ? workspace.additionRows
    : [];
  const rawDirectToLandlordRows = Array.isArray(workspace.directToLandlordRows)
    ? workspace.directToLandlordRows
    : [];
  const rawAdvanceRecoveryRows = Array.isArray(workspace.advanceRecoveryRows)
    ? workspace.advanceRecoveryRows
    : [];
  const rawEarlyPayoutRows = Array.isArray(workspace.earlyPayoutRows)
    ? workspace.earlyPayoutRows
    : [];

  const { additionRows, expenseRows, directToLandlordRows, advanceRecoveryRows, earlyPayoutRows } =
    sanitizePrintableSections({
      additionRows: rawAdditionRows,
      expenseRows: rawExpenseRows,
      directToLandlordRows: rawDirectToLandlordRows,
      advanceRecoveryRows: rawAdvanceRecoveryRows,
      earlyPayoutRows: rawEarlyPayoutRows,
    });
  const totalEarlyPayouts = earlyPayoutRows.reduce((s, r) => s + r.amount, 0);
  const totalAdvanceRecoveries = advanceRecoveryRows.reduce((s, r) => s + r.amount, 0);

  const summary = workspace.summary || {};
  // Self-managing landlord companies have no manager to report to — this prints as a
  // "Property Performance Statement" (their own monthly record) instead of a remittance
  // document, with the manager/commission-specific rows and labels removed below.
  const isSelfManaged = Boolean(summary.isSelfManaged);

  const depositSettlement = workspace.depositSettlement || {};
  const depositSettlementAllRows = Array.isArray(depositSettlement.rows) ? depositSettlement.rows : [];
  const depositSettlementTotals = depositSettlement.totals || {};
  const depositSettlementAdditionRows = (() => {
    const raw = depositSettlementAllRows.filter(
      (r) => r.effect !== "offset" && String(r.holder || "").toLowerCase() === "landlord"
    );
    // Consolidate: group by unit+holder so instalment payers appear once
    const map = new Map();
    for (const item of raw) {
      const key = `${item.unit || ""}::${item.holder || ""}`;
      if (map.has(key)) {
        map.get(key).amount = Number(map.get(key).amount || 0) + Number(item.amount || 0);
      } else {
        map.set(key, { ...item, amount: Number(item.amount || 0) });
      }
    }
    return Array.from(map.values());
  })();
  const printableAdditionsTotal = sumPrintableAmounts(additionRows);
  const printableDeductionsTotal = sumPrintableAmounts(expenseRows);
  const printableDirectToLandlordTotal = sumPrintableAmounts(directToLandlordRows);
  const summaryBasisLabel =
    summary.settlementBasisLabel || summary.basisCollectionsLabel || "Rent Received";
  const summaryBasisAmount = Number(
    summary.settlementBasisAmount ?? summary.basisCollections ?? summary.managerCollections ?? 0
  );
  const utilityPassThroughLabel =
    summary.utilityPassThroughLabel || "Utilities (added as billed)";
  const utilityPassThroughAmount = Number(summary.utilityPassThroughAmount ?? 0);
  const invoiceVatPassThroughLabel =
    summary.invoiceVatPassThroughLabel || "Invoice VAT (pass-through)";
  const invoiceVatPassThroughAmount = Number(
    summary.invoiceVatPassThroughAmount ?? summary.totalInvoiceVatInvoiced ?? 0
  );
  const commissionAmount = Number(summary.commissionAmount || 0);
  const commissionTaxAmount = Number(summary.commissionTaxAmount || 0);
  const commissionTaxRate = Number(summary.commissionTaxRate || 0);
  const totalInvoiceVatReceived = Number(
    summary.totalInvoiceVatReceived ?? totals.paidTax ?? 0
  );
  const hasInvoiceVatColumn =
    Number(summary.totalInvoiceVatInvoiced || 0) > 0 ||
    totalInvoiceVatReceived > 0 ||
    rows.some((row) => Number(row?.invoicedTax || 0) > 0 || Number(row?.paidTax || 0) > 0);
  const nonCommissionDeductions = Number(
    summary.nonCommissionDeductions ??
      summary.totalExpenses ??
      Math.max(printableDeductionsTotal - (commissionAmount + commissionTaxAmount), 0)
  );
  const directToLandlordAmount = Number(
    summary.directToLandlordCollections ??
      summary.directToLandlordOffsets ??
      summary.totalDirectToLandlordCollections ??
      printableDirectToLandlordTotal
  );
  const additionsAmount = Number(
    summary.additions ?? summary.totalAdditions ?? printableAdditionsTotal
  );
  const openingSettlementBalance = Number(
    summary.openingLandlordSettlementBalance ?? summary.openingSettlementBalance ?? 0
  );
  const commissionBaseLabel = summary.commissionBaseLabel || "Commission base";
  const commissionBaseAmount = Number(summary.commissionBaseAmount || 0);
  const settlement = resolveSettlementDisplay(summary);
  // settlement.amount is always a positive magnitude (see resolveSettlementDisplay) — when the
  // settlement is negative, nothing was actually transferred to the landlord this period, so the
  // "Total Income" breakdown must use 0 here, not the owed amount, or it double-counts the debt
  // as if it were received income.
  const managerTransferToLandlordThisPeriod = settlement.isNegative ? 0 : settlement.amount;

  const businessName =
    statement.business?.companyName || statement.business?.name || "Milik";
  const businessSlogan =
    statement.business?.slogan || "Modern Property Management";
  const businessLogo = statement.business?.logo || "";
  const businessPhone = statement.business?.phoneNo || statement.business?.phone || "";
  const businessEmail = statement.business?.email || "";
  const businessPostalAddress = buildBusinessPostalAddress(statement.business || {});
  const businessLocation = buildBusinessLocation(statement.business || {});

  const propertyName =
    statement.property?.propertyName ||
    statement.property?.name ||
    workspace.propertyLabel ||
    "Property";

  const landlordName =
    statement.landlord?.landlordName ||
    `${statement.landlord?.firstName || ""} ${statement.landlord?.lastName || ""}`.trim() ||
    workspace.landlordLabel ||
    "Landlord";

  return {
    workspace,
    statementPeriodLabel,
    workspaceHasRows,
    lines,
    rows,
    utilityColumns,
    depositColumns,
    statementColumns,
    utilityTotalsMap,
    totals,
    rawExpenseRows,
    rawAdditionRows,
    rawDirectToLandlordRows,
    rawAdvanceRecoveryRows,
    rawEarlyPayoutRows,
    additionRows,
    expenseRows,
    directToLandlordRows,
    advanceRecoveryRows,
    earlyPayoutRows,
    totalEarlyPayouts,
    totalAdvanceRecoveries,
    summary,
    isSelfManaged,
    depositSettlement,
    depositSettlementAllRows,
    depositSettlementTotals,
    depositSettlementAdditionRows,
    printableAdditionsTotal,
    printableDeductionsTotal,
    printableDirectToLandlordTotal,
    summaryBasisLabel,
    summaryBasisAmount,
    utilityPassThroughLabel,
    utilityPassThroughAmount,
    invoiceVatPassThroughLabel,
    invoiceVatPassThroughAmount,
    commissionAmount,
    commissionTaxAmount,
    commissionTaxRate,
    totalInvoiceVatReceived,
    hasInvoiceVatColumn,
    nonCommissionDeductions,
    directToLandlordAmount,
    additionsAmount,
    openingSettlementBalance,
    commissionBaseLabel,
    commissionBaseAmount,
    settlement,
    managerTransferToLandlordThisPeriod,
    businessName,
    businessSlogan,
    businessLogo,
    businessPhone,
    businessEmail,
    businessPostalAddress,
    businessLocation,
    propertyName,
    landlordName,
  };
};

const withStatementPrintRefs = (query) => query
  .populate(
    "property",
    "propertyCode propertyName name address city commissionPercentage commissionRecognitionBasis commissionPaymentMode commissionFixedAmount totalUnits"
  )
  .populate(
    "landlord",
    "firstName lastName landlordName email phone phoneNumber taxPin"
  )
  .populate("business", `${COMPANY_PRINT_FIELDS} slogan POBOX Street City updatedAt`)
  .lean();

// One query for many statements (bulk email attachments) — id → statement, ready for generateStatementPdf.
export const loadStatementsForPdf = async (statementIds = [], businessId) => {
  const rows = await withStatementPrintRefs(LandlordStatement.find({ _id: { $in: statementIds }, business: businessId }));
  return new Map(rows.map((row) => [String(row._id), row]));
};

export const generateStatementPdf = async (statementId, businessId, { statement: preloadedStatement } = {}) => {
  const statement = preloadedStatement || await withStatementPrintRefs(LandlordStatement.findOne({
    _id: statementId,
    business: businessId,
  }));

  if (!statement) { const e = new Error("Statement not found or access denied"); e.status = 404; throw e; }

  const companyUpdatedAt = statement.business?.updatedAt
    ?? (await Company.findById(businessId).select("updatedAt").lean())?.updatedAt;
  const cacheKey = buildStatementPdfCacheKey(statement, companyUpdatedAt);
  const cachedPdfBuffer = getCachedPdfBuffer(cacheKey);
  if (cachedPdfBuffer) return cachedPdfBuffer;
  // rendered by another worker, or before the last restart
  const diskPdf = await readCachedDocument(cacheKey, "pdf");
  if (diskPdf) {
    rememberPdfBuffer(cacheKey, diskPdf);
    return diskPdf;
  }

  if (pdfRenderPromises.has(cacheKey)) {
    return await pdfRenderPromises.get(cacheKey);
  }

  const renderPromise = (async () => {
    const {
      workspace,
      statementPeriodLabel,
      workspaceHasRows,
      lines,
      rows,
      utilityColumns,
      depositColumns,
      statementColumns,
      utilityTotalsMap,
      totals,
      rawExpenseRows,
      rawAdditionRows,
      rawDirectToLandlordRows,
      rawAdvanceRecoveryRows,
      rawEarlyPayoutRows,
      additionRows,
      expenseRows,
      directToLandlordRows,
      advanceRecoveryRows,
      earlyPayoutRows,
      totalEarlyPayouts,
      totalAdvanceRecoveries,
      summary,
      isSelfManaged,
      depositSettlement,
      depositSettlementAllRows,
      depositSettlementTotals,
      depositSettlementAdditionRows,
      printableAdditionsTotal,
      printableDeductionsTotal,
      printableDirectToLandlordTotal,
      summaryBasisLabel,
      summaryBasisAmount,
      utilityPassThroughLabel,
      utilityPassThroughAmount,
      invoiceVatPassThroughLabel,
      invoiceVatPassThroughAmount,
      commissionAmount,
      commissionTaxAmount,
      commissionTaxRate,
      totalInvoiceVatReceived,
      hasInvoiceVatColumn,
      nonCommissionDeductions,
      directToLandlordAmount,
      additionsAmount,
      openingSettlementBalance,
      commissionBaseLabel,
      commissionBaseAmount,
      settlement,
      managerTransferToLandlordThisPeriod,
      businessName,
      businessSlogan,
      businessLogo,
      businessPhone,
      businessEmail,
      businessPostalAddress,
      businessLocation,
      propertyName,
      landlordName,
    } = await buildStatementPrintModel(statement, statementId, businessId);
    const businessLogoEmbed = businessLogo ? await fetchLogoDataUri(businessLogo) : "";

    const isProvisional = statementTypeOf(statement) === "provisional";
    const scheduleRowsHtml = rows
      .map((row) => {
        // An empty vacant unit prints "-" like the screen; any row with money on it prints its figures
        const money = (value) => (isEmptyVacantRow(row) ? "-" : formatCurrency(value));
        return `
          <tr>
            <td>${esc(row.unit || row.unitNumber || "-")}</td>
            <td>${esc(row.accountNo || "-")}</td>
            <td>${esc(row.tenantName || "VACANT")}</td>
            <td class="num">${formatCurrency(row.perMonth || 0)}</td>
            <td class="num">${money(row.openingBalance ?? row.balanceBF ?? 0)}</td>
            <td class="num">${money(row.invoicedRent || 0)}</td>
            ${hasInvoiceVatColumn ? `<td class="num">${money(row.invoicedTax || 0)}</td>` : ""}
            ${statementColumns
              .map((column) => `<td class="num">${money(getRowStatementColumnAmount(row, column.key, "invoiced"))}</td>`)
              .join("")}
            <td class="num">${money(row.paidRent || row.rentPaid || 0)}</td>
            ${hasInvoiceVatColumn ? `<td class="num">${money(row.paidTax || 0)}</td>` : ""}
            ${statementColumns
              .map((column) => `<td class="num">${money(getRowStatementColumnAmount(row, column.key, "paid"))}</td>`)
              .join("")}
            <td class="num strong">${money(row.closingBalance ?? row.balanceCF ?? 0)}</td>
          </tr>
        `;
      })
      .join("");

    const html = `<!DOCTYPE html>
    <html>
      <head>
        <meta charset="utf-8" />
        <title>${isSelfManaged ? "Property Performance Statement" : "Landlord Statement"}</title>
        <style>
          ${BASE_CSS}
          @page { size: A4 landscape; margin: 8mm 6mm; }
          * { box-sizing: border-box; }
          body { margin: 0; padding: 0; font-family: "Inter", "Segoe UI", Arial, sans-serif; color: #111827; background: #ffffff; font-size: 9px; }
          .sheet { width: 100%; max-width: 285mm; margin: 0 auto; }
          .type-note { text-align: center; font-size: 8px; color: #64748b; margin: -2px 0 6px; }
          .provisional-mark { position: fixed; top: 42%; left: 0; right: 0; text-align: center; transform: rotate(-24deg); font-size: 96px; font-weight: 800; letter-spacing: .12em; color: rgba(248, 90, 0, 0.08); pointer-events: none; z-index: 0; }
          .header-table, .statement-table, .simple-table, .summary-table { width: 100%; border-collapse: collapse; }
          .header-table td { vertical-align: top; }
          .brand-cell { width: 78px; padding-right: 10px; }
          .brand-logo { width: 62px; height: 62px; object-fit: contain; }
          .brand-fallback { width: 62px; height: 62px; background: #0B3B2E; color: #fff; display: flex; align-items: center; justify-content: center; font-size: 22px; font-weight: 700; }
          .business-name { font-size: 18px; font-weight: 900; margin: 0 0 2px; color: #0B3B2E; letter-spacing: -0.3px; }
          .business-line { margin: 1px 0; color: #374151; font-size: 8.5px; }
          .accent-bar { height: 2px; background: #0B3B2E; border-radius: 1px; margin: 6px 0 8px; }
          .statement-title { text-align: center; font-size: 12px; font-weight: 900; margin: 6px 0 3px; text-transform: uppercase; color: #0B3B2E; letter-spacing: 0.04em; }
          .statement-subtitle { text-align: center; margin-bottom: 8px; font-size: 8.5px; color: #4b5563; }
          .meta-box { border: 1px solid #e5e7eb; padding: 5px 8px; margin-bottom: 8px; background: #f9fafb; display: flex; justify-content: space-between; align-items: flex-start; }
          .meta-block {}
          .meta-table { width: 100%; border-collapse: collapse; margin-bottom: 0; }
          .meta-table td { padding: 1px 4px; vertical-align: top; border: none; }
          .meta-label { width: 110px; font-weight: 800; text-transform: uppercase; font-size: 8px; color: #6b7280; letter-spacing: 0.08em; }
          .meta-value { font-weight: 700; font-size: 9px; color: #111827; }
          .period-cell { text-align: right; font-weight: 700; white-space: nowrap; font-size: 8.5px; color: #374151; }
          .period-badge { display: inline-block; background: #0B3B2E; color: #fff; padding: 2px 8px; font-size: 8px; font-weight: 800; letter-spacing: 0.06em; text-transform: uppercase; margin-bottom: 3px; }
          .section-title { margin: 12px 0 5px; font-size: 8.5px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.12em; color: #0B3B2E; border-bottom: 1.5px solid #0B3B2E; padding-bottom: 3px; }
          .memo-note { margin: 3px 0 0; font-size: 7.5px; color: #6b7280; font-style: italic; }
          table { width: 100%; border-collapse: collapse; }
          th, td { border: 1px solid #e5e7eb; padding: 3px 4px; vertical-align: middle; }
          th { background: #f4f7f5; color: #0B3B2E; font-weight: 700; font-size: 7px; text-transform: uppercase; letter-spacing: 0.06em; }
          .num { font-variant-numeric: tabular-nums; }
          .num { text-align: right; white-space: nowrap; }
          .center { text-align: center; }
          .muted { color: #6b7280; }
          .schedule-wrap { overflow: hidden; }
          .statement-table { font-size: 7.5px; table-layout: fixed; }
          .statement-table th, .statement-table td { padding: 2px 3px; word-break: break-word; }
          .statement-table thead tr:first-child th { text-align: center; }
          .totals-row td { font-weight: 700; background: #f4f7f5; border-top: 1.5px solid #111827; }
          /* small tables: short columns shrink to fit, the description / tenant column takes the rest */
          .simple-table th { width: 1%; white-space: nowrap; text-align: left; }
          .simple-table th.grow { width: auto; }
          .simple-table th.num { text-align: right; }
          .simple-table td { padding: 3px 6px; }
          .simple-table td:first-child { white-space: nowrap; }
          .simple-table tfoot td { font-weight: 700; background: #f4f7f5; }
          .two-col { width: 100%; border-collapse: collapse; margin-top: 8px; }
          .two-col > tbody > tr > td { width: 50%; vertical-align: top; border: none; padding: 0; }
          .two-col > tbody > tr > td:first-child { padding-right: 6px; }
          .two-col > tbody > tr > td:last-child { padding-left: 6px; }
          .summary-head { background: #0B3B2E; color: #ffffff; }
          .summary-head th { background: #0B3B2E; color: #ffffff; font-size: 8px; letter-spacing: 0.1em; }
          .summary-table td, .summary-table th { padding: 4px 5px; }
          .summary-table { width: 62%; }
          /* the closing notes and the footer travel together, so a page never holds just the footer */
          .endblock { break-inside: avoid; page-break-inside: avoid; }  /* a ledger width: label and figure stay close enough to read across */
          .summary-table .label { font-weight: 700; }
          .summary-table .final-row td { font-weight: 700; font-size: 10px; background: #f0faf5; }
          .summary-section td { background: #f4f7f5; font-size: 7.5px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.07em; color: #475569; padding: 5px 5px 3px; border-top: 1px solid #e2e8f0; }
          .summary-subtotal td { border-top: 1px solid #e2e8f0; font-weight: 700; color: #374151; }
          .summary-transfer td { font-weight: 800; font-size: 10.5px; background: #EDF5F1; color: #0B3B2E; border-top: 2px solid #0B3B2E; }
          .summary-total td { font-weight: 700; font-size: 11px; background: #0B3B2E; color: #ffffff; }
          .negative { color: #991b1b; }
          .footnote { margin-top: 8px; font-size: 7.5px; color: #6b7280; border-top: 1px solid #e5e7eb; padding-top: 4px; }

          /* ---- Pagination control ----
             Without these, tables that outgrow a page break at arbitrary points:
             column headers vanish on continuation pages, rows split in half, and a
             section title can be stranded at the foot of a page with its table on the
             next one. */
          thead { display: table-header-group; }   /* column headers repeat on every page a table spans */
          tfoot { display: table-row-group; }       /* a Total row prints once, at the true end — not per page fragment */
          tr { break-inside: avoid; page-break-inside: avoid; }   /* never split a row across pages */
          table { break-inside: auto; page-break-inside: auto; }  /* but let the table itself flow across pages */
          .section-title { break-inside: avoid; page-break-inside: avoid; break-after: avoid; page-break-after: avoid; }

          /* The Additions / Direct-Payments block is a two-cell table row, which cannot
             break across pages — a long list on either side forces the whole block to
             jump to the next page, orphaning both headings. Stack the two cells full
             width instead so each section paginates independently and cleanly. */
          .two-col, .two-col > tbody, .two-col > tbody > tr { display: block; width: 100%; }
          .two-col > tbody > tr > td { display: block; width: 100% !important; padding: 0 !important; }
          .two-col > tbody > tr > td:first-child { margin-bottom: 6px; }
        </style>
      </head>
      <body>
        <div class="sheet">
          ${letterheadHtml(
            { ...(statement.business || {}), logo: businessLogoEmbed || "" },
            {
              title: isSelfManaged ? "Property Statement" : "Landlord Statement",
              meta: [
                ["Statement no.", statement.statementNumber || "—"],
                ["Period", statementPeriodLabel],
                ["Generated", formatDate(statement.generatedAt || statement.updatedAt || new Date())],
              ],
              status: { label: statementTypeTitle(statement), tone: isProvisional ? "warning" : "success" },
              printed: false,
            }
          )}

          ${isProvisional ? `<div class="provisional-mark">PROVISIONAL</div>` : ""}
          ${isProvisional
            ? `<div class="type-note">As at ${esc(formatDateTime(statement.generatedAt || statement.updatedAt || new Date()))} · a preview, subject to change. Nothing has been paid or closed on it.</div>`
            : `<div class="type-note">Covers everything recorded up to ${esc(formatDateTime(statement.periodEnd))}. Anything recorded after that appears on the next statement.</div>`}

          <table class="meta-table" style="margin-bottom:8px">
            <tr>
              <td class="meta-label">Landlord / Owner</td>
              <td class="meta-value">${esc(landlordName)}</td>
              <td></td>
            </tr>
            ${statement.landlord?.taxPin ? `<tr>
              <td class="meta-label">Landlord KRA PIN</td>
              <td class="meta-value">${esc(statement.landlord.taxPin)}</td>
              <td></td>
            </tr>` : ""}
            <tr>
              <td class="meta-label">Property</td>
              <td class="meta-value">${esc(propertyName)}</td>
              <td></td>
            </tr>
          </table>

          <div class="section-title">Statement Schedule</div>
          <div class="schedule-wrap">
            <table class="statement-table">
              <thead>
                <tr>
                  <th rowspan="2">Unit</th>
                  <th rowspan="2">A/c No.</th>
                  <th rowspan="2">Tenant/Resident</th>
                  <th rowspan="2" class="num">Per Month</th>
                  <th rowspan="2" class="num">Balance B/F</th>
                  <th colspan="${1 + (hasInvoiceVatColumn ? 1 : 0) + statementColumns.length}">Amount Invoiced</th>
                  <th colspan="${1 + (hasInvoiceVatColumn ? 1 : 0) + statementColumns.length}">Amount Received</th>
                  <th rowspan="2" class="num">Balance C/F</th>
                </tr>
                <tr>
                  <th class="num">Rent</th>
                  ${hasInvoiceVatColumn ? `<th class="num">Rent VAT</th>` : ""}
                  ${statementColumns.map((column) => `<th class="num">${esc(column.label)}</th>`).join("")}
                  <th class="num">Rent</th>
                  ${hasInvoiceVatColumn ? `<th class="num">Rent VAT</th>` : ""}
                  ${statementColumns.map((column) => `<th class="num">${esc(column.label)}</th>`).join("")}
                </tr>
              </thead>
              <tbody>
                ${scheduleRowsHtml}
                <tr class="totals-row">
                  <td colspan="3" class="num">Total</td>
                  <td class="num">${formatCurrency(totals.perMonth || 0)}</td>
                  <td class="num">${formatCurrency(totals.openingBalance ?? summary.openingBalance ?? 0)}</td>
                  <td class="num">${formatCurrency(totals.invoicedRent ?? summary.rentInvoiced ?? 0)}</td>
                  ${hasInvoiceVatColumn ? `<td class="num">${formatCurrency(totals.invoicedTax ?? summary.totalInvoiceVatInvoiced ?? 0)}</td>` : ""}
                  ${statementColumns.map((column) => `<td class="num">${formatCurrency(column?.invoiced || 0)}</td>`).join("")}
                  <td class="num">${formatCurrency(totals.paidRent ?? summary.totalRentReceived ?? 0)}</td>
                  ${hasInvoiceVatColumn ? `<td class="num">${formatCurrency(totals.paidTax ?? totalInvoiceVatReceived ?? 0)}</td>` : ""}
                  ${statementColumns.map((column) => `<td class="num">${formatCurrency(column?.paid || 0)}</td>`).join("")}
                  <td class="num">${formatCurrency(totals.closingBalance ?? summary.closingBalance ?? 0)}</td>
                </tr>
              </tbody>
            </table>
          </div>

          <table class="two-col"><tbody><tr>
            <td>
              <div class="section-title">Additions</div>
              <table class="simple-table">
                <thead>
                  <tr><th>Date</th><th class="grow">Description</th><th class="num">Amount</th></tr>
                </thead>
                <tbody>${renderSimpleRows(additionRows, "No additions posted in this period")}</tbody>
                <tfoot>
                  <tr><td colspan="2" class="num">Total</td><td class="num">${formatCurrency(additionsAmount)}</td></tr>
                </tfoot>
              </table>

              <div class="section-title">Expenses & Deductions</div>
              <table class="simple-table">
                <thead>
                  <tr><th>Date</th><th class="grow">Description</th><th class="num">Amount</th></tr>
                </thead>
                <tbody>${renderSimpleRows(expenseRows, "No expenses or deductions posted in this period")}</tbody>
                <tfoot>
                  <tr><td colspan="2" class="num">Total</td><td class="num">${formatCurrency(printableDeductionsTotal)}</td></tr>
                </tfoot>
              </table>
            </td>
            <td>
              ${!isSelfManaged ? `
              <div class="section-title" style="color:#0B3B2E;border-color:#0B3B2E;">Payments Collected Directly by Landlord</div>
              ${directToLandlordRows.length === 0
                ? `<p style="font-size:9px;color:#64748b;padding:6px 0;">No payments collected directly by landlord this period.</p>`
                : `<table class="simple-table">
                <thead>
                  <tr><th>Date</th><th>Unit</th><th class="grow">Tenant</th><th>Type</th><th>Reference</th><th class="num">Amount</th></tr>
                </thead>
                <tbody>
                  ${directToLandlordRows.map((r) => `
                    <tr>
                      <td>${r.date ? formatDate(new Date(r.date)) : "-"}</td>
                      <td>${esc(r.unit || "-")}</td>
                      <td>${esc(r.tenantName || "-")}</td>
                      <td>${esc(r.typeLabel || r.paymentType || "Rent")}</td>
                      <td>${esc(r.receiptRef || "-")}</td>
                      <td class="num">${formatCurrency(r.amount)}</td>
                    </tr>`).join("")}
                </tbody>
                <tfoot>
                  <tr><td colspan="5" class="num">Total</td><td class="num">${formatCurrency(printableDirectToLandlordTotal)}</td></tr>
                </tfoot>
              </table>
              <p style="font-size:8.5px;color:#64748b;margin-top:4px;font-style:italic;">
                These amounts were received directly by you from tenants and are NOT included in the manager's remittance transfer.
              </p>`}
              ` : ""}

              ${earlyPayoutRows.length > 0 ? `
                <div class="section-title" style="color:#92400e;border-color:#92400e;">Early Payouts to Landlord</div>
                <table class="simple-table">
                  <thead><tr><th>Date</th><th class="grow">Description</th><th class="num">Amount</th></tr></thead>
                  <tbody>${renderSimpleRows(earlyPayoutRows, "No early payouts in this period")}</tbody>
                  <tfoot><tr><td colspan="2" class="num">Total</td><td class="num">${formatCurrency(totalEarlyPayouts)}</td></tr></tfoot>
                </table>` : ""}

              ${advanceRecoveryRows.length > 0 ? `
                <div class="section-title" style="color:#991b1b;border-color:#991b1b;">Advance Recoveries</div>
                <table class="simple-table">
                  <thead><tr><th>Date</th><th class="grow">Description</th><th class="num">Amount</th></tr></thead>
                  <tbody>${renderSimpleRows(advanceRecoveryRows, "No advance recoveries in this period")}</tbody>
                  <tfoot><tr><td colspan="2" class="num">Total</td><td class="num">${formatCurrency(totalAdvanceRecoveries)}</td></tr></tfoot>
                </table>` : ""}

              ${depositSettlementAdditionRows.length > 0 ? `
                <div class="section-title">Deposits You Now Hold</div>
                <table class="simple-table">
                  <thead>
                    <tr><th>#</th><th class="grow">Description</th><th class="num">Amount</th></tr>
                  </thead>
                  <tbody>
                    ${depositSettlementAdditionRows.map((item, i) => `
                      <tr>
                        <td class="muted" style="width:20px">${i + 1}</td>
                        <td>${esc(item.description || "Deposit remittance")}${item.unit ? ` <span style="font-size:7px;color:#6b7280;">(${esc(item.unit)})</span>` : ""}</td>
                        <td class="num" style="color:#065f46;">${formatCurrency(item.amount)}</td>
                      </tr>`).join("")}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td colspan="2" class="num" style="font-weight:700;">Total</td>
                      <td class="num" style="font-weight:700;">${formatCurrency(depositSettlementTotals.additions || 0)}</td>
                    </tr>
                  </tfoot>
                </table>` : ""}


              <div class="section-title">Statement Summary</div>
              <table class="summary-table">
                <thead class="summary-head">
                  <tr><th colspan="2">Settlement Summary</th></tr>
                </thead>
                <tbody>

                  <!-- COLLECTIONS -->
                  <tr class="summary-section"><td colspan="2">Collections</td></tr>
                  <tr><td class="label">${esc(summaryBasisLabel)}</td><td class="num">${formatCurrency(summaryBasisAmount)}</td></tr>
                  ${openingSettlementBalance !== 0 ? `<tr><td class="label">Opening balance carried forward</td><td class="num ${openingSettlementBalance < 0 ? "negative" : ""}">${formatCurrency(openingSettlementBalance)}</td></tr>` : ""}
                  ${additionsAmount > 0 ? `<tr><td class="label">Additions</td><td class="num">${formatCurrency(additionsAmount)}</td></tr>` : ""}
                  ${utilityPassThroughAmount > 0 ? `<tr><td class="label">${esc(utilityPassThroughLabel)}</td><td class="num">${formatCurrency(utilityPassThroughAmount)}</td></tr>` : ""}
                  ${invoiceVatPassThroughAmount > 0 ? `<tr><td class="label">${esc(invoiceVatPassThroughLabel)}</td><td class="num">${formatCurrency(invoiceVatPassThroughAmount)}</td></tr>` : ""}

                  <!-- FEES & DEDUCTIONS -->
                  ${(commissionAmount > 0 || nonCommissionDeductions > 0) ? `
                  <tr class="summary-section"><td colspan="2">${isSelfManaged ? "Deductions" : "Management Fees &amp; Deductions"}</td></tr>
                  ${commissionAmount > 0 ? `<tr><td class="label">Management commission</td><td class="num negative">(${formatCurrency(commissionAmount)})</td></tr>` : ""}
                  ${commissionTaxAmount > 0 ? `<tr><td class="label">VAT on management commission${commissionTaxRate > 0 ? ` (${commissionTaxRate}%)` : ""}</td><td class="num negative">(${formatCurrency(commissionTaxAmount)})</td></tr>` : ""}
                  ${nonCommissionDeductions > 0 ? `<tr><td class="label">${isSelfManaged ? "Expenses &amp; deductions" : "Other expenses &amp; deductions"}</td><td class="num negative">(${formatCurrency(nonCommissionDeductions)})</td></tr>` : ""}
                  ` : ""}

                  <!-- PRE-PAYOUT SUBTOTAL if there are payouts/recoveries -->
                  ${(totalEarlyPayouts > 0 || totalAdvanceRecoveries > 0) ? `
                  <tr class="summary-subtotal"><td class="label">Balance before payouts</td><td class="num">${formatCurrency(settlement.amount + totalEarlyPayouts + totalAdvanceRecoveries)}</td></tr>
                  ${totalEarlyPayouts > 0 ? `<tr><td class="label">Early payout already paid to you</td><td class="num negative">(${formatCurrency(totalEarlyPayouts)})</td></tr>` : ""}
                  ${totalAdvanceRecoveries > 0 ? `<tr><td class="label">Advance recovery deduction</td><td class="num negative">(${formatCurrency(totalAdvanceRecoveries)})</td></tr>` : ""}
                  ` : ""}

                  <!-- MANAGER TRANSFER (or, for a self-managed property, Net Operating Income) -->
                  <tr class="summary-transfer">
                    <td class="label">${isSelfManaged ? esc(settlement.label) : "Manager will transfer to you"}</td>
                    <td class="num ${settlement.isNegative ? "negative" : ""}">${settlement.isNegative ? `(${formatCurrency(settlement.amount)})` : formatCurrency(settlement.amount)}</td>
                  </tr>

                  <!-- TOTAL INCOME if direct collections exist (never applies to a self-managed
                       property — there's no manager to distinguish "direct" collections from) -->
                  ${(!isSelfManaged && directToLandlordAmount > 0) ? `
                  <tr class="summary-section"><td colspan="2">Your Total Income This Period</td></tr>
                  <tr><td class="label">Manager transfer to you</td><td class="num">${formatCurrency(managerTransferToLandlordThisPeriod)}</td></tr>
                  <tr><td class="label">Received directly from tenants</td><td class="num">${formatCurrency(directToLandlordAmount)}</td></tr>
                  ${settlement.isNegative ? `<tr><td class="label">Less: amount owed to manager</td><td class="num negative">(${formatCurrency(settlement.amount)})</td></tr>` : ""}
                  <tr class="summary-total">
                    <td class="label" style="padding-top:5px;padding-bottom:5px;">Total income this period</td>
                    <td class="num" style="padding-top:5px;padding-bottom:5px;">${formatCurrency(managerTransferToLandlordThisPeriod + directToLandlordAmount - (settlement.isNegative ? settlement.amount : 0))}</td>
                  </tr>
                  ` : ""}

                  <!-- DEPOSITS HELD note — not part of your income above; it's tenant money you now
                       hold on their behalf. Shown here only as a recap of the "Deposits You Now
                       Hold" table above; it does not add into any total on this page. -->
                  ${Number(depositSettlementTotals.additions || 0) > 0 ? `
                  <tr class="summary-section"><td colspan="2">Deposits You Now Hold</td></tr>
                  <tr><td class="label">Recognised this period (not income — held for tenants)</td><td class="num">${formatCurrency(depositSettlementTotals.additions || 0)}</td></tr>
                  ` : ""}

                  <!-- PREPAYMENTS HELD — rent tenants paid ahead of their bill. Only meaningful
                       under "on invoice allocation": there, this cash is deliberately excluded
                       from income/remittance above and recognised (and paid to you) in the
                       period the rent it covers actually falls due — shown here so it's never
                       silently missing from the document. Under "on receipt" the equivalent
                       credit balance is already included in income/remittance above, so
                       labelling it "not yet remitted" here would be wrong — omit it there. -->
                  ${(summary.prepaymentRecognition === "on_invoice_allocation" && Number(summary.unappliedPayments || 0) > 0) ? `
                  <tr class="summary-section"><td colspan="2">Prepayments Held</td></tr>
                  <tr><td class="label">Paid by tenants ahead of their rent bill (not yet due, not yet remitted)</td><td class="num">${formatCurrency(summary.unappliedPayments || 0)}</td></tr>
                  ` : ""}

                </tbody>
              </table>
            </td>
          </tr></tbody></table>

          <div class="endblock">
          ${settlement.isNegative ? `
          <div style="margin-top:18px;padding:10px 14px;border-left:3px solid #b91c1c;background:#fef2f2;">
            <div style="font-size:8px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#b91c1c;margin-bottom:5px;">Action Required</div>
            <div style="font-size:9px;color:#7f1d1d;line-height:1.55;">
              The landlord owes the manager <strong>${formatCurrency(settlement.amount)}</strong> for this period — collect from the landlord or offset against their next remittance.
            </div>
          </div>` : ""}

          ${statement.notes ? `
          <div style="margin-top:18px;padding:10px 14px;border-left:3px solid #0B3B2E;background:#f6faf8;">
            <div style="font-size:8px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#0B3B2E;margin-bottom:5px;">Notes to Landlord</div>
            <div style="font-size:9px;color:#1e293b;white-space:pre-line;line-height:1.55;">${esc(statement.notes)}</div>
          </div>` : ""}

          ${footerHtml(statement.business || {}, { left: `${businessName} · ${statement.statementNumber || ""}` })}
          </div>
        </div>
      </body>
    </html>`;

    await acquirePdfRenderSlot();
    let page = null;
    try {
      page = await createPage();

      page.setDefaultNavigationTimeout(30_000);
      page.setDefaultTimeout(30_000);

      await page.setContent(html, { waitUntil: "domcontentloaded" });

      const pdfBuffer = await withTimeout(
        page.pdf({
          format: "A4",
          landscape: true,
          printBackground: true,
          preferCSSPageSize: true,
          margin: { top: "8mm", right: "6mm", bottom: "8mm", left: "6mm" },
        }),
        RENDER_TIMEOUT_MS,
        "Statement PDF render timed out"
      );

      rememberPdfBuffer(cacheKey, pdfBuffer);
      writeCachedDocument(cacheKey, "pdf", Buffer.from(pdfBuffer)); // shared with every worker
      return pdfBuffer;
    } catch (error) {
      const msg = String(error?.message || "");
      const isBrowserDead =
        msg.includes("Protocol error") ||
        msg.includes("Target closed") ||
        msg.includes("Session closed") ||
        msg.includes("disconnected");
      if (isBrowserDead) await resetBrowser();
      throw error;
    } finally {
      if (page) { try { await page.close(); } catch {} }
      releasePdfRenderSlot();
    }
  })();

  pdfRenderPromises.set(cacheKey, renderPromise);

  try {
    return await renderPromise;
  } finally {
    pdfRenderPromises.delete(cacheKey);
  }
};

/**
 * Renders a statement's PDF in the background so the first Print/Download is instant (called after
 * approve / process). Waits for a free render slot like any print, so it never starves real requests
 * of more than one slot; failures are ignored — a later print simply renders on demand.
 */
export const warmStatementPdf = (statementId, businessId) => {
  // never launch Chrome from the test suite
  if (process.env.VITEST || process.env.NODE_ENV === "test" || process.env.DISABLE_PDF_WARM === "true") return;
  setTimeout(() => {
    generateStatementPdf(statementId, businessId).catch(() => {});
  }, 1500).unref?.();
};

export default { generateStatementPdf, sanitizePrintableSections, isPdfCached, buildStatementPrintModel };
