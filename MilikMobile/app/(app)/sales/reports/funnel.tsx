import { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, RefreshControl } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { ErrorBanner, ErrorState } from '../../../../components/ui/PmsStates';
import { useReloadOnFocus } from '../../../../hooks/usePmsList';
import { fmtKES } from '../../../../utils/pmsFormat';
import { SBG, SC, saleError } from '../../../../utils/sales';

type Resp = {
  leads: { total: number };
  offers: { total: number };
  deals: { total: number; active: number; closed: number; cancelled: number; activeValue: number; closedValue: number };
  rates: { leadsToOffers: number; offersToDeals: number; dealsToClose: number };
};

export default function ConversionFunnelScreen() {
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
      const { data } = await api.get('/sale/reports/funnel');
      if (id !== reqRef.current) return;
      setResp(data ?? null);
      setError(null);
    } catch (err) {
      if (id !== reqRef.current) return;
      setError(saleError(err, 'Could not load the conversion funnel.'));
    } finally {
      if (id === reqRef.current) { setLoading(false); setRefreshing(false); }
    }
  }, []);

  useEffect(() => { load('initial'); }, [load]);
  useReloadOnFocus(useCallback(() => load('silent'), [load]));

  if (loading && !resp && !error) {
    return <SafeAreaView style={styles.safe} edges={['bottom']}><MilikLoader fullscreen /></SafeAreaView>;
  }
  if (error && !resp) {
    return <SafeAreaView style={styles.safe} edges={['bottom']}><ErrorState message={error} onRetry={() => load('initial')} /></SafeAreaView>;
  }
  if (!resp) return null;

  const stages = [
    { label: 'Leads', value: resp.leads.total, color: '#1D4ED8' },
    { label: 'Offers', value: resp.offers.total, color: '#D97706' },
    { label: 'Deals', value: resp.deals.total, color: SC },
    { label: 'Closed', value: resp.deals.closed, color: '#065F46' },
  ];
  const max = Math.max(...stages.map(s => s.value), 1);

  return (
    <SafeAreaView style={styles.safe} edges={['bottom']}>
      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={SC} />}
      >
        {error ? <ErrorBanner message={error} onRetry={() => load('initial')} /> : null}

        <View style={styles.card}>
          {stages.map(s => (
            <View key={s.label} style={styles.stageRow}>
              <Text style={styles.stageLbl}>{s.label}</Text>
              <View style={styles.stageTrack}>
                <View style={[styles.stageFill, { width: `${Math.max((s.value / max) * 100, 4)}%`, backgroundColor: s.color }]} />
              </View>
              <Text style={styles.stageVal}>{s.value}</Text>
            </View>
          ))}
        </View>

        <View style={styles.ratesRow}>
          <View style={styles.rateCard}>
            <Text style={styles.rateVal}>{resp.rates.leadsToOffers}%</Text>
            <Text style={styles.rateLbl}>Leads → Offers</Text>
          </View>
          <View style={styles.rateCard}>
            <Text style={styles.rateVal}>{resp.rates.offersToDeals}%</Text>
            <Text style={styles.rateLbl}>Offers → Deals</Text>
          </View>
          <View style={styles.rateCard}>
            <Text style={styles.rateVal}>{resp.rates.dealsToClose}%</Text>
            <Text style={styles.rateLbl}>Deals → Closed</Text>
          </View>
        </View>

        <View style={styles.card}>
          <View style={styles.rowLine}><Text style={styles.rowLbl}>Active deals value</Text><Text style={styles.rowVal}>{fmtKES(resp.deals.activeValue)}</Text></View>
          <View style={styles.rowLine}><Text style={styles.rowLbl}>Closed deals value</Text><Text style={[styles.rowVal, { color: '#065F46' }]}>{fmtKES(resp.deals.closedValue)}</Text></View>
          <View style={styles.rowLine}><Text style={styles.rowLbl}>Cancelled deals</Text><Text style={styles.rowVal}>{resp.deals.cancelled}</Text></View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: SBG },
  scroll: { padding: 16, gap: 12, paddingBottom: 40 },
  card: { backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#E2E8F0', padding: 16, gap: 14 },
  stageRow: { gap: 4 },
  stageLbl: { fontSize: 12, fontWeight: '700', color: '#0F172A' },
  stageTrack: { height: 10, borderRadius: 5, backgroundColor: '#F1F5F9', overflow: 'hidden' },
  stageFill: { height: 10, borderRadius: 5 },
  stageVal: { fontSize: 11, fontWeight: '700', color: '#64748B', alignSelf: 'flex-end' },
  ratesRow: { flexDirection: 'row', gap: 10 },
  rateCard: { flex: 1, backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#E2E8F0', padding: 12, alignItems: 'center', gap: 4 },
  rateVal: { fontSize: 18, fontWeight: '900', color: SC },
  rateLbl: { fontSize: 10, color: '#64748B', fontWeight: '600', textAlign: 'center' },
  rowLine: { flexDirection: 'row', justifyContent: 'space-between' },
  rowLbl: { fontSize: 12, color: '#64748B' },
  rowVal: { fontSize: 13, fontWeight: '800', color: '#0F172A' },
});
