import mongoose from "mongoose";
import Company from "../models/Company.js";
import User from "../models/User.js";
import CompanySettings from "../models/CompanySettings.js";
import ChartOfAccount from "../models/ChartOfAccount.js";
import { createError } from "../utils/error.js";
import { escapeRegex } from "../utils/escapeRegex.js";
import {
  buildEmailProfileStatus,
  buildMpesaPaybillStatus,
  buildSmsProfileStatus,
  getPrimaryEmailProfile,
  getPrimaryMpesaPaybillConfig,
  getPrimarySmsProfile,
  getRawEmailProfiles,
  getRawMpesaPaybillConfigs,
  getRawCoopB2BConfigs,
  getRawKcbB2BConfigs,
  getRawEquityB2BConfigs,
  getRawSmsProfiles,
  MPESA_SECRET_FIELDS,
  KCB_SECRET_FIELDS,
  COOP_SECRET_FIELDS,
  EQUITY_SECRET_FIELDS,
  mergeSmsTemplatesWithDefaults,
  mergeEmailTemplatesWithDefaults,
  normalizeCompanyModules,
  normalizeCompanyOperatingMode,
  normalizeCompanyIdentityFields,
  normalizeCompanyTaxRegime,
  normalizePhoneCountryCode,
  normalizeSmsProvider,
  serializeCompanyForClient,
} from "../utils/companyModules.js";
import { buildTaxSettingsForRegime } from "../services/taxCalculationService.js";
import { buildDefaultCompanySettingsData } from "./propertyController/companySettings.js";
import { canAccessCompanyId, normalizeCompanyId, invalidateCompanyCache } from "./verifyToken.js";
import { isSystemAdminUser, hasCompanySetupAccess } from "../utils/permissionControl.js";
import { logAuditEvent } from "../utils/auditLogger.js";
import { ensureSystemChartOfAccounts } from "../services/chartOfAccountsService.js";
import { requireStepUp } from "../services/adminTwoFactorService.js";
import { getLicenceProvider } from "../services/licenceService.js";
import ClientContract from "../modules/clients/models/ClientContract.js";
import { syncContractSchedule } from "../modules/clients/services/clientScheduleService.js";
import { assertCompanyPurgeAllowed, purgeCompanyRecords } from "../services/companyDataResetService.js";
import {
  buildCompanyInternalCopyRecipients,
  buildCompanySmtpTransporter,
  decryptStoredSecret,
  encryptStoredSecret,
  isEmailEnabled,
  resolveCompanyMailSender,
} from "../utils/smtpMailer.js";

// bank configs: only `enabled` (enough for setup readiness) — never their credentials
const companySummarySelect =
  "companyName companyCode isLicenceProvider setupNotNeeded registrationNo postalAddress baseCurrency country town email phoneNo slogan logo unitTypes isActive accountStatus locked licence.status licence.suspendsOn licence.overdueAmount companyMode modules fiscalStartMonth fiscalStartYear operationPeriodType createdAt updatedAt paymentIntegration.mpesaPaybills paymentIntegration.mpesaPaybill paymentIntegration.coopB2BConfigs.enabled paymentIntegration.kcbB2BConfigs.enabled paymentIntegration.equityB2BConfigs.enabled communication.emailEnabled communication.emailProfiles communication.defaultEmailProfileId communication.smsProfiles communication.defaultSmsProfileId communication.smsTemplates communication.emailTemplates";

const companyListSelect = companySummarySelect
  .replace(" communication.smsTemplates", "")
  .replace(" communication.emailTemplates", "");

const buildCompanyCode = (companyName = "") =>
  String(companyName)
    .split(" ")
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase())
    .join("")
    .substring(0, 5);

// Company users get only what the login payload gives them (authController serializer): the
// subscription banner fields, never the contract, billing links or limits. Milik admins see it all.
const trimLicenceForCompanyUser = (licence) =>
  licence?.status
    ? { status: licence.status, suspendsOn: licence.suspendsOn || null, overdueAmount: licence.overdueAmount || 0 }
    : undefined;

const serializeCompanyResponse = (companyDoc, user = null) => {
  const company = companyDoc?.toObject ? companyDoc.toObject() : companyDoc;
  const serialized = serializeCompanyForClient(company, user);
  if (serialized && !isSystemAdminUser(user)) {
    const licence = trimLicenceForCompanyUser(serialized.licence);
    if (licence) serialized.licence = licence;
    else delete serialized.licence;
  }
  return serialized;
};

// requireStepUp as an awaitable check, for actions that are only dangerous for some payloads.
// It passes anyone who isn't a Milik admin (company admins have no authenticator).
const assertStepUp = (req) =>
  new Promise((resolve, reject) => requireStepUp(req, null, (err) => (err ? reject(err) : resolve())));

// Keeps the simple regime picker honest on every subsequent edit, without disturbing a custom
// taxCodes list or per-category breakdown the admin may have since tuned in Settings — only the
// three fields the regime actually controls are touched, via dot-notation so nothing else in
// taxSettings is overwritten. Deliberately NOT an upsert: a company with no CompanySettings
// document yet hasn't been through Settings at all, and creating a bare-minimum doc here would
// permanently skip the richer first-time defaults (utility types, billing periods, commissions...)
// that only get seeded once, in createCompany/getCompanySettings. If no document exists, the next
// time one of those two paths creates it, it reads the company's current (now-updated) taxRegime
// directly — so this is a no-op for that case, not a gap.
const syncCompanyTaxRegime = async (companyId, taxRegime) => {
  const regimeDefaults = buildTaxSettingsForRegime(normalizeCompanyTaxRegime(taxRegime));
  await CompanySettings.findOneAndUpdate(
    { company: companyId },
    {
      $set: {
        "taxSettings.enabled": regimeDefaults.enabled,
        "taxSettings.defaultTaxCodeKey": regimeDefaults.defaultTaxCodeKey,
        "taxSettings.invoiceTaxableByDefault": regimeDefaults.invoiceTaxableByDefault,
      },
    }
  );
};

const normalizeText = (value) => (typeof value === "string" ? value.trim() : "");


const resolveConfigName = (config = {}, index = 0) => {
  const explicitName = normalizeText(config?.name);
  if (explicitName) return explicitName;

  const shortCode = normalizeText(config?.shortCode);
  if (shortCode) return `Paybill ${shortCode}`;

  return `Paybill Configuration ${index + 1}`;
};

const isCashbookLikeAccount = (account = {}) => {
  const code = String(account?.code || "").trim();
  const name = String(account?.name || "").trim();
  const type = String(account?.type || "").trim().toLowerCase();
  return type === "asset" && (/^11/.test(code) || /(cash|bank|mpesa|m-pesa|mobile money|wallet|collection)/i.test(name));
};

const getCompanyMpesaConfigs = (company) => getRawMpesaPaybillConfigs(company?.paymentIntegration || {});

// The getRaw*Configs readers decrypt every secret, so a config read, edited and written back
// would otherwise land in the DB in plaintext — every untouched sibling config and every secret
// the user didn't retype. All writes go through the setters below, which seal them here.
const sealSecrets = (configs, fields) => (Array.isArray(configs) ? configs : []).map((config) => {
  if (!config) return config;
  const sealed = config.toObject ? config.toObject() : { ...config };
  for (const field of fields) {
    const value = sealed[field];
    if (typeof value === "string" && value && !value.startsWith("enc:")) sealed[field] = encryptStoredSecret(value);
  }
  return sealed;
});

const setCompanyMpesaConfigs = (company, configs = []) => {
  const currentIntegration = company.paymentIntegration?.toObject
    ? company.paymentIntegration.toObject()
    : company.paymentIntegration || {};

  company.paymentIntegration = {
    ...currentIntegration,
    mpesaPaybills: sealSecrets(configs, MPESA_SECRET_FIELDS),
    // the model rebuilds this single copy from the list; left in place, it restores a deleted last paybill
    mpesaPaybill: {},
  };
};

const getCompanyCoopConfigs = (company) => getRawCoopB2BConfigs(company?.paymentIntegration || {});

const setCompanyCoopConfigs = (company, configs = []) => {
  const cur = company.paymentIntegration?.toObject
    ? company.paymentIntegration.toObject()
    : company.paymentIntegration || {};
  company.paymentIntegration = { ...cur, coopB2BConfigs: sealSecrets(configs, COOP_SECRET_FIELDS) };
};

// Co-op Bank calls one Milik-wide endpoint and the connection ID (or the institution code
// in the legacy URL) is what routes the call to a company, so both must be unique system-wide.
const assertCoopIdentityUnique = async ({ company, config, skipConfigId = "" }) => {
  const escape = (v) => String(v).replace(/[|\\{}()[\]^$+*?.]/g, "\\$&");
  const checks = [
    ["connectionID", "Connection ID"],
    ["institutionCode", "Institution code"],
  ];
  for (const [field, label] of checks) {
    const value = normalizeText(config?.[field]);
    if (!value) continue;
    const exact = new RegExp(`^${escape(value)}$`, "i");
    const sameCompanyClash = getCompanyCoopConfigs(company).some(
      (c) => String(c?._id || "") !== skipConfigId && exact.test(normalizeText(c?.[field]))
    );
    const otherCompanyClash = await Company.exists({
      _id: { $ne: company._id },
      [`paymentIntegration.coopB2BConfigs.${field}`]: exact,
    });
    if (sameCompanyClash || otherCompanyClash) {
      throw createError(409, `${label} "${value}" is already in use. Generate or enter a different one.`);
    }
  }
};

// connectionPassword is checked byte-for-byte against every inbound Co-op call's Basic Auth header
// (coopB2BCollections.js), so it's encrypted here before storage — same chokepoint pattern as
// M-Pesa/KCB/Equity's secrets above. getRawCoopB2BConfigs decrypts on the way back out.
const applyCoopB2BMutation = async ({ company, payload, actorUserId }) => {
  const action   = normalizeText(payload?.action).toLowerCase();
  const configId = normalizeText(payload?.configId);
  const cfg      = payload?.config || {};

  if (!["create", "update", "delete"].includes(action)) {
    throw createError(400, "Invalid Co-op B2B configuration action.");
  }

  const existing = getCompanyCoopConfigs(company);
  if (action !== "delete") {
    await assertCoopIdentityUnique({ company, config: cfg, skipConfigId: action === "update" ? configId : "" });
  }

  if (action === "create") {
    const newConfig = {
      name:                     normalizeText(cfg.name) || `Co-op B2B ${existing.length + 1}`,
      enabled:                  Boolean(cfg.enabled),
      institutionCode:          normalizeText(cfg.institutionCode),
      institutionName:          normalizeText(cfg.institutionName),
      connectionID:             normalizeText(cfg.connectionID),
      connectionPassword:       normalizeText(cfg.connectionPassword) ? encryptStoredSecret(normalizeText(cfg.connectionPassword)) : "",
      coopBankAccountNumber:    normalizeText(cfg.coopBankAccountNumber),
      paybillNumber:            normalizeText(cfg.paybillNumber),
      defaultCashbookAccountId: cfg.defaultCashbookAccountId || null,
      defaultCashbookAccountName: normalizeText(cfg.defaultCashbookAccountName),
      postingMode:              cfg.postingMode === "auto_post_matched" ? "auto_post_matched" : "manual_review",
      lastConfiguredAt:         new Date(),
      lastConfiguredBy:         normalizeText(actorUserId),
    };
    setCompanyCoopConfigs(company, [...existing, newConfig]);
    return;
  }

  if (!configId) throw createError(400, "Co-op B2B configuration id is required.");

  const idx = existing.findIndex((c) => String(c?._id || "") === configId);
  if (idx === -1) throw createError(404, "Co-op B2B configuration not found.");

  if (action === "delete") {
    setCompanyCoopConfigs(company, existing.filter((_, i) => i !== idx));
    return;
  }

  const prev = existing[idx];
  const updated = {
    ...prev,
    name:                     normalizeText(cfg.name)             || prev.name,
    enabled:                  cfg.enabled !== undefined ? Boolean(cfg.enabled) : prev.enabled,
    institutionCode:          cfg.institutionCode !== undefined   ? normalizeText(cfg.institutionCode)         : prev.institutionCode,
    institutionName:          cfg.institutionName !== undefined   ? normalizeText(cfg.institutionName)         : prev.institutionName,
    connectionID:             cfg.connectionID !== undefined      ? normalizeText(cfg.connectionID)            : prev.connectionID,
    connectionPassword:       normalizeText(cfg.connectionPassword) ? encryptStoredSecret(normalizeText(cfg.connectionPassword)) : prev.connectionPassword,
    coopBankAccountNumber:    cfg.coopBankAccountNumber !== undefined ? normalizeText(cfg.coopBankAccountNumber) : prev.coopBankAccountNumber,
    paybillNumber:            cfg.paybillNumber !== undefined     ? normalizeText(cfg.paybillNumber)           : prev.paybillNumber,
    defaultCashbookAccountId: cfg.defaultCashbookAccountId !== undefined ? (cfg.defaultCashbookAccountId || null) : prev.defaultCashbookAccountId,
    defaultCashbookAccountName: cfg.defaultCashbookAccountName !== undefined ? normalizeText(cfg.defaultCashbookAccountName) : prev.defaultCashbookAccountName,
    postingMode:              cfg.postingMode === "auto_post_matched" ? "auto_post_matched" : (prev.postingMode || "manual_review"),
    lastConfiguredAt:         new Date(),
    lastConfiguredBy:         normalizeText(actorUserId),
  };
  setCompanyCoopConfigs(company, existing.map((c, i) => (i === idx ? updated : c)));
};

