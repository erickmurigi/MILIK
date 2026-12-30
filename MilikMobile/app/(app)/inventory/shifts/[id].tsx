// One till shift: the X-Read (a mid-shift reading, nothing is closed) while open, the Z-Read once closed. Takings by
// payment method, refunds, the cash the drawer should hold and, when closed, what was counted and the difference.
// A cashier without "see expected cash" gets counts only while the shift is open (blind close).
import { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, RefreshControl } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import api from '../../../../services/api';
import MilikLoader from '../../../../components/ui/MilikLoader';
import { Screen, SummaryHeader, Section, KeyValue, ListRow, RowSeparator, Notice, ErrorState, theme } from '../../../../components/milik';
import { fmtDateTime, fmtKES } from '../../../../utils/pmsFormat';
import {
  TILL_MOVE_LABEL, invError, nameOf, payLabel, signedMoney, userName, varianceText, type PosSession, type TillMovement, type XReadSummary,
} from '../../../../utils/inventory';

export default function ShiftScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [d, setD] = useState<{ session: PosSession; movements: TillMovement[]; summary: XReadSummary } | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (refresh = false) => {
    if (refresh) setRefreshing(true);
    try {
      const { data } = await api.get(`/pos/sessions/${id}/x-read`);
      const x = data?.data;
      if (x?.session) { setD({ session: x.session, movements: Array.isArray(x.movements) ? x.movements : [], summary: x.summary ?? {} }); setError(null); }
      else setError('Shift not found.');
    } catch (e) {
      setError(invError(e, 'Could not load the shift.'));
    } finally { setLoading(false); setRefreshing(false); }
  }, [id]);
  useEffect(() => { load(); }, [load]);

  if (loading) return <MilikLoader fullscreen />;
  if (!d) return <Screen><ErrorState message={error ?? 'Shift not found.'} onRetry={() => load()} /></Screen>;

  const { session: ses, summary: s, movements } = d;
  const open = ses.status === 'open';
  const closed = ses.status === 'closed';
  const blind = !!s.blind;
  const v = Number(s.cashVariance || 0);
  const other = Object.entries(s.otherSales ?? {}).filter(([, a]) => Number(a));

  return (
    <Screen>
      <Stack.Screen options={{ title: open ? 'X-Read' : 'Z-Read' }} />
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load(true)} tintColor={theme.color.primary} />}>
        <SummaryHeader
          overline={ses.sessionNumber}
          title={`${nameOf(ses.till) || 'Till'} · ${nameOf(ses.location) || '—'}`}
          subtitle={`Opened by ${userName(ses.openedBy) || '—'}`}
          status={open ? 'Open' : 'Closed'}
          statusTone={open ? 'warning' : 'neutral'}
          amount={blind ? `${s.salesCount ?? 0} sales` : fmtKES(s.netSales ?? s.totalSales ?? 0)}
          amountCaption={blind ? 'so far' : 'net takings'}
          meta={[
            { icon: 'play-outline', text: ses.openedAt ? `Opened ${fmtDateTime(ses.openedAt)}` : null },
            { icon: 'stop-outline', text: ses.closedAt ? `Closed ${fmtDateTime(ses.closedAt)}` : null },
          ]}
        />
        {open ? <Notice tone="info" text="X-Read: a reading of the shift so far. Nothing is closed. The shift is closed on the till." /> : null}
        {blind ? <Notice tone="warning" text="Blind close: money totals stay hidden until the shift is closed." /> : null}

        {!blind ? (
          <Section title="Takings">
            <KeyValue label={payLabel('cash')} value={fmtKES(s.cashSales ?? 0)} />
            <KeyValue label={payLabel('mpesa')} value={fmtKES(s.mpesaSales ?? 0)} />
            <KeyValue label={payLabel('card')} value={fmtKES(s.cardSales ?? 0)} />
            <KeyValue label={payLabel('credit')} value={fmtKES(s.creditSales ?? 0)} />
            {other.map(([m, a]) => <KeyValue key={m} label={payLabel(m)} value={fmtKES(a)} />)}
            <KeyValue label="Total sales" value={fmtKES(s.totalSales ?? 0)} strong />
            <KeyValue label={`Refunds (${s.refundCount ?? 0})`} value={fmtKES(-(s.totalRefunds ?? 0))} tone={s.totalRefunds ? 'danger' : undefined} />
            <KeyValue label="Net takings" value={fmtKES(s.netSales ?? 0)} strong last />
          </Section>
        ) : null}

        <Section title="Cash drawer">
          <KeyValue label="Opening float" value={fmtKES(s.openingFloat ?? 0)} />
          {!blind ? <KeyValue label="Cash sales" value={fmtKES(s.cashSales ?? 0)} /> : null}
          <KeyValue label="Cash in" value={fmtKES(s.totalCashIn ?? 0)} />
          <KeyValue label="Cash out" value={fmtKES(-(s.totalCashOut ?? 0))} />
          {!blind && s.cashRefunds ? <KeyValue label="Cash refunds" value={fmtKES(-(s.cashRefunds ?? 0))} /> : null}
          {!blind ? <KeyValue label="Expected in drawer" value={fmtKES(s.expectedCash ?? 0)} strong last={!closed} /> : null}
          {closed ? <KeyValue label="Counted" value={fmtKES(s.countedCash ?? 0)} /> : null}
          {closed ? <KeyValue label={`Difference (${varianceText(v)})`} value={signedMoney(v)} tone={v < 0 ? 'danger' : v > 0 ? 'success' : undefined} strong last /> : null}
        </Section>

        <Section title="Activity">
          <KeyValue label="Sales" value={String(s.salesCount ?? 0)} />
          <KeyValue label="Voided" value={String(s.voidCount ?? 0)} />
          <KeyValue label="Refunds" value={String(s.refundCount ?? 0)} last />
        </Section>

        {movements.length ? (
          <Section title="Cash movements" padded={false}>
            {movements.map((m, i) => (
              <View key={m._id}>
                {i > 0 ? <RowSeparator /> : null}
                <ListRow
                  title={TILL_MOVE_LABEL[m.type] ?? m.type}
                  subtitle={[m.reason, m.reference].filter(Boolean).join(' · ') || null}
                  meta={`${fmtDateTime(m.createdAt)}${userName(m.createdBy) ? ` · ${userName(m.createdBy)}` : ''}`}
                  amount={m.type === 'cash_out' ? signedMoney(-m.amount) : fmtKES(m.amount)}
                  amountTone={m.type === 'cash_out' ? 'danger' : undefined}
                />
              </View>
            ))}
          </Section>
        ) : null}
        {ses.notes ? <Text style={styles.note}>{ses.notes}</Text> : null}
      </ScrollView>
    </Screen>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  scroll: { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
  note:   { fontSize: 12.5, lineHeight: 18, color: color.textMuted },
});
