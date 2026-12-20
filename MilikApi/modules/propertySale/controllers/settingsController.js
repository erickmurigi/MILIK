import mongoose from "mongoose";
import { createError } from "../../../utils/error.js";
import SaleSettings from "../models/SaleSettings.js";
import ChartOfAccount from "../../../models/ChartOfAccount.js";
import { currentUserId, resolveActiveBusinessId } from "../services/businessScope.js";
import { invalidateAgentVisibilityCache } from "../middleware/agentScope.js";
import { sanitizeTypeConfig } from "../services/listingAttributes.js";
import { WHT_MAX_RATE } from "../../../utils/withholdingTax.js";
import { resyncOpenCommissionReleaseSchedules } from "../services/commissionReleaseService.js";
import { recalculateOwnerCommissionsForBusiness } from "../services/commissionRecalculateService.js";
import { resyncOpenCommissionWht } from "../services/commissionWht.js";
import { listPSAccountTemplates, validatePSAccountOverride, clearPSAccountCache, resolvePSAccount } from "../services/propertySaleAccountingService.js";

const ensureSettings = async (business) => {
  let s = await SaleSettings.findOne({ business });
  if (!s) s = await SaleSettings.create({ business });
  return s;
};

const DEFAULT_SEEDS = {
  pipelineStages: [
    { name: "New", order: 0 }, { name: "Contacted", order: 1 }, { name: "Qualified", order: 2 },
    { name: "Site Visited", order: 3 }, { name: "Proposal Sent", order: 4 },
    { name: "Negotiating", order: 5 }, { name: "Converted", order: 6 }, { name: "Lost", order: 7 },
  ],
  leadSources:   [
    { name: "Walk In" }, { name: "Referral" }, { name: "Online" },
    { name: "Social Media" }, { name: "Agent" }, { name: "Cold Call" }, { name: "Other" },
  ],
  customerTypes: [
    { name: "Investor" }, { name: "End User" }, { name: "Agent" },
  ],
  propertyTypes: [
    { name: "Plot" }, { name: "House" }, { name: "Apartment" },
    { name: "Commercial" }, { name: "Land" }, { name: "Other" },
  ],
  saleChargeTypes: [
    { code: "water_deposit",       name: "Water Deposit",         treatment: "deposit_liability" },
    { code: "electricity_deposit", name: "Electricity Deposit",   treatment: "deposit_liability" },
    { code: "survey_fee",          name: "Survey Fee",            treatment: "fee_income" },
    { code: "service_charge_deposit", name: "Service Charge Deposit", treatment: "deposit_liability" },
  ],
};

// Reserved — this obligation is always the deal/offer's own price field (agreedPrice/offerAmount),
// never a row in SaleSettings.saleChargeTypes.
const RESERVED_CHARGE_TYPE_CODE = "purchase_price";
// Reserved — a payment's overflow beyond every current obligation (see chargeTypes.js's
// UNAPPLIED_CHARGE_TYPE_CODE), never a row in SaleSettings.saleChargeTypes.
const RESERVED_UNAPPLIED_CODE = "unapplied";

export const getSettings = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const settings = await ensureSettings(business);
    res.json({ settings });
  } catch (err) { next(err); }
};

const makeAdd = (collKey) => async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const name = String(req.body?.name || "").trim();
    if (!name) return next(createError(400, "Name is required"));
    const settings = await ensureSettings(business);
    if (settings[collKey].some((i) => i.name.toLowerCase() === name.toLowerCase() && i.isActive !== false)) {
      return next(createError(400, `"${name}" already exists`));
    }
    const order = req.body?.order != null ? Number(req.body.order) : settings[collKey].length;
    settings[collKey].push({ _id: new mongoose.Types.ObjectId(), name, order, isActive: true });
    await settings.save();
    res.status(201).json({ settings });
  } catch (err) { next(err); }
};

const makeUpdate = (collKey) => async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const settings = await SaleSettings.findOne({ business });
    if (!settings) return next(createError(404, "Settings not found"));
    const item = settings[collKey].id(req.params.itemId);
    if (!item) return next(createError(404, "Item not found"));
    if (req.body?.name     !== undefined) item.name     = String(req.body.name || "").trim();
    if (req.body?.order    !== undefined) item.order    = Number(req.body.order);
    if (req.body?.isActive !== undefined) item.isActive = Boolean(req.body.isActive);
    await settings.save();
    res.json({ settings });
  } catch (err) { next(err); }
};

