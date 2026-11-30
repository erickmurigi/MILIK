import { useCallback, useEffect, useRef, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, RefreshControl, TextInput,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import api from '../../../services/api';
import MilikLoader from '../../../components/ui/MilikLoader';
import { ErrorBanner, ErrorState } from '../../../components/ui/PmsStates';
import { useSaleSettings } from '../../../hooks/useSaleSettings';
import { fmtKES } from '../../../utils/pmsFormat';
import { SBG, SC, saleError } from '../../../utils/sales';

// Confirmed directly from MilikApi/modules/propertySale/controllers/agentsController.js.
type MyScope = { agent: { _id: string; fullName: string; agentNumber?: string; agentType?: string; status?: string } | null; ownRecordsOnly: boolean };
type AgentRow = { _id: string; agentNumber?: string; fullName: string; email?: string; phone?: string; status: string; commissionType?: string; commissionRate?: number; dealCount?: number };
// Confirmed directly from reportsController.js#getAgentsPerformance — no agent name on this row, join by agentId.
type PerfRow = { agentId: string; totalDeals: number; closedDeals: number; activeDeals: number; totalRevenue: number; commPaid: number; commPending: number; closeRate: number };

const AGENT_STATUS_STYLE: Record<string, { bg: string; color: string; label: string }> = {
  active:   { bg: '#D1FAE5', color: '#065F46', label: 'Active' },
  inactive: { bg: '#F1F5F9', color: '#64748B', label: 'Inactive' },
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

  useEffect(() => {
    load('initial').catch((err) => {
      setError(saleError(err, `Could not load ${T.saleAgents.toLowerCase()}.`));
      setLoading(false);
      setRefreshing(false);
    });
  }, [load]);

  if (loading) {
    return <SafeAreaView style={styles.safe} edges={['bottom']}><MilikLoader fullscreen /></SafeAreaView>;
  }
  if (error && !scope) {
    return (
      <SafeAreaView style={styles.safe} edges={['bottom']}>
        <ErrorState message={error} onRetry={() => load('initial')} />
      </SafeAreaView>
    );
  }

  const perfById = new Map(perf.map(p => [p.agentId, p]));
  const q = query.trim().toLowerCase();
  const filteredRoster = q
    ? roster.filter(a => a.fullName.toLowerCase().includes(q) || (a.agentNumber || '').toLowerCase().includes(q))
    : roster;

  const PerfStats = ({ p }: { p?: PerfRow }) => (
    <View style={styles.perfRow}>
      <View style={styles.perfCell}><Text style={styles.perfVal}>{p?.totalDeals ?? 0}</Text><Text style={styles.perfLbl}>Deals</Text></View>
      <View style={styles.perfCell}><Text style={styles.perfVal}>{p?.closeRate ?? 0}%</Text><Text style={styles.perfLbl}>Close rate</Text></View>
      <View style={styles.perfCell}><Text style={styles.perfVal} numberOfLines={1} adjustsFontSizeToFit>{fmtKES(p?.totalRevenue)}</Text><Text style={styles.perfLbl}>Revenue</Text></View>
      <View style={styles.perfCell}><Text style={styles.perfVal} numberOfLines={1} adjustsFontSizeToFit>{fmtKES(p?.commPending)}</Text><Text style={styles.perfLbl}>Comm. pending</Text></View>
    </View>
  );

  return (
    <SafeAreaView style={styles.safe} edges={['bottom']}>
      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={SC} />}
      >
        {error ? <ErrorBanner message={error} onRetry={() => load('initial')} /> : null}

        {scope?.agent ? (
          <>
            <Text style={styles.sectionLabel}>MY {T.saleAgent.toUpperCase()} PROFILE</Text>
            <View style={styles.card}>
              <View style={styles.meRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.name}>{scope.agent.fullName}</Text>
                  <Text style={styles.sub}>{[scope.agent.agentNumber, scope.agent.agentType].filter(Boolean).join(' · ') || '—'}</Text>
                </View>
                <View style={[styles.badge, { backgroundColor: AGENT_STATUS_STYLE[scope.agent.status || 'active']?.bg }]}>
                  <Text style={[styles.badgeTxt, { color: AGENT_STATUS_STYLE[scope.agent.status || 'active']?.color }]}>
                    {AGENT_STATUS_STYLE[scope.agent.status || 'active']?.label ?? scope.agent.status}
                  </Text>
                </View>
              </View>
              <PerfStats p={perfById.get(scope.agent._id)} />
            </View>
          </>
        ) : null}

        {scope?.ownRecordsOnly ? null : (
          <>
            <View style={styles.sectionHead}>
              <Text style={styles.sectionLabel}>{T.saleAgents.toUpperCase()}</Text>
              <Text style={styles.countTxt}>{roster.length}</Text>
            </View>
            <View style={styles.searchWrap}>
              <Ionicons name="search-outline" size={16} color="#94A3B8" />
              <TextInput
                style={styles.searchInput}
                placeholder="Search agents..."
                placeholderTextColor="#94A3B8"
                value={query}
                onChangeText={setQuery}
                autoCorrect={false}
              />
            </View>
            {filteredRoster.length === 0 ? (
              <View style={styles.card}>
                <Text style={styles.emptyTxt}>No {T.saleAgents.toLowerCase()} {q ? 'match your search' : 'yet'}.</Text>
              </View>
            ) : filteredRoster.map((a) => {
              const p = perfById.get(a._id);
              const st = AGENT_STATUS_STYLE[a.status] ?? AGENT_STATUS_STYLE.active;
              return (
                <View key={a._id} style={styles.card}>
                  <View style={styles.meRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.name}>{a.fullName}</Text>
                      <Text style={styles.sub}>
                        {[a.agentNumber, a.commissionType === 'flat' ? `KES ${a.commissionRate ?? 0} flat` : `${a.commissionRate ?? 0}%`].filter(Boolean).join(' · ')}
                      </Text>
                    </View>
                    <View style={[styles.badge, { backgroundColor: st.bg }]}>
                      <Text style={[styles.badgeTxt, { color: st.color }]}>{st.label}</Text>
                    </View>
                  </View>
                  <PerfStats p={p} />
                </View>
              );
            })}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe:   { flex: 1, backgroundColor: SBG },
  scroll: { padding: 16, gap: 10, paddingBottom: 40 },

  sectionHead:  { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginTop: 6 },
  sectionLabel: { fontSize: 10, fontWeight: '800', letterSpacing: 1.2, color: '#94A3B8' },
  countTxt:     { fontSize: 12, fontWeight: '700', color: '#94A3B8' },

  searchWrap: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: '#fff', borderRadius: 12,
    borderWidth: 1, borderColor: '#E2E8F0', paddingHorizontal: 12, height: 42,
  },
  searchInput: { flex: 1, fontSize: 13, color: '#0F172A' },

  card: { backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#E2E8F0', padding: 14, gap: 10 },
  meRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  name: { fontSize: 15, fontWeight: '800', color: '#0F172A' },
  sub:  { fontSize: 12, color: '#64748B', marginTop: 2 },

  badge:    { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  badgeTxt: { fontSize: 10, fontWeight: '800' },

  perfRow:  { flexDirection: 'row', borderTopWidth: 1, borderTopColor: '#F1F5F9', paddingTop: 10 },
  perfCell: { flex: 1, alignItems: 'center', gap: 2 },
  perfVal:  { fontSize: 13, fontWeight: '800', color: '#0F172A' },
  perfLbl:  { fontSize: 9, color: '#94A3B8', fontWeight: '600', textAlign: 'center' },

  emptyTxt: { fontSize: 13, color: '#94A3B8', textAlign: 'center', paddingVertical: 8 },
});
