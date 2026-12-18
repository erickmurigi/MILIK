import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, FlatList, Pressable, RefreshControl, ScrollView } from 'react-native';
import { useRouter } from 'expo-router';
import api from '../../../../services/api';
import { getPropertyChoices, getZoneChoices } from '../../../../services/lookups';
import MilikLoader from '../../../../components/ui/MilikLoader';
import DropdownFilter from '../../../../components/ui/DropdownFilter';
import { ErrorBanner } from '../../../../components/ui/PmsStates';
import {
  Screen, SearchBar, StatStrip, ListRow, RowSeparator, EmptyState, ErrorState, listStyles, theme,
} from '../../../../components/milik';
import type { Tone } from '../../../../components/milik';
import { apiError, fmtDate, fmtMoney, todayISO } from '../../../../utils/pmsFormat';
import { useTerms, lower } from '../../../../utils/terms';

// Same source as the web "Arrears Aged Analysis" report: GET /financial-reports/ar-aging.
// Outstanding amounts come from the server's receipt-allocation engine, so they match the web exactly.
type BucketKey = 'current' | 'd1_30' | 'd31_60' | 'd61_90' | 'd90plus';

type AgingRow = {
  invoiceId:     string;
  invoiceNumber?: string;
  tenantId?:     string;
  tenantName?:   string;
  propertyName?: string;
  unitName?:     string;
  dueDate?:      string;
  outstanding:   number;
  daysOverdue:   number;
  bucket:        BucketKey;
};
type Report = { rows: AgingRow[]; totals: Record<BucketKey | 'total', number>; asOf?: string };

type TenantGroup = {
  key:        string;
  tenantId?:  string;
  name:       string;
  unit:       string;
  property:   string;
  invoices:   number;
  maxDays:    number;
  byBucket:   Record<BucketKey, number>;
  total:      number;
};

const BUCKETS: { key: BucketKey; label: string }[] = [
  { key: 'current', label: 'Current' },
  { key: 'd1_30',   label: '1–30 d' },
  { key: 'd31_60',  label: '31–60 d' },
  { key: 'd61_90',  label: '61–90 d' },
  { key: 'd90plus', label: '90+ d' },
];

type BucketFilter = 'all' | BucketKey;

const emptyBuckets = (): Record<BucketKey, number> => ({ current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90plus: 0 });

const severityTone = (days: number): Tone => (days > 60 ? 'danger' : days > 0 ? 'warning' : 'neutral');

