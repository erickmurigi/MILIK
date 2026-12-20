import CompanySettings from "../../models/CompanySettings.js";
import Company from "../../models/Company.js";
import ChartOfAccount from "../../models/ChartOfAccount.js";
import mongoose from "mongoose";
import { createError } from "../../utils/error.js";
import { resolveBusinessId } from "../../utils/requestContext.js";
import { cleanPrefix } from "../../utils/sequenceService.js";
import {
  resolveConfiguredAccountingDefaultAccount,
  validateAccountingDefaultAccount,
  validateHrAccountingDefaultAccount,
  validateInvAccountingDefaultAccount,
} from "../../services/companyAccountingDefaultsService.js";
import { ensureSystemChartOfAccounts } from "../../services/chartOfAccountsService.js";
import {
  DEFAULT_TAX_CODES,
  DEFAULT_TAX_SETTINGS,
  buildTaxSettingsForRegime,
  normalizeCompanyTaxConfiguration,
} from "../../services/taxCalculationService.js";
import { isSelfManagingLandlordCompany, normalizeCompanyTaxRegime } from "../../utils/companyModules.js";
import {
  DEFAULT_BILLING_PERIODS,
  buildBillingPeriodRecord,
  canonicalizeBillingPeriodKey,
  ensureSettingsBillingPeriods,
} from "../../services/billingPeriodService.js";
import { logAuditEvent } from "../../utils/auditLogger.js";
import { isDifferentApproverEnforced, differentApproverEnforcedByDocument, differentApproverSettingFor, documentTickFor, isApprovalDocumentKey, APPROVAL_DOCUMENTS } from "../../utils/approvalControls.js";
import {
  clearReceiptPriorityRankCache,
  clearBillingPeriodsSettingsCache,
} from "./tenantInvoices.js";
import { clearInvoiceDueDateSettingsCache } from "../../services/invoiceDueDateSettingsService.js";
import { clearChargeTypeCache, slugifyChargeCode } from "../../services/chargeTypeService.js";
import {
  PROPERTY_HOLDERS,
  applyDepositHolderPlan,
  clearDepositHolderDefaultCache,
  planDepositHolderChange,
  summarizeDepositHolderPlan,
} from "../../services/depositHolderDefaults.js";

// In-memory settings cache — avoids a DB round-trip on every page load.
// Invalidated via invalidateSettingsCache() from the routes layer on any mutation.
const settingsCache = new Map(); // businessId -> { data, expiresAt }
const SETTINGS_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

export const invalidateSettingsCache = (businessId) => {
  if (businessId) settingsCache.delete(String(businessId));
};

const normalizeText = (value = "") => String(value ?? "").trim();
const normalizeLower = (value = "") => normalizeText(value).toLowerCase();
const toNumber = (value, fallback = 0) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const normalizeTaxCodeKey = (value = "") =>
  String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_");

const resolveEmbeddedTaxCodeId = (value) => {
  if (!value) return null;
  if (value instanceof mongoose.Types.ObjectId) return value;
  const raw = String(value).trim();
  return mongoose.Types.ObjectId.isValid(raw) ? new mongoose.Types.ObjectId(raw) : null;
};

const validateNormalizedTaxConfiguration = ({ taxSettings = {}, taxCodes = [] } = {}) => {
  const seenKeys = new Set();
  let activeCount = 0;
  let activeDefaultCount = 0;

  for (const code of Array.isArray(taxCodes) ? taxCodes : []) {
    const normalizedKey = normalizeTaxCodeKey(code?.key);
    if (!normalizedKey) {
      const error = new Error("Every tax code must have a valid key.");
      error.statusCode = 400;
      throw error;
    }
    if (seenKeys.has(normalizedKey)) {
      const error = new Error(`Duplicate tax code key detected: ${normalizedKey}.`);
      error.statusCode = 400;
      throw error;
    }
    seenKeys.add(normalizedKey);

    if (!String(code?.name || "").trim()) {
      const error = new Error(`Tax code ${normalizedKey} must have a name.`);
      error.statusCode = 400;
      throw error;
    }

    const rate = Number(code?.rate ?? 0);
    if (!Number.isFinite(rate) || rate < 0) {
      const error = new Error(`Tax code ${normalizedKey} has an invalid rate.`);
      error.statusCode = 400;
      throw error;
    }

    if (code?.isActive !== false) {
      activeCount += 1;
      if (code?.isDefault) activeDefaultCount += 1;
    }
  }

  if (activeCount <= 0) {
    const error = new Error("At least one active tax code is required.");
    error.statusCode = 400;
    throw error;
  }

  if (activeDefaultCount !== 1) {
    const error = new Error("Exactly one active default tax code is required.");
    error.statusCode = 400;
    throw error;
  }

  if (taxSettings?.enabled && !String(taxSettings.outputVatAccountCode || "").trim()) {
    const error = new Error("Output VAT / Tax Payable account code is required when tax is enabled.");
    error.statusCode = 400;
    throw error;
  }
};

const mapTaxCodeForStorage = (code) => ({
  _id: resolveEmbeddedTaxCodeId(code?._id) || new mongoose.Types.ObjectId(),
  key: code.key,
  name: code.name,
  type: code.type,
  rate: Number(code.rate || 0),
  isDefault: Boolean(code.isDefault),
  isActive: code.isActive !== false,
  description: code.description || "",
});


// Same rule as everywhere else now (utils/requestContext.js): an explicit business id is honoured only when the caller
// may act as that company, otherwise the caller's own company is used. This used to require an exact match instead of
// checking real access, so a legitimate multi-company non-admin user could never open a second company's settings here.
const resolveAuthorizedBusinessId = (req) => {
  const businessId = resolveBusinessId(req);
  if (!businessId) {
    const error = new Error("No company associated with user.");
    error.statusCode = 403;
    throw error;
  }
  return businessId;
};

const findCompanySettings = (companyId) => CompanySettings.findOne({ company: companyId });

// A company's settings document is created the first time anything asks for it. The settings pages ask for several things at once,
// so a plain "new document + save" lets two requests race on the unique company index and one of them answers 500. The upsert
// is a single atomic step: whoever comes second simply gets the document the first one made.
const createSettingsIfMissing = (companyId) =>
  CompanySettings.findOneAndUpdate({ company: companyId }, { $setOnInsert: { company: companyId } }, { upsert: true, new: true });

// `taxRegime` is the company profile's simple VAT / VAT Exempt / No Tax picker (Company.taxRegime) —
// when given, it decides {enabled, defaultTaxCodeKey, invoiceTaxableByDefault} here instead of this
// engine's own hardcoded fallback (VAT standard, but disabled), so a company's very first settings
// document actually reflects what was chosen at registration.
const buildDefaultTaxConfiguration = (taxRegime) => {
  const regimeDefaults = taxRegime ? buildTaxSettingsForRegime(normalizeCompanyTaxRegime(taxRegime)) : {};
  return {
    taxSettings: {
      ...DEFAULT_TAX_SETTINGS,
      ...regimeDefaults,
      invoiceTaxabilityByCategory: { ...DEFAULT_TAX_SETTINGS.invoiceTaxabilityByCategory },
    },
    taxCodes: DEFAULT_TAX_CODES.map((code) => ({
      _id: new mongoose.Types.ObjectId(),
      ...code,
      isDefault: regimeDefaults.defaultTaxCodeKey ? code.key === regimeDefaults.defaultTaxCodeKey : code.isDefault,
    })),
  };
};

// The full set of defaults a brand-new company's settings document gets — used both the first time
// anything asks for Settings (see getCompanySettings below) and eagerly right after a company is
// registered (controllers/company.js createCompany), so PMS tax resolution (which reads
// CompanySettings directly, not through getCompanySettings) honours the chosen regime immediately
// rather than only once someone opens the Settings page.
export const buildDefaultCompanySettingsData = (companyId, { taxRegime } = {}) => {
  const defaults = buildDefaultTaxConfiguration(taxRegime);
  const defaultMaintenanceCategoryId = new mongoose.Types.ObjectId();
  const defaultSuppliesCategoryId = new mongoose.Types.ObjectId();
  return {
    company: companyId,
    utilityTypes: [
      { _id: new mongoose.Types.ObjectId(), name: "Electricity", category: "utility" },
      { _id: new mongoose.Types.ObjectId(), name: "Water", category: "utility" },
      { _id: new mongoose.Types.ObjectId(), name: "Garbage", category: "service_charge" },
      { _id: new mongoose.Types.ObjectId(), name: "Security", category: "service_charge" },
    ],
    billingPeriods: DEFAULT_BILLING_PERIODS.map((period) =>
      buildBillingPeriodRecord({
        _id: new mongoose.Types.ObjectId(),
        ...period,
      })
    ),
    commissions: [{ _id: new mongoose.Types.ObjectId(), name: "Default", percentage: 10, applicableTo: "rent" }],
    expenseCategories: [
      { _id: defaultMaintenanceCategoryId, name: "Maintenance" },
      { _id: defaultSuppliesCategoryId, name: "Supplies" },
    ],
    expenseItems: [
      { _id: new mongoose.Types.ObjectId(), name: "Maintenance", category: defaultMaintenanceCategoryId },
      { _id: new mongoose.Types.ObjectId(), name: "Cleaning", category: defaultSuppliesCategoryId },
      { _id: new mongoose.Types.ObjectId(), name: "Repairs", category: defaultMaintenanceCategoryId },
    ],
    depositTypes: DEFAULT_DEPOSIT_TYPES.map((item) => ({
      _id: new mongoose.Types.ObjectId(),
      ...item,
      isActive: true,
    })),
    taxSettings: defaults.taxSettings,
    taxCodes: defaults.taxCodes,
  };
};

