// Meter-reading billing dates, shared by the meter list and the new-reading screen.
// A reading whose billing period has not started yet is scheduled by the server and
// billed on the 1st of its period; these helpers keep the phone's dates in step.

const pad2 = (n: number) => String(n).padStart(2, '0');

/** First day of a "YYYY-MM" billing period as a local Date (null if malformed). */
export const periodStart = (billingPeriod?: string): Date | null => {
  const m = /^(\d{4})-(\d{2})$/.exec(String(billingPeriod ?? ''));
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, 1) : null;
};

/** True when the billing period starts after today, so billing it now schedules it instead. */
export const periodNotStarted = (billingPeriod?: string): boolean => {
  const start = periodStart(billingPeriod);
  return !!start && start.getTime() > Date.now();
};

/** The day a scheduled reading bills: the server's scheduledFor, else its period start. */
export const scheduledBillDate = (r: { scheduledFor?: string; billingPeriod?: string }): Date | string | null =>
  r.scheduledFor || periodStart(r.billingPeriod);

const localDay = (d?: string): string => {
  if (!d) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(d)) return d;
  const date = new Date(d);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
};

/**
 * Invoice date for billing a reading: the reading date when it falls inside the billing
 * period, otherwise the first day of the period (e.g. a January reading taken 31 Dec).
 */
export const meterInvoiceDate = (r: { readingDate?: string; billingPeriod?: string }): string | undefined => {
  const day = localDay(r.readingDate);
  const period = String(r.billingPeriod ?? '');
  if (!/^\d{4}-\d{2}$/.test(period)) return day || undefined;
  return day.slice(0, 7) === period ? day : `${period}-01`;
};
