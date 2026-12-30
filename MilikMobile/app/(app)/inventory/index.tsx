// Inventory & POS dashboard — the web's InventoryDashboard on a phone: the day's takings (net of refunds), gross profit,
// a 7-day bar strip, stock value, what needs attention, payment mix, top sellers and the latest sales. One request
// (GET /inventory/dashboard?date=); the layout shows at once and the figures fill in when it answers.
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, RefreshControl } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import api from '../../../services/api';
import { ErrorBanner } from '../../../components/ui/PmsStates';
import { Screen, Section, StatStrip, KeyValue, ListRow, RowSeparator, theme, tones } from '../../../components/milik';
import type { Tone } from '../../../components/milik';
import { useReloadOnFocus } from '../../../hooks/usePmsList';
import { fmtDate, fmtDateTime, fmtKES, fmtMoney, todayISO } from '../../../utils/pmsFormat';
import {
  fmtQty, invError, normalizeDashboard, payLabel, paymentMix, shiftDay, userName, type IconName, type InvDashboard,
} from '../../../utils/inventory';

type Action = { label: string; icon: IconName; route: string };

const QUICK_ACTIONS: Action[] = [
  { label: 'Till',          icon: 'calculator-outline',      route: '/pos' },
  { label: 'New order',     icon: 'document-text-outline',   route: '/inventory/purchase-orders/form' },
  { label: 'Receive stock', icon: 'download-outline',        route: '/inventory/purchase-orders?status=sent' },
  { label: 'New transfer',  icon: 'swap-horizontal-outline', route: '/inventory/transfers/form' },
  { label: 'Stock take',    icon: 'clipboard-outline',       route: '/inventory/stock-takes' },
  { label: 'Stock entry',   icon: 'create-outline',          route: '/inventory/stock-entries/new' },
];

const GO_TO: Action[] = [
  { label: 'Products',          icon: 'cube-outline',             route: '/inventory/products' },
  { label: 'Suppliers',         icon: 'people-outline',           route: '/inventory/suppliers' },
  { label: 'Purchase orders',   icon: 'document-text-outline',    route: '/inventory/purchase-orders' },
  { label: 'Low stock',         icon: 'trending-down-outline',    route: '/inventory/low-stock' },
  { label: 'Stock movements',   icon: 'swap-vertical-outline',    route: '/inventory/stock-movements' },
  { label: 'Stock takes',       icon: 'clipboard-outline',        route: '/inventory/stock-takes' },
  { label: 'Transfers',         icon: 'git-compare-outline',      route: '/inventory/transfers' },
  { label: 'Expiring stock',    icon: 'hourglass-outline',        route: '/inventory/expiring' },
  { label: 'Serial numbers',    icon: 'barcode-outline',          route: '/inventory/serials' },
  { label: 'Stock valuation',   icon: 'pie-chart-outline',        route: '/inventory/valuation' },
  { label: 'Shifts',            icon: 'time-outline',             route: '/inventory/shifts' },
  { label: 'POS sales',         icon: 'receipt-outline',          route: '/inventory/pos-sales' },
  { label: 'Returns',           icon: 'return-down-back-outline', route: '/inventory/returns' },
];

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const weekday = (ymd: string) => { const [y, m, d] = ymd.split('-').map(Number); return DAY[new Date(y, (m || 1) - 1, d || 1).getDay()]; };

/** 7 bars, tallest = full height; tapping one shows that day. */
const TrendBars = memo(function TrendBars({ trend, day, onPick }: { trend: InvDashboard['trend']; day: string; onPick: (d: string) => void }) {
  const max = trend.reduce((m, t) => Math.max(m, Number(t.total) || 0), 0);
  return (
    <View style={styles.bars}>
      {trend.map(t => {
        const h = max > 0 ? Math.max(3, Math.round((Number(t.total) / max) * 64)) : 3;
        const on = t.date === day;
        return (
          <Pressable key={t.date} style={styles.barCol} onPress={() => onPick(t.date)} accessibilityRole="button"
            accessibilityLabel={`${fmtDate(t.date + 'T00:00:00')}: ${fmtKES(t.total)}, ${plural(t.count, 'sale')}`}>
            <View style={styles.barTrack}><View style={[styles.bar, { height: h }, on && styles.barOn]} /></View>
            <Text style={[styles.barLbl, on && styles.barLblOn]}>{weekday(t.date)}</Text>
          </Pressable>
        );
      })}
    </View>
  );
});

