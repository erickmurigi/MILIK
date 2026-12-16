import { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, RefreshControl } from 'react-native';
import { useRouter } from 'expo-router';
import api from '../../../services/api';
import { todayISO } from '../../../utils/pmsFormat';
import { Screen, Section, StatStrip, StatusPill, ListRow, RowSeparator, theme, tones } from '../../../components/milik';

const fmt = (n: number) =>
  `KES ${Number(n || 0).toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const fmtShort = (n: number) => {
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `${n < 0 ? '-' : ''}KES ${(abs / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000)     return `${n < 0 ? '-' : ''}KES ${(abs / 1_000).toFixed(0)}K`;
  return fmt(n);
};

type Period  = { _id: string; name: string; status: string; startDate: string; endDate: string };
type Summary = { totalIncome?: number; totalExpenses?: number; netIncome?: number };

const QUICK_ACTIONS = [
  { label: 'Journals',          icon: 'document-text-outline', route: '/accounting/journals' },
  { label: 'Vouchers',          icon: 'receipt-outline',       route: '/accounting/vouchers' },
  { label: 'Requisitions',      icon: 'list-circle-outline',   route: '/accounting/requisitions' },
  { label: 'Petty cash',        icon: 'wallet-outline',        route: '/accounting/petty-cash' },
  { label: 'Reports',           icon: 'bar-chart-outline',     route: '/accounting/reports' },
  { label: 'Chart of accounts', icon: 'layers-outline',        route: '/accounting/chart-of-accounts' },
  { label: 'Service providers', icon: 'business-outline',      route: '/accounting/service-providers' },
] as const;

export default function AccountingDashboard() {
  const router = useRouter();

  const [period,       setPeriod]       = useState<Period | null>(null);
  const [summary,      setSummary]      = useState<Summary | null>(null);
  const [pendingCounts,setPendingCounts]= useState({ journals: 0, vouchers: 0, requisitions: 0 });
  const [loading,      setLoading]      = useState(true);
  const [refreshing,   setRefreshing]   = useState(false);

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true); else setLoading(true);
    const today = todayISO();
    const yearStart = `${today.slice(0, 4)}-01-01`;
    const waiting = (path: string, status: string, key: 'journals' | 'vouchers' | 'requisitions') =>
      api.get(path, { params: { status, limit: 1 } }).then(({ data: d }) =>
        setPendingCounts(c => ({ ...c, [key]: Number(d?.totalCount ?? d?.total ?? d?.count ?? 0) })));
    // Each part fills in as soon as it arrives; the profit and loss is by far the slowest.
    await Promise.allSettled([
      api.get('/accounting-periods', { params: { status: 'open', limit: 1 } }).then(({ data }) => {
        const raw  = data?.data ?? data;
        const list = Array.isArray(raw) ? raw : (raw?.periods ?? []);
        if (list.length) setPeriod(list[0]);
      }),
      // { summary: { totalIncome, totalExpenses, netProfit }, income: { total }, expenses: { total } }
      api.get('/financial-reports/income-statement', { params: { startDate: yearStart, endDate: today } }).then(({ data: d }) =>
        setSummary({
          totalIncome:   Number(d?.summary?.totalIncome   ?? d?.income?.total   ?? 0),
          totalExpenses: Number(d?.summary?.totalExpenses ?? d?.expenses?.total ?? 0),
          netIncome:     Number(d?.summary?.netProfit     ?? 0),
        })),
      waiting('/journals', 'pending_review', 'journals'),
      waiting('/payment-vouchers', 'draft', 'vouchers'),
      waiting('/expense-requisitions', 'submitted', 'requisitions'),
    ]);
    setLoading(false);
    setRefreshing(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  const income   = summary?.totalIncome   ?? 0;
  const expenses = summary?.totalExpenses ?? 0;
  const net      = summary?.netIncome     ?? (income - expenses);
  const totalPending = pendingCounts.journals + pendingCounts.vouchers + pendingCounts.requisitions;
  const pending = [
    { key: 'journals', label: 'Journals to review', count: pendingCounts.journals, icon: 'document-text-outline', route: '/accounting/journals?status=pending_review' },
    { key: 'vouchers', label: 'Draft vouchers', count: pendingCounts.vouchers, icon: 'receipt-outline', route: '/accounting/vouchers?status=draft' },
    { key: 'requisitions', label: 'Submitted requisitions', count: pendingCounts.requisitions, icon: 'list-circle-outline', route: '/accounting/requisitions?status=submitted' },
  ].filter(p => p.count > 0);

  return (
    <Screen>
      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load(true)} tintColor={theme.color.primary} />}
      >
        <Section
          title="Year-to-date profit and loss"
          right={period ? <StatusPill label={period.name} tone={period.status === 'open' ? 'success' : 'warning'} /> : undefined}
        >
          <View style={styles.body}>
            <Text style={[theme.type.amount, net < 0 && { color: tones.danger.fg }]}>
              {summary ? `${net >= 0 ? '' : '−'}${fmt(Math.abs(net))}` : loading ? '…' : '—'}
            </Text>
            <Text style={styles.caption}>
              {summary || loading ? `Net ${net >= 0 ? 'profit' : 'loss'}` : 'Could not load the profit and loss. Pull down to retry.'}{period ? ` · ${fmtDate(period.startDate)} – ${fmtDate(period.endDate)}` : ''}
            </Text>
            <View style={{ marginTop: space.md }}>
              <StatStrip items={[
                { label: 'Income', value: summary ? fmtShort(income) : '—', tone: 'success' },
                { label: 'Expenses', value: summary ? fmtShort(expenses) : '—' },
                { label: 'Net', value: summary ? fmtShort(net) : '—', tone: net >= 0 ? 'success' : 'danger' },
              ]} />
            </View>
          </View>
        </Section>

        {totalPending > 0 ? (
          <Section title="Waiting on you" right={<StatusPill label={String(totalPending)} tone="warning" />} padded={false}>
            {pending.map((p, i) => (
              <View key={p.key}>
                {i > 0 ? <RowSeparator /> : null}
                <ListRow leadingIcon={p.icon as any} title={p.label} amount={String(p.count)} amountTone="warning" chevron onPress={() => router.push(p.route as any)} />
              </View>
            ))}
          </Section>
        ) : null}

        <Section title="Go to" padded={false}>
          {QUICK_ACTIONS.map((a, i) => (
            <View key={a.label}>
              {i > 0 ? <RowSeparator /> : null}
              <ListRow leadingIcon={a.icon as any} title={a.label} chevron onPress={() => router.push(a.route as any)} />
            </View>
          ))}
        </Section>
      </ScrollView>
    </Screen>
  );
}

function fmtDate(d: string) {
  return new Date(d).toLocaleDateString('en-KE', { day: '2-digit', month: 'short', year: 'numeric' });
}

const { color, space } = theme;
const styles = StyleSheet.create({
  scroll:  { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
  body:    { paddingVertical: space.md, gap: 2 },
  caption: { fontSize: 12, color: color.textMuted },
});
