import CompanySettings from "../models/CompanySettings.js";

// This is read on every single invoice creation (createTenantInvoiceRecord) but the setting
// itself is changed only occasionally from Operational Settings — same 30s TTL as the other
// per-business CompanySettings-derived caches in tenantInvoices.js.
const DUE_DATE_SETTINGS_CACHE_TTL_MS = 30 * 1000;
const dueDateSettingsCache = new Map();
export const clearInvoiceDueDateSettingsCache = () => dueDateSettingsCache.clear();

// Defaults match what was hardcoded before this setting existed (due day 5, 0 grace days) — a
// company that never visits Operational Settings keeps today's exact due-date/overdue behaviour.
export const getInvoiceDueDateSettings = async (businessId) => {
  const cacheKey = String(businessId);
  const cached = dueDateSettingsCache.get(cacheKey);
  if (cached && Date.now() - cached.cachedAt < DUE_DATE_SETTINGS_CACHE_TTL_MS) {
    return cached.value;
  }

  const settings = await CompanySettings.findOne({ company: businessId })
    .select("invoiceDueDateSettings")
    .lean();
  const s = settings?.invoiceDueDateSettings || {};
  const defaultDueDay = Number(s.defaultDueDay);
  const graceDaysBeforeOverdue = Number(s.graceDaysBeforeOverdue);
  const value = {
    defaultDueDay: Number.isFinite(defaultDueDay) && defaultDueDay >= 1 && defaultDueDay <= 28 ? defaultDueDay : 5,
    graceDaysBeforeOverdue: Number.isFinite(graceDaysBeforeOverdue) && graceDaysBeforeOverdue >= 0 ? graceDaysBeforeOverdue : 0,
  };
  dueDateSettingsCache.set(cacheKey, { value, cachedAt: Date.now() });
  return value;
};

// Shifts an already-computed "days overdue" figure back by the configured grace period, never
// below zero. Independent of each late-penalty rule's own graceDays field — the two must never be
// combined (see invoiceDueDateSettings' schema comment in CompanySettings.js).
export const applyGraceDays = (daysOverdue, graceDays) =>
  Math.max(0, Number(daysOverdue || 0) - Number(graceDays || 0));