export default function InventoryDashboardScreen() {
  const router = useRouter();
  const today = todayISO();

  const [day,        setDay]        = useState(today);
  const [d,          setD]          = useState<InvDashboard | null>(null);
  const [loading,    setLoading]    = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error,      setError]      = useState<string | null>(null);
  const reqRef = useRef(0);

  const load = useCallback(async (mode: 'initial' | 'refresh' | 'silent' = 'initial') => {
    const id = ++reqRef.current;
    if (mode === 'initial') setLoading(true);
    if (mode === 'refresh') setRefreshing(true);
    try {
      const { data } = await api.get('/inventory/dashboard', { params: { date: day } });
      if (id !== reqRef.current) return;
      setD(normalizeDashboard(data?.data));
      setError(null);
    } catch (e) {
      if (id !== reqRef.current) return;
      setError(invError(e, 'Could not load the inventory dashboard.'));
    } finally {
      if (id === reqRef.current) { setLoading(false); setRefreshing(false); }
    }
  }, [day]);

  useEffect(() => { load('initial'); }, [load]);
  useReloadOnFocus(useCallback(() => { load('silent'); }, [load]));

  const go = useCallback((route: string) => router.push(route as any), [router]);
  const isToday = day === today;
  const dayWord = isToday ? 'today' : fmtDate(day + 'T00:00:00');
  // figures belong to the day asked for: while another day loads, show dashes rather than the old day's money
  const fresh = d && d.date === day ? d : null;
  const s = fresh?.sales;
  const c = d?.counts;
  const dash = '—';
  const money = (v: number | undefined) => (v === undefined ? dash : fmtKES(v));

  const attention: { label: string; icon: IconName; count?: number; note?: string | null; route: string; tone: Tone }[] = [
    { label: 'Tills open now',        icon: 'calculator-outline',      count: c?.openSessions,       route: '/inventory/shifts?status=open', tone: 'info' },
    { label: 'Out of stock',          icon: 'close-circle-outline',    count: c?.outOfStock,         route: '/inventory/low-stock', tone: 'danger' },
    { label: 'Low stock',             icon: 'warning-outline',         count: c?.lowStock,           route: '/inventory/low-stock', tone: 'warning' },
    { label: 'Expiring in 30 days',   icon: 'hourglass-outline',       count: d?.expiring.count,     route: '/inventory/expiring', tone: 'warning',
      note: d?.expiring.count ? `${fmtKES(d.expiring.value)}${d.expiring.expired ? ` · ${d.expiring.expired} expired` : ''}` : null },
    { label: 'Transfers on the road', icon: 'swap-horizontal-outline', count: c?.inTransit,          route: '/inventory/transfers?status=in_transit', tone: 'info',
      note: c?.inTransit ? fmtKES(d?.inTransitValue) : null },
    { label: 'Purchase orders open',  icon: 'document-text-outline',   count: c?.openPurchaseOrders, route: '/inventory/purchase-orders', tone: 'brand',
      note: c?.openPurchaseOrders ? fmtKES(c.openPurchaseValue) : null },
  ];
  const mix = s ? paymentMix(s.byMethod) : [];

  return (
    <Screen>
      <View style={styles.dayNav}>
        <Pressable style={styles.navBtn} onPress={() => setDay(x => shiftDay(x, -1))} hitSlop={6} accessibilityRole="button" accessibilityLabel="Previous day">
          <Ionicons name="chevron-back" size={20} color={theme.color.primary} />
        </Pressable>
        <Pressable style={styles.dayMid} onPress={() => setDay(today)} disabled={isToday} accessibilityRole="button" accessibilityLabel={isToday ? 'Today' : 'Go to today'}>
          <Text style={styles.dayMain}>{isToday ? 'Today' : fmtDate(day + 'T00:00:00')}</Text>
          <Text style={styles.dayHint}>{isToday ? 'Takings and stock' : 'Tap for today'}</Text>
        </Pressable>
        <Pressable style={[styles.navBtn, isToday && { opacity: 0.3 }]} disabled={isToday} onPress={() => setDay(x => shiftDay(x, 1))}
          hitSlop={6} accessibilityRole="button" accessibilityLabel="Next day">
          <Ionicons name="chevron-forward" size={20} color={theme.color.primary} />
        </Pressable>
      </View>

      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={theme.color.primary} />}
      >
        {error ? <View style={{ marginHorizontal: -space.lg }}><ErrorBanner message={error} onRetry={() => load('initial')} /></View> : null}

        <Section title={`Takings · ${dayWord}`} padded={false}>
          <View style={styles.hero}>
            <Text style={theme.type.amount}>{s ? fmtKES(s.takings) : loading ? '…' : dash}</Text>
            <Text style={styles.caption}>
              {s ? `${plural(s.count, 'sale')}${s.refunds ? ' · after refunds' : ''}${s.voids ? ` · ${s.voids} voided` : ''}` : 'Completed sales, VAT included'}
            </Text>
          </View>
          <StatStrip items={[
            { label: 'Gross profit', value: s ? fmtMoney(s.grossProfit) : dash, tone: s && s.grossProfit < 0 ? 'danger' : 'success' },
            { label: 'Margin', value: s ? (s.margin === null ? 'No sales' : `${s.margin}%`) : dash },
            { label: 'Refunds', value: s ? fmtMoney(s.refunds) : dash, tone: s && s.refunds > 0 ? 'accent' : undefined },
          ]} />
          {d?.trend.length ? <TrendBars trend={d.trend} day={day} onPick={setDay} /> : null}
          <View style={styles.kvPad}>
            <KeyValue label="Gross takings" value={money(s?.grossTakings)} />
            <KeyValue label={`Refunds${s?.refundCount ? ` (${s.refundCount})` : ''}`} value={money(s?.refunds)} tone={s && s.refunds > 0 ? 'danger' : undefined} />
            <KeyValue label="Sales before VAT" value={money(s?.netSales)} />
            <KeyValue label="VAT" value={money(s?.vat)} />
            <KeyValue label="Discounts" value={money(s?.discount)} />
            <KeyValue label="Cost of sales" value={money(s?.cost)} last />
          </View>
        </Section>

        <Section title="Stock" padded={false}>
          <StatStrip items={[
            { label: 'Stock value', value: d ? fmtMoney(d.stockValue) : dash },
            { label: 'Low / out', value: c ? `${c.lowStock} / ${c.outOfStock}` : dash, tone: c?.outOfStock ? 'danger' : c?.lowStock ? 'warning' : undefined },
            { label: 'On order', value: c ? fmtMoney(c.openPurchaseValue) : dash },
          ]} />
          <Text style={styles.foot}>
            {d?.inTransitValue ? `Stock value includes ${fmtKES(d.inTransitValue)} in transit between locations.` : 'On hand × average cost.'}
          </Text>
        </Section>

        <Section title="Quick actions" padded={false}>
          <View style={styles.grid}>
            {QUICK_ACTIONS.map(a => (
              <Pressable key={a.label} style={({ pressed }) => [styles.tile, pressed && { backgroundColor: theme.color.pressed }]} onPress={() => go(a.route)} accessibilityRole="button">
                <Ionicons name={a.icon} size={16} color={theme.color.accent} />
                <Text style={styles.tileTxt} numberOfLines={1}>{a.label}</Text>
              </Pressable>
            ))}
          </View>
        </Section>

        <Section title="Needs attention" padded={false}>
          {attention.map((a, i) => {
            const n = a.count ?? 0;
            return (
              <View key={a.label}>
                {i > 0 ? <RowSeparator /> : null}
                <ListRow
                  leadingIcon={a.icon}
                  title={a.label}
                  subtitle={a.note || undefined}
                  amount={a.count === undefined ? dash : String(n)}
                  amountTone={n > 0 ? a.tone : undefined}
                  chevron
                  onPress={() => go(a.route)}
                />
              </View>
            );
          })}
        </Section>

        <Section title={`Payment mix · ${dayWord}`}>
          {mix.length ? mix.map((m, i) => (
            <View key={m.method} style={[styles.mixRow, i < mix.length - 1 && styles.mixDivider]}>
              <View style={styles.mixTop}>
                <Text style={styles.mixLbl}>{payLabel(m.method)} <Text style={styles.mixPct}>· {m.pct}%</Text></Text>
                <Text style={styles.mixVal}>{fmtMoney(m.amount)}</Text>
              </View>
              <View style={styles.mixTrack}><View style={[styles.mixBar, { width: `${Math.max(2, (m.amount / mix[0].amount) * 100)}%` }]} /></View>
            </View>
          )) : <Text style={styles.muted}>{s ? 'No payments yet.' : '…'}</Text>}
        </Section>

        <Section title={`Top sellers · ${dayWord}`} padded={false}>
          {fresh?.topProducts.length ? fresh.topProducts.map((t, i) => (
            <View key={t.product || t.name}>
              {i > 0 ? <RowSeparator /> : null}
              <ListRow title={t.name || 'Item'} subtitle={`${fmtQty(t.qty)} sold`} amount={fmtKES(t.revenue)} onPress={() => go(`/inventory/products/${t.product}`)} />
            </View>
          )) : <Text style={[styles.muted, styles.padH]}>{s ? 'Nothing sold yet.' : '…'}</Text>}
        </Section>

        <Section title={isToday ? 'Latest sales' : `Sales · ${dayWord}`} padded={false}
          right={<Pressable onPress={() => go('/inventory/pos-sales')} hitSlop={8}><Text style={styles.link}>View all</Text></Pressable>}>
          {fresh?.recentSales.length ? fresh.recentSales.map((r, i) => {
            const voided = r.status === 'voided';
            const pays = [...new Set((r.payments ?? []).map(p => payLabel(p.method)))].join(' + ');
            return (
              <View key={r._id}>
                {i > 0 ? <RowSeparator /> : null}
                <ListRow
                  overline={r.receiptNumber}
                  title={r.customerName || r.customerPhone || 'Walk-in'}
                  subtitle={[fmtDateTime(r.createdAt), pays, userName(r.cashier)].filter(Boolean).join(' · ')}
                  amount={fmtKES(r.grandTotal)}
                  amountTone={voided ? 'neutral' : undefined}
                  status={voided ? 'voided' : undefined}
                  statusLabel={voided ? 'Voided' : undefined}
                  statusTone="danger"
                  onPress={() => go('/inventory/pos-sales')}
                />
              </View>
            );
          }) : <Text style={[styles.muted, styles.padH]}>{s ? 'No sales on this day.' : '…'}</Text>}
        </Section>

        <Section title="Go to" padded={false}>
          {GO_TO.map((a, i) => (
            <View key={a.label}>
              {i > 0 ? <RowSeparator /> : null}
              <ListRow leadingIcon={a.icon} title={a.label} chevron onPress={() => go(a.route)} />
            </View>
          ))}
        </Section>
      </ScrollView>
    </Screen>
  );
}

