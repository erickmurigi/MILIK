import Company from "../../../models/Company.js";

// ─── Template definitions ─────────────────────────────────────────────────────
// These are the defaults shown in the UI and used as fallback when an operator
// hasn't saved a custom body. Keep messageBody in sync with the hardcoded strings
// used by each controller so "reset to default" always restores the original text.

export const CW_SMS_TEMPLATE_DEFAULTS = [
  {
    key: "carwash_payment_confirmed",
    name: "Payment Confirmed",
    description: "Sent automatically when a payment is received for a job.",
    enabled: true,
    messageBody: "Hi {customerName}, KES {amount} received for {plate}. {balanceLine} Thank you.",
    placeholders: [
      { token: "{customerName}", hint: "Customer name" },
      { token: "{plate}",        hint: "Vehicle plate number" },
      { token: "{amount}",       hint: "Amount just received (formatted)" },
      { token: "{balanceLine}",  hint: "\"Balance: KES X.\" when unpaid, empty when fully paid" },
    ],
  },
  {
    key: "carwash_stamp_earned",
    name: "Loyalty Stamp Earned",
    description: "Sent automatically each time a loyalty stamp is added.",
    enabled: true,
    messageBody: "Hi {customerName}, stamp {currentStamps}/{stampsRequired} earned for {plate}. {remaining} more {washesWord} to your reward. Thank you.",
    placeholders: [
      { token: "{customerName}",  hint: "Customer name" },
      { token: "{plate}",         hint: "Vehicle plate number" },
      { token: "{currentStamps}", hint: "Stamps earned so far on current card" },
      { token: "{stampsRequired}",hint: "Total stamps needed for a reward" },
      { token: "{remaining}",     hint: "Stamps still needed" },
      { token: "{washesWord}",    hint: "\"wash\" or \"washes\" (auto-pluralised)" },
    ],
  },
  {
    key: "carwash_stamp_earned_standalone",
    name: "Loyalty Stamp Earned (Job Completed – No Payment)",
    description: "Sent when a job is manually marked done without recording a payment. Unlike the combined payment+stamp message, this fires alone — so it must include full context (plate, name, progress).",
    enabled: true,
    messageBody: "Hi {customerName}, stamp earned for {plate}. {currentStamps}/{stampsRequired} — {remaining} more {washesWord} to your reward. Thank you.",
    placeholders: [
      { token: "{customerName}",  hint: "Customer name" },
      { token: "{plate}",         hint: "Vehicle plate number" },
      { token: "{currentStamps}", hint: "Stamps earned so far on current card" },
      { token: "{stampsRequired}",hint: "Total stamps needed for a reward" },
      { token: "{remaining}",     hint: "Stamps still needed" },
      { token: "{washesWord}",    hint: "\"wash\" or \"washes\" (auto-pluralised)" },
    ],
  },
  {
    key: "carwash_reward_ready",
    name: "Reward Earned",
    description: "Sent automatically when a customer completes a stamp card and earns a reward.",
    enabled: true,
    messageBody: "Hi {customerName}, you have earned {rewardDesc} for {plate}. Redeem on your next visit. Thank you.",
    placeholders: [
      { token: "{customerName}", hint: "Customer name" },
      { token: "{plate}",        hint: "Vehicle plate number" },
      { token: "{rewardDesc}",   hint: "e.g. \"a FREE wash\" or \"20% off your next wash\"" },
    ],
  },
  {
    key: "carwash_reward_redeemed",
    name: "Reward Redeemed",
    description: "Sent when a loyalty reward is used at the cashier (controlled by the loyalty program smsOnReward flag).",
    enabled: true,
    messageBody: "Hi {customerName}, your loyalty reward has been redeemed for {plate}. Thank you for your continued support.",
    placeholders: [
      { token: "{customerName}", hint: "Customer name" },
      { token: "{plate}",        hint: "Vehicle plate number" },
    ],
  },
  {
    key: "carwash_statement",
    name: "Account Statement",
    description: "Sent when a credit/monthly account statement is generated or auto-billed.",
    enabled: true,
    messageBody: "Hi {customerName}, your car wash statement for {period} is KES {outstanding} for {totalJobs} wash(es). Ref: {statementNumber}. Thank you!",
    placeholders: [
      { token: "{customerName}",    hint: "Customer name" },
      { token: "{period}",          hint: "Billing period, e.g. \"June 2026\"" },
      { token: "{outstanding}",     hint: "Amount due (formatted)" },
      { token: "{totalJobs}",       hint: "Number of jobs in the statement" },
      { token: "{statementNumber}", hint: "Statement reference number" },
    ],
  },
  {
    key: "carwash_payment_unmatched",
    name: "Unmatched Payment Acknowledgement",
    description: "Sent when an M-Pesa payment arrives but no open job is found for the plate/reference.",
    enabled: true,
    messageBody: "Hi {payerName}, KES {amount} received at {businessName}. Your payment has been noted and will be applied to your job. Thank you.",
    placeholders: [
      { token: "{payerName}",     hint: "Payer's M-Pesa name" },
      { token: "{amount}",        hint: "Amount received (formatted)" },
      { token: "{businessName}", hint: "Car wash business name" },
    ],
  },
  {
    key: "carwash_credit_created",
    name: "Customer Credit Created",
    description: "Sent when a customer overpays and a credit balance is added to their account.",
    enabled: true,
    messageBody: "Hi {customerName}, KES {creditAmount} credit has been added to your account for {plate}. It will be applied on your next visit or you can request a refund. Thank you.",
    placeholders: [
      { token: "{customerName}",  hint: "Customer name" },
      { token: "{plate}",         hint: "Vehicle plate number" },
      { token: "{creditAmount}",  hint: "Credit amount (formatted)" },
    ],
  },
  {
    key: "carwash_voucher_completed",
    name: "Voucher Job Completed",
    description: "Sent to the customer when a voucher job is marked done. No payment is collected — the issuing company covers the cost.",
    enabled: true,
    messageBody: "Hi {customerName}, your {plate} has been washed. Compliments of {voucherCompanyName}. Thank you!",
    placeholders: [
      { token: "{customerName}",      hint: "Customer name" },
      { token: "{plate}",             hint: "Vehicle plate number" },
      { token: "{voucherCompanyName}", hint: "Name of the company that issued the voucher" },
    ],
  },
  {
    key: "carwash_topup_confirmed",
    name: "Prepaid Wallet Top-Up Confirmation",
    description: "Sent when an M-Pesa payment is automatically credited to a prepaid wallet (no open job found but plate matched a prepaid account).",
    enabled: true,
    messageBody: "Hi {payerName}, KES {amount} has been added to your {businessName} prepaid wallet. New balance: KES {balance}. Thank you!",
    placeholders: [
      { token: "{payerName}",    hint: "Payer's M-Pesa name" },
      { token: "{amount}",       hint: "Amount topped up (formatted)" },
      { token: "{balance}",      hint: "New wallet balance after top-up (formatted)" },
      { token: "{businessName}", hint: "Car wash business name" },
    ],
  },
];

