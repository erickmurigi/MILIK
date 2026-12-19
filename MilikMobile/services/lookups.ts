// The choices behind the app's pickers. Use these instead of calling the list endpoints from a screen:
// they are fetched once, reused across screens, and ask the server for picker fields only.
import api from './api';
import { remember } from './memory';

type Row = any; // each endpoint has its own shape; the screens pick the fields they show
const rowsOf = (data: any, key = 'data'): Row[] => {
  const rows = Array.isArray(data) ? data : data?.[key] ?? data?.accounts;
  return Array.isArray(rows) ? rows : [];
};

export const getPropertyChoices = () => remember('properties', async () =>
  rowsOf((await api.get('/properties', { params: { limit: 500, view: 'picker' } })).data));

export const getActivePropertyChoices = async () =>
  (await getPropertyChoices()).filter((p) => p.status === 'active');

// Light picker view: names only, no balances (GET /landlords?view=picker).
export const getLandlordChoices = () => remember('landlords', async () =>
  rowsOf((await api.get('/landlords', { params: { view: 'picker', limit: 500 } })).data));

export const getZoneChoices = () => remember('zones', async () =>
  rowsOf((await api.get('/zones', { params: { limit: 200, isActive: 'true' } })).data, 'zones'));

export const getServiceProviderChoices = () => remember('service-providers', async () =>
  rowsOf((await api.get('/service-providers', { params: { active: 'true', limit: 200 } })).data));

export const getAccountChoices = () => remember('accounts', async () =>
  rowsOf((await api.get('/chart-of-accounts', { params: { limit: 500 } })).data));

export const getAssetAccountChoices = () => remember('asset-accounts', async () =>
  rowsOf((await api.get('/chart-of-accounts', { params: { type: 'asset' } })).data));
