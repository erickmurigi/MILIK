// One phone rule for the whole system.
//
// Kenyan mobiles are stored as 0XXXXXXXXX. They arrive in many shapes, most often from Excel, which
// drops the leading 0 of a number typed as 0712345678 and stores 712345678. All of these become
// 0712345678:
//   712345678 · 0712 345 678 · 254712345678 · +254 712 345 678 · 0712-345-678
// "-", "--", "n/a", "na", "none" or blank mean "no number".
//
// Used by every import and form that saves a phone (tenants, landlords, property sales), so a number is
// stored — and matched for duplicates — the same way everywhere.

const PLACEHOLDERS = new Set(["", "-", "--", "n/a", "na", "none"]);

export const isPhonePlaceholder = (value) =>
  value === null || value === undefined || PLACEHOLDERS.has(String(value).trim().toLowerCase());

// 0XXXXXXXXX for a valid Kenyan mobile (07… / 01…), else null.
export const toKenyanMobile = (value) => {
  const digits = String(value ?? "").replace(/\D/g, "");
  let local = digits;
  if (digits.length === 12 && digits.startsWith("254")) local = `0${digits.slice(3)}`;
  else if (digits.length === 9) local = `0${digits}`;
  return /^0[17]\d{8}$/.test(local) ? local : null;
};

// An international number written with its country code: "+44 7700 900123" / "0044 7700 900123".
// Stored as "+<digits>". Kenyan numbers never reach this (toKenyanMobile catches them first).
const toInternational = (value) => {
  const text = String(value ?? "").trim();
  if (!/^(\+|00)/.test(text) || /[,;/&]|\bor\b/i.test(text) || !/^[+\d\s().-]+$/.test(text)) return null;
  const digits = text.replace(/\D/g, "").replace(/^00/, "");
  return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;
};

export const KENYAN_PHONE_ERROR = "Enter one valid mobile number, e.g. 0712 345 678, or - for none";
export const ANY_PHONE_ERROR = "Enter one valid mobile number, e.g. 0712 345 678 or +44 7700 900123, or - for none";

/**
 * → { value } (the stored form; "" for no number) or { error }.
 * allowInternational: also accept a +country-code number (buyers and leads are often abroad).
 */
export const resolvePhone = (raw, { allowInternational = false } = {}) => {
  if (isPhonePlaceholder(raw)) return { value: "" };
  const kenyan = toKenyanMobile(raw);
  if (kenyan) return { value: kenyan };
  if (allowInternational) {
    const intl = toInternational(raw);
    if (intl) return { value: intl };
  }
  return { error: allowInternational ? ANY_PHONE_ERROR : KENYAN_PHONE_ERROR };
};

// Mongoose setter: normalises whatever can be normalised (Kenyan → 0XXXXXXXXX, +country → +digits,
// placeholders → "") and otherwise keeps the value as typed — it never rejects, so existing records
// with odd numbers still save. Validation with a clear message is the job of the import/form.
export const normalizePhoneForStorage = (value) => {
  if (isPhonePlaceholder(value)) return "";
  return toKenyanMobile(value) || toInternational(value) || String(value).trim();
};
