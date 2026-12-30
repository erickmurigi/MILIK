// The company's own words for things (web: Operational Settings → Terminology), e.g. "Customer"
// instead of "Tenant". Same keys, defaults and plural rule as the web's hooks/useTerm.js.
import { useEffect, useSyncExternalStore } from 'react';
import { useSelector } from 'react-redux';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { RootState } from '../redux/store';
import { loadCompanySettings } from './companySettings';
import { useSettingsVersion } from './settingsSync';

export const TERM_DEFAULTS = {
  tenant: 'Tenant', tenants: 'Tenants',
  unit: 'Unit', units: 'Units',
  property: 'Property', properties: 'Properties',
  landlord: 'Landlord', landlords: 'Landlords',
  rent: 'Rent', lease: 'Lease',
  meter: 'Meter', meters: 'Meters',
  utility: 'Utility', utilities: 'Utilities',
  invoice: 'Invoice', invoices: 'Invoices',
  receipt: 'Receipt', receipts: 'Receipts',
  saleModule: 'Property Sales',
  saleListing: 'Listing', saleListings: 'Listings',
  saleProject: 'Project', saleProjects: 'Projects',
  saleUnit: 'Unit', saleUnits: 'Units',
  saleBuyer: 'Buyer', saleBuyers: 'Buyers',
  saleLead: 'Lead', saleLeads: 'Leads',
  saleOffer: 'Offer', saleOffers: 'Offers',
  saleDeal: 'Deal', saleDeals: 'Deals',
  saleAgent: 'Agent', saleAgents: 'Agents',
  saleOwner: 'Owner', saleOwners: 'Owners',
  saleOwnerStatement: 'Owner Statement', saleOwnerStatements: 'Owner Statements',
  saleAdvocate: 'Advocate', saleAdvocates: 'Advocates',
} as const;

export type TermKey = keyof typeof TERM_DEFAULTS;
export type Terms = Record<TermKey, string>;

// A renamed singular ("Vehicle") gives the regular plural ("Vehicles") when the plural was not renamed.
// Same as the web: only the Sales words follow this rule.
const PLURAL_OF: Partial<Record<TermKey, TermKey>> = {
  saleListings: 'saleListing', saleProjects: 'saleProject', saleUnits: 'saleUnit', saleBuyers: 'saleBuyer',
  saleLeads: 'saleLead', saleOffers: 'saleOffer', saleDeals: 'saleDeal', saleAgents: 'saleAgent',
  saleOwners: 'saleOwner', saleAdvocates: 'saleAdvocate', saleOwnerStatements: 'saleOwnerStatement',
};

export const resolveAllTerms = (terminology?: Record<string, unknown> | null): Terms => {
  const custom = (k: string) => {
    const v = terminology?.[k];
    return typeof v === 'string' && v.trim() ? v.trim() : '';
  };
  const out = {} as Terms;
  (Object.keys(TERM_DEFAULTS) as TermKey[]).forEach((k) => {
    const singular = PLURAL_OF[k];
    out[k] = custom(k) || (singular && custom(singular) ? `${custom(singular)}s` : TERM_DEFAULTS[k]);
  });
  return out;
};

/** "Tenant" → "tenant" for use inside a sentence. */
export const lower = (word: string) => word.toLowerCase();

/* ── One copy for the whole app, kept on the phone so renamed words show from the first screen ── */

const DEFAULT_TERMS = resolveAllTerms(null);
const storageKey = (companyId: string) => `milik_terms_${companyId}`;
let current: Terms = DEFAULT_TERMS;
let currentCompany = '';
const listeners = new Set<() => void>();
const publish = (next: Terms) => {
  if (JSON.stringify(next) === JSON.stringify(current)) return;
  current = next;
  listeners.forEach((l) => l());
};

function refreshTerms(companyId: string) {
  if (!companyId) return;
  if (companyId !== currentCompany) {
    currentCompany = companyId;
    publish(DEFAULT_TERMS);
    AsyncStorage.getItem(storageKey(companyId))
      .then((saved) => { if (saved && currentCompany === companyId) publish({ ...DEFAULT_TERMS, ...JSON.parse(saved) }); })
      .catch(() => {});
  }
  loadCompanySettings(companyId).then((s) => {
    if (!s || currentCompany !== companyId) return; // no access or offline: keep what we have
    const next = resolveAllTerms(s.terminology);
    publish(next);
    AsyncStorage.setItem(storageKey(companyId), JSON.stringify(next)).catch(() => {});
  });
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const snapshot = () => current;

/** The company's words; defaults until its settings arrive. */
export function useTerms(): Terms {
  const companyId = useSelector((s: RootState) => String(s.auth.company?._id ?? s.auth.company?.id ?? ''));
  const ver = useSettingsVersion('companySettings');
  useEffect(() => { refreshTerms(companyId); }, [companyId, ver]);
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

/** The words right now, for code outside a screen (data mapping). Screens use useTerms(). */
export const currentTerms = (): Terms => current;
