// Sales agents: a read-only performance view (agents are set up on the web). Team totals, then each agent with
// their deals, value sold and commission paid / owed, sorted by value sold (or deals, commission owed, name), for
// a period (deals by deal date, commission owed by the day it was raised, commission paid by the payout date).
// Tap an agent for their deals and commissions in the same period.
// Privacy: a signed-in agent (own records only) sees just themselves; the team roster is never fetched for them,
// and the server scopes the figures to them anyway.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, FlatList } from 'react-native';
import { useRouter } from 'expo-router';
import api from '../../../../services/api';
import { listMemory, remember } from '../../../../services/memory';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { DateField } from '../../../../components/ui/DateField';
import {
  Screen, SearchBar, Segmented, StatStrip, FieldRow, ListRow, RowSeparator, EmptyState, ErrorState, Notice, listStyles, theme, longList,
} from '../../../../components/milik';
import type { Tone } from '../../../../components/milik';
import { useReloadOnFocus } from '../../../../hooks/usePmsList';
import { useSaleSettings } from '../../../../hooks/useSaleSettings';
import { fmtKES, fmtMoney, QUICK_PERIODS, periodCaption, quickPeriodRange, type QuickPeriod } from '../../../../utils/pmsFormat';
import { saleError } from '../../../../utils/sales';

// MilikApi/modules/propertySale/controllers/agentsController.js (getMyAgentScope, listAgents)
type MyScope = { agent: { _id: string; fullName: string; agentNumber?: string; agentType?: string; status?: string } | null; ownRecordsOnly: boolean };
type AgentRow = { _id: string; agentNumber?: string; fullName: string; status?: string; commissionType?: string; commissionRate?: number };
// reportsController.js#getAgentsPerformance: figures for ?dateFrom/?dateTo (all time when none), joined to the roster by agentId
type PerfRow = { agentId: string; totalDeals: number; closedDeals: number; activeDeals: number; totalRevenue: number; commPaid: number; commPending: number; closeRate: number };
type Row = AgentRow & { p: PerfRow };
type Loaded = { scope: MyScope; rows: Row[] };

type SortKey = 'value' | 'deals' | 'owed' | 'name';
const SORTS: { key: SortKey; label: string }[] = [
  { key: 'value', label: 'Value sold' }, { key: 'deals', label: 'Deals' }, { key: 'owed', label: 'Owed' }, { key: 'name', label: 'Name' },
];
const STATUS: Record<string, { tone: Tone; label: string }> = {
  active: { tone: 'success', label: 'Active' }, inactive: { tone: 'neutral', label: 'Inactive' },
};
const NO_PERF = (agentId: string): PerfRow =>
  ({ agentId, totalDeals: 0, closedDeals: 0, activeDeals: 0, totalRevenue: 0, commPaid: 0, commPending: 0, closeRate: 0 });

/** Who is asking does not change while signed in: asked once, remembered for five minutes. */
const getMyScope = () => remember('sale-agent-scope', async () => (await api.get('/sale/agents/me')).data as MyScope);

async function loadAgents(range: { from: string; to: string }): Promise<Loaded> {
  const scope = await getMyScope();
  const [perfRes, rosterRes] = await Promise.all([
    api.get('/sale/reports/agents-performance', { params: { dateFrom: range.from || undefined, dateTo: range.to || undefined } }),
    scope.ownRecordsOnly ? Promise.resolve(null) : api.get('/sale/agents', { params: { limit: 500 } }),
  ]);
  const perf: PerfRow[] = Array.isArray(perfRes.data?.agents) ? perfRes.data.agents : [];
  const byId = new Map(perf.map(p => [String(p.agentId), p]));
  let roster: AgentRow[] = Array.isArray(rosterRes?.data?.data) ? rosterRes!.data.data : [];
  if (scope.ownRecordsOnly) {
    const me = scope.agent;
    roster = me ? [{ _id: me._id, fullName: me.fullName, agentNumber: me.agentNumber, status: me.status }] : [];
  }
  return { scope, rows: roster.map(a => ({ ...a, p: byId.get(String(a._id)) ?? NO_PERF(a._id) })) };
}

