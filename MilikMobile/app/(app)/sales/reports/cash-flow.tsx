import { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, RefreshControl } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { ErrorBanner, ErrorState } from '../../../../components/ui/PmsStates';
import { useReloadOnFocus } from '../../../../hooks/usePmsList';
import { fmtDate, fmtKES } from '../../../../utils/pmsFormat';
import { SBG, SC, refName, saleError } from '../../../../utils/sales';

type Item = { _id: string; dueDate?: string; expectedAmount?: number; description?: string; installmentNumber?: number;
  deal?: { _id?: string; dealNumber?: string; listing?: { title?: string }; buyer?: { fullName?: string } } };
type Bucket = { count: number; amount: number; items: Item[]; hasMore: boolean };
type Resp = Record<'overdue' | 'next30' | 'next60' | 'next90' | 'beyond90', Bucket> & { totalPipeline: number };

const BUCKETS: { key: keyof Omit<Resp, 'totalPipeline'>; label: string; color: string }[] = [
  { key: 'overdue', label: 'Overdue', color: '#DC2626' },
  { key: 'next30', label: 'Next 30 days', color: '#D97706' },
  { key: 'next60', label: '31-60 days', color: '#1D4ED8' },
  { key: 'next90', label: '61-90 days', color: '#7C3AED' },
  { key: 'beyond90', label: 'Beyond 90 days', color: '#64748B' },
];

export default function CashFlowForecastScreen() {
  const router = useRouter();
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
      const { data } = await api.get('/sale/reports/cash-flow');
      if (id !== reqRef.current) return;
      setResp(data ?? null);
      setError(null);
    } catch (err) {
      if (id !== reqRef.current) return;
      setError(saleError(err, 'Could not load the cash flow forecast.'));
    } finally {
      if (id === reqRef.current) { setLoading(false); setRefreshing(false); }
    }
  }, []);

  useEffect(() => { load('initial'); }, [load]);
  useReloadOnFocus(useCallback(() => load('silent'), [load]));

  const toggle = (k: string) => setExpanded(prev => {
    const next = new Set(prev);
    next.has(k) ? next.delete(k) : next.add(k);
    return next;
  });

  if (loading && !resp && !error) {
    return <SafeAreaView style={styles.safe} edges={['bottom']}><MilikLoader fullscreen /></SafeAreaView>;
  }
  if (error && !resp) {
    return <SafeAreaView style={styles.safe} edges={['bottom']}><ErrorState message={error} onRetry={() => load('initial')} /></SafeAreaView>;
  }

  return (
    <SafeAreaView style={styles.safe} edges={['bottom']}>
      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={SC} />}
      >
        {error ? <ErrorBanner message={error} onRetry={() => load('initial')} /> : null}
        {resp ? (
          <View style={styles.pipelineCard}>
            <Text style={styles.pipelineLbl}>TOTAL PIPELINE</Text>
            <Text style={styles.pipelineVal}>{fmtKES(resp.totalPipeline)}</Text>
          </View>
        ) : null}
        {BUCKETS.map(b => {
          const bucket = resp?.[b.key];
          if (!bucket) return null;
          const open = expanded.has(b.key);
          return (
            <TouchableOpacity key={b.key} style={styles.card} activeOpacity={0.8} onPress={() => toggle(b.key)}>
              <View style={styles.cardTop}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.bucketLabel}>{b.label}</Text>
                  <Text style={styles.sub}>{bucket.count} instalment{bucket.count === 1 ? '' : 's'}</Text>
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                  <Text style={[styles.amount, { color: b.color }]}>{fmtKES(bucket.amount)}</Text>
                  <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={14} color="#94A3B8" />
                </View>
              </View>
              {open ? (
                <View style={styles.itemsWrap}>
                  {bucket.items.length === 0 ? <Text style={styles.sub}>Nothing in this bucket.</Text> : bucket.items.map(it => (
                    <TouchableOpacity
                      key={it._id}
                      style={styles.itemRow}
                      activeOpacity={it.deal?._id ? 0.7 : 1}
                      onPress={it.deal?._id ? () => router.push(`/sales/deals/${it.deal!._id}` as any) : undefined}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={styles.itemLine} numberOfLines={1}>{it.deal?.dealNumber || '—'} · {refName(it.deal?.buyer, 'fullName') || '—'}</Text>
                        <Text style={styles.itemSub} numberOfLines={1}>Due {fmtDate(it.dueDate)} · {it.description || `Instalment #${it.installmentNumber ?? ''}`}</Text>
                      </View>
                      <Text style={styles.itemAmount}>{fmtKES(it.expectedAmount)}</Text>
                    </TouchableOpacity>
                  ))}
                  {bucket.hasMore ? <Text style={styles.moreTxt}>…and more not shown here.</Text> : null}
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
  pipelineCard: { backgroundColor: SC, borderRadius: 14, padding: 16 },
  pipelineLbl: { fontSize: 10, fontWeight: '800', letterSpacing: 1, color: 'rgba(255,255,255,0.6)' },
  pipelineVal: { fontSize: 22, fontWeight: '900', color: '#fff', marginTop: 4 },
  card: { backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#E2E8F0', padding: 14, gap: 10 },
  cardTop: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  bucketLabel: { fontSize: 14, fontWeight: '700', color: '#0F172A' },
  sub: { fontSize: 11, color: '#94A3B8', marginTop: 2 },
  amount: { fontSize: 15, fontWeight: '900' },
  itemsWrap: { borderTopWidth: 1, borderTopColor: '#F1F5F9', paddingTop: 8, gap: 8 },
  itemRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  itemLine: { fontSize: 12, fontWeight: '700', color: '#0F172A' },
  itemSub: { fontSize: 10, color: '#94A3B8', marginTop: 1 },
  itemAmount: { fontSize: 12, fontWeight: '800', color: '#0F172A' },
  moreTxt: { fontSize: 11, color: '#94A3B8', fontStyle: 'italic' },
});