/** Selectable aging buckets, each showing its total (local; candidate for the shared kit). */
function AgingTabs({ items, value, onChange }: {
  items: { key: BucketFilter; label: string; amount?: number }[]; value: BucketFilter; onChange: (k: BucketFilter) => void;
}) {
  return (
    <View style={styles.agingWrap}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.aging}>
        {items.map(b => {
          const active = b.key === value;
          return (
            <Pressable
              key={b.key}
              onPress={() => onChange(b.key)}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              style={({ pressed }) => [styles.agingCell, pressed && styles.agingPressed]}
            >
              <Text style={[styles.agingLabel, active && styles.agingLabelActive]}>{b.label}</Text>
              {typeof b.amount === 'number' ? (
                <Text style={[styles.agingAmt, active && styles.agingAmtActive]}>{fmtMoney(b.amount)}</Text>
              ) : null}
              <View style={[styles.agingBar, active && styles.agingBarActive]} />
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

export default function DelinquencyScreen() {
  const T = useTerms();
  const router = useRouter();
  const [report,     setReport]     = useState<Report | null>(null);
  const [loading,    setLoading]    = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error,      setError]      = useState<string | null>(null);
  const [search,     setSearch]     = useState('');
  const [bucket,     setBucket]     = useState<BucketFilter>('all');
  const reqRef = useRef(0);

  // Property / zone narrowing (mutually exclusive — picking one clears the other)
  const [properties,      setProperties]      = useState<{ key: string; label: string }[]>([]);
  const [propFilterId,    setPropFilterId]    = useState('');
  const [zones,           setZones]           = useState<{ key: string; label: string }[]>([]);
  const [zoneFilter,      setZoneFilter]      = useState('');

  useEffect(() => {
    getPropertyChoices()
      .then((rows) =>
        setProperties(rows.map((p: { _id: string; propertyName?: string }) => ({
          key: p._id, label: p.propertyName ?? '',
        })))
      )
      .catch(() => {});
    getZoneChoices()
      .then((rows) =>
        setZones(rows.map((z: { _id: string; name: string }) => ({
          key: z.name, label: z.name,
        })))
      )
      .catch(() => {});
  }, []);

  const load = useCallback(async (mode: 'initial' | 'refresh' = 'initial') => {
    const id = ++reqRef.current;
    if (mode === 'refresh') setRefreshing(true); else setLoading(true);
    try {
      const params: Record<string, string> = { asOf: todayISO() };
      if (propFilterId) params.property = propFilterId;
      else if (zoneFilter) params.zone = zoneFilter;
      // Same 2-minute allowance as the web: the report recomputes allocations for every tenant with open invoices.
      const { data } = await api.get('/financial-reports/ar-aging', { params, timeout: 120_000 });
      if (id !== reqRef.current) return;
      setReport({
        rows:   Array.isArray(data?.rows) ? data.rows : [],
        totals: { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90plus: 0, total: 0, ...(data?.totals ?? {}) },
        asOf:   data?.asOf,
      });
      setError(null);
    } catch (err) {
      if (id !== reqRef.current) return;
      setError(apiError(err, 'Could not load the arrears report.'));
    } finally {
      if (id === reqRef.current) { setLoading(false); setRefreshing(false); }
    }
  }, [propFilterId, zoneFilter]);

  useEffect(() => { load(); }, [load]);

  // One row per tenant, summing every open invoice / debit note.
  const groups = useMemo<TenantGroup[]>(() => {
    const map = new Map<string, TenantGroup>();
    for (const r of report?.rows ?? []) {
      const key = r.tenantId ? String(r.tenantId) : `name:${r.tenantName ?? ''}`;
      let g = map.get(key);
      if (!g) {
        g = {
          key, tenantId: r.tenantId,
          name: r.tenantName && r.tenantName !== '—' ? r.tenantName : 'Unknown tenant',
          unit: r.unitName && r.unitName !== '—' ? r.unitName : '',
          property: r.propertyName && r.propertyName !== '—' ? r.propertyName : '',
          invoices: 0, maxDays: 0, byBucket: emptyBuckets(), total: 0,
        };
        map.set(key, g);
      }
      const amt = Number(r.outstanding || 0);
      g.invoices += 1;
      g.total += amt;
      g.byBucket[r.bucket] = (g.byBucket[r.bucket] ?? 0) + amt;
      g.maxDays = Math.max(g.maxDays, Number(r.daysOverdue || 0));
    }
    return [...map.values()];
  }, [report]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rows = groups
      .filter(g => (bucket === 'all' ? g.total > 0 : g.byBucket[bucket] > 0))
      .filter(g => !q || g.name.toLowerCase().includes(q) || g.unit.toLowerCase().includes(q) || g.property.toLowerCase().includes(q))
      .map(g => ({ g, shown: bucket === 'all' ? g.total : g.byBucket[bucket] }));
    rows.sort((a, b) => b.shown - a.shown);
    return rows;
  }, [groups, bucket, search]);

  const propertyOptions = useMemo(() => [{ key: '', label: 'All properties' }, ...properties], [properties]);
  const zoneOptions = useMemo(() => [{ key: '', label: 'All zones' }, ...zones], [zones]);
  // Property and zone are mutually exclusive — picking one clears the other.
  const pickProperty = (k: string) => { setPropFilterId(k); if (k) setZoneFilter(''); };
  const pickZone = (k: string) => { setZoneFilter(k); if (k) setPropFilterId(''); };

  const shownTotal = useMemo(() => visible.reduce((s, r) => s + r.shown, 0), [visible]);

  const renderItem = ({ item }: { item: { g: TenantGroup; shown: number } }) => {
    const { g, shown } = item;
    const days = g.maxDays;
    return (
      <ListRow
        title={g.name}
        subtitle={[g.unit, g.property].filter(Boolean).join(' · ') || null}
        meta={`${g.invoices} open ${g.invoices === 1 ? 'item' : 'items'}`}
        amount={`KES ${fmtMoney(shown)}`}
        statusLabel={days > 0 ? `${days}d overdue` : 'Due today'}
        statusTone={severityTone(days)}
        onPress={g.tenantId ? () => router.push(`/pms/tenants/${g.tenantId}` as any) : undefined}
      />
    );
  };

  const agingItems = ([{ key: 'all', label: 'All' }, ...BUCKETS] as { key: BucketFilter; label: string }[]).map(b => ({
    ...b,
    amount: report ? (b.key === 'all' ? report.totals.total : report.totals[b.key]) : undefined,
  }));
  const filtered = !!(search || bucket !== 'all');

  return (
    <Screen>
      <SearchBar value={search} onChangeText={setSearch} placeholder={`${T.tenant}, ${lower(T.unit)} or ${lower(T.property)}`} />
      <View style={styles.toolbar}>
        <DropdownFilter title={T.property} value={propFilterId} options={propertyOptions} onChange={pickProperty} style={styles.toolbarFilter} />
        <DropdownFilter title="Zone" value={zoneFilter} options={zoneOptions} onChange={pickZone} style={styles.toolbarFilter} />
      </View>
      <StatStrip
        items={[
          { label: 'Total arrears', value: `KES ${fmtMoney(shownTotal)}`, tone: shownTotal > 0 ? 'danger' : undefined },
          { label: T.tenants, value: String(visible.length) },
          ...(report?.asOf ? [{ label: 'As of', value: fmtDate(report.asOf) }] : []),
        ]}
      />
      <AgingTabs items={agingItems} value={bucket} onChange={setBucket} />

      {loading ? (
        <MilikLoader fullscreen />
      ) : error && !report ? (
        <ErrorState message={error} onRetry={() => load()} />
      ) : (
        <FlatList
          data={visible}
          keyExtractor={item => item.g.key}
          renderItem={renderItem}
          ItemSeparatorComponent={RowSeparator}
          contentContainerStyle={listStyles.contentNoFab}
          keyboardShouldPersistTaps="handled"
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={theme.color.primary} />
          }
          ListHeaderComponent={error ? <ErrorBanner message={error} onRetry={() => load('refresh')} /> : null}
          ListEmptyComponent={
            <EmptyState
              icon={filtered ? 'search-outline' : 'checkmark-circle-outline'}
              title={filtered ? 'No matches' : 'All clear'}
              message={filtered ? 'No tenants match the current filters.' : 'No tenants with outstanding balances.'}
            />
          }
        />
      )}
    </Screen>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  toolbar:       { flexDirection: 'row', gap: space.sm, paddingHorizontal: space.lg, paddingBottom: space.sm, backgroundColor: color.surface },
  toolbarFilter: { flex: 1, height: 40 },

  agingWrap:        { backgroundColor: color.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.border },
  aging:            { paddingHorizontal: space.sm },
  agingCell:        { paddingHorizontal: space.md, paddingTop: 10, minWidth: 72 },
  agingPressed:     { backgroundColor: color.pressed },
  agingLabel:       { fontSize: 12, fontWeight: '600', color: color.textMuted },
  agingLabelActive: { color: color.primary, fontWeight: '800' },
  agingAmt:         { fontSize: 12.5, fontWeight: '700', color: color.textSecondary, fontVariant: ['tabular-nums'], marginTop: 2, paddingBottom: 8 },
  agingAmtActive:   { color: color.text },
  agingBar:         { height: 2.5, borderRadius: 1, backgroundColor: 'transparent' },
  agingBarActive:   { backgroundColor: color.accent },
});
