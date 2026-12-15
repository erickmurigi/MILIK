import mongoose from "mongoose";
import Company from "../../../models/Company.js";
import ChartOfAccount from "../../../models/ChartOfAccount.js";
import { resolveActiveBusinessId, resolveActiveBranchId } from "../services/businessScope.js";
import { CW_SMS_TEMPLATE_DEFAULTS, invalidateSmsSettingsCache, toSingleBrace } from "../services/carwashSmsService.js";
import { mergeSmsTemplatesWithDefaults, getRawSmsProfiles } from "../../../utils/companyModules.js";
import fs from "fs";
import { QUEUE_BG_BASE_URL, deleteQueueBgFile } from "../middleware/queueBgUpload.js";
import CarWashJob from "../models/CarWashJob.js";
import CarWashPayment from "../models/CarWashPayment.js";
import CarWashExpense from "../models/CarWashExpense.js";
import CarWashCommissionPayout from "../models/CarWashCommissionPayout.js";
import CarWashStaffDamage from "../models/CarWashStaffDamage.js";
import CarWashDeposit from "../models/CarWashDeposit.js";
import CarWashStaffCommission from "../models/CarWashStaffCommission.js";
import CarWashStaffSaving from "../models/CarWashStaffSaving.js";
import { listCWAccountTemplates, validateCWAccountOverride, clearCWAccountCache, resolveCarWashAccount } from "../services/carwashAccountingService.js";
import { logAuditEvent } from "../../../utils/auditLogger.js";
import { CARWASH_PREFIX_DEFAULTS } from "../services/carwashNumbers.js";
import { cleanPrefix } from "../../../utils/sequenceService.js";

const METHODS = ["cash", "mpesa", "bank", "card", "other"];

const toOidOrNull = (value) => {
  const s = String(value || "").trim();
  return s && mongoose.Types.ObjectId.isValid(s) ? new mongoose.Types.ObjectId(s) : null;
};

// Merge saved templates with defaults so the UI always gets a full list even for
// newly added template types that an older company document doesn't have yet.
// `generic` = the unified communication.smsTemplates store (single source of truth going
// forward); `legacy` = the old carwashSettings.smsTemplates store, consulted only as a
// read-only fallback for a company that customized a key before the two systems merged and
// hasn't re-saved it since (its body is normalized from the old {{double}} brace syntax).
const mergeSmsTemplates = (generic = [], legacy = []) => {
  const genericByKey = new Map((generic || []).map((t) => [t.key, t]));
  const legacyByKey = new Map((legacy || []).map((t) => [t.key, t]));
  return CW_SMS_TEMPLATE_DEFAULTS.map((def) => {
    const override = genericByKey.get(def.key) || legacyByKey.get(def.key);
    if (!override) return { ...def };
    return {
      ...def,                           // keep placeholders/description from defaults
      enabled:     override.enabled ?? def.enabled,
      messageBody: toSingleBrace(override.messageBody ?? def.messageBody),
    };
  });
};

export const getCarWashSettings = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const company = await Company.findById(business)
      .select("carwashSettings communication.smsTemplates")
      .lean();

    const raw = company?.carwashSettings?.defaultCashbooks || {};

    const ids = METHODS.map((m) => raw[m]).filter(Boolean);
    const accounts = ids.length
      ? await ChartOfAccount.find({ _id: { $in: ids }, business }).select("_id code name subGroup").lean()
      : [];
    const byId = new Map(accounts.map((a) => [String(a._id), a]));

    const defaultCashbooks = METHODS.reduce((acc, m) => {
      const id = raw[m] ? String(raw[m]) : null;
      acc[m] = id ? { _id: id, ...(byId.get(id) || {}) } : null;
      return acc;
    }, {});

    const savingsDeductionPerJob = Number(company?.carwashSettings?.savingsDeductionPerJob ?? 100);
    const savingsEnabled = company?.carwashSettings?.savingsEnabled !== false;
    const smsTemplates = mergeSmsTemplates(company?.communication?.smsTemplates, company?.carwashSettings?.smsTemplates);
    const queueDisplayName    = String(company?.carwashSettings?.queueDisplayName    || "").trim();
    const queueBgImage        = String(company?.carwashSettings?.queueBgImage        || "").trim();
    const discountMinJobPrice = Number(company?.carwashSettings?.discountMinJobPrice ?? 0);
    const discountMaxPercent  = Number(company?.carwashSettings?.discountMaxPercent  ?? 0);
    const damageDeductionMode  = company?.carwashSettings?.damageDeductionMode  || "full";
    const damageDeductionValue = company?.carwashSettings?.damageDeductionValue != null
      ? Number(company.carwashSettings.damageDeductionValue) : null;
    // A Mongoose Map serializes to a plain {code: accountId} object over .lean() + res.json() — already
    // exactly the shape the Accounting Defaults tab's form state reads/writes.
    const accountingDefaults = company?.carwashSettings?.accountingDefaults || {};
    const savedPrefixes = company?.carwashSettings?.numberPrefixes || {};
    const numberPrefixes = Object.fromEntries(Object.entries(CARWASH_PREFIX_DEFAULTS).map(([k, d]) => [k, cleanPrefix(savedPrefixes[k], d)]));

    res.json({ success: true, data: { defaultCashbooks, savingsEnabled, savingsDeductionPerJob, smsTemplates, queueDisplayName, queueBgImage, discountMinJobPrice, discountMaxPercent, damageDeductionMode, damageDeductionValue, accountingDefaults, numberPrefixes } });
  } catch (err) {
    next(err);
  }
};

