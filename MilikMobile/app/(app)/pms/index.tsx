import { useEffect, useState, useCallback, useMemo } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, RefreshControl } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter, Stack } from 'expo-router';
import api from '../../../services/api';
import { pendingPayments } from '../../../services/collections';
import {
  Screen, Section, ListRow, RowSeparator, ErrorState, theme, tones,
} from '../../../components/milik';
import type { Tone } from '../../../components/milik';
import { apiError, fmtKES } from '../../../utils/pmsFormat';
import { invoiceDetailRoute, isVoidedStatus } from '../../../utils/pmsBilling';
import { useTerms, type Terms } from '../../../utils/terms';
import { hasCompanyPermission } from '../../../utils/permissions';
import { useSelector } from 'react-redux';
import type { RootState } from '../../../redux/store';

type QuickAction = {
  icon:      string;
  label:     string;
  route:     string;
  badgeKey?: 'maint' | 'mpesa' | 'inspect';
  needs?:    'units';
};

// The company's own words (Operational Settings → Terminology) name the sections.
const quickActions = (T: Terms): QuickAction[] => [
  { icon: 'business-outline',       label: T.properties,    route: '/pms/properties'  },
  { icon: 'home-outline',           label: T.landlords,     route: '/pms/landlords'   },
  { icon: 'people-outline',         label: T.tenants,       route: '/pms/tenants'     },
  { icon: 'grid-outline',           label: T.units,         route: '/pms/units',              needs: 'units' },
  { icon: 'key-outline',            label: 'Vacancies',     route: '/pms/units?status=vacant', needs: 'units' },
  { icon: 'receipt-outline',        label: T.invoices,      route: '/pms/invoices'    },
  { icon: 'cash-outline',           label: T.receipts,      route: '/pms/receipts'    },
  { icon: 'wallet-outline',         label: 'Collections',    route: '/pms/collections',  badgeKey: 'mpesa' },
  { icon: 'construct-outline',      label: 'Maintenance',    route: '/pms/maintenance',  badgeKey: 'maint' },
  { icon: 'clipboard-outline',      label: 'Inspections',    route: '/pms/inspections',  badgeKey: 'inspect' },
  { icon: 'speedometer-outline',    label: `${T.meter} readings`, route: '/pms/meters'      },
  { icon: 'bar-chart-outline',      label: 'Reports',        route: '/pms/reports'     },
  { icon: 'warning-outline',        label: 'Penalties',      route: '/pms/penalties'   },
  { icon: 'map-outline',            label: 'Zones',          route: '/pms/zones'       },
];

const fmtK = (n: number) => {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000)     return `${(n / 1_000).toFixed(0)}K`;
  return n.toLocaleString('en-KE', { maximumFractionDigits: 0 });
};

const ageInDays = (d?: string): number | null => {
  if (!d) return null;
  return Math.max(0, Math.floor((Date.now() - new Date(d).getTime()) / 86_400_000));
};

type KPI = { occupancy: string; collected: string; arrears: string };

type OverdueInvoice = {
  _id:            string;
  tenant?:        { name?: string } | string | null;
  tenantName?:    string;
  amount:         number;
  adjustedAmount?: number;
  outstanding?:   number;
  computedStatus?: string;
  status?:        string;
  invoiceNumber?: string;
  category?:      string;
  dueDate?:       string;
  createdAt?:     string;
};

/** Pressable alert line (pending maintenance, unmatched M-Pesa). */
function AlertLink({ icon, text, tone, onPress }: { icon: string; text: string; tone: Tone; onPress: () => void }) {
  const t = tones[tone];
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [styles.alert, { backgroundColor: t.bg, borderColor: t.border }, pressed && { opacity: 0.8 }]}
    >
      <Ionicons name={icon as any} size={16} color={t.fg} />
      <Text style={[styles.alertText, { color: t.fg }]}>{text}</Text>
      <Ionicons name="chevron-forward" size={14} color={t.fg} />
    </Pressable>
  );
}

