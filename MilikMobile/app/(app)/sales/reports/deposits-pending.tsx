import { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, FlatList, Pressable, RefreshControl } from 'react-native';
import { useRouter } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { ErrorBanner } from '../../../../components/ui/PmsStates';
import {
  Screen, StatStrip, RowSeparator, EmptyState, ErrorState, listStyles, theme, tones,
} from '../../../../components/milik';
import { useReloadOnFocus } from '../../../../hooks/usePmsList';
import { fmtDate, fmtKES } from '../../../../utils/pmsFormat';
import { refName, saleError } from '../../../../utils/sales';

type Row = {
  _id: string; dealNumber?: string; programmeReference?: string;
  buyer?: { fullName?: string; phone?: string };
  listing?: { title?: string; unitNumber?: string; project?: { name?: string } };
  agreedPrice?: number; depositPct?: number; depositAmount?: number;
  confirmed?: number; remaining?: number; dealDate?: string; daysOpen?: number;
};
type Totals = { deposit: number; confirmed: number; remaining: number };

export default function DepositsPendingScreen() {
  const router = useRouter();
  const [rows, setRows] = useState<Row[]>([]);
  const [totals, setTotals] = useState<Totals | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reqRef = useRef(0);

  const load = useCallback(async (mode: 'initial' | 'refresh' | 'silent') => {
    const id = ++reqRef.current;
    if (mode === 'initial') setLoading(true);
    if (mode === 'refresh') setRefreshing(true);
    try {
      const { data } = await api.get('/sale/reports/deposits-pending');
      if (id !== reqRef.current) return;
      setRows(Array.isArray(data?.data) ? data.data : []);
      setTotals(data?.totals ?? null);
      setError(null);
    } catch (err) {
      if (id !== reqRef.current) return;
      setError(saleError(err, 'Could not load deposits pending.'));
    } finally {
      if (id === reqRef.current) { setLoading(false); setRefreshing(false); }
    }
  }, []);

  useEffect(() => { load('initial'); }, [load]);
  useReloadOnFocus(useCallback(() => load('silent'), [load]));

  const renderItem = useCallback(({ item }: { item: Row }) => {
    const pct = item.depositAmount ? Math.round((Number(item.confirmed || 0) / item.depositAmount) * 100) : 0;
    const where = [item.listing?.title || item.listing?.unitNumber, item.listing?.project?.name].filter(Boolean).join(' · ');
    return (
      <Pressable
        style={({ pressed }) => [styles.row, pressed && { backgroundColor: theme.color.pressed }]}
        onPress={() => router.push(`/sales/deals/${item._id}` as any)}
        accessibilityRole="button"
      >
        <View style={styles.rowTop}>
          <View style={{ flex: 1 }}>
            {item.dealNumber ? <Text style={styles.over}>{item.dealNumber}</Text> : null}
            <Text style={styles.title} numberOfLines={1}>{refName(item.buyer, 'fullName') || '—'}</Text>
            {where ? <Text style={styles.sub} numberOfLines={1}>{where}</Text> : null}
          </View>
          <View style={{ alignItems: 'flex-end', gap: 2 }}>
            <Text style={[styles.amount, { color: tones.danger.fg }]}>{fmtKES(item.remaining)}</Text>
            <Text style={styles.sub}>{item.daysOpen ?? 0}d open</Text>
          </View>
        </View>
        <View style={styles.progressWrap}>
          <View style={styles.track}><View style={[styles.fill, { width: `${Math.min(pct, 100)}%` }]} /></View>
          <Text style={styles.progressTxt}>{pct}% of {fmtKES(item.depositAmount)} ({item.depositPct ?? 0}%)</Text>
        </View>
      </Pressable>
    );
  }, [router]);

  if (loading && rows.length === 0 && !error) return <MilikLoader fullscreen />;
  if (error && rows.length === 0) return <Screen><ErrorState message={error} onRetry={() => load('initial')} /></Screen>;

  return (
    <Screen>
      {error ? <ErrorBanner message={error} onRetry={() => load('initial')} /> : null}
      <FlatList
        data={rows}
        keyExtractor={r => r._id}
        renderItem={renderItem}
        ItemSeparatorComponent={RowSeparator}
        contentContainerStyle={listStyles.contentNoFab}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={theme.color.primary} />}
        ListHeaderComponent={totals ? (
          <StatStrip items={[
            { label: 'Total deposit', value: fmtKES(totals.deposit) },
            { label: 'Confirmed', value: fmtKES(totals.confirmed), tone: 'success' },
            { label: 'Remaining', value: fmtKES(totals.remaining), tone: totals.remaining > 0 ? 'danger' : undefined },
          ]} />
        ) : null}
        ListEmptyComponent={<EmptyState icon="checkmark-circle-outline" title="Nothing pending" message="No deposit-only deals are waiting on confirmation." />}
      />
    </Screen>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  row:          { backgroundColor: color.surface, paddingHorizontal: space.lg, paddingVertical: space.md, gap: space.sm },
  rowTop:       { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  over:         theme.type.overline,
  title:        { fontSize: 14.5, fontWeight: '600', color: color.text },
  sub:          { fontSize: 12, color: color.textMuted, marginTop: 1 },
  amount:       { fontSize: 14, fontWeight: '700', fontVariant: ['tabular-nums'] },
  progressWrap: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  track:        { flex: 1, height: 4, borderRadius: 2, backgroundColor: color.surfaceAlt, overflow: 'hidden' },
  fill:         { height: 4, backgroundColor: color.primary },
  progressTxt:  { fontSize: 11.5, color: color.textMuted, fontVariant: ['tabular-nums'] },
});
