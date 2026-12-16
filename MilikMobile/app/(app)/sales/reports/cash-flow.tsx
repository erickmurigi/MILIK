import { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, RefreshControl } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { ErrorBanner } from '../../../../components/ui/PmsStates';
import { Screen, Section, ListRow, RowSeparator, ErrorState, theme } from '../../../../components/milik';
import type { Tone } from '../../../../components/milik';
import { useReloadOnFocus } from '../../../../hooks/usePmsList';
import { fmtDate, fmtKES } from '../../../../utils/pmsFormat';
import { refName, saleError } from '../../../../utils/sales';

type Item = { _id: string; dueDate?: string; expectedAmount?: number; description?: string; installmentNumber?: number;
  deal?: { _id?: string; dealNumber?: string; listing?: { title?: string }; buyer?: { fullName?: string } } };
type Bucket = { count: number; amount: number; items: Item[]; hasMore: boolean };
type Resp = Record<'overdue' | 'next30' | 'next60' | 'next90' | 'beyond90', Bucket> & { totalPipeline: number };

const BUCKETS: { key: keyof Omit<Resp, 'totalPipeline'>; label: string; tone?: Tone }[] = [
  { key: 'overdue', label: 'Overdue', tone: 'danger' },
  { key: 'next30', label: 'Next 30 days' },
  { key: 'next60', label: '31–60 days' },
  { key: 'next90', label: '61–90 days' },
  { key: 'beyond90', label: 'Beyond 90 days' },
];

export default function CashFlowForecastScreen() {
  const router = useRouter();
  const [resp, setResp] = useState<Resp | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const reqRef = useRef(0);

  const load = useCallback(async (mode: 'initial' | 'refresh' | 'silent') => {
    const id = ++reqRef.current;
    if (mode === 'initial') setLoading(true);
    if (mode === 'refresh') setRefreshing(true);
    try {
      const { data } = await api.get('/sale/reports/cash-flow');
      if (id !== reqRef.current) return;
      setResp(data ?? null);
      setError(null);
    } catch (err) {
      if (id !== reqRef.current) return;
      setError(saleError(err, 'Could not load the cash flow forecast.'));
    } finally {
      if (id === reqRef.current) { setLoading(false); setRefreshing(false); }
    }
  }, []);

  useEffect(() => { load('initial'); }, [load]);
  useReloadOnFocus(useCallback(() => load('silent'), [load]));

  const toggle = (k: string) => setExpanded(prev => {
    const next = new Set(prev);
    next.has(k) ? next.delete(k) : next.add(k);
    return next;
  });

  if (loading && !resp && !error) return <MilikLoader fullscreen />;
  if (error && !resp) return <Screen><ErrorState message={error} onRetry={() => load('initial')} /></Screen>;

  return (
    <Screen>
      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={theme.color.primary} />}
      >
        {error ? <View style={{ marginHorizontal: -space.lg }}><ErrorBanner message={error} onRetry={() => load('initial')} /></View> : null}
        {resp ? (
          <Section title="Total pipeline">
            <View style={styles.body}>
              <Text style={theme.type.amount}>{fmtKES(resp.totalPipeline)}</Text>
              <Text style={styles.caption}>Expected instalments still to collect</Text>
            </View>
          </Section>
        ) : null}

        <Section title="By due date" padded={false}>
          {BUCKETS.filter(b => resp?.[b.key]).map((b, i) => {
            const bucket = resp![b.key];
            const open = expanded.has(b.key);
            return (
              <View key={b.key}>
                {i > 0 ? <RowSeparator /> : null}
                <ListRow
                  title={b.label}
                  subtitle={`${bucket.count} instalment${bucket.count === 1 ? '' : 's'}`}
                  amount={fmtKES(bucket.amount)}
                  amountTone={b.tone}
                  right={<Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={16} color={theme.color.textFaint} />}
                  onPress={() => toggle(b.key)}
                />
                {open ? (
                  <View style={styles.items}>
                    {bucket.items.length === 0 ? <Text style={styles.caption}>Nothing in this bucket.</Text> : bucket.items.map(it => (
                      <Pressable
                        key={it._id}
                        style={({ pressed }) => [styles.itemRow, pressed && it.deal?._id ? { backgroundColor: theme.color.pressed } : null]}
                        disabled={!it.deal?._id}
                        onPress={() => router.push(`/sales/deals/${it.deal!._id}` as any)}
                      >
                        <View style={{ flex: 1 }}>
                          <Text style={styles.itemLine} numberOfLines={1}>{it.deal?.dealNumber || '—'} · {refName(it.deal?.buyer, 'fullName') || '—'}</Text>
                          <Text style={styles.itemSub} numberOfLines={1}>Due {fmtDate(it.dueDate)} · {it.description || `Instalment #${it.installmentNumber ?? ''}`}</Text>
                        </View>
                        <Text style={styles.itemAmount}>{fmtKES(it.expectedAmount)}</Text>
                      </Pressable>
                    ))}
                    {bucket.hasMore ? <Text style={styles.caption}>More not shown here.</Text> : null}
                  </View>
                ) : null}
              </View>
            );
          })}
        </Section>
      </ScrollView>
    </Screen>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  scroll:     { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
  body:       { paddingVertical: space.md, gap: 2 },
  caption:    { fontSize: 12, color: color.textMuted },
  items:      { backgroundColor: color.surfaceAlt, paddingHorizontal: space.lg, paddingVertical: space.sm, gap: 2, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.divider },
  itemRow:    { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 44, paddingVertical: space.xs },
  itemLine:   { fontSize: 13, fontWeight: '600', color: color.text },
  itemSub:    { fontSize: 11.5, color: color.textMuted, marginTop: 1 },
  itemAmount: { fontSize: 13, fontWeight: '700', color: color.text, fontVariant: ['tabular-nums'] },
});
