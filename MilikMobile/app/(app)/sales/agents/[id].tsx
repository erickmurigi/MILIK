// One agent's performance in a period, read-only: deals dated in the period (count, closed, value sold) and the
// commission raised in it (earned, paid out, still owed), then the deals and commissions themselves.
// One load = the agent's deals and commissions fetched together. The server keeps a signed-in agent to their own
// records whatever id is asked for.
import { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, RefreshControl } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import api from '../../../../services/api';
import { listMemory } from '../../../../services/memory';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { DateField } from '../../../../components/ui/DateField';
import {
  Screen, SummaryHeader, Section, Segmented, StatStrip, FieldRow, ListRow, RowSeparator, Notice, ErrorState, theme,
} from '../../../../components/milik';
import type { Tone } from '../../../../components/milik';
import { useSaleSettings } from '../../../../hooks/useSaleSettings';
import { fmtDate, fmtKES, fmtMoney, QUICK_PERIODS, periodCaption, quickPeriodRange, type QuickPeriod } from '../../../../utils/pmsFormat';
import { DEAL_STATUS_STYLE, refName, saleError } from '../../../../utils/sales';

type Deal = {
  _id: string; dealNumber?: string; status: string; agreedPrice: number; dealDate?: string;
  listing?: { title?: string; listingNumber?: string }; buyer?: { fullName?: string };
};
type Commission = {
  _id: string; commissionNumber?: string; status: string; commissionAmount: number; paidOutAmount?: number; createdAt?: string;
  deal?: { dealNumber?: string }; listing?: { title?: string; listingNumber?: string };
};
type Loaded = { deals: Deal[]; dealTotal: number; comms: Commission[] | null; commTotal: number; commError: string | null };

const LIMIT = 200;
const COMM_STATUS: Record<string, { tone: Tone; label: string }> = {
  pending: { tone: 'warning', label: 'Pending' }, approved: { tone: 'info', label: 'Approved' }, paid: { tone: 'success', label: 'Paid' },
};

