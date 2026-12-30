/**
 * "01 Aug 2026"  — standard display date across the app
 */
export const fmtDate = (d) => {
  if (!d) return "—";
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return "—";
  return dt.toLocaleDateString("en-KE", { day: "2-digit", month: "short", year: "numeric" });
};

/**
 * "01 Aug 2026, 14:32"  — with time
 */
export const fmtDateTime = (d) => {
  if (!d) return "—";
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return "—";
  return dt.toLocaleString("en-KE", {
    day: "2-digit", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit",
  });
};

/**
 * "01/08/2026"  — compact slash format for tight spaces / exports
 */
export const fmtDateShort = (d) => {
  if (!d) return "—";
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return "—";
  return dt.toLocaleDateString("en-GB"); // dd/mm/yyyy
};

/**
 * A date as "YYYY-MM-DD" in the user's own time zone. toISOString() alone gives the UTC date,
 * which in Kenya (UTC+3) is still yesterday until 3 am, and turns local midnight into the
 * previous day (a "1 Dec" month start became "30 Nov").
 */
export const localISODate = (d = new Date()) => {
  const dt = new Date(d);
  dt.setMinutes(dt.getMinutes() - dt.getTimezoneOffset());
  return dt.toISOString().slice(0, 10);
};

/**
 * A moment as "YYYY-MM-DDTHH:mm" in the user's own time zone, for <input type="datetime-local">.
 * Send the input back with new Date(value).toISOString() so the server never guesses the time zone.
 */
export const localISODateTime = (d = new Date()) => {
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return "";
  dt.setMinutes(dt.getMinutes() - dt.getTimezoneOffset());
  return dt.toISOString().slice(0, 16);
};

/**
 * Today's date as an ISO "YYYY-MM-DD" string (useful for date input defaults).
 */
export const todayISO = () => localISODate();

/**
 * Current month as "YYYY-MM" (useful for month picker defaults).
 */
export const thisMonthISO = () => localISODate().slice(0, 7);

/**
 * Quick-pick date ranges for list toolbars, as local "YYYY-MM-DD" { from, to } pairs.
 * Weeks run Monday–Sunday. One source for every page's "Today / This week / This month" picker.
 */
export const DATE_PRESET_OPTIONS = [
  { value: "today", label: "Today" },
  { value: "yesterday", label: "Yesterday" },
  { value: "thisWeek", label: "This Week" },
  { value: "lastWeek", label: "Last Week" },
  { value: "thisMonth", label: "This Month" },
  { value: "lastMonth", label: "Last Month" },
  { value: "thisYear", label: "This Year" },
  { value: "lastYear", label: "Last Year" },
];

export const datePresetRanges = (now = new Date()) => {
  const day = (offset) => { const d = new Date(now); d.setDate(d.getDate() + offset); return localISODate(d); };
  const monday = -((now.getDay() + 6) % 7);
  const y = now.getFullYear(), m = now.getMonth();
  return {
    today:     { from: day(0), to: day(0) },
    yesterday: { from: day(-1), to: day(-1) },
    thisWeek:  { from: day(monday), to: day(monday + 6) },
    lastWeek:  { from: day(monday - 7), to: day(monday - 1) },
    thisMonth: { from: localISODate(new Date(y, m, 1)), to: day(0) },
    lastMonth: { from: localISODate(new Date(y, m - 1, 1)), to: localISODate(new Date(y, m, 0)) },
    thisYear:  { from: `${y}-01-01`, to: day(0) },
    lastYear:  { from: `${y - 1}-01-01`, to: `${y - 1}-12-31` },
  };
};

/** Which preset (if any) a from/to pair matches — for showing the active quick pick. */
export const matchDatePreset = (from, to, ranges = datePresetRanges()) =>
  Object.keys(ranges).find((k) => ranges[k].from === from && ranges[k].to === to) || "";
