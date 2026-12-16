import { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, RefreshControl } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useLocalSearchParams, Stack } from 'expo-router';
import api from '../../../../../services/api';
import MilikLoader from '../../../../../components/ui/MilikLoader';
import {
  Screen, SummaryHeader, Section, KeyValue, Notice, ErrorState, theme, tones,
} from '../../../../../components/milik';
import { fmtKES, fmtDate, apiError } from '../../../../../utils/pmsFormat';
import { ADVANCEMENT_STATUS_CFG, ADVANCE_TYPE_LABEL } from '../../../../../constants/landlordAdvancement';

type SchedulePeriod = {
  periodKey: string;
  periodLabel?: string | null;
  dueDate?: string | null;
  scheduledAmount?: number;
  processed?: boolean;
  isEligible?: boolean;
};

type ProcessedPeriod = {
  recoveryId?: string;
  periodKey: string;
  periodLabel?: string | null;
  processedAt?: string | null;
  amount: number;
  principalAmount?: number;
  interestAmount?: number;
  referenceNo?: string;
};

type Advancement = {
  _id:                  string;
  title:                string;
  referenceNo:          string;
  advanceType:          string;
  status:               string; // computed lifecycle status
  amount:               number;
  interestRate?:        number;
  interestType?:        string;
  balanceOutstanding:   number;
  recoveredAmount?:     number;
  interestRecoveredAmount?: number;
  outstandingRecoverableAmount?: number;
  totalRecoveredAmount?: number;
  disbursementDate?:    string;
  startDate?:           string;
  endDate?:             string;
  narration?:           string;
  notes?:               string;
  landlord?:            { landlordName?: string } | null;
  property?:            { propertyName?: string; name?: string } | null;
  amortizationSchedule?: SchedulePeriod[];
  processedPeriods?:    ProcessedPeriod[];
};

