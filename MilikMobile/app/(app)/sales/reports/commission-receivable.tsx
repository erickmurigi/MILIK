import { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, RefreshControl } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { ErrorBanner, ErrorState } from '../../../../components/ui/PmsStates';
import { useReloadOnFocus } from '../../../../hooks/usePmsList';
import { fmtDate, fmtKES } from '../../../../utils/pmsFormat';
import { SBG, SC, saleError } from '../../../../utils/sales';

type Payer = {
  owner: { _id: string; fullName?: string; ownerNumber?: string };
  outstanding: number; onAccount: number; net: number; oldestEarnedAt?: string | null;
  buckets: { current: number; d1_30: number; d31_60: number; d61_90: number; d90plus: number };
};
type Totals = { outstanding: number; onAccount: number; net: number };
type Resp = { asOf: string; payers: Payer[]; totals: Totals };

const BUCKET_LABEL: Record<string, string> = { current: 'Current', d1_30: '1-30d', d31_60: '31-60d', d61_90: '61-90d', d90plus: '90d+' };

export default function CommissionReceivableScreen() {
  const [resp, setResp] = useState<Resp | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const reqRef = useRef(0);

  const load = useCallback(async (mode: 'initial' | 'refresh' | 'silent') => {
    const id = ++reqRef.current;
    if (mode === 'initial') setLoading(true);
    if (mode === 'refresh') setRefreshing(true);
    try {
      const { data } = await api.get('/sale/reports/commission-receivable');
      if (id !== reqRef.current) return;
      setResp(data ?? null);
      setError(null);
    } catch (err) {
      if (id !== reqRef.current) return;
      setError(saleError(err, 'Could not load commission receivable.'));
    } finally {
      if (id === reqRef.current) { setLoading(false); setRefreshing(false); }
    }
  }, []);

  useEffect(() => { load('initial'); }, [load]);
  useReloadOnFocus(useCallback(() => load('silent'), [load]));

  const toggle = (id: string) => setExpanded(prev => {
    const next = new Set(prev);
    next.has(id) ? next.delete(id) : next.add(id);
    return next;
  });

  if (loading && !resp && !error) {
    return <SafeAreaView style={styles.safe} edges={['bottom']}><MilikLoader fullscreen /></SafeAreaView>;
  }
  if (error && !resp) {
    return <SafeAreaView style={styles.safe} edges={['bottom']}><ErrorState message={error} onRetry={() => load('initial')} /></SafeAreaView>;
  }

  const payers = resp?.payers ?? [];

  return (
    <SafeAreaView style={styles.safe} edges={['bottom']}>
      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={SC} />}
      >
        {error ? <ErrorBanner message={error} onRetry={() => load('initial')} /> : null}
        {resp ? (
          <View style={styles.summary}>
            <Text style={styles.asOf}>As of {fmtDate(resp.asOf)}</Text>
            <View style={styles.summaryRow}><Text style={styles.summaryLbl}>Outstanding</Text><Text style={styles.summaryVal}>{fmtKES(resp.totals.outstanding)}</Text></View>
            <View style={styles.summaryRow}><Text style={styles.summaryLbl}>On account</Text><Text style={[styles.summaryVal, { color: '#1D4ED8' }]}>{fmtKES(resp.totals.onAccount)}</Text></View>
            <View style={styles.summaryRow}><Text style={styles.summaryLbl}>Net owed</Text><Text style={[styles.summaryVal, { color: '#DC2626' }]}>{fmtKES(resp.totals.net)}</Text></View>
          </View>
        ) : null}

        {payers.length === 0 ? (
          <View style={styles.emptyWrap}>
            <Ionicons name="checkmark-circle-outline" size={48} color="#CBD5E1" />
            <Text style={styles.emptyTxt}>Nothing owed by any payer</Text>
          </View>
        ) : payers.map(p => {
          const open = expanded.has(p.owner._id);
          return (
            <TouchableOpacity key={p.owner._id} style={styles.card} activeOpacity={0.8} onPress={() => toggle(p.owner._id)}>
              <View style={styles.cardTop}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.num}>{p.owner.fullName || '—'}</Text>
                  <Text style={styles.sub}>{p.owner.ownerNumber || ''}</Text>
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                  <Text style={styles.net}>{fmtKES(p.net)}</Text>
                  <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={14} color="#94A3B8" />
                </View>
              </View>
              <View style={styles.bucketRow}>
                {Object.entries(p.buckets).map(([k, v]) => v > 0.5 ? (
                  <View key={k} style={styles.bucketChip}>
                    <Text style={styles.bucketLbl}>{BUCKET_LABEL[k] || k}</Text>
                    <Text style={styles.bucketVal}>{fmtKES(v)}</Text>
                  </View>
                ) : null)}
              </View>
              {open ? (
                <View style={styles.detailWrap}>
                  <Text style={styles.detailLine}>Outstanding: {fmtKES(p.outstanding)}  ·  On account: {fmtKES(p.onAccount)}</Text>
                  {p.oldestEarnedAt ? <Text style={styles.detailLine}>Oldest earned: {fmtDate(p.oldestEarnedAt)}</Text> : null}
                </View>
              ) : null}
            </TouchableOpacity>
          );
        })}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: SBG },
  scroll: { padding: 16, gap: 10, paddingBottom: 40 },
  summary: { backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#E2E8F0', padding: 14, gap: 6 },
  asOf: { fontSize: 11, color: '#94A3B8', fontWeight: '600', marginBottom: 4 },
  summaryRow: { flexDirection: 'row', justifyContent: 'space-between' },
  summaryLbl: { fontSize: 12, color: '#64748B', fontWeight: '600' },
  summaryVal: { fontSize: 13, fontWeight: '800', color: '#0F172A' },
  emptyWrap: { alignItems: 'center', justifyContent: 'center', gap: 12, paddingTop: 60 },
  emptyTxt: { fontSize: 15, color: '#94A3B8', textAlign: 'center' },
  card: { backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#E2E8F0', padding: 14, gap: 10 },
  cardTop: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  num: { fontSize: 14, fontWeight: '700', color: '#0F172A' },
  sub: { fontSize: 11, color: '#94A3B8', marginTop: 2 },
  net: { fontSize: 14, fontWeight: '900', color: '#DC2626' },
  bucketRow: { flexDirection: 'row', gap: 6, flexWrap: 'wrap' },
  bucketChip: { backgroundColor: '#F8FAFC', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4, alignItems: 'center' },
  bucketLbl: { fontSize: 9, color: '#94A3B8', fontWeight: '700' },
  bucketVal: { fontSize: 11, color: '#0F172A', fontWeight: '800' },
  detailWrap: { borderTopWidth: 1, borderTopColor: '#F1F5F9', paddingTop: 8, gap: 2 },
  detailLine: { fontSize: 11, color: '#64748B' },
});