const getCompanyKcbConfigs = (company) => getRawKcbB2BConfigs(company?.paymentIntegration || {});

const setCompanyKcbConfigs = (company, configs = []) => {
  const cur = company.paymentIntegration?.toObject
    ? company.paymentIntegration.toObject()
    : company.paymentIntegration || {};
  company.paymentIntegration = { ...cur, kcbB2BConfigs: sealSecrets(configs, KCB_SECRET_FIELDS) };
};

// Mirrors applyCoopB2BMutation exactly, except consumerKey/consumerSecret are OAuth
// credentials (same sensitivity as M-Pesa's) so they're encrypted here before storage —
// getRawKcbB2BConfigs decrypts on the way back out, same chokepoint pattern as M-Pesa.
const applyKcbB2BMutation = ({ company, payload, actorUserId }) => {
  const action   = normalizeText(payload?.action).toLowerCase();
  const configId = normalizeText(payload?.configId);
  const cfg      = payload?.config || {};

  if (!["create", "update", "delete"].includes(action)) {
    throw createError(400, "Invalid KCB Bank configuration action.");
  }

  const existing = getCompanyKcbConfigs(company);

  if (action === "create") {
    const newConfig = {
      name:                     normalizeText(cfg.name) || `KCB Bank ${existing.length + 1}`,
      enabled:                  Boolean(cfg.enabled),
      tillNumber:               normalizeText(cfg.tillNumber),
      organizationShortCode:    normalizeText(cfg.organizationShortCode),
      consumerKey:              normalizeText(cfg.consumerKey) ? encryptStoredSecret(normalizeText(cfg.consumerKey)) : "",
      consumerSecret:           normalizeText(cfg.consumerSecret) ? encryptStoredSecret(normalizeText(cfg.consumerSecret)) : "",
      defaultCashbookAccountId: cfg.defaultCashbookAccountId || null,
      defaultCashbookAccountName: normalizeText(cfg.defaultCashbookAccountName),
      postingMode:              cfg.postingMode === "auto_post_matched" ? "auto_post_matched" : "manual_review",
      lastConfiguredAt:         new Date(),
      lastConfiguredBy:         normalizeText(actorUserId),
    };
    setCompanyKcbConfigs(company, [...existing, newConfig]);
    return;
  }

  if (!configId) throw createError(400, "KCB Bank configuration id is required.");

  const idx = existing.findIndex((c) => String(c?._id || "") === configId);
  if (idx === -1) throw createError(404, "KCB Bank configuration not found.");

  if (action === "delete") {
    setCompanyKcbConfigs(company, existing.filter((_, i) => i !== idx));
    return;
  }

  const prev = existing[idx];
  const updated = {
    ...prev,
    name:                     normalizeText(cfg.name)             || prev.name,
    enabled:                  cfg.enabled !== undefined ? Boolean(cfg.enabled) : prev.enabled,
    tillNumber:               cfg.tillNumber !== undefined            ? normalizeText(cfg.tillNumber)            : prev.tillNumber,
    organizationShortCode:    cfg.organizationShortCode !== undefined ? normalizeText(cfg.organizationShortCode) : prev.organizationShortCode,
    consumerKey:              normalizeText(cfg.consumerKey)    ? encryptStoredSecret(normalizeText(cfg.consumerKey))    : prev.consumerKey,
    consumerSecret:           normalizeText(cfg.consumerSecret) ? encryptStoredSecret(normalizeText(cfg.consumerSecret)) : prev.consumerSecret,
    defaultCashbookAccountId: cfg.defaultCashbookAccountId !== undefined ? (cfg.defaultCashbookAccountId || null) : prev.defaultCashbookAccountId,
    defaultCashbookAccountName: cfg.defaultCashbookAccountName !== undefined ? normalizeText(cfg.defaultCashbookAccountName) : prev.defaultCashbookAccountName,
    postingMode:              cfg.postingMode === "auto_post_matched" ? "auto_post_matched" : (prev.postingMode || "manual_review"),
    lastConfiguredAt:         new Date(),
    lastConfiguredBy:         normalizeText(actorUserId),
  };
  setCompanyKcbConfigs(company, existing.map((c, i) => (i === idx ? updated : c)));
};

const getCompanyEquityConfigs = (company) => getRawEquityB2BConfigs(company?.paymentIntegration || {});

const setCompanyEquityConfigs = (company, configs = []) => {
  const cur = company.paymentIntegration?.toObject
    ? company.paymentIntegration.toObject()
    : company.paymentIntegration || {};
  company.paymentIntegration = { ...cur, equityB2BConfigs: sealSecrets(configs, EQUITY_SECRET_FIELDS) };
};

// Mirrors applyKcbB2BMutation, with four secrets instead of two — apiKey, consumerSecret and
// privateKeyPem authenticate/sign the outbound create-payment-link call to Jenga; ipnPassword is
// what we check the inbound IPN's Basic Auth header against. getRawEquityB2BConfigs decrypts all
// four on the way back out.
const applyEquityB2BMutation = ({ company, payload, actorUserId }) => {
  const action   = normalizeText(payload?.action).toLowerCase();
  const configId = normalizeText(payload?.configId);
  const cfg      = payload?.config || {};

  if (!["create", "update", "delete"].includes(action)) {
    throw createError(400, "Invalid Equity Bank configuration action.");
  }

  const existing = getCompanyEquityConfigs(company);

  if (action === "create") {
    const newConfig = {
      name:                     normalizeText(cfg.name) || `Equity Bank ${existing.length + 1}`,
      enabled:                  Boolean(cfg.enabled),
      merchantCode:             normalizeText(cfg.merchantCode),
      apiKey:                   normalizeText(cfg.apiKey)         ? encryptStoredSecret(normalizeText(cfg.apiKey))         : "",
      consumerSecret:           normalizeText(cfg.consumerSecret) ? encryptStoredSecret(normalizeText(cfg.consumerSecret)) : "",
      privateKeyPem:            normalizeText(cfg.privateKeyPem)  ? encryptStoredSecret(normalizeText(cfg.privateKeyPem))  : "",
      ipnUsername:              normalizeText(cfg.ipnUsername),
      ipnPassword:              normalizeText(cfg.ipnPassword)    ? encryptStoredSecret(normalizeText(cfg.ipnPassword))    : "",
      defaultCashbookAccountId: cfg.defaultCashbookAccountId || null,
      defaultCashbookAccountName: normalizeText(cfg.defaultCashbookAccountName),
      postingMode:              cfg.postingMode === "auto_post_matched" ? "auto_post_matched" : "manual_review",
      lastConfiguredAt:         new Date(),
      lastConfiguredBy:         normalizeText(actorUserId),
    };
    setCompanyEquityConfigs(company, [...existing, newConfig]);
    return;
  }

  if (!configId) throw createError(400, "Equity Bank configuration id is required.");

  const idx = existing.findIndex((c) => String(c?._id || "") === configId);
  if (idx === -1) throw createError(404, "Equity Bank configuration not found.");

  if (action === "delete") {
    setCompanyEquityConfigs(company, existing.filter((_, i) => i !== idx));
    return;
  }

  const prev = existing[idx];
  const updated = {
    ...prev,
    name:                     normalizeText(cfg.name)         || prev.name,
    enabled:                  cfg.enabled !== undefined ? Boolean(cfg.enabled) : prev.enabled,
    merchantCode:             cfg.merchantCode !== undefined ? normalizeText(cfg.merchantCode) : prev.merchantCode,
    apiKey:                   normalizeText(cfg.apiKey)         ? encryptStoredSecret(normalizeText(cfg.apiKey))         : prev.apiKey,
    consumerSecret:           normalizeText(cfg.consumerSecret) ? encryptStoredSecret(normalizeText(cfg.consumerSecret)) : prev.consumerSecret,
    privateKeyPem:            normalizeText(cfg.privateKeyPem)  ? encryptStoredSecret(normalizeText(cfg.privateKeyPem))  : prev.privateKeyPem,
    ipnUsername:              cfg.ipnUsername !== undefined ? normalizeText(cfg.ipnUsername) : prev.ipnUsername,
    ipnPassword:              normalizeText(cfg.ipnPassword)    ? encryptStoredSecret(normalizeText(cfg.ipnPassword))    : prev.ipnPassword,
    defaultCashbookAccountId: cfg.defaultCashbookAccountId !== undefined ? (cfg.defaultCashbookAccountId || null) : prev.defaultCashbookAccountId,
    defaultCashbookAccountName: cfg.defaultCashbookAccountName !== undefined ? normalizeText(cfg.defaultCashbookAccountName) : prev.defaultCashbookAccountName,
    postingMode:              cfg.postingMode === "auto_post_matched" ? "auto_post_matched" : (prev.postingMode || "manual_review"),
    lastConfiguredAt:         new Date(),
    lastConfiguredBy:         normalizeText(actorUserId),
  };
  setCompanyEquityConfigs(company, existing.map((c, i) => (i === idx ? updated : c)));
};


const EMAIL_USAGE_TAGS = [
  "receipts",
  "invoices",
  "landlord_statements",
  "system_alerts",
  "trial_requests",
  "onboarding",
];

const normalizeEmail = (value) => normalizeText(value).toLowerCase();

const isValidEmailAddress = (value = "") => /^\S+@\S+\.\S+$/.test(String(value || "").trim());

const validateEmailAddress = (value = "", fieldLabel = "Email address") => {
  const normalizedValue = normalizeEmail(value);
  if (!normalizedValue) return;
  if (!isValidEmailAddress(normalizedValue)) {
    throw createError(400, `${fieldLabel} is not valid.`);
  }
};

const normalizeUsageTags = (value = []) => {
  const values = Array.isArray(value) ? value : [value];
  return Array.from(
    new Set(
      values
        .map((item) => normalizeText(item).toLowerCase())
        .filter((item) => EMAIL_USAGE_TAGS.includes(item))
    )
  );
};