const { color, space, radius } = theme;
const styles = StyleSheet.create({
  scroll:  { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
  hero:    { paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: space.sm, gap: 2, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.border },
  caption: { fontSize: 12, color: color.textMuted },
  kvPad:   { paddingHorizontal: space.lg },
  padH:    { paddingHorizontal: space.lg },
  foot:    { fontSize: 11.5, color: color.textMuted, paddingHorizontal: space.lg, paddingVertical: space.sm },
  muted:   { fontSize: 13, color: color.textMuted, paddingVertical: space.md },
  link:    { fontSize: 12, fontWeight: '700', color: color.primary },

  bars:     { flexDirection: 'row', gap: 6, paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: space.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.border },
  barCol:   { flex: 1, alignItems: 'center', gap: 4 },
  barTrack: { height: 64, width: '100%', justifyContent: 'flex-end', alignItems: 'center' },
  bar:      { width: '70%', maxWidth: 28, backgroundColor: color.primaryTint, borderRadius: radius.xs, borderWidth: StyleSheet.hairlineWidth, borderColor: tones.brand.border },
  barOn:    { backgroundColor: color.primary, borderColor: color.primary },
  barLbl:   { fontSize: 10.5, color: color.textMuted, fontWeight: '600' },
  barLblOn: { color: color.primary, fontWeight: '800' },

  grid:    { flexDirection: 'row', flexWrap: 'wrap' },
  tile:    { width: '50%', flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.lg, paddingVertical: 13, borderBottomWidth: StyleSheet.hairlineWidth, borderRightWidth: StyleSheet.hairlineWidth, borderColor: color.divider },
  tileTxt: { flex: 1, fontSize: 13, fontWeight: '600', color: color.text },

  mixRow:     { paddingVertical: 9, gap: 5 },
  mixDivider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.divider },
  mixTop:     { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  mixLbl:     { fontSize: 13, fontWeight: '600', color: color.text },
  mixPct:     { fontWeight: '400', color: color.textMuted },
  mixVal:     { fontSize: 13.5, fontWeight: '800', color: color.text, fontVariant: ['tabular-nums'] },
  mixTrack:   { height: 4, backgroundColor: color.surfaceAlt },
  mixBar:     { height: 4, backgroundColor: color.primary },

  dayNav:  { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: color.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.border, paddingHorizontal: space.sm, minHeight: 56 },
  navBtn:  { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  dayMid:  { alignItems: 'center', minHeight: 44, justifyContent: 'center', paddingHorizontal: space.md },
  dayMain: { fontSize: 15, fontWeight: '700', color: color.text },
  dayHint: { fontSize: 11, fontWeight: '600', color: color.textMuted, marginTop: 1 },
});
