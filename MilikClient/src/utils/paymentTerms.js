// Mirror of MilikApi/modules/clients/services/clientPaymentTerms.js — keep the two in step.
// Resolution: contract (if set) -> client (if set) -> company default -> 30 days net.
export const PAYMENT_TERM_OPTIONS = [
  { value: 'net', label: 'Days after invoice date' },
  { value: 'eom', label: 'Days after end of invoice month' },
  { value: 'day_next_month', label: 'Day of the following month' },
  { value: 'day_this_month', label: 'Day of the invoice month' },
];
export const isDayTermType = (type) => type === 'day_next_month' || type === 'day_this_month';

const termsOf = (days, type) => (days === null || days === undefined || days === ''
  ? null
  : { days: Number(days), type: PAYMENT_TERM_OPTIONS.some((o) => o.value === type) ? type : 'net' });

export const resolvePaymentTerms = ({ contract = null, client = null, settings = null } = {}) =>
  (contract && termsOf(contract.paymentTermsDays, contract.paymentTermsType) && { ...termsOf(contract.paymentTermsDays, contract.paymentTermsType), source: 'contract' })
  || (client && termsOf(client.terms?.paymentTermsDays, client.terms?.paymentTermsType) && { ...termsOf(client.terms?.paymentTermsDays, client.terms?.paymentTermsType), source: 'client' })
  || (settings && termsOf(settings.defaultPaymentTermsDays, settings.defaultPaymentTermsType) && { ...termsOf(settings.defaultPaymentTermsDays, settings.defaultPaymentTermsType), source: 'company' })
  || { days: 30, type: 'net', source: 'fallback' };

const pad = (n) => String(n).padStart(2, '0');
const dayInMonth = (y, m, day) => {
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(day, last)));
};
// issueIso "YYYY-MM-DD" -> due "YYYY-MM-DD"
export const computeDueDateIso = (issueIso, terms) => {
  if (!issueIso) return '';
  const [y, m, d] = issueIso.split('-').map(Number);
  const issue = new Date(Date.UTC(y, m - 1, d));
  const days = Number(terms?.days ?? 30);
  let due;
  switch (terms?.type) {
    case 'eom': due = new Date(Date.UTC(y, m, days)); break;
    case 'day_next_month': due = dayInMonth(y, m, days); break;
    case 'day_this_month': due = dayInMonth(y, m - 1, days); if (due < issue) due = dayInMonth(y, m, days); break;
    default: due = new Date(issue.getTime() + days * 86400000);
  }
  return `${due.getUTCFullYear()}-${pad(due.getUTCMonth() + 1)}-${pad(due.getUTCDate())}`;
};

const ordinal = (n) => {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
};
export const describePaymentTerms = (terms) => {
  if (!terms) return '';
  const n = Number(terms.days);
  switch (terms.type) {
    case 'eom': return n ? `${n} days after end of month` : 'End of month';
    case 'day_next_month': return `${ordinal(n)} of the following month`;
    case 'day_this_month': return `${ordinal(n)} of the month`;
    default: return n ? `${n} days` : 'Due on receipt';
  }
};