const makeArchive = (collKey) => async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const settings = await SaleSettings.findOne({ business });
    if (!settings) return next(createError(404, "Settings not found"));
    const item = settings[collKey].id(req.params.itemId);
    if (!item) return next(createError(404, "Item not found"));
    item.isActive = false;
    await settings.save();
    res.json({ settings, message: "Item archived" });
  } catch (err) { next(err); }
};

export const addPipelineStage    = makeAdd("pipelineStages");
export const updatePipelineStage = makeUpdate("pipelineStages");
export const archivePipelineStage = makeArchive("pipelineStages");

export const addLeadSource    = makeAdd("leadSources");
export const updateLeadSource = makeUpdate("leadSources");
export const archiveLeadSource = makeArchive("leadSources");

export const addCustomerType    = makeAdd("customerTypes");
export const updateCustomerType = makeUpdate("customerTypes");
export const archiveCustomerType = makeArchive("customerTypes");

// Property types also carry extra field definitions and hidden standard fields (see services/listingAttributes.js)
export const addPropertyType = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const name = String(req.body?.name || "").trim();
    if (!name) return next(createError(400, "Name is required"));
    const config = sanitizeTypeConfig({ fields: req.body?.fields ?? [], hiddenFields: req.body?.hiddenFields ?? [] });
    if (config.error) return next(createError(400, config.error));
    const settings = await ensureSettings(business);
    if (settings.propertyTypes.some((i) => i.name.toLowerCase() === name.toLowerCase() && i.isActive !== false)) {
      return next(createError(400, `"${name}" already exists`));
    }
    settings.propertyTypes.push({ _id: new mongoose.Types.ObjectId(), name, isActive: true, fields: config.fields, hiddenFields: config.hiddenFields });
    await settings.save();
    res.status(201).json({ settings });
  } catch (err) { next(err); }
};

export const updatePropertyType = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const settings = await SaleSettings.findOne({ business });
    if (!settings) return next(createError(404, "Settings not found"));
    const item = settings.propertyTypes.id(req.params.itemId);
    if (!item) return next(createError(404, "Item not found"));
    const config = sanitizeTypeConfig({ fields: req.body?.fields, hiddenFields: req.body?.hiddenFields });
    if (config.error) return next(createError(400, config.error));
    if (req.body?.name !== undefined) {
      const name = String(req.body.name || "").trim();
      if (!name) return next(createError(400, "Name is required"));
      item.name = name;
    }
    if (req.body?.isActive !== undefined) item.isActive = Boolean(req.body.isActive);
    if (config.fields !== undefined) item.fields = config.fields;
    if (config.hiddenFields !== undefined) item.hiddenFields = config.hiddenFields;
    await settings.save();
    res.json({ settings });
  } catch (err) { next(err); }
};
export const archivePropertyType = makeArchive("propertyTypes");

// Charge types also carry a `code` (stable, immutable once created — referenced by
// SaleDeal.additionalCharges/SalePayment.allocations) and a `treatment`, so they get the same
// custom add/update propertyTypes has rather than the generic name-only makeAdd/makeUpdate.
// Archive-only (makeArchive below), never a hard delete, so a historical deal/payment's stored
// `code` string never goes stale or ambiguous.
const CHARGE_CALC_METHODS = ["fixed", "percentage_of_price", "per_area", "monthly_fee_multiple"];

