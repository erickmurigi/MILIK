// Payment terms -> invoice due date. One rule set for every client invoice (billing runs, manual
// invoices, quote conversions, termination fees). Resolution: contract (if set) -> client (if set)
// -> company default (Billing Settings) -> 30 days net.
//
// Rule types (Xero-style):
//   net             N days after the invoice date
//   eom             N days after the end of the invoice month
//   day_next_month  day N of the following month
//   day_this_month  day N of the invoice month (next month if that day has passed)
import { createError } from "../../../utils/error.js";

export const PAYMENT_TERM_TYPES = ["net", "eom", "day_next_month", "day_this_month"];
export const FALLBACK_TERMS = Object.freeze({ type: "net", days: 30 });
const isDayType = (type) => type === "day_next_month" || type === "day_this_month";

// null/""/undefined days = "not set here, inherit". Throws 400 on a bad value.
export const normalizePaymentTerms = (days, type) => {
  if (days === null || days === undefined || days === "") return null;
  const t = PAYMENT_TERM_TYPES.includes(type) ? type : "net";
  const n = Number(days);
  if (!Number.isFinite(n) || !Number.isInteger(n)) throw createError(400, "Payment terms must be a whole number");
  if (isDayType(t) ? n < 1 || n > 31 : n < 0 || n > 365) {
    throw createError(400, isDayType(t) ? "Payment day must be between 1 and 31" : "Payment terms must be 0–365 days");
  }
  return { days: n, type: t };
};

const termsOf = (days, type) => (days === null || days === undefined || days === "" ? null : { days: Number(days), type: PAYMENT_TERM_TYPES.includes(type) ? type : "net" });

// { days, type, source: "contract" | "client" | "company" | "fallback" }
export const resolvePaymentTerms = ({ contract = null, client = null, settings = null } = {}) => {
  const fromContract = contract && termsOf(contract.paymentTermsDays, contract.paymentTermsType);
  if (fromContract) return { ...fromContract, source: "contract" };
  const fromClient = client && termsOf(client.terms?.paymentTermsDays, client.terms?.paymentTermsType);
  if (fromClient) return { ...fromClient, source: "client" };
  const fromCompany = settings && termsOf(settings.defaultPaymentTermsDays, settings.defaultPaymentTermsType);
  if (fromCompany) return { ...fromCompany, source: "company" };
  return { ...FALLBACK_TERMS, source: "fallback" };
};

const dayInMonthUTC = (y, m, day) => new Date(Date.UTC(y, m, Math.min(day, new Date(Date.UTC(y, m + 1, 0)).getUTCDate())));

export const computeDueDate = (issueDate, terms = FALLBACK_TERMS) => {
  const d = new Date(issueDate);
  const issue = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const y = issue.getUTCFullYear();
  const m = issue.getUTCMonth();
  const days = Number(terms?.days ?? 30);
  switch (terms?.type) {
    case "eom": return new Date(Date.UTC(y, m + 1, 0 + days));
    case "day_next_month": return dayInMonthUTC(y, m + 1, days);
    case "day_this_month": {
      const due = dayInMonthUTC(y, m, days);
      return due < issue ? dayInMonthUTC(y, m + 1, days) : due;
    }
    default: return new Date(issue.getTime() + days * 86400000);
  }
};

const ordinal = (n) => {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
};
export const describePaymentTerms = (terms) => {
  if (!terms) return "";
  const n = Number(terms.days);
  switch (terms.type) {
    case "eom": return n ? `${n} days after end of month` : "End of month";
    case "day_next_month": return `${ordinal(n)} of the following month`;
    case "day_this_month": return `${ordinal(n)} of the month`;
    default: return n ? `${n} days` : "Due on receipt";
  }
};
