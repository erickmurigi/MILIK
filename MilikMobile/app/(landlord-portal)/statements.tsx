import { useState, useEffect, useCallback, useMemo } from 'react';
import { View, Text, FlatList, StyleSheet, ActivityIndicator, RefreshControl } from 'react-native';
import landlordPortalApi from '../../services/landlordPortalApi';
import MilikLoader from '../../components/ui/MilikLoader';
import DropdownFilter from '../../components/ui/DropdownFilter';
import {
  Screen, Section, KeyValue, Segmented, StatusPill, Notice, ListRow, RowSeparator, EmptyState, ErrorState,
  listStyles, theme, humanizeStatus,
} from '../../components/milik';
import type { Tone } from '../../components/milik';
import { apiError } from '../../utils/pmsFormat';

const fmt = (n: number) => `KES ${Number(n || 0).toLocaleString('en-KE', { minimumFractionDigits: 2 })}`;
const fmtD = (d: string) => d ? new Date(d).toLocaleDateString('en-KE', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';

const STATUS_TONE: Record<string, Tone> = {
  approved: 'brand',
  sent:     'success',
  revised:  'warning',
};

const PERIODS: { key: 'this_month' | 'last_month'; label: string }[] = [
  { key: 'this_month', label: 'This month' },
  { key: 'last_month', label: 'Last month' },
];

// A live, unsaved snapshot computed from the same engine the staff "Generate" workspace
// uses — never a saved/approved statement, so it's rendered separately and labeled as such.
function LiveSnapshot() {
  const [properties, setProperties] = useState<any[]>([]);
  const [propertyId, setPropertyId] = useState('');
  const [period, setPeriod] = useState<'this_month' | 'last_month'>('this_month');
  const [snapshot, setSnapshot] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const loadProperties = useCallback(async () => {
    try {
      const { data } = await landlordPortalApi.get('/landlord-portal/properties');
      const list = data?.data || [];
      setProperties(list);
      if (list.length) setPropertyId((prev) => prev || list[0]._id);
    } catch {}
  }, []);

  useEffect(() => { loadProperties(); }, [loadProperties]);

  const loadSnapshot = useCallback(async () => {
    if (!propertyId) return;
    setLoading(true);
    setError(false);
    try {
      // Runs the full statement-generation engine live (no pre-computed rows) — can
      // genuinely exceed the api instance's default 30s timeout for an older property.
      const { data } = await landlordPortalApi.get(`/landlord-portal/live-statement?propertyId=${propertyId}&period=${period}`, { timeout: 60000 });
      setSnapshot(data?.data || null);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [propertyId, period]);

  useEffect(() => { loadSnapshot(); }, [loadSnapshot]);

  const propertyOptions = useMemo(
    () => properties.map((p) => ({ key: p._id as string, label: (p.propertyCode || p.propertyName) as string })),
    [properties],
  );

  if (!properties.length) return null;

  return (
    <Section title="Live snapshot" right={<StatusPill size="sm" label="Unapproved" tone="warning" />} padded={false}>
      {properties.length > 1 ? (
        <View style={styles.snapFilter}>
          <DropdownFilter title="Property" value={propertyId} options={propertyOptions} onChange={setPropertyId} style={styles.snapDropdown} />
        </View>
      ) : null}
      <Segmented items={PERIODS} value={period} onChange={setPeriod} icon="calendar-outline" />

      <View style={styles.snapBody}>
        {loading ? (
          <ActivityIndicator color={theme.color.primary} style={{ paddingVertical: theme.space.lg }} />
        ) : error ? (
          <Text style={styles.muted}>Could not load the live snapshot.</Text>
        ) : snapshot ? (
          <>
            <KeyValue label="Opening" value={fmt(snapshot.openingBalance)} />
            <KeyValue label="Net for period" value={fmt(snapshot.periodNet)} />
            <KeyValue label="Closing" value={fmt(snapshot.closingBalance)} strong last />
          </>
        ) : null}
      </View>
    </Section>
  );
}

export default function LandlordPortalStatements() {
  const [statements, setStatements] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const { data } = await landlordPortalApi.get('/landlord-portal/statements?limit=50');
      setStatements(data?.data?.statements || []);
      setError(null);
    } catch (err) {
      setError(apiError(err, 'Could not load statements.'));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const onRefresh = () => { setRefreshing(true); load(); };

  if (loading) {
    return <Screen edges={[]}><MilikLoader fullscreen /></Screen>;
  }

  return (
    <Screen edges={[]}>
      <FlatList
        contentContainerStyle={listStyles.contentNoFab}
        data={statements}
        keyExtractor={(item) => item._id}
        ItemSeparatorComponent={RowSeparator}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={theme.color.primary} />}
        ListHeaderComponent={
          <View style={styles.header}>
            <LiveSnapshot />
            <Notice text="For a full PDF statement, visit the web portal." />
            {statements.length > 0 ? <Text style={styles.overline}>Statements</Text> : null}
          </View>
        }
        ListEmptyComponent={
          error
            ? <ErrorState message={error} onRetry={() => { setLoading(true); load(); }} />
            : <EmptyState icon="document-text-outline" title="No statements found" message="Approved statements will appear here." />
        }
        renderItem={({ item }) => (
          <ListRow
            title={`${fmtD(item.periodStart)} – ${fmtD(item.periodEnd)}`}
            subtitle={item.property?.propertyCode ? `${item.property.propertyCode} – ${item.property.propertyName}` : null}
            meta={`Closing ${fmt(item.closingBalance)}`}
            amount={fmt(item.periodNet)}
            statusLabel={humanizeStatus(item.status)}
            statusTone={STATUS_TONE[item.status] ?? 'neutral'}
          />
        )}
      />
    </Screen>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  header:       { padding: space.lg, gap: space.md },
  overline:     { ...theme.type.overline, marginTop: space.xs },
  muted:        { fontSize: 13, color: color.textMuted, paddingVertical: space.md },
  snapFilter:   { paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: space.xs },
  snapDropdown: { height: 40 },
  snapBody:     { paddingHorizontal: space.lg },
});
