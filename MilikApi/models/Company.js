import mongoose from 'mongoose';
import { invalidate } from '../utils/cacheBus.js';
import { COMPANY_OPERATING_MODES, getCompanyModuleDefaults, getDefaultEmailTemplates, getDefaultSmsTemplates, normalizeCompanyOperatingMode, normalizeCompanyUnitTypes, normalizePhoneCountryCode, normalizeSmsProvider } from '../utils/companyModules.js';

const companyModuleDefaults = getCompanyModuleDefaults();

// none = not managed (never enforced); internal = Milik's own or demo companies, always active.
export const LICENCE_PLANS = ['none', 'internal', 'trial', 'subscription', 'perpetual'];
export const LICENCE_STATUSES = ['unmanaged', 'trial', 'active', 'grace', 'suspended', 'setup'];

const optionalIndexedString = (value) => {
  if (value === undefined || value === null) return undefined;
  const normalized = String(value).trim();
  return normalized ? normalized : undefined;
};

const optionalString = (value) => {
  if (value === undefined || value === null) return '';
  return String(value).trim();
};

const normalizeAccessKeyItem = (item = {}) => {
  const adminKey = optionalIndexedString(item?.adminKey);
  const normalKey = optionalIndexedString(item?.normalKey);

  if (!adminKey && !normalKey) {
    return null;
  }

  return {
    adminKey,
    normalKey,
    keyVersion: String(item?.keyVersion || 'v1').trim() || 'v1',
  };
};

const resolveConfigName = (item = {}, index = 0) => {
  const explicitName = optionalString(item?.name);
  if (explicitName) return explicitName;

  const shortCode = optionalString(item?.shortCode);
  if (shortCode) return `Paybill ${shortCode}`;

  return `Paybill Configuration ${index + 1}`;
};

const hasMeaningfulMpesaConfig = (item = {}) =>
  Boolean(
    optionalString(item?.name) ||
      optionalString(item?.shortCode) ||
      optionalString(item?.consumerKey) ||
      optionalString(item?.consumerSecret) ||
      optionalString(item?.passkey) ||
      optionalString(item?.defaultCashbookAccountId) ||
      optionalString(item?.defaultCashbookAccountName) ||
      item?.enabled ||
      item?.isActive
  );

const normalizeMpesaPaybillConfigItem = (item = {}, index = 0) => {
  const normalizedShortCode = optionalString(item?.shortCode);
  const normalized = {
    name: resolveConfigName(item, index),
    enabled: Boolean(item?.enabled),
    isActive: Boolean(item?.enabled) ? Boolean(item?.isActive) : false,
    shortCode: normalizedShortCode,
    kind: item?.kind === 'buygoods' ? 'buygoods' : 'paybill',
    tillNumber: item?.kind === 'buygoods' ? optionalString(item?.tillNumber) : '',
    consumerKey: optionalString(item?.consumerKey),
    consumerSecret: optionalString(item?.consumerSecret),
    passkey: optionalString(item?.passkey),
    defaultCashbookAccountId: item?.defaultCashbookAccountId || null,
    defaultCashbookAccountName: optionalString(item?.defaultCashbookAccountName),
    unmatchedPaymentMode:
      item?.unmatchedPaymentMode === 'hold_unallocated' ? 'hold_unallocated' : 'manual_review',
    postingMode:
      item?.postingMode === 'auto_post_matched' ? 'auto_post_matched' : 'manual_review',
    callbackMode: 'milik_managed',
    responseType: item?.responseType === 'Cancelled' ? 'Cancelled' : 'Completed',
    accountReferenceSource: 'tenant_code',
    tenantAccountReferenceLabel: optionalString(item?.tenantAccountReferenceLabel) || 'Tenant Code',
    initiatorName:      optionalString(item?.initiatorName),
    initiatorPassword:  optionalString(item?.initiatorPassword),
    securityCredential: optionalString(item?.securityCredential),
    lastConfiguredAt: item?.lastConfiguredAt || null,
    lastConfiguredBy: optionalString(item?.lastConfiguredBy),
  };

  if (item?._id) {
    normalized._id = item._id;
  }

  return normalized;
};


const EMAIL_PROFILE_USAGE_TAGS = [
  'receipts',
  'invoices',
  'landlord_statements',
  'system_alerts',
  'trial_requests',
  'onboarding',
];

const normalizeEmailAddress = (value) => optionalString(value).toLowerCase();

const normalizeUsageTags = (value = []) => {
  const values = Array.isArray(value) ? value : [value];
  return Array.from(
    new Set(
      values
        .map((item) => optionalString(item).toLowerCase())
        .filter((item) => EMAIL_PROFILE_USAGE_TAGS.includes(item))
    )
  );
};

const resolveEmailProfileName = (item = {}, index = 0) => {
  const explicitName = optionalString(item?.name);
  if (explicitName) return explicitName;

  const senderEmail = normalizeEmailAddress(item?.senderEmail);
  if (senderEmail) return senderEmail;

  return `Email Profile ${index + 1}`;
};

const hasMeaningfulEmailProfile = (item = {}) =>
  Boolean(
    optionalString(item?.name) ||
      optionalString(item?.senderName) ||
      normalizeEmailAddress(item?.senderEmail) ||
      normalizeEmailAddress(item?.replyTo) ||
      optionalString(item?.smtpHost) ||
      optionalString(item?.smtpPort) ||
      optionalString(item?.username) ||
      optionalString(item?.passwordEncrypted) ||
      normalizeEmailAddress(item?.internalCopyEmail) ||
      item?.enabled ||
      item?.isDefault ||
      (Array.isArray(item?.usageTags) && item.usageTags.length > 0)
  );