export default function AgentDetailScreen() {
  const router = useRouter();
  const { terms: T } = useSaleSettings();
  // period/from/to: the period the agents list was showing when this agent was tapped (this month otherwise)
  const { id, name, number, period: startPeriod, from: startFrom, to: startTo } =
    useLocalSearchParams<{ id: string; name?: string; number?: string; period?: string; from?: string; to?: string }>();

  const [period, setPeriod] = useState<QuickPeriod>(() => (QUICK_PERIODS.some(q => q.key === startPeriod) ? startPeriod as QuickPeriod : 'month'));
  const [custom, setCustom] = useState({ from: startFrom || '', to: startTo || '' });
  const range = quickPeriodRange(period, custom);
  const pickPeriod = (p: QuickPeriod) => { if (p === 'custom') setCustom(range); setPeriod(p); };
  const setDate = (k: 'from' | 'to', v: string) => { setCustom({ ...range, [k]: v }); setPeriod('custom'); };

  const memKey = listMemory.key('sale-agent', `${id}|${range.from}|${range.to}`);
  const [data, setData] = useState<Loaded | undefined>(() => listMemory.read<Loaded>(memKey));
  const [loading, setLoading] = useState(!data);
  const [refreshing, setRefreshing] = useState(!!data);
  // another period: its remembered figures (with the refresh spinner), or the loader. Never another period's figures.
  const [shownKey, setShownKey] = useState(memKey);
  if (shownKey !== memKey) {
    const r = listMemory.read<Loaded>(memKey);
    setShownKey(memKey); setData(r); setLoading(!r); setRefreshing(!!r);
  }
  const [error, setError] = useState<string | null>(null);
  const reqRef = useRef(0);

  // spinners are set by the caller / the period switch: nothing changes state before the requests return
  const load = useCallback(async () => {
    const rid = ++reqRef.current;
    const params = { agentId: id, dateFrom: range.from || undefined, dateTo: range.to || undefined, limit: LIMIT, page: 1 };
    try {
      const [dealsRes, commRes] = await Promise.allSettled([
        api.get('/sale/deals', { params }),
        api.get('/sale/commissions', { params }),
      ]);
      if (rid !== reqRef.current) return;
      if (dealsRes.status === 'rejected') throw dealsRes.reason;
      const next: Loaded = {
        deals: Array.isArray(dealsRes.value.data?.data) ? dealsRes.value.data.data : [],
        dealTotal: Number(dealsRes.value.data?.total) || 0,
        comms: commRes.status === 'fulfilled' && Array.isArray(commRes.value.data?.data) ? commRes.value.data.data : null,
        commTotal: commRes.status === 'fulfilled' ? Number(commRes.value.data?.total) || 0 : 0,
        commError: commRes.status === 'rejected' ? saleError(commRes.reason, 'Commissions could not be loaded.') : null,
      };
      listMemory.save(memKey, next);
      setData(next); setError(null);
    } catch (e) {
      if (rid !== reqRef.current) return;
      setError(saleError(e, 'Could not load this agent.'));
    } finally {
      if (rid === reqRef.current) { setLoading(false); setRefreshing(false); }
    }
  }, [id, range.from, range.to, memKey]);

  // started from a timer callback, so the effect itself never sets state
  useEffect(() => { const t = setTimeout(load, 0); return () => clearTimeout(t); }, [load]);
  const refresh = () => { setRefreshing(true); load(); };

  const title = name || T.saleAgent;
  if (loading && !data) return <Screen><Stack.Screen options={{ title }} /><MilikLoader fullscreen /></Screen>;
  if (!data) return <Screen><Stack.Screen options={{ title }} /><ErrorState message={error ?? 'Could not load this agent.'} onRetry={() => { setLoading(true); load(); }} /></Screen>;

  const closed = data.deals.filter(d => d.status === 'closed');
  const sold = closed.reduce((s, d) => s + Number(d.agreedPrice || 0), 0);
  const comms = data.comms ?? [];
  const earned = comms.reduce((s, c) => s + Number(c.commissionAmount || 0), 0);
  const paid = comms.reduce((s, c) => s + Math.min(Number(c.paidOutAmount || 0), Number(c.commissionAmount || 0)), 0);
  const owed = Math.max(0, earned - paid);
  const cut = data.dealTotal > data.deals.length || data.commTotal > comms.length;
  const caption = periodCaption(period, range);

  return (
    <Screen>
      <Stack.Screen options={{ title }} />
      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={theme.color.primary} />}
      >
        <SummaryHeader overline={number || undefined} title={title} subtitle={caption} amount={fmtKES(sold)} amountCaption="value sold" />

        <Section title="Period" right={<Text style={styles.count}>{caption}</Text>}>
          <View style={styles.body}>
            <Segmented items={QUICK_PERIODS} value={period} onChange={pickPeriod} icon="calendar-outline" />
            {period === 'custom' ? (
              <FieldRow>
                <View style={{ flex: 1 }}><DateField key={`f${range.from}`} label="From" value={range.from} onChange={v => setDate('from', v)} optional /></View>
                <View style={{ flex: 1 }}><DateField key={`t${range.to}`} label="To" value={range.to} onChange={v => setDate('to', v)} optional /></View>
              </FieldRow>
            ) : null}
            <StatStrip items={[
              { label: T.saleDeals, value: String(data.dealTotal) },
              { label: 'Closed', value: String(closed.length) },
              { label: 'Value sold', value: fmtMoney(sold) },
            ]} />
            {data.comms ? (
              <StatStrip items={[
                { label: 'Comm. earned', value: fmtMoney(earned) },
                { label: 'Paid', value: fmtMoney(paid), tone: 'success' },
                { label: 'Owed', value: fmtMoney(owed), tone: owed > 0 ? 'warning' : undefined },
              ]} />
            ) : null}
          </View>
        </Section>

        {error ? <Notice tone="danger" text={error} /> : null}
        {data.commError ? <Notice tone="warning" text={data.commError} /> : null}
        {cut ? <Notice tone="info" text={`Showing the latest ${LIMIT}. Pick a shorter period for exact totals.`} /> : null}

        <Section title={`${T.saleDeals} dated in the period`} right={<Text style={styles.count}>{data.dealTotal}</Text>} padded={false}>
          {data.deals.length ? data.deals.map((d, i) => {
            const sc = DEAL_STATUS_STYLE[d.status] ?? DEAL_STATUS_STYLE.active;
            return (
              <View key={d._id}>
                {i > 0 ? <RowSeparator /> : null}
                <ListRow
                  overline={d.dealNumber}
                  title={refName(d.listing, 'title', 'listingNumber') || '—'}
                  subtitle={[refName(d.buyer, 'fullName'), d.dealDate ? fmtDate(d.dealDate) : null].filter(Boolean).join(' · ') || null}
                  amount={fmtKES(d.agreedPrice)}
                  statusLabel={sc.label}
                  statusTone={sc.tone}
                  chevron
                  onPress={() => router.push(`/sales/deals/${d._id}` as any)}
                />
              </View>
            );
          }) : <Text style={styles.empty}>No {T.saleDeals.toLowerCase()} in this period.</Text>}
        </Section>

        {data.comms ? (
          <Section title="Commissions raised in the period" right={<Text style={styles.count}>{data.commTotal}</Text>} padded={false}>
            {comms.length ? comms.map((c, i) => {
              const st = COMM_STATUS[c.status] ?? COMM_STATUS.pending;
              const part = Number(c.paidOutAmount || 0);
              return (
                <View key={c._id}>
                  {i > 0 ? <RowSeparator /> : null}
                  <ListRow
                    overline={c.commissionNumber}
                    title={c.deal?.dealNumber ? `${T.saleDeal} ${c.deal.dealNumber}` : refName(c.listing, 'title', 'listingNumber') || 'Commission'}
                    subtitle={[c.createdAt ? fmtDate(c.createdAt) : null, part > 0 && c.status !== 'paid' ? `paid ${fmtKES(part)}` : null].filter(Boolean).join(' · ') || null}
                    amount={fmtKES(c.commissionAmount)}
                    statusLabel={st.label}
                    statusTone={st.tone}
                  />
                </View>
              );
            }) : <Text style={styles.empty}>No commission raised in this period.</Text>}
          </Section>
        ) : null}
      </ScrollView>
    </Screen>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  scroll: { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
  body:   { paddingVertical: space.md, gap: space.md },
  count:  { fontSize: 12, color: color.textMuted, fontVariant: ['tabular-nums'] },
  empty:  { fontSize: 13, color: color.textMuted, textAlign: 'center', paddingVertical: space.lg },
});
