import { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, RefreshControl } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { ErrorBanner } from '../../../../components/ui/PmsStates';
import { Screen, Section, StatStrip, KeyValue, EmptyState, ErrorState, theme } from '../../../../components/milik';
import { fmtKES } from '../../../../utils/pmsFormat';
import { saleError } from '../../../../utils/sales';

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

  if (loading && !resp && !error) return <MilikLoader fullscreen />;

  const months = resp?.months ?? [];
  const totals = resp?.totals ?? {};
  const active = months.filter(m => m.deals > 0 || m.commissionEarned || m.received || m.writtenOff);

  return (
    <Screen>
      <PeriodStepper label={String(year)} unit="year" onPrev={() => setYear(y => y - 1)} onNext={() => setYear(y => y + 1)} />
      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={theme.color.primary} />}
      >
        {error && resp ? <View style={{ marginHorizontal: -space.lg }}><ErrorBanner message={error} onRetry={() => load('initial')} /></View> : null}
        {!resp && error ? <ErrorState message={error} onRetry={() => load('initial')} /> : (
          <>
            <Section title={`${year} totals`}>
              <View style={styles.body}>
                <StatStrip items={[
                  { label: 'Earned', value: fmtKES(totals.commissionEarned) },
                  { label: 'Received', value: fmtKES(totals.received), tone: 'success' },
                  { label: 'Written off', value: fmtKES(totals.writtenOff), tone: totals.writtenOff ? 'danger' : undefined },
                ]} />
              </View>
            </Section>

            {active.length === 0 ? (
              <EmptyState icon="bar-chart-outline" title={`No activity in ${year}`} />
            ) : active.map(m => (
              <Section key={m.month} title={`${MONTH_NAMES[m.month - 1]} · ${m.deals} deal${m.deals === 1 ? '' : 's'}`}>
                <KeyValue label="Earned" value={fmtKES(m.commissionEarned)} />
                <KeyValue label="Received (net)" value={fmtKES(m.cleared)} tone="success" last={!(m.writtenOff > 0)} />
                {m.writtenOff > 0 ? <KeyValue label="Written off" value={fmtKES(m.writtenOff)} tone="danger" last /> : null}
              </Section>
            ))}
          </>
        )}
      </ScrollView>
    </Screen>
  );
}

/** Previous / next stepper for a year or month label. */
function PeriodStepper({ label, onPrev, onNext, unit }: { label: string; onPrev: () => void; onNext: () => void; unit: string }) {
  return (
    <View style={styles.stepper}>
      <Pressable hitSlop={8} style={styles.stepBtn} onPress={onPrev} accessibilityRole="button" accessibilityLabel={`Previous ${unit}`}>
        <Ionicons name="chevron-back" size={18} color={theme.color.primary} />
      </Pressable>
      <Text style={styles.stepTxt}>{label}</Text>
      <Pressable hitSlop={8} style={styles.stepBtn} onPress={onNext} accessibilityRole="button" accessibilityLabel={`Next ${unit}`}>
        <Ionicons name="chevron-forward" size={18} color={theme.color.primary} />
      </Pressable>
    </View>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  scroll: { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
  body:   { paddingVertical: space.md },
  stepper: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.md, height: 48, backgroundColor: color.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.border },
  stepBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  stepTxt: { fontSize: 15, fontWeight: '700', color: color.text, minWidth: 96, textAlign: 'center', fontVariant: ['tabular-nums'] },
});
