import { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, RefreshControl } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import api from '../../../services/api';
import MilikLoader from '../../../components/ui/MilikLoader';
import { ErrorBanner } from '../../../components/ui/PmsStates';
import { Screen, Section, StatStrip, KeyValue, ListRow, RowSeparator, ErrorState, theme } from '../../../components/milik';
import { useReloadOnFocus } from '../../../hooks/usePmsList';
import { apiError, fmtDate, fmtKES, todayISO } from '../../../utils/pmsFormat';
import {
  dayParams, invError, normalizeSummary, payLabel, shiftDay, type SalesSummary,
} from '../../../utils/inventory';

const QUICK_ACTIONS = [
  { label: 'Products',        icon: 'cube-outline',          route: '/inventory/products' },
  { label: 'Purchase orders', icon: 'document-text-outline', route: '/inventory/purchase-orders' },
  { label: 'Stock movements', icon: 'swap-vertical-outline', route: '/inventory/stock-movements' },
  { label: 'POS sales',       icon: 'cart-outline',          route: '/inventory/pos-sales' },
] as const;

type Snapshot = {
  summary:  SalesSummary | null;
  lowStock: number | null;
  products: number | null;
  openPOs:  number | null;
};

const EMPTY: Snapshot = { summary: null, lowStock: null, products: null, openPOs: null };