const resolveEmailProfileName = (profile = {}, index = 0) => {
  const explicitName = normalizeText(profile?.name);
  if (explicitName) return explicitName;

  const senderEmail = normalizeEmail(profile?.senderEmail);
  if (senderEmail) return senderEmail;

  return `Email Profile ${index + 1}`;
};

const validateSmtpPort = (value) => {
  if (value === undefined || value === null || value === "") return;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw createError(400, "SMTP port must be a valid number between 1 and 65535.");
  }
};

const getCompanyEmailProfiles = (company) => getRawEmailProfiles(company?.communication || {});

const resolveDefaultEmailProfileId = (profiles = [], requestedDefaultId = null) => {
  const normalizedRequested = normalizeText(requestedDefaultId);
  if (normalizedRequested) {
    const matchingByRequested = profiles.find((profile) => String(profile?._id || "") === normalizedRequested);
    if (matchingByRequested?._id) return matchingByRequested._id;
  }

  return (
    profiles.find((profile) => profile?.isDefault)?._id ||
    profiles.find((profile) => profile?.enabled)?._id ||
    profiles[0]?._id ||
    null
  );
};

const setCompanyEmailProfiles = (company, profiles = [], requestedDefaultId = null) => {
  const currentCommunication = company.communication?.toObject
    ? company.communication.toObject()
    : company.communication || {};

  const resolvedDefaultId = resolveDefaultEmailProfileId(profiles, requestedDefaultId);
  const nextProfiles = profiles.map((profile) => ({
    ...profile,
    isDefault: Boolean(resolvedDefaultId) && String(profile?._id || "") === String(resolvedDefaultId),
  }));

  company.communication = {
    ...currentCommunication,
    emailProfiles: nextProfiles,
    defaultEmailProfileId: resolvedDefaultId || null,
  };
};

const ensureUniqueEmailProfileNameInCompany = ({ profiles = [], profileId = null, name = "" }) => {
  const normalizedName = normalizeText(name).toLowerCase();
  if (!normalizedName) return;

  const duplicate = profiles.find(
    (profile) =>
      String(profile?._id || "") !== String(profileId || "") &&
      normalizeText(profile?.name).toLowerCase() === normalizedName
  );

  if (duplicate) {
    throw createError(400, "Use a different email profile name. This company already has one with the same name.");
  }
};

const buildEmailProfileRecord = ({
  existingProfile = {},
  payload = {},
  actorUserId,
  index = 0,
  isCreate = false,
}) => {
  const nextProfile = {
    _id: existingProfile?._id || new mongoose.Types.ObjectId(),
    name: resolveEmailProfileName(existingProfile, index),
    senderName: normalizeText(existingProfile?.senderName),
    senderEmail: normalizeEmail(existingProfile?.senderEmail),
    replyTo: normalizeEmail(existingProfile?.replyTo),
    smtpHost: normalizeText(existingProfile?.smtpHost).toLowerCase(),
    smtpPort: Number(existingProfile?.smtpPort || 0) || null,
    encryption: ["ssl", "tls", "none"].includes(normalizeText(existingProfile?.encryption).toLowerCase())
      ? normalizeText(existingProfile?.encryption).toLowerCase()
      : "ssl",
    username: normalizeText(existingProfile?.username),
    passwordEncrypted: normalizeText(existingProfile?.passwordEncrypted),
    internalCopyEmail: normalizeEmail(existingProfile?.internalCopyEmail),
    internalCopyMode: ["bcc", "cc", "none"].includes(normalizeText(existingProfile?.internalCopyMode).toLowerCase())
      ? normalizeText(existingProfile?.internalCopyMode).toLowerCase()
      : "none",
    usageTags: normalizeUsageTags(existingProfile?.usageTags),
    enabled: Boolean(existingProfile?.enabled),
    isDefault: Boolean(existingProfile?.isDefault),
    lastTestStatus: ["success", "failed", "never"].includes(normalizeText(existingProfile?.lastTestStatus).toLowerCase())
      ? normalizeText(existingProfile?.lastTestStatus).toLowerCase()
      : "never",
    lastTestedAt: existingProfile?.lastTestedAt || null,
    lastTestMessage: normalizeText(existingProfile?.lastTestMessage),
    lastSuccessfulSendAt: existingProfile?.lastSuccessfulSendAt || null,
    lastUpdatedAt: existingProfile?.lastUpdatedAt || null,
    lastUpdatedBy: normalizeText(existingProfile?.lastUpdatedBy),
  };

  let hasChanges = isCreate;

  const applyBoolean = (field) => {
    if (payload[field] === undefined) return;
    const nextValue = Boolean(payload[field]);
    if (nextProfile[field] !== nextValue) {
      nextProfile[field] = nextValue;
      hasChanges = true;
    }
  };

  if (payload.name !== undefined) {
    const value = normalizeText(payload.name);
    if (!value) {
      throw createError(400, "Enter a profile name for this email configuration.");
    }
    if (nextProfile.name !== value) {
      nextProfile.name = value;
      hasChanges = true;
    }
  } else if (!normalizeText(nextProfile.name)) {
    nextProfile.name = resolveEmailProfileName({ ...nextProfile, ...payload }, index);
    hasChanges = true;
  }

  if (payload.senderName !== undefined) {
    const value = normalizeText(payload.senderName);
    if (nextProfile.senderName !== value) {
      nextProfile.senderName = value;
      hasChanges = true;
    }
  }

  if (payload.senderEmail !== undefined) {
    const value = normalizeEmail(payload.senderEmail);
    validateEmailAddress(value, "Sender email");
    if (nextProfile.senderEmail !== value) {
      nextProfile.senderEmail = value;
      hasChanges = true;
    }
  }

  if (payload.replyTo !== undefined) {
    const value = normalizeEmail(payload.replyTo);
    validateEmailAddress(value, "Reply-to email");
    if (nextProfile.replyTo !== value) {
      nextProfile.replyTo = value;
      hasChanges = true;
    }
  }

  if (payload.smtpHost !== undefined) {
    const value = normalizeText(payload.smtpHost).toLowerCase();
    if (nextProfile.smtpHost !== value) {
      nextProfile.smtpHost = value;
      hasChanges = true;
    }
  }

  if (payload.smtpPort !== undefined) {
    const rawValue = payload.smtpPort;
    if (rawValue === "" || rawValue === null) {
      if (nextProfile.smtpPort !== null) {
        nextProfile.smtpPort = null;
        hasChanges = true;
      }
    } else {
      validateSmtpPort(rawValue);
      const numericPort = Number(rawValue);
      if (nextProfile.smtpPort !== numericPort) {
        nextProfile.smtpPort = numericPort;
        hasChanges = true;
      }
    }
  }

  if (payload.encryption !== undefined) {
    const value = normalizeText(payload.encryption).toLowerCase();
    const nextValue = ["ssl", "tls", "none"].includes(value) ? value : "ssl";
    if (nextProfile.encryption !== nextValue) {
      nextProfile.encryption = nextValue;
      hasChanges = true;
    }
  }

  if (payload.username !== undefined) {
    const value = normalizeText(payload.username);
    if (nextProfile.username !== value) {
      nextProfile.username = value;
      hasChanges = true;
    }
  }

  if (payload.password !== undefined) {
    const value = normalizeText(payload.password);
    if (value) {
      nextProfile.passwordEncrypted = encryptStoredSecret(value);
      hasChanges = true;
    }
  }

  if (payload.internalCopyEmail !== undefined) {
    const value = normalizeEmail(payload.internalCopyEmail);
    validateEmailAddress(value, "Internal copy email");
    if (nextProfile.internalCopyEmail !== value) {
      nextProfile.internalCopyEmail = value;
      hasChanges = true;
    }
  }

  if (payload.internalCopyMode !== undefined) {
    const value = normalizeText(payload.internalCopyMode).toLowerCase();
    const nextValue = ["bcc", "cc", "none"].includes(value) ? value : "none";
    if (nextProfile.internalCopyMode !== nextValue) {
      nextProfile.internalCopyMode = nextValue;
      hasChanges = true;
    }
  }

  if (payload.usageTags !== undefined) {
    const nextTags = normalizeUsageTags(payload.usageTags);
    if (JSON.stringify(nextProfile.usageTags) !== JSON.stringify(nextTags)) {
      nextProfile.usageTags = nextTags;
      hasChanges = true;
    }
  }

  applyBoolean("enabled");
  applyBoolean("isDefault");

  if (nextProfile.isDefault) {
    nextProfile.enabled = true;
  }

  const status = buildEmailProfileStatus({
    ...nextProfile,
    hasPassword: Boolean(nextProfile.passwordEncrypted),
  });

  if ((nextProfile.enabled || nextProfile.isDefault) && !status.isConfigured) {
    throw createError(
      400,
      "Complete the sender details, SMTP host, port, username and password before enabling this email profile."
    );
  }

  if (hasChanges) {
    nextProfile.lastUpdatedAt = new Date();
    nextProfile.lastUpdatedBy = actorUserId ? String(actorUserId) : normalizeText(existingProfile?.lastUpdatedBy);
  }

  return nextProfile;
};

const applyEmailProfileMutation = ({ company, payload, actorUserId }) => {
  const action = normalizeText(payload?.action).toLowerCase();
  const profileId = normalizeText(payload?.profileId);
  const profilePayload = payload?.profile || {};
  const existingProfiles = getCompanyEmailProfiles(company);

  if (!["create", "update", "delete"].includes(action)) {
    throw createError(400, "Invalid email profile action.");
  }

  if (action === "create") {
    const nextProfile = buildEmailProfileRecord({
      existingProfile: {},
      payload: profilePayload,
      actorUserId,
      index: existingProfiles.length,
      isCreate: true,
    });

    ensureUniqueEmailProfileNameInCompany({
      profiles: existingProfiles,
      profileId: nextProfile._id,
      name: nextProfile.name,
    });

    setCompanyEmailProfiles(
      company,
      [...existingProfiles, nextProfile],
      nextProfile.isDefault ? nextProfile._id : company.communication?.defaultEmailProfileId || null
    );
    return;
  }

  if (!profileId) {
    throw createError(400, "Email profile id is required for this action.");
  }

  const targetIndex = existingProfiles.findIndex((profile) => String(profile?._id || "") === profileId);
  if (targetIndex === -1) {
    throw createError(404, "Email profile not found for this company.");
  }

  if (action === "delete") {
    const nextProfiles = existingProfiles.filter((profile) => String(profile?._id || "") !== profileId);
    setCompanyEmailProfiles(company, nextProfiles, company.communication?.defaultEmailProfileId || null);
    return;
  }

  const nextProfile = buildEmailProfileRecord({
    existingProfile: existingProfiles[targetIndex],
    payload: profilePayload,
    actorUserId,
    index: targetIndex,
    isCreate: false,
  });

  ensureUniqueEmailProfileNameInCompany({
    profiles: existingProfiles,
    profileId,
    name: nextProfile.name,
  });

  const nextProfiles = existingProfiles.map((profile, index) => (index === targetIndex ? nextProfile : profile));
  const currentDefaultId = normalizeText(company.communication?.defaultEmailProfileId || "");
  const requestedDefaultId = nextProfile.isDefault
    ? nextProfile._id
    : currentDefaultId === profileId
      ? null
      : company.communication?.defaultEmailProfileId || null;

  setCompanyEmailProfiles(company, nextProfiles, requestedDefaultId);
};

const getCompanySmsProfiles = (company) => getRawSmsProfiles(company?.communication || {});

