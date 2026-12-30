// The company's settings (Operational Settings on the web), fetched once per company and reused for
// five minutes. Screens and hooks that need a setting share this one request.
import api from '../services/api';
import { onSettingsStale } from './settingsSync';

export type CompanySettings = Record<string, any>;

const TTL = 5 * 60_000;
const cache = new Map<string, { at: number; data: CompanySettings }>();
const inflight = new Map<string, Promise<CompanySettings | null>>();
// Changed on the web: utils/settingsSync.ts drops this copy when the company settings should be read again.
onSettingsStale('companySettings', () => cache.clear());

/** Never rejects: null when the settings could not be read (no access, offline). */
export function loadCompanySettings(companyId: string): Promise<CompanySettings | null> {
  if (!companyId) return Promise.resolve(null);
  const hit = cache.get(companyId);
  if (hit && Date.now() - hit.at < TTL) return Promise.resolve(hit.data);
  const pending = inflight.get(companyId);
  if (pending) return pending;
  const p = api.get(`/company-settings/${companyId}`)
    .then(({ data }) => {
      const s: CompanySettings = data?.data ?? data ?? {};
      cache.set(companyId, { at: Date.now(), data: s });
      return s;
    })
    .catch(() => null)
    .finally(() => { inflight.delete(companyId); });
  inflight.set(companyId, p);
  return p;
}