export default function PMSDashboard() {
  const T = useTerms();
  const { user, company } = useSelector((st: RootState) => st.auth);
  const canUnits = hasCompanyPermission(user, company, 'units', 'view', 'propertyManagement');
  const actions = useMemo(() => quickActions(T).filter((a) => a.needs !== 'units' || canUnits), [T, canUnits]);
  const router = useRouter();

  const [loading,         setLoading]         = useState(true);
  const [refreshing,      setRefreshing]       = useState(false);
  const [kpi,             setKpi]             = useState<KPI | null>(null);
  const [maintPending,    setMaintPending]    = useState(0);
  const [mpesaUnmatched,  setMpesaUnmatched]  = useState(0);
  const [inspectScheduled, setInspectScheduled] = useState(0);
  const [overdueInvoices, setOverdueInvoices] = useState<OverdueInvoice[]>([]);
  const [overdueCount,    setOverdueCount]    = useState(0);
  const [loadError,       setLoadError]       = useState<string | null>(null);

  const load = useCallback(async () => {
    // Each part fills in as soon as it arrives, so one slow figure never holds up the page.
    const summary = api.get('/dashboard/summary').then(({ data: d }) => {
      setKpi({
        occupancy: `${Math.min(100, Math.round(d.occupancyRate ?? 0))}%`,
        collected: d.collectedThisMonth == null ? '—' : fmtK(Number(d.collectedThisMonth)),
        arrears:   d.outstandingArrears == null ? '—' : fmtK(Number(d.outstandingArrears)),
      });
      setOverdueCount(Number(d.overdueInvoiceCount ?? 0));
    });
    const maintenance = api.get('/maintenances', { params: { status: 'pending', limit: 1 } })
      .then(({ data }) => setMaintPending(data?.total ?? 0));
    // still to match, across every channel the company uses (M-Pesa, Co-op, KCB)
    const mpesa = pendingPayments().then(setMpesaUnmatched);
    // "Overdue" is the server's own rule (unpaid, past due + the company's grace days, never reversed
    // or cancelled) — the same one behind the overdue count shown beside this list.
    const overdue = api.get('/tenant-invoices', { params: { status: 'Overdue', limit: 40, includeSnapshots: 'true' } })
      .then(({ data }) => {
        const rows: OverdueInvoice[] = data?.data ?? [];
        const now = Date.now();
        const balance = (i: OverdueInvoice) => Number(i.outstanding ?? i.adjustedAmount ?? i.amount ?? 0);
        // Truly overdue only (due date passed, still owing), oldest first.
        setOverdueInvoices(
          rows
            .filter(i => !isVoidedStatus(i.status) && !isVoidedStatus(i.computedStatus))
            .filter(i => i.dueDate && new Date(i.dueDate).getTime() < now && balance(i) > 0.009)
            .sort((a, b) => new Date(a.dueDate as string).getTime() - new Date(b.dueDate as string).getTime())
            .slice(0, 5),
        );
      });
    const inspections = api.get('/inspections', { params: { status: 'scheduled', limit: 1 } })
      .then(({ data }) => setInspectScheduled(data?.total ?? 0));

    const [first, ...rest] = await Promise.allSettled([summary, maintenance, mpesa, overdue, inspections]);
    // Every request failed -> show a real error instead of a dashboard full of dashes.
    setLoadError(first.status === 'rejected' && rest.every(r => r.status === 'rejected')
      ? apiError(first.reason, 'Could not load the dashboard.') : null);
    setLoading(false);
    setRefreshing(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  const onRefresh = () => { setRefreshing(true); load(); };

  const title = <Stack.Screen options={{ title: 'Property Management' }} />;

  if (!loading && loadError && !kpi) {
    return (
      <>
        {title}
        <Screen><ErrorState message={loadError} onRetry={() => { setLoading(true); load(); }} /></Screen>
      </>
    );
  }

  const badges: Record<string, number> = { maint: maintPending, mpesa: mpesaUnmatched, inspect: inspectScheduled };
  const waiting = loading ? '…' : '—';
  const kpiItems = [
    { label: 'Occupancy', value: kpi?.occupancy ?? waiting },
    { label: 'Collected', value: kpi?.collected ?? waiting, caption: 'this month' },
    { label: 'Arrears',   value: kpi?.arrears ?? waiting, caption: 'outstanding' },
  ];

  return (
    <>
      {title}
      <Screen>
        <ScrollView
          contentContainerStyle={styles.scroll}
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={theme.color.primary} />}
        >
          {/* KPI strip — white card with a thin green top rule, like SummaryHeader */}
          <View style={styles.kpiCard}>
            {kpiItems.map((k, i) => (
              <View key={k.label} style={[styles.kpi, i > 0 && styles.kpiDivider]}>
                <Text style={theme.type.overline} numberOfLines={1}>{k.label}</Text>
                <Text style={styles.kpiValue} numberOfLines={1} adjustsFontSizeToFit>{k.value}</Text>
                {k.caption ? <Text style={styles.kpiCaption} numberOfLines={1}>{k.caption}</Text> : null}
              </View>
            ))}
          </View>

          {maintPending > 0 || mpesaUnmatched > 0 ? (
            <View style={styles.alerts}>
              {maintPending > 0 ? (
                <AlertLink
                  icon="construct-outline"
                  tone="danger"
                  text={`${maintPending} maintenance request${maintPending === 1 ? '' : 's'} pending`}
                  onPress={() => router.push('/pms/maintenance' as any)}
                />
              ) : null}
              {mpesaUnmatched > 0 ? (
                <AlertLink
                  icon="wallet-outline"
                  tone="warning"
                  text={`${mpesaUnmatched} payment${mpesaUnmatched === 1 ? '' : 's'} not matched`}
                  onPress={() => router.push('/pms/collections' as any)}
                />
              ) : null}
            </View>
          ) : null}

          {overdueInvoices.length > 0 ? (
            <Section
              title={`Overdue invoices${overdueCount > 0 ? ` · ${overdueCount}` : ''}`}
              padded={false}
              right={
                <Pressable hitSlop={10} onPress={() => router.push('/pms/invoices?status=Issued' as any)} accessibilityRole="button">
                  <Text style={styles.seeAll}>See all</Text>
                </Pressable>
              }
            >
              {overdueInvoices.map((inv, i) => {
                const tenantName =
                  inv.tenant && typeof inv.tenant === 'object'
                    ? (inv.tenant.name ?? T.tenant)
                    : (inv.tenantName ?? T.tenant);
                const age = ageInDays(inv.dueDate || inv.createdAt);
                return (
                  <View key={inv._id}>
                    {i > 0 ? <RowSeparator /> : null}
                    <ListRow
                      title={tenantName}
                      subtitle={age !== null && age > 0 ? `${age} day${age === 1 ? '' : 's'} overdue` : null}
                      amount={fmtKES(Math.abs(inv.outstanding ?? inv.adjustedAmount ?? inv.amount ?? 0))}
                      amountTone="danger"
                      chevron
                      onPress={() => router.push(invoiceDetailRoute(inv))}
                    />
                  </View>
                );
              })}
            </Section>
          ) : null}

          <Text style={styles.sectionLabel}>Quick access</Text>
          <View style={styles.grid}>
            {actions.map((action, i) => {
              const count = action.badgeKey ? (badges[action.badgeKey] ?? 0) : 0;
              return (
                <Pressable
                  key={action.label}
                  style={({ pressed }) => [styles.tile, i % 3 !== 2 && { marginRight: '2%' }, pressed && styles.tilePressed]}
                  onPress={() => router.push(action.route as any)}
                  accessibilityRole="button"
                  accessibilityLabel={count > 0 ? `${action.label}, ${count} waiting` : action.label}
                >
                  <View>
                    <View style={styles.tileIcon}>
                      <Ionicons name={action.icon as any} size={21} color={theme.color.primary} />
                    </View>
                    {count > 0 ? (
                      <View style={styles.badge}>
                        <Text style={styles.badgeText}>{count > 99 ? '99+' : count}</Text>
                      </View>
                    ) : null}
                  </View>
                  <Text style={styles.tileLabel} numberOfLines={2}>{action.label}</Text>
                </Pressable>
              );
            })}
          </View>
        </ScrollView>
      </Screen>
    </>
  );
}

const { color, radius, space } = theme;
const styles = StyleSheet.create({
  scroll: { padding: space.lg, paddingBottom: 40, gap: space.md },

  kpiCard: {
    flexDirection: 'row', backgroundColor: color.surface, paddingVertical: space.lg,
    borderWidth: StyleSheet.hairlineWidth, borderColor: color.border, borderRadius: radius.md,
    borderTopWidth: 3, borderTopColor: color.primary,
  },
  kpi:        { flex: 1, paddingHorizontal: space.md, gap: 3 },
  kpiDivider: { borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: color.border },
  kpiValue:   { fontSize: 20, fontWeight: '800', color: color.text, fontVariant: ['tabular-nums'], letterSpacing: -0.3 },
  kpiCaption: { fontSize: 11, color: color.textFaint },

  alerts:    { gap: space.sm },
  alert:     { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 44, paddingHorizontal: space.md, borderRadius: radius.sm, borderWidth: StyleSheet.hairlineWidth },
  alertText: { flex: 1, fontSize: 13, fontWeight: '700' },

  seeAll:       { fontSize: 12, fontWeight: '700', color: color.primary },
  sectionLabel: { ...theme.type.overline, marginTop: space.sm },

  grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: space.sm },
  tile: {
    width: '32%', alignItems: 'center', gap: space.sm,
    paddingVertical: space.lg, paddingHorizontal: space.xs,
    backgroundColor: color.surface, borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth, borderColor: color.border,
  },
  tilePressed: { backgroundColor: color.pressed, borderColor: '#C9DDD3' },
  tileIcon:    { width: 42, height: 42, borderRadius: radius.md, backgroundColor: color.primaryTint, alignItems: 'center', justifyContent: 'center' },
  tileLabel:   { fontSize: 12.5, fontWeight: '600', color: color.text, textAlign: 'center' },
  badge: {
    position: 'absolute', top: -6, right: -8, minWidth: 18, height: 18, paddingHorizontal: 4,
    borderRadius: radius.sm, backgroundColor: color.accent, alignItems: 'center', justifyContent: 'center',
    borderWidth: 1.5, borderColor: color.surface,
  },
  badgeText: { fontSize: 9.5, fontWeight: '800', color: '#fff' },
});
