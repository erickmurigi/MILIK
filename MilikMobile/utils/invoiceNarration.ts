// Statement wording for invoices and debit / credit notes, the same as the web system:
// "Utility Charge (Water) – September 2026", "Lease Fee – DN00020".
// Mirrors MilikClient/src/utils/invoiceNarrationUtils.js — change both together.

type Breakdown = { label?: string; utilityType?: string; name?: string };

export type NarrationMeta = {
  billItemKey?: string;
  billItemLabel?: string;
  utilityType?: string;
  meterUtilityType?: string;
  statementUtilityType?: string;
  sourceTransactionType?: string;
  source?: string;
  utilityBreakdown?: Breakdown[];
} | null;

type Billable = { category?: string; metadata?: NarrationMeta };

type NoteLike = Billable & {
  noteNumber?: string;
  description?: string;
  sourceInvoiceNumber?: string;
  lines?: { description?: string }[];
};

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const clean = (v?: string | null): string => String(v || '').replace(/\s+/g, ' ').trim();
const unique = (values: (string | undefined)[]): string[] => Array.from(new Set(values.map(clean).filter(Boolean)));
const breakdownOf = (meta?: NarrationMeta): Breakdown[] =>
  (Array.isArray(meta?.utilityBreakdown) ? meta.utilityBreakdown : []);

const utilityNames = ({ metadata: m }: Billable): string[] =>
  unique([
    ...breakdownOf(m).flatMap((b) => [b?.label, b?.utilityType, b?.name]),
    m?.utilityType, m?.meterUtilityType, m?.statementUtilityType, m?.billItemLabel,
  ])
    .map((n) => n.replace(/^utility\s*[-:·]?\s*/i, ''))
    .filter((n) => n && !/^combined rent/i.test(n));

const categoryLabel = ({ category, metadata: m }: Billable): string => {
  const label = clean(m?.billItemLabel);
  if (label) return label;
  switch (String(category || '').toUpperCase()) {
    case 'RENT_CHARGE':         return 'Rent Charge';
    case 'UTILITY_CHARGE':      return 'Utility Charge';
    case 'DEPOSIT_CHARGE':      return 'Deposit Charge';
    case 'LATE_PENALTY_CHARGE': return 'Late Penalty';
    case 'OTHER_CHARGE': {
      const source = clean(m?.sourceTransactionType || m?.source).toLowerCase();
      const key = clean(m?.billItemKey).toLowerCase();
      return source === 'lease_agreement_fee' || key === 'lease_agreement_fee' || key === 'lease_fee' ? 'Lease Fee' : 'Other Charge';
    }
    default: return 'Charge';
  }
};

export const invoiceNarration = (inv: Billable, date: Date): string => {
  const category = String(inv.category || '').toUpperCase();
  let base = categoryLabel(inv);
  if (category === 'RENT_CHARGE') {
    const names = unique(breakdownOf(inv.metadata).map((b) => b?.label || b?.utilityType || b?.name));
    if (names.length) base = `Rent + ${names.join(' + ')}`;
  } else if (category === 'UTILITY_CHARGE' && !clean(inv.metadata?.billItemLabel)) {
    const names = utilityNames(inv);
    if (names.length) base = `Utility Charge (${names.join(' + ')})`;
  }
  return `${base} – ${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
};

// What a note outside the fixed categories is for: the charge it was raised as, plus what was typed.
const noteChargeName = (note: NoteLike): string => {
  const isGeneric = (text: string) => !text || /^(debit|credit)\s+note\b/i.test(text);
  const tagged = categoryLabel(note);
  const isTagged = Boolean(clean(note.metadata?.billItemLabel)) || tagged === 'Lease Fee';
  const typed = clean(note.description);
  const lineNames = unique((Array.isArray(note.lines) ? note.lines : []).map((l) => l?.description)).filter((t) => !isGeneric(t));

  const detail = isGeneric(typed) ? lineNames.join(' + ') : typed;
  if (!isTagged) return detail;
  if (!detail || tagged.toLowerCase().includes(detail.toLowerCase())) return tagged;
  if (tagged === 'Other Charge' || detail.toLowerCase().includes(tagged.toLowerCase())) return detail;
  return `${tagged} (${detail})`;
};

export const noteNarration = (note: NoteLike, isCredit: boolean): string => {
  const tail = `${note.noteNumber ? ` – ${note.noteNumber}` : ''}${note.sourceInvoiceNumber ? ` (against ${note.sourceInvoiceNumber})` : ''}`;
  switch (String(note.category || '').toUpperCase()) {
    case 'UTILITY_CHARGE': {
      const names = unique(utilityNames(note).map((u) => u.charAt(0).toUpperCase() + u.slice(1).toLowerCase()));
      return clean(`${names.slice(0, 2).join(' & ') || 'Utility'} ${isCredit ? 'Credit' : 'Charge'}${tail}`);
    }
    case 'RENT_CHARGE':         return clean(`${isCredit ? 'Rent Credit' : 'Rent Charge'}${tail}`);
    case 'DEPOSIT_CHARGE':      return clean(`${isCredit ? 'Deposit Refund' : 'Deposit Charge'}${tail}`);
    case 'LATE_PENALTY_CHARGE': return clean(`${isCredit ? 'Penalty Credit' : 'Late Penalty'}${tail}`);
  }
  const name = noteChargeName(note);
  if (!name) return clean(`${isCredit ? 'Credit Note' : 'Debit Note'}${tail}`);
  return clean(`${name}${isCredit && !/credit/i.test(name) ? ' Credit' : ''}${tail}`);
};