export const addChargeType = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const code = String(req.body?.code || "").trim().toLowerCase();
    const name = String(req.body?.name || "").trim();
    const treatment = req.body?.treatment === "fee_income" ? "fee_income" : "deposit_liability";
    const calcMethod = CHARGE_CALC_METHODS.includes(req.body?.calcMethod) ? req.body.calcMethod : "fixed";
    const calcValue = calcMethod === "fixed" ? null : (Number.isFinite(Number(req.body?.calcValue)) ? Number(req.body.calcValue) : null);
    if (!code) return next(createError(400, "Code is required"));
    if (!name) return next(createError(400, "Name is required"));
    if (code === RESERVED_CHARGE_TYPE_CODE) return next(createError(400, `"${RESERVED_CHARGE_TYPE_CODE}" is reserved for the purchase price and can't be used as a charge type code`));
    if (code === RESERVED_UNAPPLIED_CODE) return next(createError(400, `"${RESERVED_UNAPPLIED_CODE}" is reserved for unapplied/advance credit and can't be used as a charge type code`));
    if (calcMethod !== "fixed" && calcValue === null) return next(createError(400, "A value is required for this calculation method"));
    const settings = await ensureSettings(business);
    // Checked against EVERY row, active or archived — a code is permanent once issued, so it can
    // never be reused for a different charge type even after the original is archived.
    if (settings.saleChargeTypes.some((i) => i.code === code)) {
      return next(createError(400, `Code "${code}" already exists`));
    }
    settings.saleChargeTypes.push({
      _id: new mongoose.Types.ObjectId(), code, name, treatment, isActive: true,
      calcMethod, calcValue, allowTBA: Boolean(req.body?.allowTBA),
    });
    await settings.save();
    res.status(201).json({ settings });
  } catch (err) { next(err); }
};

export const updateChargeType = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const settings = await SaleSettings.findOne({ business });
    if (!settings) return next(createError(404, "Settings not found"));
    const item = settings.saleChargeTypes.id(req.params.itemId);
    if (!item) return next(createError(404, "Item not found"));
    // code is deliberately not editable here — see the comment above addChargeType.
    if (req.body?.name !== undefined) {
      const name = String(req.body.name || "").trim();
      if (!name) return next(createError(400, "Name is required"));
      item.name = name;
    }
    if (req.body?.treatment !== undefined) item.treatment = req.body.treatment === "fee_income" ? "fee_income" : "deposit_liability";
    if (req.body?.isActive !== undefined) item.isActive = Boolean(req.body.isActive);
    if (req.body?.calcMethod !== undefined) {
      const calcMethod = CHARGE_CALC_METHODS.includes(req.body.calcMethod) ? req.body.calcMethod : "fixed";
      const calcValue = calcMethod === "fixed" ? null : (Number.isFinite(Number(req.body?.calcValue)) ? Number(req.body.calcValue) : null);
      if (calcMethod !== "fixed" && calcValue === null) return next(createError(400, "A value is required for this calculation method"));
      item.calcMethod = calcMethod;
      item.calcValue = calcValue;
    }
    if (req.body?.allowTBA !== undefined) item.allowTBA = Boolean(req.body.allowTBA);
    await settings.save();
    res.json({ settings });
  } catch (err) { next(err); }
};
export const archiveChargeType = makeArchive("saleChargeTypes");

export const updateCommissionDefaults = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const settings = await ensureSettings(business);
    const { rate, commissionType, whtRate } = req.body;
    const whtBefore = settings.commissionDefaults.whtRate;
    if (rate           != null) settings.commissionDefaults.rate           = Number(rate);
    if (commissionType != null) settings.commissionDefaults.commissionType = commissionType;
    if (whtRate != null) {
      const rateNumber = Number(whtRate);
      if (whtRate === "" || !Number.isFinite(rateNumber) || rateNumber < 0 || rateNumber > WHT_MAX_RATE) {
        return next(createError(400, `Withholding tax rate must be between 0 and ${WHT_MAX_RATE}%.`));
      }
      settings.commissionDefaults.whtRate = rateNumber;
    }
    await settings.save();
    // Open commissions on the company default follow it (agents with their own rule, and overrides, don't)
    if (whtRate != null && Number(whtBefore) !== settings.commissionDefaults.whtRate) {
      await resyncOpenCommissionWht({ business, userId: currentUserId(req) });
    }
    res.json({ settings });
  } catch (err) { next(err); }
};

// The company's own agency-commission rate (as the owner's selling agent) — independent of commissionDefaults,
// which is the broker/SaleAgent rate. No WHT here: this is the company's own revenue, never paid out.
export const updateOwnerCommissionDefaults = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const settings = await ensureSettings(business);
    const { rate, commissionType } = req.body;
    const before = { rate: settings.ownerCommissionDefaults.rate, commissionType: settings.ownerCommissionDefaults.commissionType };
    if (rate           != null) settings.ownerCommissionDefaults.rate           = Number(rate);
    if (commissionType != null) settings.ownerCommissionDefaults.commissionType = commissionType;
    await settings.save();

    // Every still-open agency commission picks up the new rate immediately — otherwise a commission
    // created before this correction stays stuck at the old figures forever (the manual Recalculate
    // action is only a fallback now, not the normal way this happens).
    const changed = before.rate !== settings.ownerCommissionDefaults.rate || before.commissionType !== settings.ownerCommissionDefaults.commissionType;
    if (changed) {
      await recalculateOwnerCommissionsForBusiness({
        businessId: business, userId,
        rate: settings.ownerCommissionDefaults.rate,
        commissionType: settings.ownerCommissionDefaults.commissionType,
      });
    }

    res.json({ settings });
  } catch (err) { next(err); }
};