const ensureSettingsTaxConfiguration = (settings) => {
  if (!settings) return settings;

  const normalized = normalizeCompanyTaxConfiguration(settings);
  const storedCodes = normalized.taxCodes.map(mapTaxCodeForStorage);

  if (typeof settings.set === "function") {
    settings.set("taxSettings", normalized.taxSettings);
    settings.set("taxCodes", storedCodes);
    settings.markModified("taxSettings");
    settings.markModified("taxCodes");
  } else {
    settings.taxSettings = normalized.taxSettings;
    settings.taxCodes = storedCodes;
  }

  return settings;
};

const ACCOUNTING_DEFAULT_FIELDS = [
  "tenantReceivableAccount",
  "rentIncomeAccount",
  "utilityRechargeIncomeAccount",
  "penaltyIncomeAccount",
  "depositLiabilityAccount",
  "managementCommissionIncomeAccount",
  "leaseAgreementFeeIncomeAccount",
  "accountsPayableAccount",
];

const HR_ACCOUNTING_DEFAULT_FIELDS = [
  "salaryExpenseAccount",
  "netPayableAccount",
  "payePayableAccount",
  "nhifPayableAccount",
  "nssfPayableAccount",
  "ahlPayableAccount",
  "otherDeductionsPayableAccount",
  "employerNhifExpenseAccount",
  "employerNssfExpenseAccount",
  "employerAhlExpenseAccount",
];

const INV_ACCOUNTING_DEFAULT_FIELDS = [
  "inventoryAssetAccount",
  "cogsAccount",
  "salesRevenueAccount",
  "stockAdjustmentAccount",
  "purchaseClearingAccount",
];

const DEFAULT_DEPOSIT_TYPES = [
  {
    name: "Security Deposit",
    code: "SECURITY",
    defaultAmount: 0,
    refundable: true,
    description: "Standard refundable tenant security deposit.",
  },
  {
    name: "Water Deposit",
    code: "WATER",
    defaultAmount: 0,
    refundable: true,
    description: "Refundable utility deposit for water services.",
  },
  {
    name: "Electricity Deposit",
    code: "ELECTRICITY",
    defaultAmount: 0,
    refundable: true,
    description: "Refundable utility deposit for electricity services.",
  },
];

const ensureSettingsDocument = async (businessId) => {
  let settings = await findCompanySettings(businessId);
  if (!settings) {
    settings = await createSettingsIfMissing(businessId);
  }
  ensureSettingsTaxConfiguration(settings);
  ensureSettingsBillingPeriods(settings);
  return settings;
};

const ensureUniqueCollectionName = ({ items = [], name = "", excludeId = null, label = "Item" }) => {
  const normalizedName = normalizeLower(name);
  if (!normalizedName) return;

  const duplicate = items.find(
    (item) =>
      String(item?._id || "") !== String(excludeId || "") &&
      normalizeLower(item?.name) === normalizedName
  );

  if (duplicate) {
    const error = new Error(`${label} name already exists. Use a different name.`);
    error.statusCode = 400;
    throw error;
  }
};

const archiveEmbeddedSetting = async ({ req, res, next, businessId, itemId, collectionKey, successLabel }) => {
  const settings = await findCompanySettings(businessId);
  if (!settings) {
    return next(createError(404, "Settings not found"));
  }

  const item = settings[collectionKey]?.id(itemId);
  if (!item) {
    return next(createError(404, `${successLabel} not found`));
  }

  item.isActive = false;
  await settings.save();
  if (collectionKey === "billingPeriods") clearBillingPeriodsSettingsCache();

  return res.status(200).json({
    mode: "archived",
    message: `${successLabel} archived successfully. Historical references stay intact and the setting will no longer be available for new use.`,
    item,
    settings,
  });
};

// Get company settings
export const getCompanySettings = async (req, res, next) => {
  try {
    const businessId = resolveAuthorizedBusinessId(req);
    const cacheKey = String(businessId);
    const cached = settingsCache.get(cacheKey);
    if (cached && Date.now() < cached.expiresAt) {
      return res.status(200).json(cached.data);
    }

    let settings = await findCompanySettings(businessId);

    if (!settings) {
      // Pre-existing companies that reach this branch (created before eager seeding existed, or
      // whose eager seeding failed) still get a regime-aware default by reading whatever Tax
      // Regime is currently on their company profile.
      const company = await Company.findById(businessId).select("taxRegime").lean();
      settings = new CompanySettings(buildDefaultCompanySettingsData(businessId, { taxRegime: company?.taxRegime }));

      try {
        await settings.save();
      } catch (saveError) {
        // another request created it a moment earlier: use theirs
        if (saveError?.code !== 11000) throw saveError;
        settings = await findCompanySettings(businessId);
      }
    } else {
      ensureSettingsTaxConfiguration(settings);
      ensureSettingsBillingPeriods(settings);
      if (settings.isModified()) {
        try {
          await settings.save();
        } catch (saveError) {
          // a simultaneous request filled in the same defaults first: take what it saved
          if (saveError?.name !== "VersionError") throw saveError;
          settings = (await findCompanySettings(businessId)) || settings;
        }
      }
    }

    const data = settings.toJSON ? settings.toJSON() : settings;
    // Ensure terminology Map is always a plain object (Mongoose Map serialization varies by version)
    if (data.terminology instanceof Map) {
      data.terminology = Object.fromEntries(data.terminology);
    }
    // Ensure the system chart of accounts exists ONCE, sequentially, before resolving each
    // default field below — resolveConfiguredAccountingDefaultAccount() would otherwise call
    // this itself per field, and firing all 8 concurrently via Promise.all raced to upsert the
    // same accounts on a cold cache (fixed defensively in ensureSystemChartOfAccounts itself
    // too, but avoiding the redundant concurrent calls here is the real fix).
    await ensureSystemChartOfAccounts(businessId);

    // The ledger each general default resolves to, whether the company chose it or the system falls back
    const resolvedEntries = await Promise.all(
      ACCOUNTING_DEFAULT_FIELDS.map(async (field) => {
        const account = await resolveConfiguredAccountingDefaultAccount({ businessId, field });
        return [field, account ? { _id: String(account._id), code: account.code, name: account.name } : null];
      })
    );
    data.accountingDefaultsResolved = Object.fromEntries(resolvedEntries);
    // Whether the maker-checker rule bites right now (setting ON and more than one active user) —
    // the browser uses it to disable Approve on documents the current user prepared.
    data.differentApproverEnforced = await isDifferentApproverEnforced(businessId, data.requireDifferentApprover);
    // Per document: the saved choice (for the settings table) and whether it bites right now (for Approve buttons)
    data.approvalDocuments = APPROVAL_DOCUMENTS.map(({ key, module, label, labels }) => ({ key, module, label, labels, differentApprover: documentTickFor(data, key) }));
    data.differentApproverEnforcedFor = await differentApproverEnforcedByDocument(businessId, data);
    settingsCache.set(cacheKey, { data, expiresAt: Date.now() + SETTINGS_CACHE_TTL_MS });
    res.status(200).json(data);
  } catch (err) {
    next(err);
  }
};

export const addUtilityType = async (req, res, next) => {
  try {
    const businessId = resolveAuthorizedBusinessId(req);
    const name = normalizeText(req.body?.name);
    const description = normalizeText(req.body?.description);
    const category = normalizeText(req.body?.category) || "utility";

    if (!name) {
      return next(createError(400, "Utility name is required"));
    }

    const settings = await ensureSettingsDocument(businessId);
    ensureUniqueCollectionName({ items: settings.utilityTypes, name, label: "Utility" });

    const newUtility = {
      _id: new mongoose.Types.ObjectId(),
      name,
      description,
      category,
      isActive: true,
    };

    settings.utilityTypes.push(newUtility);
    await settings.save();

    res.status(201).json({ utility: newUtility, settings, message: "Utility type added successfully" });
  } catch (err) {
    next(err);
  }
};

