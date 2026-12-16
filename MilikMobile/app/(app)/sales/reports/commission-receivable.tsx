import { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, RefreshControl } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { ErrorBanner } from '../../../../components/ui/PmsStates';
import { Screen, Section, StatStrip, ListRow, RowSeparator, KeyValue, EmptyState, ErrorState, theme } from '../../../../components/milik';
import { useReloadOnFocus } from '../../../../hooks/usePmsList';
import { fmtDate, fmtKES } from '../../../../utils/pmsFormat';
import { saleError } from '../../../../utils/sales';

type Payer = {
  owner: { _id: string; fullName?: string; ownerNumber?: string };
  outstanding: number; onAccount: number; net: number; oldestEarnedAt?: string | null;
  buckets: { current: number; d1_30: number; d31_60: number; d61_90: number; d90plus: number };
};
type Totals = { outstanding: number; onAccount: number; net: number };
type Resp = { asOf: string; payers: Payer[]; totals: Totals };

const BUCKET_LABEL: Record<string, string> = { current: 'Current', d1_30: '1–30d', d31_60: '31–60d', d61_90: '61–90d', d90plus: '90d+' };

export default function CommissionReceivableScreen() {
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
      const { data } = await api.get('/sale/reports/commission-receivable');
      if (id !== reqRef.current) return;
      setResp(data ?? null);
      setError(null);
    } catch (err) {
      if (id !== reqRef.current) return;
      setError(saleError(err, 'Could not load commission receivable.'));
    } finally {
      if (id === reqRef.current) { setLoading(false); setRefreshing(false); }
    }
  }, []);

  useEffect(() => { load('initial'); }, [load]);
  useReloadOnFocus(useCallback(() => load('silent'), [load]));

  const toggle = (id: string) => setExpanded(prev => {
    const next = new Set(prev);
    next.has(id) ? next.delete(id) : next.add(id);
    return next;
  });

  if (loading && !resp && !error) return <MilikLoader fullscreen />;
  if (error && !resp) return <Screen><ErrorState message={error} onRetry={() => load('initial')} /></Screen>;

  const payers = resp?.payers ?? [];

  return (
    <Screen>
      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={theme.color.primary} />}
      >
        {error ? <View style={{ marginHorizontal: -space.lg }}><ErrorBanner message={error} onRetry={() => load('initial')} /></View> : null}
        {resp ? (
          <Section title="Totals" right={<Text style={styles.asOf}>As of {fmtDate(resp.asOf)}</Text>}>
            <View style={styles.body}>
              <StatStrip items={[
                { label: 'Outstanding', value: fmtKES(resp.totals.outstanding) },
                { label: 'On account', value: fmtKES(resp.totals.onAccount), tone: 'info' },
                { label: 'Net owed', value: fmtKES(resp.totals.net), tone: resp.totals.net > 0 ? 'danger' : undefined },
              ]} />
            </View>
          </Section>
        ) : null}

        {payers.length === 0 ? (
          <EmptyState icon="checkmark-circle-outline" title="Nothing owed" message="No payer owes any commission." />
        ) : (
          <Section title="By payer" padded={false}>
            {payers.map((p, i) => {
              const open = expanded.has(p.owner._id);
              const aging = Object.entries(p.buckets).filter(([, v]) => v > 0.5).map(([k, v]) => `${BUCKET_LABEL[k] || k} ${fmtKES(v)}`).join(' · ');
              return (
                <View key={p.owner._id}>
                  {i > 0 ? <RowSeparator /> : null}
                  <ListRow
                    overline={p.owner.ownerNumber}
                    title={p.owner.fullName || '—'}
                    subtitle={aging || null}
                    amount={fmtKES(p.net)}
                    amountTone={p.net > 0 ? 'danger' : undefined}
                    right={<Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={16} color={theme.color.textFaint} />}
                    onPress={() => toggle(p.owner._id)}
                  />
                  {open ? (
                    <View style={styles.detail}>
                      <KeyValue label="Outstanding" value={fmtKES(p.outstanding)} />
                      <KeyValue label="On account" value={fmtKES(p.onAccount)} last={!p.oldestEarnedAt} />
                      {p.oldestEarnedAt ? <KeyValue label="Oldest earned" value={fmtDate(p.oldestEarnedAt)} last /> : null}
                    </View>
                  ) : null}
                </View>
              );
            })}
          </Section>
        )}
      </ScrollView>
    </Screen>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  scroll: { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
  body:   { paddingVertical: space.md },
  asOf:   { fontSize: 12, color: color.textMuted },
  detail: { backgroundColor: color.surfaceAlt, paddingHorizontal: space.lg, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.divider },
});