// A schedule's tiers must be ascending by threshold, and each tier's releasePct is a CUMULATIVE target
// (not an incremental share — 30%->25% then 100%->100% means "25% of the commission has been released
// by 30% paid, then the rest by 100% paid", not "25% + 100%"), so releasePct must also be non-decreasing
// as the threshold rises. A schedule that never reaches 100% cumulative is valid on purpose — an
// unreached remainder simply never auto-releases until more tiers are added, so a partial/in-progress
// config is never hard-blocked.
// Exported for dealsController/commissionsController/ownerCommissionsController — a deal-level
// release-schedule override uses the exact same validation as the company-wide settings form.
export const tiersProblem = (tiers, label) => {
  if (!Array.isArray(tiers)) return `${label} must be a list`;
  let lastThreshold = -1;
  let lastRelease = -1;
  for (const t of tiers) {
    const threshold = Number(t?.thresholdPct);
    const release   = Number(t?.releasePct);
    if (!Number.isFinite(threshold) || threshold < 0 || threshold > 100) return `${label}: each threshold must be between 0 and 100`;
    if (!Number.isFinite(release) || release < 0 || release > 100) return `${label}: each release % must be between 0 and 100`;
    if (threshold <= lastThreshold) return `${label}: thresholds must be in ascending order`;
    if (release < lastRelease) return `${label}: cumulative release % can't decrease at a later threshold`;
    lastThreshold = threshold;
    lastRelease = release;
  }
  return null;
};

// Company-wide switch: staged/tiered release of owner commission and broker commission, keyed off the
// buyer's cumulative % of agreedPrice paid on a deal
export const updateCommissionReleaseSchedule = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const { enabled, ownerCommissionTiers = [], brokerCommissionTiers = [] } = req.body;
    if (typeof enabled !== "boolean") return next(createError(400, "enabled must be true or false"));
    const ownerError  = tiersProblem(ownerCommissionTiers, "Owner commission tiers");
    if (ownerError) return next(createError(400, ownerError));
    const brokerError = tiersProblem(brokerCommissionTiers, "Broker commission tiers");
    if (brokerError) return next(createError(400, brokerError));

    const settings = await ensureSettings(business);
    settings.commissionReleaseSchedule = {
      enabled,
      ownerCommissionTiers:  ownerCommissionTiers.map((t) => ({ thresholdPct: Number(t.thresholdPct), releasePct: Number(t.releasePct) })),
      brokerCommissionTiers: brokerCommissionTiers.map((t) => ({ thresholdPct: Number(t.thresholdPct), releasePct: Number(t.releasePct) })),
    };
    await settings.save();

    // Every still-open staged commission picks up this new schedule immediately — a tier added/edited
    // here shouldn't only apply to commissions created from now on. Already-accrued tiers are never
    // disturbed (see foldScheduleUpdate). This also catches up any tier that's already eligible against
    // a deal's current payment progress (see the function's own doc comment) — so this call can now post
    // GL, not just update a schedule field.
    await resyncOpenCommissionReleaseSchedules({
      businessId: business,
      ownerCommissionTiers: settings.commissionReleaseSchedule.ownerCommissionTiers,
      brokerCommissionTiers: settings.commissionReleaseSchedule.brokerCommissionTiers,
      userId,
    });

    res.json({ settings });
  } catch (err) { next(err); }
};

// Withholding tax % payers usually deduct from the agency commission they pay the company
export const updateCommissionReceiptDefaults = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const rate = Number(req.body?.whtRate);
    if (!Number.isFinite(rate) || rate < 0 || rate > 100) return next(createError(400, "Tax withheld must be a percentage from 0 to 100"));
    const settings = await ensureSettings(business);
    settings.commissionReceiptDefaults = { whtRate: Math.round(rate * 100) / 100 };
    await settings.save();
    res.json({ settings });
  } catch (err) { next(err); }
};