const resolveDefaultSmsProfileId = (profiles = [], requestedDefaultId = null) => {
  const normalizedRequested = normalizeText(requestedDefaultId);
  if (normalizedRequested) {
    const matchingByRequested = profiles.find((profile) => String(profile?._id || "") === normalizedRequested);
    if (matchingByRequested?._id) return matchingByRequested._id;
  }

  return (
    profiles.find((profile) => profile?.isDefault)?._id ||
    profiles.find((profile) => profile?.enabled)?._id ||
    profiles[0]?._id ||
    null
  );
};

const setCompanySmsProfiles = (company, profiles = [], requestedDefaultId = null) => {
  const currentCommunication = company.communication?.toObject
    ? company.communication.toObject()
    : company.communication || {};

  const resolvedDefaultId = resolveDefaultSmsProfileId(profiles, requestedDefaultId);
  const nextProfiles = profiles.map((profile) => ({
    ...profile,
    isDefault: Boolean(resolvedDefaultId) && String(profile?._id || "") === String(resolvedDefaultId),
  }));

  company.communication = {
    ...currentCommunication,
    smsProfiles: nextProfiles,
    defaultSmsProfileId: resolvedDefaultId || null,
  };
};

const ensureUniqueSmsProfileNameInCompany = ({ profiles = [], profileId = null, name = "" }) => {
  const normalizedName = normalizeText(name).toLowerCase();
  if (!normalizedName) return;

  const duplicate = profiles.find(
    (profile) =>
      String(profile?._id || "") !== String(profileId || "") &&
      normalizeText(profile?.name).toLowerCase() === normalizedName
  );

  if (duplicate) {
    throw createError(400, "Use a different SMS configuration name. This company already has one with the same name.");
  }
};

const buildSmsProfileRecord = ({ existingProfile = {}, payload = {}, actorUserId, index = 0, isCreate = false }) => {
  const nextProfile = {
    _id: existingProfile?._id || new mongoose.Types.ObjectId(),
    name: normalizeText(existingProfile?.name) || `SMS Profile ${index + 1}`,
    provider: normalizeSmsProvider(existingProfile?.provider),
    senderId: normalizeText(existingProfile?.senderId),
    accountUsername: normalizeText(existingProfile?.accountUsername),
    apiKeyEncrypted: normalizeText(existingProfile?.apiKeyEncrypted),
    apiSecretEncrypted: normalizeText(existingProfile?.apiSecretEncrypted),
    defaultCountryCode: normalizePhoneCountryCode(existingProfile?.defaultCountryCode),
    callbackUrl: normalizeText(existingProfile?.callbackUrl),
    enabled: Boolean(existingProfile?.enabled),
    isDefault: Boolean(existingProfile?.isDefault),
    lastTestStatus: ["success", "failed", "never"].includes(normalizeText(existingProfile?.lastTestStatus).toLowerCase())
      ? normalizeText(existingProfile?.lastTestStatus).toLowerCase()
      : "never",
    lastTestedAt: existingProfile?.lastTestedAt || null,
    lastTestMessage: normalizeText(existingProfile?.lastTestMessage),
    lastUpdatedAt: existingProfile?.lastUpdatedAt || null,
    lastUpdatedBy: normalizeText(existingProfile?.lastUpdatedBy),
  };

  let hasChanges = isCreate;

  const applyBoolean = (field) => {
    if (payload[field] === undefined) return;
    const nextValue = Boolean(payload[field]);
    if (nextProfile[field] !== nextValue) {
      nextProfile[field] = nextValue;
      hasChanges = true;
    }
  };

  if (payload.name !== undefined) {
    const value = normalizeText(payload.name);
    if (!value) {
      throw createError(400, "Enter a profile name for this SMS configuration.");
    }
    if (nextProfile.name !== value) {
      nextProfile.name = value;
      hasChanges = true;
    }
  }

  if (payload.provider !== undefined) {
    const value = normalizeSmsProvider(payload.provider);
    if (nextProfile.provider !== value) {
      nextProfile.provider = value;
      hasChanges = true;
    }
  }

  if (payload.senderId !== undefined) {
    const value = normalizeText(payload.senderId);
    if (nextProfile.senderId !== value) {
      nextProfile.senderId = value;
      hasChanges = true;
    }
  }

  if (payload.accountUsername !== undefined) {
    const value = normalizeText(payload.accountUsername);
    if (nextProfile.accountUsername !== value) {
      nextProfile.accountUsername = value;
      hasChanges = true;
    }
  }

  if (payload.apiKey !== undefined) {
    const value = normalizeText(payload.apiKey);
    if (value) {
      nextProfile.apiKeyEncrypted = encryptStoredSecret(value);
      hasChanges = true;
    }
  }

  if (payload.apiSecret !== undefined) {
    const value = normalizeText(payload.apiSecret);
    if (value) {
      nextProfile.apiSecretEncrypted = encryptStoredSecret(value);
      hasChanges = true;
    }
  }

  if (payload.defaultCountryCode !== undefined) {
    const value = normalizePhoneCountryCode(payload.defaultCountryCode);
    if (nextProfile.defaultCountryCode !== value) {
      nextProfile.defaultCountryCode = value;
      hasChanges = true;
    }
  }

  if (payload.callbackUrl !== undefined) {
    const value = normalizeText(payload.callbackUrl);
    if (nextProfile.callbackUrl !== value) {
      nextProfile.callbackUrl = value;
      hasChanges = true;
    }
  }

  applyBoolean("enabled");
  applyBoolean("isDefault");

  if (nextProfile.isDefault) {
    nextProfile.enabled = true;
  }

  const status = buildSmsProfileStatus({
    ...nextProfile,
    hasApiKey: Boolean(nextProfile.apiKeyEncrypted),
  });

  if ((nextProfile.enabled || nextProfile.isDefault) && !status.isConfigured) {
    throw createError(
      400,
      "Complete the provider, sender ID, account username and API key before enabling this SMS configuration."
    );
  }

  if (hasChanges) {
    nextProfile.lastUpdatedAt = new Date();
    nextProfile.lastUpdatedBy = actorUserId ? String(actorUserId) : normalizeText(existingProfile?.lastUpdatedBy);
  }

  return nextProfile;
};

const applySmsProfileMutation = ({ company, payload, actorUserId }) => {
  const action = normalizeText(payload?.action).toLowerCase();
  const profileId = normalizeText(payload?.profileId);
  const profilePayload = payload?.profile || {};
  const existingProfiles = getCompanySmsProfiles(company);

  if (!["create", "update", "delete"].includes(action)) {
    throw createError(400, "Invalid SMS profile action.");
  }

  if (action === "create") {
    const nextProfile = buildSmsProfileRecord({
      existingProfile: {},
      payload: profilePayload,
      actorUserId,
      index: existingProfiles.length,
      isCreate: true,
    });

    ensureUniqueSmsProfileNameInCompany({
      profiles: existingProfiles,
      profileId: nextProfile._id,
      name: nextProfile.name,
    });

    setCompanySmsProfiles(
      company,
      [...existingProfiles, nextProfile],
      nextProfile.isDefault ? nextProfile._id : company.communication?.defaultSmsProfileId || null
    );
    return;
  }

  if (!profileId) {
    throw createError(400, "SMS profile id is required for this action.");
  }

  const targetIndex = existingProfiles.findIndex((profile) => String(profile?._id || "") === profileId);
  if (targetIndex === -1) {
    throw createError(404, "SMS profile not found for this company.");
  }

  if (action === "delete") {
    const nextProfiles = existingProfiles.filter((profile) => String(profile?._id || "") !== profileId);
    setCompanySmsProfiles(company, nextProfiles, company.communication?.defaultSmsProfileId || null);
    return;
  }

  const nextProfile = buildSmsProfileRecord({
    existingProfile: existingProfiles[targetIndex],
    payload: profilePayload,
    actorUserId,
    index: targetIndex,
    isCreate: false,
  });

  ensureUniqueSmsProfileNameInCompany({
    profiles: existingProfiles,
    profileId,
    name: nextProfile.name,
  });

  const nextProfiles = existingProfiles.map((profile, index) => (index === targetIndex ? nextProfile : profile));
  const currentDefaultId = normalizeText(company.communication?.defaultSmsProfileId || "");
  const requestedDefaultId = nextProfile.isDefault
    ? nextProfile._id
    : currentDefaultId === profileId
      ? null
      : company.communication?.defaultSmsProfileId || null;

  setCompanySmsProfiles(company, nextProfiles, requestedDefaultId);
};

const getCompanySmsTemplates = (company) => mergeSmsTemplatesWithDefaults(
  company?.communication?.smsTemplates || [],
  getCompanySmsProfiles(company)
);

const setCompanySmsTemplates = (company, templates = []) => {
  const currentCommunication = company.communication?.toObject
    ? company.communication.toObject()
    : company.communication || {};
  const smsProfiles = getCompanySmsProfiles(company);
  const merged = mergeSmsTemplatesWithDefaults(templates, smsProfiles);
  // Strip synthetic/fake IDs (non-ObjectId strings) so Mongoose auto-assigns real ObjectIds on save
  const toSave = merged.map((template) => {
    const { _id, ...rest } = template;
    return /^[a-f0-9]{24}$/i.test(String(_id || '')) ? { _id, ...rest } : rest;
  });
  company.communication = { ...currentCommunication, smsTemplates: toSave };
};

const applySmsTemplateMutation = ({ company, payload, actorUserId }) => {
  const action = normalizeText(payload?.action).toLowerCase();
  const templateId = normalizeText(payload?.templateId);
  const templateKey = normalizeText(payload?.templateKey);
  const templatePayload = payload?.template || {};
  const currentTemplates = getCompanySmsTemplates(company);

  if (action === "reset_defaults") {
    setCompanySmsTemplates(company, []);
    return;
  }

  if (action !== "update") {
    throw createError(400, "Invalid SMS template action.");
  }

  const targetIndex = currentTemplates.findIndex(
    (template) =>
      String(template?._id || "") === templateId ||
      normalizeText(template?.key) === templateKey
  );

  if (targetIndex === -1) {
    throw createError(404, "SMS template not found for this company.");
  }

  const smsProfiles = getCompanySmsProfiles(company);
  const validProfileIds = new Set(smsProfiles.map((profile) => String(profile?._id || "")).filter(Boolean));
  const existingTemplate = currentTemplates[targetIndex];
  const nextTemplate = {
    ...existingTemplate,
    enabled: templatePayload.enabled === undefined ? Boolean(existingTemplate.enabled) : Boolean(templatePayload.enabled),
    sendMode: ["manual", "automatic"].includes(normalizeText(templatePayload.sendMode).toLowerCase())
      ? normalizeText(templatePayload.sendMode).toLowerCase()
      : existingTemplate.sendMode,
    profileId:
      templatePayload.profileId === undefined
        ? existingTemplate.profileId || ''
        : validProfileIds.has(normalizeText(templatePayload.profileId))
          ? normalizeText(templatePayload.profileId)
          : '',
    messageBody:
      templatePayload.messageBody === undefined
        ? existingTemplate.messageBody
        : normalizeText(templatePayload.messageBody),
    lastUpdatedAt: new Date(),
    lastUpdatedBy: actorUserId ? String(actorUserId) : normalizeText(existingTemplate?.lastUpdatedBy),
  };

  if (!nextTemplate.messageBody) {
    throw createError(400, "Enter the SMS template message before saving.");
  }

  const nextTemplates = currentTemplates.map((template, index) => (index == targetIndex ? nextTemplate : template));
  setCompanySmsTemplates(company, nextTemplates);
};

const getCompanyEmailTemplates = (company) => mergeEmailTemplatesWithDefaults(
  company?.communication?.emailTemplates || [],
  getCompanyEmailProfiles(company)
);