export const updateCarWashSettings = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const { defaultCashbooks = {}, savingsEnabled, savingsDeductionPerJob, smsTemplates, queueDisplayName, queueBgImage, discountMinJobPrice, discountMaxPercent, damageDeductionMode, damageDeductionValue, numberPrefixes } = req.body;

    const update = {};

    const cashbookVals = {};
    const candidateIds = [];
    for (const method of METHODS) {
      const val = toOidOrNull(defaultCashbooks[method]);
      cashbookVals[method] = val;
      if (val) candidateIds.push(val);
    }

    const cashbookAccounts = candidateIds.length
      ? await ChartOfAccount.find({
          _id: { $in: candidateIds },
          business,
          type: "asset",
          isPosting: true,
          subGroup: { $regex: "cashbook", $options: "i" },
        }).lean()
      : [];
    const cashbookAccountsById = new Map(cashbookAccounts.map((a) => [String(a._id), a]));

    for (const method of METHODS) {
      const val = cashbookVals[method];
      if (val && !cashbookAccountsById.has(String(val))) {
        return next({ status: 400, message: `Invalid cashbook for method "${method}" — must be a posting Cashbooks account` });
      }
      update[`carwashSettings.defaultCashbooks.${method}`] = val;
    }

    if (savingsEnabled !== undefined) {
      update["carwashSettings.savingsEnabled"] = Boolean(savingsEnabled);
    }

    if (savingsDeductionPerJob !== undefined) {
      const amt = Number(savingsDeductionPerJob);
      if (!Number.isFinite(amt) || amt < 0) {
        return next({ status: 400, message: "Savings deduction per job must be zero or more" });
      }
      update["carwashSettings.savingsDeductionPerJob"] = Math.round(amt * 100) / 100;
    }

    if (Array.isArray(smsTemplates)) {
      // Writes go into the unified communication.smsTemplates store (shared with the Company
      // Setup SMS Templates tab) — carwashSettings.smsTemplates is no longer written to, only
      // read as a fallback for not-yet-migrated customizations (see carwashSmsService.js).
      const validKeys = new Set(CW_SMS_TEMPLATE_DEFAULTS.map((t) => t.key));
      const patches = new Map(
        smsTemplates
          .filter((t) => t?.key && validKeys.has(t.key))
          .map((t) => [String(t.key), { enabled: Boolean(t.enabled), messageBody: String(t.messageBody ?? "").trim() }])
      );

      if (patches.size > 0) {
        const current = await Company.findById(business).select("communication.smsTemplates communication.smsProfiles").lean();
        const existingGeneric = Array.isArray(current?.communication?.smsTemplates) ? current.communication.smsTemplates : [];
        const smsProfiles = getRawSmsProfiles(current?.communication || {});

        const existingByKey = new Map(existingGeneric.map((t) => [String(t.key), t]));
        for (const [key, patch] of patches) {
          existingByKey.set(key, { ...(existingByKey.get(key) || { key }), ...patch });
        }

        const merged = mergeSmsTemplatesWithDefaults(Array.from(existingByKey.values()), smsProfiles);
        // Strip synthetic/fake IDs (non-ObjectId strings) so Mongoose auto-assigns real ObjectIds on save
        update["communication.smsTemplates"] = merged.map((t) => {
          const { _id, ...rest } = t;
          return /^[a-f0-9]{24}$/i.test(String(_id || "")) ? { _id, ...rest } : rest;
        });
      }
    }

    if (queueDisplayName !== undefined) {
      update["carwashSettings.queueDisplayName"] = String(queueDisplayName).trim().slice(0, 60);
    }

    if (queueBgImage !== undefined) {
      const url = String(queueBgImage || "").trim().slice(0, 500);
      // Delete old local file when the image is cleared or replaced with an external URL
      if (!url) {
        const current = await Company.findById(business).select("carwashSettings.queueBgImage").lean();
        deleteQueueBgFile(current?.carwashSettings?.queueBgImage);
      }
      update["carwashSettings.queueBgImage"] = url || null;
    }

    if (discountMinJobPrice !== undefined) {
      const v = Number(discountMinJobPrice);
      if (!Number.isFinite(v) || v < 0) return next({ status: 400, message: "Minimum job price must be zero or more" });
      update["carwashSettings.discountMinJobPrice"] = Math.round(v * 100) / 100;
    }

    if (discountMaxPercent !== undefined) {
      const v = Number(discountMaxPercent);
      if (!Number.isFinite(v) || v < 0 || v > 100) return next({ status: 400, message: "Max discount must be between 0 and 100%" });
      update["carwashSettings.discountMaxPercent"] = Math.round(v * 100) / 100;
    }

    const VALID_DMG_MODES = ["full", "percent", "fixed"];
    if (damageDeductionMode !== undefined) {
      if (!VALID_DMG_MODES.includes(damageDeductionMode)) {
        return next({ status: 400, message: "Invalid damage deduction mode" });
      }
      update["carwashSettings.damageDeductionMode"] = damageDeductionMode;
      if (damageDeductionMode === "percent") {
        const pct = Number(damageDeductionValue);
        if (!Number.isFinite(pct) || pct <= 0 || pct > 100) {
          return next({ status: 400, message: "Damage percent deduction must be 1–100" });
        }
        update["carwashSettings.damageDeductionValue"] = Math.round(pct * 100) / 100;
      } else if (damageDeductionMode === "fixed") {
        const fixed = Number(damageDeductionValue);
        if (!Number.isFinite(fixed) || fixed <= 0) {
          return next({ status: 400, message: "Damage fixed deduction must be greater than zero" });
        }
        update["carwashSettings.damageDeductionValue"] = Math.round(fixed * 100) / 100;
      } else {
        update["carwashSettings.damageDeductionValue"] = null;
      }
    }

    // Number prefixes: letters/digits only, blank = default. The counters never embed the prefix, so a
    // change only affects numbers issued from now on — numbering carries on, nothing collides.
    if (numberPrefixes && typeof numberPrefixes === "object") {
      for (const kind of Object.keys(CARWASH_PREFIX_DEFAULTS)) {
        if (numberPrefixes[kind] === undefined) continue;
        const raw = String(numberPrefixes[kind] || "").trim();
        const clean = raw ? cleanPrefix(raw, CARWASH_PREFIX_DEFAULTS[kind]).slice(0, 10) : "";
        update[`carwashSettings.numberPrefixes.${kind}`] = clean === CARWASH_PREFIX_DEFAULTS[kind] ? "" : clean;
      }
    }

    await Company.updateOne({ _id: business }, { $set: update });
    invalidateSmsSettingsCache(business);

    logAuditEvent({
      req, company: business,
      action: "carwash.settings.update",
      category: "carwash",
      severity: "important",
      targetType: "Company",
      targetId: business,
      targetName: "Car Wash settings",
      message: `Updated Car Wash settings (${Object.keys(update).join(", ")})`,
      metadata: { fields: Object.keys(update) },
    });

    res.json({ success: true, message: "Car Wash settings saved" });
  } catch (err) {
    next(err);
  }
};

