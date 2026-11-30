import { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, RefreshControl } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import api from '../../../../../../services/api';
import MilikLoader from '../../../../../../components/ui/MilikLoader';
import { ErrorBanner, ErrorState } from '../../../../../../components/ui/PmsStates';
import { fmtDate, fmtKES } from '../../../../../../utils/pmsFormat';
import { SBG, SC, refName, saleError } from '../../../../../../utils/sales';

type Listing = { _id: string; title?: string; listingNumber?: string; askingPrice?: number; status?: string; createdAt?: string };
type Offer = { _id: string; offerNumber?: string; offerAmount?: number; status?: string; listing?: { title?: string }; buyer?: { fullName?: string } };
type Deal = { _id: string; dealNumber?: string; agreedPrice?: number; status?: string; listing?: { title?: string }; buyer?: { fullName?: string } };
type Payment = { _id: string; paymentNumber?: string; amount?: number; paymentDate?: string; deal?: { dealNumber?: string; buyer?: { fullName?: string } } };
type Commission = { _id: string; commissionNumber?: string; commissionAmount?: number; status?: string; agent?: { fullName?: string } };
type Resp = {
  year: number; month: number; monthName: string;
  listings: Listing[]; offers: Offer[]; deals: Deal[]; payments: Payment[]; commissions: Commission[];
  summary: { listings: number; offers: number; deals: number; dealsClosed: number; payments: number; totalRevenue: number; totalCommissions: number };
};