const normalizeEmailProfileItem = (item = {}, index = 0) => {
  const rawPort = item?.smtpPort;
  const numericPort = Number(rawPort);
  const normalized = {
    name: resolveEmailProfileName(item, index),
    senderName: optionalString(item?.senderName),
    senderEmail: normalizeEmailAddress(item?.senderEmail),
    replyTo: normalizeEmailAddress(item?.replyTo),
    smtpHost: optionalString(item?.smtpHost).toLowerCase(),
    smtpPort: Number.isFinite(numericPort) && numericPort > 0 ? numericPort : null,
    encryption: ['ssl', 'tls', 'none'].includes(optionalString(item?.encryption).toLowerCase())
      ? optionalString(item?.encryption).toLowerCase()
      : 'ssl',
    username: optionalString(item?.username),
    passwordEncrypted: optionalString(item?.passwordEncrypted),
    internalCopyEmail: normalizeEmailAddress(item?.internalCopyEmail),
    internalCopyMode: ['bcc', 'cc', 'none'].includes(optionalString(item?.internalCopyMode).toLowerCase())
      ? optionalString(item?.internalCopyMode).toLowerCase()
      : 'none',
    usageTags: normalizeUsageTags(item?.usageTags),
    enabled: Boolean(item?.enabled),
    isDefault: Boolean(item?.isDefault),
    lastTestStatus: ['success', 'failed', 'never'].includes(optionalString(item?.lastTestStatus).toLowerCase())
      ? optionalString(item?.lastTestStatus).toLowerCase()
      : 'never',
    lastTestedAt: item?.lastTestedAt || null,
    lastTestMessage: optionalString(item?.lastTestMessage),
    lastSuccessfulSendAt: item?.lastSuccessfulSendAt || null,
    lastUpdatedAt: item?.lastUpdatedAt || null,
    lastUpdatedBy: optionalString(item?.lastUpdatedBy),
  };

  if (item?._id) {
    normalized._id = item._id;
  }

  return normalized;
};

const resolveSmsProfileName = (item = {}, index = 0) => {
  const explicitName = optionalString(item?.name);
  if (explicitName) return explicitName;

  const senderId = optionalString(item?.senderId);
  if (senderId) return senderId;

  return `SMS Profile ${index + 1}`;
};

const hasMeaningfulSmsProfile = (item = {}) =>
  Boolean(
    optionalString(item?.name) ||
      optionalString(item?.provider) ||
      optionalString(item?.senderId) ||
      optionalString(item?.accountUsername) ||
      optionalString(item?.apiKeyEncrypted) ||
      optionalString(item?.apiSecretEncrypted) ||
      optionalString(item?.defaultCountryCode) ||
      item?.enabled ||
      item?.isDefault
  );

const normalizeSmsProfileItem = (item = {}, index = 0) => {
  const normalized = {
    name: resolveSmsProfileName(item, index),
    provider: normalizeSmsProvider(item?.provider),
    senderId: optionalString(item?.senderId),
    accountUsername: optionalString(item?.accountUsername),
    apiKeyEncrypted: optionalString(item?.apiKeyEncrypted),
    apiSecretEncrypted: optionalString(item?.apiSecretEncrypted),
    defaultCountryCode: normalizePhoneCountryCode(item?.defaultCountryCode),
    callbackUrl: optionalString(item?.callbackUrl),
    enabled: Boolean(item?.enabled),
    isDefault: Boolean(item?.isDefault),
    useSandbox: Boolean(item?.useSandbox),
    lastTestStatus: ['success', 'failed', 'never'].includes(optionalString(item?.lastTestStatus).toLowerCase())
      ? optionalString(item?.lastTestStatus).toLowerCase()
      : 'never',
    lastTestedAt: item?.lastTestedAt || null,
    lastTestMessage: optionalString(item?.lastTestMessage),
    lastUpdatedAt: item?.lastUpdatedAt || null,
    lastUpdatedBy: optionalString(item?.lastUpdatedBy),
  };

  if (item?._id) {
    normalized._id = item._id;
  }

  return normalized;
};

const SMS_TEMPLATE_RECIPIENT_TYPES = ['tenant', 'landlord', 'carwash_customer', 'employee', 'sale_buyer', 'sale_agent', 'supplier', 'internal'];

const normalizeSmsTemplateItem = (item = {}, fallback = {}, availableProfileIds = new Set()) => {
  const key = optionalString(item?.key || fallback?.key);
  const selectedProfileId = item?.profileId ? String(item.profileId) : '';
  const resolvedProfileId = selectedProfileId && availableProfileIds.has(selectedProfileId) ? selectedProfileId : null;

  const normalized = {
    key,
    name: optionalString(item?.name) || optionalString(fallback?.name),
    description: optionalString(item?.description) || optionalString(fallback?.description),
    recipientType: SMS_TEMPLATE_RECIPIENT_TYPES.includes(optionalString(item?.recipientType || fallback?.recipientType).toLowerCase())
      ? optionalString(item?.recipientType || fallback?.recipientType).toLowerCase()
      : 'tenant',
    enabled: item?.enabled === undefined ? Boolean(fallback?.enabled) : Boolean(item?.enabled),
    sendMode: ['manual', 'automatic'].includes(optionalString(item?.sendMode).toLowerCase())
      ? optionalString(item?.sendMode).toLowerCase()
      : optionalString(fallback?.sendMode).toLowerCase() || 'manual',
    profileId: resolvedProfileId,
    messageBody: optionalString(item?.messageBody) || optionalString(fallback?.messageBody),
    placeholders: Array.isArray(fallback?.placeholders)
      ? fallback.placeholders.map((placeholder) => optionalString(placeholder)).filter(Boolean)
      : [],
    lastUpdatedAt: item?.lastUpdatedAt || null,
    lastUpdatedBy: optionalString(item?.lastUpdatedBy),
  };

  if (item?._id) {
    normalized._id = item._id;
  }

  return normalized;
};