export const updateUtilityType = async (req, res, next) => {
  try {
    const businessId = resolveAuthorizedBusinessId(req);
    const { utilityId } = req.params;
    const { isActive } = req.body;
    const name = req.body?.name === undefined ? undefined : normalizeText(req.body.name);
    const description = req.body?.description === undefined ? undefined : normalizeText(req.body.description);
    const category = req.body?.category === undefined ? undefined : normalizeText(req.body.category);

    const settings = await findCompanySettings(businessId);
    if (!settings) {
      return next(createError(404, "Settings not found"));
    }

    const utility = settings.utilityTypes.id(utilityId);
    if (!utility) {
      return next(createError(404, "Utility not found"));
    }

    if (name !== undefined) {
      if (!name) {
        return next(createError(400, "Utility name is required"));
      }
      ensureUniqueCollectionName({
        items: settings.utilityTypes,
        name,
        excludeId: utilityId,
        label: "Utility",
      });
      utility.name = name;
    }
    if (description !== undefined) utility.description = description;
    if (category !== undefined) utility.category = category || "utility";
    if (isActive !== undefined) utility.isActive = Boolean(isActive);

    await settings.save();
    res.status(200).json({ utility, settings, message: "Utility type updated successfully" });
  } catch (err) {
    next(err);
  }
};

export const deleteUtilityType = async (req, res, next) => {
  try {
    const businessId = resolveAuthorizedBusinessId(req);
    const { utilityId } = req.params;
    return await archiveEmbeddedSetting({
      req,
      res,
      next,
      businessId,
      itemId: utilityId,
      collectionKey: "utilityTypes",
      successLabel: "Utility",
    });
  } catch (err) {
    next(err);
  }
};

// ─── Unit Types ───────────────────────────────────────────────────────────────

export const getUnitTypes = async (req, res, next) => {
  try {
    const businessId = resolveAuthorizedBusinessId(req);
    const settings = await findCompanySettings(businessId);
    const items = settings?.unitTypes || [];
    res.status(200).json({ unitTypes: items });
  } catch (err) {
    next(err);
  }
};

export const addUnitType = async (req, res, next) => {
  try {
    const businessId = resolveAuthorizedBusinessId(req);
    const name = normalizeText(req.body?.name);
    const description = normalizeText(req.body?.description);
    const category = normalizeText(req.body?.category) || "residential";

    if (!name) {
      return next(createError(400, "Unit type name is required"));
    }

    const settings = await ensureSettingsDocument(businessId);
    ensureUniqueCollectionName({ items: settings.unitTypes, name, label: "Unit type" });

    const newUnitType = {
      _id: new mongoose.Types.ObjectId(),
      name,
      description,
      category,
      isActive: true,
    };

    // Atomic push, not save(): Load Defaults sends several of these at once, and a full save()
    // of the shared settings document collides on its version (VersionError). updateOne only
    // writes the unitTypes array, so the requests can't clash.
    await CompanySettings.updateOne({ _id: settings._id }, { $push: { unitTypes: newUnitType } });
    const fresh = await findCompanySettings(businessId);

    res.status(201).json({ unitType: newUnitType, settings: fresh, message: "Unit type added successfully" });
  } catch (err) {
    next(err);
  }
};

export const updateUnitType = async (req, res, next) => {
  try {
    const businessId = resolveAuthorizedBusinessId(req);
    const { itemId } = req.params;
    const { isActive } = req.body;
    const name = req.body?.name === undefined ? undefined : normalizeText(req.body.name);
    const description = req.body?.description === undefined ? undefined : normalizeText(req.body.description);
    const category = req.body?.category === undefined ? undefined : normalizeText(req.body.category);

    const settings = await findCompanySettings(businessId);
    if (!settings) {
      return next(createError(404, "Settings not found"));
    }

    const unitType = settings.unitTypes.id(itemId);
    if (!unitType) {
      return next(createError(404, "Unit type not found"));
    }

    if (name !== undefined) {
      if (!name) {
        return next(createError(400, "Unit type name is required"));
      }
      ensureUniqueCollectionName({
        items: settings.unitTypes,
        name,
        excludeId: itemId,
        label: "Unit type",
      });
      unitType.name = name;
    }
    if (description !== undefined) unitType.description = description;
    if (category !== undefined) unitType.category = category || "residential";
    if (isActive !== undefined) unitType.isActive = Boolean(isActive);

    await settings.save();
    res.status(200).json({ unitType, settings, message: "Unit type updated successfully" });
  } catch (err) {
    next(err);
  }
};

export const deleteUnitType = async (req, res, next) => {
  try {
    const businessId = resolveAuthorizedBusinessId(req);
    const { itemId } = req.params;
    return await archiveEmbeddedSetting({
      req,
      res,
      next,
      businessId,
      itemId,
      collectionKey: "unitTypes",
      successLabel: "Unit type",
    });
  } catch (err) {
    next(err);
  }
};

// ─── Maintenance Categories ───────────────────────────────────────────────────

export const getMaintenanceCategories = async (req, res, next) => {
  try {
    const businessId = resolveAuthorizedBusinessId(req);
    const settings = await findCompanySettings(businessId);
    const items = settings?.maintenanceCategories || [];
    res.status(200).json({ maintenanceCategories: items });
  } catch (err) {
    next(err);
  }
};

export const addMaintenanceCategory = async (req, res, next) => {
  try {
    const businessId = resolveAuthorizedBusinessId(req);
    const name = normalizeText(req.body?.name);
    const description = normalizeText(req.body?.description);
    const priority = normalizeText(req.body?.priority) || "medium";

    if (!name) {
      return next(createError(400, "Maintenance category name is required"));
    }

    const settings = await ensureSettingsDocument(businessId);
    ensureUniqueCollectionName({ items: settings.maintenanceCategories, name, label: "Maintenance category" });

    const newCategory = {
      _id: new mongoose.Types.ObjectId(),
      name,
      description,
      priority,
      isActive: true,
    };

    settings.maintenanceCategories.push(newCategory);
    await settings.save();

    res.status(201).json({ maintenanceCategory: newCategory, settings, message: "Maintenance category added successfully" });
  } catch (err) {
    next(err);
  }
};

export const updateMaintenanceCategory = async (req, res, next) => {
  try {
    const businessId = resolveAuthorizedBusinessId(req);
    const { itemId } = req.params;
    const { isActive } = req.body;
    const name = req.body?.name === undefined ? undefined : normalizeText(req.body.name);
    const description = req.body?.description === undefined ? undefined : normalizeText(req.body.description);
    const priority = req.body?.priority === undefined ? undefined : normalizeText(req.body.priority);

    const settings = await findCompanySettings(businessId);
    if (!settings) {
      return next(createError(404, "Settings not found"));
    }

    const category = settings.maintenanceCategories.id(itemId);
    if (!category) {
      return next(createError(404, "Maintenance category not found"));
    }

    if (name !== undefined) {
      if (!name) {
        return next(createError(400, "Maintenance category name is required"));
      }
      ensureUniqueCollectionName({
        items: settings.maintenanceCategories,
        name,
        excludeId: itemId,
        label: "Maintenance category",
      });
      category.name = name;
    }
    if (description !== undefined) category.description = description;
    if (priority !== undefined) category.priority = priority || "medium";
    if (isActive !== undefined) category.isActive = Boolean(isActive);

    await settings.save();
    res.status(200).json({ maintenanceCategory: category, settings, message: "Maintenance category updated successfully" });
  } catch (err) {
    next(err);
  }
};

export const deleteMaintenanceCategory = async (req, res, next) => {
  try {
    const businessId = resolveAuthorizedBusinessId(req);
    const { itemId } = req.params;
    return await archiveEmbeddedSetting({
      req,
      res,
      next,
      businessId,
      itemId,
      collectionKey: "maintenanceCategories",
      successLabel: "Maintenance category",
    });
  } catch (err) {
    next(err);
  }
};

export const addBillingPeriod = async (req, res, next) => {
  try {
    const businessId = resolveAuthorizedBusinessId(req);
    const name = normalizeText(req.body?.name);
    const durationInMonths = toNumber(req.body?.durationInMonths, 0);
    const durationInDays = toNumber(req.body?.durationInDays, durationInMonths * 30);

    if (!name || durationInMonths <= 0) {
      return next(createError(400, "Name and duration in months are required"));
    }

    const settings = await ensureSettingsDocument(businessId);
    ensureUniqueCollectionName({ items: settings.billingPeriods, name, label: "Billing period" });

    const newPeriod = buildBillingPeriodRecord({
      _id: new mongoose.Types.ObjectId(),
      key: req.body?.key || name,
      name,
      durationInMonths,
      durationInDays,
      isActive: true,
    });

    const duplicateKey = settings.billingPeriods.find(
      (item) => canonicalizeBillingPeriodKey(item?.key || item?.name) === newPeriod.key
    );
    if (duplicateKey) {
      return next(createError(400, "Billing period key already exists. Use a different name."));
    }

    settings.billingPeriods.push(newPeriod);
    await settings.save();
    clearBillingPeriodsSettingsCache();

    res.status(201).json({ period: newPeriod, settings, message: "Billing period added successfully" });
  } catch (err) {
    next(err);
  }
};

