import { Children, ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, RefreshControl } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import api from '../../../../../../services/api';
import MilikLoader from '../../../../../../components/ui/MilikLoader';
import { ErrorBanner } from '../../../../../../components/ui/PmsStates';
import { Screen, SummaryHeader, Section, ListRow, RowSeparator, ErrorState, theme } from '../../../../../../components/milik';
import { fmtDate, fmtKES } from '../../../../../../utils/pmsFormat';
import { refName, saleError } from '../../../../../../utils/sales';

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

  if (loading && !resp && !error) return <MilikLoader fullscreen />;
  if (error && !resp) return <Screen><ErrorState message={error} onRetry={() => load('initial')} /></Screen>;
  if (!resp) return null;

  const go = (path: string) => () => router.push(path as any);

  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.scroll} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={theme.color.primary} />}>
        {error ? <View style={{ marginHorizontal: -space.lg }}><ErrorBanner message={error} onRetry={() => load('initial')} /></View> : null}

        <SummaryHeader
          overline="Monthly detail"
          title={`${resp.monthName} ${resp.year}`}
          amount={fmtKES(resp.summary.totalRevenue)}
          amountCaption="revenue"
          meta={[
            { icon: 'checkmark-done-outline', text: `${resp.summary.dealsClosed} closed` },
            { icon: 'cash-outline', text: `${resp.summary.payments} payments` },
            { icon: 'ribbon-outline', text: `${fmtKES(resp.summary.totalCommissions)} commission` },
          ]}
        />

        <Group title="Deals" count={resp.deals.length}>
          {resp.deals.map(d => (
            <ListRow key={d._id} overline={d.dealNumber} title={refName(d.buyer, 'fullName') || '—'} subtitle={d.listing?.title || null}
              amount={fmtKES(d.agreedPrice)} status={d.status} onPress={go(`/sales/deals/${d._id}`)} />
          ))}
        </Group>

        <Group title="Offers" count={resp.offers.length}>
          {resp.offers.map(o => (
            <ListRow key={o._id} overline={o.offerNumber} title={refName(o.buyer, 'fullName') || '—'} subtitle={o.listing?.title || null}
              amount={fmtKES(o.offerAmount)} status={o.status} onPress={go(`/sales/offers/${o._id}`)} />
          ))}
        </Group>

        <Group title="Listings" count={resp.listings.length}>
          {resp.listings.map(l => (
            <ListRow key={l._id} overline={l.title ? l.listingNumber : undefined} title={l.title || l.listingNumber || '—'}
              amount={fmtKES(l.askingPrice)} status={l.status} onPress={go(`/sales/listings/${l._id}`)} />
          ))}
        </Group>

        <Group title="Payments" count={resp.payments.length}>
          {resp.payments.map(p => (
            <ListRow key={p._id} overline={p.deal?.dealNumber} title={refName(p.deal?.buyer, 'fullName') || '—'}
              meta={fmtDate(p.paymentDate)} amount={fmtKES(p.amount)} />
          ))}
        </Group>

        <Group title="Commissions" count={resp.commissions.length}>
          {resp.commissions.map(c => (
            <ListRow key={c._id} overline={c.commissionNumber} title={refName(c.agent, 'fullName') || '—'}
              amount={fmtKES(c.commissionAmount)} status={c.status} />
          ))}
        </Group>
      </ScrollView>
    </Screen>
  );
}

/** Section of rows separated by hairlines, with a count and an empty line. */
function Group({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  const rows = Children.toArray(children);
  return (
    <Section title={title} right={<Text style={styles.count}>{count}</Text>} padded={false}>
      {rows.length === 0 ? <Text style={styles.empty}>None this month.</Text> : rows.map((r, i) => (
        <View key={i}>{i > 0 ? <RowSeparator /> : null}{r}</View>
      ))}
    </Section>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  scroll: { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
  count:  { fontSize: 12, color: color.textMuted, fontVariant: ['tabular-nums'] },
  empty:  { fontSize: 13, color: color.textMuted, textAlign: 'center', paddingVertical: space.lg },
});