export default function AgentsScreen() {
  const router = useRouter();
  const { terms: T } = useSaleSettings();
  const [period, setPeriod] = useState<QuickPeriod>('all');
  const [custom, setCustom] = useState({ from: '', to: '' });
  const range = quickPeriodRange(period, custom);
  const pickPeriod = (p: QuickPeriod) => { if (p === 'custom') setCustom(range); setPeriod(p); };
  const setDate = (k: 'from' | 'to', v: string) => { setCustom({ ...range, [k]: v }); setPeriod('custom'); };

  const memKey = listMemory.key('sale-agents', `${range.from}|${range.to}`);
  const [data, setData] = useState<Loaded | undefined>(() => listMemory.read<Loaded>(memKey));
  const [loading, setLoading] = useState(!data);
  const [refreshing, setRefreshing] = useState(!!data);
  // another period: its remembered figures (with the refresh spinner), or the loader. Never another period's figures.
  const [shownKey, setShownKey] = useState(memKey);
  if (shownKey !== memKey) {
    const r = listMemory.read<Loaded>(memKey);
    setShownKey(memKey); setData(r); setLoading(!r); setRefreshing(!!r);
  }
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<SortKey>('value');
  const reqRef = useRef(0);

  // spinners are set by the caller: nothing changes state before the request returns
  const load = useCallback(async () => {
    const id = ++reqRef.current;
    try {
      const next = await loadAgents({ from: range.from, to: range.to });
      if (id !== reqRef.current) return;
      listMemory.save(memKey, next);
      setData(next); setError(null);
    } catch (e) {
      if (id !== reqRef.current) return;
      setError(saleError(e, 'Could not load the agents.'));
    } finally {
      if (id === reqRef.current) { setLoading(false); setRefreshing(false); }
    }
  }, [memKey, range.from, range.to]);

  // started from a timer callback, so the effect itself never sets state
  useEffect(() => { const t = setTimeout(load, 0); return () => clearTimeout(t); }, [load]);
  useReloadOnFocus(load);
  const refresh = () => { setRefreshing(true); load(); };

  const own = !!data?.scope.ownRecordsOnly;
  const q = search.trim().toLowerCase();
  const rows = useMemo(() => {
    const all = (data?.rows ?? []).filter(a => !q || a.fullName.toLowerCase().includes(q) || (a.agentNumber || '').toLowerCase().includes(q));
    const by: Record<SortKey, (a: Row, b: Row) => number> = {
      value: (a, b) => b.p.totalRevenue - a.p.totalRevenue || b.p.totalDeals - a.p.totalDeals,
      deals: (a, b) => b.p.totalDeals - a.p.totalDeals || b.p.totalRevenue - a.p.totalRevenue,
      owed:  (a, b) => b.p.commPending - a.p.commPending,
      name:  (a, b) => a.fullName.localeCompare(b.fullName),
    };
    return [...all].sort((a, b) => by[sort](a, b) || a.fullName.localeCompare(b.fullName));
  }, [data, q, sort]);

  const team = useMemo(() => (data?.rows ?? []).reduce((s, a) => ({
    deals: s.deals + a.p.totalDeals, value: s.value + a.p.totalRevenue, paid: s.paid + a.p.commPaid, owed: s.owed + a.p.commPending,
  }), { deals: 0, value: 0, paid: 0, owed: 0 }), [data]);

  const renderItem = useCallback(({ item: a }: { item: Row }) => {
    const st = STATUS[a.status || 'active'] ?? STATUS.active;
    const rate = a.commissionRate == null ? null : a.commissionType === 'flat' ? `KES ${fmtMoney(a.commissionRate)} flat` : `${a.commissionRate}%`;
    return (
      <ListRow
        overline={a.agentNumber}
        title={a.fullName}
        subtitle={[`${a.p.totalDeals} ${T.saleDeals.toLowerCase()}`, `${a.p.closedDeals} closed (${a.p.closeRate}%)`, rate].filter(Boolean).join(' · ')}
        meta={`Comm. paid ${fmtKES(a.p.commPaid)}${a.p.commPending > 0 ? ` · owed ${fmtKES(a.p.commPending)}` : ''}`}
        amount={fmtKES(a.p.totalRevenue)}
        statusLabel={a.status === 'inactive' ? st.label : undefined}
        statusTone={st.tone}
        chevron
        onPress={() => router.push({ pathname: '/sales/agents/[id]', params: { id: a._id, name: a.fullName, number: a.agentNumber ?? '', period, from: range.from, to: range.to } } as any)}
      />
    );
  }, [router, T.saleDeals, period, range.from, range.to]);

  const caption = periodCaption(period, range);

  if (loading && !data) return <MilikLoader fullscreen />;
  if (!data) return <Screen><ErrorState message={error ?? 'Could not load the agents.'} onRetry={() => { setLoading(true); load(); }} /></Screen>;

  return (
    <Screen>
      <FlatList
        data={rows}
        keyExtractor={(a) => a._id}
        renderItem={renderItem}
        ItemSeparatorComponent={RowSeparator}
        contentContainerStyle={listStyles.contentNoFab}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        refreshing={refreshing}
        onRefresh={refresh}
        {...longList}
        ListHeaderComponent={
          <View style={styles.head}>
            {error ? <Notice tone="danger" text={error} /> : null}
            <Text style={styles.caption}>{own ? 'Your figures' : 'Team figures'} · {caption}</Text>
            <View style={styles.period}>
              <Segmented items={QUICK_PERIODS} value={period} onChange={pickPeriod} icon="calendar-outline" />
              {period === 'custom' ? (
                <FieldRow>
                  <View style={{ flex: 1 }}><DateField key={`f${range.from}`} label="From" value={range.from} onChange={v => setDate('from', v)} optional /></View>
                  <View style={{ flex: 1 }}><DateField key={`t${range.to}`} label="To" value={range.to} onChange={v => setDate('to', v)} optional /></View>
                </FieldRow>
              ) : null}
            </View>
            <StatStrip items={[
              { label: T.saleDeals, value: String(team.deals) },
              { label: 'Value sold', value: fmtMoney(team.value) },
              { label: 'Comm. paid', value: fmtMoney(team.paid) },
              { label: 'Comm. owed', value: fmtMoney(team.owed), tone: team.owed > 0 ? 'warning' : undefined },
            ]} />
            {!own ? (
              <>
                <SearchBar value={search} onChangeText={setSearch} placeholder={`Search ${T.saleAgents.toLowerCase()} by name or number`} />
                <Segmented items={SORTS} value={sort} onChange={setSort} icon="swap-vertical-outline" />
              </>
            ) : null}
          </View>
        }
        ListEmptyComponent={
          <EmptyState icon="people-outline" title={q ? 'No match' : `No ${T.saleAgents.toLowerCase()}`}
            message={q ? `No ${T.saleAgent.toLowerCase()} matches your search.` : own ? 'Your agent record is not linked to this login.' : undefined} />
        }
      />
    </Screen>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  head:    { paddingBottom: space.sm },
  period:  { paddingHorizontal: space.lg, paddingBottom: space.sm, gap: space.sm, backgroundColor: color.surface },
  caption: { fontSize: 12, color: color.textMuted, paddingHorizontal: space.lg, paddingVertical: space.sm, backgroundColor: color.surface },
});
