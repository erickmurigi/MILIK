// The till's server calls (same endpoints as the web's services/inventoryApi.js). Picker-type lists
// (categories, payment methods, cash-in/out accounts) go through memory.remember like services/lookups.ts.
import api from './api';
import { forget, remember } from './memory';
import { onSettingsStale } from '../utils/settingsSync';
import {
  listOf, methodsFrom, unwrap,
  type PayMethod, type PosProduct, type PosSession, type PosSettings, type SaleDoc, type Till, type XRead, type EtimsInfo,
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

  /** serial-tracked product: the units on the shelf at the till's branch, oldest first */
  serialsInStock: async (product: string, location: string, signal?: AbortSignal): Promise<string[]> =>
    listOf<string>((await api.get('/pos/sales/serials', { params: { product, location }, signal })).data),
  /** a scanned serial / IMEI: which product it is, when it is on the shelf here (null when not) */
  serialLookup: async (serial: string, location: string): Promise<{ serial: string; product: PosProduct } | null> => {
    try { return unwrap<{ serial: string; product: PosProduct }>((await api.get('/pos/sales/serials', { params: { serial, location } })).data) || null; }
    catch (e: any) { if (e?.response?.status === 404) return null; throw e; }
  },

  createSale: async (body: Body): Promise<SaleDoc> => unwrap<SaleDoc>((await api.post('/pos/sales', body)).data),
  getSale: async (id: string): Promise<SaleDoc> => unwrap<SaleDoc>((await api.get(`/pos/sales/${id}`)).data),
  listSales: async (params: Body): Promise<SaleDoc[]> => listOf<SaleDoc>((await api.get('/pos/sales', { params })).data),
  voidSale: async (id: string, body: Body): Promise<SaleDoc> => unwrap<SaleDoc>((await api.post(`/pos/sales/${id}/void`, body)).data),
  smsReceipt: async (id: string, body: Body) =>
    unwrap<{ phone?: string; sentAt?: string }>((await api.post(`/pos/sales/${id}/sms`, body)).data) || {},
  saleEtims: async (id: string) => unwrap<{ etims?: EtimsInfo; qrSvg?: string }>((await api.get(`/pos/sales/${id}/etims`)).data),
  createReturn: async (body: Body) => unwrap<{ returnNumber?: string }>((await api.post('/pos/returns', body)).data),

  verifyPin: async (body: { pin: string; purpose: 'cashier' | 'approve'; action?: string }) =>
    unwrap<{ token: string; userId?: string; name?: string; expiresIn?: number }>((await api.post('/pos/pins/verify', body)).data),
};