const EMAIL_TEMPLATE_RECIPIENT_TYPES = ['tenant', 'landlord', 'employee', 'sale_buyer', 'sale_agent', 'supplier', 'internal'];

const normalizeEmailTemplateItem = (item = {}, fallback = {}, availableProfileIds = new Set()) => {
  const key = optionalString(item?.key || fallback?.key);
  const selectedProfileId = item?.profileId ? String(item.profileId) : '';
  const resolvedProfileId = selectedProfileId && availableProfileIds.has(selectedProfileId) ? selectedProfileId : null;

  const normalized = {
    key,
    name: optionalString(item?.name) || optionalString(fallback?.name),
    description: optionalString(item?.description) || optionalString(fallback?.description),
    recipientType: EMAIL_TEMPLATE_RECIPIENT_TYPES.includes(optionalString(item?.recipientType || fallback?.recipientType).toLowerCase())
      ? optionalString(item?.recipientType || fallback?.recipientType).toLowerCase()
      : 'tenant',
    enabled: item?.enabled === undefined ? Boolean(fallback?.enabled) : Boolean(item?.enabled),
    sendMode: ['manual', 'automatic'].includes(optionalString(item?.sendMode).toLowerCase())
      ? optionalString(item?.sendMode).toLowerCase()
      : optionalString(fallback?.sendMode).toLowerCase() || 'manual',
    profileId: resolvedProfileId,
    subject: optionalString(item?.subject) || optionalString(fallback?.subject),
    messageBody: optionalString(item?.messageBody) || optionalString(fallback?.messageBody),
    placeholders: Array.isArray(fallback?.placeholders)
      ? fallback.placeholders.map((placeholder) => optionalString(placeholder)).filter(Boolean)
      : [],
    lastUpdatedAt: item?.lastUpdatedAt || null,
    lastUpdatedBy: optionalString(item?.lastUpdatedBy),
  };

  if (item?._id) {
    normalized._id = item._id;
  }

  return normalized;
};

const buildLegacyMpesaSummary = (configs = []) => {
  const primary = configs.find((config) => config?.isActive) || configs.find((config) => config?.enabled) || configs[0] || null;
  if (!primary) {
    return {
      name: '',
      enabled: false,
      isActive: false,
      shortCode: '',
      consumerKey: '',
      consumerSecret: '',
      passkey: '',
      defaultCashbookAccountId: null,
      defaultCashbookAccountName: '',
      unmatchedPaymentMode: 'manual_review',
      postingMode: 'manual_review',
      callbackMode: 'milik_managed',
      responseType: 'Completed',
      accountReferenceSource: 'tenant_code',
      tenantAccountReferenceLabel: 'Tenant Code',
      lastConfiguredAt: null,
      lastConfiguredBy: '',
    };
  }
  return normalizeMpesaPaybillConfigItem(primary, 0);
};

const mpesaPaybillConfigSchema = new mongoose.Schema(
  {
    name: { type: String, trim: true, default: '' },
    enabled: { type: Boolean, default: false },
    isActive: { type: Boolean, default: false },
    shortCode: { type: String, trim: true, default: '' },
    // "buygoods": shortCode is the Store (head office) number that sends STK prompts and owns the passkey,
    // tillNumber is the Buy Goods till the money lands in. "paybill": shortCode is both.
    kind: { type: String, enum: ['paybill', 'buygoods'], default: 'paybill' },
    tillNumber: { type: String, trim: true, default: '' },
    consumerKey: { type: String, trim: true, default: '' },
    consumerSecret: { type: String, trim: true, default: '' },
    passkey: { type: String, trim: true, default: '' },
    defaultCashbookAccountId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ChartOfAccount',
      default: null,
    },
    defaultCashbookAccountName: { type: String, trim: true, default: '' },
    unmatchedPaymentMode: {
      type: String,
      enum: ['manual_review', 'hold_unallocated'],
      default: 'manual_review',
    },
    postingMode: {
      type: String,
      enum: ['manual_review', 'auto_post_matched'],
      default: 'manual_review',
    },
    callbackMode: {
      type: String,
      enum: ['milik_managed'],
      default: 'milik_managed',
    },
    responseType: {
      type: String,
      enum: ['Completed', 'Cancelled'],
      default: 'Completed',
    },
    accountReferenceSource: {
      type: String,
      enum: ['tenant_code'],
      default: 'tenant_code',
    },
    tenantAccountReferenceLabel: { type: String, trim: true, default: 'Tenant Code' },
    initiatorName:       { type: String, trim: true, default: '' },
    initiatorPassword:   { type: String, trim: true, default: '' },
    securityCredential:  { type: String, trim: true, default: '' },
    lastConfiguredAt: { type: Date, default: null },
    lastConfiguredBy: { type: String, trim: true, default: '' },
  },
  { _id: true }
);

