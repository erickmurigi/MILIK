// Shared in-memory cache for the "active service providers for this business" fetch used by
// both Payment Vouchers and Expense Requisition for their payee/vendor dropdowns. Mirrors
// chartOfAccountsCache.js's pattern and philosophy: cross-page REFERENCE data only, business-
// scoped (verified against the backend route — getServiceProviders filters only by query
// params, no per-user variance), so a plain module-level Map keyed by businessId is enough.
import { getServiceProviders } from "../redux/apiCalls";

const STALE_MS = 2 * 60_000;
const _cache = new Map(); // businessId -> { data, loadedAt }

export const getCachedActiveServiceProviders = async (businessId, { force = false } = {}) => {
  if (!businessId) return [];
  const bid = String(businessId);
  const cached = _cache.get(bid);
  if (!force && cached && Date.now() - cached.loadedAt < STALE_MS) {
    return cached.data;
  }
  const res = await getServiceProviders({ business: bid, active: true, limit: 200 }).catch(() => null);
  const data = Array.isArray(res?.data) ? res.data : Array.isArray(res) ? res : [];
  _cache.set(bid, { data, loadedAt: Date.now() });
  return data;
};

export const invalidateServiceProvidersCache = (businessId) => {
  if (businessId) _cache.delete(String(businessId));
  else _cache.clear();
};