export const updateBillingPeriod = async (req, res, next) => {
  try {
    const businessId = resolveAuthorizedBusinessId(req);
    const { periodId } = req.params;
    const settings = await findCompanySettings(businessId);
    if (!settings) {
      return next(createError(404, "Settings not found"));
    }

    ensureSettingsBillingPeriods(settings);

    const period = settings.billingPeriods.id(periodId);
    if (!period) {
      return next(createError(404, "Billing period not found"));
    }

    if (req.body?.name !== undefined) {
      const name = normalizeText(req.body.name);
      if (!name) {
        return next(createError(400, "Billing period name is required"));
      }
      ensureUniqueCollectionName({
        items: settings.billingPeriods,
        name,
        excludeId: periodId,
        label: "Billing period",
      });
      period.name = name;
    }

    if (req.body?.durationInMonths !== undefined) {
      const durationInMonths = toNumber(req.body.durationInMonths, 0);
      if (durationInMonths <= 0) {
        return next(createError(400, "Billing period duration in months must be greater than zero"));
      }
      period.durationInMonths = durationInMonths;
      if (req.body?.durationInDays === undefined) {
        period.durationInDays = durationInMonths * 30;
      }
    }

    if (req.body?.durationInDays !== undefined) {
      period.durationInDays = toNumber(req.body.durationInDays, 0);
    }

    if (req.body?.isActive !== undefined) {
      period.isActive = Boolean(req.body.isActive);
    }

    period.key = canonicalizeBillingPeriodKey(period.key || req.body?.key || period.name);

    const duplicateKey = settings.billingPeriods.find(
      (item) =>
        String(item?._id || "") !== String(periodId || "") &&
        canonicalizeBillingPeriodKey(item?.key || item?.name) === period.key
    );
    if (duplicateKey) {
      return next(createError(400, "Billing period key already exists. Use a different name."));
    }

    await settings.save();
    clearBillingPeriodsSettingsCache();
    res.status(200).json({ period, settings, message: "Billing period updated successfully" });
  } catch (err) {
    next(err);
  }
};

export const deleteBillingPeriod = async (req, res, next) => {
  try {
    const businessId = resolveAuthorizedBusinessId(req);
    const { periodId } = req.params;
    return await archiveEmbeddedSetting({
      req,
      res,
      next,
      businessId,
      itemId: periodId,
      collectionKey: "billingPeriods",
      successLabel: "Billing period",
    });
  } catch (err) {
    next(err);
  }
};

const resolvePostingAccountId = async (businessId, value, { type, label }) => {
  const accountId = normalizeText(value);
  if (!accountId) return null;
  const account = await ChartOfAccount.findOne({
    _id: accountId,
    business: businessId,
    type,
    isHeader: { $ne: true },
    isPosting: { $ne: false },
  }).select("_id").lean();
  if (!account) throw createError(400, `${label} must be an active ${type} posting account in the chart of accounts`);
  return account._id;
};

// ─── Expense Categories ────────────────────────────────────────────────────────

export const getExpenseCategories = async (req, res, next) => {
  try {
    const businessId = resolveAuthorizedBusinessId(req);
    const settings = await findCompanySettings(businessId);
    const items = settings?.expenseCategories || [];
    res.status(200).json({ expenseCategories: items });
  } catch (err) {
    next(err);
  }
};

export const addExpenseCategory = async (req, res, next) => {
  try {
    const businessId = resolveAuthorizedBusinessId(req);
    const name = normalizeText(req.body?.name);
    const description = normalizeText(req.body?.description);

    if (!name) {
      return next(createError(400, "Expense category name is required"));
    }

    const settings = await ensureSettingsDocument(businessId);
    ensureUniqueCollectionName({ items: settings.expenseCategories, name, label: "Expense category" });

    const newCategory = {
      _id: new mongoose.Types.ObjectId(),
      name,
      description,
      isActive: true,
    };

    settings.expenseCategories.push(newCategory);
    await settings.save();

    res.status(201).json({ expenseCategory: newCategory, settings, message: "Expense category added successfully" });
  } catch (err) {
    next(err);
  }
};

export const updateExpenseCategory = async (req, res, next) => {
  try {
    const businessId = resolveAuthorizedBusinessId(req);
    const { itemId } = req.params;
    const { isActive } = req.body;
    const name = req.body?.name === undefined ? undefined : normalizeText(req.body.name);
    const description = req.body?.description === undefined ? undefined : normalizeText(req.body.description);

    const settings = await findCompanySettings(businessId);
    if (!settings) {
      return next(createError(404, "Settings not found"));
    }

    const category = settings.expenseCategories.id(itemId);
    if (!category) {
      return next(createError(404, "Expense category not found"));
    }

    if (name !== undefined) {
      if (!name) {
        return next(createError(400, "Expense category name is required"));
      }
      ensureUniqueCollectionName({
        items: settings.expenseCategories,
        name,
        excludeId: itemId,
        label: "Expense category",
      });
      category.name = name;
    }
    if (description !== undefined) category.description = description;
    if (isActive !== undefined) category.isActive = Boolean(isActive);

    await settings.save();
    res.status(200).json({ expenseCategory: category, settings, message: "Expense category updated successfully" });
  } catch (err) {
    next(err);
  }
};

export const deleteExpenseCategory = async (req, res, next) => {
  try {
    const businessId = resolveAuthorizedBusinessId(req);
    const { itemId } = req.params;
    return await archiveEmbeddedSetting({
      req,
      res,
      next,
      businessId,
      itemId,
      collectionKey: "expenseCategories",
      successLabel: "Expense category",
    });
  } catch (err) {
    next(err);
  }
};

// A category id must either be empty (uncategorized) or match a real entry in this company's own
// expenseCategories list — prevents an item pointing at a category from a different company, or one
// that was mistyped/never created.
const resolveExpenseCategoryId = (settings, categoryId) => {
  const id = normalizeText(categoryId);
  if (!id) return null;
  const match = settings.expenseCategories.id(id);
  if (!match) throw createError(400, "Expense category not found");
  return match._id;
};

export const addExpenseItem = async (req, res, next) => {
  try {
    const businessId = resolveAuthorizedBusinessId(req);
    const name = normalizeText(req.body?.name);
    const description = normalizeText(req.body?.description);
    const code = normalizeText(req.body?.code);
    const defaultAmount = toNumber(req.body?.defaultAmount, 0);

    if (!name) {
      return next(createError(400, "Expense item name is required"));
    }

    const expenseAccount = await resolvePostingAccountId(businessId, req.body?.expenseAccount, { type: "expense", label: "Expense account" });
    const payableAccount = await resolvePostingAccountId(businessId, req.body?.payableAccount, { type: "liability", label: "Payable account" });
    const settings = await ensureSettingsDocument(businessId);
    ensureUniqueCollectionName({ items: settings.expenseItems, name, label: "Expense item" });
    const category = resolveExpenseCategoryId(settings, req.body?.category);

    const newExpenseItem = {
      _id: new mongoose.Types.ObjectId(),
      name,
      description,
      code,
      category,
      defaultAmount,
      expenseAccount,
      payableAccount,
      isActive: true,
    };

    settings.expenseItems.push(newExpenseItem);
    await settings.save();

    res.status(201).json({ expenseItem: newExpenseItem, settings, message: "Expense item added successfully" });
  } catch (err) {
    next(err);
  }
};

export const updateExpenseItem = async (req, res, next) => {
  try {
    const businessId = resolveAuthorizedBusinessId(req);
    const { expenseId } = req.params;
    const settings = await findCompanySettings(businessId);
    if (!settings) {
      return next(createError(404, "Settings not found"));
    }

    const expenseItem = settings.expenseItems.id(expenseId);
    if (!expenseItem) {
      return next(createError(404, "Expense item not found"));
    }

    if (req.body?.name !== undefined) {
      const name = normalizeText(req.body.name);
      if (!name) {
        return next(createError(400, "Expense item name is required"));
      }
      ensureUniqueCollectionName({
        items: settings.expenseItems,
        name,
        excludeId: expenseId,
        label: "Expense item",
      });
      expenseItem.name = name;
    }
    if (req.body?.description !== undefined) expenseItem.description = normalizeText(req.body.description);
    if (req.body?.code !== undefined) expenseItem.code = normalizeText(req.body.code);
    if (req.body?.category !== undefined) expenseItem.category = resolveExpenseCategoryId(settings, req.body.category);
    if (req.body?.defaultAmount !== undefined) expenseItem.defaultAmount = toNumber(req.body.defaultAmount, 0);
    if (req.body?.expenseAccount !== undefined) {
      expenseItem.expenseAccount = await resolvePostingAccountId(businessId, req.body.expenseAccount, { type: "expense", label: "Expense account" });
    }
    if (req.body?.payableAccount !== undefined) {
      expenseItem.payableAccount = await resolvePostingAccountId(businessId, req.body.payableAccount, { type: "liability", label: "Payable account" });
    }
    if (req.body?.isActive !== undefined) expenseItem.isActive = Boolean(req.body.isActive);

    await settings.save();
    res.status(200).json({ expenseItem, settings, message: "Expense item updated successfully" });
  } catch (err) {
    next(err);
  }
};