const coopB2BConfigSchema = new mongoose.Schema(
  {
    name:                    { type: String, trim: true, default: '' },
    enabled:                 { type: Boolean, default: false },
    institutionCode:         { type: String, trim: true, default: '' },
    institutionName:         { type: String, trim: true, default: '' },
    connectionID:            { type: String, trim: true, default: '' },
    connectionPassword:      { type: String, trim: true, default: '' },
    coopBankAccountNumber:   { type: String, trim: true, default: '' },
    paybillNumber:           { type: String, trim: true, default: '' },
    defaultCashbookAccountId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ChartOfAccount',
      default: null,
    },
    defaultCashbookAccountName: { type: String, trim: true, default: '' },
    postingMode: {
      type: String,
      enum: ['manual_review', 'auto_post_matched'],
      default: 'manual_review',
    },
    lastConfiguredAt: { type: Date, default: null },
    lastConfiguredBy: { type: String, trim: true, default: '' },
  },
  { _id: true }
);

const kcbB2BConfigSchema = new mongoose.Schema(
  {
    name:                    { type: String, trim: true, default: '' },
    enabled:                 { type: Boolean, default: false },
    tillNumber:              { type: String, trim: true, default: '' },
    organizationShortCode:   { type: String, trim: true, default: '' },
    consumerKey:             { type: String, trim: true, default: '' },
    consumerSecret:          { type: String, trim: true, default: '' },
    defaultCashbookAccountId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ChartOfAccount',
      default: null,
    },
    defaultCashbookAccountName: { type: String, trim: true, default: '' },
    postingMode: {
      type: String,
      enum: ['manual_review', 'auto_post_matched'],
      default: 'manual_review',
    },
    lastConfiguredAt: { type: Date, default: null },
    lastConfiguredBy: { type: String, trim: true, default: '' },
  },
  { _id: true }
);

// Equity's Jenga API has no "pay anytime to a fixed till" product (unlike Co-op/KCB) — every
// inbound notification path requires us to generate a Payment Link first (sent to the customer
// by Jenga via SMS/email), then Jenga calls our per-config IPN URL when it's paid. merchantCode/
// apiKey/consumerSecret authenticate the outbound create-link call; privateKeyPem signs it
// (RSA-SHA256, per Jenga's "Generate Signature" guide); ipnUsername/ipnPassword are credentials
// WE choose and register with Jenga HQ, checked via HTTP Basic Auth on the inbound IPN.
const equityB2BConfigSchema = new mongoose.Schema(
  {
    name:              { type: String, trim: true, default: '' },
    enabled:           { type: Boolean, default: false },
    merchantCode:      { type: String, trim: true, default: '' },
    apiKey:            { type: String, trim: true, default: '' },
    consumerSecret:    { type: String, trim: true, default: '' },
    privateKeyPem:     { type: String, trim: true, default: '' },
    ipnUsername:       { type: String, trim: true, default: '' },
    ipnPassword:       { type: String, trim: true, default: '' },
    defaultCashbookAccountId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ChartOfAccount',
      default: null,
    },
    defaultCashbookAccountName: { type: String, trim: true, default: '' },
    postingMode: {
      type: String,
      enum: ['manual_review', 'auto_post_matched'],
      default: 'manual_review',
    },
    lastConfiguredAt: { type: Date, default: null },
    lastConfiguredBy: { type: String, trim: true, default: '' },
  },
  { _id: true }
);

const paymentIntegrationSchema = new mongoose.Schema(
  {
    mpesaPaybill: {
      type: mpesaPaybillConfigSchema,
      default: () => ({}),
    },
    mpesaPaybills: {
      type: [mpesaPaybillConfigSchema],
      default: [],
    },
    coopB2BConfigs: {
      type: [coopB2BConfigSchema],
      default: [],
    },
    kcbB2BConfigs: {
      type: [kcbB2BConfigSchema],
      default: [],
    },
    equityB2BConfigs: {
      type: [equityB2BConfigSchema],
      default: [],
    },
  },
  { _id: false }
);


const emailProfileSchema = new mongoose.Schema(
  {
    name: { type: String, trim: true, default: '' },
    senderName: { type: String, trim: true, default: '' },
    senderEmail: { type: String, trim: true, lowercase: true, default: '' },
    replyTo: { type: String, trim: true, lowercase: true, default: '' },
    smtpHost: { type: String, trim: true, lowercase: true, default: '' },
    smtpPort: { type: Number, default: null },
    encryption: {
      type: String,
      enum: ['ssl', 'tls', 'none'],
      default: 'ssl',
    },
    username: { type: String, trim: true, default: '' },
    passwordEncrypted: { type: String, trim: true, default: '' },
    internalCopyEmail: { type: String, trim: true, lowercase: true, default: '' },
    internalCopyMode: {
      type: String,
      enum: ['none', 'bcc', 'cc'],
      default: 'none',
    },
    usageTags: {
      type: [String],
      default: [],
    },
    enabled: { type: Boolean, default: false },
    isDefault: { type: Boolean, default: false },
    lastTestStatus: {
      type: String,
      enum: ['never', 'success', 'failed'],
      default: 'never',
    },
    lastTestedAt: { type: Date, default: null },
    lastTestMessage: { type: String, trim: true, default: '' },
    lastSuccessfulSendAt: { type: Date, default: null },
    lastUpdatedAt: { type: Date, default: null },
    lastUpdatedBy: { type: String, trim: true, default: '' },
  },
  { _id: true }
);

