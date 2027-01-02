// The till's server calls (same endpoints as the web's services/inventoryApi.js). Picker-type lists
// (categories, payment methods, cash-in/out accounts) go through memory.remember like services/lookups.ts.
import api from './api';
import { forget, remember } from './memory';
import { onSettingsStale } from '../utils/settingsSync';
import {
  listOf, methodsFrom, unwrap,
  type CreditCustomerHit, type MpesaPrompt, type PayMethod, type PosProduct, type PosSession, type PosSettings, type SaleDoc, type Till, type XRead, type EtimsInfo,
} from '../utils/pos';

type Body = Record<string, unknown>;

// Payment methods and the cash-in/out accounts are set up on the web: read again when they may have changed.
onSettingsStale('paymentMethods', () => { ['pos-payment-methods', 'pos-till-accounts:cash_in', 'pos-till-accounts:cash_out'].forEach(forget); });

export const posApi = {
  listTills: async (): Promise<Till[]> => listOf<Till>((await api.get('/inventory/tills', { params: { active: true, mine: '1' } })).data),
  activeSession: async (till: string): Promise<PosSession | null> =>
    unwrap<PosSession | null>((await api.get('/pos/sessions/active', { params: { till } })).data) || null,
  openSession: async (till: string, openingFloat: number): Promise<PosSession> =>
    unwrap<PosSession>((await api.post('/pos/sessions', { till, openingFloat })).data),
  closeSession: async (id: string, body: Body) => unwrap<PosSession>((await api.post(`/pos/sessions/${id}/close`, body)).data),
  cashIn: async (id: string, body: Body) => unwrap((await api.post(`/pos/sessions/${id}/cash-in`, body)).data),
  cashOut: async (id: string, body: Body) => unwrap((await api.post(`/pos/sessions/${id}/cash-out`, body)).data),
  xRead: async (id: string): Promise<XRead> => unwrap<XRead>((await api.get(`/pos/sessions/${id}/x-read`)).data),
  openSessions: async (): Promise<PosSession[]> => listOf<PosSession>((await api.get('/pos/sessions', { params: { status: 'open', limit: 100 } })).data),

  settings: async (): Promise<PosSettings> => unwrap<PosSettings>((await api.get('/inventory/pos-settings')).data) || {},
  categories: () => remember('pos-categories', async () =>
    listOf<{ _id: string; name: string }>((await api.get('/inventory/categories', { params: { active: true } })).data)),
  paymentMethods: () => remember<PayMethod[]>('pos-payment-methods', async () =>
    methodsFrom(listOf((await api.get('/inventory/payment-methods', { params: { active: true } })).data))),
  tillAccounts: (type: 'cash_in' | 'cash_out') => remember(`pos-till-accounts:${type}`, async () =>
    listOf<{ _id: string; code: string; name: string }>((await api.get('/pos/sessions/movement-accounts', { params: { type } })).data)),

  products: async (params: Body, signal?: AbortSignal): Promise<PosProduct[]> =>
    listOf<PosProduct>((await api.get('/inventory/products', { params, signal })).data),
  lookup: async (q: string): Promise<PosProduct | null> => {
    try { return unwrap<PosProduct>((await api.get('/inventory/products/lookup', { params: { q, pos: '1' } })).data) || null; }
    catch (e: any) { if (e?.response?.status === 404) return null; throw e; }
  },

  /** serial-tracked product: the units on the shelf at the till's branch, oldest first, with IMEI 2 of each
   *  dual-SIM phone (seconds: { IMEI1: IMEI2 }) so a phone is found by either number */
  serialsInStock: async (product: string, location: string, signal?: AbortSignal): Promise<{ list: string[]; seconds: Record<string, string> | null }> => {
    const { data } = await api.get('/pos/sales/serials', { params: { product, location }, signal });
    return { list: listOf<string>(data), seconds: data?.seconds ?? null };
  },
  /** a scanned serial / IMEI: which product it is, when it is on the shelf here (null when not) */
  serialLookup: async (serial: string, location: string): Promise<{ serial: string; product: PosProduct } | null> => {
    try { return unwrap<{ serial: string; product: PosProduct }>((await api.get('/pos/sales/serials', { params: { serial, location } })).data) || null; }
    catch (e: any) { if (e?.response?.status === 404) return null; throw e; }
  },

  /** credit customers already known, by name or phone (at least 2 characters), with what each owes */
  lookupCreditCustomers: async (q: string, signal?: AbortSignal): Promise<CreditCustomerHit[]> =>
    listOf<CreditCustomerHit>((await api.get('/inventory/credit-customers/lookup', { params: { q }, signal })).data),
  createSale: async (body: Body): Promise<SaleDoc> => unwrap<SaleDoc>((await api.post('/pos/sales', body)).data),
  getSale: async (id: string): Promise<SaleDoc> => unwrap<SaleDoc>((await api.get(`/pos/sales/${id}`)).data),
  listSales: async (params: Body): Promise<SaleDoc[]> => listOf<SaleDoc>((await api.get('/pos/sales', { params })).data),
  voidSale: async (id: string, body: Body): Promise<SaleDoc> => unwrap<SaleDoc>((await api.post(`/pos/sales/${id}/void`, body)).data),
  smsReceipt: async (id: string, body: Body) =>
    unwrap<{ phone?: string; sentAt?: string }>((await api.post(`/pos/sales/${id}/sms`, body)).data) || {},
  saleEtims: async (id: string) => unwrap<{ etims?: EtimsInfo; qrSvg?: string }>((await api.get(`/pos/sales/${id}/etims`)).data),
  createReturn: async (body: Body) => unwrap<{ returnNumber?: string }>((await api.post('/pos/returns', body)).data),

  /** M-Pesa prompt (STK push) from the till; the PIN cashier's token rides along like the sale's */
  sendMpesaPrompt: async (body: Body): Promise<MpesaPrompt> => unwrap<MpesaPrompt>((await api.post('/pos/mpesa', body)).data),
  getMpesaPrompt: async (id: string, cashierToken?: string): Promise<MpesaPrompt> =>
    unwrap<MpesaPrompt>((await api.get(`/pos/mpesa/${id}`, { headers: cashierToken ? { 'x-pos-cashier': cashierToken } : undefined })).data),
  unclaimedMpesa: async (location: string, cashierToken?: string): Promise<MpesaPrompt[]> =>
    listOf<MpesaPrompt>((await api.get('/pos/mpesa/unclaimed', { params: { location }, headers: cashierToken ? { 'x-pos-cashier': cashierToken } : undefined })).data),

  verifyPin: async (body: { pin: string; purpose: 'cashier' | 'approve'; action?: string }) =>
    unwrap<{ token: string; userId?: string; name?: string; expiresIn?: number }>((await api.post('/pos/pins/verify', body)).data),
};