export const deleteExpenseItem = async (req, res, next) => {
  try {
    const businessId = resolveAuthorizedBusinessId(req);
    const { expenseId } = req.params;
    return await archiveEmbeddedSetting({
      req,
      res,
      next,
      businessId,
      itemId: expenseId,
      collectionKey: "expenseItems",
      successLabel: "Expense item",
    });
  } catch (err) {
    next(err);
  }
};

// ─── Charge Types (service charge, parking, insurance, admin fees...) ─────────────────────────
// Billing behaviour lives in services/chargeTypeService.js. The code is fixed once created: invoices
// are tagged "charge:<code>" and must keep resolving to the same type after a rename.
const CHARGE_OWNERS = ["landlord", "manager"];
const CHARGE_BILLING = ["recurring", "one_off"];

const applyChargeTypeFields = async ({ businessId, target, body, isCreate }) => {
  if (body.description !== undefined) target.description = normalizeText(body.description);
  if (body.owner !== undefined || isCreate) {
    const owner = String(body.owner || "manager");
    if (!CHARGE_OWNERS.includes(owner)) throw createError(400, "Owner must be landlord or manager");
    target.owner = owner;
  }
  if (body.billing !== undefined || isCreate) {
    const billing = String(body.billing || "recurring");
    if (!CHARGE_BILLING.includes(billing)) throw createError(400, "Billing must be recurring or one-off");
    target.billing = billing;
  }
  if (body.defaultAmount !== undefined || isCreate) {
    const amount = toNumber(body.defaultAmount, 0);
    if (amount < 0) throw createError(400, "Default amount cannot be negative");
    target.defaultAmount = amount;
  }
  if (body.lateFeeApplies !== undefined || isCreate) target.lateFeeApplies = body.lateFeeApplies === true;
  if (body.taxCodeKey !== undefined || isCreate) target.taxCodeKey = normalizeText(body.taxCodeKey || "");
  if (body.incomeAccount !== undefined || isCreate) {
    const accountId = normalizeText(body.incomeAccount || "");
    if (accountId) {
      if (!mongoose.Types.ObjectId.isValid(accountId)) throw createError(400, "Invalid income account");
      const account = await ChartOfAccount.findOne({ _id: accountId, business: businessId }).select("_id type").lean();
      if (!account) throw createError(400, "Income account not found");
      if (String(account.type || "").toLowerCase() !== "income") throw createError(400, "Choose an income account");
      target.incomeAccount = account._id;
    } else {
      target.incomeAccount = null;
    }
  }
  if (body.isActive !== undefined) target.isActive = Boolean(body.isActive);
};

export const addChargeType = async (req, res, next) => {
  try {
    const businessId = resolveAuthorizedBusinessId(req);
    const name = normalizeText(req.body?.name);
    if (!name) return next(createError(400, "Charge type name is required"));
    const code = slugifyChargeCode(req.body?.code || name);
    if (!code) return next(createError(400, "Charge type name must contain letters or numbers"));

    const settings = await ensureSettingsDocument(businessId);
    if (!Array.isArray(settings.chargeTypes)) settings.chargeTypes = [];
    ensureUniqueCollectionName({ items: settings.chargeTypes, name, label: "Charge type" });
    if (settings.chargeTypes.some((t) => String(t.code) === code)) {
      return next(createError(409, "A charge type with this code already exists"));
    }

    const chargeType = { _id: new mongoose.Types.ObjectId(), name, code, isActive: true };
    await applyChargeTypeFields({ businessId, target: chargeType, body: req.body || {}, isCreate: true });
    settings.chargeTypes.push(chargeType);
    await settings.save();
    clearChargeTypeCache(businessId);
    res.status(201).json({ chargeType, settings, message: "Charge type added successfully" });
  } catch (err) {
    next(err);
  }
};

export const updateChargeType = async (req, res, next) => {
  try {
    const businessId = resolveAuthorizedBusinessId(req);
    const settings = await findCompanySettings(businessId);
    if (!settings) return next(createError(404, "Settings not found"));
    const chargeType = settings.chargeTypes?.id(req.params.chargeTypeId);
    if (!chargeType) return next(createError(404, "Charge type not found"));

    if (req.body?.name !== undefined) {
      const name = normalizeText(req.body.name);
      if (!name) return next(createError(400, "Charge type name is required"));
      ensureUniqueCollectionName({ items: settings.chargeTypes, name, excludeId: req.params.chargeTypeId, label: "Charge type" });
      chargeType.name = name;
    }
    await applyChargeTypeFields({ businessId, target: chargeType, body: req.body || {}, isCreate: false });
    await settings.save();
    clearChargeTypeCache(businessId);
    res.status(200).json({ chargeType, settings, message: "Charge type updated successfully" });
  } catch (err) {
    next(err);
  }
};

export const deleteChargeType = async (req, res, next) => {
  try {
    const businessId = resolveAuthorizedBusinessId(req);
    clearChargeTypeCache(businessId);
    return await archiveEmbeddedSetting({
      req,
      res,
      next,
      businessId,
      itemId: req.params.chargeTypeId,
      collectionKey: "chargeTypes",
      successLabel: "Charge type",
    });
  } catch (err) {
    next(err);
  }
};

export const addDepositType = async (req, res, next) => {
  try {
    const businessId = resolveAuthorizedBusinessId(req);
    const name = normalizeText(req.body?.name);
    const description = normalizeText(req.body?.description);
    const code = normalizeText(req.body?.code).toUpperCase();
    const defaultAmount = toNumber(req.body?.defaultAmount, 0);
    const refundable = req.body?.refundable === undefined ? true : Boolean(req.body.refundable);

    if (!name) {
      return next(createError(400, "Deposit type name is required"));
    }

    if (defaultAmount < 0) {
      return next(createError(400, "Default deposit amount cannot be negative"));
    }

    const settings = await ensureSettingsDocument(businessId);
    ensureUniqueCollectionName({ items: settings.depositTypes, name, label: "Deposit type" });

    const newDepositType = {
      _id: new mongoose.Types.ObjectId(),
      name,
      description,
      code,
      defaultAmount,
      refundable,
      isActive: true,
    };

    settings.depositTypes.push(newDepositType);
    await settings.save();

    res.status(201).json({ depositType: newDepositType, settings, message: "Deposit type added successfully" });
  } catch (err) {
    next(err);
  }
};

export const updateDepositType = async (req, res, next) => {
  try {
    const businessId = resolveAuthorizedBusinessId(req);
    const { depositTypeId } = req.params;
    const settings = await findCompanySettings(businessId);
    if (!settings) {
      return next(createError(404, "Settings not found"));
    }

    const depositType = settings.depositTypes.id(depositTypeId);
    if (!depositType) {
      return next(createError(404, "Deposit type not found"));
    }

    if (req.body?.name !== undefined) {
      const name = normalizeText(req.body.name);
      if (!name) {
        return next(createError(400, "Deposit type name is required"));
      }
      ensureUniqueCollectionName({
        items: settings.depositTypes,
        name,
        excludeId: depositTypeId,
        label: "Deposit type",
      });
      depositType.name = name;
    }
    if (req.body?.description !== undefined) depositType.description = normalizeText(req.body.description);
    if (req.body?.code !== undefined) depositType.code = normalizeText(req.body.code).toUpperCase();
    if (req.body?.defaultAmount !== undefined) {
      const defaultAmount = toNumber(req.body.defaultAmount, 0);
      if (defaultAmount < 0) {
        return next(createError(400, "Default deposit amount cannot be negative"));
      }
      depositType.defaultAmount = defaultAmount;
    }
    if (req.body?.refundable !== undefined) depositType.refundable = Boolean(req.body.refundable);
    if (req.body?.isActive !== undefined) depositType.isActive = Boolean(req.body.isActive);

    await settings.save();
    res.status(200).json({ depositType, settings, message: "Deposit type updated successfully" });
  } catch (err) {
    next(err);
  }
};

