import { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, RefreshControl } from 'react-native';
import api from '../../../services/api';
import MilikLoader from '../../../components/ui/MilikLoader';
import { ErrorBanner } from '../../../components/ui/PmsStates';
import {
  Screen, Section, SearchBar, StatStrip, StatusPill, ListRow, RowSeparator, ErrorState, theme,
} from '../../../components/milik';
import type { Tone } from '../../../components/milik';
import { useSaleSettings } from '../../../hooks/useSaleSettings';
import { fmtKES } from '../../../utils/pmsFormat';
import { humanize, saleError } from '../../../utils/sales';

// Confirmed directly from MilikApi/modules/propertySale/controllers/agentsController.js.
type MyScope = { agent: { _id: string; fullName: string; agentNumber?: string; agentType?: string; status?: string } | null; ownRecordsOnly: boolean };
type AgentRow = { _id: string; agentNumber?: string; fullName: string; email?: string; phone?: string; status: string; commissionType?: string; commissionRate?: number; dealCount?: number };
// Confirmed directly from reportsController.js#getAgentsPerformance — no agent name on this row, join by agentId.
type PerfRow = { agentId: string; totalDeals: number; closedDeals: number; activeDeals: number; totalRevenue: number; commPaid: number; commPending: number; closeRate: number };

const AGENT_STATUS_STYLE: Record<string, { tone: Tone; label: string }> = {
  active:   { tone: 'success', label: 'Active' },
  inactive: { tone: 'neutral', label: 'Inactive' },
};

export default function AgentsScreen() {
  const { terms: T } = useSaleSettings();

  const [loading,    setLoading]    = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error,      setError]      = useState<string | null>(null);
  const [scope,      setScope]      = useState<MyScope | null>(null);
  const [roster,     setRoster]     = useState<AgentRow[]>([]);
  const [perf,       setPerf]       = useState<PerfRow[]>([]);
  const [query,      setQuery]      = useState('');
  const reqRef = useRef(0);
  const termRef = useRef(T);
  termRef.current = T;

  const load = useCallback(async (mode: 'initial' | 'refresh') => {
    const id = ++reqRef.current;
    if (mode === 'initial') setLoading(true);
    if (mode === 'refresh') setRefreshing(true);

    const meRes = await api.get('/sale/agents/me').catch((err) => { throw err; });
    if (id !== reqRef.current) return;
    const myScope: MyScope = meRes.data;
    setScope(myScope);

    const calls: Promise<any>[] = [
      api.get('/sale/reports/agents-performance'),
    ];
    if (!myScope.ownRecordsOnly) calls.push(api.get('/sale/agents', { params: { limit: 200 } }));

    const results = await Promise.allSettled(calls);
    if (id !== reqRef.current) return;

    const [perfRes, rosterRes] = results;
    setPerf(perfRes.status === 'fulfilled' && Array.isArray(perfRes.value.data?.agents) ? perfRes.value.data.agents : []);
    if (!myScope.ownRecordsOnly) {
      setRoster(rosterRes && rosterRes.status === 'fulfilled' && Array.isArray(rosterRes.value.data?.data) ? rosterRes.value.data.data : []);
    }
    setError(null);
    setLoading(false);
    setRefreshing(false);
  }, []);

  // load() throws when /agents/me fails; every caller goes through run() so a failed retry or
  // pull-to-refresh clears its spinner and shows the error instead of leaving an unhandled rejection.
  const run = useCallback((mode: 'initial' | 'refresh') => {
    load(mode).catch((err) => {
      setError(saleError(err, `Could not load ${termRef.current.saleAgents.toLowerCase()}.`));
      setLoading(false);
      setRefreshing(false);
    });
  }, [load]);

  useEffect(() => { run('initial'); }, [run]);

  if (loading) return <MilikLoader fullscreen />;
  if (error && !scope) {
    return <Screen><ErrorState message={error} onRetry={() => run('initial')} /></Screen>;
  }

  const perfById = new Map(perf.map(p => [p.agentId, p]));
  const q = query.trim().toLowerCase();
  const filteredRoster = q
    ? roster.filter(a => a.fullName.toLowerCase().includes(q) || (a.agentNumber || '').toLowerCase().includes(q))
    : roster;
  const me = scope?.agent;
  const meStatus = me ? AGENT_STATUS_STYLE[me.status || 'active'] : undefined;
  const meP = me ? perfById.get(me._id) : undefined;

  return (
    <Screen>
      <ScrollView
        contentContainerStyle={styles.scroll}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => run('refresh')} tintColor={theme.color.primary} />}
      >
        {error ? <View style={{ marginHorizontal: -space.lg }}><ErrorBanner message={error} onRetry={() => run('initial')} /></View> : null}

        {me ? (
          <Section title={`My ${T.saleAgent.toLowerCase()} profile`} right={meStatus ? <StatusPill label={meStatus.label} tone={meStatus.tone} /> : undefined}>
            <View style={styles.body}>
              <Text style={styles.name}>{me.fullName}</Text>
              <Text style={styles.sub}>{[me.agentNumber, me.agentType ? humanize(me.agentType) : null].filter(Boolean).join(' · ') || '—'}</Text>
              <StatStrip items={[
                { label: T.saleDeals, value: String(meP?.totalDeals ?? 0) },
                { label: 'Close rate', value: `${meP?.closeRate ?? 0}%` },
                { label: 'Revenue', value: fmtKES(meP?.totalRevenue) },
                { label: 'Comm. pending', value: fmtKES(meP?.commPending), tone: (meP?.commPending ?? 0) > 0 ? 'warning' : undefined },
              ]} />
            </View>
          </Section>
        ) : null}

        {scope?.ownRecordsOnly ? null : (
          <>
            <SearchBar value={query} onChangeText={setQuery} placeholder={`Search ${T.saleAgents.toLowerCase()}`} />
            <Section title={T.saleAgents} right={<Text style={styles.count}>{roster.length}</Text>} padded={false}>
              {filteredRoster.length === 0 ? (
                <Text style={styles.empty}>No {T.saleAgents.toLowerCase()} {q ? 'match your search' : 'yet'}.</Text>
              ) : filteredRoster.map((a, i) => {
                const p = perfById.get(a._id);
                const st = AGENT_STATUS_STYLE[a.status] ?? AGENT_STATUS_STYLE.active;
                const rate = a.commissionType === 'flat' ? `KES ${a.commissionRate ?? 0} flat` : `${a.commissionRate ?? 0}%`;
                return (
                  <View key={a._id}>
                    {i > 0 ? <RowSeparator /> : null}
                    <ListRow
                      overline={a.agentNumber}
                      title={a.fullName}
                      subtitle={`${rate} · ${p?.totalDeals ?? 0} ${T.saleDeals.toLowerCase()} · ${p?.closeRate ?? 0}% closed`}
                      meta={(p?.commPending ?? 0) > 0 ? `Comm. pending ${fmtKES(p?.commPending)}` : null}
                      amount={fmtKES(p?.totalRevenue)}
                      statusLabel={st.label}
                      statusTone={st.tone}
                    />
                  </View>
                );
              })}
            </Section>
          </>
        )}
      </ScrollView>
    </Screen>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  scroll: { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
  body:   { paddingVertical: space.md, gap: space.xs },
  name:   { fontSize: 15, fontWeight: '700', color: color.text },
  sub:    { fontSize: 12.5, color: color.textMuted, marginBottom: space.sm },
  count:  { fontSize: 12, color: color.textMuted, fontVariant: ['tabular-nums'] },
  empty:  { fontSize: 13, color: color.textMuted, textAlign: 'center', paddingVertical: space.lg },
});
