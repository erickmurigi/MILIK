import { dayStart, dayEnd } from "../../../utils/fiscalPeriods.js";

// ?dateFrom=YYYY-MM-DD&dateTo=YYYY-MM-DD as a Mongo range on one date field: whole days in East Africa
// Time, both ends inclusive. A date-only value saved as UTC midnight and one saved as EAT midnight
// (21:00Z the day before) both fall inside their EAT day, so "to 29 Dec" catches everything dated the
// 29th either way. The old `new Date(dateFrom)` / `T23:59:59Z` bounds were UTC days: they dropped
// records saved at EAT midnight on the first day and ran three hours into the day after the last.
// Returns null when neither end is given (or both are unreadable), so callers add nothing.
export const saleDateRange = (dateFrom, dateTo) => {
  const from = dateFrom ? dayStart(String(dateFrom)) : null;
  const to = dateTo ? dayEnd(String(dateTo)) : null;
  if (!from && !to) return null;
  const range = {};
  if (from) range.$gte = from;
  if (to) range.$lte = to;
  return range;
};

// Adds `field: range` to a filter when a range was asked for; returns the same filter.
export const withSaleDateRange = (filter, field, dateFrom, dateTo) => {
  const range = saleDateRange(dateFrom, dateTo);
  if (range) filter[field] = range;
  return filter;
};