export const deleteDepositType = async (req, res, next) => {
  try {
    const businessId = resolveAuthorizedBusinessId(req);
    const { depositTypeId } = req.params;
    return await archiveEmbeddedSetting({
      req,
      res,
      next,
      businessId,
      itemId: depositTypeId,
      collectionKey: "depositTypes",
      successLabel: "Deposit type",
    });
  } catch (err) {
    next(err);
  }
};

export const updateAccountingDefaults = async (req, res, next) => {
  try {
    const businessId = resolveAuthorizedBusinessId(req);
    let settings = await findCompanySettings(businessId);
    if (!settings) {
      settings = await createSettingsIfMissing(businessId);
      ensureSettingsTaxConfiguration(settings);
    }

    const incomingDefaults = req.body?.accountingDefaults || {};
    const nextDefaults = { ...(settings.accountingDefaults?.toObject?.() || settings.accountingDefaults || {}) };

    for (const field of ACCOUNTING_DEFAULT_FIELDS) {
      if (!(field in incomingDefaults)) continue;
      const account = await validateAccountingDefaultAccount({
        businessId,
        field,
        rawValue: incomingDefaults[field],
      });
      nextDefaults[field] = account?._id || null;
    }

    settings.accountingDefaults = nextDefaults;
    await settings.save();
    await logAuditEvent({
      req,
      company: businessId,
      action: "settings.accounting_defaults.update",
      category: "settings",
      severity: "critical",
      targetType: "CompanySettings",
      targetId: settings._id,
      targetName: "Accounting defaults",
      message: "Updated accounting defaults",
      metadata: { fields: Object.keys(incomingDefaults || {}) },
    });

    return res.status(200).json({
      message: "Accounting defaults updated successfully",
      accountingDefaults: settings.accountingDefaults,
      settings,
    });
  } catch (err) {
    next(err);
  }
};

export const updateHrAccountingDefaults = async (req, res, next) => {
  try {
    const businessId = resolveAuthorizedBusinessId(req);
    let settings = await findCompanySettings(businessId);
    if (!settings) {
      settings = await createSettingsIfMissing(businessId);
      ensureSettingsTaxConfiguration(settings);
    }

    const incomingDefaults = req.body?.hrAccountingDefaults || {};
    const nextDefaults = { ...(settings.hrAccountingDefaults?.toObject?.() || settings.hrAccountingDefaults || {}) };

    for (const field of HR_ACCOUNTING_DEFAULT_FIELDS) {
      if (!(field in incomingDefaults)) continue;
      const account = await validateHrAccountingDefaultAccount({
        businessId,
        field,
        rawValue: incomingDefaults[field],
      });
      nextDefaults[field] = account?._id || null;
    }

    settings.hrAccountingDefaults = nextDefaults;
    await settings.save();
    await logAuditEvent({
      req,
      company: businessId,
      action: "settings.hr_accounting_defaults.update",
      category: "settings",
      severity: "critical",
      targetType: "CompanySettings",
      targetId: settings._id,
      targetName: "HR accounting defaults",
      message: "Updated HR accounting defaults",
      metadata: { fields: Object.keys(incomingDefaults || {}) },
    });

    return res.status(200).json({
      message: "HR accounting defaults updated successfully",
      hrAccountingDefaults: settings.hrAccountingDefaults,
      settings,
    });
  } catch (err) {
    next(err);
  }
};

export const updateInventoryAccountingDefaults = async (req, res, next) => {
  try {
    const businessId = resolveAuthorizedBusinessId(req);
    let settings = await findCompanySettings(businessId);
    if (!settings) {
      settings = await createSettingsIfMissing(businessId);
      ensureSettingsTaxConfiguration(settings);
    }

    const incomingDefaults = req.body?.inventoryAccountingDefaults || {};
    const nextDefaults = { ...(settings.inventoryAccountingDefaults?.toObject?.() || settings.inventoryAccountingDefaults || {}) };

    for (const field of INV_ACCOUNTING_DEFAULT_FIELDS) {
      if (!(field in incomingDefaults)) continue;
      const account = await validateInvAccountingDefaultAccount({
        businessId,
        field,
        rawValue: incomingDefaults[field],
      });
      nextDefaults[field] = account?._id || null;
    }

    settings.inventoryAccountingDefaults = nextDefaults;
    await settings.save();
    await logAuditEvent({
      req,
      company: businessId,
      action: "settings.inventory_accounting_defaults.update",
      category: "settings",
      severity: "critical",
      targetType: "CompanySettings",
      targetId: settings._id,
      targetName: "Inventory accounting defaults",
      message: "Updated inventory accounting defaults",
      metadata: { fields: Object.keys(incomingDefaults || {}) },
    });

    return res.status(200).json({
      message: "Inventory accounting defaults updated successfully",
      inventoryAccountingDefaults: settings.inventoryAccountingDefaults,
      settings,
    });
  } catch (err) {
    next(err);
  }
};

export const updateTaxConfiguration = async (req, res, next) => {
  try {
    const businessId = resolveAuthorizedBusinessId(req);
    let settings = await findCompanySettings(businessId);
    if (!settings) {
      settings = await createSettingsIfMissing(businessId);
    }

    ensureSettingsTaxConfiguration(settings);

    const incomingSettings = req.body?.taxSettings || {};
    const incomingCodes = Array.isArray(req.body?.taxCodes) ? req.body.taxCodes : settings.taxCodes;

    const normalized = normalizeCompanyTaxConfiguration({
      taxSettings: { ...(settings.taxSettings?.toObject?.() || settings.taxSettings || {}), ...incomingSettings },
      taxCodes: incomingCodes,
    });

    validateNormalizedTaxConfiguration(normalized);

    const storedCodes = normalized.taxCodes.map(mapTaxCodeForStorage);

    settings.set("taxSettings", normalized.taxSettings);
    settings.set("taxCodes", storedCodes);
    settings.markModified("taxSettings");
    settings.markModified("taxCodes");

    if (req.body?.mriRate !== undefined) {
      const parsedMriRate = Number(req.body.mriRate);
      if (!Number.isFinite(parsedMriRate) || parsedMriRate < 0 || parsedMriRate > 1) {
        return next(createError(400, "MRI rate must be between 0 and 1 (e.g. 0.075 for 7.5%)."));
      }
      settings.mriRate = parsedMriRate;
    }

    await settings.save();
    await settings.populate?.("accountingDefaults.tenantReceivableAccount accountingDefaults.rentIncomeAccount accountingDefaults.utilityRechargeIncomeAccount accountingDefaults.penaltyIncomeAccount accountingDefaults.depositLiabilityAccount accountingDefaults.managementCommissionIncomeAccount accountingDefaults.leaseAgreementFeeIncomeAccount");
    await logAuditEvent({
      req,
      company: businessId,
      action: "settings.tax.update",
      category: "settings",
      severity: "critical",
      targetType: "CompanySettings",
      targetId: settings._id,
      targetName: "Tax configuration",
      message: "Updated tax configuration",
      metadata: {
        taxEnabled: Boolean(settings.taxSettings?.enabled),
        taxCodeCount: Array.isArray(settings.taxCodes) ? settings.taxCodes.length : 0,
      },
    });

    res.status(200).json({
      message: "Tax configuration updated successfully",
      taxSettings: settings.taxSettings,
      taxCodes: settings.taxCodes,
      mriRate: settings.mriRate,
      settings,
    });
  } catch (err) {
    next(err);
  }
};