const smsProfileSchema = new mongoose.Schema(
  {
    name: { type: String, trim: true, default: '' },
    provider: {
      type: String,
      enum: ['generic', 'africas_talking', 'twilio', 'mtech', 'custom_http'],
      default: 'generic',
    },
    senderId: { type: String, trim: true, default: '' },
    accountUsername: { type: String, trim: true, default: '' },
    apiKeyEncrypted: { type: String, trim: true, default: '' },
    apiSecretEncrypted: { type: String, trim: true, default: '' },
    defaultCountryCode: { type: String, trim: true, default: '+254' },
    callbackUrl: { type: String, trim: true, default: '' },
    enabled: { type: Boolean, default: false },
    isDefault: { type: Boolean, default: false },
    useSandbox: { type: Boolean, default: false },
    lastTestStatus: {
      type: String,
      enum: ['never', 'success', 'failed'],
      default: 'never',
    },
    lastTestedAt: { type: Date, default: null },
    lastTestMessage: { type: String, trim: true, default: '' },
    lastUpdatedAt: { type: Date, default: null },
    lastUpdatedBy: { type: String, trim: true, default: '' },
  },
  { _id: true }
);

const smsTemplateSchema = new mongoose.Schema(
  {
    key: { type: String, trim: true, required: true },
    name: { type: String, trim: true, default: '' },
    description: { type: String, trim: true, default: '' },
    recipientType: {
      type: String,
      enum: SMS_TEMPLATE_RECIPIENT_TYPES,
      default: 'tenant',
    },
    enabled: { type: Boolean, default: false },
    sendMode: { type: String, enum: ['manual', 'automatic'], default: 'manual' },
    profileId: { type: mongoose.Schema.Types.ObjectId, default: null },
    messageBody: { type: String, trim: true, default: '' },
    placeholders: { type: [String], default: [] },
    lastUpdatedAt: { type: Date, default: null },
    lastUpdatedBy: { type: String, trim: true, default: '' },
  },
  { _id: true }
);

const emailTemplateSchema = new mongoose.Schema(
  {
    key: { type: String, trim: true, required: true },
    name: { type: String, trim: true, default: '' },
    description: { type: String, trim: true, default: '' },
    recipientType: {
      type: String,
      enum: ['tenant', 'landlord', 'employee', 'sale_buyer', 'sale_agent', 'supplier', 'internal'],
      default: 'tenant',
    },
    enabled: { type: Boolean, default: false },
    sendMode: { type: String, enum: ['manual', 'automatic'], default: 'manual' },
    profileId: { type: mongoose.Schema.Types.ObjectId, default: null },
    subject: { type: String, trim: true, default: '' },
    messageBody: { type: String, trim: true, default: '' },
    placeholders: { type: [String], default: [] },
    lastUpdatedAt: { type: Date, default: null },
    lastUpdatedBy: { type: String, trim: true, default: '' },
  },
  { _id: true }
);

const communicationSchema = new mongoose.Schema(
  {
    emailEnabled: { type: Boolean, default: true },
    emailProfiles: {
      type: [emailProfileSchema],
      default: [],
    },
    defaultEmailProfileId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
    },
    smsProfiles: {
      type: [smsProfileSchema],
      default: [],
    },
    defaultSmsProfileId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
    },
    smsTemplates: {
      type: [smsTemplateSchema],
      default: () => getDefaultSmsTemplates(),
    },
    emailTemplates: {
      type: [emailTemplateSchema],
      default: () => getDefaultEmailTemplates(),
    },
  },
  { _id: false }
);

