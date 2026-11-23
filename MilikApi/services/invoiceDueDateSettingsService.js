import CompanySettings from "../models/CompanySettings.js";

// Defaults match what was hardcoded before this setting existed (due day 5, 0 grace days) — a
// company that never visits Operational Settings keeps today's exact due-date/overdue behaviour.
export const getInvoiceDueDateSettings = async (businessId) => {
  const settings = await CompanySettings.findOne({ company: businessId })
    .select("invoiceDueDateSettings")
    .lean();
  const s = settings?.invoiceDueDateSettings || {};
  const defaultDueDay = Number(s.defaultDueDay);
  const graceDaysBeforeOverdue = Number(s.graceDaysBeforeOverdue);
  return {
    defaultDueDay: Number.isFinite(defaultDueDay) && defaultDueDay >= 1 && defaultDueDay <= 28 ? defaultDueDay : 5,
    graceDaysBeforeOverdue: Number.isFinite(graceDaysBeforeOverdue) && graceDaysBeforeOverdue >= 0 ? graceDaysBeforeOverdue : 0,
  };
};

// Shifts an already-computed "days overdue" figure back by the configured grace period, never
// below zero. Independent of each late-penalty rule's own graceDays field — the two must never be
// combined (see invoiceDueDateSettings' schema comment in CompanySettings.js).
export const applyGraceDays = (daysOverdue, graceDays) =>
  Math.max(0, Number(daysOverdue || 0) - Number(graceDays || 0));
