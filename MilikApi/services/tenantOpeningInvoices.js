// A new tenant's opening invoices: the first month's rent (prorated from the move-in day), the tenant's
// billed utilities, the deposit and any other deposits. Built here from the saved tenant so every client
// (web Add Tenant, mobile app) posts exactly the same invoices — same dates, descriptions, accounts and
// metadata — through the ordinary batch invoice path (createTenantInvoicesBatch).
//
// Mirrors what MilikClient/src/pages/Tenants/AddTenant.jsx built in the browser: dated to the 1st of the
// move-in month at midnight Nairobi time, due on the 5th, described "Dec/26 Rent - A1".
import mongoose from "mongoose";
import Tenant from "../models/Tenant.js";
import Unit from "../models/Unit.js";
import Property from "../models/Property.js";
import CompanySettings from "../models/CompanySettings.js";
import TenantInvoice from "../models/TenantInvoice.js";
import { createError } from "../utils/error.js";

const KENYA_OFFSET_MS = 3 * 60 * 60 * 1000;
const DUE_DAY = 5;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const idOf = (v) => String(v?._id || v || "");

const slugify = (value) =>
  String(value || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "other";

/** The calendar day in Nairobi of a stored date: { year, month (0-11), day }. */
export const kenyaDay = (value) => {
  const d = new Date(new Date(value).getTime() + KENYA_OFFSET_MS);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth(), day: d.getUTCDate() };
};

/** Midnight in Nairobi on the 1st of the month, as the web stored it (21:00 UTC the day before). */
const kenyaMonthStart = (year, month) => new Date(Date.UTC(year, month, 1) - KENYA_OFFSET_MS);
const dueDateFor = (year, month) => {
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return `${year}-${String(month + 1).padStart(2, "0")}-${String(Math.min(DUE_DAY, last)).padStart(2, "0")}`;
};
const describe = (year, month, label) => `${MONTHS[month]}/${String(year).slice(-2)} ${String(label || "Charge").trim()}`;

const depositHolder = (value) => (String(value || "").trim().toLowerCase() === "landlord" ? "landlord" : "manager");

/** First-month rent, prorated when the tenant moves in after the 1st. */
export const proration = ({ moveInDate, rent }) => {
  if (!moveInDate || !(Number(rent) > 0)) return null;
  const { year, month, day } = kenyaDay(moveInDate);
  if (day === 1) return null;
  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const remainingDays = daysInMonth - day + 1;
  return { daysInMonth, remainingDays, proratedAmount: round2((Number(rent) / daysInMonth) * remainingDays) };
};

const loadContext = async ({ businessId, tenantId }) => {
  if (!mongoose.Types.ObjectId.isValid(String(tenantId || ""))) throw createError(400, "Invalid tenant");
  const tenant = await Tenant.findOne({ _id: tenantId, business: businessId })
    .select("name tenantCode unit rent depositAmount depositHeldBy otherDeposits utilities moveInDate status")
    .lean();
  if (!tenant) throw createError(404, "Tenant not found");
  const unit = tenant.unit ? await Unit.findOne({ _id: tenant.unit, business: businessId }).select("unitNumber name property").lean() : null;
  if (!unit) throw createError(400, "This tenant has no unit, so there is nothing to invoice.");
  const [property, settings] = await Promise.all([
    Property.findOne({ _id: unit.property, business: businessId }).select("landlords").lean(),
    CompanySettings.findOne({ company: businessId }).select("depositTypes").lean(),
  ]);
  const first = property?.landlords?.[0];
  const landlord = idOf(first?.landlordId) || null;
  if (!property || !landlord) throw createError(400, "The tenant's property has no landlord, so opening invoices can't be posted.");
  return { tenant, unit, property, landlord, depositTypes: settings?.depositTypes || [] };
};

const utilityRowsOf = (tenant) =>
  (Array.isArray(tenant.utilities) ? tenant.utilities : [])
    .filter((u) => u && !u.isIncluded && Number(u.unitCharge || 0) > 0)
    .map((u) => ({ label: String(u.utilityLabel || u.utility || "Utility").trim(), amount: round2(u.unitCharge) }));