export const updateExpenseApprovalSettings = async (req, res, next) => {
  try {
    const businessId = resolveAuthorizedBusinessId(req);
    let settings = await findCompanySettings(businessId);
    if (!settings) {
      settings = await createSettingsIfMissing(businessId);
    }

    const { expenseApprovalThreshold } = req.body || {};
    if (expenseApprovalThreshold !== undefined) {
      if (expenseApprovalThreshold === null || expenseApprovalThreshold === "") {
        settings.expenseApprovalThreshold = null;
      } else {
        const parsed = Number(expenseApprovalThreshold);
        if (!Number.isFinite(parsed) || parsed < 0) {
          return next(createError(400, "expenseApprovalThreshold must be a non-negative number, or empty to disable tiering."));
        }
        settings.expenseApprovalThreshold = parsed;
      }
    }

    const previousRequireDifferentApprover = settings.requireDifferentApprover !== false;
    if (req.body?.requireDifferentApprover !== undefined) {
      if (typeof req.body.requireDifferentApprover !== "boolean") {
        return next(createError(400, "requireDifferentApprover must be true or false."));
      }
      settings.requireDifferentApprover = req.body.requireDifferentApprover;
    }
    // Per-document choices: { journal_entry: true, commission_payout: false, ... }
    const docChanges = [];
    if (req.body?.differentApproverByDocument !== undefined) {
      const incoming = req.body.differentApproverByDocument;
      if (!incoming || typeof incoming !== "object" || Array.isArray(incoming)) {
        return next(createError(400, "differentApproverByDocument must be an object of document: true/false."));
      }
      for (const [key, value] of Object.entries(incoming)) {
        if (!isApprovalDocumentKey(key)) return next(createError(400, `Unknown approval document: ${key}`));
        if (typeof value !== "boolean") return next(createError(400, `${key} must be true or false.`));
        const before = documentTickFor(settings, key);
        if (!settings.differentApproverByDocument) settings.differentApproverByDocument = new Map();
        settings.differentApproverByDocument.set(key, value);
        if (before !== value) docChanges.push({ key, from: before, to: value });
      }
    }
    const previousRequireJournalApproval = settings.requireJournalApproval === true;
    if (req.body?.requireJournalApproval !== undefined) {
      if (typeof req.body.requireJournalApproval !== "boolean") {
        return next(createError(400, "requireJournalApproval must be true or false."));
      }
      settings.requireJournalApproval = req.body.requireJournalApproval;
    }

    await settings.save();
    invalidateSettingsCache(String(businessId));

    const requireDifferentApprover = settings.requireDifferentApprover !== false;
    if (requireDifferentApprover !== previousRequireDifferentApprover) {
      await logAuditEvent({
        req,
        company: businessId,
        action: "settings.approvals.update",
        category: "settings",
        severity: "critical",
        targetType: "CompanySettings",
        targetId: settings._id,
        targetName: "Approval controls",
        message: requireDifferentApprover
          ? "Turned ON: approver must be a different person from the preparer"
          : "Turned OFF: approver must be a different person from the preparer",
        changes: [{ field: "requireDifferentApprover", from: previousRequireDifferentApprover, to: requireDifferentApprover }],
        metadata: { requireDifferentApprover },
      });
    }

    if (docChanges.length) {
      const labelOf = Object.fromEntries(APPROVAL_DOCUMENTS.map((d) => [d.key, d.label]));
      await logAuditEvent({
        req,
        company: businessId,
        action: "settings.approvals.update",
        category: "settings",
        severity: "critical",
        targetType: "CompanySettings",
        targetId: settings._id,
        targetName: "Approval controls",
        message: `Approver must be a different person: ${docChanges.map((c) => `${labelOf[c.key]} ${c.to ? "ON" : "OFF"}`).join(", ")}`,
        changes: docChanges.map((c) => ({ field: `differentApprover.${c.key}`, from: c.from, to: c.to })),
        metadata: { differentApproverByDocument: Object.fromEntries(docChanges.map((c) => [c.key, c.to])) },
      });
    }

    const requireJournalApproval = settings.requireJournalApproval === true;
    if (requireJournalApproval !== previousRequireJournalApproval) {
      await logAuditEvent({
        req,
        company: businessId,
        action: "settings.approvals.update",
        category: "settings",
        severity: "critical",
        targetType: "CompanySettings",
        targetId: settings._id,
        targetName: "Approval controls",
        message: requireJournalApproval
          ? "Turned ON: journals must be approved before posting"
          : "Turned OFF: journals must be approved before posting",
        changes: [{ field: "requireJournalApproval", from: previousRequireJournalApproval, to: requireJournalApproval }],
        metadata: { requireJournalApproval },
      });
    }

    res.status(200).json({
      message: "Expense approval settings updated successfully",
      expenseApprovalThreshold: settings.expenseApprovalThreshold,
      requireJournalApproval,
      requireDifferentApprover,
      differentApproverEnforced: await isDifferentApproverEnforced(businessId, requireDifferentApprover),
      approvalDocuments: APPROVAL_DOCUMENTS.map(({ key, module, label, labels }) => ({ key, module, label, labels, differentApprover: documentTickFor(settings, key) })),
      differentApproverEnforcedFor: await differentApproverEnforcedByDocument(businessId, settings),
    });
  } catch (err) {
    next(err);
  }
};

export const updateIncomeRules = async (req, res, next) => {
  try {
    const businessId = resolveAuthorizedBusinessId(req);
    let settings = await findCompanySettings(businessId);
    if (!settings) {
      settings = await createSettingsIfMissing(businessId);
    }

    const { latePenaltyBeneficiary, leaseFeeBeneficiary, manualReceiptConfirmation } = req.body || {};

    if (latePenaltyBeneficiary !== undefined) {
      if (!["landlord", "manager"].includes(latePenaltyBeneficiary)) {
        return next(createError(400, "latePenaltyBeneficiary must be 'landlord' or 'manager'."));
      }
      settings.set("incomeRules.latePenaltyBeneficiary", latePenaltyBeneficiary);
    }

    if (leaseFeeBeneficiary !== undefined) {
      if (!["landlord", "manager"].includes(leaseFeeBeneficiary)) {
        return next(createError(400, "leaseFeeBeneficiary must be 'landlord' or 'manager'."));
      }
      settings.set("incomeRules.leaseFeeBeneficiary", leaseFeeBeneficiary);
    }

    if (manualReceiptConfirmation !== undefined) {
      if (!["on_save", "on_review"].includes(manualReceiptConfirmation)) {
        return next(createError(400, "manualReceiptConfirmation must be 'on_save' or 'on_review'."));
      }
      settings.set("incomeRules.manualReceiptConfirmation", manualReceiptConfirmation);
    }

    settings.markModified("incomeRules");
    await settings.save();
    invalidateSettingsCache(String(businessId));

    res.status(200).json({
      message: "Income rules updated successfully",
      incomeRules: settings.incomeRules,
      settings,
    });
  } catch (err) {
    next(err);
  }
};

const PMS_BILLING_PREFIX_FIELDS = {
  invoicePrefix:         "INV",
  depositInvoicePrefix:  "DINV",
  creditNotePrefix:      "CN",
  debitNotePrefix:       "DN",
  receiptPrefix:         "REC",
  landlordReceiptPrefix: "LRC",
  tenantCodePrefix:      "TT",
  voucherPrefix:         "PM",
  agreementNumberPrefix: "AGR",
  inspectionPrefix:      "INSP",
  journalPrefix:         "JRN",
  propertyCodePrefix:    "PRO",
  unitCodePrefix:        "U",
};

export const updatePmsBillingPrefixes = async (req, res, next) => {
  try {
    const businessId = resolveAuthorizedBusinessId(req);
    let settings = await findCompanySettings(businessId);
    if (!settings) {
      settings = await createSettingsIfMissing(businessId);
    }

    const incoming = req.body || {};
    for (const [field, fallback] of Object.entries(PMS_BILLING_PREFIX_FIELDS)) {
      if (incoming[field] === undefined) continue;
      settings.set(`pmsBilling.${field}`, cleanPrefix(incoming[field], fallback));
    }

    settings.markModified("pmsBilling");
    await settings.save();
    invalidateSettingsCache(String(businessId));

    await logAuditEvent({
      req,
      company: businessId,
      action: "settings.pms_billing_prefixes.update",
      category: "settings",
      severity: "important",
      targetType: "CompanySettings",
      targetId: settings._id,
      targetName: "PMS document numbering",
      message: "Updated PMS document numbering prefixes",
      metadata: { fields: Object.keys(incoming).filter((k) => k in PMS_BILLING_PREFIX_FIELDS) },
    });

    res.status(200).json({
      message: "Document numbering prefixes updated successfully",
      pmsBilling: settings.pmsBilling,
      settings,
    });
  } catch (err) {
    next(err);
  }
};

export const updateInvoiceDueDateSettings = async (req, res, next) => {
  try {
    const businessId = resolveAuthorizedBusinessId(req);
    let settings = await findCompanySettings(businessId);
    if (!settings) {
      settings = await createSettingsIfMissing(businessId);
    }

    const { defaultDueDay, graceDaysBeforeOverdue } = req.body || {};

    if (defaultDueDay !== undefined) {
      const day = Number(defaultDueDay);
      if (!Number.isFinite(day) || day < 1 || day > 28) {
        return next(createError(400, "defaultDueDay must be a number between 1 and 28."));
      }
      settings.set("invoiceDueDateSettings.defaultDueDay", Math.trunc(day));
    }

    if (graceDaysBeforeOverdue !== undefined) {
      const grace = Number(graceDaysBeforeOverdue);
      if (!Number.isFinite(grace) || grace < 0 || grace > 30) {
        return next(createError(400, "graceDaysBeforeOverdue must be a number between 0 and 30."));
      }
      settings.set("invoiceDueDateSettings.graceDaysBeforeOverdue", Math.trunc(grace));
    }

    settings.markModified("invoiceDueDateSettings");
    await settings.save();
    invalidateSettingsCache(String(businessId));
    clearInvoiceDueDateSettingsCache();

    await logAuditEvent({
      req,
      company: businessId,
      action: "settings.invoice_due_date_settings.update",
      category: "settings",
      severity: "important",
      targetType: "CompanySettings",
      targetId: settings._id,
      targetName: "Invoice due-date settings",
      message: "Updated invoice due-date settings",
      metadata: { defaultDueDay, graceDaysBeforeOverdue },
    });

    res.status(200).json({
      message: "Invoice due-date settings updated successfully",
      invoiceDueDateSettings: settings.invoiceDueDateSettings,
      settings,
    });
  } catch (err) {
    next(err);
  }
};

