import { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, RefreshControl } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { ErrorBanner } from '../../../../components/ui/PmsStates';
import {
  Screen, Section, StatStrip, ListRow, RowSeparator, Button, ErrorState, theme,
} from '../../../../components/milik';
import { fmtKES, apiError } from '../../../../utils/pmsFormat';
import { saleError } from '../../../../utils/sales';
import { sharePdf, printPdf } from '../../../../utils/pdfActions';
import { milikAlert } from '../../../../components/milik/dialog';

type Month = { month: number; monthName: string; listings: number; offers: number; dealsActive: number; dealsClosed: number; revenue: number; commissionsApproved: number };
type Resp = { year: number; months: Month[]; totals: Record<string, number> };

export default function SalesRegisterReportScreen() {
  const router = useRouter();
  const [year, setYear] = useState(new Date().getFullYear());
  const [resp, setResp] = useState<Resp | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pdfBusy, setPdfBusy] = useState<'share' | 'print' | null>(null);
  const reqRef = useRef(0);

  const load = useCallback(async (mode: 'initial' | 'refresh' | 'silent') => {
    const id = ++reqRef.current;
    if (mode === 'initial') setLoading(true);
    if (mode === 'refresh') setRefreshing(true);
    try {
      const { data } = await api.get('/sale/reports/sales', { params: { year } });
      if (id !== reqRef.current) return;
      setResp(data ?? null);
      setError(null);
    } catch (err) {
      if (id !== reqRef.current) return;
      setError(saleError(err, 'Could not load the sales report.'));
    } finally {
      if (id === reqRef.current) { setLoading(false); setRefreshing(false); }
    }
  }, [year]);

  useEffect(() => { load('initial'); }, [load]);

  const onShare = useCallback(async () => {
    if (pdfBusy) return;
    setPdfBusy('share');
    try { await sharePdf('/sale/reports/pdf/register', `sales-register-${year}.pdf`); }
    catch (err) { milikAlert('Could not share report', apiError(err, 'Failed to prepare the PDF.')); }
    finally { setPdfBusy(null); }
  }, [pdfBusy, year]);

  const onPrint = useCallback(async () => {
    if (pdfBusy) return;
    setPdfBusy('print');
    try { await printPdf('/sale/reports/pdf/register', `sales-register-${year}.pdf`); }
    catch (err) { milikAlert('Could not print report', apiError(err, 'Failed to prepare the PDF.')); }
    finally { setPdfBusy(null); }
  }, [pdfBusy, year]);

  if (loading && !resp && !error) return <MilikLoader fullscreen />;

  const months = resp?.months ?? [];
  const totals = resp?.totals ?? {};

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
            <Section
              title={`${year} totals`}
              right={
                <View style={styles.pdfRow}>
                  <Button title={pdfBusy === 'share' ? 'Preparing…' : 'Share'} icon="share-outline" variant="outline" compact disabled={!!pdfBusy} onPress={onShare} />
                  <Button title={pdfBusy === 'print' ? 'Preparing…' : 'Print'} icon="print-outline" variant="outline" compact disabled={!!pdfBusy} onPress={onPrint} />
                </View>
              }
            >
              <View style={styles.body}>
                <StatStrip items={[
                  { label: 'Revenue', value: fmtKES(totals.revenue) },
                  { label: 'Deals closed', value: String(totals.dealsClosed ?? 0) },
                  { label: 'Commission approved', value: fmtKES(totals.commissionsApproved) },
                ]} />
              </View>
            </Section>

            <Section title="By month" padded={false}>
              {months.map((m, i) => (
                <View key={m.month}>
                  {i > 0 ? <RowSeparator /> : null}
                  <ListRow
                    title={m.monthName}
                    subtitle={`${m.listings} listing${m.listings === 1 ? '' : 's'} · ${m.offers} offer${m.offers === 1 ? '' : 's'} · ${m.dealsClosed} closed`}
                    amount={fmtKES(m.revenue)}
                    chevron
                    onPress={() => router.push(`/sales/reports/monthly/${year}/${m.month}` as any)}
                  />
                </View>
              ))}
            </Section>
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
  pdfRow: { flexDirection: 'row', gap: space.xs },
  stepper: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.md, height: 48, backgroundColor: color.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.border },
  stepBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  stepTxt: { fontSize: 15, fontWeight: '700', color: color.text, minWidth: 96, textAlign: 'center', fontVariant: ['tabular-nums'] },
});