const companySchema = new mongoose.Schema(
  {
    // General Information
    companyName: { type: String, required: true, trim: true },
    companyCode: { type: String, trim: true, uppercase: true, default: '' },
    registrationNo: { type: String, trim: true, default: undefined },
    taxPIN: { type: String, trim: true, default: '' },
    taxExemptCode: { type: String, trim: true, default: '' },

    // Address
    postalAddress: { type: String, required: true, trim: true },
    country: { type: String, default: 'Kenya', trim: true },
    town: { type: String, trim: true, default: '' },
    roadStreet: { type: String, trim: true, default: '' },
    latitude: { type: String, trim: true, default: '' },
    longitude: { type: String, trim: true, default: '' },

    // Currency & Statutory
    baseCurrency: { type: String, required: true, default: 'KES', trim: true },
    taxRegime: { type: String, required: true, default: 'VAT', trim: true },

    companyMode: {
      type: String,
      enum: Object.values(COMPANY_OPERATING_MODES),
      default: COMPANY_OPERATING_MODES.OTHER,
      trim: true,
    },

    // Module Settings – stored as boolean flags
    modules: {
      propertyManagement: {
        type: Boolean,
        default: companyModuleDefaults.propertyManagement,
      },
      inventory: { type: Boolean, default: companyModuleDefaults.inventory },
      telcoDealership: {
        type: Boolean,
        default: companyModuleDefaults.telcoDealership,
      },
      procurement: { type: Boolean, default: companyModuleDefaults.procurement },
      hr: { type: Boolean, default: companyModuleDefaults.hr },
      facilityManagement: {
        type: Boolean,
        default: companyModuleDefaults.facilityManagement,
      },
      hotelManagement: {
        type: Boolean,
        default: companyModuleDefaults.hotelManagement,
      },
      accounts: { type: Boolean, default: companyModuleDefaults.accounts },
      billing: { type: Boolean, default: companyModuleDefaults.billing },
      propertySale: { type: Boolean, default: companyModuleDefaults.propertySale },
      frontOffice: { type: Boolean, default: companyModuleDefaults.frontOffice },
      dms: { type: Boolean, default: companyModuleDefaults.dms },
      academics: { type: Boolean, default: companyModuleDefaults.academics },
      projectManagement: {
        type: Boolean,
        default: companyModuleDefaults.projectManagement,
      },
      assetValuation: {
        type: Boolean,
        default: companyModuleDefaults.assetValuation,
      },
      pos: { type: Boolean, default: companyModuleDefaults.pos ?? false },
      securityServices: {
        type: Boolean,
        default: companyModuleDefaults.securityServices ?? false,
      },
      carwash: {
        type: Boolean,
        default: companyModuleDefaults.carwash ?? false,
      },
      clients: {
        type: Boolean,
        default: companyModuleDefaults.clients ?? false,
      },
      legal: {
        type: Boolean,
        default: companyModuleDefaults.legal ?? false,
      },
    },

    // Fiscal Period Settings
    fiscalStartMonth: { type: String, required: true, default: 'January' },
    fiscalStartYear: { type: Number, required: true },
    fiscalPeriods: {
      monthly: { type: Boolean, default: true },
      quarterly: { type: Boolean, default: false },
      fourMonths: { type: Boolean, default: false },
      semiAnnual: { type: Boolean, default: false },
    },
    operationPeriodType: { type: String, required: true, default: 'Monthly' },

    // Additional fields from original Business schema
    businessOwner: { type: String, trim: true, default: '' },
    email: { type: String, trim: true, lowercase: true, default: '' },
    phoneNo: { type: String, trim: true, default: '' },
    kraPin: { type: String, trim: true, default: '' },
    slogan: { type: String, default: '', trim: true },
    logo: { type: String, default: '', trim: true },
    unitTypes: { type: [String], default: () => normalizeCompanyUnitTypes() },
    POBOX: { type: String, default: '', trim: true },
    Street: { type: String, default: '', trim: true },
    City: { type: String, default: '', trim: true },

    paymentIntegration: {
      type: paymentIntegrationSchema,
      default: () => ({}),
    },

    carwashSettings: {
      defaultCashbooks: {
        cash:  { type: mongoose.Schema.Types.ObjectId, ref: 'ChartOfAccount', default: null },
        mpesa: { type: mongoose.Schema.Types.ObjectId, ref: 'ChartOfAccount', default: null },
        bank:  { type: mongoose.Schema.Types.ObjectId, ref: 'ChartOfAccount', default: null },
        card:  { type: mongoose.Schema.Types.ObjectId, ref: 'ChartOfAccount', default: null },
        other: { type: mongoose.Schema.Types.ObjectId, ref: 'ChartOfAccount', default: null },
      },
      queueDisplayName:       { type: String,  default: '', trim: true, maxlength: 60 },
      queueBgImage:           { type: String,  default: null, trim: true },
      discountMinJobPrice:    { type: Number,  default: 0, min: 0 },
      discountMaxPercent:     { type: Number,  default: 0, min: 0, max: 100 },
      savingsEnabled:         { type: Boolean, default: true },
      savingsDeductionPerJob: { type: Number,  default: 100, min: 0 },
      damageDeductionMode:    { type: String,  default: 'full', enum: ['full', 'percent', 'fixed'] },
      damageDeductionValue:   { type: Number,  default: null },
      // Car Wash document-number prefixes (CWJ, CWD …); blank = default — see modules/carwash/services/carwashNumbers.js
      numberPrefixes: {
        job:              { type: String, default: "", trim: true, maxlength: 10 },
        deposit:          { type: String, default: "", trim: true, maxlength: 10 },
        expense:          { type: String, default: "", trim: true, maxlength: 10 },
        commissionPayout: { type: String, default: "", trim: true, maxlength: 10 },
        savingsPayout:    { type: String, default: "", trim: true, maxlength: 10 },
        creditAccount:    { type: String, default: "", trim: true, maxlength: 10 },
        statement:        { type: String, default: "", trim: true, maxlength: 10 },
      },
      smsTemplates: [
        {
          key:         { type: String, required: true, trim: true },
          enabled:     { type: Boolean, default: true },
          messageBody: { type: String, default: '' },
        },
      ],
      // Per-business override of which real ChartOfAccount backs each of resolveCarWashAccount's fixed
      // codes (see CW_ACCOUNT_TEMPLATES in modules/carwash/services/carwashAccountingService.js) — keyed
      // by the same code string. Empty/unset for a code keeps today's exact behavior: resolveCarWashAccount
      // auto-creates its own system account.
      accountingDefaults: {
        type: Map,
        of: { type: mongoose.Schema.Types.ObjectId, ref: 'ChartOfAccount' },
        default: () => new Map(),
      },
    },

    communication: {
      type: communicationSchema,
      default: () => ({}),
    },

    // Access keys for multi-tenant authentication
    // Keep optional so company creation does not fail when keys are not supplied.
    accessKeys: [
      {
        adminKey: { type: String, trim: true, default: undefined },
        normalKey: { type: String, trim: true, default: undefined },
        keyVersion: { type: String, default: 'v1', trim: true },
      },
    ],

    // Status flags
    isActive: { type: Boolean, default: true },
    accountActive: { type: Boolean, default: true },
    accountStatus: { type: String, default: 'Active' },
    locked: { type: Boolean, default: false },

    // The company that bills Milik licences (Milik Software Limited). Its Contract Management clients,
    // contracts and invoices are what every other company's licence points at.
    isLicenceProvider: { type: Boolean, default: false },

    // System Admin → Setup: parts of the setup checklist a Milik admin marked as not needed for this
    // company (it doesn't collect through Milik / doesn't send messages), so they don't count against it.
    setupNotNeeded: {
      payments: { type: Boolean, default: false },
      messaging: { type: Boolean, default: false },
    },

    // Milik subscription for this company. Billing itself lives on the linked contract in the provider
    // company (monthly fee + one-off implementation fee); status is derived from that contract's unpaid
    // invoices by services/licenceService.js. plan "none" means not managed — never enforced.
    licence: {
      plan: { type: String, enum: LICENCE_PLANS, default: 'none' },
      client: { type: mongoose.Schema.Types.ObjectId, ref: 'Client', default: null },
      contract: { type: mongoose.Schema.Types.ObjectId, ref: 'ClientContract', default: null },
      trialEndsAt: { type: Date, default: null },
      graceDays: { type: Number, default: 7, min: 0, max: 90 },
      autoSuspend: { type: Boolean, default: true },
      maxUsers: { type: Number, default: 0, min: 0 }, // 0 = unlimited
      notes: { type: String, trim: true, default: '' },

      status: { type: String, enum: LICENCE_STATUSES, default: 'unmanaged' },
      statusReason: { type: String, default: '' },
      overdueAmount: { type: Number, default: 0 },
      oldestOverdueDue: { type: Date, default: null },
      suspendsOn: { type: Date, default: null },
      checkedAt: { type: Date, default: null },
      // true only while the lock was applied by licence enforcement, so paying unlocks it again
      // without ever undoing a lock a Milik admin set by hand.
      lockedByLicence: { type: Boolean, default: false },
    },
  },
  { timestamps: true }
);

