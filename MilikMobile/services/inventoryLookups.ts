// Picker choices for the Inventory back-office screens, cached the same way as services/lookups.ts (shared `remember`,
// five minutes, one request for screens asking together). A screen that adds or changes one of these calls
// `refreshInvChoices(kind)` after saving, so the next picker shows the new record instead of a five-minute-old list.
import api from './api';
import { remember } from './memory';
import { onSettingsStale } from '../utils/settingsSync';
import type { InvCategory, InvLocation, Product, SerialHistory, SerialUnit, Supplier } from '../utils/inventory';

type Kind = 'locations' | 'categories' | 'suppliers' | 'products' | 'pos-settings';
const gen: Record<Kind, number> = { locations: 0, categories: 0, suppliers: 0, products: 0, 'pos-settings': 0 };

const rowsOf = <T,>(data: any): T[] => {
  const rows = Array.isArray(data) ? data : data?.data;
  return Array.isArray(rows) ? rows : [];
};

const key = (k: Kind) => `inv-${k}:${gen[k]}`;

/** Forget one kind of choices (after a create / edit), so the next picker reloads it. */
export const refreshInvChoices = (...kinds: Kind[]) => { kinds.forEach((k) => { gen[k] += 1; }); };

// POS settings change on the web: the shared settings signal drops this copy.
onSettingsStale('inventoryPos', () => refreshInvChoices('pos-settings'));

/** Active locations (branches, stores, counters). */
export const getInvLocations = () => remember(key('locations'), async () =>
  rowsOf<InvLocation>((await api.get('/inventory/locations', { params: { active: 'true', limit: 500 } })).data));

export const getInvCategories = () => remember(key('categories'), async () =>
  rowsOf<InvCategory>((await api.get('/inventory/categories', { params: { active: 'true', limit: 500 } })).data));

/** Active suppliers, full records (terms and delivery time fill a new order's dates). */
export const getInvSuppliers = () => remember(key('suppliers'), async () =>
  rowsOf<Supplier>((await api.get('/inventory/suppliers', { params: { active: 'true', limit: 1000 } })).data));

/** Active products (all of them, as the web pickers load). */
export const getInvProducts = () => remember(key('products'), async () =>
  rowsOf<Product>((await api.get('/inventory/products', { params: { active: 'true', limit: 1000 } })).data));

export type PosPricing = { defaultMarkupPercent: number; pricesIncludeVat: boolean };

/** The two POS settings the product form needs. Without the right to read them, the form works with the defaults. */
export const getPosPricing = () => remember(key('pos-settings'), async (): Promise<PosPricing> => {
  try {
    const d = (await api.get('/inventory/pos-settings')).data?.data ?? {};
    return { defaultMarkupPercent: Number(d.defaultMarkupPercent || 0), pricesIncludeVat: Boolean(d.pricesIncludeVat) };
  } catch {
    return { defaultMarkupPercent: 0, pricesIncludeVat: false };
  }
});

// ─── Serial numbers (not cached: units move with every sale and delivery) ──────

/** The serials of a product on the shelf at a location, oldest first (pickers for transfers, write-offs, counts),
 *  with IMEI 2 of each dual-SIM phone (seconds: { IMEI1: IMEI2 }) so a phone is found by either number. */
export const getSerialsInStock = async (product: string, location: string): Promise<SerialsOnShelf> => {
  const { data } = await api.get('/inventory/stock-movements/serials/in-stock', { params: { product, location } });
  return { list: rowsOf<string>(data), seconds: data?.seconds ?? null };
};
export type SerialsOnShelf = { list: string[]; seconds: Record<string, string> | null };

/** Units about to come in, checked before posting: problem blocks, warning is worth a look. */
export type SerialCheck = { input: string; serial: string; serial2: string; problem: string; warning: string };
export const checkSerials = async (product: string, serials: string[], signal?: AbortSignal): Promise<SerialCheck[]> => {
  const { data } = await api.post('/inventory/stock-movements/serials/check', { product, serials }, { signal });
  return (data?.data?.results ?? []) as SerialCheck[];
};

/** Adds (or corrects) IMEI 2 of a dual-SIM phone already on record. */
export const setSecondImei = async (product: string, serial: string, serial2: string) =>
  (await api.patch('/inventory/stock-movements/serials/second', { product, serial, serial2 })).data;

/** Serial Numbers list: search any unit (part of the serial), filter by status. */
export const listSerials = async (params: { search?: string; status?: string; product?: string; location?: string; page?: number; limit?: number }) => {
  const { data } = await api.get('/inventory/stock-movements/serials', { params });
  return { rows: rowsOf<SerialUnit>(data), total: Number(data?.total) || 0, pages: Number(data?.pages) || 0 };
};

/** One serial's story: every unit with it, each move newest first, and the sale (receipt + customer). */
export const getSerialHistory = async (serial: string): Promise<SerialHistory[]> =>
  rowsOf<SerialHistory>((await api.get('/inventory/stock-movements/serials/history', { params: { serial } })).data);