const setCompanyEmailTemplates = (company, templates = []) => {
  const currentCommunication = company.communication?.toObject
    ? company.communication.toObject()
    : company.communication || {};
  const emailProfiles = getCompanyEmailProfiles(company);
  const merged = mergeEmailTemplatesWithDefaults(templates, emailProfiles);
  // Strip synthetic/fake IDs (non-ObjectId strings) so Mongoose auto-assigns real ObjectIds on save
  const toSave = merged.map((template) => {
    const { _id, ...rest } = template;
    return /^[a-f0-9]{24}$/i.test(String(_id || '')) ? { _id, ...rest } : rest;
  });
  company.communication = { ...currentCommunication, emailTemplates: toSave };
};

const applyEmailTemplateMutation = ({ company, payload, actorUserId }) => {
  const action = normalizeText(payload?.action).toLowerCase();
  const templateId = normalizeText(payload?.templateId);
  const templateKey = normalizeText(payload?.templateKey);
  const templatePayload = payload?.template || {};
  const currentTemplates = getCompanyEmailTemplates(company);

  if (action === "reset_defaults") {
    setCompanyEmailTemplates(company, []);
    return;
  }

  if (action !== "update") {
    throw createError(400, "Invalid email template action.");
  }

  const targetIndex = currentTemplates.findIndex(
    (template) =>
      String(template?._id || "") === templateId ||
      normalizeText(template?.key) === templateKey
  );

  if (targetIndex === -1) {
    throw createError(404, "Email template not found for this company.");
  }

  const emailProfiles = getCompanyEmailProfiles(company);
  const validProfileIds = new Set(emailProfiles.map((profile) => String(profile?._id || "")).filter(Boolean));
  const existingTemplate = currentTemplates[targetIndex];
  const nextTemplate = {
    ...existingTemplate,
    enabled: templatePayload.enabled === undefined ? Boolean(existingTemplate.enabled) : Boolean(templatePayload.enabled),
    sendMode: ["manual", "automatic"].includes(normalizeText(templatePayload.sendMode).toLowerCase())
      ? normalizeText(templatePayload.sendMode).toLowerCase()
      : existingTemplate.sendMode,
    profileId:
      templatePayload.profileId === undefined
        ? existingTemplate.profileId || ''
        : validProfileIds.has(normalizeText(templatePayload.profileId))
          ? normalizeText(templatePayload.profileId)
          : '',
    subject:
      templatePayload.subject === undefined
        ? existingTemplate.subject
        : normalizeText(templatePayload.subject),
    messageBody:
      templatePayload.messageBody === undefined
        ? existingTemplate.messageBody
        : normalizeText(templatePayload.messageBody),
    lastUpdatedAt: new Date(),
    lastUpdatedBy: actorUserId ? String(actorUserId) : normalizeText(existingTemplate?.lastUpdatedBy),
  };

  if (!nextTemplate.subject) {
    throw createError(400, "Enter the email subject before saving.");
  }
  if (!nextTemplate.messageBody) {
    throw createError(400, "Enter the email template message before saving.");
  }

  const nextTemplates = currentTemplates.map((template, index) => (index == targetIndex ? nextTemplate : template));
  setCompanyEmailTemplates(company, nextTemplates);
};

const validatePaybillNumber = (shortCode = "") => {
  if (shortCode && !/^\d{5,7}$/.test(shortCode)) {
    throw createError(400, "Paybill number must contain 5 to 7 digits.");
  }
};

const ensureUniqueConfigNameInCompany = ({ configs = [], configId = null, name = "" }) => {
  const normalizedName = normalizeText(name).toLowerCase();
  if (!normalizedName) return;

  const duplicate = configs.find(
    (config) =>
      String(config?._id || "") !== String(configId || "") &&
      normalizeText(config?.name).toLowerCase() === normalizedName
  );

  if (duplicate) {
    throw createError(400, "Use a different Paybill configuration name. This company already has one with the same name.");
  }
};

const ensureUniqueShortCode = async ({ companyId, configs = [], configId = null, shortCode = "" }) => {
  const normalizedShortCode = normalizeText(shortCode);
  if (!normalizedShortCode) return;

  const duplicateInCompany = configs.find(
    (config) =>
      String(config?._id || "") !== String(configId || "") &&
      normalizeText(config?.shortCode) === normalizedShortCode
  );

  if (duplicateInCompany) {
    throw createError(400, "This company already has another Paybill configuration using the same Paybill number.");
  }

  const duplicateInOtherCompany = await Company.findOne({
    _id: { $ne: companyId },
    $or: [
      { "paymentIntegration.mpesaPaybills.shortCode": normalizedShortCode },
      { "paymentIntegration.mpesaPaybill.shortCode": normalizedShortCode },
    ],
  })
    .select("_id companyName")
    .lean();

  if (duplicateInOtherCompany) {
    throw createError(400, "This M-Pesa Paybill is already assigned to another company.");
  }
};

const buildMpesaConfigRecord = async ({
  company,
  configs,
  existingConfig = {},
  payload = {},
  actorUserId,
  index = 0,
  isCreate = false,
}) => {
  const nextConfig = {
    _id: existingConfig?._id || new mongoose.Types.ObjectId(),
    name: resolveConfigName(existingConfig, index),
    enabled: Boolean(existingConfig?.enabled),
    isActive: Boolean(existingConfig?.isActive),
    shortCode: normalizeText(existingConfig?.shortCode),
    kind: existingConfig?.kind === "buygoods" ? "buygoods" : "paybill",
    tillNumber: normalizeText(existingConfig?.tillNumber),
    consumerKey: normalizeText(existingConfig?.consumerKey),
    consumerSecret: normalizeText(existingConfig?.consumerSecret),
    passkey: normalizeText(existingConfig?.passkey),
    defaultCashbookAccountId: existingConfig?.defaultCashbookAccountId || null,
    defaultCashbookAccountName: normalizeText(existingConfig?.defaultCashbookAccountName),
    unmatchedPaymentMode:
      existingConfig?.unmatchedPaymentMode === "hold_unallocated" ? "hold_unallocated" : "manual_review",
    postingMode:
      existingConfig?.postingMode === "auto_post_matched" ? "auto_post_matched" : "manual_review",
    callbackMode: "milik_managed",
    responseType: existingConfig?.responseType === "Cancelled" ? "Cancelled" : "Completed",
    accountReferenceSource: "tenant_code",
    tenantAccountReferenceLabel: "Tenant Code",
    initiatorName:      normalizeText(existingConfig?.initiatorName),
    initiatorPassword:  normalizeText(existingConfig?.initiatorPassword),
    securityCredential: normalizeText(existingConfig?.securityCredential),
    lastConfiguredAt: existingConfig?.lastConfiguredAt || null,
    lastConfiguredBy: normalizeText(existingConfig?.lastConfiguredBy),
  };

  let hasChanges = isCreate;

  const applyBoolean = (field) => {
    if (payload[field] === undefined) return;
    const nextValue = Boolean(payload[field]);
    if (nextConfig[field] !== nextValue) {
      nextConfig[field] = nextValue;
      hasChanges = true;
    }
  };

  const applyEnum = (field, allowedValues, fallbackValue) => {
    if (payload[field] === undefined) return;
    const raw = normalizeText(payload[field]);
    const nextValue = allowedValues.includes(raw) ? raw : fallbackValue;
    if (nextConfig[field] !== nextValue) {
      nextConfig[field] = nextValue;
      hasChanges = true;
    }
  };

  if (payload.name !== undefined) {
    const name = normalizeText(payload.name);
    if (!name) {
      throw createError(400, "Enter a configuration name for this Paybill setup.");
    }
    if (nextConfig.name !== name) {
      nextConfig.name = name;
      hasChanges = true;
    }
  } else if (!normalizeText(nextConfig.name)) {
    nextConfig.name = resolveConfigName({ ...nextConfig, ...payload }, index);
    hasChanges = true;
  }

  applyBoolean("enabled");
  applyBoolean("isActive");

  if (payload.shortCode !== undefined) {
    const shortCode = normalizeText(payload.shortCode);
    validatePaybillNumber(shortCode);
    if (nextConfig.shortCode !== shortCode) {
      nextConfig.shortCode = shortCode;
      hasChanges = true;
    }
  }

  // Encrypted at rest (AES-256-GCM, same scheme already used for email/SMS credentials)
  // — getRawMpesaPaybillConfigs decrypts on the way back out, so nextConfig/existingConfig
  // above were already plaintext and this is the only place ciphertext is written.
  ["consumerKey", "consumerSecret", "passkey", "initiatorPassword", "securityCredential"].forEach((field) => {
    if (payload[field] === undefined) return;
    const secretValue = normalizeText(payload[field]);
    if (!secretValue) return;
    const encryptedValue = encryptStoredSecret(secretValue);
    if (nextConfig[field] !== encryptedValue) {
      nextConfig[field] = encryptedValue;
      hasChanges = true;
    }
  });

  if (payload.initiatorName !== undefined) {
    const v = normalizeText(payload.initiatorName);
    if (nextConfig.initiatorName !== v) { nextConfig.initiatorName = v; hasChanges = true; }
  }

  // Buy Goods: the Store number (shortCode above) sends the prompt, the till receives the money
  applyEnum("kind", ["paybill", "buygoods"], "paybill");
  if (payload.tillNumber !== undefined) {
    const till = normalizeText(payload.tillNumber);
    if (till && !/^\d{5,8}$/.test(till)) throw createError(400, "Till number must contain 5 to 8 digits.");
    if (nextConfig.tillNumber !== till) { nextConfig.tillNumber = till; hasChanges = true; }
  }
  if (nextConfig.kind === "paybill" && nextConfig.tillNumber) { nextConfig.tillNumber = ""; hasChanges = true; }
  if (nextConfig.kind === "buygoods" && !nextConfig.tillNumber) {
    throw createError(400, "Enter the Buy Goods till number (the Store number goes in the short code field).");
  }

  applyEnum("unmatchedPaymentMode", ["manual_review", "hold_unallocated"], "manual_review");
  applyEnum("postingMode", ["manual_review", "auto_post_matched"], "manual_review");
  applyEnum("responseType", ["Completed", "Cancelled"], "Completed");

  if (payload.defaultCashbookAccountId !== undefined) {
    const accountId = normalizeText(payload.defaultCashbookAccountId);

    if (!accountId) {
      if (nextConfig.defaultCashbookAccountId || nextConfig.defaultCashbookAccountName) {
        nextConfig.defaultCashbookAccountId = null;
        nextConfig.defaultCashbookAccountName = "";
        hasChanges = true;
      }
    } else {
      const account = await ChartOfAccount.findOne({
        _id: accountId,
        business: company._id,
        type: "asset",
      })
        .select("_id code name type")
        .lean();

      if (!account || !isCashbookLikeAccount(account)) {
        throw createError(400, "Select a valid receiving cashbook for this company.");
      }

      const currentAccountId = nextConfig.defaultCashbookAccountId ? String(nextConfig.defaultCashbookAccountId) : "";
      if (currentAccountId !== String(account._id) || nextConfig.defaultCashbookAccountName !== account.name) {
        nextConfig.defaultCashbookAccountId = account._id;
        nextConfig.defaultCashbookAccountName = account.name;
        hasChanges = true;
      }
    }
  }

  if (!nextConfig.enabled && nextConfig.isActive) {
    nextConfig.isActive = false;
    hasChanges = true;
  }

  ensureUniqueConfigNameInCompany({
    configs,
    configId: nextConfig._id,
    name: nextConfig.name,
  });

  await ensureUniqueShortCode({
    companyId: company._id,
    configs,
    configId: nextConfig._id,
    shortCode: nextConfig.shortCode,
  });

  // A passkey belongs to exactly one Paybill. Two Paybills with the same passkey means one of them was filled in with the
  // other's credentials, and M-Pesa then refuses every STK push for it with "Wrong credentials" (no prompt reaches the phone).
  // Checked only when the passkey or Paybill number is being changed, so other edits to an old setup are not blocked.
  if (nextConfig.passkey && (isCreate || normalizeText(payload.passkey) || payload.shortCode !== undefined)) {
    // nextConfig.passkey is already ciphertext (encrypted above) — decrypt for the comparison,
    // since every other config's passkey coming through `configs` is plaintext.
    const nextPlaintextPasskey = decryptStoredSecret(nextConfig.passkey);
    const clash = (configs || []).find(
      (other) =>
        String(other?._id || "") !== String(nextConfig._id) &&
        normalizeText(other?.passkey) === nextPlaintextPasskey &&
        normalizeText(other?.shortCode) !== nextConfig.shortCode
    );
    if (clash) {
      throw createError(
        400,
        `The passkey entered for Paybill ${nextConfig.shortCode || "(new)"} is identical to the one saved for Paybill ${normalizeText(clash.shortCode)} (${normalizeText(clash.name) || "another setup"}). Every Paybill has its own passkey, so one of them is wrong. Copy the passkey for this Paybill from the Safaricom Daraja portal.`
      );
    }
  }

  const status = buildMpesaPaybillStatus(nextConfig);
  if (nextConfig.isActive && !status.isConfigured) {
    throw createError(
      400,
      "Complete the Paybill number, credentials and default receiving cashbook before activating the integration."
    );
  }

  if (hasChanges) {
    nextConfig.lastConfiguredAt = new Date();
    nextConfig.lastConfiguredBy = actorUserId ? String(actorUserId) : normalizeText(existingConfig?.lastConfiguredBy);
  }

  return nextConfig;
};

