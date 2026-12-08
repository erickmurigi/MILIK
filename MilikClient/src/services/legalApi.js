// Milik Legal endpoints (/api/legal/*).
import { adminRequests } from '../utils/requestMethods';
import { unwrapData } from './clientsBillingApi';

export { unwrapData, apiError } from './clientsBillingApi';

export const legalSettingsApi = {
  get: () => adminRequests.get('/legal/settings'),
  update: (data) => adminRequests.put('/legal/settings', data),
};

export const mattersApi = {
  // usePagedList shape: { data, total, pages }
  page: async (params, { signal } = {}) => {
    const { business, ...query } = params; // business only keys the cache
    const res = unwrapData(await adminRequests.get('/legal/matters', { params: query, signal }));
    return { data: res?.rows || [], total: res?.total || 0, pages: res?.pages || 1 };
  },
  get: (id) => adminRequests.get(`/legal/matters/${id}`),
  open: (data) => adminRequests.post('/legal/matters', data),
  update: (id, data) => adminRequests.put(`/legal/matters/${id}`, data),
  moveFile: (id, data) => adminRequests.patch(`/legal/matters/${id}/file-location`, data),
  close: (id, notes) => adminRequests.post(`/legal/matters/${id}/close`, { notes }),
  reopen: (id) => adminRequests.post(`/legal/matters/${id}/reopen`),
  remove: (id) => adminRequests.delete(`/legal/matters/${id}`),
  people: () => adminRequests.get('/legal/matters/people'),
};

export const conflictsApi = {
  page: async (params, { signal } = {}) => {
    const { business, ...query } = params;
    const res = unwrapData(await adminRequests.get('/legal/conflicts', { params: query, signal }));
    return { data: res?.rows || [], total: res?.total || 0, pages: res?.pages || 1 };
  },
  get: (id) => adminRequests.get(`/legal/conflicts/${id}`),
  run: (data) => adminRequests.post('/legal/conflicts', data),
  override: (id, reason) => adminRequests.post(`/legal/conflicts/${id}/override`, { reason }),
};