const otherDepositsOf = (tenant) =>
  (Array.isArray(tenant.otherDeposits) ? tenant.otherDeposits : [])
    .map((dep, index) => ({ dep, index }))
    .filter(({ dep }) => dep?.depositType && Number(dep.amount || 0) > 0);

/**
 * What can be invoiced, for the client to show as a checklist: [{ key, title, amount, detail }].
 * `firstMonthRent` overrides the prorated first-month figure (the web form lets the user type it).
 */
export const getOpeningInvoicePlan = async ({ businessId, tenantId, firstMonthRent = null }) => {
  const ctx = await loadContext({ businessId, tenantId });
  const { tenant, unit } = ctx;
  const unitName = unit.unitNumber || unit.name || "";
  const prorated = proration(tenant);
  const override = firstMonthRent === null || firstMonthRent === undefined || firstMonthRent === "" ? NaN : Number(firstMonthRent);
  const rentAmount = round2(prorated ? (Number.isFinite(override) && override >= 0 ? override : prorated.proratedAmount) : tenant.rent);
  const utilityRows = utilityRowsOf(tenant);
  const items = [];

  if (rentAmount > 0) {
    items.push({
      key: "rent", title: "Rent", amount: rentAmount, isProrated: !!prorated,
      detail: prorated
        ? `Prorated first month (${prorated.remainingDays} of ${prorated.daysInMonth} days)${unitName ? ` · ${unitName}` : ""}`
        : `Monthly rent${unitName ? ` for ${unitName}` : ""}`,
    });
  }
  const utilityTotal = round2(utilityRows.reduce((sum, r) => sum + r.amount, 0));
  if (utilityTotal > 0) items.push({ key: "utility", title: "Utilities", amount: utilityTotal, detail: utilityRows.map((r) => r.label).join(", ") });
  if (Number(tenant.depositAmount || 0) > 0) {
    items.push({
      key: "deposit", title: "Deposit", amount: round2(tenant.depositAmount),
      detail: `Held by ${depositHolder(tenant.depositHeldBy) === "landlord" ? "the landlord" : "the management company"}`,
    });
  }
  otherDepositsOf(tenant).forEach(({ dep, index }) => {
    items.push({
      key: `other_deposit_${index}`, title: dep.depositType, amount: round2(dep.amount),
      detail: dep.refundable !== false ? "Refundable deposit" : "Non-refundable charge",
    });
  });

  return { ...ctx, unitName, prorated, rentAmount, utilityRows, items };
};

/** Keys of opening invoices this tenant already has, so a repeat request never bills twice. */
const alreadyBilledKeys = async ({ businessId, tenant, year, month }) => {
  const rows = await TenantInvoice.find({
    business: businessId,
    tenant: tenant._id,
    status: { $nin: ["cancelled", "reversed", "void", "voided"] },
    category: { $in: ["RENT_CHARGE", "UTILITY_CHARGE", "DEPOSIT_CHARGE"] },
  }).select("category invoiceDate metadata.billItemKey").lean();
  const inMonth = (d) => { const k = kenyaDay(d); return k.year === year && k.month === month; };
  const keys = new Set();
  rows.forEach((r) => {
    const billKey = String(r.metadata?.billItemKey || "");
    if (r.category === "RENT_CHARGE" && inMonth(r.invoiceDate)) keys.add("rent");
    if (r.category === "UTILITY_CHARGE" && inMonth(r.invoiceDate)) keys.add(`bill:${billKey}`);
    if (r.category === "DEPOSIT_CHARGE") keys.add(`bill:${billKey}`);
  });
  return keys;
};

/**
 * The batch invoice payloads for the chosen keys, exactly as the web built them. Throws 409 when every
 * chosen invoice already exists (a second tap, or a retry after a slow network).
 */
