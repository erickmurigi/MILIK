// The figures on the Home screen. The last ones are kept on the phone so Home opens with something to
// read while fresh ones load; they belong to one user and company and are removed on sign-out.
import AsyncStorage from '@react-native-async-storage/async-storage';
import api from './api';
import { scope } from './memory';
import { store } from '../redux/store';
import { STORAGE_KEYS } from '../constants';
import { todayISO } from '../utils/pmsFormat';
import { pendingPayments } from './collections';

/** A figure is undefined when this user may not see it or it hasn't loaded yet. */
export type HomeFigures = {
  pms?:        { collected?: number; arrears?: number; occupancy?: number; overdue?: number; repairs?: number };
  pmsMpesa?:   { unmatched?: number };
  wash?:       { date: string; revenue?: number; jobs?: number };
  washMpesa?:  { unmatched?: number };
  sales?:      { listings?: number; deals?: number; followUps?: number };
};
export type HomeSnapshot = { scope: string; at: number; figures: HomeFigures };

const num = (v: unknown): number | undefined => (v == null || !Number.isFinite(Number(v)) ? undefined : Number(v));

type Part = keyof HomeFigures;
// [figures, module they belong to, how to load them]
const PARTS: [Part, string, () => Promise<any>][] = [
  ['pms', 'propertyManagement', async () => {
    const { data } = await api.get('/dashboard/summary');
    return {
      collected: num(data?.collectedThisMonth), arrears: num(data?.outstandingArrears), occupancy: num(data?.occupancyRate),
      overdue: num(data?.overdueInvoiceCount), repairs: num(data?.pendingMaintenance),
    };
  }],
  ['pmsMpesa', 'propertyManagement', async () => {
    // every channel the company uses (M-Pesa, Co-op, KCB), not only M-Pesa
    return { unmatched: num(await pendingPayments()) };
  }],
  ['wash', 'carwash', async () => {
    const date = todayISO();
    const { data } = await api.get('/carwash/reports/daily-summary', { params: { date } });
    const day = data?.data ?? data;
    return { date, revenue: num(day?.totalRevenue), jobs: num(day?.jobsCount) };
  }],
  ['washMpesa', 'carwash', async () => {
    const { data } = await api.get('/carwash/mpesa/notifications', { params: { status: 'unmatched', limit: 1 } });
    const rows: { _id: string; count: number }[] = data?.data?.summary ?? [];
    return { unmatched: num(rows.find((r) => r._id === 'unmatched')?.count ?? 0) };
  }],
  ['sales', 'propertySale', async () => {
    const { data } = await api.get('/sale/reports/dashboard');
    return { listings: num(data?.listings?.available), deals: num(data?.deals?.active), followUps: num(data?.leads?.overdue) };
  }],
];

let latest: HomeSnapshot | null = null;

const usable = (snapshot: HomeSnapshot | null): HomeSnapshot | null => {
  if (!snapshot?.figures || snapshot.scope !== scope()) return null;
  // Yesterday's takings must not be read as today's, nor last month's collections as this month's.
  const { wash, pms, ...rest } = snapshot.figures;
  const sameMonth = new Date(snapshot.at).getMonth() === new Date().getMonth();
  return {
    ...snapshot,
    figures: {
      ...rest,
      ...(pms ? { pms: sameMonth ? pms : { ...pms, collected: undefined } } : {}),
      ...(wash?.date === todayISO() ? { wash } : {}),
    },
  };
};

/** At launch, with what was saved on the phone. */
export const recallHomeFigures = (saved: HomeSnapshot | null) => { latest = usable(saved); };
export const lastHomeFigures = (): HomeSnapshot | null => usable(latest);

/**
 * Loads each part on its own and reports after every one. A part the server refuses is dropped; one
 * that fails because of the network keeps its last figures. Resolves false if nothing could be refreshed.
 */
export const loadHomeFigures = async (modules: string[], onChange: (snapshot: HomeSnapshot) => void): Promise<boolean> => {
  const account = scope();
  const before = lastHomeFigures();
  const parts = PARTS.filter(([, module]) => modules.includes(module));
  const figures: HomeFigures = {};
  // only what still belongs to this company's modules
  parts.forEach(([part]) => { if (before?.figures[part]) (figures as any)[part] = before.figures[part]; });

  let reached = parts.length === 0;
  await Promise.all(parts.map(async ([part, , load]) => {
    try {
      (figures as any)[part] = await load();
    } catch (err: any) {
      if (!err?.response || err.response.status >= 500) return;
      delete figures[part];
    }
    reached = true;
    if (scope() !== account) return; // signed out or switched company meanwhile
    latest = { scope: account, at: Date.now(), figures: { ...figures } };
    onChange(latest);
  }));

  if (latest && reached && scope() === account && store.getState().auth.token) {
    await AsyncStorage.setItem(STORAGE_KEYS.HOME_FIGURES, JSON.stringify(latest)).catch(() => {});
  }
  return reached;
};