export default function InventoryDashboardScreen() {
  const router = useRouter();
  const today = todayISO();

  const [day,        setDay]        = useState(today);
  const [snap,       setSnap]       = useState<Snapshot>(EMPTY);
  const [loading,    setLoading]    = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error,      setError]      = useState<string | null>(null);   // every request failed
  const [partial,    setPartial]    = useState<string | null>(null);   // some failed
  const reqRef = useRef(0);

  const load = useCallback(async (mode: 'initial' | 'refresh' | 'silent' = 'initial') => {
    const id = ++reqRef.current;
    if (mode === 'initial') setLoading(true);
    if (mode === 'refresh') setRefreshing(true);

    const results = await Promise.allSettled([
      api.get('/pos/sales/summary', { params: dayParams(day) }),
      api.get('/inventory/stock-movements/low-stock'),
      api.get('/inventory/products', { params: { limit: 1, active: 'true' } }),
      api.get('/inventory/purchase-orders', { params: { limit: 1, status: 'draft' } }),
      api.get('/inventory/purchase-orders', { params: { limit: 1, status: 'sent' } }),
    ]);
    if (id !== reqRef.current) return;

    const [sum, low, prod, draft, sent] = results;
    const next: Snapshot = {
      summary:  sum.status  === 'fulfilled' ? normalizeSummary(sum.value.data?.data) : null,
      lowStock: low.status  === 'fulfilled' ? Number(low.value.data?.total ?? low.value.data?.data?.length ?? 0) : null,
      products: prod.status === 'fulfilled' ? Number(prod.value.data?.total ?? 0) : null,
      openPOs:  draft.status === 'fulfilled' && sent.status === 'fulfilled'
        ? Number(draft.value.data?.total ?? 0) + Number(sent.value.data?.total ?? 0)
        : null,
    };
    const failed = results.filter(r => r.status === 'rejected') as PromiseRejectedResult[];

    if (failed.length === results.length) {
      setError(invError(failed[0].reason, 'Could not load the inventory dashboard.'));
    } else {
      setError(null);
      setSnap(next);
      setPartial(failed.length ? apiError(failed[0].reason, 'Some figures could not be loaded.') : null);
    }
    setLoading(false);
    setRefreshing(false);
  }, [day]);

  useEffect(() => { load('initial'); }, [load]);
  useReloadOnFocus(useCallback(() => { load('silent'); }, [load]));

  const summary = snap.summary;
  const low = snap.lowStock ?? 0;
  const dim = (n: number | null) => (n === null ? '—' : String(n));
  const isToday = day === today;

  const openLow = () => router.push({ pathname: '/inventory/products', params: { low: '1' } } as any);

  if (loading) return <MilikLoader fullscreen />;
  if (error) return <Screen><ErrorState message={error} onRetry={() => load('initial')} /></Screen>;

  return (
    <Screen>
      <View style={styles.dayNav}>
        <Pressable style={styles.navBtn} onPress={() => setDay(d => shiftDay(d, -1))} hitSlop={6} accessibilityRole="button" accessibilityLabel="Previous day">
          <Ionicons name="chevron-back" size={20} color={theme.color.primary} />
        </Pressable>
        <Pressable style={styles.dayMid} onPress={() => setDay(today)} disabled={isToday} accessibilityRole="button" accessibilityLabel={isToday ? 'Today' : 'Go to today'}>
          <Text style={styles.dayMain}>{isToday ? 'Today' : fmtDate(day + 'T00:00:00')}</Text>
          <Text style={styles.dayHint}>{isToday ? 'POS sales' : 'Tap for today'}</Text>
        </Pressable>
        <Pressable style={[styles.navBtn, isToday && { opacity: 0.3 }]} disabled={isToday} onPress={() => setDay(d => shiftDay(d, 1))}
          hitSlop={6} accessibilityRole="button" accessibilityLabel="Next day">
          <Ionicons name="chevron-forward" size={20} color={theme.color.primary} />
        </Pressable>
      </View>

      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={theme.color.primary} />}
      >
        {partial ? <View style={{ marginHorizontal: -space.lg }}><ErrorBanner message={partial} onRetry={() => load('initial')} /></View> : null}

        <Section title="POS sales">
          <View style={styles.body}>
            <Text style={theme.type.amount}>{summary ? fmtKES(summary.grandTotal) : '—'}</Text>
            <Text style={styles.caption}>{summary ? `${summary.count} sale${summary.count === 1 ? '' : 's'}` : 'Sales figures not loaded'}</Text>
            <View style={{ marginTop: space.md }}>
              <StatStrip items={[
                { label: 'Products', value: dim(snap.products) },
                { label: 'Low stock', value: dim(snap.lowStock), tone: low > 0 ? 'warning' : undefined },
                { label: 'Open POs', value: dim(snap.openPOs) },
              ]} />
            </View>
          </View>
        </Section>

        {low > 0 ? (
          <Section title="Needs attention" padded={false}>
            <ListRow
              leadingIcon="warning-outline"
              title={`${low} product${low !== 1 ? 's' : ''} at or below reorder level`}
              status="low"
              statusLabel="Low stock"
              statusTone="warning"
              chevron
              onPress={openLow}
            />
          </Section>
        ) : null}

        {summary && summary.count > 0 ? (
          <Section title="Payments">
            {Object.entries(summary.byPaymentMethod).map(([method, amount]) => (
              <KeyValue key={method} label={payLabel(method)} value={fmtKES(amount)} />
            ))}
            <KeyValue label="VAT" value={summary.totalVat > 0 ? fmtKES(summary.totalVat) : ''} />
            <KeyValue label="Discounts" value={summary.totalDiscount > 0 ? fmtKES(summary.totalDiscount) : ''} last />
          </Section>
        ) : null}

        <Section title="Go to" padded={false}>
          {QUICK_ACTIONS.map((a, i) => (
            <View key={a.label}>
              {i > 0 ? <RowSeparator /> : null}
              <ListRow leadingIcon={a.icon} title={a.label} chevron onPress={() => router.push(a.route as any)} />
            </View>
          ))}
        </Section>
      </ScrollView>
    </Screen>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  scroll:  { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
  body:    { paddingVertical: space.md, gap: 2 },
  caption: { fontSize: 12, color: color.textMuted },
  dayNav:  { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: color.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.border, paddingHorizontal: space.sm, minHeight: 56 },
  navBtn:  { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  dayMid:  { alignItems: 'center', minHeight: 44, justifyContent: 'center', paddingHorizontal: space.md },
  dayMain: { fontSize: 15, fontWeight: '700', color: color.text },
  dayHint: { fontSize: 11, fontWeight: '600', color: color.textMuted, marginTop: 1 },
});