// Company-editable Offer Letter template — one continuous document (see SaleSettings.js's comment).
// A non-empty body must still contain the {chargesTable} marker: without it the itemized charges and
// total payable would never print at all, defeating the doc's "Critical System Requirement".
export const updateOfferLetterTemplate = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const body = String(req.body?.body ?? "").trim().slice(0, 8000);
    if (body && !body.includes("{chargesTable}")) {
      return next(createError(400, "The template must include the {chargesTable} placeholder somewhere, so the itemized charges still print"));
    }
    const settings = await ensureSettings(business);
    settings.offerLetterTemplate = { body };
    await settings.save();
    res.json({ settings });
  } catch (err) { next(err); }
};

export const updateSaleAgreementTemplate = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const body = String(req.body?.body ?? "").trim().slice(0, 12000);
    if (body && !body.includes("{paymentScheduleTable}")) {
      return next(createError(400, "The template must include the {paymentScheduleTable} placeholder somewhere, so the purchase price and charges still print"));
    }
    const settings = await ensureSettings(business);
    settings.saleAgreementTemplate = { body };
    await settings.save();
    res.json({ settings });
  } catch (err) { next(err); }
};

// Company-wide revenue goals shown against reportsController.getSalesReport's actual figures on the
// dashboard. Either value may be left blank (null) — the dashboard widget only renders once at least
// one is set.
const optionalNonNegative = (v) => {
  if (v === "" || v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : NaN;
};
export const updateSalesTargets = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const monthlyRevenue = optionalNonNegative(req.body?.monthlyRevenue);
    const annualRevenue = optionalNonNegative(req.body?.annualRevenue);
    if (Number.isNaN(monthlyRevenue) || Number.isNaN(annualRevenue)) {
      return next(createError(400, "Targets must be non-negative numbers, or blank"));
    }
    const settings = await ensureSettings(business);
    settings.salesTargets = { monthlyRevenue, annualRevenue };
    await settings.save();
    res.json({ settings });
  } catch (err) { next(err); }
};

const REMINDER_CHANNELS = ["auto", "sms", "email", "both"];

// Company-wide switch: an automatic daily reminder (SMS/email) for overdue schedule installments —
// off by default, since this sends real messages to buyers (see services/overdueReminderService.js).
// `channel` defaults to "auto" (send through whatever's actually configured) when omitted.
export const updateAutoOverdueReminders = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    if (typeof req.body?.enabled !== "boolean") return next(createError(400, "enabled must be true or false"));
    const channel = req.body?.channel ?? "auto";
    if (!REMINDER_CHANNELS.includes(channel)) return next(createError(400, `channel must be one of: ${REMINDER_CHANNELS.join(", ")}`));
    const settings = await ensureSettings(business);
    settings.autoOverdueReminders = { enabled: req.body.enabled, channel };
    await settings.save();
    res.json({ settings });
  } catch (err) { next(err); }
};

// Company-wide switch: whether a newly recorded payment is confirmed (posted to the books)
// immediately on save ("on_save", every existing company's exact current behavior) or starts
// "pending" until someone with the separate sale-payments.process permission confirms it
// ("on_review" — Phileo acceptance tests 6.4/6.6/6.7). Same name/shape as PMS's own
// incomeRules.manualReceiptConfirmation, deliberately.
export const updatePaymentConfirmation = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const { mode } = req.body;
    if (!["on_save", "on_review"].includes(mode)) return next(createError(400, 'mode must be "on_save" or "on_review"'));
    const settings = await ensureSettings(business);
    settings.paymentConfirmation = mode;
    await settings.save();
    res.json({ settings });
  } catch (err) { next(err); }
};