export default function LandlordAdvancementDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [item,       setItem]       = useState<Advancement | null>(null);
  const [loading,    setLoading]    = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error,      setError]      = useState<string | null>(null);

  const load = useCallback(async (mode: 'initial' | 'refresh' = 'initial') => {
    if (mode === 'refresh') setRefreshing(true); else setLoading(true);
    try {
      const { data } = await api.get(`/landlord-advancements/${id}`);
      setItem(data?.data ?? null);
      setError(null);
    } catch (err) {
      setError(apiError(err, 'Could not load this advancement.'));
    } finally { setLoading(false); setRefreshing(false); }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  if (loading) {
    return (
      <Screen>
        <Stack.Screen options={{ title: 'Advancement' }} />
        <MilikLoader fullscreen />
      </Screen>
    );
  }

  if (!item) {
    return (
      <Screen>
        <Stack.Screen options={{ title: 'Advancement' }} />
        <ErrorState message={error ?? 'Advancement not found'} onRetry={() => load()} />
      </Screen>
    );
  }

  const sc = ADVANCEMENT_STATUS_CFG[item.status] ?? ADVANCEMENT_STATUS_CFG.draft;
  const isRecoverable = item.advanceType === 'future_recoverable';
  const propName = item.property?.propertyName ?? item.property?.name ?? '';
  const schedule = item.amortizationSchedule ?? [];
  const processed = item.processedPeriods ?? [];
  const outstanding = item.outstandingRecoverableAmount ?? item.balanceOutstanding ?? 0;

  return (
    <>
      <Stack.Screen options={{ title: item.referenceNo || 'Advancement' }} />
      <Screen>
        <ScrollView
          contentContainerStyle={styles.scroll}
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={theme.color.primary} />}
        >
          <Notice tone="neutral" icon="eye-outline" text="View only. Manage advances on the web app." />

          <SummaryHeader
            overline={`${item.referenceNo} · ${ADVANCE_TYPE_LABEL[item.advanceType] ?? item.advanceType}`}
            title={item.title}
            subtitle={item.landlord?.landlordName ? `${item.landlord.landlordName}${propName ? ` · ${propName}` : ''}` : undefined}
            status={sc.label}
            statusTone={sc.tone}
            amount={fmtKES(item.amount)}
            amountCaption={isRecoverable ? `Outstanding ${fmtKES(outstanding)}` : undefined}
            meta={[{ icon: 'calendar-outline', text: item.disbursementDate ? `Disbursed ${fmtDate(item.disbursementDate)}` : null }]}
          />

          <Section title="Amount">
            <KeyValue label="Advance amount" value={fmtKES(item.amount)} />
            {isRecoverable ? (
              <>
                <KeyValue label="Interest rate" value={`${Number(item.interestRate || 0)}% (${item.interestType === 'reducing_balance' ? 'reducing balance' : 'simple flat'})`} />
                <KeyValue label="Recovered (principal + interest)" value={fmtKES(item.totalRecoveredAmount ?? 0)} tone="success" />
                <KeyValue label="Outstanding" value={fmtKES(outstanding)} tone={(item.balanceOutstanding ?? 0) > 0.009 ? 'warning' : 'success'} strong />
              </>
            ) : (
              <Text style={styles.noteText}>Paid out of the landlord&apos;s current payable balance. No recovery schedule applies.</Text>
            )}
            <KeyValue label="Disbursement date" value={fmtDate(item.disbursementDate)} last={!isRecoverable} />
            {isRecoverable ? (
              <>
                <KeyValue label="Recovery start" value={fmtDate(item.startDate)} />
                <KeyValue label="Recovery end" value={fmtDate(item.endDate)} last />
              </>
            ) : null}
          </Section>

          {(item.narration || item.notes) ? (
            <Section title="Notes">
              {item.narration ? <Text style={styles.noteText}>{item.narration}</Text> : null}
              {item.notes ? <Text style={styles.noteText}>{item.notes}</Text> : null}
            </Section>
          ) : null}

          {isRecoverable && schedule.length > 0 ? (
            <Section title={`Recovery schedule · ${schedule.length}`}>
              {schedule.map((p, i) => (
                <View key={p.periodKey} style={[styles.lineRow, i < schedule.length - 1 && styles.lineDivider]}>
                  <Ionicons
                    name={p.processed ? 'checkmark-circle' : 'ellipse-outline'}
                    size={16}
                    color={p.processed ? tones.success.fg : theme.color.textFaint}
                    accessibilityLabel={p.processed ? 'Recovered' : 'Not yet recovered'}
                  />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.lineLabel}>{p.periodLabel || p.periodKey}</Text>
                    <Text style={styles.lineSub}>Due {fmtDate(p.dueDate)}</Text>
                  </View>
                  <Text style={styles.lineAmount}>{fmtKES(p.scheduledAmount ?? 0)}</Text>
                </View>
              ))}
            </Section>
          ) : null}

          {processed.length > 0 ? (
            <Section title="Recovery history">
              {processed.map((p, i) => (
                <View key={p.recoveryId || i} style={[styles.lineRow, i < processed.length - 1 && styles.lineDivider]}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.lineLabel}>{p.periodLabel || p.periodKey}</Text>
                    <Text style={styles.lineSub}>
                      {fmtDate(p.processedAt)}
                      {p.principalAmount != null ? ` · Principal ${fmtKES(p.principalAmount)}` : ''}
                      {p.interestAmount ? ` · Interest ${fmtKES(p.interestAmount)}` : ''}
                    </Text>
                  </View>
                  <Text style={styles.lineAmount}>{fmtKES(p.amount)}</Text>
                </View>
              ))}
            </Section>
          ) : null}
        </ScrollView>
      </Screen>
    </>
  );
}

const { color, space } = theme;
const styles = StyleSheet.create({
  scroll:      { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
  noteText:    { fontSize: 13.5, color: color.text, lineHeight: 20, paddingVertical: space.md },
  lineRow:     { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: 10 },
  lineDivider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.divider },
  lineLabel:   { fontSize: 13.5, fontWeight: '600', color: color.text },
  lineSub:     { fontSize: 11.5, color: color.textMuted, marginTop: 1 },
  lineAmount:  { fontSize: 13.5, fontWeight: '700', color: color.text, fontVariant: ['tabular-nums'] },
});
