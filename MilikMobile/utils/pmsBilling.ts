// Invoice / receipt helpers shared by the tenant billing screens (invoices, receipts, tenants).
// Basic money / date formatting lives in ./pmsFormat.

import { todayISO } from './pmsFormat';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "05 Sep" for dense tables. */
export const fmtDayMonth = (d?: string | Date | null): string => {
  if (!d) return '—';
  const dt = d instanceof Date ? d : new Date(d);
  if (Number.isNaN(dt.getTime())) return '—';
  return `${String(dt.getDate()).padStart(2, '0')} ${MONTHS[dt.getMonth()]}`;
};

const ymd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export type Period = '1M' | '3M' | '6M' | '1Y' | 'All';

/** Period chip -> local YYYY-MM-DD range (toISOString() would shift the day for UTC+3 users). */
export const periodRange = (p: Period): { from?: string; to?: string } => {
  if (p === 'All') return {};
  const today = new Date();
  let from: Date;
  if (p === '1M') from = new Date(today.getFullYear(), today.getMonth(), 1);
  else if (p === '3M') from = new Date(today.getFullYear(), today.getMonth() - 2, 1);
  else if (p === '6M') from = new Date(today.getFullYear(), today.getMonth() - 5, 1);
  else from = new Date(today.getFullYear(), 0, 1);
  return { from: ymd(from), to: todayISO() };
};

type InvoiceLike = {
  status?: string;
  computedStatus?: string;
  outstanding?: number;
  appliedAmount?: number;
};

/**
 * Invoice status the way the web shows it: the receipt-driven computed status wins over the stored one.
 * Returns one of pending | partially_paid | paid | cancelled | reversed.
 */
export const invoiceStatusOf = (inv: InvoiceLike): string => {
  const raw = String(inv.computedStatus || inv.status || '').toLowerCase();
  if (raw === 'cancelled' || raw === 'reversed') return raw;
  if (inv.outstanding != null) {
    if (Number(inv.outstanding) <= 0.009) return 'paid';
    if (Number(inv.appliedAmount || 0) > 0.009) return 'partially_paid';
    return 'pending';
  }
  return raw === 'paid' || raw === 'partially_paid' ? raw : 'pending';
};

export const INVOICE_STATUS_LABEL: Record<string, string> = {
  pending:        'Unpaid',
  partially_paid: 'Partial',
  paid:           'Paid',
  cancelled:      'Cancelled',
  reversed:       'Reversed',
};

export const INVOICE_CATEGORY_LABEL: Record<string, string> = {
  RENT_CHARGE:         'Rent',
  UTILITY_CHARGE:      'Utility',
  DEPOSIT_CHARGE:      'Deposit',
  LATE_PENALTY_CHARGE: 'Late Penalty',
  PENALTY_CHARGE:      'Late Penalty',
  OTHER_CHARGE:        'Other Charge',
  DEBIT_NOTE:          'Debit Note',
  TAKE_ON_DEBIT:       'Take-on Balance',
};

/** A company charge type (service charge, parking...) shows its own name instead of "Other Charge". */
export const invoiceCategoryLabel = (category?: string, metadata?: { billItemKey?: string; billItemLabel?: string } | null) => {
  if (category === 'OTHER_CHARGE' && String(metadata?.billItemKey || '').startsWith('charge:') && metadata?.billItemLabel) {
    return metadata.billItemLabel;
  }
  return INVOICE_CATEGORY_LABEL[category ?? ''] ?? category ?? 'Invoice';
};

export const PAYMENT_METHOD_LABEL: Record<string, string> = {
  mobile_money:  'M-Pesa / Mobile Money',
  cash:          'Cash',
  bank_transfer: 'Bank Transfer',
  check:         'Cheque',
  credit_card:   'Card',
};

/** Extract the list from either a bare array or a { data | items } envelope. */
export const rowsOf = <T,>(payload: unknown): T[] => {
  if (Array.isArray(payload)) return payload as T[];
  const p = payload as { data?: unknown; items?: unknown } | null | undefined;
  if (Array.isArray(p?.items)) return p!.items as T[];
  if (Array.isArray(p?.data)) return p!.data as T[];
  return [];
};

type InvoiceRouteRow = {
  _id: string;
  invoiceNumber?: string;
  status?: string;
  computedStatus?: string;
  category?: string;
  amount?: number;
  adjustedAmount?: number;
  appliedAmount?: number;
  outstanding?: number;
  invoiceDate?: string;
  dueDate?: string;
  description?: string;
  tenant?: { _id?: string; name?: string } | string | null;
  tenantName?: string;
  unit?: { unitNumber?: string } | null;
  property?: { propertyName?: string; name?: string } | null;
};

/**
 * Route to an invoice's detail screen — one shape for every list that opens an invoice (PMS home,
 * invoice list, tenant profile). Carries the tenant + number so the screen can find the record
 * (debit notes included) and paint instantly from what the list already has.
 */
export const invoiceDetailRoute = (inv: InvoiceRouteRow, tenantIdOverride?: string) => {
  const tenantObj = inv.tenant && typeof inv.tenant === 'object' ? inv.tenant : null;
  const tenantId = tenantIdOverride || tenantObj?._id || (typeof inv.tenant === 'string' ? inv.tenant : '');
  const total = Number(inv.adjustedAmount ?? inv.amount ?? 0);
  return {
    pathname: '/pms/invoices/[id]' as any,
    params: {
      id:            inv._id,
      tenantId:      tenantId || '',
      invoiceNumber: inv.invoiceNumber ?? '',
      status:        invoiceStatusOf(inv),
      category:      inv.category ?? '',
      amount:        String(total),
      outstanding:   inv.outstanding != null ? String(Number(inv.outstanding)) : '',
      invoiceDate:   inv.invoiceDate ?? '',
      dueDate:       inv.dueDate ?? '',
      description:   inv.description ?? '',
      tenantName:    tenantObj?.name || inv.tenantName || '',
      unit:          inv.unit?.unitNumber ? `Unit ${inv.unit.unitNumber}` : '',
      property:      inv.property?.propertyName ?? inv.property?.name ?? '',
    },
  };
};

/** Reversed/cancelled documents are kept for the record only: never counted as owing or overdue. */
export const isVoidedStatus = (status?: string) => {
  const s = String(status || '').toLowerCase();
  return s === 'reversed' || s === 'cancelled';
};
