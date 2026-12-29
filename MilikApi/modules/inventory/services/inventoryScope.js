export {
  resolveBusinessIdOrThrow as resolveActiveBusinessId,
  currentUserId,
  parseBoolean,
  parseDateRange,
} from "../../../utils/requestContext.js";

export { escapeRegex } from "../../../utils/escapeRegex.js";
export { parsePage, parseLimit, parsePagination } from "../../../utils/pagination.js";
export { nextSequenceNumber } from "../../../utils/sequenceService.js";

// Business days run on East Africa Time (UTC+3), whatever timezone the server runs in. A plain
// new Date("2026-12-29") is UTC midnight = 03:00 in Nairobi, so late-night sales landed on the
// wrong day and a "to" date of 29th left out the whole of the 29th.
const EAT = "+03:00";
const isYmd = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ""));
/** Start of a YYYY-MM-DD business day (EAT) as a Date; any other value parsed as given. */
export const dayStart = (v) => (isYmd(v) ? new Date(`${v}T00:00:00${EAT}`) : new Date(v));
/** Start of the day AFTER a YYYY-MM-DD business day (exclusive upper bound). */
export const dayEnd = (v) => {
  if (!isYmd(v)) return new Date(v);
  const d = dayStart(v);
  return new Date(d.getTime() + 24 * 60 * 60 * 1000);
};
/** createdAt-style range from ?date= or ?from=&to= (inclusive days, EAT); null when none given. */
export const dayRangeFilter = ({ date, from, to } = {}) => {
  if (date) return { $gte: dayStart(date), $lt: dayEnd(date) };
  if (!from && !to) return null;
  const range = {};
  if (from) range.$gte = dayStart(from);
  if (to) range.$lt = dayEnd(to);
  return range;
};