// Offer and reservation rules: discount limit before manager approval, default reservation length,
// automatic expiry, and default invoice payment days. Each field is optional; only sent ones change.
export const updateOfferRules = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const settings = await ensureSettings(business);
    const num = (v, max) => {
      const n = Number(v);
      return Number.isFinite(n) && n >= 0 && n <= max ? n : null;
    };
    const b = req.body || {};
    if (b.maxUnapprovedDiscountPercent !== undefined) {
      const n = num(b.maxUnapprovedDiscountPercent, 100);
      if (n == null) return next(createError(400, "Discount limit must be between 0 and 100%"));
      settings.maxUnapprovedDiscountPercent = n;
    }
    if (b.reservationDays !== undefined) {
      const n = num(b.reservationDays, 365);
      if (n == null || !Number.isInteger(n)) return next(createError(400, "Reservation days must be a whole number from 0 to 365"));
      settings.reservationDays = n;
    }
    if (b.invoiceDueDays !== undefined) {
      const n = num(b.invoiceDueDays, 365);
      if (n == null || !Number.isInteger(n)) return next(createError(400, "Invoice payment days must be a whole number from 0 to 365"));
      settings.invoiceDueDays = n;
    }
    if (b.autoExpireOffers !== undefined) settings.autoExpireOffers = Boolean(b.autoExpireOffers);
    await settings.save();
    res.json({ settings });
  } catch (err) { next(err); }
};

// Company-wide switch: agent-linked users see only their own records ("own") or the whole business ("all")
export const updateAgentVisibility = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const { mode } = req.body;
    if (!["own", "all"].includes(mode)) return next(createError(400, 'mode must be "own" or "all"'));
    const settings = await ensureSettings(business);
    settings.agentVisibility = mode;
    await settings.save();
    invalidateAgentVisibilityCache(business);
    res.json({ settings });
  } catch (err) { next(err); }
};

// Company-wide switch: shows the Projects and Units pages (selling items grouped into projects)
export const updateUseProjects = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    if (typeof req.body?.enabled !== "boolean") return next(createError(400, "enabled must be true or false"));
    const settings = await ensureSettings(business);
    settings.useProjects = req.body.enabled;
    await settings.save();
    res.json({ settings });
  } catch (err) { next(err); }
};

// Company-wide switch: shows the Owners page and the owner-commission/statement features
export const updateUseOwners = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    if (typeof req.body?.enabled !== "boolean") return next(createError(400, "enabled must be true or false"));
    const settings = await ensureSettings(business);
    settings.useOwners = req.body.enabled;
    await settings.save();
    res.json({ settings });
  } catch (err) { next(err); }
};

// Company-wide switch: links a buyer into PMS as a billable tenant when their deal closes
export const updatePmsHandoff = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    if (typeof req.body?.enabled !== "boolean") return next(createError(400, "enabled must be true or false"));
    const settings = await ensureSettings(business);
    settings.pmsHandoffEnabled = req.body.enabled;
    await settings.save();
    res.json({ settings });
  } catch (err) { next(err); }
};

// Company-wide switch: shows the Advocates page and the advocate-trust/remittance features
export const updateUseAdvocates = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    if (typeof req.body?.enabled !== "boolean") return next(createError(400, "enabled must be true or false"));
    const settings = await ensureSettings(business);
    settings.useAdvocates = req.body.enabled;
    await settings.save();
    res.json({ settings });
  } catch (err) { next(err); }
};

// Company-wide default for who remits WHT on a commission paid out through an advocate's trust
// account. Overridable per-advocate (SaleAdvocate.whtHandledBy) — this is just the fallback.
export const updateAdvocateDefaults = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const { whtHandledBy } = req.body;
    if (!["advocate", "agent"].includes(whtHandledBy)) return next(createError(400, 'whtHandledBy must be "advocate" or "agent"'));
    const settings = await ensureSettings(business);
    settings.advocateDefaults.whtHandledBy = whtHandledBy;
    await settings.save();
    res.json({ settings });
  } catch (err) { next(err); }
};

// Every code in PS_ACCOUNT_TEMPLATES, for the Settings page to render one row per account without a
// second, hand-maintained copy of the registry that could drift out of sync. Each row is enriched with
// `resolvedAccount` — exactly what resolvePSAccount would use right now, override or system default —
// so the page can show "used until you choose one" the same way PMS's own accounting-defaults tab does.
// resolvePSAccount auto-creates a missing system account as a side effect of resolving it (same as every
// real posting already does), so simply opening this page can create the as-yet-unused system accounts a
// touch earlier than the first real transaction would — harmless, same empty-balance rows either way.
export const listAccountingDefaultTemplates = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const templates = listPSAccountTemplates();
    const resolvedIds = await Promise.all(templates.map((t) => resolvePSAccount(business, t.code)));
    // resolvePSAccount's cache only ever stores an _id (see accountIdCache) — a cache hit returns just
    // {_id}, no code/name — so the real code/name for display is looked up fresh here regardless of
    // whether this particular resolve was a cache hit or not.
    const accounts = await ChartOfAccount.find({ _id: { $in: resolvedIds.map((a) => a._id) } }).select("code name").lean();
    const accountById = new Map(accounts.map((a) => [String(a._id), a]));
    res.json({
      templates: templates.map((t, i) => {
        const acc = accountById.get(String(resolvedIds[i]._id));
        return { ...t, resolvedAccount: { _id: resolvedIds[i]._id, code: acc?.code || null, name: acc?.name || null } };
      }),
    });
  } catch (err) { next(err); }
};

