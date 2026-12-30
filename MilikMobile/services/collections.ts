// Money coming in from outside Milik: M-Pesa, Co-op and KCB notifications that wait to be matched to a
// tenant, and Equity payment links sent to tenants. The server treats the three notification channels
// the same way (same list, assign-tenant, ignore and restore, same auto-receipt), so one screen serves
// them all; this file holds what differs between them.
import api from './api';
import { forget, remember } from './memory';
import { store } from '../redux/store';
import { hasCompanyPermission } from '../utils/permissions';
import { onSettingsStale } from '../utils/settingsSync';

// The company's payment channels are set up on the web (company settings): read again when they may have changed.
const CHANNELS_KEY = 'collection-channels';
onSettingsStale('companySettings', () => forget(CHANNELS_KEY));

export type ChannelKey = 'mpesa' | 'coop' | 'kcb' | 'equity';

/** One notification row, whatever channel it came from. */
export type CollectionRow = {
  _id:            string;
  code:           string;
  date?:          string;
  amount:         number;
  payer:          string;
  reference:      string;
  matchingStatus: string;
  tenant?:        { _id?: string; name?: string; unit?: { unitNumber?: string } } | null;
  matchedReceipt?: { receiptNumber?: string; referenceNumber?: string } | null;
  skipReason?:    string;
};

type Channel = {
  key:      ChannelKey;
  label:    string;
  path:     string;
  /** permission resource on the server (requireCompanyPermission) */
  resource: string;
  search:   string;
  /** the status tabs this channel has (Co-op and KCB have no duplicates) */
  statuses: string[];
  toRow?:   (r: any) => CollectionRow;
};

const base = (r: any) => ({
  _id: String(r._id),
  amount: Number(r.amount || 0),
  matchingStatus: r.matchingStatus || 'unmatched',
  tenant: r.tenant ?? null,
  matchedReceipt: r.matchedReceipt ?? null,
  skipReason: r.metadata?.autoReceiptSkipReason || '',
});

export const CHANNELS: Record<ChannelKey, Channel> = {
  mpesa: {
    key: 'mpesa', label: 'M-Pesa', path: '/mpesa-collections', resource: 'mpesaCollections',
    search: 'Code, payer, phone, tenant or reference',
    statuses: ['unmatched', 'captured', 'ignored', 'duplicate'],
    toRow: (r) => ({
      ...base(r), code: r.transactionCode || r.billRefNumber || '', date: r.transactionDate,
      payer: r.payerName || r.msisdn || '', reference: r.accountReference || r.billRefNumber || '',
    }),
  },
  coop: {
    key: 'coop', label: 'Co-op', path: '/coop-collections', resource: 'coopCollections',
    search: 'Reference, tenant code or account',
    statuses: ['unmatched', 'captured', 'ignored'],
    // Co-op sends no payer name (the name it shows is the tenant's, echoed back), so none is shown
    toRow: (r) => ({
      ...base(r), code: r.transactionReferenceCode || '', date: r.transactionDate || r.paymentDate,
      payer: r.payerName || '', reference: r.documentReferenceNumber || r.tenantCode || r.accountNumber || '',
    }),
  },
  kcb: {
    key: 'kcb', label: 'KCB', path: '/kcb-collections', resource: 'kcbCollections',
    search: 'Reference, payer or tenant code',
    statuses: ['unmatched', 'captured', 'ignored'],
    toRow: (r) => ({
      ...base(r), code: r.transactionReference || '', date: r.transactionDate,
      payer: r.payerName || r.payerMobileNumber || '', reference: r.customerReference || r.tenantCode || '',
    }),
  },
  equity: {
    key: 'equity', label: 'Equity links', path: '/equity-payment-links', resource: 'equityPaymentLinks',
    search: 'Reference, tenant or phone',
    statuses: ['sent', 'paid', 'failed', 'expired', 'cancelled'],
  },
};

const ORDER: ChannelKey[] = ['mpesa', 'coop', 'kcb', 'equity'];
const NOTIFICATION_CHANNELS: ChannelKey[] = ['mpesa', 'coop', 'kcb'];

/** Pending = still waiting for a receipt: no tenant found yet, or a tenant found but not receipted. */
export const isPending = (status: string) => status === 'unmatched' || status === 'matched_tenant';

/** Counts per status from a list response: M-Pesa sends [{ _id, count }], Co-op and KCB { status: count }. */
export const statusCounts = (summary: any): Record<string, number> => {
  if (Array.isArray(summary)) return Object.fromEntries(summary.map((s: any) => [s._id, Number(s.count || 0)]));
  const out: Record<string, number> = {};
  Object.entries(summary ?? {}).forEach(([k, v]) => { if (typeof v === 'number') out[k] = v; });
  return out;
};

const enabledIn = (list: any) => Array.isArray(list) && list.some((c: any) => c?.enabled);

/**
 * The channels this company has set up and this user may see, in a fixed order. M-Pesa is kept when
 * nothing is set up, or the setup can't be read, so the screen is never empty. Asked once per five minutes.
 */
export const collectionChannels = async (): Promise<ChannelKey[]> => {
  const { user, company } = store.getState().auth;
  const companyId = String(company?._id ?? company?.id ?? '');
  const allowed = (k: ChannelKey) => hasCompanyPermission(user, company, CHANNELS[k].resource, 'view', 'propertyManagement');
  let setUp: ChannelKey[] = [];
  if (companyId) {
    try {
      const pi = await remember(CHANNELS_KEY, async () => (await api.get(`/companies/${companyId}`)).data?.company?.paymentIntegration ?? {});
      setUp = ORDER.filter((k) => enabledIn(
        k === 'mpesa' ? pi.mpesaPaybills : k === 'coop' ? pi.coopB2BConfigs : k === 'kcb' ? pi.kcbB2BConfigs : pi.equityB2BConfigs,
      ));
    } catch { /* offline or no access: M-Pesa only, as before */ }
  }
  if (!setUp.some((k) => NOTIFICATION_CHANNELS.includes(k))) setUp = ['mpesa', ...setUp];
  return setUp.filter(allowed);
};

/** Payments still to match across every channel the company uses (Home, the property dashboard). */
export const pendingPayments = async (): Promise<number> => {
  const channels = (await collectionChannels()).filter((k) => NOTIFICATION_CHANNELS.includes(k));
  const counts = await Promise.all(channels.map(async (k) => {
    const { data } = await api.get(CHANNELS[k].path, { params: { limit: 1 } });
    const c = statusCounts(data?.summary);
    return (c.unmatched ?? 0) + (c.matched_tenant ?? 0);
  }));
  return counts.reduce((a, b) => a + b, 0);
};
