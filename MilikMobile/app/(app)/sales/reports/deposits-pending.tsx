import { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, FlatList, TouchableOpacity, RefreshControl } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { ErrorBanner, ErrorState } from '../../../../components/ui/PmsStates';
import { useReloadOnFocus } from '../../../../hooks/usePmsList';
import { fmtDate, fmtKES } from '../../../../utils/pmsFormat';
import { SBG, SC, refName, saleError } from '../../../../utils/sales';

type Row = {
  _id: string; dealNumber?: string; programmeReference?: string;
  buyer?: { fullName?: string; phone?: string };
  listing?: { title?: string; unitNumber?: string; project?: { name?: string } };
  agreedPrice?: number; depositPct?: number; depositAmount?: number;
  confirmed?: number; remaining?: number; dealDate?: string; daysOpen?: number;
};
type Totals = { deposit: number; confirmed: number; remaining: number };

export default function DepositsPendingScreen() {
  const router = useRouter();
  const [rows, setRows] = useState<Row[]>([]);
  const [totals, setTotals] = useState<Totals | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reqRef = useRef(0);

  const load = useCallback(async (mode: 'initial' | 'refresh' | 'silent') => {
    const id = ++reqRef.current;
    if (mode === 'initial') setLoading(true);
    if (mode === 'refresh') setRefreshing(true);
    try {
      const { data } = await api.get('/sale/reports/deposits-pending');
      if (id !== reqRef.current) return;
      setRows(Array.isArray(data?.data) ? data.data : []);
      setTotals(data?.totals ?? null);
      setError(null);
    } catch (err) {
      if (id !== reqRef.current) return;
      setError(saleError(err, 'Could not load deposits pending.'));
    } finally {
      if (id === reqRef.current) { setLoading(false); setRefreshing(false); }
    }
  }, []);

  useEffect(() => { load('initial'); }, [load]);
  useReloadOnFocus(useCallback(() => load('silent'), [load]));

  if (loading && rows.length === 0 && !error) {
    return <SafeAreaView style={styles.safe} edges={['bottom']}><MilikLoader fullscreen /></SafeAreaView>;
  }
  if (error && rows.length === 0) {
    return <SafeAreaView style={styles.safe} edges={['bottom']}><ErrorState message={error} onRetry={() => load('initial')} /></SafeAreaView>;
  }

  return (
    <SafeAreaView style={styles.safe} edges={['bottom']}>
      {error ? <ErrorBanner message={error} onRetry={() => load('initial')} /> : null}
      <FlatList
        data={rows}
        keyExtractor={r => r._id}
        contentContainerStyle={styles.list}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={SC} />}
        ItemSeparatorComponent={() => <View style={{ height: 8 }} />}
        ListHeaderComponent={totals ? (
          <View style={styles.summary}>
            <View style={styles.summaryRow}><Text style={styles.summaryLbl}>Total deposit</Text><Text style={styles.summaryVal}>{fmtKES(totals.deposit)}</Text></View>
            <View style={styles.summaryRow}><Text style={styles.summaryLbl}>Confirmed</Text><Text style={[styles.summaryVal, { color: '#065F46' }]}>{fmtKES(totals.confirmed)}</Text></View>
            <View style={styles.summaryRow}><Text style={styles.summaryLbl}>Remaining</Text><Text style={[styles.summaryVal, { color: '#DC2626' }]}>{fmtKES(totals.remaining)}</Text></View>
          </View>
        ) : null}
        ListEmptyComponent={
          <View style={styles.emptyWrap}>
            <Ionicons name="checkmark-circle-outline" size={48} color="#CBD5E1" />
            <Text style={styles.emptyTxt}>No deposit-only deals pending</Text>
          </View>
        }
        renderItem={({ item }) => {
          const pct = item.depositAmount ? Math.round((Number(item.confirmed || 0) / item.depositAmount) * 100) : 0;
          return (
            <TouchableOpacity style={styles.card} activeOpacity={0.75} onPress={() => router.push(`/sales/deals/${item._id}` as any)}>
              <View style={styles.cardTop}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.num} numberOfLines={1}>{item.dealNumber || '—'} · {refName(item.buyer, 'fullName') || '—'}</Text>
                  <Text style={styles.sub} numberOfLines={1}>
                    {[item.listing?.title || item.listing?.unitNumber, item.listing?.project?.name].filter(Boolean).join(' · ') || '—'}
                  </Text>
                </View>
                <Text style={styles.days}>{item.daysOpen ?? 0}d open</Text>
              </View>
              <View style={styles.progressWrap}>
                <View style={styles.progressTrack}><View style={[styles.progressFill, { width: `${Math.min(pct, 100)}%` }]} /></View>
                <Text style={styles.progressTxt}>{pct}%</Text>
              </View>
              <View style={styles.cardBottom}>
                <Text style={styles.sub}>Deposit {fmtKES(item.depositAmount)} ({item.depositPct ?? 0}%)</Text>
                <Text style={[styles.remaining]}>{fmtKES(item.remaining)} left</Text>
              </View>
            </TouchableOpacity>
          );
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: SBG },
  list: { padding: 16, paddingBottom: 40 },
  summary: { backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#E2E8F0', padding: 14, marginBottom: 12, gap: 6 },
  summaryRow: { flexDirection: 'row', justifyContent: 'space-between' },
  summaryLbl: { fontSize: 12, color: '#64748B', fontWeight: '600' },
  summaryVal: { fontSize: 13, fontWeight: '800', color: '#0F172A' },
  emptyWrap: { alignItems: 'center', justifyContent: 'center', gap: 12, paddingTop: 60 },
  emptyTxt: { fontSize: 15, color: '#94A3B8', textAlign: 'center' },
  card: { backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#E2E8F0', padding: 14, gap: 10 },
  cardTop: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  num: { fontSize: 14, fontWeight: '700', color: '#0F172A' },
  sub: { fontSize: 12, color: '#64748B', marginTop: 2 },
  days: { fontSize: 11, fontWeight: '700', color: '#94A3B8' },
  progressWrap: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  progressTrack: { flex: 1, height: 6, borderRadius: 3, backgroundColor: '#F1F5F9', overflow: 'hidden' },
  progressFill: { height: 6, backgroundColor: '#065F46' },
  progressTxt: { fontSize: 11, fontWeight: '800', color: '#065F46', width: 36, textAlign: 'right' },
  cardBottom: { flexDirection: 'row', justifyContent: 'space-between' },
  remaining: { fontSize: 13, fontWeight: '800', color: '#DC2626' },
});