companySchema.pre('validate', function normalizeCompany(next) {
  if (this.companyName && !this.companyCode) {
    this.companyCode = this.companyName
      .split(' ')
      .filter(Boolean)
      .map((word) => word.charAt(0).toUpperCase())
      .join('')
      .substring(0, 5);
  }

  if (typeof this.email === 'string') {
    this.email = this.email.trim().toLowerCase();
  }

  this.unitTypes = normalizeCompanyUnitTypes(this.unitTypes);
  this.registrationNo = optionalIndexedString(this.registrationNo);
  this.companyMode = normalizeCompanyOperatingMode(this.companyMode);

  if (this.modules) {
    this.modules = {
      ...companyModuleDefaults,
      ...this.modules,
    };
  } else {
    this.modules = { ...companyModuleDefaults };
  }

  if (Array.isArray(this.accessKeys)) {
    this.accessKeys = this.accessKeys
      .map((item) => normalizeAccessKeyItem(item))
      .filter(Boolean);
  } else {
    this.accessKeys = [];
  }

  const rawPaymentIntegration = this.paymentIntegration?.toObject
    ? this.paymentIntegration.toObject()
    : (this.paymentIntegration || {});
  const rawMpesaPaybills = Array.isArray(rawPaymentIntegration?.mpesaPaybills)
    ? rawPaymentIntegration.mpesaPaybills
    : [];
  const rawLegacyMpesa = rawPaymentIntegration?.mpesaPaybill || {};

  const sourceMpesaConfigs = rawMpesaPaybills.length
    ? rawMpesaPaybills
    : hasMeaningfulMpesaConfig(rawLegacyMpesa)
      ? [rawLegacyMpesa]
      : [];

  const normalizedMpesaPaybills = sourceMpesaConfigs
    .map((item, index) => normalizeMpesaPaybillConfigItem(item, index))
    .filter((item) => hasMeaningfulMpesaConfig(item));

  // Preserves everything else already on paymentIntegration (coopB2BConfigs, kcbB2BConfigs,
  // equityB2BConfigs, ...) — this block only ever normalizes the mpesa fields, but a plain
  // `this.paymentIntegration = { mpesaPaybills, mpesaPaybill }` here (as this used to read)
  // silently wiped every other B2B config on EVERY save, including the very save that was
  // supposed to create one: applyCoopB2BMutation (and its KCB/Equity equivalents) correctly
  // appends to the in-memory document, but this hook runs on every pre('validate') before
  // the write lands, so the freshly-added config never reached the database at all.
  this.paymentIntegration = {
    ...rawPaymentIntegration,
    mpesaPaybills: normalizedMpesaPaybills,
    mpesaPaybill: buildLegacyMpesaSummary(normalizedMpesaPaybills),
  };

  const rawCommunication = this.communication || {};
  const sourceEmailProfiles = Array.isArray(rawCommunication?.emailProfiles)
    ? rawCommunication.emailProfiles
    : [];

  const normalizedEmailProfiles = sourceEmailProfiles
    .map((item, index) => normalizeEmailProfileItem(item, index))
    .filter((item) => hasMeaningfulEmailProfile(item));

  const explicitDefaultEmailProfileId = rawCommunication?.defaultEmailProfileId
    ? String(rawCommunication.defaultEmailProfileId)
    : '';

  let resolvedDefaultEmailProfileId = null;
  if (explicitDefaultEmailProfileId) {
    const matchingProfile = normalizedEmailProfiles.find(
      (profile) => String(profile?._id || '') === explicitDefaultEmailProfileId
    );
    if (matchingProfile?._id) {
      resolvedDefaultEmailProfileId = matchingProfile._id;
    }
  }

  if (!resolvedDefaultEmailProfileId) {
    resolvedDefaultEmailProfileId =
      normalizedEmailProfiles.find((profile) => profile?.isDefault)?._id ||
      normalizedEmailProfiles.find((profile) => profile?.enabled)?._id ||
      normalizedEmailProfiles[0]?._id ||
      null;
  }

  const finalEmailProfiles = normalizedEmailProfiles.map((profile) => ({
    ...profile,
    isDefault: Boolean(resolvedDefaultEmailProfileId) && String(profile?._id || '') === String(resolvedDefaultEmailProfileId),
  }));

  const sourceSmsProfiles = Array.isArray(rawCommunication?.smsProfiles)
    ? rawCommunication.smsProfiles
    : [];

  const normalizedSmsProfiles = sourceSmsProfiles
    .map((item, index) => normalizeSmsProfileItem(item, index))
    .filter((item) => hasMeaningfulSmsProfile(item));

  const explicitDefaultSmsProfileId = rawCommunication?.defaultSmsProfileId
    ? String(rawCommunication.defaultSmsProfileId)
    : '';

  let resolvedDefaultSmsProfileId = null;
  if (explicitDefaultSmsProfileId) {
    const matchingProfile = normalizedSmsProfiles.find(
      (profile) => String(profile?._id || '') === explicitDefaultSmsProfileId
    );
    if (matchingProfile?._id) {
      resolvedDefaultSmsProfileId = matchingProfile._id;
    }
  }

  if (!resolvedDefaultSmsProfileId) {
    resolvedDefaultSmsProfileId =
      normalizedSmsProfiles.find((profile) => profile?.isDefault)?._id ||
      normalizedSmsProfiles.find((profile) => profile?.enabled)?._id ||
      normalizedSmsProfiles[0]?._id ||
      null;
  }

  const finalSmsProfiles = normalizedSmsProfiles.map((profile) => ({
    ...profile,
    isDefault: Boolean(resolvedDefaultSmsProfileId) && String(profile?._id || '') === String(resolvedDefaultSmsProfileId),
  }));

  const availableSmsProfileIds = new Set(
    finalSmsProfiles.map((profile) => String(profile?._id || '')).filter(Boolean)
  );

  const defaultSmsTemplates = getDefaultSmsTemplates();
  const existingSmsTemplates = Array.isArray(rawCommunication?.smsTemplates)
    ? rawCommunication.smsTemplates
    : [];
  const templatesByKey = new Map(
    existingSmsTemplates
      .map((item) => [optionalString(item?.key), item])
      .filter(([key]) => Boolean(key))
  );

  const normalizedSmsTemplates = defaultSmsTemplates.map((templateDefinition) =>
    normalizeSmsTemplateItem(
      templatesByKey.get(optionalString(templateDefinition.key)) || {},
      templateDefinition,
      availableSmsProfileIds
    )
  );

  const availableEmailProfileIds = new Set(
    finalEmailProfiles.map((profile) => String(profile?._id || '')).filter(Boolean)
  );

  const defaultEmailTemplates = getDefaultEmailTemplates();
  const existingEmailTemplates = Array.isArray(rawCommunication?.emailTemplates)
    ? rawCommunication.emailTemplates
    : [];
  const emailTemplatesByKey = new Map(
    existingEmailTemplates
      .map((item) => [optionalString(item?.key), item])
      .filter(([key]) => Boolean(key))
  );

  const normalizedEmailTemplates = defaultEmailTemplates.map((templateDefinition) =>
    normalizeEmailTemplateItem(
      emailTemplatesByKey.get(optionalString(templateDefinition.key)) || {},
      templateDefinition,
      availableEmailProfileIds
    )
  );

  this.communication = {
    emailEnabled: rawCommunication?.emailEnabled !== false,
    emailProfiles: finalEmailProfiles,
    defaultEmailProfileId: resolvedDefaultEmailProfileId || null,
    smsProfiles: finalSmsProfiles,
    defaultSmsProfileId: resolvedDefaultSmsProfileId || null,
    smsTemplates: normalizedSmsTemplates,
    emailTemplates: normalizedEmailTemplates,
  };

  next();
});