// Per-business override of which real ChartOfAccount backs each of resolvePSAccount's fixed codes.
// `req.body.accountingDefaults` is {code: accountIdOrCode}; an empty string/null for a code clears its
// override back to the system default. Every submitted value is validated against that code's own
// required account type before being saved — never trusts the client's own account-type labeling.
export const updatePSAccountingDefaults = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const settings = await ensureSettings(business);
    const incoming = req.body?.accountingDefaults || {};

    const nextDefaults = new Map(settings.accountingDefaults || []);
    for (const [code, rawValue] of Object.entries(incoming)) {
      let account;
      try {
        account = await validatePSAccountOverride({ businessId: business, code, rawValue });
      } catch (validationErr) {
        return next(createError(400, validationErr.message));
      }
      if (account) nextDefaults.set(code, account._id);
      else nextDefaults.delete(code);
    }
    settings.accountingDefaults = nextDefaults;
    await settings.save();

    clearPSAccountCache(business);
    res.json({ settings });
  } catch (err) { next(err); }
};

// Communication templates CRUD
export const addCommTemplate = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const { name, channel, context, subject = "", body } = req.body;
    if (!name || !channel || !context || !body) return next(createError(400, "name, channel, context and body are required"));
    const settings = await ensureSettings(business);
    settings.commTemplates.push({ name: String(name).trim(), channel, context, subject: String(subject).trim(), body: String(body).trim() });
    await settings.save();
    res.status(201).json({ settings });
  } catch (err) { next(err); }
};

export const updateCommTemplate = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const settings = await SaleSettings.findOne({ business });
    if (!settings) return next(createError(404, "Settings not found"));
    const tpl = settings.commTemplates.id(req.params.itemId);
    if (!tpl) return next(createError(404, "Template not found"));
    const { name, channel, context, subject, body, isActive } = req.body;
    if (name     !== undefined) tpl.name     = String(name).trim();
    if (channel  !== undefined) tpl.channel  = channel;
    if (context  !== undefined) tpl.context  = context;
    if (subject  !== undefined) tpl.subject  = String(subject).trim();
    if (body     !== undefined) tpl.body     = String(body).trim();
    if (isActive !== undefined) tpl.isActive = Boolean(isActive);
    await settings.save();
    res.json({ settings });
  } catch (err) { next(err); }
};

export const deleteCommTemplate = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const settings = await SaleSettings.findOne({ business });
    if (!settings) return next(createError(404, "Settings not found"));
    const tpl = settings.commTemplates.id(req.params.itemId);
    if (!tpl) return next(createError(404, "Template not found"));
    tpl.deleteOne();
    await settings.save();
    res.json({ settings, message: "Template deleted" });
  } catch (err) { next(err); }
};

const ENDPOINT_TO_KEY = {
  "pipeline-stages": "pipelineStages",
  "lead-sources":    "leadSources",
  "customer-types":  "customerTypes",
  "property-types":  "propertyTypes",
  "charge-types":    "saleChargeTypes",
};

export const loadDefaults = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const collKey = ENDPOINT_TO_KEY[req.params.collection];
    const seed = DEFAULT_SEEDS[collKey];
    if (!seed) return next(createError(400, "Unknown collection"));
    const settings = await ensureSettings(business);
    if (settings[collKey].length > 0) return next(createError(400, "Collection already has entries. Archive existing items first."));
    settings[collKey] = seed.map((s, i) => ({ _id: new mongoose.Types.ObjectId(), isActive: true, ...s, order: i }));
    await settings.save();
    res.json({ settings });
  } catch (err) { next(err); }
};