export const buildOpeningInvoices = async ({ businessId, tenantId, keys = [], firstMonthRent = null, actorId = null }) => {
  const plan = await getOpeningInvoicePlan({ businessId, tenantId, firstMonthRent });
  const { tenant, unit, landlord, unitName, rentAmount, utilityRows, depositTypes } = plan;
  const chosen = new Set((Array.isArray(keys) ? keys : []).map(String));
  const offered = new Set(plan.items.map((i) => i.key));
  if (![...chosen].some((k) => offered.has(k))) throw createError(400, "Choose at least one invoice to post.");

  const { year, month } = kenyaDay(tenant.moveInDate || new Date());
  const billed = await alreadyBilledKeys({ businessId, tenant, year, month });
  const holder = depositHolder(tenant.depositHeldBy);
  const ledgerMode = holder === "landlord" ? "off_ledger" : undefined;
  const base = {
    business: String(businessId),
    property: idOf(unit.property),
    landlord,
    tenant: String(tenant._id),
    unit: String(unit._id),
    invoiceDate: kenyaMonthStart(year, month),
    dueDate: dueDateFor(year, month),
    ...(actorId ? { createdBy: actorId } : {}),
  };
  const items = [];
  const skipped = [];

  if (chosen.has("rent") && rentAmount > 0) {
    if (billed.has("rent")) skipped.push("Rent");
    else items.push({
      ...base, category: "RENT_CHARGE", amount: rentAmount,
      description: describe(year, month, `Rent - ${unitName}`),
      metadata: { billItemKey: "rent", billItemLabel: "Rent", invoicePriorityCategory: "rent" },
    });
  }
  if (chosen.has("utility")) {
    utilityRows.forEach((row) => {
      const billItemKey = `utility:${slugify(row.label)}`;
      if (billed.has(`bill:${billItemKey}`)) { skipped.push(row.label); return; }
      items.push({
        ...base, category: "UTILITY_CHARGE", amount: row.amount,
        description: describe(year, month, row.label),
        metadata: {
          billItemKey, billItemLabel: row.label, utilityType: row.label, meterUtilityType: row.label,
          statementUtilityType: row.label, invoicePriorityCategory: "utility",
        },
      });
    });
  }
  if (chosen.has("deposit") && Number(tenant.depositAmount || 0) > 0) {
    if (billed.has("bill:deposit:security")) skipped.push("Deposit");
    else items.push({
      ...base, category: "DEPOSIT_CHARGE", amount: round2(tenant.depositAmount),
      depositHeldBy: holder, ledgerMode,
      description: `Security deposit - ${unitName}`.trim(),
      metadata: {
        billItemKey: "deposit:security", billItemLabel: "Security Deposit", invoicePriorityCategory: "deposit",
        depositHeldBy: holder, ledgerMode,
      },
    });
  }
  // Same category, account and metadata shape as the Tenant Deposits module uses for configured deposit types
  otherDepositsOf(tenant).forEach(({ dep, index }) => {
    if (!chosen.has(`other_deposit_${index}`)) return;
    const catalog = depositTypes.find((c) => c?.name === dep.depositType);
    const billItemKey = `deposit:${slugify(catalog?.code || dep.depositType)}`;
    if (billed.has(`bill:${billItemKey}`)) { skipped.push(dep.depositType); return; }
    items.push({
      ...base, category: "DEPOSIT_CHARGE", amount: round2(dep.amount),
      depositHeldBy: holder, ledgerMode,
      description: `${dep.depositType} - ${unitName}`.trim(),
      metadata: {
        billItemKey, billItemLabel: dep.depositType,
        depositTypeId: catalog?._id ? String(catalog._id) : "", depositTypeCode: catalog?.code || "",
        depositTypeName: dep.depositType, refundable: dep.refundable !== false,
        invoicePriorityCategory: "deposit", sourceTransactionType: "tenant_onboarding",
        includeInLandlordStatement: false, includeInCategoryTotals: false,
        depositHeldBy: holder, ledgerMode,
      },
    });
  });

  if (!items.length) {
    throw createError(409, skipped.length ? `Already invoiced: ${skipped.join(", ")}.` : "Nothing to invoice.");
  }
  return { items, skipped };
};