// Indexes for performance / uniqueness
companySchema.index({ companyCode: 1 }, { sparse: true });
companySchema.index({ companyName: 1 });
companySchema.index({ createdAt: -1 });
companySchema.index({ 'accessKeys.keyVersion': 1 });
companySchema.index(
  { registrationNo: 1 },
  {
    unique: true,
    partialFilterExpression: {
      registrationNo: { $exists: true, $type: 'string' },
    },
  }
);

companySchema.index(
  { 'paymentIntegration.mpesaPaybills.shortCode': 1 },
  {
    name: 'company_mpesa_shortcode_lookup',
    partialFilterExpression: {
      'paymentIntegration.mpesaPaybills.shortCode': { $type: 'string', $gt: '' },
    },
  }
);

// Unique only when actual values exist
companySchema.index(
  { 'accessKeys.adminKey': 1 },
  {
    name: 'company_access_admin_key_unique',
    unique: true,
    partialFilterExpression: {
      'accessKeys.adminKey': { $exists: true, $type: 'string' },
    },
  }
);

companySchema.index(
  { 'accessKeys.normalKey': 1 },
  {
    name: 'company_access_normal_key_unique',
    unique: true,
    partialFilterExpression: {
      'accessKeys.normalKey': { $exists: true, $type: 'string' },
    },
  }
);

// Every write announces itself so each PM2 worker drops its cached company context
// (controllers/verifyToken.js) immediately — locking, archiving or switching modules
// takes effect everywhere at once, whichever code path made the change.
export const COMPANY_CACHE_TOPIC = 'company';
const isSingleId = (id) => typeof id === 'string' || id instanceof mongoose.Types.ObjectId;
const announceFromQuery = function announceFromQuery(doc) {
  const id = doc?._id ?? this.getFilter?.()?._id;
  invalidate(COMPANY_CACHE_TOPIC, isSingleId(id) ? String(id) : null);
};
companySchema.post('save', (doc) => invalidate(COMPANY_CACHE_TOPIC, String(doc._id)));
companySchema.post(
  ['findOneAndUpdate', 'findOneAndDelete', 'findOneAndReplace', 'updateOne', 'updateMany', 'replaceOne', 'deleteOne', 'deleteMany'],
  { document: false, query: true },
  announceFromQuery
);

export default mongoose.model('Company', companySchema);