const RECEIPT_PRIORITY_GROUPS = ["rent", "deposit", "utility", "late_penalty", "debit_note", "other"];

export const updateReceiptAllocationPriority = async (req, res, next) => {
  try {
    const businessId = resolveAuthorizedBusinessId(req);
    let settings = await findCompanySettings(businessId);
    if (!settings) {
      settings = await createSettingsIfMissing(businessId);
    }

    const { order } = req.body || {};
    const isValidOrder =
      Array.isArray(order) &&
      order.length === RECEIPT_PRIORITY_GROUPS.length &&
      new Set(order).size === RECEIPT_PRIORITY_GROUPS.length &&
      RECEIPT_PRIORITY_GROUPS.every((group) => order.includes(group));

    if (!isValidOrder) {
      return next(createError(
        400,
        `order must contain each of ${RECEIPT_PRIORITY_GROUPS.join(", ")} exactly once.`
      ));
    }

    settings.set("receiptAllocationPriority.order", order);
    settings.markModified("receiptAllocationPriority");
    await settings.save();
    invalidateSettingsCache(String(businessId));
    clearReceiptPriorityRankCache();

    await logAuditEvent({
      req,
      company: businessId,
      action: "settings.receipt_allocation_priority.update",
      category: "settings",
      severity: "important",
      targetType: "CompanySettings",
      targetId: settings._id,
      targetName: "Receipt allocation priority",
      message: "Updated receipt allocation priority order",
      metadata: { order },
    });

    res.status(200).json({
      message: "Receipt allocation priority updated successfully",
      receiptAllocationPriority: settings.receiptAllocationPriority,
      settings,
    });
  } catch (err) {
    next(err);
  }
};

const assertDepositHolderAllowed = async (businessId) => {
  const company = await Company.findById(businessId).lean();
  if (isSelfManagingLandlordCompany(company || {})) {
    throw createError(400, "Deposits are always held by the landlord in self-managing mode.");
  }
};

// What saving the default would change on existing properties and tenants (nothing is written).
export const previewDepositHolderDefault = async (req, res, next) => {
  try {
    const businessId = resolveAuthorizedBusinessId(req);
    const holder = String(req.query.holder || "").trim();
    if (!PROPERTY_HOLDERS.includes(holder)) {
      return next(createError(400, "holder must be propertyManager or landlord."));
    }
    await assertDepositHolderAllowed(businessId);
    const plan = await planDepositHolderChange(businessId, holder);
    res.status(200).json(summarizeDepositHolderPlan(plan));
  } catch (err) {
    next(err);
  }
};

// Saves the default and brings existing properties and tenants in line with it. Tenants whose deposit
// money is still held (or invoiced and unpaid) under the old holder are skipped and listed.
export const updateDepositHolderDefault = async (req, res, next) => {
  try {
    const businessId = resolveAuthorizedBusinessId(req);
    const holder = String(req.body?.holder || "").trim();
    if (!PROPERTY_HOLDERS.includes(holder)) {
      return next(createError(400, "holder must be propertyManager or landlord."));
    }
    await assertDepositHolderAllowed(businessId);

    let settings = await findCompanySettings(businessId);
    if (!settings) settings = await createSettingsIfMissing(businessId);
    const previous = settings.depositHolderDefault || "propertyManager";
    settings.set("depositHolderDefault", holder);
    await settings.save();
    invalidateSettingsCache(String(businessId));
    clearDepositHolderDefaultCache(businessId);

    const plan = await planDepositHolderChange(businessId, holder);
    const result = await applyDepositHolderPlan(businessId, plan);

    await logAuditEvent({
      req,
      company: businessId,
      action: "settings.deposit_holder_default.update",
      category: "settings",
      severity: "important",
      targetType: "CompanySettings",
      targetId: settings._id,
      targetName: "Deposit holder default",
      message: `Deposit holder default set to ${holder === "landlord" ? "Landlord" : "Management Company"}`,
      metadata: {
        previous,
        holder,
        ...result,
        lockedTenants: plan.lockedTenants.map((t) => String(t._id)),
      },
    });

    res.status(200).json({
      message: "Deposit holder default saved",
      depositHolderDefault: holder,
      ...result,
      lockedTenants: plan.lockedTenants,
    });
  } catch (err) {
    next(err);
  }
};

export const updateAutoReceiptSms = async (req, res, next) => {
  try {
    const businessId = resolveAuthorizedBusinessId(req);
    let settings = await findCompanySettings(businessId);
    if (!settings) {
      settings = await createSettingsIfMissing(businessId);
    }

    const { enabled } = req.body || {};
    const current = settings.autoReceiptSms?.toObject?.() || settings.autoReceiptSms || {};
    const merged = {
      ...current,
      ...(enabled !== undefined ? { enabled: Boolean(enabled) } : {}),
    };

    settings.set("autoReceiptSms", merged);
    settings.markModified("autoReceiptSms");
    await settings.save();

    invalidateSettingsCache(String(businessId));

    res.status(200).json({
      message: "Auto receipt SMS setting updated",
      autoReceiptSms: settings.autoReceiptSms,
    });
  } catch (err) {
    next(err);
  }
};

export const updateAutoInvoicing = async (req, res, next) => {
  try {
    const businessId = resolveAuthorizedBusinessId(req);
    let settings = await findCompanySettings(businessId);
    if (!settings) {
      settings = await createSettingsIfMissing(businessId);
    }

    const {
      enabled,
      billingDay,
      daysInAdvance,
      notifyTenants,
      notifyChannel,
    } = req.body || {};

    const current = settings.autoInvoicing?.toObject?.() || settings.autoInvoicing || {};

    const merged = {
      ...current,
      ...(enabled !== undefined ? { enabled: Boolean(enabled) } : {}),
      ...(billingDay !== undefined ? { billingDay: Math.max(1, Math.min(28, Number(billingDay) || 1)) } : {}),
      ...(daysInAdvance !== undefined ? { daysInAdvance: Math.max(0, Math.min(14, Number(daysInAdvance) || 0)) } : {}),
      ...(notifyTenants !== undefined ? { notifyTenants: Boolean(notifyTenants) } : {}),
      ...(notifyChannel !== undefined ? { notifyChannel } : {}),
    };

    settings.set("autoInvoicing", merged);
    settings.markModified("autoInvoicing");
    await settings.save();

    invalidateSettingsCache(String(businessId));

    res.status(200).json({
      message: "Auto invoicing settings updated",
      autoInvoicing: settings.autoInvoicing,
    });
  } catch (err) {
    next(err);
  }
};

const ALLOWED_TERMINOLOGY_KEYS = [
  "tenant", "tenants",
  "unit", "units",
  "property", "properties",
  "landlord", "landlords",
  "rent",
  "lease",
  "meter", "meters",
  "utility", "utilities",
  "invoice", "invoices",
  "receipt", "receipts",
  // Sales module (prefixed so they never clash with the PMS "unit"/"property" terms)
  "saleModule",
  "saleListing", "saleListings",
  "saleProject", "saleProjects",
  "saleUnit", "saleUnits",
  "saleBuyer", "saleBuyers",
  "saleLead", "saleLeads",
  "saleOffer", "saleOffers",
  "saleDeal", "saleDeals",
  "saleAgent", "saleAgents",
];

export const updateTerminology = async (req, res, next) => {
  try {
    const businessId = resolveAuthorizedBusinessId(req);

    const incoming = req.body?.terminology;
    if (!incoming || typeof incoming !== "object" || Array.isArray(incoming)) {
      return next(createError(400, "terminology must be a plain object"));
    }

    let settings = await findCompanySettings(businessId);
    if (!settings) {
      settings = await createSettingsIfMissing(businessId);
    }

    for (const key of ALLOWED_TERMINOLOGY_KEYS) {
      if (!(key in incoming)) continue;
      const value = String(incoming[key] ?? "").trim().slice(0, 40);
      if (value) {
        settings.terminology.set(key, value);
      } else {
        settings.terminology.delete(key);
      }
    }

    settings.markModified("terminology");
    await settings.save();
    invalidateSettingsCache(String(businessId));

    return res.status(200).json({
      message: "Terminology updated",
      terminology: Object.fromEntries(settings.terminology),
      settings,
    });
  } catch (err) {
    next(err);
  }
};