export default function MonthlyDetailScreen() {
  const router = useRouter();
  const { year, month } = useLocalSearchParams<{ year: string; month: string }>();
  const [resp, setResp] = useState<Resp | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reqRef = useRef(0);

  const load = useCallback(async (mode: 'initial' | 'refresh') => {
    const id = ++reqRef.current;
    if (mode === 'initial') setLoading(true);
    if (mode === 'refresh') setRefreshing(true);
    try {
      const { data } = await api.get('/sale/reports/monthly-detail', { params: { year, month } });
      if (id !== reqRef.current) return;
      setResp(data ?? null);
      setError(null);
    } catch (err) {
      if (id !== reqRef.current) return;
      setError(saleError(err, 'Could not load this month.'));
    } finally {
      if (id === reqRef.current) { setLoading(false); setRefreshing(false); }
    }
  }, [year, month]);

  useEffect(() => { load('initial'); }, [load]);

  if (loading && !resp && !error) {
    return <SafeAreaView style={styles.safe} edges={['bottom']}><MilikLoader fullscreen /></SafeAreaView>;
  }
  if (error && !resp) {
    return <SafeAreaView style={styles.safe} edges={['bottom']}><ErrorState message={error} onRetry={() => load('initial')} /></SafeAreaView>;
  }
  if (!resp) return null;

  return (
    <SafeAreaView style={styles.safe} edges={['bottom']}>
      <ScrollView contentContainerStyle={styles.scroll} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={SC} />}>
        {error ? <ErrorBanner message={error} onRetry={() => load('initial')} /> : null}

        <View style={styles.hero}>
          <Text style={styles.heroTitle}>{resp.monthName} {resp.year}</Text>
          <Text style={styles.heroVal}>{fmtKES(resp.summary.totalRevenue)}</Text>
          <Text style={styles.heroSub}>{resp.summary.dealsClosed} closed · {resp.summary.payments} payments · {fmtKES(resp.summary.totalCommissions)} commissions</Text>
        </View>

        <Text style={styles.sectionLabel}>DEALS ({resp.deals.length})</Text>
        <View style={styles.card}>
          {resp.deals.length === 0 ? <Text style={styles.emptyTxt}>None this month.</Text> : resp.deals.map((d, i) => (
            <TouchableOpacity key={d._id} style={[styles.row, i > 0 && styles.rowBorder]} onPress={() => router.push(`/sales/deals/${d._id}` as any)}>
              <View style={{ flex: 1 }}>
                <Text style={styles.rowLabel} numberOfLines={1}>{d.dealNumber} · {refName(d.buyer, 'fullName') || '—'}</Text>
                <Text style={styles.rowSub} numberOfLines={1}>{d.listing?.title || '—'} · {d.status}</Text>
              </View>
              <Text style={styles.rowValue}>{fmtKES(d.agreedPrice)}</Text>
            </TouchableOpacity>
          ))}
        </View>

        <Text style={styles.sectionLabel}>OFFERS ({resp.offers.length})</Text>
        <View style={styles.card}>
          {resp.offers.length === 0 ? <Text style={styles.emptyTxt}>None this month.</Text> : resp.offers.map((o, i) => (
            <TouchableOpacity key={o._id} style={[styles.row, i > 0 && styles.rowBorder]} onPress={() => router.push(`/sales/offers/${o._id}` as any)}>
              <View style={{ flex: 1 }}>
                <Text style={styles.rowLabel} numberOfLines={1}>{o.offerNumber} · {refName(o.buyer, 'fullName') || '—'}</Text>
                <Text style={styles.rowSub} numberOfLines={1}>{o.listing?.title || '—'} · {o.status}</Text>
              </View>
              <Text style={styles.rowValue}>{fmtKES(o.offerAmount)}</Text>
            </TouchableOpacity>
          ))}
        </View>

        <Text style={styles.sectionLabel}>LISTINGS ({resp.listings.length})</Text>
        <View style={styles.card}>
          {resp.listings.length === 0 ? <Text style={styles.emptyTxt}>None this month.</Text> : resp.listings.map((l, i) => (
            <TouchableOpacity key={l._id} style={[styles.row, i > 0 && styles.rowBorder]} onPress={() => router.push(`/sales/listings/${l._id}` as any)}>
              <View style={{ flex: 1 }}>
                <Text style={styles.rowLabel} numberOfLines={1}>{l.title || l.listingNumber || '—'}</Text>
                <Text style={styles.rowSub} numberOfLines={1}>{l.status}</Text>
              </View>
              <Text style={styles.rowValue}>{fmtKES(l.askingPrice)}</Text>
            </TouchableOpacity>
          ))}
        </View>

        <Text style={styles.sectionLabel}>PAYMENTS ({resp.payments.length})</Text>
        <View style={styles.card}>
          {resp.payments.length === 0 ? <Text style={styles.emptyTxt}>None this month.</Text> : resp.payments.map((p, i) => (
            <View key={p._id} style={[styles.row, i > 0 && styles.rowBorder]}>
              <View style={{ flex: 1 }}>
                <Text style={styles.rowLabel} numberOfLines={1}>{p.deal?.dealNumber || '—'} · {refName(p.deal?.buyer, 'fullName') || '—'}</Text>
                <Text style={styles.rowSub} numberOfLines={1}>{fmtDate(p.paymentDate)}</Text>
              </View>
              <Text style={styles.rowValue}>{fmtKES(p.amount)}</Text>
            </View>
          ))}
        </View>

        <Text style={styles.sectionLabel}>COMMISSIONS ({resp.commissions.length})</Text>
        <View style={styles.card}>
          {resp.commissions.length === 0 ? <Text style={styles.emptyTxt}>None this month.</Text> : resp.commissions.map((c, i) => (
            <View key={c._id} style={[styles.row, i > 0 && styles.rowBorder]}>
              <View style={{ flex: 1 }}>
                <Text style={styles.rowLabel} numberOfLines={1}>{refName(c.agent, 'fullName') || '—'}</Text>
                <Text style={styles.rowSub} numberOfLines={1}>{c.status}</Text>
              </View>
              <Text style={styles.rowValue}>{fmtKES(c.commissionAmount)}</Text>
            </View>
          ))}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: SBG },
  scroll: { padding: 16, gap: 10, paddingBottom: 40 },
  hero: { backgroundColor: SC, borderRadius: 16, padding: 18, gap: 4 },
  heroTitle: { fontSize: 13, fontWeight: '700', color: 'rgba(255,255,255,0.7)' },
  heroVal: { fontSize: 24, fontWeight: '900', color: '#fff' },
  heroSub: { fontSize: 11, color: 'rgba(255,255,255,0.65)' },
  sectionLabel: { fontSize: 10, fontWeight: '800', letterSpacing: 1.2, color: '#94A3B8', marginTop: 4 },
  card: { backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#E2E8F0', overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 12 },
  rowBorder: { borderTopWidth: 1, borderTopColor: '#F1F5F9' },
  rowLabel: { fontSize: 13, fontWeight: '700', color: '#0F172A' },
  rowSub: { fontSize: 11, color: '#94A3B8', marginTop: 2 },
  rowValue: { fontSize: 13, fontWeight: '800', color: '#0F172A' },
  emptyTxt: { fontSize: 12, color: '#94A3B8', padding: 14, textAlign: 'center' },
});
