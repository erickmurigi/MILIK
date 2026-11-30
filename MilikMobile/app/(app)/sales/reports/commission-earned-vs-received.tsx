import { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, RefreshControl } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { ErrorBanner, ErrorState } from '../../../../components/ui/PmsStates';
import { fmtKES } from '../../../../utils/pmsFormat';
import { SBG, SC, saleError } from '../../../../utils/sales';

type Month = { month: number; deals: number; commissionEarned: number; vat: number; received: number; wht: number; cleared: number; writtenOff: number };
type Resp = { year: number; months: Month[]; totals: Record<string, number> };

const MONTH_NAMES = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

export default function CommissionEarnedVsReceivedScreen() {
  const [year, setYear] = useState(new Date().getFullYear());
  const [resp, setResp] = useState<Resp | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reqRef = useRef(0);

  const load = useCallback(async (mode: 'initial' | 'refresh' | 'silent') => {
    const id = ++reqRef.current;
    if (mode === 'initial') setLoading(true);
    if (mode === 'refresh') setRefreshing(true);
    try {
      const { data } = await api.get('/sale/reports/commission-earned-vs-received', { params: { year } });
      if (id !== reqRef.current) return;
      setResp(data ?? null);
      setError(null);
    } catch (err) {
      if (id !== reqRef.current) return;
      setError(saleError(err, 'Could not load this report.'));
    } finally {
      if (id === reqRef.current) { setLoading(false); setRefreshing(false); }
    }
  }, [year]);

  useEffect(() => { load('initial'); }, [load]);

  if (loading && !resp && !error) {
    return <SafeAreaView style={styles.safe} edges={['bottom']}><MilikLoader fullscreen /></SafeAreaView>;
  }

  const months = resp?.months ?? [];
  const totals = resp?.totals ?? {};

  return (
    <SafeAreaView style={styles.safe} edges={['bottom']}>
      <View style={styles.yearRow}>
        <TouchableOpacity style={styles.yearBtn} onPress={() => setYear(y => y - 1)}><Ionicons name="chevron-back" size={18} color={SC} /></TouchableOpacity>
        <Text style={styles.yearTxt}>{year}</Text>
        <TouchableOpacity style={styles.yearBtn} onPress={() => setYear(y => y + 1)}><Ionicons name="chevron-forward" size={18} color={SC} /></TouchableOpacity>
      </View>
      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={SC} />}
      >
        {error ? <ErrorBanner message={error} onRetry={() => load('initial')} /> : null}
        {!resp && error ? <ErrorState message={error} onRetry={() => load('initial')} /> : (
          <>
            <View style={styles.summary}>
              <View style={styles.summaryRow}><Text style={styles.summaryLbl}>Earned</Text><Text style={styles.summaryVal}>{fmtKES(totals.commissionEarned)}</Text></View>
              <View style={styles.summaryRow}><Text style={styles.summaryLbl}>Received</Text><Text style={[styles.summaryVal, { color: '#065F46' }]}>{fmtKES(totals.received)}</Text></View>
              <View style={styles.summaryRow}><Text style={styles.summaryLbl}>Written off</Text><Text style={[styles.summaryVal, { color: '#DC2626' }]}>{fmtKES(totals.writtenOff)}</Text></View>
            </View>
            {months.filter(m => m.deals > 0 || m.commissionEarned || m.received || m.writtenOff).map(m => (
              <View key={m.month} style={styles.card}>
                <Text style={styles.monthName}>{MONTH_NAMES[m.month - 1]} · {m.deals} deal{m.deals === 1 ? '' : 's'}</Text>
                <View style={styles.rowLine}><Text style={styles.rowLbl}>Earned</Text><Text style={styles.rowVal}>{fmtKES(m.commissionEarned)}</Text></View>
                <View style={styles.rowLine}><Text style={styles.rowLbl}>Received (net)</Text><Text style={[styles.rowVal, { color: '#065F46' }]}>{fmtKES(m.cleared)}</Text></View>
                {m.writtenOff > 0 ? <View style={styles.rowLine}><Text style={styles.rowLbl}>Written off</Text><Text style={[styles.rowVal, { color: '#DC2626' }]}>{fmtKES(m.writtenOff)}</Text></View> : null}
              </View>
            ))}
            {months.every(m => !m.deals && !m.commissionEarned && !m.received && !m.writtenOff) ? (
              <View style={styles.emptyWrap}>
                <Ionicons name="bar-chart-outline" size={48} color="#CBD5E1" />
                <Text style={styles.emptyTxt}>No activity in {year}</Text>
              </View>
            ) : null}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: SBG },
  yearRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 20, paddingVertical: 10, backgroundColor: '#fff', borderBottomWidth: 1, borderBottomColor: '#E2E8F0' },
  yearBtn: { padding: 6 },
  yearTxt: { fontSize: 16, fontWeight: '800', color: '#0F172A', minWidth: 60, textAlign: 'center' },
  scroll: { padding: 16, gap: 10, paddingBottom: 40 },
  summary: { backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#E2E8F0', padding: 14, gap: 6 },
  summaryRow: { flexDirection: 'row', justifyContent: 'space-between' },
  summaryLbl: { fontSize: 12, color: '#64748B', fontWeight: '600' },
  summaryVal: { fontSize: 13, fontWeight: '800', color: '#0F172A' },
  card: { backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#E2E8F0', padding: 14, gap: 6 },
  monthName: { fontSize: 13, fontWeight: '800', color: '#0F172A', marginBottom: 2 },
  rowLine: { flexDirection: 'row', justifyContent: 'space-between' },
  rowLbl: { fontSize: 12, color: '#64748B' },
  rowVal: { fontSize: 12, fontWeight: '700', color: '#0F172A' },
  emptyWrap: { alignItems: 'center', justifyContent: 'center', gap: 12, paddingTop: 60 },
  emptyTxt: { fontSize: 15, color: '#94A3B8', textAlign: 'center' },
});