const applyLegacySingleMpesaUpdate = async ({ company, payload, actorUserId }) => {
  const configs = getCompanyMpesaConfigs(company);
  const primary = getPrimaryMpesaPaybillConfig(configs);
  const primaryId = primary?._id ? String(primary._id) : null;
  const remainingConfigs = primaryId
    ? configs.filter((config) => String(config?._id || "") !== primaryId)
    : [...configs];

  const nextPrimary = await buildMpesaConfigRecord({
    company,
    configs,
    existingConfig: primary || { name: "Primary Paybill" },
    payload,
    actorUserId,
    index: 0,
    isCreate: !primary,
  });

  const nextConfigs = [nextPrimary, ...remainingConfigs];
  setCompanyMpesaConfigs(company, nextConfigs);
};

const applyMpesaPaybillMutation = async ({ company, payload, actorUserId }) => {
  const action = normalizeText(payload?.action).toLowerCase();
  const configId = normalizeText(payload?.configId);
  const configPayload = payload?.config || {};
  const existingConfigs = getCompanyMpesaConfigs(company);

  if (!["create", "update", "delete"].includes(action)) {
    throw createError(400, "Invalid Paybill configuration action.");
  }

  if (action === "create") {
    const nextConfig = await buildMpesaConfigRecord({
      company,
      configs: existingConfigs,
      existingConfig: {},
      payload: configPayload,
      actorUserId,
      index: existingConfigs.length,
      isCreate: true,
    });

    setCompanyMpesaConfigs(company, [...existingConfigs, nextConfig]);
    return;
  }

  if (!configId) {
    throw createError(400, "Paybill configuration id is required for this action.");
  }

  const targetIndex = existingConfigs.findIndex((config) => String(config?._id || "") === configId);
  if (targetIndex === -1) {
    throw createError(404, "Paybill configuration not found for this company.");
  }

  if (action === "delete") {
    const nextConfigs = existingConfigs.filter((config) => String(config?._id || "") !== configId);
    setCompanyMpesaConfigs(company, nextConfigs);
    return;
  }

  const nextConfig = await buildMpesaConfigRecord({
    company,
    configs: existingConfigs,
    existingConfig: existingConfigs[targetIndex],
    payload: configPayload,
    actorUserId,
    index: targetIndex,
    isCreate: false,
  });

  const nextConfigs = existingConfigs.map((config, index) => (index === targetIndex ? nextConfig : config));
  setCompanyMpesaConfigs(company, nextConfigs);
};

export const createCompany = async (req, res, next) => {
  try {
    if (!isSystemAdminUser(req.user)) {
      return next(createError(403, "Only Milik/System Admin can create companies"));
    }

    const {
      companyName,
      registrationNo,
      taxPIN,
      taxExemptCode,
      postalAddress,
      country = "Kenya",
      town,
      roadStreet,
      latitude,
      longitude,
      baseCurrency = "KES",
      taxRegime = "VAT",
      fiscalStartMonth = "January",
      fiscalStartYear,
      operationPeriodType = "Monthly",
      businessOwner,
      slogan,
      companyMode = 'other',
      modules = {},
      POBOX,
      Street,
      City,
    } = req.body;

    const identityFields = await normalizeCompanyIdentityFields(req.body);

    if (!companyName || !postalAddress) {
      return next(createError(400, "Company name and postal address are required"));
    }

    const existingCompany = await Company.findOne({ companyName: String(companyName).trim() });
    if (existingCompany) {
      return next(createError(400, "Company with this name already exists"));
    }

    const normalizedTaxRegime = normalizeCompanyTaxRegime(taxRegime);
    if (normalizedTaxRegime === "VAT Exempt" && !String(taxExemptCode || "").trim()) {
      return next(createError(400, "Enter the KRA VAT exemption certificate number before registering a VAT Exempt company."));
    }

    const newCompany = new Company({
      companyName: String(companyName).trim(),
      companyCode: buildCompanyCode(companyName),
      registrationNo,
      taxPIN,
      taxExemptCode,
      postalAddress,
      country,
      town,
      roadStreet,
      latitude,
      longitude,
      baseCurrency,
      taxRegime: normalizedTaxRegime,
      fiscalStartMonth,
      fiscalStartYear: fiscalStartYear || new Date().getFullYear(),
      companyMode: normalizeCompanyOperatingMode(companyMode),
      modules: normalizeCompanyModules(modules),
      operationPeriodType,
      businessOwner,
      slogan,
      ...identityFields,
      POBOX,
      Street,
      City,
      isActive: true,
      accountStatus: 'Active',
    });

    const savedCompany = await newCompany.save();

    try {
      await ensureSystemChartOfAccounts(savedCompany._id);
    } catch (seedError) {
      await Company.findByIdAndDelete(savedCompany._id);
      throw new Error(`Company created but default chart seeding failed: ${seedError.message}`);
    }

    // Seed CompanySettings now, not on first Settings-page visit, so the regime chosen here
    // (VAT / VAT Exempt / No Tax) is already live for tenant/client invoice tax resolution —
    // which reads CompanySettings directly and would otherwise see no document and silently
    // default to VAT disabled (see DEFAULT_TAX_SETTINGS in taxCalculationService.js).
    try {
      await CompanySettings.create(
        buildDefaultCompanySettingsData(savedCompany._id, { taxRegime: savedCompany.taxRegime })
      );
    } catch (settingsSeedError) {
      if (settingsSeedError?.code !== 11000) {
        await Company.findByIdAndDelete(savedCompany._id);
        throw new Error(`Company created but settings seeding failed: ${settingsSeedError.message}`);
      }
      // another request already created settings for this brand-new company: nothing to do
    }

    await logAuditEvent({
      req,
      company: savedCompany._id,
      action: "company.created",
      category: "company",
      severity: "important",
      targetType: "Company",
      targetId: savedCompany._id,
      targetName: savedCompany.companyName,
      message: `Registered company ${savedCompany.companyName}`,
      metadata: { companyCode: savedCompany.companyCode, companyMode: savedCompany.companyMode, modules: savedCompany.modules },
    });

    res.status(201).json({
      success: true,
      company: serializeCompanyResponse(savedCompany, req.user),
      message: "Company created successfully",
    });
  } catch (err) {
    console.error("Create company error:", err);

    if (err?.code === 11000) {
      const duplicateField = Object.keys(err?.keyPattern || {})[0] || "";

      if (duplicateField === "accessKeys.adminKey" || duplicateField === "accessKeys.normalKey") {
        return next(
          createError(
            500,
            "Company creation is blocked by a stale MongoDB access key index. Drop the old company access key index and retry the request."
          )
        );
      }

      if (duplicateField === "registrationNo") {
        return next(createError(400, "A company with this registration number already exists"));
      }

      if (
        duplicateField === "paymentIntegration.mpesaPaybill.shortCode" ||
        duplicateField === "paymentIntegration.mpesaPaybills.shortCode"
      ) {
        return next(createError(400, "This M-Pesa Paybill is already assigned to another company."));
      }
    }

    next(err);
  }
};

export const getAllCompanies = async (req, res, next) => {
  try {
    if (!isSystemAdminUser(req.user)) {
      return next(createError(403, "Only Milik/System Admin can view all companies"));
    }

    const rawLimit = Number(req.query.limit) || 200;
    const limit = Math.min(Math.max(rawLimit, 1), 500);
    const page = Math.max(Number(req.query.page) || 1, 1);
    const search = escapeRegex(req.query.search);
    const query = {};
    if (search) {
      query.$or = [
        { companyName: { $regex: search, $options: "i" } },
        { registrationNo: { $regex: search, $options: "i" } },
        { companyCode: { $regex: search, $options: "i" } },
        { email: { $regex: search, $options: "i" } },
        { phoneNo: { $regex: search, $options: "i" } },
      ];
    }

    // ?view=list (System Admin lists, user-form company picker): no SMS/email templates — dozens of
    // long bodies per company that a list never shows
    const listView = req.query.view === "list";
    const [companies, total] = await Promise.all([
      Company.find(query)
        .select(listView ? companyListSelect : companySummarySelect)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      Company.countDocuments(query),
    ]);

    res.status(200).json({
      success: true,
      companies: companies.map((company) => {
        const serialized = serializeCompanyResponse(company, req.user);
        if (listView && serialized?.communication) {
          delete serialized.communication.smsTemplates;
          delete serialized.communication.emailTemplates;
        }
        return serialized;
      }),
      pagination: {
        currentPage: page,
        totalPages: Math.ceil(total / limit),
        total,
        limit,
      },
      message: "Companies retrieved successfully",
    });
  } catch (err) {
    console.error("Get companies error:", err);
    next(err);
  }
};

export const getAccessibleCompanies = async (req, res, next) => {
  try {
    if (isSystemAdminUser(req.user)) {
      const companies = await Company.find({})
        .select(companySummarySelect)
        .sort({ companyName: 1 })
        .limit(1000)
        .lean();

      return res.status(200).json({
        success: true,
        companies: companies.map((company) => serializeCompanyResponse(company, req.user)),
        message: "Accessible companies retrieved successfully",
      });
    }

    const companyIds = Array.from(
      new Set(
        [
          req.user?.company,
          req.user?.primaryCompany,
          ...(Array.isArray(req.user?.accessibleCompanies) ? req.user.accessibleCompanies : []),
          ...(Array.isArray(req.user?.companyAssignments)
            ? req.user.companyAssignments.map((item) => item?.company)
            : []),
        ]
          .map((item) => normalizeCompanyId(item))
          .filter(Boolean)
      )
    );

    if (!companyIds.length) {
      return next(createError(403, "No company associated with user"));
    }

    const companies = await Company.find({ _id: { $in: companyIds } })
      .select(companySummarySelect)
      .sort({ companyName: 1 })
      .lean();

    return res.status(200).json({
      success: true,
      companies: companies.map((company) => serializeCompanyResponse(company, req.user)),
      message: "Accessible companies retrieved successfully",
    });
  } catch (err) {
    console.error("Get accessible companies error:", err);
    next(err);
  }
};