// Every code in CW_ACCOUNT_TEMPLATES, for the Settings page to render one row per account without a
// second, hand-maintained copy of the registry that could drift out of sync. Each row is enriched with
// `resolvedAccount` — exactly what resolveCarWashAccount would use right now, override or system default.
export const listCarWashAccountingDefaultTemplates = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const templates = listCWAccountTemplates();
    const resolved = await Promise.all(templates.map((t) => resolveCarWashAccount(business, t.code)));
    const accounts = await ChartOfAccount.find({ _id: { $in: resolved.map((a) => a._id) } }).select("code name").lean();
    const accountById = new Map(accounts.map((a) => [String(a._id), a]));
    res.json({
      success: true,
      templates: templates.map((t, i) => {
        const acc = accountById.get(String(resolved[i]._id));
        return { ...t, resolvedAccount: { _id: resolved[i]._id, code: acc?.code || null, name: acc?.name || null } };
      }),
    });
  } catch (err) { next(err); }
};

// Per-business override of which real ChartOfAccount backs each of resolveCarWashAccount's fixed codes.
// `req.body.accountingDefaults` is {code: accountIdOrCode}; an empty string/null for a code clears its
// override back to the system default. Every submitted value is validated against that code's own
// required account type before being saved.
export const updateCarWashAccountingDefaults = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const incoming = req.body?.accountingDefaults || {};

    const company = await Company.findById(business).select("carwashSettings.accountingDefaults").lean();
    const nextDefaults = new Map(Object.entries(company?.carwashSettings?.accountingDefaults || {}));
    for (const [code, rawValue] of Object.entries(incoming)) {
      let account;
      try {
        account = await validateCWAccountOverride({ businessId: business, code, rawValue });
      } catch (validationErr) {
        return next({ status: 400, message: validationErr.message });
      }
      if (account) nextDefaults.set(code, account._id);
      else nextDefaults.delete(code);
    }

    await Company.updateOne({ _id: business }, { $set: { "carwashSettings.accountingDefaults": Object.fromEntries(nextDefaults) } });
    clearCWAccountCache(business);
    res.json({ success: true, message: "Car Wash accounting defaults saved" });
  } catch (err) { next(err); }
};

