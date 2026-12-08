import { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, RefreshControl } from 'react-native';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { ErrorBanner } from '../../../../components/ui/PmsStates';
import { Screen, Section, StatStrip, KeyValue, ErrorState, theme } from '../../../../components/milik';
import { useReloadOnFocus } from '../../../../hooks/usePmsList';
import { fmtKES } from '../../../../utils/pmsFormat';
import { saleError } from '../../../../utils/sales';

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

  if (loading && !resp && !error) return <MilikLoader fullscreen />;
  if (error && !resp) return <Screen><ErrorState message={error} onRetry={() => load('initial')} /></Screen>;
  if (!resp) return null;

  const stages = [
    { label: 'Leads', value: resp.leads.total },
    { label: 'Offers', value: resp.offers.total },
    { label: 'Deals', value: resp.deals.total },
    { label: 'Closed', value: resp.deals.closed },
  ];
  const max = Math.max(...stages.map(s => s.value), 1);

  return (
    <Screen>
      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={theme.color.primary} />}
      >
        {error ? <View style={{ marginHorizontal: -space.lg }}><ErrorBanner message={error} onRetry={() => load('initial')} /></View> : null}

        <Section title="Pipeline">
          <View style={styles.body}>
            {stages.map((s, i) => (
              <View key={s.label} style={styles.stageRow}>
                <Text style={styles.stageLbl}>{s.label}</Text>
                <View style={styles.stageTrack}>
                  <View style={[styles.stageFill, { width: `${Math.max((s.value / max) * 100, 4)}%` }, i === stages.length - 1 && { backgroundColor: theme.color.accent }]} />
                </View>
                <Text style={styles.stageVal}>{s.value}</Text>
              </View>
            ))}
          </View>
        </Section>

        <Section title="Conversion">
          <View style={styles.body}>
            <StatStrip items={[
              { label: 'Leads → offers', value: `${resp.rates.leadsToOffers}%` },
              { label: 'Offers → deals', value: `${resp.rates.offersToDeals}%` },
              { label: 'Deals → closed', value: `${resp.rates.dealsToClose}%` },
            ]} />
          </View>
        </Section>

        <Section title="Deal value">
          <KeyValue label="Active deals" value={fmtKES(resp.deals.activeValue)} />
          <KeyValue label="Closed deals" value={fmtKES(resp.deals.closedValue)} tone="success" />
          <KeyValue label="Cancelled deals" value={String(resp.deals.cancelled)} last />
        </Section>
      </ScrollView>
    </Screen>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  scroll:     { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
  body:       { paddingVertical: space.md, gap: space.md },
  stageRow:   { flexDirection: 'row', alignItems: 'center', gap: space.md },
  stageLbl:   { width: 56, fontSize: 12.5, fontWeight: '600', color: color.textSecondary },
  stageTrack: { flex: 1, height: 8, borderRadius: 4, backgroundColor: color.surfaceAlt, overflow: 'hidden' },
  stageFill:  { height: 8, borderRadius: 4, backgroundColor: color.primary },
  stageVal:   { width: 44, textAlign: 'right', fontSize: 13, fontWeight: '700', color: color.text, fontVariant: ['tabular-nums'] },
});