export const getCompany = async (req, res, next) => {
  try {
    const company = await Company.findById(req.params.id);

    if (!company) {
      return next(createError(404, "Company not found"));
    }

    if (!canAccessCompanyId(req.user, req.params.id)) {
      return next(createError(403, "You can only view your own company"));
    }

    res.status(200).json({
      success: true,
      company: serializeCompanyResponse(company, req.user),
      message: "Company retrieved successfully",
    });
  } catch (err) {
    console.error("Get company error:", err);
    next(err);
  }
};

export const updateCompany = async (req, res, next) => {
  try {
    const company = await Company.findById(req.params.id);

    if (!company) {
      return next(createError(404, "Company not found"));
    }

    if (!canAccessCompanyId(req.user, req.params.id)) {
      return next(createError(403, "You can only edit your own company"));
    }

    if (!isSystemAdminUser(req.user) && !hasCompanySetupAccess(req.user)) {
      return next(createError(403, "Company setup requires admin or setup access"));
    }

    const allowedFields = [
      "companyName",
      "registrationNo",
      "taxPIN",
      "taxExemptCode",
      "postalAddress",
      "country",
      "town",
      "roadStreet",
      "latitude",
      "longitude",
      "baseCurrency",
      "taxRegime",
      "fiscalStartMonth",
      "fiscalStartYear",
      "operationPeriodType",
      "businessOwner",
      "companyMode",
      "POBOX",
      "Street",
      "City",
      "unitTypes",
    ];

    allowedFields.forEach((field) => {
      if (req.body[field] !== undefined) {
        company[field] = req.body[field];
      }
    });

    const requestedModules = req.body.modules !== undefined ? normalizeCompanyModules(req.body.modules) : null;
    const currentModules = normalizeCompanyModules(company.modules);
    const modulesChanged = Boolean(requestedModules) && Object.keys(requestedModules).some(
      (key) => Boolean(requestedModules[key]) !== Boolean(currentModules[key])
    );
    const pi = req.body.paymentIntegration;
    const paymentsChanged = Boolean(pi?.mpesaPaybills || pi?.mpesaPaybill || pi?.coopB2BConfigs || pi?.kcbB2BConfigs || pi?.equityB2BConfigs);
    // payment credentials/routing and contracted modules: a Milik admin confirms with the authenticator
    // (an unchanged modules resend — every form save includes it — doesn't count)
    if (modulesChanged || paymentsChanged) await assertStepUp(req);

    if (requestedModules) {

      // Module access reflects the client's contracted MILIK plan — only MILIK staff (system
      // admins) may change it. A company-side user with plain company-setup access must not be
      // able to self-grant modules outside their contract via this endpoint. An unchanged
      // resend (the client always includes the current modules in its save payload) is a no-op
      // and must not block an otherwise-allowed save of the rest of the form.
      if (modulesChanged && !isSystemAdminUser(req.user)) {
        return next(createError(403, "Only MILIK administrators can change enabled modules"));
      }
      if (modulesChanged) {
        company.modules = requestedModules;
      }
    }

    if (req.body.companyMode !== undefined) {
      company.companyMode = normalizeCompanyOperatingMode(req.body.companyMode);
    }

    if (req.body.taxRegime !== undefined) {
      company.taxRegime = normalizeCompanyTaxRegime(req.body.taxRegime);
      if (company.taxRegime === "VAT Exempt" && !String(req.body.taxExemptCode ?? company.taxExemptCode ?? "").trim()) {
        return next(createError(400, "Enter the KRA VAT exemption certificate number before saving VAT Exempt as the tax regime."));
      }
    }

    const identityFields = await normalizeCompanyIdentityFields(req.body);
    Object.entries(identityFields).forEach(([key, value]) => {
      if (key === "unitTypes") {
        if (req.body.unitTypes !== undefined) {
          company.unitTypes = value;
        }
        return;
      }

      if (req.body[key] !== undefined) {
        company[key] = value;
      }
    });

    if (req.body.paymentIntegration?.mpesaPaybills) {
      await applyMpesaPaybillMutation({
        company,
        payload: req.body.paymentIntegration.mpesaPaybills,
        actorUserId: req.user?.id || req.user?._id,
      });
    } else if (req.body.paymentIntegration?.mpesaPaybill) {
      await applyLegacySingleMpesaUpdate({
        company,
        payload: req.body.paymentIntegration.mpesaPaybill,
        actorUserId: req.user?.id || req.user?._id,
      });
    }

    if (req.body.paymentIntegration?.coopB2BConfigs) {
      await applyCoopB2BMutation({
        company,
        payload: req.body.paymentIntegration.coopB2BConfigs,
        actorUserId: req.user?.id || req.user?._id,
      });
    }

    if (req.body.paymentIntegration?.kcbB2BConfigs) {
      applyKcbB2BMutation({
        company,
        payload: req.body.paymentIntegration.kcbB2BConfigs,
        actorUserId: req.user?.id || req.user?._id,
      });
    }

    if (req.body.paymentIntegration?.equityB2BConfigs) {
      applyEquityB2BMutation({
        company,
        payload: req.body.paymentIntegration.equityB2BConfigs,
        actorUserId: req.user?.id || req.user?._id,
      });
    }

    if (req.body.communication?.emailEnabled !== undefined) {
      if (!company.communication) company.communication = {};
      company.communication.emailEnabled = Boolean(req.body.communication.emailEnabled);
    }

    if (req.body.communication?.emailProfiles) {
      applyEmailProfileMutation({
        company,
        payload: req.body.communication.emailProfiles,
        actorUserId: req.user?.id || req.user?._id,
      });
    }

    if (req.body.communication?.smsProfiles) {
      applySmsProfileMutation({
        company,
        payload: req.body.communication.smsProfiles,
        actorUserId: req.user?.id || req.user?._id,
      });
    }

    if (req.body.communication?.smsTemplates) {
      applySmsTemplateMutation({
        company,
        payload: req.body.communication.smsTemplates,
        actorUserId: req.user?.id || req.user?._id,
      });
    }

    if (req.body.communication?.emailTemplates) {
      applyEmailTemplateMutation({
        company,
        payload: req.body.communication.emailTemplates,
        actorUserId: req.user?.id || req.user?._id,
      });
    }

    if (req.body.companyName !== undefined && !req.body.companyCode) {
      company.companyCode = buildCompanyCode(req.body.companyName);
    }

    const changedAreas = [
      req.body.paymentIntegration ? "payments" : null,
      req.body.communication?.emailProfiles ? "email profiles" : null,
      req.body.communication?.smsProfiles ? "SMS profiles" : null,
      req.body.communication?.smsTemplates ? "SMS templates" : null,
      req.body.communication?.emailTemplates ? "email templates" : null,
      req.body.modules ? "modules" : null,
      req.body.companyMode ? "operating mode" : null,
    ].filter(Boolean);

    const updatedCompany = await company.save();
    invalidateCompanyCache(String(company._id));

    if (req.body.taxRegime !== undefined) {
      await syncCompanyTaxRegime(updatedCompany._id, updatedCompany.taxRegime);
    }

    await logAuditEvent({
      req,
      company: updatedCompany._id,
      action: "company.update",
      category: "company",
      severity: changedAreas.length ? "critical" : "important",
      targetType: "Company",
      targetId: updatedCompany._id,
      targetName: updatedCompany.companyName,
      message: `Updated company setup${changedAreas.length ? ` (${changedAreas.join(", ")})` : ""}`,
      metadata: { changedAreas },
    });

    res.status(200).json({
      success: true,
      company: serializeCompanyResponse(updatedCompany, req.user),
      message: "Company updated successfully",
    });
  } catch (err) {
    console.error("Update company error:", err);

    if (err?.code === 11000) {
      const duplicateField = Object.keys(err?.keyPattern || {})[0] || "";

      if (duplicateField === "registrationNo") {
        return next(createError(400, "A company with this registration number already exists"));
      }

      if (
        duplicateField === "paymentIntegration.mpesaPaybill.shortCode" ||
        duplicateField === "paymentIntegration.mpesaPaybills.shortCode"
      ) {
        return next(createError(400, "This M-Pesa Paybill is already assigned to another company."));
      }
    }

    next(err);
  }
};