export const backfillBranches = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const branchId = resolveActiveBranchId(req);
    if (!branchId) return next({ status: 400, message: "No active branch in your session. Switch to a branch first, then try again." });

    const filter = { business, branch: null };
    const update = { $set: { branch: branchId } };

    const [jobs, payments, expenses, payouts, damages, deposits, commissions, savings] = await Promise.all([
      CarWashJob.updateMany(filter, update),
      CarWashPayment.updateMany(filter, update),
      CarWashExpense.updateMany(filter, update),
      CarWashCommissionPayout.updateMany(filter, update),
      CarWashStaffDamage.updateMany(filter, update),
      CarWashDeposit.updateMany(filter, update),
      CarWashStaffCommission.updateMany(filter, update),
      CarWashStaffSaving.updateMany(filter, update),
    ]);

    const total = [jobs, payments, expenses, payouts, damages, deposits, commissions, savings].reduce((s, r) => s + r.modifiedCount, 0);
    res.json({
      success: true,
      message: `Done — ${total} records assigned to this branch.`,
      counts: {
        jobs: jobs.modifiedCount,
        payments: payments.modifiedCount,
        expenses: expenses.modifiedCount,
        commissionPayouts: payouts.modifiedCount,
        staffDamages: damages.modifiedCount,
        deposits: deposits.modifiedCount,
        commissionAccruals: commissions.modifiedCount,
        staffSavings: savings.modifiedCount,
      },
    });
  } catch (err) {
    next(err);
  }
};

const IMAGE_MAGIC = [
  { bytes: [0xFF, 0xD8, 0xFF],             label: "JPEG" },
  { bytes: [0x89, 0x50, 0x4E, 0x47],       label: "PNG"  },
  { bytes: [0x52, 0x49, 0x46, 0x46],       label: "WebP" }, // RIFF header (WebP)
];

const isValidImageFile = (filePath) => {
  try {
    const buf = Buffer.alloc(4);
    const fd  = fs.openSync(filePath, "r");
    fs.readSync(fd, buf, 0, 4, 0);
    fs.closeSync(fd);
    return IMAGE_MAGIC.some(({ bytes }) => bytes.every((b, i) => buf[i] === b));
  } catch {
    return false;
  }
};

export const uploadQueueBgImage = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);

    if (!req.file) {
      return next({ status: 400, message: "No image file provided" });
    }

    // Validate actual file content — mimetype alone can be spoofed
    if (!isValidImageFile(req.file.path)) {
      fs.unlinkSync(req.file.path);
      return next({ status: 400, message: "Invalid file — must be a real JPEG, PNG, or WebP image" });
    }

    // Delete old local file before saving the new one
    const current = await Company.findById(business).select("carwashSettings.queueBgImage").lean();
    deleteQueueBgFile(current?.carwashSettings?.queueBgImage);

    const imageUrl = `${QUEUE_BG_BASE_URL}/${req.file.filename}`;
    await Company.updateOne({ _id: business }, { $set: { "carwashSettings.queueBgImage": imageUrl } });

    res.json({ success: true, url: imageUrl });
  } catch (err) {
    next(err);
  }
};