// ─── Variable substitution ─────────────────────────────────────────────────────
// Single-brace {var} syntax — matches the unified communication.smsTemplates/emailTemplates
// system (renderTemplateString in communicationService.js) now that CarWash template storage
// has moved there too.

const applyVars = (template, vars = {}) => {
  const result = template.replace(/\{(\w+)\}/g, (_, key) =>
    Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key] ?? "") : `{${key}}`
  );
  // Collapse runs of spaces left when an optional token (e.g. balanceLine) resolves to ''
  return result.replace(/ {2,}/g, " ").trim();
};

// Converts a legacy-saved body (old carwashSettings.smsTemplates used {{double}} brace syntax)
// to the current single-brace syntax, so pre-migration customizations keep resolving correctly.
export const toSingleBrace = (body = "") => String(body || "").replace(/\{\{(\w+)\}\}/g, "{$1}");

// ─── Settings cache ───────────────────────────────────────────────────────────
// Avoids a Company query on every payment/stamp SMS. TTL is 5 minutes; call
// invalidateSmsSettingsCache() from the settings controller on every save.

const _smsCache = new Map(); // businessId string → { ts: number, templates: [] }
const SMS_CACHE_TTL_MS = 5 * 60 * 1000;

export const invalidateSmsSettingsCache = (businessId) => {
  _smsCache.delete(String(businessId));
};

const loadSmsTemplates = async (businessId) => {
  const key = String(businessId);
  const now = Date.now();
  const cached = _smsCache.get(key);
  if (cached && now - cached.ts < SMS_CACHE_TTL_MS) return cached.templates;
  try {
    // "generic" = the unified communication.smsTemplates store (same one the Company Setup
    // SMS Templates tab and CarWash Settings' Automatic SMS Templates panel both write to).
    // "legacy" = the old carwashSettings.smsTemplates store — no longer written to, kept
    // read-only so a company's pre-migration customization keeps resolving until they re-save
    // that template via either UI (which then persists it into the generic store).
    const company = await Company.findById(businessId)
      .select("communication.smsTemplates carwashSettings.smsTemplates")
      .lean();
    const templates = {
      generic: Array.isArray(company?.communication?.smsTemplates) ? company.communication.smsTemplates : [],
      legacy: Array.isArray(company?.carwashSettings?.smsTemplates) ? company.carwashSettings.smsTemplates : [],
    };
    _smsCache.set(key, { ts: now, templates });
    return templates;
  } catch {
    return { generic: [], legacy: [] };
  }
};

// ─── Resolver ─────────────────────────────────────────────────────────────────
/**
 * Returns the final SMS body for a given templateKey.
 * Loads the operator's saved template from Company.communication.smsTemplates (the unified
 * store), falling back to the legacy Company.carwashSettings.smsTemplates for a company that
 * customized this key before the two systems were merged and hasn't re-saved it since.
 * Cached per business for 5 minutes. Falls back to CW_SMS_TEMPLATE_DEFAULTS if not configured
 * anywhere or disabled.
 *
 * @param {string|object} businessId  — ObjectId or string
 * @param {string}        templateKey — e.g. "carwash_payment_confirmed"
 * @param {object}        vars        — substitution map, e.g. { customerName, plate, amount }
 * @returns {string|null}  resolved body, or null if the template is disabled
 */
export const resolveCarWashSmsBody = async (businessId, templateKey, vars = {}) => {
  const def = CW_SMS_TEMPLATE_DEFAULTS.find((t) => t.key === templateKey);
  const { generic, legacy } = await loadSmsTemplates(businessId);

  const saved = generic.find((t) => t.key === templateKey);
  if (saved) {
    if (saved.enabled === false) return null;
    const body = String(saved.messageBody || def?.messageBody || "").trim();
    return body ? applyVars(body, vars) : null;
  }

  const legacySaved = legacy.find((t) => t.key === templateKey);
  if (legacySaved) {
    if (legacySaved.enabled === false) return null;
    const body = toSingleBrace(String(legacySaved.messageBody || def?.messageBody || "")).trim();
    return body ? applyVars(body, vars) : null;
  }

  if (!def || def.enabled === false) return null;
  return applyVars(def.messageBody, vars);
};