export const testCompanyEmailProfile = async (req, res, next) => {
  try {
    const company = await Company.findById(req.params.id);

    if (!company) {
      return next(createError(404, "Company not found"));
    }

    if (!canAccessCompanyId(req.user, req.params.id)) {
      return next(createError(403, "You can only access your own company email settings"));
    }

    if (!isSystemAdminUser(req.user) && !hasCompanySetupAccess(req.user)) {
      return next(createError(403, "Email profile testing requires admin or setup access"));
    }

    const profileId = normalizeText(req.body?.profileId);
    const testRecipient = normalizeEmail(req.body?.toEmail || req.user?.email || company.email);

    validateEmailAddress(testRecipient, "Test email address");

    const profiles = getCompanyEmailProfiles(company);
    const selectedProfile = profileId
      ? profiles.find((profile) => String(profile?._id || "") === profileId)
      : getPrimaryEmailProfile(profiles, company.communication?.defaultEmailProfileId || null);

    if (!selectedProfile) {
      return next(createError(404, "Email profile not found for this company."));
    }

    const status = buildEmailProfileStatus({
      ...selectedProfile,
      hasPassword: Boolean(normalizeText(selectedProfile?.passwordEncrypted)),
    });

    if (!status.isConfigured) {
      return next(
        createError(
          400,
          "Complete the sender details, SMTP host, port, username and password before sending a test email."
        )
      );
    }

    if (!isEmailEnabled()) {
      return next(createError(503, "Email sending is currently disabled on this server."));
    }
    const transporter = buildCompanySmtpTransporter(selectedProfile);
    await transporter.verify();

    const mailOptions = {
      from: resolveCompanyMailSender(selectedProfile),
      to: testRecipient,
      subject: `Milik email setup test - ${company.companyName}`,
      replyTo: selectedProfile.replyTo || undefined,
      text: [
        `Hello,`,
        "",
        `This is a MILIK test email for ${company.companyName}.`,
        `Profile: ${selectedProfile.name || selectedProfile.senderEmail}`,
        `SMTP Host: ${selectedProfile.smtpHost}`,
        `Sent at: ${new Date().toISOString()}`,
      ].join("\n"),
      html: `
        <div style="font-family: Arial, sans-serif; color: #0f172a; line-height: 1.6; max-width: 720px;">
          <h2 style="margin: 0 0 16px; color: #0B3B2E;">Milik email setup test</h2>
          <p>Hello,</p>
          <p>This is a successful MILIK test email for <strong>${company.companyName}</strong>.</p>
          <table cellpadding="8" cellspacing="0" border="0" style="border-collapse: collapse; width: 100%; max-width: 640px;">
            <tr><td style="font-weight: 700; width: 180px;">Profile</td><td>${selectedProfile.name || selectedProfile.senderEmail}</td></tr>
            <tr><td style="font-weight: 700;">Sender</td><td>${selectedProfile.senderName || selectedProfile.senderEmail}</td></tr>
            <tr><td style="font-weight: 700;">SMTP host</td><td>${selectedProfile.smtpHost}</td></tr>
          </table>
          <p style="margin-top: 18px; color: #475569; font-size: 14px;">If you received this email, the SMTP profile is working correctly.</p>
        </div>
      `,
      ...buildCompanyInternalCopyRecipients(selectedProfile),
    };

    await transporter.sendMail(mailOptions);

    const nextProfiles = profiles.map((profile) =>
      String(profile?._id || "") === String(selectedProfile?._id || "")
        ? {
            ...profile,
            lastTestStatus: "success",
            lastTestedAt: new Date(),
            lastTestMessage: `Test email sent successfully to ${testRecipient}`,
            lastSuccessfulSendAt: new Date(),
            lastUpdatedAt: profile?.lastUpdatedAt || new Date(),
            lastUpdatedBy: profile?.lastUpdatedBy || String(req.user?.id || req.user?._id || ""),
          }
        : profile
    );

    setCompanyEmailProfiles(company, nextProfiles, company.communication?.defaultEmailProfileId || null);
    const updatedCompany = await company.save();

    return res.status(200).json({
      success: true,
      company: serializeCompanyResponse(updatedCompany, req.user),
      message: `Test email sent successfully to ${testRecipient}`,
    });
  } catch (err) {
    try {
      const company = await Company.findById(req.params.id);
      if (company) {
        const profileId = normalizeText(req.body?.profileId);
        const profiles = getCompanyEmailProfiles(company);
        const nextProfiles = profiles.map((profile) =>
          String(profile?._id || "") === profileId
            ? {
                ...profile,
                lastTestStatus: "failed",
                lastTestedAt: new Date(),
                lastTestMessage: err?.message || "Email test failed",
              }
            : profile
        );
        setCompanyEmailProfiles(company, nextProfiles, company.communication?.defaultEmailProfileId || null);
        await company.save();
      }
    } catch (_ignored) {
      // Ignore metadata save errors and return the original failure.
    }

    console.error("Test company email profile error:", err);

    // Map common SMTP errors to actionable user-facing messages
    const smtpCode = err?.code || '';
    const smtpResponse = String(err?.response || err?.message || '').toLowerCase();
    const responseCode = Number(err?.responseCode || 0);

    let friendlyMessage = err?.message || 'Email test failed.';

    if (smtpCode === 'EAUTH' || responseCode === 535) {
      if (smtpResponse.includes('gmail') || smtpResponse.includes('google') || smtpResponse.includes('badcredentials')) {
        friendlyMessage =
          'Gmail rejected the login. Google no longer accepts regular passwords for SMTP. ' +
          'You must use a Google App Password: ' +
          '(1) Enable 2-Step Verification on your Google account, ' +
          '(2) Go to myaccount.google.com/apppasswords, ' +
          '(3) Generate an App Password for "Mail", ' +
          '(4) Save that 16-character code as the password in this email profile.';
      } else {
        friendlyMessage =
          'SMTP authentication failed (535). The username or password saved in this profile is incorrect. ' +
          'Re-enter the correct credentials and save the profile before testing again.';
      }
    } else if (smtpCode === 'ECONNECTION' || smtpCode === 'ETIMEDOUT' || smtpCode === 'ESOCKET') {
      friendlyMessage =
        `Cannot connect to ${err?.address || 'the SMTP host'} on port ${err?.port || '—'}. ` +
        'Check that the SMTP host and port are correct, and that your server can reach the mail provider.';
    } else if (smtpCode === 'EENVELOPE') {
      friendlyMessage = 'The sender or recipient address was rejected by the mail server. Verify the Sender Email field.';
    } else if (responseCode === 550 || responseCode === 553) {
      friendlyMessage = 'The mail server rejected the sender address. Make sure the Sender Email matches the authenticated account.';
    } else if (responseCode === 421 || responseCode === 450 || responseCode === 451) {
      friendlyMessage = 'The mail server is temporarily unavailable or rate-limiting connections. Wait a moment and try again.';
    }

    next(createError(500, friendlyMessage));
  }
};

const sameId = (a, b) => Boolean(a) && Boolean(b) && String(a) === String(b);

// Users of a company being deleted: those who belong only to it go; those who also belong to other
// companies keep their login, lose this company, and are re-homed if it was their home company.
// Milik admins are never deleted (re-homed to the licence provider if this was their only company).
const detachCompanyUsers = async (companyId, provider) => {
  const users = await User.find({
    $or: [
      { company: companyId },
      { primaryCompany: companyId },
      { accessibleCompanies: companyId },
      { "companyAssignments.company": companyId },
    ],
  }).select("company primaryCompany accessibleCompanies companyAssignments.company superAdminAccess isSystemAdmin").lean();
  if (!users.length) return { usersDeleted: 0, usersDetached: 0 };

  const othersOf = (u) => [...new Set(
    [u.primaryCompany, u.company, ...(u.accessibleCompanies || []), ...(u.companyAssignments || []).map((a) => a?.company)]
      .filter((id) => id && !sameId(id, companyId))
      .map(String)
  )];
  // only companies that still exist can become someone's home
  const candidateIds = [...new Set(users.flatMap(othersOf))];
  const live = new Set(candidateIds.length
    ? (await Company.find({ _id: { $in: candidateIds } }).select("_id").lean()).map((c) => String(c._id))
    : []);

  const toDelete = [];
  const ops = [];
  for (const u of users) {
    const others = othersOf(u).filter((id) => live.has(id));
    const milikStaff = Boolean(u.superAdminAccess || u.isSystemAdmin); // never deleted with a client company
    if (!others.length && !milikStaff) { toDelete.push(u._id); continue; }
    if (!others.length) {
      if (!provider) throw createError(409, "A Milik admin belongs only to this company and there is no licence provider company to move them to");
      ops.push({ updateOne: { filter: { _id: u._id }, update: { $set: {
        company: provider._id, primaryCompany: provider._id, accessibleCompanies: [provider._id], companyAssignments: [],
      } } } });
      continue;
    }
    const home = others[0]; // primaryCompany first when it survives (see othersOf)
    const $set = {};
    if (!u.company || sameId(u.company, companyId) || !live.has(String(u.company))) $set.company = home;
    if (!u.primaryCompany || sameId(u.primaryCompany, companyId) || !live.has(String(u.primaryCompany))) $set.primaryCompany = $set.company || u.company;
    ops.push({ updateOne: { filter: { _id: u._id }, update: {
      $pull: { accessibleCompanies: companyId, companyAssignments: { company: companyId } },
      ...(Object.keys($set).length ? { $set } : {}),
    } } });
  }

  const [deleted] = await Promise.all([
    toDelete.length ? User.deleteMany({ _id: { $in: toDelete } }) : { deletedCount: 0 },
    ops.length ? User.bulkWrite(ops, { ordered: false }) : null,
  ]);
  return { usersDeleted: deleted.deletedCount, usersDetached: ops.length };
};

// The deleted company's licence contract (in the licence provider's Contract Management) is ended so it
// stops billing a company that no longer exists. The client and every past invoice stay in Milik's
// books; nothing is credited automatically. Returns the contract number, or null.
const endLicenceContract = async (company, provider, req) => {
  const contractId = company?.licence?.contract;
  if (!contractId || !provider) return null;
  const contract = await ClientContract.findOne({ _id: contractId, business: provider._id });
  if (!contract || ["terminated", "renewed", "cancelled", "expired"].includes(contract.status)) return contract?.contractNumber || null;
  const wasLive = !["draft", "pending_approval"].includes(contract.status);
  const reason = `Company ${company.companyName} was deleted`;
  Object.assign(contract, {
    status: "terminated",
    renewalStage: "lost",
    lostReason: reason,
    terminationReason: reason,
    terminatedAt: new Date(),
    terminationEffectiveDate: new Date(),
    updatedBy: /^[a-f\d]{24}$/i.test(String(req.user?.id || "")) ? req.user.id : contract.updatedBy,
  });
  await contract.save();
  if (wasLive) await syncContractSchedule({ contract });
  return contract.contractNumber || String(contract._id);
};

// Permanently deletes a company and ALL its data. Milik admins only, behind the authenticator step-up
// (route), with the company name typed back. Offer the backup download first (UI).
export const deleteCompany = async (req, res, next) => {
  try {
    if (!isSystemAdminUser(req.user)) {
      return next(createError(403, "Only Milik/System Admin can delete companies"));
    }
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return next(createError(400, "Invalid company id"));
    }

    const companyId = new mongoose.Types.ObjectId(req.params.id);
    const company = await Company.findById(companyId).select("companyName companyCode isLicenceProvider licence.contract").lean();
    if (!company) {
      return next(createError(404, "Company not found"));
    }

    const typed = normalizeText(req.body?.confirmName).toLowerCase();
    if (!typed || typed !== normalizeText(company.companyName).toLowerCase()) {
      return next(createError(400, "Type the company name exactly as shown to confirm the delete"));
    }
    if (company.isLicenceProvider) {
      return next(createError(400, "The licence provider company cannot be deleted"));
    }
    if (sameId(req.user?.company?._id || req.user?.company, companyId)) {
      return next(createError(400, "You cannot delete the company your own account belongs to"));
    }

    await assertCompanyPurgeAllowed(companyId);
    const provider = await getLicenceProvider();

    // nobody signs in or posts while the records go
    await Company.updateOne({ _id: companyId }, { $set: { locked: true, isActive: false } });
    invalidateCompanyCache(String(companyId));

    const counts = await purgeCompanyRecords(companyId);
    const { usersDeleted, usersDetached } = await detachCompanyUsers(companyId, provider);
    const licenceContract = await endLicenceContract(company, provider, req);
    await Company.deleteOne({ _id: companyId });
    invalidateCompanyCache(String(companyId));

    const totalRecords = Object.values(counts).reduce((sum, n) => sum + n, 0);
    // the company's own audit trail is gone with it, so this is recorded as Milik's own activity
    if (provider) {
      await logAuditEvent({
        req,
        company: provider._id,
        action: "company.deleted",
        category: "company",
        severity: "critical",
        targetType: "Company",
        targetId: companyId,
        targetName: company.companyName,
        message: `Permanently deleted company ${company.companyName} and all its data (${totalRecords} records, ${usersDeleted} users)`,
        metadata: { companyName: company.companyName, companyCode: company.companyCode || "", counts, totalRecords, usersDeleted, usersDetached, licenceContract },
      });
    } else {
      console.warn(`[company.deleted] ${company.companyName} (${companyId}) deleted with no licence provider to audit under`, { counts, usersDeleted, usersDetached });
    }

    res.status(200).json({
      success: true,
      deleted: true,
      counts,
      totalRecords,
      usersDeleted,
      usersDetached,
      message: `${company.companyName} and all its data were permanently deleted`,
    });
  } catch (err) {
    console.error("Delete company error:", err);
    next(err);
  }
};
export const toggleCompanyLock = async (req, res, next) => {
  try {
    if (!isSystemAdminUser(req.user)) {
      return next(createError(403, 'Only system admins can lock or unlock companies'));
    }
    const company = await Company.findById(req.params.id);
    if (!company) return next(createError(404, 'Company not found'));

    company.locked = !company.locked;
    // a hand lock/unlock takes over from licence enforcement (it re-locks only if still suspended at
    // the next check — extend grace days or turn off auto-suspend on the licence to keep it open)
    if (company.licence) company.licence.lockedByLicence = false;

    // When unlocking, restore the company to active state
    if (!company.locked) {
      company.isActive = true;
      const s = String(company.accountStatus || "").trim().toLowerCase();
      if (!s || ["inactive", "disabled", "suspended", "archived"].includes(s)) {
        company.accountStatus = "Active";
      }
    }

    await company.save();

    await logAuditEvent({
      req,
      company: company._id,
      action: 'company.lock_toggle',
      category: 'company',
      severity: 'critical',
      targetType: 'Company',
      targetId: company._id,
      targetName: company.companyName,
      message: `${company.locked ? 'Locked' : 'Unlocked'} company ${company.companyName}`,
      metadata: { locked: company.locked },
    });

    res.json(serializeCompanyResponse(company, req.user));
  } catch (err) {
    next(err);
  }
};

