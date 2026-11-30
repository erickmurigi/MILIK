import { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, RefreshControl, Alert } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { ErrorBanner, ErrorState } from '../../../../components/ui/PmsStates';
import { fmtKES, apiError } from '../../../../utils/pmsFormat';
import { SBG, SC, saleError } from '../../../../utils/sales';
import { sharePdf, printPdf } from '../../../../utils/pdfActions';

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
    catch (err) { Alert.alert('Could not share report', apiError(err, 'Failed to prepare the PDF.')); }
    finally { setPdfBusy(null); }
  }, [pdfBusy, year]);

  const onPrint = useCallback(async () => {
    if (pdfBusy) return;
    setPdfBusy('print');
    try { await printPdf('/sale/reports/pdf/register', `sales-register-${year}.pdf`); }
    catch (err) { Alert.alert('Could not print report', apiError(err, 'Failed to prepare the PDF.')); }
    finally { setPdfBusy(null); }
  }, [pdfBusy, year]);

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

      <View style={styles.pdfRow}>
        <TouchableOpacity style={styles.pdfBtn} onPress={onShare} disabled={!!pdfBusy}>
          <Ionicons name="share-outline" size={16} color={SC} />
          <Text style={styles.pdfBtnTxt}>{pdfBusy === 'share' ? 'Preparing…' : 'Share Register PDF'}</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.pdfBtn} onPress={onPrint} disabled={!!pdfBusy}>
          <Ionicons name="print-outline" size={16} color={SC} />
          <Text style={styles.pdfBtnTxt}>{pdfBusy === 'print' ? 'Preparing…' : 'Print'}</Text>
        </TouchableOpacity>
      </View>

      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={SC} />}
      >
        {error ? <ErrorBanner message={error} onRetry={() => load('initial')} /> : null}
        {!resp && error ? <ErrorState message={error} onRetry={() => load('initial')} /> : (
          <>
            <View style={styles.summary}>
              <View style={styles.summaryRow}><Text style={styles.summaryLbl}>Revenue</Text><Text style={styles.summaryVal}>{fmtKES(totals.revenue)}</Text></View>
              <View style={styles.summaryRow}><Text style={styles.summaryLbl}>Deals closed</Text><Text style={styles.summaryVal}>{totals.dealsClosed ?? 0}</Text></View>
              <View style={styles.summaryRow}><Text style={styles.summaryLbl}>Commissions approved</Text><Text style={styles.summaryVal}>{fmtKES(totals.commissionsApproved)}</Text></View>
            </View>
            {months.map(m => (
              <TouchableOpacity
                key={m.month}
                style={styles.card}
                activeOpacity={0.75}
                onPress={() => router.push(`/sales/reports/monthly/${year}/${m.month}` as any)}
              >
                <View style={{ flex: 1 }}>
                  <Text style={styles.monthName}>{m.monthName}</Text>
                  <Text style={styles.sub}>{m.listings} listing{m.listings === 1 ? '' : 's'} · {m.offers} offer{m.offers === 1 ? '' : 's'} · {m.dealsClosed} closed</Text>
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                  <Text style={styles.amount}>{fmtKES(m.revenue)}</Text>
                  <Ionicons name="chevron-forward" size={14} color="#CBD5E1" />
                </View>
              </TouchableOpacity>
            ))}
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
  pdfRow: { flexDirection: 'row', gap: 8, padding: 12, backgroundColor: '#fff', borderBottomWidth: 1, borderBottomColor: '#E2E8F0' },
  pdfBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 10, paddingVertical: 8 },
  pdfBtnTxt: { fontSize: 12, fontWeight: '700', color: SC },
  scroll: { padding: 16, gap: 10, paddingBottom: 40 },
  summary: { backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#E2E8F0', padding: 14, gap: 6 },
  summaryRow: { flexDirection: 'row', justifyContent: 'space-between' },
  summaryLbl: { fontSize: 12, color: '#64748B', fontWeight: '600' },
  summaryVal: { fontSize: 13, fontWeight: '800', color: '#0F172A' },
  card: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#E2E8F0', padding: 14 },
  monthName: { fontSize: 14, fontWeight: '700', color: '#0F172A' },
  sub: { fontSize: 11, color: '#94A3B8', marginTop: 2 },
  amount: { fontSize: 13, fontWeight: '800', color: '#0F172A' },
});
