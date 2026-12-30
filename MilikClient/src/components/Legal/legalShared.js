// Milik Legal shared helpers (no components): name keys, option lists, labels, staff and settings lookups.
import { useEffect, useState } from 'react';
import { legalSettingsApi, mattersApi, unwrapData } from '../../services/legalApi';
import { onSettingsChanged } from '../../utils/settingsSync';

// The same order-free key the server uses to prove a name was searched (services/nameMatch.js nameKey).
const STOP = new Set(['mr', 'mrs', 'ms', 'miss', 'dr', 'prof', 'hon', 'eng', 'rev', 'sir', 'madam', 'mama', 'mzee', 'the', 'and', 'of', 't/a', 'ta',
  'ltd', 'limited', 'plc', 'inc', 'llp', 'llc', 'co', 'company', 'corp', 'corporation', 'group', 'holdings', 'kenya', 'ke']);
export const nameKey = (name = '') => [...new Set(String(name).normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/&/g, ' ').replace(/[^a-z0-9]+/g, ' ').split(' ').filter((w) => w && !STOP.has(w)))].sort().join(' ');

export const SIDE_OPTIONS = [
  { value: 'ours', label: "Our client's side" },
  { value: 'opposing', label: 'Other side' },
  { value: 'neutral', label: 'Neutral / other' },
];
export const SIDE_LABEL = { ours: 'Our side', opposing: 'Other side', neutral: 'Neutral' };

export const ROLE_OPTIONS = [
  'plaintiff', 'defendant', 'applicant', 'respondent', 'petitioner', 'appellant', 'interested_party', 'opposing_counsel',
  'vendor', 'purchaser', 'chargor', 'chargee', 'beneficiary', 'deceased', 'other',
].map((value) => ({ value, label: value.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()) }));
export const roleLabel = (role) => ROLE_OPTIONS.find((r) => r.value === role)?.label || 'Party';

export const FEE_OPTIONS = [
  { value: 'hourly', label: 'Hourly' },
  { value: 'fixed', label: 'Fixed fee' },
  { value: 'scale', label: 'Remuneration Order scale' },
  { value: 'retainer', label: 'Retainer' },
  { value: 'mixed', label: 'Mixed' },
];

export const MATTER_STATUS_OPTIONS = [
  { value: 'active', label: 'Open & on hold' },
  { value: 'open', label: 'Open' },
  { value: 'on_hold', label: 'On hold' },
  { value: 'closed', label: 'Closed' },
  { value: 'all', label: 'All matters' },
];

export const checkPillStatus = (check) => (check?.cleared && check?.status !== 'clear' ? 'overridden' : check?.status);

export const personName = (u) => (u ? [u.otherNames, u.surname].filter(Boolean).join(' ') || u.email || u.name || '' : '');

// Module-level caches: the staff list and settings rarely change during a session.
let peopleCache = null;
let settingsCache = null;
// Settings save passes the saved copy so the next screen opened uses it without a request.
export const invalidateLegalSettingsCache = (fresh = null) => { settingsCache = fresh; };
onSettingsChanged("legal", () => { settingsCache = null; });

export const useLegalPeople = () => {
  const [people, setPeople] = useState(() => peopleCache || []);
  useEffect(() => {
    if (peopleCache) return undefined;
    let alive = true;
    mattersApi.people().then((res) => {
      peopleCache = unwrapData(res) || [];
      if (alive) setPeople(peopleCache);
    }).catch(() => {});
    return () => { alive = false; };
  }, []);
  return people;
};

export const useLegalSettings = () => {
  const [settings, setSettings] = useState(settingsCache);
  useEffect(() => {
    if (settingsCache) return undefined;
    let alive = true;
    legalSettingsApi.get().then((res) => {
      settingsCache = unwrapData(res);
      if (alive) setSettings(settingsCache);
    }).catch(() => {});
    return () => { alive = false; };
  }, []);
  return settings;
};
